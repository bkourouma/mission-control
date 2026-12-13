import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireAutopilote } from "./autopilote";
import { lireDepenses } from "./depenses";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, jourIlYa, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}

interface SiteAuto {
  siteId: string;
  site: string;
  autonomieActive: boolean;
  raisonInactif: string | null;
  fusionsActives: boolean;
  raisonFusionsInactives: string | null;
  suspendue: boolean;
  motifSuspension?: string | null;
  depotRelie?: boolean;
  plafonds?: { approbationsParJour: number; budgetMoisUsd: number };
  aujourdhui?: { approbations: number; fusions: number; prOuvertes: number };
  budgetMois?: { depenseUsd: number; plafondUsd: number; restantUsd: number };
  approbationsAujourdhui?: number;
  fusionsAujourdhui?: number;
  prOuvertes?: number;
  depenseMoisUsd?: number;
  plafondMoisUsd?: number;
  recommandationsEnAttente: number;
  dernierEtatDesLieux?: { semaine: string; publication: string } | null;
}

interface Sortie {
  politique: { parDefaut: boolean; interrupteurGeneral: boolean; fusionsAutoActivees: boolean; plafondsParSite: { budgetMoisUsd: number }; approuveSeul: { genres: string[]; sources: string[] }; budgetGlobal: { depenseMoisToutSitesUsd: number | null; modeAuthentification: string } };
  sites: Liste<SiteAuto>;
  evenements: { parType: Record<string, number>; coutUsd: number; liste: Liste<{ type: string; gravite: string; message: string | null }> };
}

const entrees = { siteId: null, jour: null, jours: null, gravite: null, limite: null };
const SECRET = "ghp_ABCDEF1234567890ABCDEF1234567890ABCD";

let base: BaseTest;
let alpha: string;
let beta: string;
let vide: string;

beforeAll(async () => {
  base = await creerBaseTest("autopilote");
  const p = base.prisma;
  alpha = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test", umamiWebsiteId: "umami-beta" } })).id;
  vide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;

  // Dépôts reliés : Alpha par son identifiant, Beta par son identifiant Umami (`keywordSiteKey`).
  const projet = await p.project.create({ data: { name: "Projet" } });
  await p.projectRepo.create({ data: { projectId: projet.id, fullName: "org/alpha", siteId: alpha } });
  await p.projectRepo.create({ data: { projectId: projet.id, fullName: "org/beta", siteId: "umami-beta" } });

  await p.autopilotSitePolicy.create({ data: { siteId: beta, pausedAt: ilYaJours(2), pauseReason: `Retour arrière, jeton ${SECRET}`, maxMergesPerDay: 1, monthlyBudgetUsd: 10 } });
  await p.autopilotSiteState.create({ data: { siteId: alpha, lastRankWeek: "2026-12-07", lastWeeklyReportWeek: "2026-W50" } });
  await p.autopilotStatusReport.create({ data: { siteId: alpha, weekKey: "2026-W50", data: "{}", markdown: "# secret contenu", fileName: "2026-12-07-etat-des-lieux.md", publishState: "PR_OPEN", publishPrUrl: "https://github.test/pr/3" } });

  const reco = async (siteId: string, n: number, extra: Record<string, unknown> = {}) =>
    (await p.seoRecommendation.create({ data: { siteId, source: "AUDIT", fingerprint: `ap-${siteId}-${n}`, title: `R${n}`, ...extra }, select: { id: true } })).id;
  const r1 = await reco(alpha, 1, { status: "PR_OPEN" });
  const r2 = await reco(alpha, 2, { status: "READY_TO_MERGE" });
  await p.autopilotRecState.create({ data: { recommendationId: r1, attentionReason: "CI_FAILING" } });
  await p.autopilotRecState.create({ data: { recommendationId: r2 } });

  await p.autopilotEvent.createMany({
    data: [
      { siteId: alpha, recommendationId: r1, type: "AUTO_APPROVED", message: "Approuvée seule", costUsd: 0.1, createdAt: ilYaJours(0.1) },
      { siteId: alpha, recommendationId: r2, type: "MERGED", message: `Fusionnée (${SECRET})`, createdAt: ilYaJours(0.05), prUrl: "https://github.test/pr/9" },
      { siteId: alpha, type: "VERIFY_REFUSED", severity: "WARNING", message: "Vérificateur : refus", createdAt: ilYaJours(3) },
      { siteId: beta, type: "SITE_PAUSED", severity: "CRITICAL", message: "Site suspendu", actor: "SYSTEM", createdAt: ilYaJours(2) },
      { siteId: alpha, type: "MERGED", message: "Ancienne fusion", createdAt: ilYaJours(20) },
      { siteId: null, type: "POLICY_CHANGED", message: "Réglage global modifié", actor: "USER", createdAt: ilYaJours(4) },
    ],
  });
  // Dépense du mois : un run Claude rattaché à Alpha.
  await p.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: alpha, title: "Analyse", costUsd: 1.5, startedAt: ilYaJours(1), status: "SUCCESS" } });
}, 120_000);
afterAll(async () => {
  await base?.fermer();
});

