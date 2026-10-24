import { describe, expect, it } from "vitest";
import {
  BLOCK_PERIODS,
  DEFAULT_BRANDING,
  DEFAULT_PRESET_FOR_SCHEDULE,
  MAX_LOGO_BYTES,
  PERIOD_PRESETS,
  READY_TEMPLATE_IDS,
  REPORT_SCHEDULES,
  REPORT_SOURCES,
  REPORT_SOURCE_LABELS,
  REPORT_TEMPLATES,
  REPORT_TEMPLATE_IDS,
  REPORT_TEMPLATE_LABELS,
  SOURCE_DIMENSIONS,
  SOURCE_MEASURES,
  base64ByteLength,
  blockPeriod,
  brandingUpdateSchema,
  checkLogoContent,
  dataBlockTitle,
  dimensionDef,
  dueRunFor,
  isDataBlock,
  lastDueAt,
  measureDef,
  nextDueAt,
  parseReportBlocks,
  periodFor,
  periodLength,
  previousPeriod,
  reportBlockSchema,
  reportBlocksSchema,
  reportCreateSchema,
  reportPeriodSchema,
  reportRunKey,
  reportSummaryUpdateSchema,
  reportUpdateSchema,
  resolveReportCreate,
  templateBlocks,
  type ReportBlock,
  type ReportSchedule,
} from "@/lib/seo/reports/types";

// Toutes les dates sont construites avec le constructeur LOCAL et relues avec les accesseurs locaux :
// les tests ne dépendent donc pas du fuseau de la machine.
const L = (an: number, mois1: number, jour: number, h = 0, min = 0) => new Date(an, mois1 - 1, jour, h, min);
const parts = (d: Date | null) => (d ? [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()] : null);

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const svgB64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
/** PNG factice dont la taille décodée vaut exactement `bytes` (bytes multiple de 3). */
const fakePng = (bytes: number) => "iVBORw0KGgo" + "A".repeat((bytes / 3) * 4 - 11);

describe("nextDueAt", () => {
  it("renvoie null sans planification", () => {
    expect(nextDueAt("none", L(2026, 3, 10, 12))).toBeNull();
  });

  describe("quotidien", () => {
    it("avant 07:00 : aujourd'hui à 07:00", () => {
      expect(parts(nextDueAt("daily", L(2026, 3, 10, 6, 59)))).toEqual([2026, 3, 10, 7, 0]);
    });
    it("à 07:00 pile : demain, car l'échéance est strictement postérieure", () => {
      expect(parts(nextDueAt("daily", L(2026, 3, 10, 7, 0)))).toEqual([2026, 3, 11, 7, 0]);
    });
    it("après 07:00 : demain à 07:00", () => {
      expect(parts(nextDueAt("daily", L(2026, 3, 10, 15, 30)))).toEqual([2026, 3, 11, 7, 0]);
    });
    it("le 31 décembre à 23:59 : le 1er janvier suivant à 07:00", () => {
      expect(parts(nextDueAt("daily", L(2026, 12, 31, 23, 59)))).toEqual([2027, 1, 1, 7, 0]);
    });
    it("le 28 février d'une année bissextile : le 29 février", () => {
      expect(parts(nextDueAt("daily", L(2028, 2, 28, 8)))).toEqual([2028, 2, 29, 7, 0]);
    });
  });

  describe("hebdomadaire (lundi 07:00)", () => {
    it("depuis un lundi à 06:59 : ce lundi", () => {
      expect(parts(nextDueAt("weekly", L(2026, 3, 2, 6, 59)))).toEqual([2026, 3, 2, 7, 0]);
    });
    it("depuis un lundi à 07:00 : le lundi suivant", () => {
      expect(parts(nextDueAt("weekly", L(2026, 3, 2, 7, 0)))).toEqual([2026, 3, 9, 7, 0]);
    });
    it("depuis un dimanche : le lendemain lundi", () => {
      expect(parts(nextDueAt("weekly", L(2026, 3, 1, 20)))).toEqual([2026, 3, 2, 7, 0]);
    });
    it("depuis un mardi : le lundi suivant", () => {
      expect(parts(nextDueAt("weekly", L(2026, 3, 3, 9)))).toEqual([2026, 3, 9, 7, 0]);
    });
    it("est toujours un lundi à 07:00, pour toutes les heures de la semaine", () => {
      for (let j = 1; j <= 14; j++) {
        for (const h of [0, 6, 7, 12, 23]) {
          const d = nextDueAt("weekly", L(2026, 6, j, h))!;
          expect([d.getDay(), d.getHours(), d.getMinutes()]).toEqual([1, 7, 0]);
        }
      }
    });
    it("à cheval sur le 1er janvier : depuis le jeudi 31 décembre 2026, le lundi 4 janvier 2027", () => {
      expect(parts(nextDueAt("weekly", L(2026, 12, 31, 10)))).toEqual([2027, 1, 4, 7, 0]);
    });
    it("depuis le lundi 28 décembre 2026 à 07:00 : le lundi 4 janvier 2027", () => {
      expect(parts(nextDueAt("weekly", L(2026, 12, 28, 7, 0)))).toEqual([2027, 1, 4, 7, 0]);
    });
  });

  describe("mensuel (le 2 à 07:00)", () => {
    it("le 1er du mois : le 2 du même mois", () => {
      expect(parts(nextDueAt("monthly", L(2026, 3, 1, 12)))).toEqual([2026, 3, 2, 7, 0]);
    });
    it("le 2 à 06:59 : le 2 du même mois", () => {
      expect(parts(nextDueAt("monthly", L(2026, 3, 2, 6, 59)))).toEqual([2026, 3, 2, 7, 0]);
    });
    it("le 2 à 07:00 : le 2 du mois suivant", () => {
      expect(parts(nextDueAt("monthly", L(2026, 3, 2, 7, 0)))).toEqual([2026, 4, 2, 7, 0]);
    });
    it("le 15 : le 2 du mois suivant", () => {
      expect(parts(nextDueAt("monthly", L(2026, 3, 15, 10)))).toEqual([2026, 4, 2, 7, 0]);
    });
    it("le 31 janvier : le 2 février", () => {
      expect(parts(nextDueAt("monthly", L(2026, 1, 31, 10)))).toEqual([2026, 2, 2, 7, 0]);
    });
    it("le 15 février 2028 (bissextile) : le 2 mars", () => {
      expect(parts(nextDueAt("monthly", L(2028, 2, 15, 10)))).toEqual([2028, 3, 2, 7, 0]);
    });
    it("le 20 décembre 2026 : le 2 janvier 2027", () => {
      expect(parts(nextDueAt("monthly", L(2026, 12, 20, 10)))).toEqual([2027, 1, 2, 7, 0]);
    });
  });
});

