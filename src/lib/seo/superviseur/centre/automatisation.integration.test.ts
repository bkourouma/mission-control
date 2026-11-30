import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_EN_VOL } from "./automatisation-logic";
import { CENTRE_ACTIONS } from "./registre";
import type { CentreActionEtat, CentreActionId, CentreLancementEntree, CentreLancementResultat, CentreRegleEntree } from "./types";

/** Automatisation du centre de pilotage contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./automatisation");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-centre-auto-"));
  const url = toUrl(join(dir, "centre-auto.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  mod = await import("./automatisation");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  mod.reinitialiserMemoireAuto();
  await db.prisma.seoCentreExecution.deleteMany();
  await db.prisma.seoCentreRegle.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date("2026-11-10T12:00:00.000Z");
const MIN = 60_000;
const H = 3_600_000;
const avant = (ms: number, ref: Date = NOW) => new Date(ref.getTime() - ms);

const GRATUITES: CentreActionId[] = ["AUDIT_TECHNIQUE", "VITESSE_PAGESPEED", "ORIGINALITE_PAGES"];

let n = 0;
const mkSite = (archive = false) => {
  n += 1;
  return db.prisma.site.create({
    data: { name: `Site ${n}`, domain: `site-${n}.exemple.com`, scopeValue: `site-${n}.exemple.com`, ...(archive ? { archivedAt: new Date() } : {}) },
  });
};

interface ExecOpts {
  status?: string;
  trigger?: string;
  /** Il y a combien de ms l'exécution a démarré (par rapport à NOW). */
  debut: number;
  /** Il y a combien de ms elle s'est terminée ; absent = pas terminée. */
  fin?: number;
}
const mkExec = (siteId: string, actionId: CentreActionId, o: ExecOpts) =>
  db.prisma.seoCentreExecution.create({
    data: {
      siteId,
      actionId,
      trigger: o.trigger ?? "AUTO",
      status: o.status ?? "OK",
      startedAt: avant(o.debut),
      finishedAt: o.fin !== undefined ? avant(o.fin) : null,
    },
  });

const regle = (over: Partial<CentreRegleEntree> & Pick<CentreRegleEntree, "actionId">): CentreRegleEntree => ({
  siteId: null,
  active: true,
  intervalleHeures: CENTRE_ACTIONS[over.actionId].intervalleParDefautHeures,
  relanceAuto: true,
  maxRelances: 2,
  ...over,
});

/** Lanceur simulé : crée une ligne de journal EN_FILE par site (comme le vrai lanceur) et renvoie ok. */
const mkLancer = (surcharge?: (e: CentreLancementEntree, siteId: string) => Partial<CentreLancementResultat> | undefined) =>
  vi.fn(async (e: CentreLancementEntree): Promise<CentreLancementResultat[]> => {
    const sorties: CentreLancementResultat[] = [];
    for (const siteId of e.siteIds) {
      const s = surcharge?.(e, siteId);
      const base: CentreLancementResultat = { siteId, actionId: e.actionId, ok: true, statut: "EN_FILE" };
      const res = { ...base, ...s };
      if (res.ok) {
        await db.prisma.seoCentreExecution.create({
          data: { siteId, actionId: e.actionId, trigger: e.declencheur === "RELANCE" ? "RELANCE" : "AUTO", status: "EN_FILE", startedAt: NOW },
        });
      }
      sorties.push(res);
    }
    return sorties;
  });

const deps = (lancer: ReturnType<typeof mkLancer>) => ({ lancer, synchroniser: vi.fn(async () => undefined), actif: () => true });
const appels = (lancer: ReturnType<typeof mkLancer>, actionId: CentreActionId) => lancer.mock.calls.map((c) => c[0]).filter((e) => e.actionId === actionId);
const sitesLances = (lancer: ReturnType<typeof mkLancer>, actionId?: CentreActionId) =>
  lancer.mock.calls
    .map((c) => c[0])
    .filter((e) => actionId === undefined || e.actionId === actionId)
    .flatMap((e) => e.siteIds);