describe("lire_autopilote", () => {
  it("sans réglage enregistré, la politique est celle livrée", async () => {
    const d = await donneesDe<Sortie>(lireAutopilote, entrees, base.contexte());
    expect(d.politique).toMatchObject({ parDefaut: true, interrupteurGeneral: true, fusionsAutoActivees: true });
    expect(d.politique.approuveSeul.genres).not.toContain("EXTERNAL_MANUAL");
    expect(d.politique.approuveSeul.sources).not.toContain("POSITIONS");
  });

  it("lit la politique globale stockée", async () => {
    await base.prisma.autopilotPolicy.create({ data: { id: "default", mergeEnabled: false, siteMonthlyBudgetUsd: 12, autoApproveKinds: '["CODE","EXTERNAL_MANUAL"]', updatedBy: "USER" } });
    const d = await donneesDe<Sortie>(lireAutopilote, entrees, base.contexte());
    expect(d.politique).toMatchObject({ parDefaut: false, fusionsAutoActivees: false, plafondsParSite: { budgetMoisUsd: 12 } });
    expect(d.politique.approuveSeul.genres).toEqual(["CODE"]);
    expect(d.politique.budgetGlobal.depenseMoisToutSitesUsd).toBeCloseTo(1.5, 5);
  });

  it("détaille l'état de chaque site (vue multi-sites compacte)", async () => {
    const d = await donneesDe<Sortie>(lireAutopilote, entrees, base.contexte());
    expect(d.sites.total).toBe(3);
    const a = d.sites.elements.find((s) => s.siteId === alpha);
    expect(a).toMatchObject({ autonomieActive: true, fusionsActives: false, raisonFusionsInactives: "MERGE_DISABLED", recommandationsEnAttente: 1, approbationsAujourdhui: 1, fusionsAujourdhui: 1, prOuvertes: 2, depenseMoisUsd: 1.5, plafondMoisUsd: 12 });
    const b = d.sites.elements.find((s) => s.siteId === beta);
    expect(b).toMatchObject({ suspendue: true, plafondMoisUsd: 10 });
    expect(d.sites.elements.find((s) => s.siteId === vide)).toMatchObject({ autonomieActive: false, raisonInactif: "REPO_NOT_LINKED" });
    // Le site qui attend une personne est listé en premier.
    expect(d.sites.elements[0].siteId).toBe(alpha);
  });

  it("donne tout le détail pour un seul site", async () => {
    const d = await donneesDe<Sortie>(lireAutopilote, { ...entrees, siteId: beta }, base.contexte());
    const b = d.sites.elements[0];
    expect(b).toMatchObject({ siteId: beta, depotRelie: true, suspendue: true, plafonds: { budgetMoisUsd: 10 }, aujourdhui: { approbations: 0 }, budgetMois: { plafondUsd: 10 } });
    await base.prisma.autopilotPolicy.update({ where: { id: "default" }, data: { mergeEnabled: true } });
    const a = await donneesDe<Sortie>(lireAutopilote, { ...entrees, siteId: alpha }, base.contexte());
    expect(a.sites.elements[0]).toMatchObject({ fusionsActives: true, dernierEtatDesLieux: { semaine: "2026-W50", publication: "PR_OPEN" } });
    // Interrupteur général coupé : plus rien n'est actif.
    await base.prisma.autopilotPolicy.update({ where: { id: "default" }, data: { enabled: false } });
    const coupe = await donneesDe<Sortie>(lireAutopilote, { ...entrees, siteId: alpha }, base.contexte());
    expect(coupe.sites.elements[0]).toMatchObject({ autonomieActive: false, raisonInactif: "KILL_SWITCH" });
    await base.prisma.autopilotPolicy.update({ where: { id: "default" }, data: { enabled: true } });
  });

  it("liste les événements de la période, bornés, avec comptes par type", async () => {
    const d = await donneesDe<Sortie>(lireAutopilote, entrees, base.contexte());
    expect(d.evenements.liste.total).toBe(5); // l'ancienne fusion (20 jours) est hors période de 7 jours
    expect(d.evenements.liste.elements[0].type).toBe("MERGED");
    expect(d.evenements.parType).toMatchObject({ AUTO_APPROVED: 1, MERGED: 1, VERIFY_REFUSED: 1, SITE_PAUSED: 1, POLICY_CHANGED: 1 });
    expect(d.evenements.coutUsd).toBeCloseTo(0.1, 5);
    const bornee = await donneesDe<Sortie>(lireAutopilote, { ...entrees, limite: 2 }, base.contexte());
    expect(bornee.evenements.liste).toMatchObject({ total: 5, affiches: 2, tronque: true });
    const longue = await donneesDe<Sortie>(lireAutopilote, { ...entrees, jours: 30 }, base.contexte());
    expect(longue.evenements.liste.total).toBe(6);
    const graves = await donneesDe<Sortie>(lireAutopilote, { ...entrees, gravite: "CRITICAL" }, base.contexte());
    expect(graves.evenements.liste.elements.map((x) => x.type)).toEqual(["SITE_PAUSED"]);
    const hier = await donneesDe<Sortie>(lireAutopilote, { ...entrees, jour: jourIlYa(3) }, base.contexte());
    expect(hier.evenements.liste.elements.map((x) => x.type)).toEqual(["VERIFY_REFUSED"]);
  });

  it("événements vides sur un jour sans activité", async () => {
    const d = await donneesDe<Sortie>(lireAutopilote, { ...entrees, jour: "2026-01-01" }, base.contexte());
    expect(d.evenements.liste).toMatchObject({ total: 0, elements: [] });
  });

  it("site inconnu : INTROUVABLE ; jour invalide : ENTREES_INVALIDES", async () => {
    expect((await echecDe(lireAutopilote, { ...entrees, siteId: "inconnu" }, base.contexte())).code).toBe("INTROUVABLE");
    expect((await echecDe(lireAutopilote, { ...entrees, jour: "2026-02-30" }, base.contexte())).code).toBe("ENTREES_INVALIDES");
  });

  it("respecte le site de la conversation", async () => {
    const d = await donneesDe<Sortie>(lireAutopilote, entrees, base.contexte({ siteId: beta }));
    expect(d.sites.elements.map((s) => s.siteId)).toEqual([beta]);
    // Les événements d'un autre site et les événements globaux ne sont pas visibles.
    expect(d.evenements.liste.elements.map((x) => x.type)).toEqual(["SITE_PAUSED"]);
    const ok = await appeler(lireAutopilote, entrees, base.contexte({ siteId: alpha }));
    expect(ok.ok).toBe(true);
  });

  it("n'expose aucun secret ni contenu de rapport", async () => {
    const l = await lancerComplet(lireAutopilote, { ...entrees, jours: 30, limite: 15 }, base.contexte());
    expect(l.texteModele).not.toContain(SECRET);
    expect(l.texteModele).not.toContain("secret contenu");
    const detail = await lancerComplet(lireAutopilote, { ...entrees, siteId: beta }, base.contexte());
    expect(detail.texteModele).not.toContain(SECRET);
  });

  it("reste sous la limite de taille avec beaucoup de sites et d'événements", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await base.prisma.site.create({ data: { name: `Site volumineux numéro ${i}`, domain: `vol${i}.test`, scopeValue: `vol${i}.test` } })).id);
    await base.prisma.autopilotEvent.createMany({
      data: ids.flatMap((siteId) => Array.from({ length: 3 }, () => ({ siteId, type: "APPROVAL_SKIPPED", severity: "WARNING", message: "z".repeat(600), createdAt: ilYaJours(0.2) }))),
    });
    const l = await lancerComplet(lireAutopilote, { ...entrees, limite: 15 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
    expect(l.texteModele).not.toContain("[résultat tronqué]");
  });
});

