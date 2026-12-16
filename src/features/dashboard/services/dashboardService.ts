import { ddtQuantitySql } from "@/features/ddt-studio/utils/ddtQuantity";
import { resolveDestinazioneDisplay } from "@/features/ddt-studio/utils/ddtCalculations";
import { getDatabase } from "@/shared/data-layer/database";
import { tokenizeSearch } from "@/shared/hooks/useFragmentSearch";
import { normalizeArticleDescription } from "@/features/ddt-studio/utils/articleDescriptionNormalizer";
import type { DdtListViewRow } from "@/features/ddt-studio/services/ddtReadModelsRepository";

export type { DdtListViewRow };

export interface DayDdtListRow extends DdtListViewRow {
  vatSubunits: number;
  totalDocumentSubunits: number;
}

function formatDashboardDestination(row: {
  client_name?: string | null;
  destination_name?: string | null;
  destination_address?: string | null;
  destination_city?: string | null;
}): {
  display: string;
  destinationName: string;
  destinationAddress: string;
  destinationCity: string;
} {
  const resolved = resolveDestinazioneDisplay({
    client_name: row.client_name ?? undefined,
    destination_name: row.destination_name ?? undefined,
    destination_address: row.destination_address ?? undefined,
    destination_city: row.destination_city ?? undefined,
  });
  const clientUpper = (row.client_name || "").trim().toUpperCase();
  const candidates = [
    resolved.nome && resolved.nome.trim().toUpperCase() !== clientUpper ? resolved.nome : "",
    resolved.indirizzo,
    resolved.citta,
  ];
  const seen = new Set<string>();
  const uniqueParts: string[] = [];
  for (const part of candidates) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueParts.push(trimmed);
  }
  return {
    display: uniqueParts.join(" · "),
    destinationName: (row.destination_name || "").trim(),
    destinationAddress: (row.destination_address || "").trim(),
    destinationCity: (row.destination_city || "").trim(),
  };
}

export interface MonthlyMetric {
  month: number; // 1 - 12
  turnover: number; // in euro (€)
  cost: number;
  margin: number;
  ddtCount: number;
}

export interface ClientTurnoverRow {
  clientName: string;
  turnoverByYear: Record<number, number>;
  totalTurnover: number;
  ddtCountByYear: Record<number, number>;
}

export type DdtPricingStatus = "complete_with_margins" | "priced_no_margins" | "unpriced";

export interface DashboardRecentDdt {
  id: string;
  docNumber: number | null;
  series: string;
  docDate: string;
  clientName: string;
  destination?: string;
  destinationName?: string;
  destinationAddress?: string;
  destinationCity?: string;
  totalDocument: number;
  hasCompleteMargins: boolean;
  pricingStatus: DdtPricingStatus;
  isReso?: boolean;
}

export interface TopArticleItem {
  code: string;
  description: string;
  totalQuantity: number;
  totalTurnover: number;
}

export interface MonthComparisonDetail {
  year: number;
  turnoverAtCutoff: number; // al giorno odierno per il mese in corso, o totale per i mesi chiusi
  fullMonthTurnover: number; // totale dell'intero mese
  deltaPercent: number | null;
  isCutoffApplied: boolean;
}

export interface MonthPerformanceDetail {
  month: number;
  monthName: string;
  year: number;
  turnover: number;
  cost: number;
  margin: number;
  marginPercent: number; // Margine % sul fatturato ((turnover - cost) / turnover) * 100
  markupPercent: number; // Ricarico % sul costo ((turnover - cost) / cost) * 100
  ddtCount: number;
  averageTicket: number;
  prevYearTurnover: number;
  deltaPercentVsPrevYear: number | null;
  comparisonsByYear?: Record<number, MonthComparisonDetail>;
}

export interface ComparisonTotals {
  year: number;
  totTurnoverSamePeriod: number;
  totTurnoverFullYear: number;
  totDeltaPercent: number | null;
}

export interface DailyMetric {
  day: number;
  turnover: number;
  ddtCount: number;
  cumulative: number;
}

export interface MonthDailyBreakdown {
  month: number;
  monthName: string;
  daysInMonth: number;
  availableYears: number[];
  dailyByYear: Record<number, DailyMetric[]>;
  totalsByYear: Record<
    number,
    {
      totalTurnover: number;
      totalDdtCount: number;
      bestDay: { day: number; turnover: number };
      averageDailyTurnover: number;
    }
  >;
}

export interface MonthlyPerformanceReport {
  year: number;
  cutoffDay: number | null;
  availableComparisonYears?: number[];
  totalTurnover: number;
  totalCost: number;
  totalMargin: number;
  averageMarginPercent: number; // Margine medio sul fatturato (%)
  averageMarkupPercent: number; // Ricarico medio sul costo (%)
  averageMonthlyTurnover: number;
  totalDdtCount: number;
  months: MonthPerformanceDetail[];
  totalsByComparisonYear?: Record<number, ComparisonTotals>;
}

export interface YtdComparisonItem {
  year: number;
  // Fatturato YTD al cutoff
  turnover: number;
  deltaPercent: number | null;
  // DDT YTD al cutoff e Totale Anno Completo
  ddtCount: number;
  fullYearDdtCount: number;
  ddtCountDeltaPercent: number | null;
  // Margine YTD al cutoff
  cost: number;
  margin: number;
  marginPercent: number | null;
  marginDiffPoints: number | null;
  // Ricarico YTD al cutoff
  markupPercent: number | null;
  markupDiffPoints: number | null;
  // Mese corrente MTD (fino allo stesso giorno)
  mtdTurnover: number;
  mtdTurnoverDeltaPercent: number | null;
  mtdDdtCount: number;
  mtdDdtCountDeltaPercent: number | null;
  mtdCost: number;
  mtdMargin: number;
  mtdMarginPercent: number | null;
  mtdMarginDiffPoints: number | null;
  // Ricarico MTD (fino allo stesso giorno)
  mtdMarkupPercent: number | null;
  mtdMarkupDiffPoints: number | null;
}

export interface DashboardYtdMetrics {
  cutoffDay: number;
  cutoffMonth: number;
  cutoffDateFormatted: string; // es. "3 Novembre"
  // Fatturato YTD
  currentYearTurnover: number;
  prevYearTurnover: number;
  deltaPercentVsPrevYear: number | null;
  // Margine YTD
  currentYearMarginPercent: number | null;
  prevYearMarginPercent: number | null;
  marginPercentDiffVsPrevYear: number | null;
  // Ricarico YTD
  currentYearMarkupPercent: number | null;
  prevYearMarkupPercent: number | null;
  markupPercentDiffVsPrevYear: number | null;
  // DDT YTD
  currentYearDdtCount: number;
  prevYearDdtCount: number;
  ddtCountDeltaVsPrevYear: number | null;
  // Mese corrente MTD (fino a oggi)
  currentMonthMtdTurnover: number;
  prevYearMonthMtdTurnover: number;
  monthMtdTurnoverDeltaVsPrev: number | null;
  currentMonthMtdMarginPercent: number | null;
  prevYearMonthMtdMarginPercent: number | null;
  monthMtdMarginDiffVsPrev: number | null;
  currentMonthMtdMarkupPercent: number | null;
  prevYearMonthMtdMarkupPercent: number | null;
  monthMtdMarkupDiffVsPrev: number | null;
  // Storico per tutti gli anni passati
  historyComparisons: YtdComparisonItem[];
}

