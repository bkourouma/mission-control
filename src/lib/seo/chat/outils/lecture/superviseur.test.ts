import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stageTotals } from "@/components/seo/superviseur/logic";
import { ETAPES_RECOMMANDATION } from "./communs";
import { PEREMPTION_EXECUTION_MS, fenetreTemps, lireCentrePilotage, lireExecutionsCentre, lirePassagesSuperviseur, lireRecommandation, lireRecommandations } from "./superviseur";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, jourIlYa, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}

let base: BaseTest;
let alpha: string;
let beta: string;
let vide: string;
let recProposee: string;
let recBeta: string;
const SECRET = "ghp_ABCDEF1234567890ABCDEF1234567890ABCD";

async function reco(siteId: string, n: number, extra: Record<string, unknown> = {}) {
  return base.prisma.seoRecommendation.create({
    data: { siteId, source: "AUDIT", fingerprint: `fp-${siteId}-${n}`, title: `Reco ${n}`, ...extra },
    select: { id: true },
  });
}

beforeAll(async () => {
  base = await creerBaseTest("superviseur");
  const p = base.prisma;
  alpha = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
  vide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;

  recProposee = (await reco(alpha, 1, { priority: "LOW", updatedAt: ilYaJours(1) })).id;
  await reco(alpha, 2, { priority: "HIGH", kind: "WORDPRESS_DRAFT", source: "CHAT" });
  await reco(alpha, 3, { status: "FAILED", priority: "MEDIUM", lastError: `échec avec ${SECRET}` });
  await reco(alpha, 4, { status: "DONE" });
  await reco(alpha, 5, { status: "DISMISSED", dismissReason: "pas utile" });
  recBeta = (await reco(beta, 1, { status: "PR_OPEN", prNumber: 12, prUrl: "https://github.test/pr/12", prState: "OPEN", ciState: "SUCCESS" })).id;

  await p.seoActionRun.create({ data: { recommendationId: recBeta, kind: "CODE", status: "SUCCEEDED", startedAt: ilYaJours(1), finishedAt: new Date(ilYaJours(1).getTime() + 90_000), costUsd: 0.5, log: "début\nfin: PR ouverte" } });
  await p.autopilotEvent.create({ data: { siteId: beta, recommendationId: recBeta, type: "AUTO_APPROVED", message: "Approuvée seule", costUsd: 0.02, createdAt: ilYaJours(1) } });
  await p.autopilotRecState.create({ data: { recommendationId: recBeta, approvedBy: "AUTOPILOT", attentionReason: "CI_FAILING", attentionAt: ilYaJours(1) } });

  // Centre : journal et règles.
  await p.seoCentreExecution.createMany({
    data: [
      { siteId: alpha, actionId: "AUDIT_TECHNIQUE", trigger: "AUTO", status: "OK", costUsd: 0, startedAt: ilYaJours(2), finishedAt: ilYaJours(2), message: "Audit terminé" },
      { siteId: alpha, actionId: "AUDIT_TECHNIQUE", trigger: "AUTO", status: "ECHEC", startedAt: ilYaJours(1), finishedAt: ilYaJours(1), message: `Erreur ${SECRET}`, attempt: 2 },
      { siteId: alpha, actionId: "POSITIONS_RELEVE", trigger: "MANUEL", status: "OK", costUsd: 0.31, startedAt: ilYaJours(3), finishedAt: ilYaJours(3) },
      { siteId: beta, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", status: "OK", costUsd: 0, startedAt: ilYaJours(40), finishedAt: ilYaJours(40) },
    ],
  });
  await p.seoCentreRegle.createMany({
    data: [
      { siteId: "*", actionId: "POSITIONS_RELEVE", active: true, intervalHours: 168, maxCostUsd: null },
      { siteId: alpha, actionId: "AUDIT_TECHNIQUE", active: false, intervalHours: 24, consecutiveFailures: 2 },
    ],
  });
  // Passages.
  await p.seoSupervisorPass.createMany({
    data: [
      { startedAt: new Date("2026-12-11T10:00:00.000Z"), finishedAt: new Date("2026-12-11T10:00:30.000Z"), sitesChecked: 3, newRecommendations: 4, updatedRecommendations: 1, trigger: "AUTO" },
      { startedAt: new Date("2026-12-11T11:00:00.000Z"), finishedAt: new Date("2026-12-11T11:00:10.000Z"), sitesChecked: 3, errors: `collecteur HS ${SECRET}\nautre`, trigger: "AUTO" },
      { startedAt: new Date("2026-12-06T11:00:00.000Z"), finishedAt: new Date("2026-12-06T11:00:10.000Z"), sitesChecked: 1, trigger: "MANUAL" },
    ],
  });
}, 120_000);
afterAll(async () => {
  await base?.fermer();
});

describe("fenetreTemps", () => {
  it("glissante ou jour précis, et refuse une date impossible", () => {
    const g = fenetreTemps(MAINTENANT, null, null, 7, 30);
    expect(g?.du.toISOString()).toBe("2026-12-05T12:00:00.000Z");
    const j = fenetreTemps(MAINTENANT, null, "2026-12-11", 7, 30);
    expect(j?.du.toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(j?.au.toISOString()).toBe("2026-12-12T00:00:00.000Z");
    expect(fenetreTemps(MAINTENANT, null, "2026-02-31", 7, 30)).toBeNull();
    expect(fenetreTemps(MAINTENANT, 999, null, 7, 30)?.du.toISOString()).toBe("2026-11-12T12:00:00.000Z");
  });
});

describe("lire_recommandations", () => {
  const entrees = { siteId: null, statut: null, etape: null, genre: null, source: null, jours: null, limite: null };

  it("liste les recommandations ouvertes par défaut, priorité haute d'abord", async () => {
    // priorité : HIGH (alpha 2), MEDIUM (beta PR_OPEN), LOW (alpha 1)
    const d = await donneesDe<{ comptes: { parStatut: Record<string, number>; parGenre: Record<string, number>; parSite: Array<{ siteId: string; total: number }> }; recommandations: Liste<{ id: string; priorite: string; statut: string; coutReelUsd: number; attenteAutopilote: string | null; pr: { numero: number } | null }>; aExaminer: number }>(
      lireRecommandations,
      entrees,
      base.contexte(),
    );
    expect(d.recommandations.total).toBe(3); // 2 à décider + 1 PR ouverte (en cours) ; FAILED, DONE et DISMISSED ne sont pas ouvertes
    expect(d.recommandations.elements.map((r) => r.priorite)).toEqual(["HIGH", "MEDIUM", "LOW"]);
    expect(d.comptes.parStatut).toMatchObject({ PROPOSED: 2, FAILED: 1, DONE: 1, DISMISSED: 1, PR_OPEN: 1 });
    expect(d.comptes.parGenre).toMatchObject({ CODE: 2, WORDPRESS_DRAFT: 1 });
    expect(d.comptes.parSite.find((s) => s.siteId === beta)?.total).toBe(1);
    expect(d.aExaminer).toBe(2);
    const pr = d.recommandations.elements.find((r) => r.id === recBeta);
    expect(pr).toMatchObject({ coutReelUsd: 0.5, attenteAutopilote: "CI_FAILING", pr: { numero: 12 } });
  });

  it("filtre par statut, genre, source, période et site", async () => {
    const adecider = await donneesDe<{ recommandations: Liste<{ id: string }> }>(lireRecommandations, { ...entrees, statut: "A_DECIDER" }, base.contexte());
    expect(adecider.recommandations.total).toBe(2);
    const toutes = await donneesDe<{ recommandations: Liste<{ id: string }> }>(lireRecommandations, { ...entrees, statut: "TOUTES" }, base.contexte());
    expect(toutes.recommandations.total).toBe(6);
    const chat = await donneesDe<{ recommandations: Liste<{ source: string }> }>(lireRecommandations, { ...entrees, source: "CHAT" }, base.contexte());
    expect(chat.recommandations.elements.map((r) => r.source)).toEqual(["CHAT"]);
    const wp = await donneesDe<{ recommandations: Liste<{ genre: string }> }>(lireRecommandations, { ...entrees, genre: "WORDPRESS_DRAFT" }, base.contexte());
    expect(wp.recommandations.total).toBe(1);
    const echec = await donneesDe<{ recommandations: Liste<{ id: string }> }>(lireRecommandations, { ...entrees, statut: "FAILED", siteId: alpha }, base.contexte());
    expect(echec.recommandations.total).toBe(1);
    const recentes = await donneesDe<{ recommandations: Liste<{ id: string }> }>(lireRecommandations, { ...entrees, statut: "TOUTES", jours: 1 }, base.contexte());
    expect(recentes.recommandations.elements.some((r) => r.id === recProposee)).toBe(true);
  });

  it("borne la liste et garde le total réel", async () => {
    const d = await donneesDe<{ recommandations: Liste<{ id: string }> }>(lireRecommandations, { ...entrees, statut: "TOUTES", limite: 2 }, base.contexte());
    expect(d.recommandations).toMatchObject({ total: 6, affiches: 2, tronque: true });
  });

  it("vide pour un site sans recommandation, INTROUVABLE pour un site inconnu", async () => {
    const d = await donneesDe<{ recommandations: Liste<unknown> }>(lireRecommandations, { ...entrees, siteId: vide }, base.contexte());
    expect(d.recommandations).toMatchObject({ total: 0, elements: [] });
    expect((await echecDe(lireRecommandations, { ...entrees, siteId: "inconnu" }, base.contexte())).code).toBe("INTROUVABLE");
  });

  it("respecte le site de la conversation et masque le secret", async () => {
    const d = await donneesDe<{ recommandations: Liste<{ siteId: string }> }>(lireRecommandations, { ...entrees, statut: "TOUTES" }, base.contexte({ siteId: beta }));
    expect(d.recommandations.total).toBe(1);
    expect(d.recommandations.elements.every((r) => r.siteId === beta)).toBe(true);
    const l = await lancerComplet(lireRecommandations, { ...entrees, statut: "TOUTES" }, base.contexte());
    expect(JSON.stringify(l)).not.toContain(SECRET);
  });
});

describe("lire_recommandation", () => {
  it("renvoie le détail et le journal", async () => {
    const d = await donneesDe<{ statut: string; site: { nom: string }; pr: { numero: number }; autopilote: { attente: { motif: string } }; journal: { executions: Liste<{ coutUsd: number; derniereLigne: string; dureeSecondes: number }>; coutExecutionsUsd: number; evenementsAutopilote: Liste<{ type: string }> } }>(
      lireRecommandation,
      { id: recBeta },
      base.contexte(),
    );
    expect(d).toMatchObject({ statut: "PR_OPEN", site: { nom: "Beta" }, pr: { numero: 12 } });
    expect(d.autopilote.attente.motif).toBe("CI_FAILING");
    expect(d.journal.executions.elements[0]).toMatchObject({ coutUsd: 0.5, derniereLigne: "fin: PR ouverte", dureeSecondes: 90 });
    expect(d.journal.evenementsAutopilote.elements[0].type).toBe("AUTO_APPROVED");
  });

  it("INTROUVABLE pour un id inconnu et pour un autre site que celui de la conversation", async () => {
    expect((await echecDe(lireRecommandation, { id: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
    expect((await echecDe(lireRecommandation, { id: recBeta }, base.contexte({ siteId: alpha }))).code).toBe("INTROUVABLE");
    const ok = await appeler(lireRecommandation, { id: recBeta }, base.contexte({ siteId: beta }));
    expect(ok.ok).toBe(true);
  });

  it("dit qui a fusionné et quand (fusion à la main sur GitHub, puis autopilote, puis non fusionnée)", async () => {
    const quand = new Date("2026-12-10T09:00:00.000Z");
    const manuelle = (await reco(alpha, 70, { status: "MERGED", prNumber: 70, prState: "MERGED" })).id;
    await base.prisma.autopilotRecState.create({ data: { recommendationId: manuelle, mergedBy: "USER", mergedAt: quand, mergedByLogin: "octocat", mergeCommitSha: "abc123" } });
    const d = await donneesDe<{ autopilote: { fusion: Record<string, unknown> } }>(lireRecommandation, { id: manuelle }, base.contexte());
    expect(d.autopilote.fusion).toMatchObject({ par: "USER", le: quand.toISOString(), origine: "GITHUB", login: "octocat", commit: "abc123" });
    expect(d.autopilote.fusion.libelle).toContain("octocat");

    const auto = (await reco(alpha, 71, { status: "MERGED", prNumber: 71, prState: "MERGED" })).id;
    await base.prisma.autopilotRecState.create({ data: { recommendationId: auto, mergedBy: "AUTOPILOT", mergedAt: quand, mergeCommitSha: "def456" } });
    const a = await donneesDe<{ autopilote: { fusion: Record<string, unknown> } }>(lireRecommandation, { id: auto }, base.contexte());
    expect(a.autopilote.fusion).toMatchObject({ par: "AUTOPILOT", origine: "AUTOPILOTE", login: null });

    const d2 = await donneesDe<{ autopilote: { fusion: Record<string, unknown> } }>(lireRecommandation, { id: recBeta }, base.contexte());
    expect(d2.autopilote.fusion).toMatchObject({ par: null, le: null, origine: null, libelle: null, login: null, commit: null });
  });

  it("n'expose pas un secret de la dernière erreur", async () => {
    const failed = await base.prisma.seoRecommendation.findFirstOrThrow({ where: { siteId: alpha, status: "FAILED" }, select: { id: true } });
    const l = await lancerComplet(lireRecommandation, { id: failed.id }, base.contexte());
    expect(l.texteModele).not.toContain(SECRET);
  });
});

describe("lire_centre_pilotage", () => {
  it("détaille les 11 actions d'un site avec dernière exécution et règle effective", async () => {
    const d = await donneesDe<{ actions: Array<{ action: string; statut: string; coutUsd: number | null; tentative: number | null; regle: { origine: string; etat: string; echecsConsecutifs?: number } }> }>(
      lireCentrePilotage,
      { siteId: alpha },
      base.contexte(),
    );
    expect(d.actions).toHaveLength(11);
    const audit = d.actions.find((a) => a.action === "AUDIT_TECHNIQUE");
    expect(audit).toMatchObject({ statut: "ECHEC", tentative: 2, regle: { origine: "SITE", etat: "INACTIVE", echecsConsecutifs: 2 } });
    expect(d.actions.find((a) => a.action === "POSITIONS_RELEVE")).toMatchObject({ statut: "OK", coutUsd: 0.31, regle: { origine: "GLOBALE", etat: "BLOQUEE_SANS_PLAFOND" } });
    expect(d.actions.find((a) => a.action === "VITESSE_PAGESPEED")).toMatchObject({ statut: "JAMAIS", regle: { origine: "DEFAUT", etat: "ACTIVE" } });
    expect(d.actions.find((a) => a.action === "PASSAGE_SUPERVISEUR")?.regle.etat).toBe("NON_AUTOMATISABLE");
    const l = await lancerComplet(lireCentrePilotage, { siteId: alpha }, base.contexte());
    expect(l.texteModele).not.toContain(SECRET);
  });

  it("agrège par action sans site, et respecte le site de la conversation", async () => {
    const d = await donneesDe<{ sites: number; actions: Array<{ action: string; sitesParStatut: Record<string, number>; sitesEnEchec: Array<{ siteId: string }> }>; regles: Liste<{ action: string }> }>(
      lireCentrePilotage,
      { siteId: null },
      base.contexte(),
    );
    expect(d.sites).toBe(3);
    const audit = d.actions.find((a) => a.action === "AUDIT_TECHNIQUE");
    expect(audit?.sitesParStatut).toMatchObject({ ECHEC: 1, OK: 1, JAMAIS: 1 });
    expect(audit?.sitesEnEchec[0].siteId).toBe(alpha);
    expect(d.regles.total).toBe(2);
    const un = await donneesDe<{ site: { id: string } }>(lireCentrePilotage, { siteId: null }, base.contexte({ siteId: beta }));
    expect(un.site.id).toBe(beta);
  });

  it("INTROUVABLE pour un site inconnu", async () => {
    expect((await echecDe(lireCentrePilotage, { siteId: "inconnu" }, base.contexte())).code).toBe("INTROUVABLE");
  });
});

describe("lire_executions_centre", () => {
  const entrees = { siteId: null, action: null, statut: null, declencheur: null, jours: null, limite: null };

  it("totalise coût et statuts sur 7 jours par défaut", async () => {
    const d = await donneesDe<{ coutTotalUsd: number; parStatut: Record<string, number>; parAction: Array<{ action: string; executions: number }>; executions: Liste<{ statut: string; message: string | null }> }>(
      lireExecutionsCentre,
      entrees,
      base.contexte(),
    );
    expect(d.executions.total).toBe(3); // l'exécution de beta d'il y a 40 jours est hors période
    expect(d.coutTotalUsd).toBeCloseTo(0.31, 5);
    expect(d.parStatut).toMatchObject({ OK: 2, ECHEC: 1 });
    expect(d.executions.elements[0].statut).toBe("ECHEC");
    const l = await lancerComplet(lireExecutionsCentre, entrees, base.contexte());
    expect(l.texteModele).not.toContain(SECRET);
  });

  it("filtre par action, statut, période et borne la liste", async () => {
    const echecs = await donneesDe<{ executions: Liste<{ action: string }> }>(lireExecutionsCentre, { ...entrees, statut: "ECHEC" }, base.contexte());
    expect(echecs.executions.elements.map((x) => x.action)).toEqual(["AUDIT_TECHNIQUE"]);
    const longue = await donneesDe<{ executions: Liste<unknown> }>(lireExecutionsCentre, { ...entrees, jours: 90 }, base.contexte());
    expect(longue.executions.total).toBe(4);
    const bornee = await donneesDe<{ executions: Liste<unknown> }>(lireExecutionsCentre, { ...entrees, jours: 90, limite: 1 }, base.contexte());
    expect(bornee.executions).toMatchObject({ total: 4, affiches: 1, tronque: true });
    const vide0 = await donneesDe<{ executions: Liste<unknown> }>(lireExecutionsCentre, { ...entrees, action: "AGENT_SEO" }, base.contexte());
    expect(vide0.executions.total).toBe(0);
  });

  it("respecte le site de la conversation et rejette un site inconnu", async () => {
    const d = await donneesDe<{ executions: Liste<{ siteId: string }> }>(lireExecutionsCentre, { ...entrees, jours: 90 }, base.contexte({ siteId: beta }));
    expect(d.executions.elements.map((x) => x.siteId)).toEqual([beta]);
    expect((await echecDe(lireExecutionsCentre, { ...entrees, siteId: "inconnu" }, base.contexte())).code).toBe("INTROUVABLE");
  });

  it("reste sous la limite de taille avec un journal volumineux", async () => {
    await base.prisma.seoCentreExecution.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({ siteId: beta, actionId: "VISIBILITE_IA", trigger: "AUTO", status: "ECHEC", message: "x".repeat(500), startedAt: ilYaJours(0.5 + i / 1000) })),
    });
    const l = await lancerComplet(lireExecutionsCentre, { ...entrees, limite: 20 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
    expect(l.texteModele).not.toContain("[résultat tronqué]");
    expect(l.texteModele).toContain("DONNÉES NON FIABLES");
  });
});

describe("volume du centre de pilotage", () => {
  it("la vue agrégée de nombreux sites en échec reste sous la limite de taille", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await base.prisma.site.create({ data: { name: `Site volumineux numéro ${i}`, domain: `vol${i}.test`, scopeValue: `vol${i}.test` } })).id);
    const actions = ["PASSAGE_SUPERVISEUR", "AUDIT_TECHNIQUE", "VITESSE_PAGESPEED", "SEARCH_CONSOLE_SYNC", "IDEES_ACTUALISER", "ORIGINALITE_PAGES", "POSITIONS_RELEVE", "VISIBILITE_IA", "BACKLINKS_RELEVE", "RAPPORTS_PRODUIRE", "AGENT_SEO"];
    await base.prisma.seoCentreExecution.createMany({
      data: ids.flatMap((siteId) => actions.map((actionId) => ({ siteId, actionId, trigger: "AUTO", status: "ECHEC", message: "y".repeat(300), startedAt: ilYaJours(0.1) }))),
    });
    await base.prisma.seoCentreRegle.createMany({ data: ids.slice(0, 25).map((siteId) => ({ siteId, actionId: "AUDIT_TECHNIQUE", active: true, intervalHours: 24 })) });
    const l = await lancerComplet(lireCentrePilotage, { siteId: null }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
    expect(l.texteModele).not.toContain("[résultat tronqué]");
    expect(l.texteModele).not.toContain("[résultat tronqué]");
  });
});

describe("volume des recommandations", () => {
  it("reste sous la limite de taille avec des titres longs", async () => {
    await base.prisma.seoRecommendation.createMany({
      data: Array.from({ length: 60 }, (_, i) => ({ siteId: vide, source: "AUDIT", fingerprint: `vol-${i}`, title: "T".repeat(400), prUrl: "https://github.test/" + "u".repeat(100) })),
    });
    const l = await lancerComplet(lireRecommandations, { siteId: null, statut: null, etape: null, genre: null, source: null, jours: null, limite: 20 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
    expect(l.texteModele).not.toContain("[résultat tronqué]");
    const d = await donneesDe<{ recommandations: Liste<unknown> }>(lireRecommandations, { siteId: vide, statut: null, etape: null, genre: null, source: null, jours: null, limite: 20 }, base.contexte());
    expect(d.recommandations).toMatchObject({ total: 60, affiches: 20, tronque: true });
  });
});

describe("lire_passages_superviseur", () => {
  const entrees = { siteId: null, jour: null, jours: null, limite: null };

  it("reste sous la limite de taille avec de nombreux passages et exécutions", async () => {
    const r = await base.prisma.seoRecommendation.create({ data: { siteId: beta, source: "AUDIT", fingerprint: "vol-passages", title: "T".repeat(400) }, select: { id: true } });
    await base.prisma.seoSupervisorPass.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({ startedAt: new Date(Date.UTC(2026, 11, 10, 0, i)), finishedAt: new Date(Date.UTC(2026, 11, 10, 0, i, 20)), sitesChecked: 3, errors: "e".repeat(900), trigger: "AUTO" })),
    });
    await base.prisma.seoActionRun.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({ recommendationId: r.id, kind: "CODE", status: "FAILED", startedAt: new Date(Date.UTC(2026, 11, 10, 1, i)), finishedAt: new Date(Date.UTC(2026, 11, 10, 1, i, 30)), costUsd: 0.1234567, log: "l" })),
    });
    try {
      const l = await lancerComplet(lirePassagesSuperviseur, { ...entrees, limite: 15 }, base.contexte());
      expect(l.texteModele.length).toBeLessThan(12_000);
      expect(l.texteModele).not.toContain("[résultat tronqué]");
    } finally {
      // Nettoyage : les tests suivants comptent les passages et exécutions de la base.
      await base.prisma.seoActionRun.deleteMany({ where: { recommendationId: r.id } });
      await base.prisma.seoSupervisorPass.deleteMany({ where: { errors: { startsWith: "eeee" } } });
    }
  });

  it("résume la veille : passages, issue, exécutions, décisions et coût", async () => {
    const hier = jourIlYa(1);
    const d = await donneesDe<{
      coutTotalUsd: number;
      passages: Liste<{ issue: string; dureeSecondes: number; erreur: string | null }>;
      executionsDeRecommandations: { total: number; coutUsd: number; parStatut: Record<string, number> };
      decisionsAutopilote: { evenements: number; parType: Record<string, number>; coutUsd: number };
    }>(lirePassagesSuperviseur, { ...entrees, jour: hier }, base.contexte());
    expect(d.passages.total).toBe(2);
    expect(d.passages.elements.map((p) => p.issue).sort()).toEqual(["AVEC_ERREURS", "TERMINE"]);
    expect(d.passages.elements.find((p) => p.issue === "TERMINE")?.dureeSecondes).toBe(30);
    expect(d.executionsDeRecommandations).toMatchObject({ total: 1, coutUsd: 0.5, parStatut: { SUCCEEDED: 1 } });
    expect(d.decisionsAutopilote).toMatchObject({ evenements: 1, parType: { AUTO_APPROVED: 1 } });
    expect(d.coutTotalUsd).toBeCloseTo(0.52, 5);
    const l = await lancerComplet(lirePassagesSuperviseur, { ...entrees, jour: hier }, base.contexte());
    expect(l.texteModele).not.toContain(SECRET);
  });

  it("période glissante, vide hors données, limite et jour invalide", async () => {
    const sept = await donneesDe<{ passages: Liste<unknown> }>(lirePassagesSuperviseur, entrees, base.contexte());
    expect(sept.passages.total).toBe(3);
    const un = await donneesDe<{ passages: Liste<unknown> }>(lirePassagesSuperviseur, { ...entrees, limite: 1 }, base.contexte());
    expect(un.passages).toMatchObject({ total: 3, affiches: 1, tronque: true });
    const rien = await donneesDe<{ passages: Liste<unknown>; coutTotalUsd: number }>(lirePassagesSuperviseur, { ...entrees, jour: "2026-01-01" }, base.contexte());
    expect(rien).toMatchObject({ coutTotalUsd: 0, passages: { total: 0 } });
    expect((await echecDe(lirePassagesSuperviseur, { ...entrees, jour: "2026-13-45" }, base.contexte())).code).toBe("ENTREES_INVALIDES");
  });

  it("filtre les exécutions et décisions par site (conversation rattachée)", async () => {
    const d = await donneesDe<{ executionsDeRecommandations: { total: number }; passages: Liste<unknown> }>(lirePassagesSuperviseur, entrees, base.contexte({ siteId: alpha }));
    expect(d.executionsDeRecommandations.total).toBe(0);
    expect(d.passages.total).toBe(3); // les passages sont globaux
    expect((await echecDe(lirePassagesSuperviseur, { ...entrees, siteId: "inconnu" }, base.contexte())).code).toBe("INTROUVABLE");
  });
});

