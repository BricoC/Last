import { SUPABASE_SESSION_UPDATED, getSupabaseSessionEmail, isSupabaseRealtimeConnected, restoreSupabaseSession } from "@/shared/services/supabaseSession";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { TopNavBar } from "@/shared/components/navigation/TopNavBar";
import { DesktopWorkspace } from "@/shared/components/desktop/DesktopWorkspace";
import { useThemeStore } from "@/shared/stores/useThemeStore";
import { useUserStore } from "@/shared/stores/useUserStore";
import { Card } from "@/shared/components/ui/card";
import { ShieldAlert, RotateCcw } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { hasAnyUnsavedChanges, runAllWindowCloseGuards, useWindowStore } from "@/shared/stores/useWindowStore";
import { isPageAllowedForUser } from "@/shared/services/appUserService";
import { UserPasswordModal } from "@/shared/components/ui/UserPasswordModal";
import { QuickLookupModalHost, type QuickLookupKey } from "@/shared/components/ui/QuickLookupModalHost";
import { useEscClose } from "@/shared/hooks/useEscClose";
import { AppUpdaterRunner } from "@/shared/components/updater/AppUpdaterRunner";
import { UpdateReadyModal } from "@/shared/components/updater/UpdateReadyModal";
import { useDdtBatchExportStore } from "@/features/ddt-studio/stores/useDdtBatchExportStore";
import { useEasterEggStore } from "@/shared/easter-eggs/useEasterEggStore";


const DashboardPage = lazy(() => import("@/features/dashboard/DashboardPage").then((module) => ({ default: module.DashboardPage })));
const ProductListPage = lazy(() => import("@/features/price-lists/ProductListPage").then((module) => ({ default: module.ProductListPage })));
const CustomerPriceListPage = lazy(() => import("@/features/price-lists/CustomerPriceListPage").then((module) => ({ default: module.CustomerPriceListPage })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const DDTStudioPage = lazy(() => import("@/features/ddt-studio/DDTStudioPage").then((module) => ({ default: module.DDTStudioPage })));
const DDTListPage = lazy(() => import("@/features/ddt-studio/DDTListPage").then((module) => ({ default: module.DDTListPage })));
const DDTArticlesPage = lazy(() => import("@/features/ddt-studio/DDTArticlesPage").then((module) => ({ default: module.DDTArticlesPage })));
const DDTArchivePage = lazy(() => import("@/features/ddt-archive/DDTArchivePage").then((module) => ({ default: module.DDTArchivePage })));
const ClientListPage = lazy(() => import("@/features/clients/ClientListPage").then((module) => ({ default: module.ClientListPage })));
const QuoteStudioPage = lazy(() => import("@/features/quotes/QuoteStudioPage").then((module) => ({ default: module.QuoteStudioPage })));
const ElectronicInvoicesPage = lazy(() => import("@/features/invoices/ElectronicInvoicesPage").then((module) => ({ default: module.ElectronicInvoicesPage })));
const OrderManagerPage = lazy(() => import("@/features/orders/OrderManagerPage").then((module) => ({ default: module.OrderManagerPage })));
const ClientOrdersHubPage = lazy(() => import("@/features/client-orders/ClientOrdersHubPage").then((module) => ({ default: module.ClientOrdersHubPage })));
const OffersPage = lazy(() => import("@/features/offers/OffersPage").then((module) => ({ default: module.OffersPage })));
const NotesPage = lazy(() => import("@/features/notes/NotesPage").then((module) => ({ default: module.NotesPage })));
const AttendancePage = lazy(() => import("@/features/attendance/AttendancePage").then((module) => ({ default: module.AttendancePage })));
const AiAssistantPage = lazy(() => import("@/features/ai-assistant/AiAssistantPage").then((module) => ({ default: module.AiAssistantPage })));
const AiAssistantGlobalPopup = lazy(() => import("@/features/ai-assistant/components/AiAssistantGlobalPopup").then((module) => ({ default: module.AiAssistantGlobalPopup })));
const SupplierPriceListPage = lazy(() => import("@/features/supplier-price-lists/SupplierPriceListPage").then((module) => ({ default: module.SupplierPriceListPage })));
const DdtBatchExportRunner = lazy(() => import("@/features/ddt-studio/components/DdtBatchExportRunner").then((module) => ({ default: module.DdtBatchExportRunner })));
const ClientOrderImportRunner = lazy(() => import("@/features/client-orders/components/ClientOrderImportRunner").then((module) => ({ default: module.ClientOrderImportRunner })));
const IllidanCinematicOverlay = lazy(() => import("@/shared/easter-eggs/IllidanCinematicOverlay").then((module) => ({ default: module.IllidanCinematicOverlay })));
const EasterEggVaultModal = lazy(() => import("@/shared/easter-eggs/EasterEggVaultModal").then((module) => ({ default: module.EasterEggVaultModal })));
const MgsCodecOverlay = lazy(() => import("@/shared/easter-eggs/MgsCodecOverlay").then((module) => ({ default: module.MgsCodecOverlay })));
const StreetFighterOverlay = lazy(() => import("@/shared/easter-eggs/StreetFighterOverlay").then((module) => ({ default: module.StreetFighterOverlay })));
const Ff9MoguoOverlay = lazy(() => import("@/shared/easter-eggs/Ff9MoguoOverlay").then((module) => ({ default: module.Ff9MoguoOverlay })));
const NierAutomataOverlay = lazy(() => import("@/shared/easter-eggs/NierAutomataOverlay").then((module) => ({ default: module.NierAutomataOverlay })));
const SuperMarioOverlay = lazy(() => import("@/shared/easter-eggs/SuperMarioOverlay").then((module) => ({ default: module.SuperMarioOverlay })));
const MetalSlugOverlay = lazy(() => import("@/shared/easter-eggs/MetalSlugOverlay").then((module) => ({ default: module.MetalSlugOverlay })));
const Ff7VictoryOverlay = lazy(() => import("@/shared/easter-eggs/Ff7VictoryOverlay").then((module) => ({ default: module.Ff7VictoryOverlay })));
const MgsAlertOverlay = lazy(() => import("@/shared/easter-eggs/MgsAlertOverlay").then((module) => ({ default: module.MgsAlertOverlay })));

function renderLazyPage(page: ReactNode) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[var(--muted-foreground)]" role="status">Caricamento modulo…</div>}>
      {page}
    </Suspense>
  );
}

