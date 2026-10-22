import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeAuditPage } from "./checks-logic-codec";
import { openTestDb, seedAudit, seedSite, seedSiteFacts, type TestDb } from "./checks-logic-dbkit";
import { makeFacts, makePage } from "./checks-logic-testkit";

/**
 * Banc de volume de finalizeAudit (NON exécuté par défaut : la durée dépend de la machine).
 *
 * Commande :
 *   SEO_PERF=1 npx vitest run src/lib/seo/audit/checks-run.perf.test.ts
 * Variables facultatives :
 *   SEO_PERF_PAGES           nombre de pages (défaut 10000).
 *   SEO_PERF_LINKS_PER_PAGE  liens enregistrés par page (défaut 100 : ~1 000 000 de liens pour 10 000 pages).
 *   SEO_PERF_MAX_BLOCK_MS    seuil du plus long blocage continu de la boucle d'événements (défaut 10 000 ms : les blocs restants sont des requêtes SQL uniques de checks-logic-data.ts, voir ci-dessous).
 *   SEO_PERF_MAX_MS          seuil de durée de finalizeAudit, et de la seconde exécution (défaut 60000 ms).
 *   SEO_PERF_OUT             fichier où ajouter les lignes de mesure (la console de vitest peut taire console.info).
 *
 * Crée une base SQLite temporaire (migrations réelles) avec un audit réaliste : doublons de titre et de contenu, 404, redirections,
 * pages sans titre, pages lentes, hreflang, bloquées par robots.txt ; liens internes et externes (nofollow, ancres vides ou
 * génériques, statuts variés) insérés par createMany de 5 000 lignes. Mesure finalizeAudit (durée totale, durée par étape via
 * getLastRunTimings, mémoire avant et après) puis une seconde exécution. Pendant chaque exécution, un minuteur de 5 ms mesure le plus long
 * blocage continu de la boucle d'événements (écart maximal entre deux tours). Les chiffres sont AFFICHÉS (console.info, autorisé ici
 * seulement) ; les assertions portent sur les seuils de durée et l'idempotence du nombre de problèmes.
 */

const ENABLED = process.env.SEO_PERF === "1";
const PAGES = Number(process.env.SEO_PERF_PAGES ?? 10_000);
const LINKS_PER_PAGE = Number(process.env.SEO_PERF_LINKS_PER_PAGE ?? 100);
const MAX_MS = Number(process.env.SEO_PERF_MAX_MS ?? 60_000);
const MAX_BLOCK_MS = Number(process.env.SEO_PERF_MAX_BLOCK_MS ?? 10_000);
const H = "https://gros.com";

let t: TestDb;
let run: typeof import("./checks-run");

