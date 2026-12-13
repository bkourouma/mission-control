import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ContexteOutil, OutilChat } from "../contrat";

/** Outils d'annotations contre une VRAIE base SQLite temporaire (services métier réels). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-12T12:00:00.000Z");

let dir: string;
let db: typeof import("@/lib/db");
let contrat: typeof import("../contrat");
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let outils: typeof import("./annotations");
let ajouterAnnotation: typeof outils.ajouterAnnotation;
let supprimerAnnotation: typeof outils.supprimerAnnotation;
let OUTILS_ANNOTATIONS: typeof outils.OUTILS_ANNOTATIONS;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-annotations-"));
  const url = toUrl(join(dir, "annotations.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  contrat = await import("../contrat");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  outils = await import("./annotations");
  ({ ajouterAnnotation, supprimerAnnotation, OUTILS_ANNOTATIONS } = outils);
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoChartAnnotation.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain: string, archive = false) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, archivedAt: archive ? NOW : null } });
const mkNote = (siteId: string | null, extra: Record<string, unknown> = {}) =>
  db.prisma.seoChartAnnotation.create({ data: { siteId, date: "2026-12-01", type: "content", label: "Nouvel article", ...extra } });

function contexte(siteId: string | null = null): ContexteOutil {
  return { prisma: db.prisma, maintenant: () => NOW, conversationId: "conv-1", acteur: "CHAT", siteId, plafondConfirmeUsd: null, confirme: false };
}

async function appeler(outil: OutilChat, entrees: unknown, siteCtx: string | null = null) {
  const analyse = contrat.analyserArguments(outil, entrees);
  if (!analyse.ok) return { analyse, evaluation: null, resultat: null } as const;
  const evaluation = await contrat.evaluerConfirmation(outil, analyse.entrees, contexte(siteCtx));
  if (evaluation.refus || evaluation.confirmer) return { analyse, evaluation, resultat: null } as const;
  const resultat = await contrat.lancerOutil(outil, analyse.json, contexte(siteCtx));
  return { analyse, evaluation, resultat } as const;
}

/** Ce que ferait le serveur après la confirmation de l'utilisateur : exécution des entrées enregistrées. */
async function executerApresConfirmation(outil: OutilChat, entrees: unknown, siteCtx: string | null = null) {
  const analyse = contrat.analyserArguments(outil, entrees);
  if (!analyse.ok) throw new Error("entrées invalides");
  return contrat.lancerOutil(outil, analyse.json, { ...contexte(siteCtx), plafondConfirmeUsd: 0 });
}

const ajout = (siteId: string, extra: Record<string, unknown> = {}) => ({ siteId, date: "2026-12-10", type: "deploy", libelle: "Mise en ligne du nouveau titre", lien: null, ...extra });

