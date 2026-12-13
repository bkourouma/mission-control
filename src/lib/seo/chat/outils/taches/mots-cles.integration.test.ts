import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil, type ContexteOutil, type EvaluationConfirmation, type OutilChat, type ResultatLancement } from "../contrat";

/** Outils « mots-clés suivis et concurrents » contre une VRAIE base SQLite temporaire (aucun appel réseau). */

const PLAFOND_MOTS_CLES = 3;
const NOW = new Date("2026-12-12T12:00:00.000Z");
const maintenant = () => NOW;
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
// Importé APRÈS DATABASE_URL : le registre charge tous les services, donc `@/lib/db`.
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./mots-cles");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-motscles-"));
  const url = toUrl(join(dir, "test.db"));
  process.env.DATABASE_URL = url;
  // Lu à l'import du service : plafond bas pour tester la limite sans créer 500 lignes.
  process.env.SEO_MAX_KEYWORDS_PER_SITE = String(PLAFOND_MOTS_CLES);
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  o = await import("./mots-cles");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(async () => {
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  delete process.env.SEO_COMPETITOR_HISTORY_AUTO;
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.siteCompetitor.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  delete process.env.SEO_COMPETITOR_HISTORY_AUTO;
});

afterAll(() => erreurConsole.mockRestore());

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const ctx = (siteId: string | null, extra: Partial<ContexteOutil> = {}): ContexteOutil => ({
  prisma: db.prisma,
  maintenant,
  conversationId: "conv_1",
  acteur: "CHAT",
  siteId,
  plafondConfirmeUsd: null,
  ...extra,
});

type Jeu =
  | { phase: "analyse"; code: string }
  | { phase: "refus"; code: string; message: string }
  | { phase: "confirmation"; evaluation: EvaluationConfirmation }
  | { phase: "execute"; evaluation: EvaluationConfirmation; resultat: ResultatLancement };

/** Le parcours du moteur : analyse des arguments, politique de confirmation, exécution seulement si aucune confirmation n'est due. */
async function jouer(outil: OutilChat, args: unknown, contexte: ContexteOutil): Promise<Jeu> {
  const analyse = analyserArguments(outil, args);
  if (!analyse.ok) return { phase: "analyse", code: analyse.code };
  const evaluationCtx: Omit<ContexteOutil, "plafondConfirmeUsd"> = { ...contexte };
  const evaluation = await evaluerConfirmation(outil, analyse.entrees, evaluationCtx);
  if (evaluation.refus) return { phase: "refus", ...evaluation.refus };
  if (evaluation.confirmer) return { phase: "confirmation", evaluation };
  return { phase: "execute", evaluation, resultat: await lancerOutil(outil, analyse.json, contexte) };
}

/** Après la confirmation de l'utilisateur : les entrées enregistrées sont exécutées avec le coût estimé comme plafond. */
async function confirmer(outil: OutilChat, args: unknown, contexte: ContexteOutil): Promise<ResultatLancement> {
  const jeu = await jouer(outil, args, contexte);
  if (jeu.phase !== "confirmation") throw new Error(`confirmation attendue, obtenu : ${jeu.phase}`);
  return lancerOutil(outil, JSON.stringify(args), { ...contexte, plafondConfirmeUsd: jeu.evaluation.coutEstimeUsd });
}

const ajout = (siteId: string, motCle: string, extra: Record<string, unknown> = {}) => ({ siteId, motCle, etiquettes: null, pageCible: null, ville: null, langue: null, ...extra });
const lignes = (siteId: string) => db.prisma.seoKeyword.findMany({ where: { seoSiteId: siteId }, orderBy: { createdAt: "asc" } });

function attendu<T extends { phase: string }, P extends T["phase"]>(jeu: T, phase: P): Extract<T, { phase: P }> {
  expect(jeu.phase).toBe(phase);
  return jeu as Extract<T, { phase: P }>;
}

/** Code du refus, qu'il vienne de la politique (avant exécution) ou de l'exécution elle-même. */
function codeDeRefus(jeu: Jeu): string | null {
  if (jeu.phase === "refus" || jeu.phase === "analyse") return jeu.code;
  if (jeu.phase === "execute" && !jeu.resultat.ok) return jeu.resultat.code;
  return null;
}