export interface DashboardData {
  availableYears: number[];
  kpis: {
    currentYearTurnover: number;
    prevYearTurnover: number;
    currentMonthTurnover: number;
    prevYearSameMonthTurnover: number;
    currentYearDdtCount: number;
    activeDraftsCount: number;
    averageMarginPercent: number | null;
    averageMarkupPercent: number | null;
    currentMonthCost: number;
    currentMonthMarginPercent: number | null;
    currentMonthMarkupPercent: number | null;
    ytd: DashboardYtdMetrics;
  };
  monthlyByYear: Record<number, MonthlyMetric[]>;
  clientMatrix: ClientTurnoverRow[];
  recentDdts: DashboardRecentDdt[];
  topArticles: TopArticleItem[];
}

const MONTH_NAMES = [
  "Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno",
  "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre"
];

export class DashboardService {
  public async getDashboardData(): Promise<DashboardData> {
    const db = await getDatabase();
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1; // 1-12
    const prevYear = currentYear - 1;

    // 1. Recupero anni disponibili
    const yearRows = await db.select<{ year: number }[]>(
      `SELECT DISTINCT year 
       FROM ddt_documents 
       WHERE deleted_at IS NULL AND year IS NOT NULL AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
       ORDER BY year DESC`
    );
    const dbYears = yearRows.map((r) => Number(r.year)).filter((y) => !isNaN(y) && y > 0);
    const defaultYears = [currentYear, prevYear, currentYear - 2, 2023];
    const availableYears = Array.from(new Set([...defaultYears, ...dbYears])).sort((a, b) => b - a);

    // 2. Dati mensili per ciascun anno (Turnover + DDT Count)
    const monthlyRows = await db.select<{
      year: number;
      month: number;
      ddt_count: number;
      turnover_subunits: number;
    }[]>(
      `SELECT 
         year,
         CAST(strftime('%m', doc_date) AS INTEGER) AS month,
         COUNT(id) AS ddt_count,
         SUM(total_taxable_subunits) AS turnover_subunits
       FROM ddt_documents
       WHERE deleted_at IS NULL 
         AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
         AND year IS NOT NULL
       GROUP BY year, month
       ORDER BY year ASC, month ASC`
    );

    // 2b. Costi e Margini mensili per anno (esclusi i DDT con causale Reso: nessun margine di vendita)
    const costRows = await db.select<{
      year: number;
      month: number;
      cost_subunits: number;
      net_subunits: number;
    }[]>(
      `SELECT 
         d.year,
         CAST(strftime('%m', d.doc_date) AS INTEGER) AS month,
         SUM(CASE WHEN COALESCE(i.purchase_price_subunits, 0) > 0 THEN i.net_amount_subunits ELSE 0 END) AS net_subunits,
         SUM(CAST(i.purchase_price_subunits AS REAL) * ${ddtQuantitySql("i.quantity")}) AS cost_subunits
       FROM ddt_items i
       JOIN ddt_documents d ON d.id = i.ddt_id
       WHERE d.deleted_at IS NULL 
         AND i.deleted_at IS NULL
         AND COALESCE(d.status, '') NOT IN ('bozza', 'annullato')
         AND d.doc_number IS NOT NULL
         AND LOWER(COALESCE(d.transport_reason, '')) NOT LIKE '%reso%'
       GROUP BY d.year, month`
    );

    const costMap = new Map<string, { cost: number; net: number }>();
    for (const r of costRows) {
      costMap.set(`${r.year}-${r.month}`, {
        cost: (Number(r.cost_subunits) || 0) / 100000,
        net: (Number(r.net_subunits) || 0) / 100000,
      });
    }

    const monthlyByYear: Record<number, MonthlyMetric[]> = {};
    for (const yr of availableYears) {
      monthlyByYear[yr] = Array.from({ length: 12 }, (_, idx) => ({
        month: idx + 1,
        turnover: 0,
        cost: 0,
        margin: 0,
        ddtCount: 0,
      }));
    }

    for (const row of monthlyRows) {
      const yr = Number(row.year);
      const m = Number(row.month);
      if (monthlyByYear[yr] && m >= 1 && m <= 12) {
        const turnover = (Number(row.turnover_subunits) || 0) / 100000;
        const costEntry = costMap.get(`${yr}-${m}`);
        const cost = costEntry ? costEntry.cost : 0;
        const marginTurnover = costEntry ? costEntry.net : 0;
        const margin = marginTurnover > 0 && cost > 0 ? marginTurnover - cost : 0;

        monthlyByYear[yr][m - 1] = {
          month: m,
          turnover,
          cost,
          margin,
          ddtCount: Number(row.ddt_count) || 0,
        };
      }
    }

    // 3. Matrice Clienti per Anno
    const clientRows = await db.select<{
      client_name: string;
      year: number;
      turnover_subunits: number;
      ddt_count: number;
    }[]>(
      `SELECT 
         TRIM(client_name) AS client_name,
         year,
         SUM(total_taxable_subunits) AS turnover_subunits,
         COUNT(id) AS ddt_count
       FROM ddt_documents
       WHERE deleted_at IS NULL 
         AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
         AND client_name IS NOT NULL 
         AND TRIM(client_name) <> ''
       GROUP BY TRIM(client_name), year
       ORDER BY TRIM(client_name) ASC`
    );

    const clientMap = new Map<string, { turnoverByYear: Record<number, number>; ddtCountByYear: Record<number, number>; total: number }>();
    for (const r of clientRows) {
      const name = r.client_name;
      const yr = Number(r.year);
      const val = (Number(r.turnover_subunits) || 0) / 100000;
      const count = Number(r.ddt_count) || 0;

      if (!clientMap.has(name)) {
        clientMap.set(name, { turnoverByYear: {}, ddtCountByYear: {}, total: 0 });
      }
      const entry = clientMap.get(name)!;
      entry.turnoverByYear[yr] = (entry.turnoverByYear[yr] || 0) + val;
      entry.ddtCountByYear[yr] = (entry.ddtCountByYear[yr] || 0) + count;
      entry.total += val;
    }

    const clientMatrix: ClientTurnoverRow[] = Array.from(clientMap.entries())
      .map(([clientName, data]) => ({
        clientName,
        turnoverByYear: data.turnoverByYear,
        totalTurnover: data.total,
        ddtCountByYear: data.ddtCountByYear,
      }))
      .sort((a, b) => b.totalTurnover - a.totalTurnover);

    // 4. Ultime DDT Emesse (ultime 50)
    const recentDdtRows = await db.select<{
      id: string;
      doc_number: number | null;
      series: string;
      doc_date: string;
      client_name: string;
      destination_name: string | null;
      destination_address: string | null;
      destination_city: string | null;
      total_document_subunits: number;
      transport_reason: string | null;
    }[]>(
      `SELECT id, doc_number, series, doc_date, client_name, destination_name, destination_address, destination_city, total_document_subunits, transport_reason
       FROM ddt_documents
       WHERE deleted_at IS NULL AND doc_number IS NOT NULL AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
       ORDER BY doc_date DESC, doc_number DESC
       LIMIT 50`
    );

    // Controllo prezzi e margini per questi recenti tramite JOIN sicura (zero interpolazione stringhe)
    const pricingStatusMap = new Map<string, DdtPricingStatus>();
    if (recentDdtRows.length > 0) {
      const marginSummary = await db.select<{
        ddt_id: string;
        item_count: number;
        priced_count: number;
        margined_count: number;
      }[]>(
        `SELECT
           i.ddt_id,
           COUNT(CASE WHEN COALESCE(i.row_kind, 'item') <> 'note' THEN 1 END) AS item_count,
           COUNT(CASE WHEN COALESCE(i.row_kind, 'item') <> 'note' AND i.unit_price_subunits > 0 THEN 1 END) AS priced_count,
           COUNT(CASE WHEN COALESCE(i.row_kind, 'item') <> 'note' AND i.unit_price_subunits > 0 AND i.purchase_price_subunits > 0 AND i.vat_rate > 0 THEN 1 END) AS margined_count
         FROM ddt_items i
         JOIN (
           SELECT id FROM ddt_documents
           WHERE deleted_at IS NULL AND doc_number IS NOT NULL AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
           ORDER BY doc_date DESC, doc_number DESC
           LIMIT 50
         ) d ON d.id = i.ddt_id
         WHERE i.deleted_at IS NULL
         GROUP BY i.ddt_id`
      );
      marginSummary.forEach((m) => {
        const itemCount = Number(m.item_count) || 0;
        const pricedCount = Number(m.priced_count) || 0;
        const marginedCount = Number(m.margined_count) || 0;
        let status: DdtPricingStatus = "unpriced";
        if (itemCount > 0 && pricedCount === itemCount) {
          status = marginedCount === itemCount ? "complete_with_margins" : "priced_no_margins";
        }
        pricingStatusMap.set(m.ddt_id, status);
      });
    }

    const recentDdts: DashboardRecentDdt[] = recentDdtRows.map((r) => {
      const dest = formatDashboardDestination(r);
      const pricingStatus = pricingStatusMap.get(r.id) ?? "unpriced";

      return {
        id: r.id,
        docNumber: r.doc_number,
        series: r.series || "",
        docDate: r.doc_date,
        clientName: r.client_name,
        destination: dest.display,
        destinationName: dest.destinationName,
        destinationAddress: dest.destinationAddress,
        destinationCity: dest.destinationCity,
        totalDocument: (Number(r.total_document_subunits) || 0) / 100000,
        hasCompleteMargins: pricingStatus === "complete_with_margins",
        pricingStatus,
        isReso: (r.transport_reason || "").toLowerCase().includes("reso"),
      };
    });

    // 5. Bozze attive
    const draftsRes = await db.select<{ count: number }[]>(
      `SELECT COUNT(*) AS count 
       FROM ddt_documents 
       WHERE deleted_at IS NULL AND (status = 'bozza' OR doc_number IS NULL)`
    );
    const activeDraftsCount = Number(draftsRes[0]?.count) || 0;

    // 6. Top Articoli più movimentati dell'anno corrente
    const topArticles = await this.searchArticles("", currentYear);

    // 7. Calcolo KPI riepilogativi
    const currentYearMonths = monthlyByYear[currentYear] || [];
    const prevYearMonths = monthlyByYear[prevYear] || [];

    const currentYearTurnover = currentYearMonths.reduce((acc, m) => acc + m.turnover, 0);
    const prevYearTurnover = prevYearMonths.reduce((acc, m) => acc + m.turnover, 0);
    const currentYearDdtCount = currentYearMonths.reduce((acc, m) => acc + m.ddtCount, 0);

    const currentMonthTurnover = currentYearMonths[currentMonth - 1]?.turnover || 0;
    const prevYearSameMonthTurnover = prevYearMonths[currentMonth - 1]?.turnover || 0;
    const currentMonthCost = currentYearMonths[currentMonth - 1]?.cost || 0;
    const currentMonthMarginTurnover = costMap.get(`${currentYear}-${currentMonth}`)?.net || 0;
    const currentMonthMargin = currentMonthMarginTurnover > 0 && currentMonthCost > 0
      ? currentMonthMarginTurnover - currentMonthCost
      : 0;
    const currentMonthMarginPercent =
      currentMonthMarginTurnover > 0 && currentMonthCost > 0
        ? (currentMonthMargin / currentMonthMarginTurnover) * 100
        : null;

    const totalCurrentCost = currentYearMonths.reduce((acc, m) => acc + m.cost, 0);
    const totalCurrentMarginTurnover = currentYearMonths.reduce(
      (acc, m) => acc + (costMap.get(`${currentYear}-${m.month}`)?.net || 0),
      0
    );
    const totalCurrentMargin = totalCurrentMarginTurnover > 0 && totalCurrentCost > 0
      ? totalCurrentMarginTurnover - totalCurrentCost
      : 0;
    const averageMarginPercent =
      totalCurrentMarginTurnover > 0 && totalCurrentCost > 0
        ? (totalCurrentMargin / totalCurrentMarginTurnover) * 100
        : null;
    const averageMarkupPercent =
      totalCurrentMarginTurnover > 0 && totalCurrentCost > 0
        ? (totalCurrentMargin / totalCurrentCost) * 100
        : null;
    const currentMonthMarkupPercent =
      currentMonthMarginTurnover > 0 && currentMonthCost > 0
        ? (currentMonthMargin / currentMonthCost) * 100
        : null;

    // 8. Calcolo metriche YTD e MTD (Year-To-Date e Month-To-Date fino alla data odierna gg/mm per ciascun anno)
    const currentDay = now.getDate();
    const cutoffDateFormatted = `${currentDay} ${MONTH_NAMES[currentMonth - 1]}`;

    // Query 1: Documenti YTD (dal 1 Gennaio al giorno odierno)
    const ytdRows = await db.select<{
      year: number;
      turnover_subunits: number;
      ddt_count: number;
    }[]>(
      `SELECT 
         year,
         SUM(total_taxable_subunits) AS turnover_subunits,
         COUNT(id) AS ddt_count
       FROM ddt_documents
       WHERE deleted_at IS NULL 
         AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
         AND year IS NOT NULL
         AND (
           CAST(strftime('%m', doc_date) AS INTEGER) < $1
           OR (
             CAST(strftime('%m', doc_date) AS INTEGER) = $1
             AND CAST(strftime('%d', doc_date) AS INTEGER) <= $2
           )
         )
       GROUP BY year
       ORDER BY year DESC`,
      [currentMonth, currentDay]
    );

    // Query 2: Costi YTD (dal 1 Gennaio al giorno odierno, esclusi i Resi)
    const ytdCostRows = await db.select<{
      year: number;
      cost_subunits: number;
      net_subunits: number;
    }[]>(
      `SELECT 
         d.year,
         SUM(CASE WHEN COALESCE(i.purchase_price_subunits, 0) > 0 THEN i.net_amount_subunits ELSE 0 END) AS net_subunits,
         SUM(CAST(i.purchase_price_subunits AS REAL) * ${ddtQuantitySql("i.quantity")}) AS cost_subunits
       FROM ddt_items i
       JOIN ddt_documents d ON d.id = i.ddt_id
       WHERE d.deleted_at IS NULL 
         AND i.deleted_at IS NULL
         AND COALESCE(d.status, '') NOT IN ('bozza', 'annullato')
         AND d.doc_number IS NOT NULL
         AND d.year IS NOT NULL
         AND LOWER(COALESCE(d.transport_reason, '')) NOT LIKE '%reso%'
         AND (
           CAST(strftime('%m', d.doc_date) AS INTEGER) < $1
           OR (
             CAST(strftime('%m', d.doc_date) AS INTEGER) = $1
             AND CAST(strftime('%d', d.doc_date) AS INTEGER) <= $2
           )
         )
       GROUP BY d.year`,
      [currentMonth, currentDay]
    );

    // Query 3: Documenti MTD (mese corrente dal giorno 1 al giorno odierno)
    const mtdRows = await db.select<{
      year: number;
      turnover_subunits: number;
      ddt_count: number;
    }[]>(
      `SELECT 
         year,
         SUM(total_taxable_subunits) AS turnover_subunits,
         COUNT(id) AS ddt_count
       FROM ddt_documents
       WHERE deleted_at IS NULL 
         AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
         AND year IS NOT NULL
         AND CAST(strftime('%m', doc_date) AS INTEGER) = $1
         AND CAST(strftime('%d', doc_date) AS INTEGER) <= $2
       GROUP BY year
       ORDER BY year DESC`,
      [currentMonth, currentDay]
    );

    // Query 4: Costi MTD (mese corrente dal giorno 1 al giorno odierno, esclusi i Resi)
    const mtdCostRows = await db.select<{
      year: number;
      cost_subunits: number;
      net_subunits: number;
    }[]>(
      `SELECT 
         d.year,
         SUM(CASE WHEN COALESCE(i.purchase_price_subunits, 0) > 0 THEN i.net_amount_subunits ELSE 0 END) AS net_subunits,
         SUM(CAST(i.purchase_price_subunits AS REAL) * ${ddtQuantitySql("i.quantity")}) AS cost_subunits
       FROM ddt_items i
       JOIN ddt_documents d ON d.id = i.ddt_id
       WHERE d.deleted_at IS NULL 
         AND i.deleted_at IS NULL
         AND COALESCE(d.status, '') NOT IN ('bozza', 'annullato')
         AND d.doc_number IS NOT NULL
         AND d.year IS NOT NULL
         AND LOWER(COALESCE(d.transport_reason, '')) NOT LIKE '%reso%'
         AND CAST(strftime('%m', d.doc_date) AS INTEGER) = $1
         AND CAST(strftime('%d', d.doc_date) AS INTEGER) <= $2
       GROUP BY d.year`,
      [currentMonth, currentDay]
    );

    // Query 5: Totale DDT anno intero per ciascun anno (escluse bozze)
    const fullYearDdtRows = await db.select<{
      year: number;
      total_ddts: number;
    }[]>(
      `SELECT year, COUNT(id) AS total_ddts
       FROM ddt_documents
       WHERE deleted_at IS NULL 
         AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
         AND year IS NOT NULL
       GROUP BY year`
    );

    const fullYearDdtMap = new Map<number, number>();
    fullYearDdtRows.forEach((r) => fullYearDdtMap.set(Number(r.year), Number(r.total_ddts) || 0));

    const ytdDataMap = new Map<number, { turnover: number; ddtCount: number; cost: number; margin: number; marginPercent: number | null; markupPercent: number | null }>();
    const mtdDataMap = new Map<number, { turnover: number; ddtCount: number; cost: number; margin: number; marginPercent: number | null; markupPercent: number | null }>();

    const ytdCostMap = new Map<number, { cost: number; net: number }>();
    ytdCostRows.forEach((r) => ytdCostMap.set(Number(r.year), {
      cost: (Number(r.cost_subunits) || 0) / 100000,
      net: (Number(r.net_subunits) || 0) / 100000,
    }));

    const mtdCostMap = new Map<number, { cost: number; net: number }>();
    mtdCostRows.forEach((r) => mtdCostMap.set(Number(r.year), {
      cost: (Number(r.cost_subunits) || 0) / 100000,
      net: (Number(r.net_subunits) || 0) / 100000,
    }));

    ytdRows.forEach((r) => {
      const yr = Number(r.year);
      const turnover = (Number(r.turnover_subunits) || 0) / 100000;
      const ddtCount = Number(r.ddt_count) || 0;
      const costEntry = ytdCostMap.get(yr);
      const cost = costEntry?.cost || 0;
      const marginTurnover = costEntry?.net || 0;
      const margin = marginTurnover > 0 && cost > 0 ? marginTurnover - cost : 0;
      const marginPercent = marginTurnover > 0 && cost > 0 ? (margin / marginTurnover) * 100 : null;
      const markupPercent = marginTurnover > 0 && cost > 0 ? (margin / cost) * 100 : null;
      ytdDataMap.set(yr, { turnover, ddtCount, cost, margin, marginPercent, markupPercent });
    });

    mtdRows.forEach((r) => {
      const yr = Number(r.year);
      const turnover = (Number(r.turnover_subunits) || 0) / 100000;
      const ddtCount = Number(r.ddt_count) || 0;
      const costEntry = mtdCostMap.get(yr);
      const cost = costEntry?.cost || 0;
      const marginTurnover = costEntry?.net || 0;
      const margin = marginTurnover > 0 && cost > 0 ? marginTurnover - cost : 0;
      const marginPercent = marginTurnover > 0 && cost > 0 ? (margin / marginTurnover) * 100 : null;
      const markupPercent = marginTurnover > 0 && cost > 0 ? (margin / cost) * 100 : null;
      mtdDataMap.set(yr, { turnover, ddtCount, cost, margin, marginPercent, markupPercent });
    });

    const curYtd = ytdDataMap.get(currentYear) || {
      turnover: currentYearTurnover,
      ddtCount: currentYearDdtCount,
      cost: totalCurrentCost,
      margin: currentYearTurnover - totalCurrentCost,
      marginPercent: averageMarginPercent,
      markupPercent: averageMarkupPercent,
    };
    const prevYtd = ytdDataMap.get(prevYear) || { turnover: 0, ddtCount: 0, cost: 0, margin: 0, marginPercent: null, markupPercent: null };

    const curMtd = mtdDataMap.get(currentYear) || {
      turnover: currentMonthTurnover,
      ddtCount: 0,
      cost: currentMonthCost,
      margin: currentMonthTurnover - currentMonthCost,
      marginPercent: currentMonthMarginPercent,
      markupPercent: currentMonthMarkupPercent,
    };
    const prevMtd = mtdDataMap.get(prevYear) || { turnover: 0, ddtCount: 0, cost: 0, margin: 0, marginPercent: null, markupPercent: null };

    // Deltas YTD
    const ytdDeltaVsPrev = prevYtd.turnover > 0 ? ((curYtd.turnover - prevYtd.turnover) / prevYtd.turnover) * 100 : null;
    const marginPercentDiffVsPrev =
      curYtd.marginPercent !== null && prevYtd.marginPercent !== null
        ? curYtd.marginPercent - prevYtd.marginPercent
        : null;
    const markupPercentDiffVsPrev =
      curYtd.markupPercent !== null && prevYtd.markupPercent !== null
        ? curYtd.markupPercent - prevYtd.markupPercent
        : null;
    const ddtCountDeltaVsPrev =
      prevYtd.ddtCount > 0 ? ((curYtd.ddtCount - prevYtd.ddtCount) / prevYtd.ddtCount) * 100 : null;

    // Deltas MTD
    const monthMtdTurnoverDeltaVsPrev =
      prevMtd.turnover > 0 ? ((curMtd.turnover - prevMtd.turnover) / prevMtd.turnover) * 100 : null;
    const monthMtdMarginDiffVsPrev =
      curMtd.marginPercent !== null && prevMtd.marginPercent !== null
        ? curMtd.marginPercent - prevMtd.marginPercent
        : null;
    const monthMtdMarkupDiffVsPrev =
      curMtd.markupPercent !== null && prevMtd.markupPercent !== null
        ? curMtd.markupPercent - prevMtd.markupPercent
        : null;

    const pastYears = availableYears.filter((y) => y < currentYear);
    const historyComparisons: YtdComparisonItem[] = pastYears.map((pastY) => {
      const pastYtdData = ytdDataMap.get(pastY) || { turnover: 0, ddtCount: 0, cost: 0, margin: 0, marginPercent: null, markupPercent: null };
      const pastMtdData = mtdDataMap.get(pastY) || { turnover: 0, ddtCount: 0, cost: 0, margin: 0, marginPercent: null, markupPercent: null };

      const deltaPercent =
        pastYtdData.turnover > 0 ? ((curYtd.turnover - pastYtdData.turnover) / pastYtdData.turnover) * 100 : null;
      const ddtCountDeltaPercent =
        pastYtdData.ddtCount > 0 ? ((curYtd.ddtCount - pastYtdData.ddtCount) / pastYtdData.ddtCount) * 100 : null;
      const marginDiffPoints =
        curYtd.marginPercent !== null && pastYtdData.marginPercent !== null
          ? curYtd.marginPercent - pastYtdData.marginPercent
          : null;
      const markupDiffPoints =
        curYtd.markupPercent !== null && pastYtdData.markupPercent !== null
          ? curYtd.markupPercent - pastYtdData.markupPercent
          : null;

      const mtdTurnoverDeltaPercent =
        pastMtdData.turnover > 0 ? ((curMtd.turnover - pastMtdData.turnover) / pastMtdData.turnover) * 100 : null;
      const mtdDdtCountDeltaPercent =
        pastMtdData.ddtCount > 0 ? ((curMtd.ddtCount - pastMtdData.ddtCount) / pastMtdData.ddtCount) * 100 : null;
      const mtdMarginDiffPoints =
        curMtd.marginPercent !== null && pastMtdData.marginPercent !== null
          ? curMtd.marginPercent - pastMtdData.marginPercent
          : null;
      const mtdMarkupDiffPoints =
        curMtd.markupPercent !== null && pastMtdData.markupPercent !== null
          ? curMtd.markupPercent - pastMtdData.markupPercent
          : null;

      const fullYearDdtCount = fullYearDdtMap.get(pastY) || 0;

      return {
        year: pastY,
        turnover: pastYtdData.turnover,
        deltaPercent,
        ddtCount: pastYtdData.ddtCount,
        fullYearDdtCount,
        ddtCountDeltaPercent,
        cost: pastYtdData.cost,
        margin: pastYtdData.margin,
        marginPercent: pastYtdData.marginPercent,
        marginDiffPoints,
        markupPercent: pastYtdData.markupPercent,
        markupDiffPoints,
        mtdTurnover: pastMtdData.turnover,
        mtdTurnoverDeltaPercent,
        mtdDdtCount: pastMtdData.ddtCount,
        mtdDdtCountDeltaPercent,
        mtdCost: pastMtdData.cost,
        mtdMargin: pastMtdData.margin,
        mtdMarginPercent: pastMtdData.marginPercent,
        mtdMarginDiffPoints,
        mtdMarkupPercent: pastMtdData.markupPercent,
        mtdMarkupDiffPoints,
      };
    });

    const ytd: DashboardYtdMetrics = {
      cutoffDay: currentDay,
      cutoffMonth: currentMonth,
      cutoffDateFormatted,
      currentYearTurnover: curYtd.turnover,
      prevYearTurnover: prevYtd.turnover,
      deltaPercentVsPrevYear: ytdDeltaVsPrev,
      currentYearMarginPercent: curYtd.marginPercent,
      prevYearMarginPercent: prevYtd.marginPercent,
      marginPercentDiffVsPrevYear: marginPercentDiffVsPrev,
      currentYearMarkupPercent: curYtd.markupPercent,
      prevYearMarkupPercent: prevYtd.markupPercent,
      markupPercentDiffVsPrevYear: markupPercentDiffVsPrev,
      currentYearDdtCount: curYtd.ddtCount,
      prevYearDdtCount: prevYtd.ddtCount,
      ddtCountDeltaVsPrevYear: ddtCountDeltaVsPrev,
      currentMonthMtdTurnover: curMtd.turnover,
      prevYearMonthMtdTurnover: prevMtd.turnover,
      monthMtdTurnoverDeltaVsPrev: monthMtdTurnoverDeltaVsPrev,
      currentMonthMtdMarginPercent: curMtd.marginPercent,
      prevYearMonthMtdMarginPercent: prevMtd.marginPercent,
      monthMtdMarginDiffVsPrev: monthMtdMarginDiffVsPrev,
      currentMonthMtdMarkupPercent: curMtd.markupPercent,
      prevYearMonthMtdMarkupPercent: prevMtd.markupPercent,
      monthMtdMarkupDiffVsPrev: monthMtdMarkupDiffVsPrev,
      historyComparisons,
    };

    return {
      availableYears,
      kpis: {
        currentYearTurnover,
        prevYearTurnover,
        currentMonthTurnover,
        prevYearSameMonthTurnover,
        currentYearDdtCount,
        activeDraftsCount,
        averageMarginPercent,
        averageMarkupPercent,
        currentMonthCost,
        currentMonthMarginPercent,
        currentMonthMarkupPercent,
        ytd,
      },
      monthlyByYear,
      clientMatrix,
      recentDdts,
      topArticles,
    };
  }

