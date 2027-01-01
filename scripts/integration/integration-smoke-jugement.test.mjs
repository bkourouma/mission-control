/**
 * Jugement du test de fumée sur une prévisualisation réelle : sans base de données, sans domaine public, avec des pages neuves.
 * Une page neuve saine doit passer ; un défaut réellement apporté par la PR doit être vu, même sur une page déjà imparfaite.
 */
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkSite } from "./check-site.mjs";
import { SITE_ORIGINS, computeVerdict, parseArgs, renderMarkdown, siteOriginFromRemote } from "./core.mjs";
import { classifyTarget, compareSmoke, groupIssues, runSmoke } from "./smoke.mjs";

const TITLE = "Cabinet Dupont - Avocat en droit immobilier";
const DESC = "Cabinet d'avocats spécialisé en droit immobilier à Abidjan : conseil, contentieux et rédaction d'actes pour particuliers.";
const PROD = "https://exemple.test";

const servers = [];
afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise((done) => { server.close(done); server.closeAllConnections?.(); })));
});

/** Page HTML saine ; `links` : liens du corps, `canonical` : adresse complète, `head` : balises en plus. */
const page = ({ path = "/", links = [], canonical = `${PROD}${path}`, head = "" } = {}) => ({
  status: 200,
  body:
    `<!doctype html><html lang="fr"><head><title>${TITLE}</title><meta name="description" content="${DESC}">` +
    `<link rel="canonical" href="${canonical}">${head}</head><body><h1>Bienvenue</h1>${links.map((l) => `<a href="${l}">${l}</a>`).join("")}</body></html>`,
});

/** Site local décrit par chemin : { status, body, headers, delayMs }. robots.txt et sitemap.xml (`urls`) sont ajoutés. */
async function site(routes, { urls = Object.keys(routes).map((p) => `${PROD}${p}`), headers = {} } = {}) {
  const hits = [];
  const all = {
    "/robots.txt": { status: 200, type: "text/plain", body: "User-agent: *\nAllow: /\n" },
    "/sitemap.xml": { status: 200, type: "application/xml", body: `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>` },
    ...routes,
  };
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const route = all[req.url] ?? { status: 404, body: "absente" };
    const send = () => {
      res.writeHead(route.status, { "content-type": route.type ?? "text/html", ...headers, ...route.headers });
      res.end(req.method === "HEAD" ? "" : route.body);
    };
    if (route.delayMs) setTimeout(send, route.delayMs);
    else send();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, hits };
}

const ok = { ok: true };
/** Même enchaînement que integrate.mjs : sonde de la branche, puis de la référence, comparaison et verdict. */
async function judge(base, branch, pages, options = {}) {
  const after = await runSmoke({ baseUrl: branch.baseUrl, pages, ...options });
  const priorityTargets = after.issues.filter((i) => i.code === "internal_link_broken").map((i) => i.target);
  const before = await runSmoke({ baseUrl: base.baseUrl, pages, priorityTargets, ...options });
  const comparison = compareSmoke(before, after);
  const verdict = computeVerdict({ branches: [{ name: "claude/a", status: "integree" }], steps: { install: ok, build: ok, start: ok }, smoke: after, comparison });
  return { ...verdict, comparison, before, after };
}
const codes = (issues, level) => issues.filter((i) => !level || i.level === level).map((i) => `${i.path} ${i.code}${i.target ? ` ${i.target}` : ""}`).sort();