const ligneRegle = (siteId: string, actionId: CentreActionId) => db.prisma.seoCentreRegle.findUnique({ where: { siteId_actionId: { siteId, actionId } } });

describe("listerRegles", () => {
  it("renvoie les règles globales virtuelles des 3 actions gratuites automatisables, sans aucune ligne en base", async () => {
    const regles = await mod.listerRegles();
    expect(regles.map((r) => r.actionId).sort()).toEqual([...GRATUITES].sort());
    for (const r of regles) {
      expect(r.siteId).toBeNull();
      expect(r.active).toBe(true);
      expect(r.intervalleHeures).toBe(CENTRE_ACTIONS[r.actionId].intervalleParDefautHeures);
      expect(r.relanceAuto).toBe(true);
      expect(r.maxRelances).toBe(2);
      expect(r.maxCostUsd).toBeUndefined();
    }
    expect(regles.some((r) => ["POSITIONS_RELEVE", "VISIBILITE_IA", "BACKLINKS_RELEVE", "AGENT_SEO"].includes(r.actionId))).toBe(false);
  });

  it("ignore les règles de sites inexistants et place les règles globales avant celles des sites", async () => {
    const s = await mkSite();
    await db.prisma.seoCentreRegle.create({ data: { siteId: "site-fantome", actionId: "AUDIT_TECHNIQUE", active: true, intervalHours: 24 } });
    await mod.enregistrerRegle(regle({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", intervalleHeures: 12 }));
    const regles = await mod.listerRegles();
    expect(regles.some((r) => r.siteId === "site-fantome")).toBe(false);
    const idxSite = regles.findIndex((r) => r.siteId === s.id);
    expect(idxSite).toBeGreaterThan(-1);
    expect(regles.slice(0, idxSite).every((r) => r.siteId === null)).toBe(true);
    expect(regles.slice(idxSite).every((r) => r.siteId !== null)).toBe(true);
  });
});

describe("enregistrerRegle et supprimerRegle", () => {
  it("crée puis met à jour une règle unique par site et action, et normalise siteId nul ou « * » en « * »", async () => {
    const r1 = await mod.enregistrerRegle(regle({ siteId: null, actionId: "AUDIT_TECHNIQUE", intervalleHeures: 48 }));
    expect(r1.siteId).toBeNull();
    expect(r1.intervalleHeures).toBe(48);
    const r2 = await mod.enregistrerRegle(regle({ siteId: "*", actionId: "AUDIT_TECHNIQUE", intervalleHeures: 72, active: false }));
    expect(r2.siteId).toBeNull();
    expect(r2.intervalleHeures).toBe(72);
    expect(r2.active).toBe(false);
    const lignes = await db.prisma.seoCentreRegle.findMany({ where: { actionId: "AUDIT_TECHNIQUE" } });
    expect(lignes).toHaveLength(1);
    expect(lignes[0]?.siteId).toBe("*");
    const s = await mkSite();
    const r3 = await mod.enregistrerRegle(regle({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", intervalleHeures: 24 }));
    expect(r3.siteId).toBe(s.id);
    expect(await db.prisma.seoCentreRegle.count({ where: { actionId: "AUDIT_TECHNIQUE" } })).toBe(2);
  });

  it("refuse d'activer une action payante sans plafond ou avec un plafond de 0, en 400 avec un message en français", async () => {
    await expect(mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE" }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("plafond"),
    });
    await expect(mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: 0 }))).rejects.toMatchObject({ status: 400 });
    await expect(mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: null }))).rejects.toMatchObject({ status: 400 });
    expect(await db.prisma.seoCentreRegle.count()).toBe(0);
  });

  it("accepte une action payante avec plafond, et accepte de la DÉSACTIVER sans plafond", async () => {
    const ok = await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: 5 }));
    expect(ok.active).toBe(true);
    expect(ok.maxCostUsd).toBe(5);
    const off = await mod.enregistrerRegle(regle({ actionId: "VISIBILITE_IA", active: false }));
    expect(off.active).toBe(false);
    expect(off.maxCostUsd).toBeUndefined();
  });

  it("conserve le plafond existant quand maxCostUsd est absent et l'efface quand il vaut null", async () => {
    await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: 5 }));
    const conserve = await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", intervalleHeures: 100 }));
    expect(conserve.maxCostUsd).toBe(5);
    expect(conserve.intervalleHeures).toBe(100);
    const efface = await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", active: false, maxCostUsd: null }));
    expect(efface.maxCostUsd).toBeUndefined();
    expect((await ligneRegle("*", "POSITIONS_RELEVE"))?.maxCostUsd).toBeNull();
  });

  it("refuse une action non automatisable, un intervalle invalide (400) et un site inconnu (404)", async () => {
    await expect(mod.enregistrerRegle(regle({ actionId: "PASSAGE_SUPERVISEUR" }))).rejects.toMatchObject({ status: 400 });
    await expect(mod.enregistrerRegle(regle({ actionId: "AUDIT_TECHNIQUE", intervalleHeures: 0 }))).rejects.toMatchObject({ status: 400 });
    await expect(mod.enregistrerRegle(regle({ actionId: "AUDIT_TECHNIQUE", intervalleHeures: 1.5 }))).rejects.toMatchObject({ status: 400 });
    await expect(mod.enregistrerRegle(regle({ actionId: "AUDIT_TECHNIQUE", intervalleHeures: 9000 }))).rejects.toMatchObject({ status: 400 });
    await expect(mod.enregistrerRegle(regle({ siteId: "inconnu", actionId: "AUDIT_TECHNIQUE" }))).rejects.toMatchObject({ status: 404 });
    expect(await db.prisma.seoCentreRegle.count()).toBe(0);
  });

  it("supprimerRegle renvoie vrai puis faux et ramène au défaut virtuel actif", async () => {
    await mod.enregistrerRegle(regle({ actionId: "AUDIT_TECHNIQUE", active: false, intervalleHeures: 10 }));
    expect((await mod.listerRegles()).find((r) => r.actionId === "AUDIT_TECHNIQUE")?.active).toBe(false);
    expect(await mod.supprimerRegle(null, "AUDIT_TECHNIQUE")).toBe(true);
    expect(await mod.supprimerRegle(null, "AUDIT_TECHNIQUE")).toBe(false);
    const retour = (await mod.listerRegles()).find((r) => r.actionId === "AUDIT_TECHNIQUE");
    expect(retour?.active).toBe(true);
    expect(retour?.intervalleHeures).toBe(CENTRE_ACTIONS.AUDIT_TECHNIQUE.intervalleParDefautHeures);
  });
});

