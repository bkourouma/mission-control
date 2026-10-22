import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportCreate, ReportPeriod, ReportUpdate } from "@/lib/seo/reports/types";

/**
 * Routes des rapports appelées directement, avec un service et une production SIMULÉS en mémoire.
 * Le service simulé applique lui-même la règle « un rapport ou un rapport produit d'un autre site est introuvable ».
 */

const state = vi.hoisted(() => ({
  reports: new Map<string, { siteId: string; dto: Record<string, unknown> }>(),
  runs: new Map<string, { siteId: string; reportId: string; dto: Record<string, unknown>; pdf: Buffer | null }>(),
  seq: 0,
  produceFails: null as number | null,
  regenerateThrows: false,
  previewArgs: [] as unknown[][],
  produceArgs: [] as unknown[][],
}));

vi.mock("@/lib/seo/reports/service", async () => {
  const { HttpError } = await import("@/lib/http");
  const own = (siteId: string, reportId: string) => {
    const r = state.reports.get(reportId);
    if (!r || r.siteId !== siteId) throw new HttpError(404, "Rapport introuvable.");
    return r;
  };
  const ownRun = (siteId: string, reportId: string, runId: string) => {
    own(siteId, reportId);
    const run = state.runs.get(runId);
    if (!run || run.siteId !== siteId || run.reportId !== reportId) throw new HttpError(404, "Rapport produit introuvable.");
    return run;
  };
  return {
    DEFAULT_RUNS_LIMIT: 50,
    MAX_RUNS_LIMIT: 200,
    listReports: async (siteId: string) =>
      [...state.reports.values()].filter((r) => r.siteId === siteId).map((r) => ({ report: r.dto, lastRun: null })),
    getReport: async (siteId: string, reportId: string) => own(siteId, reportId).dto,
    createReport: async (siteId: string, input: ReportCreate) => {
      if ([...state.reports.values()].filter((r) => r.siteId === siteId).length >= 20) {
        throw new HttpError(409, "Vous avez atteint la limite de 20 rapports par site.");
      }
      const id = `rap${++state.seq}`;
      const dto = { id, siteId, name: input.name, template: input.template, blocks: input.blocks ?? [], recipients: input.recipients };
      state.reports.set(id, { siteId, dto });
      return dto;
    },
    updateReport: async (siteId: string, reportId: string, input: ReportUpdate) => {
      const r = own(siteId, reportId);
      r.dto = { ...r.dto, ...input };
      return r.dto;
    },
    deleteReport: async (siteId: string, reportId: string) => {
      own(siteId, reportId);
      state.reports.delete(reportId);
      for (const [id, run] of state.runs) if (run.reportId === reportId) state.runs.delete(id);
    },
    listRuns: async (siteId: string, reportId: string, opts: { limit?: number } = {}) => {
      own(siteId, reportId);
      return [...state.runs.values()].filter((r) => r.reportId === reportId).slice(0, opts.limit ?? 50).map((r) => r.dto);
    },
    getRun: async (siteId: string, reportId: string, runId: string) => ownRun(siteId, reportId, runId).dto,
    updateRunSummary: async (siteId: string, reportId: string, runId: string, summary: string) => {
      const run = ownRun(siteId, reportId, runId);
      if (run.dto.status === "SENT") throw new HttpError(409, "Ce rapport a déjà été envoyé : son résumé n'est plus modifiable.");
      run.dto = { ...run.dto, summary };
      return run.dto;
    },
  };
});

