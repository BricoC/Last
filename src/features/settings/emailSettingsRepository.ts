import { supabaseFetch } from "@/shared/services/supabaseSession";
import { getDatabase } from "@/shared/data-layer/database";
import { createCachedSupabaseConfigLoader } from "@/shared/services/supabaseConfigCache";

export interface EmailSettings {
  carrara_to: string;
  carrara_cc: string;
  wepa_salanetti_to: string;
  wepa_salanetti_cc: string;
  wepa_ralletta_to: string;
  wepa_ralletta_cc: string;
  bank_to: string;
  bank_cc: string;
  accountant_to: string;
  accountant_cc: string;
  payroll_to: string;
  payroll_cc: string;
}

export type EmailSettingsInput = EmailSettings;

export const SETTINGS_ID = "email_config";

export const DEFAULT_EMAIL_SETTINGS: EmailSettings = {
  carrara_to: "",
  carrara_cc: "",
  wepa_salanetti_to: "",
  wepa_salanetti_cc: "",
  wepa_ralletta_to: "",
  wepa_ralletta_cc: "",
  bank_to: "",
  bank_cc: "",
  accountant_to: "",
  accountant_cc: "",
  payroll_to: "",
  payroll_cc: "",
};

export const getSupabaseCredentials = createCachedSupabaseConfigLoader("emailSettingsRepository");

/**
 * Invia le impostazioni email al Cloud Supabase (UPSERT)
 */