describe("intégrité", () => {
  it("la liste exportée passe verifierIntegrite", () => {
    expect(o.OUTILS_MOTS_CLES).toHaveLength(6);
    expect(verifierIntegrite(o.OUTILS_MOTS_CLES)).toEqual([]);
  });
});

describe("ajouter_mot_cle_suivi", () => {
  it("un mot-clé contenant « et » est cité avec des guillemets droits à l'intérieur", async () => {
    const site = await mkSite();
    const jeu = attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "logiciel « syndic » abidjan"), ctx(site.id)), "confirmation");
    expect(jeu.evaluation.resume).toContain('« logiciel " syndic " abidjan »');
    expect(jeu.evaluation.resume).not.toMatch(/«\s*syndic|syndic\s*»/);
  });

  it("nominal sans identifiants DataForSEO : confirmation avec coût et résumé explicites, rien n'est écrit avant", async () => {
    const site = await mkSite();
    const jeu = attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "Logiciel Immo"), ctx(site.id)), "confirmation");
    expect(jeu.evaluation.coutEstimeUsd).toBeGreaterThan(0);
    expect(jeu.evaluation.resume).toContain("Logiciel Immo");
    expect(jeu.evaluation.resume).toContain("n'est pas configuré");
    expect(jeu.evaluation.resume).toContain("coût mensuel estimé");
    expect(await lignes(site.id)).toHaveLength(0);
  });

  it("nominal avec identifiants configurés : coût > 0 annoncé, ligne créée seulement après confirmation (source « agent »)", async () => {
    process.env.DATAFORSEO_LOGIN = "login-test";
    process.env.DATAFORSEO_PASSWORD = "mot-de-passe-test";
    const site = await mkSite();
    const args = ajout(site.id, "  Agence Web ", { etiquettes: ["Blog"], pageCible: "/agence", langue: "fr" });
    const jeu = attendu(await jouer(o.ajouterMotCleSuivi, args, ctx(site.id)), "confirmation");
    expect(jeu.evaluation.coutEstimeUsd).toBeGreaterThan(0);
    expect(jeu.evaluation.resume).toContain("budget restant du mois");
    expect(jeu.evaluation.resume).not.toContain("n'est pas configuré");
    expect(await lignes(site.id)).toHaveLength(0);

    const res = await confirmer(o.ajouterMotCleSuivi, args, ctx(site.id));
    expect(res.ok).toBe(true);
    const rows = await lignes(site.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ query: "agence web", status: "TRACKED", source: "agent", page: "/agence", languageCode: "fr" });
    expect(JSON.parse(rows[0].tags)).toEqual(["blog"]);
    if (res.ok) {
      expect(res.texteModele).toContain(`/seo/${site.id}/mots-cles`);
      expect(res.texteModele).toContain(rows[0].id);
    }
  });

  it("rejeu idempotent : « déjà suivi », coût 0, sans confirmation, aucune ligne en double", async () => {
    const site = await mkSite();
    const args = ajout(site.id, "audit seo");
    await confirmer(o.ajouterMotCleSuivi, args, ctx(site.id));
    const rejeu = attendu(await jouer(o.ajouterMotCleSuivi, args, ctx(site.id)), "execute");
    expect(rejeu.evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0 });
    expect(rejeu.evaluation.resume).toContain("déjà suivi");
    expect(rejeu.resultat.ok).toBe(true);
    if (rejeu.resultat.ok) expect(rejeu.resultat.resume).toContain("déjà suivi");
    expect(await lignes(site.id)).toHaveLength(1);
  });

  it("un mot-clé écarté est remis en suivi (avec confirmation)", async () => {
    const site = await mkSite();
    await confirmer(o.ajouterMotCleSuivi, ajout(site.id, "devis site"), ctx(site.id));
    const [k] = await lignes(site.id);
    await db.prisma.seoKeyword.update({ where: { id: k.id }, data: { status: "REJECTED" } });
    const jeu = attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "devis site"), ctx(site.id)), "confirmation");
    expect(jeu.evaluation.resume).toContain("Remettre en suivi");
    await confirmer(o.ajouterMotCleSuivi, ajout(site.id, "devis site"), ctx(site.id));
    expect((await lignes(site.id))[0].status).toBe("TRACKED");
    expect(await lignes(site.id)).toHaveLength(1);
  });

  it("entrées invalides : schéma (champ manquant, trop long) puis refus du service (trop court, page cible, langue)", async () => {
    const site = await mkSite();
    expect(attendu(await jouer(o.ajouterMotCleSuivi, { siteId: site.id }, ctx(site.id)), "analyse").code).toBe("ENTREES_INVALIDES");
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "x".repeat(500)), ctx(site.id)), "analyse").code).toBe("ENTREES_INVALIDES");
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "a"), ctx(site.id)), "refus").code).toBe("ENTREES_INVALIDES");
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "mot valide", { pageCible: "pas une page" }), ctx(site.id)), "refus").code).toBe("ENTREES_INVALIDES");
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "mot valide", { langue: "123456" }), ctx(site.id)), "refus").code).toBe("ENTREES_INVALIDES");
    expect(await lignes(site.id)).toHaveLength(0);
  });

  it("site inconnu, hors périmètre de la conversation, archivé", async () => {
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout("inconnu", "audit seo"), ctx("inconnu")), "refus").code).toBe("INTROUVABLE");
    const site = await mkSite();
    const autre = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "audit seo"), ctx(autre.id)), "refus").code).toBe("NON_AUTORISE");
    const archive = await mkSite({ name: "Vieux", domain: "vieux.com", scopeValue: "vieux.com", archivedAt: NOW });
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout(archive.id, "audit seo"), ctx(archive.id)), "refus").code).toBe("INDISPONIBLE");
    expect(await db.prisma.seoKeyword.count()).toBe(0);
  });

  it("limite de mots-clés suivis atteinte : refus lisible avant toute confirmation", async () => {
    const site = await mkSite();
    for (let i = 0; i < PLAFOND_MOTS_CLES; i++) await confirmer(o.ajouterMotCleSuivi, ajout(site.id, `mot cle ${i}`), ctx(site.id));
    expect(await lignes(site.id)).toHaveLength(PLAFOND_MOTS_CLES);
    const refus = attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "un de trop"), ctx(site.id)), "refus");
    expect(refus.code).toBe("INDISPONIBLE");
    expect(refus.message).toContain(`${PLAFOND_MOTS_CLES} mots-clés`);
    expect(await lignes(site.id)).toHaveLength(PLAFOND_MOTS_CLES);
    // Un mot-clé déjà suivi reste « gratuit » même plafond atteint.
    expect(attendu(await jouer(o.ajouterMotCleSuivi, ajout(site.id, "mot cle 0"), ctx(site.id)), "execute").evaluation.coutEstimeUsd).toBe(0);
  });
});

