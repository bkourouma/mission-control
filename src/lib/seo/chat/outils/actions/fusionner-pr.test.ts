import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotGithub } from "@/lib/seo/autopilote/ports";
import type { PullRequestLive, SiteBaselineSnapshot } from "@/lib/seo/autopilote/types";
import { evaluerConfirmation, lancerOutil, type ContexteOutil, type OutilChat } from "../contrat";
import { contexteTest, monterBaseTemporaire, type BaseTemporaire } from "./test-support";

/**
 * `fusionner_pr` : vraie base SQLite temporaire, faux GitHub (aucun réseau), instantané du site simulé. Les contrôles de chemins protégés sont les vrais.
 */

vi.mock("@/lib/seo/autopilote/controle-en-ligne", async (original) => ({
  ...(await original<typeof import("@/lib/seo/autopilote/controle-en-ligne")>()),
  captureSiteSnapshot: vi.fn(),
}));

let base: BaseTemporaire;
let mod: typeof import("./fusionner-pr");
let etat: typeof import("@/lib/seo/autopilote/etat-reco");
let politique: typeof import("@/lib/seo/autopilote/politique");
let ce: typeof import("@/lib/seo/autopilote/controle-en-ligne");
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let outilChat: OutilChat;

beforeAll(async () => {
  base = await monterBaseTemporaire("chat-fusionner-pr");
  ({ verifierIntegrite } = await import("../registre"));
  mod = await import("./fusionner-pr");
  etat = await import("@/lib/seo/autopilote/etat-reco");
  politique = await import("@/lib/seo/autopilote/politique");
  ce = await import("@/lib/seo/autopilote/controle-en-ligne");
  outilChat = mod.fusionnerPr as OutilChat;
}, 300_000);

afterAll(async () => {
  mod?.definirDependancesFusionPourTests();
  await base?.nettoyer();
});

const prisma = () => base.db.prisma;
const NOW = new Date("2026-12-12T12:00:00.000Z");
const SHA = "a".repeat(40);
const SHA2 = "b".repeat(40);
const MERGE_SHA = "9".repeat(40);
const ENV = { GITHUB_MERGE_TOKEN: "jeton-de-fusion-de-test" } as unknown as NodeJS.ProcessEnv; // fusions automatiques NON activées : la demande humaine passe quand même

const BASELINE: SiteBaselineSnapshot = {
  takenAt: NOW.toISOString(),
  pages: [{ url: "/", status: 200, title: "Accueil", h1: "Bienvenue", noindex: false, canonical: null, error: null }],
  sitemap: { status: 200, urlCount: 10 },
  robots: { status: 200, disallowAll: false },
};

const liveOk = (over: Partial<PullRequestLive> = {}): PullRequestLive => ({
  number: 7,
  state: "OPEN",
  draft: false,
  headSha: SHA,
  baseRef: "master",
  mergeable: true,
  checks: "SUCCESS",
  changesRequested: false,
  headRef: "claude/seo-7",
  headRepoFullName: "acme/exemple",
  files: ["src/app/page.tsx"],
  specialFiles: [],
  ...over,
});

function installerGithub(pr: PullRequestLive | null = liveOk()) {
  const fns = {
    getPullRequest: vi.fn(async () => pr),
    mergePullRequest: vi.fn(async (): Promise<Awaited<ReturnType<AutopilotGithub["mergePullRequest"]>>> => ({ merged: true, commitSha: MERGE_SHA, message: "ok" })),
    getMergeInfo: vi.fn(async () => ({ merged: false, commitSha: null, mergedAt: null })),
    listWorkflowRuns: vi.fn(async () => []),
    getDefaultBranchHealth: vi.fn(async () => ({ healthy: true, detail: "ok" })),
    createRevertPullRequest: vi.fn(),
    closePullRequest: vi.fn(),
    createFilePullRequest: vi.fn(),
    getDefaultBranch: vi.fn(async () => "master"),
    findOpenPullRequestsByHeadPrefix: vi.fn(async () => []),
  };
  mod.definirDependancesFusionPourTests({ github: fns as unknown as AutopilotGithub, env: ENV });
  return fns;
}

