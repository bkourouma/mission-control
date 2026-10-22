import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { siteCreateSchema } from "@/lib/seo/sites-schemas";
import { SAME_AUDIT_NOTICE, type ComparisonLoad } from "./comparison-logic";

/**
 * Chargeur de l'écran « Comparaison » (`loadComparison`) contre une VRAIE base SQLite temporaire : aucun mock du moteur,
 * aucun appel réseau. Les compteurs viennent du vrai SQL de `compareAudits`.
 */

let dir: string;
let sites: typeof import("@/lib/seo/sites");
let db: typeof import("@/lib/db");
let loadComparison: typeof import("./comparison-data").loadComparison;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-compare-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sites = await import("@/lib/seo/sites");
  ({ loadComparison } = await import("./comparison-data"));
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

let seq = 0;
async function newSite(): Promise<string> {
  seq += 1;
  return (await sites.createSite(siteCreateSchema.parse({ domain: `compare${seq}.example.com` }))).id;
}

type AuditSpec = {
  start: string;
  score?: number | null;
  purged?: boolean;
  status?: "SUCCESS" | "FAILED";
  /** Chemins des pages explorées. */
  pages?: string[];
  /** Contrôle → chemins concernés ; "@site" = problème de site (sans page). */
  issues?: Record<string, string[]>;
};

async function addAudit(siteId: string, spec: AuditSpec): Promise<string> {
  const p = db.prisma;
  const startedAt = new Date(spec.start);
  const audit = await p.siteAudit.create({
    data: {
      siteId,
      trigger: "MANUAL",
      status: spec.status ?? "SUCCESS",
      startedAt,
      finishedAt: new Date(startedAt.getTime() + 60_000),
      healthScore: spec.score === undefined ? 70 : spec.score,
      pagesCrawled: spec.pages?.length ?? 0,
      detailsPurgedAt: spec.purged ? new Date("2026-10-15T00:00:00Z") : null,
      error: spec.status === "FAILED" ? "L'exploration a échoué." : null,
    },
  });
  if (spec.pages?.length) {
    await p.auditPage.createMany({ data: spec.pages.map((u) => ({ auditId: audit.id, url: `https://x.test${u}` })) });
    const rows = await p.auditPage.findMany({ where: { auditId: audit.id }, select: { id: true, url: true } });
    const idOf = new Map(rows.map((r) => [r.url, r.id]));
    for (const [checkId, targets] of Object.entries(spec.issues ?? {})) {
      for (const t of targets) {
        await p.auditIssue.create({
          data: {
            auditId: audit.id,
            checkId,
            severity: checkId === "h1-missing" || checkId === "robots-missing" ? "WARNING" : "ERROR",
            pageId: t === "@site" ? null : (idOf.get(`https://x.test${t}`) ?? null),
          },
        });
      }
    }
  }
  return audit.id;
}

function loaded(l: ComparisonLoad) {
  if (l.kind !== "loaded") throw new Error(`chargement inattendu : ${l.kind}`);
  return l;
}

