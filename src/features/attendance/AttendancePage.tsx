import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Loader2,
  Mail,
  Users,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { cn } from "@/shared/utils/cn";
import { useUserStore } from "@/shared/stores/useUserStore";
import { attendanceRepository } from "./services/attendanceRepository";
import { attendanceSyncService } from "./services/attendanceSyncService";
import { getEmailSettings } from "@/features/settings/emailSettingsRepository";
import type {
  AttendanceEmployee,
  AttendanceEntry,
  AttendanceEntryType,
  AttendanceMonthState,
  ResolvedDayStatus,
} from "./types/attendance";
import {
  buildMonthGrid,
  computeEmployeeMonthTotals,
  formatHours,
  getIsoWeekday,
  getItalianHolidays,
  isDefaultSaturdayOff,
  ITALIAN_MONTHS,
  ITALIAN_WEEKDAYS_SHORT,
  resolveEmployeeDay,
  toIsoDate,
  toMonthKey,
} from "./utils/attendanceLogic";
import { AttendanceDayDrawer } from "./components/AttendanceDayDrawer";
import { AttendanceEmployeesModal } from "./components/AttendanceEmployeesModal";
import { AttendanceEmailModal } from "./components/AttendanceEmailModal";

function getBadgeClasses(status: ResolvedDayStatus): string {
  switch (status.kind) {
    case "malattia":
      return "bg-rose-500/18 text-rose-300 border-rose-500/35";
    case "permesso":
      return "bg-sky-500/18 text-sky-300 border-sky-500/35";
    case "ferie":
      return "bg-emerald-500/18 text-emerald-300 border-emerald-500/35";
    case "saturday_off":
      return "bg-purple-500/16 text-purple-300 border-purple-500/30";
    case "saturday_work":
      return "bg-slate-500/15 text-slate-300 border-slate-500/30";
    case "free_afternoon":
      return "bg-amber-500/16 text-amber-300 border-amber-500/30";
    case "straordinario":
      return "bg-cyan-500/18 text-cyan-200 border-cyan-500/35";
    default:
      return "bg-[var(--background)]/75 text-[var(--muted-foreground)] border-[var(--border)]/70";
  }
}