describe("ajouter_annotation", () => {
  it("crée une annotation « ce site » manuelle, sans confirmation", async () => {
    const site = await mkSite("a.test");
    const r = await appeler(ajouterAnnotation, ajout(site.id, { lien: "https://exemple.com/annonce" }));
    expect(r.evaluation).toMatchObject({ confirmer: false, refus: null, coutEstimeUsd: 0 });
    expect(r.resultat?.ok).toBe(true);
    const lignes = await db.prisma.seoChartAnnotation.findMany();
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ siteId: site.id, date: "2026-12-10", type: "deploy", label: "Mise en ligne du nouveau titre", source: "manual", url: "https://exemple.com/annonce" });
  });

  it("la portée est TOUJOURS « ce site » (jamais siteId null) et le schéma n'expose pas de portée", async () => {
    const site = await mkSite("a.test");
    await appeler(ajouterAnnotation, { ...ajout(site.id), scope: "all" });
    expect((await db.prisma.seoChartAnnotation.findFirstOrThrow()).siteId).toBe(site.id);
    expect(Object.keys((ajouterAnnotation.schema as unknown as { shape: Record<string, unknown> }).shape)).not.toContain("scope");
  });

  it("anti-doublon : même site, date et libellé (casse ignorée) renvoie l'existante", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    await appeler(ajouterAnnotation, ajout(site.id));
    const doublon = await appeler(ajouterAnnotation, ajout(site.id, { libelle: "  MISE EN LIGNE   du nouveau titre " }));
    expect(doublon.resultat?.ok && doublon.resultat.texteModele).toContain('"dejaExistante":true');
    expect(await db.prisma.seoChartAnnotation.count()).toBe(1);
    // Autre date, autre libellé ou autre site : nouvelle annotation.
    await appeler(ajouterAnnotation, ajout(site.id, { date: "2026-12-11" }));
    await appeler(ajouterAnnotation, ajout(site.id, { libelle: "Autre note" }));
    await appeler(ajouterAnnotation, ajout(autre.id));
    expect(await db.prisma.seoChartAnnotation.count()).toBe(4);
  });

  it("une note identique non manuelle ou « tous les sites » ne compte pas comme doublon", async () => {
    const site = await mkSite("a.test");
    await mkNote(site.id, { date: "2026-12-10", type: "deploy", label: "Mise en ligne du nouveau titre", source: "autopilot" });
    await mkNote(null, { date: "2026-12-10", type: "deploy", label: "Mise en ligne du nouveau titre" });
    const r = await appeler(ajouterAnnotation, ajout(site.id));
    expect(r.resultat?.ok && r.resultat.texteModele).toContain('"dejaExistante":false');
    expect(await db.prisma.seoChartAnnotation.count()).toBe(3);
  });

  it("refuse date, type, libellé et lien invalides", async () => {
    const site = await mkSite("a.test");
    expect((await appeler(ajouterAnnotation, ajout(site.id, { date: "10/12/2026" }))).analyse.ok).toBe(false);
    expect((await appeler(ajouterAnnotation, ajout(site.id, { type: "pub" }))).analyse.ok).toBe(false);
    expect((await appeler(ajouterAnnotation, ajout(site.id, { libelle: "x".repeat(81) }))).analyse.ok).toBe(false);
    expect((await appeler(ajouterAnnotation, ajout(site.id, { libelle: "" }))).analyse.ok).toBe(false);
    expect((await appeler(ajouterAnnotation, ajout(site.id, { lien: "y".repeat(501) }))).analyse.ok).toBe(false);
    // Refus du service : date inexistante, libellé blanc, lien non http(s), date trop ancienne.
    for (const extra of [{ date: "2026-02-31" }, { libelle: "   " }, { lien: "ftp://exemple.com" }, { lien: "pas un lien" }, { date: "1999-01-01" }]) {
      const r = await appeler(ajouterAnnotation, ajout(site.id, extra));
      if (r.resultat && !r.resultat.ok) expect(r.resultat.code).toBe("ENTREES_INVALIDES");
      else throw new Error(`échec attendu pour ${JSON.stringify(extra)}`);
    }
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
  });

  it("site inconnu INTROUVABLE, site archivé INDISPONIBLE, site hors périmètre NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const archive = await mkSite("z.test", true);
    const inconnu = await appeler(ajouterAnnotation, ajout("inconnu"));
    if (inconnu.resultat && !inconnu.resultat.ok) expect(inconnu.resultat.code).toBe("INTROUVABLE");
    else throw new Error("échec attendu");
    const arch = await appeler(ajouterAnnotation, ajout(archive.id));
    if (arch.resultat && !arch.resultat.ok) expect(arch.resultat.code).toBe("INDISPONIBLE");
    else throw new Error("échec attendu");
    const hors = await appeler(ajouterAnnotation, ajout(archive.id), site.id);
    expect(hors.evaluation?.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
  });
});

