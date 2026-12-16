import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  FileUp,
  Mail,
  FileText,
  FileSpreadsheet,
  FilePlus2,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Trash2,
  Truck,
  Archive,
  Clock,
  AlertCircle,
  Link2,
} from "lucide-react";
import type {
  ClientOrder,
  ClientOrderItem,
  ClientOrderStatus,
  MatchedDdtInfo,
  MatchedQuoteInfo,
} from "./types/clientOrder";
import {
  extractPureDdtCitations,
  extractQuoteCodesFromOrder,
  listClientOrders,
  softDeleteClientOrder,
  syncClientOrdersWithDdts,
  updateClientOrderItemDelivery,
  updateClientOrderStatus,
} from "./services/clientOrdersRepository";
import {
  exportClientOrdersReportExcel,
  exportClientOrdersReportPdf,
} from "./services/clientOrderReportService";
import { PdfImportModal } from "./components/PdfImportModal";
import { OutlookImportModal } from "./components/OutlookImportModal";
import { CreateDdtFromOrderModal } from "./components/CreateDdtFromOrderModal";
import { QuoteQuickViewModal } from "./components/QuoteQuickViewModal";
import { DDTQuickViewModal } from "@/features/ddt-studio/components/DDTQuickViewModal";

interface ClientOrdersPageProps {
  windowId?: string;
}

const STATUS_BADGES: Record<
  ClientOrderStatus,
  { label: string; className: string }
> = {
  da_consegnare: {
    label: "Da consegnare",
    className: "bg-amber-950/80 text-amber-200 border-amber-500/40",
  },
  parziale: {
    label: "Parziale",
    className: "bg-sky-950/80 text-sky-200 border-sky-500/40",
  },
  consegnato: {
    label: "Consegnato",
    className: "bg-emerald-950/80 text-emerald-200 border-emerald-500/40",
  },
  annullato: {
    label: "Annullato",
    className: "bg-slate-900 text-slate-300 border-slate-600/50",
  },
};

function formatDateIt(iso: string): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function isItemFullyDelivered(
  item: Pick<ClientOrderItem, "quantity" | "delivered_quantity">
): boolean {
  const qty = Number(item.quantity || 0);
  const del = Number(item.delivered_quantity || 0);
  return qty > 0 ? del >= qty : del > 0;
}

function computeOrderFinancials(order: ClientOrder): {
  totalNet: number;
  remainingNet: number;
} {
  const itemsSum = order.items.reduce(
    (acc, it) => acc + Number(it.total_amount || 0),
    0
  );
  const totalNet = Number(order.total_net || 0) || itemsSum;

  if (order.items.length === 0) {
    return {
      totalNet,
      remainingNet:
        order.status === "consegnato" || order.status === "annullato"
          ? 0
          : totalNet,
    };
  }

  let remainingSum = 0;
  for (const it of order.items) {
    const qty = Number(it.quantity || 0);
    const del = Number(it.delivered_quantity || 0);
    const remQty = Math.max(0, qty - del);
    if (remQty <= 0) continue;
    const unitNet =
      qty > 0 && Number(it.total_amount || 0) > 0
        ? Number(it.total_amount) / qty
        : Number(it.unit_price || 0);
    remainingSum += remQty * unitNet;
  }

  return {
    totalNet,
    remainingNet: Math.min(totalNet, Number(remainingSum.toFixed(2))),
  };
}

