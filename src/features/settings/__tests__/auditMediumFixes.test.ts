import { describe, expect, it, vi } from "vitest";

describe("Audit Medium Fixes (AUD-25, AUD-28..AUD-31)", () => {
  it("AUD-25: FULL_SUPABASE_SCHEMA_SQL includes RESTRICTIVE Last station gate on listini_eliminazioni", async () => {
    const { FULL_SUPABASE_SCHEMA_SQL } = await import("../data-import/supabaseSchemaSql");
    expect(FULL_SUPABASE_SCHEMA_SQL).toContain('CREATE POLICY "Last station gate" ON public.listini_eliminazioni');
  });

  it("AUD-28: useUserStore does not fail-open when require_password=true and password_hash is empty", async () => {
    const { useUserStore } = await import("@/shared/stores/useUserStore");
    useUserStore.setState({
      users: [
        {
          id: "u_admin",
          name: "Admin",
          station_name: "Ufficio",
          is_admin: true,
          can_edit_price_lists: true,
          can_edit_or_numbers: true,
          can_manage_backups: true,
          require_password: true,
          password_hash: "",
          created_at: "2026-01-01T00:00:00Z",
        } as any,
      ],
      currentUser: null,
      pendingPasswordSwitch: null,
    });

    const allowed = await useUserStore.getState().requestSwitchUser("u_admin");
    expect(allowed).toBe(false);
    expect(useUserStore.getState().currentUser).toBeNull();
    expect(useUserStore.getState().pendingPasswordSwitch?.id).toBe("u_admin");

    // cancelPasswordSwitch must not auto-login an account with require_password=true even if hash is empty
    useUserStore.getState().cancelPasswordSwitch();
    expect(useUserStore.getState().currentUser).toBeNull();
  });

  it("AUD-29: safeMoney reconstructs serialized MonetaryValue / Decimal plain objects and handles NaN", async () => {
    const { MonetaryValue, safeMoney } = await import("@/shared/domain/monetaryValue");
    const original = new MonetaryValue("123.45678");
    const serialized = JSON.parse(JSON.stringify(original));
    const restored = safeMoney(serialized);
    expect(restored.toCanonicalString()).toBe("123.45678");

    expect(safeMoney(NaN).toCanonicalString()).toBe("0.00000");
    expect(safeMoney("Infinity").toCanonicalString()).toBe("0.00000");
  });

  it("AUD-30: generateDdtMonthlyExcelReport escapes Excel formula injection payloads", async () => {
    vi.doMock("@/features/ddt-studio/services/ddtMonthlyReportDataService", () => ({
      getDdtMonthlyReportData: vi.fn(async () => ({
        metrics: {
          monthName: "Dicembre",
          totalDdts: 1,
          uniqueClients: 1,
          totalTaxable: 100,
          totalVat: 22,
          totalDocument: 122,
          clientRanking: [
            {
              pos: 1,
              client: '=HYPERLINK("http://evil","ACME")',
              ddtCount: 1,
              ddtNumbersList: "+1",
              totalTaxable: 100,
              totalVat: 22,
              totalDocument: 122,
              sharePercent: 100,
            },
          ],
        },
        articleRows: [
          {
            year: 2026,
            monthName: "Dicembre",
            dateStr: "01/12/2026",
            docNumber: 1,
            client: "=SUM(1,2)",
            destination: "@cmd",
            reason: "Vendita",
            payment: "Bonifico",
            orderReference: "-REF",
            operator: "Op",
            rowIndex: 1,
            description: "=1+1",
            unit: "NR",
            quantity: "1",
            unitPrice: 100,
            discountPct: "",
            netPrice: 100,
            rowTotal: 100,
            vatRate: 22,
            internalNotes: "\tNOTE",
          },
        ],
        ddtRows: [
          {
            year: 2026,
            monthName: "Dicembre",
            dateStr: "01/12/2026",
            docNumber: 1,
            client: "=CMD()",
            destination: "Dest",
            operator: "Op",
            taxable: 100,
            vat: 22,
            totalDocument: 122,
            reason: "Vendita",
            payment: "Bonifico",
            orderReference: "ORD-1",
            carrier: "Vettore",
            notes: "+NOTE",
          },
        ],
      })),
    }));

    const ExcelJS = (await import("exceljs")).default;
    const { generateDdtMonthlyExcelReport } = await import("@/features/ddt-studio/services/ddtMonthlyExcelReportService");
    const { buffer } = await generateDdtMonthlyExcelReport(2026, 12);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer.buffer as ArrayBuffer);
    const recap = wb.getWorksheet("Recap Mese & Clienti")!;
    expect(recap.getRow(13).getCell(2).value).toBe('\'=HYPERLINK("http://evil","ACME")');
    expect(recap.getRow(13).getCell(4).value).toBe("'+1");

    const articles = wb.getWorksheet("Dettaglio Articoli")!;
    expect(articles.getRow(2).getCell(12).value).toBe("'=1+1");

    const ddtSheet = wb.getWorksheet("Riepilogo DDT")!;
    expect(ddtSheet.getRow(2).getCell(5).value).toBe("'=CMD()");
  }, 15_000);

  it("AUD-31: buildMultiTermSqlSearch escapes LIKE wildcards and strips underscores when stripPunctuation=true", async () => {
    const { buildMultiTermSqlSearch } = await import("@/shared/utils/multiTermSqlSearch");
    const res = buildMultiTermSqlSearch("100%_test", ["descrizione"], { stripPunctuation: true });
    expect(res.sql).toContain("ESCAPE '\\'");
    expect(res.sql).toContain("REPLACE(REPLACE(REPLACE(REPLACE(");
    expect(res.sql).toContain("'_', ''");
    expect(res.params[0]).toBe("%100\\%\\_test%");
    expect(res.params[1]).toBe("%100\\%test%");
  });
});
