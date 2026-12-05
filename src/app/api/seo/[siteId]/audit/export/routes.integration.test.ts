import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

/** Routes d'export CSV de l'audit contre une VRAIE base SQLite temporaire. */

let t: TestDb;
type Handler = (req: NextRequest, ctx: never) => Promise<Response>;
let problemes: Handler;
let pagesControle: Handler;
let pages: Handler;
let pagesPost: Handler;

beforeAll(async () => {
  t = await openTestDb("mc-audit-export-");
  problemes = (await import("./problemes/route")).GET as never;
  pagesControle = (await import("./pages-controle/route")).GET as never;
  pages = (await import("./pages/route")).GET as never;
  pagesPost = (await import("./pages/route")).POST as never;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const u = (n: string) => `https://exemple.com/${n}`;

const call = (handler: Handler, siteId: string, route: string, query = "") =>
  handler(new NextRequest(`http://localhost/api/seo/${siteId}/audit/export/${route}${query}`), { params: Promise.resolve({ siteId }) } as never);

/** Lignes du CSV, BOM conservé (res.text() le retire). */
const lines = async (res: Response) =>
  new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer()).split("\r\n").filter((l) => l !== "");
const bytes = async (res: Response) => [...new Uint8Array(await res.clone().arrayBuffer()).slice(0, 3)];

async function seedOne() {
  const site = await seedSite(t, { domain: "Exemple.com" });
  const a1 = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(10), finishedAt: ago(10), pagesCrawled: 2, healthScore: 70 });
  const a2 = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), finishedAt: ago(1), pagesCrawled: 3, healthScore: 80 });
  await seedPages(t, a1.id, [{ url: u("p0") }]);
  const ids = await seedPages(t, a2.id, [
    { url: u("p0"), statusCode: 404, title: "=Titre piégé" },
    { url: u("p1"), title: "Accueil; \"principal\"", responseMs: 1500, schemaTypes: ["Article", "Product"] },
    { url: u("p2"), responseMs: 3000, indexable: false },
  ]);
  await t.db.prisma.auditIssue.createMany({
    data: [
      { auditId: a2.id, checkId: "page-http-4xx", pageId: ids.get(u("p0")) as number, severity: "ERROR", detail: JSON.stringify({ statusCode: 404 }) },
      { auditId: a2.id, checkId: "url-uppercase", pageId: ids.get(u("p1")) as number, severity: "NOTICE" },
      { auditId: a2.id, checkId: "url-uppercase", pageId: ids.get(u("p2")) as number, severity: "NOTICE" },
      { auditId: a2.id, checkId: "sitemap-missing", pageId: null, severity: "WARNING" },
    ],
  });
  return { site, a1, a2 };
}

describe("export/problemes", () => {
  it("CSV de tous les problèmes, entêtes de téléchargement et BOM", async () => {
    const { site } = await seedOne();
    const res = await call(problemes, site.id, "problemes");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="audit-exemple-com-problemes-\d{4}-\d{2}-\d{2}\.csv"; filename\*=UTF-8''audit-exemple-com-problemes-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(await bytes(res)).toEqual([0xef, 0xbb, 0xbf]);
    const l = await lines(res);
    expect(l[0]).toBe("﻿Contrôle;Identifiant;Rapport;Niveau;Portée;Pages concernées;Occurrences;Nouveaux;Impressions concernées;Clics concernés");
    expect(l).toHaveLength(4);
    const body = l.join("\n");
    expect(body).toContain(";page-http-4xx;");
    expect(body).toContain(";url-uppercase;");
    expect(body).toContain(";Site entier;");
    expect(l.find((x) => x.includes(";url-uppercase;"))).toMatch(/;Remarque;Pages;2;2;/);
  });

  it("?audit= sur un audit ancien", async () => {
    const { site, a1 } = await seedOne();
    const l = await lines(await call(problemes, site.id, "problemes", `?audit=${a1.id}`));
    expect(l).toHaveLength(1); // a1 n'a aucun problème : en-tête seul
  });

  it("sans audit : en-tête seul, pas une erreur", async () => {
    const site = await seedSite(t);
    const res = await call(problemes, site.id, "problemes");
    expect(res.status).toBe(200);
    expect(await lines(res)).toHaveLength(1);
  });

  it("404 site inconnu, 404 audit d'un autre site, 409 audit purgé", async () => {
    const miss = await call(problemes, "zzz", "problemes");
    expect(miss.status).toBe(404);
    expect((await miss.json()).error).toBe("Site introuvable.");
    const { site } = await seedOne();
    expect((await call(problemes, site.id, "problemes", "?audit=inconnu")).status).toBe(404);
    const purged = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(30), detailsPurgedAt: new Date() });
    const res = await call(problemes, site.id, "problemes", `?audit=${purged.id}`);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("plus conservé");
  });
});

