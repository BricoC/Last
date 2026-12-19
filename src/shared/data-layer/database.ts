import { migrateOfflineOutboxSchemaV50 } from "./migrations/offlineOutboxSchema";
import { consumeRestoredOrderQueue } from "./orderQueueBackup";
import { migrateInvoiceIssuerV39 } from "./migrations/invoiceIssuerSchema";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { buildMigrationPlan, type MigrationDatabase } from "./migrationPlan";
import {
  migratePendingCloudOperationsV34,
  migratePendingCloudOperationsProjectUrlV35,
} from "./migrations/pendingCloudOperationsSchema";
import {
  migrateDdtNumberReuseAfterSoftDeleteV9,
  migrateDdtInformationalRowsV10,
  migrateDdtNumberUniquenessV8,
  migrateDdtSchemaV5,
} from "./migrations/ddtSchema";
import { migrateQuoteFlexibleVatV47, migrateQuoteNullableVatV46, migrateQuoteSchemaV6 } from "./migrations/quoteSchema";
import { migrateCompanySettingsSchemaV7 } from "./migrations/companySettingsSchema";
import { migratePriceListsSchemaV11 } from "./migrations/priceListSchema";
import { migratePriceListLogSchemaV12 } from "./migrations/priceListLogSchema";
import { migrateElectronicInvoicesSchemaV15 } from "./migrations/electronicInvoicesSchema";
import { migrateOrdersSchemaV16 } from "./migrations/ordersSchema";
import { migrateOffersSchemaV17, migrateOffersSchemaV18 } from "./migrations/offersSchema";
import { migratePriceListTrashSchemaV19 } from "./migrations/priceListTrashSchema";
import { migrateEmailSettingsSchemaV20 } from "./migrations/emailSettingsSchema";
import { migrateQuoteTrashSchemaV21 } from "./migrations/quoteTrashSchema";
import { migrateCustomerPriceListUpgradeV22 } from "./migrations/customerPriceListSchema";
import { migrateNotesSchemaV23, migrateNotesSchemaV24 } from "./migrations/notesSchema";
import { migrateAttendanceSchemaV54 } from "./migrations/attendanceSchema";
import { migrateTrashSchemaV25 } from "./migrations/trashSchema";
import { migrateQuoteFavoritesSchemaV26 } from "./migrations/quoteFavoritesSchema";
import { migrateSupplierPriceListsSchemaV27 } from "./migrations/supplierPriceListsSchema";
import { migratePendingCloudWritesV31 } from "./migrations/pendingCloudWritesSchema";
import {
  migrateNoteDeletionsV32,
  migrateNoteDeletionsProjectUrlV36,
} from "./migrations/noteDeletionsSchema";
import {
  migrateSyncedEntitiesProjectUrlV37,
  migrateTrashTablesProjectUrlV38,
} from "./migrations/projectUrlSchema";

const DB_FILENAME = "sqlite:LastData.db";

let dbInstance: Database | null = null;
let initPromise: Promise<Database> | null = null;

interface Migration {
  version: number;
  name: string;
  up: (db: MigrationDatabase) => Promise<void>;
}

/**
 * Registro sequenziale delle migrazioni dello schema SQLite.
 * Ogni migrazione viene eseguita una sola volta e tracciata in `schema_migrations`.
 */
