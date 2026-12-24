import { SupabaseStationLogin } from "@/shared/components/SupabaseStationLogin";
import { SUPABASE_SESSION_UPDATED, getSupabaseSessionEmail, subscribeSupabaseSession } from "@/shared/services/supabaseSession";
import React, { useEffect, useSyncExternalStore, useRef, useState, useMemo } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useWindowStore } from "@/shared/stores/useWindowStore";
import { useUserStore } from "@/shared/stores/useUserStore";
import { useEasterEggStore } from "@/shared/easter-eggs/useEasterEggStore";
import { SnesIcon } from "@/shared/easter-eggs/tetris/SnesIcon";
import { isPageAllowedForUser, DEFAULT_TOPBAR_ORDER } from "@/shared/services/appUserService";
import {
  Settings as SettingsIcon,
  Layers,
  Minimize2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  FolderKanban,
  User,
  Cloud,
  Loader2,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  X,
  Database,
  Clock,
} from "lucide-react";
import { cn } from "@/shared/utils/cn";
import { useAppUpdaterStore } from "@/shared/stores/useAppUpdaterStore";
import { useAutoOutlookIndicatorStore } from "@/features/client-orders/stores/useAutoOutlookIndicatorStore";
import {
  cloudSyncStatusService,
  CloudSyncStatusInfo,
} from "@/shared/services/cloudSyncStatusService";
import { CloudSyncHoverPopover } from "./CloudSyncHoverPopover";

export interface NavModule {
  id: string;
  title: string;
  componentId: string;
  icon: React.ReactNode;
  accentColor?: string;
}

export const ALL_TOPBAR_NAV_MODULES: NavModule[] = [
  {
    id: "dashboard",
    title: "Dashboard",
    componentId: "dashboard",
    accentColor: "#38bdf8",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="8" height="8" rx="2" fill="#38bdf8" />
        <rect x="13" y="3" width="8" height="8" rx="2" fill="#818cf8" />
        <rect x="3" y="13" width="8" height="8" rx="2" fill="#34d399" />
        <rect x="13" y="13" width="8" height="8" rx="2" fill="#fbbf24" />
      </svg>
    ),
  },
  {
    id: "ddt-studio",
    title: "DDT Studio",
    componentId: "ddt-studio",
    accentColor: "#10b981",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#10b981" />
        <path d="M15 2v5h5" fill="#6ee7b7" />
        <rect x="7" y="11" width="10" height="2" rx="1" fill="#ecfdf5" />
        <rect x="7" y="15" width="7" height="2" rx="1" fill="#ecfdf5" />
      </svg>
    ),
  },
  {
    id: "orders",
    title: "Order Manager",
    componentId: "orders",
    accentColor: "#f59e0b",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 4h2l2.5 11h10l2-8H6.5" fill="#f59e0b" />
        <circle cx="9" cy="19" r="2" fill="#fde68a" />
        <circle cx="17" cy="19" r="2" fill="#fde68a" />
      </svg>
    ),
  },
  {
    id: "price-lists",
    title: "Listino Generale",
    componentId: "price-lists",
    accentColor: "#14b8a6",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2H3a1 1 0 0 0-1 1v9l9.5 9.5a2 2 0 0 0 2.8 0l7.2-7.2a2 2 0 0 0 0-2.8L12 2z" fill="#14b8a6" />
        <circle cx="7.5" cy="7.5" r="1.8" fill="#fef08a" />
      </svg>
    ),
  },
  {
    id: "client-lists",
    title: "Listini Clienti",
    componentId: "client-lists",
    accentColor: "#3b82f6",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="10" cy="8" r="4" fill="#3b82f6" />
        <path d="M3 20c0-3.5 3-6 7-6s7 2.5 7 6" fill="#60a5fa" />
        <path d="M16 11l2 2 4-4" stroke="#34d399" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "quotes",
    title: "Preventivi",
    componentId: "quotes",
    accentColor: "#6366f1",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="2" width="16" height="20" rx="3" fill="#6366f1" />
        <rect x="7" y="5" width="10" height="4" rx="1" fill="#c7d2fe" />
        <circle cx="8" cy="13" r="1.2" fill="#e0e7ff" />
        <circle cx="12" cy="13" r="1.2" fill="#e0e7ff" />
        <circle cx="16" cy="13" r="1.2" fill="#fbbf24" />
        <circle cx="8" cy="17" r="1.2" fill="#e0e7ff" />
        <circle cx="12" cy="17" r="1.2" fill="#e0e7ff" />
        <circle cx="16" cy="17" r="1.2" fill="#fbbf24" />
      </svg>
    ),
  },
  {
    id: "offers",
    title: "Offerte",
    componentId: "offers",
    accentColor: "#a855f7",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="5" y="4" width="14" height="17" rx="2" fill="#a855f7" />
        <rect x="8" y="2" width="8" height="4" rx="1" fill="#e9d5ff" />
        <rect x="8" y="10" width="8" height="2" rx="1" fill="#faf5ff" />
        <rect x="8" y="14" width="6" height="2" rx="1" fill="#faf5ff" />
      </svg>
    ),
  },
  {
    id: "client-orders",
    title: "Ordini",
    componentId: "client-orders",
    accentColor: "#8b5cf6",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="3" fill="#8b5cf6" />
        <path d="M7 9h10M7 13h7M7 17h5" stroke="#ede9fe" strokeWidth="2" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "ddt-list",
    title: "DDT List",
    componentId: "ddt-list",
    accentColor: "#22c55e",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="3" width="16" height="18" rx="2" fill="#22c55e" />
        <rect x="7" y="7" width="10" height="2" rx="1" fill="#dcfce7" />
        <rect x="7" y="11" width="10" height="2" rx="1" fill="#dcfce7" />
        <rect x="7" y="15" width="6" height="2" rx="1" fill="#dcfce7" />
      </svg>
    ),
  },
  {
    id: "ddt-articles",
    title: "DDT Articoli",
    componentId: "ddt-articles",
    accentColor: "#84cc16",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4" width="6" height="6" rx="1.5" fill="#84cc16" />
        <rect x="3" y="14" width="6" height="6" rx="1.5" fill="#84cc16" />
        <rect x="11" y="6" width="10" height="2.5" rx="1" fill="#d9f99d" />
        <rect x="11" y="16" width="10" height="2.5" rx="1" fill="#d9f99d" />
      </svg>
    ),
  },
  {
    id: "ddt-archive",
    title: "Archivio DDT",
    componentId: "ddt-archive",
    accentColor: "#14b8a6",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4" width="18" height="4" rx="1.5" fill="#0d9488" />
        <rect x="4" y="9" width="16" height="11" rx="2" fill="#14b8a6" />
        <rect x="9" y="12" width="6" height="2" rx="1" fill="#ccfbf1" />
      </svg>
    ),
  },
  {
    id: "invoices",
    title: "Fatture Elettroniche",
    componentId: "invoices",
    accentColor: "#f43f5e",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 2h14v19l-2.5-1.5L14 21l-2-1.5L10 21l-2.5-1.5L5 21V2z" fill="#f43f5e" />
        <text x="12" y="14.5" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#fff1f2">€</text>
      </svg>
    ),
  },
  {
    id: "clients",
    title: "Clienti",
    componentId: "clients",
    accentColor: "#06b6d4",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="9" cy="8" r="3.5" fill="#06b6d4" />
        <path d="M2.5 20c0-3.2 2.8-5.5 6.5-5.5s6.5 2.3 6.5 5.5" fill="#22d3ee" />
        <circle cx="16.5" cy="9" r="2.8" fill="#0891b2" />
        <path d="M15 20h6.5c0-2.5-1.8-4.5-4.5-4.8" fill="#67e8f9" />
      </svg>
    ),
  },
  {
    id: "supplier-price-lists",
    title: "Listini Fornitori",
    componentId: "supplier-price-lists",
    accentColor: "#f97316",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="5" width="12" height="11" rx="2" fill="#f97316" />
        <path d="M14 9h4.5l3 3.5V16H14V9z" fill="#fb923c" />
        <circle cx="7" cy="17.5" r="2.2" fill="#fed7aa" />
        <circle cx="17.5" cy="17.5" r="2.2" fill="#fed7aa" />
      </svg>
    ),
  },
  {
    id: "notes",
    title: "Note",
    componentId: "notes",
    accentColor: "#eab308",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 3h16v13l-5 5H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" fill="#eab308" />
        <path d="M15 21v-5h5l-5 5z" fill="#fef08a" />
        <rect x="7" y="7" width="10" height="1.8" rx="0.9" fill="#fef9c3" />
        <rect x="7" y="11" width="7" height="1.8" rx="0.9" fill="#fef9c3" />
      </svg>
    ),
  },
  {
    id: "attendance",
    title: "Presenze",
    componentId: "attendance",
    accentColor: "#38bdf8",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4" width="18" height="17" rx="3" fill="#0ea5e9" />
        <rect x="3" y="4" width="18" height="5" rx="2" fill="#38bdf8" />
        <rect x="7" y="2" width="2" height="4" rx="1" fill="#e0f2fe" />
        <rect x="15" y="2" width="2" height="4" rx="1" fill="#e0f2fe" />
        <circle cx="8" cy="13" r="1.4" fill="#e0f2fe" />
        <circle cx="12" cy="13" r="1.4" fill="#e0f2fe" />
        <circle cx="16" cy="13" r="1.4" fill="#fde047" />
        <circle cx="8" cy="17" r="1.4" fill="#e0f2fe" />
        <circle cx="12" cy="17" r="1.4" fill="#6ee7b7" />
      </svg>
    ),
  },
];

