import { AppPreferencesService } from "@/shared/services/appPreferencesService";
import { executeReadOnlySql, getDatabaseSchemaSummary } from "./readOnlyDbTool";
import {
  evaluateQuotaCheck,
  getAiQuotaConfig,
  getAiUsageStats,
  recordAiRequestLog,
  recordAiUsage,
  TokenUsageBreakdown,
} from "./aiQuotaService";

export const PREF_GEMINI_API_KEY = "ai_gemini_api_key";
export const PREF_GEMINI_MODEL = "ai_gemini_model";
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export const AVAILABLE_GEMINI_MODELS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (Free Tier, veloce — Consigliato)", freeTierEligible: true },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash (Free Tier)", freeTierEligible: true },
  { id: "gemini-3.5-pro", label: "Gemini 3.5 Pro (Paid Tier — analisi complesse)", freeTierEligible: false },
];

export interface AssistantChatMessage {
  role: "user" | "assistant";
  text: string;
}

export interface ExecutedQueryLog {
  sql: string;
  reason: string;
  rowCount?: number;
  truncated?: boolean;
  error?: string;
}

export interface AssistantReply {
  text: string;
  queriesExecuted: ExecutedQueryLog[];
  usage: TokenUsageBreakdown;
  durationMs: number;
}

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "get_database_schema",
        description:
          "Restituisce l'elenco completo delle tabelle SQLite e le relative definizioni CREATE TABLE del gestionale.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "run_read_only_sql",
        description:
          "Esegue una query SQLite SELECT (o WITH) in sola lettura sul database locale del gestionale e restituisce fino a 100 righe.",
        parameters: {
          type: "OBJECT",
          properties: {
            sql: {
              type: "STRING",
              description: "Query SQLite SELECT valida e sicura (sola lettura).",
            },
            reason: {
              type: "STRING",
              description: "Breve spiegazione in italiano di cosa verifica questa query.",
            },
          },
          required: ["sql", "reason"],
        },
      },
    ],
  },
];

const LIGHTWEIGHT_SYSTEM_INSTRUCTION =
  `Sei l'Assistente AI in sola lettura del gestionale desktop BricoClass ("Last"). Rispondi in italiano in modo cordiale, conciso e pratico. Puoi aiutare con DDT, numeri O.R., ordini ai fornitori, clienti, listini, preventivi, offerte e fatture.`;

const LIGHTWEIGHT_GREETING_PATTERN =
  /^(ciao|salve|buongiorno|buonasera|buonanotte|hey|hello|hi|grazie|grazie mille|ok|va bene|perfetto|ottimo|ricevuto|come stai|chi sei|cosa sai fare|cosa puoi fare|che sai fare|aiuto|help)(\s+(a tutti|assistente|last|bricoclass|ragazzi|mille))?$/i;

export function isLightweightConversationalMessage(text: string): boolean {
  const normalized = text
    .trim()
    .replace(/[!?.:,;]+$/g, "")
    .replace(/\s+/g, " ");
  if (!normalized || /\d/.test(normalized)) return false;
  return LIGHTWEIGHT_GREETING_PATTERN.test(normalized);
}

