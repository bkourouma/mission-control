import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineInput } from "@/lib/seo/originality/ports";
import type { OriginalityReport } from "@/lib/seo/originality/types";
import type { PageSelection, TextEntry } from "@/lib/seo/page-originality/ports";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import { HttpError } from "@/lib/http";

/**
 * Routes d'originalité des pages publiées (GET, POST, GET [scanId], POST annuler) contre une VRAIE base SQLite temporaire.
 * Simulés : la lecture d'une page (readSitePage), la sélection des pages, le moteur d'originalité, le préfiltre et la notation
 * (écrits par un autre lot). `fetch` est interdit : le moindre appel réseau réel fait échouer le test.
 */

const h = vi.hoisted(() => ({
  selection: { origin: "audit", pages: [] } as PageSelection,
  readCalls: [] as { url: string; domain: string }[],
  failUrls: new Set<string>(),
  computeCalls: 0,
  gate: null as Promise<void> | null,
}));

vi.mock("@/lib/seo/originality/compute", () => ({
  defaultCompute: (input: EngineInput): OriginalityReport => {
    h.computeCalls++;
    return {
      score: 70,
      level: "watch",
      wordCount: input.text.split(/\s+/).filter(Boolean).length,
      copiedWordCount: 0,
      sources: [],
      sourcesCompared: input.sources.length,
      passages: [],
      repeats: [],
      failures: [],
    };
  },
}));

vi.mock("@/lib/seo/page-originality/select", () => ({
  loadPageSelection: async () => h.selection,
}));

vi.mock("@/lib/seo/page-originality/prefilter", () => ({
  PREFILTER_MAX_SOURCES: 35,
  createPrefilter: (pool: TextEntry[]) => ({ pick: (t: TextEntry) => pool.filter((e) => e.id !== t.id) }),
}));

vi.mock("@/lib/seo/page-originality/scoring", () => ({
  scorePage: (target: TextEntry, sources: TextEntry[], _twins: unknown, compute?: (i: EngineInput) => OriginalityReport) => {
    compute?.({ text: target.text, sources: [] });
    const low = target.url?.endsWith("/bas");
    return {
      score: low ? 25 : 85,
      level: low ? "low" : "good",
      duplicates: sources.slice(0, 1).map((s) => ({ kind: s.kind, url: s.url, documentId: s.documentId, label: s.label, sharedWordCount: 12, ratio: 0.1 })),
    };
  },
}));

