import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ContexteOutil, OutilChat } from "../contrat";

/** Outils d'alertes contre une VRAIE base SQLite temporaire (services métier réels). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-12T12:00:00.000Z");

let dir: string;
let db: typeof import("@/lib/db");
let contrat: typeof import("../contrat");
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let outils: typeof import("./alertes");
let reglerAlertesSite: typeof outils.reglerAlertesSite;
let modifierRegleAlerte: typeof outils.modifierRegleAlerte;
let marquerAlerteTraitee: typeof outils.marquerAlerteTraitee;
let listerAlertesSeo: typeof outils.listerAlertesSeo;
let OUTILS_ALERTES: typeof outils.OUTILS_ALERTES;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-alertes-"));
  const url = toUrl(join(dir, "alertes.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  contrat = await import("../contrat");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  outils = await import("./alertes");
  ({ reglerAlertesSite, modifierRegleAlerte, marquerAlerteTraitee, listerAlertesSeo, OUTILS_ALERTES } = outils);
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.seoAlertRule.deleteMany();
  await db.prisma.seoSiteAlertSettings.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain: string, archive = false) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, archivedAt: archive ? NOW : null } });
const mkRegle = (siteId: string, extra: Record<string, unknown> = {}) =>
  db.prisma.seoAlertRule.create({ data: { siteId, name: "Chute mobile", target: "tag", tag: "prioritaire", condition: "drop", threshold: 5, ...extra } });
const mkAlerte = (siteId: string, cle: string, extra: Record<string, unknown> = {}) =>
  db.prisma.seoAlert.create({ data: { siteId, kind: "position_drop", dedupKey: `seo:${siteId}:${cle}`, subject: "mot clé", title: `Titre ${cle}`, ...extra } });

function contexte(siteId: string | null = null): ContexteOutil {
  return { prisma: db.prisma, maintenant: () => NOW, conversationId: "conv-1", acteur: "CHAT", siteId, plafondConfirmeUsd: null };
}

/** Chaîne du moteur : analyse -> politique -> exécution (sans confirmation si la politique le permet). */
async function appeler(outil: OutilChat, entrees: unknown, siteCtx: string | null = null) {
  const analyse = contrat.analyserArguments(outil, entrees);
  if (!analyse.ok) return { analyse, evaluation: null, resultat: null } as const;
  const evaluation = await contrat.evaluerConfirmation(outil, analyse.entrees, contexte(siteCtx));
  if (evaluation.refus || evaluation.confirmer) return { analyse, evaluation, resultat: null } as const;
  const resultat = await contrat.lancerOutil(outil, analyse.json, contexte(siteCtx));
  return { analyse, evaluation, resultat } as const;
}

const reglages = (siteId: string, extra: Record<string, unknown> = {}) => ({
  siteId,
  enabled: null,
  pageError: null,
  positionDrop: null,
  leaveTop10: null,
  newKeywords: null,
  trafficDrop: null,
  newBlockingIssue: null,
  competitorAhead: null,
  weeklyDigest: null,
  taskReminders: null,
  positionDropPlaces: null,
  trafficDropPct: null,
  trafficMinClicks: null,
  newKeywordMinImpressions: null,
  priorityTag: null,
  ...extra,
});

