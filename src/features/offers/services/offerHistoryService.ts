import { invoke } from "@tauri-apps/api/core";
import { supabaseFetch } from "@/shared/services/supabaseSession";
import { isSupabaseMissingTableResponse } from "@/features/settings/data-import/supabaseSchemaSql";

export type OfferLogAction = "INSERT" | "UPDATE" | "DELETE";

export interface OfferFieldChange {
  old?: unknown;
  new?: unknown;
}

export interface OfferHistoryEntry {
  id: number;
  offer_id: number | null;
  local_id: string | null;
  requester: string;
  action: OfferLogAction;
  changed_by: string;
  changed_at: string;
  changes: Record<string, OfferFieldChange>;
}

export interface OfferHistoryResult {
  entries: OfferHistoryEntry[];
  tableMissing?: boolean;
  error?: string;
}

interface ConfigStatus {
  config: { projectUrl: string; anonKey: string } | null;
  isValid: boolean;
}

async function getSupabaseCredentials(): Promise<{ projectUrl: string; anonKey: string } | null> {
  try {
    const res = await invoke<ConfigStatus>("load_supabase_config").catch(() => null);
    if (res?.config?.projectUrl && res?.config?.anonKey) {
      return {
        projectUrl: res.config.projectUrl.replace(/\/$/, ""),
        anonKey: res.config.anonKey,
      };
    }
  } catch (err) {
    console.warn("[OfferHistory] Impossibile recuperare configurazione Supabase:", err);
  }
  return null;
}

function normalizeEntry(raw: Record<string, unknown>): OfferHistoryEntry {
  const rawChanges = raw.changes;
  const changes =
    rawChanges && typeof rawChanges === "object" && !Array.isArray(rawChanges)
      ? (rawChanges as Record<string, OfferFieldChange>)
      : {};
  const action = raw.action === "INSERT" || raw.action === "DELETE" ? raw.action : "UPDATE";

  return {
    id: Number(raw.id) || 0,
    offer_id: raw.offer_id != null ? Number(raw.offer_id) : null,
    local_id: typeof raw.local_id === "string" ? raw.local_id : null,
    requester: typeof raw.requester === "string" ? raw.requester : "",
    action,
    changed_by: typeof raw.changed_by === "string" && raw.changed_by.trim() ? raw.changed_by : "Operatore",
    changed_at: typeof raw.changed_at === "string" ? raw.changed_at : "",
    changes,
  };
}

async function queryOfferteLog(
  configureUrl: (url: URL) => void,
): Promise<OfferHistoryResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { entries: [], error: "Sei offline: lo storico modifiche è consultabile solo con connessione attiva." };
  }

  const creds = await getSupabaseCredentials();
  if (!creds) {
    return { entries: [], error: "Configurazione Supabase non trovata." };
  }

  const url = new URL("/rest/v1/offerte_log", creds.projectUrl);
  url.searchParams.set("select", "id,offer_id,local_id,requester,action,changed_by,changed_at,changes");
  url.searchParams.set("order", "changed_at.desc,id.desc");
  configureUrl(url);

  try {
    const response = await supabaseFetch(url, {
      method: "GET",
      headers: {
        apikey: creds.anonKey,
      },
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      if (isSupabaseMissingTableResponse(response.status, text)) {
        return {
          entries: [],
          tableMissing: true,
          error: "La tabella offerte_log non è ancora stata creata su Supabase.",
        };
      }
      return {
        entries: [],
        error: `Errore lettura storico Supabase (${response.status}): ${text || response.statusText}`,
      };
    }

    const rows = (await response.json().catch(() => [])) as Record<string, unknown>[];
    return {
      entries: Array.isArray(rows) ? rows.map(normalizeEntry) : [],
    };
  } catch (err) {
    return {
      entries: [],
      error: err instanceof Error ? err.message : "Errore di rete durante la lettura dello storico.",
    };
  }
}

/**
 * Legge da Supabase lo storico modifiche di una singola offerta (per offer_id e/o local_id).
 */
export async function fetchOfferHistory(params: {
  offerId?: number | null;
  localId?: string | null;
  limit?: number;
}): Promise<OfferHistoryResult> {
  const { offerId, localId, limit = 100 } = params;
  const hasOfferId = typeof offerId === "number" && Number.isSafeInteger(offerId) && offerId > 0;
  const hasLocalId = typeof localId === "string" && localId.trim().length > 0;

  if (!hasOfferId && !hasLocalId) {
    return { entries: [] };
  }

  return queryOfferteLog((url) => {
    url.searchParams.set("limit", String(limit));
    if (hasOfferId && hasLocalId) {
      url.searchParams.set("or", `(offer_id.eq.${offerId},local_id.eq.${JSON.stringify(localId)})`);
    } else if (hasOfferId) {
      url.searchParams.set("offer_id", `eq.${offerId}`);
    } else if (hasLocalId) {
      url.searchParams.set("local_id", `eq.${localId}`);
    }
  });
}

/**
 * Legge da Supabase le ultime modifiche su tutte le offerte.
 */
export async function fetchGlobalOfferHistory(limit = 120): Promise<OfferHistoryResult> {
  return queryOfferteLog((url) => {
    url.searchParams.set("limit", String(limit));
  });
}
