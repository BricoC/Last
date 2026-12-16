import { invoke } from "@tauri-apps/api/core";
import { computeBufferHash } from "./clientOrderPdfParser";
import { loadFolderPathsConfig } from "@/features/settings/services/folderPathsSettings";

export interface OutlookPdfAttachment {
  entry_id: string;
  subject: string;
  sender_name: string;
  sender_email: string;
  received_iso: string;
  categories: string[];
  filename: string;
  base64: string;
}

export interface OutlookScanResult {
  items: OutlookPdfAttachment[];
  categories: string[];
  account_used: string;
}

const IGNORED_STORAGE_KEY = "last_outlook_ignored_pdfs_v1";
const CLIENT_DOMAINS_STORAGE_KEY = "last_outlook_client_domains_v1";

export const DEFAULT_CLIENT_EMAIL_DOMAINS = [
  "cartierecarrara.com",
  "wepa.eu",
  "carraralab.com",
];

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function computeBase64Hash(base64: string): Promise<string> {
  return computeBufferHash(base64ToArrayBuffer(base64));
}

export function getIgnoredOutlookKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(IGNORED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function setOutlookKeyIgnored(key: string, ignored: boolean): Set<string> {
  const current = getIgnoredOutlookKeys();
  if (ignored) current.add(key);
  else current.delete(key);
  try {
    localStorage.setItem(IGNORED_STORAGE_KEY, JSON.stringify(Array.from(current)));
  } catch {
    // ignore storage errors
  }
  return current;
}

export function parseClientDomainsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,;\s]+/)
        .map((s) => s.trim().toLowerCase().replace(/^@+/, ""))
        .filter((s) => s.includes("."))
    )
  );
}

export function getSavedClientDomains(): string[] {
  try {
    const raw = localStorage.getItem(CLIENT_DOMAINS_STORAGE_KEY);
    if (!raw) return DEFAULT_CLIENT_EMAIL_DOMAINS;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr) && arr.length > 0) {
      return arr.map((s) => String(s).trim().toLowerCase()).filter(Boolean);
    }
    return DEFAULT_CLIENT_EMAIL_DOMAINS;
  } catch {
    return DEFAULT_CLIENT_EMAIL_DOMAINS;
  }
}

export function saveClientDomains(domains: string[]): void {
  try {
    localStorage.setItem(CLIENT_DOMAINS_STORAGE_KEY, JSON.stringify(domains));
  } catch {
    // ignore storage errors
  }
}

export interface SmartClassificationResult {
  classification: "likely_order" | "filtered_out";
  reason?: string;
  isStrongOrderMatch?: boolean;
}

