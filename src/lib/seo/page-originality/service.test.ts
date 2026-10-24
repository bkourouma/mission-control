import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError, notFound } from "@/lib/http";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import type { WritingSite } from "@/lib/seo/writing/route-kit";
import type { PageItemRow, PageScanRow } from "./mapper";
import type { PageSelection, SelectedPage, TextEntry } from "./ports";
import { isSiteScanLocked } from "./lock";
import { cancelPageScan, getPageOriginality, startPageScan, type PageScanDeps } from "./service";
import {
  newestScanFirst,
  ORPHAN_SCAN_MESSAGE,
  queryItems,
  scanPruneIds,
  type NewPageItem,
  type NewPageScan,
  type PageScanPatch,
  type PageScanStore,
} from "./store";

/** Faux store en mémoire (mêmes règles que la version Prisma). */
function memoryStore() {
  const scans: PageScanRow[] = [];
  const items: PageItemRow[] = [];
  const log: { id: string; patch: PageScanPatch }[] = [];
  let seq = 0;
  let clock = 0;
  const store: PageScanStore = {
    async createScan(data: NewPageScan) {
      const row: PageScanRow = {
        id: `scan${++seq}`,
        siteId: data.siteId,
        status: "RUNNING",
        origin: data.origin,
        pagesPlanned: data.pagesPlanned,
        pagesRead: 0,
        pagesScored: 0,
        error: null,
        startedAt: new Date(Date.UTC(2026, 9, 24, 10, 0, ++clock)),
        finishedAt: null,
      };
      scans.push(row);
      return { ...row };
    },
    async updateScan(id, patch, onlyIfStatus) {
      const row = scans.find((s) => s.id === id);
      if (!row || (onlyIfStatus && row.status !== onlyIfStatus)) return false;
      Object.assign(row, patch);
      log.push({ id, patch });
      return true;
    },
    async createItem(data: NewPageItem) {
      items.push({ id: `item${++seq}`, ...data });
    },
    async listScans(siteId, limit) {
      return scans
        .filter((s) => s.siteId === siteId)
        .sort(newestScanFirst)
        .slice(0, limit)
        .map((s) => ({ ...s }));
    },
    async getScan(siteId, scanId) {
      const s = scans.find((x) => x.id === scanId && x.siteId === siteId);
      return s ? { ...s } : null;
    },
    async listItems(scanId, query) {
      return queryItems(
        items.filter((i) => i.scanId === scanId),
        query,
      );
    },
    async failOrphans(siteId, activeIds, message, finishedAt) {
      let n = 0;
      for (const s of scans) {
        if (s.siteId === siteId && s.status === "RUNNING" && !activeIds.includes(s.id)) {
          Object.assign(s, { status: "FAILED", error: message, finishedAt });
          n++;
        }
      }
      return n;
    },
    async pruneScans(siteId, keep) {
      const ids = scanPruneIds(
        scans.filter((s) => s.siteId === siteId),
        keep,
      );
      for (const id of ids) {
        scans.splice(
          scans.findIndex((s) => s.id === id),
          1,
        );
        for (let i = items.length - 1; i >= 0; i--) if (items[i].scanId === id) items.splice(i, 1);
      }
      return ids.length;
    },
  };
  return { store, scans, items, log };
}

const mkSite = (id: string, over: Partial<WritingSite> = {}): WritingSite => ({
  id,
  name: "Exemple",
  domain: "exemple.com",
  scope: "domain",
  scopeValue: "exemple.com",
  country: "CI",
  language: "fr",
  archivedAt: null,
  ...over,
});
const mkPage = (n: number, over: Partial<SelectedPage> = {}): SelectedPage => ({
  url: `https://exemple.com/p${n}`,
  title: `Sélection ${n}`,
  wordCount: 100 + n,
  contentHash: `hash${n}`,
  twins: [],
  ...over,
});
const readPageOf = (url: string): ReadPage => ({
  url,
  finalUrl: url,
  title: `Lu ${url.slice(-2)}`,
  metaDescription: null,
  h1: null,
  lang: "fr",
  headings: [],
  text: `texte de ${url}`,
  wordCount: 7,
  imagesCount: 0,
  readAt: "2026-10-24T10:00:00.000Z",
});
const NOW = new Date("2026-10-24T12:00:00.000Z");

