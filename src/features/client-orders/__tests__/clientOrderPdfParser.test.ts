import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  arrayBufferToBase64,
  computeBufferHash,
  extractClientOrderFromPdfBase64,
  normalizeExtractedOrder,
  normalizeIsoDate,
  parseLocalizedNumber,
} from "../services/clientOrderPdfParser";
import {
  cleanOrderItemDescription,
  computeDynamicOrderStatus,
  doItemDescriptionsMatch,
  extractPureDdtCitations,
  extractQuoteCodesFromOrder,
  isDdtDateCompatibleWithOrder,
} from "../services/clientOrdersRepository";

vi.mock("@/features/ai-assistant/services/geminiAssistantService", () => ({
  AVAILABLE_GEMINI_MODELS: [
    { id: "gemini-3.5-flash-lite", label: "Flash-Lite", freeTierEligible: true },
  ],
  getGeminiConfig: vi.fn(async () => ({
    apiKey: "test-key",
    model: "gemini-3.5-flash-lite",
  })),
  callGeminiApi: vi.fn(),
}));

vi.mock("@/features/ai-assistant/services/aiQuotaService", () => ({
  getAiQuotaConfig: vi.fn(async () => ({ freeOnlyGuardEnabled: true })),
  getAiUsageStats: vi.fn(async () => ({})),
  evaluateQuotaCheck: vi.fn(() => ({ allowed: true })),
  recordAiUsage: vi.fn(async () => undefined),
  recordAiRequestLog: vi.fn(async () => undefined),
}));

import { callGeminiApi } from "@/features/ai-assistant/services/geminiAssistantService";

