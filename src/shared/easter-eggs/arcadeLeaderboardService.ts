import { invoke } from "@tauri-apps/api/core";
import { supabaseFetch } from "@/shared/services/supabaseSession";

export interface ArcadeScoreEntry {
  id: string;
  game_id: string;
  player_name: string;
  score: number;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface ArcadeLeaderboardResult {
  entries: ArcadeScoreEntry[];
  source: "supabase" | "local";
  warning?: string;
}

export interface SubmitArcadeScorePayload {
  gameId: string;
  playerName: string;
  score: number;
  metadata?: Record<string, unknown>;
}

export interface SubmitArcadeScoreResult {
  savedTo: "supabase" | "local";
  entry: ArcadeScoreEntry;
  warning?: string;
}

interface SupabaseConfigStatus {
  config: { projectUrl: string; anonKey: string } | null;
  isValid: boolean;
}

const MAX_PLAYER_NAME_LEN = 10;

function getLocalStorageKey(gameId: string): string {
  return `last_arcade_scores_${gameId}`;
}

function readLocalScores(gameId: string, limit: number): ArcadeScoreEntry[] {
  try {
    const raw = localStorage.getItem(getLocalStorageKey(gameId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as ArcadeScoreEntry[])
      .filter((e) => e && typeof e.player_name === "string" && Number.isFinite(Number(e.score)))
      .sort((a, b) => Number(b.score) - Number(a.score) || a.created_at.localeCompare(b.created_at))
      .slice(0, limit);
  } catch {
    return [];
  }
}

function saveLocalScore(entry: ArcadeScoreEntry): void {
  try {
    const current = readLocalScores(entry.game_id, 50);
    const next = [...current, entry]
      .sort((a, b) => Number(b.score) - Number(a.score) || a.created_at.localeCompare(b.created_at))
      .slice(0, 50);
    localStorage.setItem(getLocalStorageKey(entry.game_id), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

async function getSupabaseCreds(): Promise<{ projectUrl: string; anonKey: string } | null> {
  try {
    const res = await invoke<SupabaseConfigStatus>("load_supabase_config").catch(() => null);
    if (res?.config?.projectUrl && res?.config?.anonKey) {
      return {
        projectUrl: res.config.projectUrl.replace(/\/+$/, ""),
        anonKey: res.config.anonKey,
      };
    }
  } catch {
    // Running outside Tauri or offline
  }
  return null;
}

export function sanitizeArcadePlayerName(raw: string): string {
  return raw.trim().slice(0, MAX_PLAYER_NAME_LEN);
}

export function formatArcadeScoreDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export async function fetchArcadeLeaderboard(
  gameId: string,
  limit = 10
): Promise<ArcadeLeaderboardResult> {
  const creds = await getSupabaseCreds();
  if (!creds) {
    return {
      entries: readLocalScores(gameId, limit),
      source: "local",
      warning: "Classifica locale (Supabase non configurato).",
    };
  }

  try {
    const url = new URL(`/rest/v1/arcade_scores`, creds.projectUrl);
    url.searchParams.set("game_id", `eq.${gameId}`);
    url.searchParams.set("select", "id,game_id,player_name,score,metadata,created_at");
    url.searchParams.set("order", "score.desc,created_at.asc");
    url.searchParams.set("limit", String(limit));

    const res = await supabaseFetch(url.toString(), {
      headers: {
        apikey: creds.anonKey,
      },
    });

    if (!res.ok) {
      const hint =
        res.status === 404
          ? "Esegui lo script SQL supabaseArcadeScores.sql su Supabase."
          : `Supabase HTTP ${res.status}.`;
      return {
        entries: readLocalScores(gameId, limit),
        source: "local",
        warning: `Classifica locale (${hint})`,
      };
    }

    const data = await res.json();
    const entries: ArcadeScoreEntry[] = Array.isArray(data)
      ? data.map((row) => ({
          id: String(row.id ?? ""),
          game_id: String(row.game_id ?? gameId),
          player_name: String(row.player_name ?? "ANON"),
          score: Number(row.score ?? 0),
          metadata: row.metadata && typeof row.metadata === "object" ? row.metadata : {},
          created_at: String(row.created_at ?? new Date().toISOString()),
        }))
      : [];

    // Aggiorna la cache locale con la classifica remota
    try {
      localStorage.setItem(getLocalStorageKey(gameId), JSON.stringify(entries));
    } catch {
      // Ignore
    }

    return { entries, source: "supabase" };
  } catch (err) {
    return {
      entries: readLocalScores(gameId, limit),
      source: "local",
      warning: err instanceof Error ? `Offline: ${err.message}` : "Classifica locale (offline).",
    };
  }
}

export async function submitArcadeScore(
  payload: SubmitArcadeScorePayload
): Promise<SubmitArcadeScoreResult> {
  const playerName = sanitizeArcadePlayerName(payload.playerName) || "ANON";
  const score = Math.max(0, Math.floor(Number(payload.score) || 0));
  const nowIso = new Date().toISOString();
  const fallbackEntry: ArcadeScoreEntry = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    game_id: payload.gameId,
    player_name: playerName,
    score,
    metadata: payload.metadata ?? {},
    created_at: nowIso,
  };

  const creds = await getSupabaseCreds();
  if (!creds) {
    saveLocalScore(fallbackEntry);
    return {
      savedTo: "local",
      entry: fallbackEntry,
      warning: "Salvato in locale (Supabase non configurato).",
    };
  }

  try {
    const url = new URL(`/rest/v1/arcade_scores`, creds.projectUrl);
    const res = await supabaseFetch(url.toString(), {
      method: "POST",
      headers: {
        apikey: creds.anonKey,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({
        game_id: payload.gameId,
        player_name: playerName,
        score,
        metadata: payload.metadata ?? {},
      }),
    });

    if (!res.ok) {
      saveLocalScore(fallbackEntry);
      const hint =
        res.status === 404
          ? "tabella arcade_scores non ancora creata su Supabase"
          : `HTTP ${res.status}`;
      return {
        savedTo: "local",
        entry: fallbackEntry,
        warning: `Salvato in locale (${hint}).`,
      };
    }

    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
    const savedEntry: ArcadeScoreEntry = row
      ? {
          id: String(row.id ?? fallbackEntry.id),
          game_id: String(row.game_id ?? payload.gameId),
          player_name: String(row.player_name ?? playerName),
          score: Number(row.score ?? score),
          metadata: row.metadata && typeof row.metadata === "object" ? row.metadata : payload.metadata ?? {},
          created_at: String(row.created_at ?? nowIso),
        }
      : fallbackEntry;

    return { savedTo: "supabase", entry: savedEntry };
  } catch (err) {
    saveLocalScore(fallbackEntry);
    return {
      savedTo: "local",
      entry: fallbackEntry,
      warning: err instanceof Error ? `Salvato in locale (${err.message}).` : "Salvato in locale.",
    };
  }
}
