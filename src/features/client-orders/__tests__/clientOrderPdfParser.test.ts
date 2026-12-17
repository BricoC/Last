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
  computeOrderItemDiscountPct,
  doItemDescriptionsMatch,
  doesOrderReferenceMatch,
  extractDdtNumbersFromOrder,
  extractPureDdtCitations,
  extractQuoteCodesFromOrder,
  isCumulativeDdtTotalMatch,
  isDdtDateCompatibleWithOrder,
} from "../services/clientOrdersRepository";
import {
  classifyOutlookPdfCandidate,
  parseClientDomainsInput,
} from "../services/outlookOrdersService";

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
        "BRICO DDT 3197 DILUENTE NITRO A.N. 5LT Centro di costo LUC40300 GENERALE PRODUZIONE CV1",
        "DILUENTE NITRO A.N. 5LT"
      )
    ).toBe(true);

    expect(
      extractDdtNumbersFromOrder({
        linked_ddt_numbers: "",
        notes: "",
        items: [
          {
            id: "1",
            order_id: "o1",
            line_number: 1,
            article_code: "",
            description: "BRICO DDT 3197 DILUENTE NITRO A.N. 5LT",
            quantity: 4,
            delivered_quantity: 0,
            unit: "NR",
            unit_price: 14.9,
            total_amount: 59.6,
            requested_delivery_date: "",
            notes: "",
          },
        ],
      })
    ).toEqual(["3197"]);

    expect(
      doItemDescriptionsMatch(
        "BOMBOLETTE SPRAY RAL 5015 Centro di costo LUC40300",
        "GUANTI IN LATTICE MIS XL"
      )
    ).toBe(false);

    // Tolleranza unità/formati ma rigida sui numeri (caso reale NASTRO CARTA MM50X50MT vs MM.50)
    expect(
      doItemDescriptionsMatch(
        "NASTRO CARTA MM50X50MT",
        "NASTRO CARTA MM.50"
      )
    ).toBe(true);

    // Piccole differenze ortografiche sulle parole (es. SUPERATTAK vs SUPERATTACK, MEMBRANACEIN vs MEMBRANACENJ)
    expect(doItemDescriptionsMatch("SUPERATTAK 3GR", "SUPERATTACK 3G")).toBe(true);
    expect(
      doItemDescriptionsMatch("PISTOLA ARIA A MEMBRANACEIN", "PISTOLA ARIA MEMBRANACENJ")
    ).toBe(true);

    // Plurali 4 lettere, abbreviazioni e S.N. su DDT (caso reale WEPA ord. 22477050 / DDT 3211)
    expect(
      doItemDescriptionsMatch(
        "Lame di ricambio per CP 30 Modello da 185mm Nome Produttore: Fornitore MATRICOLA: P800 Gruppo Capital: CG-6",
        "LAMA DI RICAMBIO P800"
      )
    ).toBe(true);
    expect(
      doItemDescriptionsMatch(
        "Tronchesi Pneumatiche CP 30 CP 30 185mm n°C9654 Nome Produttore: Fornitore MATRICOLA: CP 30 185mm n°C9654 Gruppo Capital: CG-4",
        "TRONCHESE PNEUM CP30 S.N.R5964"
      )
    ).toBe(true);

    // Abbreviazioni corte, S.N. con trattino e SFERA/SFERICA (caso reale Cartiere Carrara ord. 4500129659 / DDT 3009 & 3204)
    expect(
      doItemDescriptionsMatch(
        "Cerniera metallica universale ricambio p",
        "CERNIERA METALLIA UNIV"
      )
    ).toBe(true);
    expect(
      doItemDescriptionsMatch(
        "Smerigliatrice pneum. diritta rc 7058 700",
        "SMERIGLIATRICE PNEUM DRITTA RC7058 S.N.: A0052H-2026"
      )
    ).toBe(true);
    expect(
      doItemDescriptionsMatch(
        "Fresa forma cilindr.testa sferica 12x25x6",
        "FRESA FORMA CIL. T.SFERA 12X25X6"
      )
    ).toBe(true);
    expect(
      doItemDescriptionsMatch(
        "Fresa gambo d3 cilind. testa sferica",
        "FRESA GAMBO 3 CIL. T.SFERA"
      )
    ).toBe(true);

    // Numeri diversi NON devono mai matchare (viti 5x20 vs 5x30, Beta 10 vs 13, Loctite 638 vs 243)
    expect(doItemDescriptionsMatch("VITI TRUCIOLARI 5X20", "VITI TRUCIOLARI 5X30")).toBe(false);
    expect(doItemDescriptionsMatch("CHIAVE BETA 42 10MM", "CHIAVE BETA 42 13MM")).toBe(false);
    expect(doItemDescriptionsMatch("LOCTITE 638", "LOCTITE 243")).toBe(false);

    // Forme diverse sullo stesso tipo articolo NON devono matchare (es. ogiva punta tonda vs fiamma ogiva)
    expect(
      doItemDescriptionsMatch(
        "Fresa gambo d3 forma ogiva punta tonda",
        "FRESA GAMBO 3 FORMA FIAMMA  OGIVA"
      )
    ).toBe(false);
    expect(
      doItemDescriptionsMatch(
        "Fresa gambo d3 forma ogiva punta tonda",
        "FRESA GAMBO 3 FORMA CONICA P.TONDA"
      )
    ).toBe(false);

    // Varianti a lettera singola (es. Terry Unionbox B vs C vs D) non devono incrociarsi
    expect(
      doItemDescriptionsMatch(
        "Terry Unionbox B Rif. offerta 2026.035 del 15/12/26",
        "TERRY UNIONBOX C"
      )
    ).toBe(false);
    expect(
      doItemDescriptionsMatch(
        "Terry Unionbox B Rif. offerta 2026.035 del 15/12/26",
        "TERRY UNIONBOX B"
      )
    ).toBe(true);

    // Casi reali DDT 1362 ("KIT AGHI PER SCROSTATORE" vs "KIT AGHI PER RC5625") e DDT 2775 ("RASCHIETTI CV2 PIERI..." vs "RASCHIETTI")
    expect(
      doItemDescriptionsMatch("KIT AGHI PER SCROSTATORE", "KIT AGHI PER RC5625")
    ).toBe(true);
    expect(
      doItemDescriptionsMatch(
        "RASCHIETTI CV2 PIERI\nda consegnare rimanenti 4 pezzi\n\nCentro di costo LUC40200\nGENERALI PRODUZIONE CV2",
        "RASCHIETTI "
      )
    ).toBe(true);

    // Ordine cumulativo a consuntivo da DDT (es. WEPA "bidoni e fascette ddt.3239 10/12/26" € 110 == DDT 3239 € 110)
    expect(
      isCumulativeDdtTotalMatch(
        {
          total_net: 110,
          linked_ddt_numbers: "3239",
          notes: "",
          items: [
            {
              id: "1",
              order_id: "o1",
              line_number: 1,
              article_code: "5018",
              description: "bidoni e fascette ddt.3239 10/12/26",
              quantity: 1,
              delivered_quantity: 0,
              unit: "EA",
              unit_price: 110,
              total_amount: 110,
              requested_delivery_date: "",
              notes: "",
            },
          ],
        },
        [
          {
            id: "d1",
            doc_number: "3239",
            doc_date: "2026-12-10",
            client_name: "WEPA ITALIA",
            order_reference: "",
            total_taxable: 110,
          },
        ]
      )
    ).toBe(true);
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

  it("classifies Outlook PDFs by client domain and smart scan rules", () => {
    const domains = parseClientDomainsInput("cartierecarrara.com, wepa.eu");
    expect(domains).toEqual(["cartierecarrara.com", "wepa.eu"]);

    // Vero ordine WEPA (anche se cita DDT nell'oggetto)
    const wepaOrder = classifyOutlookPdfCandidate({
      senderEmail: "matteo.nobili@wepa.eu",
      senderName: "Nobili, Matteo",
      subject: "22480473 OP BRICO CLASS - ORDINE COME DA DDT N. 3210 del 7/12",
      filename: "22480473 OP BRICO CLASS.pdf",
      allowedDomains: domains,
      useDomainFilter: true,
      useSmartScan: true,
    });
    expect(wepaOrder.classification).toBe("likely_order");
    expect(wepaOrder.isStrongOrderMatch).toBe(true);

    // Preventivo mandato da un dominio cliente -> filtrato dallo scan intelligente
    const quotePdf = classifyOutlookPdfCandidate({
      senderEmail: "bruna.piacentini@cartierecarrara.com",
      senderName: "Bruna Piacentini",
      subject: "I: Offerta TERRY",
      filename: "Preventivo 2026.35 CARTIERE CARRARA.pdf",
      allowedDomains: domains,
      useDomainFilter: true,
      useSmartScan: true,
    });
    expect(quotePdf.classification).toBe("filtered_out");

    // Fornitore esterno -> filtrato dal dominio
    const supplierDdt = classifyOutlookPdfCandidate({
      senderEmail: "info@bullvit.it",
      senderName: "BULLVIT s.r.l.",
      subject: "DOCUMENTO di TRASPORTO N.19579",
      filename: "26BLV19579.PDF",
      allowedDomains: domains,
      useDomainFilter: true,
      useSmartScan: true,
    });
    expect(supplierDdt.classification).toBe("filtered_out");
  });

  it("computes effective discount percentage from explicit discount or unitPrice vs totalAmount", () => {
    expect(
      computeOrderItemDiscountPct({
        discountPct: "",
        quantity: 1,
        unitPrice: 9,
        totalAmount: 8.64,
      })
    ).toBe("4");

    expect(
      computeOrderItemDiscountPct({
        discountPct: "0",
        quantity: 3,
        unitPrice: 16.8,
        totalAmount: 48.38,
      })
    ).toBe("4");

    expect(
      computeOrderItemDiscountPct({
        discountPct: "10+5",
        quantity: 1,
        unitPrice: 100,
        totalAmount: 85.5,
      })
    ).toBe("10+5");

    expect(
      computeOrderItemDiscountPct({
        discountPct: "",
        quantity: 1,
        unitPrice: 9,
        totalAmount: 9,
      })
    ).toBe("0");
  });

  it("matches RDA customer_ref even with spaces and omitted leading zeros", () => {
    expect(doesOrderReferenceMatch("rda 11899050", "RDA_0011899050")).toBe(true);
    expect(doesOrderReferenceMatch("RDA_0011899050", "RDA_0011899050")).toBe(true);
    expect(doesOrderReferenceMatch("11899050", "RDA_0011899050")).toBe(true);
    expect(doesOrderReferenceMatch("rda 99999999", "RDA_0011899050")).toBe(false);
  });
});
