import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { SeoAlertDto } from "@/lib/seo/alerts/types";
import { createRemoteAlertsApi, MAX_PAGES, sinceDate } from "./alerts-api";
import { AlertsScreen } from "./alerts-screen";
import { USE_DEMO_DATA, createAlertsApi } from "./api-source";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");

type Call = { url: string; method: string; body: unknown };
const alertOf = (id: string) => ({ id, siteId: "s1", title: `Alerte ${id}` }) as unknown as SeoAlertDto;

/** Simule `fetch` : chaque réponse est consommée dans l'ordre ; les appels sont gardés pour les assertions. */
function stubFetch(...responses: Array<{ status?: number; json: unknown }>) {
  const calls: Call[] = [];
  const queue = [...responses];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body as string) : undefined });
      const next = queue.shift() ?? { json: {} };
      return new Response(JSON.stringify(next.json), { status: next.status ?? 200 });
    }),
  );
  return calls;
}

describe("accès réel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-22T15:30:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const api = createRemoteAlertsApi("s 1");

  it("l'accès par défaut n'est pas la démonstration : aucun bandeau", () => {
    expect(USE_DEMO_DATA).toBe(false);
    const def = createAlertsApi("s1");
    expect(def.demo).toBe(false);
    const h = html(createElement(AlertsScreen, { context: { siteId: "s1" }, api: def }));
    expect(h).not.toContain("Données de démonstration");
    expect(h).not.toContain("fictifs");
  });

  it("sinceDate : aujourd'hui moins N jours, en UTC", () => {
    expect(sinceDate(7)).toBe("2026-10-15");
    expect(sinceDate(30)).toBe("2026-09-22");
  });

  it("liste : filtres, conversion sinceDays vers from, includeDisabled, aucun paramètre absent", async () => {
    const calls = stubFetch(
      { json: { alerts: [alertOf("a")], total: 1, page: 1, pageSize: 200 } },
      { json: { alerts: [alertOf("b")], total: 1, page: 1, pageSize: 200 } },
    );
    const out = await api.listAlerts({ status: "OPEN", kind: "position_drop", severity: "critical", sinceDays: 7 });
    expect(out.map((a) => a.id)).toEqual(["a"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe("/api/seo/s%201/alertes?status=OPEN&kind=position_drop&severity=critical&from=2026-10-15&page=1&limit=200");

    const withDisabled = await api.listAlerts({ includeDisabled: true });
    expect(withDisabled.map((a) => a.id)).toEqual(["b"]);
    expect(calls[1].url).toBe("/api/seo/s%201/alertes?includeDisabled=true&page=1&limit=200");
  });

  it("liste sans filtre : seulement page et limit", async () => {
    const calls = stubFetch({ json: { alerts: [], total: 0, page: 1, pageSize: 200 } });
    await api.listAlerts({ sinceDays: null });
    expect(calls[0].url).toBe("/api/seo/s%201/alertes?page=1&limit=200");
  });

  it("liste : relit les pages suivantes jusqu'au total", async () => {
    const calls = stubFetch(
      { json: { alerts: [alertOf("a"), alertOf("b")], total: 5, page: 1, pageSize: 2 } },
      { json: { alerts: [alertOf("c"), alertOf("d")], total: 5, page: 2, pageSize: 2 } },
      { json: { alerts: [alertOf("e")], total: 5, page: 3, pageSize: 2 } },
    );
    const out = await api.listAlerts();
    expect(out.map((a) => a.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(calls.map((c) => /page=(\d)/.exec(c.url)?.[1])).toEqual(["1", "2", "3"]);
  });

  it("liste : plafonne le nombre de pages relues", async () => {
    const page = { json: { alerts: [alertOf("x")], total: 100_000, page: 1, pageSize: 1 } };
    const calls = stubFetch(...Array.from({ length: 10 }, () => page));
    await api.listAlerts();
    expect(calls).toHaveLength(MAX_PAGES);
  });

  it("changement de statut : PATCH { status } puis alerte", async () => {
    const calls = stubFetch({ json: { alert: alertOf("a/1") } });
    const out = await api.setAlertStatus("a/1", "RESOLVED");
    expect(out.id).toBe("a/1");
    expect(calls[0]).toEqual({ url: "/api/seo/s%201/alertes/a%2F1", method: "PATCH", body: { status: "RESOLVED" } });
  });

  it("tâche depuis une alerte : POST { alertId } puis task (201 ou 200)", async () => {
    const calls = stubFetch({ status: 201, json: { task: { id: "t1" }, created: true } }, { json: { task: { id: "t1" }, created: false } });
    expect((await api.createTaskFromAlert(alertOf("a1"))).id).toBe("t1");
    expect((await api.createTaskFromAlert(alertOf("a1"))).id).toBe("t1");
    expect(calls[0]).toEqual({ url: "/api/seo/s%201/actions/taches/depuis-alerte", method: "POST", body: { alertId: "a1" } });
  });

  it("réglages : lecture et enregistrement partiel", async () => {
    const calls = stubFetch({ json: { settings: { enabled: true } } }, { json: { settings: { enabled: false } } });
    expect(await api.getSettings()).toEqual({ enabled: true });
    expect(await api.saveSettings({ enabled: false })).toEqual({ enabled: false });
    expect(calls[0]).toMatchObject({ url: "/api/seo/s%201/alertes/reglages", method: "GET" });
    expect(calls[1]).toEqual({ url: "/api/seo/s%201/alertes/reglages", method: "PUT", body: { enabled: false } });
  });

  it("alertes par e-mail : lecture et enregistrement sur la sous-route", async () => {
    const calls = stubFetch({ json: { email: { enabled: false, to: null } } }, { json: { email: { enabled: true, to: "a@b.com" } } });
    expect(await api.getEmailSettings()).toEqual({ enabled: false, to: null });
    expect(await api.saveEmailSettings({ enabled: true, to: "a@b.com" })).toEqual({ enabled: true, to: "a@b.com" });
    expect(calls[0]).toMatchObject({ url: "/api/seo/s%201/alertes/reglages/email", method: "GET" });
    expect(calls[1]).toEqual({ url: "/api/seo/s%201/alertes/reglages/email", method: "PUT", body: { enabled: true, to: "a@b.com" } });
  });

  it("règles : liste, création, modification, suppression", async () => {
    const calls = stubFetch(
      { json: { rules: [{ id: "r1" }] } },
      { status: 201, json: { rule: { id: "r2" } } },
      { json: { rule: { id: "r/2", enabled: false } } },
      { json: { ok: true } },
    );
    expect(await api.listRules()).toEqual([{ id: "r1" }]);
    const input = { name: "Ma règle" } as unknown as Parameters<typeof api.createRule>[0];
    expect(await api.createRule(input)).toEqual({ id: "r2" });
    expect(await api.updateRule("r/2", { enabled: false })).toMatchObject({ id: "r/2" });
    await expect(api.deleteRule("r/2")).resolves.toBeUndefined();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/seo/s%201/alertes/regles",
      "POST /api/seo/s%201/alertes/regles",
      "PATCH /api/seo/s%201/alertes/regles/r%2F2",
      "DELETE /api/seo/s%201/alertes/regles/r%2F2",
    ]);
    expect(calls[1].body).toEqual({ name: "Ma règle" });
    expect(calls[2].body).toEqual({ enabled: false });
    expect(calls[3].body).toBeUndefined();
  });

  const keywords = {
    keywords: [
      { id: "k1", query: "agence seo", status: "TRACKED", tags: ["Blog", "prix"] },
      { id: "k2", query: "écarté", status: "REJECTED", tags: ["rejet"] },
      { id: "k3", query: "devis", status: "TRACKED", tags: ["blog", " Accueil "] },
    ],
    counts: {},
    orphans: { count: 0, attachable: 0 },
  };

  it("choix de mots-clés : uniquement les mots-clés suivis", async () => {
    const calls = stubFetch({ json: keywords });
    expect(await api.listKeywordChoices()).toEqual([
      { id: "k1", keyword: "agence seo" },
      { id: "k3", keyword: "devis" },
    ]);
    expect(calls[0]).toMatchObject({ url: "/api/seo/s%201/mots-cles?status=TRACKED", method: "GET" });
  });

  it("choix d'étiquettes : union triée, sans doublon, en minuscules, suivis seulement", async () => {
    stubFetch({ json: keywords });
    expect(await api.listTagChoices()).toEqual(["accueil", "blog", "prix"]);
  });

  it("erreur du serveur : ApiError avec le message français (ex. 409 au-delà de 10 règles)", async () => {
    stubFetch({ status: 409, json: { error: "Vous ne pouvez pas créer plus de 10 règles." } });
    const err = await api.createRule({} as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).message).toBe("Vous ne pouvez pas créer plus de 10 règles.");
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
  it("ni les écrans ni la page des alertes n'importent les données de démonstration", () => {
    const roots = ["src/components/seo/alerts", "src/app/seo/[siteId]/alertes"];
    const offenders = roots
      .flatMap(sources)
      .filter((file) => !/alerts-demo\.ts$|demo-alerts-list\.ts$|demo-alert-settings\.ts$/.test(file))
      .filter((file) => /from "[^"]*(alerts-demo|demo-alerts-list|demo-alert-settings)"/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