vi.mock("@/lib/seo/writing/page-reader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/seo/writing/page-reader")>();
  return {
    ...actual,
    readSitePage: async (url: string, domain: string): Promise<ReadPage> => {
      h.readCalls.push({ url, domain });
      if (h.gate) await h.gate;
      if (h.failUrls.has(url)) throw new HttpError(422, "La page répond avec une erreur 404.");
      return {
        url,
        finalUrl: url,
        title: `Titre de ${url.split("/").pop()}`,
        metaDescription: null,
        h1: null,
        lang: "fr",
        headings: [],
        text: Array.from({ length: 120 }, (_, k) => `mot${k}`).join(" "),
        wordCount: 120,
        imagesCount: 0,
        readAt: "2026-10-24T10:00:00.000Z",
      };
    },
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let list: typeof import("./route");
let detail: typeof import("./[scanId]/route");
let cancel: typeof import("./[scanId]/annuler/route");
let lock: typeof import("@/lib/seo/page-originality/lock");

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-originalite-pages-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  list = await import("./route");
  detail = await import("./[scanId]/route");
  cancel = await import("./[scanId]/annuler/route");
  lock = await import("@/lib/seo/page-originality/lock");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  h.selection = { origin: "audit", pages: [] };
  h.readCalls.length = 0;
  h.failUrls.clear();
  h.computeCalls = 0;
  h.gate = null;
  fetchSpy.mockClear();
  await db.prisma.seoPageOriginalityScan.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const selPage = (domain: string, slug: string, over: Record<string, unknown> = {}) => ({
  url: `https://${domain}/${slug}`,
  title: `Sélection ${slug}`,
  wordCount: 100,
  contentHash: `h-${slug}`,
  twins: [],
  ...over,
});

const BASE = (siteId: string) => `http://localhost/api/seo/${siteId}/originalite-pages`;
const listParams = (siteId: string) => ({ params: Promise.resolve({ siteId }) }) as never;
const scanParams = (siteId: string, scanId: string) => ({ params: Promise.resolve({ siteId, scanId }) }) as never;

/** Toute réponse réussie ou avec code applicatif porte `Cache-Control: no-store`. */
function noStore(res: Response): Response {
  if (res.ok || res.status === 409) expect(res.headers.get("Cache-Control")).toBe("no-store");
  return res;
}
const getList = async (siteId: string, query = "") => noStore(await list.GET(new Request(`${BASE(siteId)}${query}`) as never, listParams(siteId)));
const postStart = async (siteId: string, body?: unknown) =>
  noStore(await list.POST(new Request(BASE(siteId), { method: "POST", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }) as never, listParams(siteId)));
const getDetail = async (siteId: string, scanId: string, query = "") =>
  noStore(await detail.GET(new Request(`${BASE(siteId)}/${scanId}${query}`) as never, scanParams(siteId, scanId)));
const postCancel = async (siteId: string, scanId: string) =>
  noStore(await cancel.POST(new Request(`${BASE(siteId)}/${scanId}/annuler`, { method: "POST" }) as never, scanParams(siteId, scanId)));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = async (res: Response) => (await res.json()) as any;

/** Attend la fin de l'arrière-plan : le verrou du site est libéré. */
async function settle(siteId: string): Promise<void> {
  for (let i = 0; i < 400 && lock.isSiteScanLocked(siteId); i++) await new Promise((r) => setTimeout(r, 25));
  expect(lock.isSiteScanLocked(siteId)).toBe(false);
}

/** Lance un scan et attend qu'il se termine. */
async function runToEnd(siteId: string) {
  const res = await postStart(siteId);
  expect(res.status).toBe(202);
  const { scan } = await read(res);
  await settle(siteId);
  return scan.id as string;
}

describe("GET : dernière analyse", () => {
  it("404 pour un site inconnu, puis analyse vide", async () => {
    expect((await getList("inconnu")).status).toBe(404);
    const site = await mkSite();
    const res = await getList(site.id);
    expect(res.status).toBe(200);
    expect(await read(res)).toEqual({ scan: null, items: [], total: 0, history: [] });
  });
});

describe("POST puis suivi jusqu'à DONE", () => {
  it("lance en 202, lit les pages du domaine du site, note, gère jumelles et pages illisibles", async () => {
    const site = await mkSite();
    h.selection = {
      origin: "audit",
      pages: [
        selPage("exemple.com", "a", { twins: [{ url: "https://exemple.com/a-bis", title: "Copie", wordCount: 90 }] }),
        selPage("exemple.com", "bas"),
        selPage("exemple.com", "panne"),
      ],
    };
    h.failUrls.add("https://exemple.com/panne");
    await db.prisma.seoWritingDocument.create({
      data: { siteId: site.id, siteDomain: "exemple.com", keyword: "mot", locationCode: 2250, languageCode: "fr", title: "Texte maison", content: "<p>un texte de l'éditeur</p>" },
    });

    const res = await postStart(site.id, { ignore: "ce corps" });
    expect(res.status).toBe(202);
    const started = await read(res);
    expect(started.scan).toMatchObject({ status: "RUNNING", origin: "audit", pagesPlanned: 3, pagesRead: 0, pagesScored: 0, error: null, finishedAt: null });
    await settle(site.id);

    const done = await read(await getList(site.id));
    expect(done.scan).toMatchObject({ id: started.scan.id, status: "DONE", pagesPlanned: 3, pagesRead: 3, pagesScored: 2, error: null });
    expect(typeof done.scan.finishedAt).toBe("string");
    expect(done.total).toBe(4);
    expect(done.history).toHaveLength(1);
    // Tri par défaut : note croissante, illisibles en dernier.
    expect(done.items.map((i: { url: string }) => i.url.split("/").pop())).toEqual(["bas", "a", "a-bis", "panne"]);
    expect(done.items[0]).toMatchObject({ score: 25, level: "low", title: "Titre de bas", wordCount: 120, readError: null });
    expect(done.items[0].duplicates[0]).toMatchObject({ kind: "PAGE" });
    const twin = done.items.find((i: { url: string }) => i.url.endsWith("a-bis"));
    expect(twin).toMatchObject({ score: 85, level: "good", title: "Copie", wordCount: 90 });
    expect(twin.duplicates).toEqual([{ kind: "PAGE", url: "https://exemple.com/a", documentId: null, label: "Titre de a", sharedWordCount: 120, ratio: 1 }]);
    expect(done.items[3]).toMatchObject({ score: null, level: null, readError: "La page répond avec une erreur 404.", duplicates: [] });

    // Seules les pages choisies sont lues (jumelles non lues), toujours avec le domaine du site.
    expect(h.readCalls.map((c) => c.url).sort()).toEqual(["https://exemple.com/a", "https://exemple.com/bas", "https://exemple.com/panne"]);
    expect(h.readCalls.every((c) => c.domain === "exemple.com")).toBe(true);
    expect(h.computeCalls).toBe(2);
    expect(fetchSpy).not.toHaveBeenCalled();

    // GET [scanId] : même forme.
    const byId = await read(await getDetail(site.id, started.scan.id));
    expect(byId).toEqual(done);
  });

  it("une page du sitemap d'un autre site est lue avec le domaine de CE site", async () => {
    const a = await mkSite();
    const b = await mkSite({ name: "Autre", domain: "autre.org", scopeValue: "autre.org" });
    h.selection = { origin: "sitemap", pages: [selPage("autre.org", "x")] };
    await runToEnd(b.id);
    expect(h.readCalls).toEqual([{ url: "https://autre.org/x", domain: "autre.org" }]);
    expect((await read(await getList(a.id))).scan).toBeNull();
    const seen = await read(await getList(b.id));
    expect(seen.scan).toMatchObject({ origin: "sitemap", status: "DONE" });
  });
});

describe("tri, filtre, fenêtre et paramètres invalides", () => {
  it("applique sort/order/level/limit/offset ; 400 sur une valeur invalide", async () => {
    const site = await mkSite();
    h.selection = { origin: "audit", pages: [selPage("exemple.com", "a"), selPage("exemple.com", "bas"), selPage("exemple.com", "panne"), selPage("exemple.com", "c", { wordCount: 5 })] };
    h.failUrls.add("https://exemple.com/panne");
    const scanId = await runToEnd(site.id);
    const names = (body: { items: { url: string }[] }) => body.items.map((i) => i.url.split("/").pop());

    expect(names(await read(await getDetail(site.id, scanId, "?sort=url&order=desc")))).toEqual(["panne", "c", "bas", "a"]);
    expect(names(await read(await getDetail(site.id, scanId, "?level=low")))).toEqual(["bas"]);
    const errors = await read(await getList(site.id, "?level=error"));
    expect(names(errors)).toEqual(["panne"]);
    expect(errors.total).toBe(1);
    const page = await read(await getList(site.id, "?sort=url&limit=2&offset=1"));
    expect(names(page)).toEqual(["bas", "c"]);
    expect(page.total).toBe(4);
    expect(names(await read(await getList(site.id, "?order=desc")))).toEqual(["a", "c", "bas", "panne"]);

    for (const bad of ["?sort=zzz", "?order=up", "?level=bad", "?limit=0", "?limit=101", "?limit=abc", "?offset=-1", "?offset=1.5"]) {
      const res = await getList(site.id, bad);
      expect(res.status, bad).toBe(400);
      expect(typeof (await read(res)).error).toBe("string");
    }
    expect((await getDetail(site.id, scanId, "?limit=0")).status).toBe(400);
  });

  it("l'ordre des contrôles est 404 avant 400", async () => {
    const site = await mkSite();
    expect((await getList("inconnu", "?sort=zzz")).status).toBe(404);
    expect((await getDetail(site.id, "inconnu", "?sort=zzz")).status).toBe(404);
  });
});

describe("annulation et verrou", () => {
  it("annule un scan en cours : CANCELED conservé après la fin de l'arrière-plan ; une seconde annulation reçoit 409", async () => {
    const site = await mkSite();
    h.selection = { origin: "audit", pages: [selPage("exemple.com", "a"), selPage("exemple.com", "b"), selPage("exemple.com", "c")] };
    let open!: () => void;
    h.gate = new Promise<void>((r) => (open = r));

    const { scan } = await read(await postStart(site.id));
    while (h.readCalls.length === 0) await new Promise((r) => setTimeout(r, 10));

    // Un second lancement pendant le scan : 409 scan_running.
    const dup = await postStart(site.id);
    expect(dup.status).toBe(409);
    expect(await read(dup)).toMatchObject({ code: "scan_running" });

    const canceled = await cancel.POST(new Request(`${BASE(site.id)}/${scan.id}/annuler`, { method: "POST" }) as never, scanParams(site.id, scan.id));
    expect(canceled.status).toBe(200);
    expect((await read(canceled)).scan).toMatchObject({ id: scan.id, status: "CANCELED" });

    open();
    await settle(site.id);
    const after = await read(await getList(site.id));
    expect(after.scan.status).toBe("CANCELED");
    expect(typeof after.scan.finishedAt).toBe("string");
    expect(after.items).toEqual([]);
    expect(h.computeCalls).toBe(0);

    const again = await postCancel(site.id, scan.id);
    expect(again.status).toBe(409);
    expect(await read(again)).toMatchObject({ code: "scan_finished" });
  });

  it("annuler un scan terminé : 409 scan_finished ; 404 pour un scan inconnu ou d'un autre site", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.org", scopeValue: "autre.org" });
    h.selection = { origin: "audit", pages: [selPage("exemple.com", "a")] };
    const scanId = await runToEnd(site.id);
    const done = await postCancel(site.id, scanId);
    expect(done.status).toBe(409);
    expect(await read(done)).toMatchObject({ code: "scan_finished" });
    expect((await postCancel(site.id, "inconnu")).status).toBe(404);
    expect((await postCancel("inconnu", scanId)).status).toBe(404);
    expect((await postCancel(other.id, scanId)).status).toBe(404);
  });
});