describe("lastDueAt", () => {
  it("renvoie null sans planification", () => {
    expect(lastDueAt("none", L(2026, 3, 10, 12))).toBeNull();
  });

  describe("quotidien", () => {
    it("avant 07:00 : hier à 07:00", () => {
      expect(parts(lastDueAt("daily", L(2026, 3, 10, 6, 59)))).toEqual([2026, 3, 9, 7, 0]);
    });
    it("à 07:00 pile : aujourd'hui (borne comprise)", () => {
      expect(parts(lastDueAt("daily", L(2026, 3, 10, 7, 0)))).toEqual([2026, 3, 10, 7, 0]);
    });
    it("après 07:00 : aujourd'hui à 07:00", () => {
      expect(parts(lastDueAt("daily", L(2026, 3, 10, 18)))).toEqual([2026, 3, 10, 7, 0]);
    });
    it("le 1er janvier à 06:00 : le 31 décembre précédent à 07:00", () => {
      expect(parts(lastDueAt("daily", L(2027, 1, 1, 6)))).toEqual([2026, 12, 31, 7, 0]);
    });
  });

  describe("hebdomadaire", () => {
    it("depuis un lundi à 06:59 : le lundi précédent", () => {
      expect(parts(lastDueAt("weekly", L(2026, 3, 2, 6, 59)))).toEqual([2026, 2, 23, 7, 0]);
    });
    it("depuis un lundi à 07:00 : ce lundi (borne comprise)", () => {
      expect(parts(lastDueAt("weekly", L(2026, 3, 2, 7, 0)))).toEqual([2026, 3, 2, 7, 0]);
    });
    it("depuis un dimanche : le lundi de la même semaine", () => {
      expect(parts(lastDueAt("weekly", L(2026, 3, 1, 20)))).toEqual([2026, 2, 23, 7, 0]);
    });
    it("à cheval sur le 1er janvier : depuis le vendredi 1er janvier 2027, le lundi 28 décembre 2026", () => {
      expect(parts(lastDueAt("weekly", L(2027, 1, 1, 10)))).toEqual([2026, 12, 28, 7, 0]);
    });
  });

  describe("mensuel", () => {
    it("le 2 à 06:59 : le 2 du mois PRÉCÉDENT", () => {
      expect(parts(lastDueAt("monthly", L(2026, 3, 2, 6, 59)))).toEqual([2026, 2, 2, 7, 0]);
    });
    it("le 2 à 07:00 : ce jour même (borne comprise)", () => {
      expect(parts(lastDueAt("monthly", L(2026, 3, 2, 7, 0)))).toEqual([2026, 3, 2, 7, 0]);
    });
    it("le 1er du mois : le 2 du mois précédent", () => {
      expect(parts(lastDueAt("monthly", L(2026, 3, 1, 12)))).toEqual([2026, 2, 2, 7, 0]);
    });
    it("le 15 : le 2 du même mois", () => {
      expect(parts(lastDueAt("monthly", L(2026, 3, 15, 10)))).toEqual([2026, 3, 2, 7, 0]);
    });
    it("le 1er janvier : le 2 décembre de l'année précédente", () => {
      expect(parts(lastDueAt("monthly", L(2027, 1, 1, 10)))).toEqual([2026, 12, 2, 7, 0]);
    });
    it("le 15 mars 2028 (bissextile) : le 2 mars", () => {
      expect(parts(lastDueAt("monthly", L(2028, 3, 15, 10)))).toEqual([2028, 3, 2, 7, 0]);
    });
  });
});

describe("symétrie nextDueAt / lastDueAt", () => {
  const rythmes: ReportSchedule[] = ["daily", "weekly", "monthly"];

  it("pour des dates variées : next(last(t)) > t, et last(next(t)) = next(t)", () => {
    let verifies = 0;
    for (let jour = 0; jour < 1100; jour++) {
      for (const h of [0, 6, 7, 13, 23]) {
        const t = new Date(2026, 0, 1 + jour, h, h === 6 ? 59 : 0);
        for (const s of rythmes) {
          const dernier = lastDueAt(s, t)!;
          const prochain = nextDueAt(s, t)!;
          expect(dernier.getTime(), `${s} ${t.toString()}`).toBeLessThanOrEqual(t.getTime());
          expect(nextDueAt(s, dernier)!.getTime(), `${s} next(last) ${t.toString()}`).toBeGreaterThan(t.getTime());
          expect(prochain.getTime(), `${s} ${t.toString()}`).toBeGreaterThan(t.getTime());
          expect(lastDueAt(s, prochain)!.getTime(), `${s} last(next) ${t.toString()}`).toBe(prochain.getTime());
          verifies++;
        }
      }
    }
    expect(verifies).toBe(1100 * 5 * 3);
  });
});

describe("periodFor", () => {
  describe("last_month", () => {
    it("le 2 mars 2026 : février 2026 en entier", () => {
      expect(periodFor("last_month", L(2026, 3, 2, 7))).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    });
    it("le 2 mars 2028 : février bissextile jusqu'au 29", () => {
      expect(periodFor("last_month", L(2028, 3, 2, 7))).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    });
    it("le 2 janvier 2027 : décembre 2026 (changement d'année)", () => {
      expect(periodFor("last_month", L(2027, 1, 2, 7))).toEqual({ start: "2026-12-01", end: "2026-12-31" });
    });
    it("le 2 mai : avril, 30 jours", () => {
      const p = periodFor("last_month", L(2026, 5, 2, 7));
      expect(p).toEqual({ start: "2026-04-01", end: "2026-04-30" });
      expect(periodLength(p)).toBe(30);
    });
  });

  describe("last_week", () => {
    it("un lundi : la semaine d'avant, du lundi au dimanche", () => {
      expect(periodFor("last_week", L(2026, 3, 2, 7))).toEqual({ start: "2026-02-23", end: "2026-03-01" });
    });
    it("un dimanche : la semaine qui précède celle du dimanche", () => {
      expect(periodFor("last_week", L(2026, 3, 1, 12))).toEqual({ start: "2026-02-16", end: "2026-02-22" });
    });
    it("un mercredi : la semaine précédente complète", () => {
      expect(periodFor("last_week", L(2026, 3, 4, 12))).toEqual({ start: "2026-02-23", end: "2026-03-01" });
    });
    it("chevauchement d'année : le lundi 4 janvier 2027, du 28 décembre 2026 au 3 janvier 2027", () => {
      const p = periodFor("last_week", L(2027, 1, 4, 7));
      expect(p).toEqual({ start: "2026-12-28", end: "2027-01-03" });
      expect(periodLength(p)).toBe(7);
    });
  });

  describe("last_day", () => {
    it("la veille", () => {
      expect(periodFor("last_day", L(2026, 3, 10, 7))).toEqual({ start: "2026-03-09", end: "2026-03-09" });
    });
    it("le 1er mars 2026 : le 28 février", () => {
      expect(periodFor("last_day", L(2026, 3, 1, 7))).toEqual({ start: "2026-02-28", end: "2026-02-28" });
    });
    it("le 1er mars 2028 : le 29 février", () => {
      expect(periodFor("last_day", L(2028, 3, 1, 7))).toEqual({ start: "2028-02-29", end: "2028-02-29" });
    });
    it("le 1er janvier : le 31 décembre précédent", () => {
      expect(periodFor("last_day", L(2027, 1, 1, 7))).toEqual({ start: "2026-12-31", end: "2026-12-31" });
    });
  });

  describe("last_28_days", () => {
    it("28 jours exactement, qui finissent la veille", () => {
      const p = periodFor("last_28_days", L(2026, 3, 2, 7));
      expect(p).toEqual({ start: "2026-02-02", end: "2026-03-01" });
      expect(periodLength(p)).toBe(28);
    });
    it("à cheval sur l'année", () => {
      const p = periodFor("last_28_days", L(2027, 1, 10, 7));
      expect(p.end).toBe("2027-01-09");
      expect(periodLength(p)).toBe(28);
    });
  });

  it("ne comprend jamais le jour en cours, quel que soit le préréglage", () => {
    const at = L(2026, 7, 15, 23, 59);
    for (const preset of PERIOD_PRESETS) expect(periodFor(preset, at).end < "2026-07-15").toBe(true);
  });
});

