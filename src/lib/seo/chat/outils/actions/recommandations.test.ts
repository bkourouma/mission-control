import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluerConfirmation, lancerOutil, type ContexteOutil, type OutilChat } from "../contrat";
import { contexteTest, HORLOGE_TEST, monterBaseTemporaire, type BaseTemporaire } from "./test-support";

/** Aucun appel réseau : la fermeture d'une pull request GitHub est simulée. */
const closePullRequest = vi.hoisted(() => vi.fn(async () => ({ closed: true, alreadyClosed: false, merged: false })));
vi.mock("@/lib/seo/superviseur/github", () => ({ closePullRequest }));

let base: BaseTemporaire;
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let outils: typeof import("./recommandations");
let evalAuto: typeof import("@/lib/seo/autopilote/approbation");
let politiqueMod: typeof import("@/lib/seo/autopilote/politique");
let typesAuto: typeof import("@/lib/seo/autopilote/types");

beforeAll(async () => {
  base = await monterBaseTemporaire("chat-reco");
  ({ verifierIntegrite } = await import("../registre"));
  outils = await import("./recommandations");
  evalAuto = await import("@/lib/seo/autopilote/approbation");
  politiqueMod = await import("@/lib/seo/autopilote/politique");
  typesAuto = await import("@/lib/seo/autopilote/types");
}, 300_000);

afterAll(async () => {
  await base?.nettoyer();
});

const prisma = () => base.db.prisma;

beforeEach(async () => {
  closePullRequest.mockClear();
  await prisma().seoActionRun.deleteMany();
  await prisma().seoRecommendation.deleteMany();
  await prisma().projectRepo.deleteMany();
  await prisma().project.deleteMany();
  await prisma().site.deleteMany();
});

const mkSite = (domain = "exemple.com", archive = false) =>
  prisma().site.create({ data: { name: domain, domain, scopeValue: domain, archivedAt: archive ? new Date() : null } });

const ctx = (siteId: string | null = null): ContexteOutil => contexteTest(prisma(), { siteId });

const entreesCreation = (siteId: string, over: Record<string, unknown> = {}) => ({
  siteId,
  titre: "Ajouter une page tarifs",
  detail: "Créer la page.",
  justification: "Demandée par les visiteurs.",
  genre: "EXTERNAL_MANUAL" as const,
  priorite: "MEDIUM" as const,
  effort: "SMALL" as const,
  pageUrl: "/tarifs",
  ...over,
});

async function creer(siteId: string, over: Record<string, unknown> = {}, contexte = ctx()) {
  return lancerOutil(outils.creerRecommandation as OutilChat, entreesCreation(siteId, over), contexte);
}

const ligne = (id: string) => prisma().seoRecommendation.findUniqueOrThrow({ where: { id } });

async function mkReco(siteId: string, over: Record<string, unknown> = {}) {
  return prisma().seoRecommendation.create({
    data: { siteId, source: "AUDIT", fingerprint: "fp-" + Math.random(), title: "Titre existant", kind: "EXTERNAL_MANUAL", status: "PROPOSED", ...over },
  });
}

/** Extrait l'identifiant d'une recommandation dans le texte renvoyé au modèle. */
const idDans = (texte: string): string => /"recommandationId":\s*"([^"]+)"/.exec(texte)![1]!;

describe("intégrité", () => {
  it("les 4 outils respectent le contrat", () => {
    expect(
      verifierIntegrite([outils.creerRecommandation, outils.rejeterRecommandation, outils.rouvrirRecommandation, outils.marquerRecommandationFaite]),
    ).toEqual([]);
  });
});

