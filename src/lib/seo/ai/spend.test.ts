import { describe, expect, it } from "vitest";
import {
  AiSettingsError,
  aiSpendLevel,
  createPrismaAiSpendLedger,
  currentMonth,
  getAiMonthlyCap,
  getAiSpend,
  isValidMonth,
  setAiMonthlyCap,
  type AiSpendDb,
} from "./spend";
import type { AiSpendEntry } from "./types";

type Row = { month: string; usage: string; costUsd: number } & Record<string, unknown>;

/** Faux client Prisma minimal : lignes en mémoire. */
function fakeDb() {
  const rows: Row[] = [];
  let cap: number | null = null;
  const db: AiSpendDb = {
    seoAiSpend: {
      async aggregate({ where }) {
        const sel = rows.filter((r) => r.month === where.month);
        return { _sum: { costUsd: sel.length ? sel.reduce((s, r) => s + r.costUsd, 0) : null } };
      },
      async groupBy({ where }) {
        const map = new Map<string, { sum: number; n: number }>();
        for (const r of rows.filter((x) => x.month === where.month)) {
          const g = map.get(r.usage) ?? { sum: 0, n: 0 };
          g.sum += r.costUsd;
          g.n += 1;
          map.set(r.usage, g);
        }
        return [...map].map(([usage, g]) => ({ usage, _sum: { costUsd: g.sum }, _count: { _all: g.n } }));
      },
      async create({ data }) {
        rows.push({ ...data });
        return data;
      },
    },
    seoAiSettings: {
      async findUnique() {
        return cap === null ? null : { monthlyCapUsd: cap };
      },
      async upsert({ create, update }) {
        cap = cap === null ? create.monthlyCapUsd : update.monthlyCapUsd;
        return { monthlyCapUsd: cap };
      },
    },
  };
  return { db, rows };
}

const entry = (over: Partial<AiSpendEntry> = {}): AiSpendEntry => ({
  month: "2026-10",
  usage: "article",
  model: "deepseek/test",
  inputTokens: 100,
  outputTokens: 50,
  cachedTokens: 0,
  costUsd: 1,
  costSource: "reported",
  ...over,
});