describe("export/pages-controle", () => {
  it("une ligne par page concernée, titre piégé neutralisé", async () => {
    const { site } = await seedOne();
    const res = await call(pagesControle, site.id, "pages-controle", "?controle=page-http-4xx");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Export-Truncated")).toBeNull();
    const l = await lines(res);
    expect(l[0]).toBe("﻿URL;Code HTTP;Titre;Niveau;Détail");
    expect(l).toHaveLength(2);
    expect(l[1]).toBe("https://exemple.com/p0;404;'=Titre piégé;Erreur;statusCode : 404");
  });

  it("toutes les pages, au-delà d'une page de 200", async () => {
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), finishedAt: ago(1) });
    const ids = await seedPages(t, a.id, Array.from({ length: 450 }, (_, i) => ({ url: u(`n${String(i).padStart(3, "0")}`) })));
    await t.db.prisma.auditIssue.createMany({ data: [...ids.values()].map((pageId) => ({ auditId: a.id, checkId: "url-uppercase", pageId, severity: "NOTICE" })) });
    const l = await lines(await call(pagesControle, site.id, "pages-controle", "?controle=url-uppercase"));
    expect(l).toHaveLength(451);
    expect(new Set(l.slice(1).map((x) => x.split(";")[0])).size).toBe(450); // aucune page en double
  });

  it("contrôle de site : une ligne « Site entier »", async () => {
    const { site } = await seedOne();
    const l = await lines(await call(pagesControle, site.id, "pages-controle", "?controle=sitemap-missing"));
    expect(l).toHaveLength(2);
    expect(l[1].startsWith("Site entier;")).toBe(true);
  });

  it("400 sans contrôle, 404 contrôle inconnu, en-tête seul sans audit", async () => {
    const { site } = await seedOne();
    const bad = await call(pagesControle, site.id, "pages-controle");
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("controle");
    const unknown = await call(pagesControle, site.id, "pages-controle", "?controle=n-existe-pas");
    expect(unknown.status).toBe(404);
    const empty = await seedSite(t);
    expect(await lines(await call(pagesControle, empty.id, "pages-controle", "?controle=url-uppercase"))).toHaveLength(1);
  });
});

