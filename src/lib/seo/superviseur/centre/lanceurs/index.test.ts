import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { CENTRE_ACTION_IDS, type CentreActionId } from "../types";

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

import { CONCURRENCE_LANCEMENT, devisActionAvec, lancerActionAvec, LANCEURS } from "./index";
import { RefusLanceur, type Lanceur } from "./types";

const lanceurFactice = (actionId: CentreActionId, over: Partial<Lanceur> = {}): Lanceur => ({
  actionId,
  devis: vi.fn(async () => ({ coutUsd: 0, disponible: true })),
  lancer: vi.fn(async () => ({ statut: "EN_FILE" as const, refId: "run-1" })),
  ...over,
});
const tous = (over: Partial<Record<CentreActionId, Partial<Lanceur>>> = {}) =>
  Object.fromEntries(CENTRE_ACTION_IDS.map((id) => [id, lanceurFactice(id, over[id])])) as Record<CentreActionId, Lanceur>;

const sites = (...ids: string[]) => ids.map((id) => ({ id, archivedAt: null }));

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.site.findMany.mockImplementation(async () => sites("s1", "s2", "s3", "s4", "s5"));
  prismaMock.site.findUnique.mockResolvedValue({ id: "s1", archivedAt: null });
  journal.prochaineTentative.mockResolvedValue(1);
  journal.enregistrerExecution.mockImplementation(async (e: { siteId: string }) => ({ id: `ex-${e.siteId}` }));
  journal.majExecution.mockResolvedValue(null);
  journal.cloreExecution.mockResolvedValue(null);
});

describe("registre des lanceurs", () => {
  it("chaque action du registre a un lanceur", () => {
    for (const id of CENTRE_ACTION_IDS) expect(LANCEURS[id]?.actionId).toBe(id);
  });
});

describe("lancerActionAvec : site, ordre, isolation", () => {
  it("renvoie un résultat par site dans l'ordre demandé, doublons ignorés", async () => {
    const r = await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s3", "s1", "s3", "s2"], declencheur: "MANUEL" }, tous());
    expect(r.map((x) => x.siteId)).toEqual(["s3", "s1", "s2"]);
    expect(r.every((x) => x.ok && x.statut === "EN_FILE" && x.refId === "run-1")).toBe(true);
  });

  it("site inconnu ou archivé : INDISPONIBLE, sans appel au lanceur ni ligne de journal", async () => {
    prismaMock.site.findMany.mockResolvedValue([{ id: "arch", archivedAt: new Date() }, ...sites("ok")]);
    const l = tous();
    const r = await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["inconnu", "arch", "ok"], declencheur: "MANUEL" }, l);
    expect(r.map((x) => [x.ok, x.code])).toEqual([[false, "INDISPONIBLE"], [false, "INDISPONIBLE"], [true, undefined]]);
    expect(l.AUDIT_TECHNIQUE.lancer).toHaveBeenCalledTimes(1);
    expect(journal.enregistrerExecution).toHaveBeenCalledTimes(1);
  });

  it("l'erreur d'un site n'interrompt pas les autres", async () => {
    const lancer = vi.fn(async ({ siteId }: { siteId: string }) => {
      if (siteId === "s2") throw new Error("boum secret interne");
      if (siteId === "s3") throw new RefusLanceur("INDISPONIBLE", "Aucun site Umami lié");
      return { statut: "OK" as const, message: "fait" };
    });
    const r = await lancerActionAvec({ actionId: "IDEES_ACTUALISER", siteIds: ["s1", "s2", "s3", "s4"], declencheur: "MANUEL" }, tous({ IDEES_ACTUALISER: { lancer } }));
    expect(r.map((x) => [x.siteId, x.ok, x.code])).toEqual([
      ["s1", true, undefined],
      ["s2", false, "ERREUR"],
      ["s3", false, "INDISPONIBLE"],
      ["s4", true, undefined],
    ]);
    expect(r[1]!.message).not.toContain("secret");
    expect(r[2]!.message).toBe("Aucun site Umami lié");
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s2", { status: "ECHEC", message: expect.any(String) });
  });

  it("limite la concurrence à 3 sites", async () => {
    let actifs = 0;
    let max = 0;
    const lancer = vi.fn(async () => {
      actifs++;
      max = Math.max(max, actifs);
      await new Promise((res) => setTimeout(res, 5));
      actifs--;
      return { statut: "EN_FILE" as const };
    });
    await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1", "s2", "s3", "s4", "s5"], declencheur: "MANUEL" }, tous({ AUDIT_TECHNIQUE: { lancer } }));
    expect(lancer).toHaveBeenCalledTimes(5);
    expect(max).toBe(CONCURRENCE_LANCEMENT);
  });
});

