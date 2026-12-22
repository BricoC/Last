import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileText,
  Link2,
  Loader2,
  Percent,
  X,
} from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import { DDTQuickViewModal } from "@/features/ddt-studio/components/DDTQuickViewModal";
import type { ClientOrder, MatchedDdtInfo } from "../types/clientOrder";
import { PdfPreviewModal } from "./PdfPreviewModal";
import {
  applyOrderDdtSyncProposals,
  buildOrderDdtSyncProposals,
  saveKeptOrderDdtRefs,
  type OrderDdtSyncApplyResult,
  type OrderDdtSyncCandidate,
  type OrderDdtSyncProposal,
} from "../services/orderToDdtSyncService";

interface SyncOrderToDdtModalProps {
  open: boolean;
  candidates: OrderDdtSyncCandidate[];
  ddtMatches?: Map<string, MatchedDdtInfo[]>;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
}

function formatDateIt(iso: string): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function formatEur(val: number): string {
  return `€ ${val.toFixed(2).replace(".", ",")}`;
}

interface ConflictChoiceItem {
  key: string;
  ddtId: string;
  ddtDocNumber: string;
  ddtDocDate: string;
  orderNumber: string;
  currentRef: string;
  newRef: string;
  choice: "keep" | "replace";
}

interface ConflictDialogState {
  mode: "single" | "batch";
  singleProposalKey?: string;
  items: ConflictChoiceItem[];
}