describe("runCentreAutoTick : défaut actif des actions gratuites (H1)", () => {
  it("lance les 3 actions gratuites pour les 2 sites, regroupées par action, et matérialise la règle globale", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    const lancer = mkLancer();
    const d = deps(lancer);
    const res = await mod.runCentreAutoTick(NOW, d);
    expect(res).toEqual({ lances: 6, relances: 0, erreurs: 0, refuses: 0 });
    expect(d.synchroniser).toHaveBeenCalledTimes(1);
    expect(lancer).toHaveBeenCalledTimes(3);
    for (const id of GRATUITES) {
      const a = appels(lancer, id);
      expect(a).toHaveLength(1);
      expect(a[0]?.declencheur).toBe("AUTO");
      expect([...(a[0]?.siteIds ?? [])].sort()).toEqual([s1.id, s2.id].sort());
      expect(a[0]?.maxCostUsd).toBeUndefined();
      const ligne = await ligneRegle("*", id);
      expect(ligne?.active).toBe(true);
      expect(ligne?.intervalHours).toBe(CENTRE_ACTIONS[id].intervalleParDefautHeures);
    }
    for (const id of ["POSITIONS_RELEVE", "VISIBILITE_IA", "BACKLINKS_RELEVE", "AGENT_SEO"] as const) {
      expect(appels(lancer, id)).toHaveLength(0);
    }
  });

  it("un second tick immédiat ne relance rien (exécutions en file et mémoire du processus)", async () => {
    await mkSite();
    await mkSite();
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    lancer.mockClear();
    const res = await mod.runCentreAutoTick(avant(-5 * MIN), deps(lancer));
    expect(res).toEqual({ lances: 0, relances: 0, erreurs: 0, refuses: 0 });
    expect(lancer).not.toHaveBeenCalled();
  });

  it("ignore les sites archivés", async () => {
    const actif = await mkSite();
    const archive = await mkSite(true);
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    const lances = sitesLances(lancer);
    expect(lances).not.toContain(archive.id);
    expect(lances).toContain(actif.id);
  });

  it("ne fait rien quand actif() est faux, et par défaut sous Vitest (sans dépendances)", async () => {
    await mkSite();
    const lancer = mkLancer();
    const d = { ...deps(lancer), actif: () => false };
    expect(await mod.runCentreAutoTick(NOW, d)).toEqual({ lances: 0, relances: 0, erreurs: 0, refuses: 0 });
    expect(lancer).not.toHaveBeenCalled();
    expect(d.synchroniser).not.toHaveBeenCalled();
    expect(await mod.runCentreAutoTick(NOW)).toEqual({ lances: 0, relances: 0, erreurs: 0, refuses: 0 });
    expect(await db.prisma.seoCentreExecution.count()).toBe(0);
  });
});

