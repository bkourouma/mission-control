import { describe, expect, it } from "vitest";
import {
  buildReclaimItems,
  closestPage,
  flagKey,
  MIN_PROXIMITY,
  normalizeTargetUrl,
  pathWords,
  proximityScore,
  redirectRules,
  targetPath,
  type ProviderFlag,
  type ReclaimAuditPage,
  type ReclaimLink,
} from "./reclaim";

const page = (url: string, over: Partial<ReclaimAuditPage> = {}): ReclaimAuditPage => ({
  url,
  finalUrl: null,
  statusCode: 200,
  redirects: false,
  title: null,
  indexable: true,
  contentType: "text/html; charset=utf-8",
  ...over,
});

const link = (urlTo: string, domainFrom: string, domainRank: number | null, over: Partial<ReclaimLink> = {}): ReclaimLink => ({
  urlFrom: `https://${domainFrom}/article`,
  urlTo,
  domainFrom,
  domainRank,
  ...over,
});

const SITE = "exemple.com";

describe("normalizeTargetUrl", () => {
  it("hôte en minuscules, sans www, sans fragment, barre finale et protocole indifférents", () => {
    const keys = [
      "https://www.Exemple.com/Blog/Page/",
      "http://exemple.com/Blog/Page",
      "https://exemple.com/Blog/Page#haut",
      "exemple.com/Blog/Page",
    ].map(normalizeTargetUrl);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toBe("exemple.com/Blog/Page");
  });
  it("garde la casse du chemin et les paramètres, la racine reste « / »", () => {
    expect(normalizeTargetUrl("https://exemple.com/A")).not.toBe(normalizeTargetUrl("https://exemple.com/a"));
    expect(normalizeTargetUrl("https://exemple.com/?p=3")).toBe("exemple.com/?p=3");
    expect(normalizeTargetUrl("https://exemple.com")).toBe("exemple.com/");
    expect(normalizeTargetUrl("https://exemple.com/caf%c3%a9")).toBe(normalizeTargetUrl("https://exemple.com/caf%C3%A9/"));
  });
  it("adresse illisible ou autre protocole : null", () => {
    expect(normalizeTargetUrl("")).toBeNull();
    expect(normalizeTargetUrl("ftp://exemple.com/a")).toBeNull();
    expect(normalizeTargetUrl("http://")).toBeNull();
  });
  it("chemin avec paramètres", () => {
    expect(targetPath("https://exemple.com/a/b?x=1#f")).toBe("/a/b?x=1");
    expect(targetPath("???")).toBeNull();
  });
});

describe("mots du chemin et proximité", () => {
  it("retire tirets, soulignés, extension, accents et pluriel simple", () => {
    expect(pathWords("/Nos_Tarifs-Écoles.html")).toEqual(["nos", "tarif", "ecole"]);
    expect(pathWords("/blog/mon-article?x=1")).toEqual(["blog", "mon", "article"]);
    expect(pathWords("/")).toEqual([]);
  });
  it("score : chemin identique > chemin proche > sans rapport ; le titre aide", () => {
    const lost = pathWords("/nos-tarifs-2024");
    const same = proximityScore(lost, "/nos-tarifs-2024", null);
    const near = proximityScore(lost, "/tarifs", null);
    const far = proximityScore(lost, "/contact", null);
    expect(same).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(far);
    expect(far).toBe(0);
    expect(proximityScore(lost, "/contact", "Nos tarifs 2025 pour les écoles")).toBeGreaterThan(0);
    expect(proximityScore([], "/tarifs", "Tarifs")).toBe(0);
  });
});