export const SyncOrderToDdtModal: React.FC<SyncOrderToDdtModalProps> = ({
  open,
  candidates,
  ddtMatches,
  onClose,
  onCompleted,
}) => {
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [singleNotice, setSingleNotice] = useState<string | null>(null);
  const [singleError, setSingleError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<OrderDdtSyncProposal[]>([]);
  const [applyResult, setApplyResult] = useState<OrderDdtSyncApplyResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quickViewDdtId, setQuickViewDdtId] = useState<string | null>(null);
  const [previewPdfOrder, setPreviewPdfOrder] = useState<ClientOrder | null>(null);
  const [conflictDialog, setConflictDialog] = useState<ConflictDialogState | null>(null);

  useEscClose(
    open &&
      !applying &&
      !updatingKey &&
      !quickViewDdtId &&
      !previewPdfOrder &&
      !conflictDialog,
    onClose
  );

  useEscClose(
    Boolean(conflictDialog) && !applying && !updatingKey,
    () => setConflictDialog(null)
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setApplyResult(null);
    setLoadError(null);
    setSingleNotice(null);
    setSingleError(null);
    setUpdatingKey(null);
    setConflictDialog(null);
    setProposals([]);

    buildOrderDdtSyncProposals(candidates, ddtMatches)
      .then((list) => {
        if (!cancelled) setProposals(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Errore durante l'analisi dei DDT."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, candidates, ddtMatches]);

  const selectedCount = useMemo(
    () =>
      proposals.filter(
        (p) =>
          p.selected &&
          (p.applyOrderReference || (p.applyDiscounts && p.discountProposals.length > 0))
      ).length,
    [proposals]
  );

  const allSelected =
    proposals.length > 0 && proposals.every((p) => p.selected);

  const toggleAll = (checked: boolean) => {
    setProposals((prev) => prev.map((p) => ({ ...p, selected: checked })));
  };

  const updateProposal = (
    key: string,
    updater: (p: OrderDdtSyncProposal) => OrderDdtSyncProposal
  ) => {
    setProposals((prev) => prev.map((p) => (p.key === key ? updater(p) : p)));
  };

  const hasOrderRefConflict = (p: OrderDdtSyncProposal): boolean => {
    if (!p.applyOrderReference) return false;
    const current = p.currentOrderReference.trim();
    const next = (p.proposedOrderReference.trim() || p.appendOrderPart).trim();
    return Boolean(current && next && current !== next);
  };

  const executeBatchApply = async (itemsToApply: OrderDdtSyncProposal[]) => {
    setApplying(true);
    setSingleError(null);
    try {
      const res = await applyOrderDdtSyncProposals(itemsToApply);
      setApplyResult(res);
      if (res.updatedDdts.length > 0) {
        await onCompleted();
      }
    } finally {
      setApplying(false);
    }
  };

  const handleConfirm = async () => {
    if (selectedCount === 0 || applying || updatingKey) return;
    const conflicts = proposals
      .filter((p) => p.selected && hasOrderRefConflict(p))
      .map((p): ConflictChoiceItem => ({
        key: p.key,
        ddtId: p.ddtId,
        ddtDocNumber: p.ddtDocNumber,
        ddtDocDate: p.ddtDocDate,
        orderNumber: p.orderNumber,
        currentRef: p.currentOrderReference.trim(),
        newRef: (p.proposedOrderReference.trim() || p.appendOrderPart).trim(),
        choice: "keep",
      }));

    if (conflicts.length > 0) {
      setConflictDialog({ mode: "batch", items: conflicts });
      return;
    }

    await executeBatchApply(proposals);
  };

  const executeSingleApply = async (proposal: OrderDdtSyncProposal) => {
    const canApply =
      proposal.applyOrderReference ||
      (proposal.applyDiscounts && proposal.discountProposals.length > 0);
    if (!canApply) {
      setSingleNotice(
        `Mantenuto il numero d'ordine attuale "${proposal.currentOrderReference}" sul DDT n. ${proposal.ddtDocNumber}.`
      );
      setProposals((prev) => prev.filter((item) => item.key !== proposal.key));
      await onCompleted();
      return;
    }

    setUpdatingKey(proposal.key);
    setSingleNotice(null);
    setSingleError(null);
    try {
      const res = await applyOrderDdtSyncProposals([
        { ...proposal, selected: true },
      ]);
      if (res.errors.length > 0) {
        setSingleError(
          `DDT n. ${res.errors[0].ddtDocNumber}: ${res.errors[0].message}`
        );
        return;
      }
      if (res.updatedDdts.length > 0) {
        const updated = res.updatedDdts[0];
        setSingleNotice(
          `DDT n. ${updated.ddtDocNumber} aggiornato per Ord. ${proposal.orderNumber}.`
        );
        setProposals((prev) =>
          prev
            .filter((item) => item.key !== proposal.key)
            .map((item) => {
              if (item.ddtId !== proposal.ddtId || !proposal.applyOrderReference) {
                return item;
              }
              const nextRef = proposal.proposedOrderReference.trim();
              return {
                ...item,
                currentOrderReference: nextRef,
                proposedOrderReference: item.appendOrderPart,
              };
            })
        );
        await onCompleted();
      }
    } finally {
      setUpdatingKey(null);
    }
  };

  const handleUpdateSingle = async (proposal: OrderDdtSyncProposal) => {
    if (applying || updatingKey) return;
    const canApply =
      proposal.applyOrderReference ||
      (proposal.applyDiscounts && proposal.discountProposals.length > 0);
    if (!canApply) return;

    if (hasOrderRefConflict(proposal)) {
      setConflictDialog({
        mode: "single",
        singleProposalKey: proposal.key,
        items: [
          {
            key: proposal.key,
            ddtId: proposal.ddtId,
            ddtDocNumber: proposal.ddtDocNumber,
            ddtDocDate: proposal.ddtDocDate,
            orderNumber: proposal.orderNumber,
            currentRef: proposal.currentOrderReference.trim(),
            newRef: (
              proposal.proposedOrderReference.trim() || proposal.appendOrderPart
            ).trim(),
            choice: "keep",
          },
        ],
      });
      return;
    }

    await executeSingleApply(proposal);
  };

  const handleConfirmConflictChoice = async () => {
    if (!conflictDialog) return;
    const dialog = conflictDialog;
    const choiceByKey = new Map(dialog.items.map((it) => [it.key, it]));
    const keptEntries = dialog.items
      .filter((it) => it.choice === "keep")
      .map((it) => ({ key: it.key, currentRef: it.currentRef }));
    if (keptEntries.length > 0) {
      saveKeptOrderDdtRefs(keptEntries);
    }
    setConflictDialog(null);

    if (dialog.mode === "single" && dialog.singleProposalKey) {
      const target = proposals.find((p) => p.key === dialog.singleProposalKey);
      const decision = choiceByKey.get(dialog.singleProposalKey);
      if (!target || !decision) return;
      const updatedTarget: OrderDdtSyncProposal =
        decision.choice === "keep"
          ? { ...target, applyOrderReference: false }
          : {
              ...target,
              applyOrderReference: true,
              proposedOrderReference: decision.newRef,
            };
      await executeSingleApply(updatedTarget);
      return;
    }

    const keptKeys = new Set(keptEntries.map((e) => e.key));
    const resolved = proposals.map((p) => {
      const decision = choiceByKey.get(p.key);
      if (!decision) return p;
      return decision.choice === "keep"
        ? { ...p, applyOrderReference: false }
        : {
            ...p,
            applyOrderReference: true,
            proposedOrderReference: decision.newRef,
          };
    });

    const hasAnyWork = resolved.some(
      (p) =>
        p.selected &&
        (p.applyOrderReference ||
          (p.applyDiscounts && p.discountProposals.length > 0))
    );
    if (!hasAnyWork) {
      setProposals((prev) => prev.filter((p) => !keptKeys.has(p.key)));
      setSingleNotice(
        "Confermato: mantenuti i numeri d'ordine attuali sui DDT."
      );
      await onCompleted();
      return;
    }
    setProposals(resolved);
    await executeBatchApply(resolved);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-2 backdrop-blur-sm">
      <div className="flex h-[95vh] max-h-[95vh] w-[98vw] max-w-[98vw] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Link2 className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-bold">
                Associa DDT a Numero Ordine &amp; Sconti
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Controlla il resoconto di ciò che verrà aggiornato. Nessuna modifica viene applicata senza tua conferma.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40 cursor-pointer"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted-foreground)]">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              Analisi dei DDT collegati e verifica sconti in corso…
            </div>
          )}

          {loadError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
              {loadError}
            </div>
          )}

          {!loading && !loadError && applyResult && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <span className="font-semibold">
                    Aggiornamento completato: {applyResult.updatedDdts.length} DDT aggiornati
                  </span>
                  {applyResult.errors.length > 0 && (
                    <span className="ml-2 text-red-300">
                      ({applyResult.errors.length} errori)
                    </span>
                  )}
                </div>
              </div>

              {applyResult.updatedDdts.map((u) => (
                <div
                  key={u.ddtId}
                  className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-semibold text-emerald-300">
                      DDT n. {u.ddtDocNumber}
                    </span>
                    <span className="ml-2 text-[var(--muted-foreground)]">
                      Ordini associati: {u.orderNumbers.join(", ") || "—"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    {u.appliedOrderRef && (
                      <span className="rounded bg-violet-500/15 px-2 py-0.5 text-violet-200 border border-violet-500/30">
                        N° Ordine inserito
                      </span>
                    )}
                    {u.appliedDiscountsCount > 0 && (
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-200 border border-amber-500/30">
                        {u.appliedDiscountsCount} sconti applicati
                      </span>
                    )}
                  </div>
                </div>
              ))}

              {applyResult.errors.map((e) => (
                <div
                  key={e.ddtId}
                  className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
                >
                  <span className="font-semibold">DDT n. {e.ddtDocNumber}:</span>{" "}
                  {e.message}
                </div>
              ))}
            </div>
          )}

          {!loading && !loadError && !applyResult && proposals.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <FileCheck2 className="h-8 w-8 text-emerald-400/80" />
              <p className="text-xs font-semibold">
                Nessun DDT da aggiornare
              </p>
              <p className="text-[11px] text-[var(--muted-foreground)] max-w-md">
                Tutti i DDT collegati agli ordini salvati riportano già il relativo numero d&apos;ordine.
              </p>
            </div>
          )}

          {!loading && !loadError && !applyResult && proposals.length > 0 && (
            <>
              {singleNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{singleNotice}</span>
                </div>
              )}

              {singleError && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs text-red-200">
                  {singleError}
                </div>
              )}

              <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => toggleAll(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                  Seleziona tutti ({proposals.length} trovati)
                </label>
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  Selezionati per aggiornamento: <strong className="text-[var(--foreground)]">{selectedCount}</strong>
                </span>
              </div>

              {proposals.map((p) => (
                <div
                  key={p.key}
                  className={`rounded-xl border transition-colors ${
                    p.selected
                      ? "border-amber-500/40 bg-[var(--background)]"
                      : "border-[var(--border)] bg-[var(--background)]/40 opacity-65"
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/70 px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={p.selected}
                          onChange={(e) =>
                            updateProposal(p.key, (prev) => ({
                              ...prev,
                              selected: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 accent-amber-500"
                        />
                        <span className="text-xs font-bold">{p.clientName}</span>
                        <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold text-violet-200 border border-violet-500/30">
                          Ord. {p.orderNumber}
                        </span>
                        <span className="text-[11px] text-[var(--muted-foreground)]">
                          del {formatDateIt(p.orderDate)}
                        </span>
                      </label>

                      <button
                        type="button"
                        disabled={!p.order.source_hash}
                        onClick={() => setPreviewPdfOrder(p.order)}
                        title={
                          p.order.source_hash
                            ? "Apri PDF dell'ordine in popup"
                            : "PDF originale non disponibile"
                        }
                        className="flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-40 cursor-pointer"
                      >
                        <FileText className="h-3 w-3 text-sky-400" />
                        Vedi PDF
                      </button>

                      {p.orderHasDiscounts ? (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                          <Percent className="h-3 w-3 text-amber-400" />
                          Sconti nell&apos;ordine: Sì ({p.orderDiscountSummary.join(", ")})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-300">
                          Sconti nell&apos;ordine: No
                        </span>
                      )}

                      {(() => {
                        const ddtSum = p.linkedDdtsTotalTaxable;
                        const totalsMatch =
                          p.orderTotalNet > 0 &&
                          ddtSum > 0 &&
                          Math.abs(p.orderTotalNet - ddtSum) <= 0.1;
                        return (
                          <div
                            className={`inline-flex items-center gap-2 rounded border px-2.5 py-0.5 text-[11px] ${
                              totalsMatch
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                                : "border-slate-600/60 bg-slate-900/70 text-slate-200"
                            }`}
                            title={
                              p.linkedDdtsCount > 1
                                ? `Confronto tra valore netto ordine e somma imponibile di ${p.linkedDdtsCount} DDT collegati`
                                : "Confronto tra valore netto ordine e imponibile DDT"
                            }
                          >
                            <span>
                              Ordine:{" "}
                              <strong>{formatEur(p.orderTotalNet)}</strong>
                            </span>
                            <span className="text-[var(--muted-foreground)]">/</span>
                            <span>
                              {p.linkedDdtsCount > 1
                                ? `Somma ${p.linkedDdtsCount} DDT:`
                                : "DDT:"}{" "}
                              <strong>{formatEur(ddtSum)}</strong>
                            </span>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-[var(--muted-foreground)]">→</span>
                      <button
                        type="button"
                        onClick={() => setQuickViewDdtId(p.ddtId)}
                        title="Apri dettaglio DDT in popup"
                        className="inline-flex items-center gap-1.5 rounded bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200 border border-emerald-500/40 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        DDT n. {p.ddtDocNumber} ({formatDateIt(p.ddtDocDate)})
                        <ExternalLink className="h-3 w-3 text-emerald-300" />
                      </button>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                        {p.ddtStatus}
                      </span>
                      <button
                        type="button"
                        disabled={
                          applying ||
                          updatingKey !== null ||
                          (!p.applyOrderReference &&
                            (!p.applyDiscounts || p.discountProposals.length === 0))
                        }
                        onClick={() => void handleUpdateSingle(p)}
                        title="Aggiorna subito solo questo DDT con le impostazioni di questa scheda"
                        className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-500 disabled:opacity-40 cursor-pointer"
                      >
                        {updatingKey === p.key && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        Aggiorna solo questo
                      </button>
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="px-4 py-3 space-y-3 text-xs">
                    {/* Riferimento ordine */}
                    <div className="rounded-lg border border-[var(--border)]/80 bg-[var(--card)]/50 p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={p.applyOrderReference}
                            disabled={!p.selected}
                            onChange={(e) =>
                              updateProposal(p.key, (prev) => ({
                                ...prev,
                                applyOrderReference: e.target.checked,
                              }))
                            }
                            className="h-3.5 w-3.5 accent-violet-500"
                          />
                          Inserisci / aggiorna N° Ordine sul DDT
                        </label>
                        {p.currentOrderReference.trim() && (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                            <AlertTriangle className="h-3 w-3 text-amber-400" />
                            Numero già presente: alla conferma potrai scegliere quale mantenere
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div>
                          <div className="text-[var(--muted-foreground)] mb-0.5">
                            Riferimento attuale sul DDT:
                          </div>
                          <div className="rounded border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-[var(--muted-foreground)]">
                            {p.currentOrderReference || "(vuoto)"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[var(--muted-foreground)] mb-0.5">
                            Nuovo riferimento proposto (modificabile):
                          </div>
                          <input
                            type="text"
                            value={p.proposedOrderReference}
                            disabled={!p.selected || !p.applyOrderReference}
                            onChange={(e) =>
                              updateProposal(p.key, (prev) => ({
                                ...prev,
                                proposedOrderReference: e.target.value,
                              }))
                            }
                            className="w-full rounded border border-violet-500/40 bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:outline-none focus:border-violet-400 disabled:opacity-50"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Sconti */}
                    {p.discountProposals.length > 0 ? (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 font-medium text-amber-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={p.applyDiscounts}
                              disabled={!p.selected}
                              onChange={(e) =>
                                updateProposal(p.key, (prev) => ({
                                  ...prev,
                                  applyDiscounts: e.target.checked,
                                }))
                              }
                              className="h-3.5 w-3.5 accent-amber-500"
                            />
                            <Percent className="h-3.5 w-3.5 text-amber-400" />
                            Applica sconti trovati nell&apos;ordine ({p.discountProposals.length} righe)
                          </label>
                          <div className="text-[11px] text-[var(--muted-foreground)]">
                            Imponibile DDT: {formatEur(p.currentTaxable)} →{" "}
                            <strong className="text-amber-300">
                              {formatEur(p.proposedTaxable)}
                            </strong>
                          </div>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[11px]">
                            <thead>
                              <tr className="border-b border-[var(--border)] text-[var(--muted-foreground)]">
                                <th className="py-1 pr-2">Riga DDT (abbinamento)</th>
                                <th className="py-1 px-2 text-right">Q.tà</th>
                                <th className="py-1 px-2 text-right">Listino</th>
                                <th className="py-1 px-2 text-right">Sconto DDT</th>
                                <th className="py-1 px-2 text-right">Nuovo Sconto</th>
                                <th className="py-1 pl-2 text-right">Netto</th>
                              </tr>
                            </thead>
                            <tbody>
                              {p.discountProposals.map((d) => (
                                <tr
                                  key={d.ddtItemId}
                                  className="border-b border-[var(--border)]/40 last:border-b-0"
                                >
                                  <td className="py-1.5 pr-2">
                                    <div className="font-medium truncate max-w-[260px]" title={d.ddtDescription}>
                                      {d.ddtDescription}
                                    </div>
                                    <div className="text-[10px] text-[var(--muted-foreground)]">
                                      Abbinato per: {d.matchReason}
                                    </div>
                                  </td>
                                  <td className="py-1.5 px-2 text-right">{d.quantity}</td>
                                  <td className="py-1.5 px-2 text-right">{formatEur(d.unitPrice)}</td>
                                  <td className="py-1.5 px-2 text-right text-[var(--muted-foreground)]">
                                    {d.currentDiscountPct === "0" ? "—" : `${d.currentDiscountPct}%`}
                                  </td>
                                  <td className="py-1.5 px-2 text-right font-semibold text-amber-300">
                                    {d.proposedDiscountPct}%
                                  </td>
                                  <td className="py-1.5 pl-2 text-right">
                                    <span className="text-[var(--muted-foreground)] line-through mr-1">
                                      {formatEur(d.currentNetAmount)}
                                    </span>
                                    <span className="font-semibold text-emerald-300">
                                      {formatEur(d.proposedNetAmount)}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        {p.orderHasDiscounts
                          ? `Sconti presenti nell'ordine (${p.orderDiscountSummary.join(", ")}), già allineati o non applicabili automaticamente alle righe DDT.`
                          : "Nessuno sconto presente nell'ordine."}
                      </div>
                    )}

                    {p.ambiguousDiscountNotes.length > 0 && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
                        <div className="space-y-0.5">
                          {p.ambiguousDiscountNotes.map((note, idx) => (
                            <div key={idx}>{note}</div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
          {applyResult ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
            >
              Chiudi
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={applying}
                className="rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--accent)] disabled:opacity-40 cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => void handleConfirm()}
                disabled={loading || applying || updatingKey !== null || selectedCount === 0}
                className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-40 cursor-pointer"
              >
                {applying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Conferma e Aggiorna ({selectedCount})
              </button>
            </>
          )}
        </div>
      </div>

      <DDTQuickViewModal
        isOpen={Boolean(quickViewDdtId)}
        ddtId={quickViewDdtId}
        onClose={() => setQuickViewDdtId(null)}
      />

      <PdfPreviewModal
        order={previewPdfOrder}
        onClose={() => setPreviewPdfOrder(null)}
      />

      {conflictDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-amber-500/40 bg-[var(--card)] shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                <div>
                  <h3 className="text-sm font-bold">
                    Numero d&apos;ordine già presente sul DDT
                  </h3>
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    Ogni DDT deve avere un solo numero d&apos;ordine. Scegli quale riferimento mantenere.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConflictDialog(null)}
                className="rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
              {conflictDialog.items.map((item) => (
                <div
                  key={item.key}
                  className="rounded-lg border border-[var(--border)] bg-[var(--background)] p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-emerald-300">
                      DDT n. {item.ddtDocNumber} ({formatDateIt(item.ddtDocDate)})
                    </span>
                    <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-200 border border-violet-500/30">
                      Ord. {item.orderNumber}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2">
                    <label
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors ${
                        item.choice === "keep"
                          ? "border-emerald-500/60 bg-emerald-500/10"
                          : "border-[var(--border)] bg-[var(--card)]/50 hover:bg-[var(--accent)]/40"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`conflict-${item.key}`}
                        checked={item.choice === "keep"}
                        onChange={() =>
                          setConflictDialog((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  items: prev.items.map((it) =>
                                    it.key === item.key
                                      ? { ...it, choice: "keep" }
                                      : it
                                  ),
                                }
                              : null
                          )
                        }
                        className="mt-0.5 accent-emerald-500"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--foreground)]">
                          Mantieni attuale sul DDT
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] break-words">
                          {item.currentRef}
                        </div>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors ${
                        item.choice === "replace"
                          ? "border-amber-500/60 bg-amber-500/10"
                          : "border-[var(--border)] bg-[var(--card)]/50 hover:bg-[var(--accent)]/40"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`conflict-${item.key}`}
                        checked={item.choice === "replace"}
                        onChange={() =>
                          setConflictDialog((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  items: prev.items.map((it) =>
                                    it.key === item.key
                                      ? { ...it, choice: "replace" }
                                      : it
                                  ),
                                }
                              : null
                          )
                        }
                        className="mt-0.5 accent-amber-500"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--foreground)]">
                          Sostituisci con nuovo
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] break-words">
                          {item.newRef}
                        </div>
                      </div>
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
              <button
                type="button"
                onClick={() => setConflictDialog(null)}
                className="rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--accent)] cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmConflictChoice()}
                className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 cursor-pointer"
              >
                Conferma scelta
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