describe("periodLength, previousPeriod, blockPeriod", () => {
  it("periodLength compte les bornes", () => {
    expect(periodLength({ start: "2026-03-01", end: "2026-03-01" })).toBe(1);
    expect(periodLength({ start: "2026-03-01", end: "2026-03-31" })).toBe(31);
  });

  it("previousPeriod : même durée, juste avant, sans trou ni chevauchement", () => {
    const p = { start: "2026-03-01", end: "2026-03-31" };
    const prev = previousPeriod(p);
    expect(prev).toEqual({ start: "2026-01-29", end: "2026-02-28" });
    expect(periodLength(prev)).toBe(periodLength(p));
    expect(periodLength({ start: prev.end, end: p.start })).toBe(2); // jours consécutifs : fin veille du début
  });

  it("previousPeriod d'une journée seule : la veille", () => {
    expect(previousPeriod({ start: "2026-03-01", end: "2026-03-01" })).toEqual({ start: "2026-02-28", end: "2026-02-28" });
  });

  it("previousPeriod enchaînée sans trou", () => {
    const p = { start: "2027-01-01", end: "2027-01-07" };
    const prev = previousPeriod(p);
    expect(prev).toEqual({ start: "2026-12-25", end: "2026-12-31" });
  });

  describe("blockPeriod", () => {
    const rapport = { start: "2026-02-01", end: "2026-02-28" };
    it("report : inchangée", () => {
      expect(blockPeriod("report", rapport)).toEqual(rapport);
    });
    it("last_7_days : finit à la fin du rapport et dure 7 jours", () => {
      const p = blockPeriod("last_7_days", rapport);
      expect(p).toEqual({ start: "2026-02-22", end: "2026-02-28" });
      expect(periodLength(p)).toBe(7);
    });
    it("last_28_days et last_90_days : durées exactes, même avant le début du rapport", () => {
      const p28 = blockPeriod("last_28_days", rapport);
      expect(p28).toEqual({ start: "2026-02-01", end: "2026-02-28" });
      expect(periodLength(p28)).toBe(28);
      const p90 = blockPeriod("last_90_days", rapport);
      expect(p90.end).toBe("2026-02-28");
      expect(periodLength(p90)).toBe(90);
      expect(p90.start < rapport.start).toBe(true);
    });
    it("couvre tous les choix de période", () => {
      for (const choix of BLOCK_PERIODS) expect(blockPeriod(choix, rapport).end).toBe("2026-02-28");
    });
  });
});

describe("dueRunFor", () => {
  const base = { id: "rep1", schedule: "monthly" as ReportSchedule, periodPreset: "last_month" as const };

  it("rapport créé APRÈS la dernière échéance : null", () => {
    expect(dueRunFor({ ...base, createdAt: L(2026, 4, 3, 9) }, L(2026, 4, 5, 9))).toBeNull();
  });

  it("rapport créé exactement à l'échéance : null (pas de rattrapage)", () => {
    expect(dueRunFor({ ...base, createdAt: L(2026, 4, 2, 7, 0) }, L(2026, 4, 5, 9))).toBeNull();
  });

  it("rapport créé avant la dernière échéance : { dueAt, period, dedupKey }", () => {
    const run = dueRunFor({ ...base, createdAt: L(2026, 3, 10, 9) }, L(2026, 4, 5, 9));
    expect(run).not.toBeNull();
    expect(parts(run!.dueAt)).toEqual([2026, 4, 2, 7, 0]);
    expect(run!.period).toEqual({ start: "2026-03-01", end: "2026-03-31" });
    expect(run!.dedupKey).toBe(reportRunKey("rep1", run!.period));
  });

  it("worker arrêté plusieurs mois : une seule production, celle de la DERNIÈRE échéance", () => {
    const run = dueRunFor({ ...base, createdAt: L(2026, 1, 5, 9) }, L(2026, 8, 20, 9));
    expect(parts(run!.dueAt)).toEqual([2026, 8, 2, 7, 0]);
    expect(run!.period).toEqual({ start: "2026-07-01", end: "2026-07-31" });
  });

  it("worker arrêté plusieurs jours (quotidien) : seule la veille de la dernière échéance", () => {
    const run = dueRunFor(
      { id: "rep2", schedule: "daily", periodPreset: "last_day", createdAt: L(2026, 3, 1, 9) },
      L(2026, 3, 10, 12),
    );
    expect(parts(run!.dueAt)).toEqual([2026, 3, 10, 7, 0]);
    expect(run!.period).toEqual({ start: "2026-03-09", end: "2026-03-09" });
  });

  it("hebdomadaire : la semaine précédant le lundi d'échéance", () => {
    const run = dueRunFor(
      { id: "rep3", schedule: "weekly", periodPreset: "last_week", createdAt: L(2026, 2, 1, 9) },
      L(2026, 3, 4, 12),
    );
    expect(parts(run!.dueAt)).toEqual([2026, 3, 2, 7, 0]);
    expect(run!.period).toEqual({ start: "2026-02-23", end: "2026-03-01" });
  });

  it("planification none : null", () => {
    expect(dueRunFor({ ...base, schedule: "none", createdAt: L(2020, 1, 1) }, L(2026, 4, 5))).toBeNull();
  });

  it("deux appels sur la même période donnent la même clé de déduplication", () => {
    const a = dueRunFor({ ...base, createdAt: L(2026, 3, 10, 9) }, L(2026, 4, 5, 9));
    const b = dueRunFor({ ...base, createdAt: L(2026, 3, 10, 9) }, L(2026, 4, 20, 9));
    expect(a!.dedupKey).toBe(b!.dedupKey);
  });

  describe("reportRunKey", () => {
    const p = { start: "2026-03-01", end: "2026-03-31" };
    it("est stable", () => {
      expect(reportRunKey("abc", p)).toBe(reportRunKey("abc", { ...p }));
      expect(reportRunKey("abc", p)).toBe("report:abc:2026-03-01:2026-03-31");
    });
    it("dépend de l'identifiant et de la période", () => {
      expect(reportRunKey("abc", p)).not.toBe(reportRunKey("abd", p));
      expect(reportRunKey("abc", p)).not.toBe(reportRunKey("abc", { start: "2026-03-01", end: "2026-03-30" }));
      expect(reportRunKey("abc", p)).not.toBe(reportRunKey("abc", { start: "2026-03-02", end: "2026-03-31" }));
    });
  });

  it("DEFAULT_PRESET_FOR_SCHEDULE", () => {
    expect(DEFAULT_PRESET_FOR_SCHEDULE).toEqual({ none: "last_month", daily: "last_day", weekly: "last_week", monthly: "last_month" });
    expect(Object.keys(DEFAULT_PRESET_FOR_SCHEDULE).sort()).toEqual([...REPORT_SCHEDULES].sort());
  });
});

