import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil } from "../contrat";
import { contexteTest, monterBaseTemporaire, type BaseTemporaire } from "./test-support";

// Le premier appel charge tous les lanceurs du centre : 18 à 27 s sur une machine chargée.
vi.setConfig({ testTimeout: 60_000 });

let base: BaseTemporaire;
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let outil: typeof import("./automatisation").reglerAutomatisation;
let acteurs: typeof import("./automatisation");

beforeAll(async () => {
  base = await monterBaseTemporaire("chat-regler-auto");
  ({ verifierIntegrite } = await import("../registre"));
  acteurs = await import("./automatisation");
  outil = acteurs.reglerAutomatisation;
}, 300_000);

afterAll(async () => {
  await base?.nettoyer();
});

beforeEach(async () => {
  await base.db.prisma.seoCentreRegle.deleteMany();
  await base.db.prisma.site.deleteMany();
});

let n = 0;
async function creerSite(archive = false) {
  n += 1;
  return base.db.prisma.site.create({
    data: { name: `Site ${n}`, domain: `site-${n}.exemple.com`, scopeValue: `site-${n}.exemple.com`, ...(archive ? { archivedAt: new Date() } : {}) },
  });
}

type Entrees = Parameters<typeof outil.executer>[0];
const entrees = (siteId: string, o: Partial<Entrees> = {}): Entrees => ({
  siteId,
  actionId: "POSITIONS_RELEVE",
  active: true,
  plafondUsd: null,
  intervalleHeures: null,
  relanceAuto: null,
  maxRelances: null,
  ...o,
});
const ctx = (siteId: string | null = null) => contexteTest(base.db.prisma, { siteId });
const regleDuSite = (siteId: string, actionId: string) => base.db.prisma.seoCentreRegle.findUnique({ where: { siteId_actionId: { siteId, actionId } } });
const confirmer = (e: Entrees, siteId: string | null = null) => evaluerConfirmation(outil, e, ctx(siteId));
const lancer = (e: Entrees, siteId: string | null = null) => lancerOutil(outil, e, ctx(siteId));