describe("retirer_mot_cle_suivi et remettre_mot_cle_en_suivi", () => {
  it("retrait sans confirmation (historique conservé), rejeu idempotent, puis remise en suivi avec devis", async () => {
    const site = await mkSite();
    await confirmer(o.ajouterMotCleSuivi, ajout(site.id, "audit seo"), ctx(site.id));
    const [k] = await lignes(site.id);
    await db.prisma.seoRankCheck.create({ data: { keywordId: k.id, siteId: site.id, weekStart: "2026-12-07", device: "mobile", locationCode: 2250, languageCode: "fr", position: 4, results: "[]" } });

    const retrait = attendu(await jouer(o.retirerMotCleSuivi, { siteId: site.id, motCleId: k.id }, ctx(site.id)), "execute");
    expect(retrait.evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0 });
    expect(retrait.resultat.ok).toBe(true);
    expect((await lignes(site.id))[0].status).toBe("REJECTED");
    expect(await db.prisma.seoRankCheck.count({ where: { keywordId: k.id } })).toBe(1);

    const rejeu = attendu(await jouer(o.retirerMotCleSuivi, { siteId: site.id, motCleId: k.id }, ctx(site.id)), "execute");
    expect(rejeu.resultat.ok && rejeu.resultat.resume).toContain("déjà retiré");

    const remise = attendu(await jouer(o.remettreMotCleEnSuivi, { siteId: site.id, motCleId: k.id }, ctx(site.id)), "confirmation");
    expect(remise.evaluation.coutEstimeUsd).toBeGreaterThan(0);
    expect((await lignes(site.id))[0].status).toBe("REJECTED");
    expect((await confirmer(o.remettreMotCleEnSuivi, { siteId: site.id, motCleId: k.id }, ctx(site.id))).ok).toBe(true);
    expect((await lignes(site.id))[0].status).toBe("TRACKED");

    // Déjà suivi : gratuit, sans confirmation.
    const dejaSuivi = attendu(await jouer(o.remettreMotCleEnSuivi, { siteId: site.id, motCleId: k.id }, ctx(site.id)), "execute");
    expect(dejaSuivi.evaluation.coutEstimeUsd).toBe(0);
    expect(dejaSuivi.resultat.ok).toBe(true);
  });

  it("mot-clé inconnu ou d'un autre site, entrée invalide, site hors périmètre ou archivé", async () => {
    const site = await mkSite();
    const autre = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await confirmer(o.ajouterMotCleSuivi, ajout(autre.id, "audit seo"), ctx(autre.id));
    const [kAutre] = await lignes(autre.id);

    for (const outil of [o.retirerMotCleSuivi, o.remettreMotCleEnSuivi]) {
      expect(codeDeRefus(await jouer(outil, { siteId: site.id, motCleId: "inconnu" }, ctx(site.id)))).toBe("INTROUVABLE");
      expect(codeDeRefus(await jouer(outil, { siteId: site.id, motCleId: kAutre.id }, ctx(site.id)))).toBe("INTROUVABLE");
      expect(attendu(await jouer(outil, { siteId: site.id }, ctx(site.id)), "analyse").code).toBe("ENTREES_INVALIDES");
      expect(attendu(await jouer(outil, { siteId: autre.id, motCleId: kAutre.id }, ctx(site.id)), "refus").code).toBe("NON_AUTORISE");
    }
    expect((await lignes(autre.id))[0].status).toBe("TRACKED");

    const archive = await mkSite({ name: "Vieux", domain: "vieux.com", scopeValue: "vieux.com" });
    await confirmer(o.ajouterMotCleSuivi, ajout(archive.id, "vieux mot"), ctx(archive.id));
    const [kArchive] = await lignes(archive.id);
    await db.prisma.site.update({ where: { id: archive.id }, data: { archivedAt: NOW } });
    const retrait = attendu(await jouer(o.retirerMotCleSuivi, { siteId: archive.id, motCleId: kArchive.id }, ctx(archive.id)), "execute");
    expect(!retrait.resultat.ok && retrait.resultat.code).toBe("INDISPONIBLE");
    expect(attendu(await jouer(o.remettreMotCleEnSuivi, { siteId: archive.id, motCleId: kArchive.id }, ctx(archive.id)), "refus").code).toBe("INDISPONIBLE");
    expect((await lignes(archive.id))[0].status).toBe("TRACKED");
  });

  it("remise en suivi refusée quand la limite est atteinte", async () => {
    const site = await mkSite();
    for (let i = 0; i < PLAFOND_MOTS_CLES; i++) await confirmer(o.ajouterMotCleSuivi, ajout(site.id, `mot cle ${i}`), ctx(site.id));
    const [premier] = await lignes(site.id);
    await db.prisma.seoKeyword.update({ where: { id: premier.id }, data: { status: "REJECTED" } });
    await confirmer(o.ajouterMotCleSuivi, ajout(site.id, "remplaçant"), ctx(site.id));
    const refus = attendu(await jouer(o.remettreMotCleEnSuivi, { siteId: site.id, motCleId: premier.id }, ctx(site.id)), "refus");
    expect(refus.code).toBe("INDISPONIBLE");
  });
});

