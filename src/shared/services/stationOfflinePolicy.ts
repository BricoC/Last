const OFFLINE_DDT_STORAGE_KEY = "last_station_can_issue_offline_ddt";

/**
 * Indica se questa postazione è autorizzata a emettere nuovi numeri DDT offline.
 * Regola operativa: solo la postazione "Banco" può staccare numeri DDT definitivi offline;
 * tutte le altre postazioni (es. Alex, Alex Casa) possono consultare ma non creare nuovi numeri offline.
 */
export function canIssueOfflineDdt(): boolean {
  if (typeof window === "undefined" || !window.localStorage) {
    return true;
  }
  const raw = window.localStorage.getItem(OFFLINE_DDT_STORAGE_KEY);
  // Se non ancora configurato esplicitamente, default false per sicurezza multi-PC
  return raw === "true";
}

export function setCanIssueOfflineDdt(enabled: boolean): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  window.localStorage.setItem(OFFLINE_DDT_STORAGE_KEY, enabled ? "true" : "false");
}

export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}