beforeEach(async () => {
  await prisma().autopilotEvent.deleteMany();
  await prisma().autopilotRecState.deleteMany();
  await prisma().seoRecommendation.deleteMany();
  await prisma().autopilotSitePolicy.deleteMany();
  await prisma().autopilotPolicy.deleteMany();
  await prisma().projectRepo.deleteMany();
  await prisma().project.deleteMany();
  await prisma().site.deleteMany();
  vi.mocked(ce.captureSiteSnapshot).mockReset().mockResolvedValue(BASELINE);
});

let n = 0;
async function mkSite(depot = "acme/exemple") {
  n += 1;
  const d = `s${n}.exemple.com`;
  const site = await prisma().site.create({ data: { name: `Site ${n}`, domain: d, scopeValue: d } });
  const project = await prisma().project.create({ data: { name: `P ${n}` } });
  await prisma().projectRepo.create({ data: { projectId: project.id, fullName: depot, siteId: site.id } });
  return site;
}

/** Recommandation CODE prête à fusionner, vérifiée OK pour SHA ; `state` null : aucun état automatique (aucun verdict). */
async function mkReco(siteId: string, extra: Record<string, unknown> = {}, state: Record<string, unknown> | null = {}) {
  n += 1;
  const reco = await prisma().seoRecommendation.create({
    data: {
      siteId,
      source: "AUDIT",
      fingerprint: `fp${n}`,
      title: `Reco ${n}`,
      kind: "CODE",
      status: "READY_TO_MERGE",
      prNumber: 7,
      prUrl: "https://github.com/acme/exemple/pull/7",
      prState: "OPEN",
      createdAt: new Date(NOW.getTime() - 3_600_000),
      ...extra,
    },
  });
  if (state) await etat.patchRecState(reco.id, { verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: SHA, ...state });
  return reco;
}

const ctx = (siteId: string | null = null, plafondConfirmeUsd: number | null = null): ContexteOutil => contexteTest(prisma(), { siteId, plafondConfirmeUsd });
const evenements = (type?: string) => prisma().autopilotEvent.findMany({ where: type ? { type } : {}, orderBy: { createdAt: "asc" } });
const recharger = (id: string) => prisma().seoRecommendation.findUniqueOrThrow({ where: { id } });

/** Entrées complètes (tous les champs sont requis) : commit, garde-fous et empreinte à null sauf ce qui est donné. */
const ent = (recommandationId: string, over: Record<string, unknown> = {}) => ({ recommandationId, commitAttendu: null, gardeFousAcceptes: null, empreinteErreurs: null, ...over });

/** Empreinte annoncée par le refus qui précède la carte. */
const empreinteAnnoncee = (message: string | undefined) => /empreinteErreurs = "([0-9a-f]{12})"/.exec(message ?? "")?.[1] ?? null;

async function fusionner(recommandationId: string, contexte = ctx(), entrees: Record<string, unknown> = {}) {
  return lancerOutil(outilChat, ent(recommandationId, entrees), contexte);
}

describe("fusionner_pr : intégrité et cas nominal", () => {
  it("passe le contrôle d'intégrité du registre", () => {
    expect(verifierIntegrite([outilChat])).toEqual([]);
  });

  it("fusion nominale sans confirmation : verdict favorable, événement MERGED d'acteur USER, déploiement suivi", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    const ev = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(ev.refus).toBeNull();
    expect(ev.confirmer).toBe(false); // décision du 2026-12-13
    expect(ev.coutEstimeUsd).toBe(0);
    expect(gh.mergePullRequest).not.toHaveBeenCalled(); // la décision ne fusionne rien

    const r = await fusionner(reco.id);
    expect(r.ok).toBe(true);
    expect(gh.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(gh.mergePullRequest).toHaveBeenCalledWith("acme/exemple", 7, { sha: SHA, method: "squash" });
    expect(r.texteModele).toContain("acme/exemple");
    expect(r.texteModele).toContain(MERGE_SHA);
    expect(r.texteModele).toContain("déploiement");
    expect((await recharger(reco.id)).status).toBe("DEPLOYING");
    const st = await etat.getRecState(reco.id);
    expect(st).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: MERGE_SHA });
    const merges = await evenements("MERGED");
    expect(merges).toHaveLength(1);
    expect(merges[0]).toMatchObject({ actor: "USER", recommendationId: reco.id, siteId: site.id });
    expect(merges[0]!.message).toContain("via le chat");
  });

  it("la constante de confirmation vaut false (décision du 2026-12-13, un seul endroit)", () => {
    expect(mod.CONFIRMER_FUSION_SANS_GARDE_FOU).toBe(false);
  });

  it("rejouée : ne fusionne jamais deux fois (déjà fusionnée)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    expect((await fusionner(reco.id)).ok).toBe(true);
    const encore = await fusionner(reco.id);
    expect(encore.ok).toBe(false);
    expect(encore.texteModele).toMatch(/déjà fusionnée/);
    expect(gh.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(await evenements("MERGED")).toHaveLength(1);
  });
});

