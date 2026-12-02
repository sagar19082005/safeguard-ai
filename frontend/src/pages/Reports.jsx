/**
 * Compliance Reporting & Audit Export Engine.
 */

import { useEffect, useState } from "react";
import {
  Award,
  CheckCircle2,
  Download,
  FileBarChart,
  FileText,
  Loader2,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { api, token } from "../lib/api";
import PageHeader from "../components/PageHeader";
import Modal from "../components/Modal";
import EmptyState from "../components/EmptyState";

export default function Reports() {
  const [reports, setReports] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ kind: "weekly", location_id: "" });
  const [busy, setBusy] = useState(false);

  const fetchData = () => {
    Promise.all([api("/reports"), api("/zones")])
      .then(([reps, locs]) => {
        setReports(reps);
        setLocations(locs);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleGenerate = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/reports/generate", {
        method: "POST",
        body: {
          kind: form.kind,
          location_id: form.location_id ? Number(form.location_id) : null,
        },
      });
      setModalOpen(false);
      fetchData();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = (reportId) => {
    const API_BASE = import.meta.env.VITE_API_URL || "";
    fetch(`${API_BASE}/api/reports/${reportId}/export-csv`, {
      headers: { Authorization: `Bearer ${token.get()}` },
    })
      .then((res) => res.blob())
      .then((blob) => {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `safeguard_safety_report_${reportId}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      })
      .catch((err) => alert("Download failed: " + err.message));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Safety Reports & Compliance Audits"
        description="Generate formal safety compliance reports, analyze infraction distributions, and export auditable CSV records."
        actionText="Generate Report"
        actionIcon={Plus}
        onAction={() => setModalOpen(true)}
      />

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
        </div>
      ) : reports.length === 0 ? (
        <EmptyState
          icon={FileBarChart}
          title="No reports generated yet"
          message="Run your first compliance audit report to summarize safety adherence across sites and teams."
          actionText="Generate Report"
          onAction={() => setModalOpen(true)}
        />
      ) : (
        <div className="space-y-4">
          {reports.map((rep) => {
            const params = rep.params || {};
            const compliance = params.overall_compliance_score;

            return (
              <div
                key={rep.id}
                className="rounded-lg border border-line bg-surface p-5 shadow-sm transition-all hover:border-accent/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
              >
                <div className="flex items-start gap-4">
                  <div className="rounded-lg bg-accent/10 p-3 text-accent shrink-0">
                    <FileText className="h-6 w-6" />
                  </div>

                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-ink text-base capitalize">
                        {rep.kind} Safety Audit Summary
                      </h3>
                      <span className="rounded bg-line/60 px-2 py-0.5 text-[11px] font-medium text-muted uppercase">
                        {params.period_days || 7} Days Window
                      </span>
                    </div>

                    <p className="text-xs text-muted mt-1">
                      Generated on {new Date(rep.created_at).toLocaleString()} by {rep.created_by_name || "Admin"}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
                      <span className="flex items-center gap-1 font-medium text-ink">
                        <Award className="h-3.5 w-3.5 text-accent" />
                        Compliance:{" "}
                        {compliance == null ? (
                          <strong className="text-muted">No detections</strong>
                        ) : (
                          <strong className={compliance >= 80 ? "text-ok" : "text-warn"}>
                            {compliance}%
                          </strong>
                        )}
                      </span>

                      <span className="text-muted">
                        Total Infractions: <strong className="text-ink">{params.total_violations ?? 0}</strong>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
                  <button
                    onClick={() => handleDownloadCsv(rep.id)}
                    className="btn-outline text-xs py-2 px-3 gap-1.5 inline-flex items-center"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download CSV
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Generate Report Modal ── */}
      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Generate Safety Compliance Audit">
        <form onSubmit={handleGenerate} className="space-y-4">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Audit Time Horizon</span>
            <select
              className="field"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
            >
              <option value="daily">Daily Incident Digest (Last 24 Hours)</option>
              <option value="weekly">Weekly Comprehensive Audit (Last 7 Days)</option>
              <option value="monthly">Monthly OSHA Compliance Report (Last 30 Days)</option>
              <option value="executive">Executive Board Summary</option>
            </select>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Filter Specific Location (Optional)</span>
            <select
              className="field"
              value={form.location_id}
              onChange={(e) => setForm({ ...form, location_id: e.target.value })}
            >
              <option value="">All Facilities & Zones</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} {l.site ? `(${l.site})` : ""}
                </option>
              ))}
            </select>
          </label>

          <p className="text-xs text-muted">
            Aggregates raw detection telemetry, verified violations, and officer resolution response times.
          </p>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              className="btn-outline text-sm"
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn text-sm" disabled={busy}>
              {busy ? "Compiling Report..." : "Generate Audit Report"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