describe("supprimer_annotation", () => {
  const sup = (siteId: string, annotationId: string) => ({ siteId, annotationId });

  it("exige la confirmation (résumé serveur, coût 0) et ne supprime RIEN avant", async () => {
    const site = await mkSite("a.test");
    const note = await mkNote(site.id, { label: "Nouvel article" });
    const r = await appeler(supprimerAnnotation, sup(site.id, note.id));
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: site.id });
    expect(r.evaluation?.resume).toBe("Supprimer l'annotation « Nouvel article » du 2026-12-01");
    expect(r.resultat).toBeNull();
    expect(await db.prisma.seoChartAnnotation.count()).toBe(1);
  });

  it("supprime après confirmation (entrées enregistrées) ; une seconde exécution donne INTROUVABLE", async () => {
    const site = await mkSite("a.test");
    const note = await mkNote(site.id);
    const r = await executerApresConfirmation(supprimerAnnotation, sup(site.id, note.id));
    expect(r.ok).toBe(true);
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
    const encore = await executerApresConfirmation(supprimerAnnotation, sup(site.id, note.id));
    expect(encore.ok).toBe(false);
    if (!encore.ok) expect(encore.code).toBe("INTROUVABLE");
  });

  it("le libellé du résumé est borné", async () => {
    const site = await mkSite("a.test");
    const note = await mkNote(site.id, { label: "L".repeat(80) });
    const r = await appeler(supprimerAnnotation, sup(site.id, note.id));
    expect(r.evaluation?.resume.length).toBeLessThanOrEqual(130);
  });

  it("annotation inconnue ou d'un AUTRE site : INTROUVABLE, rien de supprimé", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const noteAutre = await mkNote(autre.id);
    for (const id of ["inconnue", noteAutre.id]) {
      const r = await appeler(supprimerAnnotation, sup(site.id, id));
      expect(r.evaluation?.refus?.code).toBe("INTROUVABLE");
      const exec = await executerApresConfirmation(supprimerAnnotation, sup(site.id, id));
      if (!exec.ok) expect(exec.code).toBe("INTROUVABLE");
      else throw new Error("échec attendu");
    }
    expect(await db.prisma.seoChartAnnotation.count()).toBe(1);
  });

  it("une annotation « tous les sites », non manuelle ou automatique n'est pas supprimable : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const globale = await mkNote(null);
    const auto = await mkNote(site.id, { source: "autopilot" });
    for (const id of [globale.id, auto.id, "auto:deploy-1"]) {
      const r = await appeler(supprimerAnnotation, sup(site.id, id));
      expect(r.evaluation?.refus?.code).toBe("NON_AUTORISE");
      const exec = await executerApresConfirmation(supprimerAnnotation, sup(site.id, id));
      if (!exec.ok) expect(exec.code).toBe("NON_AUTORISE");
      else throw new Error("échec attendu");
    }
    expect(await db.prisma.seoChartAnnotation.count()).toBe(2);
  });

  it("site archivé : INDISPONIBLE à l'exécution ; site inconnu INTROUVABLE ; site hors périmètre NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const archive = await mkSite("z.test", true);
    const note = await mkNote(archive.id);
    const exec = await executerApresConfirmation(supprimerAnnotation, sup(archive.id, note.id));
    if (!exec.ok) expect(exec.code).toBe("INDISPONIBLE");
    else throw new Error("échec attendu");
    const inconnu = await executerApresConfirmation(supprimerAnnotation, sup("inconnu", note.id));
    if (!inconnu.ok) expect(inconnu.code).toBe("INTROUVABLE");
    else throw new Error("échec attendu");
    const hors = await appeler(supprimerAnnotation, sup(archive.id, note.id), site.id);
    expect(hors.evaluation?.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoChartAnnotation.count()).toBe(1);
  });

  it("site archivé : refus INDISPONIBLE dès la décision (avant la carte), rien de supprimé ; site inconnu INTROUVABLE", async () => {
    const archive = await mkSite("z.test", true);
    const note = await mkNote(archive.id);
    const r = await appeler(supprimerAnnotation, sup(archive.id, note.id), archive.id);
    expect(r.evaluation?.confirmer).toBe(false);
    expect(r.evaluation?.refus?.code).toBe("INDISPONIBLE");
    const inconnu = await appeler(supprimerAnnotation, sup("inconnu", note.id));
    expect(inconnu.evaluation?.refus?.code).toBe("INTROUVABLE");
    expect(await db.prisma.seoChartAnnotation.count()).toBe(1);
  });

  it("le libellé cité dans la carte : les guillemets français du libellé deviennent des guillemets droits", async () => {
    const site = await mkSite("a.test");
    const note = await mkNote(site.id, { label: "Lancement « beta » » ok" });
    const r = await appeler(supprimerAnnotation, sup(site.id, note.id));
    expect(r.evaluation?.resume).toBe('Supprimer l\'annotation « Lancement " beta " " ok » du 2026-12-01');
    expect(r.evaluation?.resume.match(/[«»]/g)).toHaveLength(2);
  });

  it("entrées invalides : identifiant vide", async () => {
    const site = await mkSite("a.test");
    expect((await appeler(supprimerAnnotation, sup(site.id, ""))).analyse.ok).toBe(false);
  });
});

describe("intégrité", () => {
  it("les 2 outils passent verifierIntegrite", () => {
    expect(OUTILS_ANNOTATIONS).toHaveLength(2);
    expect(verifierIntegrite(OUTILS_ANNOTATIONS)).toEqual([]);
  });
});
