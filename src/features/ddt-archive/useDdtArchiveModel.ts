import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useWindowStore } from "@/shared/stores/useWindowStore";
import { normalizeSearch, tokenizeSearch, matchesSearchToken } from "@/shared/hooks/useFragmentSearch";
import {
  getDdtArticleViewRows,
  getDdtListViewRows,
  type DdtArticleViewRow,
  type DdtListViewRow,
} from "@/features/ddt-studio/services/ddtReadModelsRepository";
import { formatDdtNumber, formatDdtViewDate, getRowMonth } from "@/features/ddt-studio/services/ddtViewFormatting";
import { parseDdtQuantity } from "@/features/ddt-studio/utils/ddtQuantity";

export type DdtArchiveTab = "ddt" | "articles";
export type SortDirection = "asc" | "desc";

export type DdtDocSortField =
  | "date"
  | "docNumber"
  | "client"
  | "destination"
  | "taxableSubunits"
  | "purchaseSubunits"
  | "revenueSubunits"
  | "markupPercent"
  | "discountPercent"
  | "operator"
  | "reason"
  | "orderReference"
  | "payment";

export type DdtArticleSortField =
  | "date"
  | "docNumber"
  | "client"
  | "destination"
  | "unit"
  | "quantity"
  | "description"
  | "unitPriceSubunits"
  | "discountPercent"
  | "netAmountSubunits"
  | "vatRate";

type IndexedDocRow = DdtListViewRow & { _searchIndex: string };
type IndexedArticleRow = DdtArticleViewRow & { _searchIndex: string };

const BATCH_SIZE = 150;

const DOC_DEFAULT_DESC: DdtDocSortField[] = [
  "date",
  "docNumber",
  "taxableSubunits",
  "purchaseSubunits",
  "revenueSubunits",
  "markupPercent",
  "discountPercent",
];

const ARTICLE_DEFAULT_DESC: DdtArticleSortField[] = [
  "date",
  "docNumber",
  "quantity",
  "unitPriceSubunits",
  "discountPercent",
  "netAmountSubunits",
  "vatRate",
];

function computeYearCounts<T extends { year: number }>(items: T[]): Record<number, number> {
  const map: Record<number, number> = {};
  for (const item of items) {
    if (item.year) {
      map[item.year] = (map[item.year] || 0) + 1;
    }
  }
  return map;
}

export interface UseDdtArchiveModelOptions {
  initialTab?: DdtArchiveTab;
  modalOpen?: boolean;
}