describe("page vivante la plus proche", () => {
  const pages = [
    page("https://exemple.com/", { title: "Accueil" }),
    page("https://exemple.com/tarifs", { title: "Nos tarifs" }),
    page("https://exemple.com/contact", { title: "Contact" }),
    page("https://exemple.com/ancienne", { statusCode: 404 }),
    page("https://exemple.com/tarifs-pdf", { contentType: "application/pdf" }),
    page("https://exemple.com/tarifs-prives", { indexable: false }),
    page("https://exemple.com/tarifs-redirige", { redirects: true, finalUrl: "https://exemple.com/tarifs" }),
    page("https://autre.com/tarifs-2024", { title: "Autre site" }),
  ];
  it("choisit la meilleure page 200 HTML indexable du site, hors la page perdue", () => {
    const p = closestPage("/nos-tarifs-2024", normalizeTargetUrl("https://exemple.com/nos-tarifs-2024")!, pages, SITE);
    expect(p.url).toBe("https://exemple.com/tarifs");
    expect(p.fallback).toBe(false);
    expect(p.note).toBeNull();
    expect(p.score).toBeGreaterThanOrEqual(MIN_PROXIMITY);
  });
  it("n'élit jamais la page perdue elle-même", () => {
    const p = closestPage("/tarifs", normalizeTargetUrl("https://exemple.com/tarifs")!, pages, SITE);
    expect(p.url).not.toBe("https://exemple.com/tarifs");
  });
  it("score trop faible : page d'accueil avec la mention de vérification à la main", () => {
    const p = closestPage("/zzz-yyy", normalizeTargetUrl("https://exemple.com/zzz-yyy")!, pages, SITE);
    expect(p).toMatchObject({ url: "https://exemple.com/", path: "/", fallback: true });
    expect(p.note).toContain("vérifiez à la main");
  });
  it("sans page d'accueil dans l'audit, l'accueil du site est proposé", () => {
    const p = closestPage("/zzz", "exemple.com/zzz", [page("https://exemple.com/contact")], SITE);
    expect(p).toMatchObject({ url: "https://exemple.com/", fallback: true });
    const none = closestPage("/zzz", "exemple.com/zzz", [], SITE);
    expect(none).toMatchObject({ url: "https://exemple.com/", fallback: true, score: 0 });
  });
  it("égalité de score : chemin le plus court puis ordre alphabétique", () => {
    const p = closestPage(
      "/guide",
      "exemple.com/guide",
      [page("https://exemple.com/guide-b"), page("https://exemple.com/guide-a"), page("https://exemple.com/guide-long-x")],
      SITE,
    );
    expect(p.url).toBe("https://exemple.com/guide-a");
  });
});

describe("règle de redirection", () => {
  it("nginx et Apache sur le modèle demandé", () => {
    expect(redirectRules("/ancien-chemin", "/nouveau-chemin")).toEqual({
      nginx: "location = /ancien-chemin { return 301 /nouveau-chemin; }",
      apache: "Redirect 301 /ancien-chemin /nouveau-chemin",
      note: null,
    });
  });
  it("chemin encodé : écrit en clair ; espace : entre guillemets", () => {
    expect(redirectRules("/caf%C3%A9", "/boutique").nginx).toBe("location = /café { return 301 /boutique; }");
    expect(redirectRules("/mon%20page", "/boutique")).toMatchObject({
      nginx: 'location = "/mon page" { return 301 /boutique; }',
      apache: 'Redirect 301 "/mon page" /boutique',
    });
  });
  it("caractères dangereux : aucune règle, jamais d'injection", () => {
    for (const bad of ["/a;b", "/a%7Bb", "/a$b", "/a%22b", "/a%5Cb", "/a%23b", "/a%0Ab"]) {
      const r = redirectRules(bad, "/ok");
      expect(r.nginx).toBeNull();
      expect(r.apache).toBeNull();
      expect(r.note).toBeTruthy();
    }
    expect(redirectRules("/ok", "/x;y").nginx).toBeNull();
    expect(redirectRules("/ok", "/x y").nginx).toBeNull();
  });
  it("accueil, paramètres, destination identique : pas de règle", () => {
    expect(redirectRules("/", "/a").nginx).toBeNull();
    expect(redirectRules("/?p=3", "/a").nginx).toBeNull();
    expect(redirectRules("/a/", "/a").nginx).toBeNull();
  });
});

