import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, FileText, LoaderCircle } from "lucide-react";
import type { DdtListViewRow } from "@/features/ddt-studio/services/ddtReadModelsRepository";
import {
  formatDdtMoney,
  formatDdtNumber,
  formatDdtPercent,
  formatDdtViewDate,
} from "@/features/ddt-studio/services/ddtViewFormatting";
import type { DdtDocSortField, SortDirection } from "./useDdtArchiveModel";

type Props = {
  loading: boolean;
  totalRowsCount: number;
  filteredRows: DdtListViewRow[];
  visibleRows: DdtListViewRow[];
  tableContainerRef: MutableRefObject<HTMLDivElement | null>;
  handleTableKeyDown: (event: React.KeyboardEvent) => void;
  handleScroll: (event: React.UIEvent<HTMLDivElement>) => void;
  activeRowId: string | null;
  setActiveRowId: Dispatch<SetStateAction<string | null>>;
  activeRowElementRef: MutableRefObject<HTMLTableRowElement | null>;
  isKeyboardNavRef: MutableRefObject<boolean>;
  sortField: DdtDocSortField;
  sortDirection: SortDirection;
  handleSort: (field: DdtDocSortField) => void;
  selectedIds: Set<string>;
  handleToggleSelectAll: () => void;
  handleToggleRow: (id: string) => void;
  setSelectedDdtId: Dispatch<SetStateAction<string | null>>;
};

