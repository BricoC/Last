import { Search, X } from "lucide-react";
import { DDTQuickViewModal } from "@/features/ddt-studio/components/DDTQuickViewModal";
import { DDTEmailSendModal } from "@/features/ddt-studio/components/DDTEmailSendModal";
import { DDTClientArticleHistoryModal } from "@/features/ddt-studio/components/DDTClientArticleHistoryModal";
import { requestOpenDdt } from "@/features/ddt-studio/services/ddtNavigation";
import { formatDdtMoney } from "@/features/ddt-studio/services/ddtViewFormatting";
import { useDdtArchiveModel } from "./useDdtArchiveModel";
import { DdtArchiveToolbar } from "./DdtArchiveToolbar";
import { DdtArchiveDocsTable } from "./DdtArchiveDocsTable";
import { DdtArchiveArticlesTable } from "./DdtArchiveArticlesTable";

export interface DDTArchivePageProps {
  isModal?: boolean;
  modalOpen?: boolean;
}

export function DDTArchivePage({ isModal = false, modalOpen }: DDTArchivePageProps = {}) {
  const model = useDdtArchiveModel({
    initialTab: isModal ? "articles" : "ddt",
    modalOpen: isModal ? modalOpen : undefined,
  });
  const isDocs = model.activeTab === "ddt";
  const activeError = isDocs ? model.docError : model.articlesError;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2 text-[var(--foreground)]">
      {/* Search Bar */}
      <label className="flex h-9 w-full shrink-0 items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 text-xs">
        <Search className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" />
        <input
          ref={model.searchInputRef}
          value={model.search}
          onChange={(e) => model.setSearch(e.target.value)}
          placeholder="Cerca DDT, cliente, destinazione, articolo, ordine, causale, data o mese (es. Settembre)… (F4 per cercare)"
          className="w-full bg-transparent outline-none"
        />
        {model.search && (
          <button
            type="button"
            onClick={() => {
              model.setSearch("");
              model.searchInputRef.current?.focus();
            }}
            className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] p-0.5 rounded cursor-pointer"
            title="Cancella ricerca"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </label>

      <DdtArchiveToolbar
        activeTab={model.activeTab}
        setActiveTab={model.setActiveTab}
        docsTotalCount={model.docRows.length}
        docsVisibleCount={model.filteredDocs.length}
        docsYearCounts={model.docYearCounts}
        articlesTotalCount={model.articleRows.length}
        articlesVisibleCount={model.filteredArticles.length}
        articlesYearCounts={model.articleYearCounts}
        previousYears={model.previousYears}
        currentYear={model.currentYear}
        filterCurrentYear={model.filterCurrentYear}
        setFilterCurrentYear={model.setFilterCurrentYear}
        selectedMonth={model.selectedMonth}
        setSelectedMonth={model.setSelectedMonth}
        docTotals={model.docTotals}
        docMarkupPercent={model.docMarkupPercent}
        selectedIds={model.selectedIds}
        setSelectedIds={model.setSelectedIds}
        setIsEmailModalOpen={model.setIsEmailModalOpen}
      />

      {activeError && <p role="alert" className="text-xs text-[var(--destructive)]">{activeError}</p>}

      {isDocs ? (
        <DdtArchiveDocsTable
          loading={model.docLoading}
          totalRowsCount={model.docRows.length}
          filteredRows={model.filteredDocs}
          visibleRows={model.visibleDocs}
          tableContainerRef={model.tableContainerRef}
          handleTableKeyDown={model.handleTableKeyDown}
          handleScroll={model.handleScroll}
          activeRowId={model.activeRowId}
          setActiveRowId={model.setActiveRowId}
          activeRowElementRef={model.activeRowElementRef}
          isKeyboardNavRef={model.isKeyboardNavRef}
          sortField={model.docSortField}
          sortDirection={model.docSortDirection}
          handleSort={model.handleDocSort}
          selectedIds={model.selectedIds}
          handleToggleSelectAll={model.handleToggleSelectAll}
          handleToggleRow={model.handleToggleRow}
          setSelectedDdtId={model.setSelectedDdtId}
        />
      ) : (
        <DdtArchiveArticlesTable
          loading={model.articlesLoading}
          totalRowsCount={model.articleRows.length}
          filteredRows={model.filteredArticles}
          visibleRows={model.visibleArticles}
          tableContainerRef={model.tableContainerRef}
          handleTableKeyDown={model.handleTableKeyDown}
          handleScroll={model.handleScroll}
          activeRowId={model.activeRowId}
          setActiveRowId={model.setActiveRowId}
          activeRowElementRef={model.activeRowElementRef}
          isKeyboardNavRef={model.isKeyboardNavRef}
          sortField={model.articleSortField}
          sortDirection={model.articleSortDirection}
          handleSort={model.handleArticleSort}
          setSelectedDdtId={model.setSelectedDdtId}
          setSelectedArticleForHistory={model.setSelectedArticleForHistory}
        />
      )}

      {/* Footer Totali */}
      {isDocs ? (
        <div className="flex h-7 shrink-0 items-center justify-end gap-5 border-t border-[var(--border)] px-2 text-[11px] font-semibold">
          <span>Imponibile {formatDdtMoney(model.docTotals.taxable)}</span>
          <span>Acquisto {formatDdtMoney(model.docTotals.purchase)}</span>
          <span className={model.docTotals.revenue >= 0 ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
            Ricavo {formatDdtMoney(model.docTotals.revenue)}
          </span>
        </div>
      ) : (
        <div className="flex h-7 shrink-0 items-center justify-end border-t border-[var(--border)] px-2 text-[11px] font-semibold">
          <span>Totale importi visibili: </span>
          <span className="ml-1.5 font-bold text-sky-400">
            {formatDdtMoney(model.totalArticlesNetAmount)}
          </span>
        </div>
      )}

      {/* Popup Dettaglio DDT */}
      <DDTQuickViewModal
        isOpen={model.selectedDdtId !== null}
        onClose={() => model.setSelectedDdtId(null)}
        ddtId={model.selectedDdtId}
        onOpenInStudio={
          isModal
            ? undefined
            : (id) => {
                requestOpenDdt(id);
                model.openWindow({ id: "ddt-studio", title: "DDT Studio (Pro)", componentId: "ddt-studio" });
              }
        }
        onNavigatePrev={isDocs ? model.handlePrevQuickDdt : undefined}
        onNavigateNext={isDocs ? model.handleNextQuickDdt : undefined}
        hasPrev={isDocs ? model.hasPrevQuickDdt : false}
        hasNext={isDocs ? model.hasNextQuickDdt : false}
        currentIndex={isDocs ? model.currentQuickDdtIndex : undefined}
        totalCount={isDocs ? model.sortedDocs.length : undefined}
      />

      {/* Modale invio email con DDT selezionati */}
      {!isModal && (
        <DDTEmailSendModal
          isOpen={model.isEmailModalOpen}
          onClose={() => model.setIsEmailModalOpen(false)}
          selectedDdtIds={Array.from(model.selectedIds)}
        />
      )}

      {/* Popup Storico Articolo per il cliente */}
      {model.selectedArticleForHistory && (
        <DDTClientArticleHistoryModal
          isOpen={true}
          onClose={() => model.setSelectedArticleForHistory(null)}
          clientName={model.selectedArticleForHistory.client}
          articleDescription={model.selectedArticleForHistory.description}
          availableClients={model.availableClients}
          onSelectDdt={(otherDdtId) => {
            model.setSelectedArticleForHistory(null);
            model.setSelectedDdtId(otherDdtId);
          }}
        />
      )}
    </div>
  );
}
