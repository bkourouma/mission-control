import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LanceurDevis, LancementContexte, LancementSortie } from "@/lib/seo/superviseur/centre/lanceurs/types";
import { evaluerConfirmation, lancerOutil, type ContexteOutil } from "../contrat";
import { monterBaseTemporaire, contexteTest, type BaseTemporaire } from "./test-support";

// Le premier appel charge tous les lanceurs du centre : 18 à 27 s sur une machine chargée.
vi.setConfig({ testTimeout: 60_000 });

/**
 * Outils `devis_action` et `lancer_action` contre une VRAIE base SQLite temporaire. Les services externes sont simulés :
 * file d'audit, relevé de positions et agent SEO (aucun appel réseau, aucune dépense réelle).
 */

const audit = vi.hoisted(() => ({
  avant: null as null | (() => Promise<{ status: 400 | 409; message: string; code?: string } | null>),
  creer: null as null | (() => Promise<string>),
}));
vi.mock("@/lib/seo/audit/job-queue", () => ({
  enqueueAudit: vi.fn(async () => {
    const refus = audit.avant ? await audit.avant() : null;
    if (refus) return { ok: false, ...refus };
    return { ok: true, audit: { id: await audit.creer!() } };
  }),
}));

const positions = vi.hoisted(() => ({
  devis: null as unknown as (siteId: string) => Promise<LanceurDevis>,
  lancer: null as unknown as (ctx: LancementContexte) => Promise<LancementSortie>,
}));
vi.mock("@/lib/seo/superviseur/centre/lanceurs/positions", () => ({
  lanceurPositions: {
    actionId: "POSITIONS_RELEVE",
    devis: (siteId: string) => positions.devis(siteId),
    lancer: (ctx: LancementContexte) => positions.lancer(ctx),
  },
}));

const agent = vi.hoisted(() => ({
  devis: null as unknown as (siteId: string) => Promise<LanceurDevis>,
  lancer: null as unknown as (ctx: LancementContexte) => Promise<LancementSortie>,
}));
vi.mock("@/lib/seo/superviseur/centre/lanceurs/agent-seo", () => ({
  lanceurAgentSeo: {
    actionId: "AGENT_SEO",
    devis: (siteId: string) => agent.devis(siteId),
    lancer: (ctx: LancementContexte) => agent.lancer(ctx),
  },
}));

let base: BaseTemporaire;
let outils: typeof import("./centre");
let registre: typeof import("../registre");

beforeAll(async () => {
  base = await monterBaseTemporaire("chat-centre");
  outils = await import("./centre");
  registre = await import("../registre");
}, 300_000);

afterAll(async () => {
  await base?.nettoyer();
});

let siteA: { id: string };
let siteB: { id: string };
let siteArchive: { id: string };
const lancerPositions = vi.fn();
const lancerAgent = vi.fn();
let coutPositions: Record<string, number | null>;

const ctx = (options: { siteId?: string | null; plafond?: number | null; confirme?: boolean } = {}): ContexteOutil =>
  contexteTest(base.db.prisma, { siteId: options.siteId ?? null, plafondConfirmeUsd: options.plafond ?? null, confirme: options.confirme });

beforeEach(async () => {
  const p = base.db.prisma;
  await p.seoCentreExecution.deleteMany();
  await p.siteAudit.deleteMany();
  await p.site.deleteMany();
  siteA = await p.site.create({ data: { name: "Site A", domain: "a.test", scopeValue: "a.test" } });
  siteB = await p.site.create({ data: { name: "Site B", domain: "b.test", scopeValue: "b.test" } });
  siteArchive = await p.site.create({ data: { name: "Archivé", domain: "c.test", scopeValue: "c.test", archivedAt: new Date() } });

  audit.avant = null;
  audit.creer = async () => (await p.siteAudit.create({ data: { siteId: siteA.id, status: "QUEUED", trigger: "MANUAL" } })).id;

  lancerPositions.mockReset();
  lancerPositions.mockImplementation(async (c: LancementContexte): Promise<LancementSortie> => ({ statut: "EN_FILE", refId: `run-${c.siteId}`, message: "Relevé mis en file." }));
  coutPositions = {};
  positions.devis = async (siteId) => ({ coutUsd: siteId in coutPositions ? coutPositions[siteId]! : 0.12, detail: "10 mots-clés", disponible: true });
  positions.lancer = (c) => lancerPositions(c);

  lancerAgent.mockReset();
  lancerAgent.mockResolvedValue({ statut: "EN_FILE", refId: "agent-1" });
  agent.devis = async () => ({ coutUsd: null, detail: "Analyse par Claude", disponible: true });
  agent.lancer = (c) => lancerAgent(c);
});