describe("runCentreAutoTick : désactivation et priorité des règles", () => {
  it("une règle globale inactive empêche le lancement de cette action seulement", async () => {
    await mkSite();
    await mod.enregistrerRegle(regle({ actionId: "AUDIT_TECHNIQUE", active: false }));
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(appels(lancer, "AUDIT_TECHNIQUE")).toHaveLength(0);
    expect(appels(lancer, "VITESSE_PAGESPEED")).toHaveLength(1);
  });

  it("une règle de site inactive exclut ce site seul", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    await mod.enregistrerRegle(regle({ siteId: s1.id, actionId: "AUDIT_TECHNIQUE", active: false }));
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toEqual([s2.id]);
    expect(sitesLances(lancer, "VITESSE_PAGESPEED")).toHaveLength(2);
  });

  it("la règle d'un site gagne sur la globale (intervalle différent)", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    await mod.enregistrerRegle(regle({ actionId: "AUDIT_TECHNIQUE", intervalleHeures: 168 }));
    await mod.enregistrerRegle(regle({ siteId: s1.id, actionId: "AUDIT_TECHNIQUE", intervalleHeures: 24 }));
    await mkExec(s1.id, "AUDIT_TECHNIQUE", { debut: 30 * H, fin: 30 * H - MIN });
    await mkExec(s2.id, "AUDIT_TECHNIQUE", { debut: 30 * H, fin: 30 * H - MIN });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toEqual([s1.id]);
  });
});

