import { invoke } from "@tauri-apps/api/core";
import { computeBufferHash } from "./clientOrderPdfParser";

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
