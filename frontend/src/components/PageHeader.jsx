/**
 * Standardized Page Header Component with title, description, and primary CTA.
 */

export default function PageHeader({ title, description, actionText, onAction, actionIcon: ActionIcon }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="text-sm text-muted mt-0.5">{description}</p>}
      </div>

      {actionText && (
        <button onClick={onAction} className="btn gap-2 shadow-sm shrink-0">
          {ActionIcon && <ActionIcon className="h-4 w-4" />}
          {actionText}
        </button>
      )}
    </div>
  );
}
