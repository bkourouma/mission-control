import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrawlContext, CrawlResult, GuardedFetcher, PageRenderer } from "@/lib/seo/audit/crawl-types";
import type { JobDeps } from "@/lib/seo/audit/job-run";

/** Job d'un audit contre une VRAIE base SQLite temporaire (migrations réelles) ; le robot et ses voisins sont simulés, aucun réseau. */

let dir: string;
let db: typeof import("@/lib/db");
let job: typeof import("@/lib/seo/audit/job-run");
let settingsLib: typeof import("@/lib/seo/audit/schedule-settings");
let render: typeof import("@/lib/seo/audit/render-path");

const USER = "utilisateur-secret-xyz";
const PASS = "motdepasse-secret-123";

let seq = 0;
const makeSite = async (settings: Record<string, unknown> = {}) => {
  seq++;
  const id = (await db.prisma.site.create({ data: { name: `Site ${seq}`, domain: `site${seq}.com`, scopeValue: `site${seq}.com` } })).id;
  if (Object.keys(settings).length > 0) await settingsLib.updateAuditSettings(id, settings);
  return id;
};
const makeRunning = (siteId: string, extra: Record<string, unknown> = {}) =>
  db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "RUNNING", startedAt: new Date(), heartbeatAt: new Date(), ...extra } });
const reload = (id: string) => db.prisma.siteAudit.findUniqueOrThrow({ where: { id } });

const FACTS = { marqueur: "faits-du-site" } as unknown as CrawlResult["facts"];
const result = (extra: Partial<CrawlResult> = {}): CrawlResult => ({
  outcome: "completed",
  pagesDiscovered: 12,
  pagesCrawled: 10,
  limitReached: false,
  externalProbes: 0,
  truncatedPages: { count: 0, urls: [] },
  facts: FACTS,
  links: { storedLinks: 0, internalLinks: 0, brokenInternalLinks: 0, orphanPages: 0 },
  ...extra,
});

/** Dépendances simulées : les appels sont consignés dans `calls`. */
function makeDeps(calls: string[], over: Partial<JobDeps> = {}): Partial<JobDeps> {
  return {
    runCrawl: async () => {
      calls.push("crawl");
      return result();
    },
    finalizeAudit: async (id) => {
      calls.push("finalize");
      await db.prisma.siteAudit.updateMany({ where: { id, status: "RUNNING" }, data: { status: "SUCCESS", finishedAt: new Date() } });
    },
    runSpeedMeasures: async () => {
      calls.push("speed");
    },
    applyRetention: async () => {
      calls.push("retention");
    },
    createStore: () => ({ savePages: async () => {}, finalizeLinks: async () => ({ storedLinks: 0, internalLinks: 0, brokenInternalLinks: 0, orphanPages: 0 }) }),
    createFetcher: () => ({}) as GuardedFetcher,
    chromiumPath: () => "/usr/bin/chromium-test",
    dashboardUrl: () => "https://tableau.exemple.test",
    ...over,
  };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-job-run-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  job = await import("@/lib/seo/audit/job-run");
  settingsLib = await import("@/lib/seo/audit/schedule-settings");
  render = await import("@/lib/seo/audit/render-path");
}, 60_000);

afterAll(async () => {
  await job?.waitForSpeedSeries();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.siteAudit.deleteMany({});
});

afterEach(async () => {
  await job.waitForSpeedSeries();
  vi.restoreAllMocks();
});