describe("intégrité", () => {
  it("les deux outils respectent le contrat du registre", () => {
    expect(registre.verifierIntegrite([outils.devisActionCentre, outils.lancerActionCentre])).toEqual([]);
    expect(outils.devisActionCentre.genre).toBe("LECTURE");
    expect(outils.lancerActionCentre.genre).toBe("ECRITURE");
  });
});

describe("lancer_action : action gratuite", () => {
  it("part sans confirmation et journalise une exécution MANUEL EN_FILE", async () => {
    const entrees = { actionId: "AUDIT_TECHNIQUE" as const, siteIds: [siteA.id] };
    const ev = await evaluerConfirmation(outils.lancerActionCentre, entrees, ctx());
    expect(ev).toMatchObject({ confirmer: false, coutEstimeUsd: 0, refus: null, siteId: siteA.id });

    const r = await lancerOutil(outils.lancerActionCentre, entrees, ctx());
    expect(r.ok).toBe(true);
    const lignes = await base.db.prisma.seoCentreExecution.findMany();
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ siteId: siteA.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", status: "EN_FILE" });
    expect(r.texteModele).toContain("EN_FILE");
    expect(r.texteModele).toContain(`/seo/${siteA.id}`);
    expect(r.coutReelUsd).toBeNull();
  });
});

