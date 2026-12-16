import React, { Suspense, lazy, useEffect } from "react";
import { Loader2, X } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import { requestOpenDdt } from "@/features/ddt-studio/services/ddtNavigation";
import { AssistantPopupPayload } from "../services/aiNavigationHelper";

const DashboardPage = lazy(() =>
  import("@/features/dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const DDTStudioPage = lazy(() =>
  import("@/features/ddt-studio/DDTStudioPage").then((m) => ({ default: m.DDTStudioPage }))
);
const DDTListPage = lazy(() =>
  import("@/features/ddt-studio/DDTListPage").then((m) => ({ default: m.DDTListPage }))
);
const DDTArticlesPage = lazy(() =>
  import("@/features/ddt-studio/DDTArticlesPage").then((m) => ({ default: m.DDTArticlesPage }))
);
const DDTArchivePage = lazy(() =>
  import("@/features/ddt-archive/DDTArchivePage").then((m) => ({ default: m.DDTArchivePage }))
);
const OrderManagerPage = lazy(() =>
  import("@/features/orders/OrderManagerPage").then((m) => ({ default: m.OrderManagerPage }))
);
const OrNumbersPage = lazy(() =>
  import("@/features/or-numbers/OrNumbersPage").then((m) => ({ default: m.OrNumbersPage }))
);
const ClientListPage = lazy(() =>
  import("@/features/clients/ClientListPage").then((m) => ({ default: m.ClientListPage }))
);
const QuoteStudioPage = lazy(() =>
  import("@/features/quotes/QuoteStudioPage").then((m) => ({ default: m.QuoteStudioPage }))
);
const OffersPage = lazy(() =>
  import("@/features/offers/OffersPage").then((m) => ({ default: m.OffersPage }))
);
const NotesPage = lazy(() =>
  import("@/features/notes/NotesPage").then((m) => ({ default: m.NotesPage }))
);
const ElectronicInvoicesPage = lazy(() =>
  import("@/features/invoices/ElectronicInvoicesPage").then((m) => ({
    default: m.ElectronicInvoicesPage,
  }))
);
const ProductListPage = lazy(() =>
  import("@/features/price-lists/ProductListPage").then((m) => ({ default: m.ProductListPage }))
);
const CustomerPriceListPage = lazy(() =>
  import("@/features/price-lists/CustomerPriceListPage").then((m) => ({
    default: m.CustomerPriceListPage,
  }))
);
const SupplierPriceListPage = lazy(() =>
  import("@/features/supplier-price-lists/SupplierPriceListPage").then((m) => ({
    default: m.SupplierPriceListPage,
  }))
);

interface AiAssistantPopupModalProps {
  popup: AssistantPopupPayload | null;
  onClose: () => void;
}

export const AiAssistantPopupModal: React.FC<AiAssistantPopupModalProps> = ({
  popup,
  onClose,
}) => {
  useEscClose(Boolean(popup), onClose);

  useEffect(() => {
    if (!popup?.ddtId) return;
    const ddtId = popup.ddtId;
    const timer = window.setTimeout(() => {
      requestOpenDdt(ddtId);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [popup]);

  if (!popup) return null;

  const popupWindowId = `ai-popup-${popup.componentId}`;

  const renderPage = () => {
    switch (popup.componentId) {
      case "dashboard":
        return <DashboardPage />;
      case "ddt-studio":
        return <DDTStudioPage windowId={popupWindowId} />;
      case "ddt-list":
        return <DDTListPage />;
      case "ddt-articles":
        return <DDTArticlesPage />;
      case "ddt-archive":
        return <DDTArchivePage />;
      case "orders":
        return <OrderManagerPage windowId={popupWindowId} />;
      case "or-numbers":
        return <OrNumbersPage windowId={popupWindowId} />;
      case "clients":
        return <ClientListPage />;
      case "quotes":
        return <QuoteStudioPage windowId={popupWindowId} />;
      case "offers":
        return <OffersPage windowId={popupWindowId} />;
      case "notes":
        return <NotesPage windowId={popupWindowId} />;
      case "invoices":
        return <ElectronicInvoicesPage />;
      case "price-lists":
        return <ProductListPage windowId={popupWindowId} />;
      case "client-lists":
        return <CustomerPriceListPage windowId={popupWindowId} />;
      case "supplier-price-lists":
        return <SupplierPriceListPage />;
      default:
        return (
          <div className="p-6 text-xs text-[var(--muted-foreground)]">
            Modulo non riconosciuto: {popup.componentId}
          </div>
        );
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[92vw] h-[88vh] bg-[var(--background)] border border-[var(--border)] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header Popup */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[var(--card)] border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-violet-400" />
            <h2 className="text-xs font-bold text-[var(--foreground)]">{popup.title}</h2>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-[11px] text-[var(--muted-foreground)]">
              Premi <kbd className="px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--border)] font-mono text-[10px]">Esc</kbd> per tornare all'Assistente
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-md hover:bg-red-500/15 text-[var(--muted-foreground)] hover:text-red-400 cursor-pointer transition-colors"
              title="Chiudi popup (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Contenuto */}
        <div className="flex-1 min-h-0 overflow-auto">
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center gap-2 text-xs text-[var(--muted-foreground)]">
                <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                <span>Caricamento {popup.title}...</span>
              </div>
            }
          >
            {renderPage()}
          </Suspense>
        </div>
      </div>
    </div>
  );
};