describe("catalogue des sources", () => {
  it("chaque source a au moins une mesure et une dimension ; « date » partout sauf Originalité et Visibilité dans les IA", () => {
    const sansDate = ["originality", "ai_visibility"];
    for (const s of REPORT_SOURCES) {
      expect(SOURCE_MEASURES[s].length, s).toBeGreaterThan(0);
      expect(SOURCE_DIMENSIONS[s].length, s).toBeGreaterThan(0);
      expect(SOURCE_DIMENSIONS[s].some((d) => d.id === "date"), s).toBe(!sansDate.includes(s));
    }
  });

  it("les trois sources de la phase 3 : libellés, mesures et dimensions", () => {
    expect(REPORT_SOURCES).toHaveLength(11);
    expect(REPORT_SOURCE_LABELS.originality).toBe("Originalité");
    expect(REPORT_SOURCE_LABELS.ai_visibility).toBe("Visibilité dans les IA");
    expect(REPORT_SOURCE_LABELS.backlinks).toBe("Liens entrants");
    expect(SOURCE_MEASURES.originality.map((m) => m.id)).toEqual([
      "avg_score", "texts_analyzed", "texts_below_60", "passages_copied", "pages_analyzed", "pages_with_duplicates", "page_avg_score", "page_duplicates",
    ]);
    expect(SOURCE_MEASURES.ai_visibility.map((m) => [m.id, m.unit])).toEqual([["citation_rate", "percent"], ["answers", "count"], ["mentions", "count"]]);
    expect(SOURCE_MEASURES.backlinks.map((m) => m.id)).toEqual(["total_backlinks", "referring_domains", "dofollow", "nofollow"]);
    expect(SOURCE_DIMENSIONS.originality.map((d) => d.id)).toEqual(["document", "page", "level"]);
    expect(SOURCE_DIMENSIONS.ai_visibility.map((d) => d.id)).toEqual(["model", "prompt"]);
    expect(SOURCE_DIMENSIONS.backlinks.map((d) => d.id)).toEqual(["domain", "date"]);
    expect(measureDef("originality", "texts_below_60")?.lowerIsBetter).toBe(true);
  });

  it("bar et anneau refusent la dimension « date » de Liens entrants ; l'anneau refuse un taux", () => {
    expect(reportBlockSchema.safeParse({ type: "bar", id: "b", source: "backlinks", measure: "total_backlinks", dimension: "date" }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ type: "donut", id: "d", source: "backlinks", measure: "total_backlinks", dimension: "date" }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ type: "donut", id: "d", source: "ai_visibility", measure: "citation_rate", dimension: "model" }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ type: "donut", id: "d", source: "originality", measure: "texts_analyzed", dimension: "level" }).success).toBe(true);
    expect(reportBlockSchema.safeParse({ type: "table", id: "t", source: "originality", dimension: "date", measures: ["avg_score"] }).success).toBe(false);
  });

  it("aucun identifiant de mesure ni de dimension en double dans une source", () => {
    for (const s of REPORT_SOURCES) {
      const mesures = SOURCE_MEASURES[s].map((m) => m.id);
      const dims = SOURCE_DIMENSIONS[s].map((d) => d.id);
      expect(new Set(mesures).size, `mesures ${s}`).toBe(mesures.length);
      expect(new Set(dims).size, `dimensions ${s}`).toBe(dims.length);
    }
  });

  it("measureDef et dimensionDef", () => {
    expect(measureDef("gsc", "clicks")?.unit).toBe("count");
    expect(measureDef("gsc", "position")?.lowerIsBetter).toBe(true);
    expect(measureDef("gsc", "sessions")).toBeNull();
    expect(dimensionDef("gsc", "query")?.label).toBe("Requête");
    expect(dimensionDef("ga4", "query")).toBeNull();
  });
});

describe("modèles prêts", () => {
  it("les 6 modèles existent", () => {
    expect(Object.keys(REPORT_TEMPLATES).sort()).toEqual([...READY_TEMPLATE_IDS].sort());
    expect(READY_TEMPLATE_IDS).toHaveLength(6);
    expect(READY_TEMPLATE_IDS[5]).toBe("content");
  });

  it("le modèle « Contenu et originalité » : blocs, tri et rythme", () => {
    const m = REPORT_TEMPLATES.content;
    expect(m).toMatchObject({ name: "Contenu et originalité", schedule: "monthly", periodPreset: "last_month" });
    expect(m.description).toContain("originalité");
    expect(m.blocks[0]).toMatchObject({ type: "heading", level: 1, text: "Contenu et originalité" });
    const textes = m.blocks.find((b) => b.id === "t-table-textes");
    expect(textes).toMatchObject({ type: "table", source: "originality", dimension: "document", measures: ["avg_score", "passages_copied"], sortBy: "avg_score", sortDir: "asc", limit: 10, title: "Textes les moins originaux" });
    const pages = m.blocks.find((b) => b.id === "t-table-pages");
    expect(pages).toMatchObject({ type: "table", dimension: "page", measures: ["page_duplicates", "page_avg_score"], sortBy: "page_duplicates", sortDir: "desc", limit: 10, title: "Pages avec doublons" });
    expect(m.blocks.filter((b) => b.type === "heading").map((b) => (b.type === "heading" ? b.text : ""))).toEqual(["Contenu et originalité", "Textes de la rédaction", "Pages publiées"]);
    expect(m.blocks.length).toBeLessThanOrEqual(40);
    expect(REPORT_TEMPLATE_LABELS.content).toBe("Contenu et originalité");
    expect(resolveReportCreate({ name: "x", template: "content", recipients: [], autoSend: true })).toMatchObject({ schedule: "monthly", periodPreset: "last_month" });
    expect(parseReportBlocks(JSON.stringify(templateBlocks("content")))).toHaveLength(m.blocks.length);
  });

  for (const id of READY_TEMPLATE_IDS) {
    describe(`modèle « ${id} »`, () => {
      const modele = REPORT_TEMPLATES[id];

      it("a au moins un bloc et son identifiant est cohérent", () => {
        expect(modele.id).toBe(id);
        expect(modele.blocks.length).toBeGreaterThan(0);
      });

      it("ses blocs passent reportBlocksSchema", () => {
        const r = reportBlocksSchema.safeParse(modele.blocks);
        expect(r.success, r.success ? "" : JSON.stringify(r.error.issues)).toBe(true);
      });

      it("ses identifiants de blocs sont uniques", () => {
        const ids = modele.blocks.map((b) => b.id);
        expect(new Set(ids).size).toBe(ids.length);
      });

      it("toutes les sources, mesures et dimensions utilisées existent au catalogue", () => {
        for (const b of modele.blocks) {
          if (!isDataBlock(b)) continue;
          expect(REPORT_SOURCES as readonly string[], b.id).toContain(b.source);
          const mesures = b.type === "table" || b.type === "line" ? b.measures : [b.measure];
          for (const m of mesures) expect(measureDef(b.source, m), `${b.id} ${m}`).not.toBeNull();
          if (b.type === "table" || b.type === "bar" || b.type === "donut") {
            expect(dimensionDef(b.source, b.dimension), `${b.id} ${b.dimension}`).not.toBeNull();
          }
        }
      });

      it("a un rythme et une période valides", () => {
        expect(REPORT_SCHEDULES as readonly string[]).toContain(modele.schedule);
        expect(PERIOD_PRESETS as readonly string[]).toContain(modele.periodPreset);
      });
    });
  }

  it("templateBlocks('custom') renvoie une liste vide", () => {
    expect(templateBlocks("custom")).toEqual([]);
  });

  it("templateBlocks renvoie une COPIE : la modifier ne touche pas le modèle", () => {
    const copie = templateBlocks("monthly");
    expect(copie).toEqual(REPORT_TEMPLATES.monthly.blocks);
    const avant = JSON.stringify(REPORT_TEMPLATES.monthly.blocks);
    copie[0].id = "modifie";
    copie.pop();
    const premier = copie.find((b) => b.type === "metric");
    if (premier && premier.type === "metric") premier.measure = "zzz";
    expect(JSON.stringify(REPORT_TEMPLATES.monthly.blocks)).toBe(avant);
    expect(templateBlocks("monthly")).not.toBe(REPORT_TEMPLATES.monthly.blocks);
  });

  it("REPORT_TEMPLATE_LABELS couvre les 7 identifiants", () => {
    expect(Object.keys(REPORT_TEMPLATE_LABELS).sort()).toEqual([...REPORT_TEMPLATE_IDS].sort());
    expect(REPORT_TEMPLATE_IDS).toHaveLength(7);
    for (const id of REPORT_TEMPLATE_IDS) expect(REPORT_TEMPLATE_LABELS[id].length).toBeGreaterThan(0);
  });
});