interface Harness {
  deps: PageScanDeps;
  mem: ReturnType<typeof memoryStore>;
  scored: { target: TextEntry; sources: TextEntry[]; twins: { url: string; title: string | null }[] }[];
}

function harness(siteId: string, pages: SelectedPage[], over: PageScanDeps = {}, site: Partial<WritingSite> = {}): Harness {
  const mem = memoryStore();
  const scored: Harness["scored"] = [];
  const selection: PageSelection = { origin: "audit", pages };
  const deps: PageScanDeps = {
    store: mem.store,
    loadSite: async (id) => {
      if (id !== siteId) throw notFound("Site");
      return mkSite(siteId, site);
    },
    loadSelection: async () => selection,
    readPage: async (url) => readPageOf(url),
    loadSiteTexts: async () => [{ id: "doc1", title: "Mon texte", keyword: "mot", content: "<p>contenu du texte</p>", updatedAt: NOW }],
    createPrefilter: (pool) => ({ pick: (t) => pool.filter((e) => e.id !== t.id) }),
    scorePage: (target, sources, twins) => {
      scored.push({ target, sources, twins });
      const low = target.url?.endsWith("p3");
      return {
        score: low ? 30 : 90,
        level: low ? "low" : "good",
        duplicates: [{ kind: "PAGE", url: "https://exemple.com/autre", documentId: null, label: "Autre", sharedWordCount: 5, ratio: 0.2 }],
      };
    },
    now: () => NOW,
    sleep: async () => {},
    delayMs: 0,
    ...over,
  };
  return { deps, mem, scored };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("startPageScan : scan nominal", () => {
  it("lit, note, crée les éléments (jumelles comprises) et passe à DONE", async () => {
    const h = harness("s1", [mkPage(1, { twins: [{ url: "https://exemple.com/p1-bis", title: "Jumelle", wordCount: 111 }] }), mkPage(2), mkPage(3)]);
    const { scan, completion } = await startPageScan("s1", h.deps);
    expect(scan).toMatchObject({ status: "RUNNING", origin: "audit", pagesPlanned: 3, pagesRead: 0, pagesScored: 0, finishedAt: null });
    expect(isSiteScanLocked("s1")).toBe(true);
    await completion;
    expect(isSiteScanLocked("s1")).toBe(false);

    const row = h.mem.scans[0];
    expect(row).toMatchObject({ status: "DONE", pagesRead: 3, pagesScored: 3, error: null });
    expect(row.finishedAt).toEqual(NOW);
    // Progression persistée page après page.
    expect(h.mem.log.map((l) => l.patch.pagesRead).filter((v) => v !== undefined)).toEqual([1, 2, 3]);
    expect(h.mem.log.map((l) => l.patch.pagesScored).filter((v) => v !== undefined)).toEqual([1, 2, 3]);

    expect(h.mem.items).toHaveLength(4);
    const byUrl = new Map(h.mem.items.map((i) => [i.url, i]));
    expect(byUrl.get("https://exemple.com/p1")).toMatchObject({ title: "Lu p1", wordCount: 7, score: 90, level: "good", contentHash: "hash1", readError: null });
    expect(byUrl.get("https://exemple.com/p3")).toMatchObject({ score: 30, level: "low" });
    // Jumelle : mêmes note et niveau, doublons = la page gardée, sans lecture.
    const twin = byUrl.get("https://exemple.com/p1-bis")!;
    expect(twin).toMatchObject({ score: 90, level: "good", title: "Jumelle", wordCount: 111, contentHash: "hash1" });
    expect(JSON.parse(twin.duplicates)).toEqual([{ kind: "PAGE", url: "https://exemple.com/p1", documentId: null, label: "Lu p1", sharedWordCount: 7, ratio: 1 }]);

    // Réservoir : pages lues (p1…) + texte de l'éditeur (d1…) ; les jumelles sont transmises à la notation.
    expect(h.scored).toHaveLength(3);
    expect(h.scored[0].target).toMatchObject({ id: "p1", kind: "PAGE", url: "https://exemple.com/p1" });
    expect(h.scored[0].sources.map((s) => s.id)).toEqual(["p2", "p3", "d1"]);
    expect(h.scored[0].sources.find((s) => s.id === "d1")).toMatchObject({ kind: "DOCUMENT", label: "Mon texte", documentId: "doc1", url: null, text: "contenu du texte" });
    expect(h.scored[0].twins).toEqual([{ url: "https://exemple.com/p1-bis", title: "Jumelle" }]);
  });

  it("les jumelles se citent entre elles en ratio 1", async () => {
    const h = harness("s1", [
      mkPage(1, {
        twins: [
          { url: "https://exemple.com/t1", title: "T1", wordCount: 10 },
          { url: "https://exemple.com/t2", title: null, wordCount: 20 },
        ],
      }),
    ]);
    await (await startPageScan("s1", h.deps)).completion;
    const t1 = h.mem.items.find((i) => i.url.endsWith("/t1"))!;
    expect(JSON.parse(t1.duplicates).map((d: { url: string; ratio: number }) => [d.url, d.ratio])).toEqual([
      ["https://exemple.com/p1", 1],
      ["https://exemple.com/t2", 1],
    ]);
  });

  it("l'échec du chargement des textes de l'éditeur n'arrête pas le scan", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const h = harness("s1", [mkPage(1), mkPage(2)], {
      loadSiteTexts: async () => {
        throw new Error("base indisponible");
      },
    });
    const { completion } = await startPageScan("s1", h.deps);
    await completion;
    expect(h.mem.scans[0].status).toBe("DONE");
    expect(h.scored[0].sources.map((s) => s.id)).toEqual(["p2"]);
  });

  it("repli sur le titre de la sélection quand la page lue n'a pas de titre", async () => {
    const h = harness("s1", [mkPage(1)], { readPage: async (url) => ({ ...readPageOf(url), title: "" }) });
    await (await startPageScan("s1", h.deps)).completion;
    expect(h.mem.items[0].title).toBe("Sélection 1");
  });
});

