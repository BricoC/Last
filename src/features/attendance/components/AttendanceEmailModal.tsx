import React, { useEffect, useMemo, useState } from "react";
import { Check, Copy, Mail, X, CheckCircle2, Settings } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isTauri } from "@tauri-apps/api/core";
import { useEscClose } from "@/shared/hooks/useEscClose";
import { useWindowStore } from "@/shared/stores/useWindowStore";
import { cn } from "@/shared/utils/cn";
import type { AttendanceEmployee, AttendanceEntry } from "../types/attendance";
import { buildAccountantEmail } from "../utils/attendanceLogic";

interface AttendanceEmailModalProps {
  isOpen: boolean;
  monthLabel: string;
  year: number;
  monthIndex: number;
  maxDate: string;
  employees: AttendanceEmployee[];
  entriesByEmpDate: Map<string, AttendanceEntry>;
  defaultTo: string;
  defaultCc: string;
  cutoffInfo?: string;
  isMonthSent: boolean;
  onClose: () => void;
  onMarkSent: (to: string, snapshot: string) => Promise<void>;
}

export const AttendanceEmailModal: React.FC<AttendanceEmailModalProps> = ({
  isOpen,
  monthLabel,
  year,
  monthIndex,
  maxDate,
  employees,
  entriesByEmpDate,
  defaultTo,
  defaultCc,
  cutoffInfo,
  isMonthSent,
  onClose,
  onMarkSent,
}) => {
  useEscClose(isOpen, onClose);
  const openWindow = useWindowStore((s) => s.openWindow);

  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [copied, setCopied] = useState(false);
  const [isMarking, setIsMarking] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedEmpIds(employees.map((e) => e.id));
      setCopied(false);
    }
  }, [isOpen, employees]);

  const selectedEmployees = useMemo(
    () => employees.filter((e) => selectedEmpIds.includes(e.id)),
    [employees, selectedEmpIds]
  );

  const generatedEmail = useMemo(
    () => buildAccountantEmail(selectedEmployees, year, monthIndex, entriesByEmpDate, maxDate),
    [selectedEmployees, year, monthIndex, entriesByEmpDate, maxDate]
  );

  useEffect(() => {
    if (isOpen) {
      setSubject(generatedEmail.subject);
      setBody(selectedEmployees.length > 0 ? generatedEmail.body : "");
    }
  }, [isOpen, generatedEmail, selectedEmployees.length]);

  const toggleEmployee = (empId: string) => {
    setSelectedEmpIds((prev) =>
      prev.includes(empId) ? prev.filter((id) => id !== empId) : [...prev, empId]
    );
  };

  const selectAllEmployees = () => {
    setSelectedEmpIds(employees.map((e) => e.id));
  };

  if (!isOpen) return null;

  const handleOpenSettings = () => {
    openWindow({
      id: "settings",
      title: "Impostazioni",
      componentId: "settings",
      closable: true,
    });
    onClose();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback
    }
  };

  const handleOpenMailClient = async () => {
    const params = new URLSearchParams();
    if (defaultCc.trim()) params.set("cc", defaultCc.trim());
    params.set("subject", subject);
    params.set("body", body);
    const mailto = `mailto:${encodeURIComponent(defaultTo.trim())}?${params.toString().replace(/\+/g, "%20")}`;
    if (isTauri()) {
      await openUrl(mailto).catch(() => window.open(mailto, "_blank"));
    } else {
      window.open(mailto, "_blank");
    }
  };

  const handleMarkSent = async () => {
    setIsMarking(true);
    try {
      await onMarkSent(defaultTo.trim(), body);
    } finally {
      setIsMarking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">Email Commercialista — {monthLabel}</h2>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Testo pronto giorno per giorno nel formato standard BricoClass.
              {cutoffInfo ? ` ${cutoffInfo}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto flex-1">
          <div className="grid grid-cols-[64px_1fr] items-center gap-2">
            <label className="text-xs text-[var(--muted-foreground)] font-medium">A:</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                placeholder="Nessuna email configurata in Impostazioni → Email"
                value={defaultTo}
                className="flex-1 h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)]/70 text-xs font-mono text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleOpenSettings}
                className="h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--card)] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Modifica in Impostazioni → Email (Ufficio Paghe / Presenze)"
              >
                <Settings className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                <span>Settings</span>
              </button>
            </div>
          </div>

          {defaultCc.trim() && (
            <div className="grid grid-cols-[64px_1fr] items-center gap-2">
              <label className="text-xs text-[var(--muted-foreground)] font-medium">CC:</label>
              <input
                type="text"
                readOnly
                value={defaultCc}
                className="h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)]/70 text-xs font-mono text-[var(--foreground)] focus:outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-[64px_1fr] items-center gap-2">
            <label className="text-xs text-[var(--muted-foreground)] font-medium">Oggetto:</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div className="grid grid-cols-[64px_1fr] items-center gap-2">
            <label className="text-xs text-[var(--muted-foreground)] font-medium">Includi:</label>
            <div className="flex flex-wrap items-center gap-1.5">
              {employees.map((emp) => {
                const isIncluded = selectedEmpIds.includes(emp.id);
                return (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => toggleEmployee(emp.id)}
                    className={cn(
                      "h-7 px-2.5 rounded-full text-xs font-medium border flex items-center gap-1.5 transition-all cursor-pointer",
                      isIncluded
                        ? "bg-[var(--primary)]/18 border-[var(--primary)] text-[var(--foreground)] font-semibold"
                        : "bg-[var(--background)] border-[var(--border)] text-[var(--muted-foreground)] opacity-55 hover:opacity-90"
                    )}
                    title={isIncluded ? `Escludi ${emp.name} dall'email` : `Includi ${emp.name} nell'email`}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: emp.color }} />
                    <span>{emp.name}</span>
                  </button>
                );
              })}
              {employees.length > 1 && selectedEmpIds.length < employees.length && (
                <button
                  type="button"
                  onClick={selectAllEmployees}
                  className="h-7 px-2 rounded-full text-[11px] font-medium border border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] cursor-pointer"
                >
                  Tutti
                </button>
              )}
            </div>
          </div>

          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Seleziona almeno un dipendente per generare il riepilogo email."
            rows={18}
            className="w-full p-3 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-mono leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none focus:border-[var(--primary)] resize-y"
          />
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--background)]/40 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={isMarking}
            onClick={() => void handleMarkSent()}
            className="px-3 py-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{isMonthSent ? "Aggiorna archivio inviato" : "Segna mese come inviato"}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="px-3 py-1.5 rounded-md bg-[var(--primary)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? "Copiato!" : "Copia testo"}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenMailClient()}
              className="px-3 py-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--background)] text-[var(--foreground)] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Apri in Email</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