export function App() {
  const { applyToDom } = useThemeStore();
  const {
    isIllidanPlaying,
    isVaultOpen,
    isMgsCodecOpen,
    activeCodecFreq,
    closeMgsCodec,
    streetFighterMove,
    closeStreetFighter,
    isFf9MoguoActive,
    ff9MoguoStage,
    closeFf9Moguo,
    isNierActive,
    closeNier,
    isMarioActive,
    closeMario,
    isMetalSlugActive,
    closeMetalSlug,
    isFf7Active,
    closeFf7,
    isMgsAlertActive,
    stopMgsAlert,
  } = useEasterEggStore();
  const ddtBatchExportActive = useDdtBatchExportStore((state) => Boolean(
    state.isExporting || state.isModalOpen || state.batchRenderDoc || state.successMsg || state.errorMsg
  ));
  const {
    currentUser,
    users,
    loadError,
    loadUsers,
    pendingPasswordSwitch,
    cancelPasswordSwitch,
    confirmPasswordSwitch,
    requestSwitchUser,
  } = useUserStore();

  const [quickLookupKey, setQuickLookupKey] = useState<QuickLookupKey | null>(null);
  const [aiPopupOpen, setAiPopupOpen] = useState(false);
  const [quickLookupNotice, setQuickLookupNotice] = useState<string | null>(null);
  const [isReloadConfirmOpen, setIsReloadConfirmOpen] = useState(false);
  const noticeTimerRef = useRef<number | undefined>(undefined);

  useEscClose(isReloadConfirmOpen, () => setIsReloadConfirmOpen(false));

  // Intercetta F5 per evitare reset accidentali (conferma con Invio, annulla con Esc)
  useEffect(() => {
    const handleF5 = (e: KeyboardEvent) => {
      if (e.key === "F5") {
        e.preventDefault();
        e.stopPropagation();
        setIsReloadConfirmOpen(true);
        return;
      }
      if (isReloadConfirmOpen && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        window.location.reload();
      }
    };

    window.addEventListener("keydown", handleF5, true);
    return () => window.removeEventListener("keydown", handleF5, true);
  }, [isReloadConfirmOpen]);

  const showQuickLookupNotice = useCallback((message: string) => {
    setQuickLookupNotice(message);
    if (noticeTimerRef.current !== undefined) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setQuickLookupNotice(null);
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== undefined) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Scorciatoie globali F6 (Listino Generale), F7 (Archivio DDT Articoli), F8 (Listino Clienti)
  useEffect(() => {
    const KEY_TO_COMPONENT: Record<QuickLookupKey, string> = {
      F6: "price-lists",
      F7: "ddt-archive",
      F8: "client-lists",
    };

    const handleGlobalQuickLookup = (e: KeyboardEvent) => {
      if (e.key === "F9") {
        if (!currentUser || Boolean(pendingPasswordSwitch) || Boolean(loadError && !currentUser)) return;
        e.preventDefault();
        e.stopPropagation();
        if (!isPageAllowedForUser(currentUser, "ai-assistant")) {
          showQuickLookupNotice("Accesso non consentito a questo modulo");
          return;
        }
        setQuickLookupKey(null);
        setAiPopupOpen((prev) => !prev);
        return;
      }

      if (e.key !== "F6" && e.key !== "F7" && e.key !== "F8") return;
      if (!currentUser || Boolean(pendingPasswordSwitch) || Boolean(loadError && !currentUser)) return;

      e.preventDefault();
      e.stopPropagation();

      const key = e.key as QuickLookupKey;
      const targetComponentId = KEY_TO_COMPONENT[key];

      if (!isPageAllowedForUser(currentUser, targetComponentId)) {
        showQuickLookupNotice("Accesso non consentito a questo modulo");
        return;
      }

      const { windows, activeWindowId } = useWindowStore.getState();
      const activeWin = windows.find((w) => w.id === activeWindowId && !w.isMinimized);

      setQuickLookupKey((prev) => {
        if (prev === key) return null;
        if (!prev && activeWin?.componentId === targetComponentId) {
          showQuickLookupNotice("Sei già in questa pagina");
          return null;
        }
        return key;
      });
    };

    window.addEventListener("keydown", handleGlobalQuickLookup, true);
    return () => window.removeEventListener("keydown", handleGlobalQuickLookup, true);
  }, [currentUser, pendingPasswordSwitch, loadError, showQuickLookupNotice]);

  useEffect(() => {
    // Applica le variabili CSS del tema Grigio L4 all'avvio dell'applicazione
    applyToDom();
    // Pre-popola la cache sincrona di project_url all'avvio e dopo ogni aggiornamento config
    const warmProjectUrl = () => {
      void import("@/shared/services/supabaseConfigCache")
        .then(({ resolveActiveSupabaseProjectUrl }) => resolveActiveSupabaseProjectUrl())
        .catch(() => {});
    };
    warmProjectUrl();
    window.addEventListener("supabase-config-updated", warmProjectUrl);
    return () => window.removeEventListener("supabase-config-updated", warmProjectUrl);
  }, [applyToDom]);

  useEffect(() => {
    if (!currentUser?.id) return;
    // Sincronizzazione bidirezionale DDT all'avvio, Realtime Supabase (<1s), polling leggero di sicurezza (2 min) e sync su online/focus con throttle
    let lastQuickSyncMs = 0;
    let lastClientsPullMs = 0;
    let lastInvoicesPullMs = 0;
    let disposed = false;
    let realtimeSubscribed = false;
    let unsubscribeRealtime: (() => void) | undefined;

    const ensureRealtimeSubscription = () => {
      if (realtimeSubscribed || !getSupabaseSessionEmail()) return;
      realtimeSubscribed = true;
      void import("@/features/ddt-studio/services/ddtIncrementalSyncService")
        .then(({ ddtIncrementalSyncService }) => {
          if (disposed) return;
          if (!getSupabaseSessionEmail()) {
            realtimeSubscribed = false;
            return;
          }
          unsubscribeRealtime = ddtIncrementalSyncService.subscribeRealtime();
        })
        .catch((error) => {
          realtimeSubscribed = false;
          console.warn("[App] Sottoscrizione Realtime DDT non riuscita:", error);
        });
    };

    const triggerDdtSync = (includePreviousYear: boolean, checkModifiedRecent: boolean, force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const now = Date.now();
      if (!force && now - lastQuickSyncMs < 30_000) return;
      lastQuickSyncMs = now;
      void import("@/features/ddt-studio/services/ddtIncrementalSyncService")
        .then(({ ddtIncrementalSyncService }) => ddtIncrementalSyncService
          .syncNewDdtsFromSupabase({ includePreviousYear, checkModifiedRecent }))
        .catch((err) => {
          console.warn("[App] Sync DDT non riuscita:", err);
        });
      void import("@/features/price-lists/services/priceListSyncService").then(({ priceListSyncService }) =>
        priceListSyncService.syncIncrementalGeneralFromSupabase()).catch(() => {});
      void import("@/features/price-lists/services/priceListSyncService").then(({ priceListSyncService }) =>
        priceListSyncService.syncIncrementalClientiFromSupabase()).catch(() => {});
      void import("@/features/offers/services/offersSyncService").then(({ offersSyncService }) =>
        offersSyncService.sync()).catch(() => {});
    };

    const retryPendingCloudWrites = () => {
      const tasks = [
        import("@/features/clients/services/clientSyncService").then(({ clientSyncService }) =>
          clientSyncService.syncPendingClientsToSupabase()),
        import("@/features/notes/services/notesSyncService").then(({ notesSyncService }) =>
          notesSyncService.sync()),
        import("@/features/orders/services/orderSupabaseService").then(({ orderSupabaseService }) =>
          orderSupabaseService.processOfflineQueue()),
        import("@/features/offers/services/offersSyncService").then(({ offersSyncService }) =>
          offersSyncService.retryPendingChanges()),
        import("@/features/price-lists/services/priceListSyncService").then(({ priceListSyncService }) =>
          priceListSyncService.retryPendingChanges()),
        import("@/features/invoices/services/electronicInvoicesService").then(({ electronicInvoicesService }) =>
          electronicInvoicesService.retryPendingUploads()),
        import("@/features/quotes/services/quoteSyncService").then(({ QuoteSyncService }) =>
          QuoteSyncService.retryPendingChanges()),
        import("@/features/or-numbers/services/orNumbersRepository").then(({ OrNumbersRepository }) =>
          OrNumbersRepository.retryPendingLogs()),
        import("@/features/settings/companySettingsRepository").then(({ retryPendingCompanySettings }) =>
          retryPendingCompanySettings()),
        import("@/features/settings/emailSettingsRepository").then(({ retryPendingEmailSettings }) =>
          retryPendingEmailSettings()),
        import("@/features/dashboard/services/ribaService").then(({ retryPendingRibaPayments }) =>
          retryPendingRibaPayments()),
      ];
      for (const task of tasks) void task.catch((error) => console.warn("[App] Operazione cloud in sospeso:", error));
    };

    const triggerClientsSync = (force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const now = Date.now();
      if (!force && now - lastClientsPullMs < 120_000) return;
      lastClientsPullMs = now;
      void import("@/features/clients/services/clientSyncService")
        .then(({ clientSyncService }) => clientSyncService.syncAllFromSupabase())
        .catch((err) => {
          console.warn("[App] Sync Clienti non riuscita:", err);
        });
    };

    const triggerInvoicesSync = (force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const now = Date.now();
      if (!force && now - lastInvoicesPullMs < 120_000) return;
      lastInvoicesPullMs = now;
      void import("@/features/invoices/services/electronicInvoicesService")
        .then(({ electronicInvoicesService }) => electronicInvoicesService.syncIncrementalFromSupabase())
        .catch((err) => {
          console.warn("[App] Sync incrementale Fatture non riuscita:", err);
        });
    };

    const runQuickSync = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (!getSupabaseSessionEmail()) {
        void restoreSupabaseSession();
        return;
      }
      triggerDdtSync(false, true, false);
      triggerClientsSync(false);
      triggerInvoicesSync(false);
      retryPendingCloudWrites();
    };
    const runStartupSync = () => {
      if (!getSupabaseSessionEmail()) return;
      ensureRealtimeSubscription();
      void import("@/features/settings/services/cloudForceRestoreService")
        .then(async ({ hasPendingCloudForceRestore, executePendingCloudForceRestore }) => {
          if (hasPendingCloudForceRestore()) {
            await executePendingCloudForceRestore().catch(console.warn);
          }
        })
        .finally(() => {
          triggerDdtSync(true, true, true);
          triggerClientsSync(true);
          triggerInvoicesSync(true);
          if (typeof navigator === "undefined" || navigator.onLine) {
            retryPendingCloudWrites();
          }
        });
    };

    runStartupSync();
    if (!getSupabaseSessionEmail()) {
      void restoreSupabaseSession();
    }
    const onOnline = () => {
      if (!getSupabaseSessionEmail()) {
        void restoreSupabaseSession();
      } else {
        runQuickSync();
        void import("@/shared/data-layer/unifiedOutboxRunner")
          .then(({ flushAllPendingOutbox }) => flushAllPendingOutbox())
          .catch(console.warn);
      }
    };
    const onSessionUpdated = () => {
      runStartupSync();
    };
    window.addEventListener(SUPABASE_SESSION_UPDATED, onSessionUpdated);

    // Controllo adattivo globale:
    // - WebSocket attivo -> verifica di sicurezza ogni 5 minuti (300.000 ms)
    // - WebSocket assente/caduto -> verifica e riallineamento ogni 1 minuto (60.000 ms)
    let adaptiveTimer: number | undefined;
    let ordersPullInFlight = false;
    const scheduleAdaptiveSync = () => {
      if (disposed) return;
      const wsActive = isSupabaseRealtimeConnected();
      const delayMs = wsActive ? 300_000 : 60_000;
      adaptiveTimer = window.setTimeout(() => {
        if (disposed) return;
        runQuickSync();
        if (getSupabaseSessionEmail() && navigator.onLine) {
          if (!isSupabaseRealtimeConnected() && !ordersPullInFlight) {
            ordersPullInFlight = true;
            void import("@/features/orders/services/orderSupabaseService")
              .then(async ({ orderSupabaseService }) => {
                await orderSupabaseService.reconcileFullOrdersCache();
                window.dispatchEvent(new CustomEvent("orders-data-updated"));
              })
              .catch(console.warn)
              .finally(() => {
                ordersPullInFlight = false;
              });
          }
          void import("@/shared/data-layer/unifiedOutboxRunner")
            .then(({ flushAllPendingOutbox }) => flushAllPendingOutbox())
            .catch(console.warn);
        }
        scheduleAdaptiveSync();
      }, delayMs);
    };
    scheduleAdaptiveSync();

    const ordersRetry = setInterval(() => {
      if (getSupabaseSessionEmail() && navigator.onLine) {
        void import("@/features/orders/services/orderSupabaseService")
          .then(({ orderSupabaseService }) => orderSupabaseService.processOfflineQueue())
          .catch(console.warn);
      }
    }, 15_000);
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", runQuickSync);

    return () => {
      disposed = true;
      if (adaptiveTimer !== undefined) window.clearTimeout(adaptiveTimer);
      clearInterval(ordersRetry);
      window.removeEventListener(SUPABASE_SESSION_UPDATED, onSessionUpdated);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", runQuickSync);
      unsubscribeRealtime?.();
    };
  }, [currentUser?.id]);

  // Controllo ed esecuzione silenziosa del backup giornaliero automatico quando l'utente è autenticato
  useEffect(() => {
    if (!currentUser?.name) return;
    const userName = currentUser.name;
    let running = false;
    let checkedDay = "";
    const check = async () => {
      const day = new Date().toDateString();
      if (running || checkedDay === day) return;
      running = true;
      try {
        const { checkAndExecuteDailyBackup } = await import("@/features/settings/services/backupService");
        const result = await checkAndExecuteDailyBackup(userName);
        if (result.ran || result.skippedMultiUser) checkedDay = day;
      } catch (err) {
        console.warn("[App] Backup giornaliero automatico non riuscito:", err);
      } finally {
        running = false;
      }
    };
    void check();
    const timer = window.setInterval(check, 60_000);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [currentUser?.name]);

  // Blocco di sicurezza chiusura browser/tab in caso di modifiche non salvate
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasAnyUnsavedChanges()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // Blocco di sicurezza chiusura applicazione Desktop (Tauri)
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let closeInProgress = false;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => {
        return getCurrentWindow().onCloseRequested(async (event) => {
          if (closeInProgress) {
            event.preventDefault();
            return;
          }
          if (!hasAnyUnsavedChanges()) {
            return;
          }
          closeInProgress = true;
          try {
            const allowed = await runAllWindowCloseGuards();
            if (!allowed) {
              event.preventDefault();
            }
          } catch (e) {
            event.preventDefault();
            console.warn("[App] Errore verifica modifiche non salvate in chiusura:", e);
          } finally {
            closeInProgress = false;
          }
        });
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch((err) => {
        console.warn("[App] Registrazione onCloseRequested non riuscita:", err);
      });

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Renderer del contenuto delle finestre desktop in base al componentId
  const renderWindowContent = (componentId: string, windowId: string) => {
    if (!currentUser) {
      return null;
    }
    if (!isPageAllowedForUser(currentUser, componentId)) {
      return (
        <div className="p-8 max-w-xl mx-auto flex flex-col items-center justify-center text-center space-y-4 select-none">
          <div className="p-4 rounded-full bg-red-500/10 text-red-400 border border-red-500/30">
            <ShieldAlert className="w-10 h-10" />
          </div>
          <h2 className="text-lg font-bold text-[var(--foreground)]">Accesso Riservato</h2>
          <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
            L'utente o la postazione attiva (<strong className="text-white">{currentUser.name}</strong>) non dispone dei privilegi per accedere alla schermata selezionata.
          </p>
          <p className="text-[11px] text-[var(--muted-foreground)]">
            Per abilitare la visualizzazione di questa pagina per questa postazione, accedi con un account Admin e abilita il modulo in Impostazioni &rarr; Utenti e Postazioni.
          </p>
        </div>
      );
    }

    switch (componentId) {
      case "dashboard":
        return renderLazyPage(<DashboardPage />);
      case "orders":
        return renderLazyPage(<OrderManagerPage windowId={windowId} />);
      case "client-orders":
        return renderLazyPage(<ClientOrdersHubPage windowId={windowId} initialView="client-orders" />);
      case "price-lists":
        return renderLazyPage(<ProductListPage windowId={windowId} />);
      case "settings":
        return renderLazyPage(<SettingsPage />);
      case "ddt-studio":
        return renderLazyPage(<DDTStudioPage windowId={windowId} />);
      case "ddt-list":
        return renderLazyPage(<DDTListPage />);
      case "ddt-articles":
        return renderLazyPage(<DDTArticlesPage />);
      case "ddt-archive":
        return renderLazyPage(<DDTArchivePage />);
      case "client-lists":
        return renderLazyPage(<CustomerPriceListPage windowId={windowId} />);
      case "clients":
        return renderLazyPage(<ClientListPage />);
      case "quotes":
        return renderLazyPage(<QuoteStudioPage windowId={windowId} />);
      case "invoices":
        return renderLazyPage(<ElectronicInvoicesPage />);
      case "or-numbers":
        return renderLazyPage(<ClientOrdersHubPage windowId={windowId} initialView="or-numbers" />);
      case "offers":
        return renderLazyPage(<OffersPage windowId={windowId} />);
      case "notes":
        return renderLazyPage(<NotesPage windowId={windowId} />);
      case "attendance":
        return renderLazyPage(<AttendancePage />);
      case "ai-assistant":
        return renderLazyPage(<AiAssistantPage />);
      case "supplier-price-lists":
        return renderLazyPage(<SupplierPriceListPage />);
      default:
        return (
          <div className="p-6 max-w-4xl mx-auto">
            <Card title={`Modulo: ${componentId}`} subtitle="Integrazione Desktop Finestra MDI">
              <p className="text-sm text-[var(--muted-foreground)] mt-2">
                Questa finestra è gestita liberamente sul desktop: puoi trascinarla, ridimensionarla, affiancarla o ingrandirla a tutto schermo.
              </p>
            </Card>
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col w-screen h-screen overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      {/* 1. Barra Superiore Unificata (Moduli + Indicatori Finestre Aperte) */}
      <TopNavBar />

      {/* 2. Area Desktop MDI con supporto Finestre Flottanti, Ridimensionabili e Massimizzabili */}
      <DesktopWorkspace renderContent={renderWindowContent} />

      <Suspense fallback={null}>
        <AiAssistantGlobalPopup isOpen={aiPopupOpen} onClose={() => setAiPopupOpen(false)} />
      </Suspense>

      <Suspense fallback={null}>
        <ClientOrderImportRunner />
      </Suspense>

      {/* Blocco esplicito se la lettura utenti SQLite fallisce (nessun fallback ad Admin) */}
      {loadError && !currentUser && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border border-red-500/40 bg-[var(--card)] p-6 text-[var(--foreground)] shadow-2xl">
            <h2 className="text-base font-bold text-red-400">Errore lettura utenti locali</h2>
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">
              Impossibile verificare i profili locali dal database. L&apos;accesso resta bloccato per sicurezza.
            </p>
            <p className="mt-2 rounded bg-[var(--background)] p-2 font-mono text-[11px] text-red-300">
              {loadError}
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => void loadUsers()}
                className="rounded bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] cursor-pointer"
              >
                Riprova
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale / Schermata Password Utente (Sblocco all'avvio / F5 e Cambio Utente) */}
      <UserPasswordModal
        isOpen={Boolean(pendingPasswordSwitch)}
        targetUser={pendingPasswordSwitch}
        isStartupLock={!currentUser && Boolean(pendingPasswordSwitch)}
        availableUsers={users}
        onSelectUser={(userId) => void requestSwitchUser(userId)}
        onCancel={cancelPasswordSwitch}
        onConfirm={confirmPasswordSwitch}
      />

      {/* Runner Esportazione Report DDT in Background & Floating Widget */}
      {ddtBatchExportActive && (
        <Suspense fallback={null}>
          <DdtBatchExportRunner />
        </Suspense>
      )}

      {/* Runner Controllo & Download Aggiornamenti Automatici + Modale Riavvio */}
      <AppUpdaterRunner />
      <UpdateReadyModal />

      {/* Popup di consultazione rapida F6 / F7 / F8 */}
      <QuickLookupModalHost
        activeKey={quickLookupKey}
        onClose={() => setQuickLookupKey(null)}
        noticeMessage={quickLookupNotice}
      />

      {/* Conferma ricaricamento su pressione F5 */}
      {isReloadConfirmOpen && (
        <div
          className="fixed inset-0 z-[210] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setIsReloadConfirmOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-amber-500/40 bg-[var(--card)] p-5 text-[var(--foreground)] shadow-2xl">
            <div className="flex items-center gap-2.5 text-amber-400">
              <RotateCcw className="h-5 w-5 shrink-0" />
              <h2 className="text-sm font-bold tracking-wide">Stai per resettare il programma</h2>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
              Hai premuto <kbd className="rounded border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--foreground)]">F5</kbd>. Ricaricando l&apos;applicazione potresti perdere eventuali modifiche non salvate.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsReloadConfirmOpen(false)}
                className="rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] cursor-pointer"
              >
                Annulla (Esc)
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-400 cursor-pointer"
              >
                Continua (Invio)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Easter Egg Vault, Illidan Cinematic Overlay, MGS Codec & Street Fighter */}
      {isIllidanPlaying && <Suspense fallback={null}><IllidanCinematicOverlay /></Suspense>}
      {isVaultOpen && <Suspense fallback={null}><EasterEggVaultModal /></Suspense>}
      {isMgsCodecOpen && <Suspense fallback={null}><MgsCodecOverlay isOpen frequency={activeCodecFreq} onClose={closeMgsCodec} /></Suspense>}
      {streetFighterMove && <Suspense fallback={null}><StreetFighterOverlay move={streetFighterMove} onClose={closeStreetFighter} /></Suspense>}
      {isFf9MoguoActive && <Suspense fallback={null}><Ff9MoguoOverlay isActive stage={ff9MoguoStage} onClose={closeFf9Moguo} /></Suspense>}
      {isNierActive && <Suspense fallback={null}><NierAutomataOverlay isActive onClose={closeNier} /></Suspense>}
      {isMarioActive && <Suspense fallback={null}><SuperMarioOverlay isActive onClose={closeMario} /></Suspense>}
      {isMetalSlugActive && <Suspense fallback={null}><MetalSlugOverlay isActive onClose={closeMetalSlug} /></Suspense>}
      {isFf7Active && <Suspense fallback={null}><Ff7VictoryOverlay isActive onClose={closeFf7} /></Suspense>}
      {isMgsAlertActive && <Suspense fallback={null}><MgsAlertOverlay isActive onStop={stopMgsAlert} /></Suspense>}
    </div>
  );
}

export default App;
