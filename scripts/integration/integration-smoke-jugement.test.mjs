/**
 * Jugement du test de fumée sur une prévisualisation réelle : sans base de données, sans domaine public, avec des pages neuves.
 * Une page neuve saine doit passer ; un défaut réellement apporté par la PR doit être vu, même sur une page déjà imparfaite.
 */
import { createServer } from "node:http";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { checkSite } from "./check-site.mjs";
import { needsSecondPass } from "./integrate.mjs";
import { SITE_ORIGINS, computeVerdict, parseArgs, renderMarkdown, siteOriginFromRemote } from "./core.mjs";
import { MAX_INTERNAL_LINKS_PER_PAGE, classifyTarget, compareSmoke, groupIssues, runSmoke, targetsToRecheck } from "./smoke.mjs";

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

/** Site local décrit par chemin : { status, body, headers, delayMs, stream(res) }. robots.txt et sitemap.xml (`urls`) sont ajoutés. */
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
    if (route.stream) route.stream(res);
    else if (route.delayMs) setTimeout(send, route.delayMs);
    else send();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, hits };
}

const ok = { ok: true };
/** Même enchaînement que integrate.mjs : branche, référence, comparaison, second passage s'il reste des cibles nouvelles, verdict. */
async function judge(base, branch, pages, { secondPass = {}, ...options } = {}) {
  let after = await runSmoke({ baseUrl: branch.baseUrl, pages, ...options });
  const before = await runSmoke({ baseUrl: base.baseUrl, pages, priorityTargets: targetsToRecheck(after), ...options });
  let comparison = compareSmoke(before, after);
  if (secondPass && needsSecondPass(comparison, 120_000)) {
    after = await runSmoke({ baseUrl: branch.baseUrl, pages, previous: after, priorityTargets: [...comparison.uncheckedNew, ...comparison.uncheckedKnown], ...options, ...secondPass });
    comparison = compareSmoke(before, after);
  }
  const verdict = computeVerdict({ branches: [{ name: "claude/a", status: "integree" }], steps: { install: ok, build: ok, start: ok }, smoke: after, comparison });
  return { ...verdict, comparison, before, after, markdown: renderMarkdown({ ...verdict, smoke: after, comparison, defaultBranch: "main" }) };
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

describe("page sondée en erreur HTTP", () => {
  it("page neuve en 500 alors que la référence répond 404 : erreur de la PR", async () => {
    const routes = { "/": page() };
    const r = await judge(await site(routes), await site({ ...routes, "/offre": { status: 500, body: "boum" } }), ["/", "/offre"]);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/offre http_status"]);
  });

  it("404 des deux côtés : la page demandée n'existe pas, ce n'est pas un état déjà connu", async () => {
    const routes = { "/": page() };
    expect((await judge(await site(routes), await site(routes), ["/", "/offre"])).verdict).toBe("NEEDS_FIX");
  });

  it("500 des deux côtés (page qui lit la base) et page /404 du site : état existant", async () => {
    const routes = { "/": page(), "/blog": { status: 500, body: "" } };
    const r = await judge(await site(routes), await site(routes), ["/", "/blog", "/404"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.existingIssues)).toEqual(["/404 http_status", "/blog http_status"]);
  });
});

describe("page indisponible", () => {
  const ko = { status: 500, body: "" };
  const slowPage = { ...page({ path: "/blog" }), delayMs: 1500 };

  it("délai dépassé d'un côté, 5xx de l'autre : état existant ; page saine devenue 5xx : erreur", async () => {
    const run = async (before, after) => (await judge(await site({ "/": page(), "/blog": before }), await site({ "/": page(), "/blog": after }), ["/", "/blog"], { timeoutMs: 500 })).verdict;
    expect(await run(slowPage, ko)).toBe("READY_TO_MERGE");
    expect(await run(ko, slowPage)).toBe("READY_TO_MERGE");
    expect(await run(page({ path: "/blog" }), ko)).toBe("NEEDS_FIX");
  });

  it.each([
    ["interrompu", (res) => setTimeout(() => res.destroy(), 50)],
    ["sans fin", () => {}],
  ])("200 sain devenu 200 au corps %s : erreur de la PR", async (_, then) => {
    const stream = (res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.write("<!doctype html><html><head>");
      then(res);
    };
    const routes = { "/": page(), "/blog": page({ path: "/blog" }) };
    const r = await judge(await site(routes), await site({ ...routes, "/blog": { stream } }), ["/", "/blog"], { timeoutMs: 500 });
    expect(r.after.pages[1]).toMatchObject({ status: 200, error: expect.any(String) });
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/blog fetch_error"]);
  });

  it("aucune page lisible sur la branche, même si la référence est dans le même état : FAILED", async () => {
    const away = { status: 307, body: "", headers: { location: "https://app.exemple.test/login" } };
    for (const route of [ko, away]) {
      const routes = { "/": route, "/blog": route };
      const r = await judge(await site(routes), await site(routes), ["/", "/blog"], { siteOrigin: PROD });
      expect(r.verdict).toBe("FAILED");
      expect(r.reasons).toEqual(["Aucune page sondée n'a rendu de HTML en 200 : rien n'a pu être contrôlé."]);
    }
  });
});

describe("temps épuisé", () => {
  const slowLinks = Array.from({ length: 40 }, (_, i) => `/lent${i}`);
  const slow = Object.fromEntries(slowLinks.map((p) => [p, { status: 200, body: "x", delayMs: 300 }]));

  it("le budget ne démarre qu'une fois les pages chargées", async () => {
    const before = { "/": { ...page(), delayMs: 900 } };
    const after = { "/": { ...page({ links: ["/absente"] }), delayMs: 900 } };
    const r = await judge(await site(before), await site(after), ["/"], { budgetMs: 700 });
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/ internal_link_broken /absente"]);
  });

  it("des cibles nouvelles non vérifiées : contrôle incomplet, FAILED", async () => {
    const r = await judge(await site({ "/": page() }), await site({ ...slow, "/": page({ links: slowLinks }) }), ["/"], { budgetMs: 0, secondPass: null });
    expect(r.verdict).toBe("FAILED");
    expect(r.comparison.uncheckedNew).toHaveLength(40);
    expect(r.reasons).toEqual(["Contrôle SEO incomplet : 40 lien(s) ou cible(s) nouveau(x) non vérifié(s) : /lent0, /lent1, /lent2, /lent3, /lent4…."]);
  });

  it("une erreur prouvée l'emporte sur un contrôle incomplet (elle doit partir en correction)", async () => {
    const neuve = page({ links: slowLinks }).body.replace("<h1>Bienvenue</h1>", "");
    const r = await judge(await site({ "/": page() }), await site({ ...slow, "/": { status: 200, body: neuve } }), ["/"], { budgetMs: 0, secondPass: null });
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons.join("\n")).toMatch(/Aucun titre H1[\s\S]*Contrôle SEO incomplet/);
  });

  it("site lent sans lien nouveau, référence lente aussi : pas bloqué, mais l'avertissement reste visible", async () => {
    const routes = { ...slow, "/": page({ links: slowLinks }) };
    const r = await judge(await site(routes), await site(routes), ["/"], { budgetMs: 400 });
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.newIssues)).toEqual(["* probe_budget_exceeded"]);
    expect(r.markdown).toMatch(/Temps accordé au test épuisé/);
  });

  it("au second passage, la cible nouvelle est vérifiée avant les cibles connues, même sur la dernière page", async () => {
    const before = { ...slow, "/": page({ links: slowLinks }), "/offre": page({ path: "/offre" }) };
    const after = { ...before, "/offre": page({ path: "/offre", links: [...slowLinks, "/absente"] }) };
    const branch = await site(after);
    const r = await judge(await site(before), branch, ["/", "/offre"], { budgetMs: 400 });
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons).toEqual(["SEO : /offre — Lien interne cassé : /absente (HTTP 404)."]);
  });

  it("un lien connu, cassé par la PR derrière des liens lents, est vu au second passage", async () => {
    const before = { ...slow, "/": page({ links: [...slowLinks, "/tarifs"] }), "/tarifs": page({ path: "/tarifs" }) };
    const after = { ...before, "/tarifs": { status: 404, body: "" } };
    const r = await judge(await site(before), await site(after), ["/"], { budgetMs: 400, secondPass: { budgetMs: 10_000 } });
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons).toEqual(["SEO : / — Lien interne cassé : /tarifs (HTTP 404)."]);
  }, 20_000);

  it("un lien connu que la référence n'a pas pu vérifier n'est pas reproché à la PR", () => {
    const target = { role: "link", page: "/", key: "/ancienne" };
    const issue = { path: "/", code: "internal_link_broken", level: "error", message: "Lien interne cassé : /ancienne (HTTP 404).", target: "/ancienne" };
    const r = compareSmoke({ pages: [], issues: [], targets: [{ ...target, state: "skipped" }] }, { pages: [], issues: [issue], targets: [{ ...target, state: "broken", status: 404 }] });
    expect(r.newIssues).toMatchObject([{ code: "internal_link_broken", level: "warn" }]);
  });

  it("au second passage, les cibles connues que la référence a vues répondre passent d'abord", () => {
    const link = (key, state) => ({ role: "link", page: "/", key, state });
    const r = compareSmoke({ targets: [link("/a", "skipped"), link("/b", "ok"), link("/c", "broken"), link("/d", "ok")] }, { targets: ["/a", "/b", "/c", "/d"].map((key) => link(key, "skipped")) });
    expect(r.uncheckedKnown).toEqual(["/b", "/d", "/a", "/c"]);
  });

  it("second passage seulement s'il reste plus de 60 s ; le délai de grâce des cibles prioritaires est borné", async () => {
    expect(needsSecondPass({ uncheckedNew: ["/a"], uncheckedKnown: [] }, 59_000)).toBe(false);
    expect(needsSecondPass({ uncheckedNew: ["/a"], uncheckedKnown: [] }, 61_000)).toBe(true);
    expect(needsSecondPass({ uncheckedNew: [], uncheckedKnown: ["/a"] }, 61_000)).toBe(true);
    expect(needsSecondPass({ uncheckedNew: [], uncheckedKnown: [] }, 61_000)).toBe(false);
    const s = await site({ "/": page({ links: ["/a"] }), "/a": { status: 200, body: "x" } });
    const late = await runSmoke({ baseUrl: s.baseUrl, budgetMs: -61_000, priorityTargets: ["/a"] });
    expect(codes(late.issues)).toEqual(["* probe_budget_exceeded"]);
  });

  it("le second passage reprend les liens déjà vérifiés sans les sonder de nouveau", async () => {
    const s = await site({ "/": page({ links: ["/a", "/b"] }), "/a": { status: 200, body: "x" }, "/b": { status: 200, body: "x" } });
    const first = await runSmoke({ baseUrl: s.baseUrl });
    s.hits.length = 0;
    const second = await runSmoke({ baseUrl: s.baseUrl, previous: first });
    expect(s.hits.filter((h) => /\/[ab]$/.test(h))).toEqual([]);
    expect(second.targets).toEqual(first.targets);
  });
});