describe("creer_recommandation", () => {
  it("crée en PROPOSED, source CHAT, genre respecté, sans confirmation", async () => {
    const site = await mkSite();
    const entrees = entreesCreation(site.id);
    const ev = await evaluerConfirmation(outils.creerRecommandation as OutilChat, entrees, ctx());
    expect(ev).toMatchObject({ confirmer: false, coutEstimeUsd: 0, refus: null });
    const r = await creer(site.id);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.resume).toContain("elle ne part jamais seule");
    const rows = await prisma().seoRecommendation.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: "CHAT",
      kind: "EXTERNAL_MANUAL",
      status: "PROPOSED",
      priority: "MEDIUM",
      effort: "SMALL",
      pageUrl: "/tarifs",
      decidedAt: null,
    });
    expect(rows[0]!.rationale).toBe("Proposée depuis la discussion avec le superviseur. Demandée par les visiteurs.");
  });

  it("rejouer le même titre et la même page ne crée pas de doublon", async () => {
    const site = await mkSite();
    await creer(site.id);
    const r2 = await creer(site.id);
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.texteModele).toContain('"created":false');
    const rows = await prisma().seoRecommendation.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.seenCount).toBe(2);
  });

  it("un titre différent crée une deuxième ligne", async () => {
    const site = await mkSite();
    await creer(site.id);
    await creer(site.id, { titre: "Autre sujet important" });
    expect(await prisma().seoRecommendation.count()).toBe(2);
  });

  it("borne les textes très longs et met le titre sur une ligne", async () => {
    const site = await mkSite();
    const r = await creer(site.id, { titre: "Titre\navec\r\nretours  ", detail: "d".repeat(4000), justification: "j".repeat(2000) });
    expect(r.ok).toBe(true);
    const row = (await prisma().seoRecommendation.findMany())[0]!;
    expect(row.title).toBe("Titre avec retours");
    expect(row.detail.length).toBeLessThanOrEqual(4000);
    expect(row.rationale.length).toBeLessThanOrEqual(2000);
  });

  it("site inconnu : INTROUVABLE ; site archivé : INDISPONIBLE", async () => {
    const inconnu = await creer("site-inexistant");
    expect(inconnu).toMatchObject({ ok: false, code: "INTROUVABLE" });
    const archive = await mkSite("archive.com", true);
    expect(await creer(archive.id)).toMatchObject({ ok: false, code: "INDISPONIBLE" });
    expect(await prisma().seoRecommendation.count()).toBe(0);
  });

  it("hors du périmètre de la conversation : NON_AUTORISE", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const entrees = entreesCreation(b.id);
    const ev = await evaluerConfirmation(outils.creerRecommandation as OutilChat, entrees, ctx(a.id));
    expect(ev.refus?.code).toBe("NON_AUTORISE");
    expect(await creer(b.id, {}, ctx(a.id))).toMatchObject({ ok: false, code: "NON_AUTORISE" });
    expect(await prisma().seoRecommendation.count()).toBe(0);
  });

  it("recommandation rejetée puis recréée : pas rouverte, message explicite", async () => {
    const site = await mkSite();
    const r1 = await creer(site.id);
    const id = idDans(r1.texteModele);
    await prisma().seoRecommendation.update({ where: { id }, data: { status: "DISMISSED" } });
    const r2 = await creer(site.id);
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.resume).toContain("déjà existante");
      expect(r2.resume).toContain("Rejetée");
      expect(r2.texteModele).toContain('"created":false');
    }
    expect((await ligne(id)).status).toBe("DISMISSED");
    expect(await prisma().seoRecommendation.count()).toBe(1);
  });

  it("jamais approuvée seule", async () => {
    const site = await mkSite();
    const r = await creer(site.id, { genre: "CODE", priorite: "HIGH", effort: "SMALL" });
    const row = await ligne(idDans(r.texteModele));
    expect(row.status).toBe("PROPOSED");
    expect(row.decidedAt).toBeNull();

    // Même avec une politique qui autorise CHAT, le pilote automatique refuse (règle SOURCE_NOT_ALLOWED).
    const globale = { ...typesAuto.AUTOPILOT_POLICY_DEFAULTS, currentAuthMode: null, authSwitchedAt: null, updatedBy: null, updatedAt: null };
    const politique = {
      ...politiqueMod.mergePolicy(globale as never, null, { siteId: site.id, repoLinked: true }),
      autoApproveSources: ["AUDIT", "CHAT"] as never,
    };
    const decision = evalAuto.evaluateAutoApproval({
      rec: { id: row.id, siteId: row.siteId, kind: "CODE", source: row.source as "CHAT", priority: "HIGH", effort: "SMALL", status: "PROPOSED" },
      policy: politique,
      counters: { approvedToday: 0, openPrs: 0, siteSpendUsd: 0, globalSpendUsd: 0 },
      state: null,
      reopenedByUser: false,
    } as never);
    expect(decision).toMatchObject({ approve: false, rule: "SOURCE_NOT_ALLOWED" });
  });
});

