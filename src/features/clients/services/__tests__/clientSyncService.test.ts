import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientSyncService } from "../clientSyncService";
import type { Client } from "../../models/client";

const { mockDbState } = vi.hoisted(() => ({
  mockDbState: {
    select: vi.fn(),
    execute: vi.fn(),
  },
}));

vi.mock("@/shared/data-layer/database", () => ({
  getDatabase: vi.fn(async () => ({
    select: mockDbState.select,
    execute: mockDbState.execute,
  })),
}));

vi.mock("@/shared/services/supabaseSession", () => ({
  supabaseFetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async () => ({ config: { projectUrl: "https://example.test", anonKey: "test" } }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  mockDbState.select.mockReset();
  mockDbState.execute.mockReset();
});

describe("Sincronizzazione clienti", () => {
  it("ferma il pull se l'invio delle modifiche pendenti fallisce", async () => {
    const service = new ClientSyncService();
    vi.spyOn(service, "syncPendingClientsToSupabase").mockRejectedValue(new Error("Modifiche clienti in sospeso"));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(service.syncAllFromSupabase()).rejects.toThrow("Modifiche clienti in sospeso");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("la P.IVA non autorizza a sovrascrivere un cliente cloud con ragione sociale diversa", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json([{ id: 1, cliente: "Altra azienda" }]));
    vi.stubGlobal("fetch", fetch);
    const service = new ClientSyncService();
    const client = {
      id: "locale",
      business_name: "ACME",
      vat_number: "01234567890",
      project_url: "https://example.test",
    } as Client;
    await expect(service.pushClientToSupabase(client)).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([, options]) => !options?.method)).toBe(true);
  });

  it("salta le eliminazioni legacy senza project_url senza bloccare quelle del progetto attivo (AUD-06)", async () => {
    mockDbState.select.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM clients WHERE deleted_at IS NOT NULL AND sync_status = 'pending'")) {
        return [
          { id: "c_legacy", business_name: "Legacy Srl", project_url: null },
          { id: "c_active", business_name: "Active Srl", project_url: "https://example.test" },
        ];
      }
      if (sql.includes("SELECT project_url FROM clients")) {
        return [{ project_url: "https://example.test" }];
      }
      return [];
    });
    mockDbState.execute.mockResolvedValue({ rowsAffected: 1 });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json([{ id: 77, cliente: "Active Srl" }]))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    const service = new ClientSyncService();
    const synced = await service.syncPendingDeletionsToSupabase();

    expect(mockDbState.select).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("prive di progetto di destinazione verificabile")
    );
    expect(synced).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(String(fetch.mock.calls[2][0])).toContain("id=in.%2877%29");
    expect(mockDbState.execute).toHaveBeenCalledWith(
      "DELETE FROM clients WHERE id = $1 AND deleted_at IS NOT NULL",
      ["c_active"]
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("prive di progetto di destinazione verificabile")
    );
    warnSpy.mockRestore();
  });
});