describe("regler_alertes_site", () => {
  it("modifie seulement les champs fournis, sans confirmation, et renvoie les réglages complets", async () => {
    const site = await mkSite("a.test");
    const r = await appeler(reglerAlertesSite, reglages(site.id, { positionDrop: false, positionDropPlaces: 8, priorityTag: " Vedette " }));
    expect(r.evaluation).toMatchObject({ confirmer: false, refus: null, coutEstimeUsd: 0 });
    expect(r.resultat?.ok).toBe(true);
    const ligne = await db.prisma.seoSiteAlertSettings.findUniqueOrThrow({ where: { siteId: site.id } });
    expect(ligne).toMatchObject({ positionDrop: false, positionDropPlaces: 8, priorityTag: "vedette", enabled: true, trafficDropPct: 30 });
    if (r.resultat?.ok) expect(r.resultat.texteModele).toContain("positionDropPlaces");
  });

  it("deuxième appel : fusion avec l'existant, les autres champs restent", async () => {
    const site = await mkSite("a.test");
    await appeler(reglerAlertesSite, reglages(site.id, { trafficDropPct: 50 }));
    await appeler(reglerAlertesSite, reglages(site.id, { enabled: false }));
    const ligne = await db.prisma.seoSiteAlertSettings.findUniqueOrThrow({ where: { siteId: site.id } });
    expect(ligne).toMatchObject({ enabled: false, trafficDropPct: 50 });
  });

  it("refuse aucun champ à modifier, bornes, champs absents et e-mail inconnu", async () => {
    const site = await mkSite("a.test");
    const aucun = await appeler(reglerAlertesSite, reglages(site.id));
    expect(aucun.resultat?.ok).toBe(false);
    if (aucun.resultat && !aucun.resultat.ok) expect(aucun.resultat.code).toBe("ENTREES_INVALIDES");
    expect(await db.prisma.seoSiteAlertSettings.count()).toBe(0);

    expect((await appeler(reglerAlertesSite, reglages(site.id, { positionDropPlaces: 0 }))).analyse.ok).toBe(false);
    expect((await appeler(reglerAlertesSite, reglages(site.id, { trafficDropPct: 101 }))).analyse.ok).toBe(false);
    expect((await appeler(reglerAlertesSite, reglages(site.id, { priorityTag: "x".repeat(41) }))).analyse.ok).toBe(false);
    expect((await appeler(reglerAlertesSite, reglages(site.id, { emailEnabled: true, enabled: false }))).analyse.ok).toBe(true); // clé inconnue ignorée par zod (objet non strict)
    const { siteId, ...sansChamps } = reglages(site.id);
    void siteId;
    expect((await appeler(reglerAlertesSite, sansChamps)).analyse.ok).toBe(false);
    // Jamais d'e-mail : la ligne créée ne l'a pas touché.
    const ligne = await db.prisma.seoSiteAlertSettings.findUniqueOrThrow({ where: { siteId: site.id } });
    expect(ligne.emailEnabled).toBe(false);
  });

  it("étiquette vide : refus du service en ENTREES_INVALIDES", async () => {
    const site = await mkSite("a.test");
    const r = await appeler(reglerAlertesSite, reglages(site.id, { priorityTag: "   " }));
    expect(r.resultat?.ok).toBe(false);
    if (r.resultat && !r.resultat.ok) expect(r.resultat.code).toBe("ENTREES_INVALIDES");
  });

  it("site inconnu : INTROUVABLE ; site hors périmètre de la conversation : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const inconnu = await appeler(reglerAlertesSite, reglages("inconnu", { enabled: false }));
    if (inconnu.resultat && !inconnu.resultat.ok) expect(inconnu.resultat.code).toBe("INTROUVABLE");
    else throw new Error("échec attendu");
    const hors = await appeler(reglerAlertesSite, reglages(autre.id, { enabled: false }), site.id);
    expect(hors.evaluation?.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoSiteAlertSettings.count()).toBe(0);
  });

  it("site archivé : même comportement que la route (réglage permis)", async () => {
    const site = await mkSite("a.test", true);
    const r = await appeler(reglerAlertesSite, reglages(site.id, { enabled: false }));
    expect(r.resultat?.ok).toBe(true);
  });
});

