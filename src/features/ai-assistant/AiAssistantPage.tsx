import React, { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  Send,
  Trash2,
  Settings,
  Database,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  BarChart3,
  MessageSquare,
  History,
  Plus,
  Copy,
  Check,
  RotateCcw,
} from "lucide-react";
import {
  askGeminiAssistant,
  AssistantChatMessage,
  getGeminiConfig,
} from "./services/geminiAssistantService";
import {
  AiChatSession,
  deleteChatSession,
  deriveChatTitle,
  loadChatSessions,
  StoredChatMessage,
  upsertChatSession,
} from "./services/aiChatHistoryService";
import {
  AiQuotaConfig,
  AiUsageLogEntry,
  AiUsageStats,
  DEFAULT_AI_QUOTA_CONFIG,
  getAiQuotaConfig,
  getAiUsageLogs,
  getAiUsageStats,
} from "./services/aiQuotaService";
import { AiUsageDashboard } from "./components/AiUsageDashboard";
import { AssistantMarkdown } from "./components/AssistantMarkdown";
import { AiAssistantPopupModal } from "./components/AiAssistantPopupModal";
import {
  AI_ASSISTANT_OPEN_POPUP_EVENT,
  AssistantPopupPayload,
} from "./services/aiNavigationHelper";
import { useWindowStore } from "@/shared/stores/useWindowStore";

type UiMessage = StoredChatMessage;

const QUICK_PROMPTS: Array<{ label: string; prompt: string; autoSend: boolean }> = [
  {
    label: "Confronta lista numeri ordine / O.R.",
    prompt: "Confronta questi numeri ordine con il database (dimmi trovati, mancanti e stato):\n",
    autoSend: false,
  },
  {
    label: "Ordini attivi da ordinare",
    prompt: "Quali ordini attivi non hanno ancora la data di ordine compilata? Raggruppali per fornitore.",
    autoSend: true,
  },
  {
    label: "Ultimi 10 DDT",
    prompt: "Mostrami gli ultimi 10 DDT registrati nel database con numero, data e cliente.",
    autoSend: true,
  },
  {
    label: "Controlla duplicati ordini",
    prompt: "Controlla se ci sono possibili ordini duplicati tra gli ordini attivi.",
    autoSend: true,
  },
];

