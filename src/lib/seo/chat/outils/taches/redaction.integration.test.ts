import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ContexteOutil, OutilChat } from "../contrat";

/** Outils de rédaction contre une VRAIE base SQLite temporaire (services métier réels). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let contrat: typeof import("../contrat");
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let outils: typeof import("./redaction");
let creerDocumentRedaction: typeof outils.creerDocumentRedaction;
let OUTILS_REDACTION: typeof outils.OUTILS_REDACTION;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-redaction-"));
  const url = toUrl(join(dir, "redaction.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  contrat = await import("../contrat");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  outils = await import("./redaction");
  ({ creerDocumentRedaction, OUTILS_REDACTION } = outils);
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain: string, archive = false) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, archivedAt: archive ? new Date() : null } });

/** Horloge : l'heure réelle (les lignes créées par le service portent `createdAt` = maintenant), ou décalée pour l'anti-doublon. */
function contexte(siteId: string | null = null, decalageMs = 0): ContexteOutil {
  return { prisma: db.prisma, maintenant: () => new Date(Date.now() + decalageMs), conversationId: "conv-1", acteur: "CHAT", siteId, plafondConfirmeUsd: null, confirme: false };
}

async function appeler(outil: OutilChat, entrees: unknown, siteCtx: string | null = null, decalageMs = 0) {
  const analyse = contrat.analyserArguments(outil, entrees);
  if (!analyse.ok) return { analyse, evaluation: null, resultat: null } as const;
  const evaluation = await contrat.evaluerConfirmation(outil, analyse.entrees, contexte(siteCtx, decalageMs));
  if (evaluation.refus || evaluation.confirmer) return { analyse, evaluation, resultat: null } as const;
  const resultat = await contrat.lancerOutil(outil, analyse.json, contexte(siteCtx, decalageMs));
  return { analyse, evaluation, resultat } as const;
}

const creation = (siteId: string, extra: Record<string, unknown> = {}) => ({ siteId, motCle: "avocat abidjan", titre: null, type: "ARTICLE", urlPage: null, langue: null, ...extra });

