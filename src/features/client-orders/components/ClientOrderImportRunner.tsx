import React from "react";
import { Loader2, CheckCircle2, AlertTriangle, X, FileText, CopyCheck } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import { useClientOrderImportStore } from "../stores/useClientOrderImportStore";

export const ClientOrderImportRunner: React.FC = () => {
  const {
    isRunning,
    total,
    processed,
    imported,
    duplicates,
    errors,
    currentFilename,
    summaryText,
    lastError,
    results,
    showCompletionModal,
    openCompletionModal,
    closeCompletionModal,
    clearBanner,
  } = useClientOrderImportStore();

  useEscClose(showCompletionModal, closeCompletionModal);

  if (!isRunning && !summaryText && !showCompletionModal) return null;

  return (
    <>
      {(isRunning || summaryText) && (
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
            <div className="mt-1.5 space-y-1.5 text-[11px] text-[var(--muted-foreground)]">
              <div>{summaryText}</div>
              {lastError && (
                <div className="truncate text-[10px] text-red-400" title={lastError}>
                  Ultimo errore: {lastError}
                </div>
              )}
              {results.length > 0 && !showCompletionModal && (
                <button
                  type="button"
                  onClick={openCompletionModal}
                  className="text-[11px] font-semibold text-violet-300 hover:text-violet-200 underline cursor-pointer"
                >
                  Vedi riepilogo ({results.length})
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {showCompletionModal && (
        <div className="fixed inset-0 z-[170] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                {errors > 0 ? (
                  <AlertTriangle className="h-5 w-5 text-amber-400" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                )}
                <div>
                  <h2 className="text-sm font-bold">
                    Riepilogo Importazione Ordini
                  </h2>
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    Importati: {imported} • Duplicati: {duplicates} • Errori: {errors}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeCompletionModal}
                className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {results.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--background)]/60 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                      <span className="truncate font-semibold" title={item.filename}>
                        {item.filename}
                      </span>
                    </div>
                    {item.status !== "error" ? (
                      <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                        {item.orderNumber ? `Ordine ${item.orderNumber}` : "Ordine"}
                        {item.clientName ? ` • ${item.clientName}` : ""}
                        {item.orderDate ? ` • ${item.orderDate}` : ""}
                        {typeof item.itemsCount === "number" ? ` • ${item.itemsCount} righe` : ""}
                      </div>
                    ) : (
                      <div className="text-[11px] text-red-400 break-words">
                        {item.error || "Errore durante l'importazione"}
                      </div>
                    )}
                  </div>

                  <span
                    className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${
                      item.status === "imported"
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : item.status === "duplicate"
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                        : "border-red-500/40 bg-red-500/15 text-red-300"
                    }`}
                  >
                    {item.status === "imported" ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        Importato
                      </>
                    ) : item.status === "duplicate" ? (
                      <>
                        <CopyCheck className="h-3 w-3" />
                        Duplicato
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3 w-3" />
                        Errore
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3 bg-[var(--background)]/40">
              <button
                type="button"
                onClick={closeCompletionModal}
                className="rounded-lg bg-violet-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 cursor-pointer"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
