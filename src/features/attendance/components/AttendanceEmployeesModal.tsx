import React, { useState } from "react";
import { Plus, X, Archive, RotateCcw, Save } from "lucide-react";
import type { AttendanceEmployee } from "../types/attendance";
import { WEEKDAY_OPTIONS } from "../utils/attendanceLogic";
import { useEscClose } from "@/shared/hooks/useEscClose";

const COLOR_PRESETS = ["#38bdf8", "#34d399", "#a78bfa", "#fbbf24", "#fb7185", "#22d3ee"];

interface AttendanceEmployeesModalProps {
  isOpen: boolean;
  employees: AttendanceEmployee[];
  onClose: () => void;
  onSaveEmployee: (emp: Partial<AttendanceEmployee> & { name: string }) => Promise<void>;
  onToggleActive: (id: string, active: boolean) => Promise<void>;
}

export const AttendanceEmployeesModal: React.FC<AttendanceEmployeesModalProps> = ({
  isOpen,
  employees,
  onClose,
  onSaveEmployee,
  onToggleActive,
}) => {
  useEscClose(isOpen, onClose);

  const [editing, setEditing] = useState<Partial<AttendanceEmployee> | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#a78bfa");
  const [freeAfternoonWeekday, setFreeAfternoonWeekday] = useState<number | null>(null);
  const [saturdayOffRefDate, setSaturdayOffRefDate] = useState("2026-11-07");
  const [standardDayHours, setStandardDayHours] = useState("8");
  const [standardOvertimeHours, setStandardOvertimeHours] = useState("0.5");
  const [isSaving, setIsSaving] = useState(false);

  if (!isOpen) return null;

  const startNew = () => {
    setEditing({});
    setName("");
    setColor(COLOR_PRESETS[employees.length % COLOR_PRESETS.length]);
    setFreeAfternoonWeekday(null);
    setSaturdayOffRefDate("2026-11-07");
    setStandardDayHours("8");
    setStandardOvertimeHours("0.5");
  };

  const startEdit = (emp: AttendanceEmployee) => {
    setEditing(emp);
    setName(emp.name);
    setColor(emp.color || "#38bdf8");
    setFreeAfternoonWeekday(emp.free_afternoon_weekday ?? null);
    setSaturdayOffRefDate(emp.saturday_off_ref_date || "2026-11-07");
    setStandardDayHours(String(emp.standard_day_hours ?? 8));
    setStandardOvertimeHours(String(emp.standard_overtime_hours ?? 0.5));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setIsSaving(true);
    try {
      await onSaveEmployee({
        id: editing?.id,
        name: name.trim(),
        color,
        free_afternoon_weekday: freeAfternoonWeekday,
        saturday_off_ref_date: saturdayOffRefDate || null,
        standard_day_hours: Number(standardDayHours) || 8,
        standard_overtime_hours: Number(standardOvertimeHours) || 0,
      });
      setEditing(null);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold">Dipendenti e Regole Turni</h2>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Configura pomeriggio libero fisso, sabato alternato (1 sì / 1 no) e straordinario automatico.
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

        <div className="p-5 overflow-y-auto space-y-4">
          {!editing && (
            <>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={startNew}
                  className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:opacity-90"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Aggiungi dipendente</span>
                </button>
              </div>

              <div className="space-y-2">
                {employees.map((emp) => {
                  const active = Boolean(emp.is_active);
                  const wdLabel =
                    WEEKDAY_OPTIONS.find((o) => o.value === emp.free_afternoon_weekday)?.label ?? "Nessuno";
                  return (
                    <div
                      key={emp.id}
                      className={`rounded-lg border border-[var(--border)] bg-[var(--background)]/60 p-3 flex items-center justify-between gap-3 ${
                        !active ? "opacity-55" : ""
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: emp.color }} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold flex items-center gap-2">
                            <span className="truncate">{emp.name}</span>
                            {!active && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--border)] text-[var(--muted-foreground)]">
                                Archiviato
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--muted-foreground)]">
                            Pom. libero: <strong className="text-[var(--foreground)]">{wdLabel}</strong> • Sab. riposo rif.:{" "}
                            <strong className="text-[var(--foreground)]">{emp.saturday_off_ref_date || "—"}</strong> •{" "}
                            {emp.standard_day_hours}h +{emp.standard_overtime_hours}h str.
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(emp)}
                          className="px-2.5 py-1 rounded border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--background)] text-[11px] font-medium cursor-pointer"
                        >
                          Modifica
                        </button>
                        <button
                          type="button"
                          onClick={() => void onToggleActive(emp.id, !active)}
                          className="p-1.5 rounded border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                          title={active ? "Archivia dipendente (lo storico resta salvato)" : "Riattiva dipendente"}
                        >
                          {active ? <Archive className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {editing && (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">Nome dipendente</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Es. Marco"
                    className="w-full h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">Colore identificativo</label>
                  <div className="flex items-center gap-2 h-8">
                    {COLOR_PRESETS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                          color === c ? "ring-2 ring-white scale-110" : "opacity-75 hover:opacity-100"
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                    Pomeriggio libero abituale
                  </label>
                  <select
                    value={freeAfternoonWeekday === null ? "" : String(freeAfternoonWeekday)}
                    onChange={(e) => setFreeAfternoonWeekday(e.target.value ? Number(e.target.value) : null)}
                    className="w-full h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                  >
                    {WEEKDAY_OPTIONS.map((o) => (
                      <option key={String(o.value)} value={o.value === null ? "" : String(o.value)}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                    Data di un sabato di riposo (alternanza)
                  </label>
                  <input
                    type="date"
                    value={saturdayOffRefDate}
                    onChange={(e) => setSaturdayOffRefDate(e.target.value)}
                    className="w-full h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">Ore giornaliere standard</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="16"
                    value={standardDayHours}
                    onChange={(e) => setStandardDayHours(e.target.value)}
                    className="w-full h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                    Straordinario auto (giorni interi)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="8"
                    value={standardOvertimeHours}
                    onChange={(e) => setStandardOvertimeHours(e.target.value)}
                    className="w-full h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--background)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-3 py-1.5 rounded border border-[var(--border)] bg-[var(--background)] text-xs font-medium cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-3 py-1.5 rounded bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSaving ? "Salvataggio…" : "Salva dipendente"}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