const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "create_products_table_and_indexes",
    up: async (db: MigrationDatabase) => {
      // Tabella Prodotti
      await db.execute(`
        CREATE TABLE IF NOT EXISTS products (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL,
          description TEXT NOT NULL,
          unit TEXT NOT NULL DEFAULT 'NR',
          purchase_price_cents INTEGER NOT NULL DEFAULT 0,
          sale_price_cents INTEGER NOT NULL DEFAULT 0,
          vat_rate INTEGER NOT NULL DEFAULT 22,
          category TEXT,
          supplier TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          updated_by TEXT NOT NULL,
          deleted_at TEXT,
          sync_status TEXT NOT NULL DEFAULT 'pending'
        );
      `);

      // Indice univoco parziale: codice unico esclusivamente tra i record attivi (deleted_at IS NULL)
      await db.execute(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_products_active_code 
        ON products(code) 
        WHERE deleted_at IS NULL;
      `);

      // Indice per ricerche veloci su codice e descrizione
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_products_search 
        ON products(description, code);
      `);

      // Indice per la futura sincronizzazione incrementale Outbox
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_products_sync 
        ON products(sync_status, updated_at);
      `);
    },
  },
  {
    version: 2,
    name: "upgrade_products_5decimal_support",
    up: async (db: MigrationDatabase) => {
      await db.addColumnIfMissing("products", "purchase_price_subunits", "INTEGER NOT NULL DEFAULT 0");
      await db.addColumnIfMissing("products", "sale_price_subunits", "INTEGER NOT NULL DEFAULT 0");
      await db.execute(`
        UPDATE products SET
          purchase_price_subunits = CASE WHEN purchase_price_subunits = 0 THEN purchase_price_cents * 1000 ELSE purchase_price_subunits END,
          sale_price_subunits = CASE WHEN sale_price_subunits = 0 THEN sale_price_cents * 1000 ELSE sale_price_subunits END
      `);
    },
  },
  {
    version: 3,
    name: "create_clients_table",
    up: async (db: MigrationDatabase) => {
      await db.execute(`
        CREATE TABLE IF NOT EXISTS clients (
          id TEXT PRIMARY KEY,
          code TEXT,
          business_name TEXT NOT NULL,
          address TEXT,
          city TEXT,
          postal_code TEXT,
          province TEXT,
          vat_number TEXT,
          fiscal_code TEXT,
          sdi_code TEXT,
          pec TEXT,
          payment_method TEXT,
          destination_name TEXT,
          destination_address TEXT,
          destination_city TEXT,
          phones_json TEXT DEFAULT '[]',
          notes TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          updated_by TEXT NOT NULL,
          deleted_at TEXT,
          sync_status TEXT NOT NULL DEFAULT 'pending'
        );
      `);

      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_clients_business_name 
        ON clients(business_name) 
        WHERE deleted_at IS NULL;
      `);

      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_clients_search 
        ON clients(vat_number, fiscal_code);
      `);
    },
  },
  {
    version: 4,
    name: "create_ddt_documents_and_items_tables",
    up: async (db: MigrationDatabase) => {
      // Testate DDT
      await db.execute(`
        CREATE TABLE IF NOT EXISTS ddt_documents (
          id TEXT PRIMARY KEY,
          doc_number INTEGER,
          year INTEGER NOT NULL,
          doc_date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'bozza',
          client_id TEXT,
          client_name TEXT NOT NULL,
          client_address TEXT,
          client_city TEXT,
          client_vat TEXT,
          client_fiscal_code TEXT,
          client_sdi TEXT,
          client_phones_json TEXT DEFAULT '[]',
          destination_name TEXT,
          destination_address TEXT,
          destination_city TEXT,
          transport_reason TEXT DEFAULT 'Vendita',
          payment_method TEXT,
          order_reference TEXT,
          account_or_balance TEXT DEFAULT '',
          operator TEXT,
          goods_appearance TEXT,
          carriage_terms TEXT DEFAULT 'Franco stabilimento',
          packages_count TEXT,
          weight_kg TEXT,
          carrier TEXT,
          pickup_date_time TEXT,
          internal_notes TEXT,
          total_taxable_subunits INTEGER NOT NULL DEFAULT 0,
          total_vat_subunits INTEGER NOT NULL DEFAULT 0,
          total_document_subunits INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          updated_by TEXT NOT NULL,
          deleted_at TEXT,
          sync_status TEXT NOT NULL DEFAULT 'pending'
        );
      `);

      // Indice parziale univoco per numero documento definitivo per anno (protezione anti-duplicati assoluta)
      await db.execute(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_ddt_number_year 
        ON ddt_documents(doc_number, year) 
        WHERE deleted_at IS NULL AND doc_number IS NOT NULL;
      `);

      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_ddt_status_year 
        ON ddt_documents(status, year, doc_date);
      `);

      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_ddt_client_name 
        ON ddt_documents(client_name);
      `);

      // Righe DDT
      await db.execute(`
        CREATE TABLE IF NOT EXISTS ddt_items (
          id TEXT PRIMARY KEY,
          ddt_id TEXT NOT NULL REFERENCES ddt_documents(id) ON DELETE CASCADE,
          row_index INTEGER NOT NULL,
          product_id TEXT,
          code TEXT,
          description TEXT NOT NULL,
          unit TEXT DEFAULT 'NR',
          quantity TEXT NOT NULL DEFAULT '1',
          unit_price_subunits INTEGER NOT NULL DEFAULT 0,
          discount_pct TEXT DEFAULT '0',
          net_amount_subunits INTEGER NOT NULL DEFAULT 0,
          vat_rate INTEGER NOT NULL DEFAULT 22,
          vat_amount_subunits INTEGER NOT NULL DEFAULT 0,
          purchase_price_subunits INTEGER DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_ddt_items_ddt_row 
        ON ddt_items(ddt_id, row_index);
      `);
    },
  },
  {
    version: 5,
    name: "add_ddt_series_and_soft_delete_items",
    up: migrateDdtSchemaV5,
  },
  {
    version: 6,
    name: "create_quotes_and_quote_items",
    up: migrateQuoteSchemaV6,
  },
  {
    version: 7,
    name: "create_company_settings",
    up: migrateCompanySettingsSchemaV7,
  },
  {
    version: 8,
    name: "enforce_unique_ddt_number_per_year",
    up: migrateDdtNumberUniquenessV8,
  },
  {
    version: 9,
    name: "allow_ddt_number_reuse_after_soft_delete",
    up: migrateDdtNumberReuseAfterSoftDeleteV9,
  },
  {
    version: 10,
    name: "preserve_informational_ddt_rows",
    up: migrateDdtInformationalRowsV10,
  },
  {
    version: 11,
    name: "create_price_lists_tables",
    up: migratePriceListsSchemaV11,
  },
  {
    version: 12,
    name: "create_price_list_log_table",
    up: migratePriceListLogSchemaV12,
  },
  {
    version: 13,
    name: "add_client_destinations_price_lists_and_email",
    up: async (db: MigrationDatabase) => {
      await db.addColumnIfMissing("clients", "destinations_json", "TEXT DEFAULT '[]'");
      await db.addColumnIfMissing("clients", "price_lists_json", "TEXT DEFAULT '[]'");
      await db.addColumnIfMissing("clients", "email", "TEXT");
    },
  },
  {
    version: 14,
    name: "enrich_ddt_client_details",
    up: async (db: MigrationDatabase) => {
      await db.execute(`
        UPDATE ddt_documents
        SET 
          client_id = COALESCE(client_id, (SELECT c.id FROM clients c WHERE LOWER(TRIM(c.business_name)) = LOWER(TRIM(ddt_documents.client_name)) AND c.deleted_at IS NULL LIMIT 1)),
          client_address = COALESCE(client_address, (SELECT c.address FROM clients c WHERE LOWER(TRIM(c.business_name)) = LOWER(TRIM(ddt_documents.client_name)) AND c.deleted_at IS NULL LIMIT 1)),
          client_city = COALESCE(client_city, (SELECT (c.city || CASE WHEN c.province IS NOT NULL AND c.province != '' THEN ' ' || c.province ELSE '' END) FROM clients c WHERE LOWER(TRIM(c.business_name)) = LOWER(TRIM(ddt_documents.client_name)) AND c.deleted_at IS NULL LIMIT 1)),
          client_vat = COALESCE(client_vat, (SELECT c.vat_number FROM clients c WHERE LOWER(TRIM(c.business_name)) = LOWER(TRIM(ddt_documents.client_name)) AND c.deleted_at IS NULL LIMIT 1)),
          client_fiscal_code = COALESCE(client_fiscal_code, (SELECT c.fiscal_code FROM clients c WHERE LOWER(TRIM(c.business_name)) = LOWER(TRIM(ddt_documents.client_name)) AND c.deleted_at IS NULL LIMIT 1)),
          client_sdi = COALESCE(client_sdi, (SELECT c.sdi_code FROM clients c WHERE LOWER(TRIM(c.business_name)) = LOWER(TRIM(ddt_documents.client_name)) AND c.deleted_at IS NULL LIMIT 1))
        WHERE (client_address IS NULL OR client_address = '')
          AND client_name IS NOT NULL
          AND EXISTS (SELECT 1 FROM clients c WHERE LOWER(TRIM(c.business_name)) = LOWER(TRIM(ddt_documents.client_name)) AND c.deleted_at IS NULL);
      `);
    },
  },
  {
    version: 15,
    name: "create_supplier_invoices_and_items",
    up: async (db: MigrationDatabase) => {
      await migrateElectronicInvoicesSchemaV15(db);
    },
  },
  {
    version: 16,
    name: "create_orders_suppliers_and_audit_tables",
    up: async (db: MigrationDatabase) => {
      await migrateOrdersSchemaV16(db);
    },
  },
  {
    version: 17,
    name: "create_offers_table",
    up: async (db: MigrationDatabase) => {
      await migrateOffersSchemaV17(db);
    },
  },
  {
    version: 18,
    name: "add_urgent_and_audit_fields_to_offers",
    up: async (db: MigrationDatabase) => {
      await migrateOffersSchemaV18(db);
    },
  },
  {
    version: 19,
    name: "create_price_list_trash_table",
    up: async (db: MigrationDatabase) => {
      await migratePriceListTrashSchemaV19(db);
    },
  },
  {
    version: 20,
    name: "create_email_settings_table",
    up: async (db: MigrationDatabase) => {
      await migrateEmailSettingsSchemaV20(db);
    },
  },
  {
    version: 21,
    name: "create_quote_trash_and_sequences_table",
    up: async (db: MigrationDatabase) => {
      await migrateQuoteTrashSchemaV21(db);
    },
  },
  {
    version: 22,
    name: "customer_price_list_upgrade_v22",
    up: async (db: MigrationDatabase) => {
      await migrateCustomerPriceListUpgradeV22(db);
    },
  },
  {
    version: 23,
    name: "create_notes_table",
    up: async (db: MigrationDatabase) => {
      await migrateNotesSchemaV23(db);
    },
  },
  {
    version: 24,
    name: "add_supabase_id_to_notes",
    up: async (db: MigrationDatabase) => {
      await migrateNotesSchemaV24(db);
    },
  },
  {
    version: 25,
    name: "create_notes_and_offers_trash_tables",
    up: async (db: MigrationDatabase) => {
      await migrateTrashSchemaV25(db);
    },
  },
  {
    version: 26,
    name: "create_quote_favorite_items_table",
    up: async (db: MigrationDatabase) => {
      await migrateQuoteFavoritesSchemaV26(db);
    },
  },
  {
    version: 27,
    name: "create_supplier_price_lists_tables",
    up: async (db: MigrationDatabase) => {
      await migrateSupplierPriceListsSchemaV27(db);
    },
  },
  {
    version: 28,
    name: "add_sdi_code_to_company_settings",
    up: async (db: MigrationDatabase) => {
      await db.addColumnIfMissing("company_settings", "sdi_code", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    version: 29,
    name: "seed_client_price_lists_from_known_aliases",
    up: async (db: MigrationDatabase) => {
      const aliases: Record<string, string[]> = {
        "CARTIERE CARRARA": ["LIST_CARMA"],
        "TREVITECH": ["LIST_TREVI"],
        "WEPA ITALIA": ["LIST_WEPA LISTINO"],
        "FALEGNAMERIA BARSELLA": ["LIST_BARSELLA"],
        "FRUGOLI": ["LIST_FRUGOLI"],
        "CORAZZA": ["LIST_CORAZZA"],
        "DEL DEBBIO": ["LIST_DEL DEBBIO"],
        "FALCHETTI": ["LIST_FALCHETTI"],
        "LUCCHESI": ["LIST_LUCCHESI"],
        "PAPER GROUP": ["LIST_PAPER GROUP"],
        "SAN MARCO": ["LIST_SAN MARCO"],
        "SCA": ["LIST_SCA"],
        "TOSCOLI": ["LIST_TOSCOLI"],
        "VALMET": ["LIST_VALMET"],
        "VOITH": ["LIST_VOITH"],
        "ARTE DEL SERRAMENTO": ["LIST_ARTE DEL SERRAMENTO"],
        "ASSEM": ["LIST_ASSEM"],
        "KARTOGROUP": ["LIST_KARTOGROUP"],
        "CAMM": ["LIST_C.A.M.M."],
        "C.A.M.M.": ["LIST_C.A.M.M."],
      };

      for (const [name, lists] of Object.entries(aliases)) {
        await db.execute(
          `UPDATE clients 
           SET price_lists_json = $1 
           WHERE (price_lists_json IS NULL OR price_lists_json = '[]' OR price_lists_json = '')
             AND deleted_at IS NULL
             AND (
               UPPER(TRIM(business_name)) = UPPER($2)
               OR UPPER(TRIM(business_name)) LIKE '%' || UPPER($2) || '%'
             )`,
          [JSON.stringify(lists), name]
        );
      }
    },
  },
  {
    version: 30,
    name: "clear_placeholder_email_settings",
    up: async (db: MigrationDatabase) => {
      await db.execute(`
        UPDATE email_settings SET
          carrara_to = CASE WHEN carrara_to LIKE '%@cartierecarrara.com' THEN '' ELSE carrara_to END,
          carrara_cc = CASE WHEN carrara_cc LIKE '%@cartierecarrara.com' THEN '' ELSE carrara_cc END,
          wepa_salanetti_to = CASE WHEN wepa_salanetti_to LIKE '%@wepa.eu' THEN '' ELSE wepa_salanetti_to END,
          wepa_salanetti_cc = CASE WHEN wepa_salanetti_cc LIKE '%@wepa.eu' THEN '' ELSE wepa_salanetti_cc END,
          wepa_ralletta_to = CASE WHEN wepa_ralletta_to LIKE '%@wepa.eu' THEN '' ELSE wepa_ralletta_to END,
          wepa_ralletta_cc = CASE WHEN wepa_ralletta_cc LIKE '%@wepa.eu' THEN '' ELSE wepa_ralletta_cc END,
          bank_to = CASE WHEN bank_to LIKE '%@bpc.bcc.it' THEN '' ELSE bank_to END,
          bank_cc = CASE WHEN bank_cc LIKE '%@bpc.bcc.it' THEN '' ELSE bank_cc END,
          accountant_to = CASE WHEN accountant_to LIKE '%@studiotaddeucci.it' THEN '' ELSE accountant_to END
        WHERE id = 'email_config';
      `);
    },
  },
  {
    version: 31,
    name: "track_pending_price_list_and_invoice_writes",
    up: migratePendingCloudWritesV31,
  },
  {
    version: 32,
    name: "persist_pending_note_deletions",
    up: migrateNoteDeletionsV32,
  },
  {
    version: 33,
    name: "repair_previously_unverified_columns",
    up: async (db: MigrationDatabase) => {
      await migratePriceListLogSchemaV12(db);
      await migrateOffersSchemaV18(db);
      await migrateQuoteTrashSchemaV21(db);
      await migrateNotesSchemaV24(db);
      await migrateSupplierPriceListsSchemaV27(db);
      await db.addColumnIfMissing("company_settings", "sdi_code", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    version: 34,
    name: "persist_pending_cloud_operations",
    up: migratePendingCloudOperationsV34,
  },
  {
    version: 35,
    name: "add_project_url_to_pending_cloud_operations",
    up: migratePendingCloudOperationsProjectUrlV35,
  },
  {
    version: 36,
    name: "add_project_url_to_note_deletions",
    up: migrateNoteDeletionsProjectUrlV36,
  },
  {
    version: 37,
    name: "add_project_url_to_synced_entities",
    up: migrateSyncedEntitiesProjectUrlV37,
  },
  {
    version: 38,
    name: "add_project_url_to_trash_tables",
    up: migrateTrashTablesProjectUrlV38,
  },
  { version: 39, name: "invoice_issuer_identity", up: migrateInvoiceIssuerV39 },
  {
    version: 40, name: "explicit_ddt_cloud_restore",
    up: (db) => db.addColumnIfMissing("ddt_documents", "cloud_restore_requested", "INTEGER NOT NULL DEFAULT 0"),
  },
  {
    version: 41, name: "price_list_cloud_revision",
    up: async (db) => {
      await db.addColumnIfMissing("listino_generale", "remote_sync_revision", "TEXT");
      await db.addColumnIfMissing("listini_clienti", "remote_sync_revision", "TEXT");
    },
  },
  {
    version: 42, name: "backup_order_queue_and_app_preferences",
    up: async db => {
      await db.execute("CREATE TABLE IF NOT EXISTS order_queue_restore (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, merge_queue INTEGER NOT NULL)");
      await db.execute("CREATE TABLE IF NOT EXISTS app_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)");
    },
  },
  {
    version: 43, name: "ensure_lazy_backup_and_pull_state_tables",
    up: async db => {
      await db.execute(`CREATE TABLE IF NOT EXISTS ddt_logs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS ddt_sync_snapshots (
        ddt_id TEXT PRIMARY KEY,
        remote_ultima_modifica TEXT,
        snapshot_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS app_users (
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        station_name TEXT NOT NULL DEFAULT '',
        can_access_settings INTEGER NOT NULL DEFAULT 1,
        can_access_ddt INTEGER NOT NULL DEFAULT 1,
        can_access_price_lists INTEGER NOT NULL DEFAULT 1,
        can_edit_price_lists INTEGER NOT NULL DEFAULT 0,
        can_edit_or_numbers INTEGER NOT NULL DEFAULT 0,
        can_manage_backups INTEGER NOT NULL DEFAULT 0,
        is_admin INTEGER NOT NULL DEFAULT 0,
        allowed_pages TEXT,
        theme_preset TEXT DEFAULT 'grigio',
        theme_brightness INTEGER DEFAULT 4,
        password_hash TEXT DEFAULT '',
        require_password INTEGER NOT NULL DEFAULT 0,
        topbar_order TEXT DEFAULT '',
        created_at TEXT NOT NULL
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS ddt_pull_state (
        project_url TEXT PRIMARY KEY, revision TEXT NOT NULL, initialized INTEGER NOT NULL DEFAULT 0
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS ddt_pull_seen (
        project_url TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(project_url, id)
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS ddt_pull_deferred (
        project_url TEXT NOT NULL, id TEXT NOT NULL, change_json TEXT NOT NULL, PRIMARY KEY(project_url, id)
      )`);
      await db.execute(`CREATE TABLE IF NOT EXISTS price_list_pull_state (
        project_url TEXT NOT NULL, table_name TEXT NOT NULL, revision TEXT NOT NULL,
        PRIMARY KEY (project_url, table_name)
      )`);
    },
  },
  {
    version: 44,
    name: "ensure_app_users_can_manage_backups",
    up: async (db) => {
      await db.addColumnIfMissing(
        "app_users",
        "can_manage_backups",
        "INTEGER NOT NULL DEFAULT 0",
        "UPDATE app_users SET can_manage_backups = 1 WHERE is_admin = 1",
      );
      await db.execute("UPDATE app_users SET can_manage_backups = 1 WHERE is_admin = 1 AND can_manage_backups = 0");
    },
  },
  {
    version: 45,
    name: "add_price_list_descrizione_rich",
    up: async (db) => {
      await db.addColumnIfMissing("listino_generale", "descrizione_rich", "TEXT");
      await db.addColumnIfMissing("listino_generale_cestino", "descrizione_rich", "TEXT");
      await db.addColumnIfMissing("listini_clienti", "descrizione_rich", "TEXT");
      await db.addColumnIfMissing("listini_clienti_cestino", "descrizione_rich", "TEXT");
    },
  },
  {
    version: 46,
    name: "allow_nullable_quote_item_vat_rate",
    up: migrateQuoteNullableVatV46,
  },
  {
    version: 47,
    name: "allow_any_quote_item_vat_rate_0_100",
    up: migrateQuoteFlexibleVatV47,
  },
  {
    version: 48,
    name: "order_offline_queue_table",
    up: async (db) => {
      await db.execute(`CREATE TABLE IF NOT EXISTS order_offline_queue (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        item_json TEXT NOT NULL
      )`);
    },
  },
  {
    version: 49,
    name: "add_client_price_list_extra_rich_columns",
    up: async (db) => {
      for (const col of ["acquisto_old_rich", "note_rich", "note1_rich", "note2_rich"]) {
        await db.addColumnIfMissing("listini_clienti", col, "TEXT");
        await db.addColumnIfMissing("listini_clienti_cestino", col, "TEXT");
      }
    },
  },
  {
    version: 50,
    name: "create_offline_outbox_v50",
    up: async (db) => {
      await migrateOfflineOutboxSchemaV50(db);
    },
  },
  {
    version: 51,
    name: "add_project_url_to_price_lists_v51",
    up: async (db) => {
      await db.addColumnIfMissing("listino_generale", "project_url", "TEXT");
      await db.addColumnIfMissing("listini_clienti", "project_url", "TEXT");
    },
  },
  {
    version: 52,
    name: "create_client_orders_v52",
    up: async (db) => {
      await db.execute(`
        CREATE TABLE IF NOT EXISTS client_orders (
          id TEXT PRIMARY KEY,
          client_name TEXT NOT NULL,
          destination_name TEXT,
          order_number TEXT NOT NULL,
          customer_ref TEXT,
          order_date TEXT,
          requested_delivery_date TEXT,
          total_net REAL DEFAULT 0,
          total_gross REAL DEFAULT 0,
          currency TEXT DEFAULT 'EUR',
          payment_terms TEXT,
          notes TEXT,
          source_filename TEXT,
          source_hash TEXT,
          status TEXT NOT NULL DEFAULT 'da_consegnare',
          linked_ddt_numbers TEXT,
          raw_extracted_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        )
      `);
      await db.execute(`
        CREATE TABLE IF NOT EXISTS client_order_items (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL,
          line_number INTEGER NOT NULL DEFAULT 1,
          article_code TEXT,
          description TEXT NOT NULL,
          quantity REAL NOT NULL DEFAULT 0,
          delivered_quantity REAL NOT NULL DEFAULT 0,
          unit TEXT,
          unit_price REAL DEFAULT 0,
          total_amount REAL DEFAULT 0,
          requested_delivery_date TEXT,
          notes TEXT,
          FOREIGN KEY (order_id) REFERENCES client_orders(id) ON DELETE CASCADE
        )
      `);
      await db.execute(
        `CREATE INDEX IF NOT EXISTS idx_client_orders_status_date ON client_orders(status, requested_delivery_date)`
      );
      await db.execute(
        `CREATE INDEX IF NOT EXISTS idx_client_orders_number ON client_orders(order_number)`
      );
      await db.execute(
        `CREATE INDEX IF NOT EXISTS idx_client_order_items_order_id ON client_order_items(order_id)`
      );
    },
  },
  {
    version: 53,
    name: "add_delivery_source_to_client_order_items_v53",
    up: async (db) => {
      await db.addColumnIfMissing("client_order_items", "delivery_source", "TEXT DEFAULT ''");
    },
  },
  {
    version: 54,
    name: "create_attendance_tables_v54",
    up: migrateAttendanceSchemaV54,
  },
  {
    version: 55,
    name: "add_payroll_email_to_email_settings_v55",
    up: async (db) => {
      await db.addColumnIfMissing("email_settings", "payroll_to", "TEXT NOT NULL DEFAULT ''");
      await db.addColumnIfMissing("email_settings", "payroll_cc", "TEXT NOT NULL DEFAULT ''");
    },
  },
];

const BUSY_RETRY_DELAYS_MS = [150, 300, 600, 1200, 2000];

export function isSqliteBusyError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("database is locked") ||
    msg.includes("database table is locked") ||
    msg.includes("(code: 5)") ||
    msg.includes("sqlite_busy")
  );
}

export async function withSqliteBusyRetry<T>(op: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= BUSY_RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await op();
    } catch (err) {
      lastErr = err;
      if (!isSqliteBusyError(err) || attempt === BUSY_RETRY_DELAYS_MS.length) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 100);
      await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_DELAYS_MS[attempt] + jitter));
    }
  }
  throw lastErr;
}

