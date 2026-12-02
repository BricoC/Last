import React, { useEffect, useState } from "react";
import {
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Paperclip,
  X,
  ExternalLink,
  AlertCircle,
} from "lucide-react";
import {
  formatAttachmentSize,
  isImageAttachment,
  openOfferAttachment,
  readOfferAttachmentDataUrl,
  type OfferAttachmentMeta,
} from "../services/offerAttachmentsService";
import { cn } from "@/shared/utils/cn";

interface OfferAttachmentsStripProps {
  attachments: OfferAttachmentMeta[];
  onRemove?: (att: OfferAttachmentMeta) => void;
  compact?: boolean;
}

function getFileIcon(name: string) {
  const lower = name.toLowerCase();
  if (/\.(xlsx|xls|csv)$/i.test(lower)) {
    return <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (/\.pdf$/i.test(lower)) {
    return <FileText className="w-3.5 h-3.5 text-red-400 shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
}

const AttachmentThumbnail: React.FC<{
  att: OfferAttachmentMeta;
  compact?: boolean;
  onOpenImage: (att: OfferAttachmentMeta, dataUrl: string) => void;
  onOpenError: (msg: string) => void;
}> = ({ att, compact, onOpenImage, onOpenError }) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    readOfferAttachmentDataUrl(att.relativePath)
      .then((url) => {
        if (active) setThumbUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [att.relativePath, att.modifiedMs]);

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (thumbUrl) {
      onOpenImage(att, thumbUrl);
      return;
    }
    try {
      await openOfferAttachment(att.relativePath);
    } catch (err) {
      onOpenError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(
        "group relative flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)]/80 hover:border-blue-500/60 overflow-hidden transition-all cursor-pointer",
        compact ? "h-12 pr-2" : "h-16 pr-2.5",
      )}
      title={`${att.name} (${formatAttachmentSize(att.size)}) — Clicca per ingrandire`}
    >
      <div
        className={cn(
          "h-full bg-zinc-900 flex items-center justify-center shrink-0 overflow-hidden",
          compact ? "w-12" : "w-16",
        )}
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={att.name}
            className="w-full h-full object-cover"
          />
        ) : (
          <ImageIcon
            className={cn(
              "w-4 h-4",
              failed ? "text-amber-400" : "text-[var(--muted-foreground)]",
            )}
          />
        )}
      </div>
      <div className="flex flex-col items-start min-w-0 max-w-[140px]">
        <span className="text-[11px] font-medium text-[var(--foreground)] truncate w-full text-left">
          {att.name}
        </span>
        <span className="text-[10px] text-[var(--muted-foreground)] font-mono">
          {failed ? "In sync OneDrive..." : formatAttachmentSize(att.size)}
        </span>
      </div>
    </button>
  );
};

export const OfferAttachmentsStrip: React.FC<OfferAttachmentsStripProps> = ({
  attachments,
  onRemove,
  compact = false,
}) => {
  const [preview, setPreview] = useState<{ att: OfferAttachmentMeta; url: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPreview(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview]);

  if (!attachments.length) return null;

  const handleOpenNonImage = async (e: React.MouseEvent, att: OfferAttachmentMeta) => {
    e.stopPropagation();
    setErrorMsg(null);
    try {
      await openOfferAttachment(att.relativePath);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className={cn("flex flex-col gap-1.5", compact ? "pt-2" : "pt-1")}
      onClick={(e) => e.stopPropagation()}
    >
      {errorMsg && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-amber-950/60 border border-amber-500/40 text-amber-200 text-[11px]">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{errorMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-amber-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {compact && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--muted-foreground)] uppercase">
            <Paperclip className="w-3 h-3" />
            {attachments.length}
          </span>
        )}

        {attachments.map((att) => {
          const isImg = isImageAttachment(att);
          return (
            <div key={att.relativePath} className="relative group/att flex items-center">
              {isImg ? (
                <AttachmentThumbnail
                  att={att}
                  compact={compact}
                  onOpenImage={(a, url) => setPreview({ att: a, url })}
                  onOpenError={(msg) => setErrorMsg(msg)}
                />
              ) : (
                <button
                  type="button"
                  onClick={(e) => void handleOpenNonImage(e, att)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)]/80 hover:border-blue-500/60 px-2.5 text-left transition-all cursor-pointer",
                    compact ? "h-8" : "h-10",
                  )}
                  title={`${att.name} (${formatAttachmentSize(att.size)}) — Clicca per aprire`}
                >
                  {getFileIcon(att.name)}
                  <div className="flex flex-col min-w-0 max-w-[180px]">
                    <span className="text-[11px] font-medium text-[var(--foreground)] truncate">
                      {att.name}
                    </span>
                    {!compact && (
                      <span className="text-[10px] text-[var(--muted-foreground)] font-mono">
                        {formatAttachmentSize(att.size)}
                      </span>
                    )}
                  </div>
                </button>
              )}

              {onRemove && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(att);
                  }}
                  className=" -ml-2 -mt-2 z-10 w-5 h-5 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-md cursor-pointer"
                  title={`Rimuovi ${att.name}`}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Lightbox anteprima immagine */}
      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-xs p-6"
          onClick={() => setPreview(null)}
        >
          <div
            className="relative max-w-[90vw] max-h-[90vh] flex flex-col gap-2 bg-[var(--card)] border border-[var(--border)] rounded-xl p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 px-1">
              <span className="text-xs font-semibold text-white truncate">
                {preview.att.name} ({formatAttachmentSize(preview.att.size)})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void openOfferAttachment(preview.att.relativePath)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] hover:bg-zinc-800 text-[11px] text-zinc-200 cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Apri file</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
                  title="Chiudi (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={preview.url}
              alt={preview.att.name}
              className="max-w-[85vw] max-h-[78vh] object-contain rounded-lg bg-black/40"
            />
          </div>
        </div>
      )}
    </div>
  );
};
