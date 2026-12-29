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
  X,
  StickyNote,
  Sparkles,
  Loader2,
} from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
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
  updateClientOrderInternalNotes,
  updateClientOrderItemDelivery,
  updateClientOrderStatus,
} from "./services/clientOrdersRepository";
import {
  exportClientOrdersReportExcel,
  exportClientOrdersReportPdf,
} from "./services/clientOrderReportService";
import { deleteClientOrderPdfCopy } from "./services/outlookOrdersService";
import { PdfImportModal } from "./components/PdfImportModal";
import { OutlookImportModal } from "./components/OutlookImportModal";
import { AutoOutlookDaysModal } from "./components/AutoOutlookDaysModal";
import { PendingAutoOrdersPanel } from "./components/PendingAutoOrdersPanel";
import { useClientOrderImportStore } from "./stores/useClientOrderImportStore";
import { CreateDdtFromOrderModal } from "./components/CreateDdtFromOrderModal";
import { QuoteQuickViewModal } from "./components/QuoteQuickViewModal";
import { PdfPreviewModal } from "./components/PdfPreviewModal";
import { SyncOrderToDdtModal } from "./components/SyncOrderToDdtModal";
import { ManualLinkDdtModal } from "./components/ManualLinkDdtModal";
import {
  findOrderDdtSyncCandidates,
  loadKeptOrderDdtRefs,
} from "./services/orderToDdtSyncService";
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
  const [undoItemState, setUndoItemState] = useState<{
    orderId: string;
    itemId: string;
    prevDeliveredQty: number;
    description: string;
  } | null>(null);

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isOutlookOpen, setIsOutlookOpen] = useState(false);
  const [isAutoOutlookOpen, setIsAutoOutlookOpen] = useState(false);
  const [isSyncOrderDdtOpen, setIsSyncOrderDdtOpen] = useState(false);
  const autoIsRunning = useClientOrderImportStore((s) => s.autoIsRunning);
  const startAutoOutlook = useClientOrderImportStore((s) => s.startAutoOutlook);
  const pendingAutoOrdersCount = useClientOrderImportStore(
    (s) => s.pendingAutoOrders.length
  );
  const [quickViewDdtId, setQuickViewDdtId] = useState<string | null>(null);
  const [quickViewQuoteId, setQuickViewQuoteId] = useState<string | null>(null);
  const [createDdtOrder, setCreateDdtOrder] = useState<ClientOrder | null>(null);
  const [previewPdfOrder, setPreviewPdfOrder] = useState<ClientOrder | null>(null);
  const [manualLinkOrder, setManualLinkOrder] = useState<ClientOrder | null>(null);
  const [notesModalOrder, setNotesModalOrder] = useState<ClientOrder | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  useEscClose(Boolean(notesModalOrder) && !savingNotes, () => setNotesModalOrder(null));

  const [search, setSearch] = useState("");
  const [viewTab, setViewTab] = useState<"active" | "archive">("active");
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [frozenItemOrder, setFrozenItemOrder] = useState<string[]>([]);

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
    const onUpdated = () => {
      void loadData();
    };
    window.addEventListener("last:client-orders-updated", onUpdated);
    return () => window.removeEventListener("last:client-orders-updated", onUpdated);
  }, [loadData]);

  const syncOrderDdtCandidates = useMemo(
    () => findOrderDdtSyncCandidates(orders, ddtMatches, loadKeptOrderDdtRefs()),
    [orders, ddtMatches]
  );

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

  const matchesFilter = useMemo(() => {
    return (o: ClientOrder) => {
      if (clientFilter !== "all" && o.client_name !== clientFilter) return false;
      if (searchTokens.length === 0) return true;
      const haystack = [
        o.client_name,
        o.destination_name,
        o.order_number,
        o.customer_ref,
        o.notes,
        o.internal_notes,
        ...o.items.map((i) => `${i.article_code} ${i.description}`),
      ]
        .join(" ")
        .toLowerCase();
      return searchTokens.every((tok) => haystack.includes(tok));
    };
  }, [clientFilter, searchTokens]);

  const filteredOrders = useMemo(() => {
    const statusPriority: Record<ClientOrderStatus, number> = {
      da_consegnare: 1,
      parziale: 2,
      consegnato: 3,
      annullato: 4,
    };

    return orders
      .filter((o) => {
        if (!matchesFilter(o)) return false;
        // Con ricerca attiva cerca in entrambe le finestre (da consegnare e completati)
        if (hasSearch) return true;
        const isArchive = o.status === "consegnato" || o.status === "annullato";
        if (viewTab === "active" && isArchive) return false;
        if (viewTab === "archive" && !isArchive) return false;
        return true;
      })
      .sort((a, b) => {
        const pDiff = statusPriority[a.status] - statusPriority[b.status];
        if (pDiff !== 0) return pDiff;
        const dateA = a.order_date || "";
        const dateB = b.order_date || "";
        if (dateA !== dateB) return dateB.localeCompare(dateA);
        return (b.order_number || "").localeCompare(a.order_number || "");
      });
  }, [orders, viewTab, hasSearch, matchesFilter]);

  const counts = useMemo(() => {
    let active = 0;
    let archive = 0;
    for (const o of orders) {
      if (!matchesFilter(o)) continue;
      if (o.status === "consegnato" || o.status === "annullato") archive++;
      else active++;
    }
    return { active, archive };
  }, [orders, matchesFilter]);

  const toggleExpand = (order: ClientOrder) => {
    if (expandedId === order.id) {
      setExpandedId(null);
      setFrozenItemOrder([]);
      return;
    }
    const sortedIds = [...order.items]
      .sort((a, b) => {
        const delA = isItemFullyDelivered(a) ? 2 : a.delivered_quantity > 0 ? 1 : 0;
        const delB = isItemFullyDelivered(b) ? 2 : b.delivered_quantity > 0 ? 1 : 0;
        if (delA !== delB) return delA - delB;
        return a.line_number - b.line_number;
      })
      .map((i) => i.id);
    setExpandedId(order.id);
    setFrozenItemOrder(sortedIds);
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
    const prevQty = Number(item.delivered_quantity || 0);
    const nextQty = checked ? Number(item.quantity || 1) : 0;
    const nextSource = checked ? ("manual" as const) : ("" as const);
    try {
      const nextStatus = await updateClientOrderItemDelivery(
        order.id,
        item.id,
        nextQty,
        "manual"
      );
      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== order.id) return o;
          return {
            ...o,
            status: nextStatus,
            items: o.items.map((it) =>
              it.id === item.id
                ? { ...it, delivered_quantity: nextQty, delivery_source: nextSource }
                : it
            ),
          };
        })
      );
      setUndoItemState({
        orderId: order.id,
        itemId: item.id,
        prevDeliveredQty: prevQty,
        description: item.description,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUndoItemToggle = async () => {
    if (!undoItemState) return;
    const { orderId, itemId, prevDeliveredQty } = undoItemState;
    try {
      const nextStatus = await updateClientOrderItemDelivery(
        orderId,
        itemId,
        prevDeliveredQty
      );
      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== orderId) return o;
          return {
            ...o,
            status: nextStatus,
            items: o.items.map((it) =>
              it.id === itemId
                ? { ...it, delivered_quantity: prevDeliveredQty }
                : it
            ),
          };
        })
      );
      setUndoItemState(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (order: ClientOrder) => {
    try {
      await softDeleteClientOrder(order.id);
      const remainingSameHash = orders.some(
        (o) => o.id !== order.id && o.source_hash && o.source_hash === order.source_hash
      );
      if (order.source_hash && !remainingSameHash) {
        await deleteClientOrderPdfCopy(order.source_hash);
      }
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
            disabled={autoIsRunning}
            onClick={() => setIsAutoOutlookOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/90 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
            title="Controlla Outlook in background e metti gli ordini trovati in attesa di conferma"
          >
            {autoIsRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Auto Outlook
          </button>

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
            onClick={() => setIsSyncOrderDdtOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
            title="Controlla i DDT collegati senza numero d'ordine e apri il resoconto prima di aggiornare"
          >
            <Link2 className="h-3.5 w-3.5 text-amber-400" />
            Associa DDT a N° Ordine
            {syncOrderDdtCandidates.length > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-bold text-slate-950">
                {syncOrderDdtCandidates.length}
              </span>
            )}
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
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] pl-8 pr-8 py-1.5 text-xs focus:outline-none focus:border-violet-500"
            />
            {search.length > 0 && (
              <button
                type="button"
                onClick={() => setSearch("")}
                title="Cancella ricerca"
                aria-label="Cancella ricerca"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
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
            Archivio (Completati): {counts.archive}
          </button>
        </div>
      </div>

      {/* Messaggi */}
      {undoItemState && (
        <div className="mx-5 mt-3 flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-200">
          <span className="truncate mr-3">
            Aggiornato stato articolo: <strong>{undoItemState.description}</strong>
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void handleUndoItemToggle()}
              className="rounded border border-sky-400/50 bg-sky-500/20 px-2.5 py-0.5 font-semibold text-sky-100 hover:bg-sky-500/30 cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="button"
              onClick={() => setUndoItemState(null)}
              className="text-sky-300 hover:underline cursor-pointer"
            >
              Chiudi
            </button>
          </div>
        </div>
      )}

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
        <PendingAutoOrdersPanel
          onConfirmedNotice={(msg) => setNotice(msg)}
        />

        {!loading && filteredOrders.length === 0 ? (
          pendingAutoOrdersCount === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] py-14 text-center">
              <Truck className="h-10 w-10 text-[var(--muted-foreground)]/50 mb-3" />
              <p className="text-sm font-semibold">
                {viewTab === "active"
                  ? "Nessun ordine da consegnare"
                  : "Nessun ordine completato"}
              </p>
              <p className="mt-1 max-w-md text-xs text-[var(--muted-foreground)]">
                {viewTab === "active"
                  ? 'Clicca su "Importa PDF Ordini" per caricare nuovi ordini dei clienti.'
                  : "Gli ordini completati appariranno automaticamente qui."}
              </p>
            </div>
          ) : null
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
                    onClick={() => toggleExpand(order)}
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
                        <span className="rounded-md bg-violet-500/20 px-2.5 py-0.5 font-mono text-xs font-bold text-violet-200 border border-violet-400/50">
                          Ord. {order.order_number}
                        </span>
                        {order.customer_ref && (
                          <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-200 border border-sky-400/40">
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

                    {order.source_hash && (
                      <button
                        type="button"
                        onClick={() => setPreviewPdfOrder(order)}
                        className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--accent)] cursor-pointer"
                        title="Anteprima PDF dell'ordine dentro Last"
                      >
                        <FileText className="h-3.5 w-3.5 text-sky-400" />
                        Vedi PDF
                      </button>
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

                    <button
                      type="button"
                      onClick={() => setManualLinkOrder(order)}
                      className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                      title="Associa manualmente questo ordine a una DDT esistente (OR Numbers)"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Associa DDT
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
                      onClick={() => {
                        setNotesModalOrder(order);
                        setNotesDraft(order.internal_notes || "");
                      }}
                      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                        order.internal_notes?.trim()
                          ? "border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                          : "border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                      }`}
                      title={
                        order.internal_notes?.trim()
                          ? order.internal_notes
                          : "Aggiungi note interne (salvate in locale)"
                      }
                    >
                      <StickyNote className="h-3.5 w-3.5" />
                      Note
                    </button>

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
                              if (expandedId === order.id && frozenItemOrder.length > 0) {
                                const idxA = frozenItemOrder.indexOf(a.id);
                                const idxB = frozenItemOrder.indexOf(b.id);
                                if (idxA !== -1 && idxB !== -1) return idxA - idxB;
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
                            const isManualDelivered =
                              delivered && item.delivery_source === "manual";
                            const isDdtDeliveredLocked =
                              delivered && item.delivery_source !== "manual";
                            const partial =
                              !delivered && item.delivered_quantity > 0;
                            return (
                              <tr
                                key={item.id}
                                className={`border-b border-[var(--border)]/40 last:border-b-0 transition-colors ${
                                  isSearchMatch
                                    ? "bg-violet-500/15"
                                    : isManualDelivered
                                    ? "bg-violet-500/15 text-violet-200"
                                    : delivered
                                    ? "bg-emerald-500/5 text-[var(--muted-foreground)]"
                                    : "hover:bg-[var(--accent)]/40"
                                }`}
                              >
                                <td className="py-1.5 pr-2 text-center">
                                  <input
                                    type="checkbox"
                                    checked={delivered}
                                    disabled={isDdtDeliveredLocked}
                                    onChange={(e) =>
                                      void handleToggleItemDelivered(
                                        order,
                                        item,
                                        e.target.checked
                                      )
                                    }
                                    className={`h-4 w-4 rounded ${
                                      isDdtDeliveredLocked
                                        ? "cursor-not-allowed opacity-60 accent-emerald-500"
                                        : isManualDelivered
                                        ? "cursor-pointer accent-violet-500"
                                        : "cursor-pointer accent-emerald-500"
                                    }`}
                                    title={
                                      isDdtDeliveredLocked
                                        ? "Consegnato tramite DDT (non modificabile manualmente)"
                                        : isManualDelivered
                                        ? "Consegnato manualmente (clicca per annullare)"
                                        : "Segna come consegnato manualmente"
                                    }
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
                                  {isManualDelivered ? (
                                    <span className="inline-flex items-center gap-1 rounded border border-violet-500/40 bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                                      Consegnato (Manuale)
                                    </span>
                                  ) : delivered ? (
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
                                  {item.discount_pct && item.discount_pct !== "0" && (
                                    <span className="ml-1 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-semibold text-amber-300">
                                      -{item.discount_pct}%
                                    </span>
                                  )}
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
            `Avviata analisi in background di ${count} PDF. Puoi continuare a usare Last liberamente.`
          );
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

      <PdfPreviewModal
        order={previewPdfOrder}
        onClose={() => setPreviewPdfOrder(null)}
      />

      {notesModalOrder && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!savingNotes) setNotesModalOrder(null);
          }}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
              <div className="flex items-center gap-2 min-w-0">
                <StickyNote className="h-4 w-4 text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate">
                    Note interne — Ord. {notesModalOrder.order_number}
                  </h3>
                  <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                    {notesModalOrder.client_name} (salvate in locale)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNotesModalOrder(null)}
                disabled={savingNotes}
                className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5">
              <textarea
                autoFocus
                rows={5}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Scrivi una nota per questo ordine..."
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-3 text-xs leading-relaxed focus:outline-none focus:border-amber-400 resize-y"
              />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
              <button
                type="button"
                onClick={() => setNotesModalOrder(null)}
                disabled={savingNotes}
                className="rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-xs hover:bg-[var(--accent)] cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={savingNotes}
                onClick={async () => {
                  const target = notesModalOrder;
                  const trimmed = notesDraft.trim();
                  setSavingNotes(true);
                  try {
                    await updateClientOrderInternalNotes(target.id, trimmed);
                    setOrders((prev) =>
                      prev.map((o) =>
                        o.id === target.id ? { ...o, internal_notes: trimmed } : o
                      )
                    );
                    setNotesModalOrder(null);
                  } finally {
                    setSavingNotes(false);
                  }
                }}
                className="rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
              >
                {savingNotes ? "Salvataggio..." : "Salva"}
              </button>
            </div>
          </div>
        </div>
      )}
      <SyncOrderToDdtModal
        open={isSyncOrderDdtOpen}
        candidates={syncOrderDdtCandidates}
        ddtMatches={ddtMatches}
        onClose={() => setIsSyncOrderDdtOpen(false)}
        onCompleted={loadData}
      />

      <ManualLinkDdtModal
        open={Boolean(manualLinkOrder)}
        order={manualLinkOrder}
        onClose={() => setManualLinkOrder(null)}
        onLinked={async (msg) => {
          setNotice(msg);
          await loadData();
        }}
      />

      <AutoOutlookDaysModal
        open={isAutoOutlookOpen}
        onClose={() => setIsAutoOutlookOpen(false)}
        onStart={(days) => startAutoOutlook(days)}
      />
    </div>
  );
};