describe("runAudit : succès", () => {
  it("enchaîne exploration, faits du site, contrôles, vitesse et rétention, et recopie les compteurs", async () => {
    const siteId = await makeSite();
    const a = await makeRunning(siteId);
    const calls: string[] = [];
    const deps = makeDeps(calls, {
      runCrawl: async () => {
        calls.push("crawl");
        return result();
      },
      finalizeAudit: async (id) => {
        const mid = await reload(id);
        calls.push(`finalize(faits=${mid.siteFacts.includes("faits-du-site")},pages=${mid.pagesCrawled}/${mid.pagesDiscovered})`);
        await db.prisma.siteAudit.updateMany({ where: { id, status: "RUNNING" }, data: { status: "SUCCESS", finishedAt: new Date() } });
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
    await job.waitForSpeedSeries(); // la série PageSpeed part détachée, après la rétention
    expect(calls).toEqual(["crawl", "finalize(faits=true,pages=10/12)", "retention", "speed"]);
    const r = await reload(a.id);
    expect(r).toMatchObject({ status: "SUCCESS", pagesDiscovered: 12, pagesCrawled: 10, error: null });
    expect(r.finishedAt).not.toBeNull();
  });

  it("écrit les pages tronquées dans siteFacts.crawl.truncatedPages", async () => {
    const a = await makeRunning(await makeSite());
    const truncatedPages = { count: 3, urls: ["https://site.test/a", "https://site.test/b"] };
    const deps = makeDeps([], { runCrawl: async () => result({ truncatedPages }) });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
    const facts = JSON.parse((await reload(a.id)).siteFacts);
    expect(facts.marqueur).toBe("faits-du-site");
    expect(facts.crawl.truncatedPages).toEqual(truncatedPages);
  });

  it("pose SUCCESS lui-même si finalizeAudit ne l'a pas fait", async () => {
    const a = await makeRunning(await makeSite());
    const calls: string[] = [];
    expect(await job.runAudit(a.id, makeDeps(calls, { finalizeAudit: async () => {} }))).toBe("SUCCESS");
    const r = await reload(a.id);
    expect(r.status).toBe("SUCCESS");
    expect(r.finishedAt).not.toBeNull();
  });

  it("une vitesse qui lève ne change pas le statut SUCCESS", async () => {
    const a = await makeRunning(await makeSite());
    const calls: string[] = [];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = makeDeps(calls, {
      runSpeedMeasures: async () => {
        throw new Error("PageSpeed indisponible");
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
    await job.waitForSpeedSeries();
    expect(calls).toContain("retention");
    expect((await reload(a.id)).status).toBe("SUCCESS");
    expect(err).toHaveBeenCalled();
  });

  it("une rétention qui lève ne change pas le statut SUCCESS", async () => {
    const a = await makeRunning(await makeSite());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = makeDeps([], {
      applyRetention: async () => {
        throw new Error("base occupée");
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
    expect((await reload(a.id)).status).toBe("SUCCESS");
  });

  it("met à jour la progression et le battement de vie via onProgress", async () => {
    const a = await makeRunning(await makeSite(), { heartbeatAt: new Date(Date.now() - 3_600_000) });
    const deps = makeDeps([], {
      runCrawl: async (ctx: CrawlContext) => {
        await ctx.onProgress?.({ pagesDiscovered: 7, pagesCrawled: 3 });
        const mid = await reload(a.id);
        expect(mid.pagesDiscovered).toBe(7);
        expect(mid.pagesCrawled).toBe(3);
        expect(Date.now() - (mid.heartbeatAt?.getTime() ?? 0)).toBeLessThan(10_000);
        return result();
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
  });

  it("le minuteur de battement de vie fait avancer heartbeatAt pendant une longue étape", async () => {
    const old = new Date(Date.now() - 3_600_000);
    const a = await makeRunning(await makeSite(), { heartbeatAt: old });
    let seen: Date | null = null;
    const deps = makeDeps([], {
      heartbeatMs: 20,
      runCrawl: async () => {
        await new Promise((r) => setTimeout(r, 300));
        seen = (await reload(a.id)).heartbeatAt;
        return result();
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
    expect(seen).not.toBeNull();
    expect(seen!.getTime()).toBeGreaterThan(old.getTime() + 3_000_000);
  });
});

describe("runAudit : échecs et annulation", () => {
  it("échec du crawl : FAILED, message français sans secret ni adresse", async () => {
    const siteId = await makeSite({ credentials: { utilisateur: USER, motDePasse: PASS } });
    const a = await makeRunning(siteId);
    const calls: string[] = [];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = makeDeps(calls, {
      runCrawl: async () => {
        throw new Error(`connexion refusée vers https://site.com/page?token=${PASS} (${USER}:${PASS}) fichier C:\\secret\\cle.txt`);
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("FAILED");
    const r = await reload(a.id);
    expect(r.status).toBe("FAILED");
    expect(r.finishedAt).not.toBeNull();
    expect(r.error).toMatch(/^L'audit s'est arrêté sur une erreur inattendue/);
    expect(r.error).not.toContain(PASS);
    expect(r.error).not.toContain(USER);
    expect(r.error).not.toContain("https://");
    expect(calls).not.toContain("finalize");
    expect(JSON.stringify(err.mock.calls)).not.toContain(PASS);
  });

  it("une FetchGuardError garde son message (déjà sûr)", async () => {
    const { FetchGuardError } = await import("@/lib/seo/audit/fetch-guard");
    const a = await makeRunning(await makeSite());
    const deps = makeDeps([], {
      runCrawl: async () => {
        throw new FetchGuardError("DNS", "Le domaine du site est introuvable (DNS).");
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await job.runAudit(a.id, deps)).toBe("FAILED");
    expect((await reload(a.id)).error).toBe("Le domaine du site est introuvable (DNS).");
  });

  it("n'écrase pas un CANCELED survenu pendant l'exploration, même si le robot échoue ensuite", async () => {
    const a = await makeRunning(await makeSite());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = makeDeps([], {
      runCrawl: async () => {
        await db.prisma.siteAudit.updateMany({ where: { id: a.id }, data: { status: "CANCELED", finishedAt: new Date() } });
        throw new Error("boum");
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("CANCELED");
    const r = await reload(a.id);
    expect(r.status).toBe("CANCELED");
    expect(r.error).toBeNull();
  });

  it("annulation pendant l'exploration : CANCELED, ni contrôles ni vitesse ni rétention", async () => {
    const a = await makeRunning(await makeSite());
    const calls: string[] = [];
    let tick = 0;
    const deps = makeDeps(calls, {
      now: () => new Date(Date.now() + 5_000 * ++tick),
      runCrawl: async (ctx: CrawlContext) => {
        calls.push("crawl");
        expect(await ctx.shouldCancel?.()).toBe(false);
        await db.prisma.siteAudit.updateMany({ where: { id: a.id }, data: { status: "CANCELED" } }); // la route d'annulation
        expect(await ctx.shouldCancel?.()).toBe(true);
        return result({ outcome: "canceled", pagesCrawled: 1 });
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("CANCELED");
    expect(calls).toEqual(["crawl"]);
    const r = await reload(a.id);
    expect(r.status).toBe("CANCELED");
    expect(r.finishedAt).not.toBeNull();
    expect(r.siteFacts).toBe("{}");
  });

  it("n'interroge la base qu'une fois par seconde pour l'annulation", async () => {
    const a = await makeRunning(await makeSite());
    let polled = 0;
    const deps = makeDeps([], {
      now: () => new Date(1_000_000), // l'horloge est figée : une seule interrogation possible
      runCrawl: async (ctx: CrawlContext) => {
        for (let i = 0; i < 20; i++) if (await ctx.shouldCancel?.()) polled++;
        await db.prisma.siteAudit.updateMany({ where: { id: a.id }, data: { status: "CANCELED" } });
        for (let i = 0; i < 20; i++) if (await ctx.shouldCancel?.()) polled++;
        return result({ outcome: "canceled" });
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("CANCELED");
    expect(polled).toBe(0); // l'annulation n'est vue qu'après la seconde suivante
  });

  it("Chromium manquant avec le rendu JavaScript : FAILED avec le message prévu, sans explorer", async () => {
    const a = await makeRunning(await makeSite({ renderJs: true }));
    const calls: string[] = [];
    expect(await job.runAudit(a.id, makeDeps(calls, { chromiumPath: () => null }))).toBe("FAILED");
    const r = await reload(a.id);
    expect(r.status).toBe("FAILED");
    expect(r.error).toBe(render.CHROMIUM_MISSING_MESSAGE);
    expect(calls).toEqual([]);
  });

  it("identifiants illisibles : FAILED avec le message de loadCredentials", async () => {
    const siteId = await makeSite({ credentials: { utilisateur: USER, motDePasse: PASS } });
    await db.prisma.siteAuditSettings.update({ where: { siteId }, data: { httpCredentials: "pas-du-tout-chiffre" } });
    const a = await makeRunning(siteId);
    const calls: string[] = [];
    expect(await job.runAudit(a.id, makeDeps(calls))).toBe("FAILED");
    expect((await reload(a.id)).error).toContain("identifiants HTTP enregistrés sont illisibles");
    expect(calls).toEqual([]);
  });

  it("ferme le renderer, même en cas d'erreur du robot", async () => {
    const a = await makeRunning(await makeSite({ renderJs: true }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    let closed = 0;
    let passedPath: string | null = null;
    const renderer: PageRenderer = {
      render: async () => {
        throw new Error("inutilisé");
      },
      close: async () => {
        closed++;
      },
    };
    const deps = makeDeps([], {
      createRenderer: (opts) => {
        passedPath = opts.executablePath;
        return renderer;
      },
      runCrawl: async (ctx: CrawlContext) => {
        expect(ctx.renderer).toBe(renderer);
        throw new Error("échec");
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("FAILED");
    expect(closed).toBe(1);
    expect(passedPath).toBe("/usr/bin/chromium-test");
  });

  it("ferme le renderer une seule fois, AVANT finalizeAudit", async () => {
    const a = await makeRunning(await makeSite({ renderJs: true }));
    const order: string[] = [];
    const renderer: PageRenderer = {
      render: async () => {
        throw new Error("inutilisé");
      },
      close: async () => {
        order.push("close");
      },
    };
    const deps = makeDeps([], {
      createRenderer: () => renderer,
      finalizeAudit: async (id) => {
        order.push("finalize");
        await db.prisma.siteAudit.updateMany({ where: { id, status: "RUNNING" }, data: { status: "SUCCESS", finishedAt: new Date() } });
      },
      applyRetention: async () => {
        order.push("retention");
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
    expect(order).toEqual(["close", "finalize", "retention"]);
  });

  it("ferme le renderer avant le test d'annulation (audit annulé pendant l'exploration)", async () => {
    const a = await makeRunning(await makeSite({ renderJs: true }));
    let closed = 0;
    const renderer: PageRenderer = { render: async () => { throw new Error("inutilisé"); }, close: async () => { closed++; } };
    const deps = makeDeps([], {
      createRenderer: () => renderer,
      runCrawl: async () => {
        await db.prisma.siteAudit.update({ where: { id: a.id }, data: { status: "CANCELED", finishedAt: new Date() } });
        return result({ outcome: "canceled" });
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("CANCELED");
    expect(closed).toBe(1);
  });

  it("une fermeture du renderer qui lève ne casse pas l'audit et n'est pas retentée", async () => {
    const a = await makeRunning(await makeSite({ renderJs: true }));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    let closed = 0;
    const renderer: PageRenderer = { render: async () => { throw new Error("inutilisé"); }, close: async () => { closed++; throw new Error("déjà fermé"); } };
    expect(await job.runAudit(a.id, makeDeps([], { createRenderer: () => renderer }))).toBe("SUCCESS");
    expect(closed).toBe(1);
    expect(err).toHaveBeenCalled();
  });

  it("pas de renderer sans rendu JavaScript", async () => {
    const a = await makeRunning(await makeSite());
    const deps = makeDeps([], {
      createRenderer: () => {
        throw new Error("ne doit pas être appelé");
      },
      runCrawl: async (ctx: CrawlContext) => {
        expect(ctx.renderer).toBeNull();
        return result();
      },
    });
    expect(await job.runAudit(a.id, deps)).toBe("SUCCESS");
  });
});

describe("runAudit : série PageSpeed hors file", () => {
  /** Promesse à résoudre à la main. */
  const gate = () => {
    let open!: () => void;
    const promise = new Promise<void>((r) => (open = r));
    return { promise, open };
  };
  const waitUntil = async (cond: () => boolean) => {
    for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(cond()).toBe(true);
  };

  it("l'audit suivant démarre et se termine alors que la série précédente est encore en cours", async () => {
    const a1 = await makeRunning(await makeSite());
    const a2 = await makeRunning(await makeSite());
    const g = gate();
    const events: string[] = [];
    const deps = makeDeps([], {
      runSpeedMeasures: async (_siteId, opts) => {
        events.push(`debut:${opts?.auditId}`);
        await g.promise;
        events.push(`fin:${opts?.auditId}`);
      },
    });
    expect(await job.runAudit(a1.id, deps)).toBe("SUCCESS"); // rend la main sans attendre la série
    await waitUntil(() => events.includes(`debut:${a1.id}`));
    expect(await job.runAudit(a2.id, deps)).toBe("SUCCESS"); // l'audit suivant passe pendant que la série 1 tourne
    expect(events).toEqual([`debut:${a1.id}`]);
    g.open();
    await job.waitForSpeedSeries();
    expect(events).toEqual([`debut:${a1.id}`, `fin:${a1.id}`, `debut:${a2.id}`, `fin:${a2.id}`]);
  });

  it("deux séries ne tournent jamais en même temps", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await makeRunning(await makeSite())).id);
    let active = 0;
    let maxActive = 0;
    let done = 0;
    const deps = makeDeps([], {
      runSpeedMeasures: async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 30));
        active--;
        done++;
      },
    });
    for (const id of ids) expect(await job.runAudit(id, deps)).toBe("SUCCESS");
    await job.waitForSpeedSeries();
    expect(done).toBe(3);
    expect(maxActive).toBe(1);
  });

  it("une série qui lève n'interrompt pas la suivante ni le statut SUCCESS, et le journal est sans fuite", async () => {
    const a1 = await makeRunning(await makeSite());
    const a2 = await makeRunning(await makeSite());
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const started: string[] = [];
    const deps = makeDeps([], {
      runSpeedMeasures: async (_s, opts) => {
        started.push(opts?.auditId ?? "");
        if (opts?.auditId === a1.id) throw new Error(`échec https://exemple.test/secret?key=${PASS}`);
      },
    });
    await job.runAudit(a1.id, deps);
    await job.runAudit(a2.id, deps);
    await job.waitForSpeedSeries();
    expect(started).toEqual([a1.id, a2.id]);
    expect((await reload(a1.id)).status).toBe("SUCCESS");
    expect(JSON.stringify(err.mock.calls)).not.toContain("https://exemple.test");
  });

  it("dropPendingSpeedSeries abandonne les séries pas encore commencées (arrêt du worker)", async () => {
    const a1 = await makeRunning(await makeSite());
    const a2 = await makeRunning(await makeSite());
    const g = gate();
    const started: string[] = [];
    const deps = makeDeps([], {
      runSpeedMeasures: async (_s, opts) => {
        started.push(opts?.auditId ?? "");
        await g.promise;
      },
    });
    await job.runAudit(a1.id, deps);
    await waitUntil(() => started.length === 1);
    await job.runAudit(a2.id, deps);
    expect(job.dropPendingSpeedSeries()).toBe(1);
    g.open();
    await job.waitForSpeedSeries();
    expect(started).toEqual([a1.id]);
  });
});

describe("runAudit : identifiants", () => {
  it("transmis au fetcher du site seulement, jamais écrits dans l'audit ni dans les journaux", async () => {
    const siteId = await makeSite({ credentials: { utilisateur: USER, motDePasse: PASS } });
    const a = await makeRunning(siteId);
    const spies = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")].map((s) => s.mockImplementation(() => {}));
    const created: { domain: string; credentials: unknown; allowAnyHost?: boolean; allowCredentialsOverHttp?: boolean }[] = [];
    const made: GuardedFetcher[] = [];
    const deps = makeDeps([], {
      createFetcher: (o) => {
        created.push({ domain: o.domain, credentials: o.credentials, allowAnyHost: o.allowAnyHost, allowCredentialsOverHttp: o.allowCredentialsOverHttp });
        const f = {} as GuardedFetcher;
        made.push(f);
        return f;
      },
      runCrawl: async (ctx: CrawlContext) => {
        expect(ctx.settings.hasCredentials).toBe(true);
        expect(ctx.externalFetcher).toBeTruthy();
        expect(ctx.plainFetcher).toBe(made[1]);
        expect(ctx.fetcher).toBe(made[0]);
        expect(JSON.stringify(ctx.settings)).not.toContain(PASS);
        throw new Error(`échec avec ${PASS} et ${USER}`);
      },
      runSpeedMeasures: async () => {},
    });
    await job.runAudit(a.id, deps);

    expect(created).toHaveLength(3);
    expect(created[0]).toMatchObject({ credentials: { utilisateur: USER, motDePasse: PASS }, allowCredentialsOverHttp: false }); // site https par défaut
    expect(created[1].credentials ?? null).toBeNull(); // plainFetcher : aucun identifiant
    expect(created[1].allowAnyHost).toBeFalsy();
    expect(created[2]).toMatchObject({ allowAnyHost: true }); // sonde externe
    expect(created[2].credentials ?? null).toBeNull();

    const r = await reload(a.id);
    const whole = JSON.stringify(r);
    expect(whole).not.toContain(PASS);
    expect(whole).not.toContain(USER);
    expect(JSON.parse(r.settingsSnapshot)).toMatchObject({ hasCredentials: true });
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(PASS);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(USER);
  });

  it("allowCredentialsOverHttp est vrai seulement pour une portée URL en http", async () => {
    seq++;
    const http = await db.prisma.site.create({ data: { name: `Site ${seq}`, domain: `site${seq}.com`, scope: "URL", scopeValue: `http://site${seq}.com/page` } });
    await settingsLib.updateAuditSettings(http.id, { credentials: { utilisateur: USER, motDePasse: PASS } });
    const a = await makeRunning(http.id);
    const created: { allowCredentialsOverHttp?: boolean; credentials: unknown }[] = [];
    const deps = makeDeps([], {
      createFetcher: (o) => {
        created.push({ allowCredentialsOverHttp: o.allowCredentialsOverHttp, credentials: o.credentials });
        return {} as GuardedFetcher;
      },
    });
    await job.runAudit(a.id, deps);
    expect(created[0].allowCredentialsOverHttp).toBe(true);
    expect(created[1].credentials ?? null).toBeNull();
    expect(created[1].allowCredentialsOverHttp).toBeFalsy();
  });

  it("le snapshot des réglages est figé au lancement, sans identifiants, et les faits n'en contiennent pas", async () => {
    const siteId = await makeSite({ maxPages: 321, credentials: { utilisateur: USER, motDePasse: PASS } });
    const a = await makeRunning(siteId);
    expect(await job.runAudit(a.id, makeDeps([]))).toBe("SUCCESS");
    const r = await reload(a.id);
    expect(JSON.parse(r.settingsSnapshot)).toMatchObject({ maxPages: 321, hasCredentials: true });
    expect(JSON.stringify(r)).not.toContain(PASS);
    expect(JSON.stringify(r)).not.toContain(USER);
  });
});