vi.mock("@/lib/seo/reports/produce", async () => {
  const { HttpError } = await import("@/lib/http");
  const ownRun = (siteId: string, reportId: string, runId: string) => {
    const run = state.runs.get(runId);
    const rep = state.reports.get(reportId);
    if (!run || !rep || run.siteId !== siteId || rep.siteId !== siteId || run.reportId !== reportId) throw new HttpError(404, "Rapport produit introuvable.");
    return run;
  };
  return {
    previewReportHtml: async (siteId: string, reportId: string, period?: ReportPeriod) => {
      state.previewArgs.push([siteId, reportId, period]);
      return "<!doctype html><html><body><p>Aperçu</p></body></html>";
    },
    produceReportRun: async (siteId: string, reportId: string, opts: { period?: ReportPeriod }) => {
      state.produceArgs.push([siteId, reportId, opts]);
      if (!state.reports.get(reportId) || state.reports.get(reportId)?.siteId !== siteId) throw new HttpError(404, "Rapport introuvable.");
      if (state.produceFails) throw new HttpError(state.produceFails, "La production du PDF demande Chromium, introuvable sur ce serveur (variable AUDIT_CHROMIUM_PATH).");
      const id = `run${++state.seq}`;
      const dto = {
        id, reportId, siteId, periodStart: opts.period?.start ?? "2026-09-01", periodEnd: opts.period?.end ?? "2026-09-30",
        status: "READY", summary: null, summaryEditedAt: null, hasPdf: true, pdfBytes: 8, error: null, sentAt: null, createdAt: "2026-10-01T00:00:00.000Z",
      };
      state.runs.set(id, { siteId, reportId, dto, pdf: Buffer.from("%PDF-1.4 x") });
      return dto;
    },
    sendReportRun: async (siteId: string, reportId: string, runId: string) => {
      const run = ownRun(siteId, reportId, runId);
      if (run.dto.status === "SENT") throw new HttpError(409, "Ce rapport a déjà été envoyé.");
      run.dto = { ...run.dto, status: "SENT", sentAt: "2026-10-02T00:00:00.000Z" };
      return run.dto;
    },
    regenerateRunPdf: async (siteId: string, reportId: string, runId: string) => {
      ownRun(siteId, reportId, runId);
      if (state.regenerateThrows) throw new Error("échec de régénération avec /chemin/secret.pdf");
    },
    readRunPdf: async (siteId: string, reportId: string, runId: string) => {
      const run = ownRun(siteId, reportId, runId);
      if (!run.pdf) throw new HttpError(404, "Ce rapport n'a pas de PDF.");
      return { data: run.pdf, filename: "rapport-été-2026-09-01_2026-09-30.pdf" };
    },
  };
});

import * as listRoute from "./route";
import * as reportRoute from "./[reportId]/route";
import * as previewRoute from "./[reportId]/apercu/route";
import * as runsRoute from "./[reportId]/runs/route";
import * as runRoute from "./[reportId]/runs/[runId]/route";
import * as pdfRoute from "./[reportId]/runs/[runId]/pdf/route";
import * as sendRoute from "./[reportId]/runs/[runId]/envoi/route";
import { REPORT_BODY_MAX_BYTES } from "./limits";

const SITE = "siteA";
const OTHER = "siteB";
const ctx = (siteId: string, reportId?: string, runId?: string) =>
  ({ params: Promise.resolve({ siteId, ...(reportId ? { reportId } : {}), ...(runId ? { runId } : {}) }) }) as never;
