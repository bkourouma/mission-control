import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KeywordHandoff } from "./types";

/** Envois en un clic vers le suivi et la rédaction, contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let handoff: typeof import("./handoff");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-envois-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  handoff = await import("./handoff");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const makeSite = (domain: string, extra: { archivedAt?: Date } = {}) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, country: "ci", language: "fr", ...extra } });

const h = (keyword: string, to: KeywordHandoff["to"] = "tracking"): KeywordHandoff => ({ to, keyword, locationCode: 2250, languageCode: "fr" });

const reject = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    return err as { status: number; code?: string; message: string };
  }
  throw new Error("une erreur était attendue");
};

describe("envoi vers le suivi", () => {
  it("ajoute le mot-clé au bon site, avec lieu et langue, puis le signale déjà suivi", async () => {
    const site = await makeSite("suivi.com");
    const other = await makeSite("autre.com");
    const res = await handoff.sendToTracking(site.id, { ...h("  Café Abidjan "), locationLabel: "Côte d'Ivoire" });
    expect(res.to).toBe("tracking");
    expect(res.report.added).toBe(1);
    expect(res.message).toMatch(/ajouté/);

    const row = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id } });
    expect(row).toMatchObject({ query: "café abidjan", status: "TRACKED", locationCode: 2250, languageCode: "fr", locationLabel: "Côte d'Ivoire" });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: other.id } })).toBe(0);

    const again = await handoff.sendToTracking(site.id, h("café abidjan"));
    expect(again.report.alreadyTracked).toBe(1);
    expect(again.message).toMatch(/déjà suivi/);
  });

  it("remet en suivi un mot-clé écarté", async () => {
    const site = await makeSite("ecarte.com");
    await handoff.sendToTracking(site.id, h("mot écarté"));
    await db.prisma.seoKeyword.updateMany({ where: { seoSiteId: site.id }, data: { status: "REJECTED" } });
    const res = await handoff.sendToTracking(site.id, h("mot écarté"));
    expect(res.report.reactivated).toBe(1);
    expect(res.message).toMatch(/remis en suivi/);
  });

  it("plafond de 500 mots-clés suivis : le 501e est refusé et annoncé", async () => {
    const site = await makeSite("plafond.com");
    await db.prisma.seoKeyword.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({ siteId: site.id, seoSiteId: site.id, siteDomain: "plafond.com", query: `mot ${i}`, status: "TRACKED" })),
    });
    const res = await handoff.sendToTracking(site.id, h("501e mot"));
    expect(res.report.added).toBe(0);
    expect(res.report.overLimit).toEqual(["501e mot"]);
    expect(res.message).toMatch(/plafond de 500/);
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(500);
  }, 60_000);

  it("site archivé ou inconnu : refusé", async () => {
    const archived = await makeSite("archive-suivi.com", { archivedAt: new Date() });
    expect((await reject(handoff.sendToTracking(archived.id, h("mot")))).status).toBeGreaterThanOrEqual(400);
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: archived.id } })).toBe(0);
    expect((await reject(handoff.sendToTracking("inconnu", h("mot")))).status).toBe(404);
  });
});

describe("envoi vers la rédaction", () => {
  it("crée un brouillon au format du schéma, puis évite le double clic", async () => {
    const site = await makeSite("redac.com");
    const first = await handoff.sendToWriting(site.id, h("  Comment Ouvrir un Café ", "writing"));
    expect(first).toMatchObject({ to: "writing", created: true, path: `/seo/${site.id}/redaction/${first.documentId}` });

    const doc = await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: first.documentId } });
    expect(doc).toMatchObject({
      siteId: site.id,
      siteDomain: "redac.com",
      keyword: "comment ouvrir un café",
      locationCode: 2250,
      languageCode: "fr",
      title: "Comment ouvrir un café",
      type: "ARTICLE",
      status: "DRAFT",
      author: "vous",
      brief: "{}",
      content: "",
      sourceUrl: null,
    });

    // Identique à ce que produit createDocument pour les mêmes valeurs (hors identifiant et dates).
    const { createDocument } = await import("@/lib/seo/writing/documents");
    const reference = await createDocument(
      { id: site.id, domain: site.domain },
      { keyword: "comment ouvrir un café", title: "Comment ouvrir un café", locationCode: 2250, languageCode: "fr" },
    );
    const refRow = await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: reference.id }, include: { versions: true } });
    const docRow = await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: first.documentId }, include: { versions: true } });
    const strip = (row: typeof docRow) => {
      const { id, createdAt, updatedAt, ...rest } = row;
      void [id, createdAt, updatedAt];
      return rest;
    };
    expect(strip(docRow)).toEqual(strip(refRow));
    await db.prisma.seoWritingDocument.delete({ where: { id: reference.id } });

    const second = await handoff.sendToWriting(site.id, h("comment ouvrir un café", "writing"));
    expect(second).toMatchObject({ created: false, documentId: first.documentId });
    expect(await db.prisma.seoWritingDocument.count({ where: { siteId: site.id } })).toBe(1);

    // Brouillon modifié : un nouvel envoi en crée un autre.
    await db.prisma.seoWritingDocument.update({ where: { id: first.documentId }, data: { content: "<p>texte</p>" } });
    const third = await handoff.sendToWriting(site.id, h("comment ouvrir un café", "writing"));
    expect(third.created).toBe(true);
    expect(third.documentId).not.toBe(first.documentId);
  });

  it("un autre lieu ou un autre site crée un autre document", async () => {
    const a = await makeSite("redac-a.com");
    const b = await makeSite("redac-b.com");
    const one = await handoff.sendToWriting(a.id, h("même mot", "writing"));
    const other = await handoff.sendToWriting(a.id, { ...h("même mot", "writing"), locationCode: 2840 });
    const elsewhere = await handoff.sendToWriting(b.id, h("même mot", "writing"));
    expect(new Set([one.documentId, other.documentId, elsewhere.documentId]).size).toBe(3);
  });

  it("site inconnu : 404 ; site archivé : 409 site_archived", async () => {
    expect((await reject(handoff.sendToWriting("inconnu", h("mot", "writing")))).status).toBe(404);
    const archived = await makeSite("archive-redac.com", { archivedAt: new Date() });
    expect(await reject(handoff.sendToWriting(archived.id, h("mot", "writing")))).toMatchObject({ status: 409, code: "site_archived" });
    expect(await db.prisma.seoWritingDocument.count({ where: { siteId: archived.id } })).toBe(0);
  });
});

describe("envoi groupé", () => {
  it("vers le suivi : un rapport agrégé", async () => {
    const site = await makeSite("groupe.com");
    await handoff.sendToTracking(site.id, h("déjà là"));
    const res = await handoff.sendKeywords(site.id, "tracking", [h("déjà là"), h("nouveau un"), h("nouveau deux")]);
    expect(res.to).toBe("tracking");
    expect(res.report).toMatchObject({ added: 2, alreadyTracked: 1 });
    expect(res.message).toMatch(/2 mots-clés ajoutés/);
  });

  it("vers la rédaction : un document par mot-clé, 20 au plus", async () => {
    const site = await makeSite("groupe-redac.com");
    const res = await handoff.sendKeywords(site.id, "writing", [h("un", "writing"), h("deux", "writing"), h("un", "writing")]);
    expect(res.documents).toHaveLength(3);
    expect(res.documents?.filter((d) => d.created)).toHaveLength(2);
    expect(await db.prisma.seoWritingDocument.count({ where: { siteId: site.id } })).toBe(2);

    const many = Array.from({ length: 21 }, (_, i) => h(`mot ${i}`, "writing"));
    expect(await reject(handoff.sendKeywords(site.id, "writing", many))).toMatchObject({ status: 400 });
    expect((await reject(handoff.sendKeywords(site.id, "writing", []))).status).toBe(400);
  });
});
