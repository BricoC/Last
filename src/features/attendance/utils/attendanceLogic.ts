import type {
  AttendanceEmployee,
  AttendanceEntry,
  EmployeeMonthTotals,
  ResolvedDayStatus,
} from "../types/attendance";

export const ITALIAN_MONTHS = [
  "Gennaio",
  "Febbraio",
  "Marzo",
  "Aprile",
  "Maggio",
  "Giugno",
  "Luglio",
  "Agosto",
  "Settembre",
  "Ottobre",
  "Novembre",
  "Dicembre",
] as const;

export const ITALIAN_WEEKDAYS_SHORT = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"] as const;

export const WEEKDAY_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: "Nessuno" },
  { value: 1, label: "Lunedì pomeriggio" },
  { value: 2, label: "Martedì pomeriggio" },
  { value: 3, label: "Mercoledì pomeriggio" },
  { value: 4, label: "Giovedì pomeriggio" },
  { value: 5, label: "Venerdì pomeriggio" },
];

export const SATURDAY_OFF_HOURS = 4;

/** Data minima di avvio tracciamento automatico presenze (da Ottobre 2026 in giù nessuna riga automatica) */
export const ATTENDANCE_START_DATE = "2026-11-01";

/** Pad a 2 cifre */
function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Formatta YYYY-MM-DD in DD.MM.YYYY */
export function formatDateItDot(dateStr: string): string {
  const [y, m, d] = dateStr.split("-");
  if (!y || !m || !d) return dateStr;
  return `${d}.${m}.${y}`;
}

/** Formatta YYYY-MM-DD in oggetto Date locale a mezzogiorno (evita salti DST) */
export function parseIsoDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

/** Formatta Date in YYYY-MM-DD */
export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Formatta chiave mese YYYY-MM */
export function toMonthKey(year: number, monthIndex0: number): string {
  return `${year}-${pad2(monthIndex0 + 1)}`;
}

/** Ritorna giorno settimana ISO: 1=Lun .. 6=Sab, 7=Dom */
export function getIsoWeekday(dateStr: string): number {
  const jsDay = parseIsoDate(dateStr).getDay();
  return jsDay === 0 ? 7 : jsDay;
}

/** Calcola la data di Pasqua (algoritmo anonimo gregoriano / Meeus) */
function computeEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

/** Festività nazionali italiane per anno -> Map<"YYYY-MM-DD", nome> */
export function getItalianHolidays(year: number): Map<string, string> {
  const map = new Map<string, string>([
    [`${year}-01-01`, "Capodanno"],
    [`${year}-01-06`, "Epifania"],
    [`${year}-04-25`, "Festa della Liberazione"],
    [`${year}-05-01`, "Festa del Lavoro"],
    [`${year}-06-02`, "Festa della Repubblica"],
    [`${year}-08-15`, "Ferragosto"],
    [`${year}-11-01`, "Tutti i Santi"],
    [`${year}-12-08`, "Immacolata Concezione"],
    [`${year}-12-25`, "Natale"],
    [`${year}-12-26`, "Santo Stefano"],
  ]);

  const easter = computeEasterSunday(year);
  map.set(toIsoDate(easter), "Pasqua");
  const easterMonday = new Date(easter);
  easterMonday.setDate(easterMonday.getDate() + 1);
  map.set(toIsoDate(easterMonday), "Lunedì dell'Angelo");

  return map;
}

/** Verifica se un sabato è di riposo secondo la data di riferimento (alternanza 1 sì / 1 no) */
export function isDefaultSaturdayOff(dateStr: string, refDateStr: string | null | undefined): boolean {
  if (!refDateStr) return false;
  const target = parseIsoDate(dateStr);
  const ref = parseIsoDate(refDateStr);
  const diffDays = Math.round((target.getTime() - ref.getTime()) / (24 * 60 * 60 * 1000));
  const diffWeeks = Math.round(diffDays / 7);
  return Math.abs(diffWeeks) % 2 === 0;
}