describe("lire_autopilote : dépense du mois alignée sur monthlyAiSpendUsd et lire_depenses", () => {
  it("compte une seule fois les runs rattachés par id, id Umami ou recommandation ; même total partout", async () => {
    const p = base.prisma;
    const site = (await p.site.create({ data: { name: "Cohérence", domain: "coherence.test", scopeValue: "coherence.test", umamiWebsiteId: "umami-coherence" } })).id;
    const run = (data: Record<string, unknown>) => p.claudeRun.create({ data: { kind: "SEO_AUDIT", title: "r", status: "SUCCESS", startedAt: ilYaJours(0.5), ...data } as never, select: { id: true } });
    await run({ siteId: site, costUsd: 1 });
    await run({ siteId: "umami-coherence", costUsd: 2 });
    const parReco = await run({ siteId: "autre-cle", costUsd: 4 });
    const deux = await run({ siteId: site, costUsd: 8 });
    const rec = (n: number, claudeRunId: string) => p.seoRecommendation.create({ data: { siteId: site, source: "AUDIT", fingerprint: `coh-${n}`, title: `C${n}`, claudeRunId } });
    await rec(1, parReco.id);
    await rec(2, deux.id); // rattaché aux deux manières : compté une fois
    await run({ siteId: "etranger", costUsd: 16 }); // autre site : ignoré
    const attendu = 15;
    const d = await donneesDe<Sortie>(lireAutopilote, { ...entrees, siteId: site }, base.contexte());
    const s = d.sites.elements[0];
    expect(s.budgetMois?.depenseUsd).toBe(attendu);
    const dep = await donneesDe<{ totalFactureUsd: number }>(lireDepenses, { siteId: site, jours: 31 }, base.contexte());
    expect(dep.totalFactureUsd).toBe(attendu);
    const { monthlyAiSpendUsd } = await import("@/lib/seo/autopilote/authentification");
    expect(await monthlyAiSpendUsd(null, MAINTENANT, site)).toBe(attendu);
  });

  it("en conversation de site, le total tous sites n'est pas renvoyé", async () => {
    const d = await donneesDe<Sortie>(lireAutopilote, entrees, base.contexte({ siteId: alpha }));
    expect(d.politique.budgetGlobal.depenseMoisToutSitesUsd).toBeNull();
    const g = await donneesDe<Sortie>(lireAutopilote, entrees, base.contexte());
    expect(typeof g.politique.budgetGlobal.depenseMoisToutSitesUsd).toBe("number");
  });
});