export function classifyOutlookPdfCandidate(params: {
  senderEmail: string;
  senderName: string;
  subject: string;
  filename: string;
  allowedDomains: string[];
  useDomainFilter: boolean;
  useSmartScan: boolean;
}): SmartClassificationResult {
  const email = (params.senderEmail || "").trim().toLowerCase();
  const domain = email.includes("@") ? email.split("@").pop() || "" : "";

  if (params.useDomainFilter && params.allowedDomains.length > 0) {
    const domainMatched = domain
      ? params.allowedDomains.some(
          (allowed) => domain === allowed || domain.endsWith(`.${allowed}`)
        )
      : false;

    if (!domainMatched) {
      return {
        classification: "filtered_out",
        reason: domain
          ? `Dominio non in lista (@${domain})`
          : "Mittente senza dominio cliente",
      };
    }
  }

  const fname = (params.filename || "").toLowerCase();
  const subj = (params.subject || "").toLowerCase();
  const combined = `${fname} ${subj}`;

  const strongPositive =
    /\bop\s+brico/.test(combined) ||
    /conferma\s+ordine\s+d['’]acquisto/.test(combined) ||
    /ordine\s+d['’]acquisto/.test(combined) ||
    /\b4500\d{6}\b/.test(combined) ||
    /\b224\d{5}\b/.test(combined);

  if (params.useSmartScan) {
    const negativeRules: Array<{ regex: RegExp; label: string }> = [
      { regex: /\bordineforn\b|ordine\s*forn|ordine\s+a\s+fornitore/i, label: "Ordine a fornitore" },
      { regex: /richiesta\s+preventivo|richiesta\s+consuntivo|\bpreventivo\b|\bofferta\b/i, label: "Preventivo / Offerta" },
      { regex: /\bfattura\b|nota\s+di\s+credito|\bproforma\b/i, label: "Fattura / Nota" },
      { regex: /\blistino\b|\bcircolare\b|\baumento\b|\bcatalogo\b|scheda\s+tecnica/i, label: "Listino / Circolare" },
      { regex: /documento\s+di\s+trasporto|\bddt\.pdf\b/i, label: "DDT fornitore" },
    ];

    for (const rule of negativeRules) {
      if (rule.regex.test(combined) && !strongPositive) {
        return {
          classification: "filtered_out",
          reason: `Scan intelligente: ${rule.label}`,
        };
      }
    }

    // Caso particolare: oggetto con "DDT" ma senza "ordine" / "OP"
    if (/\bddt\b/i.test(combined) && !/\bordine\b|\bop\b/i.test(combined) && !strongPositive) {
      return {
        classification: "filtered_out",
        reason: "Scan intelligente: Richiesta / Documento DDT",
      };
    }
  }

  return {
    classification: "likely_order",
    isStrongOrderMatch: strongPositive,
    reason: strongPositive ? "Ordine cliente riconosciuto" : undefined,
  };
}

export async function scanOutlookOrderPdfs(
  daysBack: number,
  accountHint = "bricoclass@live.it"
): Promise<OutlookScanResult> {
  return await invoke<OutlookScanResult>("scan_outlook_order_pdfs", {
    daysBack,
    accountHint,
  });
}

export async function applyOutlookCategory(
  entryIds: string[],
  categoryName = "Last Import",
  colorIndex = 4 // olCategoryColorOlive (verde lime)
): Promise<number> {
  if (entryIds.length === 0) return 0;
  return await invoke<number>("apply_outlook_category", {
    entryIds,
    categoryName,
    colorIndex,
  });
}

export async function saveClientOrderPdfCopy(
  sourceHash: string,
  filename: string,
  base64: string
): Promise<void> {
  if (!sourceHash || !base64) return;
  try {
    const customDir = loadFolderPathsConfig().clientOrdersDir || null;
    await invoke<string>("save_client_order_pdf", {
      sourceHash,
      filename,
      base64,
      customDir,
    });
  } catch (err) {
    console.warn("[ClientOrders] Salvataggio copia PDF locale non riuscito:", err);
  }
}

export async function openClientOrderPdfCopy(sourceHash: string): Promise<void> {
  const customDir = loadFolderPathsConfig().clientOrdersDir || null;
  await invoke<void>("open_client_order_pdf", { sourceHash, customDir });
}

export async function readClientOrderPdfBlobUrl(sourceHash: string): Promise<string> {
  const customDir = loadFolderPathsConfig().clientOrdersDir || null;
  const b64 = await invoke<string>("read_client_order_pdf_base64", {
    sourceHash,
    customDir,
  });
  const buf = base64ToArrayBuffer(b64);
  const blob = new Blob([buf], { type: "application/pdf" });
  return URL.createObjectURL(blob);
}

export async function deleteClientOrderPdfCopy(sourceHash: string): Promise<void> {
  if (!sourceHash) return;
  try {
    const customDir = loadFolderPathsConfig().clientOrdersDir || null;
    await invoke<boolean>("delete_client_order_pdf", { sourceHash, customDir });
  } catch (err) {
    console.warn("[ClientOrders] Eliminazione copia PDF locale non riuscita:", err);
  }
}
