import {
  AVAILABLE_GEMINI_MODELS,
  callGeminiApi,
  getGeminiConfig,
  type GeminiCallOptions,
} from "@/features/ai-assistant/services/geminiAssistantService";
import {
  evaluateQuotaCheck,
  getAiQuotaConfig,
  getAiUsageStats,
  recordAiRequestLog,
  recordAiUsage,
} from "@/features/ai-assistant/services/aiQuotaService";
import type { ExtractedClientOrder, ExtractedClientOrderItem } from "../types/clientOrder";

const EXTRACTION_PROMPT = `Sei un sistema di estrazione dati contabili e logistici per l'azienda "Ferramenta Brico Class S.A.S." (fornitore).
Analizza il PDF allegato, che è un Ordine d'Acquisto (Purchase Order) inviato da un CLIENTE a Brico Class.

REGOLE CRITICHE:
1. "clientName": è l'azienda CLIENTE che ha emesso l'ordine (es. "WEPA ITALIA SRL", "Carrara Lab Srl", "Cartiere Carrara Spa", ecc.). NON mettere mai "Brico Class" come clientName!
2. "destinationName": indirizzo o stabilimento di consegna / "Ship To" / "Destinazione Merce" (es. "WEPA Italia SRL - Località Salanetti, Capannori (LU)" oppure "CL20 Carrara LAB.").
3. "orderNumber": il numero principale dell'ordine (es. "22479444" oppure "4500134941"). Se ha suffissi tipo "22479444 - 000 - OP", estrai "22479444".
4. "customerRef": eventuale riferimento interno del cliente (es. "RDA_0011885236", commessa, reparto/stabilimento "330LUC").
5. Date ("orderDate", "requestedDeliveryDate", item "requestedDeliveryDate"): convertile sempre nel formato ISO "YYYY-MM-DD" (es. "10.12.2026" -> "2026-12-10", "09/12/26" -> "2026-12-09"). Se non presente, usa "".
6. Numeri ("quantity", "unitPrice", "totalAmount", "totalNet", "totalGross"): numeri decimali puri (es. 48.00, 1.5). Attenzione ai formati italiani (virgola decimale "1.250,50" -> 1250.5).
7. "mentionedDdt": se nel testo o nelle righe viene citato un DDT già emesso (es. "ddt 3212 del 7/12"), estrai il numero (es. "3212"), altrimenti "". NON inserire qui numeri di preventivo nel formato ANNO.NUMERO (es. "2026.032").
8. "mentionedQuote": se nel testo o nelle note viene citato un nostro preventivo nel formato ANNO.NUMERO (es. "rif. doc. 2026.032" o "preventivo 2026.032"), estrai "2026.032", altrimenti "".
9. "items": estrai TUTTE le righe articolo presenti su tutte le pagine del PDF. Non saltare nessuna riga e non inventare righe.

Restituisci ESCLUSIVAMENTE un oggetto JSON valido con questa esatta struttura:
{
  "clientName": "string",
  "destinationName": "string",
  "orderNumber": "string",
  "customerRef": "string",
  "orderDate": "YYYY-MM-DD o stringa vuota",
  "requestedDeliveryDate": "YYYY-MM-DD o stringa vuota",
  "totalNet": 0,
  "totalGross": 0,
  "currency": "EUR",
  "paymentTerms": "string",
  "notes": "string",
  "mentionedDdt": "string",
  "mentionedQuote": "string",
  "items": [
    {
      "lineNumber": 1,
      "articleCode": "string",
      "description": "string",
      "quantity": 1,
      "unit": "PZ",
      "unitPrice": 0,
      "discountPct": "string (es. '4' o '10+5', oppure '0' se nessuno sconto)",
      "totalAmount": 0,
      "requestedDeliveryDate": "YYYY-MM-DD o stringa vuota",
      "notes": "string"
    }
  ]
}`;

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function computeBufferHash(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Fallback deterministico per ambienti di test senza WebCrypto
  const bytes = new Uint8Array(buffer);
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fnv-${(hash >>> 0).toString(16)}-${bytes.length}`;
}

export function normalizeIsoDate(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const dmyMatch = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, "0");
    const month = dmyMatch[2].padStart(2, "0");
    let year = dmyMatch[3];
    if (year.length === 2) {
      year = Number(year) >= 70 ? `19${year}` : `20${year}`;
    }
    return `${year}-${month}-${day}`;
  }
  return value;
}

export function parseLocalizedNumber(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : 0;
  }
  const str = String(raw ?? "").trim();
  if (!str) return 0;

  let cleaned = str.replace(/[^\d.,-]/g, "");
  if (!cleaned) return 0;

  if (cleaned.includes(",") && cleaned.includes(".")) {
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (cleaned.includes(",")) {
    cleaned = cleaned.replace(",", ".");
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

export function normalizeExtractedOrder(raw: any): ExtractedClientOrder {
  const rawItems = Array.isArray(raw?.items) ? raw.items : [];
  const items: ExtractedClientOrderItem[] = rawItems.map((item: any, idx: number) => {
    const quantity = parseLocalizedNumber(item?.quantity);
    const unitPrice = parseLocalizedNumber(item?.unitPrice);
    const rawDiscount = String(item?.discountPct ?? "")
      .trim()
      .replace(/%/g, "")
      .replace(/,/g, ".");
    const parsedTotal = parseLocalizedNumber(item?.totalAmount);
    const totalAmount = parsedTotal || Number((quantity * unitPrice).toFixed(2));
    return {
      lineNumber: Number(item?.lineNumber) > 0 ? Number(item.lineNumber) : idx + 1,
      articleCode: String(item?.articleCode ?? "").trim(),
      description: String(item?.description ?? "").trim() || `Articolo riga ${idx + 1}`,
      quantity: quantity || 0,
      unit: String(item?.unit ?? "").trim() || "PZ",
      unitPrice,
      discountPct: rawDiscount && rawDiscount !== "0" ? rawDiscount : "0",
      totalAmount,
      requestedDeliveryDate: normalizeIsoDate(item?.requestedDeliveryDate),
      notes: String(item?.notes ?? "").trim(),
    };
  });

  const headerDelivery = normalizeIsoDate(raw?.requestedDeliveryDate);
  const earliestItemDelivery =
    items
      .map((i) => i.requestedDeliveryDate)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()[0] || "";

  const computedNet = items.reduce((acc, item) => acc + item.totalAmount, 0);
  const totalNet = parseLocalizedNumber(raw?.totalNet) || Number(computedNet.toFixed(2));
  const totalGross = parseLocalizedNumber(raw?.totalGross);

  return {
    clientName: String(raw?.clientName ?? "").trim() || "Cliente sconosciuto",
    destinationName: String(raw?.destinationName ?? "").trim(),
    orderNumber: String(raw?.orderNumber ?? "").trim() || "SENZA-NUMERO",
    customerRef: String(raw?.customerRef ?? "").trim(),
    orderDate: normalizeIsoDate(raw?.orderDate),
    requestedDeliveryDate: headerDelivery || earliestItemDelivery,
    totalNet,
    totalGross,
    currency: String(raw?.currency ?? "EUR").trim() || "EUR",
    paymentTerms: String(raw?.paymentTerms ?? "").trim(),
    notes: String(raw?.notes ?? "").trim(),
    mentionedDdt: String(raw?.mentionedDdt ?? "").trim(),
    mentionedQuote: String(raw?.mentionedQuote ?? "").trim(),
    items,
  };
}

export async function extractClientOrderFromPdfBase64(params: {
  base64: string;
  filename: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onRetry?: GeminiCallOptions["onRetry"];
}): Promise<ExtractedClientOrder> {
  const { apiKey, model } = await getGeminiConfig();
  if (!apiKey) {
    throw new Error(
      "API Key Google Gemini non configurata. Vai in Impostazioni -> Assistente AI per inserirla."
    );
  }

  const [quotaConfig, currentStats] = await Promise.all([getAiQuotaConfig(), getAiUsageStats()]);
  if (quotaConfig.freeOnlyGuardEnabled) {
    const modelMeta = AVAILABLE_GEMINI_MODELS.find((m) => m.id === model);
    if (modelMeta && !modelMeta.freeTierEligible) {
      throw new Error(
        `Blocco sicurezza €0 attivo: il modello "${model}" è solo Paid Tier. Seleziona un modello Flash in Impostazioni -> Assistente AI.`
      );
    }
    const check = evaluateQuotaCheck(currentStats, quotaConfig);
    if (!check.allowed) {
      throw new Error(check.reason || "Limite quota giornaliera Gemini raggiunto.");
    }
  }

  const start = Date.now();
  try {
    const data = await callGeminiApi(
      apiKey,
      model,
      {
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType: "application/pdf",
                  data: params.base64,
                },
              },
              {
                text: `${EXTRACTION_PROMPT}\n\nNome file PDF: ${params.filename}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      },
      {
        signal: params.signal,
        timeoutMs: params.timeoutMs,
        onRetry: params.onRetry,
      }
    );

    const meta = data?.usageMetadata;
    const p = Number(meta?.promptTokenCount || 0);
    const o = Number(meta?.candidatesTokenCount || 0);
    const t = Number(meta?.totalTokenCount || p + o);

    if (t > 0) {
      await recordAiUsage({ promptTokens: p, outputTokens: o, totalTokens: t });
    }
    await recordAiRequestLog({
      model,
      success: true,
      durationMs: Date.now() - start,
      promptTokens: p,
      outputTokens: o,
      totalTokens: t,
    });

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error("Risposta vuota da Gemini durante la lettura del PDF.");
    }

    const cleanedJson = String(rawText)
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();

    const parsed = JSON.parse(cleanedJson);
    return normalizeExtractedOrder(parsed);
  } catch (err: unknown) {
    await recordAiRequestLog({
      model,
      success: false,
      errorCode: "PDF_PARSE_ERR",
      errorMessage: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - start,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });
    throw err;
  }
}

export async function extractClientOrderFromFile(file: File): Promise<{
  extracted: ExtractedClientOrder;
  sourceHash: string;
}> {
  const buffer = await file.arrayBuffer();
  const [base64, sourceHash] = await Promise.all([
    Promise.resolve(arrayBufferToBase64(buffer)),
    computeBufferHash(buffer),
  ]);
  const extracted = await extractClientOrderFromPdfBase64({
    base64,
    filename: file.name,
  });
  return { extracted, sourceHash };
}
