import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { checkSite } from "./check-site.mjs";
import { isPortFree, trackedPids } from "./preview.mjs";

for (const missingTitle of [false, true]) {
  it(`recette statique : ${missingTitle ? "refuse une page sans titre" : "sonde le site"}, ecrit le rapport et arrete le serveur`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-check-site-test-"));
    const out = join(dir, "result.json");
    try {
      writeFileSync(join(dir, "index.html"), `<html lang="fr"><head>${missingTitle ? "" : "<title>Cabinet Exemple — conseil en gestion</title>"}<meta name="description" content="Le cabinet Exemple accompagne les entreprises dans leur gestion, leur organisation et leur croissance au quotidien."><link rel="canonical" href="https://exemple.test/"></head><body><h1>Bienvenue</h1></body></html>`);
      writeFileSync(join(dir, "robots.txt"), "User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n");
      writeFileSync(join(dir, "sitemap.xml"), '<urlset><url><loc>https://exemple.test/</loc></url></urlset>');
      const result = await checkSite({ dir, out });
      expect(result.ok).toBe(!missingTitle);
      expect(result.steps.start.ok).toBe(true);
      expect(JSON.parse(readFileSync(out, "utf8"))).toEqual(result);
      expect(await isPortFree(Number(result.detection.start.split(" ").at(-1)))).toBe(true);
      expect(trackedPids()).toEqual([]);
      if (missingTitle) expect(result.smoke.issues.some(issue => issue.code === "title_missing")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
}