export const AttendancePage: React.FC = () => {
  const currentUser = useUserStore((s) => s.currentUser);
  const operatorName = currentUser?.name || "Operatore";

  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => toIsoDate(today), [today]);

  const [year, setYear] = useState(today.getFullYear());
  const [monthIndex, setMonthIndex] = useState(today.getMonth());
  const [selectedDates, setSelectedDates] = useState<string[]>([todayIso]);
  const isDraggingRef = useRef(false);
  const dragStartDateRef = useRef<string | null>(null);
  const lastAnchorDateRef = useRef<string | null>(todayIso);
  const didDragMoveRef = useRef(false);

  const selectedDate = selectedDates[0] ?? null;
  const selectedDateSet = useMemo(() => new Set(selectedDates), [selectedDates]);

  const setSelectedDate = useCallback((d: string | null) => {
    setSelectedDates(d ? [d] : []);
  }, []);

  useEffect(() => {
    const handleGlobalMouseUp = () => {
      isDraggingRef.current = false;
      dragStartDateRef.current = null;
    };
    window.addEventListener("mouseup", handleGlobalMouseUp);
    return () => window.removeEventListener("mouseup", handleGlobalMouseUp);
  }, []);

  const [allEmployees, setAllEmployees] = useState<AttendanceEmployee[]>([]);
  const [visibleEmployeeIds, setVisibleEmployeeIds] = useState<Set<string> | null>(null);
  const [entries, setEntries] = useState<AttendanceEntry[]>([]);
  const [monthState, setMonthState] = useState<AttendanceMonthState | null>(null);
  const [accountantEmail, setAccountantEmail] = useState("");
  const [accountantCc, setAccountantCc] = useState("");

  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [isEmployeesModalOpen, setIsEmployeesModalOpen] = useState(false);
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);

  const monthKey = useMemo(() => toMonthKey(year, monthIndex), [year, monthIndex]);
  const monthLabel = `${ITALIAN_MONTHS[monthIndex]} ${year}`;
  const gridCells = useMemo(() => buildMonthGrid(year, monthIndex), [year, monthIndex]);

  const activeEmployees = useMemo(
    () => allEmployees.filter((e) => Boolean(e.is_active)),
    [allEmployees]
  );

  const displayedEmployees = useMemo(() => {
    if (!visibleEmployeeIds) return activeEmployees;
    return activeEmployees.filter((e) => visibleEmployeeIds.has(e.id));
  }, [activeEmployees, visibleEmployeeIds]);

  const entriesByEmpDate = useMemo(() => {
    const map = new Map<string, AttendanceEntry>();
    for (const e of entries) {
      map.set(`${e.employee_id}__${e.work_date}`, e);
    }
    return map;
  }, [entries]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const rangeStart = gridCells[0]?.date ?? `${monthKey}-01`;
      const rangeEnd = gridCells[gridCells.length - 1]?.date ?? `${monthKey}-31`;
      const [emps, monthEntries, mState, emailSettings] = await Promise.all([
        attendanceRepository.listEmployees(true),
        attendanceRepository.listEntriesForRange(rangeStart, rangeEnd),
        attendanceRepository.getMonthState(monthKey),
        getEmailSettings(),
      ]);
      setAllEmployees(emps);
      setEntries(monthEntries);
      setMonthState(mState);
      setAccountantEmail(emailSettings.payroll_to || "");
      setAccountantCc(emailSettings.payroll_cc || "");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  }, [gridCells, monthKey]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const showNotice = useCallback((msg: string) => {
    setSyncNotice(msg);
    window.setTimeout(() => {
      setSyncNotice((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  const handleSyncCloud = useCallback(async () => {
    setIsSyncing(true);
    try {
      const res = await attendanceSyncService.sync();
      if (res.success) {
        showNotice(`Sincronizzato (${res.pushed} inviati, ${res.pulled} ricevuti)`);
        await loadData();
      } else {
        showNotice(res.error || "Sync non riuscito");
      }
    } finally {
      setIsSyncing(false);
    }
  }, [loadData, showNotice]);

  const goPrevMonth = () => {
    if (monthIndex === 0) {
      setYear((y) => y - 1);
      setMonthIndex(11);
    } else {
      setMonthIndex((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (monthIndex === 11) {
      setYear((y) => y + 1);
      setMonthIndex(0);
    } else {
      setMonthIndex((m) => m + 1);
    }
  };

  const goToday = () => {
    setYear(today.getFullYear());
    setMonthIndex(today.getMonth());
    setSelectedDate(todayIso);
  };

  const toggleEmployeeFilter = (empId: string) => {
    setVisibleEmployeeIds((prev) => {
      if (!prev) {
        const next = new Set<string>([empId]);
        return next;
      }
      const next = new Set(prev);
      if (next.has(empId)) {
        next.delete(empId);
        return next.size === 0 ? null : next;
      }
      next.add(empId);
      if (next.size === activeEmployees.length) return null;
      return next;
    });
  };

  const handleSaveEntry = async (payload: {
    employee_id: string;
    work_date: string;
    entry_type: AttendanceEntryType;
    hours: number | null;
    certificate_code?: string | null;
    note?: string | null;
  }) => {
    await attendanceRepository.upsertEntry(payload, operatorName);
    await loadData();
  };

  const handleClearEntry = async (employeeId: string, workDate: string) => {
    await attendanceRepository.clearEntry(employeeId, workDate, operatorName);
    await loadData();
  };

  const handleBulkSaveEntry = async (
    employeeId: string,
    dates: string[],
    payload: {
      entry_type: AttendanceEntryType;
      hours: number | null;
      certificate_code?: string | null;
      note?: string | null;
    }
  ) => {
    let applied = 0;
    for (const d of dates) {
      const wd = getIsoWeekday(d);
      const isHoliday = getItalianHolidays(Number(d.slice(0, 4))).has(d);
      if (wd === 7 || isHoliday) continue;
      await attendanceRepository.upsertEntry(
        { employee_id: employeeId, work_date: d, ...payload },
        operatorName
      );
      applied += 1;
    }
    showNotice(`Applicato a ${applied} ${applied === 1 ? "giorno" : "giorni"}`);
    await loadData();
  };

  const handleBulkClearEntry = async (employeeId: string, dates: string[]) => {
    for (const d of dates) {
      await attendanceRepository.clearEntry(employeeId, d, operatorName);
    }
    showNotice(`Ripristinata regola automatica su ${dates.length} giorni`);
    await loadData();
  };

  const handleSwapAfternoons = async (
    empA: AttendanceEmployee,
    empB: AttendanceEmployee,
    dateStr: string
  ) => {
    const holidays = getItalianHolidays(Number(dateStr.slice(0, 4)));
    const holidayName = holidays.get(dateStr) ?? null;
    const statusA = resolveEmployeeDay(
      empA,
      dateStr,
      entriesByEmpDate.get(`${empA.id}__${dateStr}`) ?? null,
      holidayName
    );
    const statusB = resolveEmployeeDay(
      empB,
      dateStr,
      entriesByEmpDate.get(`${empB.id}__${dateStr}`) ?? null,
      holidayName
    );

    const aIsFree = statusA.kind === "free_afternoon";
    const bIsFree = statusB.kind === "free_afternoon";
    const nextAFree = aIsFree && !bIsFree ? false : bIsFree && !aIsFree ? true : true;
    const nextBFree = aIsFree && !bIsFree ? true : bIsFree && !aIsFree ? false : false;
    const defaultAFree = statusA.isDefaultFreeAfternoon;
    const defaultBFree = statusB.isDefaultFreeAfternoon;

    if (nextAFree === defaultAFree) {
      await attendanceRepository.clearEntry(empA.id, dateStr, operatorName);
    } else {
      await attendanceRepository.upsertEntry(
        {
          employee_id: empA.id,
          work_date: dateStr,
          entry_type: nextAFree ? "pom_libero" : "pom_lavorato",
          hours: nextAFree ? null : empA.standard_overtime_hours,
          note: `Scambio pomeriggio con ${empB.name}`,
        },
        operatorName
      );
    }

    if (nextBFree === defaultBFree) {
      await attendanceRepository.clearEntry(empB.id, dateStr, operatorName);
    } else {
      await attendanceRepository.upsertEntry(
        {
          employee_id: empB.id,
          work_date: dateStr,
          entry_type: nextBFree ? "pom_libero" : "pom_lavorato",
          hours: nextBFree ? null : empB.standard_overtime_hours,
          note: `Scambio pomeriggio con ${empA.name}`,
        },
        operatorName
      );
    }

    const restoredNormal = nextAFree === defaultAFree && nextBFree === defaultBFree;
    showNotice(
      restoredNormal
        ? `Pomeriggio ${dateStr} ripristinato al turno normale`
        : `Pomeriggio scambiato (${empA.name} ⇄ ${empB.name})`
    );
    await loadData();
  };

  const handleInvertSaturdaySingle = async (
    empA: AttendanceEmployee,
    empB: AttendanceEmployee,
    dateStr: string
  ) => {
    const statusA = resolveEmployeeDay(
      empA,
      dateStr,
      entriesByEmpDate.get(`${empA.id}__${dateStr}`) ?? null,
      null
    );
    const statusB = resolveEmployeeDay(
      empB,
      dateStr,
      entriesByEmpDate.get(`${empB.id}__${dateStr}`) ?? null,
      null
    );

    const aOff = statusA.kind === "saturday_off";
    const bOff = statusB.kind === "saturday_off";
    const nextAOff = !aOff;
    const nextBOff = !bOff;
    const defaultAOff = isDefaultSaturdayOff(dateStr, empA.saturday_off_ref_date);
    const defaultBOff = isDefaultSaturdayOff(dateStr, empB.saturday_off_ref_date);

    if (nextAOff === defaultAOff) {
      await attendanceRepository.clearEntry(empA.id, dateStr, operatorName);
    } else {
      await attendanceRepository.upsertEntry(
        {
          employee_id: empA.id,
          work_date: dateStr,
          entry_type: nextAOff ? "sab_riposo" : "sab_lavorato",
          hours: nextAOff ? 4 : null,
          note: `Inversione sabato con ${empB.name}`,
        },
        operatorName
      );
    }

    if (nextBOff === defaultBOff) {
      await attendanceRepository.clearEntry(empB.id, dateStr, operatorName);
    } else {
      await attendanceRepository.upsertEntry(
        {
          employee_id: empB.id,
          work_date: dateStr,
          entry_type: nextBOff ? "sab_riposo" : "sab_lavorato",
          hours: nextBOff ? 4 : null,
          note: `Inversione sabato con ${empA.name}`,
        },
        operatorName
      );
    }

    const restoredNormal = nextAOff === defaultAOff && nextBOff === defaultBOff;
    showNotice(
      restoredNormal
        ? `Sabato ${dateStr} ripristinato al turno normale`
        : `Sabato invertito solo per il ${dateStr}`
    );
    await loadData();
  };

  const handleInvertSaturdayFromDate = async (
    empA: AttendanceEmployee,
    empB: AttendanceEmployee,
    dateStr: string
  ) => {
    // Scambia le date di riferimento per invertire la rotazione 1 sì / 1 no
    const refA = empA.saturday_off_ref_date;
    const refB = empB.saturday_off_ref_date;
    if (!refA || !refB) {
      await handleInvertSaturdaySingle(empA, empB, dateStr);
      return;
    }
    await attendanceRepository.saveEmployee({ ...empA, saturday_off_ref_date: refB }, operatorName);
    await attendanceRepository.saveEmployee({ ...empB, saturday_off_ref_date: refA }, operatorName);
    showNotice(`Rotazione sabati invertita (${empA.name} ⇄ ${empB.name})`);
    await loadData();
  };

  const handleSaveEmployee = async (emp: Partial<AttendanceEmployee> & { name: string }) => {
    await attendanceRepository.saveEmployee(emp, operatorName);
    await loadData();
  };

  const handleToggleEmployeeActive = async (id: string, active: boolean) => {
    await attendanceRepository.setEmployeeActive(id, active, operatorName);
    await loadData();
  };

  const handleMarkSent = async (to: string, snapshot: string) => {
    const updated = await attendanceRepository.markMonthSent(monthKey, to, snapshot, operatorName);
    setMonthState(updated);
    showNotice(`Mese ${monthLabel} archiviato come Inviato`);
  };

  const handleReopenDraft = async () => {
    const updated = await attendanceRepository.reopenMonthDraft(monthKey, operatorName);
    setMonthState(updated);
  };

  const isEmailTruncatedToToday = monthKey === toMonthKey(today.getFullYear(), today.getMonth());
  const isEmailFutureMonth = monthKey > toMonthKey(today.getFullYear(), today.getMonth());

  const monthTotals = useMemo(
    () =>
      activeEmployees.map((emp) =>
        computeEmployeeMonthTotals(emp, year, monthIndex, entriesByEmpDate)
      ),
    [activeEmployees, year, monthIndex, entriesByEmpDate]
  );

  const selectedCell = useMemo(
    () => (selectedDate ? gridCells.find((c) => c.date === selectedDate) ?? null : null),
    [selectedDate, gridCells]
  );

  const selectedHolidayName = useMemo(() => {
    if (!selectedDate) return null;
    if (selectedCell) return selectedCell.holidayName;
    return getItalianHolidays(Number(selectedDate.slice(0, 4))).get(selectedDate) ?? null;
  }, [selectedDate, selectedCell]);

  const resolvedForSelectedDate = useMemo(() => {
    const map = new Map<string, ResolvedDayStatus>();
    if (!selectedDate) return map;
    for (const emp of activeEmployees) {
      const entry = entriesByEmpDate.get(`${emp.id}__${selectedDate}`) ?? null;
      map.set(emp.id, resolveEmployeeDay(emp, selectedDate, entry, selectedHolidayName));
    }
    return map;
  }, [selectedDate, activeEmployees, entriesByEmpDate, selectedHolidayName]);

  const isMonthSent = monthState?.status === "inviato";

  return (
    <div className="flex flex-col h-full w-full bg-[var(--background)] text-[var(--foreground)] overflow-hidden">
      {/* Top Toolbar */}
      <header className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--card)]/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-[var(--primary)] shrink-0" />
            <h1 className="text-sm font-bold tracking-tight whitespace-nowrap">Presenze</h1>
          </div>

          {/* Month switcher */}
          <div className="flex items-center rounded-md border border-[var(--border)] bg-[var(--background)]">
            <button
              type="button"
              onClick={goPrevMonth}
              className="h-7 w-7 flex items-center justify-center hover:bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer rounded-l-md"
              title="Mese precedente"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={goToday}
              className="h-7 px-3 text-xs font-semibold min-w-[132px] text-center hover:bg-[var(--card)] cursor-pointer"
              title="Vai al mese corrente"
            >
              {monthLabel}
            </button>
            <button
              type="button"
              onClick={goNextMonth}
              className="h-7 w-7 flex items-center justify-center hover:bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer rounded-r-md"
              title="Mese successivo"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Month Status Badge */}
          <button
            type="button"
            onClick={() => {
              if (isMonthSent) void handleReopenDraft();
            }}
            className={cn(
              "h-6 px-2 rounded-full text-[10px] font-semibold border flex items-center gap-1 cursor-pointer",
              isMonthSent
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                : "bg-amber-500/12 text-amber-300 border-amber-500/30"
            )}
            title={
              isMonthSent
                ? `Inviato il ${monthState?.sent_at ? new Date(monthState.sent_at).toLocaleString("it-IT") : ""} — clicca per riaprire in bozza`
                : "Mese in bozza (archiviato in locale e pronto per sync Supabase)"
            }
          >
            {isMonthSent ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
            <span>{isMonthSent ? "Inviato" : "Bozza"}</span>
          </button>

          {syncNotice && (
            <span className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded">
              {syncNotice}
            </span>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Employee filter chips */}
          <div className="flex items-center gap-1">
            {activeEmployees.map((emp) => {
              const isVisible = !visibleEmployeeIds || visibleEmployeeIds.has(emp.id);
              return (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => toggleEmployeeFilter(emp.id)}
                  className={cn(
                    "h-7 px-2.5 rounded-full text-xs font-medium border flex items-center gap-1.5 transition-opacity cursor-pointer",
                    isVisible
                      ? "bg-[var(--background)] border-[var(--border)] text-[var(--foreground)]"
                      : "bg-transparent border-[var(--border)]/50 text-[var(--muted-foreground)] opacity-45"
                  )}
                  title={`Filtra ${emp.name}`}
                >
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: emp.color }} />
                  <span>{emp.name}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void handleSyncCloud()}
            className="h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--card)] text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title="Sincronizza presenze con Supabase"
          >
            {isSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--primary)]" />
            ) : (
              <Cloud className="w-3.5 h-3.5 text-sky-400" />
            )}
            <span className="hidden sm:inline">Sync</span>
          </button>

          <button
            type="button"
            onClick={() => setIsEmployeesModalOpen(true)}
            className="h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--card)] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
            <span>Dipendenti</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void getEmailSettings().then((emailSettings) => {
                setAccountantEmail(emailSettings.payroll_to || "");
                setAccountantCc(emailSettings.payroll_cc || "");
              });
              setIsEmailModalOpen(true);
            }}
            className="h-7 px-3 rounded-md bg-[var(--primary)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Prepara Email</span>
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-200">
          Errore caricamento presenze: {errorMsg}
        </div>
      )}

      {/* Main Content: Calendar Grid + Right Day Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Calendar Grid Area */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {/* Weekday Header */}
          <div className="grid grid-cols-7 border-b border-[var(--border)] bg-[var(--card)]/50 shrink-0">
            {ITALIAN_WEEKDAYS_SHORT.map((day, idx) => (
              <div
                key={day}
                className={cn(
                  "px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-center border-r last:border-r-0 border-[var(--border)]/60",
                  idx === 6 ? "text-rose-300/80" : idx === 5 ? "text-purple-300/80" : "text-[var(--muted-foreground)]"
                )}
              >
                {day}
              </div>
            ))}
          </div>

          {/* Cells */}
          {isLoading ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[var(--muted-foreground)] gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Caricamento presenze…</span>
            </div>
          ) : (
            <div
              className="flex-1 grid grid-cols-7 auto-rows-fr min-h-0 overflow-y-auto"
              style={{
                gridTemplateRows: `repeat(${Math.ceil(gridCells.length / 7)}, minmax(154px, 1fr))`,
              }}
            >
              {gridCells.map((cell) => {
                const isToday = cell.date === todayIso;
                const isFuture = cell.date > todayIso;
                const isSelected = selectedDateSet.has(cell.date);
                const weekday = getIsoWeekday(cell.date);
                const isHoliday = Boolean(cell.holidayName);

                return (
                  <button
                    key={cell.date}
                    type="button"
                    onMouseDown={(e) => {
                      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
                      isDraggingRef.current = true;
                      dragStartDateRef.current = cell.date;
                      lastAnchorDateRef.current = cell.date;
                      didDragMoveRef.current = false;
                    }}
                    onMouseEnter={() => {
                      if (!isDraggingRef.current || !dragStartDateRef.current) return;
                      const start = dragStartDateRef.current;
                      if (cell.date !== start) {
                        didDragMoveRef.current = true;
                      }
                      const startIdx = gridCells.findIndex((c) => c.date === start);
                      const endIdx = gridCells.findIndex((c) => c.date === cell.date);
                      if (startIdx < 0 || endIdx < 0) return;

                      const r1 = Math.floor(startIdx / 7);
                      const c1 = startIdx % 7;
                      const r2 = Math.floor(endIdx / 7);
                      const c2 = endIdx % 7;
                      const minR = Math.min(r1, r2);
                      const maxR = Math.max(r1, r2);
                      const minC = Math.min(c1, c2);
                      const maxC = Math.max(c1, c2);

                      const rectDates: string[] = [];
                      for (let r = minR; r <= maxR; r++) {
                        for (let c = minC; c <= maxC; c++) {
                          const target = gridCells[r * 7 + c];
                          if (target) rectDates.push(target.date);
                        }
                      }
                      setSelectedDates(rectDates);
                    }}
                    onClick={(e) => {
                      if (didDragMoveRef.current) {
                        didDragMoveRef.current = false;
                        return;
                      }
                      if (e.shiftKey && lastAnchorDateRef.current) {
                        const anchor = lastAnchorDateRef.current;
                        const minD = anchor < cell.date ? anchor : cell.date;
                        const maxD = anchor < cell.date ? cell.date : anchor;
                        const range = gridCells
                          .filter((c) => c.date >= minD && c.date <= maxD)
                          .map((c) => c.date);
                        setSelectedDates(range);
                        return;
                      }
                      if (e.ctrlKey || e.metaKey) {
                        lastAnchorDateRef.current = cell.date;
                        setSelectedDates((prev) => {
                          if (prev.includes(cell.date)) {
                            const next = prev.filter((d) => d !== cell.date);
                            return next;
                          }
                          return [...prev, cell.date].sort();
                        });
                        return;
                      }
                      lastAnchorDateRef.current = cell.date;
                      setSelectedDates([cell.date]);
                      if (!cell.inCurrentMonth) {
                        const [cy, cm] = cell.date.split("-").map(Number);
                        if (cy && cm) {
                          setYear(cy);
                          setMonthIndex(cm - 1);
                        }
                      }
                    }}
                    className={cn(
                      "text-left p-1.5 border-r border-b border-[var(--border)]/60 flex flex-col gap-1 transition-all cursor-pointer min-w-0 overflow-hidden relative select-none",
                      !cell.inCurrentMonth && "opacity-30 grayscale bg-black/30",
                      isFuture && cell.inCurrentMonth && !isSelected && "opacity-35 grayscale bg-black/35 hover:opacity-70 hover:grayscale-[40%]",
                      isFuture && cell.inCurrentMonth && isSelected && "opacity-75 grayscale-[35%] bg-black/15",
                      isToday && !isSelected && "ring-1 ring-inset ring-[var(--primary)]/50",
                      cell.isSunday && cell.inCurrentMonth && !isFuture && "bg-[var(--card)]/35",
                      isHoliday && cell.inCurrentMonth && !isFuture && "bg-rose-500/8",
                      isSelected
                        ? "ring-2 ring-inset ring-[var(--primary)] bg-[var(--primary)]/10 z-10"
                        : !isFuture && "hover:bg-[var(--card)]/65"
                    )}
                  >
                    {/* Date Number & Holiday */}
                    <div className="flex items-center justify-between gap-1 shrink-0">
                      <span
                        className={cn(
                          "text-[11px] font-bold leading-none px-1 py-0.5 rounded",
                          isFuture && "italic",
                          isToday
                            ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                            : cell.isSunday
                            ? "text-rose-300/80"
                            : isFuture
                            ? "text-[var(--muted-foreground)]"
                            : "text-[var(--foreground)]"
                        )}
                      >
                        {cell.dayNumber}
                      </span>
                      {cell.holidayName && (
                        <span
                          className={cn(
                            "text-[9px] font-semibold text-rose-300 truncate max-w-[95px]",
                            isFuture && "italic"
                          )}
                          title={cell.holidayName}
                        >
                          {cell.holidayName}
                        </span>
                      )}
                      {!cell.holidayName && cell.isSunday && (
                        <span
                          className={cn(
                            "text-[9px] text-[var(--muted-foreground)] font-medium",
                            isFuture && "italic"
                          )}
                        >
                          Chiuso
                        </span>
                      )}
                    </div>

                    {/* Employee cards (3 righe: nome, stato, nota/certificato) */}
                    {!cell.isSunday && !isHoliday && (
                      <div className="flex flex-col gap-4 min-w-0 flex-1 justify-start pt-1">
                        {displayedEmployees.map((emp) => {
                          const entry = entriesByEmpDate.get(`${emp.id}__${cell.date}`) ?? null;
                          const status = resolveEmployeeDay(emp, cell.date, entry, cell.holidayName);
                          const detailParts: string[] = [];
                          if (status.certificateCode) detailParts.push(`INPS: ${status.certificateCode}`);
                          if (status.note) detailParts.push(status.note);
                          const detailLine = detailParts.join(" • ");

                          // Sabato lavorato, pomeriggio libero o data pre-avvio (<= Ott 2026): lascia lo spazio fisso vuoto
                          if (
                            status.kind === "saturday_work" ||
                            status.kind === "free_afternoon" ||
                            !status.label
                          ) {
                            return <div key={emp.id} className="min-h-[44px] pointer-events-none" aria-hidden="true" />;
                          }

                          return (
                            <div
                              key={emp.id}
                              className={cn(
                                "px-2.5 py-1.5 rounded-md border flex flex-col gap-0.5 min-w-0 min-h-[44px] leading-tight",
                                getBadgeClasses(status),
                                isFuture && "italic border-dashed"
                              )}
                              title={`${emp.name}: ${status.label}${detailLine ? ` — ${detailLine}` : ""}`}
                            >
                              {/* Riga 1: Nome */}
                              <div className="flex items-center justify-between gap-1 min-w-0">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: emp.color }}
                                  />
                                  <span className="text-[11px] font-bold text-[var(--foreground)] truncate">
                                    {emp.name}
                                  </span>
                                </span>
                                {status.isOverride && (
                                  <ArrowLeftRight className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                                )}
                              </div>

                              {/* Riga 2: Ferie / Permessi / Straordinario / Stato */}
                              <div className="text-[10px] font-semibold font-mono truncate">
                                {status.label}
                              </div>

                              {/* Riga 3: Note / Numero certificato (solo se presente) */}
                              {detailLine && (
                                <div className="text-[9.5px] opacity-80 truncate">
                                  {detailLine}
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {weekday === 6 && displayedEmployees.length === 0 && (
                          <span className="text-[10px] text-[var(--muted-foreground)]">Sabato</span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Monthly Totals Footer */}
          <footer className="px-4 py-2 border-t border-[var(--border)] bg-[var(--card)]/90 flex flex-wrap items-center gap-x-6 gap-y-1.5 shrink-0">
            {monthTotals.map((tot) => {
              const emp = activeEmployees.find((e) => e.id === tot.employeeId);
              return (
                <div key={tot.employeeId} className="flex items-center gap-2 text-[11px]">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: emp?.color || "#38bdf8" }}
                  />
                  <span className="font-bold text-[var(--foreground)]">{tot.employeeName}:</span>
                  <span className="text-[var(--muted-foreground)]">
                    Str. <strong className="text-cyan-300">{formatHours(tot.overtimeHours)}h</strong>
                  </span>
                  <span className="text-[var(--muted-foreground)]">
                    Ferie <strong className="text-emerald-300">{formatHours(tot.ferieHours)}h</strong>
                  </span>
                  <span className="text-[var(--muted-foreground)]">
                    Perm. <strong className="text-sky-300">{formatHours(tot.permessoHours)}h</strong>
                  </span>
                  <span className="text-[var(--muted-foreground)]">
                    Mal. <strong className="text-rose-300">{formatHours(tot.malattiaHours)}h</strong>
                  </span>
                </div>
              );
            })}
          </footer>
        </div>

        {/* Right Day Inspector Drawer */}
        {selectedDate && (
          <AttendanceDayDrawer
            dateStr={selectedDate}
            selectedDates={selectedDates}
            holidayName={selectedHolidayName}
            employees={activeEmployees}
            resolvedByEmployee={resolvedForSelectedDate}
            onClose={() => setSelectedDates([])}
            onSaveEntry={handleSaveEntry}
            onClearEntry={handleClearEntry}
            onBulkSaveEntry={handleBulkSaveEntry}
            onBulkClearEntry={handleBulkClearEntry}
            onRemoveSelectedDate={(d) =>
              setSelectedDates((prev) => prev.filter((item) => item !== d))
            }
            onSwapAfternoons={handleSwapAfternoons}
            onInvertSaturdaySingle={handleInvertSaturdaySingle}
            onInvertSaturdayFromDate={handleInvertSaturdayFromDate}
          />
        )}
      </div>

      {/* Modals */}
      <AttendanceEmployeesModal
        isOpen={isEmployeesModalOpen}
        employees={allEmployees}
        onClose={() => setIsEmployeesModalOpen(false)}
        onSaveEmployee={handleSaveEmployee}
        onToggleActive={handleToggleEmployeeActive}
      />

      <AttendanceEmailModal
        isOpen={isEmailModalOpen}
        monthLabel={monthLabel}
        year={year}
        monthIndex={monthIndex}
        maxDate={todayIso}
        employees={activeEmployees}
        entriesByEmpDate={entriesByEmpDate}
        defaultTo={accountantEmail}
        defaultCc={accountantCc}
        cutoffInfo={
          isEmailFutureMonth
            ? "Mese futuro: nessuna giornata ancora trascorsa."
            : isEmailTruncatedToToday
            ? `Aggiornata fino al ${todayIso.split("-").reverse().join(".")} (esclusi giorni futuri).`
            : undefined
        }
        isMonthSent={isMonthSent}
        onClose={() => setIsEmailModalOpen(false)}
        onMarkSent={handleMarkSent}
      />
    </div>
  );
};
