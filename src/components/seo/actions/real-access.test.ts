import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { taskCreateSchema, type SeoIdeaDto, type SeoTaskDto } from "@/lib/seo/actions/types";
import { ActionsScreen } from "./actions-screen";
import { IDEAS_LIMIT, TASKS_LIMIT, createRemoteActionsApi, latestSeen } from "./actions-api";
import { USE_DEMO_DATA, createActionsApi } from "./api-source";

const BASE = "/api/seo/site%201/actions";

interface Call {
  url: string;
  method: string;
  body: unknown;
}

/** Remplace `fetch` : chaque appel est enregistré, la réponse vient du routeur de test. Aucun appel réel. */
function stubFetch(route: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = { url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
      calls.push(call);
      return route(call, calls.length - 1);
    }),
  );
  return calls;
}

const ok = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });

function idea(id: string, over: Partial<SeoIdeaDto> = {}): SeoIdeaDto {
  return {
    id, siteId: "s", type: "content", source: "gsc", page: null, keyword: null, title: `Idée ${id}`, rationale: { ctr_pct: 1.1 },
    priority: "medium", status: "NEW", createdAt: "2026-10-10T10:00:00.000Z", updatedAt: "2026-10-10T10:00:00.000Z", lastSeenAt: "2026-10-10T10:00:00.000Z",
    opportunityScore: null, opportunity: null, rule: null, pageUrl: null,
    ...over,
  };
}

function task(id: string, over: Partial<SeoTaskDto> = {}): SeoTaskDto {
  return {
    id, siteId: "s", title: `Tâche ${id}`, description: null, type: "other", assignee: null, dueDate: null, priority: "NORMAL",
    status: "TODO", completedAt: null, sourceKind: "manual", sourceId: null, page: null, keyword: null,
    createdAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z", ...over,
  };
}

const remote = () => createRemoteActionsApi("site 1");
afterEach(() => vi.unstubAllGlobals());