function buildSystemInstruction(schemaSummary: string): string {
  const today = new Date().toLocaleDateString("it-IT");
  return `Sei l'Assistente AI in sola lettura del gestionale desktop BricoClass ("Last").
Data odierna: ${today}.

REGOLE FONDAMENTALI:
1. Rispondi sempre in italiano chiaro, conciso e pratico.
2. Quando l'utente chiede informazioni su ordini, numeri O.R., DDT, fatture, clienti, preventivi, offerte, listini o qualsiasi dato aziendale, DEVI interrogare il database SQLite reale usando 'run_read_only_sql' prima di rispondere. Non inventare mai dati, codici, importi o risultati.
3. Hai solo accesso in SOLA LETTURA (SELECT / WITH). Non puoi modificare o eliminare dati.
4. Quando l'utente nomina un'azienda/soggetto (es. "Cartiere Carrara"), NON dare per scontato che sia solo un fornitore: cercalo sempre sia tra i **clienti / DDT** (\`ddt_documents.client_name\`, \`clients\`) sia tra i **fornitori / ordini** (\`orders.supplier_name\`, \`suppliers\`).
5. Se l'utente incolla una lista di numeri ordine, numeri O.R., codici articolo o nomi, confrontali tutti contro le tabelle pertinenti e riassumi chiaramente: trovati, mancanti ed eventuali duplicati/anomalie.
6. Formatta sempre i risultati in tabelle Markdown chiare ed essenziali.
7. **Collegamenti cliccabili:** quando citi un DDT specifico usa \`[[ddt:ID_O_NUMERO::DDT N]]\` (es. \`[[ddt:3197::DDT 3197]]\`); quando citi una sezione del gestionale usa \`[[page:MODULO::Nome Sezione]]\` (moduli disponibili: \`ddt-studio\`, \`ddt-list\`, \`ddt-archive\`, \`or-numbers\`, \`orders\`, \`clients\`, \`quotes\`, \`offers\`, \`notes\`, \`invoices\`, \`price-lists\`, \`client-lists\`, \`supplier-price-lists\`). Non usare il carattere \`|\` dentro \`[[...]]\`.

MAPPA COMPLETA DEL DOMINIO GESTIONALE (TUTTE LE SEZIONI):
- **DDT & Numeri O.R. (\`ddt_documents\`, \`ddt_items\`, \`ddt_logs\`):**
  - \`ddt_documents.client_name\`: nome del cliente (es. 'CARTIERE CARRARA').
  - \`ddt_documents.order_reference\`: **numero d'ordine del cliente / O.R.** sul DDT! Se l'utente chiede "quali numeri d'ordine mancano" per un cliente o per i DDT, cerca i DDT con \`order_reference IS NULL OR TRIM(order_reference) = ''\`, includendo \`doc_number\`, \`doc_date\`, \`destination_name\` e gli articoli da \`ddt_items\` (join \`ddt_items.ddt_id = ddt_documents.id\`).
  - \`ddt_logs\`: stato lavorazione/verifica dei numeri O.R.
  - Escludi sempre i DDT eliminati con \`deleted_at IS NULL\` (salvo richiesta sul cestino).
  - Per il **fatturato** dei DDT usa \`total_taxable_subunits / 100000.0\` (imponibile, coerente con la Dashboard) e, se utile, riporta anche \`total_document_subunits / 100000.0\` (totale IVA inclusa) specificando sempre la differenza; escludi bozze e annullati con \`COALESCE(status, '') NOT IN ('bozza', 'annullato') AND doc_number IS NOT NULL\` (salvo richiesta specifica).
  - \`doc_date\` può essere in formato \`YYYY-MM-DD\` o \`DD/MM/YYYY\`: per filtrare un mese/anno usa entrambi i formati (es. \`(doc_date LIKE '2026-12-%' OR doc_date LIKE '%/12/2026')\`).
- **Ordini ai Fornitori (\`orders\`, \`suppliers\`, \`order_audit_logs\`):**
  - Ordini di acquisto verso fornitori (\`supplier_name\`, \`article_code\`, \`description\`, \`quantity\`, \`price\`, \`order_date\`, \`ordered_date\`, \`is_archived\`). Escludi eliminati con \`COALESCE(is_deleted, 0) = 0\`.
- **Clienti (\`clients\`):** anagrafica clienti (P.IVA, codice fiscale, SDI, indirizzi, destinazioni). Escludi eliminati con \`deleted_at IS NULL\`.
- **Listini (\`listino_generale\`, \`listini_clienti\`, \`products\`, \`supplier_price_list_files\`, \`supplier_price_list_items\`, \`listini_prezzi_log\`):** listino generale, listini personalizzati per cliente, listini fornitori importati da Excel e storico modifiche prezzi.
- **Preventivi (\`quotes\`, \`quote_items\`, \`quote_favorite_items\`, \`quotes_trash\`):** preventivi emessi ai clienti e relative righe/articoli.
- **Offerte & Note (\`offers\`, \`offers_trash\`, \`notes\`, \`notes_trash\`):** offerte commerciali e note operative.
- **Fatture Elettroniche (\`supplier_invoices\`, \`supplier_invoice_items\`):** fatture fornitori importate e relative righe articolo/IVA.
- **Importi (\`*_subunits\`):** tutte le colonne \`*_subunits\` (\`ddt_documents\`, \`ddt_items\`, \`quotes\`, \`quote_items\`, \`products\`, ecc.) sono salvate in **centimillesimi di euro** (5 decimali, fattore \`100000.0\`). Per ottenere il valore in € **dividi SEMPRE per \`100000.0\`** (es. \`total_taxable_subunits / 100000.0\`), **MAI per \`100.0\`**.

SCHEMA ATTUALE DEL DATABASE LOCALE SQLITE:
${schemaSummary}`;
}

