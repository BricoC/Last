import { supabaseFetch } from "@/shared/services/supabaseSession";
import { invoke } from "@tauri-apps/api/core";
import { getDatabase } from "@/shared/data-layer/database";
import { applyLocalDatabaseBatch, type SqliteWrite } from "@/shared/data-layer/localDatabaseBatch";
import {
  matchesActiveSupabaseProject,
  normalizeSupabaseProjectUrl,
} from "@/shared/services/supabaseConfigCache";
import { Client, ClientDestination, ClientPhone } from "../models/client";
import { clientRepository } from "./clientRepository";
import { deduplicateDestinations } from "../utils/destinationUtils";
import { normalizeClientCanonicalKey } from "../utils/clientSearchUtils";
import { formatLocalitaForSupabase, parseCityAndProvince } from "../utils/cityProvinceUtils";

interface SupabaseConfig {
  projectUrl: string;
  anonKey: string;
}

interface ConfigStatus {
  config: SupabaseConfig | null;
  configPath: string;
}

interface SupabaseClientRow {
  id: number;
  cliente: string;
  indirizzo: string | null;
  localita: string | null;
  pagamento: string | null;
  piva: string | null;
  cod_fiscale: string | null;
  sdi: string | null;
  telefono: string | null;
  telefoni: unknown;
  destinazioni: unknown;
  created_at?: string;
}

export interface SyncClientsResult {
  totalFetched: number;
  imported: number;
  matchedPriceLists: number;
}

/**
 * Dizionario di corrispondenze note storiche tra nome cliente e codice listino
 */
const KNOWN_PRICE_LIST_ALIASES: Record<string, string[]> = {
  "CARTIERE CARRARA": ["LIST_CARMA"],
  "TREVITECH": ["LIST_TREVI"],
  "WEPA ITALIA": ["LIST_WEPA LISTINO"],
  "FALEGNAMERIA BARSELLA": ["LIST_BARSELLA"],
  "ASB SERVICE": ["LIST_ASB SERVICE SRL"],
  "RENAT": ["LIST_RENAT"],
  "FIBRACEL S.R.L.": ["LIST_FIBRACEL"],
  "FIBRACEL": ["LIST_FIBRACEL"],
  "ARTE DEL SERRAMENTO": ["LIST_ARTE DEL SERRAMENTO"],
  "ASSEM": ["LIST_ASSEM"],
  "KARTOGROUP": ["LIST_KARTOGROUP"],
  "CAMM": ["LIST_C.A.M.M."],
  "C.A.M.M.": ["LIST_C.A.M.M."],
};

export function findMatchingRemoteClientIds(
  remoteRows: Array<{ id: number; cliente: string | null | undefined }>,
  businessName: string
): number[] {
  const target = businessName.trim().toLowerCase();
  if (!target) return [];
  return remoteRows
    .filter((r) => typeof r.id === "number" && (r.cliente || "").trim().toLowerCase() === target)
    .map((r) => r.id);
}

export function shouldDeleteRemoteClient(businessName: string, activeLocalNames: string[]): boolean {
  const target = businessName.trim().toLowerCase();
  if (!target) return false;
  return !activeLocalNames.some((n) => n.trim().toLowerCase() === target);
}

export class ClientSyncService {
  private async getCredentials(): Promise<SupabaseConfig> {
    const status = await invoke<ConfigStatus>("load_supabase_config");
    if (!status.config || !status.config.projectUrl || !status.config.anonKey) {
      throw new Error("Configurazione Supabase mancante o non valida.");
    }
    return status.config;
  }

