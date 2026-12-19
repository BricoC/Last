import { describe, it, expect } from "vitest";
import {
  buildAccountantEmail,
  computeEmployeeMonthTotals,
  getItalianHolidays,
  isDefaultSaturdayOff,
  parseEmailLine,
  resolveEmployeeDay,
} from "../utils/attendanceLogic";
import type { AttendanceEmployee, AttendanceEntry } from "../types/attendance";

const NOW = "2026-11-01T00:00:00.000Z";

const nicola: AttendanceEmployee = {
  id: "emp_nicola",
  name: "Nicola",
  color: "#38bdf8",
  free_afternoon_weekday: 2, // Martedì
  saturday_off_ref_date: "2026-11-07",
  standard_day_hours: 8,
  standard_overtime_hours: 0.5,
  sort_order: 1,
  is_active: true,
  created_at: NOW,
  updated_at: NOW,
  updated_by: "Sistema",
};

const samuele: AttendanceEmployee = {
  id: "emp_samuele",
  name: "Samuele",
  color: "#34d399",
  free_afternoon_weekday: 3, // Mercoledì
  saturday_off_ref_date: "2026-11-14",
  standard_day_hours: 8,
  standard_overtime_hours: 0.5,
  sort_order: 2,
  is_active: true,
  created_at: NOW,
  updated_at: NOW,
  updated_by: "Sistema",
};