function wrapDatabaseWithBusyRetry(db: Database): Database {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "execute") {
        return (query: string, bindValues?: unknown[]) =>
          withSqliteBusyRetry(() => target.execute(query, bindValues));
      }
      if (prop === "select") {
        return <T>(query: string, bindValues?: unknown[]) =>
          withSqliteBusyRetry(() => target.select<T>(query, bindValues));
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * Inizializza o restituisce l'istanza singleton di SQLite locale.
 * Esegue automaticamente le migrazioni versionate al primo avvio.
 */
export async function getDatabase(): Promise<Database> {
  if (dbInstance) {
    return dbInstance;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      await withSqliteBusyRetry(() => invoke("initialize_local_database"));
      await runMigrations();
      const db = wrapDatabaseWithBusyRetry(Database.get(DB_FILENAME));

      if (typeof window !== "undefined") {
        try {
          await consumeRestoredOrderQueue(db);
        } catch (queueErr) {
          console.warn("[Database] Ripristino coda ordini non completato all'avvio (non bloccante):", queueErr);
        }
      }
      dbInstance = db;
      return db;
    } catch (err) {
      initPromise = null;
      console.error("[Database] Errore critico inizializzazione SQLite:", err);
      throw err;
    }
  })();

  return initPromise;
}

/**
 * Motore di migrazione versionata: verifica lo storico e applica solo i nuovi delta.
 */
async function runMigrations(): Promise<void> {
  const migrations = await Promise.all(MIGRATIONS.map(async ({ version, name, up }) => ({
    version,
    name,
    steps: await buildMigrationPlan(up),
  })));
  await withSqliteBusyRetry(() => invoke("run_local_migrations", { migrations }));
}