  /**
   * Ricerca live di articoli nel database SQLite
   */
  public async searchArticles(query: string, year?: number): Promise<TopArticleItem[]> {
    const db = await getDatabase();
    const trimmed = query.trim();
    const params: (string | number)[] = [];
    let sql = `
      SELECT 
        COALESCE(i.code, '') AS code,
        i.description,
        SUM(${ddtQuantitySql("i.quantity")}) AS total_qty,
        SUM(i.net_amount_subunits) AS total_turnover_subunits
      FROM ddt_items i
      JOIN ddt_documents d ON d.id = i.ddt_id
      WHERE d.deleted_at IS NULL 
        AND i.deleted_at IS NULL
        AND COALESCE(d.status, '') NOT IN ('bozza', 'annullato')
        AND TRIM(i.description) <> ''
    `;

    if (year) {
      params.push(year);
      sql += ` AND d.year = $${params.length}`;
    }

    if (trimmed) {
      const tokens = tokenizeSearch(trimmed);
      for (const token of tokens) {
        params.push(`%${token}%`);
        const pIdx = params.length;
        sql += ` AND (i.description LIKE $${pIdx} OR (i.code IS NOT NULL AND i.code LIKE $${pIdx}))`;
      }
    }

    sql += ` GROUP BY i.description ORDER BY total_qty DESC LIMIT 100`;

    const rows = await db.select<{
      code: string;
      description: string;
      total_qty: number;
      total_turnover_subunits: number;
    }[]>(sql, params);

    // Accorpa le varianti simili (come nello Storico Articoli) per mostrare i totali consolidati
    const map = new Map<
      string,
      { code: string; description: string; totalQuantity: number; totalTurnover: number }
    >();

    for (const r of rows) {
      const canonical =
        normalizeArticleDescription(r.description) || r.description.trim().toUpperCase();
      const existing = map.get(canonical);
      const qty = Number(r.total_qty) || 0;
      const turnover = (Number(r.total_turnover_subunits) || 0) / 100000;

      if (!existing) {
        map.set(canonical, {
          code: r.code || "",
          description: canonical,
          totalQuantity: qty,
          totalTurnover: turnover,
        });
      } else {
        existing.totalQuantity += qty;
        existing.totalTurnover += turnover;
        if (!existing.code && r.code) existing.code = r.code;
      }
    }

    return Array.from(map.values())
      .sort((a, b) => b.totalQuantity - a.totalQuantity)
      .slice(0, 15);
  }