const req = (method: string, body?: unknown, query = "") =>
  new Request(`http://localhost/api/seo/x/rapports${query}`, {
    method,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

async function createReport(siteId = SITE): Promise<string> {
  const res = await listRoute.POST(req("POST", { name: "Mensuel", template: "monthly" }), ctx(siteId));
  expect(res.status).toBe(201);
  return (await res.json()).report.id;
}
async function createRun(reportId: string, siteId = SITE): Promise<string> {
  const res = await runsRoute.POST(req("POST"), ctx(siteId, reportId));
  expect(res.status).toBe(201);
  return (await res.json()).run.id;
}

beforeEach(() => {
  state.reports.clear();
  state.runs.clear();
  state.seq = 0;
  state.produceFails = null;
  state.regenerateThrows = false;
  state.previewArgs = [];
  state.produceArgs = [];
});

describe("rapports : CRUD", () => {
  it("crée, lit, liste, modifie et supprime (réponses no-store)", async () => {
    const id = await createReport();
    const get = await reportRoute.GET(req("GET"), ctx(SITE, id));
    expect(get.status).toBe(200);
    expect(get.headers.get("cache-control")).toBe("no-store");
    expect((await get.json()).report).toMatchObject({ id, name: "Mensuel" });

    const list = await listRoute.GET(req("GET"), ctx(SITE));
    const body = await list.json();
    expect(body.reports).toHaveLength(1);
    expect(body.reports[0]).toMatchObject({ report: { id }, lastRun: null });

    const patch = await reportRoute.PATCH(req("PATCH", { name: "Autre nom" }), ctx(SITE, id));
    expect(patch.status).toBe(200);
    expect((await patch.json()).report.name).toBe("Autre nom");

    const del = await reportRoute.DELETE(req("DELETE"), ctx(SITE, id));
    expect(await del.json()).toEqual({ ok: true });
    expect((await reportRoute.GET(req("GET"), ctx(SITE, id))).status).toBe(404);
  });

  it("refuse la 21e création (409) et relaie l'erreur du service", async () => {
    for (let i = 0; i < 20; i++) await createReport();
    const res = await listRoute.POST(req("POST", { name: "Un de trop" }), ctx(SITE));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("20 rapports");
  });

  it("refuse un corps invalide, trop gros, ou un JSON illisible (400)", async () => {
    expect((await listRoute.POST(req("POST", { nom: "x" }), ctx(SITE))).status).toBe(400);
    expect((await listRoute.POST(req("POST", "{pas du json"), ctx(SITE))).status).toBe(400);
    const gros = await listRoute.POST(req("POST", { name: "x".repeat(REPORT_BODY_MAX_BYTES + 10) }), ctx(SITE));
    expect(gros.status).toBe(400);
    expect((await gros.json()).error).toContain("trop volumineux");
    expect((await reportRoute.PATCH(req("PATCH", {}), ctx(SITE, await createReport()))).status).toBe(400);
  });
});

describe("aperçu", () => {
  it("renvoie du HTML isolé, avec la période demandée ou celle du modèle", async () => {
    const id = await createReport();
    const res = await previewRoute.GET(req("GET", undefined, "?debut=2026-09-01&fin=2026-09-30"), ctx(SITE, id));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).not.toContain("<script");
    expect(state.previewArgs[0]).toEqual([SITE, id, { start: "2026-09-01", end: "2026-09-30" }]);

    await previewRoute.GET(req("GET"), ctx(SITE, id));
    expect(state.previewArgs[1]?.[2]).toBeUndefined();
  });

  it("refuse une période incomplète ou invalide (400)", async () => {
    const id = await createReport();
    for (const q of ["?debut=2026-09-01", "?debut=2026-09-30&fin=2026-09-01", "?debut=abc&fin=2026-09-01"]) {
      expect((await previewRoute.GET(req("GET", undefined, q), ctx(SITE, id))).status).toBe(400);
    }
  });
});

describe("rapports produits", () => {
  it("produit à la demande (corps vide, période choisie), liste avec limite", async () => {
    const id = await createReport();
    const vide = await runsRoute.POST(req("POST"), ctx(SITE, id));
    expect(vide.status).toBe(201);
    expect(state.produceArgs[0]?.[2]).toEqual({});
    const avec = await runsRoute.POST(req("POST", { debut: "2026-08-01", fin: "2026-08-31" }), ctx(SITE, id));
    expect((await avec.json()).run).toMatchObject({ periodStart: "2026-08-01", periodEnd: "2026-08-31" });

    const list = await runsRoute.GET(req("GET", undefined, "?limite=1"), ctx(SITE, id));
    expect((await list.json()).runs).toHaveLength(1);
    expect((await runsRoute.GET(req("GET", undefined, "?limite=0"), ctx(SITE, id))).status).toBe(400);
    expect((await runsRoute.GET(req("GET", undefined, "?limite=201"), ctx(SITE, id))).status).toBe(400);
    expect((await runsRoute.GET(req("GET", undefined, "?limite=abc"), ctx(SITE, id))).status).toBe(400);
  });

  it("refuse un corps de production invalide (400) et relaie le 503 sans Chromium", async () => {
    const id = await createReport();
    for (const body of ["{pas du json", { debut: "2026-08-01" }, { debut: "2026-09-01", fin: "2026-08-01" }, { autre: 1 }, "[]", "null"]) {
      expect((await runsRoute.POST(req("POST", body), ctx(SITE, id))).status).toBe(400);
    }
    expect((await runsRoute.POST(req("POST", "x".repeat(20_000)), ctx(SITE, id))).status).toBe(400);
    state.produceFails = 503;
    const res = await runsRoute.POST(req("POST"), ctx(SITE, id));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("Chromium");
  });

  it("lit un rapport produit, modifie le résumé, refuse après envoi", async () => {
    const id = await createReport();
    const runId = await createRun(id);
    expect((await (await runRoute.GET(req("GET"), ctx(SITE, id, runId))).json()).run.id).toBe(runId);

    const patch = await runRoute.PATCH(req("PATCH", { summary: "Mon résumé" }), ctx(SITE, id, runId));
    expect(patch.status).toBe(200);
    expect((await patch.json()).run.summary).toBe("Mon résumé");

    expect((await runRoute.PATCH(req("PATCH", { summary: "  " }), ctx(SITE, id, runId))).status).toBe(400);
    expect((await runRoute.PATCH(req("PATCH", { summary: "x", autre: 1 }), ctx(SITE, id, runId))).status).toBe(400);

    expect((await sendRoute.POST(req("POST"), ctx(SITE, id, runId))).status).toBe(200);
    const refus = await runRoute.PATCH(req("PATCH", { summary: "Trop tard" }), ctx(SITE, id, runId));
    expect(refus.status).toBe(409);
  });

  it("n'échoue pas si la régénération du PDF échoue, et ne divulgue rien", async () => {
    const id = await createReport();
    const runId = await createRun(id);
    state.regenerateThrows = true;
    const res = await runRoute.PATCH(req("PATCH", { summary: "Nouveau" }), ctx(SITE, id, runId));
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("secret");
  });

  it("envoi manuel : SENT puis 409 au second appel", async () => {
    const id = await createReport();
    const runId = await createRun(id);
    const first = await sendRoute.POST(req("POST"), ctx(SITE, id, runId));
    expect(first.status).toBe(200);
    expect((await first.json()).run.status).toBe("SENT");
    expect((await sendRoute.POST(req("POST"), ctx(SITE, id, runId))).status).toBe(409);
  });

  it("sert le PDF avec les bons en-têtes ; 404 sans PDF", async () => {
    const id = await createReport();
    const runId = await createRun(id);
    const res = await pdfRoute.GET(req("GET"), ctx(SITE, id, runId));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toMatch(/^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
    expect(disposition).toContain("filename=\"rapport-ete-2026-09-01_2026-09-30.pdf\"");
    expect(disposition).toContain("rapport-%C3%A9t%C3%A9-2026-09-01_2026-09-30.pdf");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("%PDF-1.4 x");

    const sans = await runsRoute.POST(req("POST"), ctx(SITE, id));
    const sansId = (await sans.json()).run.id as string;
    state.runs.get(sansId)!.pdf = null;
    const absent = await pdfRoute.GET(req("GET"), ctx(SITE, id, sansId));
    expect(absent.status).toBe(404);
    expect((await absent.json()).error).toBe("Ce rapport n'a pas de PDF.");
  });
});

describe("isolation entre deux sites", () => {
  it("un rapport ou un rapport produit d'un autre site est introuvable, sur chaque route", async () => {
    const id = await createReport(SITE);
    const runId = await createRun(id, SITE);
    const calls: Array<[string, Promise<Response>]> = [
      ["GET rapport", reportRoute.GET(req("GET"), ctx(OTHER, id))],
      ["PATCH rapport", reportRoute.PATCH(req("PATCH", { name: "Pirate" }), ctx(OTHER, id))],
      ["DELETE rapport", reportRoute.DELETE(req("DELETE"), ctx(OTHER, id))],
      ["GET aperçu", previewRoute.GET(req("GET"), ctx(OTHER, id))],
      ["GET runs", runsRoute.GET(req("GET"), ctx(OTHER, id))],
      ["POST runs", runsRoute.POST(req("POST"), ctx(OTHER, id))],
      ["GET run", runRoute.GET(req("GET"), ctx(OTHER, id, runId))],
      ["PATCH run", runRoute.PATCH(req("PATCH", { summary: "Pirate" }), ctx(OTHER, id, runId))],
      ["GET pdf", pdfRoute.GET(req("GET"), ctx(OTHER, id, runId))],
      ["POST envoi", sendRoute.POST(req("POST"), ctx(OTHER, id, runId))],
    ];
    for (const [name, call] of calls) expect({ name, status: (await call).status }).toEqual({ name, status: 404 });
    // Un rapport produit d'un autre rapport du même site est aussi introuvable.
    const autre = await createReport(SITE);
    expect((await runRoute.GET(req("GET"), ctx(SITE, autre, runId))).status).toBe(404);
    // Rien n'a été modifié ni supprimé.
    expect(state.reports.get(id)?.dto.name).toBe("Mensuel");
    expect(state.runs.get(runId)?.dto.summary).toBeNull();
    const list = await listRoute.GET(req("GET"), ctx(OTHER));
    expect((await list.json()).reports).toEqual([]);
  });
});

describe("aucune fuite", () => {
  it("aucune réponse ne contient pdfPath", async () => {
    const id = await createReport();
    const runId = await createRun(id);
    const texts = [
      await (await listRoute.GET(req("GET"), ctx(SITE))).text(),
      await (await reportRoute.GET(req("GET"), ctx(SITE, id))).text(),
      await (await runsRoute.GET(req("GET"), ctx(SITE, id))).text(),
      await (await runRoute.GET(req("GET"), ctx(SITE, id, runId))).text(),
      await (await sendRoute.POST(req("POST"), ctx(SITE, id, runId))).text(),
    ];
    for (const t of texts) expect(t).not.toContain("pdfPath");
  });
});