describe("fusionner_pr : contrôles bloquants (refus avant toute carte, jamais contournés)", () => {
  async function refus(pr: PullRequestLive | null, mot: RegExp, extra: Record<string, unknown> = {}, state: Record<string, unknown> | null = {}) {
    const site = await mkSite();
    const reco = await mkReco(site.id, extra, state);
    const gh = installerGithub(pr);
    const ev = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(ev.refus?.message ?? "").toMatch(mot);
    expect(ev.confirmer).toBe(false);
    // Même appelé directement (par exemple après une confirmation) : refus, rien de fusionné.
    const r = await fusionner(reco.id, ctx(null, 0));
    expect(r.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
    expect((await recharger(reco.id)).status).toBe(extra.status ?? "READY_TO_MERGE");
    expect(await evenements("MERGED")).toHaveLength(0);
  }

  it("CI en échec", () => refus(liveOk({ checks: "FAILURE" }), /contrôles .*échec/));
  it("CI non terminée", () => refus(liveOk({ checks: "PENDING" as never }), /contrôles .*pas terminés/));
  it("brouillon", () => refus(liveOk({ draft: true }), /brouillon/));
  it("PR non fusionnable (conflit)", () => refus(liveOk({ mergeable: false }), /conflit/));
  it("fusionnabilité encore inconnue", () => refus(liveOk({ mergeable: null }), /calcule encore/));
  it("PR fermée", () => refus(liveOk({ state: "CLOSED" }), /plus ouverte/));
  it("chemin protégé touché (même confirmé)", () => refus(liveOk({ files: ["src/app/page.tsx", "prisma/schema.prisma"] }), /chemin protégé/));
  it("branche cible inattendue", () => refus(liveOk({ baseRef: "production" }), /branche par défaut/));
  it("branche d'un fork", () => refus(liveOk({ headRepoFullName: "pirate/exemple" }), /fork/));
  it("lien symbolique ou sous-module", () => refus(liveOk({ specialFiles: ["lien"] }), /lien symbolique/));
  it("PR introuvable sur GitHub", () => refus(null, /introuvable sur GitHub/));
  it("recommandation sans PR", () => refus(liveOk(), /pas de pull request/, { prNumber: null, prUrl: null }));
  it("recommandation non CODE", () => refus(liveOk(), /pas de pull request/, { kind: "EXTERNAL_MANUAL", prNumber: null, prUrl: null }));

  it("commit qui a bougé après la décision : fusion épinglée refusée par GitHub, rien n'est fusionné", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    gh.mergePullRequest.mockResolvedValueOnce({ merged: false, commitSha: null, message: "head changed", reason: "STALE_SHA" });
    const r = await fusionner(reco.id);
    expect(r.ok).toBe(false);
    expect(r.texteModele).toMatch(/commit .*changé/);
    expect(await evenements("MERGED")).toHaveLength(0);
    expect((await recharger(reco.id)).status).toBe("READY_TO_MERGE");
    expect(await etat.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergeCommitSha: null });
  });

  it("jeton de fusion absent : refus", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    mod.definirDependancesFusionPourTests({ github: gh as unknown as AutopilotGithub, env: {} as NodeJS.ProcessEnv });
    const ev = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(ev.refus?.message).toMatch(/GITHUB_MERGE_TOKEN/);
  });
});

