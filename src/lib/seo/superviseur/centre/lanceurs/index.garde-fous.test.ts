import { avecCoutFacture } from "@/lib/dataforseo/cout-facture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CENTRE_ACTION_IDS, type CentreActionId } from "../types";

/** Garde-fous du dispatcher : fuite d'erreurs, plafond exigé pour l'Agent SEO, plafond fail-closed, devis « déjà en cours », panne du journal. */

const prismaMock = vi.hoisted(() => ({ site: { findMany: vi.fn(), findUnique: vi.fn() } }));
const journal = vi.hoisted(() => ({
  enregistrerExecution: vi.fn(),
  majExecution: vi.fn(),
  cloreExecution: vi.fn(),
  retirerExecution: vi.fn(),
  prochaineTentative: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("../journal-executions", () => journal);

import { HttpError } from "@/lib/http";
import { lancerActionAvec } from "./index";
import { RefusLanceur, type Lanceur } from "./types";

const lanceurFactice = (actionId: CentreActionId, over: Partial<Lanceur> = {}): Lanceur => ({
  actionId,
  devis: vi.fn(async () => ({ coutUsd: 0, disponible: true })),
  lancer: vi.fn(async () => ({ statut: "EN_FILE" as const, refId: "run-1" })),
  ...over,
});
const tous = (over: Partial<Record<CentreActionId, Partial<Lanceur>>> = {}) =>
  Object.fromEntries(CENTRE_ACTION_IDS.map((id) => [id, lanceurFactice(id, over[id])])) as Record<CentreActionId, Lanceur>;

const attendre = () => new Promise((res) => setTimeout(res, 0));

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.site.findMany.mockImplementation(async () => [{ id: "s1", archivedAt: null }, { id: "s2", archivedAt: null }]);
  journal.prochaineTentative.mockResolvedValue(1);
  journal.enregistrerExecution.mockImplementation(async (e: { siteId: string }) => ({ id: `ex-${e.siteId}` }));
  journal.majExecution.mockResolvedValue(null);
  journal.cloreExecution.mockResolvedValue(null);
  journal.retirerExecution.mockResolvedValue(undefined);
});

describe("fuite d'erreurs d'un travail de fond", () => {
  it("une erreur inconnue donne un texte fixe par action, jamais le détail technique", async () => {
    const echec = Promise.reject(new Error("connect ECONNREFUSED 10.0.0.5:5432 password=secret"));
    echec.catch(() => undefined);
    const lancer = vi.fn(async () => ({ statut: "EN_COURS" as const, enFond: echec }));
    await lancerActionAvec({ actionId: "BACKLINKS_RELEVE", siteIds: ["s1"], maxCostUsd: 1, declencheur: "MANUEL" }, tous({ BACKLINKS_RELEVE: { lancer, devis: vi.fn(async () => ({ coutUsd: 0.5, disponible: true })) } }));
    await attendre();
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "ECHEC", message: "Relevé de backlinks : l'exécution a échoué (erreur inattendue).", costUsd: null });
  });

  it("un RefusLanceur ou une HttpError de fond gardent leur message lisible", async () => {
    for (const erreur of [new RefusLanceur("PLAFOND", "Le coût a changé"), new HttpError(402, "Le coût a changé")]) {
      journal.cloreExecution.mockClear();
      const echec = Promise.reject(erreur);
      echec.catch(() => undefined);
      await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ AUDIT_TECHNIQUE: { lancer: vi.fn(async () => ({ statut: "EN_COURS" as const, enFond: echec })) } }));
      await attendre();
      expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "ECHEC", message: "Le coût a changé", costUsd: null });
    }
  });

  it("échec après un appel payé : le journal garde le coût RÉELLEMENT facturé, pas le devis", async () => {
    const echec = Promise.reject(avecCoutFacture(new HttpError(502, "Réponse illisible. Inutile de relancer le relevé."), 0.024));
    echec.catch(() => undefined);
    const lancer = vi.fn(async () => ({ statut: "EN_COURS" as const, costUsd: 0.1517, enFond: echec }));
    await lancerActionAvec({ actionId: "BACKLINKS_RELEVE", siteIds: ["s1"], maxCostUsd: 1, declencheur: "MANUEL" }, tous({ BACKLINKS_RELEVE: { lancer, devis: vi.fn(async () => ({ coutUsd: 0.1517, disponible: true })) } }));
    await attendre();
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "ECHEC", message: "Réponse illisible. Inutile de relancer le relevé.", costUsd: 0.024 });
  });
});

