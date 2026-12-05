import { supabaseFetch } from "@/shared/services/supabaseSession";
import { getDatabase } from "@/shared/data-layer/database";
import { applyLocalDatabaseBatch, type SqliteWrite } from "@/shared/data-layer/localDatabaseBatch";
import { invoke } from "@tauri-apps/api/core";
import { buildMultiTermSqlSearch } from "@/shared/utils/multiTermSqlSearch";
import {
  matchesActiveSupabaseProject,
  normalizeSupabaseProjectUrl,
  resolveActiveSupabaseProjectUrl,
} from "@/shared/services/supabaseConfigCache";
import { parseInvoiceXmlAll, ParsedInvoiceResult } from "./invoiceXmlParser";

export interface SupplierInvoice {
  id?: number;
  supplier_name: string;
  vat_number?: string;
  fiscal_code?: string;
  doc_number: string;
  doc_date: string;
  year: number;
  total_amount: number;
  taxable_amount: number;
  vat_amount: number;
  payment_method?: string;
  due_date?: string;
  iban?: string;
  bank_name?: string;
  file_name?: string;
  notes?: string;
}

export interface SupplierInvoiceItem {
  id?: number;
  invoice_id?: number;
  supplier_name: string;
  doc_number: string;
  doc_date: string;
  year: number;
  line_number?: number;
  article_code?: string;
  description: string;
  quantity: number;
  unit?: string;
  unit_price: number;
  discount_1: number;
  discount_2: number;
  discount_3: number;
  discounted_price: number;
  total_price: number;
  vat_rate: number;
}

export interface ImportXmlResult {
  totalFiles: number;
  importedInvoices: number;
  skippedDuplicates: number;
  totalLines: number;
  errors: { fileName: string; error: string }[];
  cloudSynced: boolean;
  cloudError?: string;
}

interface SupabaseConfig {
  projectUrl: string;
  anonKey: string;
}

interface ConfigStatus {
  config: SupabaseConfig | null;
  configPath: string;
}

export function invoiceIssuerKey(vat: string | null | undefined, fiscalCode: string | null | undefined, supplier: string): string {
  const taxId = (value: string | null | undefined) => (value ?? "").replace(/[ \t\r\n]/g, "").toUpperCase();
  const vatNumber = taxId(vat);
  if (vatNumber) return "vat:" + vatNumber.replace(/^IT(?=\d{11}$)/, "");
  const fiscal = taxId(fiscalCode);
  return fiscal ? "cf:" + fiscal : "name:" + supplier.trim().toUpperCase();
}

export class ElectronicInvoicesService {
  private retryingUploads: Promise<void> | null = null;
  private incrementalSyncPromise: Promise<{ newTestate: number; newRighe: number }> | null = null;

  private async ensureNormalizedLocalIssuerKeys(db: Awaited<ReturnType<typeof getDatabase>>): Promise<void> {
    try {
      const rows = await db.select<
        Array<{ id: number; supplier_name: string; vat_number: string | null; fiscal_code: string | null; issuer_key: string }>
      >("SELECT id, supplier_name, vat_number, fiscal_code, issuer_key FROM supplier_invoices WHERE issuer_key LIKE 'name:%'");
      for (const row of rows) {
        const expected = invoiceIssuerKey(row.vat_number, row.fiscal_code, row.supplier_name);
        if (expected !== row.issuer_key) {
          const updateRes = await db.execute(
            `UPDATE supplier_invoices SET issuer_key = $1
             WHERE id = $2
               AND NOT EXISTS (
                 SELECT 1 FROM supplier_invoices dup
                 WHERE dup.issuer_key = $1
                   AND dup.doc_number = supplier_invoices.doc_number
                   AND dup.doc_date = supplier_invoices.doc_date
                   AND dup.id <> $2
               )`,
            [expected, row.id]
          );
          if (!updateRes?.rowsAffected) {
            console.warn(
              `[ElectronicInvoices] Impossibile normalizzare issuer_key per fattura id=${row.id} (${row.issuer_key} -> ${expected}): possibile duplicato locale.`
            );
          }
        }
      }
    } catch {
      // Non-blocking on minimal schemas without supplier_invoices
    }
  }

  retryPendingUploads(): Promise<void> {
    if (this.retryingUploads) return this.retryingUploads;
    this.retryingUploads = this.uploadPendingInvoices().finally(() => { this.retryingUploads = null; });
    return this.retryingUploads;
  }