describe("erreurs de lecture", () => {
  it("sont enregistrées sans faire échouer le scan, jumelles comprises", async () => {
    const h = harness("s1", [mkPage(1), mkPage(2, { twins: [{ url: "https://exemple.com/p2-bis", title: null, wordCount: 50 }] }), mkPage(3)], {
      readPage: async (url) => {
        if (url.endsWith("p2")) throw new HttpError(422, "La page répond avec une erreur 404.");
        return readPageOf(url);
      },
    });
    await (await startPageScan("s1", h.deps)).completion;
    expect(h.mem.scans[0]).toMatchObject({ status: "DONE", pagesRead: 3, pagesScored: 2 });
    const failed = h.mem.items.filter((i) => i.readError !== null);
    expect(failed.map((i) => i.url).sort()).toEqual(["https://exemple.com/p2", "https://exemple.com/p2-bis"]);
    for (const f of failed) {
      expect(f).toMatchObject({ score: null, level: null, readError: "La page répond avec une erreur 404.", duplicates: "[]" });
    }
    expect(h.mem.items.filter((i) => i.score !== null)).toHaveLength(2);
    // Une page illisible ne figure pas dans le réservoir.
    expect(h.scored.map((s) => s.target.url)).toEqual(["https://exemple.com/p1", "https://exemple.com/p3"]);
  });
});

