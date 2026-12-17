// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateReadOnlySql, executeReadOnlySql } from "../services/readOnlyDbTool";
import React from "react";
import { render } from "@testing-library/react";
import { evaluateQuotaCheck, normalizeUsageStats } from "../services/aiQuotaService";
import { deriveChatTitle } from "../services/aiChatHistoryService";
import { AssistantMarkdown } from "../components/AssistantMarkdown";

const { mockSelect, mockGetPreference, mockSetPreference } = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockGetPreference: vi.fn(),
  mockSetPreference: vi.fn(),
}));

vi.mock("@/shared/data-layer/database", () => ({
  getDatabase: async () => ({
    select: mockSelect,
  }),
}));

vi.mock("@/shared/services/appPreferencesService", () => ({
  AppPreferencesService: {
    getPreference: mockGetPreference,
    setPreference: mockSetPreference,
  },
}));

import { askGeminiAssistant } from "../services/geminiAssistantService";

describe("readOnlyDbTool", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("allows valid SELECT and WITH read-only queries", () => {
    expect(validateReadOnlySql("SELECT * FROM orders LIMIT 10;").valid).toBe(true);
    expect(
      validateReadOnlySql("WITH recent AS (SELECT id FROM orders) SELECT * FROM recent").valid
    ).toBe(true);
    // Forbidden words inside single-quoted string literals should still be allowed
    expect(
      validateReadOnlySql("SELECT * FROM orders WHERE notes LIKE '%delete%'").valid
    ).toBe(true);
  });

  it("rejects mutating, DDL, PRAGMA, and multi-statement queries", () => {
    expect(validateReadOnlySql("DELETE FROM orders").valid).toBe(false);
    expect(validateReadOnlySql("UPDATE orders SET supplier_name = 'X'").valid).toBe(false);
    expect(validateReadOnlySql("INSERT INTO orders VALUES ('1')").valid).toBe(false);
    expect(validateReadOnlySql("DROP TABLE orders").valid).toBe(false);
    expect(validateReadOnlySql("PRAGMA table_info(orders)").valid).toBe(false);
    expect(validateReadOnlySql("SELECT 1; DROP TABLE orders").valid).toBe(false);
    expect(validateReadOnlySql("").valid).toBe(false);
  });

  it("truncates results above 100 rows and reports truncated=true", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ id: i + 1 }));
    mockSelect.mockResolvedValueOnce(rows);

    const res = await executeReadOnlySql("SELECT id FROM orders");
    expect(res.success).toBe(true);
    expect(res.rowCount).toBe(120);
    expect(res.truncated).toBe(true);
    expect(res.rows?.length).toBe(100);
  });
});

