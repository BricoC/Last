import type { Dispatch, SetStateAction } from "react";
import { Calendar, FileText, Mail, Package, X } from "lucide-react";
import { cn } from "@/shared/utils/cn";
import { DDT_MONTH_OPTIONS, formatDdtMoney, formatDdtPercent } from "@/features/ddt-studio/services/ddtViewFormatting";
import type { DdtArchiveTab } from "./useDdtArchiveModel";

type Props = {
  activeTab: DdtArchiveTab;
  setActiveTab: Dispatch<SetStateAction<DdtArchiveTab>>;
  docsTotalCount: number;
  docsVisibleCount: number;
  docsYearCounts: Record<number, number>;
  articlesTotalCount: number;
  articlesVisibleCount: number;
  articlesYearCounts: Record<number, number>;
  previousYears: number[];
  currentYear: number;
  filterCurrentYear: boolean;
  setFilterCurrentYear: Dispatch<SetStateAction<boolean>>;
  selectedMonth: number | null;
  setSelectedMonth: Dispatch<SetStateAction<number | null>>;
  docTotals: { taxable: number; purchase: number; revenue: number };
  docMarkupPercent: number | null;
  selectedIds: Set<string>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
  setIsEmailModalOpen: Dispatch<SetStateAction<boolean>>;
};

