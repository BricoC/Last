import { AppPreferencesService } from "@/shared/services/appPreferencesService";

export const PREF_AI_USAGE_STATS = "ai_usage_stats_v1";
export const PREF_AI_QUOTA_CONFIG = "ai_quota_config_v1";
export const PREF_AI_USAGE_LOGS = "ai_usage_logs_v1";
const MAX_USAGE_LOGS = 500;

export interface AiUsageLogEntry {
  id: string;
  timestamp: string;
  dayKey: string;
  model: string;
  success: boolean;
  errorCode?: string;
  errorMessage?: string;
  durationMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AiQuotaConfig {
  freeOnlyGuardEnabled: boolean;
  dailyRequestLimit: number;
  dailyTokenLimit: number;
}

export interface AiUsageStats {
  dayKey: string;
  monthKey: string;
  dailyRequests: number;
  dailyPromptTokens: number;
  dailyOutputTokens: number;
  dailyTotalTokens: number;
  monthlyRequests: number;
  monthlyTotalTokens: number;
}

export interface TokenUsageBreakdown {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export const DEFAULT_AI_QUOTA_CONFIG: AiQuotaConfig = {
  freeOnlyGuardEnabled: true,
  dailyRequestLimit: 250,
  dailyTokenLimit: 250_000,
};

function getTodayKeys(): { dayKey: string; monthKey: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return { dayKey: `${y}-${m}-${d}`, monthKey: `${y}-${m}` };
}

export function normalizeUsageStats(raw: Partial<AiUsageStats> | null | undefined): AiUsageStats {
  const { dayKey, monthKey } = getTodayKeys();
  const sameDay = raw?.dayKey === dayKey;
  const sameMonth = raw?.monthKey === monthKey;

  return {
    dayKey,
    monthKey,
    dailyRequests: sameDay ? Number(raw?.dailyRequests || 0) : 0,
    dailyPromptTokens: sameDay ? Number(raw?.dailyPromptTokens || 0) : 0,
    dailyOutputTokens: sameDay ? Number(raw?.dailyOutputTokens || 0) : 0,
    dailyTotalTokens: sameDay ? Number(raw?.dailyTotalTokens || 0) : 0,
    monthlyRequests: sameMonth ? Number(raw?.monthlyRequests || 0) : 0,
    monthlyTotalTokens: sameMonth ? Number(raw?.monthlyTotalTokens || 0) : 0,
  };
}

export async function getAiQuotaConfig(): Promise<AiQuotaConfig> {
  const raw = await AppPreferencesService.getPreference(PREF_AI_QUOTA_CONFIG, "");
  if (!raw) return { ...DEFAULT_AI_QUOTA_CONFIG };
  try {
    const parsed = JSON.parse(raw) as Partial<AiQuotaConfig>;
    return {
      freeOnlyGuardEnabled:
        typeof parsed.freeOnlyGuardEnabled === "boolean"
          ? parsed.freeOnlyGuardEnabled
          : DEFAULT_AI_QUOTA_CONFIG.freeOnlyGuardEnabled,
      dailyRequestLimit:
        Number.isFinite(Number(parsed.dailyRequestLimit)) && Number(parsed.dailyRequestLimit) >= 0
          ? Math.floor(Number(parsed.dailyRequestLimit))
          : DEFAULT_AI_QUOTA_CONFIG.dailyRequestLimit,
      dailyTokenLimit:
        Number.isFinite(Number(parsed.dailyTokenLimit)) && Number(parsed.dailyTokenLimit) >= 0
          ? Math.floor(Number(parsed.dailyTokenLimit))
          : DEFAULT_AI_QUOTA_CONFIG.dailyTokenLimit,
    };
  } catch {
    return { ...DEFAULT_AI_QUOTA_CONFIG };
  }
}

export async function saveAiQuotaConfig(config: AiQuotaConfig): Promise<void> {
  await AppPreferencesService.setPreference(PREF_AI_QUOTA_CONFIG, JSON.stringify(config));
  window.dispatchEvent(new CustomEvent("ai-assistant-config-updated"));
}

export async function getAiUsageStats(): Promise<AiUsageStats> {
  const raw = await AppPreferencesService.getPreference(PREF_AI_USAGE_STATS, "");
  if (!raw) return normalizeUsageStats(null);
  try {
    return normalizeUsageStats(JSON.parse(raw) as Partial<AiUsageStats>);
  } catch {
    return normalizeUsageStats(null);
  }
}

export async function resetDailyAiUsage(): Promise<AiUsageStats> {
  const current = await getAiUsageStats();
  const next: AiUsageStats = {
    ...current,
    dailyRequests: 0,
    dailyPromptTokens: 0,
    dailyOutputTokens: 0,
    dailyTotalTokens: 0,
  };
  await AppPreferencesService.setPreference(PREF_AI_USAGE_STATS, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent("ai-assistant-usage-updated"));
  return next;
}

export async function getAiUsageLogs(): Promise<AiUsageLogEntry[]> {
  const raw = await AppPreferencesService.getPreference(PREF_AI_USAGE_LOGS, "");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AiUsageLogEntry[]) : [];
  } catch {
    return [];
  }
}

