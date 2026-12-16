import React from "react";
import { Loader2, CheckCircle2, AlertTriangle, X } from "lucide-react";
import { useClientOrderImportStore } from "../stores/useClientOrderImportStore";

export const ClientOrderImportRunner: React.FC = () => {
  const {
    isRunning,
    total,
    processed,
    imported,
    errors,
    currentFilename,
    summaryText,
    lastError,
    clearBanner,
  } = useClientOrderImportStore();

  if (!isRunning && !summaryText) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[160] w-80 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3.5 text-xs text-[var(--foreground)] shadow-2xl">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          {isRunning ? (
            <Loader2 className="h-4 w-4 animate-spin text-violet-400 shrink-0" />
          ) : errors > 0 ? (
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          )}
          <span>
            {isRunning
              ? `Importazione Ordini (${processed}/${total})`
              : "Importazione Ordini completata"}
          </span>
        </div>

        {!isRunning && (
          <button
            type="button"
            onClick={clearBanner}
            className="rounded p-0.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] cursor-pointer"
            title="Chiudi notifica"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {isRunning && (
        <div className="mt-2 space-y-1.5">
          <div className="truncate text-[11px] text-[var(--muted-foreground)]">
            {currentFilename}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--background)]">
            <div
              className="h-full bg-violet-500 transition-all duration-300"
              style={{ width: `${total > 0 ? Math.round((processed / total) * 100) : 0}%` }}
            />
          </div>
          {imported > 0 && (
            <div className="text-[10px] text-emerald-300">
              {imported} già salvati in lista
            </div>
          )}
        </div>
      )}

      {!isRunning && summaryText && (
        <div className="mt-1.5 text-[11px] text-[var(--muted-foreground)]">
          {summaryText}
          {lastError && (
            <div className="mt-1 truncate text-[10px] text-red-400" title={lastError}>
              Ultimo errore: {lastError}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