describe("idées", () => {
  it("listIdeas : filtre en paramètres, rien pour un filtre absent, date déduite de la vue la plus récente", async () => {
    const calls = stubFetch(() =>
      ok({ ideas: [idea("a", { lastSeenAt: "2026-10-12T08:00:00.000Z" }), idea("b", { lastSeenAt: "2026-10-15T08:00:00.000Z" })], refreshed: false }),
    );
    const result = await remote().listIdeas({ type: "ux", status: "NEW", priority: "high" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "GET", body: undefined });
    const url = new URL(calls[0].url, "http://x");
    expect(url.pathname).toBe(`${BASE}/idees`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ type: "ux", status: "NEW", priority: "high", limit: String(IDEAS_LIMIT) });
    expect(result.ideas.map((i) => i.id)).toEqual(["a", "b"]);
    expect(result.refreshedAt).toBe("2026-10-15T08:00:00.000Z");

    const calls2 = stubFetch(() => ok({ ideas: [], refreshed: false }));
    const empty = await remote().listIdeas();
    expect(calls2[0].url).toBe(`${BASE}/idees?limit=${IDEAS_LIMIT}`);
    expect(empty).toEqual({ ideas: [], refreshedAt: null });
  });

  it("la date d'actualisation est maintenant quand le serveur vient de calculer ou d'actualiser, même sans idée", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-22T12:00:00.000Z"));
    try {
      stubFetch(() => ok({ ideas: [], refreshed: true }));
      expect((await remote().listIdeas()).refreshedAt).toBe("2026-10-22T12:00:00.000Z");
      stubFetch((call) => (call.method === "POST" ? ok({ summary: {}, ideas: [] }) : ok({ ideas: [], refreshed: false })));
      expect((await remote().refreshIdeas()).refreshedAt).toBe("2026-10-22T12:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshIdeas : POST d'actualisation puis relecture filtrée sans nouveau calcul", async () => {
    const calls = stubFetch((call) =>
      call.method === "POST"
        ? ok({ summary: { created: 1 }, ideas: [idea("a", { lastSeenAt: "2026-10-20T09:00:00.000Z" }), idea("b", { status: "DISMISSED" })] })
        : ok({ ideas: [idea("a")], refreshed: false }),
    );
    const result = await remote().refreshIdeas({ status: "NEW" });
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET"]);
    expect(calls[0].url).toBe(`${BASE}/idees/actualiser`);
    expect(calls[0].body).toBeUndefined();
    const url = new URL(calls[1].url, "http://x");
    expect(Object.fromEntries(url.searchParams)).toEqual({ status: "NEW", limit: String(IDEAS_LIMIT), sans_actualisation: "1" });
    expect(result.ideas.map((i) => i.id)).toEqual(["a"]);
    expect(result.refreshedAt).toBe("2026-10-20T09:00:00.000Z");
  });

  it("setIdeaStatus : PATCH avec le statut, identifiant encodé", async () => {
    const calls = stubFetch(() => ok({ idea: idea("a/b", { status: "DISMISSED" }) }));
    const result = await remote().setIdeaStatus("a/b", "DISMISSED");
    expect(calls[0]).toEqual({ url: `${BASE}/idees/a%2Fb`, method: "PATCH", body: { status: "DISMISSED" } });
    expect(result.status).toBe("DISMISSED");
  });

  it("ideaToTask : POST avec les options (ou un corps vide) et réponse { idea, task }", async () => {
    const calls = stubFetch(() => ok({ task: task("t1"), idea: idea("i1", { status: "TASKED" }) }, 201));
    const result = await remote().ideaToTask("i1", { assignee: "Awa", priority: "HIGH" });
    expect(calls[0]).toEqual({ url: `${BASE}/idees/i1/tache`, method: "POST", body: { assignee: "Awa", priority: "HIGH" } });
    expect(result.task.id).toBe("t1");
    expect(result.idea.status).toBe("TASKED");
    await remote().ideaToTask("i1");
    expect(calls[1].body).toEqual({});
  });

  it("erreurs : le message du serveur est conservé (409 idée déjà transformée, site archivé)", async () => {
    stubFetch(() => ok({ error: "Cette idée est déjà devenue une tâche." }, 409));
    await expect(remote().ideaToTask("i1")).rejects.toMatchObject({ status: 409, message: "Cette idée est déjà devenue une tâche." });
    stubFetch(() => ok({ error: "Ce site est archivé : il est en lecture seule." }, 409));
    const error = await remote().refreshIdeas().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe("Ce site est archivé : il est en lecture seule.");
  });
});

describe("tâches", () => {
  it("listTasks : filtre en paramètres, limite maximale demandée, réponse { tasks }", async () => {
    const calls = stubFetch(() => ok({ tasks: [task("a"), task("b")] }));
    const result = await remote().listTasks({ status: "DOING", type: "ux", priority: "URGENT" });
    const url = new URL(calls[0].url, "http://x");
    expect(calls[0].method).toBe("GET");
    expect(url.pathname).toBe(`${BASE}/taches`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ status: "DOING", type: "ux", priority: "URGENT", limit: String(TASKS_LIMIT) });
    expect(result.map((t) => t.id)).toEqual(["a", "b"]);
    await remote().listTasks();
    expect(calls[1].url).toBe(`${BASE}/taches?limit=${TASKS_LIMIT}`);
  });

  it("createTask : POST du corps, réponse { task }", async () => {
    const calls = stubFetch(() => ok({ task: task("n", { title: "Nouvelle" }) }, 201));
    const input = taskCreateSchema.parse({ title: "Nouvelle" });
    const result = await remote().createTask(input);
    expect(calls[0]).toEqual({ url: `${BASE}/taches`, method: "POST", body: input });
    expect(result.title).toBe("Nouvelle");
  });

  it("updateTask : PATCH partiel, identifiant encodé", async () => {
    const calls = stubFetch(() => ok({ task: task("t 1", { status: "DONE" }) }));
    const result = await remote().updateTask("t 1", { status: "DONE" });
    expect(calls[0]).toEqual({ url: `${BASE}/taches/t%201`, method: "PATCH", body: { status: "DONE" } });
    expect(result.status).toBe("DONE");
  });

  it("deleteTask : DELETE sans corps, rien en retour", async () => {
    const calls = stubFetch(() => ok({ deleted: true }));
    await expect(remote().deleteTask("t1")).resolves.toBeUndefined();
    expect(calls[0]).toEqual({ url: `${BASE}/taches/t1`, method: "DELETE", body: undefined });
  });

  it("erreurs : message du serveur (409 limite de tâches) et réponse non JSON", async () => {
    stubFetch(() => ok({ error: "Ce site a atteint la limite de 1 000 tâches." }, 409));
    await expect(remote().createTask(taskCreateSchema.parse({ title: "x" }))).rejects.toMatchObject({
      status: 409,
      message: "Ce site a atteint la limite de 1 000 tâches.",
    });
    stubFetch(() => new Response("oups", { status: 500 }));
    await expect(remote().listTasks()).rejects.toMatchObject({ status: 500, message: "Erreur 500" });
  });
});

describe("latestSeen", () => {
  it("renvoie la date la plus récente, nulle pour une liste vide", () => {
    expect(latestSeen([])).toBeNull();
    expect(latestSeen([{ lastSeenAt: "2026-10-01T00:00:00.000Z" }, { lastSeenAt: "2026-10-03T00:00:00.000Z" }, { lastSeenAt: "2026-10-02T00:00:00.000Z" }])).toBe(
      "2026-10-03T00:00:00.000Z",
    );
  });
});

describe("accès réel", () => {
  it("l'accès par défaut n'est pas la démonstration : l'écran n'affiche pas le bandeau", () => {
    expect(USE_DEMO_DATA).toBe(false);
    const api = createActionsApi("s1");
    expect(api.demo).toBe(false);
    for (const initialTab of ["idees", "taches"] as const) {
      const html = renderToStaticMarkup(createElement(ActionsScreen, { context: { siteId: "s1" }, initialTab })).replace(/[  ]/g, " ");
      expect(html).not.toContain("Données de démonstration");
      expect(html).not.toContain("fictive");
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
  it("ni les écrans ni la page des actions n'importent les données de démonstration", () => {
    const roots = ["src/components/seo/actions", "src/app/seo/[siteId]/actions"];
    const offenders = roots
      .flatMap(sources)
      .filter((file) => !/(actions-demo|demo-ideas|demo-tasks)\.ts$/.test(file))
      .filter((file) => /from "[^"]*(actions-demo|demo-ideas|demo-tasks)"/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