describe("rejeter_recommandation", () => {
  const outil = () => outils.rejeterRecommandation as OutilChat;

  it("sans pull request : pas de confirmation, rejet avec motif, réversible", async () => {
    const site = await mkSite();
    const rec = await mkReco(site.id);
    const entrees = { recommandationId: rec.id, motif: "Hors sujet" };
    const ev = await evaluerConfirmation(outil(), entrees, ctx());
    expect(ev).toMatchObject({ confirmer: false, coutEstimeUsd: 0, siteId: site.id });
    const r = await lancerOutil(outil(), entrees, ctx());
    expect(r.ok).toBe(true);
    expect(await ligne(rec.id)).toMatchObject({ status: "DISMISSED", dismissReason: "Hors sujet" });
    expect(closePullRequest).not.toHaveBeenCalled();

    const rouvre = await lancerOutil(outils.rouvrirRecommandation as OutilChat, { recommandationId: rec.id }, ctx());
    expect(rouvre.ok).toBe(true);
    expect(await ligne(rec.id)).toMatchObject({ status: "PROPOSED", dismissReason: null });
  });

  it("avec pull request ouverte : confirmation exigée, rien de fermé avant l'exécution", async () => {
    const site = await mkSite();
    const projet = await prisma().project.create({ data: { name: "P" } });
    await prisma().projectRepo.create({ data: { projectId: projet.id, fullName: "acme/site", siteId: site.id } });
    const rec = await mkReco(site.id, { kind: "CODE", status: "PR_OPEN", prUrl: "https://github.com/acme/site/pull/12", prNumber: 12, prState: "OPEN" });
    const entrees = { recommandationId: rec.id, motif: null };
    const ev = await evaluerConfirmation(outil(), entrees, ctx());
    expect(ev.confirmer).toBe(true);
    expect(ev.coutEstimeUsd).toBe(0);
    expect(ev.resume).toContain("pull request n°12 sera fermée");
    expect(closePullRequest).not.toHaveBeenCalled();
    expect((await ligne(rec.id)).status).toBe("PR_OPEN");

    const r = await lancerOutil(outil(), entrees, ctx());
    expect(r.ok).toBe(true);
    expect(closePullRequest).toHaveBeenCalledTimes(1);
    expect(await ligne(rec.id)).toMatchObject({ status: "DISMISSED", prState: "CLOSED" });
    if (r.ok) expect(r.texteModele).toContain('"prFermee":true');
  });

  it("introuvable : INTROUVABLE ; hors périmètre : NON_AUTORISE", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const rec = await mkReco(b.id);
    const ev = await evaluerConfirmation(outil(), { recommandationId: "nulle-part", motif: null }, ctx());
    expect(ev.refus?.code).toBe("INTROUVABLE");
    expect(await lancerOutil(outil(), { recommandationId: "nulle-part", motif: null }, ctx())).toMatchObject({ ok: false, code: "INTROUVABLE" });
    const evHors = await evaluerConfirmation(outil(), { recommandationId: rec.id, motif: null }, ctx(a.id));
    expect(evHors.refus?.code).toBe("NON_AUTORISE");
    expect(await lancerOutil(outil(), { recommandationId: rec.id, motif: null }, ctx(a.id))).toMatchObject({ ok: false, code: "NON_AUTORISE" });
    expect((await ligne(rec.id)).status).toBe("PROPOSED");
  });
});