describe("schémas de blocs : cas nominaux et défauts", () => {
  it("metric : défauts period 'report' et compare true", () => {
    const b = reportBlockSchema.parse({ type: "metric", id: "m1", source: "gsc", measure: "clicks" });
    expect(b).toMatchObject({ period: "report", compare: true });
  });

  it("table : défauts sortDir 'desc' et limit 10", () => {
    const b = reportBlockSchema.parse({ type: "table", id: "t1", source: "gsc", dimension: "query", measures: ["clicks", "ctr"], sortBy: "ctr" });
    expect(b).toMatchObject({ period: "report", sortDir: "desc", limit: 10, sortBy: "ctr" });
  });

  it("line : défaut compare false", () => {
    const b = reportBlockSchema.parse({ type: "line", id: "l1", source: "gsc", measures: ["clicks", "impressions", "ctr"] });
    expect(b).toMatchObject({ period: "report", compare: false });
  });

  it("bar : défaut limit 8", () => {
    const b = reportBlockSchema.parse({ type: "bar", id: "b1", source: "gsc", measure: "clicks", dimension: "country" });
    expect(b).toMatchObject({ period: "report", limit: 8 });
  });

  it("donut : défaut limit 6", () => {
    const b = reportBlockSchema.parse({ type: "donut", id: "d1", source: "gsc", measure: "clicks", dimension: "device" });
    expect(b).toMatchObject({ period: "report", limit: 6 });
  });

  it("heading : défaut level 2, texte rogné", () => {
    const b = reportBlockSchema.parse({ type: "heading", id: "h1", text: "  Titre  " });
    expect(b).toMatchObject({ level: 2, text: "Titre" });
  });

  it("text : cas nominal", () => {
    expect(reportBlockSchema.safeParse({ type: "text", id: "x1", text: "Bonjour" }).success).toBe(true);
  });

  it("chaque période de bloc est acceptée", () => {
    for (const period of BLOCK_PERIODS) {
      expect(reportBlockSchema.safeParse({ type: "metric", id: "m1", source: "gsc", measure: "clicks", period }).success, period).toBe(true);
    }
    expect(reportBlockSchema.safeParse({ type: "metric", id: "m1", source: "gsc", measure: "clicks", period: "last_year" }).success).toBe(false);
  });

  it("un titre de bloc de plus de 100 caractères est refusé", () => {
    expect(reportBlockSchema.safeParse({ type: "metric", id: "m1", source: "gsc", measure: "clicks", title: "a".repeat(100) }).success).toBe(true);
    expect(reportBlockSchema.safeParse({ type: "metric", id: "m1", source: "gsc", measure: "clicks", title: "a".repeat(101) }).success).toBe(false);
  });
});

describe("schémas de blocs : refus", () => {
  const refuse = (v: unknown) => expect(reportBlockSchema.safeParse(v).success).toBe(false);
  const metric = { type: "metric", id: "m1", source: "gsc", measure: "clicks" };
  const table = { type: "table", id: "t1", source: "gsc", dimension: "query", measures: ["clicks"] };

  it("source hors catalogue", () => {
    refuse({ ...metric, source: "bing" });
  });
  it("mesure hors catalogue (gsc + sessions)", () => {
    refuse({ ...metric, measure: "sessions" });
  });
  it("mesure d'une autre source, dans un tableau et une courbe aussi", () => {
    refuse({ ...table, measures: ["clicks", "sessions"] });
    refuse({ type: "line", id: "l1", source: "ga4", measures: ["clicks"] });
  });
  it("dimension inconnue pour la source", () => {
    refuse({ ...table, dimension: "keyword" });
    refuse({ type: "bar", id: "b1", source: "gsc", measure: "clicks", dimension: "domain" });
  });
  it("tableau avec 0 ou 5 mesures", () => {
    refuse({ ...table, measures: [] });
    refuse({ ...table, source: "ranks", dimension: "keyword", measures: ["avg_position", "keywords_tracked", "top3", "top10", "top100"] });
  });
  it("tableau avec 4 mesures : accepté", () => {
    expect(reportBlockSchema.safeParse({ ...table, measures: ["clicks", "impressions", "ctr", "position"] }).success).toBe(true);
  });
  it("mesure en double", () => {
    refuse({ ...table, measures: ["clicks", "clicks"] });
    refuse({ type: "line", id: "l1", source: "gsc", measures: ["clicks", "clicks"] });
  });
  it("sortBy hors des mesures du tableau", () => {
    refuse({ ...table, sortBy: "impressions" });
  });
  it("limit hors bornes", () => {
    refuse({ ...table, limit: 0 });
    refuse({ ...table, limit: 51 });
    refuse({ ...table, limit: 1.5 });
    expect(reportBlockSchema.safeParse({ ...table, limit: 50 }).success).toBe(true);
    refuse({ type: "bar", id: "b1", source: "gsc", measure: "clicks", dimension: "country", limit: 21 });
    refuse({ type: "bar", id: "b1", source: "gsc", measure: "clicks", dimension: "country", limit: 0 });
    refuse({ type: "donut", id: "d1", source: "gsc", measure: "clicks", dimension: "device", limit: 1 });
    refuse({ type: "donut", id: "d1", source: "gsc", measure: "clicks", dimension: "device", limit: 9 });
  });
  it("bar et donut avec la dimension 'date'", () => {
    refuse({ type: "bar", id: "b1", source: "gsc", measure: "clicks", dimension: "date" });
    refuse({ type: "donut", id: "d1", source: "gsc", measure: "clicks", dimension: "date" });
  });
  it("donut avec une mesure qui n'est pas un nombre (ctr, position)", () => {
    refuse({ type: "donut", id: "d1", source: "gsc", measure: "ctr", dimension: "device" });
    refuse({ type: "donut", id: "d1", source: "gsc", measure: "position", dimension: "device" });
  });
  it("courbe avec 0 ou 4 mesures", () => {
    refuse({ type: "line", id: "l1", source: "gsc", measures: ["clicks", "impressions", "ctr", "position"] });
    refuse({ type: "line", id: "l1", source: "gsc", measures: [] });
  });
  it("champ inconnu (schéma strict)", () => {
    refuse({ ...metric, couleur: "rouge" });
    refuse({ type: "heading", id: "h1", text: "x", extra: 1 });
  });
  it("type de bloc inconnu", () => {
    refuse({ type: "carte", id: "c1" });
  });
  it("identifiant de bloc invalide", () => {
    refuse({ ...metric, id: "" });
    refuse({ ...metric, id: "a b" });
    refuse({ ...metric, id: "é" });
    refuse({ ...metric, id: "a".repeat(41) });
    expect(reportBlockSchema.safeParse({ ...metric, id: "a".repeat(40) }).success).toBe(true);
    expect(reportBlockSchema.safeParse({ ...metric, id: "A_b-9" }).success).toBe(true);
  });
  it("texte et titre vides ou trop longs", () => {
    refuse({ type: "text", id: "x1", text: "   " });
    refuse({ type: "text", id: "x1", text: "a".repeat(5001) });
    expect(reportBlockSchema.safeParse({ type: "text", id: "x1", text: "a".repeat(5000) }).success).toBe(true);
    refuse({ type: "heading", id: "h1", text: "" });
    refuse({ type: "heading", id: "h1", text: "a".repeat(151) });
    refuse({ type: "heading", id: "h1", text: "x", level: 4 });
  });
});

describe("bloc image", () => {
  const image = { type: "image", id: "i1", alt: "Logo" };

  it("logo de la structure : valide sans données", () => {
    expect(reportBlockSchema.safeParse({ ...image, source: "branding_logo" }).success).toBe(true);
  });
  it("logo de la structure avec des données : refusé", () => {
    expect(reportBlockSchema.safeParse({ ...image, source: "branding_logo", mime: "image/png", data: PNG }).success).toBe(false);
  });
  it("upload avec un vrai PNG minimal : valide", () => {
    expect(base64ByteLength(PNG)).not.toBeNull();
    const r = reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/png", data: PNG });
    expect(r.success, r.success ? "" : JSON.stringify(r.error.issues)).toBe(true);
  });
  it("upload sans données ou sans type : refusé", () => {
    expect(reportBlockSchema.safeParse({ ...image, source: "upload" }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/png" }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", data: PNG }).success).toBe(false);
  });
  it("upload dont les données ne sont pas du PNG : refusé", () => {
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/png", data: svgB64("<svg></svg>") }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/png", data: "pas du base64 !" }).success).toBe(false);
  });
  it("upload JPEG : signature /9j/ exigée", () => {
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/jpeg", data: "/9j/4AAQ" }).success).toBe(true);
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/jpeg", data: PNG }).success).toBe(false);
  });
  it("SVG non accepté comme image de rapport", () => {
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/svg+xml", data: svgB64("<svg></svg>") }).success).toBe(false);
  });
  it("data trop grande (> 300 Ko décodés) : refusé ; 300 Ko pile : accepté", () => {
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/png", data: fakePng(MAX_LOGO_BYTES) }).success).toBe(true);
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/png", data: fakePng(MAX_LOGO_BYTES + 3) }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ ...image, source: "upload", mime: "image/png", data: fakePng(MAX_LOGO_BYTES * 2) }).success).toBe(false);
  });
  it("texte alternatif obligatoire et origine connue", () => {
    expect(reportBlockSchema.safeParse({ type: "image", id: "i1", alt: " ", source: "branding_logo" }).success).toBe(false);
    expect(reportBlockSchema.safeParse({ ...image, source: "url" }).success).toBe(false);
  });
});