export const ClientOrdersPage: React.FC<ClientOrdersPageProps> = () => {
  const [orders, setOrders] = useState<ClientOrder[]>([]);
  const [ddtMatches, setDdtMatches] = useState<Map<string, MatchedDdtInfo[]>>(
    () => new Map()
  );
  const [quoteMatches, setQuoteMatches] = useState<
    Map<string, MatchedQuoteInfo[]>
  >(() => new Map());
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<"pdf" | "excel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isOutlookOpen, setIsOutlookOpen] = useState(false);
  const [quickViewDdtId, setQuickViewDdtId] = useState<string | null>(null);
  const [quickViewQuoteId, setQuickViewQuoteId] = useState<string | null>(null);
  const [createDdtOrder, setCreateDdtOrder] = useState<ClientOrder | null>(null);

  const [search, setSearch] = useState("");
  const [viewTab, setViewTab] = useState<"active" | "archive">("active");
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listClientOrders();
      const synced = await syncClientOrdersWithDdts(list);
      setOrders(synced.orders);
      setDdtMatches(synced.ddtMatches);
      setQuoteMatches(synced.quoteMatches);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const uniqueClients = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      if (o.client_name) set.add(o.client_name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "it"));
  }, [orders]);

  const searchTokens = useMemo(
    () => search.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [search]
  );
  const hasSearch = searchTokens.length > 0;

  const filteredOrders = useMemo(() => {
    const statusPriority: Record<ClientOrderStatus, number> = {
      da_consegnare: 1,
      parziale: 2,
      consegnato: 3,
      annullato: 4,
    };

    return orders
      .filter((o) => {
        const isArchive = o.status === "consegnato" || o.status === "annullato";
        if (viewTab === "active" && isArchive) return false;
        if (viewTab === "archive" && !isArchive) return false;
        if (clientFilter !== "all" && o.client_name !== clientFilter) return false;
        if (searchTokens.length === 0) return true;

        const haystack = [
          o.client_name,
          o.destination_name,
          o.order_number,
          o.customer_ref,
          o.notes,
          ...o.items.map((i) => `${i.article_code} ${i.description}`),
        ]
          .join(" ")
          .toLowerCase();
        return searchTokens.every((tok) => haystack.includes(tok));
      })
      .sort((a, b) => {
        const pDiff = statusPriority[a.status] - statusPriority[b.status];
        if (pDiff !== 0) return pDiff;
        const dateA = a.order_date || "";
        const dateB = b.order_date || "";
        if (dateA !== dateB) return dateB.localeCompare(dateA);
        return (b.order_number || "").localeCompare(a.order_number || "");
      });
  }, [orders, viewTab, clientFilter, searchTokens]);

  const counts = useMemo(() => {
    let active = 0;
    let archive = 0;
    for (const o of orders) {
      if (o.status === "consegnato" || o.status === "annullato") archive++;
      else active++;
    }
    return { active, archive };
  }, [orders]);

  const toggleExpand = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const handleStatusChange = async (
    orderId: string,
    newStatus: ClientOrderStatus
  ) => {
    try {
      await updateClientOrderStatus(orderId, newStatus);
      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== orderId) return o;
          const updatedItems =
            newStatus === "consegnato"
              ? o.items.map((it) => ({ ...it, delivered_quantity: it.quantity }))
              : newStatus === "da_consegnare"
              ? o.items.map((it) => ({ ...it, delivered_quantity: 0 }))
              : o.items;
          return { ...o, status: newStatus, items: updatedItems };
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleItemDelivered = async (
    order: ClientOrder,
    item: ClientOrderItem,
    checked: boolean
  ) => {
    const nextQty = checked ? Number(item.quantity || 1) : 0;
    try {
      const nextStatus = await updateClientOrderItemDelivery(
        order.id,
        item.id,
        nextQty
      );
      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== order.id) return o;
          return {
            ...o,
            status: nextStatus,
            items: o.items.map((it) =>
              it.id === item.id ? { ...it, delivered_quantity: nextQty } : it
            ),
          };
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (order: ClientOrder) => {
    try {
      await softDeleteClientOrder(order.id);
      setOrders((prev) => prev.filter((o) => o.id !== order.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportPdf = async () => {
    setExporting("pdf");
    setError(null);
    try {
      const res = await exportClientOrdersReportPdf(
        filteredOrders,
        ddtMatches,
        viewTab === "active"
          ? "Resoconto Ordini da Consegnare"
          : "Archivio Ordini Clienti"
      );
      setNotice(`Resoconto PDF salvato sul Desktop: ${res.filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(null);
    }
  };

  const handleExportExcel = async () => {
    setExporting("excel");
    setError(null);
    try {
      const res = await exportClientOrdersReportExcel(filteredOrders, ddtMatches);
      setNotice(`Resoconto Excel salvato sul Desktop: ${res.filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[var(--background)] text-[var(--foreground)]">
      {/* Toolbar superiore */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--card)] px-5 py-3">
        <div className="flex items-center gap-2.5">
          <Truck className="h-5 w-5 text-violet-400" />
          <div>
            <h1 className="text-sm font-bold">
              Ordini Clienti &amp; Resoconto Consegne
            </h1>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Importa PDF d&apos;ordine, verifica automaticamente le voci consegnate tramite DDT e crea nuovi DDT in un clic.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsOutlookOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 cursor-pointer"
          >
            <Mail className="h-3.5 w-3.5" />
            Controlla Outlook
          </button>

          <button
            type="button"
            onClick={() => setIsImportOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 cursor-pointer"
          >
            <FileUp className="h-3.5 w-3.5" />
            Importa PDF Ordini
          </button>

          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={filteredOrders.length === 0 || exporting !== null}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--accent)] disabled:opacity-40 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 text-red-400" />
            {exporting === "pdf" ? "Esportazione…" : "Resoconto PDF"}
          </button>

          <button
            type="button"
            onClick={() => void handleExportExcel()}
            disabled={filteredOrders.length === 0 || exporting !== null}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--accent)] disabled:opacity-40 cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            {exporting === "excel" ? "Esportazione…" : "Excel"}
          </button>

          <button
            type="button"
            onClick={() => void loadData()}
            className="rounded-lg border border-[var(--border)] p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
            title="Sincronizza con DDT"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Filtri a sinistra + Tab In Corso / Archivio a destra */}
      <div className="border-b border-[var(--border)] bg-[var(--card)]/50 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <select
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            style={{ colorScheme: "dark" }}
            className="rounded-lg border border-[var(--border)] bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 shrink-0"
          >
            <option value="all" className="bg-slate-900 text-slate-100">
              Tutti i clienti
            </option>
            {uniqueClients.map((c) => (
              <option key={c} value={c} className="bg-slate-900 text-slate-100">
                {c}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[280px] max-w-[34rem]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-foreground)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca ordine, cliente, articolo…"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setViewTab("active")}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 cursor-pointer ${
              viewTab === "active"
                ? "border-amber-500/50 bg-amber-500/15 text-amber-200 font-semibold"
                : "border-[var(--border)] text-[var(--muted-foreground)]"
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            Da consegnare / Parziali ({counts.active})
          </button>

          <button
            type="button"
            onClick={() => setViewTab("archive")}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 cursor-pointer ${
              viewTab === "archive"
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 font-semibold"
                : "border-[var(--border)] text-[var(--muted-foreground)]"
            }`}
          >
            <Archive className="h-3.5 w-3.5" />
            Archivio (Completati / Annullati): {counts.archive}
          </button>
        </div>
      </div>

      {/* Messaggi */}
      {notice && (
        <div className="mx-5 mt-3 flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-300">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-200 hover:underline cursor-pointer"
          >
            Chiudi
          </button>
        </div>
      )}

      {error && (
        <div className="mx-5 mt-3 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Lista Ordini */}
      <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
        {!loading && filteredOrders.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] py-14 text-center">
            <Truck className="h-10 w-10 text-[var(--muted-foreground)]/50 mb-3" />
            <p className="text-sm font-semibold">
              {viewTab === "active"
                ? "Nessun ordine da consegnare"
                : "Nessun ordine completato o annullato"}
            </p>
            <p className="mt-1 max-w-md text-xs text-[var(--muted-foreground)]">
              {viewTab === "active"
                ? 'Clicca su "Importa PDF Ordini" per caricare nuovi ordini dei clienti.'
                : "Gli ordini completati o annullati appariranno automaticamente qui."}
            </p>
          </div>
        ) : (
          filteredOrders.map((order) => {
            const isExpanded = hasSearch || expandedId === order.id;
            const matchedDdts = ddtMatches.get(order.id) || [];
            const matchedQuotes = quoteMatches.get(order.id) || [];
            const pureDdtCitations = extractPureDdtCitations(
              order.linked_ddt_numbers
            );
            const quotedCodes = extractQuoteCodesFromOrder(order);
            const { totalNet, remainingNet } = computeOrderFinancials(order);
            const deliveredItemsCount = order.items.filter((it) =>
              isItemFullyDelivered(it)
            ).length;
            const totalItemsCount = order.items.length;

            return (
              <div
                key={order.id}
                className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div
                    className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
                    onClick={() => toggleExpand(order.id)}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" />
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold truncate">
                          {order.client_name}
                        </span>
                        <span className="rounded bg-[var(--background)] px-2 py-0.5 font-mono text-[11px] font-semibold border border-[var(--border)]">
                          Ord. {order.order_number}
                        </span>
                        {order.customer_ref && (
                          <span className="text-[11px] text-[var(--muted-foreground)]">
                            Rif: {order.customer_ref}
                          </span>
                        )}

                        {matchedDdts.length > 0 ? (
                          matchedDdts.map((ddt) => (
                            <button
                              key={String(ddt.id)}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuickViewDdtId(String(ddt.id));
                              }}
                              className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/25 hover:underline cursor-pointer"
                              title="Apri anteprima DDT"
                            >
                              <Link2 className="h-3 w-3" />
                              DDT {ddt.doc_number} ({ddt.doc_date})
                            </button>
                          ))
                        ) : pureDdtCitations.length > 0 ? (
                          <span className="flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                            <Link2 className="h-3 w-3" />
                            DDT citato: {pureDdtCitations.join(", ")}
                          </span>
                        ) : null}

                        {matchedQuotes.length > 0
                          ? matchedQuotes.map((q) => (
                              <button
                                key={q.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setQuickViewQuoteId(q.id);
                                }}
                                className="flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-300 hover:bg-indigo-500/25 hover:underline cursor-pointer"
                                title="Apri anteprima Preventivo"
                              >
                                <FileText className="h-3 w-3" />
                                Prev. {q.quote_code}
                              </button>
                            ))
                          : quotedCodes.length > 0
                          ? quotedCodes.map((code) => (
                              <span
                                key={code}
                                className="flex items-center gap-1 rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-300"
                              >
                                <FileText className="h-3 w-3" />
                                Prev. citato: {code}
                              </span>
                            ))
                          : null}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted-foreground)]">
                        {order.destination_name && (
                          <span className="truncate max-w-md">
                            Dest: {order.destination_name}
                          </span>
                        )}
                        <span>Ordine del: {formatDateIt(order.order_date)}</span>
                        <span
                          className={`font-semibold ${
                            deliveredItemsCount === totalItemsCount &&
                            totalItemsCount > 0
                              ? "text-emerald-400"
                              : deliveredItemsCount > 0
                              ? "text-sky-400"
                              : "text-amber-300"
                          }`}
                        >
                          {deliveredItemsCount}/{totalItemsCount} articoli consegnati
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {totalNet > 0 && (
                      <div className="text-right tabular-nums leading-tight mr-1">
                        <div className="text-[11px] font-semibold">
                          <span className="text-[var(--muted-foreground)] font-normal mr-1">
                            Rimanenza:
                          </span>
                          <span
                            className={
                              remainingNet <= 0.005
                                ? "text-emerald-400"
                                : remainingNet < totalNet
                                ? "text-amber-300"
                                : "text-[var(--foreground)]"
                            }
                          >
                            € {remainingNet.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[10px] text-[var(--muted-foreground)]">
                          Totale: € {totalNet.toFixed(2)}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setCreateDdtOrder(order)}
                      className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                      title="Crea un nuovo DDT precompilato da questo ordine"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" />
                      Crea DDT
                    </button>

                    <select
                      value={order.status}
                      onChange={(e) =>
                        void handleStatusChange(
                          order.id,
                          e.target.value as ClientOrderStatus
                        )
                      }
                      style={{ colorScheme: "dark" }}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer focus:outline-none ${
                        STATUS_BADGES[order.status].className
                      }`}
                    >
                      <option
                        value="da_consegnare"
                        className="bg-slate-900 text-slate-100"
                      >
                        Da consegnare
                      </option>
                      <option
                        value="parziale"
                        className="bg-slate-900 text-slate-100"
                      >
                        Parziale
                      </option>
                      <option
                        value="consegnato"
                        className="bg-slate-900 text-slate-100"
                      >
                        Consegnato
                      </option>
                      <option
                        value="annullato"
                        className="bg-slate-900 text-slate-100"
                      >
                        Annullato
                      </option>
                    </select>

                    <button
                      type="button"
                      onClick={() => void handleDelete(order)}
                      className="rounded p-1.5 text-[var(--muted-foreground)] hover:bg-red-500/10 hover:text-red-400 cursor-pointer"
                      title="Elimina ordine"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-[var(--border)] bg-[var(--background)]/50 px-4 py-3">
                    {order.items.length === 0 ? (
                      <p className="text-xs text-[var(--muted-foreground)]">
                        Nessuna riga articolo registrata.
                      </p>
                    ) : (
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border)] text-[10px] uppercase text-[var(--muted-foreground)]">
                            <th className="py-1.5 pr-2 w-10 text-center">Cons.</th>
                            <th className="py-1.5 pr-2">Cod. Articolo</th>
                            <th className="py-1.5 pr-2">Descrizione</th>
                            <th className="py-1.5 pr-2">Stato</th>
                            <th className="py-1.5 pr-2 text-right">Q.tà</th>
                            <th className="py-1.5 pr-2">U.M.</th>
                            <th className="py-1.5 pr-2 text-right">Prezzo</th>
                            <th className="py-1.5 text-right">Totale</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...order.items]
                            .sort((a, b) => {
                              if (hasSearch) {
                                const textA = `${a.article_code} ${a.description}`.toLowerCase();
                                const textB = `${b.article_code} ${b.description}`.toLowerCase();
                                const matchA = searchTokens.every((t) => textA.includes(t)) ? 0 : 1;
                                const matchB = searchTokens.every((t) => textB.includes(t)) ? 0 : 1;
                                if (matchA !== matchB) return matchA - matchB;
                              }
                              const delA = isItemFullyDelivered(a) ? 2 : a.delivered_quantity > 0 ? 1 : 0;
                              const delB = isItemFullyDelivered(b) ? 2 : b.delivered_quantity > 0 ? 1 : 0;
                              if (delA !== delB) return delA - delB;
                              return a.line_number - b.line_number;
                            })
                            .map((item) => {
                            const itemText = `${item.article_code} ${item.description}`.toLowerCase();
                            const isSearchMatch =
                              hasSearch && searchTokens.every((t) => itemText.includes(t));
                            const delivered = isItemFullyDelivered(item);
                            const partial =
                              !delivered && item.delivered_quantity > 0;
                            return (
                              <tr
                                key={item.id}
                                onClick={() =>
                                  void handleToggleItemDelivered(
                                    order,
                                    item,
                                    !delivered
                                  )
                                }
                                className={`border-b border-[var(--border)]/40 last:border-b-0 cursor-pointer transition-colors ${
                                  isSearchMatch
                                    ? "bg-violet-500/15"
                                    : delivered
                                    ? "bg-emerald-500/5 text-[var(--muted-foreground)]"
                                    : "hover:bg-[var(--accent)]/40"
                                }`}
                              >
                                <td
                                  className="py-1.5 pr-2 text-center"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={delivered}
                                    onChange={(e) =>
                                      void handleToggleItemDelivered(
                                        order,
                                        item,
                                        e.target.checked
                                      )
                                    }
                                    className="h-4 w-4 rounded accent-emerald-500 cursor-pointer"
                                    aria-label={`Segna ${item.description} come consegnato`}
                                  />
                                </td>
                                <td className="py-1.5 pr-2 font-mono text-[11px] text-[var(--muted-foreground)]">
                                  {item.article_code || "—"}
                                </td>
                                <td
                                  className={`py-1.5 pr-2 ${
                                    delivered ? "line-through opacity-75" : ""
                                  }`}
                                >
                                  {item.description}
                                </td>
                                <td className="py-1.5 pr-2">
                                  {delivered ? (
                                    <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                      Consegnato
                                    </span>
                                  ) : partial ? (
                                    <span className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                                      Parziale ({item.delivered_quantity}/
                                      {item.quantity})
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                      Da consegnare
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">
                                  {item.quantity}
                                </td>
                                <td className="py-1.5 pr-2 text-[var(--muted-foreground)]">
                                  {item.unit}
                                </td>
                                <td className="py-1.5 pr-2 text-right tabular-nums">
                                  {item.unit_price
                                    ? `€ ${item.unit_price.toFixed(2)}`
                                    : "—"}
                                </td>
                                <td className="py-1.5 text-right font-medium tabular-nums">
                                  {item.total_amount
                                    ? `€ ${item.total_amount.toFixed(2)}`
                                    : "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                    {order.notes && (
                      <p className="mt-2 text-[11px] text-[var(--muted-foreground)]">
                        <strong>Note:</strong> {order.notes}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <PdfImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImported={(count) => {
          setNotice(
            `Importat${count === 1 ? "o" : "i"} ${count} ordin${
              count === 1 ? "e" : "i"
            } da PDF con successo.`
          );
          void loadData();
        }}
      />

      <OutlookImportModal
        isOpen={isOutlookOpen}
        onClose={() => setIsOutlookOpen(false)}
        onImported={(summaryText) => {
          setNotice(summaryText);
          void loadData();
        }}
      />

      <CreateDdtFromOrderModal
        order={createDdtOrder}
        onClose={() => setCreateDdtOrder(null)}
      />

      <DDTQuickViewModal
        isOpen={Boolean(quickViewDdtId)}
        onClose={() => setQuickViewDdtId(null)}
        ddtId={quickViewDdtId}
      />

      <QuoteQuickViewModal
        isOpen={Boolean(quickViewQuoteId)}
        onClose={() => setQuickViewQuoteId(null)}
        quoteId={quickViewQuoteId}
      />
    </div>
  );
};
