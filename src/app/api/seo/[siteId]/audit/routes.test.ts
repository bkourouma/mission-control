import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import type { AuditRunDetail, AuditRunListItem } from "@/lib/seo/audit/job-types";
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";

const getAuditSettings = vi.fn();
const updateAuditSettings = vi.fn();
const enqueueAudit = vi.fn();
const cancelAudit = vi.fn();
const listAudits = vi.fn();
const getAudit = vi.fn();

// Les routes sont testées seules : la bibliothèque est remplacée (elle a ses propres tests).
vi.mock("@/lib/seo/audit/schedule-settings", () => ({
  getAuditSettings: (...a: unknown[]) => getAuditSettings(...a),
  updateAuditSettings: (...a: unknown[]) => updateAuditSettings(...a),
}));
vi.mock("@/lib/seo/audit/job-queue", () => ({
  enqueueAudit: (...a: unknown[]) => enqueueAudit(...a),
  cancelAudit: (...a: unknown[]) => cancelAudit(...a),
  listAudits: (...a: unknown[]) => listAudits(...a),
  getAudit: (...a: unknown[]) => getAudit(...a),
}));

import { GET as getRuns, POST as postRun } from "./runs/route";
import { GET as getRun } from "./runs/[runId]/route";
import { POST as postCancel } from "./runs/[runId]/cancel/route";
import { GET as getSettings, PATCH as patchSettings } from "./settings/route";

const BASE = "http://localhost/api/seo/s1/audit";
const ctx = { params: Promise.resolve({ siteId: "s1" }) } as never;
const runCtx = { params: Promise.resolve({ siteId: "s1", runId: "a1" }) } as never;
const withBody = (method: string, path: string, content: string) => new Request(`${BASE}/${path}`, { method, body: content });

const RUN: AuditRunListItem = {
  id: "a1",
  status: "QUEUED",
  trigger: "MANUAL",
  queuedAt: new Date("2026-10-21T10:00:00Z"),
  startedAt: null,
  finishedAt: null,
  pagesDiscovered: 0,
  pagesCrawled: 0,
  errorCount: 0,
  warningCount: 0,
  noticeCount: 0,
  healthScore: null,
  error: null,
  detailsPurged: false,
  progress: { pagesDiscovered: 0, pagesCrawled: 0, maxPages: 5000, percent: null },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/audit/settings", () => {
  it("GET : { settings } sans cache, hasCredentials seulement", async () => {
    getAuditSettings.mockResolvedValue({ ...DEFAULT_AUDIT_SETTINGS, hasCredentials: true });
    const res = await getSettings(new Request(`${BASE}/settings`), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const json = await res.json();
    expect(Object.keys(json)).toEqual(["settings"]);
    expect(json.settings.hasCredentials).toBe(true);
    expect(json.settings).not.toHaveProperty("credentials");
    expect(getAuditSettings).toHaveBeenCalledWith("s1");
  });

  it("GET : site inconnu = 404", async () => {
    getAuditSettings.mockRejectedValue(new HttpError(404, "Site introuvable."));
    const res = await getSettings(new Request(`${BASE}/settings`), ctx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Site introuvable." });
  });

  it("PATCH : transmet le corps tel quel, répond { settings } sans valeur d'identifiant", async () => {
    updateAuditSettings.mockResolvedValue({ ...DEFAULT_AUDIT_SETTINGS, hour: 4, hasCredentials: true });
    const input = { hour: 4, credentials: { utilisateur: "marie", motDePasse: "secret-tres-long" } };
    const res = await patchSettings(withBody("PATCH", "settings", JSON.stringify(input)), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(updateAuditSettings).toHaveBeenCalledWith("s1", input);
    const text = await res.text();
    expect(JSON.parse(text).settings).toMatchObject({ hour: 4, hasCredentials: true });
    expect(text).not.toContain("secret-tres-long");
    expect(text).not.toContain("marie");
  });

  it("PATCH : corps JSON invalide = 400, zod = 400 avec le premier message, site inconnu = 404", async () => {
    const invalide = await patchSettings(withBody("PATCH", "settings", "pas du json"), ctx);
    expect(invalide.status).toBe(400);
    expect((await invalide.json()).error).toContain("JSON invalide");
    expect(updateAuditSettings).not.toHaveBeenCalled();

    const { auditSettingsUpdateSchema } = await import("@/lib/seo/audit/types-settings");
    updateAuditSettings.mockImplementation(async (_id: string, input: unknown) => auditSettingsUpdateSchema.parse(input));
    const zod = await patchSettings(withBody("PATCH", "settings", JSON.stringify({ hour: 30 })), ctx);
    expect(zod.status).toBe(400);
    expect((await zod.json()).error).toBe("L'heure est comprise entre 0 et 23.");

    updateAuditSettings.mockReset();
    updateAuditSettings.mockRejectedValue(new HttpError(404, "Site introuvable."));
    expect((await patchSettings(withBody("PATCH", "settings", "{}"), ctx)).status).toBe(404);
  });
});

describe("/audit/runs", () => {
  it("GET : { runs } avec limite par défaut 50", async () => {
    listAudits.mockResolvedValue([RUN]);
    const res = await getRuns(new Request(`${BASE}/runs`), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(Object.keys(await res.json())).toEqual(["runs"]);
    expect(listAudits).toHaveBeenCalledWith("s1", { limit: 50 });
  });

  it("GET : ?limite= entier de 1 à 200 accepté", async () => {
    listAudits.mockResolvedValue([]);
    await getRuns(new Request(`${BASE}/runs?limite=1`), ctx);
    await getRuns(new Request(`${BASE}/runs?limite=200`), ctx);
    expect(listAudits.mock.calls.map((c) => c[1])).toEqual([{ limit: 1 }, { limit: 200 }]);
  });

  it("GET : limite invalide = 400 en français, bibliothèque non appelée", async () => {
    for (const v of ["0", "201", "-3", "abc", "2.5", "", "1e2"]) {
      const res = await getRuns(new Request(`${BASE}/runs?limite=${v}`), ctx);
      expect(res.status, v).toBe(400);
      expect((await res.json()).error).toContain("La limite doit être");
    }
    expect(listAudits).not.toHaveBeenCalled();
  });

  it("POST : 201 avec { run }, déclenchement MANUAL, corps vide ou {} accepté", async () => {
    enqueueAudit.mockResolvedValue({ ok: true, audit: RUN });
    for (const content of ["", "{}"]) {
      const res = await postRun(withBody("POST", "runs", content), ctx);
      expect(res.status).toBe(201);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect((await res.json()).run).toMatchObject({ id: "a1", status: "QUEUED" });
    }
    expect(enqueueAudit).toHaveBeenCalledWith("s1", "MANUAL");
  });

  it("POST : refus 404 / 409 / 400 avec le message de la bibliothèque", async () => {
    for (const [status, message] of [
      [404, "Site introuvable."],
      [409, "Un audit est déjà en cours ou en file pour ce site."],
      [400, "Le rendu JavaScript demande Chromium."],
    ] as const) {
      enqueueAudit.mockResolvedValue({ ok: false, status, message });
      const res = await postRun(withBody("POST", "runs", ""), ctx);
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: message });
    }
  });

  it("POST : un refus 409 porte un code stable en plus du message français", async () => {
    for (const [code, message] of [
      ["AUDIT_ALREADY_RUNNING", "Un audit est déjà en cours ou en file pour ce site."],
      ["SITE_ARCHIVED", "Ce site est archivé : aucun audit ne peut être lancé."],
    ] as const) {
      enqueueAudit.mockResolvedValue({ ok: false, status: 409, message, code });
      const res = await postRun(withBody("POST", "runs", ""), ctx);
      expect(res.status).toBe(409);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await res.json()).toEqual({ error: message, code });
    }
  });
});

