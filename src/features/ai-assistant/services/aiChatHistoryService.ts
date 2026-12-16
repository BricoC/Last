import { AppPreferencesService } from "@/shared/services/appPreferencesService";
import { ExecutedQueryLog } from "./geminiAssistantService";
import { TokenUsageBreakdown } from "./aiQuotaService";

export const PREF_AI_CHAT_SESSIONS = "ai_chat_sessions_v1";
const MAX_CHAT_SESSIONS = 50;

export interface StoredChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  queriesExecuted?: ExecutedQueryLog[];
  usage?: TokenUsageBreakdown;
  durationMs?: number;
  isError?: boolean;
}

export interface AiChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: StoredChatMessage[];
}

export function deriveChatTitle(messages: StoredChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user" && m.text.trim().length > 0);
  if (!firstUser) return "Nuova chat";
  const singleLine = firstUser.text.replace(/\s+/g, " ").trim();
  return singleLine.length > 48 ? `${singleLine.slice(0, 48)}...` : singleLine;
}

export async function loadChatSessions(): Promise<AiChatSession[]> {
  const raw = await AppPreferencesService.getPreference(PREF_AI_CHAT_SESSIONS, "");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as AiChatSession[]).sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );
  } catch {
    return [];
  }
}

async function persistChatSessions(sessions: AiChatSession[]): Promise<AiChatSession[]> {
  const sorted = [...sessions]
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
    .slice(0, MAX_CHAT_SESSIONS);
  await AppPreferencesService.setPreference(PREF_AI_CHAT_SESSIONS, JSON.stringify(sorted));
  return sorted;
}

export async function upsertChatSession(session: AiChatSession): Promise<AiChatSession[]> {
  const existing = await loadChatSessions();
  const idx = existing.findIndex((s) => s.id === session.id);
  const next = [...existing];
  if (idx >= 0) {
    next[idx] = session;
  } else {
    next.unshift(session);
  }
  return persistChatSessions(next);
}

export async function deleteChatSession(sessionId: string): Promise<AiChatSession[]> {
  const existing = await loadChatSessions();
  const next = existing.filter((s) => s.id !== sessionId);
  return persistChatSessions(next);
}