describe("attendanceLogic", () => {
  it("calcola correttamente le festività italiane inclusa Pasqua/Pasquetta", () => {
    const h2026 = getItalianHolidays(2026);
    expect(h2026.get("2026-01-01")).toBe("Capodanno");
    expect(h2026.get("2026-04-05")).toBe("Pasqua");
    expect(h2026.get("2026-04-06")).toBe("Lunedì dell'Angelo");
    expect(h2026.get("2026-11-01")).toBe("Tutti i Santi");
    expect(h2026.get("2026-12-08")).toBe("Immacolata Concezione");
    expect(h2026.get("2026-12-25")).toBe("Natale");
    expect(h2026.get("2026-12-26")).toBe("Santo Stefano");
  });

  it("alterna correttamente i sabati (1 sì e 1 no)", () => {
    expect(isDefaultSaturdayOff("2026-11-07", "2026-11-07")).toBe(true);
    expect(isDefaultSaturdayOff("2026-11-14", "2026-11-07")).toBe(false);
    expect(isDefaultSaturdayOff("2026-11-21", "2026-11-07")).toBe(true);
    expect(isDefaultSaturdayOff("2026-11-28", "2026-11-07")).toBe(false);
    // Attraverso cambio mese
    expect(isDefaultSaturdayOff("2026-12-05", "2026-11-07")).toBe(true);
    expect(isDefaultSaturdayOff("2026-12-12", "2026-11-07")).toBe(false);
  });

  it("riproduce esattamente il formato email di Presenze Novembre 2026", () => {
    const entries = new Map<string, AttendanceEntry>();
    entries.set("emp_samuele__2026-11-17", {
      id: "att_1",
      employee_id: "emp_samuele",
      work_date: "2026-11-17",
      entry_type: "straordinario",
      hours: 1,
      created_at: NOW,
      updated_at: NOW,
      updated_by: "Operatore",
    });
    entries.set("emp_samuele__2026-11-19", {
      id: "att_2",
      employee_id: "emp_samuele",
      work_date: "2026-11-19",
      entry_type: "permesso",
      hours: 0.5,
      created_at: NOW,
      updated_at: NOW,
      updated_by: "Operatore",
    });

    const { subject, body } = buildAccountantEmail([nicola, samuele], 2026, 10, entries);
    expect(subject).toBe("Presenze Novembre 2026");
    expect(body).toContain("Buongiorno.\n\nA seguire presenze Novembre 2026:");
    expect(body).toContain("02.11.2026       0.5 hr. straordinario");
    expect(body).toContain("07.11.2026       4 hr. ferie");
    expect(body).toContain("21.11.2026       4 hr. ferie");
    expect(body).toContain("14.11.2026       4 hr. ferie");
    expect(body).toContain("28.11.2026       4 hr. ferie");
    expect(body).toContain("17.11.2026       1 hr. straordinario");
    expect(body).toContain("19.11.2026       0.5 hr. permesso");
    // Il martedì di Nicola non ha 0.5 straordinario
    const nicolaSection = body.split("Samuele:")[0];
    expect(nicolaSection).not.toContain("03.11.2026");
    expect(nicolaSection).not.toContain("10.11.2026");
    expect(nicolaSection).not.toContain("14.11.2026");
    expect(nicolaSection).not.toContain("28.11.2026");
    // Il mercoledì di Samuele non ha 0.5 straordinario
    const samueleSection = body.split("Samuele:")[1];
    expect(samueleSection).not.toContain("04.11.2026");
    expect(samueleSection).not.toContain("11.11.2026");
    expect(samueleSection).not.toContain("07.11.2026");
    expect(samueleSection).not.toContain("21.11.2026");
  });

  it("gestisce la malattia con certificato INPS opzionale", () => {
    const withoutCert = resolveEmployeeDay(
      nicola,
      "2026-12-10",
      {
        id: "m1",
        employee_id: nicola.id,
        work_date: "2026-12-10",
        entry_type: "malattia",
        hours: 8,
        created_at: NOW,
        updated_at: NOW,
        updated_by: "Operatore",
      },
      null
    );
    expect(withoutCert.emailLine).toBe("10.12.2026       8 hr. malattia");

    const withCert = resolveEmployeeDay(
      nicola,
      "2026-12-10",
      {
        id: "m2",
        employee_id: nicola.id,
        work_date: "2026-12-10",
        entry_type: "malattia",
        hours: 8,
        certificate_code: "123456789",
        created_at: NOW,
        updated_at: NOW,
        updated_by: "Operatore",
      },
      null
    );
    expect(withCert.emailLine).toBe("10.12.2026       8 hr. malattia (cert. INPS: 123456789)");
  });

  it("calcola correttamente i totali mensili di Nicola a Novembre 2026", () => {
    const totals = computeEmployeeMonthTotals(nicola, 2026, 10, new Map());
    // 17 giorni interi (lun/mer/gio/ven) -> 17 * 0.5 = 8.5h straordinario
    expect(totals.overtimeHours).toBe(8.5);
    // 2 sabati di riposo (7 e 21) -> 8h ferie
    expect(totals.ferieHours).toBe(8);
    expect(totals.saturdayOffCount).toBe(2);
    expect(totals.saturdayWorkCount).toBe(2);
  });

  it("limita l'email alla data odierna (nessun giorno futuro)", () => {
    const { body } = buildAccountantEmail([nicola], 2026, 11, new Map(), "2026-12-10");
    // 07.12 è incluso, 11.12 e 19.12 no
    expect(body).toContain("07.12.2026       0.5 hr. straordinario");
    expect(body).not.toContain("11.12.2026");
    expect(body).not.toContain("19.12.2026");
  });

  it("parsa correttamente le righe email modificate rapidamente", () => {
    expect(parseEmailLine("22.12.2026       1 hr. straordinario")).toEqual({
      entryType: "straordinario",
      hours: 1,
      certificateCode: null,
    });
    expect(parseEmailLine("4 hr. ferie")).toEqual({
      entryType: "ferie",
      hours: 4,
      certificateCode: null,
    });
    expect(parseEmailLine("0,5 permesso")).toEqual({
      entryType: "permesso",
      hours: 0.5,
      certificateCode: null,
    });
    expect(parseEmailLine("8 hr. malattia (cert. INPS: ABC123)")).toEqual({
      entryType: "malattia",
      hours: 8,
      certificateCode: "ABC123",
    });
    expect(parseEmailLine("testo a caso")).toBeNull();
  });

  it("non genera voci automatiche prima di Novembre 2026 (da Ottobre in giù)", () => {
    const { body } = buildAccountantEmail([nicola, samuele], 2026, 9, new Map());
    expect(body).toContain("(nessuna voce da segnalare)");
    expect(body).not.toContain("straordinario");
    expect(body).not.toContain("ferie");
    const totals = computeEmployeeMonthTotals(nicola, 2026, 9, new Map());
    expect(totals.overtimeHours).toBe(0);
    expect(totals.ferieHours).toBe(0);
  });
});
