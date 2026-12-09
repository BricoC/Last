import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  History,
  X,
  RefreshCw,
  Loader2,
  AlertCircle,
  User,
  Clock,
  Search,
  ArrowRight,
  PlusCircle,
  Edit3,
  Trash2,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import type { OfferRecord } from "../types/offer";
import {
  fetchGlobalOfferHistory,
  fetchOfferHistory,
  type OfferFieldChange,
  type OfferHistoryEntry,
} from "../services/offerHistoryService";
import { cn } from "@/shared/utils/cn";

interface OfferHistoryModalProps {
  isOpen: boolean;
  /** Se valorizzata, mostra lo storico della singola offerta; se null, mostra lo storico globale. */
  offer: OfferRecord | null;
  onClose: () => void;
}

const FIELD_LABELS: Record<string, string> = {
  offer_date: "Data offerta",
  requester: "Richiedente",
  contact: "Contatto",
  items_text: "Articoli / Testo",
  status: "Stato",
  is_urgent: "Urgente",
  is_archived: "Archiviata",
};

const FIELD_ORDER = [
  "status",
  "is_urgent",
  "is_archived",
  "requester",
  "contact",
  "offer_date",
  "items_text",
];

function formatDateTimeIt(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatOfferDateIt(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return dateStr;
}

function formatFieldValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "(vuoto)";
  }
  if (field === "is_urgent" || field === "is_archived") {
    return value === true || value === 1 || value === "true" ? "Sì" : "No";
  }
  if (field === "offer_date" && typeof value === "string") {
    return formatOfferDateIt(value);
  }
  return String(value);
}

function getActionBadge(entry: OfferHistoryEntry) {
  if (entry.action === "INSERT") {
    return {
      label: "Creata",
      icon: PlusCircle,
      className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    };
  }
  if (entry.action === "DELETE") {
    return {
      label: "Eliminata",
      icon: Trash2,
      className: "bg-red-500/15 text-red-400 border-red-500/30",
    };
  }
  const archivedChange = entry.changes.is_archived;
  if (archivedChange && Object.keys(entry.changes).length === 1) {
    const isNowArchived = archivedChange.new === true || archivedChange.new === 1;
    return isNowArchived
      ? {
          label: "Archiviata",
          icon: Archive,
          className: "bg-amber-500/15 text-amber-400 border-amber-500/30",
        }
      : {
          label: "Ripristinata",
          icon: ArchiveRestore,
          className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
        };
  }
  return {
    label: "Modificata",
    icon: Edit3,
    className: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  };
}