export async function pushEmailSettingsToSupabase(
  input: EmailSettingsInput,
  expectedUpdatedAt?: string
): Promise<boolean> {
  try {
    const creds = await getSupabaseCredentials();
    if (!creds) return false;

    const updatedAt = expectedUpdatedAt || new Date().toISOString();
    const row = {
      id: SETTINGS_ID,
      carrara_to: input.carrara_to.trim(),
      carrara_cc: input.carrara_cc.trim(),
      wepa_salanetti_to: input.wepa_salanetti_to.trim(),
      wepa_salanetti_cc: input.wepa_salanetti_cc.trim(),
      wepa_ralletta_to: input.wepa_ralletta_to.trim(),
      wepa_ralletta_cc: input.wepa_ralletta_cc.trim(),
      bank_to: input.bank_to.trim(),
      bank_cc: input.bank_cc.trim(),
      accountant_to: input.accountant_to.trim(),
      accountant_cc: input.accountant_cc.trim(),
      payroll_to: input.payroll_to.trim(),
      payroll_cc: input.payroll_cc.trim(),
      updated_at: updatedAt,
      updated_by: "system",
    };

    const url = `${creds.projectUrl}/rest/v1/email_settings`;
    const res = await supabaseFetch(url, {
      method: "POST",
      headers: {
        apikey: creds.anonKey,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify(row),
    });

    if (res.ok) {
      const db = await getDatabase();
      if (expectedUpdatedAt) {
        await db.execute(
          "UPDATE email_settings SET sync_status = 'synced' WHERE id = $1 AND updated_at = $2",
          [SETTINGS_ID, expectedUpdatedAt]
        );
      } else {
        await db.execute("UPDATE email_settings SET sync_status = 'synced' WHERE id = $1", [SETTINGS_ID]);
      }
      return true;
    } else {
      const txt = await res.text();
      console.warn(`[emailSettingsRepository] Supabase push error (${res.status}):`, txt);
    }
  } catch (err) {
    console.warn("[emailSettingsRepository] Errore di rete push email_settings su Supabase:", err);
  }
  return false;
}

/**
 * Scarica le impostazioni email dal Cloud Supabase e aggiorna SQLite locale
 */
export async function pullEmailSettingsFromSupabase(requireCloud = false): Promise<EmailSettings | null> {
  try {
    const creds = await getSupabaseCredentials();
    if (!creds) {
      if (requireCloud) throw new Error("Configurazione Supabase assente");
      return null;
    }

    const url = `${creds.projectUrl}/rest/v1/email_settings?id=eq.${encodeURIComponent(SETTINGS_ID)}&select=*`;
    const res = await supabaseFetch(url, {
      method: "GET",
      headers: {
        apikey: creds.anonKey,
      },
    });

    if (!res.ok) {
      if (requireCloud) throw new Error(`HTTP ${res.status}`);
      return null;
    }

    const data = await res.json();
    if (requireCloud && !Array.isArray(data)) throw new Error("Risposta Supabase non valida");
    if (Array.isArray(data) && data.length > 0 && data[0]) {
      const r = data[0];
      const parsed: EmailSettings = {
        carrara_to: r.carrara_to ?? "",
        carrara_cc: r.carrara_cc ?? "",
        wepa_salanetti_to: r.wepa_salanetti_to ?? "",
        wepa_salanetti_cc: r.wepa_salanetti_cc ?? "",
        wepa_ralletta_to: r.wepa_ralletta_to ?? "",
        wepa_ralletta_cc: r.wepa_ralletta_cc ?? "",
        bank_to: r.bank_to ?? "",
        bank_cc: r.bank_cc ?? "",
        accountant_to: r.accountant_to ?? "",
        accountant_cc: r.accountant_cc ?? "",
        payroll_to: r.payroll_to ?? "",
        payroll_cc: r.payroll_cc ?? "",
      };

      // Aggiorna copia locale SQLite solo se non esistono modifiche locali pendenti
      const db = await getDatabase();
      const localPending = await db.select<{ sync_status: string }[]>(
        "SELECT sync_status FROM email_settings WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
        [SETTINGS_ID]
      );
      if (localPending[0]?.sync_status === "pending") {
        return null;
      }

      const now = new Date().toISOString();
      const writeResult = await db.execute(
        `INSERT INTO email_settings (
          id, carrara_to, carrara_cc, wepa_salanetti_to, wepa_salanetti_cc,
          wepa_ralletta_to, wepa_ralletta_cc, bank_to, bank_cc,
          accountant_to, accountant_cc, payroll_to, payroll_cc,
          created_at, updated_at, updated_by, deleted_at, sync_status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,'supabase',NULL,'synced')
        ON CONFLICT(id) DO UPDATE SET
          carrara_to = excluded.carrara_to,
          carrara_cc = excluded.carrara_cc,
          wepa_salanetti_to = excluded.wepa_salanetti_to,
          wepa_salanetti_cc = excluded.wepa_salanetti_cc,
          wepa_ralletta_to = excluded.wepa_ralletta_to,
          wepa_ralletta_cc = excluded.wepa_ralletta_cc,
          bank_to = excluded.bank_to,
          bank_cc = excluded.bank_cc,
          accountant_to = excluded.accountant_to,
          accountant_cc = excluded.accountant_cc,
          payroll_to = excluded.payroll_to,
          payroll_cc = excluded.payroll_cc,
          updated_at = excluded.updated_at,
          updated_by = excluded.updated_by,
          deleted_at = NULL,
          sync_status = 'synced'
        WHERE email_settings.sync_status <> 'pending'`,
        [
          SETTINGS_ID,
          parsed.carrara_to,
          parsed.carrara_cc,
          parsed.wepa_salanetti_to,
          parsed.wepa_salanetti_cc,
          parsed.wepa_ralletta_to,
          parsed.wepa_ralletta_cc,
          parsed.bank_to,
          parsed.bank_cc,
          parsed.accountant_to,
          parsed.accountant_cc,
          parsed.payroll_to,
          parsed.payroll_cc,
          now,
        ]
      );

      if (writeResult.rowsAffected === 0) {
        return null;
      }

      return parsed;
    }
  } catch (err) {
    if (requireCloud) throw err;
    console.warn("[emailSettingsRepository] Errore pull email_settings da Supabase:", err);
  }
  return null;
}

export async function getEmailSettings(): Promise<EmailSettings> {
  try {
    const db = await getDatabase();
    const rows = await db.select<Array<EmailSettings & { updated_at?: string }>>(
      "SELECT * FROM email_settings WHERE id = $1 AND deleted_at IS NULL",
      [SETTINGS_ID]
    );

    if (rows && rows.length > 0 && rows[0]) {
      const r = rows[0];
      return {
        carrara_to: r.carrara_to ?? DEFAULT_EMAIL_SETTINGS.carrara_to,
        carrara_cc: r.carrara_cc ?? DEFAULT_EMAIL_SETTINGS.carrara_cc,
        wepa_salanetti_to: r.wepa_salanetti_to ?? DEFAULT_EMAIL_SETTINGS.wepa_salanetti_to,
        wepa_salanetti_cc: r.wepa_salanetti_cc ?? DEFAULT_EMAIL_SETTINGS.wepa_salanetti_cc,
        wepa_ralletta_to: r.wepa_ralletta_to ?? DEFAULT_EMAIL_SETTINGS.wepa_ralletta_to,
        wepa_ralletta_cc: r.wepa_ralletta_cc ?? DEFAULT_EMAIL_SETTINGS.wepa_ralletta_cc,
        bank_to: r.bank_to ?? DEFAULT_EMAIL_SETTINGS.bank_to,
        bank_cc: r.bank_cc ?? DEFAULT_EMAIL_SETTINGS.bank_cc,
        accountant_to: r.accountant_to ?? DEFAULT_EMAIL_SETTINGS.accountant_to,
        accountant_cc: r.accountant_cc ?? "",
        payroll_to: r.payroll_to ?? "",
        payroll_cc: r.payroll_cc ?? "",
      };
    }
  } catch (err) {
    console.warn("[emailSettingsRepository] Errore lettura SQLite:", err);
  }

  return { ...DEFAULT_EMAIL_SETTINGS };
}

export interface SaveEmailResult {
  savedLocal: boolean;
  syncedCloud: boolean;
}

export async function saveEmailSettings(input: EmailSettingsInput): Promise<SaveEmailResult> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  // 1. Salvataggio locale in SQLite (Offline-first)
  await db.execute(
    `INSERT INTO email_settings (
      id, carrara_to, carrara_cc, wepa_salanetti_to, wepa_salanetti_cc,
      wepa_ralletta_to, wepa_ralletta_cc, bank_to, bank_cc,
      accountant_to, accountant_cc, payroll_to, payroll_cc,
      created_at, updated_at, updated_by, deleted_at, sync_status
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,'system',NULL,'pending')
    ON CONFLICT(id) DO UPDATE SET
      carrara_to = excluded.carrara_to,
      carrara_cc = excluded.carrara_cc,
      wepa_salanetti_to = excluded.wepa_salanetti_to,
      wepa_salanetti_cc = excluded.wepa_salanetti_cc,
      wepa_ralletta_to = excluded.wepa_ralletta_to,
      wepa_ralletta_cc = excluded.wepa_ralletta_cc,
      bank_to = excluded.bank_to,
      bank_cc = excluded.bank_cc,
      accountant_to = excluded.accountant_to,
      accountant_cc = excluded.accountant_cc,
      payroll_to = excluded.payroll_to,
      payroll_cc = excluded.payroll_cc,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by,
      deleted_at = NULL,
      sync_status = 'pending'`,
    [
      SETTINGS_ID,
      input.carrara_to.trim(),
      input.carrara_cc.trim(),
      input.wepa_salanetti_to.trim(),
      input.wepa_salanetti_cc.trim(),
      input.wepa_ralletta_to.trim(),
      input.wepa_ralletta_cc.trim(),
      input.bank_to.trim(),
      input.bank_cc.trim(),
      input.accountant_to.trim(),
      input.accountant_cc.trim(),
      input.payroll_to.trim(),
      input.payroll_cc.trim(),
      now,
    ]
  );

  // 2. Sincronizzazione immediata con Supabase Cloud
  const syncedCloud = await pushEmailSettingsToSupabase(input, now);

  return { savedLocal: true, syncedCloud };
}

export async function retryPendingEmailSettings(): Promise<boolean> {
  const db = await getDatabase();
  const rows = await db.select<Array<EmailSettings & { updated_at?: string }>>(
    "SELECT * FROM email_settings WHERE id = $1 AND deleted_at IS NULL AND sync_status = 'pending' LIMIT 1",
    [SETTINGS_ID]
  );
  if (!rows[0]) return true;
  const r = rows[0];
  return pushEmailSettingsToSupabase({
    carrara_to: r.carrara_to ?? "",
    carrara_cc: r.carrara_cc ?? "",
    wepa_salanetti_to: r.wepa_salanetti_to ?? "",
    wepa_salanetti_cc: r.wepa_salanetti_cc ?? "",
    wepa_ralletta_to: r.wepa_ralletta_to ?? "",
    wepa_ralletta_cc: r.wepa_ralletta_cc ?? "",
    bank_to: r.bank_to ?? "",
    bank_cc: r.bank_cc ?? "",
    accountant_to: r.accountant_to ?? "",
    accountant_cc: r.accountant_cc ?? "",
    payroll_to: r.payroll_to ?? "",
    payroll_cc: r.payroll_cc ?? "",
  }, r.updated_at);
}
