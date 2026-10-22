import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";
import { cancelAuditRun, getAuditRun, getAuditSettings, listAuditRuns, saveAuditSettings, fetchRecalculating, startAuditRun, unwrapSettings } from "./api";
import { FIXTURE_RUN_QUEUED, FIXTURE_RUN_RUNNING } from "./fixtures-settings";

const reponse = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.restoreAllMocks());

describe("unwrapSettings", () => {
  it("lit la forme réelle { settings } et tolère le DTO nu", () => {
    expect(unwrapSettings({ settings: DEFAULT_AUDIT_SETTINGS })).toEqual(DEFAULT_AUDIT_SETTINGS);
    expect(unwrapSettings(DEFAULT_AUDIT_SETTINGS)).toEqual(DEFAULT_AUDIT_SETTINGS);
  });

  it("lève une erreur française sans citer la réponse", () => {
    for (const brut of [null, "x", [], {}, { settings: { frequency: "DAILY" } }, { ...DEFAULT_AUDIT_SETTINGS, hour: "2" }]) {
      expect(() => unwrapSettings(brut)).toThrow("Réponse inattendue du serveur pour les réglages de l'audit.");
    }
  });
});

describe("réglages (fetch simulé)", () => {
  it("getAuditSettings lit la bonne URL", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ settings: DEFAULT_AUDIT_SETTINGS }));
    await expect(getAuditSettings("site 1")).resolves.toEqual(DEFAULT_AUDIT_SETTINGS);
    expect(spy.mock.calls[0][0]).toBe("/api/seo/site%201/audit/settings");
  });

  it("saveAuditSettings envoie un PATCH JSON avec la mise à jour seule", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ settings: { ...DEFAULT_AUDIT_SETTINGS, hour: 5 } }));
    const dto = await saveAuditSettings("s1", { hour: 5, credentials: null });
    expect(dto.hour).toBe(5);
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("/api/seo/s1/audit/settings");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ hour: 5, credentials: null });
  });

  it("propage le message d'erreur 400 du serveur", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Dans la liste d'adresses : https://autre.fr n'appartient pas au domaine du site (exemple.com)." }, 400));
    await expect(saveAuditSettings("s1", { hour: 3 })).rejects.toThrow("n'appartient pas au domaine du site");
  });
});

describe("startAuditRun", () => {
  it("201 : audit démarré (POST sans corps)", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ run: FIXTURE_RUN_QUEUED }, 201));
    await expect(startAuditRun("s1")).resolves.toEqual({ kind: "started", run: FIXTURE_RUN_QUEUED });
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("/api/seo/s1/audit/runs");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  it("409 AUDIT_ALREADY_RUNNING : already-running", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Un audit est déjà en cours ou en file pour ce site.", code: "AUDIT_ALREADY_RUNNING" }, 409));
    await expect(startAuditRun("s1")).resolves.toEqual({ kind: "already-running", message: "Un audit est déjà en cours ou en file pour ce site." });
  });

  it("409 sans code mais message d'audit actif : already-running (repli)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Un audit est déjà en cours ou en file pour ce site." }, 409));
    expect((await startAuditRun("s1")).kind).toBe("already-running");
  });

  it("409 SITE_ARCHIVED : archived", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Ce site est archivé : aucun audit ne peut être lancé.", code: "SITE_ARCHIVED" }, 409));
    await expect(startAuditRun("s1")).resolves.toEqual({ kind: "archived", message: "Ce site est archivé : aucun audit ne peut être lancé." });
  });

  it("409 d'un autre type : refused avec le message du serveur", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Conflit." }, 409));
    await expect(startAuditRun("s1")).resolves.toEqual({ kind: "refused", message: "Conflit." });
  });

  it("500 : message général sans détail", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Erreur interne du serveur." }, 500));
    const r = await startAuditRun("s1");
    expect(r.kind).toBe("refused");
    expect(r.kind === "refused" && r.message).toMatch(/n'a pas pu être lancé/);
  });

  it("réponse non JSON : refused sans lever", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>", { status: 502 }));
    expect((await startAuditRun("s1")).kind).toBe("refused");
  });

  it("400 et 404 : refused avec le message du serveur", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(reponse({ error: "Chromium est introuvable." }, 400));
    await expect(startAuditRun("s1")).resolves.toEqual({ kind: "refused", message: "Chromium est introuvable." });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(reponse({ error: "Site introuvable." }, 404));
    await expect(startAuditRun("s1")).resolves.toEqual({ kind: "refused", message: "Site introuvable." });
  });

  it("réseau coupé : refused avec un message général, sans lever", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const r = await startAuditRun("s1");
    expect(r.kind).toBe("refused");
    expect(r.kind === "refused" && r.message).toMatch(/connexion/);
  });

  it("réponse inattendue : refused", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ run: { id: 3 } }, 201));
    await expect(startAuditRun("s1")).resolves.toEqual({ kind: "refused", message: "Réponse inattendue du serveur pour les audits." });
  });
});