describe("un seul scan à la fois, contrôles", () => {
  it("un second lancement pendant un scan reçoit 409 scan_running, puis un nouveau scan passe", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const h = harness("s1", [mkPage(1)], { readPage: async (url) => (await gate, readPageOf(url)) });
    const first = await startPageScan("s1", h.deps);
    await expect(startPageScan("s1", h.deps)).rejects.toMatchObject({ status: 409, code: "scan_running" });
    open();
    await first.completion;
    const again = await startPageScan("s1", { ...h.deps, readPage: async (url) => readPageOf(url) });
    await again.completion;
    expect(h.mem.scans).toHaveLength(2);
  });

  it("site archivé : 409 site_archived ; site inconnu : 404 (avant tout 409)", async () => {
    const archived = harness("s1", [mkPage(1)], {}, { archivedAt: NOW });
    await expect(startPageScan("s1", archived.deps)).rejects.toMatchObject({ status: 409, code: "site_archived" });
    await expect(startPageScan("inconnu", archived.deps)).rejects.toMatchObject({ status: 404 });
    expect(archived.mem.scans).toHaveLength(0);
    expect(isSiteScanLocked("s1")).toBe(false);
  });

  it("aucune page : 409 no_pages, verrou libéré, aucun scan créé", async () => {
    const h = harness("s1", []);
    await expect(startPageScan("s1", h.deps)).rejects.toMatchObject({
      status: 409,
      code: "no_pages",
      message: "Aucune page publiée à analyser : lancez d'abord un audit du site.",
    });
    expect(isSiteScanLocked("s1")).toBe(false);
    expect(h.mem.scans).toHaveLength(0);
  });

  it("une exception avant le lancement libère le verrou", async () => {
    const h = harness("s1", [mkPage(1)], {
      loadSelection: async () => {
        throw new Error("boum");
      },
    });
    await expect(startPageScan("s1", h.deps)).rejects.toThrow("boum");
    expect(isSiteScanLocked("s1")).toBe(false);
  });
});

describe("annulation", () => {
  it("en cours de lecture : CANCELED conservé, plus aucune écriture, verrou libéré", async () => {
    let started = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const h = harness("s1", [mkPage(1), mkPage(2), mkPage(3), mkPage(4)], {
      concurrency: 1,
      readPage: async (url) => {
        started++;
        if (started === 2) await gate;
        return readPageOf(url);
      },
    });
    const { scan, completion } = await startPageScan("s1", h.deps);
    while (started < 2) await new Promise((r) => setImmediate(r));
    const canceled = await cancelPageScan("s1", scan.id, h.deps);
    expect(canceled).toMatchObject({ id: scan.id, status: "CANCELED", finishedAt: NOW.toISOString() });
    const itemsAtCancel = h.mem.items.length;
    const logAtCancel = h.mem.log.length;
    open();
    await completion;
    expect(h.mem.scans[0].status).toBe("CANCELED");
    expect(h.mem.items).toHaveLength(itemsAtCancel);
    expect(h.mem.log).toHaveLength(logAtCancel);
    expect(started).toBe(2);
    expect(h.scored).toHaveLength(0);
    expect(isSiteScanLocked("s1")).toBe(false);
    await expect(cancelPageScan("s1", scan.id, h.deps)).rejects.toMatchObject({ status: 409, code: "scan_finished" });
  });

  it("404 pour un site ou un scan inconnu, et pour le scan d'un autre site", async () => {
    const h = harness("s1", [mkPage(1)]);
    await expect(cancelPageScan("inconnu", "x", h.deps)).rejects.toMatchObject({ status: 404 });
    await expect(cancelPageScan("s1", "inconnu", h.deps)).rejects.toMatchObject({ status: 404, message: "Analyse introuvable." });
    const other = await h.mem.store.createScan({ siteId: "s2", origin: "audit", pagesPlanned: 1 });
    await expect(cancelPageScan("s1", other.id, h.deps)).rejects.toMatchObject({ status: 404 });
  });

  it("scan terminé : 409 scan_finished", async () => {
    const h = harness("s1", [mkPage(1)]);
    const { scan, completion } = await startPageScan("s1", h.deps);
    await completion;
    await expect(cancelPageScan("s1", scan.id, h.deps)).rejects.toMatchObject({ status: 409, code: "scan_finished" });
    expect(h.mem.scans[0].status).toBe("DONE");
  });
});