describe("/audit/runs/[runId]", () => {
  it("GET : { run } détaillé", async () => {
    const detail: AuditRunDetail = { ...RUN, heartbeatAt: null, siteFacts: null, settings: { ...DEFAULT_AUDIT_SETTINGS } };
    getAudit.mockResolvedValue(detail);
    const res = await getRun(new Request(`${BASE}/runs/a1`), runCtx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect((await res.json()).run).toMatchObject({ id: "a1", settings: { hasCredentials: false } });
    expect(getAudit).toHaveBeenCalledWith("s1", "a1");
  });

  it("GET : audit d'un autre site ou inconnu = 404", async () => {
    getAudit.mockResolvedValue(null);
    const res = await getRun(new Request(`${BASE}/runs/a1`), runCtx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Audit introuvable." });
  });
});

describe("/audit/runs/[runId]/cancel", () => {
  it("POST : { run } annulé", async () => {
    cancelAudit.mockResolvedValue({ ok: true, audit: { ...RUN, status: "CANCELED" } });
    const res = await postCancel(withBody("POST", "runs/a1/cancel", ""), runCtx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect((await res.json()).run.status).toBe("CANCELED");
    expect(cancelAudit).toHaveBeenCalledWith("s1", "a1");
  });

  it("POST : 404 et 409 avec le message de la bibliothèque", async () => {
    cancelAudit.mockResolvedValue({ ok: false, status: 404, message: "Audit introuvable." });
    expect((await postCancel(withBody("POST", "runs/a1/cancel", ""), runCtx)).status).toBe(404);
    cancelAudit.mockResolvedValue({ ok: false, status: 409, message: "Cet audit est déjà terminé." });
    const res = await postCancel(withBody("POST", "runs/a1/cancel", ""), runCtx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Cet audit est déjà terminé." });
  });
});