describe("404 et 409 au lancement", () => {
  it("404 pour un site inconnu ; GET [scanId] 404 pour un scan inconnu ou d'un autre site", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.org", scopeValue: "autre.org" });
    h.selection = { origin: "audit", pages: [selPage("exemple.com", "a")] };
    expect((await postStart("inconnu")).status).toBe(404);
    const scanId = await runToEnd(site.id);
    expect((await getDetail(site.id, "inconnu")).status).toBe(404);
    expect((await getDetail(other.id, scanId)).status).toBe(404);
    expect((await getDetail("inconnu", scanId)).status).toBe(404);
    expect((await getDetail(site.id, scanId)).status).toBe(200);
  });

  it("site archivé : 409 site_archived ; aucune page : 409 no_pages et rien n'est créé", async () => {
    const archived = await mkSite({ archivedAt: new Date() });
    h.selection = { origin: "audit", pages: [selPage("exemple.com", "a")] };
    const res = await postStart(archived.id);
    expect(res.status).toBe(409);
    expect(await read(res)).toMatchObject({ code: "site_archived" });

    const site = await mkSite({ name: "Vide", domain: "vide.org", scopeValue: "vide.org" });
    h.selection = { origin: "audit", pages: [] };
    const none = await postStart(site.id);
    expect(none.status).toBe(409);
    expect(await read(none)).toEqual({ error: "Aucune page publiée à analyser : lancez d'abord un audit du site.", code: "no_pages" });
    expect(lock.isSiteScanLocked(site.id)).toBe(false);
    expect(await db.prisma.seoPageOriginalityScan.count()).toBe(0);
  });

  it("un scan RUNNING laissé par un processus précédent passe en FAILED à la lecture", async () => {
    const site = await mkSite();
    await db.prisma.seoPageOriginalityScan.create({ data: { siteId: site.id, status: "RUNNING", origin: "audit", pagesPlanned: 9 } });
    const body = await read(await getList(site.id));
    expect(body.scan).toMatchObject({ status: "FAILED", error: "Analyse interrompue par un redémarrage du serveur." });
    expect(typeof body.scan.finishedAt).toBe("string");
  });

  it("garde les 5 derniers scans du site", async () => {
    const site = await mkSite();
    h.selection = { origin: "audit", pages: [selPage("exemple.com", "a")] };
    for (let i = 0; i < 6; i++) await runToEnd(site.id);
    expect(await db.prisma.seoPageOriginalityScan.count({ where: { siteId: site.id } })).toBe(5);
    expect((await read(await getList(site.id))).history).toHaveLength(5);
    // Les éléments des scans supprimés ont disparu avec eux (cascade).
    expect(await db.prisma.seoPageOriginality.count()).toBe(5);
  });
});
