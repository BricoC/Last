import React, { useEffect, useState } from "react";
import { ArrowLeftRight, RotateCcw, Save, X, Check } from "lucide-react";
import type {
  AttendanceEmployee,
  AttendanceEntryType,
  ResolvedDayStatus,
} from "../types/attendance";
import {
  formatDateItDot,
  formatEmailLine,
  getIsoWeekday,
  ITALIAN_WEEKDAYS_SHORT,
  parseEmailLine,
  SATURDAY_OFF_HOURS,
} from "../utils/attendanceLogic";
import { cn } from "@/shared/utils/cn";

interface AttendanceDayDrawerProps {
  dateStr: string;
  selectedDates?: string[];
  holidayName: string | null;
  employees: AttendanceEmployee[];
  resolvedByEmployee: Map<string, ResolvedDayStatus>;
  onClose: () => void;
  onSaveEntry: (payload: {
    employee_id: string;
    work_date: string;
    entry_type: AttendanceEntryType;
    hours: number | null;
    certificate_code?: string | null;
    note?: string | null;
  }) => Promise<void>;
  onClearEntry: (employeeId: string, workDate: string) => Promise<void>;
  onBulkSaveEntry?: (
    employeeId: string,
    dates: string[],
    payload: {
      entry_type: AttendanceEntryType;
      hours: number | null;
      certificate_code?: string | null;
      note?: string | null;
    }
  ) => Promise<void>;
  onBulkClearEntry?: (employeeId: string, dates: string[]) => Promise<void>;
  onRemoveSelectedDate?: (dateStr: string) => void;
  onSwapAfternoons: (empA: AttendanceEmployee, empB: AttendanceEmployee, dateStr: string) => Promise<void>;
  onInvertSaturdaySingle: (empA: AttendanceEmployee, empB: AttendanceEmployee, dateStr: string) => Promise<void>;
  onInvertSaturdayFromDate: (empA: AttendanceEmployee, empB: AttendanceEmployee, dateStr: string) => Promise<void>;
}

const WEEKDAY_LONG = ["", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];

interface EmployeeEditorState {
  mode: "auto" | AttendanceEntryType;
  hours: string;
  certificateCode: string;
  note: string;
  emailText: string;
  emailInvalid: boolean;
}

function computeDraftEmailText(
  dateStr: string,
  emp: AttendanceEmployee,
  draft: Pick<EmployeeEditorState, "mode" | "hours" | "certificateCode">,
  fallbackAutoLine: string | null
): string {
  if (draft.mode === "auto") return fallbackAutoLine ?? "";
  if (draft.mode === "pom_libero" || draft.mode === "sab_lavorato") return "";
  if (draft.mode === "pom_lavorato") {
    const ot = Number(emp.standard_overtime_hours ?? 0.5);
    return ot > 0 ? formatEmailLine(dateStr, ot, "straordinario") : "";
  }
  if (draft.mode === "sab_riposo") {
    return formatEmailLine(dateStr, SATURDAY_OFF_HOURS, "ferie");
  }
  const h = Number(String(draft.hours).replace(",", "."));
  if (!Number.isFinite(h) || (draft.mode === "straordinario" && h === 0)) return "";
  return formatEmailLine(dateStr, h, draft.mode, draft.mode === "malattia" ? draft.certificateCode : null);
}

function initEditorState(
  dateStr: string,
  status: ResolvedDayStatus,
  emp: AttendanceEmployee,
  isSaturday: boolean
): EmployeeEditorState {
  const entry = status.entry;
  if (!entry) {
    return {
      mode: "auto",
      hours: String(isSaturday ? SATURDAY_OFF_HOURS : emp.standard_overtime_hours ?? 0.5),
      certificateCode: "",
      note: "",
      emailText: status.emailLine ?? "",
      emailInvalid: false,
    };
  }
  const base = {
    mode: entry.entry_type,
    hours:
      entry.hours !== null && entry.hours !== undefined
        ? String(entry.hours)
        : String(isSaturday ? SATURDAY_OFF_HOURS : emp.standard_day_hours ?? 8),
    certificateCode: entry.certificate_code ?? "",
    note: entry.note ?? "",
  };
  return {
    ...base,
    emailText: computeDraftEmailText(dateStr, emp, base, status.emailLine),
    emailInvalid: false,
  };
}

