/**
 * Cameras Fleet Management & Multi-Camera Gateway.
 * Supports Laptop Webcams, Mobile Phone Cameras (via LAN Wi-Fi QR & Pairing URL), and CCTV/RTSP Streams.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import {
  AlertTriangle,
  Camera as CameraIcon,
  Check,
  CheckCircle2,
  Copy,
  Edit2,
  ExternalLink,
  Globe,
  Info,
  Loader2,
  MapPin,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  RotateCw,
  Smartphone,
  Trash2,
  Video,
  Wifi,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../lib/api";
import { useRealtimeEvents } from "../lib/realtime";
import PageHeader from "../components/PageHeader";
import { StatusBadge } from "../components/Badge";
import Modal from "../components/Modal";
import InputField from "../components/InputField";

const isUsableLanIpv4 = (value) => {
  const parts = value.trim().split(".");
  const octets = parts.map(Number);
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d+$/.test(part)) &&
    octets.every((octet) => octet >= 0 && octet <= 255) &&
    octets[0] !== 0 &&
    octets[0] !== 127 &&
    octets[0] < 224 &&
    !(octets[0] === 169 && octets[1] === 254)
  );
};

export default function Cameras() {
  const navigate = useNavigate();
  const [cameras, setCameras] = useState([]);
  const [zones, setZones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionBusyId, setActionBusyId] = useState(null);

  // Standard Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCam, setEditingCam] = useState(null);
  const [form, setForm] = useState({
    name: "",
    location_id: "",
    kind: "webcam",
    stream_url: "",
    confidence_threshold: 0.65,
  });
  const [busy, setBusy] = useState(false);

  // RTSP Validator inside Add/Edit
  const [testingRtsp, setTestingRtsp] = useState(false);
  const [rtspResult, setRtspResult] = useState(null);

  // Dedicated Mobile Camera Pairing Workflow Modal
  const [mobileModalOpen, setMobileModalOpen] = useState(false);
  const [mobileStep, setMobileStep] = useState("form"); // 'form' | 'connect'
  const [mobileForm, setMobileForm] = useState({
    name: "",
    location_id: "",
    description: "",
  });
  const [mobilePairingData, setMobilePairingData] = useState(null);
  const [mobileGenerating, setMobileGenerating] = useState(false);
  const [mobileStreamConnected, setMobileStreamConnected] = useState(false);
  const [copied, setCopied] = useState(false);
  const [livekitStatus, setLivekitStatus] = useState({ configured: false });

  // OldPhone CCTV (Android APK) state
  const [mobileMode, setMobileMode] = useState("oldphone"); // 'oldphone' | 'browser'
  const [oldphoneDevices, setOldphoneDevices] = useState([]);
  const [oldphoneIp, setOldphoneIp] = useState("");
  const [oldphoneConnecting, setOldphoneConnecting] = useState(false);
  const [oldphoneMsg, setOldphoneMsg] = useState("");
  const [oldphoneStatus, setOldphoneStatus] = useState(""); // 'success' | 'error' | 'info'

  // Local Network & LAN IP Configuration
  const [networkInfo, setNetworkInfo] = useState(null);
  const [selectedIp, setSelectedIp] = useState("");

  const pollTimerRef = useRef(null);
  const pollGenerationRef = useRef(0);
  const mobileHealthRef = useRef(false);

  const getPairingBaseUrl = () => {
    // 1. If an ngrok tunnel is active, prioritize it so mobile devices can access over valid HTTPS anywhere!
    if (networkInfo?.ngrok_url) {
      return networkInfo.ngrok_url.replace(/\/+$/, "");
    }

    if (!import.meta.env.DEV) return window.location.origin;

    // 2. If the user is currently viewing the page through a public tunnel domain (e.g. ngrok-free.app, trycloudflare.com)
    if (
      window.location.hostname.includes("ngrok") ||
      window.location.hostname.includes("loca.lt") ||
      window.location.hostname.includes("trycloudflare.com")
    ) {
      return window.location.origin;
    }

    const currentHost = isUsableLanIpv4(window.location.hostname)
      ? window.location.hostname
      : "";
    const host = selectedIp.trim() || networkInfo?.primary_lan_ip || currentHost;
    if (!host || !isUsableLanIpv4(host)) return "";

    const port = window.location.port || networkInfo?.frontend_port || 5173;
    return `${window.location.protocol}//${host}:${port}`;
  };

  const fetchData = useCallback(() => {
    Promise.all([
      api("/cameras"),
      api("/zones"),
      api("/livekit/status").catch(() => ({ configured: false })),
      api("/oldphone/devices").catch(() => ({ devices: [] })),
    ])
      .then(([cams, zList, lk, op]) => {
        setLivekitStatus(lk || { configured: false });
        setCameras(cams);
        setZones(zList || []);
        setOldphoneDevices(op?.devices || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useRealtimeEvents(["camera.status", "zone.updated"], fetchData);

  useEffect(() => {
    fetchData();
    const cameraStatusTimer = setInterval(() => {
      api("/cameras")
        .then((latestCameras) => {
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
    // Load local network parameters
    api("/network/info")
      .then((net) => {
        setNetworkInfo(net);
        if (net.primary_lan_ip && isUsableLanIpv4(net.primary_lan_ip)) {
          setSelectedIp(net.primary_lan_ip);
        } else if (isUsableLanIpv4(window.location.hostname)) {
          setSelectedIp(window.location.hostname);
        }
      })
      .catch(() => {});

    return () => {
      clearInterval(cameraStatusTimer);
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollGenerationRef.current += 1;
    };
  }, []);

  // Open generic modal with a specific kind preselected
  const openAddModalWithKind = (presetKind = "webcam") => {
    setEditingCam(null);
    setForm({
      name: "",
      location_id: zones[0]?.id || "",
      kind: presetKind,
      stream_url: "",
      confidence_threshold: 0.65,
    });
    setRtspResult(null);
    setModalOpen(true);
  };

  const openEditModal = (cam) => {
    setEditingCam(cam);
    setForm({
      name: cam.name,
      location_id: cam.location_id || "",
      kind: cam.kind,
      stream_url: "",
      confidence_threshold: cam.confidence_threshold,
    });
    setRtspResult(null);
    setModalOpen(true);
  };

  const handleSaveCamera = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        location_id: form.location_id ? Number(form.location_id) : null,
        kind: form.kind,
        confidence_threshold: Number(form.confidence_threshold),
        stream_url: form.stream_url ? form.stream_url.trim() : null,
      };

      if (editingCam) {
        await api(`/cameras/${editingCam.id}`, { method: "PUT", body: payload });
      } else {
        await api("/cameras", { method: "POST", body: payload });
      }

      setModalOpen(false);
      fetchData();
    } catch (err) {
      alert(err.message || "Failed to save camera.");
    } finally {
      setBusy(false);
    }
  };

  const testRtspStream = async () => {
    if (!form.stream_url) return;
    setTestingRtsp(true);
    setRtspResult(null);

    try {
      const res = await api("/streams/validate-camera", {
        method: "POST",
        body: { rtsp_url: form.stream_url.trim() },
      });
      setRtspResult(res);
    } catch (err) {
      setRtspResult({ ok: false, message: err.message || "Connection failed." });
    } finally {
      setTestingRtsp(false);
    }
  };

  const handleConnect = async (cam) => {
    setActionBusyId(cam.id);
    try {
      await api(`/cameras/${cam.id}/connect`, { method: "POST" });
      fetchData();
    } catch (err) {
      alert(err.message || "Failed to connect camera.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDisconnect = async (cam) => {
    setActionBusyId(cam.id);
    try {
      await api(`/cameras/${cam.id}/disconnect`, { method: "POST" });
      fetchData();
    } catch (err) {
      alert(err.message || "Failed to disconnect camera.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReconnect = async (cam) => {
    setActionBusyId(cam.id);
    try {
      await api(`/cameras/${cam.id}/reconnect`, { method: "POST" });
      fetchData();
    } catch (err) {
      alert(err.message || "Failed to reconnect camera.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDelete = async (camId) => {
    if (!confirm("Are you sure you want to remove this camera?")) return;
    try {
      await api(`/cameras/${camId}`, { method: "DELETE" });
      fetchData();
    } catch (err) {
      alert(err.message);
    }
  };

  // ── Dedicated Mobile Connection Workflow ──
  const openMobilePairingWorkflow = (existingCam = null) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    pollTimerRef.current = null;
    pollGenerationRef.current += 1;
    mobileHealthRef.current = false;
    setMobileStreamConnected(false);
    setCopied(false);

    // Refresh network info
    api("/network/info")
      .then((net) => {
        setNetworkInfo(net);
        if (net.primary_lan_ip && isUsableLanIpv4(net.primary_lan_ip)) {
          setSelectedIp(net.primary_lan_ip);
        }
      })
      .catch(() => {});

    if (existingCam) {
      // Connect existing mobile camera
      setMobileForm({
        name: existingCam.name,
        location_id: existingCam.location_id || "",
        description: "",
      });
      const baseUrl = getPairingBaseUrl();
      generateMobilePairingToken({
        camera_id: existingCam.id,
        ...(baseUrl ? { client_base_url: baseUrl } : {}),
      });
    } else {
      // New mobile camera entry
      setMobileStep("form");
      setMobileForm({
        name: "",
        location_id: zones[0]?.id || "",
        description: "",
      });
      setMobilePairingData(null);
      setMobileModalOpen(true);
    }
  };

  const handleMobileFormSubmit = (e) => {
    e.preventDefault();
    if (!mobileForm.name.trim()) return;

    const clientBaseUrl = getPairingBaseUrl();
    if (!clientBaseUrl) return;

    generateMobilePairingToken({
      name: mobileForm.name.trim(),
      location_id: mobileForm.location_id ? Number(mobileForm.location_id) : undefined,
      description: mobileForm.description.trim() || undefined,
      client_base_url: clientBaseUrl,
    });
  };

  const generateMobilePairingToken = async (payload) => {
    setMobileGenerating(true);
    setMobileModalOpen(true);
    try {
      const data = await api("/streams/mobile-pair", {
        method: "POST",
        body: payload,
      });
      setMobilePairingData(data);
      setMobileStep("connect");
      fetchData();

      // Start live health polling to confirm when the mobile camera stream actually connects!
      startStreamHealthPolling(data.camera_id);
    } catch (err) {
      alert(err.message || "Failed to generate mobile pairing token.");
    } finally {
      setMobileGenerating(false);
    }
  };

  const startStreamHealthPolling = (cameraId) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    const generation = ++pollGenerationRef.current;
    let inFlight = false;

    const poll = async () => {
      if (inFlight || generation !== pollGenerationRef.current) return;
      inFlight = true;
      try {
        const res = await api(`/streams/${cameraId}/connection-status`);
        if (generation !== pollGenerationRef.current) return;
        const connected = Boolean(res.stream_health?.active);
        if (mobileHealthRef.current !== connected) {
          mobileHealthRef.current = connected;
          setMobileStreamConnected(connected);
          fetchData();
        }
      } catch {
        if (generation === pollGenerationRef.current && mobileHealthRef.current) {
          mobileHealthRef.current = false;
          setMobileStreamConnected(false);
          fetchData();
        }
      } finally {
        inFlight = false;
      }
    };

    poll();
    pollTimerRef.current = setInterval(poll, 2000);
  };

  const handleConnectOldphone = async (e) => {
    e.preventDefault();
    if (!oldphoneIp.trim()) return;
    setOldphoneConnecting(true);
    setOldphoneMsg("");
    setOldphoneStatus("info");

    // Sanitize input (handles 'http://', '10.147.213.93.47801', '192.168.1.5:47801', etc.)
    let cleanIp = oldphoneIp.trim().replace(/^https?:\/\//i, "").split("/")[0];
    const parts = cleanIp.split(".");
    if (parts.length === 5 && parts.every((p) => /^\d+$/.test(p))) {
      cleanIp = `${parts.slice(0, 4).join(".")}:${parts[4]}`;
    }

    try {
      const res = await api("/oldphone/connect", {
        method: "POST",
        body: {
          host: cleanIp,
          name: mobileForm.name.trim() || undefined,
        },
      });
      if (res.connected) {
        setOldphoneStatus("success");
        setOldphoneMsg(`Connected to ${res.device?.name || cleanIp}! Stream is now live.`);
        fetchData();
      } else {
        setOldphoneStatus(res.message?.includes("Timed out") || res.message?.includes("refused") ? "error" : "info");
        setOldphoneMsg(res.message || "Connecting in background... Keep OldPhoneCCTV open on your phone.");
      }
    } catch (err) {
      setOldphoneStatus("error");
      setOldphoneMsg(err.message || "Could not connect to phone IP.");
    } finally {
      setOldphoneConnecting(false);
    }
  };

  // Use the URL returned by the backend so the QR and copied link always match.
  const computeActivePairingUrl = () => {
    return mobilePairingData?.pairing_url || "";
  };

  const copyPairingUrl = () => {
    const url = computeActivePairingUrl();
    if (!url) return;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const activePairingUrl = computeActivePairingUrl();

  return (
    <div className="space-y-6">
      {/* Header with explicit quick actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-main">Camera Fleet Management</h1>
          <p className="text-xs text-muted mt-1">
            Connect laptop webcams, multi-network LiveKit mobile cameras, and IP RTSP industrial streams.
            {livekitStatus.configured
              ? ` · LiveKit ready (${livekitStatus.room_name || "org room"})`
              : " · LiveKit not configured"}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => openMobilePairingWorkflow()}
            className="flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent hover:bg-accent/20 transition-colors shadow-sm"
          >
            <Smartphone className="h-4 w-4" />
            <span>Connect Mobile Camera</span>
          </button>

          <button
            onClick={() => openAddModalWithKind("webcam")}
            className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 transition-colors shadow-sm"
          >
            <Plus className="h-4 w-4" />
            <span>Add Camera</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
        </div>
      ) : cameras.length === 0 ? (
        /* Empty State */
        <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-elevated text-muted border border-line">
            <CameraIcon className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-main">No cameras connected yet.</h3>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-muted">
            Connect a camera source below to activate live AI workplace safety inspection, PPE compliance detection, and hazard tracking.
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={() => openAddModalWithKind("webcam")}
              className="flex items-center gap-2 rounded-lg border border-line bg-surface-elevated px-4 py-2.5 text-xs font-medium text-main hover:border-accent hover:text-accent transition-colors shadow-sm"
            >
              <Video className="h-4 w-4 text-accent" />
              <span>Connect Webcam</span>
            </button>

            <button
              onClick={() => openMobilePairingWorkflow()}
              className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-xs font-medium text-white hover:bg-accent/90 transition-colors shadow-sm"
            >
              <Smartphone className="h-4 w-4" />
              <span>Connect Mobile Camera</span>
            </button>

            <button
              onClick={() => openAddModalWithKind("ip")}
              className="flex items-center gap-2 rounded-lg border border-line bg-surface-elevated px-4 py-2.5 text-xs font-medium text-main hover:border-accent hover:text-accent transition-colors shadow-sm"
            >
              <Globe className="h-4 w-4 text-accent" />
              <span>Add CCTV / IP Camera</span>
            </button>
          </div>
        </div>
      ) : (
        /* Registered Camera Grid */
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cameras.map((cam) => (
            <div
              key={cam.id}
              className="rounded-xl border border-line bg-surface p-5 shadow-sm transition-all hover:border-accent/40 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="rounded-lg bg-accent/10 p-2 text-accent">
                    {cam.kind === "mobile" ? (
                      <Smartphone className="h-4 w-4" />
                    ) : cam.kind === "ip" ? (
                      <Globe className="h-4 w-4" />
                    ) : (
                      <Video className="h-4 w-4" />
                    )}
                  </span>
                  <StatusBadge status={cam.status} />
                </div>

                <h3 className="font-semibold text-main text-base">{cam.name}</h3>
                <p className="text-xs text-muted mt-1 flex items-center gap-1">
                  <MapPin className="h-3 w-3 shrink-0" />
                  {cam.location_name
                    ? `${cam.location_name}${cam.site_name ? ` (${cam.site_name})` : ""}`
                    : "Unassigned Zone"}
                </p>
                <p className="text-[11px] text-muted mt-1 truncate" title={cam.connection_source}>
                  Source: <span className="font-mono text-main">{cam.connection_source}</span>
                </p>

                {cam.required_ppe && cam.required_ppe.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {cam.required_ppe.map((ppe) => (
                      <span
                        key={ppe}
                        className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent"
                      >
                        {ppe}
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-4 grid grid-cols-2 gap-2 text-xs border-t border-line/60 pt-3 text-muted">
                  <div>
                    <span className="block text-[11px] text-muted">Camera Type</span>
                    <span className="font-medium text-main uppercase">{cam.kind}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-muted">Stream Health</span>
                    <span className={`font-medium ${cam.stream_active ? "text-ok" : "text-muted"}`}>
                      {cam.stream_active ? "Frames Active" : "No Frames"}
                    </span>
                  </div>
                </div>

                {/* Quick Action for Mobile Camera */}
                {cam.kind === "mobile" && (
                  <button
                    onClick={() => openMobilePairingWorkflow(cam)}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-accent/30 bg-accent/5 py-1.5 text-xs font-medium text-accent hover:bg-accent/10 transition-colors"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Show QR Pairing Code</span>
                  </button>
                )}
              </div>

              {/* Action Buttons */}
              <div className="mt-5 flex items-center justify-between gap-2 border-t border-line/60 pt-3 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    disabled={actionBusyId === cam.id}
                    onClick={() => (cam.status === "online" ? handleDisconnect(cam) : handleConnect(cam))}
                    className={`text-xs py-1 px-2.5 rounded-md border gap-1 inline-flex items-center transition-colors disabled:opacity-50 ${
                      cam.status === "online"
                        ? "text-danger hover:bg-danger/10 border-danger/30"
                        : "text-success hover:bg-success/10 border-success/30"
                    }`}
                    title={cam.status === "online" ? "Disconnect Camera" : "Connect Camera"}
                  >
                    <Power className="h-3.5 w-3.5" />
                    {actionBusyId === cam.id
                      ? "..."
                      : cam.status === "online"
                      ? "Disconnect"
                      : "Connect"}
                  </button>

                  <button
                    disabled={actionBusyId === cam.id}
                    onClick={() => handleReconnect(cam)}
                    className="text-xs py-1 px-2 rounded-md border border-line bg-surface-elevated text-muted hover:text-main hover:border-accent inline-flex items-center gap-1 disabled:opacity-50"
                    title="Reconnect Camera Stream"
                  >
                    <RotateCw className="h-3 w-3" />
                    <span>Reconnect</span>
                  </button>

                  <button
                    onClick={() => navigate(`/live?camera_id=${cam.id}`)}
                    className="text-xs py-1 px-2 rounded-md border border-line bg-surface-elevated text-muted hover:text-main hover:border-accent flex items-center gap-1"
                    title="View Live Stream"
                  >
                    <Video className="h-3 w-3 text-accent" />
                    <span>Live</span>
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => openEditModal(cam)}
                    className="rounded p-1.5 text-muted hover:bg-surface-elevated hover:text-main transition-colors"
                    aria-label="Edit Camera"
                  >
                    <Edit2 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(cam.id)}
                    className="rounded p-1.5 text-muted hover:bg-danger/10 hover:text-danger transition-colors"
                    aria-label="Delete Camera"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Add / Edit Camera Modal ── */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCam ? "Configure Camera Feed" : "Add New Camera"}
      >
        <form onSubmit={handleSaveCamera} className="space-y-4">
          <InputField
            id="name"
            label="Camera Identifier / Name"
            placeholder="e.g. Factory Entrance Overhead CAM"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />

          <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Assigned Monitoring Zone
            <select
              className="mt-1 block w-full rounded-lg border border-line bg-surface-elevated px-3 py-2 text-sm text-main shadow-sm focus:border-accent focus:outline-none"
              value={form.location_id}
              onChange={(e) => setForm({ ...form, location_id: e.target.value })}
            >
              <option value="">Unassigned (No PPE rules enforced)</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name} {z.site ? `(${z.site})` : ""}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Camera Source Type
            <select
              className="mt-1 block w-full rounded-lg border border-line bg-surface-elevated px-3 py-2 text-sm text-main shadow-sm focus:border-accent focus:outline-none"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
            >
              <option value="webcam">Integrated / USB Laptop Webcam</option>
              <option value="mobile">Mobile Phone Camera (QR Code / OldPhone)</option>
              <option value="ip">IP Camera / CCTV (RTSP / HTTP stream)</option>
            </select>
          </label>

          {/* RTSP Stream URL Input & Validator (shown when IP Camera is selected) */}
          {form.kind === "ip" && (
            <div className="space-y-2 rounded-lg border border-line bg-surface-elevated p-3">
              <InputField
                id="stream_url"
                label="RTSP / CCTV Stream URL"
                placeholder={
                  editingCam?.has_stream_url
                    ? "Leave blank to keep existing stream URL, or enter new URL"
                    : "rtsp://admin:password@192.168.1.100:554/live/ch0"
                }
                value={form.stream_url}
                onChange={(e) => setForm({ ...form, stream_url: e.target.value })}
                required={!editingCam?.has_stream_url}
              />

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-muted">Supports RTSP, HTTP-FLV, and ONVIF</span>
                <button
                  type="button"
                  disabled={!form.stream_url || testingRtsp}
                  onClick={testRtspStream}
                  className="flex items-center gap-1.5 rounded bg-surface px-2.5 py-1 text-xs font-medium text-main border border-line hover:border-accent hover:text-accent disabled:opacity-50"
                >
                  {testingRtsp ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                  <span>Test RTSP Stream</span>
                </button>
              </div>

              {rtspResult && (
                <div
                  className={`mt-2 flex items-center gap-2 rounded-md p-2 text-xs ${
                    rtspResult.ok
                      ? "border border-success/30 bg-success/10 text-success"
                      : "border border-danger/30 bg-danger/10 text-danger"
                  }`}
                >
                  {rtspResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                  )}
                  <span>
                    {rtspResult.message}
                    {rtspResult.resolution ? ` (Resolution: ${rtspResult.resolution})` : ""}
                  </span>
                </div>
              )}
            </div>
          )}

          <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Detection Sensitivity: {Math.round(form.confidence_threshold * 100)}%
            <input
              type="range"
              min="0.4"
              max="0.95"
              step="0.05"
              className="mt-1 w-full accent-accent cursor-pointer"
              value={form.confidence_threshold}
              onChange={(e) => setForm({ ...form, confidence_threshold: parseFloat(e.target.value) })}
            />
            <span className="text-[11px] font-normal text-muted block mt-1">
              Higher values eliminate false detections in complex industrial backgrounds.
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              className="rounded-lg border border-line bg-surface px-4 py-2 text-xs font-medium text-main hover:bg-surface-elevated"
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50"
              disabled={busy}
            >
              {busy ? "Saving..." : editingCam ? "Update Camera" : "Register Camera"}
            </button>
          </div>
        </form>
      </Modal>

      {/* ── Complete Mobile Phone Camera Pairing Workflow Modal ── */}
      <Modal
        isOpen={mobileModalOpen}
        onClose={() => {
          if (pollTimerRef.current) clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          pollGenerationRef.current += 1;
          setMobileModalOpen(false);
        }}
        title="Connect Smartphone Camera"
      >
        {mobileStep === "form" ? (
          <div className="space-y-4">
            {/* Mode Switcher: OldPhone CCTV Native App vs Browser QR */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface-elevated p-1">
              <button
                type="button"
                onClick={() => setMobileMode("oldphone")}
                className={`rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                  mobileMode === "oldphone"
                    ? "bg-accent text-white shadow-sm"
                    : "text-muted hover:text-main"
                }`}
              >
                OldPhone CCTV (Android App)
              </button>
              <button
                type="button"
                onClick={() => setMobileMode("browser")}
                className={`rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                  mobileMode === "browser"
                    ? "bg-accent text-white shadow-sm"
                    : "text-muted hover:text-main"
                }`}
              >
                Browser QR (HTTPS Tunnel)
              </button>
            </div>

            {mobileMode === "oldphone" ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-xs space-y-1.5">
                  <div className="font-semibold text-success flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>Recommended: Native H.264 Wi-Fi Streaming (No HTTPS Required)</span>
                  </div>
                  <p className="text-muted leading-relaxed">
                    Uses <strong className="text-main">OldPhoneCCTV.apk</strong> on Android to stream hardware H.264 video directly to SafeGuard AI over Wi-Fi, with automatic PPE helmet &amp; vest detection.
                  </p>
                </div>

                {/* Step 1: Install APK */}
                <div className="flex items-center gap-4 rounded-xl border border-line bg-surface-elevated p-3">
                  <div className="rounded-lg bg-white p-2 shrink-0">
                    <QRCodeSVG
                      value="https://github.com/AmitSaha9928/old-phone-cctv/releases/latest"
                      size={76}
                    />
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="font-semibold text-main">1. Install OldPhoneCCTV.apk on Android</div>
                    <p className="text-[11px] text-muted">
                      Scan QR on your Android phone to download the APK, open it, and tap <strong>Start camera</strong>. Keep phone &amp; PC on the same Wi-Fi.
                    </p>
                    <a
                      href="https://github.com/AmitSaha9928/old-phone-cctv/releases/latest"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block text-[11px] font-medium text-accent hover:underline"
                    >
                      Download OldPhoneCCTV.apk →
                    </a>
                  </div>
                </div>

                {/* Step 2: Auto-discovered devices */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-main">2. Discovered Android Phones</span>
                    <button
                      type="button"
                      onClick={fetchData}
                      className="text-[11px] text-accent hover:underline"
                    >
                      Refresh
                    </button>
                  </div>
                  {oldphoneDevices.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line p-3 text-[11px] text-muted text-center">
                      Listening for phones on Wi-Fi (UDP 47800)... If your router blocks broadcast, enter the phone IP below.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {oldphoneDevices.map((dev) => (
                        <div
                          key={dev.id}
                          className="flex items-center justify-between rounded-lg border border-line bg-surface-elevated px-3 py-2 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-main flex items-center gap-2">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  dev.connected ? "bg-success animate-pulse" : "bg-warning"
                                }`}
                              />
                              {dev.name}
                            </div>
                            <div className="text-[11px] text-muted font-mono">
                              {dev.addr || "Wi-Fi"}
                              {dev.status?.fps ? ` · ${dev.status.fps} fps` : ""}
                              {dev.status?.bat != null ? ` · ${dev.status.bat}% bat` : ""}
                            </div>
                          </div>
                          {dev.connected && dev.camera_id ? (
                            <Link
                              to="/live"
                              onClick={() => setMobileModalOpen(false)}
                              className="rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent/90"
                            >
                              Watch Live
                            </Link>
                          ) : (
                            <span className="text-[11px] text-warning font-medium">
                              {dev.connected ? "Online" : "Connecting..."}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Step 3: Manual IP Connect */}
                <form onSubmit={handleConnectOldphone} className="space-y-2 border-t border-line pt-3">
                  <label className="block text-[11px] font-medium text-muted">
                    Or Connect Manually by Phone Wi-Fi IP (port 47801)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={oldphoneIp}
                      onChange={(e) => setOldphoneIp(e.target.value)}
                      placeholder="e.g. 192.168.1.42"
                      className="flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 font-mono text-xs text-main focus:border-accent focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!oldphoneIp.trim() || oldphoneConnecting}
                      className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50"
                    >
                      {oldphoneConnecting ? "Connecting..." : "Connect IP"}
                    </button>
                  </div>
                  {oldphoneMsg && (
                    <div
                      className={`rounded-lg p-2 text-[11px] border ${
                        oldphoneStatus === "success"
                          ? "border-success/30 bg-success/10 text-success"
                          : oldphoneStatus === "error"
                          ? "border-danger/30 bg-danger/10 text-danger"
                          : "border-accent/30 bg-accent/10 text-accent"
                      }`}
                    >
                      {oldphoneMsg}
                    </div>
                  )}
                </form>

                <div className="flex justify-end pt-2 border-t border-line">
                  <button
                    type="button"
                    className="rounded-lg border border-line bg-surface px-4 py-2 text-xs font-medium text-main hover:bg-surface-elevated"
                    onClick={() => setMobileModalOpen(false)}
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              /* Browser QR Mode (existing workflow) */
              <form onSubmit={handleMobileFormSubmit} className="space-y-4">
                <p className="text-xs text-muted">
                  Stream from any phone browser (Android or iOS). Requires HTTPS via Cloudflare Tunnel or ngrok.
                </p>

            <InputField
              id="mobile_name"
              label="Camera Name (Required)"
              placeholder="e.g. Entry Gate Mobile Cam"
              value={mobileForm.name}
              onChange={(e) => setMobileForm({ ...mobileForm, name: e.target.value })}
              required
            />

            <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
              Assigned Monitoring Zone (Optional)
              <select
                className="mt-1 block w-full rounded-lg border border-line bg-surface-elevated px-3 py-2 text-sm text-main shadow-sm focus:border-accent focus:outline-none"
                value={mobileForm.location_id}
                onChange={(e) => setMobileForm({ ...mobileForm, location_id: e.target.value })}
              >
                <option value="">Unassigned</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name} {z.site ? `(${z.site})` : ""}
                  </option>
                ))}
              </select>
            </label>

            <InputField
              id="mobile_desc"
              label="Camera Description (Optional)"
              placeholder="e.g. Handheld safety inspection stream"
              value={mobileForm.description}
              onChange={(e) => setMobileForm({ ...mobileForm, description: e.target.value })}
            />

            {/* Local Network & ngrok Tunnel Status Banner */}
            <div className="rounded-xl border border-line bg-surface-elevated p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-main flex items-center gap-1.5">
                  <Globe className="h-4 w-4 text-accent" />
                  Mobile Connection Gateway
                </span>
                <span className="text-[11px] text-accent font-medium">
                  {networkInfo?.ngrok_url ? "ngrok HTTPS Active" : networkInfo?.primary_lan_ip ? "Wi-Fi LAN Auto" : "Manual"}
                </span>
              </div>

              {networkInfo?.ngrok_url ? (
                <div className="rounded-lg border border-success/30 bg-success/10 p-2.5 text-[11px] text-success space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Public HTTPS ngrok Tunnel Detected!</span>
                  </div>
                  <p className="text-white/80 leading-relaxed font-sans">
                    Your phone will connect through trusted HTTPS domain:{" "}
                    <code className="text-success font-mono font-bold">{networkInfo.ngrok_url}</code>.
                    No certificate installation or Wi-Fi restrictions needed!
                  </p>
                </div>
              ) : (
                <>
                  {import.meta.env.DEV && (
                    <div>
                      <label className="block text-[11px] font-medium text-muted mb-1">
                        Laptop Wi-Fi IPv4 Address
                      </label>
                      <input
                        type="text"
                        value={selectedIp}
                        onChange={(e) => setSelectedIp(e.target.value)}
                        placeholder="Find this in ipconfig (Windows)"
                        className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 font-mono text-xs text-main focus:border-accent focus:outline-none"
                      />
                    </div>
                  )}

                  <p className="text-[11px] text-muted">
                    {getPairingBaseUrl()
                      ? <>Your phone will open <code className="text-accent font-mono font-medium">{getPairingBaseUrl()}</code>.</>
                      : "Enter the laptop's Wi-Fi IPv4 address or run ngrok to create an HTTPS link."}
                  </p>

                  <div className="rounded-lg border border-line bg-surface p-2.5 text-[11px] text-muted">
                    <span className="font-semibold text-main">Tip: For instant trusted HTTPS (even outside local Wi-Fi), run:</span>
                    <code className="block mt-1 font-mono text-accent bg-surface-elevated p-1.5 rounded text-[10px]">
                      cloudflared tunnel --url http://localhost:5173
                    </code>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button
                type="button"
                className="rounded-lg border border-line bg-surface px-4 py-2 text-xs font-medium text-main hover:bg-surface-elevated"
                onClick={() => setMobileModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!mobileForm.name.trim() || mobileGenerating || !getPairingBaseUrl()}
                className="rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50 flex items-center gap-1.5"
              >
                {mobileGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Generating...</span>
                  </>
                ) : (
                  <>
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Generate Connection QR</span>
                  </>
                )}
              </button>
            </div>
          </form>
            )}
          </div>
        ) : (
          /* Step 2: Connection Interface (Method A: QR Code & Method B: Connection Link) */
          <div className="space-y-4">
            {/* Live stream status banner confirming actual connection */}
            <div
              className={`flex items-center gap-2 rounded-xl p-3 text-xs font-medium transition-all ${
                mobileStreamConnected
                  ? "border border-success/40 bg-success/10 text-success"
                  : "border border-accent/30 bg-accent/5 text-accent"
              }`}
            >
              {mobileStreamConnected ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-success flex-shrink-0" />
                  <div>
                    <span className="font-semibold">Stream Connected & Verified!</span>
                    <p className="text-[11px] opacity-80">Mobile phone is currently transmitting live video frames to AISafeguard.</p>
                  </div>
                </>
              ) : (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-accent flex-shrink-0" />
                  <div>
                    <span className="font-semibold">Awaiting Live Video Stream...</span>
                    <p className="text-[11px] opacity-80">Camera will automatically mark online once video frames are received.</p>
                  </div>
                </>
              )}
            </div>

            {/* Active mobile address */}
            <div className="flex items-center justify-between text-xs border border-line rounded-lg px-3 py-1.5 bg-surface-elevated">
              <span className="text-muted flex items-center gap-1 text-[11px]">
                <Wifi className="h-3 w-3 text-accent" />
                Network Address:
              </span>
              <div className="flex items-center gap-2 font-mono text-[11px] text-main">
                <span>{mobilePairingData?.base_url || "Unavailable"}</span>
              </div>
            </div>

            {/* QR Code Container */}
            <div className="flex flex-col items-center justify-center rounded-xl border border-line bg-surface-elevated p-5 text-center">
              {activePairingUrl ? (
                <>
                  <div className="rounded-xl bg-white p-3 shadow-md">
                    <QRCodeSVG
                      value={activePairingUrl}
                      size={200}
                      level="H"
                      includeMargin={false}
                    />
                  </div>

                  <div className="mt-3 text-xs font-medium text-main">
                    Camera Channel: <span className="text-accent">{mobilePairingData?.camera_name}</span>
                  </div>

                  <p className="mt-1 text-[11px] text-muted">
                    {mobilePairingData?.livekit_enabled || livekitStatus.configured
                      ? "LiveKit WebRTC enabled: phones can join from different networks. Open the pairing page over HTTPS, then Start Live Video."
                      : "Scan with your smartphone camera while connected to the same Wi-Fi."}
                  </p>
                  {(mobilePairingData?.livekit_enabled || livekitStatus.configured) && (
                    <p className="mt-1 text-[11px] text-accent font-medium">
                      Camera ID {mobilePairingData?.camera_id} · room {mobilePairingData?.livekit?.room_name || livekitStatus.room_name}
                    </p>
                  )}

                  {/* Method B: Direct Connection Link */}
                  <div className="mt-4 flex w-full items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={activePairingUrl}
                      className="flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-muted focus:outline-none"
                    />
                    <button
                      onClick={copyPairingUrl}
                      className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-main hover:bg-surface-elevated"
                    >
                      {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copied ? "Copied" : "Copy Link"}</span>
                    </button>
                  </div>

                  <div className="mt-3 flex w-full justify-center">
                    <a
                      href={activePairingUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                    >
                      <span>Open mobile transmitter in a test tab</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </>
              ) : (
                <div className="py-6 text-xs text-danger">No pairing data available.</div>
              )}
            </div>

            {/* Helpful connection checklist */}
            <div className="rounded-lg border border-line/60 bg-surface p-3 text-[11px] text-muted space-y-1">
              <p className="font-semibold text-main flex items-center gap-1">
                <Info className="h-3 w-3 text-accent" /> Connection Checklist:
              </p>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>
                  {livekitStatus.configured
                    ? "With LiveKit, phones do not need the same Wi-Fi as the laptop for media — they only need HTTPS access to this pairing page."
                    : "Ensure phone and laptop are connected to the same Wi-Fi SSID."}
                </li>
                <li>For live video, open the link over HTTPS using a certificate trusted by your phone, then allow camera access.</li>
                <li>Give each phone a unique camera name and location before generating the QR.</li>
                <li>If the page will not open, check the laptop IPv4, TCP 5173 firewall access, Wi-Fi client isolation, or use ngrok/deployed HTTPS.</li>
              </ul>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-line">
              <button
                type="button"
                onClick={() => setMobileStep("form")}
                className="text-xs text-muted hover:text-main"
              >
                ← Back to Details
              </button>

              <button
                onClick={() => {
                  if (pollTimerRef.current) clearInterval(pollTimerRef.current);
                  pollTimerRef.current = null;
                  pollGenerationRef.current += 1;
                  setMobileModalOpen(false);
                  fetchData();
                }}
                className="rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