class GeminiApiError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface GeminiCallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  onRetry?: (info: {
    attempt: number;
    maxRetries: number;
    waitSec: number;
    reason: string;
  }) => void;
}

const DEFAULT_GEMINI_TIMEOUT_MS = 90_000;

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) {
    return Promise.reject(new DOMException("Operazione annullata.", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(new DOMException("Operazione annullata.", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function callGeminiApi(
  apiKey: string,
  model: string,
  body: Record<string, unknown>,
  options?: GeminiCallOptions
): Promise<any> {
  const MAX_RETRIES = 4;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const externalSignal = options?.signal;
  let activeModel = model;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (externalSignal?.aborted) {
      throw new DOMException("Operazione annullata.", "AbortError");
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;
    const attemptController = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => attemptController.abort();
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    const timeoutId = setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, timeoutMs);

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(body),
        signal: attemptController.signal,
      });
    } catch (err) {
      if (externalSignal?.aborted) {
        throw new DOMException("Operazione annullata.", "AbortError");
      }
      if (timedOut) {
        throw new GeminiApiError(
          504,
          `Timeout richiesta Gemini dopo ${Math.round(timeoutMs / 1000)}s. Riprova.`
        );
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }

    if (res.ok) {
      return res.json();
    }

    let detail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || detail;
    } catch {
      // ignore parse error
    }

    if (res.status === 429 && attempt < MAX_RETRIES) {
      // Se un modello Free Tier ha raggiunto il limite al minuto, ruota subito sull'altro modello Free Tier prima di aspettare
      if (attempt === 0 && activeModel === "gemini-3.5-flash-lite") {
        activeModel = "gemini-3.5-flash";
        options?.onRetry?.({
          attempt: attempt + 1,
          maxRetries: MAX_RETRIES,
          waitSec: 1,
          reason: "HTTP 429 — cambio modello",
        });
        await abortableSleep(400, externalSignal);
        continue;
      }
      if (attempt === 0 && activeModel === "gemini-3.5-flash") {
        activeModel = "gemini-3.5-flash-lite";
        options?.onRetry?.({
          attempt: attempt + 1,
          maxRetries: MAX_RETRIES,
          waitSec: 1,
          reason: "HTTP 429 — cambio modello",
        });
        await abortableSleep(400, externalSignal);
        continue;
      }
      const retryMatch = detail.match(/retry in\s+([\d.]+)s/i);
      const waitSec = retryMatch ? Math.min(45, Math.ceil(Number(retryMatch[1])) + 1) : 15;
      options?.onRetry?.({
        attempt: attempt + 1,
        maxRetries: MAX_RETRIES,
        waitSec,
        reason: "HTTP 429",
      });
      await abortableSleep(waitSec * 1000, externalSignal);
      continue;
    }

    if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < MAX_RETRIES) {
      if (res.status === 503) {
        activeModel =
          activeModel === "gemini-3.5-flash-lite"
            ? "gemini-3.5-flash"
            : "gemini-3.5-flash-lite";
      }
      const waitMs = 1200 * (attempt + 1);
      options?.onRetry?.({
        attempt: attempt + 1,
        maxRetries: MAX_RETRIES,
        waitSec: Math.ceil(waitMs / 1000),
        reason: `HTTP ${res.status}`,
      });
      await abortableSleep(waitMs, externalSignal);
      continue;
    }

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new GeminiApiError(
        res.status,
        `API Key Gemini non valida o non autorizzata (${detail}). Controlla Impostazioni -> Assistente AI.`
      );
    }
    if (res.status === 429) {
      throw new GeminiApiError(
        429,
        `Limite richieste Gemini raggiunto (429). Riprova tra qualche secondo. (${detail})`
      );
    }
    if (res.status === 503) {
      throw new GeminiApiError(
        503,
        `Server Google Gemini temporaneamente sovraccarichi (503). Riprova tra qualche secondo. (${detail})`
      );
    }
    throw new GeminiApiError(res.status, `Errore Gemini API (${res.status}): ${detail}`);
  }
}