describe("buildReclaimItems", () => {
  const pages: ReclaimAuditPage[] = [
    page("https://exemple.com/", { title: "Accueil" }),
    page("https://exemple.com/tarifs", { title: "Nos tarifs" }),
    page("https://exemple.com/blog/", { title: "Blog" }),
    page("https://exemple.com/blog/article-vivant", { title: "Article" }),
    page("https://exemple.com/vieux-tarifs", { statusCode: 404 }),
    page("https://exemple.com/supprime", { statusCode: 410 }),
    page("https://exemple.com/interdit", { statusCode: 403 }),
    page("https://exemple.com/panne", { statusCode: 503 }),
    page("https://exemple.com/redir-erreur", { statusCode: 301, redirects: true, finalUrl: "https://exemple.com/vieux-tarifs" }),
    page("https://exemple.com/redir-ok", { statusCode: 301, redirects: true, finalUrl: "https://exemple.com/tarifs" }),
    page("https://exemple.com/redir-panne", { statusCode: 302, redirects: true, finalUrl: "https://exemple.com/panne" }),
    page("https://exemple.com/redir-inconnue", { statusCode: 301, redirects: true, finalUrl: "https://exemple.com/pas-explore" }),
    page("https://exemple.com/sans-reponse", { statusCode: null }),
  ];

  it("liste les 404, 410, autres 4xx, 5xx (à part) et redirections vers une erreur ; ignore le reste", () => {
    const links = [
      link("https://exemple.com/vieux-tarifs", "a.com", 500),
      link("https://exemple.com/supprime", "b.com", 400),
      link("https://exemple.com/interdit", "c.com", 300),
      link("https://exemple.com/panne", "d.com", 200),
      link("https://exemple.com/redir-erreur", "e.com", 100),
      link("https://exemple.com/redir-panne", "f.com", 90),
      link("https://exemple.com/tarifs", "g.com", 900), // vivante
      link("https://exemple.com/redir-ok", "h.com", 800), // redirige vers une page vivante
      link("https://exemple.com/redir-inconnue", "i.com", 800), // destination inconnue : prudence
      link("https://exemple.com/absente-de-l-audit", "j.com", 800), // absente et non signalée
      link("https://exemple.com/sans-reponse", "k.com", 800),
      link("https://ailleurs.com/page", "l.com", 800), // autre site
    ];
    const { items, totalTargets } = buildReclaimItems({ siteDomain: SITE, links, pages });
    expect(totalTargets).toBe(6);
    const byPath = Object.fromEntries(items.map((i) => [i.path, i]));
    expect(Object.keys(byPath).sort()).toEqual(["/interdit", "/panne", "/redir-erreur", "/redir-panne", "/supprime", "/vieux-tarifs"]);
    expect(byPath["/vieux-tarifs"]).toMatchObject({ reason: "not_found", statusCode: 404, transient: false });
    expect(byPath["/vieux-tarifs"].reasonText).toContain("404");
    expect(byPath["/supprime"]).toMatchObject({ reason: "not_found", statusCode: 410 });
    expect(byPath["/interdit"]).toMatchObject({ reason: "client_error", statusCode: 403 });
    expect(byPath["/panne"]).toMatchObject({ reason: "server_error", statusCode: 503, transient: true });
    expect(byPath["/panne"].reasonText).toContain("passagère");
    expect(byPath["/redir-erreur"]).toMatchObject({ reason: "redirect_to_error", statusCode: 404 });
    expect(byPath["/redir-erreur"].reasonText).toContain("/vieux-tarifs");
    expect(byPath["/redir-panne"]).toMatchObject({ reason: "server_error", transient: true });
  });

  it("variantes d'adresse d'une même cible (www, http, barre finale, fragment) = une seule ligne", () => {
    const links = [
      link("https://www.exemple.com/vieux-tarifs/", "a.com", 300),
      link("http://exemple.com/vieux-tarifs", "b.com", 700),
      link("https://exemple.com/vieux-tarifs#x", "a.com", 300, { urlFrom: "https://a.com/autre" }),
    ];
    const { items } = buildReclaimItems({ siteDomain: SITE, links, pages });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ linkCount: 3, domainCount: 2, bestAuthority: 70 });
    // L'adresse affichée est celle du lien le plus autoritaire.
    expect(items[0].targetUrl).toBe("http://exemple.com/vieux-tarifs");
    expect(items[0].sources.map((s) => s.domain)).toEqual(["b.com", "a.com"]);
  });

  it("indication du fournisseur : isBroken, code >= 400 ; sans audit pour la page", () => {
    const l1 = link("https://exemple.com/hors-audit", "a.com", 600);
    const l2 = link("https://exemple.com/hors-audit-2", "b.com", 500);
    const l3 = link("https://exemple.com/hors-audit-3", "c.com", 400);
    const l4 = link("https://exemple.com/hors-audit-4", "d.com", 300);
    const flags = new Map<string, ProviderFlag>([
      [flagKey(l1.urlFrom, l1.urlTo), { isBroken: true, urlToStatusCode: null }],
      [flagKey(l2.urlFrom, l2.urlTo), { isBroken: null, urlToStatusCode: 404 }],
      [flagKey(l3.urlFrom, l3.urlTo), { isBroken: false, urlToStatusCode: 200 }],
      [flagKey(l4.urlFrom, l4.urlTo), { isBroken: null, urlToStatusCode: 502 }],
    ]);
    const { items } = buildReclaimItems({ siteDomain: SITE, links: [l1, l2, l3, l4], pages, providerFlags: flags });
    expect(items.map((i) => i.path)).toEqual(["/hors-audit", "/hors-audit-2", "/hors-audit-4"]);
    expect(items[0]).toMatchObject({ reason: "provider_broken", statusCode: null });
    expect(items[1]).toMatchObject({ reason: "provider_broken", statusCode: 404 });
    expect(items[2]).toMatchObject({ reason: "server_error", transient: true });
  });

  it("le fournisseur dit cassé mais l'audit trouve la page vivante : listée avec une mise en garde", () => {
    const l = link("https://exemple.com/tarifs", "a.com", 500);
    const flags = new Map<string, ProviderFlag>([[flagKey(l.urlFrom, l.urlTo), { isBroken: true, urlToStatusCode: null }]]);
    const { items } = buildReclaimItems({ siteDomain: SITE, links: [l], pages, providerFlags: flags });
    expect(items).toHaveLength(1);
    expect(items[0].reasonText).toContain("vérifiez à la main");
  });

  it("l'audit prime sur le fournisseur quand il a un verdict", () => {
    const l = link("https://exemple.com/vieux-tarifs", "a.com", 500);
    const flags = new Map<string, ProviderFlag>([[flagKey(l.urlFrom, l.urlTo), { isBroken: true, urlToStatusCode: 500 }]]);
    const { items } = buildReclaimItems({ siteDomain: SITE, links: [l], pages, providerFlags: flags });
    expect(items[0].reason).toBe("not_found");
  });

  it("propose la page proche, écrit la règle, et signale le préfixe Apache", () => {
    const { items } = buildReclaimItems({
      siteDomain: SITE,
      links: [link("https://exemple.com/vieux-tarifs", "a.com", 500)],
      pages,
    });
    expect(items[0].proposal.url).toBe("https://exemple.com/tarifs");
    expect(items[0].rules.nginx).toBe("location = /vieux-tarifs { return 301 /tarifs; }");
    expect(items[0].rules.apache).toBe("Redirect 301 /vieux-tarifs /tarifs");

    const withChild = [...pages, page("https://exemple.com/vieux/ancien", { statusCode: 404 }), page("https://exemple.com/vieux/enfant-vivant")];
    const parent = buildReclaimItems({ siteDomain: SITE, links: [link("https://exemple.com/vieux", "a.com", 500)], pages: [...withChild, page("https://exemple.com/vieux", { statusCode: 404 })] });
    expect(parent.items[0].rules.note).toContain("/vieux/enfant-vivant");
  });

  it("tri : meilleure autorité, puis domaines, puis liens, puis adresse ; autorité inconnue en dernier", () => {
    const links = [
      link("https://exemple.com/vieux-tarifs", "a.com", 500),
      link("https://exemple.com/supprime", "b.com", 900),
      link("https://exemple.com/interdit", "c.com", 500),
      link("https://exemple.com/interdit", "d.com", 100),
      link("https://exemple.com/panne", "e.com", null),
    ];
    const { items } = buildReclaimItems({ siteDomain: SITE, links, pages });
    expect(items.map((i) => i.path)).toEqual(["/supprime", "/interdit", "/vieux-tarifs", "/panne"]);
    expect(items[3].bestAuthority).toBeNull();
  });

  it("aucun lien : aucune ligne", () => {
    expect(buildReclaimItems({ siteDomain: SITE, links: [], pages })).toEqual({ items: [], totalTargets: 0 });
  });
});