describe("creer_document_redaction", () => {
  it("crée un brouillon VIDE (titre = mot-clé), sans confirmation, avec le chemin de l'écran", async () => {
    const site = await mkSite("a.test");
    const r = await appeler(creerDocumentRedaction, creation(site.id));
    expect(r.evaluation).toMatchObject({ confirmer: false, refus: null, coutEstimeUsd: 0 });
    expect(r.resultat?.ok).toBe(true);
    const docs = await db.prisma.seoWritingDocument.findMany();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ siteId: site.id, siteDomain: "a.test", keyword: "avocat abidjan", title: "avocat abidjan", type: "ARTICLE", status: "DRAFT", content: "", languageCode: "fr" });
    if (r.resultat?.ok) expect(r.resultat.texteModele).toContain(`/seo/${site.id}/redaction/${docs[0].id}`);
    expect(await db.prisma.seoAiSpend.count()).toBe(0); // aucun appel payant
  });

  it("titre, type, page à optimiser et langue sont transmis", async () => {
    const site = await mkSite("a.test");
    await appeler(creerDocumentRedaction, creation(site.id, { titre: "Guide complet", type: "OPTIMIZED_PAGE", urlPage: "https://a.test/page", langue: "en" }));
    expect(await db.prisma.seoWritingDocument.findFirstOrThrow()).toMatchObject({ title: "Guide complet", type: "OPTIMIZED_PAGE", sourceUrl: "https://a.test/page", languageCode: "en" });
  });

  it("permise sur un site archivé (comme la route)", async () => {
    const site = await mkSite("z.test", true);
    expect((await appeler(creerDocumentRedaction, creation(site.id))).resultat?.ok).toBe(true);
  });

  it("anti-doublon : même mot-clé et titre il y a moins de 10 min, brouillon vide => existant", async () => {
    const site = await mkSite("a.test");
    await appeler(creerDocumentRedaction, creation(site.id));
    const doublon = await appeler(creerDocumentRedaction, creation(site.id));
    expect(doublon.resultat?.ok && doublon.resultat.texteModele).toContain('"dejaExistant":true');
    expect(await db.prisma.seoWritingDocument.count()).toBe(1);
    // Titre explicite égal au mot-clé : même document.
    const memeTitre = await appeler(creerDocumentRedaction, creation(site.id, { titre: "avocat abidjan" }));
    expect(memeTitre.resultat?.ok && memeTitre.resultat.texteModele).toContain('"dejaExistant":true');
    // Autre titre, autre mot-clé, autre site : nouveaux documents.
    await appeler(creerDocumentRedaction, creation(site.id, { titre: "Autre titre" }));
    await appeler(creerDocumentRedaction, creation(site.id, { motCle: "notaire" }));
    const autre = await mkSite("b.test");
    await appeler(creerDocumentRedaction, creation(autre.id));
    expect(await db.prisma.seoWritingDocument.count()).toBe(4);
  });

  it("plus de 10 minutes plus tard, ou document déjà rempli ou plus brouillon : nouveau document", async () => {
    const site = await mkSite("a.test");
    await appeler(creerDocumentRedaction, creation(site.id));
    const tard = await appeler(creerDocumentRedaction, creation(site.id), null, 11 * 60_000);
    expect(tard.resultat?.ok && tard.resultat.texteModele).toContain('"dejaExistant":false');
    expect(await db.prisma.seoWritingDocument.count()).toBe(2);

    await db.prisma.seoWritingDocument.updateMany({ data: { content: "<p>du texte</p>" } });
    await appeler(creerDocumentRedaction, creation(site.id));
    expect(await db.prisma.seoWritingDocument.count()).toBe(3);

    await db.prisma.seoWritingDocument.updateMany({ data: { content: "", status: "VALIDATED" } });
    await appeler(creerDocumentRedaction, creation(site.id));
    expect(await db.prisma.seoWritingDocument.count()).toBe(4);
  });

  it("refuse mot-clé vide ou trop long, titre trop long, type inconnu ; le service refuse URL et langue invalides", async () => {
    const site = await mkSite("a.test");
    expect((await appeler(creerDocumentRedaction, creation(site.id, { motCle: "" }))).analyse.ok).toBe(false);
    expect((await appeler(creerDocumentRedaction, creation(site.id, { motCle: "m".repeat(201) }))).analyse.ok).toBe(false);
    expect((await appeler(creerDocumentRedaction, creation(site.id, { titre: "t".repeat(301) }))).analyse.ok).toBe(false);
    expect((await appeler(creerDocumentRedaction, creation(site.id, { type: "VIDEO" }))).analyse.ok).toBe(false);
    for (const extra of [{ motCle: "   " }, { urlPage: "ftp://x.test" }, { langue: "français!!" }]) {
      const r = await appeler(creerDocumentRedaction, creation(site.id, extra));
      if (r.resultat && !r.resultat.ok) expect(r.resultat.code).toBe("ENTREES_INVALIDES");
      else throw new Error(`échec attendu pour ${JSON.stringify(extra)}`);
    }
    expect(await db.prisma.seoWritingDocument.count()).toBe(0);
  });

  it("site inconnu INTROUVABLE ; site hors périmètre de la conversation NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const inconnu = await appeler(creerDocumentRedaction, creation("inconnu"));
    if (inconnu.resultat && !inconnu.resultat.ok) expect(inconnu.resultat.code).toBe("INTROUVABLE");
    else throw new Error("échec attendu");
    expect((await appeler(creerDocumentRedaction, creation(autre.id), site.id)).evaluation?.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoWritingDocument.count()).toBe(0);
  });
});

describe("intégrité", () => {
  it("l'outil passe verifierIntegrite", () => {
    expect(OUTILS_REDACTION).toHaveLength(1);
    expect(verifierIntegrite(OUTILS_REDACTION)).toEqual([]);
  });
});