describe("plafond de liens par page", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `/p${i}`);
  const served = (links) => Object.fromEntries(links.map((p) => [p, { status: 200, body: "x" }]));

  it("un lien cassé au-delà du 50e est vu", async () => {
    const links = many(60);
    const r = await judge(await site({ ...served(links), "/": page({ links }) }), await site({ ...served(links), "/": page({ links: [...links, "/absente"] }) }), ["/"]);
    expect(r.verdict).toBe("NEEDS_FIX");
  });

  it("au-delà du plafond : annoncé ; bloquant seulement si les liens restants sont nouveaux", async () => {
    const links = many(MAX_INTERNAL_LINKS_PER_PAGE + 3);
    const full = { ...served(links), "/": page({ links }) };
    const known = await judge(await site(full), await site(full), ["/"], { secondPass: null });
    expect(known.verdict, known.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(known.markdown).toMatch(/503 liens internes sur la page : 3 non vérifié/);

    const incomplete = await judge(await site({ "/": page() }), await site(full), ["/"], { secondPass: null });
    expect(incomplete.verdict).toBe("FAILED");
    const completed = await judge(await site({ "/": page() }), await site(full), ["/"]);
    expect(completed.verdict, completed.reasons.join("\n")).toBe("READY_TO_MERGE");
  }, 60_000);
});