describe("ajouter_concurrent et retirer_concurrent", () => {
  it("ajout sans coût (relevé automatique désactivé) : exécuté sans confirmation, domaine normalisé, anti-doublon", async () => {
    const site = await mkSite();
    const args = { siteId: site.id, domaine: "https://www.Concurrent.com/page", nom: "Rival" };
    const jeu = attendu(await jouer(o.ajouterConcurrent, args, ctx(site.id)), "execute");
    expect(jeu.evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0 });
    expect(jeu.resultat.ok).toBe(true);
    const rows = await db.prisma.siteCompetitor.findMany({ where: { siteId: site.id } });
    expect(rows).toMatchObject([{ domain: "concurrent.com", name: "Rival" }]);
    if (jeu.resultat.ok) expect(jeu.resultat.texteModele).toContain(`/seo/${site.id}/concurrents`);

    const doublon = attendu(await jouer(o.ajouterConcurrent, { ...args, domaine: "concurrent.com", nom: null }, ctx(site.id)), "refus");
    expect(doublon.code).toBe("INDISPONIBLE");
    expect(doublon.message).toContain("déjà dans la liste");
    expect(await db.prisma.siteCompetitor.count()).toBe(1);
  });

  it("relevé mensuel automatique activé : confirmation, coût inconnu, résumé explicite, rien d'écrit avant", async () => {
    process.env.SEO_COMPETITOR_HISTORY_AUTO = "1";
    const site = await mkSite();
    const args = { siteId: site.id, domaine: "rival.com", nom: null };
    const jeu = attendu(await jouer(o.ajouterConcurrent, args, ctx(site.id)), "confirmation");
    expect(jeu.evaluation.coutEstimeUsd).toBeNull();
    expect(jeu.evaluation.resume).toContain("payants");
    expect(await db.prisma.siteCompetitor.count()).toBe(0);
    expect((await confirmer(o.ajouterConcurrent, args, ctx(site.id))).ok).toBe(true);
    expect(await db.prisma.siteCompetitor.count()).toBe(1);
  });

  it("refus : domaine invalide, site lui-même, limite, site inconnu / hors périmètre / archivé", async () => {
    const site = await mkSite();
    expect(attendu(await jouer(o.ajouterConcurrent, { siteId: site.id, domaine: "pas un domaine", nom: null }, ctx(site.id)), "refus").code).toBe("ENTREES_INVALIDES");
    expect(attendu(await jouer(o.ajouterConcurrent, { siteId: site.id, domaine: "exemple.com", nom: null }, ctx(site.id)), "refus").code).toBe("ENTREES_INVALIDES");
    expect(attendu(await jouer(o.ajouterConcurrent, { siteId: site.id, nom: null }, ctx(site.id)), "analyse").code).toBe("ENTREES_INVALIDES");
    for (let i = 0; i < 10; i++) await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: `c${i}.com` } });
    const plein = attendu(await jouer(o.ajouterConcurrent, { siteId: site.id, domaine: "onzieme.com", nom: null }, ctx(site.id)), "refus");
    expect(plein.message).toContain("10 concurrents");

    expect(attendu(await jouer(o.ajouterConcurrent, { siteId: "inconnu", domaine: "a.com", nom: null }, ctx("inconnu")), "refus").code).toBe("INTROUVABLE");
    const autre = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    expect(attendu(await jouer(o.ajouterConcurrent, { siteId: site.id, domaine: "a.com", nom: null }, ctx(autre.id)), "refus").code).toBe("NON_AUTORISE");
    const archive = await mkSite({ name: "Vieux", domain: "vieux.com", scopeValue: "vieux.com", archivedAt: NOW });
    expect(attendu(await jouer(o.ajouterConcurrent, { siteId: archive.id, domaine: "a.com", nom: null }, ctx(archive.id)), "refus").code).toBe("INDISPONIBLE");
  });

  it("retrait avec confirmation : rien n'est retiré avant, puis la ligne disparaît, rejeu refusé lisiblement, autre site protégé", async () => {
    const site = await mkSite();
    const autre = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const c = await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com" } });
    const cAutre = await db.prisma.siteCompetitor.create({ data: { siteId: autre.id, domain: "rival.com" } });
    const args = { siteId: site.id, concurrentId: c.id };
    const carte = attendu(await jouer(o.retirerConcurrent, args, ctx(site.id)), "confirmation");
    expect(carte.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0 });
    expect(carte.evaluation.resume).toContain("rival.com");
    expect(await db.prisma.siteCompetitor.count({ where: { siteId: site.id } })).toBe(1);
    expect((await confirmer(o.retirerConcurrent, args, ctx(site.id))).ok).toBe(true);
    expect(await db.prisma.siteCompetitor.count({ where: { siteId: site.id } })).toBe(0);

    // Rejeu, ou concurrent d'un autre site : refus AVANT la carte.
    expect(attendu(await jouer(o.retirerConcurrent, args, ctx(site.id)), "refus").code).toBe("INTROUVABLE");
    expect(attendu(await jouer(o.retirerConcurrent, { siteId: site.id, concurrentId: cAutre.id }, ctx(site.id)), "refus").code).toBe("INTROUVABLE");
    expect(await db.prisma.siteCompetitor.count({ where: { siteId: autre.id } })).toBe(1);

    expect(attendu(await jouer(o.retirerConcurrent, { siteId: autre.id, concurrentId: cAutre.id }, ctx(site.id)), "refus").code).toBe("NON_AUTORISE");
    expect(attendu(await jouer(o.retirerConcurrent, { siteId: site.id }, ctx(site.id)), "analyse").code).toBe("ENTREES_INVALIDES");
    await db.prisma.site.update({ where: { id: autre.id }, data: { archivedAt: NOW } });
    expect(attendu(await jouer(o.retirerConcurrent, { siteId: autre.id, concurrentId: cAutre.id }, ctx(autre.id)), "refus").code).toBe("INDISPONIBLE");
    expect(attendu(await jouer(o.retirerConcurrent, { siteId: "inconnu", concurrentId: "x" }, ctx("inconnu")), "refus").code).toBe("INTROUVABLE");
  });

  it("retirer un concurrent ne supprime ni ses instantanés ni ses pages repérées", async () => {
    const site = await mkSite();
    const c = await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com" } });
    await db.prisma.seoCompetitorPage.create({ data: { siteId: site.id, domain: "rival.com", url: "https://rival.com/a", firstSeenAt: NOW, lastSeenAt: NOW } });
    await confirmer(o.retirerConcurrent, { siteId: site.id, concurrentId: c.id }, ctx(site.id));
    expect(await db.prisma.seoCompetitorPage.count({ where: { siteId: site.id } })).toBe(1);
  });
});

