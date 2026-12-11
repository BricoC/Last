import { useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Copy, FileText, LoaderCircle } from "lucide-react";
import type { DdtArticleViewRow } from "@/features/ddt-studio/services/ddtReadModelsRepository";
import { formatDdtMoney, formatDdtNumber, formatDdtViewDate } from "@/features/ddt-studio/services/ddtViewFormatting";
import type { DdtArticleSortField, SortDirection } from "./useDdtArchiveModel";

type Props = {
  loading: boolean;
  totalRowsCount: number;
  filteredRows: DdtArticleViewRow[];
  visibleRows: DdtArticleViewRow[];
  tableContainerRef: MutableRefObject<HTMLDivElement | null>;
  handleTableKeyDown: (event: React.KeyboardEvent) => void;
  handleScroll: (event: React.UIEvent<HTMLDivElement>) => void;
  activeRowId: string | null;
  setActiveRowId: Dispatch<SetStateAction<string | null>>;
  activeRowElementRef: MutableRefObject<HTMLTableRowElement | null>;
  isKeyboardNavRef: MutableRefObject<boolean>;
  sortField: DdtArticleSortField;
  sortDirection: SortDirection;
  handleSort: (field: DdtArticleSortField) => void;
  setSelectedDdtId: Dispatch<SetStateAction<string | null>>;
  setSelectedArticleForHistory: Dispatch<SetStateAction<DdtArticleViewRow | null>>;
};

