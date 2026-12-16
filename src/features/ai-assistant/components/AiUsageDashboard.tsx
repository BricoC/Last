import React, { useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  AiQuotaConfig,
  AiUsageLogEntry,
  AiUsageStats,
  clearAiUsageLogs,
  resetDailyAiUsage,
} from "../services/aiQuotaService";

interface AiUsageDashboardProps {
  logs: AiUsageLogEntry[];
  stats: AiUsageStats | null;
  quotaConfig: AiQuotaConfig;
}

type TimeRange = "today" | "7d" | "28d" | "all";

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2).replace(".", ",")} s`;
}

function getDayOffsetKey(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const AiUsageDashboard: React.FC<AiUsageDashboardProps> = ({
  logs,
  stats,
  quotaConfig,
}) => {
  const [range, setRange] = useState<TimeRange>("28d");

  const filteredLogs = useMemo(() => {
    if (range === "all") return logs;
    const days = range === "today" ? 0 : range === "7d" ? 6 : 27;
    const minDayKey = getDayOffsetKey(days);
    return logs.filter((l) => l.dayKey >= minDayKey);
  }, [logs, range]);

  const summary = useMemo(() => {
    let inputTokens = 0;
    let outputTokens = 0;
    let totalRequests = filteredLogs.length;
    let successCount = 0;
    let errorCount = 0;
    let totalDurationMs = 0;

    const byModel = new Map<
      string,
      { model: string; input: number; output: number; requests: number; errors: number; totalMs: number }
    >();
    const errorCodes = new Map<string, number>();

    for (const l of filteredLogs) {
      inputTokens += l.promptTokens;
      outputTokens += l.outputTokens;
      totalDurationMs += l.durationMs;
      if (l.success) successCount++;
      else {
        errorCount++;
        const code = l.errorCode || "ERR";
        errorCodes.set(code, (errorCodes.get(code) || 0) + 1);
      }

      const cur = byModel.get(l.model) || {
        model: l.model,
        input: 0,
        output: 0,
        requests: 0,
        errors: 0,
        totalMs: 0,
      };
      cur.input += l.promptTokens;
      cur.output += l.outputTokens;
      cur.requests += 1;
      if (!l.success) cur.errors += 1;
      cur.totalMs += l.durationMs;
      byModel.set(l.model, cur);
    }

    const successRate = totalRequests > 0 ? Math.round((successCount / totalRequests) * 100) : 100;
    const avgMs = totalRequests > 0 ? totalDurationMs / totalRequests : 0;

    return {
      inputTokens,
      outputTokens,
      totalRequests,
      successCount,
      errorCount,
      successRate,
      avgMs,
      models: Array.from(byModel.values()).sort((a, b) => b.requests - a.requests),
      errorCodes: Array.from(errorCodes.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [filteredLogs]);

  const dailySeries = useMemo(() => {
    const numDays = range === "today" ? 1 : range === "7d" ? 7 : 28;
    const buckets = new Map<string, { dayKey: string; total: number; success: number; errors: number }>();

    for (let i = numDays - 1; i >= 0; i--) {
      const dk = getDayOffsetKey(i);
      buckets.set(dk, { dayKey: dk, total: 0, success: 0, errors: 0 });
    }

    for (const l of filteredLogs) {
      let b = buckets.get(l.dayKey);
      if (!b && range === "all") {
        b = { dayKey: l.dayKey, total: 0, success: 0, errors: 0 };
        buckets.set(l.dayKey, b);
      }
      if (b) {
        b.total += 1;
        if (l.success) b.success += 1;
        else b.errors += 1;
      }
    }

    return Array.from(buckets.values()).sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  }, [filteredLogs, range]);

  const maxDailyRequests = Math.max(1, ...dailySeries.map((d) => d.total));
  const maxDailyErrors = Math.max(1, ...dailySeries.map((d) => d.errors));
  const maxModelInput = Math.max(1, ...summary.models.map((m) => m.input));
  const maxModelOutput = Math.max(1, ...summary.models.map((m) => m.output));
  const maxModelReq = Math.max(1, ...summary.models.map((m) => m.requests));

  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-5">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Top Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 bg-[var(--card)] border border-[var(--border)] rounded-lg p-1 text-xs">
            {(
              [
                { id: "today", label: "Oggi" },
                { id: "7d", label: "7 giorni" },
                { id: "28d", label: "28 giorni" },
                { id: "all", label: "Tutto" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                  range === opt.id
                    ? "bg-violet-600 text-white"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {stats && (
              <button
                type="button"
                onClick={() => void resetDailyAiUsage()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--card)] border border-[var(--border)] hover:border-[var(--primary)] text-[var(--foreground)] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Azzera quota oggi</span>
              </button>
            )}
            {logs.length > 0 && (
              <button
                type="button"
                onClick={() => void clearAiUsageLogs()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--card)] border border-[var(--border)] hover:text-red-400 text-[var(--muted-foreground)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Pulisci storico</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-4">
            <div className="text-[11px] text-[var(--muted-foreground)]">Token di input totali</div>
            <div className="text-2xl font-bold font-mono mt-1">
              {summary.inputTokens.toLocaleString("it-IT")}
            </div>
            <div className="text-[10px] text-[var(--muted-foreground)] mt-1">
              Spesa stimata: <span className="text-emerald-400 font-semibold">€ 0,00 (Free Tier)</span>
            </div>
          </div>

          <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-4">
            <div className="text-[11px] text-[var(--muted-foreground)]">Token di output totali</div>
            <div className="text-2xl font-bold font-mono mt-1">
              {summary.outputTokens.toLocaleString("it-IT")}
            </div>
            <div className="text-[10px] text-[var(--muted-foreground)] mt-1">
              Totale in+out: {(summary.inputTokens + summary.outputTokens).toLocaleString("it-IT")}
            </div>
          </div>

          <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-4">
            <div className="text-[11px] text-[var(--muted-foreground)]">Richieste totali</div>
            <div className="text-2xl font-bold font-mono mt-1 flex items-baseline gap-2">
              <span>{summary.totalRequests}</span>
              <span className="text-xs font-semibold text-emerald-400">
                {summary.successRate}% successo
              </span>
            </div>
            <div className="text-[10px] text-[var(--muted-foreground)] mt-1">
              Oggi: {stats?.dailyRequests ?? 0}
              {quotaConfig.freeOnlyGuardEnabled && quotaConfig.dailyRequestLimit > 0
                ? ` / ${quotaConfig.dailyRequestLimit}`
                : ""}
            </div>
          </div>

          <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-4">
            <div className="text-[11px] text-[var(--muted-foreground)]">Tempo medio & Errori</div>
            <div className="text-2xl font-bold font-mono mt-1 flex items-baseline gap-2">
              <span>{formatDuration(summary.avgMs)}</span>
              {summary.errorCount > 0 && (
                <span className="text-xs font-semibold text-red-400">
                  {summary.errorCount} errori
                </span>
              )}
            </div>
            <div className="text-[10px] text-[var(--muted-foreground)] mt-1">
              Latenza media per richiesta completa
            </div>
          </div>
        </div>

        {/* Panoramica Charts */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            Panoramica
          </h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Richieste API totali + % successo */}
            <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-violet-400" />
                  Richieste API totali
                </span>
                <span className="text-[11px] text-emerald-400 font-medium">
                  Successo: {summary.successRate}%
                </span>
              </div>

              <div className="h-36 flex items-end gap-1 pt-4 border-b border-[var(--border)] pb-1">
                {dailySeries.map((d) => {
                  const hPct = d.total > 0 ? Math.max(8, (d.total / maxDailyRequests) * 100) : 0;
                  return (
                    <div
                      key={d.dayKey}
                      className="flex-1 h-full flex flex-col justify-end items-center group relative"
                      title={`${d.dayKey}: ${d.total} richieste (${d.success} ok, ${d.errors} err)`}
                    >
                      {d.total > 0 ? (
                        <div
                          className="w-full max-w-[18px] rounded-t bg-violet-500/80 group-hover:bg-violet-400 transition-all"
                          style={{ height: `${hPct}%` }}
                        />
                      ) : (
                        <div className="w-full h-[2px] bg-[var(--border)]/50" />
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-[10px] text-[var(--muted-foreground)] font-mono">
                <span>{dailySeries[0]?.dayKey}</span>
                <span>{dailySeries[dailySeries.length - 1]?.dayKey}</span>
              </div>
            </div>

            {/* Errori API totali */}
            <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-red-400" />
                  Errori API totali
                </span>
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  {summary.errorCount} nel periodo
                </span>
              </div>

              <div className="h-36 flex items-end gap-1 pt-4 border-b border-[var(--border)] pb-1">
                {dailySeries.map((d) => {
                  const hPct = d.errors > 0 ? Math.max(8, (d.errors / maxDailyErrors) * 100) : 0;
                  return (
                    <div
                      key={d.dayKey}
                      className="flex-1 h-full flex flex-col justify-end items-center group"
                      title={`${d.dayKey}: ${d.errors} errori`}
                    >
                      {d.errors > 0 ? (
                        <div
                          className="w-full max-w-[18px] rounded-t bg-red-500/80 group-hover:bg-red-400 transition-all"
                          style={{ height: `${hPct}%` }}
                        />
                      ) : (
                        <div className="w-full h-[2px] bg-[var(--border)]/50" />
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[10px] text-[var(--muted-foreground)] font-mono">
                {summary.errorCodes.length === 0 ? (
                  <span className="text-emerald-400 font-sans">Nessun errore nel periodo</span>
                ) : (
                  summary.errorCodes.map(([code, count]) => (
                    <span
                      key={code}
                      className="px-1.5 py-0.5 rounded bg-red-500/10 text-red-300 border border-red-500/30"
                    >
                      {code}: {count}
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Utilizzo per modello */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            Utilizzo per modello
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                title: "Token input per modello",
                getVal: (m: (typeof summary.models)[number]) => m.input,
                max: maxModelInput,
                color: "bg-blue-500",
              },
              {
                title: "Token output per modello",
                getVal: (m: (typeof summary.models)[number]) => m.output,
                max: maxModelOutput,
                color: "bg-emerald-500",
              },
              {
                title: "Richieste per modello",
                getVal: (m: (typeof summary.models)[number]) => m.requests,
                max: maxModelReq,
                color: "bg-violet-500",
              },
            ].map((card) => (
              <div
                key={card.title}
                className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-4 space-y-2.5"
              >
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                  <span>{card.title}</span>
                </div>
                {summary.models.length === 0 ? (
                  <div className="text-[11px] text-[var(--muted-foreground)] italic">Nessun dato</div>
                ) : (
                  <div className="space-y-2">
                    {summary.models.map((m) => {
                      const val = card.getVal(m);
                      return (
                        <div key={m.model} className="space-y-1 text-[11px]">
                          <div className="flex justify-between font-mono">
                            <span className="truncate">{m.model}</span>
                            <span className="font-semibold">{val.toLocaleString("it-IT")}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                            <div
                              className={`h-full ${card.color}`}
                              style={{ width: `${Math.max(4, (val / card.max) * 100)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Storico ultime richieste */}
        <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border)] flex items-center justify-between">
            <span className="text-xs font-semibold">Ultime richieste registrate</span>
            <span className="text-[11px] text-[var(--muted-foreground)]">
              Ultime {Math.min(25, filteredLogs.length)} di {filteredLogs.length}
            </span>
          </div>
          {filteredLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--muted-foreground)]">
              Nessuna richiesta registrata in questo intervallo.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-[var(--background)] text-[var(--muted-foreground)] border-b border-[var(--border)]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Data / Ora</th>
                    <th className="px-3 py-2 font-medium">Modello</th>
                    <th className="px-3 py-2 font-medium">Esito</th>
                    <th className="px-3 py-2 font-medium">Tempo</th>
                    <th className="px-3 py-2 font-medium text-right">Input</th>
                    <th className="px-3 py-2 font-medium text-right">Output</th>
                    <th className="px-3 py-2 font-medium text-right">Totale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]/60">
                  {[...filteredLogs]
                    .reverse()
                    .slice(0, 25)
                    .map((l) => (
                      <tr key={l.id} className="hover:bg-[var(--background)]/40">
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          {new Date(l.timestamp).toLocaleString("it-IT", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </td>
                        <td className="px-3 py-2 font-mono">{l.model}</td>
                        <td className="px-3 py-2">
                          {l.success ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <CheckCircle2 className="w-3 h-3" /> OK
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-red-400"
                              title={l.errorMessage}
                            >
                              <AlertCircle className="w-3 h-3" /> {l.errorCode || "ERR"}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 text-[var(--muted-foreground)]">
                            <Clock className="w-3 h-3" /> {formatDuration(l.durationMs)}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-right">
                          {l.promptTokens.toLocaleString("it-IT")}
                        </td>
                        <td className="px-3 py-2 font-mono text-right">
                          {l.outputTokens.toLocaleString("it-IT")}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-right">
                          {l.totalTokens.toLocaleString("it-IT")}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