describe("export/pages", () => {
  const q = (p: Record<string, string>) => `?${new URLSearchParams(p).toString()}`;

  it("colonnes par défaut, libellés français, valeurs lisibles", async () => {
    const { site } = await seedOne();
    const res = await call(pages, site.id, "pages");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("-pages-");
    const l = await lines(res);
    expect(l[0]).toBe("﻿URL;Code HTTP;Titre;Profondeur;Temps de réponse (ms);Liens entrants;Indexable");
    expect(l).toHaveLength(4);
    const p2 = l.find((x) => x.startsWith("https://exemple.com/p2")) as string;
    expect(p2.endsWith(";non")).toBe(true);
    expect(l.find((x) => x.includes("principal"))).toContain('"Accueil; ""principal"""');
  });

  it("filtre, colonnes, tri et listes jointes par « | »", async () => {
    const { site } = await seedOne();
    const filtre = JSON.stringify({ combinator: "and", children: [{ field: "responseMs", op: "gt", value: 1000 }] });
    const res = await call(pages, site.id, "pages", q({ filtre, colonnes: "url,schemaTypes,responseMs", tri: "responseMs:desc" }));
    expect(res.status).toBe(200);
    const l = await lines(res);
    expect(l[0]).toBe("﻿URL;Types de données structurées;Temps de réponse (ms)");
    expect(l.slice(1)).toEqual(["https://exemple.com/p2;Article;3000", "https://exemple.com/p1;Article | Product;1500"]);
  });

  it("toutes les pages de résultats, au-delà de 200", async () => {
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), finishedAt: ago(1) });
    await seedPages(t, a.id, Array.from({ length: 430 }, (_, i) => ({ url: u(`m${String(i).padStart(3, "0")}`) })));
    const l = await lines(await call(pages, site.id, "pages", q({ colonnes: "url" })));
    expect(l).toHaveLength(431);
  });

  it("400 en français : filtre, colonne, tri invalides", async () => {
    const { site } = await seedOne();
    const badFilter = await call(pages, site.id, "pages", q({ filtre: "{pas du json" }));
    expect(badFilter.status).toBe(400);
    expect((await badFilter.json()).error).toContain("JSON");
    expect((await call(pages, site.id, "pages", q({ colonnes: "url,nimporte" }))).status).toBe(400);
    expect((await call(pages, site.id, "pages", q({ tri: "schemaTypes:asc" }))).status).toBe(400);
    expect((await call(pages, site.id, "pages", q({ tri: "url:sideways" }))).status).toBe(400);
    const wild = JSON.stringify({ combinator: "and", children: [{ field: "url", op: "contains", value: "100%" }] });
    expect((await call(pages, site.id, "pages", q({ filtre: wild }))).status).toBe(400);
  });

  it("sans audit : en-tête seul ; site inconnu : 404", async () => {
    const site = await seedSite(t);
    const res = await call(pages, site.id, "pages", q({ colonnes: "url,title" }));
    expect(await lines(res)).toEqual(["﻿URL;Titre"]);
    expect((await call(pages, "zzz", "pages")).status).toBe(404);
  });
});