export const AiAssistantPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<"chat" | "monitor">("chat");
  const [showHistory, setShowHistory] = useState(true);
  const [sessions, setSessions] = useState<AiChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [hasApiKey, setHasApiKey] = useState<boolean | null>(null);
  const [modelName, setModelName] = useState("");
  const [quotaConfig, setQuotaConfig] = useState<AiQuotaConfig>(DEFAULT_AI_QUOTA_CONFIG);
  const [usageStats, setUsageStats] = useState<AiUsageStats | null>(null);
  const [usageLogs, setUsageLogs] = useState<AiUsageLogEntry[]>([]);
  const [expandedQueries, setExpandedQueries] = useState<Record<string, boolean>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [activePopup, setActivePopup] = useState<AssistantPopupPayload | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadConfig = async () => {
    const [cfg, qCfg, stats, logs, savedSessions] = await Promise.all([
      getGeminiConfig(),
      getAiQuotaConfig(),
      getAiUsageStats(),
      getAiUsageLogs(),
      loadChatSessions(),
    ]);
    setHasApiKey(Boolean(cfg.apiKey));
    setModelName(cfg.model);
    setQuotaConfig(qCfg);
    setUsageStats(stats);
    setUsageLogs(logs);
    setSessions(savedSessions);
  };

  useEffect(() => {
    void loadConfig();
    const onConfigUpdated = () => {
      void loadConfig();
    };
    const onUsageUpdated = () => {
      void Promise.all([getAiUsageStats(), getAiUsageLogs()]).then(([s, l]) => {
        setUsageStats(s);
        setUsageLogs(l);
      });
    };
    const onOpenPopup = (e: Event) => {
      const custom = e as CustomEvent<AssistantPopupPayload>;
      if (custom.detail?.componentId) {
        setActivePopup(custom.detail);
      }
    };
    window.addEventListener("ai-assistant-config-updated", onConfigUpdated);
    window.addEventListener("ai-assistant-usage-updated", onUsageUpdated);
    window.addEventListener(AI_ASSISTANT_OPEN_POPUP_EVENT, onOpenPopup);
    const focusTimer = window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 40);
    requestAnimationFrame(() => textareaRef.current?.focus());
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("ai-assistant-config-updated", onConfigUpdated);
      window.removeEventListener("ai-assistant-usage-updated", onUsageUpdated);
      window.removeEventListener(AI_ASSISTANT_OPEN_POPUP_EVENT, onOpenPopup);
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const openAiSettings = () => {
    useWindowStore.getState().openWindow({
      id: "settings",
      title: "Impostazioni",
      componentId: "settings",
      defaultWidth: 1000,
      defaultHeight: 700,
    });
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("open-settings-tab", { detail: "ai" }));
    }, 80);
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setActiveTab("chat");
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleSelectSession = (session: AiChatSession) => {
    setActiveSessionId(session.id);
    setMessages(session.messages);
    setActiveTab("chat");
  };

  const handleDeleteSession = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    const updated = await deleteChatSession(sessionId);
    setSessions(updated);
    if (activeSessionId === sessionId) {
      setActiveSessionId(null);
      setMessages([]);
    }
  };

  const persistMessages = async (sessionId: string, createdAt: string, nextMessages: UiMessage[]) => {
    const session: AiChatSession = {
      id: sessionId,
      title: deriveChatTitle(nextMessages),
      createdAt,
      updatedAt: new Date().toISOString(),
      messages: nextMessages,
    };
    const updated = await upsertChatSession(session);
    setSessions(updated);
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    const existingSession = activeSessionId
      ? sessions.find((s) => s.id === activeSessionId)
      : undefined;
    const sessionId = existingSession?.id || `chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const sessionCreatedAt = existingSession?.createdAt || new Date().toISOString();
    if (!activeSessionId) {
      setActiveSessionId(sessionId);
    }

    const userMsg: UiMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (overrideText === undefined) {
      setInput("");
    }
    setSending(true);
    void persistMessages(sessionId, sessionCreatedAt, nextHistory);

    try {
      const apiHistory: AssistantChatMessage[] = nextHistory.map((m) => ({
        role: m.role,
        text: m.text,
      }));
      const reply = await askGeminiAssistant(apiHistory);
      const withReply: UiMessage[] = [
        ...nextHistory,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: reply.text,
          queriesExecuted: reply.queriesExecuted,
          usage: reply.usage,
          durationMs: reply.durationMs,
        },
      ];
      setMessages(withReply);
      await persistMessages(sessionId, sessionCreatedAt, withReply);
    } catch (err: unknown) {
      const withErr: UiMessage[] = [
        ...nextHistory,
        {
          id: `err_${Date.now()}`,
          role: "assistant",
          text: err instanceof Error ? err.message : String(err),
          isError: true,
        },
      ];
      setMessages(withErr);
      await persistMessages(sessionId, sessionCreatedAt, withErr);
    } finally {
      setSending(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const toggleQueryLog = (msgId: string) => {
    setExpandedQueries((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const handleCopyMessage = (msgId: string, text: string) => {
    const clean = text.replace(/\[\[(?:ddt|page):([^|\]]+?)(?:\|([^\]]+)|::([^\]]+))?\]\]/g, (_, t, l1, l2) => l1 || l2 || t);
    void navigator.clipboard.writeText(clean).then(() => {
      setCopiedMsgId(msgId);
      window.setTimeout(() => setCopiedMsgId((cur) => (cur === msgId ? null : cur)), 1800);
    });
  };

  const handleRetryLast = () => {
    if (sending) return;
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    const trimmed = messages[messages.length - 1]?.isError ? messages.slice(0, -1) : messages;
    const withoutLastUser = trimmed.slice(0, -1);
    setMessages(withoutLastUser);
    void handleSend(lastUser.text);
  };

  return (
    <div className="flex flex-col h-full w-full bg-[var(--background)] text-[var(--foreground)]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-[var(--card)] border-b border-[var(--border)] shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold leading-tight">Assistente AI Gestionale</h1>
            <p className="text-[11px] text-[var(--muted-foreground)] flex items-center gap-1.5">
              <ShieldCheck className="w-3 h-3 text-emerald-400" />
              <span>Accesso al database locale in sola lettura</span>
              {modelName && <span className="opacity-70">• {modelName}</span>}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center bg-[var(--background)] border border-[var(--border)] rounded-lg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                activeTab === "chat"
                  ? "bg-violet-600 text-white"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("monitor")}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                activeTab === "monitor"
                  ? "bg-violet-600 text-white"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Monitoraggio</span>
            </button>
          </div>

          {activeTab === "chat" && (
            <>
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
                  showHistory
                    ? "bg-violet-500/15 border-violet-500/40 text-violet-300"
                    : "bg-[var(--background)] border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                }`}
                title="Mostra/nascondi archivio cronologia chat"
              >
                <History className="w-3.5 h-3.5" />
                <span>Cronologia ({sessions.length})</span>
              </button>
              <button
                type="button"
                onClick={handleNewChat}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[var(--background)] hover:border-violet-500/60 text-[var(--foreground)] border border-[var(--border)] cursor-pointer transition-colors"
                title="Inizia una nuova conversazione"
              >
                <Plus className="w-3.5 h-3.5 text-violet-400" />
                <span>Nuova chat</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={openAiSettings}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[var(--background)] hover:border-[var(--primary)] text-[var(--foreground)] border border-[var(--border)] cursor-pointer transition-colors"
            title="Configura Google Gemini API Key"
          >
            <Settings className="w-3.5 h-3.5 text-violet-400" />
            <span>Impostazioni AI</span>
          </button>
        </div>
      </div>

      {/* Barra Contatore Quota & Protezione €0 */}
      {usageStats && (
        <div className="px-4 py-1.5 bg-[var(--card)]/60 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-3 text-[11px] shrink-0">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-[var(--muted-foreground)]">Richieste oggi:</span>
              <span className="font-mono font-semibold text-[var(--foreground)]">
                {usageStats.dailyRequests}
                {quotaConfig.freeOnlyGuardEnabled && quotaConfig.dailyRequestLimit > 0
                  ? ` / ${quotaConfig.dailyRequestLimit}`
                  : ""}
              </span>
              {quotaConfig.freeOnlyGuardEnabled && quotaConfig.dailyRequestLimit > 0 && (
                <div className="w-16 h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      usageStats.dailyRequests / quotaConfig.dailyRequestLimit >= 0.85
                        ? "bg-amber-400"
                        : "bg-violet-500"
                    }`}
                    style={{
                      width: `${Math.min(100, (usageStats.dailyRequests / quotaConfig.dailyRequestLimit) * 100)}%`,
                    }}
                  />
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[var(--muted-foreground)]">Token oggi:</span>
              <span className="font-mono font-semibold text-[var(--foreground)]">
                {usageStats.dailyTotalTokens.toLocaleString("it-IT")}
                {quotaConfig.freeOnlyGuardEnabled && quotaConfig.dailyTokenLimit > 0
                  ? ` / ${quotaConfig.dailyTokenLimit.toLocaleString("it-IT")}`
                  : ""}
              </span>
              {quotaConfig.freeOnlyGuardEnabled && quotaConfig.dailyTokenLimit > 0 && (
                <div className="w-20 h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      usageStats.dailyTotalTokens / quotaConfig.dailyTokenLimit >= 0.85
                        ? "bg-amber-400"
                        : "bg-emerald-500"
                    }`}
                    style={{
                      width: `${Math.min(100, (usageStats.dailyTotalTokens / quotaConfig.dailyTokenLimit) * 100)}%`,
                    }}
                  />
                </div>
              )}
            </div>

            <div className="text-[var(--muted-foreground)]">
              Mese: <span className="font-mono font-medium text-[var(--foreground)]">{usageStats.monthlyTotalTokens.toLocaleString("it-IT")}</span> token
            </div>
          </div>

          <span
            className={`px-2 py-0.5 rounded-full font-semibold border ${
              quotaConfig.freeOnlyGuardEnabled
                ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                : "bg-amber-500/10 text-amber-300 border-amber-500/30"
            }`}
          >
            {quotaConfig.freeOnlyGuardEnabled ? "Blocco Solo Free (€0) attivo" : "Blocco locale disattivato"}
          </span>
        </div>
      )}

      {/* Banner API Key mancante */}
      {hasApiKey === false && (
        <div className="mx-4 mt-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Per usare l'assistente inserisci la tua <strong>Google Gemini API Key</strong> nelle Impostazioni.
            </span>
          </div>
          <button
            type="button"
            onClick={openAiSettings}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-black shrink-0 cursor-pointer transition-colors"
          >
            Configura ora
          </button>
        </div>
      )}

      {activeTab === "monitor" ? (
        <AiUsageDashboard logs={usageLogs} stats={usageStats} quotaConfig={quotaConfig} />
      ) : (
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {showHistory && (
            <aside className="w-64 shrink-0 bg-[var(--card)]/70 border-r border-[var(--border)] flex flex-col min-h-0">
              <div className="px-3 py-2.5 border-b border-[var(--border)] flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  Archivio Cronologia
                </span>
                <button
                  type="button"
                  onClick={handleNewChat}
                  className="p-1 rounded hover:bg-[var(--background)] text-violet-400 cursor-pointer"
                  title="Nuova chat"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {sessions.length === 0 ? (
                  <div className="px-2 py-6 text-center text-[11px] text-[var(--muted-foreground)]">
                    Nessuna chat salvata ancora.
                  </div>
                ) : (
                  sessions.map((s) => {
                    const isActive = s.id === activeSessionId;
                    return (
                      <div
                        key={s.id}
                        onClick={() => handleSelectSession(s)}
                        className={`group flex items-start justify-between gap-2 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors border ${
                          isActive
                            ? "bg-violet-600/20 border-violet-500/50 text-[var(--foreground)]"
                            : "border-transparent hover:bg-[var(--background)]/70 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate text-[11px] text-[var(--foreground)]">
                            {s.title}
                          </div>
                          <div className="text-[10px] text-[var(--muted-foreground)] mt-0.5">
                            {new Date(s.updatedAt).toLocaleString("it-IT", {
                              day: "2-digit",
                              month: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}{" "}
                            • {s.messages.length} msg
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => void handleDeleteSession(e, s.id)}
                          className="opacity-60 group-hover:opacity-100 p-1 rounded hover:bg-red-500/15 hover:text-red-400 shrink-0 cursor-pointer"
                          title="Elimina questa chat"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>
          )}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Area Chat */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4 select-text" style={{ userSelect: "text", WebkitUserSelect: "text" }}>
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto mt-8 space-y-6">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold">Chiedimi qualsiasi cosa sui tuoi dati</h2>
              <p className="text-xs text-[var(--muted-foreground)] max-w-lg mx-auto leading-relaxed">
                Puoi incollare una lista di numeri ordine o numeri O.R. da confrontare con il database, cercare articoli, verificare DDT, clienti, preventivi o controllare anomalie.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  onClick={() => {
                    if (qp.autoSend) {
                      void handleSend(qp.prompt);
                    } else {
                      setInput(qp.prompt);
                      textareaRef.current?.focus();
                    }
                  }}
                  className="text-left p-3 rounded-xl bg-[var(--card)] border border-[var(--border)] hover:border-violet-500/60 transition-colors cursor-pointer space-y-1"
                >
                  <div className="text-xs font-semibold text-[var(--foreground)]">{qp.label}</div>
                  <div className="text-[11px] text-[var(--muted-foreground)] line-clamp-2">{qp.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="w-full space-y-4">
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              const queryCount = msg.queriesExecuted?.length ?? 0;
              const isExpanded = Boolean(expandedQueries[msg.id]);

              return (
                <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                  <div
                    style={{ userSelect: "text", WebkitUserSelect: "text" }}
                    className={`group/msg relative rounded-2xl px-4 py-3 text-xs leading-relaxed shadow-xs select-text ${
                      isUser
                        ? "max-w-[75%] bg-violet-600 text-white"
                        : msg.isError
                        ? "w-full bg-red-500/10 border border-red-500/30 text-red-300"
                        : "w-full bg-[var(--card)] border border-[var(--border)] text-[var(--foreground)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleCopyMessage(msg.id, msg.text)}
                      className={`absolute top-2 right-2 p-1 rounded opacity-0 group-hover/msg:opacity-100 transition-opacity cursor-pointer ${
                        isUser
                          ? "hover:bg-white/15 text-white/80 hover:text-white"
                          : "hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      }`}
                      title="Copia testo messaggio"
                    >
                      {copiedMsgId === msg.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>

                    {isUser ? (
                      <div className="whitespace-pre-wrap break-words select-text pr-5">{msg.text}</div>
                    ) : (
                      <div className="pr-5">
                        <AssistantMarkdown content={msg.text} />
                      </div>
                    )}

                    {msg.isError && (
                      <div className="mt-2 pt-2 border-t border-red-500/20">
                        <button
                          type="button"
                          onClick={handleRetryLast}
                          disabled={sending}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-500/20 hover:bg-red-500/30 text-red-200 text-[11px] font-medium cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Riprova</span>
                        </button>
                      </div>
                    )}

                    {!isUser && (queryCount > 0 || msg.usage) && (
                      <div className="mt-2.5 pt-2 border-t border-[var(--border)]/60 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          {queryCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => toggleQueryLog(msg.id)}
                              className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                            >
                              <Database className="w-3 h-3 text-violet-400" />
                              <span>{queryCount} query di sola lettura eseguite</span>
                              {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            </button>
                          ) : (
                            <span />
                          )}

                          {msg.usage && msg.usage.totalTokens > 0 && (
                            <span className="text-[10px] font-mono text-[var(--muted-foreground)]">
                              {msg.usage.totalTokens.toLocaleString("it-IT")} token (
                              {msg.usage.promptTokens.toLocaleString("it-IT")} in +{" "}
                              {msg.usage.outputTokens.toLocaleString("it-IT")} out)
                              {typeof msg.durationMs === "number" &&
                                ` • ${(msg.durationMs / 1000).toFixed(2).replace(".", ",")} s`}
                            </span>
                          )}
                        </div>

                        {isExpanded && queryCount > 0 && (
                          <div className="space-y-1.5">
                            {msg.queriesExecuted!.map((q, idx) => (
                              <div
                                key={idx}
                                className="p-2 rounded-lg bg-[var(--background)] border border-[var(--border)] text-[10px] font-mono space-y-1 select-text"
                              >
                                <div className="text-violet-300 font-sans font-medium">
                                  {q.reason} ({q.error ? "errore" : `${q.rowCount ?? 0} righe${q.truncated ? "+" : ""}`})
                                </div>
                                <div className="text-[var(--muted-foreground)] overflow-x-auto whitespace-pre-wrap">
                                  {q.sql}
                                </div>
                                {q.error && <div className="text-red-400">{q.error}</div>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex justify-start">
                <div className="rounded-2xl px-4 py-3 bg-[var(--card)] border border-[var(--border)] text-xs text-[var(--muted-foreground)] flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-400" />
                  <span>Analizzo la richiesta e consulto il database...</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Input Area */}
      <div className="p-3 bg-[var(--card)] border-t border-[var(--border)] shrink-0">
        <div className="w-full flex items-end gap-2">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder="Scrivi una richiesta o incolla una lista di numeri ordine / codici... (Invio per inviare, Shift+Invio per andare a capo)"
            className="flex-1 resize-none bg-[var(--background)] border border-[var(--border)] rounded-xl px-3.5 py-2.5 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:border-violet-500 max-h-40"
          />
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={sending || !input.trim()}
            className="h-10 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Invia</span>
          </button>
        </div>
      </div>
          </div>
        </div>
      )}

      <AiAssistantPopupModal popup={activePopup} onClose={() => setActivePopup(null)} />
    </div>
  );
};