describe("page neuve saine : READY_TO_MERGE", () => {
  it("S8 : le menu renvoie à une page qui répond 500 sans base de données", async () => {
    const menu = ["/blog"];
    const routes = { "/": page({ links: menu }), "/blog": { status: 500, body: "base absente" } };
    const r = await judge(await site(routes), await site({ ...routes, "/offre": page({ path: "/offre", links: menu }) }), ["/", "/offre"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(r.comparison.newIssues).toEqual([]);
    expect(codes(r.after.issues, "warn")).toContain("/offre internal_link_unverified /blog");
  });

  it("S8 : le pied de page contient un lien déjà cassé (404) sur la branche par défaut", async () => {
    const menu = ["/ancienne"];
    const routes = { "/": page({ links: menu }) };
    const r = await judge(await site(routes), await site({ ...routes, "/offre": page({ path: "/offre", links: menu }) }), ["/", "/offre"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.existingIssues)).toEqual(["/ internal_link_broken /ancienne", "/offre internal_link_broken /ancienne"]);
  });

  it("S2 : elle est volontairement hors du sitemap (avertissement)", async () => {
    const routes = { "/": page() };
    const r = await judge(await site(routes), await site({ ...routes, "/merci": page({ path: "/merci" }) }, { urls: [`${PROD}/`] }), ["/", "/merci"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.newIssues, "warn")).toEqual(["/merci sitemap_page_missing"]);
  });

  it("S1 : un lien local redirige vers une autre origine (espace client)", async () => {
    const routes = { "/": page(), "/connexion": { status: 307, body: "", headers: { location: "https://app.exemple.test/login" } } };
    const r = await judge(await site(routes), await site({ ...routes, "/offre": page({ path: "/offre", links: ["/connexion"] }) }), ["/", "/offre"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(r.after.issues).toEqual([]);
  });

  it("S3 : la prévisualisation impose noindex à toutes les pages", async () => {
    const headers = { "x-robots-tag": "noindex" };
    const routes = { "/": page() };
    const r = await judge(await site(routes, { headers }), await site({ ...routes, "/offre": page({ path: "/offre" }) }, { headers }), ["/", "/offre"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.existingIssues)).toContain("/offre noindex_header");
  });

  it("S4 : le sitemap cite deux hôtes et le domaine du site est fourni", async () => {
    const urls = [`${PROD}/`, `${PROD}/offre`, "https://aide.exemple.test/"];
    const routes = { "/": page() };
    const r = await judge(await site(routes, { urls }), await site({ ...routes, "/offre": page({ path: "/offre" }) }, { urls }), ["/", "/offre"], { siteOrigin: PROD });
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(r.after.issues).toEqual([]);
  });

  it("S6 : le sitemap est en localhost et la canonical en production, domaine du site inconnu : avertissement", async () => {
    const urls = ["http://localhost:4000/", "http://localhost:4000/offre"];
    const routes = { "/": page() };
    const r = await judge(await site(routes, { urls }), await site({ ...routes, "/offre": page({ path: "/offre" }) }, { urls }), ["/", "/offre"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.newIssues)).toEqual(["/offre canonical_origin_unverified"]);
  });

  it("une canonical en localhost (site construit sans son adresse publique) est celle du site, même si le domaine est fourni", async () => {
    const urls = ["http://localhost:4000/"];
    const s = await site({ "/": page({ canonical: "http://localhost:4000" }) }, { urls });
    expect((await runSmoke({ baseUrl: s.baseUrl, siteOrigin: PROD })).issues).toEqual([]);
  });

  it("une page noindex qui hérite des hreflang de l'accueil n'attend ni lien retour ni sitemap", async () => {
    const head = `<link rel="alternate" hreflang="fr" href="${PROD}/"><link rel="alternate" hreflang="en" href="${PROD}/en">`;
    const s = await site(
      { "/": page({ head }), "/en": page({ path: "/en", head }), "/annulation": page({ path: "/annulation", head: `${head}<meta name="robots" content="noindex">` }) },
      { urls: [`${PROD}/`, `${PROD}/en`] },
    );
    const report = await runSmoke({ baseUrl: s.baseUrl, pages: ["/", "/en", "/annulation"] });
    expect(codes(report.issues)).toEqual(["/annulation noindex"]);
  });
});

describe("défaut apporté par la PR : NEEDS_FIX", () => {
  it("un vrai lien 404 ajouté sur une page neuve", async () => {
    const routes = { "/": page() };
    const r = await judge(await site(routes), await site({ ...routes, "/offre": page({ path: "/offre", links: ["/nexiste-pas"] }) }), ["/", "/offre"]);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons).toEqual(["SEO : /offre — Lien interne cassé : /nexiste-pas (HTTP 404)."]);
  });

  it("S5 : un deuxième lien cassé sur une page qui en avait déjà un", async () => {
    const r = await judge(await site({ "/": page({ links: ["/ancienne"] }) }), await site({ "/": page({ links: ["/ancienne", "/nouvelle"] }) }), ["/"]);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/ internal_link_broken /nouvelle"]);
    expect(codes(r.comparison.existingIssues)).toEqual(["/ internal_link_broken /ancienne"]);
  });

  it("une page supprimée alors que tout le site y renvoie : un seul motif", async () => {
    const pages = ["/", "/offre"];
    const routes = { "/": page({ links: ["/blog"] }), "/offre": page({ path: "/offre", links: ["/blog"] }) };
    const r = await judge(await site({ ...routes, "/blog": page({ path: "/blog" }) }), await site(routes), pages);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons).toEqual(["SEO : / et 1 autre(s) page(s) — Lien interne cassé : /blog (HTTP 404)."]);
    expect(renderMarkdown({ verdict: r.verdict, smoke: r.after, comparison: r.comparison }).match(/\/blog \(HTTP 404\)/g)).toHaveLength(1);
  });

  it("une page qui répondait 500 sans base et qui n'existe plus (404)", async () => {
    const routes = { "/": page({ links: ["/blog"] }) };
    const r = await judge(await site({ ...routes, "/blog": { status: 500, body: "" } }), await site(routes), ["/"]);
    expect(r.verdict).toBe("NEEDS_FIX");
  });

  it("S3 : noindex nouveau sur une page existante, même si les autres l'ont déjà", async () => {
    const blocked = { "x-robots-tag": "noindex" };
    const before = { "/": { ...page(), headers: blocked }, "/offre": page({ path: "/offre" }) };
    const after = { ...before, "/offre": { ...page({ path: "/offre" }), headers: blocked } };
    const r = await judge(await site(before), await site(after), ["/", "/offre"]);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/offre noindex_header"]);
  });

  it("S3 : page neuve en noindex alors que le reste du site est indexable", async () => {
    const routes = { "/": page() };
    const neuve = page({ path: "/offre", head: '<meta name="robots" content="noindex">' });
    expect((await judge(await site(routes), await site({ ...routes, "/offre": neuve }), ["/", "/offre"])).verdict).toBe("NEEDS_FIX");
  });

  it("S4 : canonical vers un autre domaine quand celui du site est connu", async () => {
    const urls = [`${PROD}/`, "https://aide.exemple.test/"];
    const r = await judge(await site({ "/": page() }, { urls }), await site({ "/": page({ canonical: "https://autre.test/" }) }, { urls }), ["/"], { siteOrigin: PROD });
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/ canonical_out_of_origin"]);
  });
});

describe("liens : plafond, méthode et temps", () => {
  const filler = Array.from({ length: 50 }, (_, i) => `/p${i}`);
  const fillerRoutes = Object.fromEntries(filler.map((p) => [p, { status: 200, body: "ok" }]));

  it("un lien déjà cassé, poussé sous le plafond de 50 par la PR, n'est pas nouveau", async () => {
    const before = { ...fillerRoutes, "/": page({ links: [...filler, "/ancienne"] }) };
    const after = { ...fillerRoutes, "/": page({ links: [...filler.slice(1), "/ancienne"] }) };
    const r = await judge(await site(before), await site(after), ["/"]);
    expect(codes(r.after.issues)).toEqual(["/ internal_link_broken /ancienne"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
  });

  it("un 404 à HEAD est confirmé par GET", async () => {
    const s = await site({ "/": page({ links: ["/api-lente", "/absente"] }) });
    const report = await runSmoke({
      baseUrl: s.baseUrl,
      fetchImpl: (url, init) => (url.endsWith("/api-lente") ? Promise.resolve(new Response(init.method === "HEAD" ? null : "ok", { status: init.method === "HEAD" ? 404 : 200 })) : fetch(url, init)),
    });
    expect(codes(report.issues)).toEqual(["/ internal_link_broken /absente"]);
  });

  it("délai dépassé et accès refusé : avertissement", async () => {
    const s = await site({ "/": page({ links: ["/lente", "/privee"] }), "/lente": { status: 200, body: "", delayMs: 2000 }, "/privee": { status: 403, body: "" } });
    const report = await runSmoke({ baseUrl: s.baseUrl, timeoutMs: 400 });
    expect(codes(report.issues, "error")).toEqual([]);
    expect(codes(report.issues, "warn")).toEqual(["/ internal_link_unverified /lente", "/ internal_link_unverified /privee"]);
  });

  it("S7 : le temps total est borné ; le reste est annoncé comme non vérifié", async () => {
    const slow = Object.fromEntries(filler.map((p) => [p, { status: 200, body: "", delayMs: 5000 }]));
    const s = await site({ ...slow, "/": page({ links: filler }) });
    const started = Date.now();
    const report = await runSmoke({ baseUrl: s.baseUrl, timeoutMs: 1000, budgetMs: 1500 });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(report.errors).toBe(0);
    const warning = report.issues.find((i) => i.code === "probe_budget_exceeded");
    expect(warning).toMatchObject({ path: "*", level: "warn" });
    expect(warning.message).toMatch(/\d+ lien\(s\) ou cible\(s\) non vérifié\(s\)/);
  }, 20_000);

  it("S7 : budget épuisé, les liens cassés de la branche restent vérifiés sur la référence", async () => {
    const s = await site({ "/": page({ links: ["/a", "/ancienne"] }), "/a": { status: 200, body: "" } });
    const report = await runSmoke({ baseUrl: s.baseUrl, budgetMs: 0, priorityTargets: ["/ancienne"] });
    expect(codes(report.issues)).toEqual(["* probe_budget_exceeded", "/ internal_link_broken /ancienne"]);
  });

  it("classifyTarget : seule l'absence prouvée est une erreur", () => {
    for (const status of [404, 410]) expect(classifyTarget({ status })).toBe("broken");
    for (const status of [401, 403, 429, 500, 502, 503, null]) expect(classifyTarget({ status })).toBe("unverified");
    expect(classifyTarget({ status: 404, error: "ECONNRESET" })).toBe("unverified");
    expect(classifyTarget({ status: 200 })).toBe("ok");
  });

  it("groupIssues ne regroupe pas deux défauts propres à deux pages", () => {
    const issue = (path) => ({ path, code: "h1_missing", level: "error", message: "Aucun titre H1." });
    expect(groupIssues([issue("/a"), issue("/b")])).toHaveLength(2);
  });
});

describe("domaine public du site", () => {
  it("SITE_ORIGINS est identique à docs/superviseur/sites.json", () => {
    const { sites } = JSON.parse(readFileSync(new URL("../../docs/superviseur/sites.json", import.meta.url), "utf8"));
    expect(Object.fromEntries(sites.map((s) => [s.repo, s.origin]))).toEqual(SITE_ORIGINS);
  });

  it("déduit le domaine du dépôt distant (https, ssh, avec identifiants), jamais d'un dépôt inconnu", () => {
    for (const url of ["https://github.com/bkourouma/cliniquepro_web_v2.git", "git@github.com:bkourouma/cliniquepro_web_v2.git", "https://x:y@github.com/BKourouma/cliniquepro_web_v2/"]) {
      expect(siteOriginFromRemote(url)).toBe("https://cliniquepro.cloud");
    }
    for (const url of ["https://github.com/autre/cliniquepro_web_v2", "https://notgithub.com/bkourouma/cliniquepro_web_v2", "/tmp/origin.git", "", null]) expect(siteOriginFromRemote(url)).toBeNull();
  });

  it("--site-origin : origine http(s) seulement", () => {
    const args = (v) => ["--repo-dir", ".", "--branches", "claude/a", "--site-origin", v];
    expect(parseArgs(args("https://exemple.test/accueil")).siteOrigin).toBe("https://exemple.test");
    expect(parseArgs(args("exemple")).error).toMatch(/--site-origin/);
  });

  it("check-site transmet le domaine du dépôt : sitemap à deux hôtes et page hors domaine refusée", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-check-origin-"));
    try {
      const write = (canonical) => writeFileSync(join(dir, "index.html"), page({ canonical }).body);
      writeFileSync(join(dir, "robots.txt"), "User-agent: *\nAllow: /\n");
      writeFileSync(join(dir, "sitemap.xml"), "<urlset><url><loc>https://cliniquepro.cloud/</loc></url><url><loc>https://aide.exemple.test/</loc></url></urlset>");
      mkdirSync(join(dir, "sub"));
      execFileSync("git", ["init", "-q"], { cwd: dir });
      execFileSync("git", ["remote", "add", "origin", "https://github.com/bkourouma/cliniquepro_web_v2.git"], { cwd: dir });
      write("https://cliniquepro.cloud/");
      const good = await checkSite({ dir, out: join(dir, "r.json") });
      expect(good.ok, JSON.stringify(good.smoke?.issues)).toBe(true);
      write("https://autre.test/");
      const bad = await checkSite({ dir, out: join(dir, "r.json") });
      expect(bad.smoke.issues.map((i) => i.code)).toEqual(["canonical_out_of_origin"]);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, 30_000);
});
