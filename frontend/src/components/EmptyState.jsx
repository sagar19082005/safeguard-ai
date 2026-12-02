/**
 * Consistent empty state display component.
 */

export default function EmptyState({ icon: Icon, title, message, actionText, onAction }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-surface/50 p-12 text-center">
      {Icon && (
        <div className="mb-3 rounded-full bg-accent/10 p-3 text-accent">
          <Icon className="h-6 w-6" strokeWidth={1.75} />
        </div>
      )}
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted">{message}</p>
      {actionText && onAction && (
        <button onClick={onAction} className="btn mt-4 text-xs py-1.5">
          {actionText}
        </button>
      )}
    </div>
  );
}