describe("regler_automatisation", () => {
  it("passe le contrôle d'intégrité et limite l'enum aux actions automatisables", () => {
    expect(verifierIntegrite([outil])).toEqual([]);
    expect([...acteurs.ACTIONS_AUTOMATISABLES].sort()).toEqual(
      ["AUDIT_TECHNIQUE", "BACKLINKS_RELEVE", "ORIGINALITE_PAGES", "POSITIONS_RELEVE", "VISIBILITE_IA", "VITESSE_PAGESPEED"].sort(),
    );
  });

  it("désactive une action gratuite sans confirmation, puis la réactive sans confirmation", async () => {
    const s = await creerSite();
    const off = entrees(s.id, { actionId: "AUDIT_TECHNIQUE", active: false });
    const ev = await confirmer(off);
    expect(ev.refus).toBeNull();
    expect(ev.confirmer).toBe(false);
    expect(ev.coutEstimeUsd).toBe(0);
    expect(ev.siteId).toBe(s.id);
    const r = await lancer(off);
    expect(r.ok).toBe(true);
    expect((await regleDuSite(s.id, "AUDIT_TECHNIQUE"))?.active).toBe(false);

    const on = entrees(s.id, { actionId: "AUDIT_TECHNIQUE", active: true });
    expect((await confirmer(on)).confirmer).toBe(false);
    expect((await lancer(on)).ok).toBe(true);
    expect((await regleDuSite(s.id, "AUDIT_TECHNIQUE"))?.active).toBe(true);
  });

  it("exige une confirmation pour activer une action payante, sans rien écrire avant l'exécution", async () => {
    const s = await creerSite();
    const e = entrees(s.id, { plafondUsd: 0.5, intervalleHeures: 168 });
    const ev = await confirmer(e);
    expect(ev.refus).toBeNull();
    expect(ev.confirmer).toBe(true);
    expect(ev.coutEstimeUsd).toBe(0);
    expect(ev.resume).toContain("0,50 $");
    expect(ev.resume).toContain("168 h");
    expect(ev.resume).toContain("2,143 $"); // 0,5 x 720 / 168
    expect(ev.resume.length).toBeLessThanOrEqual(400);
    expect(await base.db.prisma.seoCentreRegle.count()).toBe(0);

    const r = await lancer(e);
    expect(r.ok).toBe(true);
    const ligne = await regleDuSite(s.id, "POSITIONS_RELEVE");
    expect(ligne?.active).toBe(true);
    expect(ligne?.maxCostUsd).toBe(0.5);
    expect(ligne?.intervalHours).toBe(168);
  });

  it("refuse d'activer une action payante sans plafond, avant toute confirmation", async () => {
    const s = await creerSite();
    const ev = await confirmer(entrees(s.id));
    expect(ev.refus?.code).toBe("ENTREES_INVALIDES");
    expect(ev.refus?.message).toContain("plafond");
    expect(ev.confirmer).toBe(false);
    const r = await lancer(entrees(s.id));
    expect(r.ok).toBe(false);
    expect(await base.db.prisma.seoCentreRegle.count()).toBe(0);
  });

  it("confirme une hausse de plafond ou une fréquence accrue, pas une baisse ni une désactivation", async () => {
    const s = await creerSite();
    await lancer(entrees(s.id, { plafondUsd: 0.5, intervalleHeures: 168 }));

    const hausse = entrees(s.id, { plafondUsd: 2 });
    expect((await confirmer(hausse)).confirmer).toBe(true);
    await lancer(hausse);
    expect((await regleDuSite(s.id, "POSITIONS_RELEVE"))?.maxCostUsd).toBe(2);

    expect((await confirmer(entrees(s.id, { plafondUsd: 0.5 }))).confirmer).toBe(false);
    await lancer(entrees(s.id, { plafondUsd: 0.5 }));

    expect((await confirmer(entrees(s.id, { intervalleHeures: 24 }))).confirmer).toBe(true);
    expect((await confirmer(entrees(s.id, { intervalleHeures: 336 }))).confirmer).toBe(false);

    const coupe = entrees(s.id, { active: false });
    expect((await confirmer(coupe)).confirmer).toBe(false);
    expect((await lancer(coupe)).ok).toBe(true);
    const ligne = await regleDuSite(s.id, "POSITIONS_RELEVE");
    expect(ligne?.active).toBe(false);
    expect(ligne?.maxCostUsd).toBe(0.5);
  });

  it("confirme l'activation des relances automatiques ou l'augmentation de leur nombre sur une action payante active", async () => {
    const s = await creerSite();
    await lancer(entrees(s.id, { plafondUsd: 0.5, intervalleHeures: 168, relanceAuto: false, maxRelances: 0 }));

    const activer = entrees(s.id, { relanceAuto: true, maxRelances: 1 });
    const ev = await confirmer(activer);
    expect(ev.confirmer).toBe(true);
    expect(ev.resume).toMatch(/relance/);
    await lancer(activer);

    expect((await confirmer(entrees(s.id, { maxRelances: 3 }))).confirmer).toBe(true);
    await lancer(entrees(s.id, { maxRelances: 3 }));
    expect((await confirmer(entrees(s.id, { maxRelances: 1 }))).confirmer).toBe(false); // baisse
    expect((await confirmer(entrees(s.id, { relanceAuto: false }))).confirmer).toBe(false); // coupure
    expect((await confirmer(entrees(s.id, { intervalleHeures: 336 }))).confirmer).toBe(false); // rien de plus coûteux
  });

  it("la liste des actions automatisables écrite en dur reste alignée avec le registre du centre", async () => {
    const { CENTRE_ACTIONS } = await import("@/lib/seo/superviseur/centre/registre");
    const { CENTRE_ACTION_IDS } = await import("@/lib/seo/superviseur/centre/types");
    const attendu = CENTRE_ACTION_IDS.filter((id) => CENTRE_ACTIONS[id].automatisable);
    expect([...acteurs.ACTIONS_AUTOMATISABLES].sort()).toEqual([...attendu].sort());
  });

  it("conserve les champs null d'une règle existante", async () => {
    const s = await creerSite();
    await base.db.prisma.seoCentreRegle.create({
      data: { siteId: s.id, actionId: "AUDIT_TECHNIQUE", active: true, intervalHours: 48, autoRetry: false, maxRetries: 4 },
    });
    const r = await lancer(entrees(s.id, { actionId: "AUDIT_TECHNIQUE", active: false }));
    expect(r.ok).toBe(true);
    const ligne = await regleDuSite(s.id, "AUDIT_TECHNIQUE");
    expect(ligne).toMatchObject({ active: false, intervalHours: 48, autoRetry: false, maxRetries: 4 });
  });

  it("refuse un site inconnu, un site archivé et un site hors périmètre", async () => {
    const inconnu = await confirmer(entrees("inexistant"));
    expect(inconnu.refus?.code).toBe("INTROUVABLE");
    expect(inconnu.refus?.message).not.toContain("inexistant");

    const archive = await creerSite(true);
    expect((await confirmer(entrees(archive.id, { actionId: "AUDIT_TECHNIQUE", active: false }))).refus?.code).toBe("INDISPONIBLE");

    const a = await creerSite();
    const b = await creerSite();
    const ev = await confirmer(entrees(b.id, { actionId: "AUDIT_TECHNIQUE", active: false }), a.id);
    expect(ev.refus?.code).toBe("NON_AUTORISE");
    const r = await lancer(entrees(b.id, { actionId: "AUDIT_TECHNIQUE", active: false }), a.id);
    expect(r.ok).toBe(false);
    expect(await base.db.prisma.seoCentreRegle.count()).toBe(0);
  });

  it("refuse par le schéma une action non automatisable", () => {
    const analyse = analyserArguments(outil, { ...entrees("x"), actionId: "PASSAGE_SUPERVISEUR" });
    expect(analyse.ok).toBe(false);
    if (!analyse.ok) expect(analyse.code).toBe("ENTREES_INVALIDES");
  });

  it("ne modifie jamais la règle globale", async () => {
    const s = await creerSite();
    await lancer(entrees(s.id, { actionId: "AUDIT_TECHNIQUE", active: false }));
    await lancer(entrees(s.id, { plafondUsd: 1, intervalleHeures: 72 }));
    expect(await base.db.prisma.seoCentreRegle.count({ where: { siteId: "*" } })).toBe(0);
  });
});