describe("lancerActionAvec : journal", () => {
  it("crée la ligne AVANT l'appel au lanceur puis la complète (EN_FILE + refId)", async () => {
    const ordre: string[] = [];
    journal.enregistrerExecution.mockImplementation(async () => {
      ordre.push("journal");
      return { id: "ex-1" };
    });
    const lancer = vi.fn(async () => {
      ordre.push("lancer");
      return { statut: "EN_FILE" as const, refId: "a1", message: "ok" };
    });
    await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "AUTO" }, tous({ AUDIT_TECHNIQUE: { lancer } }));
    expect(ordre).toEqual(["journal", "lancer"]);
    expect(journal.enregistrerExecution).toHaveBeenCalledWith({ siteId: "s1", actionId: "AUDIT_TECHNIQUE", trigger: "AUTO", status: "EN_COURS", attempt: 1 });
    expect(journal.majExecution).toHaveBeenCalledWith("ex-1", { status: "EN_FILE", refId: "a1", message: "ok", costUsd: null });
  });

  it("un lancement synchrone est clos OK avec son coût", async () => {
    const lancer = vi.fn(async () => ({ statut: "OK" as const, message: "3 idées", costUsd: 0.02 }));
    const r = await lancerActionAvec({ actionId: "IDEES_ACTUALISER", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ IDEES_ACTUALISER: { lancer } }));
    expect(r[0]).toMatchObject({ ok: true, statut: "OK", message: "3 idées" });
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "OK", message: "3 idées", costUsd: 0.02, refId: null });
  });

  it("DEJA_EN_COURS retire la ligne du journal", async () => {
    const lancer = vi.fn(async () => {
      throw new RefusLanceur("DEJA_EN_COURS", "Un audit est déjà en cours");
    });
    const r = await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ AUDIT_TECHNIQUE: { lancer } }));
    expect(r[0]).toMatchObject({ ok: false, code: "DEJA_EN_COURS", statut: "EN_COURS" });
    expect(journal.retirerExecution).toHaveBeenCalledWith("ex-s1");
    expect(journal.cloreExecution).not.toHaveBeenCalled();
  });

  it("travail de fond : la ligne est close OK à la fin, ECHEC si la promesse est rejetée", async () => {
    let fin!: (v: { message: string; costUsd: number; refId: string }) => void;
    const enFond = new Promise<{ message: string; costUsd: number; refId: string }>((res) => (fin = res));
    const lancer = vi.fn(async () => ({ statut: "EN_COURS" as const, enFond }));
    await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ AUDIT_TECHNIQUE: { lancer } }));
    expect(journal.cloreExecution).not.toHaveBeenCalled();
    fin({ message: "terminé", costUsd: 0.5, refId: "snap" });
    await new Promise((res) => setTimeout(res, 0));
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "OK", message: "terminé", costUsd: 0.5, refId: "snap" });

    journal.cloreExecution.mockClear();
    const echec = Promise.reject(new HttpError(502, "Le service a refusé"));
    echec.catch(() => undefined);
    await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, tous({ AUDIT_TECHNIQUE: { lancer: vi.fn(async () => ({ statut: "EN_COURS" as const, enFond: echec })) } }));
    await new Promise((res) => setTimeout(res, 0));
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "ECHEC", message: "Le service a refusé", costUsd: null });
  });

  it("RELANCE : attempt = tentative suivante du journal", async () => {
    journal.prochaineTentative.mockResolvedValue(3);
    await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "RELANCE" }, tous());
    expect(journal.prochaineTentative).toHaveBeenCalledWith("s1", "AUDIT_TECHNIQUE", "RELANCE");
    expect(journal.enregistrerExecution).toHaveBeenCalledWith(expect.objectContaining({ trigger: "RELANCE", attempt: 3 }));
  });

  it("erreur HttpError d'un service : mappée par statut (409 -> DEJA_EN_COURS, 503 -> INDISPONIBLE, 402 -> PLAFOND)", async () => {
    const via = (status: number) => tous({ AUDIT_TECHNIQUE: { lancer: vi.fn(async () => { throw new HttpError(status, `HTTP ${status}`); }) } });
    const code = async (status: number) => (await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, via(status)))[0]!.code;
    expect(await code(409)).toBe("DEJA_EN_COURS");
    expect(await code(503)).toBe("INDISPONIBLE");
    expect(await code(402)).toBe("PLAFOND");
    expect(await code(500)).toBe("ERREUR");
  });
});

