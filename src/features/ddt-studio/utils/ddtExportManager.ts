import { toPng } from "html-to-image";
import { invoke } from "@tauri-apps/api/core";
import { DdtDocument } from "../models/ddt";
import {
  buildA4PdfFromElements,
  captureA4PageToJpeg,
  ensureDocumentFontsReady,
  getCachedFontEmbedCss,
} from "@/shared/utils/a4PdfCapture";

/**
 * Formatta il nome file secondo lo standard richiesto:
 * DDT [numero/Bozza] del [gg.mm.aaaa] [nome cliente].png
 */
export function formatDdtImageFilename(
  ddt: Partial<DdtDocument>,
  pageIndex?: number,
  totalPages: number = 1
): string {
  const docNum = ddt.doc_number === null || ddt.doc_number === undefined
    ? "Bozza"
    : `${ddt.series ? `${ddt.series}-` : ""}${ddt.doc_number}`;
  let dateStr = "";
  if (ddt.doc_date) {
    const parts = ddt.doc_date.split("-");
    if (parts.length === 3) {
      dateStr = `${parts[2]}.${parts[1]}.${parts[0]}`;
    } else {
      dateStr = ddt.doc_date.replace(/-/g, ".");
    }
  } else {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, "0");
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const yyyy = now.getFullYear();
    dateStr = `${dd}.${mm}.${yyyy}`;
  }

  const client = (ddt.client_name || "").trim().toUpperCase();
  const pageSuffix = totalPages > 1 && pageIndex !== undefined ? ` - Pagina ${pageIndex + 1}` : "";
  const raw = client
    ? `DDT ${docNum} del ${dateStr} ${client}${pageSuffix}.png`
    : `DDT ${docNum} del ${dateStr}${pageSuffix}.png`;
  // Rimuovi caratteri non validi per il filesystem Windows: < > : " / \ | ? *
  return raw.replace(/[<>:"/\\|?*]/g, "").trim();
}

// Retrocompatibilità per eventuali vecchie chiamate o test
export const formatDdtPdfFilename = (ddt: Partial<DdtDocument>) =>
  formatDdtImageFilename(ddt).replace(/\.png$/, ".pdf");

/**
 * Converte un dataUrl Base64 in array di byte (number[]) per IPC Tauri
 */
export function dataUrlToBytes(dataUrl: string): number[] {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Formato data URL non valido.");
  }
  const base64 = dataUrl.slice(commaIdx + 1).trim();
  if (!base64) {
    throw new Error("Contenuto base64 mancante nel data URL.");
  }
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return Array.from(bytes);
}

/**
 * Seleziona gli elementi DOM delle pagine A4 pronti per la cattura/stampa.
 * Se passato un container specifico (es. ref del portale della finestra attiva),
 * seleziona SOLO le pagine di quella specifica istanza isolando le finestre concorrenti.
 */
export function getCapturePageElements(container?: HTMLElement | null): HTMLElement[] {
  if (container) {
    if (container.classList?.contains("ddt-a4-page")) {
      return [container];
    }
    const inContainer = container.querySelectorAll(".ddt-a4-page");
    if (inContainer && inContainer.length > 0) {
      return Array.from(inContainer) as HTMLElement[];
    }
  }

  // 1. Se l'utente ha la vista anteprima A4 aperta a video (.py-4 .ddt-a4-page), cattura direttamente quella
  const visiblePages = document.querySelectorAll(".py-4 .ddt-a4-page");
  if (visiblePages && visiblePages.length > 0) {
    return Array.from(visiblePages) as HTMLElement[];
  }
  // 2. Altrimenti cerca nel portale dedicato alla stampa
  const portalPages = document.querySelectorAll(".ddt-print-portal .ddt-a4-page, #ddt-print-portal .ddt-a4-page");
  if (portalPages && portalPages.length > 0) {
    return Array.from(portalPages) as HTMLElement[];
  }
  // 3. Fallback generale
  const allPages = document.querySelectorAll(".ddt-a4-page");
  if (allPages && allPages.length > 0) {
    return Array.from(allPages) as HTMLElement[];
  }
  return [];
}