export async function getGeminiConfig(): Promise<{ apiKey: string; model: string }> {
  const apiKey = (await AppPreferencesService.getPreference(PREF_GEMINI_API_KEY, "")) || "";
  const rawModel = (await AppPreferencesService.getPreference(PREF_GEMINI_MODEL, DEFAULT_GEMINI_MODEL)) || DEFAULT_GEMINI_MODEL;
  const trimmedModel = rawModel.trim();
  const isKnownModel = AVAILABLE_GEMINI_MODELS.some((m) => m.id === trimmedModel);
  return { apiKey: apiKey.trim(), model: isKnownModel ? trimmedModel : DEFAULT_GEMINI_MODEL };
}

export async function testGeminiConnection(apiKey: string, model: string): Promise<string> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error("Inserisci prima una API Key Google Gemini.");
  }
  const activeModel = model || DEFAULT_GEMINI_MODEL;
  const start = Date.now();
  try {
    const data = await callGeminiApi(trimmedKey, activeModel, {
      contents: [{ role: "user", parts: [{ text: "Rispondi solo con: OK" }] }],
      generationConfig: { maxOutputTokens: 16 },
    });
    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!reply) {
      throw new Error("Risposta vuota dal modello Gemini.");
    }
    const meta = data?.usageMetadata;
    const p = Number(meta?.promptTokenCount || 0);
    const o = Number(meta?.candidatesTokenCount || 0);
    const t = Number(meta?.totalTokenCount || p + o);
    await recordAiRequestLog({
      model: activeModel,
      success: true,
      durationMs: Date.now() - start,
      promptTokens: p,
      outputTokens: o,
      totalTokens: t,
    });
    return String(reply).trim();
  } catch (err: unknown) {
    await recordAiRequestLog({
      model: activeModel,
      success: false,
      errorCode: err instanceof GeminiApiError ? String(err.statusCode) : "ERR",
      errorMessage: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - start,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });
    throw err;
  }
}