describe("lancerActionAvec : devis et plafond (actions payantes)", () => {
  const payant = (cout: number | null, over: Partial<Lanceur> = {}) =>
    tous({ POSITIONS_RELEVE: { devis: vi.fn(async () => ({ coutUsd: cout, disponible: true })), ...over } });

  it("sans maxCostUsd : DEVIS_REQUIS avec le devis, aucun lancement, aucune ligne", async () => {
    const l = payant(0.4);
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], declencheur: "MANUEL" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "DEVIS_REQUIS", devis: { coutUsd: 0.4 } });
    expect(l.POSITIONS_RELEVE.lancer).not.toHaveBeenCalled();
    expect(journal.enregistrerExecution).not.toHaveBeenCalled();
  });

  it("devis supérieur au plafond : PLAFOND ; égal : accepté", async () => {
    const l = payant(0.4);
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 0.3, declencheur: "MANUEL" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "PLAFOND", devis: { coutUsd: 0.4 } });
    expect(l.POSITIONS_RELEVE.lancer).not.toHaveBeenCalled();
    const ok = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 0.4, declencheur: "MANUEL" }, payant(0.4));
    expect(ok[0]!.ok).toBe(true);
  });

  it("devis non estimable : PLAFOND par prudence", async () => {
    const l = payant(null);
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 5, declencheur: "MANUEL" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "PLAFOND", devis: { coutUsd: null } });
    expect(l.POSITIONS_RELEVE.lancer).not.toHaveBeenCalled();
  });

  it("le plafond est évalué PAR SITE", async () => {
    const devis = vi.fn(async (siteId: string) => ({ coutUsd: siteId === "s2" ? 2 : 0.5, disponible: true }));
    const l = tous({ POSITIONS_RELEVE: { devis } });
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1", "s2", "s3"], maxCostUsd: 1, declencheur: "MANUEL" }, l);
    expect(r.map((x) => x.code ?? "ok")).toEqual(["ok", "PLAFOND", "ok"]);
    expect(l.POSITIONS_RELEVE.lancer).toHaveBeenCalledTimes(2);
  });

  it("action indisponible au devis : INDISPONIBLE avec la raison, rien n'est lancé", async () => {
    const l = tous({ POSITIONS_RELEVE: { devis: vi.fn(async () => ({ coutUsd: 0, disponible: false, raison: "Aucun mot-clé suivi" })) } });
    const r = await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 1, declencheur: "MANUEL" }, l);
    expect(r[0]).toMatchObject({ ok: false, code: "INDISPONIBLE", message: "Aucun mot-clé suivi" });
    expect(l.POSITIONS_RELEVE.lancer).not.toHaveBeenCalled();
  });

  it("le plafond est transmis au lanceur", async () => {
    const lancer = vi.fn(async () => ({ statut: "EN_COURS" as const, costUsd: 0.4 }));
    await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 1, declencheur: "AUTO" }, payant(0.4, { lancer }));
    expect(lancer).toHaveBeenCalledWith({ siteId: "s1", maxCostUsd: 1, declencheur: "AUTO" });
  });

  it("AUTO / RELANCE : un refus de plafond ou d'indisponibilité laisse une ligne ECHEC ; MANUEL et DEVIS_REQUIS non", async () => {
    await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 0.1, declencheur: "RELANCE" }, payant(0.4));
    expect(journal.enregistrerExecution).toHaveBeenCalledWith(expect.objectContaining({ trigger: "RELANCE", attempt: 1 }));
    expect(journal.cloreExecution).toHaveBeenCalledWith("ex-s1", { status: "ECHEC", message: expect.stringContaining("plafond") });

    journal.enregistrerExecution.mockClear();
    await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], maxCostUsd: 0.1, declencheur: "MANUEL" }, payant(0.4));
    await lancerActionAvec({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], declencheur: "AUTO" }, payant(0.4));
    expect(journal.enregistrerExecution).not.toHaveBeenCalled();
  });

  it("une action gratuite ignore le plafond (aucun devis demandé)", async () => {
    const l = tous();
    const r = await lancerActionAvec({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "MANUEL" }, l);
    expect(r[0]!.ok).toBe(true);
    expect(l.AUDIT_TECHNIQUE.devis).not.toHaveBeenCalled();
  });
});

