import type { Transport, TransportRequest, TransportResponse } from "@/lib/dataforseo/transport";
import type { RankDevice, SerpFeature } from "@/lib/seo/rank-types";

/**
 * Faux DataForSEO pour les tests de la collecte : un transport simulé (aucun réseau) qui tient un petit « serveur » en mémoire.
 * - task_post : crée des tâches (coût 0,0066 $ chacune) avec leur étiquette ;
 * - tasks_ready : liste les tâches prêtes non encore lues ;
 * - task_get/advanced : réponse SERP réaliste (100 résultats naturels, éléments de page) ; la tâche est alors « lue ».
 * Pannes injectables : réponse perdue après création côté serveur, refus individuel d'un mot-clé, mise en attente des tâches.
 */

export interface FakeTask {
  id: string;
  tag: string | null;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: RankDevice;
  depth: number;
  priority: number | null;
  read: boolean;
}

/** Contenu SERP d'une tâche : résultats ordonnés (rang 1, 2, …, complétés jusqu'à 100 sauf `exactResults: true`) et éléments de page avec leurs domaines. */
export interface FakeSerpSpec {
  results?: Array<{ domain: string; url: string; breadcrumb?: string; title?: string }>;
  /** Vrai : n'ajoute pas de résultats de remplissage `filler-*` après `results` (permet de simuler une SERP vide ou dégradée). */
  exactResults?: boolean;
  /** Code d'état de la tâche DataForSEO. Défaut : 20000 ; 40106 garde les résultats (partiels) ; tout autre code rend une tâche sans résultat. */
  statusCode?: number;
  /** Nombre de pages lues annoncé (`pages_count`) ; absent par défaut. */
  pagesCount?: number;
  features?: Partial<Record<SerpFeature, string[]>>;
  /** Questions « Autres questions posées » : ajoutées à l'élément people_also_ask (créé au besoin), forme `title` + `expanded_element`. */
  paaQuestions?: string[];
}

export interface FakeDataForSeoOptions {
  /** Domaine du site classé par la réponse par défaut. */
  ownDomain?: string;
  /** Rang du site pour une tâche (défaut : 3 sur ordinateur, 5 sur mobile) ; null = absent du top 100. */
  rankFor?: (task: FakeTask) => number | null;
  /** Réponse complète sur mesure (prioritaire sur `rankFor`). */
  serpFor?: (task: FakeTask) => FakeSerpSpec;
  costPerTask?: number;
  /** Vrai : une tâche en échec (code d'erreur) reste dans tasks_ready après lecture. */
  failedStayReady?: boolean;
  /** Date de la réponse SERP d'une tâche (format DataForSEO « AAAA-MM-JJ hh:mm:ss +00:00 ») ; défaut : 2026-10-21 10:00:00 UTC. */
  datetimeFor?: (task: FakeTask) => string;
}

export interface FakeDataForSeo {
  transport: Transport;
  /** Compteurs d'appels par point d'accès. */
  calls: { taskPost: number; tasksReady: number; taskGet: number };
  /** Toutes les tâches créées côté « serveur ». */
  tasks: FakeTask[];
  /** Corps reçus par task_post, dans l'ordre. */
  postBodies: Array<Array<Record<string, unknown>>>;
  /** Les N prochains task_post créent les tâches puis perdent la réponse (panne réseau ambiguë). */
  loseNextPostResponses(n: number): void;
  /** Refuse individuellement ce mot-clé (code 40501) au prochain envoi et aux suivants. */
  rejectKeyword(query: string): void;
  /** Les tâches sont-elles prêtes ? (faux : tasks_ready renvoie une liste vide) */
  setReady(ready: boolean): void;
  /** Le prochain task_get échoue pour cette tâche (réseau). */
  failNextGet(count: number): void;
}

/** Réponse SERP task_get/advanced d'une tâche. */
export function buildSerpTaskResponse(task: FakeTask, spec: FakeSerpSpec, datetime = "2026-10-21 10:00:00 +00:00"): Record<string, unknown> {
  if (spec.statusCode !== undefined && spec.statusCode !== 20000 && spec.statusCode !== 40106) {
    return {
      id: task.id,
      status_code: spec.statusCode,
      status_message: spec.statusCode === 40102 ? "No Search Results." : "Task Error.",
      cost: 0,
      result: null,
      data: { keyword: task.keyword, location_code: task.locationCode, language_code: task.languageCode, device: task.device },
    };
  }
  const results = spec.results ?? [];
  const items: Array<Record<string, unknown>> = [];
  let abs = 1;
  const totalOrganic = spec.exactResults ? results.length : Math.min(task.depth, 100);
  for (let rank = 1; rank <= totalOrganic; rank++) {
    const given = results[rank - 1];
    const domain = given?.domain ?? `filler-${rank}.example.net`;
    const url = given?.url ?? `https://${domain}/page-${rank}`;
    items.push({
      type: "organic",
      rank_group: rank,
      rank_absolute: abs++,
      domain,
      url,
      ...(given?.breadcrumb ? { breadcrumb: given.breadcrumb } : {}),
      title: given?.title ?? `Résultat ${rank}`,
    });
  }
  for (const [feature, domains] of Object.entries(spec.features ?? {})) {
    items.push({
      type: feature,
      rank_group: 1,
      rank_absolute: abs++,
      items: (domains ?? []).map((d) => ({ type: `${feature}_element`, domain: d, url: `https://${d}/source` })),
    });
  }
  if (spec.paaQuestions && spec.paaQuestions.length > 0) {
    const questions = spec.paaQuestions.map((title) => ({
      type: "people_also_ask_element",
      title,
      expanded_element: [{ type: "people_also_ask_expanded_element", title: `Réponse : ${title}`, url: "https://reponse.example.org/a", domain: "reponse.example.org" }],
    }));
    const existing = items.find((it) => it.type === "people_also_ask");
    if (existing) (existing.items as unknown[]).push(...questions);
    else items.push({ type: "people_also_ask", rank_group: 1, rank_absolute: abs++, items: questions });
  }
  return {
    id: task.id,
    status_code: spec.statusCode ?? 20000,
    status_message: "Ok.",
    cost: 0,
    result: [
      {
        keyword: task.keyword,
        type: "organic",
        se_domain: "google.com",
        location_code: task.locationCode,
        language_code: task.languageCode,
        datetime,
        se_results_count: 1_000_000,
        ...(spec.pagesCount !== undefined ? { pages_count: spec.pagesCount } : {}),
        items,
      },
    ],
    data: { keyword: task.keyword, location_code: task.locationCode, language_code: task.languageCode, device: task.device },
  };
}

