import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCheck,
  FileText,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import { base64ToArrayBuffer } from "../services/outlookOrdersService";
import {
  useClientOrderImportStore,
  type PendingAutoOrder,
} from "../stores/useClientOrderImportStore";

function formatDateIt(iso: string): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function formatEur(val: number): string {
  return `€ ${val.toFixed(2).replace(".", ",")}`;
}

export const PendingAutoOrdersPanel: React.FC<{
  onConfirmedNotice?: (msg: string) => void;
}> = ({ onConfirmedNotice }) => {
  const {
    autoIsRunning,
    autoPhase,
    autoProgress,
    autoProcessed,
    autoTotal,
    autoCurrentFilename,
    autoLastSummary,
    autoLastError,
    autoConfirmingIds,
    pendingAutoOrders,
    autoFailedItems,
    autoFailuresModalOpen,
    retryAutoFailedItems,
    closeAutoFailuresModal,
    openAutoFailuresModal,
    dismissAutoFailedItem,
    confirmPendingAutoOrder,
    confirmAllPendingAutoOrders,
    discardPendingAutoOrder,
    discardAllPendingAutoOrders,
    cancelAutoOutlook,
  } = useClientOrderImportStore();

  const [confirmingAll, setConfirmingAll] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<PendingAutoOrder | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dismissedStatusKey, setDismissedStatusKey] = useState<string | null>(null);

  useEscClose(Boolean(previewItem), () => setPreviewItem(null));
  useEscClose(autoFailuresModalOpen && !previewItem, () => closeAutoFailuresModal());

  useEffect(() => {
    if (!previewItem) {
      setPreviewUrl(null);
      return;
    }
    const buf = base64ToArrayBuffer(previewItem.base64);
    const blob = new Blob([buf], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [previewItem]);

  const statusKey = `${autoPhase}:${autoLastSummary || ""}:${autoLastError || ""}`;
  const showStatusBar =
    autoIsRunning ||
    ((autoLastSummary || autoLastError) &&
      pendingAutoOrders.length === 0 &&
      dismissedStatusKey !== statusKey);

  if (!showStatusBar && pendingAutoOrders.length === 0 && (!autoFailuresModalOpen || autoFailedItems.length === 0)) {
    return null;
  }

  const handleConfirmSingle = async (item: PendingAutoOrder) => {
    setLocalError(null);
    const res = await confirmPendingAutoOrder(item.id);
    if (!res.ok) {
      setLocalError(res.error || "Errore durante la conferma dell'ordine.");
      return;
    }
    if (res.duplicate) {
      onConfirmedNotice?.(
        `Ordine ${item.extracted.orderNumber || item.filename} già presente (categoria "Last Import" applicata).`
      );
    } else {
      onConfirmedNotice?.(
        `Ordine ${item.extracted.orderNumber || item.filename} confermato e salvato.`
      );
    }
  };

  const handleConfirmAll = async () => {
    if (confirmingAll || pendingAutoOrders.length === 0) return;
    setLocalError(null);
    setConfirmingAll(true);
    try {
      const res = await confirmAllPendingAutoOrders();
      const parts = [
        res.confirmed > 0 ? `Confermati: ${res.confirmed}` : null,
        res.duplicates > 0 ? `Già presenti: ${res.duplicates}` : null,
        res.errors > 0 ? `Errori: ${res.errors}` : null,
      ].filter(Boolean);
      if (parts.length > 0) {
        onConfirmedNotice?.(parts.join(" • "));
      }
      if (res.errors > 0) {
        setLocalError(`${res.errors} ordini non confermati a causa di errori.`);
      }
    } finally {
      setConfirmingAll(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Barra stato lettura in corso o riepilogo */}
      {showStatusBar && !autoFailuresModalOpen && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            autoIsRunning
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
              : autoLastError
              ? "border-red-500/40 bg-red-500/10 text-red-200"
              : "border-violet-500/40 bg-violet-500/10 text-violet-100"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {autoIsRunning ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-400" />
            ) : autoLastError ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            ) : (
              <Sparkles className="h-4 w-4 shrink-0 text-violet-400" />
            )}
            <div className="min-w-0">
              {autoIsRunning ? (
                <span>
                  <strong>Auto Outlook</strong> ({autoProgress}%) —{" "}
                  {autoPhase === "scanning"
                    ? autoCurrentFilename || "Scansione Outlook in corso…"
                    : `Lettura ${autoProcessed}/${autoTotal}: ${autoCurrentFilename}`}
                </span>
              ) : autoLastError ? (
                <span>Auto Outlook: {autoLastError}</span>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  <span>Auto Outlook: {autoLastSummary}</span>
                  {autoFailedItems.length > 0 && (
                    <button
                      type="button"
                      onClick={openAutoFailuresModal}
                      className="rounded border border-red-400/50 bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-red-200 hover:bg-red-500/30 cursor-pointer"
                    >
                      Vedi errori ({autoFailedItems.length})
                    </button>
                  )}
                </span>
              )}
            </div>
          </div>

          {autoIsRunning ? (
            <button
              type="button"
              onClick={cancelAutoOutlook}
              className="rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/30 cursor-pointer"
            >
              Annulla
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setDismissedStatusKey(statusKey)}
              className="rounded p-1 hover:bg-white/10 cursor-pointer"
              aria-label="Chiudi avviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Box viola: ordini letti automaticamente in attesa di conferma */}
      {pendingAutoOrders.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-violet-500/50 bg-violet-950/35 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-500/30 bg-violet-900/30 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-300" />
              <span className="text-xs font-bold text-violet-100">
                Ordini da Auto Outlook in attesa di conferma ({pendingAutoOrders.length})
              </span>
              {autoIsRunning && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 border border-emerald-500/30">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  {autoProgress}%
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={confirmingAll || autoConfirmingIds.length > 0}
                onClick={discardAllPendingAutoOrders}
                className="flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-200 hover:bg-red-500/20 disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                Annulla tutti
              </button>
              <button
                type="button"
                disabled={confirmingAll || autoConfirmingIds.length > 0}
                onClick={() => void handleConfirmAll()}
                className="flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
              >
                {confirmingAll ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                Conferma tutti ({pendingAutoOrders.length})
              </button>
            </div>
          </div>

          {localError && (
            <div className="mx-4 mt-2.5 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-3 py-1.5 text-[11px] text-red-200">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{localError}</span>
            </div>
          )}

          <div className="divide-y divide-violet-500/20">
            {pendingAutoOrders.map((item) => {
              const ex = item.extracted;
              const itemsCount = ex.items?.length ?? 0;
              const totalNet =
                Number(ex.totalNet || 0) ||
                (ex.items || []).reduce(
                  (acc, it) => acc + Number(it.totalAmount || 0),
                  0
                );
              const isBusy = autoConfirmingIds.includes(item.id) || confirmingAll;

              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-violet-500/10 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-white">
                        {ex.clientName || "Cliente non rilevato"}
                      </span>
                      <span className="rounded border border-violet-400/40 bg-violet-500/25 px-2 py-0.5 text-[11px] font-semibold text-violet-100">
                        Ord. {ex.orderNumber || "—"}
                      </span>
                      {ex.customerRef && (
                        <span className="rounded border border-slate-600/70 bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-200">
                          Rif: {ex.customerRef}
                        </span>
                      )}
                      <span className="text-[11px] text-violet-200/80">
                        del {formatDateIt(ex.orderDate || "")}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-violet-200/75">
                      {ex.destinationName && (
                        <span className="truncate max-w-md">
                          Dest: {ex.destinationName}
                        </span>
                      )}
                      <span>{itemsCount} articoli</span>
                      <span className="font-semibold text-violet-100">
                        Totale: {formatEur(totalNet)}
                      </span>
                      <span className="truncate max-w-xs text-violet-300/60" title={item.filename}>
                        {item.filename}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      className="flex items-center gap-1 rounded-md border border-violet-400/35 bg-[var(--background)]/70 px-2.5 py-1 text-[11px] font-medium text-violet-100 hover:bg-violet-500/20 cursor-pointer"
                    >
                      <FileText className="h-3 w-3 text-sky-400" />
                      Vedi PDF
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => discardPendingAutoOrder(item.id)}
                      className="flex items-center gap-1 rounded-md border border-red-500/35 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-200 hover:bg-red-500/25 disabled:opacity-40 cursor-pointer"
                      title="Annulla e scarta questa lettura (non applica categoria in Outlook)"
                    >
                      <X className="h-3 w-3" />
                      Annulla
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleConfirmSingle(item)}
                      className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
                      title='Conferma, salva in ordini e applica categoria "Last Import" in Outlook'
                    >
                      {isBusy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Check className="h-3 w-3" />
                      )}
                      Conferma
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Popup ordini non letti da Auto Outlook (dopo 3 tentativi) */}
      {autoFailuresModalOpen && autoFailedItems.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[170] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAutoFailuresModal();
          }}
        >
          <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-red-500/40 bg-[var(--card)] shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] bg-red-500/10 px-5 py-3.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
                <div>
                  <h3 className="text-sm font-bold text-[var(--foreground)]">
                    Ordini non letti da Auto Outlook ({autoFailedItems.length})
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                    Riprova automatica eseguita (3 tentativi) senza successo. Puoi riprovare adesso o chiudere.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAutoFailuresModal}
                className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)] cursor-pointer"
                title="Chiudi (Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-2">
              {autoFailedItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-red-500/25 bg-[var(--background)]/80 p-3 text-xs space-y-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-[var(--foreground)] truncate">
                        {item.filename}
                      </div>
                      {(item.subject || item.senderEmail) && (
                        <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                          {item.subject}
                          {item.subject && item.senderEmail ? " · " : ""}
                          {item.senderEmail}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => dismissAutoFailedItem(item.id)}
                      className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-red-300 cursor-pointer shrink-0"
                      title="Rimuovi dall'elenco"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="rounded bg-red-500/10 border border-red-500/20 px-2.5 py-1.5 text-[11px] text-red-200 leading-relaxed">
                    <strong>Motivo:</strong> {item.error}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--background)]/60 px-5 py-3">
              <button
                type="button"
                onClick={closeAutoFailuresModal}
                className="rounded-md border border-[var(--border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--secondary)] cursor-pointer"
              >
                Chiudi
              </button>
              <button
                type="button"
                disabled={autoIsRunning}
                onClick={() => retryAutoFailedItems()}
                className="flex items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/20 px-4 py-1.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Riprova adesso ({autoFailedItems.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Anteprima PDF ordine in attesa */}
      {previewItem && previewUrl && (
        <div className="fixed inset-0 z-[180] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="flex h-[90vh] w-[92vw] max-w-5xl flex-col overflow-hidden rounded-xl border border-violet-500/40 bg-[var(--card)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">
                  {previewItem.filename}
                </div>
                <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                  {previewItem.extracted.clientName} — Ord.{" "}
                  {previewItem.extracted.orderNumber || "—"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <iframe
              src={previewUrl}
              title={previewItem.filename}
              className="flex-1 w-full bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
};