  /**
   * Recupera i DDT per un mese e anno specifici
   */
  public async getDdtsForMonth(year: number, month: number): Promise<DashboardRecentDdt[]> {
    return this.getDdtsForPeriod(year, month);
  }

  /**
   * Recupera tutti i DDT emessi nell'intero anno specificato
   */
  public async getDdtsForYear(year: number): Promise<DashboardRecentDdt[]> {
    return this.getDdtsForPeriod(year, null);
  }

  /**
   * Recupera i DDT per anno e opzionalmente per mese specifico
   */
  private async getDdtsForPeriod(
    year: number,
    month: number | null
  ): Promise<DashboardRecentDdt[]> {
    const db = await getDatabase();
    const hasMonthFilter = month !== null;
    const params = hasMonthFilter ? [year, month] : [year];
    const docMonthClause = hasMonthFilter
      ? "AND CAST(strftime('%m', doc_date) AS INTEGER) = $2"
      : "";
    const joinMonthClause = hasMonthFilter
      ? "AND CAST(strftime('%m', d.doc_date) AS INTEGER) = $2"
      : "";

    const rows = await db.select<{
      id: string;
      doc_number: number | null;
      series: string;
      doc_date: string;
      client_name: string;
      destination_name: string | null;
      destination_address: string | null;
      destination_city: string | null;
      total_document_subunits: number;
      transport_reason: string | null;
    }[]>(
      `SELECT id, doc_number, series, doc_date, client_name, destination_name, destination_address, destination_city, total_document_subunits, transport_reason
       FROM ddt_documents
       WHERE deleted_at IS NULL AND doc_number IS NOT NULL AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND year = $1
         ${docMonthClause}
       ORDER BY doc_date DESC, doc_number DESC`,
      params
    );

    if (rows.length === 0) return [];

    // Controllo prezzi e margini con query parametrizzata in JOIN (zero interpolazione stringhe)
    const pricingStatusMap = new Map<string, DdtPricingStatus>();
    const marginSummary = await db.select<{
      ddt_id: string;
      item_count: number;
      priced_count: number;
      margined_count: number;
    }[]>(
      `SELECT
         i.ddt_id,
         COUNT(CASE WHEN COALESCE(i.row_kind, 'item') <> 'note' THEN 1 END) AS item_count,
         COUNT(CASE WHEN COALESCE(i.row_kind, 'item') <> 'note' AND i.unit_price_subunits > 0 THEN 1 END) AS priced_count,
         COUNT(CASE WHEN COALESCE(i.row_kind, 'item') <> 'note' AND i.unit_price_subunits > 0 AND i.purchase_price_subunits > 0 AND i.vat_rate > 0 THEN 1 END) AS margined_count
       FROM ddt_items i
       JOIN ddt_documents d ON d.id = i.ddt_id
       WHERE i.deleted_at IS NULL
         AND d.deleted_at IS NULL
         AND COALESCE(d.status, '') NOT IN ('bozza', 'annullato')
         AND d.doc_number IS NOT NULL
         AND d.year = $1
         ${joinMonthClause}
       GROUP BY i.ddt_id`,
      params
    );
    marginSummary.forEach((m) => {
      const itemCount = Number(m.item_count) || 0;
      const pricedCount = Number(m.priced_count) || 0;
      const marginedCount = Number(m.margined_count) || 0;
      let status: DdtPricingStatus = "unpriced";
      if (itemCount > 0 && pricedCount === itemCount) {
        status = marginedCount === itemCount ? "complete_with_margins" : "priced_no_margins";
      }
      pricingStatusMap.set(m.ddt_id, status);
    });

    return rows.map((r) => {
      const dest = formatDashboardDestination(r);
      const pricingStatus = pricingStatusMap.get(r.id) ?? "unpriced";

      return {
        id: r.id,
        docNumber: r.doc_number,
        series: r.series || "",
        docDate: r.doc_date,
        clientName: r.client_name,
        destination: dest.display,
        destinationName: dest.destinationName,
        destinationAddress: dest.destinationAddress,
        destinationCity: dest.destinationCity,
        totalDocument: (Number(r.total_document_subunits) || 0) / 100000,
        hasCompleteMargins: pricingStatus === "complete_with_margins",
        pricingStatus,
        isReso: (r.transport_reason || "").toLowerCase().includes("reso"),
      };
    });
  }