export async function recordAiRequestLog(
  entry: Omit<AiUsageLogEntry, "id" | "timestamp" | "dayKey">
): Promise<void> {
  const { dayKey } = getTodayKeys();
  const item: AiUsageLogEntry = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    dayKey,
    ...entry,
  };
  const existing = await getAiUsageLogs();
  const next = [...existing, item].slice(-MAX_USAGE_LOGS);
  await AppPreferencesService.setPreference(PREF_AI_USAGE_LOGS, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent("ai-assistant-usage-updated"));
}

export async function clearAiUsageLogs(): Promise<void> {
  await AppPreferencesService.setPreference(PREF_AI_USAGE_LOGS, "[]");
  window.dispatchEvent(new CustomEvent("ai-assistant-usage-updated"));
}

export async function recordAiUsage(usage: TokenUsageBreakdown): Promise<AiUsageStats> {
  const current = await getAiUsageStats();
  const next: AiUsageStats = {
    ...current,
    dailyRequests: current.dailyRequests + 1,
    dailyPromptTokens: current.dailyPromptTokens + Math.max(0, usage.promptTokens),
    dailyOutputTokens: current.dailyOutputTokens + Math.max(0, usage.outputTokens),
    dailyTotalTokens: current.dailyTotalTokens + Math.max(0, usage.totalTokens),
    monthlyRequests: current.monthlyRequests + 1,
    monthlyTotalTokens: current.monthlyTotalTokens + Math.max(0, usage.totalTokens),
  };
  await AppPreferencesService.setPreference(PREF_AI_USAGE_STATS, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent("ai-assistant-usage-updated"));
  return next;
}

export function evaluateQuotaCheck(
  stats: AiUsageStats,
  config: AiQuotaConfig
): { allowed: boolean; reason?: string } {
  if (!config.freeOnlyGuardEnabled) {
    return { allowed: true };
  }
  if (config.dailyRequestLimit > 0 && stats.dailyRequests >= config.dailyRequestLimit) {
    return {
      allowed: false,
      reason: `Limite giornaliero di sicurezza raggiunto (${stats.dailyRequests}/${config.dailyRequestLimit} richieste). Nessuna chiamata inviata (spesa €0).`,
    };
  }
  if (config.dailyTokenLimit > 0 && stats.dailyTotalTokens >= config.dailyTokenLimit) {
    return {
      allowed: false,
      reason: `Limite token giornaliero di sicurezza raggiunto (${stats.dailyTotalTokens.toLocaleString("it-IT")}/${config.dailyTokenLimit.toLocaleString("it-IT")} token). Nessuna chiamata inviata (spesa €0).`,
    };
  }
  return { allowed: true };
}
