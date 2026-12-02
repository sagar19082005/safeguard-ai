/**
 * Consistent Status and Severity Badge Component.
 */

export function SeverityBadge({ severity }) {
  const map = {
    critical: "bg-bad/15 text-bad border-bad/30",
    high: "bg-warn/15 text-warn border-warn/30",
    medium: "bg-accent/15 text-accent border-accent/30",
    low: "bg-line/40 text-muted border-line",
  };
  const norm = (severity || "low").toLowerCase();
  const cls = map[norm] || map.low;

  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase tracking-wider ${cls}`}>
      {severity}
    </span>
  );
}

export function StatusBadge({ status }) {
  const map = {
    online: "bg-ok/15 text-ok border-ok/30",
    offline: "bg-muted/15 text-muted border-line",
    new: "bg-bad/15 text-bad border-bad/30",
    acknowledged: "bg-warn/15 text-warn border-warn/30",
    resolved: "bg-ok/15 text-ok border-ok/30",
    reviewed: "bg-accent/15 text-accent border-accent/30",
    dismissed: "bg-muted/15 text-muted border-line",
    compliant: "bg-ok/15 text-ok border-ok/30",
    non_compliant: "bg-bad/15 text-bad border-bad/30",
  };
  const norm = (status || "").toLowerCase().replace(" ", "_");
  const cls = map[norm] || "bg-line/40 text-muted border-line";

  return (
    <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium capitalize ${cls}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />
      {status ? status.replace("_", " ") : "Unknown"}
    </span>
  );
}
