import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { analyserFiltres, nettoyerMotif } from "./filtres";

const p = (q: string) => analyserFiltres(new URLSearchParams(q));

describe("analyserFiltres", () => {
  it("sans paramètre : aucun filtre, tri par priorité, 50 par page", () => {
    const r = p("");
    expect(r.filter).toEqual({ sort: "priority", limit: 50, offset: 0 });
    expect(r.siteIds).toBeUndefined();
    expect(r.limit).toBe(50);
    expect(r.offset).toBe(0);
  });

  it("un paramètre présent mais vide n'ajoute aucun filtre", () => {
    const r = p("site=&status=&priority=,&kind=%20&source=&q=&sort=&limit=&offset=");
    expect(r.filter).toEqual({ sort: "priority", limit: 50, offset: 0 });
    expect(r.siteIds).toBeUndefined();
  });

  it("listes séparées par des virgules, espaces ignorés, doublons retirés", () => {
    const r = p("status=PROPOSED, APPROVED,PROPOSED&priority=HIGH,LOW&kind=CODE&source=AUDIT,ALERT");
    expect(r.filter.statuses).toEqual(["PROPOSED", "APPROVED"]);
    expect(r.filter.priorities).toEqual(["HIGH", "LOW"]);
    expect(r.filter.kinds).toEqual(["CODE"]);
    expect(r.filter.sources).toEqual(["AUDIT", "ALERT"]);
  });

  it("paramètre répété : les valeurs sont réunies", () => {
    const r = p("site=a&site=b,c&status=DONE&status=MERGED");
    expect(r.siteIds).toEqual(["a", "b", "c"]);
    expect(r.filter.siteIds).toEqual(["a", "b", "c"]);
    expect(r.filter.statuses).toEqual(["DONE", "MERGED"]);
  });

  it("recherche rognée et bornée à 200 caractères", () => {
    expect(p("q=%20%20titre%20").filter.search).toBe("titre");
    expect(p("q=" + "x".repeat(500)).filter.search).toHaveLength(200);
  });

  it("tri : recent accepté, valeur inconnue refusée", () => {
    expect(p("sort=recent").filter.sort).toBe("recent");
    expect(() => p("sort=alpha")).toThrow(HttpError);
  });

  it("limit borné entre 1 et 200, offset jamais négatif", () => {
    expect(p("limit=10&offset=30")).toMatchObject({ limit: 10, offset: 30 });
    expect(p("limit=5000").limit).toBe(200);
    expect(p("limit=0").limit).toBe(1);
    expect(p("limit=-4").limit).toBe(1);
    expect(p("offset=-7").offset).toBe(0);
    expect(p("limit=200").filter.limit).toBe(200);
  });

  it("limit ou offset non numérique : 400", () => {
    for (const q of ["limit=abc", "offset=1.5", "limit=1e3", "offset=99999999999999"]) {
      expect(() => p(q), q).toThrow(HttpError);
    }
  });

  it("valeur inconnue : HttpError 400 avec un message en français", () => {
    for (const q of ["status=NOPE", "priority=URGENT", "kind=CODE,AUTRE", "source=BLOG", "status=proposed"]) {
      try {
        p(q);
        expect.unreachable(q);
      } catch (e) {
        expect(e).toBeInstanceOf(HttpError);
        expect((e as HttpError).status).toBe(400);
        expect((e as HttpError).message).toMatch(/Valeur inconnue pour/);
      }
    }
  });
});

describe("statut RESOLVED et nettoyage du motif", () => {
  it("accepte status=RESOLVED", () => {
    expect(p("status=RESOLVED,PROPOSED").filter.statuses).toEqual(["RESOLVED", "PROPOSED"]);
  });
  it("nettoyerMotif : trim, caractères de contrôle retirés, retours à la ligne gardés, vide : null", () => {
    expect(nettoyerMotif("  a\u0000b\u001bc\r\nd\te  ")).toBe("abc\nde");
    expect(nettoyerMotif("   ")).toBeNull();
    expect(nettoyerMotif("\u0007")).toBeNull();
    expect(nettoyerMotif(undefined)).toBeNull();
    expect(nettoyerMotif(null)).toBeNull();
    expect(nettoyerMotif("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
  });
});
