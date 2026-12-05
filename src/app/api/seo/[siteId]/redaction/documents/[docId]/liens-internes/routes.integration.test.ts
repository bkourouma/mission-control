import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { IncomingLinkSuggestion, OutgoingLinkSuggestion } from "@/lib/seo/writing/internal-links";

/** Route POST /api/seo/[siteId]/redaction/documents/[docId]/liens-internes contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-liensint-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.site.deleteMany();
});

type Ctx = Parameters<typeof route.POST>[1];
const ctx = (siteId: string, docId: string) => ({ params: Promise.resolve({ siteId, docId }) }) as unknown as Ctx;
const post = (siteId: string, docId: string, body?: unknown) =>
  route.POST(
    new NextRequest(`http://localhost/api/seo/${siteId}/redaction/documents/${docId}/liens-internes`, {
      method: "POST",
      ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
    }),
    ctx(siteId, docId),
  );

interface Reply {
  status: "no_audit" | "ok";
  auditFinishedAt: string | null;
  pageCount: number;
  truncated: boolean;
  outgoing: OutgoingLinkSuggestion[];
  incoming: IncomingLinkSuggestion[];
  knownUrls: string[];
  alreadyLinkedUrls: string[];
}
const read = async (res: Response) => (await res.json()) as Reply;

const CONTENT =
  "<h1>Assurance emprunteur : le guide</h1>" +
  "<p>Pour un prêt immobilier, comparez l'assurance emprunteur de votre banque. Le prêt à taux zéro complète souvent le financement.</p>" +
  "<p>Les frais de notaire se calculent avant la signature. Demandez conseil à votre courtier.</p>";

async function setup(content = CONTENT, extra: Record<string, unknown> = {}) {
  const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.fr", scopeValue: "exemple.fr" } });
  const doc = await db.prisma.seoWritingDocument.create({
    data: { siteId: site.id, siteDomain: "exemple.fr", keyword: "assurance emprunteur", title: "Assurance emprunteur : le guide", content, ...extra },
  });
  return { site, doc };
}

async function addAudit(siteId: string, pages: Array<{ path: string; extra?: Record<string, unknown> }>) {
  const audit = await db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS", startedAt: new Date("2026-11-01T10:00:00Z"), finishedAt: new Date("2026-11-01T10:30:00Z") } });
  for (const { path, extra } of pages) {
    await db.prisma.auditPage.create({ data: { auditId: audit.id, url: `https://exemple.fr${path}`, statusCode: 200, contentType: "text/html", ...extra } });
  }
  return audit;
}

describe("POST liens-internes", () => {
  it("sans audit réussi : no_audit, listes vides, aucune écriture", async () => {
    const { site, doc } = await setup();
    const res = await post(site.id, doc.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await read(res)).toEqual({ status: "no_audit", auditFinishedAt: null, pageCount: 0, truncated: false, outgoing: [], incoming: [], knownUrls: [], alreadyLinkedUrls: [] });
    expect(await db.prisma.seoWritingVersion.count()).toBe(0);
  });

  it("avec audit : exclusions (404, redirection, noindex), pas d'auto-lien, ancres variées et insérables", async () => {
    const { site, doc } = await setup(CONTENT, { sourceUrl: "https://exemple.fr/guide-assurance" });
    await db.prisma.seoKeyword.create({ data: { siteId: "k1", siteDomain: "exemple.fr", seoSiteId: site.id, query: "prêt à taux zéro", status: "TRACKED", page: "/pret-a-taux-zero" } });
    await addAudit(site.id, [
      { path: "/guide-assurance", extra: { title: "Assurance emprunteur : le guide" } },
      { path: "/pret-a-taux-zero", extra: { title: "Prêt à taux zéro 2026", h1: "Prêt à taux zéro", inlinks: 8, linkRank: 55 } },
      { path: "/frais-de-notaire", extra: { title: "Frais de notaire : le calcul", h1: "Frais de notaire" } },
      { path: "/courtier", extra: { title: "Trouver un courtier", h1: "Courtier" } },
      { path: "/frais-404", extra: { title: "Frais de notaire", statusCode: 404 } },
      { path: "/frais-redirige", extra: { title: "Frais de notaire", statusCode: 301, redirectChain: JSON.stringify([{ url: "https://exemple.fr/frais-redirige", status: 301 }]) } },
      { path: "/frais-noindex", extra: { title: "Frais de notaire", indexable: false } },
      { path: "/courtier-robots", extra: { title: "Trouver un courtier", blockedByRobots: true } },
    ]);
    const body = await read(await post(site.id, doc.id));
    expect(body.status).toBe("ok");
    expect(body.auditFinishedAt).toBe("2026-11-01T10:30:00.000Z");
    expect(body.pageCount).toBe(4);
    expect(body.knownUrls.sort()).toEqual(["https://exemple.fr/courtier", "https://exemple.fr/frais-de-notaire", "https://exemple.fr/guide-assurance", "https://exemple.fr/pret-a-taux-zero"]);

    const urls = body.outgoing.map((s) => s.url);
    expect(urls).toContain("https://exemple.fr/pret-a-taux-zero");
    expect(urls).toContain("https://exemple.fr/frais-de-notaire");
    for (const bad of ["/frais-404", "/frais-redirige", "/frais-noindex", "/courtier-robots", "/guide-assurance"]) expect(urls).not.toContain(`https://exemple.fr${bad}`);
    const anchors = body.outgoing.map((s) => s.anchor.toLowerCase());
    expect(new Set(anchors).size).toBe(anchors.length);
    expect(anchors).not.toContain("assurance emprunteur");
    const taux = body.outgoing.find((s) => s.url.endsWith("/pret-a-taux-zero"));
    expect(taux).toMatchObject({ anchor: "prêt à taux zéro", fromTrackedKeyword: true });
    expect(taux?.passage).toBe("Le prêt à taux zéro complète souvent le financement.");
    expect(taux?.passage.slice(taux.anchorOffset, taux.anchorOffset + taux.anchor.length)).toBe("prêt à taux zéro");

    const incomingUrls = body.incoming.map((s) => s.url);
    expect(incomingUrls).not.toContain("https://exemple.fr/guide-assurance");
    for (const bad of ["/frais-404", "/frais-redirige", "/frais-noindex", "/courtier-robots"]) expect(incomingUrls).not.toContain(`https://exemple.fr${bad}`);
  });

  it("utilise le texte envoyé (html, title) plutôt que le contenu enregistré, et détecte les pages déjà liées", async () => {
    const { site, doc } = await setup("<p>Texte enregistré sans rapport.</p>");
    await addAudit(site.id, [{ path: "/frais-de-notaire", extra: { title: "Frais de notaire", h1: "Frais de notaire" } }]);
    const saved = await read(await post(site.id, doc.id));
    expect(saved.outgoing).toEqual([]);

    const html = "<p>Les frais de notaire se calculent avant la signature.</p>";
    const live = await read(await post(site.id, doc.id, { html, title: "Autre titre" }));
    expect(live.outgoing.map((s) => s.anchor)).toEqual(["frais de notaire"]);

    const linked = await read(await post(site.id, doc.id, { html: `${html}<p><a href="/frais-de-notaire/">Notre page</a></p>` }));
    expect(linked.outgoing).toEqual([]);
    expect(linked.alreadyLinkedUrls).toEqual(["https://exemple.fr/frais-de-notaire"]);
  });

  it("document d'un autre site, site ou document inconnu : 404", async () => {
    const { site, doc } = await setup();
    const other = await db.prisma.site.create({ data: { name: "Autre", domain: "autre.fr", scopeValue: "autre.fr" } });
    expect((await post(other.id, doc.id)).status).toBe(404);
    expect((await post(site.id, "doc-inconnu")).status).toBe(404);
    expect((await post("site-inconnu", doc.id)).status).toBe(404);
  });

  it("refuse un corps invalide (JSON, types, contenu trop gros) sans rien écrire", async () => {
    const { site, doc } = await setup();
    expect((await post(site.id, doc.id, "{pas du json")).status).toBe(400);
    expect((await post(site.id, doc.id, { html: 12 })).status).toBe(400);
    expect((await post(site.id, doc.id, { title: "t".repeat(301) })).status).toBe(400);
    expect((await post(site.id, doc.id, { html: "a".repeat(500_001) })).status).toBe(400);
    expect((await post(site.id, doc.id, {})).status).toBe(200);
  });
});
