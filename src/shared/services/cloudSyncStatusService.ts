import { supabaseFetch } from "@/shared/services/supabaseSession";
import { getLastKnownSupabaseProjectUrl, normalizeSupabaseProjectUrl } from "./supabaseConfigCache";
import { invoke } from "@tauri-apps/api/core";
import { getDatabase } from "@/shared/data-layer/database";
import type { IncrementalSyncResult } from "@/features/ddt-studio/services/ddtIncrementalSyncService";

export interface RecentActivityItem {
  area: string;
  label: string;
  timestamp: string;
}

export interface CloudSyncStatusInfo {
  isConfigured: boolean;
  isChecking: boolean;
  error?: string | null;

  // Stato Locale (Ultimo scaricamento nel programma)
  localLastSyncDate: Date | null;
  localLastSyncSummary: string | null;
  localLatestDdt: {
    year: number;
    number: number;
    date: string;
    client: string;
  } | null;
  localLatestListino: {
    code: string;
    description: string;
    updatedAt: string | null;
  } | null;
  localRecentChanges?: RecentActivityItem[];

  // Stato Remoto (Effettivo aggiornamento su Supabase)
  remoteLatestDate: Date | null;
  remoteLatestSummary: string | null;
  remoteLatestDdt: {
    year: number;
    number: number;
    date: string;
    client: string;
    createdAt?: string;
  } | null;
  remoteLatestListino: {
    code: string;
    description: string;
    updatedAt: string | null;
  } | null;
  remoteRecentChanges?: RecentActivityItem[];

  // Confronto Allineamento
  hasPendingRemoteChanges: boolean;
  hasPendingLocalChanges?: boolean;
  canAutoSync?: boolean;
  alignmentMessage: string;
}

export function formatSyncTimestamp(date: Date | string | null | undefined): string {
  if (!date) return "Nessuna sincronizzazione registrata";
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return "Data non disponibile";

  const pad = (n: number) => String(n).padStart(2, "0");
  const day = pad(d.getDate());
  const month = pad(d.getMonth() + 1);
  const year = d.getFullYear();
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  const seconds = pad(d.getSeconds());

  const today = new Date();
  const isToday =
    d.getDate() === today.getDate() &&
    d.getMonth() === today.getMonth() &&
    d.getFullYear() === today.getFullYear();

  if (isToday) {
    return `Oggi alle ${hours}:${minutes}:${seconds}`;
  }
  return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
}