export function createFakeDataForSeo(options: FakeDataForSeoOptions = {}): FakeDataForSeo {
  const ownDomain = options.ownDomain ?? "exemple.com";
  const cost = options.costPerTask ?? 0.0066;
  const rankFor = options.rankFor ?? ((t: FakeTask) => (t.device === "desktop" ? 3 : 5));
  const tasks: FakeTask[] = [];
  const postBodies: FakeDataForSeo["postBodies"] = [];
  const calls = { taskPost: 0, tasksReady: 0, taskGet: 0 };
  const rejected = new Set<string>();
  let lose = 0;
  let ready = true;
  let failGets = 0;
  let seq = 0;

  const ok = (tasksOut: unknown[]): TransportResponse => ({
    status: 200,
    json: { version: "0.1", status_code: 20000, status_message: "Ok.", tasks: tasksOut },
  });

  function defaultSpec(task: FakeTask): FakeSerpSpec {
    const rank = rankFor(task);
    if (rank === null) return {};
    const results = Array.from({ length: rank - 1 }, (_, i) => ({ domain: `concurrent-${i + 1}.example.org`, url: `https://concurrent-${i + 1}.example.org/` }));
    results.push({ domain: `www.${ownDomain}`, url: `https://www.${ownDomain}/page` });
    return {
      results,
      features: { ai_overview: ["source.example.org"], people_also_ask: [ownDomain] },
    };
  }

  const transport: Transport = async (req: TransportRequest) => {
    if (req.method === "POST" && req.path === "/serp/google/organic/task_post") {
      calls.taskPost++;
      const body = (req.body ?? []) as Array<Record<string, unknown>>;
      postBodies.push(body);
      const out = body.map((b) => {
        const keyword = String(b.keyword);
        if (rejected.has(keyword)) {
          return { id: null, status_code: 40501, status_message: "Invalid Field.", cost: 0, result: null };
        }
        const task: FakeTask = {
          id: `fake-task-${++seq}`,
          tag: typeof b.tag === "string" ? b.tag : null,
          keyword,
          locationCode: Number(b.location_code),
          languageCode: String(b.language_code),
          device: b.device === "mobile" ? "mobile" : "desktop",
          depth: Number(b.depth ?? 100),
          priority: typeof b.priority === "number" ? b.priority : null,
          read: false,
        };
        tasks.push(task);
        return { id: task.id, status_code: 20100, status_message: "Task Created.", cost, result: null };
      });
      if (lose > 0) {
        lose--;
        throw new Error("coupure réseau après création côté serveur");
      }
      return ok(out);
    }
    if (req.method === "GET" && req.path === "/serp/google/organic/tasks_ready") {
      calls.tasksReady++;
      const result = ready
        ? tasks.filter((t) => !t.read).map((t) => ({ id: t.id, tag: t.tag, date_posted: "2026-10-21 09:00:00 +00:00" }))
        : [];
      return ok([{ id: "ready", status_code: 20000, cost: 0, result }]);
    }
    const m = /^\/serp\/google\/organic\/task_get\/advanced\/(.+)$/.exec(req.path);
    if (req.method === "GET" && m) {
      calls.taskGet++;
      if (failGets > 0) {
        failGets--;
        throw new Error("coupure réseau");
      }
      const task = tasks.find((t) => t.id === decodeURIComponent(m[1]!));
      if (!task) return { status: 200, json: { status_code: 20000, tasks: [{ id: m[1], status_code: 40400, result: null }] } };
      const spec = options.serpFor ? options.serpFor(task) : defaultSpec(task);
      const failed = spec.statusCode !== undefined && ![20000, 40102, 40106].includes(spec.statusCode);
      task.read = !(failed && options.failedStayReady);
      return ok([buildSerpTaskResponse(task, spec, options.datetimeFor?.(task))]);
    }
    return { status: 404, json: { status_code: 40400, tasks: [] } };
  };

  return {
    transport,
    calls,
    tasks,
    postBodies,
    loseNextPostResponses(n) {
      lose = n;
    },
    rejectKeyword(query) {
      rejected.add(query);
    },
    setReady(value) {
      ready = value;
    },
    failNextGet(count) {
      failGets = count;
    },
  };
}

/** Lundi (UTC) 19 octobre 2026 : la semaine des tests (mercredi 21 octobre 2026, 10 h UTC). */
export const TEST_NOW = new Date("2026-10-21T10:00:00Z");