describe("canonical", () => {
  it("canonical et sitemap partis ensemble vers un autre domaine que celui du site", async () => {
    const after = { "/": page({ canonical: "https://autre.test/" }) };
    const r = await judge(await site({ "/": page() }), await site(after, { urls: ["https://autre.test/"] }), ["/"], { siteOrigin: PROD });
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues, "error")).toEqual(["/ canonical_out_of_origin"]);
  });

  it("une page neuve dont la canonical vise une page absente, même si une autre page a déjà ce défaut", async () => {
    const routes = { "/": page({ canonical: `${PROD}/absente` }) };
    const r = await judge(await site(routes), await site({ ...routes, "/offre": page({ path: "/offre", canonical: `${PROD}/absente` }) }), ["/", "/offre"]);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/offre canonical_target_error /absente"]);
    expect(codes(r.comparison.existingIssues)).toEqual(["/ canonical_target_error /absente"]);
  });
});

describe("redirections", () => {
  const redirect = (location) => ({ status: 308, body: "", headers: { location } });
  const withLink = async (location, options = {}) => {
    const routes = { "/": page(), "/vieux": redirect(location), "/boucle-b": redirect("/vieux") };
    return judge(await site(routes), await site({ ...routes, "/offre": page({ path: "/offre", links: ["/vieux"] }) }), ["/", "/offre"], options);
  };

  it.each(["http://localhost:4000/absente", `${PROD}/absente`, "https://www.exemple.test/absente"])("lien redirigé vers %s (le site lui-même) : suivi en local, cassé", async (location) => {
    for (const options of [{}, { siteOrigin: PROD }]) {
      const r = await withLink(location, options);
      expect(r.verdict).toBe("NEEDS_FIX");
      expect(codes(r.comparison.newIssues)).toEqual(["/offre internal_link_broken /vieux"]);
    }
  });

  it("boucle de redirections sur un lien neuf : cassé", async () => {
    const r = await withLink("/boucle-b");
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons).toEqual(["SEO : /offre — Lien interne cassé : /vieux (boucle de redirections)."]);
  });

  it("la même page à l'adresse publique (http vers https) n'est pas une boucle : avertissement", async () => {
    const r = await withLink(`${PROD}/vieux`);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.newIssues)).toEqual(["/offre internal_link_unverified /vieux"]);
  });

  it("une page sondée qui redirige vers l'hôte du site, connu par le seul sitemap, est suivie", async () => {
    const s = await site({ "/vieux": redirect(`${PROD}/`), "/": page() });
    const report = await runSmoke({ baseUrl: s.baseUrl, pages: ["/vieux"] });
    expect(report.pages[0]).toMatchObject({ status: 200, error: null });
  });

  it("un chemin en « //hote » ne fait jamais sortir du serveur sondé", async () => {
    const seen = [];
    const report = await runSmoke({
      baseUrl: "http://127.0.0.1:3000",
      siteOrigin: PROD,
      fetchImpl: async (url) => (seen.push(url), new Response("", { status: 308, headers: { location: `${PROD}//intrus.test/x` } })),
    });
    expect(report.errors).toBeGreaterThan(0);
    for (const url of seen) expect(new URL(url).host).toBe("127.0.0.1:3000");
  });
});

