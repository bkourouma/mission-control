import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Documents et versions de rédaction contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let docs: typeof import("./documents");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-writedocs-"));
  const url = toUrl(join(dir, "docs.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  docs = await import("./documents");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.seoWritingProfile.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });

describe("documents de rédaction sur base réelle", () => {
  it("cycle complet : création, lecture, mise à jour, 3 versions, restauration, suppression", async () => {
    const site = await mkSite();
    const created = await docs.createDocument(site, { keyword: "logiciel immo" });
    expect(created).toMatchObject({
      siteId: site.id,
      siteDomain: "exemple.com",
      keyword: "logiciel immo",
      title: "logiciel immo",
      type: "ARTICLE",
      status: "DRAFT",
      languageCode: "fr",
      author: docs.DOCUMENT_AUTHOR,
      content: "",
      locationCode: null,
    });
    expect(created.brief.keyword).toBe("logiciel immo");
    expect(await docs.listVersions(site.id, created.id)).toEqual([]);

    const updated = await docs.updateDocument(site.id, created.id, { title: "Mon titre", content: "<p>Brouillon</p>", status: "IN_REVIEW" });
    expect(updated).toMatchObject({ title: "Mon titre", content: "<p>Brouillon</p>", status: "IN_REVIEW" });
    expect(await docs.listVersions(site.id, created.id)).toHaveLength(0);
    expect((await docs.getDocument(site.id, created.id)).title).toBe("Mon titre");

    const v1 = await docs.saveVersion(site.id, created.id, { kind: "MANUAL_SAVE", content: "<p>Un deux trois</p>", label: " Premier " });
    const v2 = await docs.saveVersion(site.id, created.id, { kind: "AI_COMMAND", content: "<p>Deux</p>", title: "Autre titre" });
    const v3 = await docs.saveVersion(site.id, created.id, { kind: "MANUAL_SAVE", content: "<p>Trois mots ici</p>" });
    expect(v1.version).toMatchObject({ label: "Premier", title: "Mon titre", wordCount: 3 });
    expect(v2.document).toMatchObject({ title: "Autre titre", content: "<p>Deux</p>" });
    expect(v3.document.title).toBe("Autre titre");

    const list = await docs.listVersions(site.id, created.id);
    expect(list.map((v) => v.id)).toEqual([v3.version.id, v2.version.id, v1.version.id]);
    expect(list[0]).not.toHaveProperty("content");

    const full = await docs.getVersion(site.id, created.id, v1.version.id);
    expect(full).toMatchObject({ content: "<p>Un deux trois</p>", title: "Mon titre" });

    const restored = await docs.restoreVersion(site.id, created.id, v1.version.id);
    expect(restored.document).toMatchObject({ title: "Mon titre", content: "<p>Un deux trois</p>" });
    expect(restored.version.kind).toBe("MANUAL_SAVE");
    expect(restored.version.label).toMatch(/^Restauration du \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} UTC$/);
    const after = await docs.listVersions(site.id, created.id);
    expect(after).toHaveLength(4);
    expect(after[0].id).toBe(restored.version.id);
    expect((await docs.getVersion(site.id, created.id, v1.version.id)).content).toBe("<p>Un deux trois</p>");

    await db.prisma.seoAiSpend.create({
      data: { month: "2026-10", usage: "article", model: "m", costUsd: 1, costSource: "reported", documentId: created.id, siteId: site.id },
    });
    await docs.deleteDocument(site.id, created.id);
    await expect(docs.getDocument(site.id, created.id)).rejects.toMatchObject({ status: 404 });
    expect(await db.prisma.seoWritingVersion.count()).toBe(0);
    expect(await db.prisma.seoAiSpend.count()).toBe(1);
    expect((await db.prisma.seoAiSpend.findFirstOrThrow()).documentId).toBeNull();
  });

  it("création avec contenu : première version « Version initiale »", async () => {
    const site = await mkSite();
    const doc = await docs.createDocument(site, { keyword: "k", title: "T", type: "OTHER", languageCode: "en", locationCode: 2250 }, { content: "<p>Texte</p>" });
    expect(doc).toMatchObject({ title: "T", type: "OTHER", languageCode: "en", locationCode: 2250, content: "<p>Texte</p>" });
    const versions = await docs.listVersions(site.id, doc.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ kind: "MANUAL_SAVE", label: "Version initiale", title: "T" });
    const empty = await docs.createDocument(site, { keyword: "k2" }, { content: "  " });
    expect(await docs.listVersions(site.id, empty.id)).toHaveLength(0);
  });

  it("élagage : 55 versions enregistrées, 50 restent, la première et les plus récentes sont gardées", async () => {
    const site = await mkSite();
    const doc = await docs.createDocument(site, { keyword: "k" });
    const ids: string[] = [];
    for (let i = 1; i <= 55; i++) {
      const r = await docs.saveVersion(site.id, doc.id, { kind: "MANUAL_SAVE", content: `<p>version ${i}</p>` });
      ids.push(r.version.id);
    }
    const kept = await docs.listVersions(site.id, doc.id);
    expect(kept).toHaveLength(docs.MAX_VERSIONS_PER_DOCUMENT);
    const keptIds = new Set(kept.map((v) => v.id));
    expect(keptIds.has(ids[0])).toBe(true);
    for (const id of ids.slice(-49)) expect(keptIds.has(id)).toBe(true);
    expect(keptIds.has(ids[1])).toBe(false);
    expect(keptIds.has(ids[5])).toBe(false);
    expect(kept[0].id).toBe(ids[54]);

    // La restauration passe par le même élagage.
    await docs.restoreVersion(site.id, doc.id, ids[0]);
    expect(await docs.listVersions(site.id, doc.id)).toHaveLength(docs.MAX_VERSIONS_PER_DOCUMENT);
    expect((await docs.getDocument(site.id, doc.id)).content).toBe("<p>version 1</p>");
  });

  it("liste : tri, recherche sans casse, filtres, limite, mots et dernière version", async () => {
    const site = await mkSite();
    const a = await docs.createDocument(site, { keyword: "Électricien Paris", title: "Guide" });
    const b = await docs.createDocument(site, { keyword: "plombier", title: "Dépannage URGENT", type: "OPTIMIZED_PAGE" });
    await docs.saveVersion(site.id, a.id, { kind: "MANUAL_SAVE", content: "<p>un deux trois quatre</p>" });
    await docs.updateDocument(site.id, b.id, { status: "VALIDATED" });

    const all = await docs.listDocuments(site.id);
    expect(all.map((d) => d.id)).toEqual([b.id, a.id]);
    expect(all[1]).toMatchObject({ wordCount: 4, lastVersion: { kind: "MANUAL_SAVE" } });
    expect(all[0].lastVersion).toBeNull();
    expect(all[0]).not.toHaveProperty("content");

    expect((await docs.listDocuments(site.id, { q: "urgent" })).map((d) => d.id)).toEqual([b.id]);
    expect((await docs.listDocuments(site.id, { q: "ÉLECTRICIEN" })).map((d) => d.id)).toEqual([a.id]);
    expect((await docs.listDocuments(site.id, { type: "OPTIMIZED_PAGE" })).map((d) => d.id)).toEqual([b.id]);
    expect((await docs.listDocuments(site.id, { status: "DRAFT" })).map((d) => d.id)).toEqual([a.id]);
    expect(await docs.listDocuments(site.id, { limit: 1 })).toHaveLength(1);
    expect(await docs.listDocuments(site.id, { limit: 100000 })).toHaveLength(2);
  });

  it("le service accepte le statut GENERATING (réservé au moteur)", async () => {
    const site = await mkSite();
    const doc = await docs.createDocument(site, { keyword: "k" });
    expect((await docs.updateDocument(site.id, doc.id, { status: "GENERATING" })).status).toBe("GENERATING");
  });

  it("isolation par site, identifiants inconnus ou mal formés : 404", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const doc = await docs.createDocument(a, { keyword: "k" }, { content: "<p>x</p>" });
    const [version] = await docs.listVersions(a.id, doc.id);
    const nf = { status: 404 };

    await expect(docs.getDocument(b.id, doc.id)).rejects.toMatchObject(nf);
    await expect(docs.updateDocument(b.id, doc.id, { title: "x" })).rejects.toMatchObject(nf);
    await expect(docs.deleteDocument(b.id, doc.id)).rejects.toMatchObject(nf);
    await expect(docs.listVersions(b.id, doc.id)).rejects.toMatchObject(nf);
    await expect(docs.saveVersion(b.id, doc.id, { kind: "MANUAL_SAVE", content: "x" })).rejects.toMatchObject(nf);
    await expect(docs.getVersion(b.id, doc.id, version.id)).rejects.toMatchObject(nf);
    await expect(docs.restoreVersion(b.id, doc.id, version.id)).rejects.toMatchObject(nf);
    expect(await docs.listDocuments(b.id)).toEqual([]);

    await expect(docs.getDocument(a.id, "cinexistant0000000000000")).rejects.toMatchObject(nf);
    await expect(docs.getDocument(a.id, "pas un id ../'; --")).rejects.toMatchObject(nf);
    await expect(docs.getVersion(a.id, doc.id, "%%%")).rejects.toMatchObject(nf);
    await expect(docs.getVersion(a.id, doc.id, "cinexistant0000000000000")).rejects.toMatchObject(nf);

    // Intact après toutes ces tentatives.
    expect((await docs.getDocument(a.id, doc.id)).content).toBe("<p>x</p>");
  });

  it("suppression du site : le document survit sans siteId, domaine conservé, invisible par l'ancien site", async () => {
    const site = await mkSite();
    const doc = await docs.createDocument(site, { keyword: "k" });
    await db.prisma.site.delete({ where: { id: site.id } });
    const row = await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } });
    expect(row.siteId).toBeNull();
    expect(row.siteDomain).toBe("exemple.com");
    await expect(docs.getDocument(site.id, doc.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("champs de publication sur base réelle", () => {
  const faq =
    "<h2>Quel est le prix ?</h2><p>Le prix dépend du profil du conducteur assuré.</p>" +
    "<h2>Comment résilier ?</h2><p>Envoyez un courrier recommandé avant l'échéance du contrat.</p>";
  type Ld = { "@type": string; headline?: string; author?: { name: string; description?: string }; publisher?: { name: string; url: string }; citation?: { name: string }[] }[];

  it("création : auteur par défaut repris de la fiche du site, JSON-LD calculé au premier enregistrement", async () => {
    const site = await mkSite("courtier.example");
    await db.prisma.seoWritingProfile.create({ data: { siteId: site.id, authorName: "Awa Koné", authorBio: "Courtière en assurance." } });
    const created = await docs.createDocument(site, { keyword: "assurance auto", title: "Guide assurance" });
    expect(created).toMatchObject({ authorName: "Awa Koné", authorBio: "Courtière en assurance.", sources: [], slug: null, seoTitle: null, metaDescription: null });
    // Rien n'est calculé à la création (création déterministe, dates réelles connues seulement après l'écriture).
    expect(created.structuredData).toBeNull();
    expect(created.structuredDataFindings).toEqual([]);
    const doc = await docs.updateDocument(site.id, created.id, { title: "Guide assurance" });
    const ld = JSON.parse(doc.structuredData ?? "null") as Ld;
    expect(ld[0]).toMatchObject({ "@type": "Article", headline: "Guide assurance", author: { name: "Awa Koné", description: "Courtière en assurance." }, publisher: { name: "courtier.example", url: "https://courtier.example" } });
    expect(doc.structuredDataFindings?.filter((f) => f.severity === "error")).toEqual([]);
  });

  it("création sans auteur dans la fiche : pas d'auteur, avertissement du validateur", async () => {
    const site = await mkSite();
    const created = await docs.createDocument(site, { keyword: "k" });
    expect(created.authorName).toBeNull();
    const doc = await docs.updateDocument(site.id, created.id, { content: "<p>Texte.</p>" });
    const ld = JSON.parse(doc.structuredData ?? "null") as Ld;
    expect(ld[0]).not.toHaveProperty("author");
    expect(doc.structuredDataFindings?.some((f) => f.severity === "warning")).toBe(true);
  });

  it("mise à jour : le JSON-LD suit le contenu, le titre SEO, l'auteur et les sources", async () => {
    const site = await mkSite();
    const doc = await docs.createDocument(site, { keyword: "k", title: "Titre" });
    const updated = await docs.updateDocument(site.id, doc.id, {
      content: faq,
      seoTitle: "Titre SEO",
      metaDescription: "Description.",
      authorName: "Awa Koné",
      sources: [{ titre: "Code des assurances", url: "https://exemple.org/code" }],
      slug: "mon-article",
    });
    expect(updated).toMatchObject({ slug: "mon-article", seoTitle: "Titre SEO", sources: [{ titre: "Code des assurances", url: "https://exemple.org/code" }] });
    const ld = JSON.parse(updated.structuredData ?? "null") as Ld;
    expect(ld.map((o) => o["@type"])).toEqual(["Article", "FAQPage"]);
    expect(ld[0]).toMatchObject({ headline: "Titre SEO", author: { name: "Awa Koné" }, citation: [{ name: "Code des assurances" }] });

    // Un champ sans influence (statut, slug) ne touche pas au JSON-LD enregistré.
    const stored = (await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } })).structuredData;
    await docs.updateDocument(site.id, doc.id, { status: "IN_REVIEW", slug: "autre-slug" });
    expect((await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } })).structuredData).toBe(stored);

    // Effacer l'auteur (chaîne vide = null) retire la propriété.
    const cleared = await docs.updateDocument(site.id, doc.id, { authorName: null });
    expect((JSON.parse(cleared.structuredData ?? "null") as Ld)[0]).not.toHaveProperty("author");
  });

  it("enregistrer ou restaurer une version recalcule aussi le JSON-LD", async () => {
    const site = await mkSite();
    const doc = await docs.createDocument(site, { keyword: "k" });
    const saved = await docs.saveVersion(site.id, doc.id, { kind: "MANUAL_SAVE", content: faq, title: "Nouveau titre" });
    const ld = JSON.parse(saved.document.structuredData ?? "null") as Ld;
    expect(ld.map((o) => o["@type"])).toEqual(["Article", "FAQPage"]);
    expect(ld[0].headline).toBe("Nouveau titre");
  });

  it("document antérieur à ce lot (champs nuls) : s'ouvre sans erreur, aucun constat", async () => {
    const site = await mkSite();
    const row = await db.prisma.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: site.domain, keyword: "k", title: "Ancien", content: "<p>Texte</p>" } });
    const doc = await docs.getDocument(site.id, row.id);
    expect(doc).toMatchObject({ authorName: null, authorBio: null, sources: [], slug: null, structuredData: null, seoTitle: null, metaDescription: null, structuredDataFindings: [] });
    // Première modification : le JSON-LD apparaît.
    const updated = await docs.updateDocument(site.id, row.id, { title: "Ancien titre" });
    expect(updated.structuredData).not.toBeNull();
  });

  it("JSON-LD enregistré illisible : une erreur dans les constats, sans exception", async () => {
    const site = await mkSite();
    const row = await db.prisma.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: site.domain, keyword: "k", title: "T", structuredData: "{ cassé" } });
    const doc = await docs.getDocument(site.id, row.id);
    expect(doc.structuredDataFindings).toHaveLength(1);
    expect(doc.structuredDataFindings?.[0].severity).toBe("error");
  });
});