function YearBreakdownPopup({
  title,
  totalCount,
  previousYears,
  yearCounts,
  currentYear,
}: {
  title: string;
  totalCount: number;
  previousYears: number[];
  yearCounts: Record<number, number>;
  currentYear: number;
}) {
  return (
    <div className="absolute top-full left-0 mt-1.5 z-50 invisible opacity-0 group-hover:visible group-hover:opacity-100 transition-all duration-150 p-3 bg-[#15171e] border border-[#2d313d] rounded-lg shadow-2xl text-xs min-w-[220px] pointer-events-none">
      <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-[#2d313d]">
        <span className="font-bold text-[var(--foreground)] uppercase text-[10px] tracking-wider">{title}</span>
        <span className="text-[11px] font-mono font-bold text-blue-400">
          Tot. {totalCount.toLocaleString("it-IT")}
        </span>
      </div>
      <div className="space-y-1.5">
        {previousYears.map((y) => (
          <div key={y} className="flex items-center justify-between py-0.5">
            <span className="text-[var(--muted-foreground)] font-mono">Anno {y}:</span>
            <span className="font-mono font-bold text-blue-400">
              {(yearCounts[y] || 0).toLocaleString("it-IT")}
            </span>
          </div>
        ))}
        <div className="pt-1.5 mt-1 border-t border-[#2d313d]/60 flex items-center justify-between">
          <span className="text-[var(--muted-foreground)] font-mono text-[11px]">{currentYear} (in corso):</span>
          <span className="font-mono font-bold text-emerald-400 text-[11px]">
            {(yearCounts[currentYear] || 0).toLocaleString("it-IT")}
          </span>
        </div>
      </div>
    </div>
  );
}

export function DdtArchiveToolbar({
  activeTab,
  setActiveTab,
  docsTotalCount,
  docsVisibleCount,
  docsYearCounts,
  articlesTotalCount,
  articlesVisibleCount,
  articlesYearCounts,
  previousYears,
  currentYear,
  filterCurrentYear,
  setFilterCurrentYear,
  selectedMonth,
  setSelectedMonth,
  docTotals,
  docMarkupPercent,
  selectedIds,
  setSelectedIds,
  setIsEmailModalOpen,
}: Props) {
  const isDocs = activeTab === "ddt";
  const docsFiltered = docsVisibleCount !== docsTotalCount;
  const articlesFiltered = articlesVisibleCount !== articlesTotalCount;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--card)] p-2 text-xs shadow-sm shrink-0 select-none">
      <div className="flex flex-wrap items-center gap-2">
        {/* Switch vista Documenti / Articoli con contatori integrati (stile F4 DDT Studio) */}
        <div className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--background)] p-0.5 gap-0.5">
          <div className="group relative">
            <button
              type="button"
              onClick={() => setActiveTab("ddt")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-bold transition-colors cursor-pointer",
                isDocs
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              )}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Documenti</span>
              <span
                className={cn(
                  "ml-0.5 rounded px-1.5 py-0.2 font-mono text-[11px] font-bold",
                  isDocs
                    ? "bg-black/25 text-white"
                    : docsFiltered
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-[var(--card)] text-[var(--muted-foreground)]"
                )}
              >
                {docsVisibleCount.toLocaleString("it-IT")}
              </span>
            </button>
            <YearBreakdownPopup
              title="DDT Ultimi 3 Anni"
              totalCount={docsTotalCount}
              previousYears={previousYears}
              yearCounts={docsYearCounts}
              currentYear={currentYear}
            />
          </div>

          <div className="group relative">
            <button
              type="button"
              onClick={() => setActiveTab("articles")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-bold transition-colors cursor-pointer",
                !isDocs
                  ? "bg-lime-600 text-white shadow-sm"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              )}
            >
              <Package className="h-3.5 w-3.5" />
              <span>Articoli</span>
              <span
                className={cn(
                  "ml-0.5 rounded px-1.5 py-0.2 font-mono text-[11px] font-bold",
                  !isDocs
                    ? "bg-black/25 text-white"
                    : articlesFiltered
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-[var(--card)] text-[var(--muted-foreground)]"
                )}
              >
                {articlesVisibleCount.toLocaleString("it-IT")}
              </span>
            </button>
            <YearBreakdownPopup
              title="Articoli Ultimi 3 Anni"
              totalCount={articlesTotalCount}
              previousYears={previousYears}
              yearCounts={articlesYearCounts}
              currentYear={currentYear}
            />
          </div>
        </div>

        <div className="h-4 w-px bg-[var(--border)] hidden sm:block" />

        {/* Filtro anno corrente */}
        <button
          type="button"
          onClick={() => setFilterCurrentYear((prev) => !prev)}
          className={cn(
            "flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer",
            filterCurrentYear
              ? "bg-blue-600 hover:bg-blue-500 text-white border border-blue-400 shadow-sm shadow-blue-500/20"
              : "bg-[var(--background)] hover:bg-[var(--accent)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] border border-[var(--border)]"
          )}
          title={filterCurrentYear ? `Filtro ${currentYear} attivo (clicca per mostrare tutti gli anni)` : `Filtra solo ${currentYear}`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>{currentYear}</span>
        </button>

        {/* Filtro mese */}
        <div
          className={cn(
            "flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border transition-colors",
            selectedMonth !== null
              ? "bg-blue-500/10 border-blue-500/40 text-blue-300"
              : "bg-[var(--background)] border-[var(--border)] text-[var(--muted-foreground)]"
          )}
        >
          <span className="text-[10.5px] font-bold uppercase tracking-wider">Mese:</span>
          <select
            value={selectedMonth ?? "all"}
            onChange={(e) => setSelectedMonth(e.target.value === "all" ? null : parseInt(e.target.value, 10))}
            className="bg-transparent text-xs text-[var(--foreground)] outline-none font-semibold cursor-pointer py-0.5 pr-1"
          >
            <option value="all" className="bg-[#181a20] text-white">Tutti i mesi</option>
            {DDT_MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value} className="bg-[#181a20] text-white">
                {m.label}
              </option>
            ))}
          </select>
          {selectedMonth !== null && (
            <button
              type="button"
              onClick={() => setSelectedMonth(null)}
              className="text-[var(--muted-foreground)] hover:text-white ml-0.5 cursor-pointer p-0.5"
              title="Azzera filtro mese"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="h-4 w-px bg-[var(--border)] hidden md:block" />

        {/* Totali finanziari (identici su entrambe le viste) */}
        <div className="flex flex-wrap items-center gap-2.5 px-2.5 py-1 rounded-md bg-[var(--background)] border border-[var(--border)]">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-[var(--muted-foreground)] uppercase tracking-wider">Tot. Imponibile:</span>
            <span className="font-mono font-bold text-white text-xs">{formatDdtMoney(docTotals.taxable)}</span>
          </div>
          <div className="h-3 w-px bg-[var(--border)]" />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-[var(--muted-foreground)] uppercase tracking-wider">Acquisto:</span>
            <span className="font-mono font-semibold text-zinc-300 text-xs">{formatDdtMoney(docTotals.purchase)}</span>
          </div>
          <div className="h-3 w-px bg-[var(--border)]" />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-[var(--muted-foreground)] uppercase tracking-wider">Ricavo:</span>
            <span className="font-mono font-bold text-emerald-400 text-xs">{formatDdtMoney(docTotals.revenue)}</span>
          </div>
          <div className="h-3 w-px bg-[var(--border)]" />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-[var(--muted-foreground)] uppercase tracking-wider">Ricavo %:</span>
            <span className="font-mono font-bold text-blue-400 text-xs">{formatDdtPercent(docMarkupPercent)}</span>
          </div>
        </div>
      </div>

      {/* Azioni selezione (solo vista Documenti) */}
      {isDocs && selectedIds.size > 0 && (
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 font-bold text-[11px] border border-blue-500/30">
            {selectedIds.size} selezionat{selectedIds.size === 1 ? "o" : "i"}
          </span>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] underline cursor-pointer"
          >
            Deseleziona
          </button>
          <button
            type="button"
            onClick={() => setIsEmailModalOpen(true)}
            className="h-6 px-2.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded flex items-center gap-1.5 cursor-pointer shadow-sm transition-all"
            title="Allega ad email i DDT selezionati e apri Outlook"
          >
            <Mail className="h-3.5 w-3.5" />
            <span>Allega ad email ({selectedIds.size})</span>
          </button>
        </div>
      )}
    </div>
  );
}