describe("fusionner_pr : réglages de l'autopilote ignorés quand l'utilisateur le demande", () => {
  it("fusions automatiques désactivées (interrupteur global) : la fusion demandée passe", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    await politique.saveGlobalPolicy({ mergeEnabled: false, enabled: false }, "USER");
    const gh = installerGithub();
    expect((await fusionner(reco.id)).ok).toBe(true);
    expect(gh.mergePullRequest).toHaveBeenCalledTimes(1);
  });

  it("site suspendu : la fusion demandée passe", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    await politique.pauseSite(site.id, "suspendu pour le test", NOW);
    const gh = installerGithub();
    expect((await fusionner(reco.id)).ok).toBe(true);
    expect(gh.mergePullRequest).toHaveBeenCalledTimes(1);
  });

  it("plafond de fusions par jour atteint : la fusion demandée passe", async () => {
    const site = await mkSite();
    await politique.saveGlobalPolicy({ maxMergesPerDay: 1 }, "USER");
    const autre = await mkReco(site.id, { status: "DONE", prNumber: 3, prUrl: null }, null);
    await etat.patchRecState(autre.id, { mergedBy: "AUTOPILOT", mergedAt: new Date(NOW.getTime() - 3_600_000), mergeCommitSha: "1".repeat(40) });
    expect(await etat.countMergesToday(site.id, NOW)).toBe(1);
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    expect((await fusionner(reco.id)).ok).toBe(true);
    expect(gh.mergePullRequest).toHaveBeenCalledTimes(1);
  });
});