describe("reprise après redémarrage", () => {
  it("un scan RUNNING orphelin passe en FAILED à la lecture, au lancement et à l'annulation", async () => {
    const h = harness("s1", [mkPage(1)]);
    const orphan = await h.mem.store.createScan({ siteId: "s1", origin: "audit", pagesPlanned: 5 });
    const res = await getPageOriginality("s1", {}, h.deps);
    expect(res.scan).toMatchObject({ id: orphan.id, status: "FAILED", error: ORPHAN_SCAN_MESSAGE, finishedAt: NOW.toISOString() });

    const o2 = await h.mem.store.createScan({ siteId: "s1", origin: "audit", pagesPlanned: 5 });
    const started = await startPageScan("s1", h.deps);
    await started.completion;
    expect(h.mem.scans.find((s) => s.id === o2.id)).toMatchObject({ status: "FAILED", error: ORPHAN_SCAN_MESSAGE });

    const o3 = await h.mem.store.createScan({ siteId: "s1", origin: "audit", pagesPlanned: 5 });
    await expect(cancelPageScan("s1", o3.id, h.deps)).rejects.toMatchObject({ status: 409, code: "scan_finished" });
    expect(h.mem.scans.find((s) => s.id === o3.id)?.status).toBe("FAILED");
  });

  it("un scan réellement actif n'est pas pris pour un orphelin", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const h = harness("s1", [mkPage(1)], { readPage: async (url) => (await gate, readPageOf(url)) });
    const { scan, completion } = await startPageScan("s1", h.deps);
    const res = await getPageOriginality("s1", {}, h.deps);
    expect(res.scan).toMatchObject({ id: scan.id, status: "RUNNING" });
    open();
    await completion;
  });
});

describe("rétention et échec inattendu", () => {
  it("ne garde que 5 scans par site (le nouveau compris), éléments supprimés en cascade", async () => {
    const h = harness("s1", [mkPage(1)]);
    for (let i = 0; i < 7; i++) await (await startPageScan("s1", h.deps)).completion;
    expect(h.mem.scans).toHaveLength(5);
    expect(new Set(h.mem.items.map((i) => i.scanId)).size).toBe(5);
    expect(h.mem.scans.map((s) => s.id)).not.toContain("scan1");
  });

  it("une exception inattendue passe le scan en FAILED, sans fuite dans le journal", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const h = harness("s1", [mkPage(1)], {
      scorePage: () => {
        throw new Error("secret=abc123 texte de la page");
      },
    });
    const { completion } = await startPageScan("s1", h.deps);
    await expect(completion).resolves.toBeUndefined();
    expect(h.mem.scans[0]).toMatchObject({ status: "FAILED", error: "L'analyse a échoué : une erreur inattendue est survenue." });
    expect(h.mem.scans[0].finishedAt).toEqual(NOW);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("abc123");
    expect(isSiteScanLocked("s1")).toBe(false);
  });
});

