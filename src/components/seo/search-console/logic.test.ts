import { describe, expect, it } from "vitest";
import type { GscSyncRunInfo, GscSyncState } from "@/lib/seo/gsc-queries-types";
import { NOT_CONNECTED_TEXT } from "@/components/seo/backlinks/hidden-message";
import {
  ACTION_TABS,
  applyTextFilter,
  parseActionTab,
  withActionTabParam,
  brandNoteText,
  brandShareChange,
  matchesTextFilter,
  pageBrandShare,
  countryName,
  denseCtrPoints,
  describeSync,
  deviceLabel,
  formatRelativeFr,
  isSyncState,
  kpiChange,
  ONGLETS,
  ongletDimension,
  parseOnglet,
  shouldPoll,
  syncJustEnded,
  withOngletParam,
  pagePath,
  positionLabel,
  safeExternalUrl,
  screenState,
  sparkValues,
  syncErrorMessage,
  toChartPoints,
} from "./logic";

const NOW = "2026-10-20T12:00:00.000Z";
const fmt = (d: string) => d;

function run(over: Partial<GscSyncRunInfo> = {}): GscSyncRunInfo {
  return {
    id: "r1",
    kind: "DAILY",
    status: "SUCCESS",
    attempts: 1,
    rowCount: 10,
    rangeFrom: "2026-10-10",
    rangeTo: "2026-10-18",
    error: null,
    startedAt: "2026-10-20T11:00:00.000Z",
    finishedAt: "2026-10-20T11:05:00.000Z",
    ...over,
  };
}

const state = (over: Partial<GscSyncState> = {}): GscSyncState => ({ latest: null, lastSuccess: null, running: false, backfillDone: false, ...over });

describe("pays, appareils, pages", () => {
  it("traduit les codes alpha-3 en français", () => {
    expect(countryName("civ")).toMatch(/Ivoire/);
    expect(countryName("fra")).toBe("France");
    expect(countryName("USA")).toMatch(/États-Unis/);
  });
  it("garde le code en majuscules s'il est inconnu", () => {
    expect(countryName("zzz")).toBe("ZZZ");
    expect(countryName("")).toBe("Inconnu");
  });
  it("nomme les appareils", () => {
    expect(deviceLabel("DESKTOP")).toBe("Ordinateur");
    expect(deviceLabel("mobile")).toBe("Mobile");
    expect(deviceLabel("TABLET")).toBe("Tablette");
    expect(deviceLabel("TV")).toBe("TV");
  });
  it("retire le domaine des pages", () => {
    expect(pagePath("https://exemple.com/blog/a?x=1")).toBe("/blog/a?x=1");
    expect(pagePath("https://exemple.com")).toBe("/");
    expect(pagePath("pas une url")).toBe("pas une url");
  });
  it("n'autorise que http et https en lien externe", () => {
    expect(safeExternalUrl("https://exemple.com/a")).toBe("https://exemple.com/a");
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("nimporte quoi")).toBeNull();
  });
});

describe("screenState", () => {
  it("décide de l'écran", () => {
    expect(screenState({ gscProperty: null, hasAnyData: true, periodHasData: true })).toBe("no-property");
    expect(screenState({ gscProperty: "  ", hasAnyData: true, periodHasData: true })).toBe("no-property");
    expect(screenState({ gscProperty: "sc-domain:a.com", hasAnyData: false, periodHasData: false })).toBe("no-data");
    expect(screenState({ gscProperty: "sc-domain:a.com", hasAnyData: true, periodHasData: false })).toBe("empty-period");
    expect(screenState({ gscProperty: "sc-domain:a.com", hasAnyData: true, periodHasData: true })).toBe("ready");
  });
});

describe("séries", () => {
  it("convertit les jours sans donnée en trous", () => {
    const pts = toChartPoints([
      { date: "2026-10-01", value: 3 },
      { date: "2026-10-02", value: null },
    ]);
    expect(pts?.[0].value).toBe(3);
    expect(Number.isNaN(pts?.[1].value)).toBe(true);
    expect(toChartPoints(undefined)).toBeUndefined();
  });
  it("inverse la position pour les mini-courbes", () => {
    expect(sparkValues([{ date: "d", value: 4 }], "position")).toEqual([-4]);
    expect(sparkValues([{ date: "d", value: 4 }], "clicks")).toEqual([4]);
  });
});

describe("dates relatives", () => {
  it("formate en français", () => {
    expect(formatRelativeFr("2026-10-20T11:59:50.000Z", NOW)).toBe("à l'instant");
    expect(formatRelativeFr("2026-10-20T11:30:00.000Z", NOW)).toBe("il y a 30 min");
    expect(formatRelativeFr("2026-10-20T09:00:00.000Z", NOW)).toBe("il y a 3 h");
    expect(formatRelativeFr("2026-10-19T12:00:00.000Z", NOW)).toBe("hier");
    expect(formatRelativeFr("2026-10-16T12:00:00.000Z", NOW)).toBe("il y a 4 j");
  });
});