describe("loadComparison sur base temporaire", () => {
  it("site inconnu : introuvable", async () => {
    expect(await loadComparison("site-inexistant", {})).toEqual({ kind: "not-found" });
  });

  it("aucun audit terminé (même avec un audit en échec) : état « aucun audit »", async () => {
    const siteId = await newSite();
    expect(await loadComparison(siteId, {})).toEqual({ kind: "no-audit" });
    await addAudit(siteId, { start: "2026-10-01T08:00:00Z", status: "FAILED", score: null });
    expect(await loadComparison(siteId, {})).toEqual({ kind: "no-audit" });
  });

  it("un seul audit : message « au moins deux audits », pas de comparaison", async () => {
    const siteId = await newSite();
    const id = await addAudit(siteId, { start: "2026-10-01T08:00:00Z", score: 79.2, pages: ["/a"] });
    const l = loaded(await loadComparison(siteId, {}));
    expect(l.history.map((h) => h.id)).toEqual([id]);
    expect(l.selection).toBeNull();
    expect(l.body).toEqual({ kind: "single" });
  });

  it("deux audits : nouveaux, corrigés, inchangés, pages ajoutées et disparues, score à décimale conservé", async () => {
    const siteId = await newSite();
    const oldId = await addAudit(siteId, {
      start: "2026-10-01T08:00:00Z",
      score: 70.1,
      pages: ["/a", "/b", "/c"],
      issues: { "title-missing": ["/a", "/b"], "h1-missing": ["/c"], "robots-missing": ["@site"] },
    });
    const newId = await addAudit(siteId, {
      start: "2026-10-08T08:00:00Z",
      score: 79.2,
      pages: ["/a", "/b", "/d"],
      issues: { "title-missing": ["/a", "/d"], "robots-missing": ["@site"] },
    });
    // Un audit en échec plus récent n'entre pas dans l'historique.
    await addAudit(siteId, { start: "2026-10-09T08:00:00Z", status: "FAILED", score: null });

    const l = loaded(await loadComparison(siteId, {}));
    expect(l.history.map((h) => h.id)).toEqual([newId, oldId]);
    expect(l.selection).toEqual({ fromId: oldId, toId: newId });
    expect(l.notice).toBeNull();
    if (l.body.kind !== "ready") throw new Error("comparaison attendue");
    const { data } = l.body;
    expect(data.from.score).toBe(70.1);
    expect(data.to.score).toBe(79.2);
    expect(data.pagesAdded).toBe(1);
    expect(data.pagesRemoved).toBe(1);
    const row = (id: string) => data.checks.find((c) => c.checkId === id);
    expect(row("title-missing")).toMatchObject({ newCount: 1, fixedCount: 1, unchangedCount: 1, severity: "ERROR", scope: "page" });
    expect(row("h1-missing")).toMatchObject({ newCount: 0, fixedCount: 1, unchangedCount: 0, severity: "WARNING" });
    expect(row("robots-missing")).toMatchObject({ newCount: 0, fixedCount: 0, unchangedCount: 1, scope: "site" });
    expect(data.checks.every((c) => c.label.length > 0 && c.label !== c.checkId)).toBe(true);
    // Le résultat doit rester sérialisable (page serveur vers composants).
    expect(JSON.parse(JSON.stringify(l))).toEqual(l);
  });

  it("audit de référence purgé : le message du moteur est affiché tel quel", async () => {
    const siteId = await newSite();
    const purged = await addAudit(siteId, { start: "2026-09-20T08:00:00Z", score: 60, purged: true });
    await addAudit(siteId, { start: "2026-10-01T08:00:00Z", pages: ["/a"] });
    const recent = await addAudit(siteId, { start: "2026-10-08T08:00:00Z", pages: ["/a"] });

    const l = loaded(await loadComparison(siteId, { vers: recent, depuis: purged }));
    expect(l.selection).toEqual({ fromId: purged, toId: recent });
    expect(l.body).toEqual({
      kind: "unavailable",
      message: "Le détail de l'audit du 20/09/2026 n'est plus conservé (seuls son score et ses compteurs le sont) : la comparaison détaillée est impossible.",
    });
    // Sans choix explicite, la comparaison par défaut ignore l'audit purgé.
    expect(loaded(await loadComparison(siteId, {})).body.kind).toBe("ready");
  });

  it("un seul audit conserve son détail : message d'indisponibilité, pas de comparaison", async () => {
    const siteId = await newSite();
    await addAudit(siteId, { start: "2026-09-20T08:00:00Z", purged: true });
    await addAudit(siteId, { start: "2026-10-08T08:00:00Z", pages: ["/a"] });
    const l = loaded(await loadComparison(siteId, {}));
    expect(l.selection).toBeNull();
    expect(l.body.kind).toBe("unavailable");
  });

  it("?vers et ?depuis identiques : avis et comparaison par défaut", async () => {
    const siteId = await newSite();
    const a = await addAudit(siteId, { start: "2026-10-01T08:00:00Z", pages: ["/a"] });
    const b = await addAudit(siteId, { start: "2026-10-08T08:00:00Z", pages: ["/a"] });
    const l = loaded(await loadComparison(siteId, { vers: b, depuis: b }));
    expect(l.notice).toBe(SAME_AUDIT_NOTICE);
    expect(l.selection).toEqual({ fromId: a, toId: b });
    expect(l.body.kind).toBe("ready");
  });

  it("ordre inversé (?vers ancien, ?depuis récent) : corrigé, du plus ancien au plus récent", async () => {
    const siteId = await newSite();
    const a = await addAudit(siteId, { start: "2026-10-01T08:00:00Z", pages: ["/a"], issues: { "title-missing": ["/a"] } });
    const b = await addAudit(siteId, { start: "2026-10-08T08:00:00Z", pages: ["/a"] });
    const l = loaded(await loadComparison(siteId, { vers: a, depuis: b }));
    expect(l.selection).toEqual({ fromId: a, toId: b });
    if (l.body.kind !== "ready") throw new Error("comparaison attendue");
    expect(l.body.data.checks.find((c) => c.checkId === "title-missing")).toMatchObject({ newCount: 0, fixedCount: 1 });
  });

  it("ordre inversé avec un audit hors de l'historique (plus de 10 audits) : relu dans le bon sens", async () => {
    const siteId = await newSite();
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const day = String(i + 1).padStart(2, "0");
      ids.push(await addAudit(siteId, { start: `2026-09-${day}T08:00:00Z`, pages: ["/a"], issues: i === 0 ? { "title-missing": ["/a"] } : {} }));
    }
    const oldest = ids[0];
    const newest = ids[11];
    const l = loaded(await loadComparison(siteId, { vers: oldest, depuis: newest }));
    expect(l.history).toHaveLength(10);
    expect(l.history.some((h) => h.id === oldest)).toBe(false);
    expect(l.selection).toEqual({ fromId: oldest, toId: newest });
    if (l.body.kind !== "ready") throw new Error("comparaison attendue");
    expect(l.body.data.from.id).toBe(oldest);
    expect(l.body.data.checks.find((c) => c.checkId === "title-missing")).toMatchObject({ fixedCount: 1, newCount: 0 });
  });

  it("audit d'un AUTRE site : refus, aucune donnée de l'autre site", async () => {
    const siteId = await newSite();
    const otherId = await newSite();
    await addAudit(siteId, { start: "2026-10-01T08:00:00Z", pages: ["/a"] });
    const mine = await addAudit(siteId, { start: "2026-10-08T08:00:00Z", pages: ["/a"] });
    const foreign = await addAudit(otherId, { start: "2026-10-05T08:00:00Z", pages: ["/secret"], issues: { "title-missing": ["/secret"] } });

    for (const search of [{ vers: foreign, depuis: mine }, { vers: mine, depuis: foreign }]) {
      const l = loaded(await loadComparison(siteId, search));
      expect(l.body.kind).toBe("unavailable");
      expect(JSON.stringify(l)).not.toContain("/secret");
      expect(l.history.some((h) => h.id === foreign)).toBe(false);
    }
  });

  it("?vers seul d'un autre site : aucune donnée de l'autre site", async () => {
    const siteId = await newSite();
    const otherId = await newSite();
    await addAudit(siteId, { start: "2026-10-01T08:00:00Z", pages: ["/a"] });
    await addAudit(siteId, { start: "2026-10-08T08:00:00Z", pages: ["/a"] });
    const foreign = await addAudit(otherId, { start: "2026-10-05T08:00:00Z", pages: ["/secret"], issues: { "title-missing": ["/secret"] } });
    const l = await loadComparison(siteId, { vers: foreign });
    expect(JSON.stringify(l)).not.toContain("/secret");
    if (l.kind === "loaded") expect(l.body.kind).not.toBe("ready");
  });

  it("identifiants mal formés : ignorés, comparaison par défaut", async () => {
    const siteId = await newSite();
    await addAudit(siteId, { start: "2026-10-01T08:00:00Z", pages: ["/a"] });
    await addAudit(siteId, { start: "2026-10-08T08:00:00Z", pages: ["/a"] });
    const l = loaded(await loadComparison(siteId, { vers: "x'; DROP TABLE SiteAudit;--", depuis: ["", "z"] }));
    expect(l.body.kind).toBe("ready");
  });
});