describe("modifier_regle_alerte", () => {
  const entrees = (siteId: string, regleId: string, extra: Record<string, unknown> = {}) => ({ siteId, regleId, enabled: null, threshold: null, nom: null, ...extra });

  it("coupe, change le seuil et le nom, sans confirmation", async () => {
    const site = await mkSite("a.test");
    const regle = await mkRegle(site.id);
    const r = await appeler(modifierRegleAlerte, entrees(site.id, regle.id, { enabled: false, threshold: 12, nom: "Nouveau nom" }));
    expect(r.evaluation).toMatchObject({ confirmer: false, refus: null });
    expect(r.resultat?.ok).toBe(true);
    expect(await db.prisma.seoAlertRule.findUniqueOrThrow({ where: { id: regle.id } })).toMatchObject({ enabled: false, threshold: 12, name: "Nouveau nom" });
  });

  it("réactiver seulement : le reste est inchangé (idempotent)", async () => {
    const site = await mkSite("a.test");
    const regle = await mkRegle(site.id, { enabled: false });
    await appeler(modifierRegleAlerte, entrees(site.id, regle.id, { enabled: true }));
    await appeler(modifierRegleAlerte, entrees(site.id, regle.id, { enabled: true }));
    expect(await db.prisma.seoAlertRule.findUniqueOrThrow({ where: { id: regle.id } })).toMatchObject({ enabled: true, threshold: 5, name: "Chute mobile" });
  });

  it("refuse aucun champ, seuil et nom hors bornes", async () => {
    const site = await mkSite("a.test");
    const regle = await mkRegle(site.id);
    const aucun = await appeler(modifierRegleAlerte, entrees(site.id, regle.id));
    if (aucun.resultat && !aucun.resultat.ok) expect(aucun.resultat.code).toBe("ENTREES_INVALIDES");
    else throw new Error("échec attendu");
    expect((await appeler(modifierRegleAlerte, entrees(site.id, regle.id, { threshold: 0 }))).analyse.ok).toBe(false);
    expect((await appeler(modifierRegleAlerte, entrees(site.id, regle.id, { threshold: 101 }))).analyse.ok).toBe(false);
    expect((await appeler(modifierRegleAlerte, entrees(site.id, regle.id, { nom: "x".repeat(81) }))).analyse.ok).toBe(false);
    expect((await appeler(modifierRegleAlerte, entrees(site.id, regle.id, { nom: "" }))).analyse.ok).toBe(false);
  });

  it("règle inconnue ou d'un AUTRE site : INTROUVABLE, rien de modifié", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const regleAutre = await mkRegle(autre.id);
    for (const id of ["inconnue", regleAutre.id]) {
      const r = await appeler(modifierRegleAlerte, entrees(site.id, id, { enabled: false }));
      if (r.resultat && !r.resultat.ok) expect(r.resultat.code).toBe("INTROUVABLE");
      else throw new Error("échec attendu");
    }
    expect((await db.prisma.seoAlertRule.findUniqueOrThrow({ where: { id: regleAutre.id } })).enabled).toBe(true);
  });

  it("site hors périmètre de la conversation : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const regle = await mkRegle(autre.id);
    const r = await appeler(modifierRegleAlerte, entrees(autre.id, regle.id, { enabled: false }), site.id);
    expect(r.evaluation?.refus?.code).toBe("NON_AUTORISE");
    expect((await db.prisma.seoAlertRule.findUniqueOrThrow({ where: { id: regle.id } })).enabled).toBe(true);
  });
});

describe("marquer_alerte_traitee", () => {
  const entrees = (siteId: string, alerteId: string, statut: string) => ({ siteId, alerteId, statut });

  it("résout puis rouvre l'alerte, sans confirmation", async () => {
    const site = await mkSite("a.test");
    const alerte = await mkAlerte(site.id, "a");
    const r = await appeler(marquerAlerteTraitee, entrees(site.id, alerte.id, "RESOLVED"));
    expect(r.evaluation).toMatchObject({ confirmer: false, refus: null });
    expect(r.resultat?.ok).toBe(true);
    const resolue = await db.prisma.seoAlert.findUniqueOrThrow({ where: { id: alerte.id } });
    expect(resolue.status).toBe("RESOLVED");
    expect(resolue.resolvedAt).not.toBeNull();
    await appeler(marquerAlerteTraitee, entrees(site.id, alerte.id, "OPEN"));
    const rouverte = await db.prisma.seoAlert.findUniqueOrThrow({ where: { id: alerte.id } });
    expect(rouverte).toMatchObject({ status: "OPEN", resolvedAt: null });
  });

  it("idempotent : deux fois le même statut reste réussi", async () => {
    const site = await mkSite("a.test");
    const alerte = await mkAlerte(site.id, "a");
    expect((await appeler(marquerAlerteTraitee, entrees(site.id, alerte.id, "SEEN"))).resultat?.ok).toBe(true);
    expect((await appeler(marquerAlerteTraitee, entrees(site.id, alerte.id, "SEEN"))).resultat?.ok).toBe(true);
    expect((await db.prisma.seoAlert.findUniqueOrThrow({ where: { id: alerte.id } })).status).toBe("SEEN");
  });

  it("statut hors énumération refusé ; alerte inconnue ou d'un autre site INTROUVABLE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const alerte = await mkAlerte(site.id, "a");
    const alerteAutre = await mkAlerte(autre.id, "b");
    expect((await appeler(marquerAlerteTraitee, entrees(site.id, alerte.id, "FERMEE"))).analyse.ok).toBe(false);
    for (const id of ["inconnue", alerteAutre.id]) {
      const r = await appeler(marquerAlerteTraitee, entrees(site.id, id, "RESOLVED"));
      if (r.resultat && !r.resultat.ok) expect(r.resultat.code).toBe("INTROUVABLE");
      else throw new Error("échec attendu");
    }
    expect((await db.prisma.seoAlert.findUniqueOrThrow({ where: { id: alerteAutre.id } })).status).toBe("OPEN");
  });

  it("site hors périmètre de la conversation : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const alerte = await mkAlerte(autre.id, "b");
    const r = await appeler(marquerAlerteTraitee, entrees(autre.id, alerte.id, "RESOLVED"), site.id);
    expect(r.evaluation?.refus?.code).toBe("NON_AUTORISE");
    expect((await db.prisma.seoAlert.findUniqueOrThrow({ where: { id: alerte.id } })).status).toBe("OPEN");
  });
});