export const AttendanceDayDrawer: React.FC<AttendanceDayDrawerProps> = ({
  dateStr,
  selectedDates,
  holidayName,
  employees,
  resolvedByEmployee,
  onClose,
  onSaveEntry,
  onClearEntry,
  onBulkSaveEntry,
  onBulkClearEntry,
  onRemoveSelectedDate,
  onSwapAfternoons,
  onInvertSaturdaySingle,
  onInvertSaturdayFromDate,
}) => {
  const isMultiSelect = Boolean(selectedDates && selectedDates.length > 1);
  const activeDates = isMultiSelect && selectedDates ? selectedDates : [dateStr];
  const weekday = getIsoWeekday(dateStr);
  const isSunday = weekday === 7;
  const isSaturday = weekday === 6;
  const dayLabel = isMultiSelect
    ? `${activeDates.length} giorni selezionati`
    : `${WEEKDAY_LONG[weekday]} ${formatDateItDot(dateStr)}`;

  const [drafts, setDrafts] = useState<Record<string, EmployeeEditorState>>({});
  const [savingEmpId, setSavingEmpId] = useState<string | null>(null);
  const [savedEmpId, setSavedEmpId] = useState<string | null>(null);
  const [isSwapping, setIsSwapping] = useState(false);

  useEffect(() => {
    const next: Record<string, EmployeeEditorState> = {};
    for (const emp of employees) {
      const status = resolvedByEmployee.get(emp.id);
      if (status) {
        next[emp.id] = initEditorState(dateStr, status, emp, isSaturday);
      }
    }
    setDrafts(next);
  }, [dateStr, employees, resolvedByEmployee, isSaturday]);

  const updateDraft = (emp: AttendanceEmployee, patch: Partial<EmployeeEditorState>) => {
    const status = resolvedByEmployee.get(emp.id);
    setDrafts((prev) => {
      const current = prev[emp.id] ?? {
        mode: "auto",
        hours: "0.5",
        certificateCode: "",
        note: "",
        emailText: "",
        emailInvalid: false,
      };
      const merged = { ...current, ...patch };
      if (!("emailText" in patch)) {
        merged.emailText = computeDraftEmailText(dateStr, emp, merged, status?.emailLine ?? null);
        merged.emailInvalid = false;
      }
      return { ...prev, [emp.id]: merged };
    });
  };

  const handleEmailTextChange = (emp: AttendanceEmployee, value: string) => {
    const parsed = parseEmailLine(value);
    setDrafts((prev) => {
      const current = prev[emp.id];
      if (!current) return prev;
      if (!value.trim()) {
        return {
          ...prev,
          [emp.id]: {
            ...current,
            emailText: value,
            emailInvalid: false,
            mode: isSaturday ? "sab_lavorato" : "straordinario",
            hours: isSaturday ? String(SATURDAY_OFF_HOURS) : "0",
          },
        };
      }
      if (!parsed) {
        return {
          ...prev,
          [emp.id]: { ...current, emailText: value, emailInvalid: true },
        };
      }
      return {
        ...prev,
        [emp.id]: {
          ...current,
          emailText: value,
          emailInvalid: false,
          mode: parsed.entryType,
          hours: String(parsed.hours),
          certificateCode: parsed.certificateCode ?? (parsed.entryType === "malattia" ? current.certificateCode : ""),
        },
      };
    });
  };

  const handleModeSelect = (emp: AttendanceEmployee, mode: "auto" | AttendanceEntryType) => {
    let defaultHours = drafts[emp.id]?.hours ?? "0.5";
    if (mode === "ferie") {
      defaultHours = isSaturday ? String(SATURDAY_OFF_HOURS) : String(emp.standard_day_hours ?? 8);
    } else if (mode === "permesso") {
      defaultHours = "0.5";
    } else if (mode === "malattia") {
      defaultHours = isSaturday ? String(SATURDAY_OFF_HOURS) : String(emp.standard_day_hours ?? 8);
    } else if (mode === "straordinario") {
      defaultHours = String(emp.standard_overtime_hours ?? 0.5);
    }
    updateDraft(emp, { mode, hours: defaultHours });
  };

  const handleSave = async (emp: AttendanceEmployee) => {
    const draft = drafts[emp.id];
    if (!draft) return;
    setSavingEmpId(emp.id);
    try {
      if (isMultiSelect && onBulkSaveEntry && onBulkClearEntry) {
        if (draft.mode === "auto") {
          await onBulkClearEntry(emp.id, activeDates);
        } else {
          const needsHours = ["ferie", "permesso", "malattia", "straordinario"].includes(draft.mode);
          const parsedHours = Number(String(draft.hours).replace(",", "."));
          await onBulkSaveEntry(emp.id, activeDates, {
            entry_type: draft.mode,
            hours: needsHours && Number.isFinite(parsedHours) ? parsedHours : null,
            certificate_code: draft.mode === "malattia" ? draft.certificateCode : null,
            note: draft.note,
          });
        }
      } else if (draft.mode === "auto") {
        await onClearEntry(emp.id, dateStr);
      } else {
        const needsHours = ["ferie", "permesso", "malattia", "straordinario"].includes(draft.mode);
        const parsedHours = Number(String(draft.hours).replace(",", "."));
        await onSaveEntry({
          employee_id: emp.id,
          work_date: dateStr,
          entry_type: draft.mode,
          hours: needsHours && Number.isFinite(parsedHours) ? parsedHours : null,
          certificate_code: draft.mode === "malattia" ? draft.certificateCode : null,
          note: draft.note,
        });
      }
      setSavedEmpId(emp.id);
      window.setTimeout(() => {
        setSavedEmpId((curr) => (curr === emp.id ? null : curr));
      }, 1500);
    } finally {
      setSavingEmpId(null);
    }
  };

  const handleQuickFerie = async (emp: AttendanceEmployee, hours: number) => {
    setSavingEmpId(emp.id);
    try {
      const note = drafts[emp.id]?.note ?? "";
      if (isMultiSelect && onBulkSaveEntry) {
        await onBulkSaveEntry(emp.id, activeDates, {
          entry_type: "ferie",
          hours,
          certificate_code: null,
          note,
        });
      } else {
        await onSaveEntry({
          employee_id: emp.id,
          work_date: dateStr,
          entry_type: "ferie",
          hours,
          certificate_code: null,
          note,
        });
      }
      setSavedEmpId(emp.id);
      window.setTimeout(() => {
        setSavedEmpId((curr) => (curr === emp.id ? null : curr));
      }, 1500);
    } finally {
      setSavingEmpId(null);
    }
  };

  const canSwapTwo = !isMultiSelect && employees.length >= 2 && !isSunday && !holidayName;
  const empA = employees[0];
  const empB = employees[1];
  const hasFreeAfternoonOnDay =
    canSwapTwo &&
    !isSaturday &&
    (empA.free_afternoon_weekday === weekday ||
      empB.free_afternoon_weekday === weekday ||
      resolvedByEmployee.get(empA.id)?.kind === "free_afternoon" ||
      resolvedByEmployee.get(empB.id)?.kind === "free_afternoon");

  const handleSwapAfternoonClick = async () => {
    if (!empA || !empB) return;
    setIsSwapping(true);
    try {
      await onSwapAfternoons(empA, empB, dateStr);
    } finally {
      setIsSwapping(false);
    }
  };

  const handleInvertSatSingle = async () => {
    if (!empA || !empB) return;
    setIsSwapping(true);
    try {
      await onInvertSaturdaySingle(empA, empB, dateStr);
    } finally {
      setIsSwapping(false);
    }
  };

  const handleInvertSatFuture = async () => {
    if (!empA || !empB) return;
    setIsSwapping(true);
    try {
      await onInvertSaturdayFromDate(empA, empB, dateStr);
    } finally {
      setIsSwapping(false);
    }
  };

  return (
    <aside className="w-[410px] shrink-0 border-l border-[var(--border)] bg-[var(--card)] flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wider font-semibold text-[var(--muted-foreground)]">
            {isMultiSelect
              ? "Modifica multipla (esclusi dom. e festivi)"
              : `${ITALIAN_WEEKDAYS_SHORT[weekday - 1]} • Dettaglio giorno`}
          </div>
          <h3 className="text-sm font-bold text-[var(--foreground)] truncate">{dayLabel}</h3>
          {!isMultiSelect && holidayName && (
            <span className="inline-block mt-1 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
              Festività: {holidayName}
            </span>
          )}
          {isMultiSelect && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {activeDates.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onRemoveSelectedDate?.(d)}
                  title={`Rimuovi ${formatDateItDot(d)} dalla selezione`}
                  className="px-1.5 py-0.5 rounded bg-[var(--primary)]/15 border border-[var(--primary)]/35 hover:bg-rose-500/20 hover:border-rose-500/45 hover:text-rose-200 text-[10px] font-mono text-[var(--foreground)] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <span>{formatDateItDot(d).slice(0, 5)}</span>
                  <X className="w-2.5 h-2.5 opacity-60" />
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] cursor-pointer"
          title="Chiudi pannello"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {(isSunday || holidayName) && (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--background)]/60 p-3 text-xs text-[var(--muted-foreground)]">
            {isSunday
              ? "Domenica: negozio chiuso. Nessuna voce generata nell'email."
              : `Giorno festivo (${holidayName}). Nessuna voce generata automaticamente nell'email.`}
          </div>
        )}

        {/* Quick Swap Controls */}
        {hasFreeAfternoonOnDay && (
          <button
            type="button"
            disabled={isSwapping}
            onClick={() => void handleSwapAfternoonClick()}
            className="w-full px-3 py-2 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Scambia pomeriggio ({empA.name} ⇄ {empB.name})</span>
          </button>
        )}

        {canSwapTwo && isSaturday && (
          <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-2.5 space-y-1.5">
            <div className="text-[11px] font-semibold text-purple-200 flex items-center gap-1.5">
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Inversione sabato ({empA.name} ⇄ {empB.name})
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={isSwapping}
                onClick={() => void handleInvertSatSingle()}
                className="px-2 py-1.5 rounded border border-purple-400/35 bg-[var(--background)]/60 hover:bg-purple-500/20 text-[11px] font-medium text-[var(--foreground)] cursor-pointer disabled:opacity-50"
              >
                Solo questo sabato
              </button>
              <button
                type="button"
                disabled={isSwapping}
                onClick={() => void handleInvertSatFuture()}
                className="px-2 py-1.5 rounded border border-purple-400/35 bg-[var(--background)]/60 hover:bg-purple-500/20 text-[11px] font-medium text-[var(--foreground)] cursor-pointer disabled:opacity-50"
                title="Inverte la data di riferimento dei sabati alternati"
              >
                Inverti rotazione
              </button>
            </div>
          </div>
        )}

        {/* Employee Cards */}
        {(isMultiSelect || (!isSunday && !holidayName)) &&
          employees.map((emp) => {
            const status = resolvedByEmployee.get(emp.id);
            const draft = drafts[emp.id];
            if (!status || !draft) return null;

            const modeOptions: Array<{ value: "auto" | AttendanceEntryType; label: string }> = isMultiSelect
              ? [
                  { value: "auto", label: "Auto" },
                  { value: "ferie", label: "Ferie" },
                  { value: "permesso", label: "Permesso" },
                  { value: "malattia", label: "Malattia" },
                  { value: "straordinario", label: "Straord." },
                  { value: "pom_libero", label: "Pom. lib." },
                  { value: "pom_lavorato", label: "Giorno int." },
                ]
              : isSaturday
              ? [
                  { value: "auto", label: "Auto" },
                  { value: "sab_riposo", label: "Riposo 4h" },
                  { value: "sab_lavorato", label: "Lavorato" },
                  { value: "ferie", label: "Ferie" },
                  { value: "permesso", label: "Permesso" },
                  { value: "malattia", label: "Malattia" },
                ]
              : [
                  { value: "auto", label: "Auto" },
                  { value: "pom_libero", label: "Pom. lib." },
                  { value: "pom_lavorato", label: "Giorno int." },
                  { value: "straordinario", label: "Straord." },
                  { value: "ferie", label: "Ferie" },
                  { value: "permesso", label: "Permesso" },
                  { value: "malattia", label: "Malattia" },
                ];

            const showHoursInput = ["ferie", "permesso", "malattia", "straordinario"].includes(draft.mode);
            const isSaving = savingEmpId === emp.id;
            const isSaved = savedEmpId === emp.id;

            return (
              <div
                key={emp.id}
                className="rounded-lg border border-[var(--border)] bg-[var(--background)]/55 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: emp.color }}
                    />
                    <span className="text-xs font-bold text-[var(--foreground)] truncate">{emp.name}</span>
                  </div>
                  <span
                    className={cn(
                      "text-[10px] font-semibold px-1.5 py-0.5 rounded border",
                      status.isOverride
                        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                        : "bg-[var(--card)] text-[var(--muted-foreground)] border-[var(--border)]"
                    )}
                  >
                    {status.isOverride ? "Eccezione" : "Automatico"}
                  </span>
                </div>

                {/* Editable email line */}
                <div className="space-y-1">
                  <div
                    className={cn(
                      "rounded bg-[var(--card)] border px-2 py-1 text-[11px] font-mono flex items-center gap-1.5 transition-colors",
                      draft.emailInvalid
                        ? "border-amber-500/60"
                        : "border-[var(--border)] focus-within:border-[var(--primary)]"
                    )}
                  >
                    <span className="text-[var(--muted-foreground)] shrink-0">Email:</span>
                    <input
                      type="text"
                      value={draft.emailText}
                      placeholder="(nessuna riga — scrivi es. 1 hr. straordinario)"
                      onChange={(e) => handleEmailTextChange(emp, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !draft.emailInvalid) {
                          e.preventDefault();
                          void handleSave(emp);
                        }
                      }}
                      className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/50 focus:outline-none"
                      title="Modifica direttamente la riga (es. '1 hr. straordinario', '4 hr. ferie', '2 hr. permesso') e premi Invio"
                    />
                  </div>
                  {draft.emailInvalid && (
                    <div className="text-[10px] text-amber-300 px-1">
                      Formato non riconosciuto. Usa es: <span className="font-mono">1 hr. straordinario</span>,{" "}
                      <span className="font-mono">4 hr. ferie</span>, <span className="font-mono">2 hr. permesso</span>
                    </div>
                  )}
                </div>

                {/* Mode selector pills */}
                <div className="flex flex-wrap gap-1">
                  {modeOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleModeSelect(emp, opt.value)}
                      className={cn(
                        "px-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer",
                        draft.mode === opt.value
                          ? "bg-[var(--primary)]/20 border-[var(--primary)] text-[var(--foreground)] font-semibold"
                          : "bg-[var(--card)] border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Hours input */}
                {showHoursInput && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-[var(--muted-foreground)] w-14 shrink-0">Ore:</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max="24"
                        value={draft.hours}
                        onChange={(e) => updateDraft(emp, { hours: e.target.value })}
                        className="flex-1 h-7 px-2 rounded border border-[var(--border)] bg-[var(--card)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                    {(draft.mode === "ferie" || draft.mode === "permesso") && (
                      <div className="flex items-center gap-1.5 pl-16">
                        {[4, 8].map((preset) => {
                          const isSelected = Number(String(draft.hours).replace(",", ".")) === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => updateDraft(emp, { hours: String(preset) })}
                              className={cn(
                                "flex-1 h-6 rounded border text-[11px] font-semibold transition-colors cursor-pointer",
                                isSelected
                                  ? draft.mode === "ferie"
                                    ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                                    : "bg-sky-500/20 border-sky-500/50 text-sky-300"
                                  : "bg-[var(--card)] border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                              )}
                            >
                              {preset} ore
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Optional INPS certificate */}
                {draft.mode === "malattia" && (
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-[var(--muted-foreground)] w-14 shrink-0">INPS:</label>
                    <input
                      type="text"
                      placeholder="Codice certificato (opzionale)"
                      value={draft.certificateCode}
                      onChange={(e) => updateDraft(emp, { certificateCode: e.target.value })}
                      className="flex-1 h-7 px-2 rounded border border-[var(--border)] bg-[var(--card)] text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                )}

                {/* Note */}
                <div>
                  <input
                    type="text"
                    placeholder="Nota breve (opzionale)"
                    value={draft.note}
                    onChange={(e) => updateDraft(emp, { note: e.target.value })}
                    className="w-full h-7 px-2 rounded border border-[var(--border)] bg-[var(--card)] text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none focus:border-[var(--primary)]"
                  />
                </div>

                {/* Tasti rapidi sempre visibili: Ferie 4 hr / Ferie 8 hr */}
                <div className="grid grid-cols-2 gap-1.5">
                  {[4, 8].map((h) => {
                    const isActiveFerie =
                      draft.mode === "ferie" && Number(String(draft.hours).replace(",", ".")) === h;
                    return (
                      <button
                        key={h}
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleQuickFerie(emp, h)}
                        className={cn(
                          "h-7 rounded border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50",
                          isActiveFerie
                            ? "bg-emerald-500/25 border-emerald-500/60 text-emerald-200"
                            : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20"
                        )}
                        title={
                          isMultiSelect
                            ? `Imposta subito ${h} hr ferie sui ${activeDates.length} giorni selezionati`
                            : `Imposta e salva subito ${h} hr ferie`
                        }
                      >
                        Ferie {h} hr
                      </button>
                    );
                  })}
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleSave(emp)}
                    className="flex-1 h-7 rounded bg-[var(--primary)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                    <span>
                      {isSaved
                        ? "Salvato"
                        : isSaving
                        ? "Salvataggio…"
                        : isMultiSelect
                        ? `Applica a ${activeDates.length} giorni`
                        : "Salva"}
                    </span>
                  </button>
                  {(isMultiSelect || status.isOverride) && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() =>
                        void (isMultiSelect && onBulkClearEntry
                          ? onBulkClearEntry(emp.id, activeDates)
                          : onClearEntry(emp.id, dateStr))
                      }
                      className="h-7 px-2 rounded border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title={isMultiSelect ? "Ripristina regola automatica sui giorni selezionati" : "Ripristina regola automatica"}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Auto</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
      </div>
    </aside>
  );
};