describe("geminiAssistantService", () => {
  beforeEach(() => {
    mockGetPreference.mockImplementation(async (key: string) => {
      if (key === "ai_gemini_api_key") return "AIzaTestKey";
      if (key === "ai_gemini_model") return "gemini-3.5-flash-lite";
      return "";
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("executes Gemini function calling loop against read-only SQLite and returns final answer", async () => {
    // 1. Schema query from getDatabaseSchemaSummary
    mockSelect.mockResolvedValueOnce([
      { name: "orders", sql: "CREATE TABLE orders (id TEXT PRIMARY KEY, description TEXT)" },
    ]);
    // 2. Query executed by run_read_only_sql tool call
    mockSelect.mockResolvedValueOnce([{ id: "1", description: "VITE M6" }]);

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, totalTokenCount: 1100 },
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: {
                      name: "run_read_only_sql",
                      args: {
                        sql: "SELECT id, description FROM orders LIMIT 5",
                        reason: "Verifica ordini presenti",
                      },
                    },
                  },
                ],
              },
            },
          ],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 150, totalTokenCount: 1350 },
          candidates: [
            {
              content: {
                parts: [{ text: "Ho trovato 1 ordine: VITE M6." }],
              },
            },
          ],
        }),
      } as Response);

    const reply = await askGeminiAssistant([{ role: "user", text: "Controlla gli ordini" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(reply.text).toBe("Ho trovato 1 ordine: VITE M6.");
    expect(reply.usage).toEqual({
      promptTokens: 2200,
      outputTokens: 250,
      totalTokens: 2450,
    });
    expect(mockSetPreference).toHaveBeenCalled();
    expect(reply.queriesExecuted).toHaveLength(1);
    expect(reply.queriesExecuted[0]).toMatchObject({
      sql: "SELECT id, description FROM orders LIMIT 5",
      reason: "Verifica ordini presenti",
      rowCount: 1,
    });
  });

  it("blocks paid-only models and exceeded daily quotas when freeOnlyGuardEnabled is true", async () => {
    const stats = normalizeUsageStats(null);
    expect(
      evaluateQuotaCheck(
        { ...stats, dailyRequests: 250 },
        { freeOnlyGuardEnabled: true, dailyRequestLimit: 250, dailyTokenLimit: 250000 }
      ).allowed
    ).toBe(false);

    mockGetPreference.mockImplementation(async (key: string) => {
      if (key === "ai_gemini_api_key") return "AIzaTestKey";
      if (key === "ai_gemini_model") return "gemini-3.5-pro";
      return "";
    });

    await expect(askGeminiAssistant([{ role: "user", text: "Ciao" }])).rejects.toThrow(
      /Blocco sicurezza €0 attivo/i
    );
  });

  it("derives concise titles for chat history sessions", () => {
    expect(deriveChatTitle([])).toBe("Nuova chat");
    expect(
      deriveChatTitle([
        {
          id: "u1",
          role: "user",
          text: "nel mese di dicembre, le cartiere carrara quali numeri d'ordine mancano esattamente?",
        },
      ])
    ).toBe("nel mese di dicembre, le cartiere carrara quali ...");
  });

  it("renders markdown tables as real HTML tables with rows and headers", () => {
    const md = [
      "Ecco i dati:",
      "",
      "| N. DDT | Data | Cliente |",
      "| :--- | :--- | :--- |",
      "| **3197** | 04/12/2026 | CARTIERE CARRARA |",
    ].join("\n");

    const { container } = render(React.createElement(AssistantMarkdown, { content: md }));
    const table = container.querySelector("table");
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll("th").length).toBe(3);
    expect(table?.querySelectorAll("tbody tr").length).toBe(1);
    expect(table?.textContent).toContain("3197");
    expect(table?.textContent).toContain("CARTIERE CARRARA");
  });

  it("renders clickable action buttons for [[ddt:...]] and [[page:...]] links even inside tables", () => {
    const md = [
      "| DDT N | Data | Sezione |",
      "| :--- | :--- | :--- |",
      "| [[ddt:7188e8ac-2ab2-40e1-ae9a-aeb940a2f7db|DDT 3093]] | 23/11/2026 | [[page:orders::Order Manager]] |",
      "| [[ddt:3205::DDT 3205]] | 07/12/2026 | [[page:ddt-archive|Archivio DDT]] |",
    ].join("\n");
    const { container } = render(React.createElement(AssistantMarkdown, { content: md }));
    const rows = container.querySelectorAll("tbody tr");
    expect(rows.length).toBe(2);
    expect(rows[0].querySelectorAll("td").length).toBe(3);
    const buttons = Array.from(container.querySelectorAll("tbody button"));
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      "DDT 3093",
      "Order Manager",
      "DDT 3205",
      "Archivio DDT",
    ]);
  });

  it("uses lightweight prompt without DB schema or tools for simple greetings like ciao", async () => {
    mockGetPreference.mockImplementation(async (key: string) => {
      if (key === "ai_gemini_api_key") return "AIzaTestKey";
      if (key === "ai_gemini_model") return "gemini-3.5-flash-lite";
      return "";
    });

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 20, totalTokenCount: 90 },
        candidates: [{ content: { parts: [{ text: "Ciao! Come posso aiutarti?" }] } }],
      }),
    } as Response);

    const reply = await askGeminiAssistant([{ role: "user", text: "ciao" }]);
    expect(reply.text).toBe("Ciao! Come posso aiutarti?");
    expect(mockSelect).not.toHaveBeenCalled();

    const bodySent = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body || "{}"));
    expect(bodySent.tools).toBeUndefined();
    expect(bodySent.systemInstruction?.parts?.[0]?.text).not.toContain("SCHEMA ATTUALE");
  });

  it("instructs the model to divide *_subunits by 100000.0 (5 decimals) and not 100.0", async () => {
    mockGetPreference.mockImplementation(async (key: string) => {
      if (key === "ai_gemini_api_key") return "AIzaTestKey";
      if (key === "ai_gemini_model") return "gemini-3.5-flash-lite";
      return "";
    });
    mockSelect.mockResolvedValueOnce([
      { name: "ddt_documents", sql: "CREATE TABLE ddt_documents (id TEXT PRIMARY KEY, total_taxable_subunits INTEGER)" },
    ]);

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
        candidates: [{ content: { parts: [{ text: "Ok" }] } }],
      }),
    } as Response);

    await askGeminiAssistant([{ role: "user", text: "dammi il fatturato della ddt 4100" }]);

    const bodySent = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body || "{}"));
    const systemText = String(bodySent.systemInstruction?.parts?.[0]?.text || "");
    expect(systemText).toContain("100000.0");
    expect(systemText).not.toContain("centesimi di euro (dividi per `100.0`");

    // Verifica che la chiave API sia nell'header e non nell'URL
    const calledUrl = String(fetchMock.mock.calls[0]?.[0] || "");
    const calledHeaders = (fetchMock.mock.calls[0]?.[1]?.headers || {}) as Record<string, string>;
    expect(calledUrl).not.toContain("key=");
    expect(calledHeaders["x-goog-api-key"]).toBe("AIzaTestKey");
  });

  it("blocks SELECT queries against sensitive tables like app_users and app_preferences", () => {
    expect(validateReadOnlySql("SELECT * FROM app_users").valid).toBe(false);
    expect(validateReadOnlySql("SELECT username, password_hash FROM app_users").valid).toBe(false);
    expect(validateReadOnlySql("SELECT * FROM app_preferences").valid).toBe(false);
    expect(validateReadOnlySql("SELECT name FROM sqlite_master").valid).toBe(false);
    expect(validateReadOnlySql("SELECT * FROM ddt_documents LIMIT 5").valid).toBe(true);
  });
});