beforeAll(async () => {
  if (!ENABLED) return;
  t = await openTestDb("mc-checks-perf-");
  run = await import("./checks-run");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

/** Affiche une ligne (console.info) et l'ajoute à SEO_PERF_OUT si défini : la console de vitest peut taire console.info. */
function info(line: string): void {
  console.info(line);
  if (process.env.SEO_PERF_OUT) appendFileSync(process.env.SEO_PERF_OUT, `${line}\n`);
}

const mb = (n: number) => Math.round(n / 1_048_576);

describe("finalizeAudit : banc de volume", () => {
  it.skipIf(!ENABLED)(
    "10 000 pages et ~1 000 000 de liens en moins de 60 s, sans bloquer la boucle d'événements",
    async () => {
      const p = t.db.prisma;
      const site = await seedSite(t, { name: "Gros", domain: "gros.com", scopeValue: "gros.com" });
      const audit = await seedAudit(t, site.id);

      // Pages : 5 % de titres en double, 3 % de contenus en double, 2 % de 404, 3 % de redirections, 1 % sans titre, 2 % lentes, 5 % avec hreflang, 1 % bloquées.
      const pageRows = Array.from({ length: PAGES }, (_, i) => {
        const url = i === 0 ? `${H}/` : `${H}/p${i}`;
        const over: Parameters<typeof makePage>[0] = {
          url,
          depth: i === 0 ? 0 : 1 + (i % 5),
          title: i % 20 === 0 ? "Titre en double partagé par de nombreuses pages" : `Titre unique de la page numéro ${i} du site`,
          titleLength: 48,
          metaDescription: `Description de la page ${i}, assez longue pour être correcte dans les résultats de recherche.`,
          h1: `Titre principal ${i}`,
          contentHash: i % 33 === 0 ? "contenu-double" : `hash-${i}`,
          canonical: url,
          inSitemap: i % 7 !== 0,
          inlinks: i % 50 === 0 ? 0 : 5,
          responseMs: i % 50 === 1 ? 4500 : 300,
          linkRank: null,
        };
        if (i > 0 && i % 50 === 2) Object.assign(over, { statusCode: 404, indexable: false, title: null, titleLength: 0, h1: null, h1Count: 0, contentHash: null });
        else if (i > 0 && i % 33 === 3) Object.assign(over, { statusCode: 301, redirectChain: [{ url, status: 301 }], finalUrl: `${H}/p${(i + 1) % PAGES}`, indexable: false });
        else if (i > 0 && i % 100 === 4) Object.assign(over, { title: null, titleLength: 0 });
        else if (i > 0 && i % 100 === 5) Object.assign(over, { blockedByRobots: true, statusCode: null, indexable: false, title: null, titleLength: null, h1: null, h1Count: 0, contentHash: null });
        if (i % 20 === 6) Object.assign(over, { hreflang: [{ lang: "fr", url }, { lang: "en", url: `${H}/en/p${i}` }] });
        return encodeAuditPage(audit.id, makePage(over));
      });
      for (let i = 0; i < pageRows.length; i += 500) await p.auditPage.createMany({ data: pageRows.slice(i, i + 500) });
      const ids = (await p.auditPage.findMany({ where: { auditId: audit.id }, select: { id: true }, orderBy: { id: "asc" } })).map((r) => r.id);
      expect(ids).toHaveLength(PAGES);

      // Liens : ~70 % internes (cible explorée), 30 % externes ; nofollow 5 %, ancres vides 5 %, génériques 5 %, statuts variés.
      const generic = ["cliquez ici", "en savoir plus", "lire la suite"];
      let batch: { auditId: string; fromPageId: number; toUrl: string; toPageId: number | null; isInternal: boolean; nofollow: boolean; anchor: string | null; toStatus: number | null }[] = [];
      let totalLinks = 0;
      for (let i = 0; i < PAGES; i++) {
        for (let k = 0; k < LINKS_PER_PAGE; k++) {
          const internal = k % 10 < 7;
          const target = (i * 31 + k * 17 + 1) % PAGES;
          batch.push({
            auditId: audit.id,
            fromPageId: ids[i],
            toUrl: internal ? `${H}/p${target}?l=${i}-${k}` : `https://externe${k % 40}.com/page/${i}-${k}`,
            toPageId: internal && k % 10 < 6 ? ids[target] : null,
            isInternal: internal,
            nofollow: k % 20 === 3,
            anchor: k % 20 === 5 ? "" : k % 20 === 7 ? generic[k % 3] : `ancre ${k}`,
            toStatus: internal ? (k % 50 === 9 ? 404 : k % 40 === 11 ? 301 : 200) : k % 3 === 0 ? null : k % 60 === 1 ? 500 : 200,
          });
          if (batch.length === 5000) {
            await p.auditLink.createMany({ data: batch });
            totalLinks += batch.length;
            batch = [];
          }
        }
      }
      if (batch.length > 0) {
        await p.auditLink.createMany({ data: batch });
        totalLinks += batch.length;
      }
      await seedSiteFacts(t, audit.id, makeFacts());
      const measures = Array.from({ length: Math.min(PAGES, 300) }, (_, i) => ({ siteId: site.id, auditId: audit.id, url: i === 0 ? `${H}/` : `${H}/p${i}`, device: "MOBILE" as const, date: "2026-01-01", labScore: 30 + (i % 60), cruxLcpMs: 2000 + i * 20 }));
      await p.pageSpeedMeasure.createMany({ data: measures });
      info(`jeu de données : ${PAGES} pages, ${totalLinks} liens, ${measures.length} mesures PageSpeed`);

      const blocks: number[] = [];
      const report = async (label: string, fn: () => Promise<void>): Promise<number> => {
        const before = process.memoryUsage();
        let peakRss = before.rss;
        let peakHeap = before.heapUsed;
        let lastTick = performance.now();
        let maxBlock = 0;
        const longGaps: string[] = [];
        const runStart = performance.now();
        const blocker = setInterval(() => {
          const now = performance.now();
          if (now - lastTick > 250) longGaps.push(`${Math.round(now - lastTick)} ms à +${Math.round(now - runStart)} ms`);
          maxBlock = Math.max(maxBlock, now - lastTick);
          lastTick = now;
        }, 5);
        const sampler = setInterval(() => {
          const m = process.memoryUsage();
          peakRss = Math.max(peakRss, m.rss);
          peakHeap = Math.max(peakHeap, m.heapUsed);
        }, 100);
        const t0 = performance.now();
        try {
          await fn();
        } finally {
          clearInterval(sampler);
          clearInterval(blocker);
        }
        const ms = Math.round(performance.now() - t0);
        const after = process.memoryUsage();
        const timings = run.getLastRunTimings();
        info(
          `${label} : ${ms} ms ; étapes ${JSON.stringify(timings)} ; transaction finale ${timings.transaction ?? "?"} ms ; heapUsed ${mb(before.heapUsed)} -> ${mb(after.heapUsed)} Mo (pic ${mb(peakHeap)}) ; rss ${mb(before.rss)} -> ${mb(after.rss)} Mo (pic ${mb(peakRss)}) ; PLUS LONG BLOCAGE de la boucle d'événements ${Math.round(maxBlock)} ms ; blocages > 250 ms : ${longGaps.join(" | ") || "aucun"}`,
        );
        expect(timings.transaction).toBeGreaterThanOrEqual(0);
        blocks.push(maxBlock);
        return ms;
      };

      const first = await report("finalizeAudit (1re exécution)", () => run.finalizeAudit(audit.id));
      const issues1 = await p.auditIssue.count({ where: { auditId: audit.id } });
      const a1 = await p.siteAudit.findUniqueOrThrow({ where: { id: audit.id } });
      info(`problèmes écrits : ${issues1} ; erreurs ${a1.errorCount}, avertissements ${a1.warningCount}, remarques ${a1.noticeCount} ; score ${a1.healthScore}`);

      // finalizeAudit ne touche plus un audit déjà SUCCESS : pour mesurer une vraie seconde exécution, on le remet en RUNNING.
      await p.siteAudit.update({ where: { id: audit.id }, data: { status: "RUNNING", finishedAt: null } });
      const second = await report("finalizeAudit (2e exécution)", () => run.finalizeAudit(audit.id));
      const issues2 = await p.auditIssue.count({ where: { auditId: audit.id } });
      const reeval = await report("reevaluateAudit", () => run.reevaluateAudit(audit.id));

      expect(issues1).toBeGreaterThan(0);
      expect(issues2).toBe(issues1);
      expect(first).toBeLessThan(MAX_MS);
      expect(second).toBeLessThan(MAX_MS);
      expect(reeval).toBeLessThan(MAX_MS);
      for (const b of blocks) expect(b).toBeLessThan(MAX_BLOCK_MS);
    },
    1_800_000,
  );
});