describe("runCentreAutoTick : actions payantes (H2)", () => {
  it("lance une règle active avec plafond en transmettant maxCostUsd", async () => {
    const s = await mkSite();
    await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: 5 }));
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    const a = appels(lancer, "POSITIONS_RELEVE");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ siteIds: [s.id], maxCostUsd: 5, declencheur: "AUTO" });
  });

  it("une règle de site payante active SANS plafond gagne sur la globale avec plafond : ce site ne part pas, l'autre oui", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: 5 }));
    await db.prisma.seoCentreRegle.create({ data: { siteId: s1.id, actionId: "POSITIONS_RELEVE", active: true, intervalHours: 24 } });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(sitesLances(lancer, "POSITIONS_RELEVE")).toEqual([s2.id]);
  });

  it("ne lance JAMAIS une règle active sans plafond insérée directement en base, ni une action sans règle", async () => {
    await mkSite();
    await db.prisma.seoCentreRegle.create({ data: { siteId: "*", actionId: "POSITIONS_RELEVE", active: true, intervalHours: 24 } });
    await db.prisma.seoCentreRegle.create({ data: { siteId: "*", actionId: "BACKLINKS_RELEVE", active: true, intervalHours: 24, maxCostUsd: 0 } });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    await mod.runCentreAutoTick(avant(-6 * H), deps(lancer));
    for (const id of ["POSITIONS_RELEVE", "BACKLINKS_RELEVE", "VISIBILITE_IA", "AGENT_SEO"] as const) {
      expect(appels(lancer, id)).toHaveLength(0);
    }
  });
});

describe("runCentreAutoTick : échéancier", () => {
  it("ne relance pas une action réussie il y a moins d'un intervalle, et la relance au-delà", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    await mkExec(s1.id, "AUDIT_TECHNIQUE", { debut: 10 * H, fin: 10 * H - MIN });
    await mkExec(s2.id, "AUDIT_TECHNIQUE", { debut: 200 * H, fin: 200 * H - MIN });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toEqual([s2.id]);
  });

  it("met à jour lastRunAt, nextRunAt et consecutiveFailures sur la ligne de règle", async () => {
    const s = await mkSite();
    await mkExec(s.id, "AUDIT_TECHNIQUE", { debut: 10 * H, fin: 10 * H - MIN });
    await mod.runCentreAutoTick(NOW, deps(mkLancer()));
    const audit = await ligneRegle("*", "AUDIT_TECHNIQUE");
    expect(audit?.lastRunAt?.getTime()).toBe(avant(10 * H).getTime());
    expect(audit?.nextRunAt?.getTime()).toBe(avant(10 * H).getTime() + 168 * H);
    expect(audit?.consecutiveFailures).toBe(0);
    const vitesse = await ligneRegle("*", "VITESSE_PAGESPEED");
    expect(vitesse?.lastRunAt?.getTime()).toBe(NOW.getTime());
    expect(vitesse?.nextRunAt?.getTime()).toBe(NOW.getTime() + 168 * H);
  });
});