  /**
   * Report Rendimento Economico Mensile con confronto omogeneo al giorno odierno e verso tutti gli anni
   */
  public async getMonthlyPerformanceReport(
    year: number,
    cutoffDay?: number | null
  ): Promise<MonthlyPerformanceReport> {
    const db = await getDatabase();
    const now = new Date();
    const todayYear = now.getFullYear();
    const todayMonth = now.getMonth() + 1;
    const todayDay = now.getDate();
    const effectiveCutoffDay = cutoffDay && cutoffDay >= 1 && cutoffDay <= 31 ? cutoffDay : todayDay;

    // 1. Recupera tutti gli anni disponibili presenti nel database
    const yearRows = await db.select<{ year: number }[]>(
      `SELECT DISTINCT year FROM ddt_documents WHERE deleted_at IS NULL AND year IS NOT NULL AND COALESCE(status, '') NOT IN ('bozza', 'annullato') ORDER BY year DESC`
    );
    const dbYears = yearRows.map((r) => Number(r.year)).filter((y) => !isNaN(y) && y > 0);
    const allYears = Array.from(new Set([todayYear, year, year - 1, 2026, 2025, 2024, 2023, ...dbYears])).sort(
      (a, b) => b - a
    );
    const availableComparisonYears = allYears.filter((y) => y !== year);

    // 2. Query aggregata per tutti gli anni e mesi: fatturato totale e al cutoff
    const turnoverRows = await db.select<{
      year: number;
      month: number;
      ddt_count: number;
      turnover_subunits: number;
      cutoff_subunits: number;
    }[]>(
      `SELECT 
         year,
         CAST(strftime('%m', doc_date) AS INTEGER) AS month,
         COUNT(id) AS ddt_count,
         SUM(total_taxable_subunits) AS turnover_subunits,
         SUM(CASE WHEN CAST(strftime('%d', doc_date) AS INTEGER) <= $1 THEN total_taxable_subunits ELSE 0 END) AS cutoff_subunits
       FROM ddt_documents
       WHERE deleted_at IS NULL 
         AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
       GROUP BY year, month
       ORDER BY year DESC, month ASC`,
      [effectiveCutoffDay]
    );

    const yearMonthTurnoverMap = new Map<
      string,
      { fullTurnover: number; cutoffTurnover: number; ddtCount: number }
    >();

    turnoverRows.forEach((r) => {
      const y = Number(r.year);
      const m = Number(r.month);
      yearMonthTurnoverMap.set(`${y}-${m}`, {
        fullTurnover: (Number(r.turnover_subunits) || 0) / 100000,
        cutoffTurnover: (Number(r.cutoff_subunits) || 0) / 100000,
        ddtCount: Number(r.ddt_count) || 0,
      });
    });

    // 3. Query costi per l'anno principale selezionato (esclusi i Resi)
    const costRows = await db.select<{ month: number; cost_subunits: number; net_subunits: number }[]>(
      `SELECT 
         CAST(strftime('%m', d.doc_date) AS INTEGER) AS month,
         SUM(CASE WHEN COALESCE(i.purchase_price_subunits, 0) > 0 THEN i.net_amount_subunits ELSE 0 END) AS net_subunits,
         SUM(CAST(i.purchase_price_subunits AS REAL) * ${ddtQuantitySql("i.quantity")}) AS cost_subunits
       FROM ddt_items i
       JOIN ddt_documents d ON d.id = i.ddt_id
       WHERE d.deleted_at IS NULL 
         AND i.deleted_at IS NULL
         AND COALESCE(d.status, '') NOT IN ('bozza', 'annullato')
         AND d.doc_number IS NOT NULL
         AND d.year = $1
         AND LOWER(COALESCE(d.transport_reason, '')) NOT LIKE '%reso%'
       GROUP BY month
       ORDER BY month ASC`,
      [year]
    );

    const costMap = new Map<number, { cost: number; net: number }>();
    costRows.forEach((r) => {
      costMap.set(Number(r.month), {
        cost: (Number(r.cost_subunits) || 0) / 100000,
        net: (Number(r.net_subunits) || 0) / 100000,
      });
    });

    // 4. Costruzione dei 12 mesi con confronto verso tutti gli anni disponibili
    const months: MonthPerformanceDetail[] = Array.from({ length: 12 }, (_, i) => {
      const monthNum = i + 1;
      const monthName = MONTH_NAMES[i];
      const cur = yearMonthTurnoverMap.get(`${year}-${monthNum}`) || {
        fullTurnover: 0,
        cutoffTurnover: 0,
        ddtCount: 0,
      };
      const turnover = cur.fullTurnover;
      const costEntry = costMap.get(monthNum);
      const cost = costEntry?.cost || 0;
      const marginTurnover = costEntry?.net || 0;
      const margin = marginTurnover > 0 && cost > 0 ? marginTurnover - cost : 0;
      const marginPercent = marginTurnover > 0 && cost > 0 ? (margin / marginTurnover) * 100 : 0;
      const markupPercent = cost > 0 ? (margin / cost) * 100 : 0;
      const averageTicket = cur.ddtCount > 0 ? turnover / cur.ddtCount : 0;

      // Calcolo confronto per ciascun anno disponibile
      const comparisonsByYear: Record<number, MonthComparisonDetail> = {};
      const isCurrentMonthInProgress = year === todayYear && monthNum === todayMonth;

      for (const compYear of availableComparisonYears) {
        const compData = yearMonthTurnoverMap.get(`${compYear}-${monthNum}`) || {
          fullTurnover: 0,
          cutoffTurnover: 0,
          ddtCount: 0,
        };

        if (isCurrentMonthInProgress) {
          // Mese in corso: confronto omogeneo fino al giorno odierno!
          const turnoverAtCutoff = compData.cutoffTurnover;
          const fullMonthTurnover = compData.fullTurnover;
          const deltaPercent =
            turnoverAtCutoff > 0 ? ((cur.cutoffTurnover - turnoverAtCutoff) / turnoverAtCutoff) * 100 : null;

          comparisonsByYear[compYear] = {
            year: compYear,
            turnoverAtCutoff,
            fullMonthTurnover,
            deltaPercent,
            isCutoffApplied: true,
          };
        } else if (year < todayYear || monthNum < todayMonth) {
          // Mese chiuso del passato: confronto a mese intero concluso
          const fullMonthTurnover = compData.fullTurnover;
          const deltaPercent =
            fullMonthTurnover > 0 ? ((turnover - fullMonthTurnover) / fullMonthTurnover) * 100 : null;

          comparisonsByYear[compYear] = {
            year: compYear,
            turnoverAtCutoff: fullMonthTurnover,
            fullMonthTurnover,
            deltaPercent,
            isCutoffApplied: false,
          };
        } else {
          // Mese futuro non ancora iniziato
          const fullMonthTurnover = compData.fullTurnover;
          comparisonsByYear[compYear] = {
            year: compYear,
            turnoverAtCutoff: fullMonthTurnover,
            fullMonthTurnover,
            deltaPercent: null,
            isCutoffApplied: false,
          };
        }
      }

      const prevYear = year - 1;
      const prevComp = comparisonsByYear[prevYear];
      const prevYearTurnover = prevComp ? prevComp.turnoverAtCutoff : 0;
      const deltaPercentVsPrevYear = prevComp ? prevComp.deltaPercent : null;

      return {
        month: monthNum,
        monthName,
        year,
        turnover,
        cost,
        margin,
        marginPercent,
        markupPercent,
        ddtCount: cur.ddtCount,
        averageTicket,
        prevYearTurnover,
        deltaPercentVsPrevYear,
        comparisonsByYear,
      };
    });

    const totalTurnover = months.reduce((acc, m) => acc + m.turnover, 0);
    const totalCost = months.reduce((acc, m) => acc + m.cost, 0);
    const totalMarginTurnover = months.reduce((acc, m) => acc + (costMap.get(m.month)?.net || 0), 0);
    const totalMargin = totalMarginTurnover > 0 && totalCost > 0 ? totalMarginTurnover - totalCost : 0;
    const averageMarginPercent = totalMarginTurnover > 0 && totalCost > 0 ? (totalMargin / totalMarginTurnover) * 100 : 0;
    const averageMarkupPercent = totalCost > 0 ? (totalMargin / totalCost) * 100 : 0;
    const totalDdtCount = months.reduce((acc, m) => acc + m.ddtCount, 0);

    const activeMonthsCount = months.filter((m) => m.turnover > 0).length || 1;
    const averageMonthlyTurnover = totalTurnover / activeMonthsCount;

    // Totali per ogni anno di confronto
    const totalsByComparisonYear: Record<number, ComparisonTotals> = {};
    for (const compYear of availableComparisonYears) {
      let totSamePeriod = 0;
      let totFullYear = 0;
      for (const m of months) {
        const comp = m.comparisonsByYear?.[compYear];
        if (comp) {
          totFullYear += comp.fullMonthTurnover;
          if (year < todayYear || m.month <= todayMonth) {
            totSamePeriod += comp.turnoverAtCutoff;
          }
        }
      }
      const totDelta =
        totSamePeriod > 0 ? ((totalTurnover - totSamePeriod) / totSamePeriod) * 100 : null;

      totalsByComparisonYear[compYear] = {
        year: compYear,
        totTurnoverSamePeriod: totSamePeriod,
        totTurnoverFullYear: totFullYear,
        totDeltaPercent: totDelta,
      };
    }

    return {
      year,
      cutoffDay: effectiveCutoffDay,
      availableComparisonYears,
      totalTurnover,
      totalCost,
      totalMargin,
      averageMarginPercent,
      averageMarkupPercent,
      averageMonthlyTurnover,
      totalDdtCount,
      months,
      totalsByComparisonYear,
    };
  }