describe("lire_recommandations : étapes de l'écran", () => {
  const entrees = { siteId: null, statut: null, etape: null, genre: null, source: null, jours: null, limite: null };
  type Comptes = { ouvertes: number; parEtape: Array<{ id: string; libelle: string; nombre: number }>; parStatut: Record<string, number> };
  let siteEtapes: string;

  beforeAll(async () => {
    siteEtapes = (await base.prisma.site.create({ data: { name: "Etapes", domain: "etapes.test", scopeValue: "etapes.test" } })).id;
    const statuts = ["PROPOSED", "PROPOSED", "APPROVED", "VERIFYING", "READY_TO_MERGE", "MERGED", "DONE", "FAILED", "RESOLVED", "DISMISSED", "ROLLED_BACK"];
    for (const [i, status] of statuts.entries()) await reco(siteEtapes, 100 + i, { status });
  });

  it("décompte par étape de l'écran, identique à stageTotals, et ouvertes = à décider + en cours + prêt à fusionner", async () => {
    const d = await donneesDe<{ comptes: Comptes; recommandations: Liste<{ statut: string; etape: string; libelleEtape: string }> }>(lireRecommandations, { ...entrees, siteId: siteEtapes }, base.contexte());
    const attendu = stageTotals(d.comptes.parStatut);
    for (const e of d.comptes.parEtape) expect(e.nombre).toBe(attendu[e.id as keyof typeof attendu]);
    expect(d.comptes.parEtape.map((e) => [e.id, e.libelle, e.nombre])).toEqual([
      ["decide", "À décider", 2],
      ["running", "En cours", 2],
      ["ready", "Prêt à fusionner", 1],
      ["done", "Terminé", 2],
      ["closed", "Rejeté, résolu ou en échec", 4],
    ]);
    expect(d.comptes.ouvertes).toBe(5);
    expect(d.recommandations.total).toBe(5);
    expect(d.recommandations.elements.some((r) => r.statut === "FAILED")).toBe(false);
    expect(d.recommandations.elements.find((r) => r.statut === "VERIFYING")).toMatchObject({ etape: "running", libelleEtape: "En cours" });
  });

  it("filtre par étape, par statut exact (prioritaire) et par toutes", async () => {
    const fermees = await donneesDe<{ recommandations: Liste<{ statut: string; libelleEtape: string }> }>(lireRecommandations, { ...entrees, siteId: siteEtapes, etape: "closed" }, base.contexte());
    expect(fermees.recommandations.total).toBe(4);
    expect(fermees.recommandations.elements.every((r) => r.libelleEtape === "Rejeté, résolu ou en échec")).toBe(true);
    const echec = await donneesDe<{ recommandations: Liste<{ statut: string }> }>(lireRecommandations, { ...entrees, siteId: siteEtapes, etape: "running", statut: "FAILED" }, base.contexte());
    expect(echec.recommandations.elements.map((r) => r.statut)).toEqual(["FAILED"]);
    const toutes = await donneesDe<{ recommandations: Liste<unknown> }>(lireRecommandations, { ...entrees, siteId: siteEtapes, etape: "toutes" }, base.contexte());
    expect(toutes.recommandations.total).toBe(11);
  });

  it("les étapes recopiées dans communs.ts sont celles de l'écran", async () => {
    const { STAGES } = await import("@/components/seo/superviseur/logic");
    expect(ETAPES_RECOMMANDATION.map((e) => ({ id: e.id, statuts: e.statuts }))).toEqual(STAGES.map((s) => ({ id: s.id, statuts: s.statuses })));
  });

  it("lire_recommandation donne l'étape et si elle est ouverte", async () => {
    const f = await base.prisma.seoRecommendation.findFirstOrThrow({ where: { siteId: siteEtapes, status: "FAILED" }, select: { id: true } });
    const d = await donneesDe<{ etape: string; libelleEtape: string; ouverte: boolean }>(lireRecommandation, { id: f.id }, base.contexte());
    expect(d).toMatchObject({ etape: "closed", libelleEtape: "Rejeté, résolu ou en échec", ouverte: false });
  });
});