describe("getPageOriginality", () => {
  const seed = async (h: Harness) => {
    const scan = await h.mem.store.createScan({ siteId: "s1", origin: "audit", pagesPlanned: 4 });
    await h.mem.store.updateScan(scan.id, { status: "DONE" });
    const add = (url: string, score: number | null, level: string | null, wordCount: number, readError: string | null = null) =>
      h.mem.store.createItem({ scanId: scan.id, url, title: null, wordCount, score, level, contentHash: null, duplicates: "[]", readError });
    await add("https://exemple.com/c", 80, "good", 300);
    await add("https://exemple.com/a", 20, "low", 100);
    await add("https://exemple.com/b", 55, "watch", 200);
    await add("https://exemple.com/d", null, null, 0, "Lecture impossible.");
    return scan;
  };

  it("sans scan : scan null, items vides, historique vide", async () => {
    const h = harness("s1", [mkPage(1)]);
    expect(await getPageOriginality("s1", {}, h.deps)).toEqual({ scan: null, items: [], total: 0, history: [] });
  });

  it("tri par défaut : note croissante, illisibles en dernier ; tri, ordre, filtre, fenêtre", async () => {
    const h = harness("s1", [mkPage(1)]);
    const scan = await seed(h);
    const urls = (r: { items: { url: string }[] }) => r.items.map((i) => i.url.slice(-1));
    const base = await getPageOriginality("s1", {}, h.deps);
    expect(base.scan?.id).toBe(scan.id);
    expect(urls(base)).toEqual(["a", "b", "c", "d"]);
    expect(base.total).toBe(4);
    expect(base.history).toHaveLength(1);
    expect(urls(await getPageOriginality("s1", { order: "desc" }, h.deps))).toEqual(["c", "b", "a", "d"]);
    expect(urls(await getPageOriginality("s1", { sort: "words", order: "desc" }, h.deps))).toEqual(["c", "b", "a", "d"]);
    expect(urls(await getPageOriginality("s1", { sort: "url", order: "desc" }, h.deps))).toEqual(["d", "c", "b", "a"]);
    const err = await getPageOriginality("s1", { level: "error" }, h.deps);
    expect(urls(err)).toEqual(["d"]);
    expect(err.total).toBe(1);
    expect(urls(await getPageOriginality("s1", { level: "watch" }, h.deps))).toEqual(["b"]);
    const page = await getPageOriginality("s1", { limit: 2, offset: 1 }, h.deps);
    expect(urls(page)).toEqual(["b", "c"]);
    expect(page.total).toBe(4);
    expect(page.items[0]).toMatchObject({ score: 55, level: "watch", duplicates: [], readError: null });
  });

  it("scanId : 404 si inconnu ou d'un autre site ; l'ordre 404 passe avant la validation des paramètres", async () => {
    const h = harness("s1", [mkPage(1)]);
    const scan = await seed(h);
    const other = await h.mem.store.createScan({ siteId: "s2", origin: "audit", pagesPlanned: 1 });
    await expect(getPageOriginality("inconnu", {}, h.deps)).rejects.toMatchObject({ status: 404 });
    const badQuery = () => {
      throw new Error("paramètres invalides");
    };
    await expect(getPageOriginality("s1", { scanId: "x", readQuery: badQuery }, h.deps)).rejects.toMatchObject({ status: 404, message: "Analyse introuvable." });
    await expect(getPageOriginality("s1", { scanId: other.id }, h.deps)).rejects.toMatchObject({ status: 404 });
    await expect(getPageOriginality("s1", { scanId: scan.id, readQuery: badQuery }, h.deps)).rejects.toThrow("paramètres invalides");
    expect((await getPageOriginality("s1", { scanId: scan.id }, h.deps)).scan?.id).toBe(scan.id);
  });

  it("history : au plus 5 scans, les plus récents d'abord", async () => {
    const h = harness("s1", [mkPage(1)]);
    for (let i = 0; i < 6; i++) await h.mem.store.createScan({ siteId: "s1", origin: "audit", pagesPlanned: 1 });
    const res = await getPageOriginality("s1", {}, h.deps);
    expect(res.history).toHaveLength(5);
    expect(res.history[0].id).toBe("scan6");
    expect(res.scan?.id).toBe("scan6");
  });
});

describe("startPageScan : bout en bout avec le vrai préfiltre et le vrai moteur", () => {
  it("note une page qui recopie une autre page et un texte de l'éditeur", async () => {
    const words = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
    const shared = words("commun", 40);
    const texts: Record<string, string> = {
      "https://exemple.com/p1": `${words("alpha", 60)} ${shared} ${words("beta", 40)}`,
      "https://exemple.com/p2": `${words("gamma", 60)} ${shared} ${words("delta", 40)}`,
      "https://exemple.com/p3": words("unique", 140),
    };
    const editorText = words("editeur", 30) + " " + shared.split(" ").slice(0, 20).join(" ");
    const h = harness("s1", [mkPage(1), mkPage(2), mkPage(3)], {
      createPrefilter: undefined,
      scorePage: undefined,
      readPage: async (url) => ({ ...readPageOf(url), text: texts[url], wordCount: 140 }),
      loadSiteTexts: async () => [{ id: "doc1", title: "Mon texte", keyword: "mot", content: `<p>${editorText}</p>`, updatedAt: NOW }],
    });
    const { completion } = await startPageScan("s1", h.deps);
    await completion;
    expect(h.mem.scans[0]).toMatchObject({ status: "DONE", pagesRead: 3, pagesScored: 3 });
    const byUrl = new Map(h.mem.items.map((i) => [i.url, i]));
    const p1 = byUrl.get("https://exemple.com/p1")!;
    expect(p1.score).toBeLessThan(100);
    const dup = JSON.parse(p1.duplicates) as { kind: string; url: string | null; sharedWordCount: number }[];
    expect(dup.some((d) => d.kind === "PAGE" && d.url === "https://exemple.com/p2" && d.sharedWordCount >= 8)).toBe(true);
    expect(byUrl.get("https://exemple.com/p3")).toMatchObject({ score: 100, level: "good", duplicates: "[]" });
  });
});