  /**
   * Analisi giornaliera di un mese specifico a confronto tra tutti gli anni (giorno per giorno e cumulativo)
   */
  public async getMonthDailyBreakdown(month: number): Promise<MonthDailyBreakdown> {
    const db = await getDatabase();
    const now = new Date();
    const currentYear = now.getFullYear();

    const daysInMonth = [4, 6, 9, 11].includes(month) ? 30 : month === 2 ? 29 : 31;

    // Recupera anni disponibili
    const yearRows = await db.select<{ year: number }[]>(
      `SELECT DISTINCT year FROM ddt_documents WHERE deleted_at IS NULL AND year IS NOT NULL AND COALESCE(status, '') NOT IN ('bozza', 'annullato') ORDER BY year DESC`
    );
    const dbYears = yearRows.map((r) => Number(r.year)).filter((y) => !isNaN(y) && y > 0);
    const availableYears = Array.from(new Set([currentYear, currentYear - 1, currentYear - 2, 2023, ...dbYears])).sort(
      (a, b) => b - a
    );

    // Query per i movimenti di quel mese per giorno per ciascun anno
    const dailyRows = await db.select<{
      year: number;
      day: number;
      ddt_count: number;
      turnover_subunits: number;
    }[]>(
      `SELECT 
         year,
         CAST(strftime('%d', doc_date) AS INTEGER) AS day,
         COUNT(id) AS ddt_count,
         SUM(total_taxable_subunits) AS turnover_subunits
       FROM ddt_documents
       WHERE deleted_at IS NULL 
         AND COALESCE(status, '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
         AND CAST(strftime('%m', doc_date) AS INTEGER) = $1
       GROUP BY year, day
       ORDER BY year ASC, day ASC`,
      [month]
    );

    const dailyByYear: Record<number, DailyMetric[]> = {};
    const totalsByYear: Record<
      number,
      {
        totalTurnover: number;
        totalDdtCount: number;
        bestDay: { day: number; turnover: number };
        averageDailyTurnover: number;
      }
    > = {};

    for (const yr of availableYears) {
      dailyByYear[yr] = Array.from({ length: daysInMonth }, (_, idx) => ({
        day: idx + 1,
        turnover: 0,
        ddtCount: 0,
        cumulative: 0,
      }));
      totalsByYear[yr] = {
        totalTurnover: 0,
        totalDdtCount: 0,
        bestDay: { day: 1, turnover: 0 },
        averageDailyTurnover: 0,
      };
    }

    for (const r of dailyRows) {
      const yr = Number(r.year);
      const d = Number(r.day);
      if (dailyByYear[yr] && d >= 1 && d <= daysInMonth) {
        const turnover = (Number(r.turnover_subunits) || 0) / 100000;
        dailyByYear[yr][d - 1].turnover = turnover;
        dailyByYear[yr][d - 1].ddtCount = Number(r.ddt_count) || 0;
      }
    }

    // Calcolo cumulativi e statistiche totali per ciascun anno
    for (const yr of availableYears) {
      let runSum = 0;
      let totalDdt = 0;
      let bestDay = { day: 1, turnover: 0 };
      let activeDaysCount = 0;

      for (let i = 0; i < daysInMonth; i++) {
        const item = dailyByYear[yr][i];
        runSum += item.turnover;
        item.cumulative = runSum;
        totalDdt += item.ddtCount;
        if (item.turnover > bestDay.turnover) {
          bestDay = { day: item.day, turnover: item.turnover };
        }
        if (item.turnover > 0) activeDaysCount++;
      }

      totalsByYear[yr] = {
        totalTurnover: runSum,
        totalDdtCount: totalDdt,
        bestDay,
        averageDailyTurnover: activeDaysCount > 0 ? runSum / activeDaysCount : 0,
      };
    }

    const monthName = MONTH_NAMES[month - 1] || `Mese ${month}`;

    return {
      month,
      monthName,
      daysInMonth,
      availableYears,
      dailyByYear,
      totalsByYear,
    };
  }

