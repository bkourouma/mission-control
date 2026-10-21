import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTestDb, seedAudit, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";

/**
 * Banc de volume de la comparaison d'audits (NON exécuté par défaut : la durée dépend de la machine).
 *
 * Commande :
 *   SEO_PERF=1 npx vitest run src/lib/seo/audit/compare.perf.test.ts
 * Variables facultatives : SEO_PERF_PAGES (défaut 10000), SEO_PERF_MAX_MS (défaut 5000), SEO_PERF_OUT (fichier de mesures).
 *
 * Deux audits de 10 000 pages et 4 problèmes par page (40 000 problèmes chacun) ; le second audit perd 1 000 pages,
 * en gagne 1 000 et change les problèmes de 1 000 pages communes. Affiche aussi le plan de requête des listes.
 */
const ENABLED = process.env.SEO_PERF === "1";
const PAGES = Number(process.env.SEO_PERF_PAGES ?? 10_000);
const MAX_MS = Number(process.env.SEO_PERF_MAX_MS ?? 5_000);
const CHECKS = ["title-missing", "h1-missing", "images-without-alt", "response-slow"];

let t: TestDb;

beforeAll(async () => {
  if (!ENABLED) return;
  t = await openTestDb("mc-cmpperf-");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

function info(line: string): void {
  console.info(line);
  if (process.env.SEO_PERF_OUT) appendFileSync(process.env.SEO_PERF_OUT, `${line}\n`);
}

describe("comparaison d'audits à 10 000 pages", () => {
  it.skipIf(!ENABLED)(
    "compareAudits, newIssueCounts, listComparedPages et listComparedIssuePages restent rapides",
    async () => {
      const site = await seedSite(t);
      const mk = async (hoursAgo: number, from: number, to: number, checksFor: (i: number) => string[]) => {
        const a = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(Date.now() - hoursAgo * 3_600_000), finishedAt: new Date(), pagesCrawled: to - from, healthScore: 80 });
        const ids = await seedPages(t, a.id, Array.from({ length: to - from }, (_, k) => ({ url: `https://exemple.com/p${from + k}` })));
        const rows: { auditId: string; checkId: string; pageId: number; severity: string }[] = [];
        for (let k = 0; k < to - from; k++) {
          const id = ids.get(`https://exemple.com/p${from + k}`) as number;
          for (const c of checksFor(from + k)) rows.push({ auditId: a.id, checkId: c, pageId: id, severity: "WARNING" });
        }
        for (let i = 0; i < rows.length; i += 5000) await t.db.prisma.auditIssue.createMany({ data: rows.slice(i, i + 5000) });
        await t.db.prisma.auditIssue.create({ data: { auditId: a.id, checkId: "robots-missing", pageId: null, severity: "WARNING" } });
        return a;
      };
      const gap = Math.round(PAGES / 10);
      const old = await mk(48, 0, PAGES, () => CHECKS);
      const recent = await mk(1, gap, PAGES + gap, (i) => (i < 2 * gap ? CHECKS.slice(0, 2) : CHECKS));

      const cmp = await import("./compare");
      const time = async <T>(label: string, fn: () => Promise<T>) => {
        const t0 = Date.now();
        const r = await fn();
        const ms = Date.now() - t0;
        info(`compare.perf ${label} : ${ms} ms`);
        expect(ms).toBeLessThan(MAX_MS);
        return r;
      };

      const r = await time("compareAudits", () => cmp.compareAudits(site.id));
      expect(r.pages).toEqual({ added: gap, removed: gap });
      const title = r.checks.find((c) => c.checkId === "title-missing")!;
      expect(title.newCount).toBe(gap);
      const counts = await time("newIssueCounts", () => cmp.newIssueCounts(recent.id, old.id));
      expect(counts.get("title-missing")).toBe(gap);
      for (const c of r.checks) expect(counts.get(c.checkId) ?? 0).toBe(c.newCount);
      expect(title.fixedCount).toBe(gap);
      expect(title.unchangedCount).toBe(PAGES - gap);
      const slow = r.checks.find((c) => c.checkId === "response-slow")!;
      expect(slow.fixedCount).toBe(gap + gap); // pages disparues + pages de la zone commune qui l'ont perdu
      expect((await time("listComparedPages", () => cmp.listComparedPages(site.id, { kind: "added", pageSize: 200 }))).total).toBe(gap);
      const iss = await time("listComparedIssuePages", () => cmp.listComparedIssuePages(site.id, { checkId: "response-slow", kind: "fixed", pageSize: 200 }));
      expect(iss.total).toBe(2 * gap);

      // Plans de requête : texte SQL fixe, seuls les identifiants d'audit sont des paramètres liés.
      const plans = [
        [
          "plan issues corrigés",
          await t.db.prisma.$queryRaw<{ detail: string }[]>`EXPLAIN QUERY PLAN
            SELECT DISTINCT p.url FROM AuditIssue i JOIN AuditPage p ON p.id = i.pageId
            WHERE i.auditId = ${old.id} AND i.checkId = 'response-slow'
              AND NOT EXISTS (SELECT 1 FROM AuditPage q JOIN AuditIssue j ON j.pageId = q.id WHERE q.auditId = ${recent.id} AND q.url = p.url AND j.checkId = i.checkId)
            ORDER BY p.url LIMIT 200`,
        ],
        [
          "plan pages ajoutées",
          await t.db.prisma.$queryRaw<{ detail: string }[]>`EXPLAIN QUERY PLAN
            SELECT a.url FROM AuditPage a
            WHERE a.auditId = ${recent.id} AND NOT EXISTS (SELECT 1 FROM AuditPage b WHERE b.auditId = ${old.id} AND b.url = a.url)
            ORDER BY a.url LIMIT 200`,
        ],
      ] as const;
      for (const [label, plan] of plans) info(`compare.perf ${label} : ${plan.map((p) => p.detail).join(" | ")}`);
    },
    900_000,
  );
});