/** POST du corps JSON : même fichier que le GET. */
const post = (siteId: string, body: unknown) =>
  pagesPost(
    new NextRequest(`http://localhost/api/seo/${siteId}/audit/export/pages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ siteId }) } as never,
  );

describe("export/pages : POST", () => {
  it("renvoie le même CSV que le GET (filtre, colonnes, tri)", async () => {
    const { site } = await seedOne();
    const filter = { combinator: "and", children: [{ field: "responseMs", op: "gt", value: 1000 }] };
    const res = await post(site.id, { filter, columns: ["url", "schemaTypes", "responseMs"], sort: { field: "responseMs", dir: "desc" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toContain("-pages-");
    expect(await bytes(res)).toEqual([0xef, 0xbb, 0xbf]);
    const viaPost = await lines(res);
    const query = new URLSearchParams({ filtre: JSON.stringify(filter), colonnes: "url,schemaTypes,responseMs", tri: "responseMs:desc" });
    const viaGet = await lines(await call(pages, site.id, "pages", `?${query.toString()}`));
    expect(viaPost).toEqual(viaGet);
    expect(viaPost.slice(1)).toEqual(["https://exemple.com/p2;Article;3000", "https://exemple.com/p1;Article | Product;1500"]);
  });

  it("corps vide ({}) : colonnes par défaut ; ancien audit via « audit »", async () => {
    const { site, a1 } = await seedOne();
    expect(await lines(await post(site.id, {}))).toHaveLength(4);
    expect(await lines(await post(site.id, { audit: a1.id }))).toHaveLength(2);
  });

  it("filtre plus long qu'une adresse GET : accepté en POST", async () => {
    const { site } = await seedOne();
    const children = Array.from({ length: 150 }, (_, i) => ({ field: "url", op: "contains", value: `exemple.com/segment-assez-long-numero-${i}` }));
    const filter = { combinator: "or", children };
    expect(JSON.stringify(filter).length).toBeGreaterThan(4000);
    const res = await post(site.id, { filter, columns: ["url"] });
    expect([200, 400]).toContain(res.status);
    if (res.status === 400) expect((await res.json()).error).not.toContain("JSON invalide");
  });

  it("400 en JSON français : filtre invalide, « % » et « _ », colonne, corps invalide", async () => {
    const { site } = await seedOne();
    const badOp = await post(site.id, { filter: { combinator: "and", children: [{ field: "nimporte", op: "eq", value: 1 }] } });
    expect(badOp.status).toBe(400);
    expect(typeof (await badOp.json()).error).toBe("string");
    for (const value of ["100%", "a_b"]) {
      const res = await post(site.id, { filter: { combinator: "and", children: [{ field: "url", op: "contains", value }] } });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBeTruthy();
    }
    expect((await post(site.id, { columns: ["url", "nimporte"] })).status).toBe(400);
    expect((await post(site.id, "{pas du json")).status).toBe(400);
    expect((await post(site.id, "[1]")).status).toBe(400);
    expect((await post(site.id, { audit: 5 })).status).toBe(400);
  });

  it("404 site inconnu ; 409 audit purgé ; 404 audit inconnu", async () => {
    expect((await post("zzz", {})).status).toBe(404);
    const { site } = await seedOne();
    const purged = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(30), detailsPurgedAt: new Date() });
    const res = await post(site.id, { audit: purged.id });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("plus conservé");
    expect((await post(site.id, { audit: "inconnu" })).status).toBe(404);
  });

  it("isolation : l'audit d'un autre site répond 404 sans donnée", async () => {
    const { site } = await seedOne();
    const { a2: autre } = await seedAutreSite();
    const res = await post(site.id, { audit: autre.id });
    expect(res.status).toBe(404);
    expect(JSON.stringify(await res.json())).not.toContain("secret-autre");
  });
});

async function seedAutreSite() {
  const site = await seedSite(t, { domain: "autre.test" });
  const a2 = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), finishedAt: ago(1), pagesCrawled: 1, healthScore: 50 });
  const ids = await seedPages(t, a2.id, [{ url: "https://autre.test/secret-autre", title: "secret-autre" }]);
  await t.db.prisma.auditIssue.create({ data: { auditId: a2.id, checkId: "url-uppercase", pageId: ids.get("https://autre.test/secret-autre") as number, severity: "NOTICE" } });
  return { site, a2 };
}

describe("isolation entre sites (GET)", () => {
  it.each([
    ["problemes", "problemes", ""],
    ["pages-controle", "pages-controle", "&controle=url-uppercase"],
    ["pages", "pages", ""],
  ])("export/%s : ?audit= d'un autre site -> 404, aucune donnée", async (_n, route, extra) => {
    const { site } = await seedOne();
    const { a2: autre } = await seedAutreSite();
    const handler = route === "problemes" ? problemes : route === "pages" ? pages : pagesControle;
    const res = await call(handler, site.id, route, `?audit=${autre.id}${extra}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    const text = await res.text();
    expect(text).not.toContain("secret-autre");
    expect(text).not.toContain("autre.test");
  });
});