/** Formatta numero ore senza zeri inutili (es. 0.5 -> "0.5", 4.0 -> "4") */
export function formatHours(hours: number): string {
  const rounded = Math.round(hours * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/** Formatta una riga esattamente come nell'email alla commercialista */
export function formatEmailLine(
  dateStr: string,
  hours: number,
  reason: "straordinario" | "ferie" | "permesso" | "malattia",
  certificateCode?: string | null
): string {
  const base = `${formatDateItDot(dateStr)}       ${formatHours(hours)} hr. ${reason}`;
  if (reason === "malattia" && certificateCode && certificateCode.trim()) {
    return `${base} (cert. INPS: ${certificateCode.trim()})`;
  }
  return base;
}

export interface ParsedEmailLine {
  entryType: "straordinario" | "ferie" | "permesso" | "malattia";
  hours: number;
  certificateCode: string | null;
}

/**
 * Parsa rapidamente il testo della riga email editata a mano nel pannello laterale.
 * Esempi accettati:
 * - "22.12.2026 1 hr. straordinario"
 * - "4 hr. ferie"
 * - "0,5 permesso"
 * - "8 hr. malattia (cert. INPS: 12345)"
 */
export function parseEmailLine(raw: string): ParsedEmailLine | null {
  const cleaned = raw.trim().replace(/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\s+/, "");
  if (!cleaned) return null;

  let certificateCode: string | null = null;
  const certMatch = cleaned.match(/\(?\s*(?:cert\.?\s*)?inps\s*[:#-]?\s*([A-Za-z0-9-]+)\s*\)?/i);
  if (certMatch) {
    certificateCode = certMatch[1];
  }

  const withoutCert = cleaned.replace(/\(?\s*(?:cert\.?\s*)?inps\s*[:#-]?\s*[A-Za-z0-9-]+\s*\)?/i, "").trim();
  const match = withoutCert.match(/^(\d+(?:[.,]\d+)?)\s*(?:hr\.?|h|ore|ora)?\s*([a-zàèéìòù.]+)/i);
  if (!match) return null;

  const hours = Number(match[1].replace(",", "."));
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) return null;

  const keyword = match[2].toLowerCase().replace(/\./g, "");
  let entryType: ParsedEmailLine["entryType"] | null = null;
  if (keyword.startsWith("str")) entryType = "straordinario";
  else if (keyword.startsWith("fer")) entryType = "ferie";
  else if (keyword.startsWith("perm")) entryType = "permesso";
  else if (keyword.startsWith("mal")) entryType = "malattia";

  if (!entryType) return null;
  return { entryType, hours, certificateCode };
}

/** Risolve lo stato effettivo di un dipendente in un dato giorno */
export function resolveEmployeeDay(
  employee: AttendanceEmployee,
  dateStr: string,
  entry: AttendanceEntry | null | undefined,
  holidayName: string | null
): ResolvedDayStatus {
  const weekday = getIsoWeekday(dateStr);
  const isSunday = weekday === 7;
  const isSaturday = weekday === 6;
  const isDefFreeAfternoon =
    !isSunday && !isSaturday && !holidayName && employee.free_afternoon_weekday === weekday;
  const isDefSatOff = isSaturday && !holidayName && isDefaultSaturdayOff(dateStr, employee.saturday_off_ref_date);
  const defaultOt = Number(employee.standard_overtime_hours ?? 0.5);
  const defaultDayH = Number(employee.standard_day_hours ?? 8);
  const activeEntry = entry && !entry.deleted_at ? entry : null;

  const baseResult = {
    date: dateStr,
    employeeId: employee.id,
    overtimeHours: 0,
    ferieHours: 0,
    permessoHours: 0,
    malattiaHours: 0,
    certificateCode: activeEntry?.certificate_code ?? null,
    note: activeEntry?.note ?? null,
    isOverride: Boolean(activeEntry),
    isDefaultFreeAfternoon: isDefFreeAfternoon,
    isDefaultSaturdayOff: isDefSatOff,
    entry: activeEntry,
  };

  if (isSunday) {
    return {
      ...baseResult,
      kind: "sunday",
      label: "Chiuso",
      shortLabel: "Chiuso",
      hours: null,
      isOverride: false,
      emailLine: null,
    };
  }

  if (holidayName) {
    return {
      ...baseResult,
      kind: "holiday",
      label: holidayName,
      shortLabel: holidayName,
      hours: null,
      isOverride: false,
      emailLine: null,
    };
  }

  // Nessuna generazione automatica per date precedenti all'avvio del registro (da Ottobre 2026 in giù)
  if (!activeEntry && dateStr < ATTENDANCE_START_DATE) {
    return {
      ...baseResult,
      kind: "sunday",
      label: "",
      shortLabel: "",
      hours: null,
      isOverride: false,
      isDefaultFreeAfternoon: false,
      isDefaultSaturdayOff: false,
      emailLine: null,
    };
  }

  if (activeEntry) {
    switch (activeEntry.entry_type) {
      case "ferie": {
        const h = activeEntry.hours ?? (isSaturday ? SATURDAY_OFF_HOURS : defaultDayH);
        return {
          ...baseResult,
          kind: "ferie",
          label: `${formatHours(h)} hr ferie`,
          shortLabel: `${formatHours(h)} hr ferie`,
          hours: h,
          ferieHours: h,
          emailLine: formatEmailLine(dateStr, h, "ferie"),
        };
      }
      case "permesso": {
        const h = activeEntry.hours ?? 0.5;
        return {
          ...baseResult,
          kind: "permesso",
          label: `${formatHours(h)} hr permesso`,
          shortLabel: `${formatHours(h)} hr perm.`,
          hours: h,
          permessoHours: h,
          emailLine: formatEmailLine(dateStr, h, "permesso"),
        };
      }
      case "malattia": {
        const h = activeEntry.hours ?? (isSaturday ? SATURDAY_OFF_HOURS : defaultDayH);
        return {
          ...baseResult,
          kind: "malattia",
          label: `${formatHours(h)} hr malattia`,
          shortLabel: `${formatHours(h)} hr mal.`,
          hours: h,
          malattiaHours: h,
          emailLine: formatEmailLine(dateStr, h, "malattia", activeEntry.certificate_code),
        };
      }
      case "straordinario": {
        const h = activeEntry.hours ?? defaultOt;
        return {
          ...baseResult,
          kind: "straordinario",
          label: h > 0 ? `${formatHours(h)} hr straordinario` : "Nessuno straordinario",
          shortLabel: h > 0 ? `${formatHours(h)} hr str.` : "0 hr str.",
          hours: h,
          overtimeHours: h,
          emailLine: h > 0 ? formatEmailLine(dateStr, h, "straordinario") : null,
        };
      }
      case "pom_libero":
        return {
          ...baseResult,
          kind: "free_afternoon",
          label: "Pom. libero",
          shortLabel: "Pom. lib.",
          hours: null,
          emailLine: null,
        };
      case "pom_lavorato":
        return {
          ...baseResult,
          kind: "workday",
          label: defaultOt > 0 ? `${formatHours(defaultOt)} hr straordinario` : "",
          shortLabel: defaultOt > 0 ? `${formatHours(defaultOt)} hr str.` : "",
          hours: defaultOt,
          overtimeHours: defaultOt,
          emailLine: defaultOt > 0 ? formatEmailLine(dateStr, defaultOt, "straordinario") : null,
        };
      case "sab_riposo":
        return {
          ...baseResult,
          kind: "saturday_off",
          label: `${SATURDAY_OFF_HOURS} hr ferie`,
          shortLabel: `${SATURDAY_OFF_HOURS} hr ferie`,
          hours: SATURDAY_OFF_HOURS,
          ferieHours: SATURDAY_OFF_HOURS,
          emailLine: formatEmailLine(dateStr, SATURDAY_OFF_HOURS, "ferie"),
        };
      case "sab_lavorato":
        return {
          ...baseResult,
          kind: "saturday_work",
          label: "Lavorato",
          shortLabel: "Lavorato",
          hours: SATURDAY_OFF_HOURS,
          emailLine: null,
        };
    }
  }

  // Regole automatiche di default (nessuna eccezione salvata)
  if (isSaturday) {
    if (isDefSatOff) {
      return {
        ...baseResult,
        kind: "saturday_off",
        label: `${SATURDAY_OFF_HOURS} hr ferie`,
        shortLabel: `${SATURDAY_OFF_HOURS} hr ferie`,
        hours: SATURDAY_OFF_HOURS,
        ferieHours: SATURDAY_OFF_HOURS,
        emailLine: formatEmailLine(dateStr, SATURDAY_OFF_HOURS, "ferie"),
      };
    }
    return {
      ...baseResult,
      kind: "saturday_work",
      label: "Lavorato",
      shortLabel: "Lavorato",
      hours: SATURDAY_OFF_HOURS,
      emailLine: null,
    };
  }

  if (isDefFreeAfternoon) {
    return {
      ...baseResult,
      kind: "free_afternoon",
      label: "Pom. libero",
      shortLabel: "Pom. lib.",
      hours: null,
      emailLine: null,
    };
  }

  return {
    ...baseResult,
    kind: "workday",
    label: defaultOt > 0 ? `${formatHours(defaultOt)} hr straordinario` : "",
    shortLabel: defaultOt > 0 ? `${formatHours(defaultOt)} hr str.` : "",
    hours: defaultOt,
    overtimeHours: defaultOt,
    emailLine: defaultOt > 0 ? formatEmailLine(dateStr, defaultOt, "straordinario") : null,
  };
}

/** Ritorna tutte le date YYYY-MM-DD del mese indicato */
export function getMonthDates(year: number, monthIndex0: number): string[] {
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const list: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    list.push(`${year}-${pad2(monthIndex0 + 1)}-${pad2(d)}`);
  }
  return list;
}

/** Costruisce le celle della griglia mensile (Lun-Dom) con padding mesi adiacenti */
export interface CalendarGridCell {
  date: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  isWeekend: boolean;
  isSunday: boolean;
  isSaturday: boolean;
  holidayName: string | null;
}

export function buildMonthGrid(year: number, monthIndex0: number): CalendarGridCell[] {
  const holidaysCurr = getItalianHolidays(year);
  const holidaysPrev = getItalianHolidays(monthIndex0 === 0 ? year - 1 : year);
  const holidaysNext = getItalianHolidays(monthIndex0 === 11 ? year + 1 : year);

  const firstDay = new Date(year, monthIndex0, 1, 12, 0, 0, 0);
  const firstIsoWeekday = firstDay.getDay() === 0 ? 7 : firstDay.getDay();
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();

  const cells: CalendarGridCell[] = [];

  // Giorni mese precedente per iniziare di Lunedì
  // (se il mese inizia già di Lunedì, aggiungiamo la settimana precedente così si può sempre cliccare indietro)
  const leadingDays = firstIsoWeekday === 1 ? 7 : firstIsoWeekday - 1;
  for (let i = leadingDays; i > 0; i--) {
    const d = new Date(year, monthIndex0, 1 - i, 12, 0, 0, 0);
    const iso = toIsoDate(d);
    const wd = getIsoWeekday(iso);
    cells.push({
      date: iso,
      dayNumber: d.getDate(),
      inCurrentMonth: false,
      isWeekend: wd >= 6,
      isSunday: wd === 7,
      isSaturday: wd === 6,
      holidayName: holidaysPrev.get(iso) ?? null,
    });
  }

  // Giorni mese corrente
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${pad2(monthIndex0 + 1)}-${pad2(day)}`;
    const wd = getIsoWeekday(iso);
    cells.push({
      date: iso,
      dayNumber: day,
      inCurrentMonth: true,
      isWeekend: wd >= 6,
      isSunday: wd === 7,
      isSaturday: wd === 6,
      holidayName: holidaysCurr.get(iso) ?? null,
    });
  }

  // Padding finale per completare l'ultima riga (se finisce già di Domenica, aggiungiamo la prima settimana del mese successivo)
  const remainder = cells.length % 7;
  const trailingDays = remainder === 0 ? 7 : 7 - remainder;
  for (let i = 1; i <= trailingDays; i++) {
    const d = new Date(year, monthIndex0 + 1, i, 12, 0, 0, 0);
    const iso = toIsoDate(d);
    const wd = getIsoWeekday(iso);
    cells.push({
      date: iso,
      dayNumber: d.getDate(),
      inCurrentMonth: false,
      isWeekend: wd >= 6,
      isSunday: wd === 7,
      isSaturday: wd === 6,
      holidayName: holidaysNext.get(iso) ?? null,
    });
  }

  return cells;
}

/** Calcola totali mensili per dipendente */
export function computeEmployeeMonthTotals(
  employee: AttendanceEmployee,
  year: number,
  monthIndex0: number,
  entriesByEmpDate: Map<string, AttendanceEntry>
): EmployeeMonthTotals {
  const dates = getMonthDates(year, monthIndex0);
  const holidays = getItalianHolidays(year);
  const totals: EmployeeMonthTotals = {
    employeeId: employee.id,
    employeeName: employee.name,
    workDays: 0,
    overtimeHours: 0,
    ferieHours: 0,
    permessoHours: 0,
    malattiaHours: 0,
    saturdayWorkCount: 0,
    saturdayOffCount: 0,
  };

  for (const dateStr of dates) {
    const entry = entriesByEmpDate.get(`${employee.id}__${dateStr}`) ?? null;
    const status = resolveEmployeeDay(employee, dateStr, entry, holidays.get(dateStr) ?? null);
    totals.overtimeHours += status.overtimeHours;
    totals.ferieHours += status.ferieHours;
    totals.permessoHours += status.permessoHours;
    totals.malattiaHours += status.malattiaHours;
    if (status.kind === "workday" || status.kind === "free_afternoon" || status.kind === "straordinario") {
      totals.workDays += 1;
    } else if (status.kind === "saturday_work") {
      totals.workDays += 1;
      totals.saturdayWorkCount += 1;
    } else if (status.kind === "saturday_off") {
      totals.saturdayOffCount += 1;
    }
  }

  totals.overtimeHours = Math.round(totals.overtimeHours * 100) / 100;
  totals.ferieHours = Math.round(totals.ferieHours * 100) / 100;
  totals.permessoHours = Math.round(totals.permessoHours * 100) / 100;
  totals.malattiaHours = Math.round(totals.malattiaHours * 100) / 100;
  return totals;
}

/** Genera oggetto e testo email esattamente nel formato di "Presenze Novembre 2026.msg".
 *  Se `maxDate` (YYYY-MM-DD) è passato, include solo i giorni fino a quella data inclusa (niente giorni futuri). */
export function buildAccountantEmail(
  employees: AttendanceEmployee[],
  year: number,
  monthIndex0: number,
  entriesByEmpDate: Map<string, AttendanceEntry>,
  maxDate?: string
): { subject: string; body: string } {
  const monthLabel = ITALIAN_MONTHS[monthIndex0];
  const subject = `Presenze ${monthLabel} ${year}`;
  const dates = getMonthDates(year, monthIndex0).filter((d) => !maxDate || d <= maxDate);
  const holidays = getItalianHolidays(year);

  const sections: string[] = [
    "Buongiorno.",
    "",
    `A seguire presenze ${monthLabel} ${year}:`,
  ];

  for (const emp of employees) {
    const lines: string[] = [];
    for (const dateStr of dates) {
      const entry = entriesByEmpDate.get(`${emp.id}__${dateStr}`) ?? null;
      const status = resolveEmployeeDay(emp, dateStr, entry, holidays.get(dateStr) ?? null);
      if (status.emailLine) {
        lines.push(status.emailLine);
      }
    }
    sections.push("");
    sections.push(`${emp.name}:`);
    sections.push("");
    if (lines.length === 0) {
      sections.push("(nessuna voce da segnalare)");
    } else {
      sections.push(...lines);
    }
    sections.push("");
  }

  return {
    subject,
    body: sections.join("\n").trimEnd(),
  };
}
