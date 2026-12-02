/**
 * Real-Time Alert Management — View violations, inspect captured evidence, acknowledge, and resolve.
 */

import { useCallback, useEffect, useState } from "react";
import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  MapPin,
  MessageSquare,
  Radio,
} from "lucide-react";
import { api, token } from "../lib/api";
import { useRealtimeEvents } from "../lib/realtime";
import PageHeader from "../components/PageHeader";
import { SeverityBadge, StatusBadge } from "../components/Badge";
import Modal from "../components/Modal";
import EmptyState from "../components/EmptyState";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export default function Alerts() {
  const [alerts, setAlerts] = useState([]);
  const [zones, setZones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [zoneFilter, setZoneFilter] = useState("");
  const [activeAlert, setActiveAlert] = useState(null);
  const [resolveModalOpen, setResolveModalOpen] = useState(false);
  const [evidenceAlert, setEvidenceAlert] = useState(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [evidenceUrls, setEvidenceUrls] = useState({});

  const fetchAlerts = useCallback(() => {
    const params = new URLSearchParams();
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (zoneFilter) params.set("location_id", zoneFilter);
    const query = params.toString() ? `?${params.toString()}` : "";

    api(`/alerts${query}`)
      .then((data) => {
        setAlerts(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [statusFilter, zoneFilter]);

  useEffect(() => {
    fetchAlerts();
  }, [fetchAlerts]);

  useEffect(() => {
    api("/zones")
      .then((z) => setZones(z || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let disposed = false;
    const objectUrls = [];

    Promise.all(
      alerts.map(async (alert) => {
        const path = alert.evidence_path;
        if (!path?.startsWith("/static/uploads/evidence/")) return null;
        const filename = path.split("/").pop();
        try {
          const response = await fetch(
            `${API_BASE}/api/violations/evidence/${encodeURIComponent(filename)}`,
            { headers: { Authorization: `Bearer ${token.get()}` } }
          );
          if (!response.ok) return null;
          const url = URL.createObjectURL(await response.blob());
          if (disposed) {
            URL.revokeObjectURL(url);
            return null;
          }
          objectUrls.push(url);
          return [alert.id, url];
        } catch {
          return null;
        }
      })
    ).then((entries) => {
      if (!disposed) setEvidenceUrls(Object.fromEntries(entries.filter(Boolean)));
    });

    return () => {
      disposed = true;
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [alerts]);

  useRealtimeEvents(["connected", "alert.created", "alert.updated"], (evt) => {
    if (evt.type === "connected") {
      setLiveConnected(true);
      return;
    }
    fetchAlerts();
  });

  const handleAcknowledge = async (alertId) => {
    try {
      await api(`/alerts/${alertId}/acknowledge`, {
        method: "POST",
        body: { comment: "Officer responding to safety alert." },
      });
      fetchAlerts();
    } catch (err) {
      alert(err.message);
    }
  };

  const handleResolve = async (e) => {
    e.preventDefault();
    if (!activeAlert) return;
    setBusy(true);
    try {
      await api(`/alerts/${activeAlert.id}/resolve`, {
        method: "POST",
        body: { comment: resolutionNote.trim() || "Safety issue corrected and verified." },
      });
      setResolveModalOpen(false);
      setResolutionNote("");
      setActiveAlert(null);
      fetchAlerts();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title="Safety Alerts & Incident Management"
          description="Live detected PPE violations with captured evidence, acknowledgment, and resolution tracking."
        />
        <div className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-muted self-start sm:self-auto">
          <Radio className={`h-3.5 w-3.5 ${liveConnected ? "text-ok animate-pulse" : "text-accent"}`} />
          <span>Real-time feed active</span>
        </div>
      </div>

      {/* ── Filters Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex items-center gap-2 flex-wrap">
          {["all", "new", "acknowledged", "resolved"].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                statusFilter === st
                  ? "bg-accent text-surface shadow-sm"
                  : "bg-surface text-muted hover:bg-line/40 hover:text-ink border border-line"
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <select
          value={zoneFilter}
          onChange={(e) => setZoneFilter(e.target.value)}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink"
        >
          <option value="">All Zones</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name}
            </option>
          ))}
        </select>
      </div>

      {/* ── Alerts List ── */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
        </div>
      ) : alerts.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="No alerts found"
          message={
            statusFilter === "all"
              ? "No safety violations have been triggered yet."
              : `No alerts currently in '${statusFilter}' status.`
          }
        />
      ) : (
        <div className="space-y-4">
          {alerts.map((alert) => {
            const createdDate = new Date(alert.created_at);
            const hasEvidence = alert.evidence_path?.startsWith("/static/uploads/evidence/");
            const imgUrl = hasEvidence ? evidenceUrls[alert.id] : null;

            return (
              <div
                key={alert.id}
                className={`rounded-lg border bg-surface p-5 transition-all shadow-sm ${
                  alert.status === "new"
                    ? "border-bad/40 bg-bad/[0.02]"
                    : alert.status === "acknowledged"
                    ? "border-warn/40 bg-warn/[0.02]"
                    : "border-line"
                }`}
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                    {/* Evidence Thumbnail */}
                    {imgUrl && (
                      <button
                        type="button"
                        onClick={() => setEvidenceAlert(alert)}
                        className="relative h-24 w-36 shrink-0 overflow-hidden rounded-lg border border-line bg-black group"
                        title="Click to inspect full evidence image"
                      >
                        <img
                          src={imgUrl}
                          alt={`Evidence for missing ${alert.ppe_name || "PPE"}`}
                          className="h-full w-full object-cover transition-transform group-hover:scale-105"
                        />
                        <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-white flex items-center gap-1">
                          <Eye className="h-3 w-3" /> View
                        </span>
                      </button>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityBadge severity={alert.severity} />
                        <StatusBadge status={alert.status} />
                        {alert.confidence != null && (
                          <span className="rounded bg-surface-elevated border border-line px-2 py-0.5 text-[11px] font-mono text-muted">
                            {Math.round(alert.confidence * 100)}% conf
                          </span>
                        )}
                      </div>

                      <h3 className="text-base font-semibold text-ink">
                        Violation: Missing {alert.ppe_name || "Required PPE"}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                        <span className="flex items-center gap-1">
                          <Camera className="h-3.5 w-3.5" />
                          Camera: <strong className="text-ink font-medium">{alert.camera_name || "Unknown"}</strong>
                        </span>
                        <span className="flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" />
                          Zone: <strong className="text-ink font-medium">{alert.location_name || "Unassigned"}</strong>
                        </span>
                        <span>
                          Date: <strong className="text-ink font-medium">{createdDate.toLocaleDateString()}</strong>
                        </span>
                        <span>
                          Time: <strong className="text-ink font-medium">{createdDate.toLocaleTimeString()}</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto shrink-0">
                    {imgUrl && (
                      <button
                        type="button"
                        onClick={() => setEvidenceAlert(alert)}
                        className="btn-outline text-xs gap-1.5"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Evidence
                      </button>
                    )}

                    {alert.status === "new" && (
                      <button
                        onClick={() => handleAcknowledge(alert.id)}
                        className="btn-outline text-xs gap-1.5 border-warn text-warn hover:bg-warn/10"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Acknowledge
                      </button>
                    )}

                    {alert.status !== "resolved" && (
                      <button
                        onClick={() => {
                          setActiveAlert(alert);
                          setResolutionNote("");
                          setResolveModalOpen(true);
                        }}
                        className="btn text-xs gap-1.5"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Resolve
                      </button>
                    )}
                  </div>
                </div>

                {/* Comments / Resolution Log */}
                {alert.comment && (
                  <div className="mt-4 rounded border border-line/60 bg-bg/50 p-3 text-xs text-muted">
                    <p className="font-semibold text-ink mb-1 flex items-center gap-1.5">
                      <MessageSquare className="h-3 w-3" /> Incident Notes:
                    </p>
                    <p className="whitespace-pre-line">{alert.comment}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Evidence Inspection Modal ── */}
      <Modal
        isOpen={!!evidenceAlert}
        onClose={() => setEvidenceAlert(null)}
        title="Captured Violation Evidence"
        maxWidth="max-w-2xl"
      >
        {evidenceAlert && (
          <div className="space-y-4">
            <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-line bg-black flex items-center justify-center">
              {evidenceAlert.evidence_path?.startsWith("/static/uploads/evidence/") ? (
                <img
                  src={evidenceUrls[evidenceAlert.id]}
                  alt={`Evidence for missing ${evidenceAlert.ppe_name || "PPE"}`}
                  className="h-full w-full object-contain"
                />
              ) : (
                <p className="text-xs text-muted">No captured image available for this alert.</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface-elevated p-3 text-xs">
              <div>
                <p className="text-muted">Violation Type</p>
                <p className="font-semibold text-ink">Missing {evidenceAlert.ppe_name}</p>
              </div>
              <div>
                <p className="text-muted">Camera &amp; Zone</p>
                <p className="font-semibold text-ink">
                  {evidenceAlert.camera_name} · {evidenceAlert.location_name || "Unassigned"}
                </p>
              </div>
              <div>
                <p className="text-muted">Detected At</p>
                <p className="font-medium text-ink">
                  {new Date(evidenceAlert.created_at).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-muted">Status</p>
                <div className="mt-0.5">
                  <StatusBadge status={evidenceAlert.status} />
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Resolve Incident Modal ── */}
      <Modal
        isOpen={resolveModalOpen}
        onClose={() => setResolveModalOpen(false)}
        title="Resolve Safety Incident"
      >
        <form onSubmit={handleResolve} className="space-y-4">
          <p className="text-sm text-muted">
            Document corrective actions taken for{" "}
            <strong className="text-ink">Missing {activeAlert?.ppe_name}</strong> at{" "}
            <strong className="text-ink">{activeAlert?.location_name || activeAlert?.camera_name}</strong>.
          </p>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Resolution Notes</span>
            <textarea
              required
              minLength={2}
              rows={3}
              className="field"
              placeholder="e.g. Safety helmet issued and compliance verified."
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              className="btn-outline text-sm"
              onClick={() => setResolveModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn text-sm" disabled={busy}>
              {busy ? "Saving..." : "Confirm Resolution"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
