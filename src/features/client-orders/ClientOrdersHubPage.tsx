import React, { Suspense, lazy, useState } from "react";
import { ClipboardList, Hash } from "lucide-react";

const ClientOrdersPage = lazy(() =>
  import("./ClientOrdersPage").then((m) => ({ default: m.ClientOrdersPage }))
);
const OrNumbersPage = lazy(() =>
  import("@/features/or-numbers/OrNumbersPage").then((m) => ({
    default: m.OrNumbersPage,
  }))
);

export type ClientOrdersHubView = "client-orders" | "or-numbers";

interface ClientOrdersHubPageProps {
  windowId?: string;
  initialView?: ClientOrdersHubView;
}

export const ClientOrdersHubPage: React.FC<ClientOrdersHubPageProps> = ({
  windowId,
  initialView = "client-orders",
}) => {
  const [activeView, setActiveView] = useState<ClientOrdersHubView>(initialView);

  return (
    <div className="flex h-full flex-col bg-[var(--background)] text-[var(--foreground)]">
      {/* Selettore vista stile Archivio DDT */}
      <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--card)]/80 px-4 py-2 shrink-0">
        <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--background)] p-0.5">
          <button
            type="button"
            onClick={() => setActiveView("client-orders")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
              activeView === "client-orders"
                ? "bg-violet-600 text-white shadow-sm"
                : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Ordini Clienti
          </button>
          <button
            type="button"
            onClick={() => setActiveView("or-numbers")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
              activeView === "or-numbers"
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            }`}
          >
            <Hash className="h-3.5 w-3.5" />
            OR Numbers
          </button>
        </div>
      </div>

      {/* Vista attiva */}
      <div className="flex-1 min-h-0 overflow-hidden">
        <Suspense
          fallback={
            <div className="p-6 text-xs text-[var(--muted-foreground)]">
              Caricamento modulo...
            </div>
          }
        >
          {activeView === "client-orders" ? (
            <ClientOrdersPage windowId={windowId} />
          ) : (
            <OrNumbersPage windowId={windowId} />
          )}
        </Suspense>
      </div>
    </div>
  );
};