describe("contenu d'une page sondée", () => {
  const text = (chars) => `<p>${"mot ".repeat(Math.ceil(chars / 4))}</p>`;
  const nav = `<nav>${"Menu du site ".repeat(40)}</nav><footer>${"Pied de page ".repeat(40)}</footer>`;
  const withText = (chars) => ({ status: 200, body: page().body.replace("</body>", `${text(chars)}${nav}</body>`) });
  const verdictOf = async (before, after) => judge(await site({ "/": before }), await site({ "/": after }), ["/"]);

  it("corps vide ou réponse non HTML : erreur", async () => {
    const empty = await verdictOf(page(), { status: 200, body: "" });
    expect([empty.verdict, codes(empty.comparison.newIssues)]).toEqual(["NEEDS_FIX", ["/ page_empty"]]);
    const json = await verdictOf(page(), { status: 200, type: "application/json", body: "{}" });
    expect([json.verdict, codes(json.comparison.newIssues)]).toEqual(["NEEDS_FIX", ["/ page_not_html"]]);
  });

  it("texte effondré alors que le menu et le pied de page restent : erreur", async () => {
    const r = await verdictOf(withText(3000), withText(100));
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(codes(r.comparison.newIssues)).toEqual(["/ content_collapsed"]);
  });

  it("texte déplacé dans des <header> de section, avec ou sans <main> : le contenu est toujours là", async () => {
    const html = (body) => ({ status: 200, body: page().body.replace("</body>", `${body}${nav}</body>`) });
    for (const wrap of [(x) => x, (x) => `<header>${"En-tête du site ".repeat(10)}</header><main>${x}</main>`]) {
      const before = html(wrap(`<section>${text(3000)}</section>`));
      expect((await verdictOf(before, html(wrap(`<section><header>${text(3000)}</header></section>`)))).verdict).toBe("READY_TO_MERGE");
      expect((await verdictOf(before, html(wrap("<section></section>")))).verdict).toBe("NEEDS_FIX");
    }
    // Décor du site seul : il ne compte pas pour du contenu.
    expect((await verdictOf(html(text(3000)), html(`<header>${text(3000)}</header>`))).verdict).toBe("NEEDS_FIX");
  });

  it("page raccourcie (30 % du texte) ou déjà courte : acceptée", async () => {
    expect((await verdictOf(withText(3000), withText(900))).verdict).toBe("READY_TO_MERGE");
    expect((await verdictOf(withText(400), withText(0))).verdict).toBe("READY_TO_MERGE");
  });
});

