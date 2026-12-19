export type AttendanceEntryType =
  | "straordinario"
  | "ferie"
  | "permesso"
  | "malattia"
  | "pom_libero"
  | "pom_lavorato"
  | "sab_riposo"
  | "sab_lavorato";

export interface AttendanceEmployee {
  id: string;
  name: string;
  color: string;
  /** 1 = Lun, 2 = Mar, 3 = Mer, 4 = Gio, 5 = Ven, null = nessun pomeriggio fisso */
  free_afternoon_weekday: number | null;
  /** Data YYYY-MM-DD di un sabato di riposo (alternanza 1 sì / 1 no) */
  saturday_off_ref_date: string | null;
  standard_day_hours: number;
  standard_overtime_hours: number;
  sort_order: number;
  is_active: boolean | number;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at?: string | null;
  sync_status?: string;
  project_url?: string | null;
}

export interface AttendanceEntry {
  id: string;
  employee_id: string;
  work_date: string; // YYYY-MM-DD
  entry_type: AttendanceEntryType;
  hours: number | null;
  certificate_code?: string | null;
  note?: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at?: string | null;
  sync_status?: string;
  project_url?: string | null;
}

export interface AttendanceMonthState {
  month_key: string; // YYYY-MM
  status: "bozza" | "inviato";
  sent_at?: string | null;
  sent_to?: string | null;
  email_snapshot?: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string;
  sync_status?: string;
  project_url?: string | null;
}

export interface AttendanceSettings {
  id: string;
  accountant_email: string;
  updated_at: string;
  updated_by: string;
  sync_status?: string;
  project_url?: string | null;
}

export type ResolvedDayKind =
  | "sunday"
  | "holiday"
  | "saturday_off"
  | "saturday_work"
  | "free_afternoon"
  | "workday"
  | "ferie"
  | "permesso"
  | "malattia"
  | "straordinario";

export interface ResolvedDayStatus {
  date: string;
  employeeId: string;
  kind: ResolvedDayKind;
  label: string;
  shortLabel: string;
  hours: number | null;
  overtimeHours: number;
  ferieHours: number;
  permessoHours: number;
  malattiaHours: number;
  certificateCode: string | null;
  note: string | null;
  isOverride: boolean;
  isDefaultFreeAfternoon: boolean;
  isDefaultSaturdayOff: boolean;
  /** Riga esatta da inserire nell'email alla commercialista, oppure null */
  emailLine: string | null;
  entry: AttendanceEntry | null;
}

export interface EmployeeMonthTotals {
  employeeId: string;
  employeeName: string;
  workDays: number;
  overtimeHours: number;
  ferieHours: number;
  permessoHours: number;
  malattiaHours: number;
  saturdayWorkCount: number;
  saturdayOffCount: number;
}