describe("action non gratuite sans devis (Agent SEO) : plafond exigé en AUTO et RELANCE", () => {
  it.each(["AUTO", "RELANCE"] as const)("%s sans plafond : DEVIS_REQUIS, rien lancé, aucune ligne", async (declencheur) => {
    const l = tous();
    const r = await lancerActionAvec({ actionId: "AGENT_SEO", siteIds: ["s1"], declencheur }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "DEVIS_REQUIS" });
    expect(l.AGENT_SEO.lancer).not.toHaveBeenCalled();
    expect(journal.enregistrerExecution).not.toHaveBeenCalled();
  });

  it("MANUEL sans plafond reste permis (l'utilisateur confirme dans l'écran)", async () => {
    const l = tous();
    const r = await lancerActionAvec({ actionId: "AGENT_SEO", siteIds: ["s1"], declencheur: "MANUEL" }, l);
    expect(r[0]!.ok).toBe(true);
    expect(l.AGENT_SEO.lancer).toHaveBeenCalledTimes(1);
  });

  it("AUTO avec plafond : lancé (coût non estimable, le plafond vaut acceptation)", async () => {
    const l = tous();
    const r = await lancerActionAvec({ actionId: "AGENT_SEO", siteIds: ["s1"], maxCostUsd: 2, declencheur: "AUTO" }, l);
    expect(r[0]!.ok).toBe(true);
    expect(l.AGENT_SEO.lancer).toHaveBeenCalledWith({ siteId: "s1", maxCostUsd: 2, declencheur: "AUTO" });
  });

  it("plafond NaN : PLAFOND, rien lancé", async () => {
    const l = tous();
    const r = await lancerActionAvec({ actionId: "AGENT_SEO", siteIds: ["s1"], maxCostUsd: Number.NaN, declencheur: "AUTO" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "PLAFOND" });
    expect(l.AGENT_SEO.lancer).not.toHaveBeenCalled();
  });

  it("une action GRATUITE reste lancée en AUTO sans plafond", async () => {
    const r = await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "AUTO" }, tous());
    expect(r[0]!.ok).toBe(true);
  });
});

describe("plafond fail-closed (dispatcher)", () => {
  const payant = (cout: number | null) => tous({ POSITIONS_RELEVE: { devis: vi.fn(async () => ({ coutUsd: cout, disponible: true })) } });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])("plafond %s : PLAFOND, aucun lancement, jamais « NaN » dans le message", async (max) => {
    const l = payant(0.1);
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: max, declencheur: "MANUEL" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "PLAFOND" });
    expect(r[0]!.message).not.toContain("NaN");
    expect(l.POSITIONS_RELEVE.lancer).not.toHaveBeenCalled();
  });

  it("devis NaN : PLAFOND, aucun lancement, devis exposé comme non estimable", async () => {
    const l = payant(Number.NaN);
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 10, declencheur: "MANUEL" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "PLAFOND", devis: { coutUsd: null } });
    expect(l.POSITIONS_RELEVE.lancer).not.toHaveBeenCalled();
  });
});

describe("devis « déjà en cours »", () => {
  it("DEJA_EN_COURS (pas INDISPONIBLE), sans ligne ECHEC même en AUTO", async () => {
    const l = tous({ POSITIONS_RELEVE: { devis: vi.fn(async () => ({ coutUsd: 0, disponible: false, raison: "Un relevé est déjà en cours pour ce mot-clé.", dejaEnCours: true })) } });
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 1, declencheur: "AUTO" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "DEJA_EN_COURS", message: "Un relevé est déjà en cours pour ce mot-clé." });
    expect(l.POSITIONS_RELEVE.lancer).not.toHaveBeenCalled();
    expect(journal.enregistrerExecution).not.toHaveBeenCalled();
  });

  it("un devis indisponible sans dejaEnCours reste INDISPONIBLE (ligne ECHEC en AUTO)", async () => {
    const l = tous({ POSITIONS_RELEVE: { devis: vi.fn(async () => ({ coutUsd: 0, disponible: false, raison: "Aucun mot-clé suivi" })) } });
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 1, declencheur: "AUTO" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "INDISPONIBLE" });
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "ECHEC", message: "Aucun mot-clé suivi" });
  });
});

describe("panne du journal après un lancement réussi", () => {
  let erreurs: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    erreurs = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => erreurs.mockRestore());

  it("mise à jour du journal en panne : ok:true quand même, pour chaque site", async () => {
    journal.majExecution.mockRejectedValue(new Error("base verrouillée"));
    const r = await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1", "s2"], declencheur: "MANUEL" }, tous());
    expect(r.map((x) => [x.ok, x.refId])).toEqual([[true, "run-1"], [true, "run-1"]]);
  });

  it("clôture OK en panne : ok:true quand même", async () => {
    journal.cloreExecution.mockRejectedValue(new Error("base verrouillée"));
    const lancer = vi.fn(async () => ({ statut: "OK" as const, message: "fait" }));
    const r = await lancerActionAvec({ actionId: "IDEES_ACTUALISER", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ IDEES_ACTUALISER: { lancer } }));
    expect(r[0]).toMatchObject({ ok: true, statut: "OK", message: "fait" });
  });

  it("retrait de la ligne en panne sur DEJA_EN_COURS : le refus est quand même renvoyé", async () => {
    journal.retirerExecution.mockRejectedValue(new Error("base verrouillée"));
    const lancer = vi.fn(async () => {
      throw new RefusLanceur("DEJA_EN_COURS", "déjà en cours");
    });
    const r = await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ AUDIT_TECHNIQUE: { lancer } }));
    expect(r[0]).toMatchObject({ ok: false, code: "DEJA_EN_COURS" });
  });

  it("le travail de fond reste suivi quand la mise à jour du journal échoue", async () => {
    journal.majExecution.mockRejectedValue(new Error("base verrouillée"));
    const lancer = vi.fn(async () => ({ statut: "EN_COURS" as const, enFond: Promise.resolve({ message: "fini" }) }));
    await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ AUDIT_TECHNIQUE: { lancer } }));
    await attendre();
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", expect.objectContaining({ status: "OK", message: "fini" }));
  });
});