export const TopNavBar: React.FC = () => {
  const {
    openWindow,
    focusWindow,
    windows,
    activeWindowId,
    cascadeWindows,
    toggleShowDesktop,
    areAllWindowsMinimized,
  } = useWindowStore();

  const {
    users,
    currentUser,
    loadUsers,
    requestSwitchUser,
    updateCurrentUserTopbarOrder,
  } = useUserStore();

  // Easter Egg Super Mario Bros (Click ripetuti su Dashboard) + Pulsante SNES sempre attivo
  const {
    isMarioActive,
    triggerMario,
    hitMarioBlock,
    isTetrisPaused,
  } = useEasterEggStore();
  const dashboardClicksRef = useRef(0);
  const dashboardClickTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleDashboardClick = () => {
    // Se Mario è già attivo: ogni click successivo colpisce il blocco per le monete (fino a 7 volte)!
    if (isMarioActive) {
      hitMarioBlock();
      return;
    }

    if (dashboardClickTimerRef.current) {
      clearTimeout(dashboardClickTimerRef.current);
    }
    dashboardClicksRef.current += 1;
    if (dashboardClicksRef.current >= 9) {
      dashboardClicksRef.current = 0;
      triggerMario();
    } else {
      dashboardClickTimerRef.current = setTimeout(() => {
        dashboardClicksRef.current = 0;
      }, 2500);
    }
  };

  const {
    currentVersion,
    status: updaterStatus,
    newVersion: updaterNewVersion,
    releaseDate: updaterReleaseDate,
    releaseNotes: updaterReleaseNotes,
    downloadProgress: updaterDownloadProgress,
    restartApp,
  } = useAppUpdaterStore();

  const [isUpdatePopoverOpen, setIsUpdatePopoverOpen] = useState(false);
  const updateHoverTimeoutRef = useRef<number | null>(null);

  const handleUpdateMouseEnter = () => {
    if (updateHoverTimeoutRef.current) {
      window.clearTimeout(updateHoverTimeoutRef.current);
      updateHoverTimeoutRef.current = null;
    }
    setIsUpdatePopoverOpen(true);
  };

  const handleUpdateMouseLeave = () => {
    updateHoverTimeoutRef.current = window.setTimeout(() => {
      setIsUpdatePopoverOpen(false);
    }, 250);
  };

  const [draggedModuleId, setDraggedModuleId] = useState<string | null>(null);
  const [dragOverModuleId, setDragOverModuleId] = useState<string | null>(null);
  const [isExtraMenuOpen, setIsExtraMenuOpen] = useState(false);
  const extraMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isExtraMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (extraMenuRef.current && !extraMenuRef.current.contains(e.target as Node)) {
        setIsExtraMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsExtraMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [isExtraMenuOpen]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [gapWarning, setGapWarning] = useState<string | null>(null);
  const [showGapAlert, setShowGapAlert] = useState(false);
  const sessionEmail = useSyncExternalStore(subscribeSupabaseSession, getSupabaseSessionEmail);
  const [showCloudLogin, setShowCloudLogin] = useState(false);
  const [missingCloudTables, setMissingCloudTables] = useState<string[]>([]);
  const [showSchemaAlert, setShowSchemaAlert] = useState(false);
  const [isPopoverHovered, setIsPopoverHovered] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatusInfo | null>(null);
  const [isCheckingCloudStatus, setIsCheckingCloudStatus] = useState(false);
  const hoverTimeoutRef = useRef<number | null>(null);
  const lastAutoSyncAtRef = useRef<number>(0);
  const autoSyncTimerRef = useRef<number | null>(null);
  const autoSyncFailuresRef = useRef<number>(0);
  const isSyncingRef = useRef<boolean>(false);
  const fetchCloudStatusInFlightRef = useRef<Promise<void> | null>(null);

  const [currentClockTime, setCurrentClockTime] = useState<string>(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  });

  useEffect(() => {
    const updateClock = () => {
      const d = new Date();
      setCurrentClockTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
    };
    updateClock();
    const timer = setInterval(updateClock, 15000);
    return () => clearInterval(timer);
  }, []);

  const [lastSyncTime, setLastSyncTime] = useState<string | null>(() => {
    const stored = localStorage.getItem("last_supabase_sync_timestamp");
    if (stored) {
      const d = new Date(stored);
      if (!isNaN(d.getTime())) {
        return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      }
    }
    return null;
  });

  const fetchCloudStatus = async (force = false) => {
    if (fetchCloudStatusInFlightRef.current && !force) {
      return fetchCloudStatusInFlightRef.current;
    }
    const run = (async () => {
      setIsCheckingCloudStatus(true);
      try {
        const s = await cloudSyncStatusService.getStatus(force);
        setCloudStatus(s);
        if (s.localLastSyncDate) {
          const d = s.localLastSyncDate;
          setLastSyncTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
        } else {
          setLastSyncTime(null);
        }

        // Auto-sync silenzioso a basso consumo (Supabase Free):
        // aggiorna automaticamente in background solo quando ci sono dati pendenti.
        // Cooldown rapido (15s) per modifiche locali da inviare, 120s per soli aggiornamenti remoti,
        // e backoff a 5 minuti in caso di errori ripetuti per evitare loop/consumo eccessivo.
        const now = Date.now();
        const activeSessionEmail = getSupabaseSessionEmail();
        if (autoSyncTimerRef.current !== null) {
          window.clearTimeout(autoSyncTimerRef.current);
          autoSyncTimerRef.current = null;
        }
        const hasPending = Boolean(s.hasPendingRemoteChanges || s.hasPendingLocalChanges);
        if (!hasPending) {
          autoSyncFailuresRef.current = 0;
        } else if (s.canAutoSync && activeSessionEmail) {
          const cooldownMs =
            autoSyncFailuresRef.current > 0
              ? 300_000
              : s.hasPendingLocalChanges
              ? 15_000
              : 120_000;
          const wait = Math.max(0, cooldownMs - (now - lastAutoSyncAtRef.current));
          if (wait || isSyncingRef.current) {
            autoSyncTimerRef.current = window.setTimeout(() => void fetchCloudStatus(true), Math.max(2000, wait));
          } else {
            lastAutoSyncAtRef.current = now;
            void handleManualSync(true);
          }
        }
      } finally {
        setIsCheckingCloudStatus(false);
        fetchCloudStatusInFlightRef.current = null;
      }
    })();
    fetchCloudStatusInFlightRef.current = run;
    return run;
  };

  const handleMouseEnter = () => {
    if (hoverTimeoutRef.current) {
      window.clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    setIsPopoverHovered(true);
    void fetchCloudStatus(false);
  };

  const handleMouseLeave = () => {
    hoverTimeoutRef.current = window.setTimeout(() => {
      setIsPopoverHovered(false);
    }, 250);
  };

  const handleManualSync = async (isAuto = false) => {
    if (isSyncingRef.current) return;
    if (!isAuto) autoSyncFailuresRef.current = 0;
    isSyncingRef.current = true;
    setIsSyncing(true);
    try {
      const res = await cloudSyncStatusService.executeFullSync();
      if (res.ddtResult.unresolvedGaps && res.ddtResult.unresolvedGaps.length > 0) {
        const text = res.ddtResult.unresolvedGaps
          .map((g) => `Anno ${g.year}: DDT mancanti [${g.missingNumbers.join(", ")}]`)
          .join(" | ");
        setGapWarning(text);
      } else {
        setGapWarning(null);
      }
      if (isAuto) {
        if (!res.success) {
          autoSyncFailuresRef.current += 1;
        } else {
          autoSyncFailuresRef.current = 0;
        }
      }
    } catch (error) {
      if (isAuto) autoSyncFailuresRef.current += 1;
      console.warn("[TopNavBar] Sincronizzazione cloud:", error);
    } finally {
      isSyncingRef.current = false;
      setIsSyncing(false);
    }
    await fetchCloudStatus(true);
  };

  useEffect(() => {
    void fetchCloudStatus(false);
    const onSyncStatusUpdated = () => void fetchCloudStatus(true);
    const onReconnectOrEdit = () => {
      autoSyncFailuresRef.current = 0;
      void fetchCloudStatus(true);
    };
    window.addEventListener("cloud-sync-status-updated", onSyncStatusUpdated);
    window.addEventListener("online", onReconnectOrEdit);
    const onSessionUpdated = () => {
      setShowCloudLogin(false);
      onReconnectOrEdit();
    };
    window.addEventListener(SUPABASE_SESSION_UPDATED, onSessionUpdated);
    return () => {
      window.removeEventListener("cloud-sync-status-updated", onSyncStatusUpdated);
      window.removeEventListener("online", onReconnectOrEdit);
      window.removeEventListener(SUPABASE_SESSION_UPDATED, onSessionUpdated);
      if (autoSyncTimerRef.current !== null) window.clearTimeout(autoSyncTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const checkCloudSchema = async () => {
      if (!isTauri()) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      try {
        const cfg = await invoke<{ config: { projectUrl: string; anonKey: string } | null }>(
          "load_supabase_config"
        ).catch(() => null);
        if (!active || !cfg?.config?.projectUrl || !cfg?.config?.anonKey) return;
        const { checkSupabaseSchemaInitialized } = await import("@/features/settings/data-import/supabaseSchemaSql");
        const result = await checkSupabaseSchemaInitialized(
          cfg.config.projectUrl,
          cfg.config.anonKey
        );
        if (!active) return;
        if (result.status === "missing_tables") {
          setMissingCloudTables(result.missingTables);
          setShowSchemaAlert(true);
        } else if (result.status === "ok") {
          setMissingCloudTables([]);
          setShowSchemaAlert(false);
        }
      } catch {
        // Ignora errori imprevisti di rete: avviso solo su assenza reale delle tabelle
      }
    };

    void checkCloudSchema();
    const onSchemaTrigger = () => void checkCloudSchema();
    window.addEventListener("supabase-config-updated", onSchemaTrigger);
    window.addEventListener(SUPABASE_SESSION_UPDATED, onSchemaTrigger);
    window.addEventListener("online", onSchemaTrigger);
    return () => {
      active = false;
      window.removeEventListener("supabase-config-updated", onSchemaTrigger);
      window.removeEventListener(SUPABASE_SESSION_UPDATED, onSchemaTrigger);
      window.removeEventListener("online", onSchemaTrigger);
    };
  }, []);

  useEffect(() => {
    const onGapDetected = (e: Event) => {
      const customEvent = e as CustomEvent<{ unresolvedGaps: { year: number; missingNumbers: number[] }[] }>;
      const gaps = customEvent.detail?.unresolvedGaps;
      if (gaps && gaps.length > 0) {
        const text = gaps
          .map((g) => `Anno ${g.year}: DDT mancanti [${g.missingNumbers.join(", ")}]`)
          .join(" | ");
        setGapWarning(text);
      }
    };
    window.addEventListener("ddt-numbering-gap-detected", onGapDetected);
    return () => window.removeEventListener("ddt-numbering-gap-detected", onGapDetected);
  }, []);

  useEffect(() => {
    const onDdtUpdated = () => {
      const stored = localStorage.getItem("last_supabase_sync_timestamp");
      if (stored) {
        const d = new Date(stored);
        if (!isNaN(d.getTime())) {
          setLastSyncTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
        }
      }
    };
    window.addEventListener("ddt-data-updated", onDdtUpdated);
    return () => window.removeEventListener("ddt-data-updated", onDdtUpdated);
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const modules = ALL_TOPBAR_NAV_MODULES;

  const topbarScrollRef = useRef<HTMLDivElement>(null);

  const scrollTopbar = (direction: "left" | "right") => {
    if (topbarScrollRef.current) {
      topbarScrollRef.current.scrollBy({
        left: direction === "left" ? -220 : 220,
        behavior: "smooth",
      });
    }
  };

  const userOrder =
    currentUser?.topbar_order && currentUser.topbar_order.length > 0
      ? currentUser.topbar_order
      : DEFAULT_TOPBAR_ORDER;

  // Garantisce che per qualsiasi utente abilitato a ddt-studio, il pulsante appaia sempre ben visibile subito dopo dashboard
  const effectiveOrder = useMemo(() => {
    const list = [...userOrder];
    const ddtIdx = list.indexOf("ddt-studio");
    if (ddtIdx > 2) {
      list.splice(ddtIdx, 1);
      const dashIdx = list.indexOf("dashboard");
      list.splice(dashIdx !== -1 ? dashIdx + 1 : 1, 0, "ddt-studio");
    } else if (ddtIdx === -1) {
      const dashIdx = list.indexOf("dashboard");
      list.splice(dashIdx !== -1 ? dashIdx + 1 : 1, 0, "ddt-studio");
    }
    if (!list.includes("ddt-archive")) {
      const articlesIdx = list.indexOf("ddt-articles");
      if (articlesIdx !== -1) {
        list.splice(articlesIdx + 1, 0, "ddt-archive");
      } else {
        const clientListsIdx = list.indexOf("client-lists");
        if (clientListsIdx !== -1) {
          list.splice(clientListsIdx, 0, "ddt-archive");
        } else {
          list.push("ddt-archive");
        }
      }
    }
    // Posiziona "Ordini" (client-orders) subito dopo "Archivio DDT"
    const existingClientOrdersIdx = list.indexOf("client-orders");
    if (existingClientOrdersIdx !== -1) {
      list.splice(existingClientOrdersIdx, 1);
    }
    const archiveIdx = list.indexOf("ddt-archive");
    if (archiveIdx !== -1) {
      list.splice(archiveIdx + 1, 0, "client-orders");
    } else {
      list.push("client-orders");
    }
    return list;
  }, [userOrder]);

  const TOPBAR_DROPDOWN_IDS = new Set(["notes", "supplier-price-lists", "clients", "attendance"]);

  const sortByEffectiveOrder = (a: NavModule, b: NavModule) => {
    const idxA = effectiveOrder.indexOf(a.id);
    const idxB = effectiveOrder.indexOf(b.id);
    const posA = idxA === -1 ? 999 : idxA;
    const posB = idxB === -1 ? 999 : idxB;
    return posA - posB;
  };

  const visibleModules = [...modules]
    .filter((mod) => !TOPBAR_DROPDOWN_IDS.has(mod.id) && isPageAllowedForUser(currentUser, mod.id))
    .sort(sortByEffectiveOrder);

  const dropdownModules = [...modules]
    .filter((mod) => TOPBAR_DROPDOWN_IDS.has(mod.id) && isPageAllowedForUser(currentUser, mod.id))
    .sort(sortByEffectiveOrder);

  const autoOrderIsRunning = useAutoOutlookIndicatorStore((s) => s.isRunning);
  const autoOrderProgress = useAutoOutlookIndicatorStore((s) => s.progress);
  const autoOrderFinishedUnseen = useAutoOutlookIndicatorStore((s) => s.finishedUnseen);
  const autoOrderPendingCount = useAutoOutlookIndicatorStore((s) => s.pendingCount);

  const activateModule = (mod: NavModule) => {
    if (mod.id === "client-orders") {
      useAutoOutlookIndicatorStore.getState().markSeen();
    }
    const matchingWindows = windows.filter(
      (w) => w.componentId === mod.componentId || w.id === mod.id
    );
    const isOpen = matchingWindows.length > 0;
    const activeMatch = matchingWindows.find((w) => w.id === activeWindowId);
    const isActive = Boolean(activeMatch);

    if (mod.id === "dashboard") {
      handleDashboardClick();
    }
    if (isActive && matchingWindows.length > 1) {
      const idx = matchingWindows.findIndex((w) => w.id === activeMatch?.id);
      const nextWin = matchingWindows[(idx + 1) % matchingWindows.length];
      focusWindow(nextWin.id);
      return;
    }
    if (isOpen && !matchingWindows.some((w) => w.id === mod.id)) {
      focusWindow(matchingWindows[matchingWindows.length - 1].id);
      return;
    }
    openWindow({
      id: mod.id,
      title: mod.title,
      componentId: mod.componentId,
    });
  };

  const handleDragStart = (e: React.DragEvent, id: string) => {
    setDraggedModuleId(id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
  };

  const handleDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverModuleId !== id) {
      setDragOverModuleId(id);
    }
  };

  const handleDrop = async (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    const sourceId = draggedModuleId || e.dataTransfer.getData("text/plain");
    setDraggedModuleId(null);
    setDragOverModuleId(null);

    if (!sourceId || sourceId === targetId) return;

    const visibleIds = visibleModules.map((m) => m.id);
    const fromIdx = visibleIds.indexOf(sourceId);
    const toIdx = visibleIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const newVisibleIds = [...visibleIds];
    const [moved] = newVisibleIds.splice(fromIdx, 1);
    newVisibleIds.splice(toIdx, 0, moved);

    // Mantieni eventuali moduli non visibili nell'ordine generale
    const fullOrder = [...newVisibleIds];
    for (const id of userOrder) {
      if (!fullOrder.includes(id)) {
        fullOrder.push(id);
      }
    }
    for (const m of modules) {
      if (!fullOrder.includes(m.id)) {
        fullOrder.push(m.id);
      }
    }

    await updateCurrentUserTopbarOrder(fullOrder);
  };

  return (
    <header className="h-11 bg-[var(--card)] border-b border-[var(--border)] px-1.5 flex items-center justify-between select-none text-[var(--foreground)] transition-colors gap-1.5">
      {/* Freccia Scorrimento Sinistra */}
      <button
        type="button"
        onClick={() => scrollTopbar("left")}
        className="h-7 w-5 flex items-center justify-center rounded text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors shrink-0 cursor-pointer"
        title="Scorri barra verso sinistra"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      {/* Lista Moduli Navigazione Primaria (con scrollbar e supporto rotellina del mouse) */}
      <div
        ref={topbarScrollRef}
        onWheel={(e) => {
          if (e.deltaY !== 0) {
            e.currentTarget.scrollLeft += e.deltaY;
          }
        }}
        className="flex-1 min-w-0 flex items-center space-x-1 overflow-x-auto no-scrollbar py-1"
      >
          {(() => {
            const tetrisWin = windows.find((w) => w.componentId === "tetris-nes" || w.id === "tetris-nes");
            const isTetrisFocused = Boolean(tetrisWin && tetrisWin.id === activeWindowId && !tetrisWin.isMinimized);
            return (
              <button
                type="button"
                onClick={() => {
                  if (tetrisWin) {
                    focusWindow(tetrisWin.id);
                  } else {
                    openWindow({
                      id: "tetris-nes",
                      title: "\u00A0",
                      componentId: "tetris-nes",
                      isMaximized: true,
                    });
                  }
                }}
                title={isTetrisPaused ? "In pausa" : ""}
                className={cn(
                  "h-7 px-2 rounded-md flex items-center gap-1.5 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-all mr-0.5",
                  isTetrisFocused
                    ? "bg-slate-800 text-white border-slate-500 shadow-sm"
                    : isTetrisPaused
                    ? "bg-amber-500/15 text-amber-200 border-amber-500/50 animate-pulse"
                    : "bg-transparent text-slate-200 border-transparent hover:bg-[var(--background)] hover:border-slate-700"
                )}
              >
                <SnesIcon className="w-4 h-4 shrink-0" />
              </button>
            );
          })()}
          {visibleModules.map((mod) => {
            const matchingWindows = windows.filter(
              (w) => w.componentId === mod.componentId || w.id === mod.id
            );
            const isOpen = matchingWindows.length > 0;
            const activeMatch = matchingWindows.find((w) => w.id === activeWindowId);
            const isActive = Boolean(activeMatch);
            const allMinimized = isOpen && matchingWindows.every((w) => w.isMinimized);
            const accent = mod.accentColor ?? "var(--primary)";
            const isDragging = draggedModuleId === mod.id;
            const isOver = dragOverModuleId === mod.id;
            const isAutoOrdersHighlight =
              mod.id === "client-orders" && (autoOrderIsRunning || autoOrderFinishedUnseen);
            const autoFillPct = autoOrderIsRunning
              ? Math.max(4, Math.min(100, autoOrderProgress))
              : autoOrderFinishedUnseen
              ? 100
              : 0;

            return (
              <div
                key={mod.id}
                role="button"
                tabIndex={0}
                draggable
                onDragStart={(e) => handleDragStart(e, mod.id)}
                onDragOver={(e) => handleDragOver(e, mod.id)}
                onDragLeave={() => setDragOverModuleId(null)}
                onDrop={(e) => void handleDrop(e, mod.id)}
                onDragEnd={() => {
                  setDraggedModuleId(null);
                  setDragOverModuleId(null);
                }}
                onClick={() => activateModule(mod)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    activateModule(mod);
                  }
                }}
                title={`${mod.title}${isOpen ? " (Aperto)" : ""}${
                  mod.id === "client-orders" && autoOrderIsRunning
                    ? ` · Auto Outlook ${autoOrderProgress}%`
                    : mod.id === "client-orders" && autoOrderFinishedUnseen
                    ? ` · Auto Outlook completato${
                        autoOrderPendingCount > 0 ? ` (${autoOrderPendingCount} da confermare)` : ""
                      }`
                    : ""
                } · Trascina per riordinare`}
                style={
                  isAutoOrdersHighlight
                    ? { borderColor: "rgba(16, 185, 129, 0.55)" }
                    : isActive
                    ? { borderColor: accent }
                    : undefined
                }
                className={cn(
                  "group relative h-7 px-2 rounded-md flex items-center space-x-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 select-none cursor-pointer border overflow-hidden",
                  isActive
                    ? "bg-[var(--background)] text-[var(--foreground)] shadow-sm font-semibold"
                    : isOpen
                    ? "bg-[var(--background)]/40 text-[var(--foreground)] border-transparent hover:bg-[var(--background)]"
                    : "bg-transparent text-[var(--muted-foreground)] border-transparent hover:bg-[var(--background)] hover:text-[var(--foreground)]",
                  isAutoOrdersHighlight && "text-emerald-100",
                  isDragging && "opacity-40 border-dashed border-[var(--primary)]",
                  isOver && "border-l-2 border-l-[var(--primary)] bg-[var(--primary)]/10 scale-105"
                )}
              >
                {isAutoOrdersHighlight && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none absolute inset-y-0 left-0 transition-all duration-500 ease-out",
                      autoOrderIsRunning
                        ? "bg-emerald-500/25"
                        : "bg-emerald-500/30"
                    )}
                    style={{ width: `${autoFillPct}%` }}
                  />
                )}
                <span className="relative z-10 flex items-center space-x-1.5">
                  {mod.icon}
                  <span>{mod.title}</span>
                </span>
                {matchingWindows.length > 1 && (
                  <span className="px-1 rounded text-[10px] font-bold bg-[var(--primary)]/20 text-[var(--primary)]">
                    {matchingWindows.length}
                  </span>
                )}
                {isOpen && (
                  <span
                    className={cn(
                      "absolute bottom-0 left-2 right-2 h-0.5 rounded-full transition-opacity",
                      isActive ? "opacity-100" : allMinimized ? "opacity-35" : "opacity-75"
                    )}
                    style={{ backgroundColor: accent }}
                  />
                )}
              </div>
            );
          })}
        </div>

      {/* Freccia Scorrimento Destra */}
      <button
        type="button"
        onClick={() => scrollTopbar("right")}
        className="h-7 w-5 flex items-center justify-center rounded text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors shrink-0 cursor-pointer"
        title="Scorri barra verso destra"
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>

      {/* Menu a tendina per Note, Listini Fornitori e Clienti */}
      {dropdownModules.length > 0 && (() => {
        const hasActiveDropdownMod = dropdownModules.some((mod) =>
          windows.some((w) => (w.componentId === mod.componentId || w.id === mod.id) && w.id === activeWindowId)
        );
        const hasOpenDropdownMod = dropdownModules.some((mod) =>
          windows.some((w) => w.componentId === mod.componentId || w.id === mod.id)
        );
        return (
          <div className="relative shrink-0" ref={extraMenuRef}>
            <button
              type="button"
              onClick={() => setIsExtraMenuOpen((p) => !p)}
              className={cn(
                "h-7 px-2 rounded-md flex items-center space-x-1 text-xs font-medium border transition-colors cursor-pointer",
                hasActiveDropdownMod
                  ? "bg-[var(--background)] text-[var(--foreground)] border-[var(--primary)] font-semibold shadow-sm"
                  : hasOpenDropdownMod
                  ? "bg-[var(--background)]/50 text-[var(--foreground)] border-[var(--border)]"
                  : "bg-transparent text-[var(--muted-foreground)] border-transparent hover:bg-[var(--background)] hover:text-[var(--foreground)]"
              )}
              title="Note, Listini Fornitori, Clienti e Presenze"
            >
              <FolderKanban className="w-3.5 h-3.5 text-sky-400" />
              <span>Altro</span>
              <ChevronDown className={cn("w-3 h-3 transition-transform", isExtraMenuOpen && "rotate-180")} />
            </button>

            {isExtraMenuOpen && (
              <div className="absolute right-0 top-full mt-1 w-48 rounded-lg border border-[var(--border)] bg-[var(--card)] py-1 shadow-xl z-[120]">
                {dropdownModules.map((mod) => {
                  const isOpen = windows.some((w) => w.componentId === mod.componentId || w.id === mod.id);
                  const isActive = windows.some(
                    (w) => (w.componentId === mod.componentId || w.id === mod.id) && w.id === activeWindowId
                  );
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => {
                        setIsExtraMenuOpen(false);
                        activateModule(mod);
                      }}
                      className={cn(
                        "w-full px-3 py-1.5 text-left text-xs flex items-center justify-between transition-colors cursor-pointer",
                        isActive
                          ? "bg-[var(--primary)]/15 text-[var(--foreground)] font-semibold"
                          : "text-[var(--foreground)] hover:bg-[var(--background)]"
                      )}
                    >
                      <span className="flex items-center space-x-2">
                        {mod.icon}
                        <span>{mod.title}</span>
                      </span>
                      {isOpen && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: mod.accentColor ?? "var(--primary)" }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Sezione Destra: Strumenti Desktop Finestre + Impostazioni */}
      <div className="flex items-center space-x-2 pl-2 shrink-0">
        {/* Strumenti Rapidi Disposizione Finestre Desktop */}
        <div className="hidden lg:flex items-center space-x-1 border-r border-[var(--border)] pr-2">
          <button
            type="button"
            onClick={cascadeWindows}
            className="p-1 rounded text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-colors cursor-default"
            title="Disponi a cascata"
          >
            <Layers className="w-3.5 h-3.5" />
          </button>

          {/* Tasto Mostra Desktop / Ripristina finestre (in stile pulsante angolo di Windows - punto 4) */}
          <button
            type="button"
            onClick={toggleShowDesktop}
            className={cn(
              "p-1 rounded transition-colors cursor-default",
              areAllWindowsMinimized()
                ? "bg-blue-600/30 text-[var(--primary)] border border-blue-500/40"
                : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)]"
            )}
            title={
              areAllWindowsMinimized()
                ? "Ripristina finestre aperte"
                : "Mostra Desktop (Minimizza tutte le finestre)"
            }
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Orologio tra divisore | e versione */}
        <div
          className="hidden sm:flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--background)]/70 border border-[var(--border)]/80 text-[11px] font-mono font-semibold text-[var(--foreground)] select-none"
          title={new Date().toLocaleDateString("it-IT", {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
        >
          <Clock className="w-3 h-3 text-sky-400" />
          <span>{currentClockTime}</span>
        </div>

        {/* Versione del programma e Popover Aggiornamento su Hover */}
        <div
          className="relative flex items-center"
          onMouseEnter={handleUpdateMouseEnter}
          onMouseLeave={handleUpdateMouseLeave}
        >
          {currentVersion && (
            updaterStatus === "ready" ? (
              <button
                type="button"
                onClick={() => setIsUpdatePopoverOpen((prev) => !prev)}
                className="px-2 py-0.5 rounded-md font-mono font-bold text-[11px] bg-sky-500/20 border border-sky-400 text-sky-200 shadow-[0_0_10px_rgba(56,189,248,0.35)] hover:bg-sky-500/30 transition-all cursor-pointer select-none"
                title={`Versione ${currentVersion} - Nuova versione pronta per l'installazione (passa sopra con il mouse per dettagli)`}
              >
                {currentVersion}
              </button>
            ) : updaterStatus === "downloading" ? (
              <span
                className="px-2 py-0.5 rounded-md font-mono text-[11px] text-sky-300 bg-sky-950/40 border border-sky-800/60 select-none flex items-center gap-1.5"
                title={`Scaricamento aggiornamento v${updaterNewVersion || "..."} in background: ${updaterDownloadProgress}%`}
              >
                <span>{currentVersion}</span>
                <span className="text-[10px] text-sky-400/80 font-sans">({updaterDownloadProgress}%)</span>
              </span>
            ) : (
              <span
                className="text-[11px] font-mono font-medium text-[var(--muted-foreground)] opacity-70 px-1 py-0.5 select-none"
                title={`Versione installata: ${currentVersion}`}
              >
                {currentVersion}
              </span>
            )
          )}

          {/* Popover su Hover quando l'aggiornamento è pronto */}
          {updaterStatus === "ready" && isUpdatePopoverOpen && (
            <div
              className="absolute right-0 top-full mt-2 z-50 w-84 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-2xl text-[var(--foreground)] animate-in fade-in zoom-in-95 duration-150 backdrop-blur-md"
            >
              <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[var(--border)]/60">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-300 shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-white">Nuova Versione Disponibile</h4>
                    <span className="text-[10px] text-sky-300 font-mono font-semibold">
                      Pronta per l'installazione
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsUpdatePopoverOpen(false)}
                  className="text-[var(--muted-foreground)] hover:text-white p-0.5 rounded cursor-pointer transition-colors"
                  title="Chiudi avviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Informazioni sulle versioni e data rilascio */}
              <div className="py-3 space-y-2.5">
                <div className="p-2.5 rounded-lg bg-[var(--background)]/80 border border-[var(--border)] flex items-center justify-between font-mono text-xs">
                  <div>
                    <span className="text-[9.5px] uppercase text-[var(--muted-foreground)] block font-sans">Attuale</span>
                    <span className="font-semibold text-zinc-300">v{currentVersion}</span>
                  </div>
                  <div className="text-sky-400 px-1 font-sans">→</div>
                  <div>
                    <span className="text-[9.5px] uppercase text-sky-400 block font-bold font-sans">Nuova versione</span>
                    <span className="font-extrabold text-sky-200">v{updaterNewVersion || "..."}</span>
                  </div>
                  {updaterReleaseDate && (
                    <div className="text-right pl-2 border-l border-[var(--border)]/60 font-sans">
                      <span className="text-[9.5px] uppercase text-[var(--muted-foreground)] block">Rilasciata</span>
                      <span className="text-[11px] text-zinc-300 font-medium">
                        {new Date(updaterReleaseDate).toLocaleDateString("it-IT")}
                      </span>
                    </div>
                  )}
                </div>

                <div className="p-2.5 rounded-lg bg-sky-950/30 border border-sky-800/40 text-[11px] text-sky-200/90 leading-relaxed">
                  💡 È disponibile la versione <strong>v{updaterNewVersion}</strong>{updaterReleaseDate ? ` del ${new Date(updaterReleaseDate).toLocaleDateString("it-IT")}` : ""}. Il pacchetto è già pronto.
                  <span className="block mt-1 font-medium text-amber-200/90">
                    Non verrà installato automaticamente: puoi scegliere tu se e quando aggiornare.
                  </span>
                </div>

                {updaterReleaseNotes && (
                  <div className="p-2 rounded-lg bg-zinc-950/40 border border-[var(--border)]/60 text-[11px] text-zinc-300 max-h-24 overflow-y-auto font-sans leading-relaxed">
                    <span className="text-[9.5px] uppercase font-bold text-[var(--muted-foreground)] block mb-0.5">
                      Note di rilascio:
                    </span>
                    <div className="whitespace-pre-wrap">{updaterReleaseNotes}</div>
                  </div>
                )}
              </div>

              <div className="pt-2.5 border-t border-[var(--border)]/60 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsUpdatePopoverOpen(false)}
                  className="px-2.5 py-1.5 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--background)] transition-colors cursor-pointer"
                >
                  Più tardi
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsUpdatePopoverOpen(false);
                    void restartApp();
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-bold bg-sky-600 hover:bg-sky-500 text-white shadow-md transition-all cursor-pointer active:scale-95"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Installa e Riavvia Ora</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Indicatore e Pulsante Cloud Sync Supabase con Hover Popover */}
        <div
          className="relative flex items-center"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <button
            type="button"
            onClick={sessionEmail ? undefined : () => setShowCloudLogin((open) => !open)}
            aria-expanded={sessionEmail ? undefined : showCloudLogin}
            disabled={isSyncing}
            className={cn(
              "flex items-center space-x-1.5 py-1 rounded-md text-[11px] font-semibold border transition-all",
              sessionEmail ? "px-2 cursor-default" : "px-2.5 cursor-pointer",
              isSyncing
                ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                : gapWarning || cloudStatus?.error
                ? "bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25"
                : cloudStatus?.hasPendingRemoteChanges || cloudStatus?.hasPendingLocalChanges
                ? "bg-amber-500/20 border-amber-500/50 text-amber-300 hover:bg-amber-500/30"
                : lastSyncTime || sessionEmail
                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25"
                : "bg-[var(--background)] border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            )}
            title={
              !sessionEmail
                ? "Accedi al Cloud Supabase"
                : isSyncing
                ? "Sync in corso..."
                : gapWarning || cloudStatus?.error
                ? "Cloud: verifica incompleta / attenzione"
                : cloudStatus?.hasPendingRemoteChanges
                ? "Cloud: Nuovi dati!"
                : cloudStatus?.hasPendingLocalChanges
                ? "Cloud: Dati da inviare"
                : `Cloud allineato (${currentClockTime})`
            }
          >
            {isSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            ) : gapWarning || cloudStatus?.error ? (
              <Cloud className="w-3.5 h-3.5 text-rose-400" />
            ) : cloudStatus?.hasPendingRemoteChanges || cloudStatus?.hasPendingLocalChanges ? (
              <Cloud className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Cloud className="w-3.5 h-3.5 text-emerald-400" />
            )}
            {!sessionEmail && <span>Accedi al Cloud</span>}
          </button>

          {/* Hover Popover: Dettaglio ultimo scaricamento locale vs effettivo aggiornamento Supabase */}
          {showCloudLogin && !sessionEmail && (
            <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 shadow-lg">
              <SupabaseStationLogin />
            </div>
          )}
          {sessionEmail && isPopoverHovered && (
            <CloudSyncHoverPopover
              status={cloudStatus}
              isLoading={isCheckingCloudStatus}
              isSyncing={isSyncing}
              currentTimeLabel={currentClockTime}
              onRefreshStatus={() => void fetchCloudStatus(true)}
              onExecuteSync={() => void handleManualSync()}
            />
          )}

          {/* Badge & Popup Assenza Tabelle Database Online su Supabase */}
          {missingCloudTables.length > 0 && (
            <div className="relative flex items-center mr-1.5">
              <button
                type="button"
                onClick={() => setShowSchemaAlert((prev) => !prev)}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-rose-500/20 border border-rose-500/50 text-rose-300 hover:bg-rose-500/30 transition-colors text-[11px] font-bold cursor-pointer animate-pulse"
                title="Tabelle database mancanti su Supabase: clicca per istruzioni"
              >
                <Database className="w-3.5 h-3.5 text-rose-400" />
                <span>DB Cloud assente</span>
              </button>

              {showSchemaAlert && (
                <div className="absolute right-0 top-9 z-50 w-96 p-3.5 bg-slate-900 border border-rose-500/60 shadow-2xl rounded-lg text-slate-100 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-rose-500/30 mb-2">
                    <span className="font-bold text-rose-400 flex items-center gap-1.5">
                      <Database className="w-4 h-4 text-rose-400" />
                      Database online non inizializzato
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSchemaAlert(false)}
                      className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                  <p className="text-slate-200 leading-relaxed mb-2">
                    Il programma è collegato a Supabase, ma le tabelle necessarie non esistono su questo Cloud (
                    <span className="font-mono text-rose-300">{missingCloudTables.join(", ")}</span>).
                  </p>
                  <p className="text-[11px] text-slate-300 leading-relaxed mb-3">
                    L&apos;amministratore deve accedere a <strong>Impostazioni → Cloud &amp; Database</strong>, cliccare su{" "}
                    <strong>Copia SQL</strong> ed eseguire lo script nel SQL Editor di Supabase.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    {isPageAllowedForUser(currentUser, "settings") && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowSchemaAlert(false);
                          openWindow({
                            id: "settings",
                            title: "Impostazioni",
                            componentId: "settings",
                          });
                          setTimeout(() => {
                            window.dispatchEvent(
                              new CustomEvent("open-settings-tab", { detail: "database" })
                            );
                          }, 50);
                        }}
                        className="px-2.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold text-[11px] transition-colors cursor-pointer"
                      >
                        Apri Impostazioni (Copia SQL)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowSchemaAlert(false)}
                      className="px-2.5 py-1.5 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] transition-colors cursor-pointer"
                    >
                      Chiudi
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Badge Avviso Buchi Numerazione DDT se rilevati */}
          {gapWarning && (
            <button
              type="button"
              onClick={() => setShowGapAlert((prev) => !prev)}
              className="ml-1.5 p-1 rounded-md bg-rose-500/20 border border-rose-500/40 text-rose-300 hover:bg-rose-500/30 transition-colors flex items-center gap-1 text-[11px] font-bold cursor-pointer"
              title="Attenzione: rilevati buchi nella numerazione sequenziale dei DDT!"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              <span>Buchi DDT</span>
            </button>
          )}

          {/* Popover Dettaglio Buchi */}
          {showGapAlert && gapWarning && (
            <div className="absolute right-0 top-9 z-50 w-80 p-3 bg-slate-900 border border-rose-500/60 shadow-2xl rounded-lg text-slate-100 text-xs">
              <div className="flex items-center justify-between pb-1.5 border-b border-rose-500/30 mb-2">
                <span className="font-bold text-rose-400 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                  Salto di Numerazione DDT
                </span>
                <button
                  type="button"
                  onClick={() => setShowGapAlert(false)}
                  className="text-slate-400 hover:text-white text-xs font-bold"
                >
                  ✕
                </button>
              </div>
              <p className="text-slate-300 mb-2">
                I seguenti numeri DDT non risultano registrati né in locale né sul cloud:
              </p>
              <div className="p-2 bg-slate-950/80 rounded border border-rose-500/30 font-mono text-[11px] text-rose-300 break-words mb-2">
                {gapWarning}
              </div>
              <p className="text-[11px] text-slate-400 italic">
                Verifica che i DDT non siano rimasti salvati solo in bozza o offline.
              </p>
            </div>
          )}
        </div>

        {/* Indicatore e Selettore Rapido Utente / Postazione PC */}
        <div className="flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-[var(--background)] border border-[var(--border)] text-xs">
          <User className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
          <select
            value={currentUser?.id || ""}
            onChange={(e) => void requestSwitchUser(e.target.value)}
            className="bg-transparent text-xs font-semibold text-[var(--foreground)] outline-none cursor-pointer border-none p-0 pr-1 max-w-[130px] truncate"
            title="Postazione / Utente attivo su questo computer"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id} className="bg-[var(--card)] text-[var(--foreground)]">
                {u.name}
              </option>
            ))}
          </select>
        </div>

        {/* Pulsante Impostazioni (visibile solo se l'utente ha il permesso) */}
        {isPageAllowedForUser(currentUser, "settings") && (
          <button
            type="button"
            title="Impostazioni"
            onClick={() =>
              openWindow({
                id: "settings",
                title: "Impostazioni",
                componentId: "settings",
              })
            }
            className={cn(
              "h-7 w-7 rounded-md flex items-center justify-center transition-colors cursor-pointer",
              activeWindowId === "settings"
                ? "bg-[var(--background)] text-[var(--foreground)] border border-[var(--primary)] shadow-sm font-semibold"
                : "text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
            )}
          >
            <SettingsIcon className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
          </button>
        )}
      </div>
    </header>
  );
};
