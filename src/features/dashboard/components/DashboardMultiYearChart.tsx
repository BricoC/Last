import React from "react";
import { Calendar } from "lucide-react";
import { cn } from "@/shared/utils/cn";
import { DashboardData } from "../services/dashboardService";
import {
  DashboardChartMetric,
  formatDashboardEur,
  getYearStyle,
  MONTH_NAMES,
  MONTH_NAMES_FULL,
} from "../utils/dashboardViewUtils";

export interface DashboardMultiYearChartProps {
  data: DashboardData | null;
  selectedYears: number[];
  chartMetric: DashboardChartMetric;
  onChangeMetric: (metric: DashboardChartMetric) => void;
  hoveredMonth: number | null;
  onHoverMonth: (month: number | null) => void;
  chartTicks: number[];
  onSelectMonthDaily: (month: number) => void;
}

export const DashboardMultiYearChart: React.FC<DashboardMultiYearChartProps> = ({
  data,
  selectedYears,
  chartMetric,
  onChangeMetric,
  hoveredMonth,
  onHoverMonth,
  chartTicks,
  onSelectMonthDaily,
}) => {
  // Sul grafico mostriamo al massimo 4 anni per mantenere barre larghe e leggibili
  const chartYears = selectedYears.slice(0, 4);

  // Nel popup mostriamo sempre tutti gli anni disponibili (dal più recente al più vecchio)
  const allPopupYears = React.useMemo(() => {
    const source = data?.availableYears?.length
      ? data.availableYears
      : Object.keys(data?.monthlyByYear || {}).map(Number);
    const merged = new Set<number>([...source, ...selectedYears]);
    return [...merged].filter((y) => Number.isFinite(y)).sort((a, b) => b - a);
  }, [data, selectedYears]);

  const getMetricValue = (yr: number, mIdx: number): number => {
    const mData = data?.monthlyByYear[yr]?.[mIdx];
    if (!mData) return 0;
    return chartMetric === "turnover"
      ? mData.turnover
      : chartMetric === "margin"
      ? mData.margin
      : mData.ddtCount;
  };

  return (
    <div className="col-span-7 flex flex-col rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 overflow-visible shadow-xs relative">
      {/* Header Quadrante 1 */}
      <div className="flex items-center justify-between shrink-0 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-[var(--foreground)] uppercase tracking-wider flex items-center gap-1.5 shrink-0">
            <Calendar className="w-3.5 h-3.5 text-[var(--primary)]" />
            Confronto Pluriennale Mese per Mese
          </span>
          <span className="text-[10px] text-[var(--muted-foreground)] truncate">
            ({chartYears.join(" vs ")})
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Switcher Metrica Grafico */}
          <div className="flex items-center bg-[var(--background)] p-0.5 rounded border border-[var(--border)] text-[10px] font-semibold">
            <button
              type="button"
              onClick={() => onChangeMetric("turnover")}
              className={cn(
                "px-2 py-0.5 rounded transition-all cursor-pointer",
                chartMetric === "turnover"
                  ? "bg-[var(--primary)] text-white shadow-xs"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              )}
            >
              Fatturato (€)
            </button>
            <button
              type="button"
              onClick={() => onChangeMetric("margin")}
              className={cn(
                "px-2 py-0.5 rounded transition-all cursor-pointer",
                chartMetric === "margin"
                  ? "bg-[var(--primary)] text-white shadow-xs"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              )}
            >
              Margine (€)
            </button>
            <button
              type="button"
              onClick={() => onChangeMetric("ddtCount")}
              className={cn(
                "px-2 py-0.5 rounded transition-all cursor-pointer",
                chartMetric === "ddtCount"
                  ? "bg-[var(--primary)] text-white shadow-xs"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              )}
            >
              N° DDT
            </button>
          </div>
        </div>
      </div>

      {/* Area Grafico a Barre con Asse Y a Sinistra e Linee Guida Orizzontali */}
      <div className="flex-1 min-h-0 flex relative pt-1">
        {/* Asse Y Sinistra con valori numerici estesi (NO "k") */}
        <div className="w-16 shrink-0 flex flex-col justify-between text-right pr-2 text-[9px] font-mono text-[var(--muted-foreground)] pb-5 select-none">
          {chartTicks.map((t, idx) => (
            <span key={idx}>
              {chartMetric === "ddtCount" ? `${Math.round(t)}` : formatDashboardEur(t)}
            </span>
          ))}
        </div>

        {/* Area Grafico con linee orizzontali e colonne */}
        <div className="flex-1 min-h-0 flex flex-col relative">
          {/* Linee guida orizzontali sobrie */}
          <div className="absolute inset-0 pb-5 flex flex-col justify-between pointer-events-none">
            {chartTicks.map((_, idx) => (
              <div key={idx} className="w-full border-b border-[var(--border)]/50" />
            ))}
          </div>

          {/* Colonne Mesi */}
          <div className="flex-1 flex items-end gap-1.5 px-1 border-b border-[var(--border)] pb-0.5 z-10 relative">
            {MONTH_NAMES.map((mName, mIdx) => {
              const monthNum = mIdx + 1;
              const isHovered = hoveredMonth === monthNum;
              const openLeft = mIdx >= 7; // Ago-Dic: popup verso sinistra per restare sempre dentro il pannello

              return (
                <div
                  key={mName}
                  onMouseEnter={() => onHoverMonth(monthNum)}
                  onMouseLeave={() => onHoverMonth(null)}
                  onClick={() => onSelectMonthDaily(monthNum)}
                  className={cn(
                    "relative flex-1 h-full flex items-end justify-center rounded-t transition-colors cursor-pointer",
                    isHovered ? "bg-[var(--secondary)]/70" : "hover:bg-[var(--secondary)]/35"
                  )}
                  title={`Clicca per aprire l'analisi giornaliera dettagliata di ${MONTH_NAMES_FULL[mIdx]} (Giorno per giorno e cumulativo)`}
                >
                  {/* Barre affiancate per anno (max 4, più larghe e leggibili) */}
                  <div className="w-full flex items-end justify-center gap-1 px-1 h-full">
                    {chartYears.map((yr) => {
                      const val = getMetricValue(yr, mIdx);
                      const maxTick = chartTicks[0] || 1;
                      const heightPct = Math.max(0, Math.min(100, (val / maxTick) * 100));
                      const style = getYearStyle(yr);

                      return (
                        <div
                          key={yr}
                          style={{ height: `${heightPct}%` }}
                          className={cn(
                            "flex-1 max-w-[14px] rounded-t-[3px] transition-all duration-200",
                            style.bg,
                            isHovered ? "brightness-115" : "opacity-90"
                          )}
                        />
                      );
                    })}
                  </div>

                  {/* Popup ancorato al mese con TUTTI gli anni disponibili */}
                  {isHovered && data && (
                    <div
                      className={cn(
                        "pointer-events-none absolute top-2 z-40 min-w-[205px] rounded-lg border border-[var(--border)] bg-[var(--popover)] px-3 py-2 shadow-xl",
                        openLeft ? "right-full mr-2" : "left-full ml-2"
                      )}
                    >
                      <div className="flex items-center justify-between border-b border-[var(--border)]/70 pb-1 mb-1.5 gap-3">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--foreground)]">
                          {MONTH_NAMES_FULL[mIdx]}
                        </span>
                        <span className="text-[9px] text-[var(--muted-foreground)] font-medium">
                          Click per dettagli
                        </span>
                      </div>

                      <div className="space-y-1 font-mono text-[11px]">
                        {allPopupYears.map((yr) => {
                          const val = getMetricValue(yr, mIdx);
                          const prevVal = getMetricValue(yr - 1, mIdx);
                          const hasPrev = allPopupYears.includes(yr - 1) && prevVal > 0 && val > 0;
                          const deltaPct = hasPrev ? ((val - prevVal) / prevVal) * 100 : null;
                          const isPlotted = chartYears.includes(yr);
                          const style = getYearStyle(yr);

                          return (
                            <div
                              key={yr}
                              className={cn(
                                "flex items-center justify-between gap-3",
                                !isPlotted && "opacity-65"
                              )}
                            >
                              <span className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={cn(
                                    "w-2 h-2 rounded-full shrink-0",
                                    style.bg,
                                    !isPlotted && "opacity-70"
                                  )}
                                />
                                <span className="font-sans font-semibold text-[var(--muted-foreground)]">
                                  {yr}:
                                </span>
                              </span>

                              <span className="flex items-center gap-1.5 shrink-0">
                                <span className="font-bold text-[var(--foreground)]">
                                  {chartMetric === "ddtCount"
                                    ? `${val} DDT`
                                    : formatDashboardEur(val)}
                                </span>
                                {deltaPct !== null && (
                                  <span
                                    className={cn(
                                      "text-[9px] font-semibold px-1 py-0.2 rounded min-w-[42px] text-right",
                                      deltaPct >= 0
                                        ? "bg-emerald-500/15 text-emerald-400"
                                        : "bg-red-500/15 text-red-400"
                                    )}
                                  >
                                    {deltaPct >= 0 ? "+" : ""}
                                    {deltaPct.toFixed(1)}%
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Etichette Mesi */}
          <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--muted-foreground)] pt-1 px-1 shrink-0">
            {MONTH_NAMES.map((mName, mIdx) => (
              <span
                key={mName}
                className={cn(
                  "flex-1 text-center transition-colors",
                  hoveredMonth === mIdx + 1 && "text-[var(--foreground)] font-bold"
                )}
              >
                {mName}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Legenda compatta in basso */}
      <div className="flex items-center justify-between pt-1.5 shrink-0 text-[10px] text-[var(--muted-foreground)]">
        <div className="flex items-center gap-3 flex-wrap">
          {chartYears.map((yr) => {
            const style = getYearStyle(yr);
            return (
              <span key={yr} className="flex items-center gap-1.5 font-semibold">
                <span className={cn("w-2.5 h-2.5 rounded-full", style.bg)} />
                <span className="text-[var(--foreground)]/90">{yr}</span>
              </span>
            );
          })}
          {allPopupYears.length > chartYears.length && (
            <span className="italic opacity-75">
              (tutti gli altri anni nel riquadro al passaggio del mouse)
            </span>
          )}
        </div>
        <span className="text-[9px] text-[var(--primary)] font-semibold shrink-0">
          Click su un mese per analisi giornaliera
        </span>
      </div>
    </div>
  );
};