/**
 * Cattura una pagina DOM A4 ad alta risoluzione (2.5x pixel ratio)
 * producendo una resa identica al 100% pixel per pixel all'anteprima video del browser.
 */
export async function capturePageToPng(
  pageEl: HTMLElement,
  options?: { pixelRatio?: number }
): Promise<string> {
  const fontEmbedCSS = await getCachedFontEmbedCss(pageEl, "ddt-a4", "ddt-no-print");
  return await toPng(pageEl, {
    pixelRatio: options?.pixelRatio ?? 2.5,
    backgroundColor: "#ffffff",
    cacheBust: false,
    skipAutoScale: true,
    ...(fontEmbedCSS !== undefined ? { fontEmbedCSS } : {}),
    style: {
      boxShadow: "none",
      border: "none",
      margin: "0",
      opacity: "1",
      visibility: "visible",
    },
    filter: (node: Node) => {
      if (node instanceof HTMLElement && node.classList?.contains("ddt-no-print")) {
        return false;
      }
      return true;
    },
  });
}

/**
 * Genera l'immagine PNG ad alta risoluzione del DDT e la salva direttamente sul Desktop dell'utente via Tauri.
 * Se ci sono più pagine, salva ciascuna pagina con suffisso numerato.
 */
export async function exportDdtImageToDesktop(
  ddt: Partial<DdtDocument>,
  container?: HTMLElement | null
): Promise<{ filename: string; path: string }> {
  await ensureDocumentFontsReady();

  const pages = getCapturePageElements(container);
  if (pages.length === 0) {
    throw new Error("Nessuna pagina A4 trovata nel documento.");
  }

  const totalPages = pages.length;
  let primaryFilename = "";
  let savedPath = "";

  for (let i = 0; i < totalPages; i++) {
    const filename = formatDdtImageFilename(ddt, i, totalPages);
    if (i === 0) primaryFilename = filename;

    const dataUrl = await capturePageToPng(pages[i]);
    const bytes = dataUrlToBytes(dataUrl);

    try {
      savedPath = await invoke<string>("save_file_to_desktop", { filename, bytes });
    } catch {
      try {
        savedPath = await invoke<string>("save_pdf_to_desktop", { filename, bytes });
      } catch (err) {
        console.warn("Tauri invoke non riuscito, fallback download browser:", err);
        const link = document.createElement("a");
        link.download = filename;
        link.href = dataUrl;
        link.click();
        savedPath = "Desktop (Download)";
      }
    }
  }

  return { filename: primaryFilename, path: savedPath };
}

/**
 * Genera il buffer di byte del PDF a partire da un elenco di elementi pagina A4.
 */
export async function generatePdfBytesFromElements(
  pages: HTMLElement[],
  options?: { pixelRatio?: number; quality?: number }
): Promise<Uint8Array> {
  const pdf = await buildA4PdfFromElements(pages, {
    pixelRatio: options?.pixelRatio ?? 2.0,
    quality: options?.quality ?? 0.94,
    excludeClass: "ddt-no-print",
    cacheKey: "ddt-a4",
  });
  const pdfArrayBuffer = pdf.output("arraybuffer");
  return new Uint8Array(pdfArrayBuffer);
}

/**
 * Genera il PDF direttamente in formato Base64 (Data URI), eliminando la serializzazione
 * di array numerici pesanti tra JavaScript e Tauri Rust. Ideale per batch massivi in background.
 */
export async function generatePdfBase64FromElements(
  pages: HTMLElement[],
  options?: { pixelRatio?: number; quality?: number }
): Promise<string> {
  const pdf = await buildA4PdfFromElements(pages, {
    pixelRatio: options?.pixelRatio ?? 1.85,
    quality: options?.quality ?? 0.92,
    excludeClass: "ddt-no-print",
    cacheKey: "ddt-a4",
  });
  return pdf.output("datauristring");
}