export function formatRelativeTime(date: Date | string | null | undefined): string {
  if (!date) return "";
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return "";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 10) return "appena adesso";
  if (diffSec < 60) return `${diffSec} sec fa`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min fa`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} ore fa`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} gg fa`;
}

class CloudSyncStatusService {
  private lastStatus: CloudSyncStatusInfo | null = null;
  private lastCheckTime = 0;
  private isChecking = false;

  public async getStatus(forceRefresh = false): Promise<CloudSyncStatusInfo> {
    const now = Date.now();
    // Cache di 15 secondi a meno che non sia forzato
    if (!forceRefresh && this.lastStatus && now - this.lastCheckTime < 15000) {
      return this.lastStatus;
    }
    if (this.isChecking && !forceRefresh && this.lastStatus) {
      return this.lastStatus;
    }

    this.isChecking = true;
    try {
      const status = await this.computeStatus();
      this.lastStatus = status;
      this.lastCheckTime = Date.now();
      return status;
    } finally {
      this.isChecking = false;
    }
  }

  private async computeStatus(): Promise<CloudSyncStatusInfo> {
    // 1. Carica configurazione Supabase
    const cfgStatus = await invoke<{ config: { projectUrl: string; anonKey: string } | null }>(
      "load_supabase_config"
    ).catch(() => null);

    const isConfigured = Boolean(cfgStatus?.config?.projectUrl && cfgStatus?.config?.anonKey);

    // 2. Lettura dati locali
    let localLastSyncDate: Date | null = null;
    const storedTimestamp = localStorage.getItem("last_supabase_sync_timestamp");
    if (storedTimestamp) {
      const parsed = new Date(storedTimestamp);
      if (!isNaN(parsed.getTime())) {
        localLastSyncDate = parsed;
      }
    }
    const localLastSyncSummary = localStorage.getItem("last_supabase_sync_summary") || null;

    let localLatestDdt: CloudSyncStatusInfo["localLatestDdt"] = null;
    let localLatestListino: CloudSyncStatusInfo["localLatestListino"] = null;
    let localRecentChanges: RecentActivityItem[] = [];
    let hasPendingLocalChanges = false;
    let pendingLocalLabels: string[] = [];
    let localError: string | null = null;

    try {
      const db = await getDatabase();
      const ddtRows = await db.select<
        { year: number; doc_number: number; date: string; client_name: string }[]
      >(
        `SELECT year, doc_number, doc_date as date, client_name 
         FROM ddt_documents 
         WHERE deleted_at IS NULL AND doc_number IS NOT NULL 
         ORDER BY year DESC, doc_number DESC 
         LIMIT 1;`
      );
      if (ddtRows.length > 0) {
        localLatestDdt = {
          year: ddtRows[0].year,
          number: ddtRows[0].doc_number,
          date: ddtRows[0].date || "",
          client: ddtRows[0].client_name || "",
        };
      }

      const listinoRows = await db.select<
        { codice_articolo: string; descrizione: string; updated_at: string }[]
      >(
        `SELECT codice_articolo, descrizione, updated_at 
         FROM listino_generale 
         WHERE updated_at IS NOT NULL AND updated_at != '' 
         ORDER BY updated_at DESC 
         LIMIT 1;`
      );
      if (listinoRows.length > 0) {
        localLatestListino = {
          code: listinoRows[0].codice_articolo || "",
          description: listinoRows[0].descrizione || "",
          updatedAt: listinoRows[0].updated_at || null,
        };
      }
      const activeProjectUrl = normalizeSupabaseProjectUrl(cfgStatus?.config?.projectUrl ?? "");
      const [pending] = await db.select<{
        priceLists: number;
        companySettings: number;
        emailSettings: number;
        ddt: number;
        quotes: number;
        clients: number;
        offers: number;
        notes: number;
        invoices: number;
        orders: number;
        queue: number;
      }[]>(`SELECT
        (EXISTS(SELECT 1 FROM listino_generale WHERE sync_revision IS NOT NULL)
         OR EXISTS(SELECT 1 FROM listini_clienti WHERE sync_revision IS NOT NULL)) AS priceLists,
        EXISTS(SELECT 1 FROM company_settings WHERE id = 'company_profile' AND deleted_at IS NULL AND sync_status = 'pending') AS companySettings,
        EXISTS(SELECT 1 FROM email_settings WHERE id = 'email_config' AND deleted_at IS NULL AND sync_status = 'pending') AS emailSettings,
        ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM ddt_documents WHERE sync_status = 'pending' AND status <> 'bozza' AND (project_url = $1 OR project_url IS NULL))) AS ddt,
        ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM quotes WHERE sync_status = 'pending' AND project_url = $1)) AS quotes,
        ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM clients WHERE sync_status = 'pending' AND project_url = $1)) AS clients,
        ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM offers WHERE sync_status = 'pending' AND project_url = $1)) AS offers,
        ($1 IS NOT NULL AND (EXISTS(SELECT 1 FROM notes WHERE sync_status = 'pending' AND project_url = $1)
         OR EXISTS(SELECT 1 FROM note_deletions WHERE project_url = $1))) AS notes,
        ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM supplier_invoices WHERE cloud_upload_pending = 1 AND project_url = $1)) AS invoices,
        ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM orders WHERE sync_status = 'pending' AND project_url = $1)) AS orders,
        ($1 IS NOT NULL AND EXISTS(SELECT 1 FROM pending_cloud_operations WHERE project_url = $1)) AS queue`,
        [activeProjectUrl]
      );
      if (pending) {
        if (pending.ddt) pendingLocalLabels.push("DDT");
        if (pending.priceLists) pendingLocalLabels.push("Listini");
        if (pending.clients) pendingLocalLabels.push("Clienti");
        if (pending.quotes) pendingLocalLabels.push("Preventivi");
        if (pending.offers) pendingLocalLabels.push("Offerte");
        if (pending.orders) pendingLocalLabels.push("Ordini");
        if (pending.invoices) pendingLocalLabels.push("Fatture");
        if (pending.notes) pendingLocalLabels.push("Note");
        if (pending.companySettings) pendingLocalLabels.push("Dati aziendali");
        if (pending.emailSettings) pendingLocalLabels.push("Impostazioni email");
        if (pending.queue) pendingLocalLabels.push("Operazioni in coda");
      }
      try {
        const { readOrderQueueFromSqlite } = await import("@/shared/data-layer/orderQueueBackup");
        const orderQueue = await readOrderQueueFromSqlite(db);
        const hasPendingOrderQueue = orderQueue.some(
          (item) =>
            !item.projectUrl ||
            (activeProjectUrl && normalizeSupabaseProjectUrl(item.projectUrl) === activeProjectUrl)
        );
        if (hasPendingOrderQueue && !pendingLocalLabels.includes("Ordini")) {
          pendingLocalLabels.push("Ordini (coda offline)");
        }
      } catch {
        // Tabella order_offline_queue non ancora creata su DB vuoto
      }
      if (activeProjectUrl) {
        try {
          const [otherProj] = await db.select<{ hasOther: number }[]>(
            `SELECT (
              EXISTS(SELECT 1 FROM clients WHERE sync_status = 'pending' AND project_url IS NOT NULL AND project_url != $1)
              OR EXISTS(SELECT 1 FROM quotes WHERE sync_status = 'pending' AND project_url IS NOT NULL AND project_url != $1)
              OR EXISTS(SELECT 1 FROM offers WHERE sync_status = 'pending' AND project_url IS NOT NULL AND project_url != $1)
              OR EXISTS(SELECT 1 FROM notes WHERE sync_status = 'pending' AND project_url IS NOT NULL AND project_url != $1)
              OR EXISTS(SELECT 1 FROM orders WHERE sync_status = 'pending' AND project_url IS NOT NULL AND project_url != $1)
              OR EXISTS(SELECT 1 FROM pending_cloud_operations WHERE project_url IS NOT NULL AND project_url != $1)
            ) AS hasOther`,
            [activeProjectUrl]
          );
          if (otherProj?.hasOther) {
            pendingLocalLabels.push("Altro progetto");
          }
        } catch {
          // Ignora su mock o schema parziali
        }
      }
      hasPendingLocalChanges = pendingLocalLabels.length > 0;
      try {
        const recentRows = await db.select<RecentActivityItem[]>(
          `SELECT area, label, timestamp FROM (
             SELECT 'DDT' AS area, 'DDT n. ' || doc_number || ' (' || year || ')' AS label, COALESCE(updated_at, created_at) AS timestamp
               FROM ddt_documents WHERE deleted_at IS NULL AND doc_number IS NOT NULL
             UNION ALL
             SELECT 'Preventivi' AS area, 'Preventivo ' || COALESCE(CAST(quote_number AS TEXT), id) AS label, updated_at AS timestamp
               FROM quotes WHERE deleted_at IS NULL
             UNION ALL
             SELECT 'Ordini' AS area, COALESCE(NULLIF(description, ''), NULLIF(supplier_name, ''), 'Ordine') AS label, updated_at AS timestamp
               FROM orders WHERE is_deleted = 0
             UNION ALL
             SELECT 'Note' AS area, COALESCE(NULLIF(title, ''), 'Nota') AS label, updated_at AS timestamp
               FROM notes
             UNION ALL
             SELECT 'Offerte' AS area, COALESCE(NULLIF(requester, ''), 'Offerta') AS label, updated_at AS timestamp
               FROM offers
             UNION ALL
             SELECT 'Clienti' AS area, COALESCE(NULLIF(business_name, ''), 'Cliente') AS label, updated_at AS timestamp
               FROM clients WHERE deleted_at IS NULL
             UNION ALL
             SELECT 'Listino Gen.' AS area, COALESCE(NULLIF(codice_articolo, ''), descrizione) AS label, updated_at AS timestamp
               FROM listino_generale WHERE updated_at IS NOT NULL AND updated_at != ''
             UNION ALL
             SELECT 'Listino Clienti' AS area, COALESCE(NULLIF(codice_articolo, ''), descrizione) AS label, updated_at AS timestamp
               FROM listini_clienti WHERE updated_at IS NOT NULL AND updated_at != ''
           )
           WHERE timestamp IS NOT NULL AND timestamp != ''
           ORDER BY timestamp DESC
           LIMIT 5`
        );
        localRecentChanges = (recentRows || []).filter((r) => Boolean(r?.timestamp));
      } catch {
        // Fallback silenzioso su DB parziali o mock di test
      }
    } catch (err) {
      console.warn("[CloudSyncStatus] Errore lettura dati locali SQLite:", err);
      localError = "Verifica dei dati locali incompleta";
    }

    if (!isConfigured || !cfgStatus?.config) {
      return {
        isConfigured: false,
        isChecking: false,
        error: "Credenziali Supabase non configurate",
        localLastSyncDate,
        localLastSyncSummary,
        localLatestDdt,
        localLatestListino,
        remoteLatestDate: null,
        remoteLatestSummary: null,
        remoteLatestDdt: null,
        remoteLatestListino: null,
        hasPendingRemoteChanges: false,
        alignmentMessage: "Supabase non configurato",
      };
    }

    // 3. Lettura remota da Supabase
    const projectUrl = cfgStatus.config.projectUrl.trim().replace(/\/$/, "");
    const anonKey = cfgStatus.config.anonKey.trim();
    const headers = { apikey: anonKey };

    let remoteLatestDdt: CloudSyncStatusInfo["remoteLatestDdt"] = null;
    let remoteLatestListino: CloudSyncStatusInfo["remoteLatestListino"] = null;
    let remoteRecentChanges: RecentActivityItem[] = [];
    let remoteLatestDate: Date | null = null;
    let remoteLatestSummary: string | null = null;
    let remoteError: string | null = null;

    let hasPendingRemoteChanges = false;
    try {
      const listTables = ["listino_generale", "listini_vari", "listini_clienti"] as const;
      const [remoteRevision, ddt, ...lists] = await Promise.all([
        supabaseFetch(`${projectUrl}/rest/v1/rpc/last_ddt_revision`, {
          method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}",
        }),
        supabaseFetch(`${projectUrl}/rest/v1/ddt?select=anno,numero,cliente,data,created_at,ultima_modifica&order=anno.desc,numero.desc&limit=1`, { headers }),
        ...listTables.map((table) => supabaseFetch(
          `${projectUrl}/rest/v1/${table}?select=codice_articolo,descrizione,updated_at,last_sync_revision&order=last_sync_revision.desc&limit=1`, { headers },
        )),
      ]);
      if (!remoteRevision.ok || !ddt.ok || lists.some((response) => !response.ok)) {
        throw new Error("Verifica cloud incompleta. Controlla la connessione e le migrazioni Supabase.");
      }
      const [{ readPriceListPullState }, { getDdtPullState }] = await Promise.all([
        import("@/features/price-lists/services/priceListPullState"),
        import("@/features/ddt-studio/services/ddtCloudPull"),
      ]);
      const [revision, [latestDdt], priceState, ddtState, ...latestLists] = await Promise.all([
        remoteRevision.json(), ddt.json(), readPriceListPullState(projectUrl), getDdtPullState(projectUrl),
        ...lists.map((response) => response.json()),
      ]);
      if (!/^\d+$/.test(String(revision))) throw new Error("Revisione DDT non valida");
      hasPendingRemoteChanges = !ddtState.initialized || BigInt(revision) > BigInt(ddtState.revision);
      const registerActivity = (time: string | null | undefined, summary: string) => {
        if (!time) return;
        const date = new Date(time);
        if (Number.isFinite(date.getTime()) && (!remoteLatestDate || date > remoteLatestDate)) {
          remoteLatestDate = date;
          remoteLatestSummary = summary;
        }
      };
      if (latestDdt) {
        remoteLatestDdt = {
          year: Number(latestDdt.anno), number: Number(latestDdt.numero), date: latestDdt.data || "",
          client: latestDdt.cliente || "", createdAt: latestDdt.created_at || undefined,
        };
        registerActivity(latestDdt.ultima_modifica || latestDdt.created_at, `DDT n. ${latestDdt.numero}`);
      }
      for (const [index, table] of listTables.entries()) {
        const [row] = latestLists[index];
        if (!row) continue;
        const cursor = priceState.get(table);
        if (!/^\d+$/.test(String(row.last_sync_revision))) throw new Error("Revisione listino non valida");
        if (!cursor || BigInt(row.last_sync_revision) > BigInt(cursor)) hasPendingRemoteChanges = true;
        const rowUpdatedMs = Date.parse(row.updated_at ?? "");
        const prevUpdatedMs = Date.parse(remoteLatestListino?.updatedAt ?? "");
        if (table !== "listini_clienti" &&
          (!remoteLatestListino ||
            (Number.isFinite(rowUpdatedMs) && (!Number.isFinite(prevUpdatedMs) || rowUpdatedMs > prevUpdatedMs)))) {
          remoteLatestListino = { code: row.codice_articolo || "", description: row.descrizione || "", updatedAt: row.updated_at };
        }
        registerActivity(row.updated_at, table === "listini_clienti" ? "Listini Clienti" : "Listino Generale");
      }
      if (!hasPendingRemoteChanges) {
        const deletionChecks = await Promise.allSettled(
          listTables
            .filter((table) => {
              const cursor = priceState.get(table);
              return Boolean(cursor && /^\d+$/.test(cursor));
            })
            .map(async (table) => {
              const cursor = priceState.get(table)!;
              const delRes = await supabaseFetch(
                `${projectUrl}/rest/v1/listini_eliminazioni?select=revision&table_name=eq.${table}&revision=gt.${encodeURIComponent(cursor)}&limit=1`,
                { headers },
              );
              if (!delRes.ok) return false;
              const rows = await delRes.json();
              return Array.isArray(rows) && rows.length > 0;
            }),
        );
        if (deletionChecks.some((r) => r.status === "fulfilled" && r.value)) {
          hasPendingRemoteChanges = true;
        }
      }

      const recentFeeds: Array<{
        area: string;
        path: string;
        mapRow: (row: Record<string, any>) => RecentActivityItem | null;
      }> = [
        {
          area: "DDT",
          path: "ddt?select=anno,numero,cliente,ultima_modifica,created_at&order=ultima_modifica.desc.nullslast,created_at.desc&limit=5",
          mapRow: (r) => {
            const ts = r.ultima_modifica || r.created_at;
            return ts ? { area: "DDT", label: `DDT n. ${r.numero} (${r.anno})${r.cliente ? ` — ${r.cliente}` : ""}`, timestamp: ts } : null;
          },
        },
        {
          area: "Preventivi",
          path: "preventivi?select=numero,quote_number,anno,cliente,updated_at,created_at&order=updated_at.desc.nullslast,created_at.desc&limit=5",
          mapRow: (r) => {
            const ts = r.updated_at || r.created_at;
            const num = r.quote_number ?? r.numero ?? "";
            return ts ? { area: "Preventivi", label: `Preventivo ${num}${r.cliente ? ` — ${r.cliente}` : ""}`.trim(), timestamp: ts } : null;
          },
        },
        {
          area: "Ordini",
          path: "ordini?select=descrizione,fornitore,ultima_modifica,created_at&order=ultima_modifica.desc.nullslast,created_at.desc&limit=5",
          mapRow: (r) => {
            const ts = r.ultima_modifica || r.created_at;
            return ts ? { area: "Ordini", label: r.descrizione || r.fornitore || "Ordine", timestamp: ts } : null;
          },
        },
        {
          area: "Note",
          path: "note?select=title,updated_at,created_at&order=updated_at.desc.nullslast,created_at.desc&limit=5",
          mapRow: (r) => {
            const ts = r.updated_at || r.created_at;
            return ts ? { area: "Note", label: r.title || "Nota", timestamp: ts } : null;
          },
        },
        {
          area: "Offerte",
          path: "offerte?select=requester,updated_at,created_at&order=updated_at.desc.nullslast,created_at.desc&limit=5",
          mapRow: (r) => {
            const ts = r.updated_at || r.created_at;
            return ts ? { area: "Offerte", label: r.requester || "Offerta", timestamp: ts } : null;
          },
        },
        {
          area: "Clienti",
          path: "clienti?select=cliente,updated_at,created_at&order=updated_at.desc.nullslast,created_at.desc&limit=5",
          mapRow: (r) => {
            const ts = r.updated_at || r.created_at;
            return ts ? { area: "Clienti", label: r.cliente || "Cliente", timestamp: ts } : null;
          },
        },
        {
          area: "Listino Gen.",
          path: "listino_generale?select=codice_articolo,descrizione,updated_at&order=updated_at.desc.nullslast&limit=5",
          mapRow: (r) => (r.updated_at ? { area: "Listino Gen.", label: r.codice_articolo || r.descrizione || "Articolo", timestamp: r.updated_at } : null),
        },
        {
          area: "Listino Clienti",
          path: "listini_clienti?select=codice_articolo,descrizione,updated_at&order=updated_at.desc.nullslast&limit=5",
          mapRow: (r) => (r.updated_at ? { area: "Listino Clienti", label: r.codice_articolo || r.descrizione || "Articolo", timestamp: r.updated_at } : null),
        },
      ];
      const feedResults = await Promise.allSettled(
        recentFeeds.map(async (feed) => {
          const res = await supabaseFetch(`${projectUrl}/rest/v1/${feed.path}`, { headers });
          if (!res.ok) return [] as RecentActivityItem[];
          const rows = await res.json();
          if (!Array.isArray(rows)) return [] as RecentActivityItem[];
          return rows.map(feed.mapRow).filter((x): x is RecentActivityItem => Boolean(x));
        })
      );
      const collected: RecentActivityItem[] = [];
      for (const res of feedResults) {
        if (res.status === "fulfilled") {
          for (const item of res.value) {
            collected.push(item);
            registerActivity(item.timestamp, `${item.area}: ${item.label}`);
          }
        }
      }
      collected.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
      remoteRecentChanges = collected.slice(0, 5);
    } catch (error) {
      remoteError = error instanceof Error ? error.message : String(error);
    }
    const lastFailure = localStorage.getItem("last_supabase_sync_failure");
    const alignmentMessage = remoteError ?? localError ?? lastFailure ?? (
      hasPendingRemoteChanges ? "Modifiche remote da scaricare" :
      hasPendingLocalChanges
        ? (pendingLocalLabels.length > 0 ? `In attesa di invio: ${pendingLocalLabels.join(", ")}` : "Modifiche locali da inviare")
        : "Programma allineato a Supabase"
    );

    return {
      isConfigured: true,
      isChecking: false,
      error: remoteError ?? localError ?? lastFailure,
      canAutoSync: !remoteError && !localError,
      hasPendingLocalChanges,
      localLastSyncDate,
      localLastSyncSummary,
      localLatestDdt,
      localLatestListino,
      localRecentChanges,
      remoteLatestDate,
      remoteLatestSummary,
      remoteLatestDdt,
      remoteLatestListino,
      remoteRecentChanges,
      hasPendingRemoteChanges,
      alignmentMessage,
    };
  }

  /**
   * Esegue la sincronizzazione completa (DDT + Listino Generale + Listini Clienti)
   * e aggiorna il timestamp locale dell'ultimo scaricamento.
   */
  public async executeFullSync(): Promise<{
    ddtResult: IncrementalSyncResult;
    genCount: number;
    cliCount: number;
    summary: string;
    success: boolean;
  }> {
    const [
      priceListModule,
      offersModule,
      clientModule,
      ddtModule,
      quotesModule,
      notesModule,
      ordersModule,
      invoicesModule,
      orNumbersModule,
      companySettingsModule,
      emailSettingsModule,
      ribaModule,
      pendingOpsModule,
    ] = await Promise.all([
      import("@/features/price-lists/services/priceListSyncService"),
      import("@/features/offers/services/offersSyncService"),
      import("@/features/clients/services/clientSyncService"),
      import("@/features/ddt-studio/services/ddtIncrementalSyncService"),
      import("@/features/quotes/services/quoteSyncService"),
      import("@/features/notes/services/notesSyncService"),
      import("@/features/orders/services/orderSupabaseService"),
      import("@/features/invoices/services/electronicInvoicesService"),
      import("@/features/or-numbers/services/orNumbersRepository"),
      import("@/features/settings/companySettingsRepository"),
      import("@/features/settings/emailSettingsRepository"),
      import("@/features/dashboard/services/ribaService"),
      import("@/shared/data-layer/pendingCloudOperations"),
    ]);
    const { priceListSyncService } = priceListModule;
    const { offersSyncService } = offersModule;
    const { clientSyncService } = clientModule;
    const { ddtIncrementalSyncService } = ddtModule;
    const { QuoteSyncService } = quotesModule;
    const { notesSyncService } = notesModule;
    const { orderSupabaseService } = ordersModule;
    const { electronicInvoicesService } = invoicesModule;
    const { OrNumbersRepository } = orNumbersModule;
    const { retryPendingCompanySettings } = companySettingsModule;
    const { retryPendingEmailSettings } = emailSettingsModule;
    const { retryPendingRibaPayments } = ribaModule;
    const { getPendingOperationFailure } = pendingOpsModule;

    const [
      priceWrites,
      offerWrites,
      clientWrites,
      quoteWrites,
      noteWrites,
      orderWrites,
      invoiceWrites,
      orLogWrites,
      companySettingsWrites,
      emailSettingsWrites,
      ribaWrites,
    ] = await Promise.allSettled([
      priceListSyncService.retryPendingChanges(),
      offersSyncService.retryPendingChanges(),
      clientSyncService.syncAllFromSupabase(),
      QuoteSyncService.retryPendingChanges(),
      notesSyncService.sync(),
      orderSupabaseService.processOfflineQueue(),
      electronicInvoicesService.retryPendingUploads(),
      OrNumbersRepository.retryPendingLogs(),
      retryPendingCompanySettings().then((ok) => { if (!ok) throw new Error("Invio dati aziendali non confermato"); }),
      retryPendingEmailSettings().then((ok) => { if (!ok) throw new Error("Invio impostazioni email non confermato"); }),
      retryPendingRibaPayments(),
    ]);
    const [ddt, general, clients, quotesPull, offersPull, ordersPull, invoicesPull] = await Promise.allSettled([
      ddtIncrementalSyncService.syncNewDdtsFromSupabase({ includePreviousYear: true, checkModifiedRecent: true }),
      priceListSyncService.syncIncrementalGeneralFromSupabase(),
      priceListSyncService.syncIncrementalClientiFromSupabase(),
      QuoteSyncService.pullQuotes(),
      offerWrites.status === "fulfilled" ? offersSyncService.sync() : Promise.resolve({ success: true, pushed: 0, pulled: 0 }),
      orderSupabaseService.fetchOrders("attivi", true).then(() => orderSupabaseService.fetchOrders("archiviati", true)),
      electronicInvoicesService.syncFromSupabase(),
    ]);
    const ddtResult = ddt.status === "fulfilled" ? ddt.value : {
      newHeadersCount: 0, newLinesCount: 0, backupPath: null, error: String(ddt.reason),
    };
    const genCount = general.status === "fulfilled" ? general.value.updatedCount : 0;
    const cliCount = clients.status === "fulfilled" ? clients.value.updatedCount : 0;

    const failures = [
      [
        "Invio listini",
        priceWrites.status === "rejected"
          ? String(priceWrites.reason)
          : (getPendingOperationFailure("listino_generale") || getPendingOperationFailure("listini_clienti") || undefined),
      ],
      [
        "Offerte",
        offerWrites.status === "rejected"
          ? String(offerWrites.reason)
          : (offersPull.status === "rejected"
              ? String(offersPull.reason)
              : (offersPull.value && !offersPull.value.success
                  ? (("error" in offersPull.value && offersPull.value.error) || "Sincronizzazione offerte non confermata")
                  : (getPendingOperationFailure("offers") || undefined))),
      ],
      [
        "Clienti",
        clientWrites.status === "rejected" ? String(clientWrites.reason) : undefined,
      ],
      [
        "Preventivi",
        quoteWrites.status === "rejected"
          ? String(quoteWrites.reason)
          : (quotesPull.status === "rejected"
              ? String(quotesPull.reason)
              : (QuoteSyncService.getLastRetryError() || getPendingOperationFailure("quotes") || undefined)),
      ],
      [
        "Note",
        noteWrites.status === "rejected"
          ? String(noteWrites.reason)
          : (!noteWrites.value.success
              ? (noteWrites.value.error || "Sincronizzazione note non confermata")
              : undefined),
      ],
      [
        "Ordini",
        orderWrites.status === "rejected"
          ? String(orderWrites.reason)
          : (ordersPull.status === "rejected"
              ? String(ordersPull.reason)
              : (orderSupabaseService.getLastQueueFailure() || undefined)),
      ],
      [
        "Fatture",
        invoiceWrites.status === "rejected"
          ? String(invoiceWrites.reason)
          : (invoicesPull.status === "rejected" ? String(invoicesPull.reason) : undefined),
      ],
      [
        "Log OR",
        orLogWrites.status === "rejected"
          ? String(orLogWrites.reason)
          : (getPendingOperationFailure("or_logs") || undefined),
      ],
      ["Dati aziendali", companySettingsWrites.status === "rejected" ? String(companySettingsWrites.reason) : undefined],
      ["Impostazioni email", emailSettingsWrites.status === "rejected" ? String(emailSettingsWrites.reason) : undefined],
      [
        "Ri.Ba.",
        ribaWrites.status === "rejected"
          ? String(ribaWrites.reason)
          : (getPendingOperationFailure("riba") || undefined),
      ],
      ["DDT", ddtResult.error],
      ["Listino generale", general.status === "fulfilled" ? general.value.error : String(general.reason)],
      ["Listini clienti", clients.status === "fulfilled" ? clients.value.error : String(clients.reason)],
    ].filter(([, error]) => Boolean(error)).map(([label, error]) => `${label}: ${error}`);

    const activeProjectForStorage = normalizeSupabaseProjectUrl(getLastKnownSupabaseProjectUrl());
    if (activeProjectForStorage) {
      const prevStorageProject = localStorage.getItem("last_supabase_sync_project_url");
      if (prevStorageProject && prevStorageProject !== activeProjectForStorage) {
        localStorage.removeItem("last_supabase_sync_timestamp");
        localStorage.removeItem("last_supabase_sync_summary");
        localStorage.removeItem("last_supabase_sync_failure");
      }
      localStorage.setItem("last_supabase_sync_project_url", activeProjectForStorage);
    }

    let summary: string;
    if (failures.length) {
      summary = `Sincronizzazione parziale. ${failures.join(" · ")}`;
      localStorage.setItem("last_supabase_sync_failure", summary);
    } else {
      const parts = [ddtResult.newHeadersCount ? `${ddtResult.newHeadersCount} nuovi DDT` : "DDT verificati"];
      if (genCount > 0) parts.push(`${genCount} art. listino generale`);
      if (cliCount > 0) parts.push(`${cliCount} listini clienti`);
      summary = parts.join(", ");
      localStorage.setItem("last_supabase_sync_timestamp", new Date().toISOString());
      localStorage.setItem("last_supabase_sync_summary", summary);
      localStorage.removeItem("last_supabase_sync_failure");
    }

    this.lastStatus = null;
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cloud-sync-status-updated"));
    return { ddtResult, genCount, cliCount, summary, success: failures.length === 0 };
  }
}

export const cloudSyncStatusService = new CloudSyncStatusService();