describe("lancer_action : action payante", () => {
  const entrees = () => ({ actionId: "POSITIONS_RELEVE" as const, siteIds: [siteA.id] });

  it("demande confirmation avec le montant et ne lance rien avant la confirmation", async () => {
    const ev = await evaluerConfirmation(outils.lancerActionCentre, entrees(), ctx());
    expect(ev.confirmer).toBe(true);
    expect(ev.coutEstimeUsd).toBeCloseTo(0.12, 6);
    expect(ev.resume).toContain("0,12 $");
    expect(lancerPositions).not.toHaveBeenCalled();
    expect(await base.db.prisma.seoCentreExecution.count()).toBe(0);
  });

  it("lance avec le plafond confirmé et renvoie le coût engagé", async () => {
    const r = await lancerOutil(outils.lancerActionCentre, entrees(), ctx({ plafond: 0.12 }));
    expect(r.ok).toBe(true);
    expect(lancerPositions).toHaveBeenCalledTimes(1);
    expect(r.coutReelUsd).toBeCloseTo(0.12, 6);
    expect(r.plafondDepasse).toBe(false);
  });

  it("sans confirmation (plafond null) : refus, aucun lancement ni dépense", async () => {
    const r = await lancerOutil(outils.lancerActionCentre, entrees(), ctx({ plafond: null }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(["PLAFOND", "DEVIS_REQUIS"]).toContain(r.code);
    expect(lancerPositions).not.toHaveBeenCalled();
    expect(await base.db.prisma.seoCentreExecution.count()).toBe(0);
  });

  it("devis qui monte de 0,12 à 0,50 après confirmation : PLAFOND, rien lancé", async () => {
    coutPositions[siteA.id] = 0.5;
    const r = await lancerOutil(outils.lancerActionCentre, entrees(), ctx({ plafond: 0.12 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("PLAFOND");
    expect(lancerPositions).not.toHaveBeenCalled();
  });

  it("deux sites à 0,10 $ pour un plafond de 0,15 $ : le premier part, le second est refusé", async () => {
    coutPositions[siteA.id] = 0.1;
    coutPositions[siteB.id] = 0.1;
    const e = { actionId: "POSITIONS_RELEVE" as const, siteIds: [siteA.id, siteB.id] };
    const ev = await evaluerConfirmation(outils.lancerActionCentre, e, ctx());
    expect(ev.coutEstimeUsd).toBeCloseTo(0.2, 6);
    expect(ev.siteId).toBeNull();

    const r = await lancerOutil(outils.lancerActionCentre, e, ctx({ plafond: 0.15 }));
    expect(r.ok).toBe(true);
    expect(lancerPositions).toHaveBeenCalledTimes(1);
    expect(lancerPositions.mock.calls[0]![0]).toMatchObject({ siteId: siteA.id });
    expect(r.coutReelUsd).toBeCloseTo(0.1, 6);
    expect(r.texteModele).toContain("PLAFOND");
    expect(r.ok && r.resume).toContain("1 refusé");
  });

  it("devis indisponible : confirmation, coût inconnu, résumé explicite ; l'exécution échoue INDISPONIBLE", async () => {
    positions.devis = async () => ({ coutUsd: null, disponible: false, raison: "Aucun mot-clé suivi." });
    const ev = await evaluerConfirmation(outils.lancerActionCentre, entrees(), ctx());
    expect(ev.confirmer).toBe(true);
    expect(ev.coutEstimeUsd).toBeNull();
    expect(ev.resume).toContain("Aucun mot-clé suivi");
    const r = await lancerOutil(outils.lancerActionCentre, entrees(), ctx({ plafond: 1 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INDISPONIBLE");
    expect(lancerPositions).not.toHaveBeenCalled();
  });

  it("devis non estimable : confirmation, résumé dit que le service refusera par prudence", async () => {
    coutPositions[siteA.id] = null;
    const ev = await evaluerConfirmation(outils.lancerActionCentre, entrees(), ctx());
    expect(ev).toMatchObject({ confirmer: true, coutEstimeUsd: null });
    expect(ev.resume).toContain("rien ne sera dépensé");
    const r = await lancerOutil(outils.lancerActionCentre, entrees(), ctx({ plafond: 1 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("PLAFOND");
  });
});

describe("lancer_action : agent SEO", () => {
  it("coût non estimable : toujours confirmé, résumé clair ; jamais lancé par l'évaluation", async () => {
    const e = { actionId: "AGENT_SEO" as const, siteIds: [siteA.id] };
    const ev = await evaluerConfirmation(outils.lancerActionCentre, e, ctx());
    expect(ev).toMatchObject({ confirmer: true, coutEstimeUsd: null });
    expect(ev.resume).toContain("pas estimable");
    expect(ev.resume).toContain("pull requests");
    expect(ev.resume.length).toBeLessThanOrEqual(400);
    expect(lancerAgent).not.toHaveBeenCalled();
    const r = await lancerOutil(outils.lancerActionCentre, e, ctx({ plafond: 0 }));
    expect(r.ok).toBe(true);
    expect(lancerAgent).toHaveBeenCalledTimes(1);
  });

  it("appel direct non confirmé (confirme: false) : refusé, ni devis ni lancement, même avec un plafond", async () => {
    const e = { actionId: "AGENT_SEO" as const, siteIds: [siteA.id] };
    for (const c of [ctx({ confirme: false }), ctx({ plafond: 5, confirme: false })]) {
      const r = await lancerOutil(outils.lancerActionCentre, e, c);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("DEVIS_REQUIS");
    }
    expect(lancerAgent).not.toHaveBeenCalled();
  });
});

describe("lancer_action : refus et périmètre", () => {
  it("DEJA_EN_COURS : le rejeu ne crée pas de second lancement ni de doublon de journal", async () => {
    audit.avant = async () =>
      (await base.db.prisma.siteAudit.count()) > 0 ? { status: 409, message: "Un audit est déjà en cours ou en file pour ce site.", code: "AUDIT_ALREADY_RUNNING" } : null;
    const e = { actionId: "AUDIT_TECHNIQUE" as const, siteIds: [siteA.id] };
    expect((await lancerOutil(outils.lancerActionCentre, e, ctx())).ok).toBe(true);
    const r = await lancerOutil(outils.lancerActionCentre, e, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("DEJA_EN_COURS");
    expect(await base.db.prisma.seoCentreExecution.count()).toBe(1);
    expect(await base.db.prisma.siteAudit.count()).toBe(1);
  });

  it("site inconnu : INTROUVABLE sans recopier l'identifiant", async () => {
    const ev = await evaluerConfirmation(outils.lancerActionCentre, { actionId: "AUDIT_TECHNIQUE", siteIds: ["site-fantome-123"] }, ctx());
    expect(ev.refus?.code).toBe("INTROUVABLE");
    expect(ev.refus?.message).not.toContain("site-fantome-123");
  });

  it("site archivé : INDISPONIBLE", async () => {
    const r = await lancerOutil(outils.lancerActionCentre, { actionId: "AUDIT_TECHNIQUE", siteIds: [siteArchive.id] }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INDISPONIBLE");
    expect(await base.db.prisma.seoCentreExecution.count()).toBe(0);
  });

  it("site hors du périmètre de la conversation : NON_AUTORISE", async () => {
    const e = { actionId: "AUDIT_TECHNIQUE" as const, siteIds: [siteB.id] };
    const ev = await evaluerConfirmation(outils.lancerActionCentre, e, ctx({ siteId: siteA.id }));
    expect(ev.refus?.code).toBe("NON_AUTORISE");
    const r = await lancerOutil(outils.lancerActionCentre, e, ctx({ siteId: siteA.id }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("NON_AUTORISE");
  });

  it("siteIds null : utilise le site de la conversation ; sans site : ENTREES_INVALIDES", async () => {
    const e = { actionId: "AUDIT_TECHNIQUE" as const, siteIds: null };
    const ev = await evaluerConfirmation(outils.lancerActionCentre, e, ctx({ siteId: siteA.id }));
    expect(ev).toMatchObject({ confirmer: false, siteId: siteA.id });
    expect((await lancerOutil(outils.lancerActionCentre, e, ctx({ siteId: siteA.id }))).ok).toBe(true);
    expect((await base.db.prisma.seoCentreExecution.findFirstOrThrow()).siteId).toBe(siteA.id);

    const sans = await evaluerConfirmation(outils.lancerActionCentre, e, ctx());
    expect(sans.refus?.code).toBe("ENTREES_INVALIDES");
  });
});

describe("devis_action", () => {
  const lire = async (e: { actionId: "AUDIT_TECHNIQUE" | "POSITIONS_RELEVE" | "AGENT_SEO"; siteIds: string[] | null }, c = ctx()) => {
    const r = await lancerOutil(outils.devisActionCentre, e, c);
    expect(r.ok).toBe(true);
    const m = /\{[\s\S]*\}/.exec(r.texteModele);
    return { r, donnees: JSON.parse(m![0]) as Record<string, unknown> & { sites: Array<Record<string, unknown>> } };
  };

  it("gratuit : total 0, pas de confirmation", async () => {
    const { donnees } = await lire({ actionId: "AUDIT_TECHNIQUE", siteIds: [siteA.id] });
    expect(donnees).toMatchObject({ gratuit: true, confirmationRequise: false, totalUsd: 0, nonEstimables: 0, indisponibles: 0 });
  });

  it("payant : total et détail par site", async () => {
    coutPositions[siteA.id] = 0.1;
    coutPositions[siteB.id] = 0.25;
    const { donnees, r } = await lire({ actionId: "POSITIONS_RELEVE", siteIds: [siteA.id, siteB.id] });
    expect(donnees.totalUsd as number).toBeCloseTo(0.35, 6);
    expect(donnees).toMatchObject({ gratuit: false, confirmationRequise: true });
    expect(donnees.sites.map((s) => [s.nom, s.coutUsd])).toEqual([["Site A", 0.1], ["Site B", 0.25]]);
    expect((r as { resume: string }).resume).toContain("0,35 $");
    expect(lancerPositions).not.toHaveBeenCalled();
  });

  it("indisponible : raison renvoyée, total null", async () => {
    positions.devis = async () => ({ coutUsd: null, disponible: false, raison: "Aucun mot-clé suivi." });
    const { donnees, r } = await lire({ actionId: "POSITIONS_RELEVE", siteIds: [siteA.id] });
    expect(donnees).toMatchObject({ totalUsd: null, indisponibles: 1 });
    expect(donnees.sites[0]).toMatchObject({ disponible: false, raison: "Aucun mot-clé suivi." });
    expect((r as { resume: string }).resume).toContain("indisponible");
  });

  it("non estimable : total null et compteur", async () => {
    const { donnees } = await lire({ actionId: "AGENT_SEO", siteIds: [siteA.id] });
    expect(donnees).toMatchObject({ totalUsd: null, nonEstimables: 1, indisponibles: 0, confirmationRequise: true });
  });

  it("siteIds null sans site de conversation : ENTREES_INVALIDES", async () => {
    const r = await lancerOutil(outils.devisActionCentre, { actionId: "AUDIT_TECHNIQUE", siteIds: null }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("ENTREES_INVALIDES");
  });
});