describe("listAuditRuns, getAuditRun, cancelAuditRun", () => {
  it("listAuditRuns : URL avec et sans limite", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reponse({ runs: [FIXTURE_RUN_RUNNING, FIXTURE_RUN_QUEUED] }));
    await expect(listAuditRuns("s1")).resolves.toHaveLength(2);
    await listAuditRuns("s1", 10);
    expect(spy.mock.calls[0][0]).toBe("/api/seo/s1/audit/runs");
    expect(spy.mock.calls[1][0]).toBe("/api/seo/s1/audit/runs?limite=10");
  });

  it("listAuditRuns : réponse inattendue", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ runs: [{ id: "x" }] }));
    await expect(listAuditRuns("s1")).rejects.toThrow("Réponse inattendue du serveur pour les audits.");
  });

  it("getAuditRun lit le détail", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ run: FIXTURE_RUN_RUNNING }));
    await expect(getAuditRun("s1", "run r")).resolves.toEqual(FIXTURE_RUN_RUNNING);
    expect(spy.mock.calls[0][0]).toBe("/api/seo/s1/audit/runs/run%20r");
  });

  it("getAuditRun : 404 propage le message", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Audit introuvable." }, 404));
    await expect(getAuditRun("s1", "x")).rejects.toThrow("Audit introuvable.");
  });

  it("cancelAuditRun envoie un POST sur /cancel", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ run: { ...FIXTURE_RUN_RUNNING, status: "CANCELED" } }));
    const run = await cancelAuditRun("s1", "run-r");
    expect(run.status).toBe("CANCELED");
    expect(spy.mock.calls[0][0]).toBe("/api/seo/s1/audit/runs/run-r/cancel");
    expect(spy.mock.calls[0][1]?.method).toBe("POST");
  });

  it("cancelAuditRun : 409 déjà terminé", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ error: "Cet audit est déjà terminé." }, 409));
    await expect(cancelAuditRun("s1", "run-r")).rejects.toThrow("Cet audit est déjà terminé.");
  });
});

describe("fetchRecalculating", () => {
  it("lit recalculating de la route légère audit/recalcul", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ recalculating: true }));
    await expect(fetchRecalculating("s 1")).resolves.toBe(true);
    expect(spy.mock.calls[0][0]).toBe("/api/seo/s%201/audit/recalcul");
  });
  it("transmet l'audit demandé", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse({ recalculating: false }));
    await expect(fetchRecalculating("s1", "a 1")).resolves.toBe(false);
    expect(spy.mock.calls[0][0]).toBe("/api/seo/s1/audit/recalcul?audit=a%201");
  });
  it("faux quand le recalcul est fini ; erreur si la réponse est inattendue", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(reponse({ recalculating: false }));
    await expect(fetchRecalculating("s1")).resolves.toBe(false);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(reponse({}));
    await expect(fetchRecalculating("s1")).rejects.toThrow("Réponse inattendue");
  });
});
