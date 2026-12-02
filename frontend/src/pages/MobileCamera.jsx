/**
 * MobileCamera.jsx — Reliable mobile JPEG streaming page for SafeGuard AI.
 * Open on the phone via the QR pairing URL (requires HTTPS from ngrok).
 * Captures from camera at 2 FPS and POSTs JPEG frames to /api/streams/mobile-frame/{token}.
 */

import { useEffect, useRef, useState, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Camera,
  CheckCircle,
  Loader2,
  Power,
  RotateCcw,
  ShieldCheck,
  SwitchCamera,
  Wifi,
  WifiOff,
} from "lucide-react";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
const FRAME_SEND_INTERVAL_MS = 500;
const FRAME_UPLOAD_TIMEOUT_MS = 8000;
const FRAME_ACK_STALE_MS = 6000;

/* Use the configured backend in production; local development falls back to Vite's /api proxy. */
function getApiBase() {
  return API_BASE || window.location.origin;
}

async function apiFetch(path, opts = {}) {
  const base = getApiBase();
  const url = `${base}/api${path}`;
  const headers = { Accept: "application/json", ...opts.headers };
  if (opts.body && typeof opts.body === "object") {
    headers["Content-Type"] = "application/json";
    opts = { ...opts, body: JSON.stringify(opts.body) };
  }
  let res;
  try {
    res = await fetch(url, { ...opts, headers });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error("Could not reach the camera API. Check the phone's network and backend availability.");
  }
  const contentType = (res.headers.get("content-type") || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json" && !contentType.endsWith("+json")) {
    throw new Error(
      `Pairing API returned HTTP ${res.status} with ${contentType || "no content type"} instead of JSON. Check VITE_API_URL and the /api/streams/mobile-info endpoint.`
    );
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Pairing API returned invalid JSON (HTTP ${res.status}). Please try again.`);
  }

  if (!res.ok) {
    const detail = data?.detail;
    const message = typeof detail === "string"
      ? detail
      : Array.isArray(detail)
        ? detail.map((item) => item.msg).join(". ")
        : `Pairing API request failed (HTTP ${res.status}).`;
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }

  return data;
}

export default function MobileCamera() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");

  const [status, setStatus] = useState("idle"); // idle | loading | ready | streaming | error | stopped
  const [camInfo, setCamInfo] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [facingMode, setFacingMode] = useState("environment");
  const [fps, setFps] = useState(0);
  const [frameCount, setFrameCount] = useState(0);
  const [connected, setConnected] = useState(false);
  const [streamError, setStreamError] = useState("");

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const intervalRef = useRef(null);
  const fpsCounterRef = useRef(0);
  const fpsTimerRef = useRef(null);
  const inFlightRef = useRef(false);
  const frameAbortRef = useRef(null);
  const lastFrameAckRef = useRef(0);
  const streamGenerationRef = useRef(0);
  const mountedRef = useRef(true);

  const isSecure =
    window.isSecureContext ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";

  const stopCamera = useCallback(() => {
    streamGenerationRef.current += 1;
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    if (fpsTimerRef.current) { clearInterval(fpsTimerRef.current); fpsTimerRef.current = null; }
    frameAbortRef.current?.abort();
    frameAbortRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    inFlightRef.current = false;
    lastFrameAckRef.current = 0;
    setStatus("ready");
    setFps(0);
    setConnected(false);
    setStreamError("");
  }, []);

  /* ── Verify pairing token on mount ── */
  useEffect(() => {
    mountedRef.current = true;
    if (!token) {
      setErrorMsg("No pairing token. Scan the QR code from the SafeGuard AI dashboard.");
      setStatus("error");
      return;
    }
    setStatus("loading");
    apiFetch(`/streams/mobile-info/${token}`)
      .then((data) => {
        if (!mountedRef.current) return;
        setCamInfo(data);
        setStatus("ready");
      })
      .catch((err) => {
        if (!mountedRef.current) return;
        setErrorMsg(`Pairing failed: ${err.message} Generate a new QR code from the dashboard.`);
        setStatus("error");
      });
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [token, stopCamera]);

  useEffect(() => {
    if (status !== "streaming") return;
    const watchdog = setInterval(() => {
      const lastAckAt = lastFrameAckRef.current;
      if (lastAckAt && Date.now() - lastAckAt > FRAME_ACK_STALE_MS) {
        setConnected(false);
        setStreamError((current) => current || "No recent frames were acknowledged. Retrying the connection.");
      }
    }, 1000);
    return () => clearInterval(watchdog);
  }, [status]);

  /* ── Frame capture and POST ── */
  const captureAndSend = useCallback(async () => {
    const generation = streamGenerationRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || inFlightRef.current) return;
    const videoTrack = streamRef.current?.getVideoTracks()[0];
    if (!videoTrack || videoTrack.readyState !== "live") {
      setConnected(false);
      return;
    }
    if (video.readyState < 2 || video.videoWidth === 0) return;

    // Scale down: portrait 480px tall max, landscape 640px wide max
    const vW = video.videoWidth;
    const vH = video.videoHeight;
    const maxW = 640, maxH = 480;
    const ratio = Math.min(maxW / vW, maxH / vH, 1);
    canvas.width = Math.round(vW * ratio);
    canvas.height = Math.round(vH * ratio);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.70);

    inFlightRef.current = true;
    const controller = new AbortController();
    frameAbortRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), FRAME_UPLOAD_TIMEOUT_MS);
    try {
      await apiFetch(`/streams/mobile-frame/${token}`, {
        method: "POST",
        body: { image_base64: dataUrl },
        signal: controller.signal,
      });
      if (generation !== streamGenerationRef.current || !streamRef.current) return;
      lastFrameAckRef.current = Date.now();
      fpsCounterRef.current += 1;
      setFrameCount((n) => n + 1);
      setConnected(true);
      setStreamError("");
    } catch (err) {
      if (generation !== streamGenerationRef.current || !streamRef.current) return;
      setConnected(false);
      if (err.status === 401) {
        stopCamera();
        setErrorMsg("The pairing token expired or is invalid. Scan a fresh QR code from the dashboard.");
        setStatus("error");
        return;
      }
      setStreamError(
        err.name === "AbortError"
          ? "Frame upload timed out. Retrying the connection."
          : err.message || "Frame upload failed. Retrying the connection."
      );
    } finally {
      clearTimeout(timeout);
      if (generation === streamGenerationRef.current) {
        if (frameAbortRef.current === controller) frameAbortRef.current = null;
        inFlightRef.current = false;
      }
    }
  }, [stopCamera, token]);

  /* ── Start camera ── */
  const startCamera = useCallback(async () => {
    setErrorMsg("");
    setStreamError("");
    setConnected(false);
    lastFrameAckRef.current = 0;

    if (!isSecure) {
      setErrorMsg(
        "Camera access requires HTTPS. Open this page using the ngrok HTTPS URL printed in the QR code, not the LAN IP directly."
      );
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg("Your browser does not support camera access. Use Chrome on Android.");
      return;
    }

    try {
      // Stop previous stream and yield 150ms so OS releases the hardware handle
      if (streamRef.current) {
        stopCamera();
        await new Promise((r) => setTimeout(r, 150));
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (firstErr) {
        // Fallback to basic video constraint without resolution constraint
        stream = await navigator.mediaDevices.getUserMedia({
          video: facingMode ? { facingMode } : true,
          audio: false,
        });
      }

      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];
      videoTrack?.addEventListener("ended", () => {
        if (streamRef.current !== stream) return;
        stopCamera();
        setStreamError("The phone camera stopped. Tap Start Live Stream to reconnect.");
      }, { once: true });

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      setStatus("streaming");

      // FPS counter
      fpsCounterRef.current = 0;
      if (fpsTimerRef.current) clearInterval(fpsTimerRef.current);
      fpsTimerRef.current = setInterval(() => {
        setFps(fpsCounterRef.current);
        fpsCounterRef.current = 0;
      }, 1000);

      captureAndSend();
      if (intervalRef.current) clearInterval(intervalRef.current);
      intervalRef.current = setInterval(captureAndSend, FRAME_SEND_INTERVAL_MS);

    } catch (err) {
      stopCamera();
      if (err.name === "NotReadableError" || err.message?.includes("Could not start video source")) {
        setErrorMsg("Camera is in use by another app or browser tab. Please close other camera tabs/apps and tap Start Live Stream again.");
      } else if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
        setErrorMsg("Camera permission denied. Tap the lock/info icon in the browser address bar to allow camera access.");
      } else if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
        setErrorMsg("No camera device was detected on your hardware.");
      } else if (err.name === "OverconstrainedError") {
        setErrorMsg("Requested camera format not supported. Tap Flip Camera to try another lens.");
      } else {
        setErrorMsg(`Camera error: ${err.message || err.name || "Could not start video source"}. Please tap retry.`);
      }
      setStatus("ready");
    }
  }, [captureAndSend, facingMode, isSecure, stopCamera]);

  /* ── Flip camera ── */
  const flipCamera = useCallback(async () => {
    const next = facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);
    if (status === "streaming") {
      stopCamera();
      // Small delay then restart with new facing mode
      setTimeout(() => {
        setFacingMode(next);
        startCamera();
      }, 300);
    }
  }, [facingMode, status, stopCamera, startCamera]);

  /* ─────────────────────────── UI ─────────────────────────── */

  const bgColor = "min-h-screen bg-gray-950 text-white flex flex-col";

  if (status === "loading") {
    return (
      <div className={`${bgColor} items-center justify-center gap-3`}>
        <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
        <p className="text-sm text-gray-400">Verifying pairing token…</p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className={`${bgColor} items-center justify-center p-6`}>
        <div className="max-w-sm w-full rounded-2xl border border-red-500/30 bg-red-900/20 p-6 text-center space-y-3">
          <AlertCircle className="h-10 w-10 text-red-400 mx-auto" />
          <p className="text-sm text-red-300 leading-relaxed">{errorMsg}</p>
          <p className="text-xs text-gray-500">Scan the QR code again from the SafeGuard AI dashboard to get a fresh link.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={bgColor}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 bg-gray-900 border-b border-gray-800">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-blue-400" />
          <span className="text-sm font-bold text-white">SafeGuard AI</span>
        </div>
        <div className="flex items-center gap-2">
          {status === "streaming" && (
            <span className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
              connected
                ? "bg-green-500/20 border-green-500/40 text-green-400"
                : "bg-yellow-500/20 border-yellow-500/40 text-yellow-300"
            }`}>
              <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-green-400 animate-ping" : "bg-yellow-300"}`} />
              {connected ? "LIVE" : streamError ? "RECONNECTING" : "CONNECTING"}
            </span>
          )}
          {connected ? (
            <Wifi className="h-4 w-4 text-green-400" />
          ) : (
            <WifiOff className="h-4 w-4 text-gray-500" />
          )}
        </div>
      </div>

      {/* Camera name banner */}
      {camInfo && (
        <div className="px-4 py-2 bg-gray-900/60 border-b border-gray-800 text-xs text-gray-400 text-center">
          <span className="font-semibold text-gray-200">{camInfo.camera_name}</span>
          {camInfo.location_name && <span> · {camInfo.location_name}</span>}
        </div>
      )}

      {/* Video preview */}
      <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-contain"
          style={{ maxHeight: "calc(100vh - 220px)" }}
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* Overlay when not streaming */}
        {status !== "streaming" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70">
            <Camera className="h-14 w-14 text-gray-600" />
            <p className="text-sm text-gray-400">Camera preview will appear here</p>
          </div>
        )}

        {/* FPS badge (top-right) */}
        {status === "streaming" && (
          <div className="absolute top-3 right-3 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-mono text-green-400 font-bold">
            {fps} fps · {frameCount} frames
          </div>
        )}
      </div>

      {/* Error message */}
      {errorMsg && status !== "error" && (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-900/20 p-3 text-xs text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
      {streamError && status !== "error" && status !== "loading" && (
        <div role="status" className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-yellow-500/30 bg-yellow-900/20 p-3 text-xs text-yellow-200">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{streamError}</span>
        </div>
      )}

      {/* Controls */}
      <div className="px-4 py-4 space-y-3 bg-gray-900 border-t border-gray-800">
        {!isSecure && (
          <div className="rounded-xl border border-yellow-500/30 bg-yellow-900/20 p-3 text-xs text-yellow-300 text-center">
            ⚠️ Camera requires HTTPS. Use the ngrok URL from your QR code.
          </div>
        )}

        {status === "streaming" ? (
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={stopCamera}
              className="flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3.5 text-sm font-semibold text-white active:bg-red-700"
            >
              <Power className="h-4 w-4" />
              Stop Stream
            </button>
            <button
              onClick={flipCamera}
              className="flex items-center justify-center gap-2 rounded-xl bg-gray-700 border border-gray-600 px-4 py-3.5 text-sm font-semibold text-white active:bg-gray-600"
            >
              <SwitchCamera className="h-4 w-4" />
              Flip Camera
            </button>
          </div>
        ) : (
          <button
            onClick={startCamera}
            disabled={!isSecure || status === "loading"}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-4 text-sm font-bold text-white active:bg-blue-700 disabled:opacity-50"
          >
            <Camera className="h-5 w-5" />
            Start Live Stream
          </button>
        )}

        {/* Connection status */}
        <div className="flex items-center justify-between text-xs text-gray-500 px-1">
          <span>
            {connected
              ? <span className="text-green-400 flex items-center gap-1"><CheckCircle className="h-3 w-3" /> Sending to dashboard</span>
              : status === "streaming"
              ? <span className="text-yellow-400 flex items-center gap-1"><RotateCcw className="h-3 w-3 animate-spin" /> {streamError ? "Retrying frame upload…" : "Waiting for first frame…"}</span>
              : "Stream not started"}
          </span>
          <span className="font-mono">{facingMode === "environment" ? "Rear cam" : "Front cam"}</span>
        </div>

        {/* Help hint */}
        <p className="text-center text-[11px] text-gray-600 leading-relaxed">
          Keep this page open and screen awake while monitoring. The dashboard at <strong className="text-gray-400">/live</strong> shows your stream with AI detection.
        </p>
      </div>
    </div>
  );
}