  /**
   * Propaga su Supabase Cloud l'eliminazione di un cliente archiviato in locale.
   * Non elimina da Supabase se esiste ancora un altro cliente attivo in locale con lo stesso nome esatto.
   */
  public async deleteClientFromSupabase(businessName: string, localClientId?: string): Promise<boolean> {
    const trimmed = businessName.trim();
    if (!trimmed) return false;

    try {
      const db = await getDatabase();
      const [deleted] = localClientId ? await db.select<Array<{ pending_previous_name: string | null }>>(
        "SELECT pending_previous_name FROM clients WHERE id = $1 AND deleted_at IS NOT NULL",
        [localClientId],
      ) : [];
      const aliases = new Set([trimmed, deleted?.pending_previous_name?.trim()].filter((name): name is string => Boolean(name)));
      const deletable: string[] = [];
      for (const name of aliases) {
        const active = await db.select<Array<{ business_name: string }>>(
          "SELECT business_name FROM clients WHERE deleted_at IS NULL AND LOWER(TRIM(business_name)) = LOWER(TRIM($1))",
          [name],
        );
        if (shouldDeleteRemoteClient(name, active.map((client) => client.business_name))) deletable.push(name);
      }
      if (!deletable.length) {
        if (localClientId) await db.execute(
          "DELETE FROM clients WHERE id = $1 AND deleted_at IS NOT NULL",
          [localClientId],
        );
        return true;
      }

      const creds = await this.getCredentials();
      if (localClientId) {
        const localRow = await db.select<{ project_url?: string | null }[]>(
          "SELECT project_url FROM clients WHERE id = $1 LIMIT 1",
          [localClientId]
        );
        if (!matchesActiveSupabaseProject(localRow[0]?.project_url, creds.projectUrl)) {
          return false;
        }
      }
      const listUrl = new URL("/rest/v1/clienti", creds.projectUrl);
      listUrl.searchParams.set("select", "id,cliente");
      listUrl.searchParams.set("order", "id.asc");
      listUrl.searchParams.set("limit", "1000");
      let offset = 0;
      const matches = new Set<number>();
      for (;;) {
        listUrl.searchParams.set("offset", String(offset));
        const response = await supabaseFetch(listUrl, { headers: { apikey: creds.anonKey } });
        if (!response.ok) return false;
        const rows = await response.json();
        if (!Array.isArray(rows)) return false;
        if (!rows.length) break;
        for (const name of deletable) for (const id of findMatchingRemoteClientIds(rows, name)) matches.add(id);
        offset += rows.length;
      }

      const matchingIds = [...matches];
      for (let index = 0; index < matchingIds.length; index += 200) {
        const delUrl = new URL("/rest/v1/clienti", creds.projectUrl);
        delUrl.searchParams.set("id", `in.(${matchingIds.slice(index, index + 200).join(",")})`);
        const delRes = await supabaseFetch(delUrl.toString(), {
          method: "DELETE",
          headers: {
            apikey: creds.anonKey,
          },
        });
        if (!delRes.ok) return false;
      }

      if (localClientId) {
        await db.execute("DELETE FROM clients WHERE id = $1 AND deleted_at IS NOT NULL", [localClientId]);
      } else {
        await db.execute(
          "DELETE FROM clients WHERE deleted_at IS NOT NULL AND LOWER(TRIM(business_name)) = LOWER(TRIM($1))",
          [trimmed]
        );
      }
      return true;
    } catch (err) {
      console.warn("[ClientSyncService] Eliminazione cliente su Supabase non riuscita (verrà ritentata):", err);
      return false;
    }
  }

  /**
   * Invia a Supabase Cloud tutte le eliminazioni clienti rimaste in coda offline.
   */
  public async syncPendingDeletionsToSupabase(): Promise<number> {
    const db = await getDatabase();
    const creds = await this.getCredentials();
    const pendingDeleted = await db.select<{ id: string; business_name: string; project_url?: string | null }[]>(
      "SELECT id, business_name, project_url FROM clients WHERE deleted_at IS NOT NULL AND sync_status = 'pending'"
    );
    const legacyCount = pendingDeleted.filter((row) => row.project_url == null).length;
    if (legacyCount > 0) {
      console.warn(
        `[ClientSyncService] Conservate ${legacyCount} eliminazioni clienti legacy prive di progetto di destinazione verificabile.`
      );
    }
    const matching = pendingDeleted.filter((row) =>
      matchesActiveSupabaseProject(row.project_url, creds.projectUrl)
    );
    let syncedCount = 0;
    for (const row of matching) {
      const ok = await this.deleteClientFromSupabase(row.business_name, row.id);
      if (ok) syncedCount++;
    }
    if (syncedCount !== matching.length) {
      throw new Error(`Eliminazioni clienti in sospeso: ${matching.length - syncedCount}`);
    }
    return syncedCount;
  }

  /**
   * Invia a Supabase Cloud tutti i clienti creati, modificati o eliminati offline.
   * Esegue 0 chiamate HTTP verso Supabase se non ci sono record pending in locale.
   */
  private pendingClientSync: Promise<{ pushed: number; deleted: number }> | null = null;

  public syncPendingClientsToSupabase(): Promise<{ pushed: number; deleted: number }> {
    if (this.pendingClientSync) return this.pendingClientSync;
    this.pendingClientSync = this.sendPendingClients().finally(() => { this.pendingClientSync = null; });
    return this.pendingClientSync;
  }