describe("lister_alertes_seo", () => {
  const entrees = (siteId: string, quoi: string, extra: Record<string, unknown> = {}) => ({ siteId, quoi, statut: null, gravite: null, limite: null, ...extra });

  it("liste les alertes avec filtres et limite, ouvertes d'abord ; lecture sans confirmation", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    await mkAlerte(site.id, "1", { status: "RESOLVED", severity: "info" });
    await mkAlerte(site.id, "2", { status: "OPEN", severity: "critical" });
    await mkAlerte(site.id, "3", { status: "OPEN", severity: "info" });
    await mkAlerte(autre.id, "4");
    const toutes = await appeler(listerAlertesSeo, entrees(site.id, "alertes"));
    expect(toutes.evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0 });
    expect(toutes.resultat?.ok && toutes.resultat.resume).toContain("3 alertes sur 3");
    const ouvertes = await appeler(listerAlertesSeo, entrees(site.id, "alertes", { statut: "OPEN", gravite: "critical" }));
    expect(ouvertes.resultat?.ok && ouvertes.resultat.resume).toContain("1 alerte sur 1");
    const limitee = await appeler(listerAlertesSeo, entrees(site.id, "alertes", { limite: 2 }));
    expect(limitee.resultat?.ok && limitee.resultat.resume).toContain("2 alertes sur 3");
    expect((await appeler(listerAlertesSeo, entrees(site.id, "alertes", { limite: 51 }))).analyse.ok).toBe(false);
    expect((await appeler(listerAlertesSeo, entrees(site.id, "alertes", { limite: 0 }))).analyse.ok).toBe(false);
  });

  it("lit les règles et les réglages (valeurs par défaut sans ligne, sans en créer)", async () => {
    const site = await mkSite("a.test");
    await mkRegle(site.id);
    const regles = await appeler(listerAlertesSeo, entrees(site.id, "regles"));
    expect(regles.resultat?.ok && regles.resultat.texteModele).toContain("Chute mobile");
    const regl = await appeler(listerAlertesSeo, entrees(site.id, "reglages"));
    expect(regl.resultat?.ok && regl.resultat.texteModele).toContain("positionDropPlaces");
    expect(await db.prisma.seoSiteAlertSettings.count()).toBe(0);
  });

  it("énumération, site inconnu et site hors périmètre", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    expect((await appeler(listerAlertesSeo, entrees(site.id, "tout"))).analyse.ok).toBe(false);
    expect((await appeler(listerAlertesSeo, entrees(site.id, "alertes", { statut: "X" }))).analyse.ok).toBe(false);
    for (const quoi of ["alertes", "regles", "reglages"]) {
      const r = await appeler(listerAlertesSeo, entrees("inconnu", quoi));
      if (r.resultat && !r.resultat.ok) expect(r.resultat.code).toBe("INTROUVABLE");
      else throw new Error("échec attendu");
    }
    expect((await appeler(listerAlertesSeo, entrees(autre.id, "alertes"), site.id)).evaluation?.refus?.code).toBe("NON_AUTORISE");
  });
});

describe("intégrité", () => {
  it("les 4 outils passent verifierIntegrite", () => {
    expect(OUTILS_ALERTES).toHaveLength(4);
    expect(verifierIntegrite(OUTILS_ALERTES)).toEqual([]);
  });
});