export function useDdtArchiveModel(options?: UseDdtArchiveModelOptions) {
  const [activeTab, setActiveTab] = useState<DdtArchiveTab>(options?.initialTab ?? "ddt");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [filterCurrentYear, setFilterCurrentYear] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);

  const [docRows, setDocRows] = useState<DdtListViewRow[]>([]);
  const [docLoading, setDocLoading] = useState(true);
  const [docError, setDocError] = useState("");
  const [docSortField, setDocSortField] = useState<DdtDocSortField>("date");
  const [docSortDirection, setDocSortDirection] = useState<SortDirection>("desc");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);

  const [articleRows, setArticleRows] = useState<DdtArticleViewRow[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(false);
  const [articlesError, setArticlesError] = useState("");
  const [articleSortField, setArticleSortField] = useState<DdtArticleSortField>("date");
  const [articleSortDirection, setArticleSortDirection] = useState<SortDirection>("desc");
  const [selectedArticleForHistory, setSelectedArticleForHistory] = useState<DdtArticleViewRow | null>(null);

  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const [selectedDdtId, setSelectedDdtId] = useState<string | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const isKeyboardNavRef = useRef(false);
  const activeRowElementRef = useRef<HTMLTableRowElement | null>(null);

  const openWindow = useWindowStore((state) => state.openWindow);
  const currentYear = useMemo(() => new Date().getFullYear(), []);
  const previousYears = useMemo(() => [currentYear - 1, currentYear - 2, currentYear - 3], [currentYear]);

  const loadAll = useCallback(async () => {
    setDocLoading(true);
    setArticlesLoading(true);
    setDocError("");
    setArticlesError("");
    try {
      const [docs, articles] = await Promise.all([
        getDdtListViewRows(),
        getDdtArticleViewRows(),
      ]);
      setDocRows(docs);
      setArticleRows(articles);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "Impossibile leggere i dati DDT locali.";
      setDocError(msg);
      setArticlesError(msg);
    } finally {
      setDocLoading(false);
      setArticlesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const handleSyncUpdate = () => {
      void loadAll();
    };
    window.addEventListener("ddt-data-updated", handleSyncUpdate);
    return () => window.removeEventListener("ddt-data-updated", handleSyncUpdate);
  }, [loadAll]);

  useEffect(() => {
    if (options?.modalOpen === false) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F4") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [options?.modalOpen]);

  useEffect(() => {
    if (options?.modalOpen !== true) return;
    setSearch("");
    setActiveTab(options.initialTab ?? "articles");
    const rafId = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => cancelAnimationFrame(rafId);
  }, [options?.modalOpen, options?.initialTab]);

  const searchTokens = useMemo(() => tokenizeSearch(deferredSearch), [deferredSearch]);

  const docMetaById = useMemo(() => {
    const map = new Map<string, DdtListViewRow>();
    for (const d of docRows) {
      map.set(d.id, d);
    }
    return map;
  }, [docRows]);

  const indexedDocs = useMemo<IndexedDocRow[]>(
    () =>
      docRows.map((row) => ({
        ...row,
        _searchIndex: normalizeSearch(
          `${formatDdtNumber(row.docNumber, row.series)} ${row.date} ${formatDdtViewDate(row.date)} ${row.year} ${row.client} ${row.destination} ${row.orderReference} ${row.operator || ""} ${row.reason || ""} ${row.payment || ""}`
        ),
      })),
    [docRows]
  );

  const indexedArticles = useMemo<IndexedArticleRow[]>(
    () =>
      articleRows.map((row) => {
        const parentDoc = docMetaById.get(row.ddtId);
        return {
          ...row,
          _searchIndex: normalizeSearch(
            `${row.description} ${row.unit || ""} ${row.date} ${formatDdtViewDate(row.date)} ${row.year} ${row.client} ${row.destination} ${formatDdtNumber(row.docNumber, row.series)} ${parentDoc?.orderReference || ""} ${parentDoc?.operator || ""} ${parentDoc?.reason || ""} ${parentDoc?.payment || ""}`
          ),
        };
      }),
    [articleRows, docMetaById]
  );

  const docYearCounts = useMemo(() => computeYearCounts(docRows), [docRows]);
  const articleYearCounts = useMemo(() => computeYearCounts(articleRows), [articleRows]);

  const matchedDdtIdsFromArticles = useMemo(() => {
    if (searchTokens.length === 0) return null;
    const ids = new Set<string>();
    for (const row of indexedArticles) {
      if (searchTokens.every((token) => matchesSearchToken(row._searchIndex, token))) {
        ids.add(row.ddtId);
      }
    }
    return ids;
  }, [indexedArticles, searchTokens]);

  const filteredDocs = useMemo(() => {
    return indexedDocs.filter((row) => {
      if (filterCurrentYear && row.year !== currentYear) return false;
      if (selectedMonth !== null && getRowMonth(row.date) !== selectedMonth) return false;
      if (searchTokens.length > 0) {
        const matchesDoc = searchTokens.every((token) => matchesSearchToken(row._searchIndex, token));
        const matchesArticle = matchedDdtIdsFromArticles?.has(row.id) ?? false;
        return matchesDoc || matchesArticle;
      }
      return true;
    });
  }, [indexedDocs, filterCurrentYear, selectedMonth, searchTokens, currentYear, matchedDdtIdsFromArticles]);

  const filteredArticles = useMemo(() => {
    return indexedArticles.filter((row) => {
      if (filterCurrentYear && row.year !== currentYear) return false;
      if (selectedMonth !== null && getRowMonth(row.date) !== selectedMonth) return false;
      if (searchTokens.length > 0) {
        return searchTokens.every((token) => matchesSearchToken(row._searchIndex, token));
      }
      return true;
    });
  }, [indexedArticles, filterCurrentYear, selectedMonth, searchTokens, currentYear]);

  const sortedDocs = useMemo(() => {
    return [...filteredDocs].sort((a, b) => {
      let cmp = 0;
      switch (docSortField) {
        case "date":
          cmp = a.date.localeCompare(b.date);
          if (cmp === 0) cmp = (a.docNumber ?? 0) - (b.docNumber ?? 0);
          break;
        case "docNumber":
          cmp = (a.docNumber ?? 0) - (b.docNumber ?? 0);
          if (cmp === 0 && a.series && b.series) cmp = a.series.localeCompare(b.series);
          break;
        case "client":
          cmp = (a.client || "").localeCompare(b.client || "", "it", { sensitivity: "base" });
          break;
        case "destination":
          cmp = (a.destination || "").localeCompare(b.destination || "", "it", { sensitivity: "base" });
          break;
        case "taxableSubunits":
          cmp = (a.taxableSubunits || 0) - (b.taxableSubunits || 0);
          break;
        case "purchaseSubunits":
          cmp = (a.purchaseSubunits || 0) - (b.purchaseSubunits || 0);
          break;
        case "revenueSubunits":
          cmp = (a.revenueSubunits || 0) - (b.revenueSubunits || 0);
          break;
        case "markupPercent":
          cmp = (a.markupPercent ?? -Infinity) - (b.markupPercent ?? -Infinity);
          break;
        case "discountPercent":
          cmp = (a.discountPercent ?? -Infinity) - (b.discountPercent ?? -Infinity);
          break;
        case "operator":
          cmp = (a.operator || "").localeCompare(b.operator || "", "it", { sensitivity: "base" });
          break;
        case "reason":
          cmp = (a.reason || "").localeCompare(b.reason || "", "it", { sensitivity: "base" });
          break;
        case "orderReference":
          cmp = (a.orderReference || "").localeCompare(b.orderReference || "", "it", { sensitivity: "base" });
          break;
        case "payment":
          cmp = (a.payment || "").localeCompare(b.payment || "", "it", { sensitivity: "base" });
          break;
      }
      return docSortDirection === "asc" ? cmp : -cmp;
    });
  }, [filteredDocs, docSortField, docSortDirection]);

  const sortedArticles = useMemo(() => {
    return [...filteredArticles].sort((a, b) => {
      let cmp = 0;
      switch (articleSortField) {
        case "date":
          cmp = a.date.localeCompare(b.date);
          if (cmp === 0) cmp = (a.docNumber ?? 0) - (b.docNumber ?? 0);
          break;
        case "docNumber":
          cmp = (a.docNumber ?? 0) - (b.docNumber ?? 0);
          if (cmp === 0 && a.series && b.series) cmp = a.series.localeCompare(b.series);
          break;
        case "client":
          cmp = (a.client || "").localeCompare(b.client || "", "it", { sensitivity: "base" });
          break;
        case "destination":
          cmp = (a.destination || "").localeCompare(b.destination || "", "it", { sensitivity: "base" });
          break;
        case "unit":
          cmp = (a.unit || "").localeCompare(b.unit || "", "it", { sensitivity: "base" });
          break;
        case "quantity":
          cmp = (parseDdtQuantity(a.quantity) ?? 0) - (parseDdtQuantity(b.quantity) ?? 0);
          break;
        case "description":
          cmp = (a.description || "").localeCompare(b.description || "", "it", { sensitivity: "base" });
          break;
        case "unitPriceSubunits":
          cmp = (a.unitPriceSubunits || 0) - (b.unitPriceSubunits || 0);
          break;
        case "discountPercent":
          cmp = (parseFloat(String(a.discountPercent || "0")) || 0) - (parseFloat(String(b.discountPercent || "0")) || 0);
          break;
        case "netAmountSubunits":
          cmp = (a.netAmountSubunits || 0) - (b.netAmountSubunits || 0);
          break;
        case "vatRate":
          cmp = (a.vatRate || 0) - (b.vatRate || 0);
          break;
      }
      return articleSortDirection === "asc" ? cmp : -cmp;
    });
  }, [filteredArticles, articleSortField, articleSortDirection]);

  useEffect(() => {
    setVisibleCount(BATCH_SIZE);
    setActiveRowId(null);
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0;
    }
  }, [activeTab, deferredSearch, filterCurrentYear, selectedMonth, docSortField, docSortDirection, articleSortField, articleSortDirection]);

  const activeSortedRows = activeTab === "ddt" ? sortedDocs : sortedArticles;

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
      if (scrollTop + clientHeight >= scrollHeight - 350) {
        setVisibleCount((prev) => Math.min(prev + BATCH_SIZE, activeSortedRows.length));
      }
    },
    [activeSortedRows.length]
  );

  const visibleDocs = useMemo(() => sortedDocs.slice(0, visibleCount), [sortedDocs, visibleCount]);
  const visibleArticles = useMemo(() => sortedArticles.slice(0, visibleCount), [sortedArticles, visibleCount]);

  useEffect(() => {
    if (!activeRowId) return;
    const idx = activeSortedRows.findIndex((r) => r.id === activeRowId);
    if (idx !== -1 && idx >= visibleCount) {
      setVisibleCount(Math.min(idx + BATCH_SIZE, activeSortedRows.length));
    }
  }, [activeRowId, activeSortedRows, visibleCount]);

  useEffect(() => {
    if (!isKeyboardNavRef.current || !activeRowId) return;
    activeRowElementRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [activeRowId, visibleCount]);

  const handleTableKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (activeSortedRows.length === 0) return;

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        isKeyboardNavRef.current = true;
        const currentIndex = activeRowId ? activeSortedRows.findIndex((r) => r.id === activeRowId) : -1;
        const nextIndex =
          e.key === "ArrowDown"
            ? currentIndex === -1
              ? 0
              : Math.min(currentIndex + 1, activeSortedRows.length - 1)
            : currentIndex === -1
              ? 0
              : Math.max(currentIndex - 1, 0);
        setActiveRowId(activeSortedRows[nextIndex].id);
      } else if (e.key === "Enter" && activeRowId) {
        e.preventDefault();
        if (activeTab === "ddt") {
          setSelectedDdtId(activeRowId);
        } else {
          const row = sortedArticles.find((r) => r.id === activeRowId);
          if (row) setSelectedDdtId(row.ddtId);
        }
      }
    },
    [activeSortedRows, activeRowId, activeTab, sortedArticles]
  );

  const handleDocSort = useCallback(
    (field: DdtDocSortField) => {
      if (docSortField === field) {
        setDocSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      } else {
        setDocSortField(field);
        setDocSortDirection(DOC_DEFAULT_DESC.includes(field) ? "desc" : "asc");
      }
    },
    [docSortField]
  );

  const handleArticleSort = useCallback(
    (field: DdtArticleSortField) => {
      if (articleSortField === field) {
        setArticleSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      } else {
        setArticleSortField(field);
        setArticleSortDirection(ARTICLE_DEFAULT_DESC.includes(field) ? "desc" : "asc");
      }
    },
    [articleSortField]
  );

  const handleToggleSelectAll = useCallback(() => {
    if (filteredDocs.length === 0) return;
    setSelectedIds((prev) =>
      prev.size >= filteredDocs.length ? new Set() : new Set(filteredDocs.map((r) => r.id))
    );
  }, [filteredDocs]);

  const handleToggleRow = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const currentQuickDdtIndex = useMemo(() => {
    if (activeTab !== "ddt" || !selectedDdtId) return -1;
    return sortedDocs.findIndex((r) => r.id === selectedDdtId);
  }, [activeTab, selectedDdtId, sortedDocs]);

  const hasPrevQuickDdt = currentQuickDdtIndex > 0;
  const hasNextQuickDdt = currentQuickDdtIndex !== -1 && currentQuickDdtIndex < sortedDocs.length - 1;

  const handlePrevQuickDdt = useCallback(() => {
    if (hasPrevQuickDdt) setSelectedDdtId(sortedDocs[currentQuickDdtIndex - 1].id);
  }, [hasPrevQuickDdt, sortedDocs, currentQuickDdtIndex]);

  const handleNextQuickDdt = useCallback(() => {
    if (hasNextQuickDdt) setSelectedDdtId(sortedDocs[currentQuickDdtIndex + 1].id);
  }, [hasNextQuickDdt, sortedDocs, currentQuickDdtIndex]);

  const docTotals = useMemo(
    () =>
      filteredDocs.reduce(
        (acc, row) => ({
          taxable: acc.taxable + row.taxableSubunits,
          purchase: acc.purchase + row.purchaseSubunits,
          revenue: acc.revenue + row.revenueSubunits,
        }),
        { taxable: 0, purchase: 0, revenue: 0 }
      ),
    [filteredDocs]
  );

  const docMarkupPercent = useMemo(() => {
    if (docTotals.purchase <= 0) return null;
    return (docTotals.revenue / docTotals.purchase) * 100;
  }, [docTotals]);

  const totalArticlesNetAmount = useMemo(
    () => filteredArticles.reduce((sum, row) => sum + row.netAmountSubunits, 0),
    [filteredArticles]
  );

  const availableClients = useMemo(() => {
    const set = new Set<string>();
    for (const r of articleRows) {
      if (r.client?.trim()) set.add(r.client.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "it", { sensitivity: "base" }));
  }, [articleRows]);

  return {
    activeTab,
    setActiveTab,
    search,
    setSearch,
    searchInputRef,
    tableContainerRef,
    filterCurrentYear,
    setFilterCurrentYear,
    selectedMonth,
    setSelectedMonth,
    currentYear,
    previousYears,
    selectedDdtId,
    setSelectedDdtId,
    activeRowId,
    setActiveRowId,
    isKeyboardNavRef,
    activeRowElementRef,
    handleScroll,
    handleTableKeyDown,
    openWindow,
    // Docs mode
    docRows,
    docLoading,
    docError,
    docYearCounts,
    filteredDocs,
    sortedDocs,
    visibleDocs,
    docSortField,
    docSortDirection,
    handleDocSort,
    selectedIds,
    setSelectedIds,
    handleToggleSelectAll,
    handleToggleRow,
    isEmailModalOpen,
    setIsEmailModalOpen,
    docTotals,
    docMarkupPercent,
    currentQuickDdtIndex,
    hasPrevQuickDdt,
    hasNextQuickDdt,
    handlePrevQuickDdt,
    handleNextQuickDdt,
    // Articles mode
    articleRows,
    articlesLoading,
    articlesError,
    articleYearCounts,
    filteredArticles,
    visibleArticles,
    articleSortField,
    articleSortDirection,
    handleArticleSort,
    totalArticlesNetAmount,
    selectedArticleForHistory,
    setSelectedArticleForHistory,
    availableClients,
  };
}