describe("devisActionAvec", () => {
  it("renvoie le devis du lanceur avec le drapeau `requis` du registre", async () => {
    const l = tous({ POSITIONS_RELEVE: { devis: vi.fn(async () => ({ coutUsd: 0.12, detail: "10 mots-clés, ordinateur", disponible: true })) } });
    expect(await devisActionAvec("POSITIONS_RELEVE", "s1", l)).toEqual({ siteId: "s1", actionId: "POSITIONS_RELEVE", requis: true, coutUsd: 0.12, detail: "10 mots-clés, ordinateur", disponible: true });
    expect(await devisActionAvec("AUDIT_TECHNIQUE", "s1", l)).toMatchObject({ requis: false, coutUsd: 0, disponible: true });
  });

  it("site inconnu, archivé, lanceur indisponible ou en panne : disponible false avec une raison", async () => {
    prismaMock.site.findUnique.mockResolvedValueOnce(null);
    expect(await devisActionAvec("AUDIT_TECHNIQUE", "x", tous())).toMatchObject({ disponible: false, raison: "Site introuvable." });
    prismaMock.site.findUnique.mockResolvedValueOnce({ id: "s1", archivedAt: new Date() });
    expect((await devisActionAvec("AUDIT_TECHNIQUE", "s1", tous())).raison).toMatch(/archivé/);
    const indispo = tous({ SEARCH_CONSOLE_SYNC: { devis: vi.fn(async () => ({ coutUsd: 0, disponible: false, raison: "Aucune propriété Search Console liée" })) } });
    expect(await devisActionAvec("SEARCH_CONSOLE_SYNC", "s1", indispo)).toMatchObject({ disponible: false, raison: "Aucune propriété Search Console liée" });
    const panne = tous({ AUDIT_TECHNIQUE: { devis: vi.fn(async () => { throw new Error("secret interne"); }) } });
    const d = await devisActionAvec("AUDIT_TECHNIQUE", "s1", panne);
    expect(d.disponible).toBe(false);
    expect(d.raison).not.toContain("secret");
  });
});