describe("runCentreAutoTick : état réel des rubriques (repli sans journal)", () => {
  const etatDe = (siteId: string, actionId: CentreActionId, o: Partial<CentreActionEtat>): CentreActionEtat => ({ siteId, actionId, statut: "OK", ...o });
  const avecEtat = (lancer: ReturnType<typeof mkLancer>, etats: CentreActionEtat[]) => {
    const etat = vi.fn(async () => etats);
    return { etat, deps: { ...deps(lancer), etat } };
  };

  it("n'appelle l'état qu'une fois par passage, avec les sites actifs", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    await mkSite(true);
    const { etat, deps: d } = avecEtat(mkLancer(), []);
    await mod.runCentreAutoTick(NOW, d);
    expect(etat).toHaveBeenCalledTimes(1);
    expect((etat.mock.calls[0] as unknown as [{ siteIds: string[] }])[0].siteIds.sort()).toEqual([s1.id, s2.id].sort());
  });

  it("sans exécution au journal, un run récent de la rubrique repousse l'échéance (pas de doublon au déploiement)", async () => {
    const recent = await mkSite();
    const ancien = await mkSite();
    const jamais = await mkSite();
    const lancer = mkLancer();
    const { deps: d } = avecEtat(lancer, [
      etatDe(recent.id, "AUDIT_TECHNIQUE", { derniereExecution: avant(2 * H).toISOString() }),
      etatDe(ancien.id, "AUDIT_TECHNIQUE", { derniereExecution: avant(300 * H).toISOString() }),
    ]);
    await mod.runCentreAutoTick(NOW, d);
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE").sort()).toEqual([ancien.id, jamais.id].sort());
  });

  it("utilise le dernier succès quand la dernière exécution est absente", async () => {
    const s = await mkSite();
    const lancer = mkLancer();
    const { deps: d } = avecEtat(lancer, [etatDe(s.id, "VITESSE_PAGESPEED", { statut: "ECHEC", dernierSucces: avant(5 * H).toISOString() })]);
    await mod.runCentreAutoTick(NOW, d);
    expect(sitesLances(lancer, "VITESSE_PAGESPEED")).toEqual([]);
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toEqual([s.id]);
  });

  it("un run de la rubrique EN_FILE ou EN_COURS empêche le lancement", async () => {
    const s = await mkSite();
    const lancer = mkLancer();
    const { deps: d } = avecEtat(lancer, [
      etatDe(s.id, "AUDIT_TECHNIQUE", { statut: "EN_COURS" }),
      etatDe(s.id, "ORIGINALITE_PAGES", { statut: "EN_FILE" }),
    ]);
    await mod.runCentreAutoTick(NOW, d);
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toEqual([]);
    expect(sitesLances(lancer, "ORIGINALITE_PAGES")).toEqual([]);
    expect(sitesLances(lancer, "VITESSE_PAGESPEED")).toEqual([s.id]);
  });

  it("le journal du centre prime : l'état réel n'est pas consulté quand il a une exécution", async () => {
    const s = await mkSite();
    await mkExec(s.id, "AUDIT_TECHNIQUE", { debut: 300 * H, fin: 300 * H - MIN });
    const lancer = mkLancer();
    const { deps: d } = avecEtat(lancer, [etatDe(s.id, "AUDIT_TECHNIQUE", { statut: "EN_COURS", derniereExecution: avant(H).toISOString() })]);
    await mod.runCentreAutoTick(NOW, d);
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toEqual([s.id]);
  });

  it("un état en erreur : les paires sans journal attendent le passage suivant, celles avec journal sont traitées", async () => {
    const sansJournal = await mkSite();
    const avecJournal = await mkSite();
    await mkExec(avecJournal.id, "AUDIT_TECHNIQUE", { debut: 300 * H, fin: 300 * H - MIN });
    const lancer = mkLancer();
    const r = await mod.runCentreAutoTick(NOW, { ...deps(lancer), etat: vi.fn(async () => Promise.reject(new Error("boum"))) });
    expect(r.erreurs).toBeGreaterThan(0);
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toEqual([avecJournal.id]);
    expect(sitesLances(lancer, "VITESSE_PAGESPEED")).toEqual([]);
    expect(sitesLances(lancer).filter((id) => id === sansJournal.id)).toEqual([]);
    // Passage suivant, état rétabli : le site sans journal part.
    lancer.mockClear();
    await mod.runCentreAutoTick(avant(-5 * MIN), { ...deps(lancer), etat: vi.fn(async () => []) });
    expect(sitesLances(lancer, "AUDIT_TECHNIQUE")).toContain(sansJournal.id);
  });
});