/**
 * Genera il PDF A4 multipagina ad alta fedeltà:
 * incorpora le pagine JPEG ad alta qualità catturate nativamente,
 * garantendo un PDF leggero, veloce e fedele all'anteprima video.
 */
export async function exportDdtPdfToDesktop(
  ddt: Partial<DdtDocument>,
  container?: HTMLElement | null,
  options?: { copyToClipboard?: boolean }
): Promise<{ filename: string; path: string; copiedToClipboard: boolean }> {
  await ensureDocumentFontsReady();

  const pages = getCapturePageElements(container);
  if (pages.length === 0) {
    throw new Error("Nessuna pagina A4 trovata nel documento.");
  }

  const bytes = await generatePdfBytesFromElements(pages);
  const filename = formatDdtPdfFilename(ddt);

  let savedPath = "";
  try {
    savedPath = await invoke<string>("save_file_to_desktop", { filename, bytes: Array.from(bytes) });
  } catch {
    try {
      savedPath = await invoke<string>("save_pdf_to_desktop", { filename, bytes: Array.from(bytes) });
    } catch (err) {
      console.warn("Tauri invoke non riuscito, fallback download browser:", err);
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      savedPath = "Desktop (Download)";
    }
  }

  let copiedToClipboard = false;
  if (options?.copyToClipboard && savedPath && savedPath !== "Desktop (Download)") {
    try {
      await invoke("copy_files_to_clipboard", { paths: [savedPath] });
      copiedToClipboard = true;
    } catch (clipErr) {
      console.warn("Impossibile copiare il PDF negli appunti:", clipErr);
    }
  }

  return { filename, path: savedPath, copiedToClipboard };
}

export async function copyDdtPdfOnly(
  ddt: Partial<DdtDocument>,
  container?: HTMLElement | null
): Promise<{ filename: string; path: string }> {
  await ensureDocumentFontsReady();

  const pages = getCapturePageElements(container);
  if (pages.length === 0) {
    throw new Error("Nessuna pagina A4 trovata nel documento.");
  }

  const bytes = await generatePdfBytesFromElements(pages);
  const filename = formatDdtPdfFilename(ddt);

  const savedPath = await invoke<string>("save_temp_file", {
    filename,
    bytes: Array.from(bytes),
  });
  await invoke("copy_files_to_clipboard", { paths: [savedPath] });

  return { filename, path: savedPath };
}

/**
 * Invia la stampa diretta silenziosa con fascicolazione su un solo lato (Simplex) e numero di copie.
 * Cattura le pagine usando la medesima rasterizzazione nativa per fedeltà assoluta al preview.
 */
export async function executeDdtPrint(
  copies: number = 1,
  container?: HTMLElement | null
): Promise<void> {
  await ensureDocumentFontsReady();

  const pages = getCapturePageElements(container);
  if (pages.length === 0) {
    throw new Error("Nessuna pagina A4 trovata per la stampa.");
  }

  const actualCopies = Math.max(1, copies);

  const imagesBytes: number[][] = [];
  for (let i = 0; i < pages.length; i++) {
    const dataUrl = await captureA4PageToJpeg(pages[i], {
      pixelRatio: 2.0,
      quality: 0.94,
      excludeClass: "ddt-no-print",
      cacheKey: "ddt-a4",
    });
    const bytes = dataUrlToBytes(dataUrl);
    imagesBytes.push(bytes);
  }

  try {
    await invoke("print_ddt_silent", { imagesBytes, copies: actualCopies });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || "");
    if (msg.includes("stampante") || msg.includes("PowerShell")) {
      throw new Error(msg);
    }
    console.warn("Tauri print_ddt_silent fallito, fallback a window.print():", err);
    window.print();
  }
}