describe("rouvrir_recommandation", () => {
  const outil = () => outils.rouvrirRecommandation as OutilChat;

  it("DISMISSED devient PROPOSED sans approbation", async () => {
    const site = await mkSite();
    const rec = await mkReco(site.id, { status: "DISMISSED", dismissReason: "non" });
    const r = await lancerOutil(outil(), { recommandationId: rec.id }, ctx());
    expect(r.ok).toBe(true);
    expect(await ligne(rec.id)).toMatchObject({ status: "PROPOSED", dismissReason: null });
  });

  it("une recommandation en cours (CODE) n'est pas rouvrable : INDISPONIBLE", async () => {
    const site = await mkSite();
    const rec = await mkReco(site.id, { kind: "CODE", status: "IN_PROGRESS" });
    expect(await lancerOutil(outil(), { recommandationId: rec.id }, ctx())).toMatchObject({ ok: false, code: "INDISPONIBLE" });
    expect((await ligne(rec.id)).status).toBe("IN_PROGRESS");
  });

  it("introuvable et hors périmètre", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const rec = await mkReco(b.id, { status: "DISMISSED" });
    expect(await lancerOutil(outil(), { recommandationId: "nulle-part" }, ctx())).toMatchObject({ ok: false, code: "INTROUVABLE" });
    expect(await lancerOutil(outil(), { recommandationId: rec.id }, ctx(a.id))).toMatchObject({ ok: false, code: "NON_AUTORISE" });
    expect((await ligne(rec.id)).status).toBe("DISMISSED");
  });
});

describe("marquer_recommandation_faite", () => {
  const outil = () => outils.marquerRecommandationFaite as OutilChat;

  it("exige toujours une confirmation, puis passe DONE avec une exécution journalisée", async () => {
    const site = await mkSite();
    const rec = await mkReco(site.id, { title: "Appeler l'annuaire", status: "APPROVED" });
    const entrees = { recommandationId: rec.id };
    const ev = await evaluerConfirmation(outil(), entrees, ctx());
    expect(ev).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null });
    expect(ev.resume).toContain("Appeler l'annuaire");
    expect(ev.resume).toContain("définitivement");
    expect((await ligne(rec.id)).status).toBe("APPROVED");

    const r = await lancerOutil(outil(), entrees, contexteTest(prisma(), { maintenant: () => HORLOGE_TEST }));
    expect(r.ok).toBe(true);
    expect(await ligne(rec.id)).toMatchObject({ status: "DONE" });
    const runs = await prisma().seoActionRun.findMany({ where: { recommendationId: rec.id } });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("SUCCEEDED");
  });

  it("rejouer après DONE : échec propre", async () => {
    const site = await mkSite();
    const rec = await mkReco(site.id, { status: "APPROVED" });
    await lancerOutil(outil(), { recommandationId: rec.id }, ctx());
    expect(await lancerOutil(outil(), { recommandationId: rec.id }, ctx())).toMatchObject({ ok: false, code: "INDISPONIBLE" });
    const ev = await evaluerConfirmation(outil(), { recommandationId: rec.id }, ctx());
    expect(ev.refus?.code).toBe("INDISPONIBLE");
  });

  it("refus avant confirmation : genre CODE, mauvais statut, introuvable, hors périmètre", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const code = await mkReco(a.id, { kind: "CODE", status: "APPROVED" });
    const propose = await mkReco(a.id, { status: "PROPOSED" });
    const autre = await mkReco(b.id, { status: "APPROVED" });
    expect((await evaluerConfirmation(outil(), { recommandationId: code.id }, ctx())).refus?.code).toBe("INDISPONIBLE");
    const evStatut = await evaluerConfirmation(outil(), { recommandationId: propose.id }, ctx());
    expect(evStatut.refus?.code).toBe("INDISPONIBLE");
    expect(evStatut.refus?.message).toContain("À examiner");
    expect((await evaluerConfirmation(outil(), { recommandationId: "nulle-part" }, ctx())).refus?.code).toBe("INTROUVABLE");
    expect((await evaluerConfirmation(outil(), { recommandationId: autre.id }, ctx(a.id))).refus?.code).toBe("NON_AUTORISE");
    expect(await lancerOutil(outil(), { recommandationId: autre.id }, ctx(a.id))).toMatchObject({ ok: false, code: "NON_AUTORISE" });
    expect((await ligne(autre.id)).status).toBe("APPROVED");
  });
});