export function DdtArchiveArticlesTable({
  loading,
  totalRowsCount,
  filteredRows,
  visibleRows,
  tableContainerRef,
  handleTableKeyDown,
  handleScroll,
  activeRowId,
  setActiveRowId,
  activeRowElementRef,
  isKeyboardNavRef,
  sortField,
  sortDirection,
  handleSort,
  setSelectedDdtId,
  setSelectedArticleForHistory,
}: Props) {
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);

  const renderSort = (field: DdtArticleSortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="h-3 w-3 opacity-30 group-hover:opacity-80 shrink-0 inline ml-1 transition-opacity" />;
    }
    return sortDirection === "asc"
      ? <ArrowUp className="h-3 w-3 text-blue-400 shrink-0 inline ml-1" />
      : <ArrowDown className="h-3 w-3 text-blue-400 shrink-0 inline ml-1" />;
  };

  const handleCopyDescription = (e: React.MouseEvent, rowId: string, description: string) => {
    e.stopPropagation();
    const text = (description || "").trim();
    if (!text) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedRowId(rowId);
        window.setTimeout(() => {
          setCopiedRowId((prev) => (prev === rowId ? null : prev));
        }, 1500);
      })
      .catch(() => {});
  };

  if (loading && totalRowsCount === 0) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-[var(--muted-foreground)]">
        <LoaderCircle className="h-4 w-4 animate-spin" />Caricamento righe…
      </div>
    );
  }

  if (filteredRows.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-xs text-[var(--muted-foreground)] border border-[var(--border)] rounded-md bg-[var(--card)]">
        Nessuna voce trovata per i filtri selezionati.
      </div>
    );
  }

  return (
    <div
      ref={tableContainerRef}
      tabIndex={0}
      onKeyDown={handleTableKeyDown}
      onScroll={handleScroll}
      className="min-h-0 flex-1 overflow-auto border border-[var(--border)] rounded-md bg-[var(--card)] outline-none"
    >
      <table className="w-full border-collapse text-xs">
        <thead className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--background)] text-[11px] font-semibold text-[var(--muted-foreground)] uppercase tracking-wider">
          <tr>
            <th onClick={() => handleSort("date")} className="px-3 py-2 text-left w-36 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">DATA {renderSort("date")}</span>
            </th>
            <th onClick={() => handleSort("docNumber")} className="px-3 py-2 text-left w-24 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">DDT {renderSort("docNumber")}</span>
            </th>
            <th onClick={() => handleSort("client")} className="px-3 py-2 text-left w-48 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">CLIENTE {renderSort("client")}</span>
            </th>
            <th onClick={() => handleSort("destination")} className="px-3 py-2 text-left w-48 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">DESTINAZIONE {renderSort("destination")}</span>
            </th>
            <th onClick={() => handleSort("unit")} className="px-2 py-2 text-center w-14 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-center w-full">UM {renderSort("unit")}</span>
            </th>
            <th onClick={() => handleSort("quantity")} className="px-3 py-2 text-right w-20 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-end w-full">QUANTITÀ {renderSort("quantity")}</span>
            </th>
            <th onClick={() => handleSort("description")} className="px-3 py-2 text-left cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">DESCRIZIONE {renderSort("description")}</span>
            </th>
            <th onClick={() => handleSort("unitPriceSubunits")} className="px-3 py-2 text-right w-28 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-end w-full">PREZZO UNIT. {renderSort("unitPriceSubunits")}</span>
            </th>
            <th onClick={() => handleSort("discountPercent")} className="px-2 py-2 text-center w-20 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-center w-full">SCONTO {renderSort("discountPercent")}</span>
            </th>
            <th onClick={() => handleSort("netAmountSubunits")} className="px-3 py-2 text-right w-28 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-end w-full">IMPORTO {renderSort("netAmountSubunits")}</span>
            </th>
            <th onClick={() => handleSort("vatRate")} className="px-2 py-2 text-center w-16 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-center w-full">IVA {renderSort("vatRate")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]/40 font-mono text-[11.5px]">
          {visibleRows.map((row) => {
            const informational = row.rowKind === "note";
            const isActive = activeRowId === row.id;

            return (
              <tr
                key={row.id}
                ref={isActive ? activeRowElementRef : null}
                onMouseDown={() => {
                  isKeyboardNavRef.current = false;
                  setActiveRowId(row.id);
                }}
                className={`group cursor-default ${
                  isActive ? "bg-[#1e5b87] text-white font-medium" : "hover:bg-[var(--background)]/60"
                }`}
              >
                <td className={`px-3 py-2 font-sans font-medium whitespace-nowrap ${isActive ? "text-white" : "text-[var(--foreground)]"}`}>
                  {formatDdtViewDate(row.date)}
                </td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedDdtId(row.ddtId);
                    }}
                    className={`font-bold hover:underline inline-flex items-center gap-1.5 cursor-pointer ${
                      isActive ? "text-sky-200 hover:text-white" : "text-[var(--primary)]"
                    }`}
                    title={`Apri dettaglio DDT ${formatDdtNumber(row.docNumber, row.series)}`}
                  >
                    <FileText className="h-3 w-3" />
                    <span>{formatDdtNumber(row.docNumber, row.series)}</span>
                  </button>
                </td>
                <td className={`px-3 py-2 font-sans font-medium truncate max-w-[200px] ${isActive ? "text-white" : "text-[var(--foreground)]"}`} title={row.client}>
                  {row.client}
                </td>
                <td className={`px-3 py-2 font-sans truncate max-w-[200px] ${isActive ? "text-sky-100" : "text-[var(--muted-foreground)]"}`} title={row.destination}>
                  {row.destination || "—"}
                </td>
                <td className={`px-2 py-2 text-center uppercase ${isActive ? "text-sky-100" : "text-[var(--muted-foreground)]"}`}>
                  {informational ? "" : (row.unit || "NR")}
                </td>
                <td className={`px-3 py-2 text-right font-bold ${isActive ? "text-white" : "text-[var(--foreground)]"}`}>
                  {informational ? "" : row.quantity}
                </td>
                <td className="px-3 py-2 font-sans">
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedArticleForHistory(row);
                      }}
                      className={`group/desc text-left min-w-0 flex-1 cursor-pointer inline-flex items-center justify-between gap-2 ${
                        isActive ? "text-white" : "hover:text-[var(--primary)]"
                      }`}
                      title="Clicca per aprire lo storico acquisti di questo articolo"
                    >
                      <span className={`truncate group-hover/desc:underline font-semibold select-text ${isActive ? "text-white" : "text-[var(--foreground)]"}`}>
                        {row.description}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-sans shrink-0 font-semibold ${
                          isActive
                            ? "bg-white/20 text-white opacity-90 group-hover/desc:opacity-100"
                            : "opacity-0 group-hover:opacity-100 bg-[var(--primary)]/20 text-[var(--primary)]"
                        }`}
                      >
                        Storico ↗
                      </span>
                    </button>
                    {row.description?.trim() && (
                      <button
                        type="button"
                        onClick={(e) => handleCopyDescription(e, row.id, row.description)}
                        className={`shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-sans font-semibold transition-colors cursor-pointer ${
                          copiedRowId === row.id
                            ? "bg-emerald-500/25 text-emerald-300 opacity-100"
                            : isActive
                              ? "bg-white/15 text-white hover:bg-white/25 opacity-90 hover:opacity-100"
                              : "opacity-0 group-hover:opacity-100 bg-[var(--background)]/80 text-[var(--muted-foreground)] hover:text-[var(--foreground)] border border-[var(--border)]/60"
                        }`}
                        title="Copia descrizione negli appunti"
                      >
                        {copiedRowId === row.id ? (
                          <>
                            <Check className="h-3 w-3" />
                            <span>Copiato</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copia</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </td>
                <td className={`px-3 py-2 text-right ${isActive ? "text-sky-100 font-medium" : "text-[var(--muted-foreground)]"}`}>
                  {informational ? "" : (row.unitPriceSubunits > 0 ? formatDdtMoney(row.unitPriceSubunits) : "—")}
                </td>
                <td
                  className={`px-2 py-2 text-center font-medium ${
                    row.discountPercent && row.discountPercent !== "0"
                      ? (isActive ? "text-amber-200 font-bold" : "text-amber-400")
                      : (isActive ? "text-sky-100" : "text-[var(--muted-foreground)]")
                  }`}
                >
                  {informational ? "" : (row.discountPercent ? `${row.discountPercent}%` : "—")}
                </td>
                <td className={`px-3 py-2 text-right font-bold ${isActive ? "text-sky-200" : "text-sky-400"}`}>
                  {informational ? "" : formatDdtMoney(row.netAmountSubunits)}
                </td>
                <td className={`px-2 py-2 text-center ${isActive ? "text-sky-100" : "text-[var(--muted-foreground)]"}`}>
                  {informational || row.vatRate === 0 ? "—" : `${row.vatRate}%`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {visibleRows.length < filteredRows.length && (
        <div className="p-3 text-center text-xs text-[var(--muted-foreground)] bg-[var(--background)]/40 border-t border-[var(--border)]/30">
          Visualizzati {visibleRows.length} di {filteredRows.length} articoli. Scorri verso il basso per caricarne altri.
        </div>
      )}
    </div>
  );
}