describe("reportBlocksSchema", () => {
  const heading = (i: number): ReportBlock => ({ type: "heading", id: `h${i}`, text: `Titre ${i}`, level: 2 });
  const upload = (i: number) => ({ type: "image", id: `img${i}`, alt: "Image", source: "upload", mime: "image/png", data: PNG });

  it("accepte 40 blocs, refuse 41", () => {
    expect(reportBlocksSchema.safeParse(Array.from({ length: 40 }, (_, i) => heading(i))).success).toBe(true);
    expect(reportBlocksSchema.safeParse(Array.from({ length: 41 }, (_, i) => heading(i))).success).toBe(false);
  });
  it("accepte la liste vide", () => {
    expect(reportBlocksSchema.safeParse([]).success).toBe(true);
  });
  it("refuse des identifiants dupliqués", () => {
    expect(reportBlocksSchema.safeParse([heading(1), heading(1)]).success).toBe(false);
  });
  it("accepte 3 images ajoutées, en refuse 4", () => {
    expect(reportBlocksSchema.safeParse([upload(1), upload(2), upload(3)]).success).toBe(true);
    expect(reportBlocksSchema.safeParse([upload(1), upload(2), upload(3), upload(4)]).success).toBe(false);
  });
  it("les logos de la structure ne comptent pas dans la limite d'images ajoutées", () => {
    const logos = [1, 2, 3, 4].map((i) => ({ type: "image", id: `logo${i}`, alt: "Logo", source: "branding_logo" }));
    expect(reportBlocksSchema.safeParse([upload(1), upload(2), upload(3), ...logos]).success).toBe(true);
  });
});

describe("parseReportBlocks", () => {
  it("renvoie [] sans exception pour du JSON invalide, null, vide ou hors format", () => {
    expect(parseReportBlocks(undefined)).toEqual([]);
    expect(parseReportBlocks(null)).toEqual([]);
    expect(parseReportBlocks("")).toEqual([]);
    expect(parseReportBlocks("{pas du json")).toEqual([]);
    expect(parseReportBlocks("null")).toEqual([]);
    expect(parseReportBlocks('{"a":1}')).toEqual([]);
    expect(parseReportBlocks('[{"type":"inconnu"}]')).toEqual([]);
    expect(parseReportBlocks('[{"type":"metric","id":"m","source":"gsc","measure":"sessions"}]')).toEqual([]);
  });
  it("relit une liste valide et applique les défauts", () => {
    const blocs = parseReportBlocks(JSON.stringify([{ type: "metric", id: "m1", source: "gsc", measure: "clicks" }]));
    expect(blocs).toHaveLength(1);
    expect(blocs[0]).toMatchObject({ type: "metric", period: "report", compare: true });
  });
  it("relit les blocs d'un modèle sérialisé", () => {
    expect(parseReportBlocks(JSON.stringify(REPORT_TEMPLATES.gsc.blocks))).toHaveLength(REPORT_TEMPLATES.gsc.blocks.length);
  });
});

describe("isDataBlock et dataBlockTitle", () => {
  const parse = (v: unknown) => reportBlockSchema.parse(v);

  it("isDataBlock : vrai pour les 5 blocs de données, faux pour la mise en page", () => {
    expect(isDataBlock(parse({ type: "metric", id: "a", source: "gsc", measure: "clicks" }))).toBe(true);
    expect(isDataBlock(parse({ type: "table", id: "b", source: "gsc", dimension: "query", measures: ["clicks"] }))).toBe(true);
    expect(isDataBlock(parse({ type: "line", id: "c", source: "gsc", measures: ["clicks"] }))).toBe(true);
    expect(isDataBlock(parse({ type: "bar", id: "d", source: "gsc", measure: "clicks", dimension: "country" }))).toBe(true);
    expect(isDataBlock(parse({ type: "donut", id: "e", source: "gsc", measure: "clicks", dimension: "device" }))).toBe(true);
    expect(isDataBlock(parse({ type: "heading", id: "f", text: "x" }))).toBe(false);
    expect(isDataBlock(parse({ type: "text", id: "g", text: "x" }))).toBe(false);
    expect(isDataBlock(parse({ type: "image", id: "h", alt: "x", source: "branding_logo" }))).toBe(false);
  });

  it("dataBlockTitle : titre explicite en priorité", () => {
    const b = parse({ type: "metric", id: "a", source: "gsc", measure: "clicks", title: "Mes clics" });
    if (!isDataBlock(b)) throw new Error("bloc de données attendu");
    expect(dataBlockTitle(b)).toBe("Mes clics");
  });

  it("dataBlockTitle : sinon le libellé de la mesure, des mesures ou de la dimension", () => {
    const titre = (v: unknown) => {
      const b = parse(v);
      if (!isDataBlock(b)) throw new Error("bloc de données attendu");
      return dataBlockTitle(b);
    };
    expect(titre({ type: "metric", id: "a", source: "gsc", measure: "clicks" })).toBe("Clics");
    expect(titre({ type: "bar", id: "d", source: "gsc", measure: "impressions", dimension: "country" })).toBe("Impressions");
    expect(titre({ type: "donut", id: "e", source: "gsc", measure: "clicks", dimension: "device" })).toBe("Clics");
    expect(titre({ type: "line", id: "c", source: "gsc", measures: ["clicks", "impressions"] })).toBe("Clics, Impressions");
    expect(titre({ type: "table", id: "b", source: "gsc", dimension: "query", measures: ["clicks"] })).toBe("Search Console par requête");
  });

  it("dataBlockTitle : un titre vide (espaces) retombe sur la mesure", () => {
    const b = parse({ type: "metric", id: "a", source: "gsc", measure: "clicks", title: "   " });
    if (!isDataBlock(b)) throw new Error("bloc de données attendu");
    expect(dataBlockTitle(b)).toBe("Clics");
  });
});