  private async uploadPendingInvoices(): Promise<void> {
    const db = await getDatabase();
    const invoices = await db.select<Array<SupplierInvoice & { id: number; project_url?: string | null }>>(
      "SELECT * FROM supplier_invoices WHERE cloud_upload_pending = 1 ORDER BY id",
    );
    if (!invoices.length) return;
    const status = await invoke<ConfigStatus>("load_supabase_config");
    if (!status.config?.projectUrl || !status.config.anonKey) throw new Error("Invio fatture in attesa della connessione cloud.");
    const { projectUrl, anonKey } = status.config;
    const activeProjectUrl = normalizeSupabaseProjectUrl(projectUrl);
    const matchingInvoices = invoices.filter((inv) =>
      inv.project_url == null || matchesActiveSupabaseProject(inv.project_url, activeProjectUrl)
    );
    if (!matchingInvoices.length) return;
    const failures: string[] = [];

    for (const invoice of matchingInvoices) {
      const items = await db.select<SupplierInvoiceItem[]>(
        "SELECT * FROM supplier_invoice_items WHERE invoice_id = $1 ORDER BY line_number, id",
        [invoice.id],
      );
      const header = {
        fornitore: invoice.supplier_name,
        partita_iva: invoice.vat_number || null,
        codice_fiscale: invoice.fiscal_code || null,
        numero_documento: invoice.doc_number,
        data_documento: invoice.doc_date,
        anno: invoice.year,
        totale_documento: invoice.total_amount,
        imponibile: invoice.taxable_amount,
        imposta: invoice.vat_amount,
        tipo_pagamento: invoice.payment_method || null,
        data_scadenza: invoice.due_date || null,
        iban: invoice.iban || null,
        istituto_finanziario: invoice.bank_name || null,
        nome_file: invoice.file_name || null,
        note: invoice.notes || null,
      };
      const lines = items.map((it) => ({
        numero_linea: it.line_number || 1,
        codice_articolo: it.article_code || null,
        descrizione: it.description,
        quantita: it.quantity,
        unita_misura: it.unit || null,
        prezzo_unitario: it.unit_price,
        sconto_1: it.discount_1,
        sconto_2: it.discount_2,
        sconto_3: it.discount_3,
        prezzo_scontato: it.discounted_price,
        prezzo_totale: it.total_price,
        aliquota_iva: it.vat_rate,
      }));
      try {
        const response = await supabaseFetch(new URL("/rest/v1/rpc/last_replace_supplier_invoice_v2", projectUrl), {
          method: "POST",
          headers: { apikey: anonKey, "Content-Type": "application/json" },
          body: JSON.stringify({ p_header: header, p_lines: lines }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (invoice.project_url == null) {
          await db.execute(
            "UPDATE supplier_invoices SET cloud_upload_pending = 0, cloud_uploaded_at = $1, project_url = $2 WHERE id = $3",
            [new Date().toISOString(), activeProjectUrl, invoice.id],
          );
        } else {
          await db.execute(
            "UPDATE supplier_invoices SET cloud_upload_pending = 0, cloud_uploaded_at = $1 WHERE id = $2",
            [new Date().toISOString(), invoice.id],
          );
        }
      } catch (error) {
        failures.push(`${invoice.doc_number}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (failures.length) throw new Error(`Fatture salvate in locale. Invio cloud incompleto: ${failures.join(" · ")}.`);
  }

  /**
   * Conta quanti record ci sono nel database locale
   */
  async getLocalCounts(): Promise<{ testate: number; righe: number }> {
    const db = await getDatabase();
    const tRes = await db.select<{ count: number }[]>("SELECT COUNT(*) as count FROM supplier_invoices");
    const rRes = await db.select<{ count: number }[]>("SELECT COUNT(*) as count FROM supplier_invoice_items");
    return {
      testate: tRes[0]?.count || 0,
      righe: rRes[0]?.count || 0,
    };
  }

  /**
   * Sincronizza / Scarica tutte le fatture e righe da Supabase nel database locale SQLite
   */
  async syncFromSupabase(
    onProgress?: (msg: string, percent: number) => void
  ): Promise<{ testateCount: number; righeCount: number }> {
    const startedAt = new Date().toISOString();
    const status = await invoke<ConfigStatus>("load_supabase_config").catch(() => null);
    if (!status?.config?.projectUrl || !status?.config?.anonKey) {
      throw new Error("Configurazione Supabase mancante o non valida.");
    }

    const { projectUrl, anonKey } = status.config;
    const cleanUrl = projectUrl.replace(/\/+$/, "");
    const headers = {
      apikey: anonKey,
    };

    onProgress?.("Connessione a Supabase...", 5);

    // 1. Scarica tutte le testate con paginazione
    onProgress?.("Download testate fatture...", 10);
    const writes: SqliteWrite[] = [];
    const remoteInvoices = new Map<string, [string, string, string]>();
    const legacyInvoiceKeys = new Map<string, [string, string, string] | null>();
    let testateOffset = 0;
    const testatePageSize = 1000;
    let totalTestate = 0;

    let lastTestataId: number | string | null = null;
    let maxTestataId = 0;
    while (true) {
      const cursorParam =
        lastTestataId !== null
          ? `&id=gt.${encodeURIComponent(String(lastTestataId))}`
          : (testateOffset > 0 ? `&offset=${testateOffset}` : "");
      const testateRes = await supabaseFetch(
        `${cleanUrl}/rest/v1/fatture_elettroniche_testate?select=*&order=id.asc${cursorParam}&limit=${testatePageSize}`,
        { headers }
      );
      if (!testateRes.ok) {
        throw new Error(`Errore fetch testate: HTTP ${testateRes.status}`);
      }
      const rawTestate: any[] = await testateRes.json();
      if (!Array.isArray(rawTestate)) throw new Error("Risposta non valida per le testate fatture.");
      if (rawTestate.length === 0) break;

      totalTestate += rawTestate.length;
      onProgress?.(`Scaricate ${totalTestate} testate...`, 20);

      for (const t of rawTestate) {
        const issuer = t.issuer_key || invoiceIssuerKey(t.partita_iva, t.codice_fiscale, t.fornitore || "");
        const identity: [string, string, string] = [
          issuer, String(t.numero_documento || "").trim(), t.data_documento || "",
        ];
        if (t.id != null) remoteInvoices.set(String(t.id), identity);
        const legacyKey = JSON.stringify([t.fornitore || "", identity[1], identity[2]]);
        legacyInvoiceKeys.set(legacyKey, legacyInvoiceKeys.has(legacyKey) ? null : identity);
        writes.push({
          sql: `INSERT INTO supplier_invoices (
            supplier_name, vat_number, fiscal_code, doc_number, doc_date, year,
            total_amount, taxable_amount, vat_amount, payment_method, due_date,
            iban, bank_name, file_name, notes, project_url, issuer_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$17,$18)
          ON CONFLICT(issuer_key, doc_number, doc_date) DO UPDATE SET
            supplier_name = excluded.supplier_name,
            vat_number = excluded.vat_number,
            fiscal_code = excluded.fiscal_code,
            year = excluded.year,
            total_amount = excluded.total_amount,
            taxable_amount = excluded.taxable_amount,
            vat_amount = excluded.vat_amount,
            payment_method = excluded.payment_method,
            due_date = excluded.due_date,
            iban = excluded.iban,
            bank_name = excluded.bank_name,
            file_name = excluded.file_name,
            notes = excluded.notes,
            project_url = excluded.project_url
          WHERE supplier_invoices.cloud_upload_pending = 0
            AND (supplier_invoices.project_url = excluded.project_url OR supplier_invoices.project_url IS NULL)
            AND (supplier_invoices.cloud_uploaded_at IS NULL
              OR julianday(supplier_invoices.cloud_uploaded_at) < julianday($16));`,
          params: [
            t.fornitore || "",
            t.partita_iva || null,
            t.codice_fiscale || null,
            String(t.numero_documento || "").trim(),
            t.data_documento || "",
            Number(t.anno) || new Date(t.data_documento || "").getFullYear() || 2026,
            Number(t.totale_documento) || 0,
            Number(t.imponibile) || 0,
            Number(t.imposta) || 0,
            t.tipo_pagamento || null,
            t.data_scadenza || null,
            t.iban || null,
            t.istituto_finanziario || null,
            t.nome_file || null,
            t.note || null,
            startedAt,
            normalizeSupabaseProjectUrl(projectUrl),
            issuer,
          ]
        });
      }

      const tailTestataId = rawTestate[rawTestate.length - 1]?.id;
      if (tailTestataId != null) {
        const numericId = Number(tailTestataId);
        if (Number.isFinite(numericId) && numericId > maxTestataId) {
          maxTestataId = numericId;
        }
      }
      if (tailTestataId != null && tailTestataId !== lastTestataId) {
        lastTestataId = tailTestataId;
      } else {
        testateOffset += rawTestate.length;
      }
    }

    // 3. Scarica tutte le righe a blocchi paginati da 1000
    onProgress?.("Download righe articoli da Supabase...", 35);
    let offset = 0;
    const pageSize = 1000;
    let totalRighe = 0;

    const activeSyncProjectUrl = normalizeSupabaseProjectUrl(projectUrl);
    writes.push({
      sql: `DELETE FROM supplier_invoice_items WHERE invoice_id IN (
        SELECT invoice.id FROM supplier_invoices AS invoice
        JOIN json_each($3) AS imported
          ON invoice.issuer_key = json_extract(imported.value,'$[0]')
          AND invoice.doc_number = json_extract(imported.value,'$[1]')
          AND invoice.doc_date = json_extract(imported.value,'$[2]')
        WHERE invoice.cloud_upload_pending = 0
          AND (invoice.project_url = $2 OR invoice.project_url IS NULL)
          AND (invoice.cloud_uploaded_at IS NULL OR julianday(invoice.cloud_uploaded_at) < julianday($1))
      )`,
      params: [startedAt, activeSyncProjectUrl,
        JSON.stringify([...remoteInvoices.values(), ...[...legacyInvoiceKeys.values()].filter(Boolean)])],
    });

    let lastRigaId: number | string | null = null;
    let maxRigaId = 0;
    let blockedRigaCursor = false;
    while (true) {
      const cursorParam =
        lastRigaId !== null
          ? `&id=gt.${encodeURIComponent(String(lastRigaId))}`
          : (offset > 0 ? `&offset=${offset}` : "");
      const righeRes = await supabaseFetch(
        `${cleanUrl}/rest/v1/fatture_elettroniche_righe?select=*&order=id.asc${cursorParam}&limit=${pageSize}`,
        { headers }
      );
      if (!righeRes.ok) {
        throw new Error(`Errore fetch righe: HTTP ${righeRes.status}`);
      }
      const rawRighe: any[] = await righeRes.json();
      if (!Array.isArray(rawRighe)) throw new Error("Risposta non valida per le righe fatture.");
      if (rawRighe.length === 0) break;

      totalRighe += rawRighe.length;
      const pct = Math.min(95, Math.round(35 + (offset / 25000) * 60));
      onProgress?.(`Scaricate ${totalRighe} righe articolo...`, pct);

      for (const r of rawRighe) {
        const identity = r.invoice_id != null
          ? remoteInvoices.get(String(r.invoice_id))
          : legacyInvoiceKeys.get(JSON.stringify([r.fornitore || "", String(r.numero_documento || "").trim(), r.data_documento || ""]));
        if (!identity) {
          if (identity === null) {
            throw new Error("Una riga fattura cloud non ha una testata univoca. Verifica i dati su Supabase.");
          }
          if (r.invoice_id != null) {
            // Testata inserita concorrentemente da un altro PC tra il fetch testate e righe: ferma il cursore prima di questa riga
            blockedRigaCursor = true;
            console.warn(`[ElectronicInvoices] Riga ${r.id ?? "?"} ignorata temporaneamente: testata ${r.invoice_id} non presente nello snapshot corrente.`);
          }
          continue;
        }
        if (!blockedRigaCursor && r.id != null) {
          const numericId = Number(r.id);
          if (Number.isFinite(numericId) && numericId > maxRigaId) {
            maxRigaId = numericId;
          }
        }
        writes.push({
          sql: `INSERT INTO supplier_invoice_items (
            invoice_id, supplier_name, doc_number, doc_date, year, line_number, article_code,
            description, quantity, unit, unit_price, discount_1, discount_2, discount_3,
            discounted_price, total_price, vat_rate
          ) SELECT id,supplier_name,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16
          FROM supplier_invoices WHERE issuer_key = $1 AND doc_number = $2 AND doc_date = $3
            AND cloud_upload_pending = 0 AND (project_url = $18 OR project_url IS NULL)
            AND (cloud_uploaded_at IS NULL OR julianday(cloud_uploaded_at) < julianday($17));`,
          params: [
            ...identity,
            Number(r.anno) || new Date(r.data_documento || "").getFullYear() || 2026,
            Number(r.numero_linea) || 1,
            r.codice_articolo || null,
            r.descrizione || "",
            Number(r.quantita) || 0,
            r.unita_misura || null,
            Number(r.prezzo_unitario) || 0,
            Number(r.sconto_1) || 0,
            Number(r.sconto_2) || 0,
            Number(r.sconto_3) || 0,
            Number(r.prezzo_scontato) || 0,
            Number(r.prezzo_totale) || 0,
            r.aliquota_iva !== null && r.aliquota_iva !== undefined && r.aliquota_iva !== "" && Number.isFinite(Number(r.aliquota_iva))
              ? Number(r.aliquota_iva)
              : 22,
            startedAt,
            activeSyncProjectUrl,
          ]
        });
      }

      const tailRigaId = rawRighe[rawRighe.length - 1]?.id;
      if (tailRigaId != null && tailRigaId !== lastRigaId) {
        lastRigaId = tailRigaId;
      } else {
        offset += rawRighe.length;
      }
    }

    onProgress?.("Aggiornamento archivio fatture locale...", 95);
    const localDb = await getDatabase();
    await this.ensureNormalizedLocalIssuerKeys(localDb);
    await applyLocalDatabaseBatch(writes);
    await this.saveIncrementalCursor(activeSyncProjectUrl, maxTestataId, maxRigaId);
    onProgress?.("Sincronizzazione completata con successo!", 100);
    return { testateCount: totalTestate, righeCount: totalRighe };
  }

  private cursorPreferenceKey(projectUrl: string | null): string {
    return `invoices_incremental_cursor:${normalizeSupabaseProjectUrl(projectUrl ?? "") ?? "default"}`;
  }

  private async loadIncrementalCursor(projectUrl: string | null): Promise<{ lastTestataId: number; lastRigaId: number } | null> {
    try {
      const db = await getDatabase();
      const rows = await db.select<{ value: string }[]>(
        "SELECT value FROM app_preferences WHERE key = $1 LIMIT 1",
        [this.cursorPreferenceKey(projectUrl)]
      );
      const raw = rows[0]?.value;
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const lastTestataId = Number(parsed?.lastTestataId);
      const lastRigaId = Number(parsed?.lastRigaId);
      if (!Number.isFinite(lastTestataId) || !Number.isFinite(lastRigaId)) return null;
      return { lastTestataId, lastRigaId };
    } catch {
      return null;
    }
  }

  private async saveIncrementalCursor(projectUrl: string | null, lastTestataId: number, lastRigaId: number): Promise<void> {
    try {
      const db = await getDatabase();
      const now = new Date().toISOString();
      await db.execute("CREATE TABLE IF NOT EXISTS app_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)");
      await db.execute(
        `INSERT INTO app_preferences (key, value, updated_at) VALUES ($1, $2, $3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [
          this.cursorPreferenceKey(projectUrl),
          JSON.stringify({ lastTestataId, lastRigaId, updatedAt: now }),
          now,
        ]
      );
    } catch (err) {
      console.warn("[ElectronicInvoices] Impossibile salvare cursore incrementale:", err);
    }
  }

  /**
   * Sincronizzazione incrementale leggera: scarica solo testate e righe con id > cursore locale.
   * Al primo avvio (cursore assente) esegue syncFromSupabase() per inizializzare lo snapshot.
   */
  syncIncrementalFromSupabase(): Promise<{ newTestate: number; newRighe: number }> {
    if (this.incrementalSyncPromise) return this.incrementalSyncPromise;
    this.incrementalSyncPromise = this.executeIncrementalSync().finally(() => {
      this.incrementalSyncPromise = null;
    });
    return this.incrementalSyncPromise;
  }

  private async executeIncrementalSync(): Promise<{ newTestate: number; newRighe: number }> {
    const status = await invoke<ConfigStatus>("load_supabase_config").catch(() => null);
    if (!status?.config?.projectUrl || !status.config.anonKey) {
      return { newTestate: 0, newRighe: 0 };
    }

    const { projectUrl, anonKey } = status.config;
    const activeProjectUrl = normalizeSupabaseProjectUrl(projectUrl);
    const cursor = await this.loadIncrementalCursor(activeProjectUrl);
    if (!cursor) {
      const initial = await this.syncFromSupabase();
      if ((initial.testateCount > 0 || initial.righeCount > 0) && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("invoices-data-updated"));
      }
      return { newTestate: initial.testateCount, newRighe: initial.righeCount };
    }

    const cleanUrl = projectUrl.replace(/\/+$/, "");
    const headers = { apikey: anonKey };
    const startedAt = new Date().toISOString();
    const pageSize = 1000;

    let maxTestataId = cursor.lastTestataId;
    let maxRigaId = cursor.lastRigaId;
    const headerWrites: SqliteWrite[] = [];
    const remoteInvoices = new Map<string, [string, string, string]>();
    const newHeaderIds = new Set<string>();
    const newHeaderIdentities = new Map<string, [string, string, string]>();
    const legacyInvoiceKeys = new Map<string, [string, string, string] | null>();
    let newTestate = 0;

    const pushHeaderWrite = (t: any) => {
      const issuer = t.issuer_key || invoiceIssuerKey(t.partita_iva, t.codice_fiscale, t.fornitore || "");
      const identity: [string, string, string] = [
        issuer, String(t.numero_documento || "").trim(), t.data_documento || "",
      ];
      if (t.id != null) remoteInvoices.set(String(t.id), identity);
      const legacyKey = JSON.stringify([t.fornitore || "", identity[1], identity[2]]);
      legacyInvoiceKeys.set(legacyKey, legacyInvoiceKeys.has(legacyKey) ? null : identity);

      headerWrites.push({
        sql: `INSERT INTO supplier_invoices (
          supplier_name, vat_number, fiscal_code, doc_number, doc_date, year,
          total_amount, taxable_amount, vat_amount, payment_method, due_date,
          iban, bank_name, file_name, notes, project_url, issuer_key
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$17,$18)
        ON CONFLICT(issuer_key, doc_number, doc_date) DO UPDATE SET
          supplier_name = excluded.supplier_name,
          vat_number = excluded.vat_number,
          fiscal_code = excluded.fiscal_code,
          year = excluded.year,
          total_amount = excluded.total_amount,
          taxable_amount = excluded.taxable_amount,
          vat_amount = excluded.vat_amount,
          payment_method = excluded.payment_method,
          due_date = excluded.due_date,
          iban = excluded.iban,
          bank_name = excluded.bank_name,
          file_name = excluded.file_name,
          notes = excluded.notes,
          project_url = excluded.project_url
        WHERE supplier_invoices.cloud_upload_pending = 0
          AND (supplier_invoices.project_url = excluded.project_url OR supplier_invoices.project_url IS NULL)
          AND (supplier_invoices.cloud_uploaded_at IS NULL
            OR julianday(supplier_invoices.cloud_uploaded_at) < julianday($16));`,
        params: [
          t.fornitore || "",
          t.partita_iva || null,
          t.codice_fiscale || null,
          String(t.numero_documento || "").trim(),
          t.data_documento || "",
          Number(t.anno) || new Date(t.data_documento || "").getFullYear() || 2026,
          Number(t.totale_documento) || 0,
          Number(t.imponibile) || 0,
          Number(t.imposta) || 0,
          t.tipo_pagamento || null,
          t.data_scadenza || null,
          t.iban || null,
          t.istituto_finanziario || null,
          t.nome_file || null,
          t.note || null,
          startedAt,
          activeProjectUrl,
          issuer,
        ],
      });
      return identity;
    };

    while (true) {
      const testateRes = await supabaseFetch(
        `${cleanUrl}/rest/v1/fatture_elettroniche_testate?select=*&id=gt.${maxTestataId}&order=id.asc&limit=${pageSize}`,
        { headers }
      );
      if (!testateRes.ok) {
        throw new Error(`Errore fetch incrementale testate: HTTP ${testateRes.status}`);
      }
      const rawTestate: any[] = await testateRes.json();
      if (!Array.isArray(rawTestate) || rawTestate.length === 0) break;

      newTestate += rawTestate.length;
      const prevMaxTestataId = maxTestataId;
      for (const t of rawTestate) {
        const numericId = Number(t.id);
        if (Number.isFinite(numericId) && numericId > maxTestataId) {
          maxTestataId = numericId;
        }
        const identity = pushHeaderWrite(t);
        if (t.id != null) {
          newHeaderIds.add(String(t.id));
          newHeaderIdentities.set(String(t.id), identity);
        }
      }
      if (rawTestate.length < pageSize || maxTestataId <= prevMaxTestataId) break;
    }

    const db = await getDatabase();
    await this.ensureNormalizedLocalIssuerKeys(db);

    // Scarica le righe incrementali separando il cursore di paginazione (fetchRigaCursor) dal cursore persistito (maxRigaId)
    let fetchRigaCursor = cursor.lastRigaId;
    const fetchedRighe: any[] = [];
    while (true) {
      const righeRes = await supabaseFetch(
        `${cleanUrl}/rest/v1/fatture_elettroniche_righe?select=*&id=gt.${fetchRigaCursor}&order=id.asc&limit=${pageSize}`,
        { headers }
      );
      if (!righeRes.ok) {
        throw new Error(`Errore fetch incrementale righe: HTTP ${righeRes.status}`);
      }
      const rawRighe: any[] = await righeRes.json();
      if (!Array.isArray(rawRighe) || rawRighe.length === 0) break;

      const prevFetchCursor = fetchRigaCursor;
      for (const r of rawRighe) {
        fetchedRighe.push(r);
        const numericId = Number(r.id);
        if (Number.isFinite(numericId) && numericId > fetchRigaCursor) {
          fetchRigaCursor = numericId;
        }
      }
      if (rawRighe.length < pageSize || fetchRigaCursor <= prevFetchCursor) break;
    }

    // Recupera le testate mancanti (es. fatture esistenti sostituite con last_replace_supplier_invoice_v2 o inserite concorrentemente)
    const missingHeaderIds = Array.from(
      new Set(
        fetchedRighe
          .filter((r) => r.invoice_id != null && !remoteInvoices.has(String(r.invoice_id)))
          .map((r) => String(r.invoice_id))
      )
    );
    const replacedHeaderIds = new Set<string>();
    const replacedIdentities = new Map<string, [string, string, string]>();
    for (let i = 0; i < missingHeaderIds.length; i += 100) {
      const chunk = missingHeaderIds.slice(i, i + 100);
      const encodedIds = chunk.map((id) => encodeURIComponent(id)).join(",");
      const extraHeadersRes = await supabaseFetch(
        `${cleanUrl}/rest/v1/fatture_elettroniche_testate?select=*&id=in.(${encodedIds})`,
        { headers }
      );
      if (!extraHeadersRes.ok) {
        throw new Error(`Errore fetch testate collegate: HTTP ${extraHeadersRes.status}`);
      }
      const extraHeaders: any[] = await extraHeadersRes.json();
      if (Array.isArray(extraHeaders)) {
        for (const t of extraHeaders) {
          const identity = pushHeaderWrite(t);
          if (t.id != null) {
            const idStr = String(t.id);
            replacedHeaderIds.add(idStr);
            replacedIdentities.set(idStr, identity);
          }
        }
      }
    }

    // Per le fatture esistenti sostituite, scarica l'intero set autorevole di righe e sostituisci in blocco in SQLite
    const replacedAuthoritativeRighe: any[] = [];
    const replacedIdList = Array.from(replacedHeaderIds);
    for (let i = 0; i < replacedIdList.length; i += 50) {
      const chunk = replacedIdList.slice(i, i + 50);
      const encodedIds = chunk.map((id) => encodeURIComponent(id)).join(",");
      let offset = 0;
      while (true) {
        const res = await supabaseFetch(
          `${cleanUrl}/rest/v1/fatture_elettroniche_righe?select=*&invoice_id=in.(${encodedIds})&order=id.asc&limit=${pageSize}&offset=${offset}`,
          { headers }
        );
        if (!res.ok) {
          throw new Error(`Errore fetch righe fattura sostituita: HTTP ${res.status}`);
        }
        const batch: any[] = await res.json();
        if (!Array.isArray(batch) || batch.length === 0) break;
        replacedAuthoritativeRighe.push(...batch);
        if (batch.length < pageSize) break;
        offset += batch.length;
      }
    }

    const buildItemInsertWrite = (identity: [string, string, string], r: any, useNotExistsFallback: boolean): SqliteWrite => ({
      sql: `INSERT INTO supplier_invoice_items (
        invoice_id, supplier_name, doc_number, doc_date, year, line_number, article_code,
        description, quantity, unit, unit_price, discount_1, discount_2, discount_3,
        discounted_price, total_price, vat_rate
      ) SELECT id,supplier_name,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16
      FROM supplier_invoices
      WHERE issuer_key = $1 AND doc_number = $2 AND doc_date = $3
        AND cloud_upload_pending = 0
        AND (project_url = $17 OR project_url IS NULL)${
          useNotExistsFallback
            ? `
        AND NOT EXISTS (
          SELECT 1 FROM supplier_invoice_items existing
          WHERE existing.invoice_id = supplier_invoices.id
            AND existing.line_number = $5
            AND existing.description = $7
        )`
            : ""
        };`,
      params: [
        ...identity,
        Number(r.anno) || new Date(r.data_documento || "").getFullYear() || 2026,
        Number(r.numero_linea) || 1,
        r.codice_articolo || null,
        r.descrizione || "",
        Number(r.quantita) || 0,
        r.unita_misura || null,
        Number(r.prezzo_unitario) || 0,
        Number(r.sconto_1) || 0,
        Number(r.sconto_2) || 0,
        Number(r.sconto_3) || 0,
        Number(r.prezzo_scontato) || 0,
        Number(r.prezzo_totale) || 0,
        r.aliquota_iva !== null && r.aliquota_iva !== undefined && r.aliquota_iva !== "" && Number.isFinite(Number(r.aliquota_iva))
          ? Number(r.aliquota_iva)
          : 22,
        activeProjectUrl,
      ],
    });

    const identitiesToReplaceItems: [string, string, string][] = [
      ...replacedIdentities.values(),
      ...Array.from(newHeaderIds)
        .filter((id) => fetchedRighe.some((r) => String(r.invoice_id) === id))
        .map((id) => newHeaderIdentities.get(id)!)
        .filter(Boolean),
    ];

    const deleteWrites: SqliteWrite[] =
      identitiesToReplaceItems.length > 0
        ? [
            {
              sql: `DELETE FROM supplier_invoice_items WHERE invoice_id IN (
                SELECT invoice.id FROM supplier_invoices AS invoice
                JOIN json_each($2) AS imported
                  ON invoice.issuer_key = json_extract(imported.value,'$[0]')
                  AND invoice.doc_number = json_extract(imported.value,'$[1]')
                  AND invoice.doc_date = json_extract(imported.value,'$[2]')
                WHERE invoice.cloud_upload_pending = 0
                  AND (invoice.project_url = $1 OR invoice.project_url IS NULL)
              )`,
              params: [activeProjectUrl, JSON.stringify(identitiesToReplaceItems)],
            },
          ]
        : [];

    let newRighe = 0;
    let blockedRigaCursor = false;
    const itemInsertWrites: SqliteWrite[] = [];

    for (const r of replacedAuthoritativeRighe) {
      const identity = r.invoice_id != null ? remoteInvoices.get(String(r.invoice_id)) : undefined;
      if (!identity) continue;
      itemInsertWrites.push(buildItemInsertWrite(identity, r, false));
    }

    for (const r of fetchedRighe) {
      const numericId = Number(r.id);
      const remoteInvoiceId = r.invoice_id != null ? String(r.invoice_id) : null;

      // Righe di testate sostituite già gestite tramite replacedAuthoritativeRighe
      if (remoteInvoiceId && replacedHeaderIds.has(remoteInvoiceId)) {
        newRighe++;
        if (!blockedRigaCursor && Number.isFinite(numericId) && numericId > maxRigaId) {
          maxRigaId = numericId;
        }
        continue;
      }

      let identity: [string, string, string] | null | undefined = remoteInvoiceId
        ? remoteInvoices.get(remoteInvoiceId)
        : legacyInvoiceKeys.get(
            JSON.stringify([r.fornitore || "", String(r.numero_documento || "").trim(), r.data_documento || ""])
          );

      // Fallback locale solo per righe legacy prive di invoice_id e solo se univoche
      if (!identity && !remoteInvoiceId) {
        const docNum = String(r.numero_documento || "").trim();
        const docDate = r.data_documento || "";
        const supplierName = r.fornitore || "";
        const localMatches = await db.select<{ issuer_key: string; doc_number: string; doc_date: string }[]>(
          `SELECT issuer_key, doc_number, doc_date FROM supplier_invoices
           WHERE supplier_name = $1 AND doc_number = $2 AND doc_date = $3
             AND (project_url = $4 OR project_url IS NULL)
           LIMIT 2`,
          [supplierName, docNum, docDate, activeProjectUrl]
        );
        if (localMatches.length === 1 && localMatches[0]?.issuer_key) {
          identity = [localMatches[0].issuer_key, localMatches[0].doc_number, localMatches[0].doc_date];
        }
      }

      if (!identity) {
        blockedRigaCursor = true;
        continue;
      }

      newRighe++;
      if (!blockedRigaCursor && Number.isFinite(numericId) && numericId > maxRigaId) {
        maxRigaId = numericId;
      }

      const isFromNewHeader = Boolean(remoteInvoiceId && newHeaderIds.has(remoteInvoiceId));
      itemInsertWrites.push(buildItemInsertWrite(identity, r, !isFromNewHeader));
    }

    const writes: SqliteWrite[] = [...headerWrites, ...deleteWrites, ...itemInsertWrites];
    if (writes.length > 0) {
      await applyLocalDatabaseBatch(writes);
    }
    if (maxTestataId !== cursor.lastTestataId || maxRigaId !== cursor.lastRigaId) {
      await this.saveIncrementalCursor(activeProjectUrl, maxTestataId, maxRigaId);
    }
    if ((newTestate > 0 || newRighe > 0) && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("invoices-data-updated"));
    }
    return { newTestate, newRighe };
  }

  /**
   * Importa file XML di fatture elettroniche:
   * 1. Effettua il parsing XML (standard SDI FPR12/FPA12)
   * 2. Verifica ed evita duplicati rispetto al database locale
   * 3. Salva testate e righe su SQLite locale
   * 4. Sincronizza automaticamente le nuove fatture su Supabase Cloud
   */
  async importXmlFiles(
    files: { name: string; content: string | ArrayBuffer | Uint8Array }[],
    onProgress?: (msg: string, percent: number) => void
  ): Promise<ImportXmlResult> {
    const errors: { fileName: string; error: string }[] = [];
    const parsedList: ParsedInvoiceResult[] = [];

    onProgress?.("Parsing dei file XML in corso...", 5);

    // 1. Parsing di ciascun file (supporta multi-FatturaElettronicaBody e .p7m binari)
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const parsedBatch = parseInvoiceXmlAll(f.content, f.name);
        parsedList.push(...parsedBatch);
      } catch (err) {
        errors.push({
          fileName: f.name,
          error: err instanceof Error ? err.message : "Errore parsing XML",
        });
      }
      const pct = Math.min(25, Math.round(5 + ((i + 1) / files.length) * 20));
      onProgress?.(`Analisi ${f.name} (${i + 1}/${files.length})...`, pct);
    }

    if (parsedList.length === 0) {
      return {
        totalFiles: files.length,
        importedInvoices: 0,
        skippedDuplicates: 0,
        totalLines: 0,
        errors,
        cloudSynced: false,
      };
    }

    // 2. Controllo duplicati con SQLite
    onProgress?.("Verifica duplicati nel database locale...", 30);
    const db = await getDatabase();
    await this.ensureNormalizedLocalIssuerKeys(db);
    const existing = await db.select<{ issuer_key: string; d_num: string; d_date: string }[]>(
      `SELECT issuer_key, doc_number as d_num, doc_date as d_date FROM supplier_invoices`
    );

    const existingKeySet = new Set<string>();
    for (const r of existing) {
      const k = JSON.stringify([r.issuer_key, r.d_num.trim().toUpperCase(), r.d_date.trim()]);
      existingKeySet.add(k);
    }

    const toInsert: ParsedInvoiceResult[] = [];
    let skippedDuplicates = 0;

    for (const p of parsedList) {
      const { invoice } = p;
      const issuer = invoiceIssuerKey(invoice.vat_number, invoice.fiscal_code, invoice.supplier_name);
      const k = JSON.stringify([issuer, invoice.doc_number.trim().toUpperCase(), invoice.doc_date.trim()]);
      if (existingKeySet.has(k)) {
        skippedDuplicates++;
      } else {
        existingKeySet.add(k); // Evita duplicati anche all'interno dello stesso batch
        toInsert.push(p);
      }
    }

    if (toInsert.length === 0) {
      onProgress?.("Tutte le fatture sono già presenti nell'archivio.", 100);
      return {
        totalFiles: files.length,
        importedInvoices: 0,
        skippedDuplicates,
        totalLines: 0,
        errors,
        cloudSynced: false,
      };
    }

    // 3. Salva l'import locale prima di tentare l'invio cloud.
    const localWrites: SqliteWrite[] = [];
    let totalLinesInserted = 0;
    for (let i = 0; i < toInsert.length; i++) {
      const { invoice, items } = toInsert[i];
      const issuer = invoiceIssuerKey(invoice.vat_number, invoice.fiscal_code, invoice.supplier_name);
      const pct = Math.min(70, Math.round(30 + ((i + 1) / toInsert.length) * 40));
      onProgress?.(`Salvataggio ${invoice.supplier_name} doc. ${invoice.doc_number}...`, pct);

      localWrites.push({
        sql: `INSERT INTO supplier_invoices (
          supplier_name, vat_number, fiscal_code, doc_number, doc_date, year,
          total_amount, taxable_amount, vat_amount, payment_method, due_date,
          iban, bank_name, file_name, notes, cloud_upload_pending, project_url, issuer_key
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,1,$16,$17);`,
        params: [
          invoice.supplier_name,
          invoice.vat_number || null,
          invoice.fiscal_code || null,
          invoice.doc_number,
          invoice.doc_date,
          invoice.year,
          invoice.total_amount,
          invoice.taxable_amount,
          invoice.vat_amount,
          invoice.payment_method || null,
          invoice.due_date || null,
          invoice.iban || null,
          invoice.bank_name || null,
          invoice.file_name || null,
          invoice.notes || null,
          await resolveActiveSupabaseProjectUrl(),
          issuer,
        ],
      });

      for (const it of items) {
        localWrites.push({
          sql: `INSERT INTO supplier_invoice_items (
            invoice_id, supplier_name, doc_number, doc_date, year, line_number, article_code,
            description, quantity, unit, unit_price, discount_1, discount_2, discount_3,
            discounted_price, total_price, vat_rate
          ) SELECT id, supplier_name, $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16
          FROM supplier_invoices WHERE issuer_key = $1 AND doc_number = $2 AND doc_date = $3;`,
          params: [
            issuer,
            invoice.doc_number,
            invoice.doc_date,
            it.year,
            it.line_number || 1,
            it.article_code || null,
            it.description,
            it.quantity,
            it.unit || null,
            it.unit_price,
            it.discount_1,
            it.discount_2,
            it.discount_3,
            it.discounted_price,
            it.total_price,
            it.vat_rate,
          ],
        });
        totalLinesInserted++;
      }
    }
    await applyLocalDatabaseBatch(localWrites);

    // 4. Invio a Supabase Cloud
    let cloudSynced = false;
    let cloudError: string | undefined;
    try {
      onProgress?.("Invio su Supabase Cloud...", 75);
      await this.retryPendingUploads();
      const activeProjectUrl = await resolveActiveSupabaseProjectUrl();
      const pending = activeProjectUrl
        ? await db.select<Array<{ id: number }>>(
            "SELECT id FROM supplier_invoices WHERE cloud_upload_pending = 1 AND (project_url = $1 OR project_url IS NULL) LIMIT 1",
            [activeProjectUrl]
          )
        : await db.select<Array<{ id: number }>>(
            "SELECT id FROM supplier_invoices WHERE cloud_upload_pending = 1 LIMIT 1"
          );
      cloudSynced = pending.length === 0;
      if (!cloudSynced) cloudError = "Fatture salvate in locale. Invio cloud ancora in sospeso.";
    } catch (error) {
      cloudError = error instanceof Error ? error.message : String(error);
    }

    onProgress?.(cloudError ? "Importazione locale completata. Invio cloud incompleto." : "Importazione completata con successo!", 100);

    return {
      totalFiles: files.length,
      importedInvoices: toInsert.length,
      skippedDuplicates,
      totalLines: totalLinesInserted,
      errors,
      cloudSynced,
      cloudError,
    };
  }

  /**
   * Carica tutte le righe dal database locale per la ricerca istantanea in memoria a 60fps (come DDT Articoli)
   */
  async getAllItems(): Promise<SupplierInvoiceItem[]> {
    const db = await getDatabase();
    return db.select<SupplierInvoiceItem[]>(
      `SELECT * FROM supplier_invoice_items ORDER BY doc_date DESC, id DESC`
    );
  }

  /**
   * Carica tutte le testate fattura dal database locale
   */
  async getAllInvoices(): Promise<SupplierInvoice[]> {
    const db = await getDatabase();
    return db.select<SupplierInvoice[]>(
      `SELECT * FROM supplier_invoices ORDER BY doc_date DESC, id DESC`
    );
  }

  /**
   * Cerca e filtra righe articolo con ricerca multi-termine (AND di parole)
   */
  async searchItems(params: {
    query?: string;
    year?: number | null;
    supplier?: string;
    onlyWithPrice?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<{ items: SupplierInvoiceItem[]; totalCount: number }> {
    const db = await getDatabase();
    const whereClauses: string[] = [];
    const sqlParams: any[] = [];

    if (params.year) {
      whereClauses.push("year = ?");
      sqlParams.push(params.year);
    }

    if (params.supplier && params.supplier.trim() !== "") {
      whereClauses.push("supplier_name = ?");
      sqlParams.push(params.supplier.trim());
    }

    if (params.onlyWithPrice) {
      whereClauses.push("(discounted_price > 0 OR unit_price > 0 OR total_price > 0)");
    }

    if (params.query && params.query.trim() !== "") {
      const searchSql = buildMultiTermSqlSearch(
        params.query,
        ["description", "article_code", "supplier_name", "doc_number"],
        { numberedParameters: false, stripPunctuation: true }
      );
      if (searchSql.sql) {
        whereClauses.push(`(${searchSql.sql})`);
        sqlParams.push(...searchSql.params);
      }
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    // Conteggio totale
    const countRes = await db.select<{ count: number }[]>(
      `SELECT COUNT(*) as count FROM supplier_invoice_items ${whereSql}`,
      sqlParams
    );
    const totalCount = countRes[0]?.count || 0;

    // Selezione con limite parametrizzato
    const limit = Math.max(1, Math.floor(Number(params.limit) || 300));
    const offset = Math.max(0, Math.floor(Number(params.offset) || 0));

    const selectSql = `
      SELECT * FROM supplier_invoice_items
      ${whereSql}
      ORDER BY doc_date DESC, id DESC
      LIMIT ? OFFSET ?
    `;

    const items = await db.select<SupplierInvoiceItem[]>(selectSql, [...sqlParams, limit, offset]);
    return { items, totalCount };
  }

  /**
   * Cerca e visualizza le testate fattura con ricerca multi-termine
   */
  async searchInvoices(params: {
    query?: string;
    year?: number | null;
    limit?: number;
  }): Promise<SupplierInvoice[]> {
    const db = await getDatabase();
    const whereClauses: string[] = [];
    const sqlParams: any[] = [];

    if (params.year) {
      whereClauses.push("year = ?");
      sqlParams.push(params.year);
    }

    if (params.query && params.query.trim() !== "") {
      const searchSql = buildMultiTermSqlSearch(
        params.query,
        ["supplier_name", "doc_number", "iban", "bank_name", "notes"],
        { numberedParameters: false, stripPunctuation: true }
      );
      if (searchSql.sql) {
        whereClauses.push(`(${searchSql.sql})`);
        sqlParams.push(...searchSql.params);
      }
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.floor(Number(params.limit) || 500));

    return db.select<SupplierInvoice[]>(
      `SELECT * FROM supplier_invoices ${whereSql} ORDER BY doc_date DESC LIMIT ?`,
      [...sqlParams, limit]
    );
  }

  async getInvoiceById(id: number): Promise<SupplierInvoice | undefined> {
    const db = await getDatabase();
    const [invoice] = await db.select<SupplierInvoice[]>("SELECT * FROM supplier_invoices WHERE id=$1", [id]);
    return invoice;
  }

  async getInvoiceLines(supplierName: string, docNumber: string, docDate: string, invoiceId?: number): Promise<SupplierInvoiceItem[]> {
    const db = await getDatabase();
    return db.select<SupplierInvoiceItem[]>(
      `SELECT * FROM supplier_invoice_items
       WHERE invoice_id = $4 OR ($4 IS NULL AND invoice_id IS NULL
         AND supplier_name = $1 AND doc_number = $2 AND doc_date = $3)
       ORDER BY line_number ASC, id ASC`,
      [supplierName, docNumber, docDate, invoiceId ?? null]
    );
  }

  /**
   * Recupera tutti i fornitori unici per il dropdown
   */
  async getUniqueSuppliers(): Promise<string[]> {
    const db = await getDatabase();
    const rows = await db.select<{ supplier_name: string }[]>(
      `SELECT DISTINCT supplier_name FROM supplier_invoices WHERE supplier_name IS NOT NULL AND supplier_name != '' ORDER BY supplier_name ASC`
    );
    return rows.map((r) => r.supplier_name);
  }
}

export const electronicInvoicesService = new ElectronicInvoicesService();

