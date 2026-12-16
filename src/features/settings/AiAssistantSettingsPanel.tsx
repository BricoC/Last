import React, { useEffect, useState } from "react";
import { Sparkles, Eye, EyeOff, CheckCircle2, AlertCircle, Save, Zap, ShieldCheck, RotateCcw } from "lucide-react";
import { AppPreferencesService } from "@/shared/services/appPreferencesService";
import {
  AVAILABLE_GEMINI_MODELS,
  DEFAULT_GEMINI_MODEL,
  PREF_GEMINI_API_KEY,
  PREF_GEMINI_MODEL,
  testGeminiConnection,
} from "@/features/ai-assistant/services/geminiAssistantService";
import {
  AiQuotaConfig,
  AiUsageStats,
  DEFAULT_AI_QUOTA_CONFIG,
  getAiQuotaConfig,
  getAiUsageStats,
  resetDailyAiUsage,
  saveAiQuotaConfig,
} from "@/features/ai-assistant/services/aiQuotaService";

export const AiAssistantSettingsPanel: React.FC = () => {
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(DEFAULT_GEMINI_MODEL);
  const [quotaConfig, setQuotaConfig] = useState<AiQuotaConfig>(DEFAULT_AI_QUOTA_CONFIG);
  const [usageStats, setUsageStats] = useState<AiUsageStats | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    const loadAll = async () => {
      try {
        const [savedKey, savedModel, savedQuota, stats] = await Promise.all([
          AppPreferencesService.getPreference(PREF_GEMINI_API_KEY, ""),
          AppPreferencesService.getPreference(PREF_GEMINI_MODEL, DEFAULT_GEMINI_MODEL),
          getAiQuotaConfig(),
          getAiUsageStats(),
        ]);
        if (!active) return;
        const savedModelTrimmed = (savedModel || "").trim();
        const validModel = AVAILABLE_GEMINI_MODELS.some((m) => m.id === savedModelTrimmed)
          ? savedModelTrimmed
          : DEFAULT_GEMINI_MODEL;
        setApiKey(savedKey || "");
        setModel(validModel);
        setQuotaConfig(savedQuota);
        setUsageStats(stats);
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadAll();
    const onUsageUpdated = () => {
      void getAiUsageStats().then((s) => {
        if (active) setUsageStats(s);
      });
    };
    window.addEventListener("ai-assistant-usage-updated", onUsageUpdated);
    return () => {
      active = false;
      window.removeEventListener("ai-assistant-usage-updated", onUsageUpdated);
    };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setStatus(null);
    try {
      await Promise.all([
        AppPreferencesService.setPreference(PREF_GEMINI_API_KEY, apiKey.trim()),
        AppPreferencesService.setPreference(PREF_GEMINI_MODEL, model),
        saveAiQuotaConfig(quotaConfig),
      ]);
      window.dispatchEvent(new CustomEvent("ai-assistant-config-updated"));
      setStatus({ type: "ok", text: "Configurazione Assistente AI salvata." });
    } catch (err: unknown) {
      setStatus({
        type: "err",
        text: err instanceof Error ? err.message : "Errore durante il salvataggio.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const reply = await testGeminiConnection(apiKey, model);
      setStatus({ type: "ok", text: `Connessione riuscita (${model}): "${reply}"` });
    } catch (err: unknown) {
      setStatus({
        type: "err",
        text: err instanceof Error ? err.message : "Errore durante il test di connessione.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[var(--foreground)]">
                Assistente AI (Google Gemini)
              </h3>
              <p className="text-xs text-[var(--muted-foreground)]">
                Interroga in linguaggio naturale tutto il database locale in sola lettura (Ordini, O.R., DDT, Clienti, Preventivi, Fatture, Listini).
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-lg bg-[var(--background)] border border-[var(--border)] p-3 text-[11px] text-[var(--muted-foreground)] space-y-1">
          <p>
            <strong className="text-[var(--foreground)]">Sicurezza:</strong> l'assistente esegue esclusivamente query{" "}
            <code className="text-violet-400">SELECT</code> in sola lettura sul database SQLite locale. Non può modificare né eliminare alcun dato.
          </p>
          <p>
            Puoi ottenere una API Key da{" "}
            <span className="text-[var(--foreground)] font-medium">Google AI Studio (aistudio.google.com)</span>.
          </p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[var(--foreground)] mb-1">
              Google Gemini API Key
            </label>
            <div className="relative flex items-center">
              <input
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                disabled={loading}
                placeholder="AIza... oppure AQ..."
                className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 pr-10 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:border-[var(--primary)] font-mono"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                className="absolute right-2.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)] p-1 cursor-pointer"
                title={showKey ? "Nascondi" : "Mostra"}
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--foreground)] mb-1">
              Modello Gemini
            </label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              disabled={loading}
              className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
            >
              {AVAILABLE_GEMINI_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Protezione Zero Costi & Limiti Quota */}
        <div className="rounded-xl bg-[var(--background)] border border-emerald-500/30 p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-[var(--foreground)]">
                  Protezione Zero Costi (€0) & Limiti Quota
                </div>
                <p className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                  Per avere spesa garantita a <strong>€0</strong> lato Google, crea la API Key in Google AI Studio{" "}
                  <strong>senza collegare alcun account di fatturazione / carta</strong> (al termine della quota Google blocca con errore 429 senza addebiti).
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={quotaConfig.freeOnlyGuardEnabled}
                onChange={(e) =>
                  setQuotaConfig((prev) => ({ ...prev, freeOnlyGuardEnabled: e.target.checked }))
                }
                className="rounded border-[var(--border)] accent-emerald-500"
              />
              <span className="text-emerald-400">Blocco locale attivo</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-medium text-[var(--muted-foreground)] mb-1">
                Limite richieste / giorno (0 = nessun blocco)
              </label>
              <input
                type="number"
                min={0}
                step={10}
                value={quotaConfig.dailyRequestLimit}
                onChange={(e) =>
                  setQuotaConfig((prev) => ({
                    ...prev,
                    dailyRequestLimit: Math.max(0, parseInt(e.target.value || "0", 10) || 0),
                  }))
                }
                className="w-full bg-[var(--card)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--foreground)] font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--muted-foreground)] mb-1">
                Limite token / giorno (0 = nessun blocco)
              </label>
              <input
                type="number"
                min={0}
                step={10000}
                value={quotaConfig.dailyTokenLimit}
                onChange={(e) =>
                  setQuotaConfig((prev) => ({
                    ...prev,
                    dailyTokenLimit: Math.max(0, parseInt(e.target.value || "0", 10) || 0),
                  }))
                }
                className="w-full bg-[var(--card)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--foreground)] font-mono"
              />
            </div>
          </div>

          {usageStats && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-[11px] text-[var(--muted-foreground)]">
              <span>
                Oggi: <strong className="text-[var(--foreground)]">{usageStats.dailyRequests}</strong> richieste •{" "}
                <strong className="text-[var(--foreground)]">{usageStats.dailyTotalTokens.toLocaleString("it-IT")}</strong> token
                {" "}• Mese: <strong className="text-[var(--foreground)]">{usageStats.monthlyTotalTokens.toLocaleString("it-IT")}</strong> token
              </span>
              <button
                type="button"
                onClick={() => void resetDailyAiUsage()}
                className="flex items-center gap-1 px-2 py-1 rounded bg-[var(--card)] hover:border-[var(--primary)] border border-[var(--border)] text-[var(--foreground)] cursor-pointer"
                title="Azzera il contatore giornaliero locale"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Azzera oggi</span>
              </button>
            </div>
          )}
        </div>

        {status && (
          <div
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs border ${
              status.type === "ok"
                ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                : "bg-red-500/10 text-red-400 border-red-500/30"
            }`}
          >
            {status.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{status.text}</span>
          </div>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white cursor-pointer transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? "Salvataggio..." : "Salva Configurazione"}</span>
          </button>

          <button
            type="button"
            onClick={handleTest}
            disabled={testing || loading || !apiKey.trim()}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--background)] hover:bg-[var(--background)]/80 disabled:opacity-50 text-[var(--foreground)] border border-[var(--border)] cursor-pointer transition-colors"
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span>{testing ? "Test in corso..." : "Testa Connessione"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
