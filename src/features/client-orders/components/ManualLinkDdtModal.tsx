import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Eye,
  Link2,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import { ddtRepository } from "@/features/ddt-studio/services/ddtRepository";
import { DDTQuickViewModal } from "@/features/ddt-studio/components/DDTQuickViewModal";
import type { DdtArchiveEntry } from "@/features/ddt-studio/models/ddt";
import type { ClientOrder } from "../types/clientOrder";
import {
  applyOrderDdtSyncProposals,
  buildMergedOrderReference,
  formatOrderReferencePart,
} from "../services/orderToDdtSyncService";
import { doesOrderReferenceMatch } from "../services/clientOrdersRepository";

interface ManualLinkDdtModalProps {
  open: boolean;
  order: ClientOrder | null;
  onClose: () => void;
  onLinked: (message: string) => void | Promise<void>;
}

function formatDateIt(iso?: string): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function formatEur(val?: number): string {
  const num = Number(val) || 0;
  return `€ ${num.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function extractSuggestedDdtNumbers(order: ClientOrder): string[] {
  const haystack = [
    order.customer_ref || "",
    order.notes || "",
    order.internal_notes || "",
    ...order.items.map((it) => `${it.article_code || ""} ${it.description || ""}`),
  ].join(" ");

  const found = new Set<string>();
  const regex = /\b(?:BRICODDT|DDT)\s*(?:N[°.]?\s*)?(\d{2,6})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(haystack)) !== null) {
    if (match[1]) found.add(match[1]);
  }
  return Array.from(found);
}

function normalizeClientName(name?: string): string {
  return String(name || "")
    .toLowerCase()
    .replace(/\b(s\.?r\.?l\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?)\b/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

export const ManualLinkDdtModal: React.FC<ManualLinkDdtModalProps> = ({
  open,
  order,
  onClose,
  onLinked,
}) => {
  const [ddts, setDdts] = useState<DdtArchiveEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [onlySameClient, setOnlySameClient] = useState(true);
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);
  const [previewDdtId, setPreviewDdtId] = useState<string | null>(null);

  useEscClose(open && !previewDdtId, () => {
    if (!linkingId) onClose();
  });

  const suggestedNumbers = useMemo(
    () => (order ? extractSuggestedDdtNumbers(order) : []),
    [order]
  );

  useEffect(() => {
    if (!open || !order) return;
    let active = true;
    setError(null);
    setSearch("");
    setOnlySameClient(true);
    setOnlyUnlinked(false);
    setPreviewDdtId(null);
    setLoading(true);

    const orderYear = Number((order.order_date || "").slice(0, 4)) || new Date().getFullYear();
    const currentYear = new Date().getFullYear();
    const years = Array.from(new Set([orderYear, currentYear, currentYear - 1]));

    Promise.all(years.map((yr) => ddtRepository.getRecentDdts(yr)))
      .then((chunks) => {
        if (!active) return;
        const map = new Map<string, DdtArchiveEntry>();
        for (const list of chunks) {
          for (const d of list) {
            if (!map.has(d.id)) map.set(d.id, d);
          }
        }
        setDdts(Array.from(map.values()));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Errore caricamento elenco DDT.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, order]);

  const filteredDdts = useMemo(() => {
    if (!order) return [];
    const targetClient = normalizeClientName(order.client_name);
    const tokens = search
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const scored = ddts
      .filter((d) => {
        const docNumStr = String(d.doc_number ?? "").trim();
        const isSuggested = docNumStr !== "" && suggestedNumbers.includes(docNumStr);
        if (onlySameClient && !isSuggested && targetClient) {
          const dClient = normalizeClientName(d.client_name);
          if (!dClient.includes(targetClient) && !targetClient.includes(dClient)) {
            return false;
          }
        }
        if (onlyUnlinked && !isSuggested && String(d.order_reference || "").trim().length > 0) {
          return false;
        }
        if (tokens.length > 0) {
          const haystack = [
            d.series ? `${d.series}/${d.doc_number ?? ""}` : String(d.doc_number ?? ""),
            d.client_name || "",
            d.destination_name || "",
            d.destination_address || "",
            d.destination_city || "",
            d.order_reference || "",
            formatDateIt(d.doc_date),
          ]
            .join(" ")
            .toLowerCase();
          return tokens.every((t) => haystack.includes(t));
        }
        return true;
      })
      .map((d) => {
        const docNumStr = String(d.doc_number ?? "").trim();
        const isSuggested = docNumStr !== "" && suggestedNumbers.includes(docNumStr);
        const alreadyLinkedThis = doesOrderReferenceMatch(
          d.order_reference || "",
          order.order_number
        );
        const hasNoOrderRef = !String(d.order_reference || "").trim();
        const priority = isSuggested ? 0 : hasNoOrderRef ? 1 : alreadyLinkedThis ? 3 : 2;
        return { ddt: d, isSuggested, alreadyLinkedThis, hasNoOrderRef, priority };
      });

    scored.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const dateCmp = String(b.ddt.doc_date || "").localeCompare(String(a.ddt.doc_date || ""));
      if (dateCmp !== 0) return dateCmp;
      return (Number(b.ddt.doc_number) || 0) - (Number(a.ddt.doc_number) || 0);
    });

    return scored.slice(0, 120);
  }, [ddts, order, search, onlySameClient, onlyUnlinked, suggestedNumbers]);

  if (!open || !order) return null;

  const appendOrderPart = formatOrderReferencePart(order);
  const orderTotalNet =
    Number(order.total_net) ||
    order.items.reduce((sum, it) => sum + (Number(it.total_amount) || 0), 0);

  const handleLink = async (ddt: DdtArchiveEntry) => {
    if (linkingId) return;
    setLinkingId(ddt.id);
    setError(null);
    try {
      const currentRef = String(ddt.order_reference || "").trim();
      const proposedRef = buildMergedOrderReference(currentRef, appendOrderPart);
      const docLabel = `${ddt.series ? `${ddt.series}/` : ""}${ddt.doc_number ?? "BOZ"}`;
      const taxable = Number(ddt.total_document) || 0;

      const res = await applyOrderDdtSyncProposals([
        {
          key: `manual:${order.id}:${ddt.id}`,
          order,
          orderId: order.id,
          orderNumber: order.order_number,
          orderDate: order.order_date,
          clientName: order.client_name,
          orderHasDiscounts: false,
          orderDiscountSummary: [],
          orderTotalNet,
          linkedDdtsCount: 1,
          linkedDdtsTotalTaxable: taxable,
          ddtId: ddt.id,
          ddtDocNumber: docLabel,
          ddtDocDate: ddt.doc_date || "",
          ddtStatus: ddt.status,
          currentOrderReference: currentRef,
          proposedOrderReference: proposedRef,
          appendOrderPart,
          currentTaxable: taxable,
          proposedTaxable: taxable,
          discountProposals: [],
          ambiguousDiscountNotes: [],
          selected: true,
          applyOrderReference: true,
          applyDiscounts: false,
        },
      ]);

      if (res.errors.length > 0) {
        setError(res.errors[0].message);
        return;
      }

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ddt-data-updated"));
      }
      await onLinked(
        `Ordine ${order.order_number} associato alla DDT ${docLabel} (${proposedRef}).`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Errore associazione DDT.");
    } finally {
      setLinkingId(null);
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        onClick={(e) => {
          if (e.target === e.currentTarget && !linkingId) onClose();
        }}
      >
        <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--background)]/70 px-5 py-3.5">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--foreground)]">
                <Link2 className="h-4 w-4 text-amber-400" />
                Associa manualmente una DDT all&apos;Ordine
              </h2>
              <p className="mt-0.5 text-xs text-[var(--muted-foreground)] truncate">
                <strong className="text-[var(--foreground)]">{order.client_name}</strong>
                {" · "}Ord. <span className="font-mono font-semibold text-violet-300">{order.order_number}</span>
                {order.order_date ? ` del ${formatDateIt(order.order_date)}` : ""}
                {orderTotalNet > 0 ? ` · ${formatEur(orderTotalNet)}` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={Boolean(linkingId)}
              className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)] cursor-pointer disabled:opacity-40"
              title="Chiudi (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Barra filtri */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-5 py-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-foreground)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cerca per N° DDT, destinazione, data, ordine..."
                className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] py-1.5 pl-8 pr-3 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
                autoFocus
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlySameClient((v) => !v)}
              className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                onlySameClient
                  ? "border-[var(--primary)]/50 bg-[var(--primary)]/15 text-blue-300"
                  : "border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]"
              }`}
            >
              {onlySameClient ? "Solo questo cliente" : "Tutti i clienti"}
            </button>

            <button
              type="button"
              onClick={() => setOnlyUnlinked((v) => !v)}
              className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                onlyUnlinked
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                  : "border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]"
              }`}
            >
              Solo senza ordine
            </button>
          </div>

          {suggestedNumbers.length > 0 && (
            <div className="flex items-center gap-2 border-b border-emerald-500/30 bg-emerald-500/10 px-5 py-1.5 text-[11px] text-emerald-200">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>
                Rilevato nell&apos;ordine il possibile riferimento DDT:{" "}
                <strong className="font-mono text-white">{suggestedNumbers.join(", ")}</strong>
                {" "}(messo in cima alla lista).
              </span>
            </div>
          )}

          {error && (
            <div className="border-b border-red-500/30 bg-red-500/10 px-5 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          {/* Lista DDT */}
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted-foreground)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--primary)]" />
                Caricamento DDT in corso...
              </div>
            ) : filteredDdts.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--muted-foreground)]">
                Nessuna DDT trovata con questi filtri.
              </div>
            ) : (
              <div className="space-y-1.5">
                {filteredDdts.map(({ ddt, isSuggested, alreadyLinkedThis, hasNoOrderRef }) => {
                  const docLabel = `${ddt.series ? `${ddt.series}/` : ""}${ddt.doc_number ?? "BOZ"}`;
                  const isBusy = linkingId === ddt.id;
                  const dest = ddt.destination_name || ddt.destination_city || ddt.destination_address || "—";

                  return (
                    <div
                      key={ddt.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                        isSuggested
                          ? "border-emerald-500/60 bg-emerald-500/10"
                          : hasNoOrderRef
                          ? "border-amber-500/30 bg-[var(--background)]/70 hover:border-amber-400/60"
                          : "border-[var(--border)] bg-[var(--background)]/50 hover:border-slate-500"
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span
                          className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold ${
                            isSuggested
                              ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                              : hasNoOrderRef
                              ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          }`}
                        >
                          DDT {docLabel}
                        </span>

                        <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                          {formatDateIt(ddt.doc_date)}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isSuggested && (
                              <span className="shrink-0 rounded bg-emerald-500/25 px-1.5 py-0.2 text-[9px] font-bold uppercase text-emerald-200 border border-emerald-400/40">
                                Suggerita
                              </span>
                            )}
                            {!onlySameClient && (
                              <span className="font-semibold text-[var(--foreground)] truncate">
                                {ddt.client_name} ·
                              </span>
                            )}
                            <span className="truncate text-[var(--foreground)]/90">{dest}</span>
                          </div>
                          <div className="text-[10px] text-[var(--muted-foreground)] truncate">
                            {ddt.order_reference
                              ? `Ordine attuale: ${ddt.order_reference}`
                              : "Nessun ordine associato (gialla in OR Numbers)"}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[var(--foreground)] min-w-[78px] text-right">
                          {formatEur(Number(ddt.total_document) || 0)}
                        </span>

                        <button
                          type="button"
                          onClick={() => setPreviewDdtId(ddt.id)}
                          className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-sky-400/60 hover:text-sky-300 cursor-pointer"
                          title="Apri anteprima completa della DDT"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Dettagli</span>
                        </button>

                        {alreadyLinkedThis ? (
                          <span className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Già associata
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(linkingId)}
                            onClick={() => void handleLink(ddt)}
                            className="flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-40 cursor-pointer"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Link2 className="h-3.5 w-3.5" />
                            )}
                            <span>Associa</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--background)]/60 px-5 py-2.5 text-[11px] text-[var(--muted-foreground)]">
            <span>
              Verrà aggiunto alla DDT: <strong className="font-mono text-[var(--foreground)]">{appendOrderPart}</strong>
            </span>
            <button
              type="button"
              onClick={onClose}
              disabled={Boolean(linkingId)}
              className="rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--secondary)] cursor-pointer disabled:opacity-40"
            >
              Chiudi
            </button>
          </div>
        </div>
      </div>

      {previewDdtId && (
        <DDTQuickViewModal
          isOpen={Boolean(previewDdtId)}
          onClose={() => setPreviewDdtId(null)}
          ddtId={previewDdtId}
        />
      )}
    </>
  );
};