describe("mois", () => {
  it("calcule le mois en UTC, en limite d'année", () => {
    expect(currentMonth(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12");
    expect(currentMonth(new Date("2027-01-01T00:00:00Z"))).toBe("2027-01");
    expect(currentMonth(new Date("2026-10-22T10:00:00Z"))).toBe("2026-10");
  });
  it("valide le format AAAA-MM", () => {
    expect(isValidMonth("2026-10")).toBe(true);
    expect(isValidMonth("2026-13")).toBe(false);
    expect(isValidMonth("2026-00")).toBe(false);
    expect(isValidMonth("2026-1")).toBe(false);
    expect(isValidMonth("")).toBe(false);
  });
});

describe("aiSpendLevel", () => {
  it("applique les seuils 80 % et 100 %", () => {
    expect(aiSpendLevel(0, 30)).toBe("ok");
    expect(aiSpendLevel(23.99, 30)).toBe("ok");
    expect(aiSpendLevel(24, 30)).toBe("warning");
    expect(aiSpendLevel(29.99, 30)).toBe("warning");
    expect(aiSpendLevel(30, 30)).toBe("reached");
    expect(aiSpendLevel(45, 30)).toBe("reached");
  });
  it("considère un plafond nul ou négatif comme atteint", () => {
    expect(aiSpendLevel(0, 0)).toBe("reached");
    expect(aiSpendLevel(0, -5)).toBe("reached");
  });
});

describe("compteur (faux client)", () => {
  it("renvoie le plafond par défaut sans ligne, puis le plafond enregistré", async () => {
    const { db } = fakeDb();
    expect(await getAiMonthlyCap(db)).toBe(30);
    expect(await setAiMonthlyCap(12.345, db)).toBe(12.35);
    expect(await getAiMonthlyCap(db)).toBe(12.35);
    expect(await createPrismaAiSpendLedger(db).getCap()).toBe(12.35);
  });

  it.each([Number.NaN, 0, -1, 1000.01, Infinity, 0.001])("refuse le plafond %s", async (v) => {
    const { db } = fakeDb();
    await expect(setAiMonthlyCap(v, db)).rejects.toBeInstanceOf(AiSettingsError);
    await expect(setAiMonthlyCap(v, db)).rejects.toThrow(/supérieur à 0 et au plus 1000/);
    expect(await getAiMonthlyCap(db)).toBe(30);
  });

  it("accepte le plafond maximal", async () => {
    const { db } = fakeDb();
    expect(await setAiMonthlyCap(1000, db)).toBe(1000);
  });

  it("record enregistre tous les champs", async () => {
    const { db, rows } = fakeDb();
    await createPrismaAiSpendLedger(db).record(
      entry({ cachedTokens: 40, costSource: "computed", documentId: "doc1", siteId: "site1", generationId: "gen-1" }),
    );
    expect(rows[0]).toMatchObject({
      month: "2026-10",
      usage: "article",
      model: "deepseek/test",
      inputTokens: 100,
      outputTokens: 50,
      cachedTokens: 40,
      costUsd: 1,
      costSource: "computed",
      generationId: "gen-1",
      documentId: "doc1",
      siteId: "site1",
    });
    await createPrismaAiSpendLedger(db).record(entry());
    expect(rows[1]).toMatchObject({ generationId: null, documentId: null, siteId: null });
  });

  it("monthTotal additionne le mois seul, arrondi à 6 décimales", async () => {
    const { db } = fakeDb();
    const ledger = createPrismaAiSpendLedger(db);
    expect(await ledger.monthTotal("2026-10")).toBe(0);
    await ledger.record(entry({ costUsd: 0.1 }));
    await ledger.record(entry({ costUsd: 0.2 }));
    await ledger.record(entry({ month: "2026-09", costUsd: 50 }));
    expect(await ledger.monthTotal("2026-10")).toBe(0.3);
    expect(await ledger.monthTotal("2026-09")).toBe(50);
  });

  it("getAiSpend ventile par usage et exclut les autres mois", async () => {
    const { db } = fakeDb();
    const ledger = createPrismaAiSpendLedger(db);
    await ledger.record(entry({ usage: "article", costUsd: 2.5 }));
    await ledger.record(entry({ usage: "article", costUsd: 1.5 }));
    await ledger.record(entry({ usage: "brief", costUsd: 0.5 }));
    await ledger.record(entry({ month: "2026-09", usage: "brief", costUsd: 99 }));
    const s = await getAiSpend("2026-10", db);
    expect(s).toEqual({
      month: "2026-10",
      spentUsd: 4.5,
      capUsd: 30,
      remainingUsd: 25.5,
      level: "ok",
      callCount: 3,
      byUsage: { article: 4, brief: 0.5 },
    });
  });

  it("le reste n'est jamais négatif et le niveau suit la dépense", async () => {
    const { db } = fakeDb();
    await setAiMonthlyCap(10, db);
    const ledger = createPrismaAiSpendLedger(db);
    await ledger.record(entry({ costUsd: 8 }));
    expect((await getAiSpend("2026-10", db)).level).toBe("warning");
    await ledger.record(entry({ costUsd: 5 }));
    const s = await getAiSpend("2026-10", db);
    expect(s.remainingUsd).toBe(0);
    expect(s.level).toBe("reached");
  });

  it("utilise le mois courant par défaut et refuse un mois invalide", async () => {
    const { db } = fakeDb();
    expect((await getAiSpend(undefined, db)).month).toBe(currentMonth());
    await expect(getAiSpend("octobre", db)).rejects.toThrow(/AAAA-MM/);
  });
});