describe("describeSync", () => {
  const opts = { archived: false, nowIso: NOW, formatDay: fmt };
  it("jamais collecté", () => {
    const m = describeSync(state(), opts);
    expect(m.tone).toBe("idle");
    expect(m.canRetry).toBe(true);
    expect(m.polling).toBe(false);
  });
  it("collecte en cours avec reprise d'historique", () => {
    const m = describeSync(state({ running: true, latest: run({ status: "RUNNING", kind: "BACKFILL" }) }), opts);
    expect(m.tone).toBe("running");
    expect(m.polling).toBe(true);
    expect(m.lines.join(" ")).toMatch(/Reprise de l'historique en cours/);
  });
  it("pas de mention de reprise une fois l'historique fait", () => {
    const m = describeSync(state({ running: true, backfillDone: true, latest: run({ status: "RUNNING" }) }), opts);
    expect(m.lines.join(" ")).not.toMatch(/Reprise/);
  });
  it("nouvelle tentative", () => {
    const m = describeSync(state({ running: true, backfillDone: true, latest: run({ status: "RETRYING", attempts: 2 }) }), opts);
    expect(m.lines.join(" ")).toMatch(/2 sur 3/);
  });
  it("échec avec message", () => {
    const m = describeSync(state({ latest: run({ status: "FAILED", error: "Accès refusé par Google." }), lastSuccess: run() }), opts);
    expect(m.tone).toBe("error");
    expect(m.lines[0]).toBe("Accès refusé par Google.");
    expect(m.lines.some((l) => l.startsWith("Dernière collecte réussie"))).toBe(true);
  });
  it("réussite avec plage importée", () => {
    const ok = run();
    const m = describeSync(state({ latest: ok, lastSuccess: ok, backfillDone: true }), opts);
    expect(m.tone).toBe("ok");
    expect(m.title).toMatch(/il y a 55 min/);
    expect(m.lines).toContain("Collecte à jour jusqu'au 2026-10-18");
    expect(m.lines.join(" ")).not.toContain("Données du");
  });
  it("site archivé : pas de relance, pas de sondage", () => {
    const m = describeSync(state({ running: true, latest: run({ status: "RUNNING" }) }), { ...opts, archived: true });
    expect(m.canRetry).toBe(false);
    expect(m.lines.join(" ")).toMatch(/archivé/);
    expect(m.polling).toBe(false);
  });
});

describe("syncErrorMessage", () => {
  it("préfère le message de la réponse", () => {
    expect(syncErrorMessage(503, { error: "GSC_CREDENTIALS manquant." })).toBe(NOT_CONNECTED_TEXT);
  });
  it("retombe sur un message par défaut", () => {
    expect(syncErrorMessage(409, null)).toMatch(/déjà en cours/);
    expect(syncErrorMessage(500, {})).toMatch(/Impossible/);
  });
});

describe("CTR par position", () => {
  it("complète les 20 positions", () => {
    const d = denseCtrPoints([{ position: 3, impressions: 100, clicks: 10, ctr: 0.1 }]);
    expect(d).toHaveLength(20);
    expect(d[2].ctr).toBe(0.1);
    expect(d[0].impressions).toBe(0);
    expect(positionLabel(20)).toBe("20 et plus");
    expect(positionLabel(4)).toBe("4");
  });
});

describe("onglet du tableau de détail", () => {
  it("lit le paramètre, avec requêtes par défaut", () => {
    expect(parseOnglet(undefined)).toBe("requetes");
    expect(parseOnglet("pages")).toBe("pages");
    expect(parseOnglet(["pays", "pages"])).toBe("pays");
    expect(parseOnglet(" Appareils ")).toBe("appareils");
    expect(parseOnglet("n'importe quoi")).toBe("requetes");
  });

  it("associe chaque onglet à sa dimension", () => {
    expect(ONGLETS.map(ongletDimension)).toEqual(["query", "page", "country", "device"]);
  });

  it("retire l'onglet par défaut de l'URL et conserve les autres paramètres", () => {
    expect(withOngletParam("periode=7d&comparer=0", "pays").toString()).toBe("periode=7d&comparer=0&onglet=pays");
    expect(withOngletParam("periode=7d&onglet=pays", "requetes").toString()).toBe("periode=7d");
    expect(withOngletParam("", "requetes").toString()).toBe("");
  });
});

describe("kpiChange", () => {
  const d = (current: number | null, previous: number | null, change: number | null) => ({ current, previous, change });
  it("n'affiche rien sans comparaison, sans période précédente ou sans valeur courante", () => {
    expect(kpiChange(d(10, 8, 0.25), false)).toBeUndefined();
    expect(kpiChange(d(10, null, null), true)).toBeUndefined();
    expect(kpiChange(d(null, 3, null), true)).toBeUndefined();
  });
  it("transmet la variation fournie, y compris nulle ou absente (précédent à zéro)", () => {
    expect(kpiChange(d(10, 8, 0.25), true)).toBe(0.25);
    expect(kpiChange(d(10, 0, null), true)).toBeNull();
    expect(kpiChange(d(5, 7, -2), true)).toBe(-2);
  });
});

describe("sondage de la collecte", () => {
  it("reconnaît un état valide", () => {
    expect(isSyncState(state())).toBe(true);
    expect(isSyncState({ running: true })).toBe(false);
    expect(isSyncState(null)).toBe(false);
    expect(isSyncState("x")).toBe(false);
  });

  it("sonde tant qu'une collecte tourne ou vient d'être lancée, jamais sur un site archivé", () => {
    expect(shouldPoll({ archived: false, running: true, optimistic: false })).toBe(true);
    expect(shouldPoll({ archived: false, running: false, optimistic: true })).toBe(true);
    expect(shouldPoll({ archived: false, running: false, optimistic: false })).toBe(false);
    expect(shouldPoll({ archived: true, running: true, optimistic: true })).toBe(false);
  });

  it("détecte la fin d'une collecte une seule fois", () => {
    const done = state({ latest: run({ id: "r2" }), lastSuccess: run({ id: "r2" }) });
    expect(syncJustEnded({ wasRunning: true, initialLatestId: "r1", next: done })).toBe(true);
    expect(syncJustEnded({ wasRunning: true, initialLatestId: "r1", next: state({ running: true }) })).toBe(false);
    // Lancement dont l'exécution n'a jamais été vue « en cours » mais qui a produit une nouvelle collecte.
    expect(syncJustEnded({ wasRunning: false, initialLatestId: "r1", next: done })).toBe(true);
    // Rien de nouveau : on continue à sonder.
    expect(syncJustEnded({ wasRunning: false, initialLatestId: "r2", next: done })).toBe(false);
    expect(syncJustEnded({ wasRunning: false, initialLatestId: null, next: state() })).toBe(false);
  });
});

describe("marque et filtre texte", () => {
  it("brandNoteText", () => {
    expect(brandNoteText("all")).toBeNull();
    expect(brandNoteText("brand")).toContain("de marque");
    expect(brandNoteText("nonbrand")).toContain("hors marque");
    expect(brandNoteText("brand")).toContain("masquées par Google");
  });
  it("pageBrandShare", () => {
    expect(pageBrandShare(5, 20)).toBe(0.25);
    expect(pageBrandShare(undefined, 20)).toBe(0);
    expect(pageBrandShare(5, 0)).toBeNull();
    expect(pageBrandShare(30, 20)).toBe(1);
  });
  it("brandShareChange en points", () => {
    expect(brandShareChange(0.5, 0.4)).toBeCloseTo(10);
    expect(brandShareChange(null, 0.4)).toBeNull();
    expect(brandShareChange(0.4, null)).toBeNull();
  });
  it("matchesTextFilter : sans accent ni casse, champ vide = tout", () => {
    expect(matchesTextFilter("Café Olympique", "contains", "cafe")).toBe(true);
    expect(matchesTextFilter("Café Olympique", "excludes", "CAFÉ")).toBe(false);
    expect(matchesTextFilter("abc", "excludes", "zzz")).toBe(true);
    expect(matchesTextFilter("abc", "contains", "  ")).toBe(true);
    expect(matchesTextFilter("abc", "excludes", "")).toBe(true);
  });
  it("applyTextFilter", () => {
    const rows = ["immo avis", "location", "Immo prix"];
    expect(applyTextFilter(rows, (r) => r, "contains", "immo")).toEqual(["immo avis", "Immo prix"]);
    expect(applyTextFilter(rows, (r) => r, "excludes", "immo")).toEqual(["location"]);
    expect(applyTextFilter(rows, (r) => r, "excludes", "")).toEqual(rows);
  });
});

describe("onglet « À traiter » (paramètre action)", () => {
  it("lit l'onglet, valeur inconnue ou absente = À portée de main", () => {
    expect(ACTION_TABS).toEqual(["portee", "cannibalisation", "declin"]);
    expect(parseActionTab("declin")).toBe("declin");
    expect(parseActionTab([" Cannibalisation "])).toBe("cannibalisation");
    expect(parseActionTab("autre")).toBe("portee");
    expect(parseActionTab(undefined)).toBe("portee");
  });
  it("pose l'onglet dans l'URL en gardant les autres paramètres, retire la valeur par défaut", () => {
    expect(withActionTabParam("periode=7d&marque=hors-marque", "declin").toString()).toBe("periode=7d&marque=hors-marque&action=declin");
    expect(withActionTabParam("periode=7d&action=declin", "portee").toString()).toBe("periode=7d");
  });
});