describe("lire_centre_pilotage : état natif", () => {
  type Action = { action: string; statut: string; derniereExecution: string | null; dernierSucces: string | null; origine: string | null; source: string | null; etatNatif: string; note: string | null; declencheur: string | null; message: string | null };
  let siteNatif: string;
  let siteUmami: string;

  beforeAll(async () => {
    const p = base.prisma;
    siteNatif = (await p.site.create({ data: { name: "Natif", domain: "natif.test", scopeValue: "natif.test" } })).id;
    siteUmami = (await p.site.create({ data: { name: "Umami", domain: "umami.test", scopeValue: "umami.test", umamiWebsiteId: "umami-natif" } })).id;
    await p.siteAudit.create({ data: { siteId: siteNatif, status: "SUCCESS", trigger: "SCHEDULED", queuedAt: ilYaJours(4), startedAt: ilYaJours(4), finishedAt: ilYaJours(4), errorCount: 3, healthScore: 81.4 } });
    await p.seoSyncRun.create({ data: { siteId: siteNatif, source: "GSC", kind: "DAILY", status: "FAILED", error: `quota ${SECRET}`, startedAt: ilYaJours(2), finishedAt: ilYaJours(2) } });
    await p.seoSyncRun.create({ data: { siteId: siteNatif, source: "GSC", kind: "DAILY", status: "SUCCESS", rowCount: 120, startedAt: ilYaJours(6), finishedAt: ilYaJours(6) } });
    await p.pageSpeedMeasure.create({ data: { siteId: siteNatif, url: "https://natif.test/", device: "MOBILE", date: jourIlYa(3), fetchedAt: ilYaJours(3) } });
    // Une exécution du centre plus ancienne que l'audit natif : le natif l'emporte (démarrage le plus récent).
    await p.seoCentreExecution.create({ data: { siteId: siteNatif, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", status: "OK", startedAt: ilYaJours(20), finishedAt: ilYaJours(20) } });
    // Exécution du centre plus récente que l'état natif : l'origine est le centre.
    await p.seoCentreExecution.create({ data: { siteId: siteNatif, actionId: "ORIGINALITE_PAGES", trigger: "AUTO", status: "EN_COURS", startedAt: ilYaJours(0.01), costUsd: 0 } });
  });

  it("une action lancée hors du centre apparaît avec sa date et l'origine natif, pas « jamais »", async () => {
    const d = await donneesDe<{ actions: Action[] }>(lireCentrePilotage, { siteId: siteNatif }, base.contexte());
    const audit = d.actions.find((a) => a.action === "AUDIT_TECHNIQUE");
    // Valeur attendue calculée à la main d'après etat.ts : etatAudit SUCCESS -> OK, début = startedAt, dernier succès = finishedAt.
    expect(audit).toMatchObject({ statut: "OK", derniereExecution: ilYaJours(4).toISOString(), dernierSucces: ilYaJours(4).toISOString(), origine: "natif", source: "SiteAudit", etatNatif: "lu", declencheur: null });
    expect(audit?.message).toBe("score de santé 81, 3 erreurs");
    const sync = d.actions.find((a) => a.action === "SEARCH_CONSOLE_SYNC");
    // Démarrage le plus récent = l'échec d'il y a 2 jours ; dernier succès = la synchronisation d'il y a 6 jours.
    expect(sync).toMatchObject({ statut: "ECHEC", derniereExecution: ilYaJours(2).toISOString(), dernierSucces: ilYaJours(6).toISOString(), origine: "natif", source: "SeoSyncRun" });
    const vitesse = d.actions.find((a) => a.action === "VITESSE_PAGESPEED");
    expect(vitesse).toMatchObject({ statut: "OK", derniereExecution: ilYaJours(3).toISOString(), origine: "natif", source: "PageSpeedMeasure", etatNatif: "lu" });
    expect(vitesse?.message).toBe(`Dernière mesure de vitesse le ${ilYaJours(3).toLocaleDateString("fr-FR", { timeZone: "UTC" })}.`);
    const l = await lancerComplet(lireCentrePilotage, { siteId: siteNatif }, base.contexte());
    expect(l.texteModele).not.toContain(SECRET);
  });

  it("l'exécution du centre la plus récente garde l'origine centre ; sans trace nulle part l'action reste jamais lancée", async () => {
    const d = await donneesDe<{ actions: Action[] }>(lireCentrePilotage, { siteId: siteNatif }, base.contexte());
    expect(d.actions.find((a) => a.action === "ORIGINALITE_PAGES")).toMatchObject({ statut: "EN_COURS", origine: "centre", source: "SeoCentreExecution", declencheur: "AUTO" });
    expect(d.actions.find((a) => a.action === "BACKLINKS_RELEVE")).toMatchObject({ statut: "JAMAIS", derniereExecution: null, origine: null, etatNatif: "lu", note: null });
    expect(d.actions.find((a) => a.action === "POSITIONS_RELEVE")).toMatchObject({ statut: "JAMAIS" });
  });

  it("une action dont l'état natif n'est pas lu le dit dans la donnée", async () => {
    const d = await donneesDe<{ actions: Action[] }>(lireCentrePilotage, { siteId: siteNatif }, base.contexte());
    const agent = d.actions.find((a) => a.action === "AGENT_SEO");
    expect(agent).toMatchObject({ statut: "JAMAIS", etatNatif: "non lu" });
    expect(agent?.note).toContain("aucun lancement par le centre dans le journal ; l'état natif de cette action n'est pas lu par cet outil");
    // Avec un site Umami lié, la table des analyses Claude est lue.
    const lie = await donneesDe<{ actions: Action[] }>(lireCentrePilotage, { siteId: siteUmami }, base.contexte());
    expect(lie.actions.find((a) => a.action === "AGENT_SEO")).toMatchObject({ etatNatif: "lu", note: null });
  });

  it("la vue agrégée compte les origines et les états natifs non lus", async () => {
    const d = await donneesDe<{ actions: Array<{ action: string; sitesParOrigine: Record<string, number>; sitesEtatNatifNonLu: number }>; noteIndisponibilite: string }>(lireCentrePilotage, { siteId: null }, base.contexte());
    const audit = d.actions.find((a) => a.action === "AUDIT_TECHNIQUE");
    expect(audit?.sitesParOrigine.natif).toBeGreaterThanOrEqual(1);
    expect(d.actions.find((a) => a.action === "AGENT_SEO")?.sitesEtatNatifNonLu).toBeGreaterThanOrEqual(1);
    expect(d.noteIndisponibilite).toContain("INDISPONIBLE");
  });
});

describe("fuite de texte d'un autre site (passage global)", () => {
  const SECRET_B = "site-b.test : « TITRE_SECRET_B »";

  beforeAll(async () => {
    const p = base.prisma;
    await p.seoSupervisorPass.create({ data: { startedAt: new Date("2026-12-12T11:00:00.000Z"), finishedAt: new Date("2026-12-12T11:00:20.000Z"), sitesChecked: 3, errors: `${SECRET_B}\nautre`, trigger: "AUTO" } });
    await p.seoCentreExecution.create({ data: { siteId: alpha, actionId: "PASSAGE_SUPERVISEUR", trigger: "AUTO", status: "OK", startedAt: ilYaJours(0.2), finishedAt: ilYaJours(0.2), message: `erreurs : ${SECRET_B}` } });
  });

  const sorties = (ctx: ReturnType<BaseTest["contexte"]>) =>
    Promise.all([
      donneesDe(lireCentrePilotage, { siteId: null }, ctx),
      donneesDe(lireExecutionsCentre, { siteId: null, action: null, statut: null, declencheur: null, jours: 7, limite: 20 }, ctx),
      donneesDe(lirePassagesSuperviseur, { siteId: null, jour: null, jours: 7, limite: 15 }, ctx),
    ]).then((r) => JSON.stringify(r));

  it("n'apparaît dans aucune sortie d'une conversation rattachée au site A", async () => {
    const texte = await sorties(base.contexte({ siteId: alpha }));
    expect(texte).not.toContain("TITRE_SECRET_B");
    expect(texte).not.toContain("site-b.test");
  });

  it("apparaît encore en conversation générale", async () => {
    const texte = await sorties(base.contexte());
    expect(texte).toContain("TITRE_SECRET_B");
  });
});

describe("lire_centre_pilotage : masquage aligné sur le site visé", () => {
  const SECRET_B = "site-b.test : « TITRE_SECRET_B »";
  const PLAFOND_BETA = 4242.125;

  beforeAll(async () => {
    const p = base.prisma;
    await p.seoSupervisorPass.create({ data: { startedAt: new Date("2026-12-12T12:00:00.000Z"), finishedAt: new Date("2026-12-12T12:00:20.000Z"), sitesChecked: 3, errors: `${SECRET_B}\nautre`, trigger: "AUTO" } });
    await p.seoCentreRegle.create({ data: { siteId: beta, actionId: "AUDIT_TECHNIQUE", active: true, intervalHours: 4242, maxCostUsd: PLAFOND_BETA } });
  });

  const lire = (siteId: string | null, ctxSite: string | null) => lancerComplet(lireCentrePilotage, { siteId }, base.contexte({ siteId: ctxSite }));

  it("conversation de site : le détail du passage global est masqué, même avec le siteId de la conversation passé explicitement", async () => {
    for (const siteId of [null, alpha]) {
      const r = await lire(siteId, alpha);
      expect(r.ok).toBe(true);
      expect(r.texteModele).not.toContain("TITRE_SECRET_B");
      expect(r.texteModele).not.toContain("site-b.test");
      expect(r.texteModele).toContain("détail masqué dans une conversation de site");
    }
  });

  it("conversation générale visant un site : le détail du passage reste visible", async () => {
    const r = await lire(alpha, null);
    expect(r.ok).toBe(true);
    expect(r.texteModele).toContain("TITRE_SECRET_B");
  });

  it("conversation de site : ni les règles ni les données d'un autre site ne sont renvoyées ; un autre site est refusé", async () => {
    const r = await lire(null, alpha);
    expect(r.texteModele).not.toContain("4242");
    expect(r.texteModele).not.toContain(beta);
    const autre = await lire(beta, alpha);
    expect(autre.ok).toBe(false);
    expect(autre.texteModele).not.toContain("4242");
    // Conversation générale visant ce site : sa règle est visible.
    const generale = await lire(beta, null);
    expect(generale.texteModele).toContain("4242");
  });
});

describe("constantes recopiées", () => {
  it("la péremption du journal est celle de l'original", async () => {
    const { PEREMPTION_EXECUTION_MS: original } = await import("@/lib/seo/superviseur/centre/journal-executions");
    expect(PEREMPTION_EXECUTION_MS).toBe(original);
  });
});
