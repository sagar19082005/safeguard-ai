/**
 * Workplace Safety Monitoring Dashboard — Live DB metrics, zone status, camera status, and recent alerts.
 */

import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BellRing,
  Camera,
  CheckCircle2,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Video,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../lib/api";
import { useRealtimeEvents } from "../lib/realtime";
import PageHeader from "../components/PageHeader";
import { SeverityBadge, StatusBadge } from "../components/Badge";

const formatNumber = (v) => (v ?? 0).toLocaleString();

const axisProps = {
  tick: { fill: "rgb(var(--muted))", fontSize: 12 },
  stroke: "rgb(var(--line))",
  tickLine: false,
};

const tooltipStyle = {
  contentStyle: {
    background: "rgb(var(--surface))",
    border: "1px solid rgb(var(--line))",
    borderRadius: 8,
    fontSize: 13,
    boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
  },
  cursor: { fill: "rgb(var(--line) / 0.3)" },
};

function MetricCard({ title, value, subtitle, icon: Icon, tone, linkTo }) {
  const CardContent = (
    <div className="relative overflow-hidden rounded-lg border border-line bg-surface p-5 transition-all hover:border-accent/40 hover:shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wider text-muted">{title}</p>
        {Icon && (
          <div className={`rounded-lg p-2 ${tone ? "bg-accent/10" : "bg-line/40"}`}>
            <Icon className={`h-4 w-4 ${tone || "text-muted"}`} />
          </div>
        )}
      </div>
      <p className={`mt-2 text-2xl font-semibold tracking-tight ${tone || "text-ink"}`}>
        {value}
      </p>
      {subtitle && <p className="mt-1 text-xs text-muted">{subtitle}</p>}
    </div>
  );

  return linkTo ? <Link to={linkTo}>{CardContent}</Link> : CardContent;
}

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);

  const loadData = useCallback(() => {
    api("/dashboard/summary")
      .then((d) => {
        setData(d);
        setError("");
        setLastUpdated(new Date());
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 20000);
    return () => clearInterval(interval);
  }, [loadData]);

  useRealtimeEvents(
    ["dashboard.updated", "alert.created", "alert.updated", "camera.status", "zone.updated"],
    loadData
  );

  if (error && !data) {
    return (
      <div className="rounded-lg border border-bad/40 bg-bad/10 p-6 text-center">
        <AlertTriangle className="mx-auto h-8 w-8 text-bad" />
        <p className="mt-2 font-medium text-bad">Failed to load dashboard metrics</p>
        <p className="mt-1 text-sm text-bad/80">{error}</p>
        <button className="btn-outline mt-4" onClick={loadData}>
          Retry Connection
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-accent" />
          <p className="mt-3 text-sm text-muted">Loading safety telemetry...</p>
        </div>
      </div>
    );
  }

  const zoneStatusBadge = (st) => {
    if (st === "alert") {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-bad/30 bg-bad/10 px-2 py-0.5 text-xs font-medium text-bad">
          <span className="h-1.5 w-1.5 rounded-full bg-bad" />
          Alert Active
        </span>
      );
    }
    if (st === "monitoring") {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs font-medium text-ok">
          <span className="h-1.5 w-1.5 rounded-full bg-ok animate-pulse" />
          Monitoring
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded border border-line bg-surface-elevated px-2 py-0.5 text-xs font-medium text-muted">
        <span className="h-1.5 w-1.5 rounded-full bg-muted" />
        Idle
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title="Workplace Safety Dashboard"
          description="Real-time camera telemetry, zone PPE compliance, and active safety alerts."
        />
        <div className="flex items-center gap-3 self-start sm:self-auto mb-2 sm:mb-0">
          {lastUpdated && (
            <span className="text-xs text-muted">
              Synced: {lastUpdated.toLocaleTimeString()}
            </span>
          )}
          <button
            onClick={loadData}
            className="btn-outline text-xs py-1.5 px-2.5 gap-1.5"
            title="Refresh Dashboard"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* ── Key Metrics Grid ── */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <MetricCard
          title="Connected Cameras"
          value={`${formatNumber(data.cameras_online)} / ${formatNumber(data.total_cameras)}`}
          subtitle={`${formatNumber(data.cameras_offline)} offline`}
          icon={Camera}
          tone="text-accent"
          linkTo="/cameras"
        />
        <MetricCard
          title="Active Monitoring"
          value={formatNumber(data.active_monitoring_cameras)}
          subtitle="Receiving live video frames"
          icon={Activity}
          tone={data.active_monitoring_cameras > 0 ? "text-ok" : "text-muted"}
          linkTo="/live"
        />
        <MetricCard
          title="Total Violations"
          value={formatNumber(data.total_violations)}
          subtitle={`${formatNumber(data.violations_today)} detected today`}
          icon={ShieldAlert}
          tone={data.total_violations > 0 ? "text-warn" : "text-muted"}
          linkTo="/alerts"
        />
        <MetricCard
          title="Active Alerts"
          value={formatNumber(data.active_alerts)}
          subtitle="New or acknowledged"
          icon={BellRing}
          tone={data.active_alerts > 0 ? "text-bad" : "text-ok"}
          linkTo="/alerts"
        />
        <MetricCard
          title="24h Compliance"
          value={data.compliance_pct == null ? "—" : `${data.compliance_pct}%`}
          subtitle={
            data.compliance_pct == null
              ? "No detections in last 24h"
              : `${formatNumber(data.compliant)} compliant / ${formatNumber(data.non_compliant)} violation`
          }
          icon={CheckCircle2}
          tone={
            data.compliance_pct == null
              ? "text-muted"
              : data.compliance_pct >= 85
              ? "text-ok"
              : "text-warn"
          }
        />
      </div>

      {/* ── Zone-wise Safety Status & Camera-wise Monitoring Status ── */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Zone-wise Safety Status */}
        <section className="rounded-lg border border-line bg-surface p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-ink flex items-center gap-2">
                <Layers className="h-4 w-4 text-accent" />
                Zone-Wise Safety Status
              </h2>
              <p className="text-xs text-muted">Active PPE rules and incident counts per zone</p>
            </div>
            <Link to="/zones" className="text-xs font-medium text-accent hover:underline flex items-center gap-1">
              Manage Zones <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          {data.zone_status && data.zone_status.length > 0 ? (
            <div className="space-y-3">
              {data.zone_status.map((z) => (
                <div
                  key={z.id}
                  className="rounded-lg border border-line bg-surface-elevated p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-ink">{z.name}</span>
                      {z.site && <span className="text-xs text-muted">({z.site})</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-muted">Required PPE:</span>
                      {z.required_ppe.length > 0 ? (
                        z.required_ppe.map((item) => (
                          <span
                            key={item}
                            className="rounded bg-accent/10 px-1.5 py-0.5 font-medium text-accent"
                          >
                            {item}
                          </span>
                        ))
                      ) : (
                        <span className="text-muted italic">None required</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-4 text-xs shrink-0">
                    <div className="text-right">
                      <p className="text-muted text-[11px]">Cameras</p>
                      <p className="font-semibold text-ink">
                        {z.active_monitoring_cameras}/{z.camera_count} active
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-muted text-[11px]">Alerts</p>
                      <p className={`font-semibold ${z.active_alerts > 0 ? "text-bad" : "text-ink"}`}>
                        {z.active_alerts}
                      </p>
                    </div>
                    {zoneStatusBadge(z.status)}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-line p-6 text-center text-xs text-muted">
              No monitoring zones configured yet.{" "}
              <Link to="/zones" className="text-accent font-medium hover:underline">
                Create your first zone
              </Link>
              .
            </div>
          )}
        </section>

        {/* Camera-wise Monitoring Status */}
        <section className="rounded-lg border border-line bg-surface p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-ink flex items-center gap-2">
                <Video className="h-4 w-4 text-accent" />
                Camera-Wise Monitoring Status
              </h2>
              <p className="text-xs text-muted">Live connection and stream health across cameras</p>
            </div>
            <Link to="/cameras" className="text-xs font-medium text-accent hover:underline flex items-center gap-1">
              Manage Cameras <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          {data.camera_status && data.camera_status.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
                  <tr>
                    <th className="py-2 pr-3">Camera</th>
                    <th className="py-2 pr-3">Zone</th>
                    <th className="py-2 pr-3">Connection</th>
                    <th className="py-2 text-right">Monitor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.camera_status.map((cam) => (
                    <tr key={cam.id} className="hover:bg-bg/40">
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-ink">{cam.name}</p>
                        <p className="text-[11px] text-muted uppercase">{cam.kind}</p>
                      </td>
                      <td className="py-2.5 pr-3 text-muted">
                        {cam.zone_name || <span className="italic">Unassigned</span>}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={cam.status} />
                          {cam.stream_active && (
                            <span className="text-[11px] text-ok font-medium">
                              Streaming ({cam.people_count} ppl)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 text-right">
                        <Link
                          to={`/live?camera_id=${cam.id}`}
                          className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] font-medium text-ink hover:border-accent hover:text-accent"
                        >
                          Live
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-line p-6 text-center text-xs text-muted">
              No cameras registered yet.{" "}
              <Link to="/cameras" className="text-accent font-medium hover:underline">
                Add a camera
              </Link>
              .
            </div>
          )}
        </section>
      </div>

      {/* ── Recent Alerts ── */}
      <section className="rounded-lg border border-line bg-surface p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-ink flex items-center gap-2">
              <BellRing className="h-4 w-4 text-accent" />
              Recent Safety Alerts
            </h2>
            <p className="text-xs text-muted">Latest violations detected by live cameras</p>
          </div>
          <Link to="/alerts" className="text-xs font-medium text-accent hover:underline flex items-center gap-1">
            View All Alerts <ArrowRight className="h-3 w-3" />
          </Link>
        </div>

        {data.recent_alerts && data.recent_alerts.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2 pr-3">Date &amp; Time</th>
                  <th className="py-2 pr-3">Violation</th>
                  <th className="py-2 pr-3">Camera</th>
                  <th className="py-2 pr-3">Zone</th>
                  <th className="py-2 pr-3">Severity</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.recent_alerts.map((al) => (
                  <tr key={al.id} className="hover:bg-bg/40">
                    <td className="py-2.5 pr-3 text-muted whitespace-nowrap">
                      {new Date(al.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-ink">
                      Missing {al.ppe_name || "PPE"}
                    </td>
                    <td className="py-2.5 pr-3 text-ink">{al.camera_name}</td>
                    <td className="py-2.5 pr-3 text-muted">{al.zone_name || "Unassigned"}</td>
                    <td className="py-2.5 pr-3">
                      <SeverityBadge severity={al.severity} />
                    </td>
                    <td className="py-2.5">
                      <StatusBadge status={al.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-line p-6 text-center text-xs text-muted">
            No safety alerts recorded yet.
          </div>
        )}
      </section>

      {/* ── Charts Row: 7-Day Trend & By PPE Item ── */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="lg:col-span-2 rounded-lg border border-line bg-surface p-5 shadow-sm">
          <div className="mb-4">
            <h2 className="font-semibold text-ink">Violation Trends (Last 7 Days)</h2>
            <p className="text-xs text-muted">Daily count of recorded safety violations</p>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.trend}>
                <CartesianGrid vertical={false} stroke="rgb(var(--line))" strokeDasharray="3 3" />
                <XAxis
                  dataKey="date"
                  {...axisProps}
                  tickFormatter={(s) =>
                    new Date(s).toLocaleDateString(undefined, { weekday: "short", month: "numeric", day: "numeric" })
                  }
                />
                <YAxis allowDecimals={false} {...axisProps} width={28} />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="violations" fill="rgb(var(--accent))" radius={[4, 4, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-lg border border-line bg-surface p-5 shadow-sm">
          <div className="mb-4">
            <h2 className="font-semibold text-ink">Violations by PPE</h2>
            <p className="text-xs text-muted">Breakdown by missing equipment</p>
          </div>
          <div className="h-60">
            {data.by_ppe && data.by_ppe.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.by_ppe} layout="vertical">
                  <XAxis type="number" allowDecimals={false} {...axisProps} />
                  <YAxis type="category" dataKey="name" {...axisProps} width={90} />
                  <Tooltip {...tooltipStyle} />
                  <Bar dataKey="count" fill="rgb(var(--warn))" radius={[0, 4, 4, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-muted">
                No violations recorded yet.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