export function DdtArchiveDocsTable({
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
  selectedIds,
  handleToggleSelectAll,
  handleToggleRow,
  setSelectedDdtId,
}: Props) {
  const renderSort = (field: DdtDocSortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="h-3 w-3 opacity-30 group-hover:opacity-80 shrink-0 inline ml-1 transition-opacity" />;
    }
    return sortDirection === "asc"
      ? <ArrowUp className="h-3 w-3 text-blue-400 shrink-0 inline ml-1" />
      : <ArrowDown className="h-3 w-3 text-blue-400 shrink-0 inline ml-1" />;
  };

  if (loading && totalRowsCount === 0) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-[var(--muted-foreground)]">
        <LoaderCircle className="h-4 w-4 animate-spin" />Caricamento DDT…
      </div>
    );
  }

  if (filteredRows.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-xs text-[var(--muted-foreground)] border border-[var(--border)] rounded-md bg-[var(--card)]">
        Nessun DDT trovato per i filtri selezionati.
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
            <th className="px-2.5 py-2 text-center w-9">
              <input
                type="checkbox"
                checked={filteredRows.length > 0 && selectedIds.size >= filteredRows.length}
                onChange={handleToggleSelectAll}
                className="rounded border-[var(--border)] cursor-pointer accent-blue-500"
                title={selectedIds.size >= filteredRows.length ? "Deseleziona tutti" : "Seleziona tutti i DDT filtrati"}
              />
            </th>
            <th onClick={() => handleSort("date")} className="px-3 py-2 text-left w-36 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">DATA {renderSort("date")}</span>
            </th>
            <th onClick={() => handleSort("docNumber")} className="px-3 py-2 text-left w-28 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">DDT {renderSort("docNumber")}</span>
            </th>
            <th onClick={() => handleSort("client")} className="px-3 py-2 text-left w-48 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">CLIENTE {renderSort("client")}</span>
            </th>
            <th onClick={() => handleSort("destination")} className="px-3 py-2 text-left cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">DESTINAZIONE {renderSort("destination")}</span>
            </th>
            <th onClick={() => handleSort("taxableSubunits")} className="px-3 py-2 text-right w-32 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-end w-full">TOTALE IMPONIBILE {renderSort("taxableSubunits")}</span>
            </th>
            <th onClick={() => handleSort("purchaseSubunits")} className="px-3 py-2 text-right w-32 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-end w-full">PREZZO ACQUISTO {renderSort("purchaseSubunits")}</span>
            </th>
            <th onClick={() => handleSort("revenueSubunits")} className="px-3 py-2 text-right w-28 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-end w-full">RICAVO {renderSort("revenueSubunits")}</span>
            </th>
            <th onClick={() => handleSort("markupPercent")} className="px-3 py-2 text-right w-24 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-end w-full">RICARICO % {renderSort("markupPercent")}</span>
            </th>
            <th onClick={() => handleSort("discountPercent")} className="px-2 py-2 text-center w-20 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-center">SCONTO % {renderSort("discountPercent")}</span>
            </th>
            <th onClick={() => handleSort("operator")} className="px-3 py-2 text-center w-24 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center justify-center">OPERATORE {renderSort("operator")}</span>
            </th>
            <th onClick={() => handleSort("reason")} className="px-3 py-2 text-left w-32 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">CAUSALE {renderSort("reason")}</span>
            </th>
            <th onClick={() => handleSort("orderReference")} className="px-3 py-2 text-left w-36 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">ORDINE {renderSort("orderReference")}</span>
            </th>
            <th onClick={() => handleSort("payment")} className="px-3 py-2 text-left w-40 cursor-pointer select-none hover:text-white transition-colors group">
              <span className="inline-flex items-center">PAGAMENTO {renderSort("payment")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]/40 font-mono text-[11.5px]">
          {visibleRows.map((row) => {
            const isPositiveRev = row.revenueSubunits > 0;
            const isNegativeRev = row.revenueSubunits < 0;
            const isSelected = selectedIds.has(row.id);
            const isRowActive = activeRowId === row.id;
            const isHighlighted = isRowActive || isSelected;
            const revClass = isPositiveRev
              ? (isHighlighted ? "text-emerald-300 font-bold" : "text-emerald-400")
              : isNegativeRev
                ? (isHighlighted ? "text-rose-300 font-bold" : "text-rose-400")
                : (isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]");

            return (
              <tr
                key={row.id}
                ref={isRowActive ? activeRowElementRef : null}
                onMouseDown={() => {
                  isKeyboardNavRef.current = false;
                  setActiveRowId(row.id);
                }}
                className={`group cursor-default ${
                  isHighlighted ? "bg-[#1e5b87] text-white font-medium" : "hover:bg-[var(--background)]/60"
                }`}
              >
                <td className="px-2.5 py-2 text-center">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => handleToggleRow(row.id)}
                    className="rounded border-[var(--border)] cursor-pointer accent-sky-200"
                  />
                </td>
                <td className={`px-3 py-2 font-sans font-medium whitespace-nowrap ${isHighlighted ? "text-white" : "text-[var(--foreground)]"}`}>
                  {formatDdtViewDate(row.date)}
                </td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedDdtId(row.id);
                    }}
                    className={`font-bold hover:underline inline-flex items-center gap-1.5 cursor-pointer ${
                      isHighlighted ? "text-sky-200 hover:text-white" : "text-[var(--primary)]"
                    }`}
                    title={`Apri dettaglio DDT ${formatDdtNumber(row.docNumber, row.series)}`}
                  >
                    <FileText className="h-3 w-3" />
                    <span>{formatDdtNumber(row.docNumber, row.series)}</span>
                  </button>
                </td>
                <td className={`px-3 py-2 font-sans font-medium truncate max-w-[200px] ${isHighlighted ? "text-white" : "text-[var(--foreground)]"}`} title={row.client}>
                  {row.client}
                </td>
                <td className={`px-3 py-2 font-sans truncate max-w-[220px] ${isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]"}`} title={row.destination}>
                  {row.destination || "—"}
                </td>
                <td className={`px-3 py-2 text-right font-bold ${isHighlighted ? "text-white" : "text-[var(--foreground)]"}`}>
                  {formatDdtMoney(row.taxableSubunits)}
                </td>
                <td className={`px-3 py-2 text-right ${isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]"}`}>
                  {formatDdtMoney(row.purchaseSubunits)}
                </td>
                <td className={`px-3 py-2 text-right font-semibold ${revClass}`}>{formatDdtMoney(row.revenueSubunits)}</td>
                <td className={`px-3 py-2 text-right font-medium ${revClass}`}>{formatDdtPercent(row.markupPercent)}</td>
                <td className={`px-2 py-2 text-center font-medium ${
                  row.discountPercent && row.discountPercent > 0
                    ? (isHighlighted ? "text-amber-200 font-bold" : "text-amber-400")
                    : (isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]")
                }`}>
                  {formatDdtPercent(row.discountPercent)}
                </td>
                <td className={`px-3 py-2 text-center font-sans ${isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]"}`}>
                  {row.operator || "—"}
                </td>
                <td className={`px-3 py-2 text-left font-sans truncate max-w-[140px] ${isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]"}`} title={row.reason}>
                  {row.reason || "—"}
                </td>
                <td className={`px-3 py-2 text-left font-sans truncate max-w-[160px] ${isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]"}`} title={row.orderReference}>
                  {row.orderReference || "—"}
                </td>
                <td className={`px-3 py-2 text-left font-sans truncate max-w-[180px] ${isHighlighted ? "text-sky-100" : "text-[var(--muted-foreground)]"}`} title={row.payment}>
                  {row.payment || "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {visibleRows.length < filteredRows.length && (
        <div className="p-3 text-center text-xs text-[var(--muted-foreground)] bg-[var(--background)]/40 border-t border-[var(--border)]/30">
          Visualizzati {visibleRows.length} di {filteredRows.length} DDT. Scorri verso il basso per caricarne altri.
        </div>
      )}
    </div>
  );
}
