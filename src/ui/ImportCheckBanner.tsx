import { AlertTriangle, Wrench, X } from 'lucide-react';
import type { ModelHealthReport } from '../core';

interface ImportCheckBannerProps {
  modelTitle: string;
  health: ModelHealthReport;
  onReviewAndFix: () => void;
  onDismiss: () => void;
}

export function ImportCheckBanner({
  modelTitle,
  health,
  onReviewAndFix,
  onDismiss,
}: ImportCheckBannerProps) {
  const problemIssues = health.issues.filter(
    (issue) => issue.severity === 'error' || issue.severity === 'warning',
  );
  if (problemIssues.length === 0) return null;

  const visibleIssues = problemIssues.slice(0, 3);
  const remaining = problemIssues.length - visibleIssues.length;

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label="Import check report"
      className="pointer-events-auto w-full max-w-[336px] rounded-lg border border-[#d4d7d1] bg-[#f7f8f6] p-3.5 text-left shadow-sm dark:border-[#3d4347] dark:bg-[#2c3033]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8a5a14] dark:text-[#e0b065]" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
              Import check · {problemIssues.length}{' '}
              {problemIssues.length === 1 ? 'issue' : 'issues'} found
            </p>
            <p className="truncate text-[11px] text-[#5c625f] dark:text-[#989e9b]">
              {modelTitle} — loaded unmodified
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss import check"
          title="Dismiss"
          className="-mt-1.5 -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] md:h-8 md:w-8 dark:text-[#989e9b] dark:hover:bg-[#353a3e] dark:hover:text-[#ecefeb]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <ul className="mt-2.5 space-y-1 border-t border-[#e4e6e2] pt-2 dark:border-[#3a4044]">
        {visibleIssues.map((issue) => (
          <li
            key={issue.id}
            className="flex items-start gap-2 text-[11px] leading-snug text-[#464c49] dark:text-[#c7cecb]"
          >
            <span
              aria-hidden="true"
              className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                issue.severity === 'error'
                  ? 'bg-[#b5453b] dark:bg-[#e3827a]'
                  : 'bg-[#a36b18] dark:bg-[#e0b065]'
              }`}
            />
            <span className="min-w-0 font-mono tabular-nums">{issue.detail}</span>
          </li>
        ))}
        {remaining > 0 && (
          <li className="pl-3.5 text-[11px] text-[#5c625f] dark:text-[#989e9b]">
            +{remaining} more in full report
          </li>
        )}
      </ul>

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={onReviewAndFix}
          className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-md bg-[#196661] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#145450] active:bg-[#104441] md:min-h-[34px] dark:bg-[#5cc2bc] dark:text-[#0b1313] dark:hover:bg-[#70d1cb]"
        >
          <Wrench className="h-3.5 w-3.5 shrink-0" />
          <span>{health.fixableCount > 0 ? 'Review & fix' : 'View report'}</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="flex min-h-[44px] items-center justify-center rounded-md border border-[#cfd3cd] bg-transparent px-3 text-xs font-medium text-[#1c1f1e] transition-colors hover:bg-[#e7e9e5] md:min-h-[34px] dark:border-[#495055] dark:text-[#ecefeb] dark:hover:bg-[#353a3e]"
        >
          Keep raw
        </button>
      </div>
    </aside>
  );
}