  /**
   * Recupera l'elenco dei DDT emessi in uno specifico giorno e mese, con eventuale filtro per anno (o tutti gli anni)
   */
  public async getDdtsForDay(
    month: number,
    day: number | null,
    year?: number | null
  ): Promise<DayDdtListRow[]> {
    const db = await getDatabase();
    let sql = `
      SELECT 
        d.id, d.year, d.doc_number, d.series, d.doc_date, d.client_name,
        d.destination_name, d.destination_address, d.destination_city, d.status,
        d.total_taxable_subunits, d.total_vat_subunits, d.total_document_subunits,
        d.operator, d.transport_reason, d.order_reference, d.payment_method,
        COALESCE(SUM(CASE WHEN i.deleted_at IS NULL THEN
          i.purchase_price_subunits * ${ddtQuantitySql("i.quantity")} ELSE 0 END), 0) AS purchase_subunits,
        COALESCE(SUM(CASE WHEN i.deleted_at IS NULL THEN
          i.unit_price_subunits * ${ddtQuantitySql("i.quantity")} ELSE 0 END), 0) AS gross_subunits,
        COALESCE(SUM(CASE WHEN i.deleted_at IS NULL THEN i.net_amount_subunits ELSE 0 END), 0) AS net_rows_subunits
      FROM ddt_documents d
      LEFT JOIN ddt_items i ON i.ddt_id = d.id
      WHERE d.deleted_at IS NULL 
        AND COALESCE(d.status, '') NOT IN ('bozza', 'annullato') 
        AND d.doc_number IS NOT NULL
        AND CAST(strftime('%m', d.doc_date) AS INTEGER) = $1
    `;
    const params: (number | string)[] = [month];
    if (day !== null && day !== undefined && day > 0) {
      params.push(day);
      sql += ` AND CAST(strftime('%d', d.doc_date) AS INTEGER) = $${params.length}`;
    }
    if (year !== null && year !== undefined && year > 0) {
      params.push(year);
      sql += ` AND d.year = $${params.length}`;
    }

    sql += `
      GROUP BY d.id
      ORDER BY d.year DESC, d.doc_number DESC, d.doc_date DESC
    `;

    const rows = await db.select<{
      id: string;
      year: number;
      doc_number: number | null;
      series: string | null;
      doc_date: string;
      client_name: string;
      destination_name: string | null;
      destination_address: string | null;
      destination_city: string | null;
      status: string;
      total_taxable_subunits: number;
      total_vat_subunits: number;
      total_document_subunits: number;
      purchase_subunits: number | string;
      gross_subunits: number | string;
      net_rows_subunits: number | string;
      operator: string | null;
      transport_reason: string | null;
      order_reference: string | null;
      payment_method: string | null;
    }[]>(sql, params);

    return rows.map((row) => {
      const purchaseSubunits = Math.round(Number(row.purchase_subunits ?? 0));
      const gross = Number(row.gross_subunits ?? 0);
      const netRows = Number(row.net_rows_subunits ?? 0);
      const discount = gross > 0 ? Math.max(0, ((gross - netRows) / gross) * 100) : null;
      const revenueSubunits = Number(row.total_taxable_subunits ?? 0) - purchaseSubunits;
      return {
        id: row.id,
        year: Number(row.year),
        docNumber: row.doc_number,
        series: row.series || "",
        date: row.doc_date,
        client: row.client_name,
        destination: formatDashboardDestination(row).display,
        status: row.status,
        taxableSubunits: Number(row.total_taxable_subunits ?? 0),
        vatSubunits: Number(row.total_vat_subunits ?? 0),
        totalDocumentSubunits:
          Number(row.total_document_subunits ?? 0) ||
          Number(row.total_taxable_subunits ?? 0) + Number(row.total_vat_subunits ?? 0),
        purchaseSubunits,
        revenueSubunits,
        markupPercent: purchaseSubunits > 0 ? (revenueSubunits / purchaseSubunits) * 100 : null,
        discountPercent: discount,
        operator: row.operator || "",
        reason: row.transport_reason || "",
        orderReference: row.order_reference || "",
        payment: row.payment_method || "",
      };
    });
  }
}

export const dashboardService = new DashboardService();