describe("export : impact Search Console", () => {
  // Dernier jour Search Console = avant-hier (le dernier audit date d'hier) : jamais périmé, quelle que soit la date du jour.
  const seedGsc = (siteId: string, date = ago(2).toISOString().slice(0, 10)) =>
    t.db.prisma.gscPageDay.createMany({
      data: [
        { siteId, date, page: u("p0"), impressions: 100, clicks: 10, positionSum: 0 },
        { siteId, date, page: "https://www.exemple.com/p1/", impressions: 500, clicks: 20, positionSum: 0 },
      ],
    });

  it("données périmées : pas de colonnes Search Console (pages), cellules vides (problèmes), pages-controle inchangé", async () => {
    const { site } = await seedOne();
    await seedGsc(site.id, ago(1 + 11).toISOString().slice(0, 10));
    const l = await lines(await call(pages, site.id, "pages", "?colonnes=url&tri=url:asc"));
    expect(l[0]).toBe("﻿URL");
    expect(l.slice(1)).toEqual([u("p0"), u("p1"), u("p2")]);
    const p = await lines(await call(problemes, site.id, "problemes"));
    expect(p.slice(1).every((x) => x.endsWith(";;"))).toBe(true);
    const pc = await lines(await call(pagesControle, site.id, "pages-controle", "?controle=url-uppercase"));
    expect(pc[0]).not.toContain("Impressions");
    expect(pc.length).toBeGreaterThan(1);
  });

  it("un export de plusieurs paquets ne lance l'agrégat Search Console qu'une fois (pages et pages-controle)", async () => {
    const { site, a2 } = await seedOne();
    const extra = Array.from({ length: 450 }, (_, i) => ({ url: u(`x${i}`) }));
    const ids = await seedPages(t, a2.id, extra);
    await t.db.prisma.auditIssue.createMany({ data: extra.map((p) => ({ auditId: a2.id, checkId: "title-too-long", pageId: ids.get(p.url) as number, severity: "WARNING" })) });
    await seedGsc(site.id);
    const spy = vi.spyOn(t.db.prisma, "$queryRaw");
    try {
      const agregats = () => spy.mock.calls.filter((c) => JSON.stringify(c[0]).includes("GscPageDay")).length;
      const lp = await lines(await call(pages, site.id, "pages", "?colonnes=url"));
      expect(lp).toHaveLength(1 + 453); // 3 pages de base + 450, trois paquets de 200 au plus
      expect(agregats()).toBe(1);
      spy.mockClear();
      const lc = await lines(await call(pagesControle, site.id, "pages-controle", "?controle=title-too-long"));
      expect(lc).toHaveLength(1 + 450);
      expect(agregats()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  }, 60_000);

  it("problèmes : impressions et clics concernés, cellules vides pour un contrôle de site ou sans données", async () => {
    const { site } = await seedOne();
    const sans = await lines(await call(problemes, site.id, "problemes"));
    expect(sans[0].endsWith(";Impressions concernées;Clics concernés")).toBe(true);
    expect(sans.slice(1).every((x) => x.endsWith(";;"))).toBe(true);
    await seedGsc(site.id);
    const l = await lines(await call(problemes, site.id, "problemes"));
    expect(l.find((x) => x.includes(";url-uppercase;"))).toMatch(/;500;20$/);
    expect(l.find((x) => x.includes(";page-http-4xx;"))).toMatch(/;100;10$/);
    expect(l.find((x) => x.includes(";sitemap-missing;"))).toMatch(/;;$/);
  });

  it("pages : colonnes Search Console ajoutées seulement si le site a des données (GET et POST)", async () => {
    const { site } = await seedOne();
    const sans = await lines(await call(pages, site.id, "pages", "?colonnes=url"));
    expect(sans[0]).toBe("﻿URL");
    await seedGsc(site.id);
    const l = await lines(await call(pages, site.id, "pages", "?colonnes=url&tri=url:asc"));
    expect(l[0]).toBe("﻿URL;Impressions (28 j);Clics (28 j)");
    expect(l.slice(1)).toEqual([`${u("p0")};100;10`, `${u("p1")};500;20`, `${u("p2")};;`]);
    const post = await pagesPost(new NextRequest(`http://localhost/api/seo/${site.id}/audit/export/pages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ columns: ["url", "imagesLegacyFormat"], sort: { field: "url", dir: "asc" } }) }), { params: Promise.resolve({ siteId: site.id }) } as never);
    const pl = await lines(post);
    expect(pl[0]).toBe("﻿URL;Images au format ancien;Impressions (28 j);Clics (28 j)");
    expect(pl[1]).toBe(`${u("p0")};;100;10`);
  });
});
