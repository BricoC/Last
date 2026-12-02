import { invoke } from "@tauri-apps/api/core";
import { loadFolderPathsConfig } from "@/features/settings/services/folderPathsSettings";

export interface OfferAttachmentMeta {
  name: string;
  relativePath: string;
  size: number;
  mimeType: string;
  modifiedMs: number;
}

export function getOffersAttachmentsDir(): string {
  return loadFolderPathsConfig().offersAttachmentsDir.trim();
}

export function isImageAttachment(att: Pick<OfferAttachmentMeta, "mimeType" | "name">): boolean {
  if (att.mimeType.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(att.name);
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function listOfferAttachments(offerId: string): Promise<OfferAttachmentMeta[]> {
  const baseDir = getOffersAttachmentsDir();
  if (!baseDir || !offerId) return [];
  return invoke<OfferAttachmentMeta[]>("list_offer_attachments", {
    baseDir,
    offerId,
  });
}

export async function listAllOfferAttachments(): Promise<Record<string, OfferAttachmentMeta[]>> {
  const baseDir = getOffersAttachmentsDir();
  if (!baseDir) return {};
  return invoke<Record<string, OfferAttachmentMeta[]>>("list_all_offer_attachments", {
    baseDir,
  });
}

export async function saveBrowserFileAttachment(
  offerId: string,
  file: File,
): Promise<OfferAttachmentMeta> {
  const baseDir = getOffersAttachmentsDir();
  if (!baseDir) {
    throw new Error("Configura prima la cartella Allegati Offerte nelle Impostazioni.");
  }
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));
  let fileName = file.name?.trim() || "";
  if (!fileName || fileName === "image.png" || fileName === "blob") {
    const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    fileName = `immagine_${stamp}.${ext}`;
  }
  return invoke<OfferAttachmentMeta>("save_offer_attachment", {
    baseDir,
    offerId,
    fileName,
    bytes,
  });
}

export async function copyLocalFileAttachment(
  offerId: string,
  sourcePath: string,
): Promise<OfferAttachmentMeta> {
  const baseDir = getOffersAttachmentsDir();
  if (!baseDir) {
    throw new Error("Configura prima la cartella Allegati Offerte nelle Impostazioni.");
  }
  return invoke<OfferAttachmentMeta>("copy_offer_attachment", {
    baseDir,
    offerId,
    sourcePath,
  });
}

export async function readOfferAttachmentDataUrl(relativePath: string): Promise<string> {
  const baseDir = getOffersAttachmentsDir();
  return invoke<string>("read_offer_attachment_data_url", {
    baseDir,
    relativePath,
  });
}

export async function openOfferAttachment(relativePath: string): Promise<void> {
  const baseDir = getOffersAttachmentsDir();
  await invoke<void>("open_offer_attachment", {
    baseDir,
    relativePath,
  });
}

export async function deleteOfferAttachment(relativePath: string): Promise<void> {
  const baseDir = getOffersAttachmentsDir();
  await invoke<void>("delete_offer_attachment", {
    baseDir,
    relativePath,
  });
}

export async function deleteOfferAttachmentsDir(offerId: string): Promise<void> {
  const baseDir = getOffersAttachmentsDir();
  if (!baseDir || !offerId) return;
  await invoke<void>("delete_offer_attachments_dir", {
    baseDir,
    offerId,
  });
}

/**
 * Estrae file/immagini da un evento Paste (Ctrl+V).
 * Se negli appunti ci sono solo file copiati da Esplora Risorse e WebView2 non li espone,
 * interroga il backend Windows (Get-Clipboard -Format FileDropList).
 * Restituisce true se almeno un file/immagine è stato gestito come allegato.
 */
export async function handleOfferPasteFiles(
  offerId: string,
  clipboardData: DataTransfer | null,
): Promise<OfferAttachmentMeta[]> {
  const added: OfferAttachmentMeta[] = [];
  if (clipboardData) {
    const files: File[] = [];
    if (clipboardData.files && clipboardData.files.length > 0) {
      for (let i = 0; i < clipboardData.files.length; i++) {
        const f = clipboardData.files[i];
        if (f) files.push(f);
      }
    } else if (clipboardData.items) {
      for (let i = 0; i < clipboardData.items.length; i++) {
        const item = clipboardData.items[i];
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (files.length > 0) {
      for (const f of files) {
        added.push(await saveBrowserFileAttachment(offerId, f));
      }
      return added;
    }

    const plainText = clipboardData.getData("text/plain");
    if (plainText && plainText.trim().length > 0) {
      // Lascia incollare il testo normalmente nel campo
      return [];
    }
  }

  // Fallback per file copiati da Esplora Risorse Windows (Ctrl+C)
  const paths = await invoke<string[]>("get_clipboard_file_paths").catch(() => []);
  for (const p of paths) {
    added.push(await copyLocalFileAttachment(offerId, p));
  }
  return added;
}