describe("runCentreAutoTick : relances après échec (H3)", () => {
  it("n'a pas de relance avant 30 minutes (backoff) et ne lance pas non plus l'échéance planifiée", async () => {
    const s = await mkSite();
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", debut: 15 * MIN, fin: 10 * MIN });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(appels(lancer, "AUDIT_TECHNIQUE")).toHaveLength(0);
  });

  it("relance après 31 minutes avec le déclencheur RELANCE", async () => {
    const s = await mkSite();
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", debut: 36 * MIN, fin: 31 * MIN });
    const lancer = mkLancer();
    const res = await mod.runCentreAutoTick(NOW, deps(lancer));
    const a = appels(lancer, "AUDIT_TECHNIQUE");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ siteIds: [s.id], declencheur: "RELANCE" });
    expect(res.relances).toBe(1);
    expect(res.lances).toBe(2);
  });

  it("relance une action payante avec le même plafond", async () => {
    const s = await mkSite();
    await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: 5 }));
    await mkExec(s.id, "POSITIONS_RELEVE", { status: "ECHEC", debut: 70 * MIN, fin: 60 * MIN });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(appels(lancer, "POSITIONS_RELEVE")[0]).toMatchObject({ siteIds: [s.id], maxCostUsd: 5, declencheur: "RELANCE" });
  });

  it("arrête les relances après 3 échecs consécutifs (maxRelances 2) et expose les échecs sur la règle", async () => {
    const s = await mkSite();
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", debut: 5 * H, fin: 5 * H - MIN });
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", trigger: "RELANCE", debut: 4 * H, fin: 4 * H - MIN });
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", trigger: "RELANCE", debut: 3 * H, fin: 3 * H - MIN });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(appels(lancer, "AUDIT_TECHNIQUE")).toHaveLength(0);
    expect((await ligneRegle("*", "AUDIT_TECHNIQUE"))?.consecutiveFailures).toBe(3);
    const dto = (await mod.listerRegles()).find((r) => r.actionId === "AUDIT_TECHNIQUE" && r.siteId === null);
    expect(dto?.echecsConsecutifs).toBe(3);
  });

  it("un succès plus récent remet les échecs consécutifs à zéro", async () => {
    const s = await mkSite();
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", debut: 5 * H, fin: 5 * H - MIN });
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", trigger: "RELANCE", debut: 4 * H, fin: 4 * H - MIN });
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "OK", trigger: "RELANCE", debut: 3 * H, fin: 3 * H - MIN });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(appels(lancer, "AUDIT_TECHNIQUE")).toHaveLength(0);
    expect((await ligneRegle("*", "AUDIT_TECHNIQUE"))?.consecutiveFailures).toBe(0);
  });

  it("ne relance pas quand relanceAuto est faux", async () => {
    const s = await mkSite();
    await mod.enregistrerRegle(regle({ actionId: "AUDIT_TECHNIQUE", relanceAuto: false }));
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "ECHEC", debut: 50 * MIN, fin: 40 * MIN });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(appels(lancer, "AUDIT_TECHNIQUE")).toHaveLength(0);
  });
});

describe("runCentreAutoTick : anti-doublon et plafond par passage", () => {
  it("ne lance pas une action quand une exécution est en cours pour le même (site, action), même si elle est due", async () => {
    const s = await mkSite();
    await mkExec(s.id, "AUDIT_TECHNIQUE", { status: "EN_COURS", debut: 1 * H });
    const lancer = mkLancer();
    await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(appels(lancer, "AUDIT_TECHNIQUE")).toHaveLength(0);
    expect(appels(lancer, "VITESSE_PAGESPEED")).toHaveLength(1);
  });

  it("limite à 10 exécutions en vol, relances en priorité, et le passage suivant lance la suite quand les premières sont terminées", async () => {
    const sites = [];
    for (let i = 0; i < 12; i += 1) sites.push(await mkSite());
    await mkExec(sites[0]!.id, "AUDIT_TECHNIQUE", { status: "ECHEC", debut: 65 * MIN, fin: 60 * MIN });
    await mkExec(sites[1]!.id, "AUDIT_TECHNIQUE", { status: "ECHEC", debut: 65 * MIN, fin: 60 * MIN });
    const lancer = mkLancer();
    const res = await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(sitesLances(lancer)).toHaveLength(MAX_EN_VOL);
    expect(res.relances + res.lances).toBe(MAX_EN_VOL);
    expect(res.relances).toBe(2);
    const relances = lancer.mock.calls.map((c) => c[0]).filter((e) => e.declencheur === "RELANCE");
    expect(relances.flatMap((e) => e.siteIds).sort()).toEqual([sites[0]!.id, sites[1]!.id].sort());
    // Tant que les 10 premières sont en vol, rien de plus ne part.
    lancer.mockClear();
    const res2 = await mod.runCentreAutoTick(avant(-5 * MIN), deps(lancer));
    expect(res2.lances + res2.relances).toBe(0);
    // Elles se terminent : la suite part, 10 de plus.
    await db.prisma.seoCentreExecution.updateMany({ where: { status: "EN_FILE" }, data: { status: "OK", finishedAt: NOW } });
    const res3 = await mod.runCentreAutoTick(avant(-10 * MIN), deps(lancer));
    expect(res3.lances + res3.relances).toBe(MAX_EN_VOL);
  });

  it("réduit le budget du passage du nombre d'exécutions déjà en vol", async () => {
    const sites = [];
    for (let i = 0; i < 6; i += 1) sites.push(await mkSite());
    for (const s of sites) await mkExec(s.id, "VITESSE_PAGESPEED", { status: "EN_COURS", debut: 1 * H });
    for (const s of sites.slice(0, 2)) await mkExec(s.id, "ORIGINALITE_PAGES", { status: "EN_FILE", debut: 1 * H });
    const lancer = mkLancer();
    const res = await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(res.lances).toBe(MAX_EN_VOL - 8);
  });

  it("respecte aussi un maxLancements injecté plus petit que la borne", async () => {
    for (let i = 0; i < 4; i += 1) await mkSite();
    const lancer = mkLancer();
    const res = await mod.runCentreAutoTick(NOW, { ...deps(lancer), maxLancements: 3 });
    expect(res.lances).toBe(3);
  });
});

