import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
import { ApiError } from "@/lib/api-client";
import { USE_DEMO_DATA, createReportsApi } from "./api-source";
import { createRemoteReportsApi } from "./reports-api";
import { ReportScreen } from "./report-screen";
import { ReportsScreen } from "./reports-screen";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");

type Call = { url: string; method: string; body: unknown };
const calls: Call[] = [];

/** Simule `fetch` : chaque appel est noté, la réponse vient de la file `answers`. Aucun appel réel. */
function stubFetch(...answers: Response[]) {
  calls.length = 0;
  const queue = [...answers];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      const next = queue.shift();
      if (!next) throw new Error("réponse non prévue");
      return next;
    }),
  );
}
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

const report = { id: "r 1", name: "Mensuel" } as never;
const run = { id: "u/1", reportId: "r 1" } as never;

describe("accès réel aux rapports", () => {
  const api = createRemoteReportsApi("site 1");
  const base = "/api/seo/site%201/rapports";

  it("n'est pas la démonstration", () => {
    expect(USE_DEMO_DATA).toBe(false);
    expect(createReportsApi("site-1").demo).toBe(false);
    expect(api.demo).toBe(false);
  });

  it("liste : ne garde que les rapports de l'enveloppe", async () => {
    stubFetch(ok({ reports: [{ report, lastRun: null }] }));
    expect(await api.listReports()).toEqual([report]);
    expect(calls[0]).toMatchObject({ url: base, method: "GET" });
  });

  it("lecture, création, modification, suppression", async () => {
    stubFetch(ok({ report }), ok({ report }, 201), ok({ report }), ok({ ok: true }));
    expect(await api.getReport("r 1")).toEqual(report);
    expect(await api.createReport({ name: "Mensuel", template: "monthly" } as never)).toEqual(report);
    expect(await api.updateReport("r 1", { name: "Autre" } as never)).toEqual(report);
    await api.deleteReport("r 1");
    expect(calls).toEqual([
      { url: `${base}/r%201`, method: "GET", body: undefined },
      { url: base, method: "POST", body: { name: "Mensuel", template: "monthly" } },
      { url: `${base}/r%201`, method: "PATCH", body: { name: "Autre" } },
      { url: `${base}/r%201`, method: "DELETE", body: undefined },
    ]);
  });

  it("comptes expéditeurs : activés et non fictifs seulement, sans secret", async () => {
    stubFetch(
      ok([
        { id: "a", label: "Gmail", email: "a@x.fr", enabled: true, canSend: true, smtp: { host: "h" } },
        { id: "d", label: "Sans SMTP", email: "d@x.fr", enabled: true, canSend: false },
        { id: "b", label: "Éteint", email: "b@x.fr", enabled: false, canSend: true },
        { id: "c", label: "Démo", email: "c@x.fr", enabled: true, canSend: true, demo: true },
      ]),
    );
    expect(await api.listSenderAccounts()).toEqual([{ id: "a", label: "Gmail", email: "a@x.fr" }]);
    expect(calls[0]).toMatchObject({ url: "/api/accounts", method: "GET" });
  });

  it("aperçu : lit du HTML, avec ou sans période", async () => {
    stubFetch(new Response("<html>A</html>", { status: 200 }), new Response("<html>B</html>", { status: 200 }));
    expect(await api.getPreview("r 1")).toEqual({ html: "<html>A</html>" });
    expect(await api.getPreview("r 1", { start: "2026-01-01", end: "2026-01-31" })).toEqual({ html: "<html>B</html>" });
    expect(calls.map((c) => c.url)).toEqual([`${base}/r%201/apercu`, `${base}/r%201/apercu?debut=2026-01-01&fin=2026-01-31`]);
  });

  it("aperçu : l'erreur du serveur est lue dans le JSON", async () => {
    stubFetch(ok({ error: "Chromium indisponible." }, 503));
    await expect(api.getPreview("r 1")).rejects.toMatchObject({ name: "ApiError", status: 503, message: "Chromium indisponible." });
  });

  it("rapports produits : liste, production, résumé, envoi, PDF", async () => {
    stubFetch(ok({ runs: [run] }), ok({ run }, 201), ok({ run }), ok({ run }));
    expect(await api.listRuns("r 1")).toEqual([run]);
    expect(await api.produceRun("r 1")).toEqual(run);
    expect(await api.updateRunSummary("r 1", "u/1", "Bilan")).toEqual(run);
    expect(await api.sendRun("r 1", "u/1")).toEqual(run);
    expect(calls).toEqual([
      { url: `${base}/r%201/runs`, method: "GET", body: undefined },
      { url: `${base}/r%201/runs`, method: "POST", body: undefined },
      { url: `${base}/r%201/runs/u%2F1`, method: "PATCH", body: { summary: "Bilan" } },
      { url: `${base}/r%201/runs/u%2F1/envoi`, method: "POST", body: undefined },
    ]);
    expect(api.pdfHref("r 1", "u/1")).toBe(`${base}/r%201/runs/u%2F1/pdf`);
  });

  it("une erreur du serveur garde son message français", async () => {
    stubFetch(ok({ error: "Ce rapport a déjà été envoyé." }, 409));
    const error = await api.sendRun("r 1", "u/1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: "Ce rapport a déjà été envoyé." });
  });
});

describe("écrans", () => {
  it("l'accès par défaut n'affiche aucun bandeau de démonstration", () => {
    const context = { siteId: "site-1" };
    const api = createReportsApi(context.siteId);
    for (const el of [createElement(ReportsScreen, { context, api }), createElement(ReportScreen, { context, reportId: "r1", api })]) {
      const h = html(el);
      expect(h).not.toContain("Données de démonstration");
      expect(h).not.toContain("fictive");
    }
  });
});

/** Fichiers (hors tests) d'un dossier, récursivement. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("dépendances à la démonstration", () => {
  it("ni les écrans ni les pages ne chargent les données de démonstration", () => {
    const roots = ["src/components/seo/reports", "src/app/seo/[siteId]/rapports", "src/app/seo/[siteId]/parametres"];
    const offenders = roots
      .flatMap(sources)
      .filter((file) => !/(reports-demo|branding-demo|demo-preview)\.ts$/.test(file))
      .filter((file) => /from "[^"]*(reports-demo|branding-demo|demo-preview)"/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