  private async sendPendingClients(): Promise<{ pushed: number; deleted: number }> {
    let deleted = 0;
    const failures: string[] = [];
    try {
      deleted = await this.syncPendingDeletionsToSupabase();
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }

    const db = await getDatabase();
    const creds = await this.getCredentials().catch(() => null);
    const pendingRows = await db.select<{ id: string; pending_previous_name: string | null; project_url?: string | null }[]>(
      "SELECT id, pending_previous_name, project_url FROM clients WHERE deleted_at IS NULL AND sync_status = 'pending'"
    );

    let pushed = 0;
    let queued = 0;
    for (const row of pendingRows) {
      if (!creds || (row.project_url != null && !matchesActiveSupabaseProject(row.project_url, creds.projectUrl))) continue;
      const client = await clientRepository.getClientById(row.id);
      if (!client) continue;
      queued++;
      const ok = await this.pushClientToSupabase(client, row.pending_previous_name ?? undefined);
      if (ok) pushed++;
    }

    if ((pushed > 0 || deleted > 0) && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("clients-data-updated"));
    }

    if (pushed !== queued) failures.push(`Modifiche clienti in sospeso: ${queued - pushed}`);
    if (failures.length) throw new Error(failures.join(" · "));
    return { pushed, deleted };
  }

  /**
   * Dopo l'unione di duplicati, rimuove dal Cloud i nomi duplicati archiviati e aggiorna il cliente principale.
   */
  public async syncMergedClientToSupabase(mergedClient: Client): Promise<boolean> {
    await this.syncPendingDeletionsToSupabase().catch(() => 0);
    return this.pushClientToSupabase(mergedClient);
  }

  private activeFullSyncPromise: Promise<SyncClientsResult> | null = null;

  /**
   * Sincronizza e scarica tutti i clienti da Supabase nel database locale
   */
  public syncAllFromSupabase(): Promise<SyncClientsResult> {
    if (this.activeFullSyncPromise) return this.activeFullSyncPromise;
    this.activeFullSyncPromise = this.executeFullSyncFromSupabase().finally(() => {
      this.activeFullSyncPromise = null;
    });
    return this.activeFullSyncPromise;
  }

  private async executeFullSyncFromSupabase(): Promise<SyncClientsResult> {
    // Prima di scaricare da Supabase, propaga eventuali modifiche ed eliminazioni locali pendenti
    await this.syncPendingClientsToSupabase();

    const creds = await this.getCredentials();
    const availablePriceLists = await clientRepository.getAllAvailablePriceLists();

    const PAGE_SIZE = 1000;
    const rows: SupabaseClientRow[] = [];
    const seenIds = new Set<string | number>();
    let expectedTotal: number | null = null;
    let lastId: string | number | null = null;
    let paginationComplete = true;
    while (true) {
      const url = new URL("/rest/v1/clienti", creds.projectUrl);
      url.searchParams.set("select", "*");
      url.searchParams.set("order", "id.asc");
      url.searchParams.set("limit", String(PAGE_SIZE));
      if (lastId !== null) {
        url.searchParams.set("id", `gt.${lastId}`);
      }
      const response = await supabaseFetch(url.toString(), {
        headers: { apikey: creds.anonKey, Prefer: "count=exact" },
      });
      if (!response.ok) throw new Error(`Errore connessione Supabase clienti: HTTP ${response.status}`);
      const rangeHeader = response.headers.get("content-range");
      const parsedTotal = rangeHeader ? Number(rangeHeader.split("/").pop()) : NaN;
      if (Number.isFinite(parsedTotal) && expectedTotal === null) {
        expectedTotal = parsedTotal;
      }
      const page = await response.json();
      if (!Array.isArray(page)) throw new Error("Inventario clienti cloud non valido");
      if (!page.length) break;
      for (const item of page) {
        if (item?.id != null && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          rows.push(item);
        }
      }
      const tailId = page[page.length - 1]?.id;
      if (tailId == null) {
        paginationComplete = false;
        break;
      }
      lastId = tailId;
      if (page.length < PAGE_SIZE) break;
    }
    let imported = 0;
    let matchedPriceLists = 0;

    const db = await getDatabase();

    // Evita di ricreare clienti la cui cancellazione locale non è ancora andata a buon fine sul cloud
    const activeProjectUrl = normalizeSupabaseProjectUrl(creds.projectUrl);
    const pendingDeletedRows = await db.select<{ business_name: string; project_url?: string | null }[]>(
      "SELECT business_name, project_url FROM clients WHERE deleted_at IS NOT NULL AND sync_status = 'pending'"
    );
    const pendingDeletedNames = new Set(
      pendingDeletedRows
        .filter((r) => matchesActiveSupabaseProject(r.project_url, activeProjectUrl))
        .map((r) => r.business_name.trim().toLowerCase())
        .filter(Boolean)
    );

    // Ottimizzazione P1: Pre-caricamento in memoria di tutti i clienti locali in una Map per eliminare query N+1
    const existingRows = await db.select<{
      id: string;
      business_name: string;
      price_lists_json: string | null;
      destinations_json: string | null;
      sync_status: string | null;
      project_url?: string | null;
    }[]>(
      "SELECT id, business_name, price_lists_json, destinations_json, sync_status, project_url FROM clients WHERE deleted_at IS NULL"
    );
    const existingMap = new Map<
      string,
      {
        id: string;
        price_lists_json: string | null;
        destinations_json: string | null;
        sync_status?: string | null;
        project_url?: string | null;
      }
    >();
    for (const r of existingRows) {
      existingMap.set(r.business_name.trim().toLowerCase(), r);
    }
    const remoteNamesLower = new Set<string>();

    interface PreparedClientWrite {
      id: string;
      businessName: string;
      address: string | null;
      city: string | null;
      province: string | null;
      vatNumber: string | null;
      fiscalCode: string | null;
      sdiCode: string | null;
      paymentMethod: string | null;
      destinationsJson: string;
      phonesJson: string;
      priceListsJson: string;
      isUpdate: boolean;
    }

    const writes: PreparedClientWrite[] = [];

    for (const row of rows) {
      const businessName = (row.cliente || "").trim();
      if (!businessName) continue;
      const lowerName = businessName.toLowerCase();
      remoteNamesLower.add(lowerName);
      if (pendingDeletedNames.has(lowerName)) continue;

      // Parsing localita ("TASSIGNANO - LU", "LUNATA (LU) (LU)") -> citta e provincia pulite
      const { city, province } = parseCityAndProvince(row.localita);

      // Parsing destinazioni (supporta sia array JSONB che stringa JSON serializzata)
      const destinations: ClientDestination[] = [];
      let rawDestList: unknown = row.destinazioni;
      if (typeof rawDestList === "string" && rawDestList.trim()) {
        try {
          rawDestList = JSON.parse(rawDestList);
        } catch {
          rawDestList = [];
        }
      }
      if (Array.isArray(rawDestList)) {
        for (const d of rawDestList) {
          if (typeof d === "object" && d !== null) {
            const destObj = d as Record<string, unknown>;
            destinations.push({
              id: String(destObj.id || crypto.randomUUID()),
              citta: String(destObj.citta || ""),
              luogo: String(destObj.luogo || ""),
              note: typeof destObj.note === "string" ? destObj.note : undefined,
            });
          }
        }
      }

      // Parsing telefoni
      const phones: ClientPhone[] = [];
      if (Array.isArray(row.telefoni)) {
        for (const p of row.telefoni) {
          if (typeof p === "object" && p !== null) {
            const phoneObj = p as Record<string, unknown>;
            if (phoneObj.numero) {
              phones.push({
                id: String(phoneObj.id || crypto.randomUUID()),
                nome: String(phoneObj.nome || "Telefono"),
                numero: String(phoneObj.numero || ""),
              });
            }
          }
        }
      } else if (row.telefono && row.telefono.trim()) {
        phones.push({
          id: crypto.randomUUID(),
          nome: "Principale",
          numero: row.telefono.trim(),
        });
      }

      // Ricerca rapida in memoria O(1)
      const existing = existingMap.get(lowerName);
      if (existing?.project_url && !matchesActiveSupabaseProject(existing.project_url, activeProjectUrl)) {
        continue;
      }
      if (existing?.sync_status === "pending") continue;

      let priceLists: string[] = [];
      if (existing && existing.price_lists_json) {
        try {
          const parsed = JSON.parse(existing.price_lists_json);
          if (Array.isArray(parsed) && parsed.length > 0) {
            priceLists = parsed;
          }
        } catch {
          priceLists = [];
        }
      }

      // Se non ha ancora listini associati, effettua l'auto-matching intelligente
      if (priceLists.length === 0) {
        priceLists = this.autoMatchPriceLists(businessName, availablePriceLists);
        if (priceLists.length > 0) matchedPriceLists++;
      }

      // Se Supabase restituisce destinazioni NULL/assenti (sync legacy/parziali) ma in locale esistono
      // destinazioni salvate, preserviamo quelle locali; un array [] esplicito invece azzera le destinazioni.
      let effectiveDestinations = destinations;
      if (row.destinazioni == null && effectiveDestinations.length === 0 && existing?.destinations_json) {
        try {
          const parsedExistingDests = JSON.parse(existing.destinations_json);
          if (Array.isArray(parsedExistingDests) && parsedExistingDests.length > 0) {
            effectiveDestinations = parsedExistingDests as ClientDestination[];
          }
        } catch {
          // ignore malformed local json
        }
      }

      const clientId = existing ? existing.id : crypto.randomUUID();

      writes.push({
        id: clientId,
        businessName,
        address: row.indirizzo || null,
        city: city || null,
        province: province || null,
        vatNumber: row.piva || null,
        fiscalCode: row.cod_fiscale || null,
        sdiCode: row.sdi || null,
        paymentMethod: row.pagamento || null,
        destinationsJson: JSON.stringify(effectiveDestinations),
        phonesJson: JSON.stringify(phones),
        priceListsJson: JSON.stringify(priceLists),
        isUpdate: !!existing,
      });

      if (!existing) {
        existingMap.set(businessName.toLowerCase(), {
          id: clientId,
          price_lists_json: JSON.stringify(priceLists),
          destinations_json: JSON.stringify(effectiveDestinations),
        });
      }
    }

    // Esecuzione batch senza transazione SQL multi-statement sul pool tauri-plugin-sql
    // (evita lock residui su connessioni diverse del pool sqlx)
    const now = new Date().toISOString();
    const batchWrites: SqliteWrite[] = [];
    for (const w of writes) {
        if (w.isUpdate) {
          batchWrites.push({
            sql: `UPDATE clients SET
              business_name = $1, address = $2, city = $3, province = $4,
              vat_number = $5, fiscal_code = $6, sdi_code = $7, payment_method = $8,
              destinations_json = $9, phones_json = $10, price_lists_json = $11,
              is_active = 1, updated_at = $12, updated_by = 'supabase_sync',
              sync_status = 'synced', project_url = $13
            WHERE id = $14 AND deleted_at IS NULL AND COALESCE(sync_status, '') <> 'pending'`,
            params: [
              w.businessName,
              w.address,
              w.city,
              w.province,
              w.vatNumber,
              w.fiscalCode,
              w.sdiCode,
              w.paymentMethod,
              w.destinationsJson,
              w.phonesJson,
              w.priceListsJson,
              now,
              activeProjectUrl,
              w.id,
            ],
          });
        } else {
          batchWrites.push({
            sql: `INSERT INTO clients (
              id, business_name, address, city, province, vat_number,
              fiscal_code, sdi_code, payment_method, destinations_json,
              phones_json, price_lists_json, is_active, created_at,
              updated_at, updated_by, sync_status, project_url
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1, $13, $13, 'supabase_sync', 'synced', $14
            )`,
            params: [
              w.id,
              w.businessName,
              w.address,
              w.city,
              w.province,
              w.vatNumber,
              w.fiscalCode,
              w.sdiCode,
              w.paymentMethod,
              w.destinationsJson,
              w.phonesJson,
              w.priceListsJson,
              now,
              activeProjectUrl,
            ],
          });
        }
      }

      // Allinea eventuali clienti già sincronizzati ma rimossi da Supabase da un altro PC
      // solo se l'inventario scaricato è completo (nessuno shift/troncamento di paginazione)
      const isCompleteSnapshot =
        paginationComplete && (expectedTotal === null || rows.length === expectedTotal);
      if (isCompleteSnapshot && rows.length > 0) {
        for (const existing of existingRows) {
          if (
            existing.sync_status === "synced" &&
            matchesActiveSupabaseProject(existing.project_url, activeProjectUrl) &&
            !remoteNamesLower.has(existing.business_name.trim().toLowerCase())
          ) {
            batchWrites.push({
              sql: `DELETE FROM clients WHERE id = $1 AND deleted_at IS NULL AND sync_status = 'synced'`,
              params: [existing.id],
            });
          }
        }
      }

      if (batchWrites.length > 0) {
        await applyLocalDatabaseBatch(batchWrites);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("clients-data-updated"));
        }
      }
      imported = writes.length;

    return {
      totalFetched: rows.length,
      imported,
      matchedPriceLists,
    };
  }

  /**
   * Salva o sincronizza un singolo cliente su Supabase Cloud.
   * Se il cliente è stato rinominato, ricerca per vecchio nome su Supabase per aggiornare il record esistente anziché duplicarlo.
   * Al successo dell'operazione, aggiorna lo stato locale SQLite a 'synced'.
   */
  public async pushClientToSupabase(client: Client, oldBusinessName?: string): Promise<boolean> {
    try {
      const creds = await this.getCredentials();
      const clientProjectUrl = (client as Client & { project_url?: string | null }).project_url;
      if (clientProjectUrl != null && !matchesActiveSupabaseProject(clientProjectUrl, creds.projectUrl)) {
        return false;
      }
      const localita = formatLocalitaForSupabase(client.city, client.province);

      const payload = {
        cliente: client.business_name.toUpperCase(),
        indirizzo: client.address || "",
        localita: localita || "",
        pagamento: client.payment_method || "",
        piva: client.vat_number || "",
        cod_fiscale: client.fiscal_code || "",
        sdi: client.sdi_code || "",
        telefoni: client.phones || [],
        destinazioni: client.destinations || [],
      };

      let supId: number | null = null;
      const searchNames: string[] = [];
      if (oldBusinessName && oldBusinessName.trim().toUpperCase() !== client.business_name.trim().toUpperCase()) {
        searchNames.push(oldBusinessName.trim().toUpperCase());
      }
      searchNames.push(client.business_name.trim().toUpperCase());

      for (const nameToSearch of searchNames) {
        const checkUrl = new URL("/rest/v1/clienti", creds.projectUrl);
        const escapedLike = nameToSearch.replace(/[\\%_*]/g, (m) => `\\${m}`);
        checkUrl.searchParams.set("cliente", `ilike.${escapedLike}`);
        const checkRes = await supabaseFetch(checkUrl.toString(), {
          headers: {
            apikey: creds.anonKey,
          },
        });
        if (!checkRes.ok) throw new Error(`Ricerca cliente: HTTP ${checkRes.status}`);
        const found = await checkRes.json();
        if (Array.isArray(found) && found.length === 1 && typeof found[0]?.id === "number") {
          supId = found[0].id;
          break;
        }
        if (!Array.isArray(found) || found.length > 0) throw new Error("Risultato ambiguo per la ragione sociale");
      }

      if (supId === null && client.vat_number && client.vat_number.trim().length >= 8) {
        const vatUrl = new URL("/rest/v1/clienti", creds.projectUrl);
        vatUrl.searchParams.set("piva", `eq.${client.vat_number.trim()}`);
        vatUrl.searchParams.set("select", "id,cliente");
        const vatRes = await supabaseFetch(vatUrl, {
          headers: { apikey: creds.anonKey },
        });
        if (!vatRes.ok) throw new Error(`Ricerca P.IVA: HTTP ${vatRes.status}`);
        const matches = await vatRes.json();
        if (!Array.isArray(matches) || matches.length > 1) throw new Error("P.IVA non univoca");
        if (matches.length === 1) {
          const match = matches[0];
          if (typeof match.id !== "number" ||
            !searchNames.includes(String(match.cliente ?? "").trim().toUpperCase())) {
            throw new Error("La P.IVA appartiene a una ragione sociale diversa");
          }
          supId = match.id;
        }
      }

      let res: Response;
      if (supId !== null) {
        const patchUrl = new URL(`/rest/v1/clienti?id=eq.${supId}`, creds.projectUrl);
        res = await supabaseFetch(patchUrl.toString(), {
          method: "PATCH",
          headers: {
            apikey: creds.anonKey,
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const updatedRows = await res.json().catch(() => null);
          if (Array.isArray(updatedRows) && updatedRows.length === 0) {
            throw new Error(`Cliente #${supId} non trovato o eliminato su Supabase durante l'aggiornamento`);
          }
        }
      } else {
        const insertUrl = new URL("/rest/v1/clienti", creds.projectUrl);
        res = await supabaseFetch(insertUrl.toString(), {
          method: "POST",
          headers: {
            apikey: creds.anonKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
      }

      if (res.ok) {
        const db = await getDatabase();
        await db.execute(
          `UPDATE clients SET
            sync_status = CASE WHEN updated_at = $2 THEN 'synced' ELSE sync_status END,
            pending_previous_name = CASE WHEN updated_at = $2 THEN NULL ELSE $3 END,
            project_url = CASE WHEN updated_at = $2 THEN COALESCE(project_url, $4) ELSE project_url END
            WHERE id = $1 AND deleted_at IS NULL AND sync_status = 'pending'`,
          [client.id, client.updated_at, client.business_name, normalizeSupabaseProjectUrl(creds.projectUrl)]
        );
        return true;
      }
      return false;
    } catch (err) {
      console.warn("[ClientSyncService] Salvataggio Supabase non riuscito (proseguito in locale):", err);
      return false;
    }
  }

  /**
   * Rileva e importa clienti presenti nei DDT locali ma non ancora in anagrafica,
   * estraendo tutti i valori disponibili (indirizzo, città, pagamenti, destinazioni multiple, p.iva).
   */
  public async importMissingClientsFromDdts(): Promise<{ added: number }> {
    const db = await getDatabase();
    const creds = await this.getCredentials().catch(() => null);
    const activeProjectUrl = creds ? normalizeSupabaseProjectUrl(creds.projectUrl) : null;
    if (!activeProjectUrl) return { added: 0 };
    const availablePriceLists = await clientRepository.getAllAvailablePriceLists();

    // Recupera tutti i DDT del progetto attivo ordinati per data decrescente (i più recenti hanno priorità)
    const ddtRows = await db.select<{
      client_name: string;
      client_address: string | null;
      client_city: string | null;
      client_vat: string | null;
      client_fiscal_code: string | null;
      client_sdi: string | null;
      payment_method: string | null;
      destination_name: string | null;
      destination_address: string | null;
      destination_city: string | null;
    }[]>(
      `SELECT 
        client_name, client_address, client_city, client_vat, client_fiscal_code,
        client_sdi, payment_method, destination_name, destination_address, destination_city
       FROM ddt_documents 
       WHERE client_name IS NOT NULL 
         AND TRIM(client_name) <> '' 
         AND TRIM(client_name) <> 'Cliente'
         AND deleted_at IS NULL
         AND project_url = $1
       ORDER BY doc_date DESC`,
      [activeProjectUrl]
    );

    // Recupera l'elenco dei clienti già salvati per il progetto attivo (esatti e canonici) per evitare ricreazione di duplicati (es. CAMM vs C.A.M.M.)
    const existingRows = await db.select<{ id: string; business_name: string; address: string | null }[]>(
      "SELECT id, business_name, address FROM clients WHERE deleted_at IS NULL AND project_url = $1 ORDER BY CASE WHEN address IS NOT NULL AND TRIM(address) <> '' THEN 0 ELSE 1 END, LENGTH(business_name) DESC",
      [activeProjectUrl]
    );
    const existingSet = new Set<string>();
    const existingCanonicalMap = new Map<string, { id: string; business_name: string }>();
    for (const r of existingRows) {
      const exactKey = r.business_name.toUpperCase().trim();
      if (exactKey) existingSet.add(exactKey);
      const canonicalKey = normalizeClientCanonicalKey(r.business_name);
      if (canonicalKey && !existingCanonicalMap.has(canonicalKey)) {
        existingCanonicalMap.set(canonicalKey, { id: r.id, business_name: r.business_name });
      }
    }

    const softDeletedRows = await db.select<{ business_name: string }[]>(
      "SELECT business_name FROM clients WHERE deleted_at IS NOT NULL AND project_url = $1",
      [activeProjectUrl]
    );
    const softDeletedSet = new Set(
      softDeletedRows.map((r) => r.business_name.toUpperCase().trim()).filter(Boolean)
    );

    // Mappa per aggregare i dati dei clienti mancanti
    interface ExtractedClientData {
      business_name: string;
      address: string;
      city: string;
      province: string;
      vat_number: string;
      fiscal_code: string;
      sdi_code: string;
      payment_method: string;
      destinationsMap: Map<string, ClientDestination>;
    }

    const missingClients = new Map<string, ExtractedClientData>();
    const canonicalReassignments = new Map<string, { id: string; business_name: string }>();

    for (const row of ddtRows) {
      const rawName = row.client_name.trim();
      const normName = rawName.toUpperCase();
      if (!normName || existingSet.has(normName) || softDeletedSet.has(normName)) continue;

      const canonicalMatch = existingCanonicalMap.get(normalizeClientCanonicalKey(normName));
      if (canonicalMatch) {
        if (canonicalMatch.business_name.trim().toUpperCase() !== normName) {
          canonicalReassignments.set(rawName, canonicalMatch);
        }
        continue;
      }

      if (!missingClients.has(normName)) {
        const { city, province } = parseCityAndProvince(row.client_city);

        missingClients.set(normName, {
          business_name: normName,
          address: (row.client_address || "").trim(),
          city,
          province,
          vat_number: (row.client_vat || "").trim(),
          fiscal_code: (row.client_fiscal_code || "").trim(),
          sdi_code: (row.client_sdi || "").trim(),
          payment_method: (row.payment_method || "").trim(),
          destinationsMap: new Map(),
        });
      }

      const clientData = missingClients.get(normName)!;

      // Aggiorna campi se non ancora trovati
      if (!clientData.address && row.client_address) clientData.address = row.client_address.trim();
      if (!clientData.city && row.client_city) {
        const parsed = parseCityAndProvince(row.client_city);
        clientData.city = parsed.city;
        if (!clientData.province && parsed.province) {
          clientData.province = parsed.province;
        }
      }
      if (!clientData.vat_number && row.client_vat) clientData.vat_number = row.client_vat.trim();
      if (!clientData.fiscal_code && row.client_fiscal_code) clientData.fiscal_code = row.client_fiscal_code.trim();
      if (!clientData.sdi_code && row.client_sdi) clientData.sdi_code = row.client_sdi.trim();
      if (!clientData.payment_method && row.payment_method) clientData.payment_method = row.payment_method.trim();

      // Le destinazioni salvate in anagrafica si aggiungono solo manualmente dalla pagina Clienti
      // o tramite "Nuova destinazione permanente" in DDT Studio (non in automatico dai DDT).
    }

    let added = 0;
    const now = new Date().toISOString();
    const savedClients: Client[] = [];

    for (const [aliasName, canonicalTarget] of canonicalReassignments.entries()) {
        await db.execute(
          `UPDATE ddt_documents
           SET client_name = $1,
               client_id = $2,
               updated_at = $3,
               sync_status = CASE WHEN sync_status = 'synced' THEN 'pending' ELSE sync_status END
           WHERE LOWER(TRIM(client_name)) = LOWER(TRIM($4)) AND deleted_at IS NULL AND project_url = $5`,
          [canonicalTarget.business_name, canonicalTarget.id, now, aliasName, activeProjectUrl]
        );
      }

      for (const [name, data] of missingClients.entries()) {
        const autoPriceLists = this.autoMatchPriceLists(name, availablePriceLists);
        const destinationsList = deduplicateDestinations(Array.from(data.destinationsMap.values()));
        const id = crypto.randomUUID();
        const destinationsJson = JSON.stringify(destinationsList);
        const priceListsJson = JSON.stringify(autoPriceLists);
        const phonesJson = JSON.stringify([]);

        await db.execute(
          `INSERT INTO clients (
            id, business_name, address, city, province, vat_number,
            fiscal_code, sdi_code, payment_method, destinations_json,
            price_lists_json, phones_json, is_active, created_at,
            updated_at, updated_by, sync_status, project_url
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1, $13, $13, 'ddt_import', 'pending', $14
          )`,
          [
            id,
            name,
            data.address || null,
            data.city || null,
            data.province || null,
            data.vat_number || null,
            data.fiscal_code || null,
            data.sdi_code || null,
            data.payment_method || null,
            destinationsJson,
            priceListsJson,
            phonesJson,
            now,
            activeProjectUrl,
          ]
        );

        savedClients.push({
          id,
          business_name: name,
          address: data.address || undefined,
          city: data.city || undefined,
          province: data.province || undefined,
          vat_number: data.vat_number || undefined,
          fiscal_code: data.fiscal_code || undefined,
          sdi_code: data.sdi_code || undefined,
          payment_method: data.payment_method || undefined,
          destinations: destinationsList,
          phones: [],
          price_lists: autoPriceLists,
          is_active: true,
          created_at: now,
          updated_at: now,
          updated_by: "ddt_import",
          deleted_at: null,
          sync_status: "pending",
          project_url: activeProjectUrl,
        });
        added++;
      }

    // Sincronizza in modo serializzato su Supabase Cloud dopo il salvataggio locale
    if (savedClients.length > 0) {
      void this.syncPendingClientsToSupabase().catch(console.warn);
    }

    return { added };
  }

  /**
   * Algoritmo di abbinamento automatico intelligente tra nome cliente e listini disponibili
   */
  public autoMatchPriceLists(businessName: string, availablePriceLists: string[]): string[] {
    const normName = businessName.toUpperCase().trim();
    if (!normName) return [];

    // 1. Controllo corrispondenze note (Alias manuali storici)
    for (const [key, aliases] of Object.entries(KNOWN_PRICE_LIST_ALIASES)) {
      if (normName === key || normName.includes(key) || key.includes(normName)) {
        const matched = aliases.filter((a) => availablePriceLists.includes(a));
        if (matched.length > 0) return matched;
      }
    }

    // 2. Controllo "LIST_" + nome esatto (case-insensitive)
    const directListName = `LIST_${normName}`;
    if (availablePriceLists.includes(directListName)) {
      return [directListName];
    }

    // 3. Normalizzazione senza tipi societari e punteggiatura
    const stripCompany = (s: string) =>
      s
        .toUpperCase()
        .replace(/[.\-_,;:\/\\()]/g, " ")
        .replace(/\b(S\.?R\.?L\.?S?|S\.?P\.?A\.?|S\.?N\.?C\.?|S\.?A\.?S\.?|S\.?R\.?L|S\.?P\.?A)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();

    const cleanClient = stripCompany(normName);

    // Controlla se un listino ha esattamente lo stesso nome ripulito
    for (const listino of availablePriceLists) {
      const cleanListino = stripCompany(listino.replace(/^LIST_/i, ""));
      if (cleanClient === cleanListino && cleanClient.length >= 3) {
        return [listino];
      }
    }

    // Nessun match forzato su singole parole comuni: se non è una corrispondenza certa, non associare nulla
    return [];
  }
}

export const clientSyncService = new ClientSyncService();