describe("fusionner_pr : garde-fous (verdict du vérificateur, preuves source)", () => {
  const C7 = SHA.slice(0, 7);
  const C12 = SHA.slice(0, 12);

  async function cas(state: Record<string, unknown> | null, attendu: RegExp, code: string) {
    const site = await mkSite();
    const reco = await mkReco(site.id, {}, state);
    const gh = installerGithub();
    // 1. Sans le commit ni les garde-fous annoncés : refus AVANT la carte, avec les valeurs à répéter.
    const avant = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(avant.confirmer).toBe(false);
    expect(avant.refus?.code).toBe("ENTREES_INVALIDES");
    expect(avant.refus?.message).toContain(`commitAttendu = « ${C12} »`);
    expect(avant.refus?.message).toContain(code);
    // 2. Avec ce qui a été annoncé : la carte est présentée, avec le commit.
    const ev = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: C12, gardeFousAcceptes: [code] }) as never, ctx());
    expect(ev.refus).toBeNull();
    expect(ev.confirmer).toBe(true);
    expect(ev.coutEstimeUsd).toBe(0);
    expect(ev.resume).toMatch(/Garde-fou passé/);
    expect(ev.resume).toContain(`commit ${C7}`);
    expect(ev.resume).toMatch(attendu);
    expect(ev.resume.length).toBeLessThanOrEqual(400);
    expect(gh.mergePullRequest).not.toHaveBeenCalled(); // la décision ne fusionne rien
    // 3. Exécution avec ce que l'utilisateur a vu.
    const apres = await fusionner(reco.id, ctx(null, 0), { commitAttendu: C12, gardeFousAcceptes: [code] });
    expect(apres.ok).toBe(true);
    expect(gh.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(gh.mergePullRequest).toHaveBeenCalledWith("acme/exemple", 7, { sha: SHA, method: "squash" });
    const merges = await evenements("MERGED");
    expect(merges).toHaveLength(1);
    expect(merges[0]!.actor).toBe("USER");
    expect(merges[0]!.detail).toContain("gardeFousIgnores");
  }

  it("verdict refusé par le vérificateur : refus avant carte, carte, puis fusion", () => cas({ verifyVerdict: "REFUS" }, /REFUS/, "VERIFIER_REFUSE"));
  it("aucun verdict : refus avant carte, carte, puis fusion", () => cas(null, /Aucun verdict/, "VERIFIER_ABSENT"));
  it("verdict sur un ancien commit : refus avant carte, carte, puis fusion", () => cas({ verifiedHeadSha: SHA2 }, /commit plus ancien/, "VERIFIER_PERIME"));

  it("l'exécution sans commit ni garde-fous annoncés est refusée (aucune fusion)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, {}, null);
    const gh = installerGithub();
    const r = await fusionner(reco.id, ctx(null, 0));
    expect(r.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
  });

  it("commit de tête déplacé entre la carte et l'exécution : refus, le commit jamais vu n'est pas fusionné", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, {}, null);
    const gh = installerGithub();
    const ent1 = { commitAttendu: SHA.slice(0, 12), gardeFousAcceptes: ["VERIFIER_ABSENT"] };
    const ev = await evaluerConfirmation(outilChat, ent(reco.id, ent1) as never, ctx());
    expect(ev.confirmer).toBe(true);
    gh.getPullRequest.mockResolvedValue(liveOk({ headSha: SHA2 }));
    const r = await fusionner(reco.id, ctx(null, 0), ent1);
    expect(r.ok).toBe(false);
    expect(r.texteModele).toMatch(/commit de tête/);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
    expect(await evenements("MERGED")).toHaveLength(0);
    // Une nouvelle décision sur le nouveau commit refuse de nouveau avant la carte, tant que le commit n'est pas repris.
    const nouvelle = await evaluerConfirmation(outilChat, ent(reco.id, ent1) as never, ctx());
    expect(nouvelle.refus?.message).toMatch(/commit de tête de la PR est b{12}/);
  });

  it("garde-fous changés entre la carte et l'exécution (preuves devenues périmées) : refus", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, { sourceRef: "title-missing" }, null);
    const gh = installerGithub();
    const ent1 = { commitAttendu: SHA.slice(0, 12), gardeFousAcceptes: ["VERIFIER_ABSENT"] };
    expect((await evaluerConfirmation(outilChat, ent(reco.id, ent1) as never, ctx())).confirmer).toBe(true);
    const vieux = new Date(NOW.getTime() - 8 * 86_400_000);
    const audit = await prisma().siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "MANUAL", finishedAt: vieux } });
    const page = await prisma().auditPage.create({ data: { auditId: audit.id, url: `https://${site.domain}/`, statusCode: 200 } });
    await prisma().auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" } });
    const { ensureRecommendationEvidence } = await import("@/lib/seo/operations/preuves");
    await ensureRecommendationEvidence(reco.id, vieux);
    const r = await fusionner(reco.id, ctx(null, 0), ent1);
    expect(r.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
    // Le nouvel ensemble est annoncé en entier au prochain refus.
    const nouvelle = await evaluerConfirmation(outilChat, ent(reco.id, ent1) as never, ctx());
    expect(nouvelle.refus?.message).toContain("SOURCE_EVIDENCE");
  });

  it("une carte sur « aucun verdict » ne couvre pas un REFUS rendu ensuite sur le même commit", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, {}, null);
    const gh = installerGithub();
    const acceptees = { commitAttendu: C12, gardeFousAcceptes: ["VERIFIER_ABSENT"] };
    expect((await evaluerConfirmation(outilChat, ent(reco.id, acceptees) as never, ctx())).confirmer).toBe(true);
    // Le vérificateur rend son verdict : REFUS pour le même commit.
    await etat.patchRecState(reco.id, { verifyState: "DONE", verifyVerdict: "REFUS", verifiedHeadSha: SHA });
    const r = await fusionner(reco.id, ctx(null, 0), acceptees);
    expect(r.ok).toBe(false);
    expect(r.texteModele).toMatch(/REFUS/);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
    expect(await evenements("MERGED")).toHaveLength(0);
    // Le REFUS exige sa propre carte, avec son propre code.
    const refus = await evaluerConfirmation(outilChat, ent(reco.id, acceptees) as never, ctx());
    expect(refus.refus?.message).toContain("VERIFIER_REFUSE");
    const carte = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: C12, gardeFousAcceptes: ["VERIFIER_REFUSE"] }) as never, ctx());
    expect(carte.confirmer).toBe(true);
    expect(carte.resume).toMatch(/REFUS/);
  });

  it("commit d'épinglage : 12 caractères hexadécimaux au moins (7 refusé par le schéma)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    const court = await fusionner(reco.id, ctx(), { commitAttendu: SHA.slice(0, 7) });
    expect(court.ok).toBe(false);
    expect(court.texteModele).toMatch(/commitAttendu/);
    const nonHex = await fusionner(reco.id, ctx(), { commitAttendu: "zzzzzzzzzzzz" });
    expect(nonHex.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
    expect((await fusionner(reco.id, ctx(), { commitAttendu: SHA })).ok).toBe(true); // commit complet accepté
  });

  it("les messages de commit différent montrent des préfixes qui diffèrent, même au-delà de 12 caractères", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    installerGithub();
    const proche = `${"a".repeat(39)}c`; // identique sur 39 caractères
    const ev = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: proche }) as never, ctx());
    expect(ev.refus?.message).toContain(`${"a".repeat(40)}, pas ${proche}`);
    const loin = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: SHA2.slice(0, 12) }) as never, ctx());
    expect(loin.refus?.message).toContain(`${"a".repeat(12)}, pas ${"b".repeat(12)}`);
  });

  it("les codes de garde-fou recopiés dans l'outil restent alignés avec le service", async () => {
    const { MERGE_GUARDRAIL_CODES } = await import("@/lib/seo/autopilote/fusion");
    const analyse = (outilChat.schema as unknown as { shape: { gardeFousAcceptes: { unwrap(): { element: { options: string[] } } } } }).shape.gardeFousAcceptes.unwrap();
    expect([...analyse.element.options].sort()).toEqual([...MERGE_GUARDRAIL_CODES].sort());
  });

  it("preuves source absentes ou périmées : refus avant carte, puis carte avec le garde-fou nommé", async () => {
    const site = await mkSite();
    const vieux = new Date(NOW.getTime() - 8 * 86_400_000);
    const audit = await prisma().siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "MANUAL", finishedAt: vieux } });
    const page = await prisma().auditPage.create({ data: { auditId: audit.id, url: `https://${site.domain}/`, statusCode: 200 } });
    await prisma().auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" } });
    const reco = await mkReco(site.id, { sourceRef: "title-missing" }, {});
    const { ensureRecommendationEvidence } = await import("@/lib/seo/operations/preuves");
    await ensureRecommendationEvidence(reco.id, vieux);
    installerGithub();
    const avant = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(avant.refus?.message).toContain("SOURCE_EVIDENCE");
    const ev = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: SHA.slice(0, 12), gardeFousAcceptes: ["SOURCE_EVIDENCE"] }) as never, ctx());
    expect(ev.confirmer).toBe(true);
    expect(ev.resume).toMatch(/preuves source/);
  });

  it("PR correctrice sans site d'essai, en plus d'un refus et de preuves périmées : la carte nomme les trois garde-fous", async () => {
    const site = await mkSite();
    const vieux = new Date(NOW.getTime() - 8 * 86_400_000);
    const pageUrl = `https://${site.domain}/`;
    const audit = await prisma().siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "MANUAL", startedAt: vieux, finishedAt: vieux } });
    const page = await prisma().auditPage.create({ data: { auditId: audit.id, url: pageUrl, statusCode: 200 } });
    await prisma().auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" } });
    const reco = await mkReco(site.id, { source: "AUDIT", sourceRef: "title-missing", pageUrl, title: "Titre très long ".repeat(12) }, { verifyVerdict: "REFUS" });
    const { ensureRecommendationEvidence } = await import("@/lib/seo/operations/preuves");
    await ensureRecommendationEvidence(reco.id, vieux);
    installerGithub();
    await prisma().auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId: "canonical-to-noindex", severity: "ERROR" } });
    const codes = ["PREVIEW_MANQUANTE", "VERIFIER_REFUSE", "SOURCE_EVIDENCE"];
    const avant = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    for (const code of codes) expect(avant.refus?.message).toContain(code);
    const ev = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: SHA.slice(0, 12), gardeFousAcceptes: codes, empreinteErreurs: empreinteAnnoncee(avant.refus?.message) }) as never, ctx());
    expect(ev.confirmer).toBe(true);
    expect(ev.resume).toMatch(/site d'essai/);
    expect(ev.resume).toMatch(/REFUS/);
    expect(ev.resume).toMatch(/preuves/);
    expect(ev.resume).toMatch(/Restent en ligne : .*anoni/); // l'autre erreur de la page, que l'accord laisserait passer
    expect(ev.resume.length).toBeLessThanOrEqual(400);
  });

  it("erreur apparue après la carte sous le même garde-fou : refus, puis nouvelle carte qui la nomme", async () => {
    const site = await mkSite();
    const pageUrl = `https://${site.domain}/`;
    const audit = await prisma().siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "MANUAL", startedAt: NOW, finishedAt: NOW } });
    const page = await prisma().auditPage.create({ data: { auditId: audit.id, url: pageUrl, statusCode: 200 } });
    const erreur = (checkId: string) => prisma().auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId, severity: "ERROR" } });
    await erreur("title-missing");
    const reco = await mkReco(site.id, { source: "AUDIT", sourceRef: "title-missing", pageUrl });
    const gh = installerGithub();
    const annonce = async () => {
      const refus = (await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx())).refus;
      return { commitAttendu: C12, gardeFousAcceptes: ["PREVIEW_MANQUANTE"], empreinteErreurs: empreinteAnnoncee(refus?.message) };
    };
    const acceptees = await annonce();
    expect((await evaluerConfirmation(outilChat, ent(reco.id, acceptees) as never, ctx())).confirmer).toBe(true);

    await erreur("canonical-to-noindex");
    const r = await fusionner(reco.id, ctx(null, 0), acceptees);
    expect(r.ok).toBe(false);
    expect(r.texteModele).toMatch(/redemandez/);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
    // L'ancien accord n'ouvre plus de carte ; la nouvelle carte nomme l'erreur apparue, et son accord suffit.
    expect((await evaluerConfirmation(outilChat, ent(reco.id, acceptees) as never, ctx())).refus?.code).toBe("ENTREES_INVALIDES");
    const nouvelles = await annonce();
    const carte = await evaluerConfirmation(outilChat, ent(reco.id, nouvelles) as never, ctx());
    expect(carte.confirmer).toBe(true);
    expect(carte.resume).toMatch(/anoni/);
    expect((await fusionner(reco.id, ctx(null, 0), nouvelles)).ok).toBe(true);
  });

  it("cas normal : commitAttendu facultatif, mais refus s'il ne correspond pas au commit courant", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    const bon = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: SHA.slice(0, 12) }) as never, ctx());
    expect(bon.refus).toBeNull();
    expect(bon.confirmer).toBe(false);
    const mauvais = await evaluerConfirmation(outilChat, ent(reco.id, { commitAttendu: SHA2.slice(0, 12) }) as never, ctx());
    expect(mauvais.refus?.message).toMatch(/PR a changé/);
    const r = await fusionner(reco.id, ctx(), { commitAttendu: SHA2.slice(0, 12) });
    expect(r.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
  });
});