export async function askGeminiAssistant(history: AssistantChatMessage[]): Promise<AssistantReply> {
  const { apiKey, model } = await getGeminiConfig();
  if (!apiKey) {
    throw new Error("API Key Google Gemini non configurata. Vai in Impostazioni -> Assistente AI per inserirla.");
  }

  const [quotaConfig, currentStats] = await Promise.all([getAiQuotaConfig(), getAiUsageStats()]);
  if (quotaConfig.freeOnlyGuardEnabled) {
    const modelMeta = AVAILABLE_GEMINI_MODELS.find((m) => m.id === model);
    if (modelMeta && !modelMeta.freeTierEligible) {
      throw new Error(
        `Blocco sicurezza €0 attivo: il modello "${model}" è solo Paid Tier. Seleziona un modello Flash in Impostazioni -> Assistente AI oppure disattiva il blocco.`
      );
    }
    const check = evaluateQuotaCheck(currentStats, quotaConfig);
    if (!check.allowed) {
      throw new Error(check.reason || "Limite quota giornaliera raggiunto.");
    }
  }

  const start = Date.now();
  const lastUserMessage = [...history].reverse().find((m) => m.role === "user")?.text || "";
  const isLightweight = isLightweightConversationalMessage(lastUserMessage);
  const systemInstruction = isLightweight
    ? LIGHTWEIGHT_SYSTEM_INSTRUCTION
    : buildSystemInstruction(await getDatabaseSchemaSummary());
  const queriesExecuted: ExecutedQueryLog[] = [];
  const totalUsage: TokenUsageBreakdown = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };

  const accumulateUsage = (response: any) => {
    const meta = response?.usageMetadata;
    if (!meta) return;
    const p = Number(meta.promptTokenCount || 0);
    const o = Number(meta.candidatesTokenCount || 0);
    const t = Number(meta.totalTokenCount || p + o);
    totalUsage.promptTokens += p;
    totalUsage.outputTokens += o;
    totalUsage.totalTokens += t;
  };

  const contents: Array<{ role: string; parts: any[] }> = history.map((msg) => ({
    role: msg.role === "assistant" ? "model" : "user",
    parts: [{ text: msg.text }],
  }));

  const MAX_TURNS = 8;
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const requestBody: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          temperature: 0.2,
        },
      };
      if (!isLightweight) {
        requestBody.tools = GEMINI_TOOLS;
      }
      const response = await callGeminiApi(apiKey, model, requestBody);
      accumulateUsage(response);

      const candidate = response?.candidates?.[0];
      const parts: any[] = candidate?.content?.parts || [];
      if (parts.length === 0) {
        throw new Error("Il modello non ha restituito alcuna risposta.");
      }

      const functionCalls = parts.filter((p) => p.functionCall);
      if (functionCalls.length === 0) {
        const text = parts
          .map((p) => p.text || "")
          .join("\n")
          .trim();
        const durationMs = Date.now() - start;
        await recordAiUsage(totalUsage);
        await recordAiRequestLog({
          model,
          success: true,
          durationMs,
          ...totalUsage,
        });
        return {
          text: text || "Nessuna risposta testuale ricevuta.",
          queriesExecuted,
          usage: totalUsage,
          durationMs,
        };
      }

      contents.push({ role: "model", parts });

      const responseParts: any[] = [];
      for (const part of functionCalls) {
        const fnName = part.functionCall.name;
        const args = part.functionCall.args || {};

        if (fnName === "get_database_schema") {
          const schema = await getDatabaseSchemaSummary();
          responseParts.push({
            functionResponse: {
              name: fnName,
              response: { schema },
            },
          });
        } else if (fnName === "run_read_only_sql") {
          const sql = String(args.sql || "");
          const reason = String(args.reason || "Verifica database");
          const result = await executeReadOnlySql(sql);
          queriesExecuted.push({
            sql,
            reason,
            rowCount: result.rowCount,
            truncated: result.truncated,
            error: result.error,
          });
          responseParts.push({
            functionResponse: {
              name: fnName,
              response: result,
            },
          });
        } else {
          responseParts.push({
            functionResponse: {
              name: fnName,
              response: { error: `Funzione sconosciuta: ${fnName}` },
            },
          });
        }
      }

      contents.push({ role: "user", parts: responseParts });
    }

    const durationMs = Date.now() - start;
    await recordAiUsage(totalUsage);
    await recordAiRequestLog({
      model,
      success: true,
      durationMs,
      ...totalUsage,
    });
    return {
      text: "Ho raggiunto il limite massimo di passaggi per questa richiesta. Prova a riformularla in modo più specifico.",
      queriesExecuted,
      usage: totalUsage,
      durationMs,
    };
  } catch (err: unknown) {
    if (totalUsage.totalTokens > 0) {
      await recordAiUsage(totalUsage);
    }
    await recordAiRequestLog({
      model,
      success: false,
      errorCode: err instanceof GeminiApiError ? String(err.statusCode) : "ERR",
      errorMessage: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - start,
      ...totalUsage,
    });
    throw err;
  }
}