describe("clientOrderPdfParser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes Italian and ISO dates correctly", () => {
    expect(normalizeIsoDate("10.12.2026")).toBe("2026-12-10");
    expect(normalizeIsoDate("09/12/26")).toBe("2026-12-09");
    expect(normalizeIsoDate("2026-12-15")).toBe("2026-12-15");
    expect(normalizeIsoDate("")).toBe("");
  });

  it("parses Italian and English localized numbers", () => {
    expect(parseLocalizedNumber("1.250,50")).toBe(1250.5);
    expect(parseLocalizedNumber("48,00")).toBe(48);
    expect(parseLocalizedNumber("1,234.56")).toBe(1234.56);
    expect(parseLocalizedNumber(48)).toBe(48);
  });

  it("computes deterministic hash and base64 from ArrayBuffer", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]).buffer; // %PDF
    expect(arrayBufferToBase64(bytes)).toBe("JVBERg==");
    const hash1 = await computeBufferHash(bytes);
    const hash2 = await computeBufferHash(bytes);
    expect(hash1).toBe(hash2);
    expect(hash1.length).toBeGreaterThan(8);
  });

  it("normalizes extracted order with fallback delivery date from items", () => {
    const normalized = normalizeExtractedOrder({
      clientName: "WEPA ITALIA SRL",
      orderNumber: "22479444",
      orderDate: "10.12.2026",
      mentionedDdt: "3212",
      items: [
        {
          description: "lucchetto e 20 chiavi ddt 3212 del 7/12",
          quantity: "1.0000",
          unit: "EA",
          unitPrice: "48,00",
          requestedDeliveryDate: "10.12.2026",
        },
      ],
    });

    expect(normalized.clientName).toBe("WEPA ITALIA SRL");
    expect(normalized.orderDate).toBe("2026-12-10");
    expect(normalized.requestedDeliveryDate).toBe("2026-12-10");
    expect(normalized.totalNet).toBe(48);
    expect(normalized.mentionedDdt).toBe("3212");
    expect(normalized.items).toHaveLength(1);
    expect(normalized.items[0].totalAmount).toBe(48);
  });

  it("calls Gemini with inlineData application/pdf and parses JSON response", async () => {
    vi.mocked(callGeminiApi).mockResolvedValueOnce({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  clientName: "Carrara Lab Srl",
                  destinationName: "CL20 Carrara LAB.",
                  orderNumber: "4500134941",
                  customerRef: "RDA_0011885236",
                  orderDate: "09/12/26",
                  requestedDeliveryDate: "16/12/26",
                  totalNet: "248,06",
                  items: [
                    {
                      lineNumber: 10,
                      articleCode: "001",
                      description: "Materiale vario",
                      quantity: 2,
                      unit: "PZ",
                      unitPrice: 124.03,
                      totalAmount: 248.06,
                    },
                  ],
                }),
              },
            ],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 100,
        candidatesTokenCount: 50,
        totalTokenCount: 150,
      },
    });

    const result = await extractClientOrderFromPdfBase64({
      base64: "JVBERg==",
      filename: "4500134941.pdf",
    });

    expect(callGeminiApi).toHaveBeenCalledTimes(1);
    const bodyArg = vi.mocked(callGeminiApi).mock.calls[0][2] as any;
    expect(bodyArg.contents[0].parts[0].inlineData).toEqual({
      mimeType: "application/pdf",
      data: "JVBERg==",
    });
    expect(result.clientName).toBe("Carrara Lab Srl");
    expect(result.orderNumber).toBe("4500134941");
    expect(result.orderDate).toBe("2026-12-09");
    expect(result.requestedDeliveryDate).toBe("2026-12-16");
    expect(result.totalNet).toBe(248.06);
  });

  it("computes dynamic order status from item delivery quantities", () => {
    expect(
      computeDynamicOrderStatus([
        { quantity: 2, delivered_quantity: 0 },
        { quantity: 5, delivered_quantity: 0 },
      ])
    ).toBe("da_consegnare");

    expect(
      computeDynamicOrderStatus([
        { quantity: 2, delivered_quantity: 2 },
        { quantity: 5, delivered_quantity: 0 },
      ])
    ).toBe("parziale");

    expect(
      computeDynamicOrderStatus([
        { quantity: 2, delivered_quantity: 2 },
        { quantity: 5, delivered_quantity: 5 },
      ])
    ).toBe("consegnato");
  });

  it("strips Centro di costo and matches order items against DDT items", () => {
    expect(
      cleanOrderItemDescription(
        "BOMBOLETTE SPRAY STUCCO RIEMPITIVO Centro di costo LUC40300 GENERALE PRODUZIONE CV3"
      )
    ).toBe("BOMBOLETTE SPRAY STUCCO RIEMPITIVO");

    expect(
      doItemDescriptionsMatch(
        "BOMBOLETTE SPRAY STUCCO RIEMPITIVO Centro di costo LUC40300 GENERALE PRODUZIONE CV3",
        "BOMBOLETTE SPRAY STUCCO RIEMPITIVO"
      )
    ).toBe(true);

    expect(
      doItemDescriptionsMatch(
        "lucchetto e 20 chiavi ddt 3212 del 7/12",
        "LUCCHETTO E 20 CHIAVI"
      )
    ).toBe(true);

    expect(
      doItemDescriptionsMatch(
        "BOMBOLETTE SPRAY RAL 5015 Centro di costo LUC40300",
        "GUANTI IN LATTICE MIS XL"
      )
    ).toBe(false);
  });

  it("distinguishes quote codes (YYYY.NNN) from DDT numbers", () => {
    const order = {
      linked_ddt_numbers: "2026.032",
      notes: "Ns codice SDI: MJ1OYNU rif. doc. 2026.032 del 11-12-2026",
      items: [],
    };
    expect(extractQuoteCodesFromOrder(order)).toEqual(["2026.032"]);
    expect(extractPureDdtCitations(order.linked_ddt_numbers)).toEqual([]);
    expect(extractPureDdtCitations("3212, 2026.032")).toEqual(["3212"]);
  });

  it("filters DDT dates with rolling window including cross-year arrears", () => {
    // Ordine 11/12/2026: esclude DDT 25/10/2025 (-412 gg), accetta DDT 10/12/2026 (-1 gg)
    expect(isDdtDateCompatibleWithOrder("2025-10-25", "2026-12-11")).toBe(false);
    expect(isDdtDateCompatibleWithOrder("2026-12-10", "2026-12-11")).toBe(true);

    // Ordine arretrato di fine anno (20/12/2025) consegnato a inizio anno nuovo (15/01/2026)
    expect(isDdtDateCompatibleWithOrder("2026-01-15", "2025-12-20")).toBe(true);
  });
});
