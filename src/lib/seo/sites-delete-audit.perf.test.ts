import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { siteCreateSchema } from "@/lib/seo/sites-schemas";

/**
 * Banc de volume de la suppression d'un site (NON exécuté par défaut) : 2 audits × 2 000 pages, 30 liens et 5 problèmes par page
 * (soit 120 000 liens, 20 000 problèmes). Mesure la durée du lot le plus long : aucun lot ne doit tenir le verrou d'écriture
 * plus de quelques secondes (le délai d'attente du client est de 10 s, voir db.ts).
 *
 * Commande :  SEO_PERF=1 npx vitest run src/lib/seo/sites-delete-audit.perf.test.ts
 * Variables facultatives : SEO_PERF_PAGES (défaut 2000), SEO_PERF_LINKS (liens par page, défaut 30).
 */

const RUN = process.env.SEO_PERF === "1";
const PAGES = Number(process.env.SEO_PERF_PAGES ?? 2000);
const LINKS = Number(process.env.SEO_PERF_LINKS ?? 30);
const MAX_BATCH_MS = 3000; // marge largement sous les 10 s du client

let dir: string;
let sites: typeof import("@/lib/seo/sites");
let db: typeof import("@/lib/db");

beforeAll(async () => {
  if (!RUN) return;
  dir = mkdtempSync(join(tmpdir(), "mc-sites-del-perf-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sites = await import("@/lib/seo/sites");
}, 60_000);

afterAll(async () => {
  if (!RUN) return;
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

describe.skipIf(!RUN)("deleteSite : volume", () => {
  it(`supprime 2 audits de ${PAGES} pages sans lot trop long`, async () => {
    const p = db.prisma;
    const site = await sites.createSite(siteCreateSchema.parse({ domain: "volume.example.com" }));
    for (let a = 0; a < 2; a++) {
      const audit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL", status: "SUCCESS" } });
      await p.auditPage.createMany({ data: Array.from({ length: PAGES }, (_, i) => ({ auditId: audit.id, url: `https://volume.example.com/p${i}` })) });
      const pages = await p.auditPage.findMany({ where: { auditId: audit.id }, select: { id: true }, orderBy: { id: "asc" } });
      const links = pages.flatMap((pg, i) =>
        Array.from({ length: LINKS }, (_, k) => ({ auditId: audit.id, fromPageId: pg.id, toUrl: `https://volume.example.com/l${k}`, toPageId: pages[(i + k + 1) % PAGES].id, isInternal: true })),
      );
      for (const c of chunks(links, 5000)) await p.auditLink.createMany({ data: c });
      const issues = pages.flatMap((pg) => Array.from({ length: 5 }, (_, k) => ({ auditId: audit.id, checkId: `c${k}`, pageId: pg.id, severity: "WARNING" })));
      for (const c of chunks(issues, 5000)) await p.auditIssue.createMany({ data: c });
    }

    // Chronomètre chaque lot (chaque appel SQL brut de la suppression).
    const real = p.$executeRawUnsafe.bind(p);
    const durations: { sql: string; ms: number }[] = [];
    p.$executeRawUnsafe = (async (sql: string, ...values: unknown[]) => {
      const t = performance.now();
      const n = await real(sql, ...values);
      durations.push({ sql: sql.slice(0, 40), ms: performance.now() - t });
      return n;
    }) as typeof p.$executeRawUnsafe;

    const start = performance.now();
    await sites.deleteSite(site.id);
    const total = performance.now() - start;
    p.$executeRawUnsafe = real;

    const worst = durations.reduce((m, d) => (d.ms > m.ms ? d : m), { sql: "", ms: 0 });
    const msg = `suppression totale ${Math.round(total)} ms ; ${durations.length} lots ; lot le plus long ${Math.round(worst.ms)} ms (${worst.sql})`;
    process.stdout.write(`
[perf] ${msg}
`);
    expect(await p.site.count({ where: { id: site.id } })).toBe(0);
    expect(await p.auditLink.count()).toBe(0);
    expect(worst.ms).toBeLessThan(MAX_BATCH_MS);
  }, 300_000);
});
