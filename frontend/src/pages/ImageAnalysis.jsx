/**
 * Image Safety Analysis — Computer vision inspection for people, safety helmets, and safety vests.
 */

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Upload,
} from "lucide-react";
import { api } from "../lib/api";
import PageHeader from "../components/PageHeader";
import { SeverityBadge } from "../components/Badge";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export default function ImageAnalysis() {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [zones, setZones] = useState([]);
  const [selectedZoneId, setSelectedZoneId] = useState("");
  const [checkHelmet, setCheckHelmet] = useState(true);
  const [checkVest, setCheckVest] = useState(true);
  const [confidence, setConfidence] = useState(0.5);
  const analysisRequest = useRef(0);

  useEffect(() => {
    api("/zones")
      .then((z) => setZones(z || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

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
    e.target.value = "";
    if (!selected) return;

    if (selected.type && !selected.type.startsWith("image/")) {
      analysisRequest.current += 1;
      setFile(null);
      setPreviewUrl(null);
      setReport(null);
      setAnalyzing(false);
      setError("Please select a valid image file (JPEG, PNG, WEBP, BMP, GIF, TIFF).");
      return;
    }

    if (selected.size > MAX_IMAGE_BYTES) {
      analysisRequest.current += 1;
      setFile(null);
      setPreviewUrl(null);
      setReport(null);
      setAnalyzing(false);
      setError("Image file exceeds the 15MB size limit.");
      return;
    }

    setFile(selected);
    setError("");
    setReport(null);
    setPreviewUrl(URL.createObjectURL(selected));
    runAnalysis(selected);
  };

  const runAnalysis = async (imageFile) => {
    const target = imageFile || file;
    if (!target) return;

    const requestId = ++analysisRequest.current;
    setAnalyzing(true);
    setError("");

    const requiredList = [];
    if (checkHelmet) requiredList.push("helmet");
    if (checkVest) requiredList.push("vest");

    const formData = new FormData();
    formData.append("file", target);
    formData.append("confidence_threshold", String(confidence));
    if (selectedZoneId) {
      formData.append("zone_id", String(selectedZoneId));
    } else {
      formData.append("required_ppe", requiredList.join(","));
    }

    try {
      const res = await api("/analysis/image", {
        method: "POST",
        form: formData,
      });
      if (requestId === analysisRequest.current) setReport(res);
    } catch (err) {
      if (requestId === analysisRequest.current) {
        setError(err.message || "Image analysis failed.");
      }
    } finally {
      if (requestId === analysisRequest.current) setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Image Safety Analysis"
        description="Upload an image to run real PPE detection for people, safety helmets, and safety vests."
      />

      {/* ── Detection Options Bar ── */}
      <div className="rounded-xl border border-line bg-surface p-4 flex flex-wrap items-center gap-4 text-xs">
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

        <div className="flex items-center gap-3">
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

        <label className="flex items-center gap-2 ml-auto">
          <span className="text-muted">Confidence: {Math.round(confidence * 100)}%</span>
          <input
            type="range"
            min="0.35"
            max="0.9"
            step="0.05"
            value={confidence}
            onChange={(e) => setConfidence(parseFloat(e.target.value))}
            className="w-24 accent-accent cursor-pointer"
          />
        </label>
      </div>

      {/* ── Upload Box & Viewer Grid ── */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-surface p-8 text-center cursor-pointer hover:border-accent hover:bg-accent/5 transition-all shadow-sm">
            <input
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <div className="rounded-full bg-accent/10 p-4 text-accent mb-3">
              <Upload className="h-6 w-6" />
            </div>
            <p className="font-semibold text-sm text-ink">Click to upload workplace image</p>
            <p className="text-xs text-muted mt-1">Supports JPEG, PNG, WEBP, BMP, GIF, TIFF (Max 15MB)</p>
          </label>

          {previewUrl && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Selected: <strong>{file?.name}</strong></span>
                <button
                  onClick={() => runAnalysis(file)}
                  disabled={analyzing}
                  className="btn text-xs py-1.5 px-3 gap-1.5"
                >
                  {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  {analyzing ? "Running Detection..." : "Re-Analyze Image"}
                </button>
              </div>

              <div className="relative aspect-video w-full rounded-xl overflow-hidden border border-line bg-slate-900 shadow-md">
                <img src={previewUrl} alt="Upload preview" className="h-full w-full object-contain" />
                <span className="absolute top-2 left-2 rounded bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
                  Source Image
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="relative aspect-video w-full rounded-xl overflow-hidden border border-line bg-slate-950 shadow-md flex items-center justify-center">
            {analyzing ? (
              <div className="text-center p-6 text-white">
                <Loader2 className="mx-auto h-8 w-8 animate-spin text-accent mb-2" />
                <p className="text-sm font-semibold">Running Computer Vision Model...</p>
                <p className="text-xs text-white/60 mt-1">Detecting people, safety helmets, and safety vests</p>
              </div>
            ) : report?.annotated_image_base64 ? (
              <>
                <img
                  src={report.annotated_image_base64}
                  alt="Annotated detection preview"
                  className="h-full w-full object-contain"
                />
                <span className="absolute top-2 left-2 rounded bg-accent px-2 py-0.5 text-[10px] font-bold text-white shadow">
                  AI Detection Overlays
                </span>
                <span className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-[10px] text-white">
                  H+/H-/H? = helmet · V+/V-/V? = safety vest
                </span>
              </>
            ) : (
              <div className="text-center p-6 text-muted">
                <ImageIcon className="mx-auto h-10 w-10 text-muted/30 mb-2" />
                <p className="text-sm font-medium">Awaiting Image for Analysis</p>
                <p className="text-xs text-muted mt-1">Upload an image to run the PPE detection model</p>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg bg-bad/10 border border-bad/30 p-3 text-xs text-bad">
              {error}
            </div>
          )}
        </div>
      </div>

      {/* ── Structured Safety Assessment Report ── */}
      {report && (
        <section className="rounded-xl border border-line bg-surface p-6 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-line pb-4 gap-3">
            <div>
              <span className="rounded bg-accent/10 px-2 py-0.5 text-xs font-semibold text-accent uppercase tracking-wider">
                Safety Assessment Report
              </span>
              <h2 className="text-lg font-bold text-ink mt-1">Inspection Findings &amp; Compliance Breakdown</h2>
              <p className="text-xs text-muted">Analyzed: {report.analyzed_at} • File: {report.file_name}</p>
            </div>

            <div className="text-right">
              <p className="text-xs text-muted">Compliance Score</p>
              <p className={`text-2xl font-bold ${report.compliance_score >= 80 ? "text-ok" : "text-bad"}`}>
                {report.compliance_score}%
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-center">
            <div className="rounded-lg border border-line bg-bg p-3">
              <span className="text-xs text-muted">People</span>
              <p className="text-xl font-bold text-ink mt-0.5">{report.people_detected}</p>
            </div>
            <div className="rounded-lg border border-line bg-bg p-3">
              <span className="text-xs text-muted">Helmets On</span>
              <p className="text-xl font-bold text-ok mt-0.5">{report.people_wearing_helmets}</p>
            </div>
            <div className="rounded-lg border border-line bg-bg p-3">
              <span className="text-xs text-muted">Missing Helmet</span>
              <p className={`text-xl font-bold mt-0.5 ${report.people_without_helmets ? "text-bad" : "text-muted"}`}>
                {report.people_without_helmets}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-bg p-3">
              <span className="text-xs text-muted">Vests Detected</span>
              <p className="text-xl font-bold text-ok mt-0.5">{report.vests_detected ?? 0}</p>
            </div>
            <div className="rounded-lg border border-line bg-bg p-3">
              <span className="text-xs text-muted">Missing Vest</span>
              <p className={`text-xl font-bold mt-0.5 ${report.people_without_vests ? "text-bad" : "text-muted"}`}>
                {report.people_without_vests ?? 0}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-bg p-3">
              <span className="text-xs text-muted">Status</span>
              <p className={`text-sm font-bold mt-1.5 uppercase ${
                report.overall_safety_status === "safe"
                  ? "text-ok"
                  : report.overall_safety_status === "unsafe"
                  ? "text-bad"
                  : "text-warn"
              }`}>
                {report.overall_safety_status.replaceAll("_", " ")}
              </p>
            </div>
          </div>

          <p className="text-xs text-muted">{report.helmet_box_note}</p>

          <div className="rounded-lg border border-line/60 bg-bg/50 p-4 text-sm text-ink">
            <h4 className="font-semibold mb-1 text-xs uppercase tracking-wider text-muted">Summary</h4>
            <p className="leading-relaxed">{report.summary}</p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <div className="rounded-lg border border-line p-4 space-y-3">
              <h4 className="font-semibold text-sm text-ink flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-ok" />
                Detected Protective Equipment
              </h4>
              {report.detected_ppe && report.detected_ppe.length > 0 ? (
                <div className="space-y-2">
                  {report.detected_ppe.map((item, i) => (
                    <div key={i} className="flex items-center justify-between text-xs rounded bg-bg p-2 border border-line/50">
                      <span className="font-medium text-ink">{item.item}</span>
                      <span className="text-muted text-[11px] font-mono">Conf: {Math.round(item.confidence * 100)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted italic">No PPE equipment detected in frame.</p>
              )}
            </div>

            <div className="rounded-lg border border-bad/30 bg-bad/[0.02] p-4 space-y-3">
              <h4 className="font-semibold text-sm text-bad flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-bad" />
                Missing Required PPE (Violations)
              </h4>
              {report.violations && report.violations.length > 0 ? (
                <div className="space-y-2">
                  {report.violations.map((v, i) => (
                    <div key={i} className="flex items-start justify-between text-xs rounded bg-surface p-2 border border-bad/20">
                      <div>
                        <p className="font-semibold text-ink">Missing {v.item}</p>
                        <p className="text-muted text-[11px]">{v.description}</p>
                      </div>
                      <SeverityBadge severity={v.severity} />
                    </div>
                  ))}
                </div>
              ) : report.unknown_helmet_status > 0 ? (
                <p className="text-xs text-warn flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-4 w-4" />
                  PPE status is uncertain for {report.unknown_helmet_status} person(s); manual review recommended.
                </p>
              ) : report.people_detected === 0 ? (
                <p className="text-xs text-muted">No people were detected in this image.</p>
              ) : (
                <p className="text-xs text-ok flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="h-4 w-4" /> All detected personnel meet the selected PPE requirements.
                </p>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
