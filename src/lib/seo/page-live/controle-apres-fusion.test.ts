/** Tests du contrôle après fusion : AUCUN réseau, récupérateur gardé simulé. */
import { describe, expect, it, vi } from "vitest";
import type { PageSnapshot, SiteBaselineSnapshot } from "@/lib/seo/autopilote/types";
import type { FetchRequest, FollowResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { extrairePage } from "./extract";
import { controlerPageApresFusion, evaluerPageApresFusion, EXPLICATION_CONTROLE } from "./controle-apres-fusion";
import type { DepsLecture, LectureDirecte } from "./lecture";

const MAINTENANT = new Date("2026-12-14T10:00:00Z");

function lecture(extra: Partial<LectureDirecte> = {}): LectureDirecte {
  return {
    mode: "EN_DIRECT", urlDemandee: "https://alpha.test/tarifs", urlFinale: "https://alpha.test/tarifs", redirections: [], redirectionHorsDomaine: null,
    redirectionsTropNombreuses: false, codeHttp: 200, contentType: "text/html", html: true, tronque: false, title: "Tarifs", metaDescription: "Nos tarifs",
    canonical: null, metaRobots: null, xRobotsTag: null, noindex: false, h1: ["Nos tarifs"], h2: [], h2Total: 0, h3: [], h3Total: 0, nombreMots: 100, intro: "",
    liensInternes: [], liensInternesTotal: 0,
    surveillance: { surveillee: false, derniereVerification: null, dernierSignalChangement: null, dernierChangementDeContenu: null, statutDerniereVerification: null, explication: "" },
    instantanes: { disponibles: [], note: null },
    ...extra,
  };
}

const evaluer = (l: LectureDirecte, avant: PageSnapshot | null = null, reproches: { code: string; message: string; file?: string; line?: number }[] = []) =>
  evaluerPageApresFusion(l, { domaine: "alpha.test", avant, lectureLe: MAINTENANT, reproches });
const point = (c: ReturnType<typeof evaluer>, nom: string) => c.points.find((p) => p.controle === nom)!;

const snapshot = (extra: Partial<PageSnapshot> = {}): PageSnapshot => ({ url: "https://alpha.test/tarifs", status: 200, title: "Tarifs", h1: "Nos tarifs", noindex: false, canonical: null, error: null, ...extra });

describe("evaluerPageApresFusion", () => {
  it("page saine : tout est ok, 7 points, date ISO", () => {
    const c = evaluer(lecture());
    expect(c.points.map((p) => p.controle)).toEqual(["CODE_HTTP", "INDEXABLE", "TITLE", "H1", "META_DESCRIPTION", "CANONIQUE", "REDIRECTION_HORS_DOMAINE"]);
    expect(c.tousOk).toBe(true);
    expect(c.lectureLe).toBe("2026-12-14T10:00:00.000Z");
    expect(c.pointsReprochesVerifies).toBe(false);
    expect(c.explication).toBe(EXPLICATION_CONTROLE);
    expect(c.referenceAvantDisponible).toBe(false);
    expect(point(c, "CANONIQUE").constat).toBe("La canonique est absente.");
  });

  it("redirection suivie vers 200 : ok, le constat le dit", () => {
    const c = evaluer(lecture({ urlFinale: "https://alpha.test/nouveau", redirections: [{ url: "https://alpha.test/tarifs", status: 301 }] }));
    expect(point(c, "CODE_HTTP")).toMatchObject({ ok: true });
    expect(point(c, "CODE_HTTP").constat).toContain("après redirection");
  });

  it("noindex", () => {
    const c = evaluer(lecture({ noindex: true }));
    expect(point(c, "INDEXABLE")).toMatchObject({ ok: false, valeurActuelle: "noindex" });
    expect(c.tousOk).toBe(false);
  });

  it("title vide", () => {
    expect(point(evaluer(lecture({ title: "   " })), "TITLE")).toMatchObject({ ok: false, valeurActuelle: null });
  });

  it("deux H1 ou aucun", () => {
    expect(point(evaluer(lecture({ h1: ["A", "B"] })), "H1")).toMatchObject({ ok: false });
    expect(point(evaluer(lecture({ h1: ["A", "B"] })), "H1").constat).toContain("2 H1");
    expect(point(evaluer(lecture({ h1: [] })), "H1")).toMatchObject({ ok: false });
  });

  it("meta description vide", () => {
    expect(point(evaluer(lecture({ metaDescription: null })), "META_DESCRIPTION").ok).toBe(false);
  });

  it("canonique : autre domaine refusée, même domaine (www) et relative acceptées", () => {
    expect(point(evaluer(lecture({ canonical: "https://autre.test/tarifs" })), "CANONIQUE").ok).toBe(false);
    expect(point(evaluer(lecture({ canonical: "https://www.alpha.test/tarifs" })), "CANONIQUE").ok).toBe(true);
    expect(point(evaluer(lecture({ canonical: "/tarifs" })), "CANONIQUE").ok).toBe(true);
  });

  it("valeurs tierces bornées à 200 caractères", () => {
    const c = evaluer(lecture({ title: "t".repeat(300) }));
    expect(point(c, "TITLE").valeurActuelle!.length).toBeLessThanOrEqual(200);
  });

  it("404 : seul CODE_HTTP, balises non évaluées", () => {
    const c = evaluer(lecture({ codeHttp: 404, title: null }));
    expect(c.points).toHaveLength(1);
    expect(c.points[0]).toMatchObject({ controle: "CODE_HTTP", ok: false, valeurActuelle: "404" });
    expect(c.tousOk).toBe(false);
  });

  it("non-HTML : seul CODE_HTTP en échec, même en 200", () => {
    const c = evaluer(lecture({ html: false, contentType: "application/pdf" }));
    expect(c.points).toHaveLength(1);
    expect(c.points[0]).toMatchObject({ ok: false });
    expect(c.points[0].constat).toContain("pas une page HTML");
  });

  it("redirection hors domaine non suivie : CODE_HTTP en échec, sans nommer l'hôte", () => {
    const c = evaluer(lecture({ codeHttp: 301, html: false, redirectionHorsDomaine: "exterieur.test" }));
    expect(c.points[0].ok).toBe(false);
    expect(c.points[0].constat).toContain("hors du domaine");
    expect(JSON.stringify(c)).not.toContain("exterieur.test");
    // Et le point dédié échoue quand une lecture HTML porte l'indicateur.
    expect(point(evaluer(lecture({ redirectionHorsDomaine: "exterieur.test" })), "REDIRECTION_HORS_DOMAINE").ok).toBe(false);
  });

  it("avant/après : change true quand la valeur diffère, false quand elle est identique", () => {
    const c = evaluer(lecture({ title: "Nouveau titre" }), snapshot());
    expect(c.referenceAvantDisponible).toBe(true);
    expect(point(c, "TITLE")).toMatchObject({ change: true, valeurAvant: "Tarifs", valeurActuelle: "Nouveau titre" });
    expect(point(c, "H1")).toMatchObject({ change: false, valeurAvant: "Nos tarifs" });
    expect(point(c, "INDEXABLE")).toMatchObject({ change: false, valeurAvant: "indexable" });
    expect(point(c, "CANONIQUE")).toMatchObject({ change: false });
    expect(point(c, "CODE_HTTP")).toMatchObject({ change: false, valeurAvant: "200" });
    expect(point(c, "META_DESCRIPTION").change).toBeNull();
    const n = evaluer(lecture(), snapshot({ noindex: true, status: 404 }));
    expect(point(n, "INDEXABLE")).toMatchObject({ change: true, valeurAvant: "noindex" });
    expect(point(n, "CODE_HTTP")).toMatchObject({ change: true, valeurAvant: "404" });
  });

  it("sans référence (ou référence en erreur) : change null, valeurAvant null", () => {
    for (const avant of [null, snapshot({ error: "timeout", status: null, title: null, h1: null })]) {
      const c = evaluer(lecture(), avant);
      for (const nom of ["CODE_HTTP", "INDEXABLE", "TITLE", "H1", "CANONIQUE"]) expect(point(c, nom)).toMatchObject({ change: null, valeurAvant: null });
    }
    expect(evaluer(lecture(), snapshot({ error: "x" })).referenceAvantDisponible).toBe(true);
  });

  it("points reprochés : secret masqué, message borné, 10 au plus, jamais vérifiés", () => {
    const secret = "ghp_" + "a".repeat(36);
    const reproches = Array.from({ length: 14 }, (_, i) => ({ code: "C" + i, message: i === 0 ? `Jeton ${secret} trouvé ` + "x".repeat(500) : "m", file: "src/a.ts", line: 3 }));
    const c = evaluer(lecture(), null, reproches);
    expect(c.pointsReproches).toHaveLength(10);
    expect(JSON.stringify(c)).not.toContain(secret);
    expect(c.pointsReproches[0].message.length).toBeLessThanOrEqual(300);
    expect(c.pointsReproches[0]).toMatchObject({ code: "C0", fichier: "src/a.ts", ligne: 3 });
    expect(c.pointsReproches[1]).toMatchObject({ fichier: "src/a.ts", ligne: 3 });
    const sans = evaluer(lecture(), null, [{ code: "X", message: "m" }]);
    expect(sans.pointsReproches[0]).toMatchObject({ fichier: null, ligne: null });
    expect(sans.pointsReprochesVerifies).toBe(false);
  });
});

describe("controlerPageApresFusion", () => {
  function reponse(url: string, html: string, status = 200): FollowResult {
    const corps = Buffer.from(html, "utf8");
    return {
      response: { url, status, headers: { "content-type": "text/html; charset=utf-8" }, body: corps, bodyBytes: corps.length, contentLength: corps.length, truncated: false, elapsedMs: 3, ttfbMs: 1 },
      chain: [], finalUrl: url, loop: false, tooManyRedirects: false, leftDomain: null,
    };
  }
  function monter(pages: Record<string, FollowResult>) {
    const appels: FetchRequest[] = [];
    const fetcher: GuardedFetcher = {
      fetchOnce: vi.fn(async () => { throw new Error("fetchOnce inattendu"); }),
      fetchFollow: vi.fn(async (req: FetchRequest) => {
        appels.push(req);
        const r = pages[req.url];
        if (!r) throw new Error(`URL non prévue : ${req.url}`);
        return r;
      }),
      assertAllowed: vi.fn(async () => undefined),
    };
    const deps: DepsLecture = {
      fetcher, extraire: extrairePage, urlSurveillance: () => null,
      lireSurveillance: vi.fn(async () => null), listerInstantanes: vi.fn(async () => []), lireInstantane: vi.fn(async () => null), dernierChangementInstantane: vi.fn(async () => null),
    };
    return { appels, deps };
  }
  const html = (title: string) => `<!doctype html><html><head><title>${title}</title><meta name="description" content="d"></head><body><h1>Nos tarifs</h1><p>texte</p></body></html>`;
  const baseline: SiteBaselineSnapshot = {
    takenAt: "2026-12-01T00:00:00Z",
    pages: [snapshot({ url: "https://www.alpha.test/autre", title: "Autre" }), snapshot({ url: "https://alpha.test/tarifs#ancre", title: "Ancien titre" })],
    sitemap: { status: 200, urlCount: 3 }, robots: { status: 200, disallowAll: false },
  };

  it("lit une fois, trouve la référence par adresse normalisée et compare", async () => {
    const m = monter({ "https://alpha.test/tarifs": reponse("https://alpha.test/tarifs", html("Nouveau titre")) });
    const r = await controlerPageApresFusion({ site: { id: "s", domain: "alpha.test" }, url: "/tarifs", baseline, reproches: [{ code: "X", message: "m" }], deps: m.deps, maintenant: MAINTENANT });
    expect(m.appels).toHaveLength(1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.controle.referenceAvantDisponible).toBe(true);
    expect(point(r.controle, "TITLE")).toMatchObject({ ok: true, change: true, valeurAvant: "Ancien titre", valeurActuelle: "Nouveau titre" });
    expect(r.controle.tousOk).toBe(true);
    expect(r.controle.pointsReproches).toHaveLength(1);
  });

  it("baseline absente ou sans cette page : pas de référence", async () => {
    const m = monter({ "https://alpha.test/tarifs": reponse("https://alpha.test/tarifs", html("T")) });
    for (const b of [null, { ...baseline, pages: [baseline.pages[0]] }]) {
      const r = await controlerPageApresFusion({ site: { id: "s", domain: "alpha.test" }, url: "https://alpha.test/tarifs", baseline: b, reproches: [], deps: m.deps, maintenant: MAINTENANT });
      expect(r.ok && r.controle.referenceAvantDisponible).toBe(false);
    }
  });

  it("page en 404 : un seul point", async () => {
    const m = monter({ "https://alpha.test/tarifs": reponse("https://alpha.test/tarifs", html("404"), 404) });
    const r = await controlerPageApresFusion({ site: { id: "s", domain: "alpha.test" }, url: "/tarifs", baseline: null, reproches: [], deps: m.deps, maintenant: MAINTENANT });
    expect(r.ok && r.controle.points).toHaveLength(1);
  });

  it("adresse hors domaine : ENTREES_INVALIDES sans réseau", async () => {
    const m = monter({});
    const r = await controlerPageApresFusion({ site: { id: "s", domain: "alpha.test" }, url: "https://autre.test/x", baseline: null, reproches: [], deps: m.deps, maintenant: MAINTENANT });
    expect(r).toMatchObject({ ok: false, code: "ENTREES_INVALIDES" });
    expect(m.deps.fetcher.fetchFollow).not.toHaveBeenCalled();
  });

  it("erreur du récupérateur : INDISPONIBLE", async () => {
    const m = monter({});
    const r = await controlerPageApresFusion({ site: { id: "s", domain: "alpha.test" }, url: "/absente", baseline: null, reproches: [], deps: m.deps, maintenant: MAINTENANT });
    expect(r).toMatchObject({ ok: false, code: "INDISPONIBLE" });
  });
});