describe("reportCreateSchema", () => {
  it("applique les défauts : template custom, recipients [], autoSend true", () => {
    const r = reportCreateSchema.parse({ name: "Mon rapport" });
    expect(r).toMatchObject({ name: "Mon rapport", template: "custom", recipients: [], autoSend: true });
    expect(r.blocks).toBeUndefined();
    expect(r.schedule).toBeUndefined();
    expect(r.periodPreset).toBeUndefined();
  });
  it("refuse un nom vide ou trop long, rogne le nom", () => {
    expect(reportCreateSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(reportCreateSchema.safeParse({ name: "a".repeat(121) }).success).toBe(false);
    expect(reportCreateSchema.parse({ name: "  Rapport  " }).name).toBe("Rapport");
  });
  it("refuse les e-mails invalides", () => {
    expect(reportCreateSchema.safeParse({ name: "R", recipients: ["pas-un-email"] }).success).toBe(false);
    expect(reportCreateSchema.safeParse({ name: "R", recipients: ["a@b.fr", "@x"] }).success).toBe(false);
  });
  it("dédoublonne et met en minuscules", () => {
    const r = reportCreateSchema.parse({ name: "R", recipients: ["Jean@Exemple.FR", "jean@exemple.fr", "ANNE@exemple.fr"] });
    expect(r.recipients).toEqual(["jean@exemple.fr", "anne@exemple.fr"]);
  });
  it("accepte 20 destinataires, en refuse 21", () => {
    const liste = (n: number) => Array.from({ length: n }, (_, i) => `u${i}@exemple.fr`);
    expect(reportCreateSchema.safeParse({ name: "R", recipients: liste(20) }).success).toBe(true);
    expect(reportCreateSchema.safeParse({ name: "R", recipients: liste(21) }).success).toBe(false);
  });
  it("refuse un champ inconnu, un modèle inconnu, un rythme inconnu, une période inconnue", () => {
    expect(reportCreateSchema.safeParse({ name: "R", extra: 1 }).success).toBe(false);
    expect(reportCreateSchema.safeParse({ name: "R", template: "inconnu" }).success).toBe(false);
    expect(reportCreateSchema.safeParse({ name: "R", schedule: "hourly" }).success).toBe(false);
    expect(reportCreateSchema.safeParse({ name: "R", periodPreset: "last_year" }).success).toBe(false);
  });
  it("valide les blocs fournis", () => {
    expect(reportCreateSchema.safeParse({ name: "R", blocks: [{ type: "metric", id: "m", source: "gsc", measure: "sessions" }] }).success).toBe(false);
  });
});

describe("resolveReportCreate", () => {
  const resolve = (v: unknown) => resolveReportCreate(reportCreateSchema.parse(v));

  it("modèle monthly : blocs du modèle, rythme monthly, préréglage last_month", () => {
    const r = resolve({ name: "R", template: "monthly" });
    expect(r.blocks).toEqual(REPORT_TEMPLATES.monthly.blocks);
    expect(r.blocks).not.toBe(REPORT_TEMPLATES.monthly.blocks);
    expect(r.schedule).toBe("monthly");
    expect(r.periodPreset).toBe("last_month");
  });
  it("custom : blocs vides, rythme none, préréglage last_month", () => {
    const r = resolve({ name: "R" });
    expect(r.template).toBe("custom");
    expect(r.blocks).toEqual([]);
    expect(r.schedule).toBe("none");
    expect(r.periodPreset).toBe("last_month");
    expect(r.senderAccountId).toBeNull();
    expect(r.autoSend).toBe(true);
    expect(r.recipients).toEqual([]);
  });
  it("modèle audit : pas d'envoi planifié", () => {
    expect(resolve({ name: "R", template: "audit" }).schedule).toBe("none");
  });
  it("rythme weekly explicite sans préréglage : last_week", () => {
    expect(resolve({ name: "R", schedule: "weekly" }).periodPreset).toBe("last_week");
    expect(resolve({ name: "R", schedule: "daily" }).periodPreset).toBe("last_day");
  });
  it("rythme explicite sur un modèle : le préréglage suit le rythme choisi, pas celui du modèle", () => {
    const r = resolve({ name: "R", template: "monthly", schedule: "weekly" });
    expect(r.schedule).toBe("weekly");
    expect(r.periodPreset).toBe("last_week");
  });
  it("préréglage explicite : prioritaire", () => {
    expect(resolve({ name: "R", schedule: "weekly", periodPreset: "last_28_days" }).periodPreset).toBe("last_28_days");
  });
  it("blocs fournis prioritaires sur ceux du modèle", () => {
    const blocs = [{ type: "heading", id: "mon-titre", text: "Mon titre" }];
    const r = resolve({ name: "R", template: "monthly", blocks: blocs });
    expect(r.blocks).toHaveLength(1);
    expect(r.blocks[0]).toMatchObject({ id: "mon-titre", type: "heading", level: 2 });
  });
  it("blocs vides fournis explicitement : respectés (pas ceux du modèle)", () => {
    expect(resolve({ name: "R", template: "monthly", blocks: [] }).blocks).toEqual([]);
  });
  it("expéditeur, destinataires et envoi automatique repris", () => {
    const r = resolve({ name: "R", senderAccountId: "acc1", recipients: ["A@B.fr"], autoSend: false });
    expect(r).toMatchObject({ senderAccountId: "acc1", recipients: ["a@b.fr"], autoSend: false });
  });
});

describe("reportUpdateSchema", () => {
  it("accepte une mise à jour partielle", () => {
    expect(reportUpdateSchema.safeParse({ name: "Nouveau nom" }).success).toBe(true);
    expect(reportUpdateSchema.safeParse({ autoSend: false }).success).toBe(true);
    expect(reportUpdateSchema.safeParse({ senderAccountId: null }).success).toBe(true);
    expect(reportUpdateSchema.safeParse({ blocks: [], schedule: "daily" }).success).toBe(true);
  });
  it("refuse un objet vide", () => {
    expect(reportUpdateSchema.safeParse({}).success).toBe(false);
  });
  it("refuse un champ inconnu, dont template (le modèle d'origine n'est pas modifiable)", () => {
    expect(reportUpdateSchema.safeParse({ template: "gsc" }).success).toBe(false);
    expect(reportUpdateSchema.safeParse({ name: "x", foo: 1 }).success).toBe(false);
  });
  it("applique les mêmes contrôles que la création", () => {
    expect(reportUpdateSchema.safeParse({ name: "" }).success).toBe(false);
    expect(reportUpdateSchema.safeParse({ recipients: ["invalide"] }).success).toBe(false);
    expect(reportUpdateSchema.parse({ recipients: ["A@B.fr", "a@b.fr"] }).recipients).toEqual(["a@b.fr"]);
    expect(reportUpdateSchema.safeParse({ schedule: "hourly" }).success).toBe(false);
  });
});

describe("reportSummaryUpdateSchema", () => {
  it("accepte un résumé et le rogne", () => {
    expect(reportSummaryUpdateSchema.parse({ summary: "  Bon mois.  " }).summary).toBe("Bon mois.");
  });
  it("refuse un résumé vide, blanc, trop long ou un champ inconnu", () => {
    expect(reportSummaryUpdateSchema.safeParse({ summary: "" }).success).toBe(false);
    expect(reportSummaryUpdateSchema.safeParse({ summary: "   " }).success).toBe(false);
    expect(reportSummaryUpdateSchema.safeParse({ summary: "a".repeat(2000) }).success).toBe(true);
    expect(reportSummaryUpdateSchema.safeParse({ summary: "a".repeat(2001) }).success).toBe(false);
    expect(reportSummaryUpdateSchema.safeParse({ summary: "x", autre: 1 }).success).toBe(false);
    expect(reportSummaryUpdateSchema.safeParse({}).success).toBe(false);
  });
});

describe("reportPeriodSchema", () => {
  it("accepte une période valide et une journée seule", () => {
    expect(reportPeriodSchema.safeParse({ start: "2026-03-01", end: "2026-03-31" }).success).toBe(true);
    expect(reportPeriodSchema.safeParse({ start: "2026-03-01", end: "2026-03-01" }).success).toBe(true);
  });
  it("refuse les dates impossibles ou mal formées", () => {
    expect(reportPeriodSchema.safeParse({ start: "2026-02-30", end: "2026-03-05" }).success).toBe(false);
    expect(reportPeriodSchema.safeParse({ start: "2026-03-01", end: "2026-13-01" }).success).toBe(false);
    expect(reportPeriodSchema.safeParse({ start: "01/03/2026", end: "2026-03-05" }).success).toBe(false);
    expect(reportPeriodSchema.safeParse({ start: "2026-03-01" }).success).toBe(false);
  });
  it("refuse un début après la fin", () => {
    expect(reportPeriodSchema.safeParse({ start: "2026-03-05", end: "2026-03-04" }).success).toBe(false);
  });
  it("refuse plus de 366 jours, accepte 366 (année bissextile)", () => {
    expect(reportPeriodSchema.safeParse({ start: "2028-01-01", end: "2028-12-31" }).success).toBe(true);
    expect(reportPeriodSchema.safeParse({ start: "2028-01-01", end: "2029-01-01" }).success).toBe(false);
    expect(reportPeriodSchema.safeParse({ start: "2026-01-01", end: "2027-01-02" }).success).toBe(false);
  });
  it("refuse un champ inconnu", () => {
    expect(reportPeriodSchema.safeParse({ start: "2026-03-01", end: "2026-03-02", x: 1 }).success).toBe(false);
  });
});

describe("base64ByteLength", () => {
  it("valide, avec ou sans padding", () => {
    expect(base64ByteLength("QUJD")).toBe(3);
    expect(base64ByteLength("QUI=")).toBe(2);
    expect(base64ByteLength("QQ==")).toBe(1);
    expect(base64ByteLength("QUJDREVG")).toBe(6);
  });
  it("invalide si la longueur n'est pas un multiple de 4", () => {
    expect(base64ByteLength("QUJDRA")).toBeNull();
    expect(base64ByteLength("QQ=")).toBeNull();
    expect(base64ByteLength("QUJ")).toBeNull();
  });
  it("invalide avec des caractères interdits ou un padding mal placé", () => {
    expect(base64ByteLength("QU!D")).toBeNull();
    expect(base64ByteLength("QU D")).toBeNull();
    expect(base64ByteLength("QU-_")).toBeNull();
    expect(base64ByteLength("=QUJ")).toBeNull();
    expect(base64ByteLength("QQ===")).toBeNull();
    expect(base64ByteLength("QQ=A")).toBeNull();
  });
  it("vide : null", () => {
    expect(base64ByteLength("")).toBeNull();
  });
  it("concorde avec la taille réelle décodée", () => {
    for (const s of ["a", "ab", "abc", "abcd", "abcde"]) {
      expect(base64ByteLength(Buffer.from(s).toString("base64"))).toBe(s.length);
    }
  });
});

describe("checkLogoContent", () => {
  it("PNG et JPEG : signature exigée", () => {
    expect(checkLogoContent("image/png", PNG)).toBeNull();
    expect(checkLogoContent("image/jpeg", "/9j/4AAQ")).toBeNull();
    expect(checkLogoContent("image/png", "/9j/4AAQ")).toMatch(/PNG/);
    expect(checkLogoContent("image/jpeg", PNG)).toMatch(/JPEG/);
  });
  it("SVG : balise <svg exigée, insensible à la casse", () => {
    expect(checkLogoContent("image/svg+xml", svgB64('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(checkLogoContent("image/svg+xml", svgB64('<?xml version="1.0"?><SVG></SVG>'))).toBeNull();
    expect(checkLogoContent("image/svg+xml", svgB64("<html><body>pas un svg</body></html>"))).toMatch(/SVG/);
  });
  it("SVG précédé d'un long commentaire : la balise doit apparaître dans les premiers octets", () => {
    expect(checkLogoContent("image/svg+xml", svgB64(`<!-- ${"x".repeat(100)} --><svg></svg>`))).toBeNull();
  });
  it("base64 illisible : refusé", () => {
    expect(checkLogoContent("image/png", "%%%")).toMatch(/illisible/);
    expect(checkLogoContent("image/png", "")).toMatch(/illisible/);
  });
  it("trop gros : refusé ; pile 300 Ko : accepté", () => {
    expect(checkLogoContent("image/png", fakePng(MAX_LOGO_BYTES))).toBeNull();
    expect(checkLogoContent("image/png", fakePng(MAX_LOGO_BYTES + 3))).toMatch(/300 Ko/);
  });
  it("type inconnu : refusé", () => {
    expect(checkLogoContent("image/gif", PNG)).toMatch(/non pris en charge/);
    expect(checkLogoContent("", PNG)).toMatch(/non pris en charge/);
  });
});

describe("brandingUpdateSchema", () => {
  const base = { name: "Alliance", primaryColor: "#1D4ED8", accentColor: "#F59E0B" };

  it("accepte des couleurs #RRGGBB et les ramène en minuscules", () => {
    const r = brandingUpdateSchema.parse(base);
    expect(r.primaryColor).toBe("#1d4ed8");
    expect(r.accentColor).toBe("#f59e0b");
  });
  it("refuse #FFF, 'red', sans dièse, 8 chiffres", () => {
    for (const c of ["#FFF", "red", "1d4ed8", "#1d4ed8ff", "#gggggg", ""]) {
      expect(brandingUpdateSchema.safeParse({ ...base, primaryColor: c }).success, c).toBe(false);
      expect(brandingUpdateSchema.safeParse({ ...base, accentColor: c }).success, c).toBe(false);
    }
  });
  it("les trois champs sont obligatoires", () => {
    expect(brandingUpdateSchema.safeParse({ primaryColor: base.primaryColor, accentColor: base.accentColor }).success).toBe(false);
    expect(brandingUpdateSchema.safeParse({ name: "x", accentColor: base.accentColor }).success).toBe(false);
    expect(brandingUpdateSchema.safeParse({ name: "x", primaryColor: base.primaryColor }).success).toBe(false);
  });
  it("nom : rogné, vide accepté, 80 caractères au plus", () => {
    expect(brandingUpdateSchema.parse({ ...base, name: "  A  " }).name).toBe("A");
    expect(brandingUpdateSchema.safeParse({ ...base, name: "" }).success).toBe(true);
    expect(brandingUpdateSchema.safeParse({ ...base, name: "a".repeat(80) }).success).toBe(true);
    expect(brandingUpdateSchema.safeParse({ ...base, name: "a".repeat(81) }).success).toBe(false);
  });
  it("logo absent (inchangé), null (retrait) ou valide", () => {
    expect(brandingUpdateSchema.parse(base).logo).toBeUndefined();
    expect(brandingUpdateSchema.parse({ ...base, logo: null }).logo).toBeNull();
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/png", data: PNG } }).success).toBe(true);
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/jpeg", data: "/9j/4AAQ" } }).success).toBe(true);
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/svg+xml", data: svgB64("<svg></svg>") } }).success).toBe(true);
  });
  it("mime non autorisé : refusé", () => {
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/gif", data: PNG } }).success).toBe(false);
  });
  it("logo > 300 Ko : refusé (juste au-dessus et très au-dessus)", () => {
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/png", data: fakePng(MAX_LOGO_BYTES) } }).success).toBe(true);
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/png", data: fakePng(MAX_LOGO_BYTES + 3) } }).success).toBe(false);
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/png", data: fakePng(MAX_LOGO_BYTES * 2) } }).success).toBe(false);
  });
  it("SVG sans balise svg : refusé ; contenu non conforme au type : refusé", () => {
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/svg+xml", data: svgB64("<html></html>") } }).success).toBe(false);
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/png", data: svgB64("<svg></svg>") } }).success).toBe(false);
  });
  it("champ inconnu : refusé", () => {
    expect(brandingUpdateSchema.safeParse({ ...base, police: "Arial" }).success).toBe(false);
    expect(brandingUpdateSchema.safeParse({ ...base, logo: { mime: "image/png", data: PNG, extra: 1 } }).success).toBe(false);
  });
});

describe("constantes", () => {
  it("MAX_LOGO_BYTES vaut 300 Ko (307 200 octets)", () => {
    expect(MAX_LOGO_BYTES).toBe(307200);
  });
  it("DEFAULT_BRANDING", () => {
    expect(DEFAULT_BRANDING).toEqual({ name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b" });
    expect(brandingUpdateSchema.safeParse(DEFAULT_BRANDING).success).toBe(true);
  });
});
