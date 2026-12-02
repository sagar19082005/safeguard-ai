/**
 * Live Camera Monitoring & Real-time AI Inference Surveillance Room.
 * Supports multi-camera grid layout (1x1, 2x2, 3x3), direct laptop webcam preview with HUD,
 * and live video streams for mobile and IP cameras.
 */

import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Grid2X2,
  Grid3X3,
  HardHat,
  Layout,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Sliders,
  Smartphone,
  Square,
  SwitchCamera,
  User,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "../lib/api";
import { useRealtimeEvents } from "../lib/realtime";
import { connectViewerRoom, ConnectionState } from "../lib/livekit";
import LiveKitVideoTile from "../components/LiveKitVideoTile";
import PageHeader from "../components/PageHeader";
import { StatusBadge } from "../components/Badge";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
const FRAME_FRESHNESS_THRESHOLD_SECONDS = 4;

export default function LiveMonitoring() {
  const [cameras, setCameras] = useState([]);
  const [selectedCamId, setSelectedCamId] = useState(null);

  const selectedCam =
    cameras.find((c) => c.id === selectedCamId) ||
    (cameras.length > 0 ? cameras[0] : null);

  const [livekitTracks, setLivekitTracks] = useState({});
  const [livekitFrameTimestamps, setLivekitFrameTimestamps] = useState({});
  const [mjpegFrameTimestamps, setMjpegFrameTimestamps] = useState({});
  const [livekitState, setLivekitState] = useState("idle");
  const livekitRoomRef = useRef(null);
  const mjpegFrameTimestampsRef = useRef({});
  const hasRecentMjpegFrameFor = (cameraId) => {
    const timestamp = mjpegFrameTimestamps[cameraId];
    return (
      typeof timestamp === "number" &&
      Date.now() - timestamp <= FRAME_FRESHNESS_THRESHOLD_SECONDS * 1000
    );
  };
  const hasRecentLivekitFrameFor = (cameraId) => {
    const timestamp = livekitFrameTimestamps[cameraId];
    return (
      typeof timestamp === "number" &&
      Date.now() - timestamp <= FRAME_FRESHNESS_THRESHOLD_SECONDS * 1000
    );
  };
  const [feedData, setFeedData] = useState(null);
  const [feedError, setFeedError] = useState("");
  const [isPaused, setIsPaused] = useState(false);
  const [threshold, setThreshold] = useState(65);
  const [loading, setLoading] = useState(true);
  const [eventLog, setEventLog] = useState([]);
  const [gridLayout, setGridLayout] = useState("1x1"); // '1x1' | '2x2' | '3x3'
  const [audioAlerts, setAudioAlerts] = useState(false);
  const [showBoundingBoxes, setShowBoundingBoxes] = useState(true);
  const [lastFrameTimestamp, setLastFrameTimestamp] = useState(null);
  const [isFrameStale, setIsFrameStale] = useState(true);
  const [streamUrlKey, setStreamUrlKey] = useState(Date.now());
  const [streamUrls, setStreamUrls] = useState({});
  const [viewportDims, setViewportDims] = useState({ width: 0, height: 0 });
  const [oldphoneDevices, setOldphoneDevices] = useState([]);

  // Local Laptop Webcam state
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamConnected, setWebcamConnected] = useState(false);
  const [webcamDevices, setWebcamDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [webcamError, setWebcamError] = useState("");
  const hasRecentLivekitFrame = hasRecentLivekitFrameFor(selectedCamId);
  const isFrameLive =
    hasRecentLivekitFrame ||
    !isFrameStale &&
    feedData?.camera_id === selectedCamId &&
    (selectedCam?.kind !== "webcam" || webcamConnected);

  const localVideoRef = useRef(null);
  const stageVideoRef = useRef(null);
  const stageContainerRef = useRef(null);
  const localStreamRef = useRef(null);
  const localCanvasRef = useRef(null);
  const stageCanvasRef = useRef(null);
  const animFrameRef = useRef(null);
  const feedDataRef = useRef(null);
  const webcamActiveRef = useRef(false);
  const webcamLastAckRef = useRef(0);
  const webcamUploadInFlightRef = useRef(false);
  const webcamFrameAbortRef = useRef(null);
  const webcamGenerationRef = useRef(0);
  const livekitFrameTimestampsRef = useRef({});
  const showBoxesRef = useRef(true);
  const lastSignatureRef = useRef("");
  const audioAlertsRef = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => {
      const cutoff = Date.now() - FRAME_FRESHNESS_THRESHOLD_SECONDS * 1000;
      const expiredMjpegIds = Object.keys(mjpegFrameTimestampsRef.current).filter(
        (cameraId) => mjpegFrameTimestampsRef.current[cameraId] <= cutoff
      );
      if (expiredMjpegIds.length) {
        const next = { ...mjpegFrameTimestampsRef.current };
        expiredMjpegIds.forEach((cameraId) => delete next[cameraId]);
        mjpegFrameTimestampsRef.current = next;
        setMjpegFrameTimestamps(next);
      }

      const expiredLivekitIds = Object.keys(livekitFrameTimestampsRef.current).filter(
        (cameraId) => livekitFrameTimestampsRef.current[cameraId] <= cutoff
      );
      if (expiredLivekitIds.length) {
        const next = { ...livekitFrameTimestampsRef.current };
        expiredLivekitIds.forEach((cameraId) => delete next[cameraId]);
        livekitFrameTimestampsRef.current = next;
        setLivekitFrameTimestamps(next);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const [searchParams] = useSearchParams();
  const queryCamId = searchParams.get("camera_id");

  const noteLiveKitFrame = (cameraId, timestamp) => {
    const previousTimestamp = livekitFrameTimestampsRef.current[cameraId] || 0;
    if (timestamp - previousTimestamp < 500) return;
    livekitFrameTimestampsRef.current = {
      ...livekitFrameTimestampsRef.current,
      [cameraId]: timestamp,
    };

    setLivekitFrameTimestamps(livekitFrameTimestampsRef.current);
    if (cameraId === selectedCamId) {
      setLastFrameTimestamp(timestamp);
      setIsFrameStale(false);
    }
  };

  const noteMjpegFrame = (cameraId) => {
    const timestamp = Date.now();
    const previousTimestamp = mjpegFrameTimestampsRef.current[cameraId] || 0;
    if (timestamp - previousTimestamp < 500) return;
    mjpegFrameTimestampsRef.current = {
      ...mjpegFrameTimestampsRef.current,
      [cameraId]: timestamp,
    };
    setMjpegFrameTimestamps(mjpegFrameTimestampsRef.current);
  };

  useEffect(() => {
    showBoxesRef.current = showBoundingBoxes;
  }, [showBoundingBoxes]);

  useEffect(() => {
    audioAlertsRef.current = audioAlerts;
  }, [audioAlerts]);

  useEffect(() => {
    feedDataRef.current = feedData;
  }, [feedData]);

  // Safely observe stage dimensions without triggering render-loop depth errors
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const updateSize = () => {
      const r = el.getBoundingClientRect();
      setViewportDims((prev) => {
        if (Math.abs(prev.width - r.width) < 2 && Math.abs(prev.height - r.height) < 2) return prev;
        return { width: Math.round(r.width), height: Math.round(r.height) };
      });
    };
    updateSize();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, [selectedCamId, gridLayout]);

  // Fetch all cameras
  const fetchCameras = () => {
    api("/oldphone/devices")
      .then((res) => setOldphoneDevices(res?.devices || []))
      .catch(() => {});
    api("/cameras")
      .then((cams) => {
        setCameras(cams);
        if (queryCamId) {
          setSelectedCamId(Number(queryCamId));
        } else if (cams.length > 0 && !selectedCamId) {
          const onlineCam = cams.find((c) => c.status === "online") || cams[0];
          setSelectedCamId(onlineCam.id);
        }
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    let disposed = false;
    const refreshStreamUrls = async () => {
      const entries = await Promise.all(
        cameras
          .filter((camera) => ["mobile", "ip", "webcam"].includes(camera.kind))
          .map(async (camera) => {
            try {
              const { token: streamToken } = await api(
                `/streams/${camera.id}/view-token`,
                { method: "POST" }
              );
              return [
                camera.id,
                `${API_BASE}/api/streams/${camera.id}/mjpeg?token=${encodeURIComponent(streamToken)}`,
              ];
            } catch {
              return null;
            }
          })
      );
      if (!disposed) setStreamUrls(Object.fromEntries(entries.filter(Boolean)));
    };

    refreshStreamUrls();
    const refreshTimer = setInterval(refreshStreamUrls, 9 * 60 * 1000);
    return () => {
      disposed = true;
      clearInterval(refreshTimer);
    };
  }, [cameras]);

  useRealtimeEvents(["camera.status", "zone.updated"], fetchCameras);

  useEffect(() => {
    if (selectedCam?.confidence_threshold != null) {
      setThreshold(Math.round(selectedCam.confidence_threshold * 100));
    }
  }, [selectedCam?.id, selectedCam?.confidence_threshold]);

  useEffect(() => {
    fetchCameras();
    listMediaDevices();

    let cancelled = false;
    const cameraStatusTimer = setInterval(() => {
      api("/cameras")
        .then((latestCameras) => {
          if (cancelled) return;
          setCameras((current) => {
            const unchanged =
              current.length === latestCameras.length &&
              current.every(
                (camera, index) =>
                  camera.id === latestCameras[index]?.id &&
                  camera.status === latestCameras[index]?.status &&
                  camera.stream_active === latestCameras[index]?.stream_active
              );
            return unchanged ? current : latestCameras;
          });
        })
        .catch(() => {});
    }, 5000);

    (async () => {
      try {
        const { room } = await connectViewerRoom({
          onConnection: (state) => {
            if (!cancelled) setLivekitState(state);
          },
          onTrack: ({ cameraId, track, attached }) => {
            if (cancelled || !cameraId) return;
            setLivekitTracks((prev) => {
              const next = { ...prev };
              if (attached) next[cameraId] = track;
              else delete next[cameraId];
              return next;
            });
          },
        });
        if (cancelled) {
          room.disconnect();
          return;
        }
        livekitRoomRef.current = room;
      } catch {
        if (!cancelled) setLivekitState("unavailable");
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(cameraStatusTimer);
      stopLocalWebcam();
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      livekitRoomRef.current?.disconnect();
      livekitRoomRef.current = null;
    };
  }, []);

  // List available webcam hardware devices
  const listMediaDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === "videoinput");
      setWebcamDevices(videoInputs);
      if (videoInputs.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoInputs[0].deviceId);
      }
    } catch (err) {
      console.warn("Could not list video devices:", err);
    }
  };

  // Start local laptop webcam
  const startLocalWebcam = async () => {
    setWebcamError("");
    setWebcamConnected(false);
    webcamLastAckRef.current = 0;
    try {
      if (localStreamRef.current) {
        stopLocalWebcam();
        await new Promise((r) => setTimeout(r, 150));
      }

      let stream;
      try {
        const constraints = {
          video: selectedDeviceId ? { deviceId: { ideal: selectedDeviceId } } : true,
          audio: false,
        };
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (firstErr) {
        // Fallback to basic video constraint without deviceId restriction
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      localStreamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (localStreamRef.current !== stream) return;
        setWebcamError("The webcam stopped. Restart it to resume monitoring.");
        stopLocalWebcam();
      }, { once: true });

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        await localVideoRef.current.play().catch(() => {});
      }

      webcamActiveRef.current = true;
      setWebcamActive(true);
      if (stageVideoRef.current) {
        stageVideoRef.current.srcObject = stream;
        await stageVideoRef.current.play().catch(() => {});
      }
      startWebcamHudRenderer();

      // Ensure a webcam camera entry exists in the backend and mark connected
      let webcamCam = cameras.find((c) => c.id === selectedCamId && c.kind === "webcam")
        || cameras.find((c) => c.kind === "webcam");
      if (!webcamCam) {
        try {
          const newCam = await api("/cameras", {
            method: "POST",
            body: {
              name: "Laptop Webcam",
              kind: "webcam",
              confidence_threshold: 0.65,
            },
          });
          await api(`/cameras/${newCam.id}/connect`, { method: "POST" }).catch(() => {});
          setCameras((prev) => [newCam, ...prev]);
          setSelectedCamId(newCam.id);
        } catch {
          // Continue if camera already exists or network error
        }
      } else {
        api(`/cameras/${webcamCam.id}/connect`, { method: "POST" }).catch(() => {});
        if (!selectedCamId || selectedCam?.kind !== "webcam") {
          setSelectedCamId(webcamCam.id);
        }
      }
    } catch (err) {
      webcamActiveRef.current = false;
      setWebcamActive(false);
      if (err.name === "NotReadableError" || err.message?.includes("Could not start video source")) {
        setWebcamError("Camera hardware is currently in use by another application or browser tab. Please close other camera tabs/apps and try again.");
      } else if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
        setWebcamError("Camera permission denied. Please allow camera access in your browser address bar.");
      } else {
        setWebcamError(`Unable to access webcam: ${err.message || err.name || "Hardware error"}`);
      }
    }
  };

  // Stop local webcam
  const stopLocalWebcam = () => {
    webcamGenerationRef.current += 1;
    webcamFrameAbortRef.current?.abort();
    webcamFrameAbortRef.current = null;
    webcamUploadInFlightRef.current = false;
    webcamLastAckRef.current = 0;
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    webcamActiveRef.current = false;
    setWebcamActive(false);
    setWebcamConnected(false);
    setIsFrameStale(true);
    const webcamCamera =
      cameras.find((cam) => cam.id === selectedCamId && cam.kind === "webcam") ||
      cameras.find((cam) => cam.kind === "webcam");
    if (webcamCamera) {
      api(`/cameras/${webcamCamera.id}/disconnect`, { method: "POST" }).catch(() => {});
    }
  };

  const drawDetectionHud = (video, canvas) => {
    if (!video || !canvas || video.videoWidth === 0) return;
    const ctx = canvas.getContext("2d");
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const data = feedDataRef.current;
    if (!showBoxesRef.current || !data?.frame_width || !data?.frame_height) return;

    for (const detection of data.detections || []) {
      const box = detection.box || {};
      const x = (box.x / data.frame_width) * canvas.width;
      const y = (box.y / data.frame_height) * canvas.height;
      const width = ((box.width || box.w || 0) / data.frame_width) * canvas.width;
      const height = ((box.height || box.h || 0) / data.frame_height) * canvas.height;
      const color = detection.status === "compliant"
        ? "#22c55e"
        : detection.status === "non_compliant"
        ? "#ef4444"
        : "#f59e0b";
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, width, height);
      const vest = detection.vest_status === "on" ? " · Vest" : "";
      const helmet = detection.helmet_status === "on" ? "Helmet" : "";
      const okParts = [helmet, vest ? "Vest" : ""].filter(Boolean).join(" + ");
      const label = detection.status === "non_compliant"
        ? `Missing ${detection.missing_item || "PPE"} (${Math.round((detection.confidence || 0) * 100)}%)`
        : detection.status === "compliant"
        ? okParts || "Compliant"
        : "Review PPE";
      ctx.font = "bold 13px IBM Plex Sans, sans-serif";
      const tagWidth = ctx.measureText(label).width + 12;
      ctx.fillStyle = color;
      ctx.fillRect(x, Math.max(0, y - 22), tagWidth, 22);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, x + 6, Math.max(14, y - 6));
    }
  };

  const startWebcamHudRenderer = () => {
    const render = () => {
      if (webcamActiveRef.current) {
        drawDetectionHud(localVideoRef.current, localCanvasRef.current);
        drawDetectionHud(stageVideoRef.current, stageCanvasRef.current);
      }
      animFrameRef.current = requestAnimationFrame(render);
    };
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    animFrameRef.current = requestAnimationFrame(render);
  };

  const playViolationTone = () => {
    try {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 880;
      gain.gain.value = 0.04;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.15);
      oscillator.onended = () => context.close();
    } catch {
      // Browsers can block audio until a gesture; the visual alert still shows.
    }
  };

  // Watchdog timer: monitor frame arrival and refresh stale streams
  useEffect(() => {
    if (!selectedCamId) return;
    setStreamUrlKey(Date.now());
    setIsFrameStale(true);
    setLastFrameTimestamp(null);
    setFeedData(null);
    feedDataRef.current = null;
    setFeedError("");
    lastSignatureRef.current = "";
  }, [selectedCamId]);

  // Frame staleness watchdog uses the last real backend acknowledgement, not local camera state.
  useEffect(() => {
    const watchdog = setInterval(() => {
      if (webcamActive && selectedCam?.kind === "webcam") {
        const lastAckAt = webcamLastAckRef.current;
        const fresh = lastAckAt > 0 && Date.now() - lastAckAt <= 6000;
        setWebcamConnected(fresh);
        setIsFrameStale(!fresh);
        return;
      }
      const lastLiveKitFrameAt = livekitFrameTimestampsRef.current[selectedCamId] || 0;
      if (lastLiveKitFrameAt) {
        setIsFrameStale(Date.now() - lastLiveKitFrameAt > FRAME_FRESHNESS_THRESHOLD_SECONDS * 1000);
        return;
      }
      if (!lastFrameTimestamp) {
        setIsFrameStale(true);
      } else {
        const elapsed = (Date.now() - lastFrameTimestamp) / 1000;
        setIsFrameStale(elapsed > FRAME_FRESHNESS_THRESHOLD_SECONDS);
      }
    }, 500);
    return () => clearInterval(watchdog);
  }, [lastFrameTimestamp, webcamActive, selectedCam?.kind, selectedCamId]);

  // Poll live detections when stream is active
  useEffect(() => {
    if (!selectedCamId || isPaused) return;
    lastSignatureRef.current = "";
    let cancelled = false;
    let inFlight = false;

    const fetchFeed = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const data = await api(`/cameras/${selectedCamId}/live-detections`);
        if (cancelled) return;
        setFeedError("");

        const frameAge = data.stream_health?.seconds_since_last_frame;
        const hasFreshFrame =
          data.stream_active &&
          typeof frameAge === "number" &&
          Number.isFinite(frameAge) &&
          frameAge <= FRAME_FRESHNESS_THRESHOLD_SECONDS;
        if (data.stream_active && typeof frameAge === "number" && Number.isFinite(frameAge)) {
          setLastFrameTimestamp(Date.now() - frameAge * 1000);
          setIsFrameStale(frameAge > FRAME_FRESHNESS_THRESHOLD_SECONDS);
        } else if (!data.stream_active) {
          setIsFrameStale(true);
        }

        const currentData = hasFreshFrame
          ? data
          : { ...data, detections: [], people_count: 0, non_compliant_count: 0 };
        feedDataRef.current = currentData;
        setFeedData(currentData);
        if (!hasFreshFrame) return;

        const signature = (currentData.detections || [])
            .map((d) => `${d.tracking_id}:${d.status}:${d.missing_item || ""}`)
            .join("|");
          if (!signature || signature === lastSignatureRef.current) return;
          lastSignatureRef.current = signature;

          const locationLabel = currentData.zone_name || selectedCam?.location_name || "Unassigned Zone";
          const newEvents = currentData.detections.map((d) => {
            const isViolation = d.status === "non_compliant";
            const isCompliant = d.status === "compliant";
            return {
              id: `${Date.now()}-${d.tracking_id}-${d.status}`,
              time: new Date().toLocaleTimeString(),
              tracking_id: d.tracking_id,
              status: d.status,
              missing_item: d.missing_item || "PPE",
              confidence: d.confidence,
              title: isViolation
                ? `PPE Violation: Person #${d.tracking_id} missing ${d.missing_item || "required PPE"}`
                : isCompliant
                ? `Person #${d.tracking_id} compliant`
                : `Person #${d.tracking_id} PPE status uncertain`,
              location: `${locationLabel} • ${selectedCam?.name || "Camera"}`,
              severity: isViolation ? "Violation Detected" : isCompliant ? "Compliant" : "Uncertain",
              rule: isViolation
                ? `Zone Policy (${locationLabel}): ${(currentData.required_ppe_names || []).join(", ") || "Required PPE"}`
                : "Zone Safety Check",
              action: isViolation
                ? `Require ${d.missing_item || "required PPE"} in ${locationLabel}.`
                : "No corrective action required.",
            };
          });
          setEventLog((prev) => [...newEvents, ...prev].slice(0, 30));
          if (audioAlertsRef.current && currentData.detections.some((d) => d.status === "non_compliant")) {
            playViolationTone();
          }
      } catch (err) {
        if (cancelled) return;
        setFeedError(err.message || "Could not retrieve live camera data.");
        setFeedData(null);
        feedDataRef.current = null;
        setLastFrameTimestamp(null);
        setIsFrameStale(true);
      } finally {
        inFlight = false;
      }
    };

    fetchFeed();
    const interval = setInterval(fetchFeed, 1800);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [selectedCamId, selectedCam, isPaused]);

  useEffect(() => {
    if (!webcamActive || isPaused) return;
    let stopped = false;

    const sendFrame = async () => {
      if (webcamUploadInFlightRef.current) return;
      const video = localVideoRef.current;
      const sourceStream = localStreamRef.current;
      const generation = webcamGenerationRef.current;
      const webcamCamera = cameras.find((cam) => cam.id === selectedCamId && cam.kind === "webcam")
        || cameras.find((cam) => cam.kind === "webcam");
      if (!video || !sourceStream || video.videoWidth === 0 || !webcamCamera || stopped) return;

      webcamUploadInFlightRef.current = true;
      const controller = new AbortController();
      webcamFrameAbortRef.current = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const scale = Math.min(1, 960 / video.videoWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
        if (!blob || stopped || generation !== webcamGenerationRef.current || localStreamRef.current !== sourceStream) return;
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
        if (stopped || generation !== webcamGenerationRef.current || localStreamRef.current !== sourceStream) return;
        await api(`/streams/${webcamCamera.id}/frame`, {
          method: "POST",
          body: { image_base64: dataUrl },
          signal: controller.signal,
        });
        if (stopped || generation !== webcamGenerationRef.current || localStreamRef.current !== sourceStream) return;
        webcamLastAckRef.current = Date.now();
        setWebcamConnected(true);
        setWebcamError("");
      } catch (err) {
        if (stopped || generation !== webcamGenerationRef.current || localStreamRef.current !== sourceStream) return;
        setWebcamConnected(false);
        setWebcamError(err.message || "Webcam frame upload failed. Retrying.");
      } finally {
        clearTimeout(timeout);
        if (generation === webcamGenerationRef.current) {
          if (webcamFrameAbortRef.current === controller) webcamFrameAbortRef.current = null;
          webcamUploadInFlightRef.current = false;
        }
      }
    };

    sendFrame();
    const interval = setInterval(sendFrame, 2500);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [webcamActive, isPaused, selectedCamId, cameras]);

  // Cameras to display based on grid layout
  const visibleCameras =
    gridLayout === "1x1"
      ? [selectedCam].filter(Boolean)
      : gridLayout === "2x2"
      ? cameras.slice(0, 4)
      : cameras.slice(0, 9);

  return (
    <div className="space-y-6">
      {/* Page Header with Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-main">Live Monitoring Room</h1>
          <p className="text-xs text-muted mt-1">
            Real-time surveillance feeds with automated PPE compliance detection overlays and hazard alerts.
            {livekitState === "connected" || (typeof ConnectionState !== "undefined" && livekitState === ConnectionState?.Connected)
              ? " · LiveKit WebRTC connected"
              : livekitState === "unavailable"
              ? " · LiveKit offline (MJPEG fallback)"
              : livekitState !== "idle"
              ? ` · LiveKit ${livekitState}`
              : ""}
          </p>
        </div>

        {/* View Controls & Webcam Button */}
        <div className="flex items-center gap-2">
          {/* Webcam Toggle Button */}
          <button
            onClick={() => (webcamActive ? stopLocalWebcam() : startLocalWebcam())}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors border shadow-sm ${
              webcamActive
                ? "border-danger/40 bg-danger/10 text-danger hover:bg-danger/20"
                : "border-accent/40 bg-accent/10 text-accent hover:bg-accent/20"
            }`}
          >
            {webcamActive ? <VideoOff className="h-4 w-4" /> : <Video className="h-4 w-4" />}
            <span>{webcamActive ? "Stop Local Webcam" : "Connect Laptop Webcam"}</span>
          </button>

          {/* Grid Layout Switcher */}
          <div className="flex items-center rounded-lg border border-line bg-surface p-1 shadow-sm">
            <button
              onClick={() => setGridLayout("1x1")}
              title="Single Camera View"
              className={`rounded p-1.5 transition-colors ${
                gridLayout === "1x1" ? "bg-accent text-white" : "text-muted hover:text-main"
              }`}
            >
              <Square className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setGridLayout("2x2")}
              title="2x2 Multi-Grid (4 Cameras)"
              className={`rounded p-1.5 transition-colors ${
                gridLayout === "2x2" ? "bg-accent text-white" : "text-muted hover:text-main"
              }`}
            >
              <Grid2X2 className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setGridLayout("3x3")}
              title="3x3 High-Density Grid (9 Cameras)"
              className={`rounded p-1.5 transition-colors ${
                gridLayout === "3x3" ? "bg-accent text-white" : "text-muted hover:text-main"
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Local Webcam Active Workspace Banner */}
      {webcamActive && (
        <div className="rounded-xl border border-accent/30 bg-accent/5 p-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-line/40">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-danger animate-ping" />
              <span className="text-xs font-semibold uppercase tracking-wider text-main">
                Local Laptop Webcam Stream Active
              </span>
            </div>

            {/* Webcam Device Selector */}
            {webcamDevices.length > 1 && (
              <div className="flex items-center gap-2">
                <SwitchCamera className="h-3.5 w-3.5 text-muted" />
                <select
                  value={selectedDeviceId}
                  onChange={(e) => {
                    setSelectedDeviceId(e.target.value);
                    startLocalWebcam();
                  }}
                  className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs text-main"
                >
                  {webcamDevices.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Camera ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="mt-3 relative aspect-video max-w-2xl mx-auto rounded-lg overflow-hidden border border-line bg-black shadow-md">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            <canvas
              ref={localCanvasRef}
              className="absolute inset-0 h-full w-full pointer-events-none"
            />

            <div className="absolute top-3 left-3 rounded bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md">
              RF-DETR PPE · helmet and vest
            </div>
          </div>
        </div>
      )}

      {webcamError && (
        <div className="flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-2.5 text-xs text-danger">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />
          <span>{webcamError}</span>
        </div>
      )}

      {/* Loading State */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
        </div>
      ) : cameras.length === 0 && !webcamActive ? (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-elevated text-muted border border-line">
            <Camera className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-main">No cameras connected yet.</h3>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-muted">
            You can immediately connect your laptop webcam using the button above, or register mobile phone cameras and CCTV streams in Camera Fleet.
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={startLocalWebcam}
              className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-xs font-medium text-white hover:bg-accent/90 transition-colors shadow-sm"
            >
              <Video className="h-4 w-4" />
              <span>Connect Laptop Webcam</span>
            </button>

            <Link
              to="/cameras"
              className="flex items-center gap-2 rounded-lg border border-line bg-surface-elevated px-4 py-2.5 text-xs font-medium text-main hover:border-accent hover:text-accent transition-colors shadow-sm"
            >
              <Smartphone className="h-4 w-4 text-accent" />
              <span>Go to Camera Fleet & Pair Mobile</span>
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Camera Selection Tabs (for 1x1 Focus Mode) */}
          {gridLayout === "1x1" && cameras.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-line">
              {cameras.map((cam) => {
                const isSelected = cam.id === selectedCamId;
                return (
                  <button
                    key={cam.id}
                    onClick={() => setSelectedCamId(cam.id)}
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-all shrink-0 border ${
                      isSelected
                        ? "border-accent bg-accent/10 text-main shadow-sm"
                        : "border-line bg-surface text-muted hover:border-line hover:text-main"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        hasRecentMjpegFrameFor(cam.id) || hasRecentLivekitFrameFor(cam.id)
                          ? "bg-success animate-pulse"
                          : "bg-muted"
                      }`}
                    />
                    {cam.name}
                    {cam.site_name && <span className="text-[11px] text-muted">({cam.site_name})</span>}
                  </button>
                );
              })}
            </div>
          )}

      {/* Main Monitoring View: Grid or Single Focus */}
      {gridLayout === "1x1" ? (
        /* Single Camera Focus View */
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Main Feed Viewport */}
          <div className="lg:col-span-2 space-y-3">
            {/* Dedicated Top Camera Header Bar (Relocated HUD - completely isolated from video canvas) */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3 text-xs shadow-sm">
              <div className="flex items-center gap-2.5">
                <span className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${
                  isFrameLive
                    ? "bg-success/10 border-success/30 text-success"
                    : "bg-warning/10 border-warning/30 text-warning"
                }`}>
                  <span className={`h-2 w-2 rounded-full ${isFrameLive ? "bg-success animate-ping" : "bg-warning"}`} />
                  {isFrameLive ? "LIVE" : "OFFLINE"}
                </span>
                <span className="font-semibold text-main text-sm">{selectedCam?.name}</span>
                <span className="rounded bg-surface-elevated border border-line px-2 py-0.5 text-[11px] text-muted">
                  {selectedCam?.kind === "webcam" ? "Laptop Webcam" : selectedCam?.kind === "mobile" ? "Mobile Phone Feed" : "RTSP / IP"}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold uppercase tracking-wider border ${
                    isFrameLive
                      ? "border-success/30 bg-success/10 text-success"
                      : feedData?.inference_state === "running"
                      ? "border-accent/30 bg-accent/10 text-accent animate-pulse"
                      : "border-warning/30 bg-warning/10 text-warning"
                  }`}
                >
                  {isFrameLive ? "FRAME LIVE" : "NO FRAME"}
                </span>
                <span className="rounded-md border border-line bg-surface-elevated px-2.5 py-1 text-[11px] text-muted font-mono">
                  Sens: {threshold}%
                </span>
              </div>
            </div>

            {/* OldPhone CCTV Hardware Controls (when viewing a connected Android phone) */}
            {(() => {
              const opDev = oldphoneDevices.find((d) => d.camera_id === selectedCam?.id && d.connected);
              if (!opDev) return null;
              const curLens = opDev.hello?.cfg?.lens || "back";
              const curTorch = !!opDev.hello?.cfg?.torch;
              const curRot = opDev.rotate || 0;
              const sendOpCmd = (body) => {
                api(`/oldphone/${opDev.id}/command`, { method: "POST", body })
                  .then(() => api("/oldphone/devices").then((r) => setOldphoneDevices(r?.devices || [])))
                  .catch(() => {});
              };
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-elevated px-3 py-2 text-[11px]">
                  <div className="flex items-center gap-3 text-muted font-mono">
                    <span className="text-success font-semibold font-sans">OldPhone CCTV</span>
                    {opDev.status?.fps != null && <span>{opDev.status.fps} FPS</span>}
                    {opDev.status?.kbps != null && <span>{opDev.status.kbps} kbps</span>}
                    {opDev.status?.bat != null && <span>Bat: {opDev.status.bat}%</span>}
                    {opDev.rec?.active && <span className="text-danger font-semibold">● REC</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => sendOpCmd({ cmd: "set", lens: curLens === "back" ? "front" : "back" })}
                      className="rounded-md border border-line bg-surface px-2.5 py-1 text-main hover:border-accent"
                    >
                      Lens: {curLens === "back" ? "Rear" : "Front"}
                    </button>
                    <button
                      type="button"
                      onClick={() => sendOpCmd({ cmd: "set", torch: !curTorch })}
                      className={`rounded-md border px-2.5 py-1 ${
                        curTorch
                          ? "border-warning bg-warning/15 text-warning font-semibold"
                          : "border-line bg-surface text-main hover:border-accent"
                      }`}
                    >
                      {curTorch ? "Flashlight ON" : "Flashlight"}
                    </button>
                    <button
                      type="button"
                      onClick={() => sendOpCmd({ cmd: "rotate", rotate: (curRot + 90) % 360 })}
                      className="rounded-md border border-line bg-surface px-2.5 py-1 text-main hover:border-accent"
                    >
                      Rotate ({curRot}°)
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Video Canvas Stage with Letterboxing & Full Uncropped Frame Containment */}
            <div
              className="relative aspect-video w-full overflow-hidden rounded-xl border border-line bg-black shadow-lg flex items-center justify-center select-none"
              ref={stageContainerRef}
            >
              {/* Feed Graphics / MJPEG Stream */}
              <div className="relative h-full w-full flex items-center justify-center">
                {webcamActive && selectedCam?.kind === "webcam" ? (
                  <>
                    <video
                      ref={stageVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="h-full w-full object-contain"
                    />
                    <canvas
                      ref={stageCanvasRef}
                      className="absolute inset-0 h-full w-full pointer-events-none"
                    />
                  </>
                ) : selectedCam && livekitTracks[selectedCam.id] ? (
                  <LiveKitVideoTile
                    track={livekitTracks[selectedCam.id]}
                    onFrame={(timestamp) => noteLiveKitFrame(selectedCam.id, timestamp)}
                    className="h-full w-full object-contain bg-black"
                  />
                ) : selectedCam && (selectedCam?.kind === "mobile" || selectedCam?.kind === "ip") ? (
                  <img
                    key={`${selectedCam.id}-${streamUrlKey}`}
                    src={streamUrls[selectedCam.id]}
                    alt={selectedCam.name}
                    className="h-full w-full object-contain"
                    referrerPolicy="no-referrer"
                    onLoad={() => {
                      setLastFrameTimestamp(Date.now());
                      setIsFrameStale(false);
                      setFeedError("");
                    }}
                    onError={() => {
                      setIsFrameStale(true);
                      setFeedError("The camera preview could not be loaded. Waiting for a fresh camera frame.");
                    }}
                  />
                ) : null}

                {/* Dark letterbox backdrop when no camera active */}
                <div className="absolute inset-0 bg-gradient-to-tr from-slate-950 via-zinc-900 to-black flex items-center justify-center -z-10">
                  <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#fff_1px,transparent_1px)] [background-size:16px_16px]" />
                  <Video className="h-16 w-16 text-white/5" />
                </div>

                {/* Real-time Scaled Bounding Box Overlays (Calculated for object-contain letterboxing) */}
                {showBoundingBoxes &&
                  !(webcamActive && selectedCam?.kind === "webcam") &&
                  feedData?.frame_width &&
                  feedData?.frame_height &&
                  viewportDims.width > 0 &&
                  viewportDims.height > 0 &&
                  (() => {
                    const cW = viewportDims.width;
                    const cH = viewportDims.height;
                    const fW = feedData.frame_width;
                    const fH = feedData.frame_height;
                    const scale = Math.min(cW / fW, cH / fH);
                    const renderW = fW * scale;
                    const renderH = fH * scale;
                    const offsetX = (cW - renderW) / 2;
                    const offsetY = (cH - renderH) / 2;

                    return feedData.detections?.map((d) => {
                      if (!d) return null;
                      const box = d.box || {};
                      const tone =
                        d.status === "compliant"
                          ? "border-success bg-success/15"
                          : d.status === "non_compliant"
                          ? "border-danger bg-danger/20"
                          : "border-warning bg-warning/15";
                      const tag =
                        d.status === "compliant"
                          ? "bg-success"
                          : d.status === "non_compliant"
                          ? "bg-danger"
                          : "bg-warning";

                      const boxLeft = offsetX + (box.x || 0) * scale;
                      const boxTop = offsetY + (box.y || 0) * scale;
                      const boxWidth = ((box.width || box.w || 0)) * scale;
                      const boxHeight = ((box.height || box.h || 0)) * scale;

                      return (
                        <div
                          key={d.tracking_id}
                          className={`absolute rounded-md border-2 ${tone} transition-all pointer-events-none`}
                          style={{
                            left: `${boxLeft}px`,
                            top: `${boxTop}px`,
                            width: `${boxWidth}px`,
                            height: `${boxHeight}px`,
                          }}
                        >
                          <div
                            className={`absolute -top-7 left-0 rounded px-2 py-0.5 text-[11px] font-bold text-white whitespace-nowrap shadow-md flex items-center gap-1 ${tag}`}
                          >
                            {d.status === "compliant" ? (
                              <span>Person #{d.tracking_id}: Compliant</span>
                            ) : d.status === "non_compliant" ? (
                              <span>Person #{d.tracking_id}: MISSING {(d.missing_item || "PPE").toUpperCase()} ({Math.round((d.confidence || 0) * 100)}%)</span>
                            ) : (
                              <span>Person #{d.tracking_id}: Inspecting</span>
                            )}
                          </div>
                        </div>
                      );
                    });
                  })()}

                {/* Stale / Offline Notification Backdrop */}
                {!isFrameLive && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/75 p-6 text-center text-white/80 backdrop-blur-sm">
                    <Camera className="mx-auto h-12 w-12 text-white/30" />
                    <p className="mt-2 text-base font-semibold">Camera Feed is Offline</p>
                    <p className="text-xs text-white/50 max-w-sm mt-1">
                      {feedError || "No recent frames are reaching the dashboard. Check the camera connection and retry."}
                    </p>
                  </div>
                )}
              </div>

              {/* Bottom Control Strip */}
              <div className="absolute bottom-0 inset-x-0 z-10 flex items-center justify-between p-3 bg-gradient-to-t from-black/95 via-black/70 to-transparent text-white text-xs">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setIsPaused(!isPaused)}
                    className="rounded p-1.5 hover:bg-white/20 transition-colors"
                  >
                    {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  </button>
                  <span>{isPaused ? "Stream Paused" : "Live Stream & Inference Active"}</span>
                </div>

                <div className="flex items-center gap-4">
                  <button
                    onClick={() => setAudioAlerts((on) => !on)}
                    className={`rounded p-1.5 hover:bg-white/20 transition-colors ${audioAlerts ? "text-warn" : ""}`}
                    title={audioAlerts ? "Mute violation tone" : "Play a tone for missing helmets"}
                  >
                    {audioAlerts ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                  </button>
                  <button
                    onClick={() => setShowBoundingBoxes(!showBoundingBoxes)}
                    className={`rounded px-2.5 py-1 text-[11px] font-semibold border transition-colors ${
                      showBoundingBoxes ? "border-accent bg-accent/25 text-accent" : "border-white/30 text-white/70"
                    }`}
                  >
                    AI HUD {showBoundingBoxes ? "ON" : "OFF"}
                  </button>

                  <div className="flex items-center gap-2">
                    <Sliders className="h-3.5 w-3.5" />
                    <input
                      type="range"
                      min="40"
                      max="95"
                      value={threshold}
                      onChange={(e) => setThreshold(Number(e.target.value))}
                      onMouseUp={() => {
                        if (selectedCam) {
                          api(`/cameras/${selectedCam.id}`, {
                            method: "PUT",
                            body: { confidence_threshold: threshold / 100 },
                          }).catch(() => {});
                        }
                      }}
                      onTouchEnd={() => {
                        if (selectedCam) {
                          api(`/cameras/${selectedCam.id}`, {
                            method: "PUT",
                            body: { confidence_threshold: threshold / 100 },
                          }).catch(() => {});
                        }
                      }}
                      className="w-16 accent-accent cursor-pointer"
                    />
                    <span className="font-mono">{threshold}%</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Camera Info Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3.5 text-xs">
              <div>
                <p className="font-semibold text-main text-sm">{selectedCam?.name}</p>
                <p className="text-muted mt-0.5">
                  Zone: <strong className="text-main">{feedData?.zone_name || selectedCam?.location_name || "Unassigned"}</strong> • Source: {selectedCam?.kind}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-muted text-[11px]">Zone PPE Policy:</span>
                  {(feedData?.required_ppe_names || selectedCam?.required_ppe || []).length > 0 ? (
                    (feedData?.required_ppe_names || selectedCam?.required_ppe || []).map((p) => (
                      <span key={p} className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                        {p}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-muted italic">No PPE required</span>
                  )}
                </div>
              </div>
              <StatusBadge status={isFrameLive ? "online" : "offline"} />
            </div>
          </div>

          {/* Telemetry & Event Sidebar */}
          <div className="space-y-4">
            {/* Live Stats */}
            <div className="rounded-xl border border-line bg-surface p-4 shadow-sm space-y-4">
              <h3 className="font-semibold text-main text-xs uppercase tracking-wider">Feed Telemetry</h3>
              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="rounded-lg border border-line bg-surface-elevated p-3">
                  <p className="text-[11px] text-muted">People in Frame</p>
                  <p className="text-2xl font-bold text-main mt-0.5">{feedData?.people_count ?? 0}</p>
                </div>

                <div className="rounded-lg border border-line bg-surface-elevated p-3">
                  <p className="text-[11px] text-muted">Safety Compliance</p>
                  <p
                    className={`text-2xl font-bold mt-0.5 ${
                      (feedData?.compliance_pct ?? 100) >= 80 ? "text-success" : "text-danger"
                    }`}
                  >
                    {feedData?.compliance_pct ?? 100}%
                  </p>
                </div>

                {/* Structured Safety Diagnostics */}
                <div className="col-span-2 rounded-lg border border-line bg-surface-elevated p-3 text-left space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-muted uppercase tracking-wider">Diagnostic Summary</span>
                    <span className="text-[10px] text-muted font-mono">{new Date().toLocaleTimeString()}</span>
                  </div>
                  <div className="text-xs space-y-1">
                    <p className="text-main font-medium">
                      {feedData?.non_compliant_count && feedData.non_compliant_count > 0 ? (
                        <span className="text-danger flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          Safety Alert: {feedData.non_compliant_count} person(s) missing required PPE
                        </span>
                      ) : feedData?.people_count && feedData.people_count > 0 ? (
                        <span className="text-success flex items-center gap-1.5 font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          All {feedData.people_count} person(s) compliant with zone rules
                        </span>
                      ) : (
                        <span className="text-muted">Awaiting stream frames to run safety diagnostics.</span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted leading-relaxed">
                      {feedData?.summary || "Ensure camera is connected and assigned to a monitoring zone."}
                    </p>
                  </div>
                  {feedData?.error && <p className="text-[11px] text-bad font-medium">{feedData.error}</p>}
                </div>
              </div>
            </div>

            {/* Real-time Event Feed */}
            <div className="rounded-xl border border-line bg-surface p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-main text-xs uppercase tracking-wider">Live Event Stream</h3>
                  <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-bold text-accent">
                    {eventLog.length} Events
                  </span>
                </div>
                <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
              </div>

              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {eventLog.length > 0 ? (
                  eventLog.map((ev) => (
                    <div
                      key={ev.id}
                      className={`rounded-lg border p-3 text-xs transition-colors space-y-1.5 ${
                        ev.status === "non_compliant"
                          ? "border-danger/30 bg-danger/5 hover:border-danger/50"
                          : "border-line bg-surface-elevated hover:border-accent/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          {ev.status === "compliant" ? (
                            <CheckCircle2 className="h-4 w-4 text-success mt-0.5 shrink-0" />
                          ) : (
                            <AlertCircle className="h-4 w-4 text-danger mt-0.5 shrink-0" />
                          )}
                          <div>
                            <p className="font-semibold text-main text-xs">{ev.title}</p>
                            <p className="text-muted text-[11px] mt-0.5">{ev.location}</p>
                          </div>
                        </div>
                        <span className="text-muted text-[10px] whitespace-nowrap font-mono">{ev.time}</span>
                      </div>

                      {ev.status === "non_compliant" ? (
                        <div className="ml-6 space-y-1 border-t border-danger/15 pt-1.5 text-[11px]">
                          <div className="flex items-center justify-between text-danger font-medium">
                            <span>{ev.severity}</span>
                            <span>{ev.confidence ? `${Math.round(ev.confidence * 100)}% Confidence` : ""}</span>
                          </div>
                          <p className="text-muted">{ev.rule}</p>
                          <p className="text-danger font-semibold bg-danger/10 rounded p-1.5 mt-1">
                            {ev.action}
                          </p>
                        </div>
                      ) : (
                        <div className="ml-6 flex items-center justify-between text-[11px] text-muted">
                          <span>Status: Approved</span>
                          <span>Confidence: {ev.confidence ? `${Math.round(ev.confidence * 100)}%` : "100%"}</span>
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-muted text-center py-8">Awaiting detection events...</p>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Multi-Camera Grid View (2x2 or 3x3) */
        <div
          className={`grid gap-4 ${
            gridLayout === "2x2" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1 md:grid-cols-2 lg:grid-cols-3"
          }`}
        >
          {visibleCameras.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-line bg-surface p-12 text-center text-muted">
              <Camera className="mx-auto h-8 w-8 text-muted/40 mb-2" />
              <p className="text-sm font-semibold text-main">No Cameras to Display in Grid</p>
              <p className="text-xs text-muted mt-1">Connect webcams, mobile phones, or RTSP cameras to monitor them simultaneously.</p>
            </div>
          ) : (
            visibleCameras.map((cam) => (
            <div
              key={cam.id}
              onClick={() => {
                setSelectedCamId(cam.id);
                setGridLayout("1x1");
              }}
              className="cursor-pointer group relative aspect-video overflow-hidden rounded-xl border border-line bg-zinc-950 shadow-sm transition-all hover:border-accent"
            >
              {/* Header */}
              <div className="absolute top-0 inset-x-0 z-10 flex items-center justify-between p-2.5 bg-gradient-to-b from-black/80 to-transparent text-white">
                <span className="text-xs font-medium truncate">{cam.name}</span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    hasRecentMjpegFrameFor(cam.id) || hasRecentLivekitFrameFor(cam.id)
                      ? "bg-success animate-pulse"
                      : "bg-muted"
                  }`}
                />
              </div>

              {/* Feed Visual */}
              <div className="relative h-full w-full flex items-center justify-center">
                {livekitTracks[cam.id] ? (
                  <LiveKitVideoTile
                    track={livekitTracks[cam.id]}
                    onFrame={(timestamp) => noteLiveKitFrame(cam.id, timestamp)}
                    className="absolute inset-0 h-full w-full object-contain"
                  />
                ) : (cam.kind === "mobile" || cam.kind === "ip" || cam.kind === "webcam") ? (
                  <img
                    src={streamUrls[cam.id]}
                    alt=""
                    className="absolute inset-0 h-full w-full object-contain"
                    referrerPolicy="no-referrer"
                    onLoad={() => noteMjpegFrame(cam.id)}
                  />
                ) : null}
                <div className="absolute inset-0 bg-gradient-to-tr from-slate-900 to-zinc-900 flex items-center justify-center -z-10">
                  <Video className="h-10 w-10 text-white/10" />
                </div>

                {hasRecentMjpegFrameFor(cam.id) || hasRecentLivekitFrameFor(cam.id) ? (
                  <div className="relative z-10 text-center text-white/60">
                    <span className="rounded bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-ok backdrop-blur-md">
                      {livekitTracks[cam.id]
                        ? hasRecentLivekitFrameFor(cam.id)
                          ? "LIVEKIT LIVE"
                          : "CONNECTING"
                        : "MONITORING ACTIVE"}
                    </span>
                  </div>
                ) : (
                  <span className="relative z-10 rounded bg-black/60 px-2 py-0.5 text-[11px] text-muted">
                    OFFLINE
                  </span>
                )}
              </div>

              {/* Footer overlay */}
              <div className="absolute bottom-0 inset-x-0 z-10 flex items-center justify-between p-2 bg-gradient-to-t from-black/80 to-transparent text-[11px] text-white/70">
                <span>{cam.location_name || "Bay Zone"}</span>
                <span className="uppercase">{cam.kind}</span>
              </div>
            </div>
            ))
          )}
        </div>
      )}
      </>
      )}
    </div>
  );
}
