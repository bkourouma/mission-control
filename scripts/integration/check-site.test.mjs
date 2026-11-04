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
      expect(result.ok, JSON.stringify(result, null, 2)).toBe(!missingTitle);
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

it("qualifie les robots de production, avec installation en developpement et build/serveur en production", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mc-check-site-env-"));
  const out = join(dir, "result.json");
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "seo-env-fixture", private: true, scripts: { build: "node build.cjs", start: "node server.cjs" } }));
    writeFileSync(join(dir, "install.cjs"), 'require("fs").writeFileSync("install-env.json", JSON.stringify([process.env.NODE_ENV, process.env.VERCEL_ENV]));');
    writeFileSync(join(dir, "build.cjs"), `
      const fs = require("fs");
      fs.writeFileSync("index.html", '<html lang="fr"><head><title>Cabinet Exemple — conseil en gestion</title><meta name="description" content="Le cabinet Exemple accompagne les entreprises dans leur gestion, leur organisation et leur croissance au quotidien."><link rel="canonical" href="https://exemple.test/"></head><body><h1>Bienvenue</h1></body></html>');
      fs.writeFileSync("robots.txt", process.env.VERCEL_ENV === "production" ? "User-agent: *\\nAllow: /\\nSitemap: /sitemap.xml\\n" : "User-agent: *\\nDisallow: /\\n");
      fs.writeFileSync("sitemap.xml", '<urlset><url><loc>https://exemple.test/</loc></url></urlset>');
      fs.writeFileSync("build-env.json", JSON.stringify([process.env.NODE_ENV, process.env.VERCEL_ENV]));
    `);
    writeFileSync(join(dir, "server.cjs"), `
      const fs = require("fs");
      fs.writeFileSync("server-env.json", JSON.stringify([process.env.NODE_ENV, process.env.VERCEL_ENV]));
      require("http").createServer((req, res) => {
        const file = { "/": "index.html", "/robots.txt": "robots.txt", "/sitemap.xml": "sitemap.xml" }[req.url];
        res.setHeader("Content-Type", req.url === "/" ? "text/html" : req.url === "/robots.txt" ? "text/plain" : "application/xml");
        res.end(fs.readFileSync(file));
      }).listen(Number(process.env.PORT), "127.0.0.1");
    `);
    const result = await checkSite({ dir, out, installCommand: `"${process.execPath}" install.cjs` });
    expect(result.ok, JSON.stringify(result, null, 2)).toBe(true);
    expect(result.steps.install.ok).toBe(true);
    expect(result.steps.build.ok).toBe(true);
    expect(result.smoke.robots.disallowAll).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "install-env.json"), "utf8"))).toEqual(["development", "development"]);
    for (const phase of ["build", "server"]) {
      expect(JSON.parse(readFileSync(join(dir, `${phase}-env.json`), "utf8"))).toEqual(["production", "production"]);
    }
    expect(trackedPids()).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