describe("lister_mots_cles_et_concurrents", () => {
  it("liste les mots-clés (filtre, limite, compteurs) et les concurrents ; erreurs de site", async () => {
    const site = await mkSite();
    for (const q of ["audit seo", "agence web", "devis site"]) await confirmer(o.ajouterMotCleSuivi, ajout(site.id, q), ctx(site.id));
    const [premier] = await lignes(site.id);
    await db.prisma.seoKeyword.update({ where: { id: premier.id }, data: { status: "REJECTED" } });
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com", name: "Rival" } });
    const base = { siteId: site.id, statut: null, recherche: null, limite: null };

    const tous = attendu(await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "mots_cles" }, ctx(site.id)), "execute");
    expect(tous.evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0 });
    expect(tous.resultat.ok && tous.resultat.texteModele).toContain(premier.id);
    const suivis = await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "mots_cles", statut: "TRACKED", limite: 1 }, ctx(site.id));
    const texte = attendu(suivis, "execute").resultat.texteModele;
    expect(texte).not.toContain(premier.id);
    expect(texte).toMatch(/"total":\s*2/);
    const recherche = attendu(await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "mots_cles", recherche: "agence" }, ctx(site.id)), "execute");
    expect(recherche.resultat.ok && recherche.resultat.texteModele).toContain("agence web");

    const concurrents = attendu(await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "concurrents" }, ctx(site.id)), "execute");
    expect(concurrents.resultat.ok && concurrents.resultat.texteModele).toContain("rival.com");

    expect(attendu(await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "concurrents", siteId: "inconnu" }, ctx("inconnu")), "execute").resultat).toMatchObject({ ok: false, code: "INTROUVABLE" });
    expect(attendu(await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "mots_cles", siteId: "inconnu" }, ctx(site.id)), "refus").code).toBe("NON_AUTORISE");
    expect(attendu(await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "autre" }, ctx(site.id)), "analyse").code).toBe("ENTREES_INVALIDES");
    expect(attendu(await jouer(o.listerMotsClesEtConcurrents, { ...base, quoi: "mots_cles", limite: 500 }, ctx(site.id)), "analyse").code).toBe("ENTREES_INVALIDES");
  });
});
