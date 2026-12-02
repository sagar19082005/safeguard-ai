/**
 * Video Safety Analysis — Frame-by-frame AI timeline inspection for PPE compliance and hazard detection.
 */

import { useState, useRef, useEffect } from "react";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Download,
  Film,
  HardHat,
  Loader2,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  Upload,
  User,
  Users,
  Video,
} from "lucide-react";
import { api } from "../lib/api";
import PageHeader from "../components/PageHeader";
import { SeverityBadge } from "../components/Badge";

const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

export default function VideoAnalysis() {
  const [file, setFile] = useState(null);
  const [videoSrc, setVideoSrc] = useState(null);
  const [taskId, setTaskId] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [filterSeverity, setFilterSeverity] = useState("all");
  const [zones, setZones] = useState([]);
  const [selectedZoneId, setSelectedZoneId] = useState("");
  const [checkHelmet, setCheckHelmet] = useState(true);
  const [checkVest, setCheckVest] = useState(true);

  const videoRef = useRef(null);
  const pollTimerRef = useRef(null);

  useEffect(() => {
    api("/zones")
      .then((z) => setZones(z || []))
      .catch(() => {});
  }, []);

  // Clear polling on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  const handleZoneChange = (zId) => {
    setSelectedZoneId(zId);
    if (!zId) return;
    const z = zones.find((item) => String(item.id) === String(zId));
    if (z) {
      setCheckHelmet(z.ppe_requirements.some((r) => r.code === "helmet" && r.required));
      setCheckVest(z.ppe_requirements.some((r) => r.code === "vest" && r.required));
    }
  };

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0];
    if (!selected) return;

    const validTypes = ["video/mp4", "video/webm", "video/quicktime", "video/x-msvideo", "video/avi", "video/x-matroska"];
    if (!validTypes.includes(selected.type) && !selected.name.match(/\.(mp4|mov|avi|webm|mkv)$/i)) {
      setError("Please select a supported video file (MP4, MOV, AVI, WEBM, or MKV).");
      return;
    }

    if (selected.size > MAX_VIDEO_BYTES) {
      setError("Video file exceeds the 150MB maximum upload size.");
      return;
    }

    setFile(selected);
    setError("");
    setReport(null);
    setTaskId(null);
    setProgress(0);
    setVideoSrc(URL.createObjectURL(selected));
  };

  const uploadAndAnalyze = async (targetFile) => {
    const fileToUpload = targetFile || file;
    if (!fileToUpload) return;

    setProcessing(true);
    setError("");
    setReport(null);
    setProgress(5);

    const requiredList = [];
    if (checkHelmet) requiredList.push("helmet");
    if (checkVest) requiredList.push("vest");

    const formData = new FormData();
    formData.append("file", fileToUpload);
    if (selectedZoneId) {
      formData.append("zone_id", String(selectedZoneId));
    } else {
      formData.append("required_ppe", requiredList.join(","));
    }

    try {
      const res = await api("/analysis/video", {
        method: "POST",
        form: formData,
      });

      setTaskId(res.task_id);
      if (res.video_url) {
        // Set server video url if local object url wasn't set
        if (!videoSrc) setVideoSrc(res.video_url);
      }

      // Start polling status
      pollTaskStatus(res.task_id);
    } catch (err) {
      setError(err.message || "Failed to upload video for analysis.");
      setProcessing(false);
    }
  };

  const pollTaskStatus = (id) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);

    pollTimerRef.current = setInterval(async () => {
      try {
        const task = await api(`/analysis/video/${id}/status`);
        setProgress(task.progress || 0);

        if (task.status === "completed") {
          clearInterval(pollTimerRef.current);
          setProcessing(false);
          setReport(task.result);
          if (task.video_url) setVideoSrc(task.video_url);
        } else if (task.status === "failed") {
          clearInterval(pollTimerRef.current);
          setProcessing(false);
          setError(task.error || "Video analysis encountered an error.");
        }
      } catch (err) {
        clearInterval(pollTimerRef.current);
        setProcessing(false);
        setError("Lost connection to analysis worker.");
      }
    }, 1500);
  };

  const seekTo = (seconds) => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, seconds);
      videoRef.current.play();
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
      if (videoRef.current.duration && !isNaN(videoRef.current.duration)) {
        setDuration(videoRef.current.duration);
      }
    }
  };

  const filteredEvents = (report?.events_timeline || []).filter((ev) => {
    if (filterSeverity === "all") return true;
    return ev.severity === filterSeverity;
  });

  const activeDetectionFrame = (report?.detections_timeline || []).reduce(
    (closest, frame) =>
      !closest || Math.abs(frame.seconds - currentTime) < Math.abs(closest.seconds - currentTime)
        ? frame
        : closest,
    null
  );

  const exportReport = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aisafeguard-video-report-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Video Safety Analysis"
        description="Analyze uploaded video frames for people, helmet status, and timestamped safety findings."
      >
        {report && (
          <button
            onClick={exportReport}
            className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-main hover:bg-surface-elevated"
          >
            <Download className="h-4 w-4" />
            Export Audit Report
          </button>
        )}
      </PageHeader>

      {/* Video Upload & Policy */}
      <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-4 text-xs border-b border-line pb-3">
          <label className="flex items-center gap-2">
            <span className="font-semibold text-muted uppercase tracking-wider">Zone Policy:</span>
            <select
              value={selectedZoneId}
              onChange={(e) => handleZoneChange(e.target.value)}
              className="rounded-lg border border-line bg-surface-elevated px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="">Custom PPE Selection</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={checkHelmet}
              disabled={!!selectedZoneId}
              onChange={(e) => setCheckHelmet(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-line text-accent"
            />
            <span>Require Helmet</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={checkVest}
              disabled={!!selectedZoneId}
              onChange={(e) => setCheckVest(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-line text-accent"
            />
            <span>Require Safety Vest</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-6">
          {/* File Picker */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
              Select Video File (MP4, MOV, AVI)
            </label>
            <div className="mt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-surface-elevated px-4 py-3 text-sm font-medium text-main hover:border-accent hover:text-accent">
                <Upload className="h-4 w-4" />
                <span>{file ? file.name : "Choose video from computer"}</span>
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/avi,video/webm"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>

              <button
                disabled={!file || processing}
                onClick={() => uploadAndAnalyze()}
                className="flex items-center justify-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-medium text-white shadow-sm hover:bg-accent/90 disabled:opacity-50"
              >
                {processing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Analyzing...</span>
                  </>
                ) : (
                  <>
                    <Film className="h-4 w-4" />
                    <span>Run AI Analysis</span>
                  </>
                )}
              </button>
            </div>
            <p className="mt-2 text-xs text-muted">
              Frames are sampled once per second; model boxes and confidence overlays update at each sampled frame.
            </p>
          </div>

        </div>

        {/* Progress Bar */}
        {processing && (
          <div className="mt-5 space-y-2 border-t border-line pt-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                Processing video frames with computer vision pipeline...
              </span>
              <span className="font-semibold text-main">{progress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-elevated">
              <div
                className="h-full bg-accent transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Error message */}
        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-2.5 text-xs text-danger">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Main Analysis Workspace */}
      {report && (
        <div className="space-y-6">
          {/* Top Metric Cards */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">Compliance Score</span>
                <Award
                  className={`h-4 w-4 ${
                    report.overall_compliance_score >= 85
                      ? "text-success"
                      : report.overall_compliance_score >= 70
                      ? "text-warning"
                      : "text-danger"
                  }`}
                />
              </div>
              <p
                className={`mt-2 text-2xl font-bold ${
                  report.overall_compliance_score >= 85
                    ? "text-success"
                    : report.overall_compliance_score >= 70
                    ? "text-warning"
                    : "text-danger"
                }`}
              >
                {report.overall_compliance_score}%
              </p>
              <span className="text-[11px] text-muted">Across active frames</span>
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">Frames Sampled</span>
                <Film className="h-4 w-4 text-accent" />
              </div>
              <p className="mt-2 text-2xl font-bold text-main">{report.total_frames_analyzed}</p>
              <span className="text-[11px] text-muted">{report.video_duration_seconds}s total footage</span>
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">Peak Personnel</span>
                <Users className="h-4 w-4 text-accent" />
              </div>
              <p className="mt-2 text-2xl font-bold text-main">{report.max_simultaneous_workers}</p>
              <span className="text-[11px] text-muted">Simultaneous workers</span>
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">Safety Infractions</span>
                <ShieldAlert
                  className={`h-4 w-4 ${
                    report.total_violations_recorded > 0 ? "text-danger" : "text-success"
                  }`}
                />
              </div>
              <p
                className={`mt-2 text-2xl font-bold ${
                  report.total_violations_recorded > 0 ? "text-danger" : "text-success"
                }`}
              >
                {report.total_violations_recorded}
              </p>
              <span className="text-[11px] text-muted">Unique events tracked</span>
            </div>
          </div>

          {/* Interactive Player & Timeline Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Video Player Column */}
            <div className="space-y-4 lg:col-span-7">
              <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
                <div className="border-b border-line bg-surface-elevated px-4 py-2.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-main flex items-center gap-2">
                    <Video className="h-3.5 w-3.5 text-accent" />
                    Video Playback & Timeline Markers
                  </span>
                  <span className="font-mono text-xs text-muted">
                    {Math.floor(currentTime / 60)}:
                    {Math.floor(currentTime % 60)
                      .toString()
                      .padStart(2, "0")}{" "}
                    /{" "}
                    {Math.floor((duration || report.video_duration_seconds) / 60)}:
                    {Math.floor((duration || report.video_duration_seconds) % 60)
                      .toString()
                      .padStart(2, "0")}
                  </span>
                </div>

                <div className="relative aspect-video bg-black flex items-center justify-center">
                  {videoSrc ? (
                    <>
                      <video
                        ref={videoRef}
                        src={videoSrc}
                        controls
                        onTimeUpdate={handleTimeUpdate}
                        className="h-full w-full object-contain"
                      />
                      {activeDetectionFrame && (
                        <>
                          <svg
                            className="pointer-events-none absolute inset-0 h-full w-full"
                            viewBox={`0 0 ${activeDetectionFrame.width} ${activeDetectionFrame.height}`}
                            preserveAspectRatio="xMidYMid meet"
                            role="img"
                            aria-label="Model detections at the current video time"
                          >
                            {activeDetectionFrame.detections.map((detection, index) => {
                              const { x, y, w, h } = detection.box;
                              const helmetStatus = detection.helmet_status;
                              const color = detection.label === "vest"
                                ? "#06b6d4"
                                : helmetStatus === "on"
                                ? "#22c55e"
                                : helmetStatus === "off"
                                ? "#ef4444"
                                : "#f59e0b";
                              const label = detection.label === "person"
                                ? `Person ${Math.round(detection.confidence * 100)}% ${helmetStatus === "on" ? "H+" : helmetStatus === "off" ? "H-" : "H?"}${detection.helmet_confidence == null ? "" : ` ${Math.round(detection.helmet_confidence * 100)}%`}`
                                : detection.label === "head"
                                ? `Head ${Math.round(detection.confidence * 100)}%`
                                : `Vest ${Math.round(detection.confidence * 100)}%`;
                              const labelY = Math.max(0, y - 25);
                              return (
                                <g key={`${detection.label}-${index}`}>
                                  <rect
                                    x={x}
                                    y={y}
                                    width={w}
                                    height={h}
                                    fill="none"
                                    stroke={color}
                                    strokeWidth={Math.max(2, activeDetectionFrame.width / 400)}
                                  />
                                  <rect
                                    x={x}
                                    y={labelY}
                                    width={Math.min(activeDetectionFrame.width - x, Math.max(w, label.length * 8))}
                                    height={24}
                                    fill={color}
                                  />
                                  <text
                                    x={x + 4}
                                    y={labelY + 17}
                                    fill="white"
                                    fontSize={Math.max(14, activeDetectionFrame.width / 80)}
                                    fontWeight="bold"
                                  >
                                    {label}
                                  </text>
                                </g>
                              );
                            })}
                          </svg>
                          <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[10px] text-white">
                            H+/H-/H? = helmet on/off/unknown · green/red/amber = helmet status
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <div className="text-center p-6">
                      <Film className="mx-auto h-12 w-12 text-muted/40" />
                      <p className="mt-2 text-sm text-muted">Video stream preview loaded from analysis worker</p>
                      <p className="text-xs text-muted/60">Click any violation timeline card below to jump to timestamp</p>
                    </div>
                  )}
                </div>

                {/* Visual Timeline Scrub Bar with Markers */}
                <div className="p-4 border-t border-line bg-surface">
                  <div className="flex items-center justify-between text-xs text-muted mb-1.5">
                    <span className="font-medium text-main">Violation Hot-Spots</span>
                    <span>Click markers to seek</span>
                  </div>

                  <div className="relative h-6 rounded-md bg-surface-elevated cursor-pointer overflow-hidden border border-line">
                    {/* Playhead indicator */}
                    {duration > 0 && (
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-accent z-10"
                        style={{
                          left: `${(currentTime / duration) * 100}%`,
                        }}
                      />
                    )}

                    {/* Timeline Event Flags */}
                    {report.events_timeline.map((ev, i) => {
                      const totalSecs = report.video_duration_seconds || 1;
                      const leftPercent = Math.min(95, Math.max(2, (ev.start_seconds / totalSecs) * 100));
                      const widthPercent = Math.max(
                        3,
                        ((ev.end_seconds - ev.start_seconds) / totalSecs) * 100
                      );

                      const bg =
                        ev.severity === "critical"
                          ? "bg-danger"
                          : ev.severity === "high"
                          ? "bg-warning"
                          : "bg-amber-400";

                      return (
                        <div
                          key={i}
                          title={`${ev.label} (${ev.start_time})`}
                          onClick={() => seekTo(ev.start_seconds)}
                          className={`absolute top-1 bottom-1 ${bg} rounded opacity-80 hover:opacity-100 transition-opacity cursor-pointer`}
                          style={{
                            left: `${leftPercent}%`,
                            width: `${widthPercent}%`,
                          }}
                        />
                      );
                    })}
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
                    <span>00:00</span>
                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-danger inline-block" /> Critical
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-warning inline-block" /> High
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-400 inline-block" /> Medium
                      </span>
                    </div>
                    <span>
                      {Math.floor(report.video_duration_seconds / 60)}:
                      {Math.floor(report.video_duration_seconds % 60)
                        .toString()
                        .padStart(2, "0")}
                    </span>
                  </div>
                </div>
              </div>

              {/* AI Assessment Commentary */}
              <div className="rounded-xl border border-line bg-surface p-4">
                <h4 className="text-xs font-semibold text-main uppercase tracking-wider flex items-center gap-2">
                  <Shield className="h-4 w-4 text-accent" />
                  AI Summary & Compliance Diagnostics
                </h4>
                <p className="mt-2 text-xs leading-relaxed text-muted">{report.summary}</p>

                <div className="mt-4 space-y-2 border-t border-line pt-3">
                  <span className="text-[11px] font-semibold text-main uppercase tracking-wider">
                    Recommended Corrective Actions
                  </span>
                  <ul className="space-y-1.5">
                    {report.recommendations.map((rec, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-muted">
                        <CheckCircle2 className="h-3.5 w-3.5 text-accent mt-0.5 flex-shrink-0" />
                        <span>{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {/* Timeline Events Column */}
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-xl border border-line bg-surface p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-semibold text-main uppercase tracking-wider flex items-center gap-2">
                    <Clock className="h-4 w-4 text-accent" />
                    Timeline Events ({filteredEvents.length})
                  </h4>

                  <select
                    value={filterSeverity}
                    onChange={(e) => setFilterSeverity(e.target.value)}
                    className="rounded-md border border-line bg-surface-elevated px-2 py-1 text-xs text-main"
                  >
                    <option value="all">All Severities</option>
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                  </select>
                </div>

                {filteredEvents.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted">
                    <CheckCircle2 className="mx-auto h-8 w-8 text-success/60 mb-2" />
                    No violations found for current filter criteria.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                    {filteredEvents.map((ev, i) => (
                      <div
                        key={i}
                        className="group flex flex-col justify-between rounded-lg border border-line bg-surface-elevated p-3 hover:border-accent/50 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent">
                              {ev.start_time} - {ev.end_time}
                            </span>
                            <SeverityBadge severity={ev.severity} />
                          </div>

                          <button
                            onClick={() => seekTo(ev.start_seconds)}
                            className="flex items-center gap-1 rounded bg-surface px-2 py-1 text-[11px] font-medium text-main border border-line hover:border-accent hover:text-accent"
                          >
                            <Play className="h-3 w-3" />
                            Jump
                          </button>
                        </div>

                        <div className="mt-2">
                          <p className="text-xs font-medium text-main">{ev.label}</p>
                          <div className="mt-1 flex items-center gap-3 text-[11px] text-muted">
                            <span className="flex items-center gap-1">
                              <User className="h-3 w-3" />
                              Person #{ev.worker_id}
                            </span>
                            <span className="flex items-center gap-1">
                              <HardHat className="h-3 w-3" />
                              Item: {ev.item}
                            </span>
                            <span>{ev.occurrence_count} frames</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