describe("fusionner_pr : périmètre et état qui change", () => {
  it("site hors du périmètre de la conversation : refusé", async () => {
    const a = await mkSite();
    const b = await mkSite("acme/autre");
    const reco = await mkReco(a.id);
    const gh = installerGithub();
    const ev = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx(b.id));
    expect(ev.refus?.code).toBe("NON_AUTORISE");
    const r = await fusionner(reco.id, ctx(b.id));
    expect(r.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
  });

  it("recommandation inconnue : introuvable", async () => {
    installerGithub();
    const ev = await evaluerConfirmation(outilChat, ent("inconnue") as never, ctx());
    expect(ev.refus?.code).toBe("INTROUVABLE");
  });

  it("CI devenue rouge entre la décision et l'exécution : refus, rien de fusionné", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    const ev = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(ev.confirmer).toBe(false);
    gh.getPullRequest.mockResolvedValue(liveOk({ checks: "FAILURE" }));
    const r = await fusionner(reco.id);
    expect(r.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
  });

  it("verdict devenu défavorable entre la décision (sans carte) et l'exécution : pas de fusion sans accord", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    const ev = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(ev.confirmer).toBe(false);
    await etat.patchRecState(reco.id, { verifyVerdict: "REFUS" });
    const r = await fusionner(reco.id, ctx(null, null));
    expect(r.ok).toBe(false);
    expect(r.texteModele).toMatch(/redemandez/);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
  });

  it("commit de tête déplacé entre la décision et l'exécution : la fusion est épinglée sur le nouveau commit, sans verdict valable donc refusée sans accord", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    const ev = await evaluerConfirmation(outilChat, ent(reco.id) as never, ctx());
    expect(ev.confirmer).toBe(false);
    gh.getPullRequest.mockResolvedValue(liveOk({ headSha: SHA2 }));
    const r = await fusionner(reco.id, ctx(null, null));
    expect(r.ok).toBe(false);
    expect(gh.mergePullRequest).not.toHaveBeenCalled();
  });

  it("aucun numéro de PR ni dépôt libre : les entrées en trop sont ignorées, seule la PR de la recommandation est fusionnée", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id);
    const gh = installerGithub();
    const r = await fusionner(reco.id, ctx(), { numeroPr: 99, depot: "autre/depot" });
    expect(r.ok).toBe(true);
    expect(gh.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(gh.mergePullRequest).toHaveBeenCalledWith("acme/exemple", 7, { sha: SHA, method: "squash" });
    expect(gh.getPullRequest).not.toHaveBeenCalledWith("autre/depot", expect.anything());
  });
});