describe("runCentreAutoTick : robustesse", () => {
  it("ne lève pas quand lancer lève, et compte les erreurs", async () => {
    await mkSite();
    const lancer = vi.fn(async (): Promise<CentreLancementResultat[]> => {
      throw new Error("boum");
    });
    const res = await mod.runCentreAutoTick(NOW, { lancer, synchroniser: async () => undefined, actif: () => true });
    expect(res.erreurs).toBeGreaterThan(0);
    expect(res.lances).toBe(0);
  });

  it("continue quand synchroniser lève", async () => {
    await mkSite();
    const lancer = mkLancer();
    const res = await mod.runCentreAutoTick(NOW, {
      lancer,
      synchroniser: async () => {
        throw new Error("synchro en panne");
      },
      actif: () => true,
    });
    expect(res.erreurs).toBeGreaterThan(0);
    expect(res.lances).toBe(3);
    expect(lancer).toHaveBeenCalledTimes(3);
  });

  it("compte un refus PLAFOND et ne réessaie pas au passage suivant (pause)", async () => {
    const s = await mkSite();
    await mod.enregistrerRegle(regle({ actionId: "POSITIONS_RELEVE", maxCostUsd: 1 }));
    const lancer = mkLancer((e) => (e.actionId === "POSITIONS_RELEVE" ? { ok: false, statut: "ECHEC", code: "PLAFOND", message: "Devis supérieur au plafond." } : undefined));
    const res = await mod.runCentreAutoTick(NOW, deps(lancer));
    expect(res.refuses).toBe(1);
    expect(appels(lancer, "POSITIONS_RELEVE")).toHaveLength(1);
    expect(sitesLances(lancer, "POSITIONS_RELEVE")).toEqual([s.id]);
    const res2 = await mod.runCentreAutoTick(avant(-5 * MIN), deps(lancer));
    expect(res2.refuses).toBe(0);
    expect(appels(lancer, "POSITIONS_RELEVE")).toHaveLength(1);
  });

  it("efface après un tick la règle d'un site supprimé", async () => {
    await mkSite();
    await db.prisma.seoCentreRegle.create({ data: { siteId: "site-supprime", actionId: "AUDIT_TECHNIQUE", active: true, intervalHours: 24 } });
    await mod.runCentreAutoTick(NOW, deps(mkLancer()));
    expect(await ligneRegle("site-supprime", "AUDIT_TECHNIQUE")).toBeNull();
    expect(await ligneRegle("*", "AUDIT_TECHNIQUE")).not.toBeNull();
  });
});
