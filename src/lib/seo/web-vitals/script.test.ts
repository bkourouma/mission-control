import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { parseVitalsBeacon, WEB_VITALS_MAX_BODY_BYTES } from "./payload";

/**
 * Exécute public/mc-vitals.js dans un bac à sable Node (sans navigateur) avec de fausses API : PerformanceObserver,
 * document.currentScript, navigator.sendBeacon. Vérifie que ce que le script envoie est accepté par le validateur du serveur.
 */
const SOURCE = readFileSync(join(process.cwd(), "public/mc-vitals.js"), "utf8");
const KEY = "abcdefghijklmnopqrstuvwxyz012345";

type Entry = Record<string, unknown>;

interface Harness {
  beacons: { url: string; body: Blob }[];
  emit: (type: string, entries: Entry[]) => void;
  queue: (type: string, entries: Entry[]) => void;
  fire: (target: "window" | "document", type: string) => void;
  hide: () => void;
}

function load(opts: {
  attrs?: Record<string, string | null>;
  src?: string;
  pathname?: string;
  ua?: string;
  random?: number;
  noBeacon?: boolean;
  throwingObserver?: boolean;
  hiddenAtLoad?: boolean;
  nav?: Entry;
} = {}): Harness {
  const beacons: Harness["beacons"] = [];
  const observers: Record<string, { cb: (list: { getEntries: () => Entry[] }) => void; records: Entry[] }> = {};
  const listeners: Record<string, ((...a: unknown[]) => void)[]> = {};
  const on = (scope: string) => (type: string, fn: (...a: unknown[]) => void) => {
    (listeners[`${scope}:${type}`] ??= []).push(fn);
  };
  const attrs: Record<string, string | null> = { "data-key": KEY, "data-sample": null, ...opts.attrs };

  class FakeObserver {
    static supportedEntryTypes = ["paint", "largest-contentful-paint", "layout-shift", "event", "first-input", "navigation"];
    records: Entry[] = [];
    constructor(private cb: (list: { getEntries: () => Entry[] }) => void) {
      if (opts.throwingObserver) throw new Error("boum");
    }
    observe(o: { type: string }) {
      observers[o.type] = this as unknown as (typeof observers)[string];
    }
    takeRecords() {
      const r = this.records;
      this.records = [];
      return r;
    }
  }

  const document = {
    currentScript: { src: opts.src ?? "https://tableau.exemple.com/mc-vitals.js", getAttribute: (n: string) => attrs[n] ?? null },
    visibilityState: opts.hiddenAtLoad ? "hidden" : "visible",
    addEventListener: on("document"),
  };
  const navigator: Record<string, unknown> = { userAgent: opts.ua ?? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130", maxTouchPoints: 0 };
  if (!opts.noBeacon) {
    navigator.sendBeacon = (url: string, body: Blob) => {
      beacons.push({ url, body });
      return true;
    };
  }
  const math = Object.create(Math) as Math;
  math.random = () => opts.random ?? 0.5;
  const sandbox: Record<string, unknown> = {
    document,
    navigator,
    location: { pathname: opts.pathname ?? "/tarifs/" },
    screen: { width: 1920, height: 1080 },
    matchMedia: () => ({ matches: false }),
    performance: {
      getEntriesByType: (t: string) => (t === "navigation" ? [opts.nav ?? { responseStart: 312.4, activationStart: 0 }] : []),
    },
    PerformanceObserver: FakeObserver,
    Blob,
    Math: math,
    JSON,
    encodeURIComponent,
    parseFloat,
    isFinite,
    Object,
    String,
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = on("window");
  vm.runInNewContext(SOURCE, sandbox);

  return {
    beacons,
    emit: (type, entries) => observers[type]?.cb({ getEntries: () => entries }),
    queue: (type, entries) => observers[type]?.records.push(...entries),
    fire: (target, type) => (listeners[`${target}:${type}`] ?? []).forEach((fn) => fn()),
    hide: () => {
      document.visibilityState = "hidden";
      (listeners["document:visibilitychange"] ?? []).forEach((fn) => fn());
    },
  };
}

const decode = async (h: Harness) => {
  expect(h.beacons).toHaveLength(1);
  expect(h.beacons[0].body.type).toBe("text/plain");
  const text = await h.beacons[0].body.text();
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(WEB_VITALS_MAX_BODY_BYTES);
  return { url: h.beacons[0].url, text, json: JSON.parse(text) };
};

describe("public/mc-vitals.js", () => {
  it("mesure LCP, FCP, CLS, INP, TTFB et envoie UNE fois, au format accepté par le serveur", async () => {
    const h = load();
    h.emit("paint", [{ name: "first-paint", startTime: 100 }, { name: "first-contentful-paint", startTime: 812.6 }]);
    h.emit("largest-contentful-paint", [{ startTime: 1500 }, { startTime: 2140.2 }]);
    h.emit("layout-shift", [
      { value: 0.02, startTime: 1000, hadRecentInput: false },
      { value: 0.5, startTime: 1100, hadRecentInput: true },
      { value: 0.011, startTime: 1500, hadRecentInput: false },
      { value: 0.01, startTime: 9000, hadRecentInput: false },
    ]);
    h.emit("first-input", [{ entryType: "first-input", interactionId: 7, duration: 24 }]);
    h.emit("event", [
      { entryType: "event", interactionId: 7, duration: 56 },
      { entryType: "event", interactionId: 9, duration: 96 },
      { entryType: "event", interactionId: 0, duration: 400 },
    ]);
    // Le premier clic fige le LCP : une entrée tardive n'est plus prise en compte.
    h.fire("window", "click");
    h.emit("largest-contentful-paint", [{ startTime: 5000 }]);
    // Entrée en attente, récupérée par takeRecords au moment de l'envoi.
    h.queue("layout-shift", [{ value: 0.03, startTime: 9500, hadRecentInput: false }]);

    h.hide();
    h.fire("window", "pagehide");
    h.hide();

    const { url, text, json } = await decode(h);
    expect(url).toBe(`https://tableau.exemple.com/api/ingest/web-vitals/${KEY}`);
    expect(json).toEqual({ v: 1, p: "/tarifs", d: "desktop", m: { LCP: 2140, INP: 96, CLS: 0.04, FCP: 813, TTFB: 312 } });
    expect(parseVitalsBeacon(text)).toMatchObject({ path: "/tarifs", device: "desktop" });
    expect(text).not.toMatch(/Mozilla|Windows|Chrome/);
  });

  it("envoie à la fermeture (pagehide) si la page n'a jamais été masquée", async () => {
    const h = load({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148", pathname: "/a//b|c/" });
    h.fire("window", "pagehide");
    const { json, text } = await decode(h);
    expect(json).toEqual({ v: 1, p: "/a/b%7Cc", d: "mobile", m: { CLS: 0, TTFB: 312 } });
    expect(parseVitalsBeacon(text)).not.toBeNull();
  });

  it("type d'appareil : tablette (iPad, Android sans « Mobile »)", async () => {
    const ipad = load({ ua: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)" });
    ipad.hide();
    expect((await decode(ipad)).json.d).toBe("tablet");
    const android = load({ ua: "Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/130" });
    android.hide();
    expect((await decode(android)).json.d).toBe("tablet");
  });

  it("chemin très long tronqué à 200 caractères, accepté par le serveur", async () => {
    const h = load({ pathname: `/${"x".repeat(400)}` });
    h.hide();
    const { json, text } = await decode(h);
    expect(json.p).toHaveLength(200);
    expect(parseVitalsBeacon(text)).not.toBeNull();
  });

  it("page masquée au chargement : ni LCP ni FCP", async () => {
    const h = load({ hiddenAtLoad: true });
    h.emit("paint", [{ name: "first-contentful-paint", startTime: 800 }]);
    h.emit("largest-contentful-paint", [{ startTime: 900 }]);
    h.fire("window", "pagehide");
    const { json } = await decode(h);
    expect(json.m.LCP).toBeUndefined();
    expect(json.m.FCP).toBeUndefined();
  });

  it("valeurs hors bornes écartées", async () => {
    const h = load({ nav: { responseStart: 500_000 } });
    h.emit("largest-contentful-paint", [{ startTime: 200_000 }]);
    h.emit("paint", [{ name: "first-contentful-paint", startTime: 700 }]);
    h.hide();
    const { json } = await decode(h);
    expect(json.m).toEqual({ FCP: 700, CLS: 0 });
  });

  it.each([
    ["sans clé", { attrs: { "data-key": null } }],
    ["clé au mauvais format", { attrs: { "data-key": "trop-courte" } }],
    ["échantillonnage 0", { attrs: { "data-sample": "0" } }],
    ["exclu par le tirage", { attrs: { "data-sample": "0.25" }, random: 0.5 }],
    ["balise sans adresse http(s)", { src: "data:text/javascript,1" }],
    ["sans sendBeacon", { noBeacon: true }],
  ])("n'envoie rien : %s", (_label, opts) => {
    const h = load(opts);
    h.hide();
    h.fire("window", "pagehide");
    expect(h.beacons).toHaveLength(0);
  });

  it("échantillonnage invalide → toutes les visites ; inclus par le tirage → envoi", () => {
    const invalid = load({ attrs: { "data-sample": "abc" }, random: 0.99 });
    invalid.hide();
    expect(invalid.beacons).toHaveLength(1);
    const drawn = load({ attrs: { "data-sample": "0.25" }, random: 0.1 });
    drawn.hide();
    expect(drawn.beacons).toHaveLength(1);
  });

  it("ne jette jamais d'exception dans la page hôte", () => {
    expect(() => load({ throwingObserver: true })).not.toThrow();
    const h = load({ throwingObserver: true });
    expect(() => h.hide()).not.toThrow();
    expect(() => vm.runInNewContext(SOURCE, {})).not.toThrow();
  });

  it("ne lit aucun cookie", () => {
    expect(SOURCE).not.toMatch(/document\.cookie|localStorage|sessionStorage/);
  });
});
