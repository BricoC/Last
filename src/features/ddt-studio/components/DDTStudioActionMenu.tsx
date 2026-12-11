import { useEffect, useRef, useState } from "react";
import { ChevronDown, Copy, FileSpreadsheet, Keyboard, Sparkles, Trash2, X } from "lucide-react";
import { DDTMonthlyReportModal } from "./DDTMonthlyReportModal";
import { useEasterEggStore } from "@/shared/easter-eggs/useEasterEggStore";
import { useEscClose } from "@/shared/hooks/useEscClose";

const DDT_STUDIO_SHORTCUTS = [
  { keys: "F1", desc: "Passa dalla prima riga (U.M.) alla casella cliente e viceversa" },
  { keys: "F3", desc: "The One (salva e stampa 3 copie) / Aggiorna DDT se già confermato" },
  { keys: "F4", desc: "Apre o chiude il pannello Cerca Articoli" },
  { keys: "Ctrl + +", desc: "Crea un Nuovo DDT" },
  { keys: "Ctrl + S", desc: "Apre la finestra di Stampa" },
  { keys: "Esc", desc: "Chiude modali/tendine aperti o torna alla vista Editor" },
];

const GLOBAL_SHORTCUTS = [
  { keys: "F5", desc: "Chiede conferma prima di ricaricare il programma" },
  { keys: "F6", desc: "Popup rapido Listino Generale (sola consultazione)" },
  { keys: "F7", desc: "Popup rapido Archivio DDT — Articoli (sola consultazione)" },
  { keys: "F8", desc: "Popup rapido Listino Clienti (sola consultazione)" },
];

interface DDTStudioActionMenuProps {
  currentYear: number;
  trashCount?: number;
  onOpenTrash?: () => void;
  onGenerateTest48?: () => void;
  onDuplicateDdt: () => void;
}

export function DDTStudioActionMenu({
  currentYear,
  trashCount = 0,
  onOpenTrash,
  onGenerateTest48,
  onDuplicateDdt,
}: DDTStudioActionMenuProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { triggerMetalSlug } = useEasterEggStore();

  useEscClose(isShortcutsModalOpen, () => setIsShortcutsModalOpen(false));

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <>
      <div className="relative" ref={dropdownRef}>
        <button
          type="button"
          onClick={() => setDropdownOpen((open) => !open)}
          className="h-7 px-2 rounded text-xs font-semibold bg-[var(--background)] border border-[var(--border)] hover:bg-[var(--card)] text-[var(--foreground)] flex items-center space-x-1 transition-colors cursor-default"
        >
          <span>Altre Azioni</span>
          {trashCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-mono font-bold">
              {trashCount}
            </span>
          )}
          <ChevronDown className="w-3 h-3 text-[var(--muted-foreground)]" />
        </button>
        {dropdownOpen && (
          <div className="absolute right-0 mt-1 w-52 rounded-md shadow-lg bg-[var(--card)] border border-[var(--border)] py-1 z-50">
            <button
              type="button"
              onClick={() => {
                setDropdownOpen(false);
                setIsReportModalOpen(true);
              }}
              className="w-full text-left px-3 py-1.5 text-xs text-emerald-400 hover:bg-emerald-500/10 flex items-center space-x-2 transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Report Excel Mesi ({currentYear})</span>
            </button>
            <div className="my-1 border-t border-[var(--border)]" />
            {onGenerateTest48 && (
              <button
                type="button"
                onClick={() => {
                  setDropdownOpen(false);
                  onGenerateTest48();
                }}
                className="w-full text-left px-3 py-1.5 text-xs text-amber-400 hover:bg-amber-500/10 flex items-center space-x-2"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Popola Test 48 Righe</span>
              </button>
            )}
            <button
              type="button"
              onClick={(event) => {
                setDropdownOpen(false);
                if (event.shiftKey || event.altKey) triggerMetalSlug();
                else onDuplicateDdt();
              }}
              className="w-full text-left px-3 py-1.5 text-xs text-[var(--foreground)] hover:bg-[var(--background)] flex items-center space-x-2"
              title="Shift+Click per Easter Egg Metal Slug"
            >
              <Copy className="w-3.5 h-3.5 text-blue-400" />
              <span>Duplica DDT</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDropdownOpen(false);
                setIsShortcutsModalOpen(true);
              }}
              className="w-full text-left px-3 py-1.5 text-xs text-[var(--foreground)] hover:bg-[var(--background)] flex items-center space-x-2"
            >
              <Keyboard className="w-3.5 h-3.5 text-sky-400" />
              <span>Scorciatoie Tastiera</span>
            </button>
            {onOpenTrash && (
              <>
                <div className="my-1 border-t border-[var(--border)]" />
                <button
                  type="button"
                  onClick={() => {
                    setDropdownOpen(false);
                    onOpenTrash();
                  }}
                  className="w-full text-left px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/10 flex items-center justify-between transition-colors"
                  title="Cestino DDT Studio (ultime 15 voci)"
                >
                  <span className="flex items-center space-x-2">
                    <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                    <span>Cestino</span>
                  </span>
                  {trashCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-mono font-bold">
                      {trashCount}
                    </span>
                  )}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <DDTMonthlyReportModal isOpen={isReportModalOpen} onClose={() => setIsReportModalOpen(false)} year={currentYear} />

      {isShortcutsModalOpen && (
        <div
          className="fixed inset-0 z-[160] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setIsShortcutsModalOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-bold tracking-wide">Scorciatoie Tastiera</h2>
              </div>
              <button
                type="button"
                onClick={() => setIsShortcutsModalOpen(false)}
                className="rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
                title="Chiudi (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-400 mb-2">
                  DDT Studio
                </h3>
                <div className="space-y-1.5">
                  {DDT_STUDIO_SHORTCUTS.map((s) => (
                    <div
                      key={s.keys}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)]/60 bg-[var(--background)]/60 px-3 py-2"
                    >
                      <span className="text-[var(--foreground)]">{s.desc}</span>
                      <kbd className="shrink-0 rounded border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 font-mono text-[11px] font-bold text-sky-300">
                        {s.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 mb-2">
                  Globali (ovunque nel programma)
                </h3>
                <div className="space-y-1.5">
                  {GLOBAL_SHORTCUTS.map((s) => (
                    <div
                      key={s.keys}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)]/60 bg-[var(--background)]/60 px-3 py-2"
                    >
                      <span className="text-[var(--foreground)]">{s.desc}</span>
                      <kbd className="shrink-0 rounded border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                        {s.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