export const OfferHistoryModal: React.FC<OfferHistoryModalProps> = ({
  isOpen,
  offer,
  onClose,
}) => {
  const [entries, setEntries] = useState<OfferHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");

  const isGlobalMode = !offer;

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    setTableMissing(false);
    try {
      const result = offer
        ? await fetchOfferHistory({
            offerId: offer.supabase_id,
            localId: offer.id,
            limit: 20,
          })
        : await fetchGlobalOfferHistory(20);

      setEntries(result.entries);
      setTableMissing(Boolean(result.tableMissing));
      if (result.error) {
        setError(result.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossibile caricare lo storico.");
    } finally {
      setLoading(false);
    }
  }, [offer]);

  useEffect(() => {
    if (isOpen) {
      setSearchTerm("");
      void loadHistory();
    }
  }, [isOpen, loadHistory]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => {
      if (entry.changed_by.toLowerCase().includes(q)) return true;
      if (entry.requester.toLowerCase().includes(q)) return true;
      const changesText = JSON.stringify(entry.changes).toLowerCase();
      return changesText.includes(q);
    });
  }, [entries, searchTerm]);

  if (!isOpen) return null;

  const renderChanges = (entry: OfferHistoryEntry) => {
    const keys = Object.keys(entry.changes).sort((a, b) => {
      const ia = FIELD_ORDER.indexOf(a);
      const ib = FIELD_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    if (keys.length === 0) {
      return (
        <span className="text-[11px] text-[var(--muted-foreground)] italic">
          Nessun dettaglio registrato.
        </span>
      );
    }

    return (
      <div className="space-y-1.5 mt-2">
        {keys.map((field) => {
          const change = entry.changes[field] as OfferFieldChange | undefined;
          if (!change) return null;
          const label = FIELD_LABELS[field] || field;

          // Per creazione o eliminazione mostriamo solo il valore presente
          if (entry.action === "INSERT") {
            if (
              (field === "contact" && !change.new) ||
              (field === "is_urgent" && !change.new) ||
              (field === "is_archived" && !change.new)
            ) {
              return null;
            }
            return (
              <div
                key={field}
                className="text-xs bg-[var(--background)]/70 border border-[var(--border)]/60 rounded-lg px-2.5 py-1.5"
              >
                <span className="text-[11px] font-semibold text-[var(--muted-foreground)] mr-2">
                  {label}:
                </span>
                <span className={cn("text-[var(--foreground)]", field === "items_text" && "font-mono whitespace-pre-wrap block mt-1 text-[11px]")}>
                  {formatFieldValue(field, change.new)}
                </span>
              </div>
            );
          }

          if (entry.action === "DELETE") {
            return (
              <div
                key={field}
                className="text-xs bg-red-950/20 border border-red-500/20 rounded-lg px-2.5 py-1.5"
              >
                <span className="text-[11px] font-semibold text-red-300 mr-2">
                  {label}:
                </span>
                <span className={cn("text-red-100/90", field === "items_text" && "font-mono whitespace-pre-wrap block mt-1 text-[11px]")}>
                  {formatFieldValue(field, change.old)}
                </span>
              </div>
            );
          }

          // UPDATE: vecchio -> nuovo
          if (field === "items_text") {
            return (
              <div
                key={field}
                className="text-xs bg-[var(--background)]/70 border border-[var(--border)]/60 rounded-lg p-2.5 space-y-1.5"
              >
                <div className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                  {label}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded border border-red-500/25 bg-red-950/20 p-2">
                    <div className="text-[10px] uppercase tracking-wide text-red-400 font-bold mb-1">
                      Prima
                    </div>
                    <div className="font-mono text-[11px] text-red-100/90 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                      {formatFieldValue(field, change.old)}
                    </div>
                  </div>
                  <div className="rounded border border-emerald-500/25 bg-emerald-950/20 p-2">
                    <div className="text-[10px] uppercase tracking-wide text-emerald-400 font-bold mb-1">
                      Dopo
                    </div>
                    <div className="font-mono text-[11px] text-emerald-100/90 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                      {formatFieldValue(field, change.new)}
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div
              key={field}
              className="flex flex-wrap items-center gap-1.5 text-xs bg-[var(--background)]/70 border border-[var(--border)]/60 rounded-lg px-2.5 py-1.5"
            >
              <span className="text-[11px] font-semibold text-[var(--muted-foreground)] mr-1">
                {label}:
              </span>
              <span className="px-1.5 py-0.5 rounded bg-red-950/40 text-red-300 border border-red-500/25 line-through decoration-red-400/60">
                {formatFieldValue(field, change.old)}
              </span>
              <ArrowRight className="w-3 h-3 text-[var(--muted-foreground)] shrink-0" />
              <span className="px-1.5 py-0.5 rounded bg-emerald-950/40 text-emerald-300 border border-emerald-500/25 font-medium">
                {formatFieldValue(field, change.new)}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[95vw] max-w-[1400px] h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)] bg-[var(--background)]/70 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-blue-500/15 border border-blue-500/30 shrink-0">
              <History className="w-4 h-4 text-blue-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[var(--foreground)] truncate">
                {isGlobalMode
                  ? "Storico modifiche Offerte (Cloud)"
                  : `Storico offerta: ${offer.requester}`}
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                {isGlobalMode
                  ? "Ultime modifiche registrate su Supabase da tutte le postazioni"
                  : `Data ${formatOfferDateIt(offer.offer_date)} • Stato attuale: ${offer.status}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadHistory()}
              disabled={loading}
              className="p-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--card)] text-[var(--muted-foreground)] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
              title="Aggiorna storico da Supabase"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--background)] transition-colors cursor-pointer"
              title="Chiudi (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Barra filtro rapido */}
        <div className="px-5 py-2.5 border-b border-[var(--border)]/70 bg-[var(--background)]/40 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--muted-foreground)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                isGlobalMode
                  ? "Filtra per operatore, richiedente, stato o articolo..."
                  : "Filtra per operatore o campo modificato..."
              }
              className="w-full pl-8 pr-8 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:border-blue-500"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Corpo Timeline */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-xs text-[var(--muted-foreground)] gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
              <span>Caricamento storico da Supabase...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/30 p-4 text-xs text-amber-200 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-amber-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
              {tableMissing && (
                <p className="text-[11px] text-amber-200/80 leading-relaxed">
                  Per attivare lo storico automatico su Supabase, esegui lo script{" "}
                  <code className="px-1 py-0.5 rounded bg-black/40 font-mono text-amber-300">
                    supabaseOffersHistory.sql
                  </code>{" "}
                  nel SQL Editor di Supabase (oppure riesegui lo schema completo da Impostazioni → Cloud &amp; Database).
                </p>
              )}
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="text-center py-12 text-xs text-[var(--muted-foreground)]">
              {entries.length === 0
                ? "Nessuna modifica registrata finora nello storico cloud per questa vista."
                : "Nessuna modifica corrisponde al filtro inserito."}
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const badge = getActionBadge(entry);
              const BadgeIcon = badge.icon;
              return (
                <div
                  key={entry.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--background)]/45 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-bold",
                          badge.className
                        )}
                      >
                        <BadgeIcon className="w-3 h-3" />
                        <span>{badge.label}</span>
                      </span>

                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--foreground)]">
                        <User className="w-3 h-3 text-blue-400" />
                        <span>{entry.changed_by}</span>
                      </span>

                      {isGlobalMode && entry.requester && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--card)] border border-[var(--border)] text-[var(--foreground)] font-medium">
                          {entry.requester}
                        </span>
                      )}
                    </div>

                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted-foreground)] font-mono">
                      <Clock className="w-3 h-3" />
                      <span>{formatDateTimeIt(entry.changed_at)}</span>
                    </span>
                  </div>

                  {renderChanges(entry)}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-[var(--border)] bg-[var(--background)]/50 text-[11px] text-[var(--muted-foreground)] shrink-0">
          <span>
            {filteredEntries.length}{" "}
            {filteredEntries.length === 1 ? "evento mostrato" : "eventi mostrati"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--card)] text-xs text-[var(--foreground)] font-medium transition-colors cursor-pointer"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
};