describe("cible en 5xx sur la branche", () => {
  const ko = { status: 500, body: "" };

  it("200 sur la référence : erreur, une seule fois pour tout le site", async () => {
    const pages = ["/", "/offre"];
    const routes = { "/": page({ links: ["/tarifs"] }), "/offre": page({ path: "/offre", links: ["/tarifs"] }) };
    const r = await judge(await site({ ...routes, "/tarifs": page({ path: "/tarifs" }) }), await site({ ...routes, "/tarifs": ko }), pages);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons).toEqual(["SEO : / et 1 autre(s) page(s) — Page en erreur : /tarifs répond HTTP 500 alors qu'elle répond 200 sur la branche par défaut."]);
  });

  it("200 sur la référence, où aucune page sondée n'y renvoyait : erreur", async () => {
    const r = await judge(await site({ "/": page(), "/tarifs": page({ path: "/tarifs" }) }), await site({ "/": page({ links: ["/tarifs"] }), "/tarifs": ko }), ["/"]);
    expect(r.verdict).toBe("NEEDS_FIX");
  });

  it("5xx des deux côtés (site sans base) : avertissement", async () => {
    const r = await judge(await site({ "/": page(), "/blog": ko }), await site({ "/": page({ links: ["/blog"] }), "/blog": ko }), ["/"]);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(codes(r.comparison.newIssues)).toEqual(["/ internal_link_unverified /blog"]);
  });
});

describe("valeurs reprises de la page", () => {
  it("tronquées à 200 caractères, sans saut de ligne ni lien cliquable dans le Markdown", async () => {
    const canonical = `https://autre.test/${"a".repeat(3000)}`;
    const link = `/[cliquer](https://intrus.test)&#10;www.intrus.test/${"b".repeat(3000)}`;
    const r = await judge(await site({ "/": page() }), await site({ "/": page({ canonical, links: [link] }) }), ["/"], { siteOrigin: PROD });
    expect(r.comparison.newIssues).toHaveLength(2);
    for (const issue of r.comparison.newIssues) {
      expect(issue.message.length).toBeLessThan(300);
      expect(issue.message).not.toMatch(/[\r\n]/);
    }
    expect(r.markdown).not.toMatch(/a{201}|b{201}/);
    expect(r.markdown).not.toMatch(/\]\(|:\/\/|www\./);
  });

  it("check-site : un --site-origin invalide est refusé, pas ignoré", () => {
    const script = fileURLToPath(new URL("./check-site.mjs", import.meta.url));
    for (const value of [["exemple"], ["ftp://exemple.fr"], []]) {
      const r = spawnSync(process.execPath, [script, "--dir", join(tmpdir(), "mc-dossier-absent"), "--out", join(tmpdir(), "mc-site-origin-invalide.json"), "--site-origin", ...value], { encoding: "utf8" });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/--site-origin/);
    }
  }, 30_000);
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
