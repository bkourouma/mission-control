import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { domainParamsFromSearch, gapParamsFromSearch, parseDomainViewRequest, parseGapRequest } from "./competitors-schemas";
import { MAX_GAP_DOMAINS } from "./competitors-types";

const message = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    if (err instanceof ZodError) return err.issues[0]!.message;
    throw err;
  }
  throw new Error("aucune erreur levée");
};

describe("parseDomainViewRequest", () => {
  it("normalise le domaine (protocole, www, casse, chemin)", () => {
    expect(parseDomainViewRequest({ domaine: " https://WWW.Exemple.com/blog?x=1 " })).toEqual({ domaine: "exemple.com" });
    expect(parseDomainViewRequest({ domaine: "exemple.com", actualiser: true })).toEqual({ domaine: "exemple.com", actualiser: true });
  });

  it.each([[{}], [{ domaine: "" }], [{ domaine: "   " }]])("domaine absent ou vide : %j", (input) => {
    expect(message(() => parseDomainViewRequest(input))).toContain("Indiquez le domaine");
  });

  it.each(["localhost", "192.168.0.1", "exemple", "a b.com", "-x.com", "exemple.c0m"])("domaine invalide : %s", (domaine) => {
    expect(message(() => parseDomainViewRequest({ domaine }))).toBe("Le domaine est invalide (ex. exemple.com).");
  });

  it("actualiser doit être un booléen", () => {
    expect(message(() => parseDomainViewRequest({ domaine: "exemple.com", actualiser: "peut-être" }))).toContain("actualiser");
  });

  it("lit les paramètres d'URL", () => {
    expect(parseDomainViewRequest(domainParamsFromSearch(new URLSearchParams("domaine=exemple.com")))).toEqual({ domaine: "exemple.com" });
  });
});

describe("parseGapRequest", () => {
  it("corps JSON : concurrents normalisés, limite, drapeau d'actualisation", () => {
    expect(parseGapRequest({ concurrents: ["https://www.A.com", "b.org"], limite: 1000, actualiser: true }, "site.com")).toEqual({
      concurrents: ["a.com", "b.org"],
      limite: 1000,
      actualiser: true,
    });
  });

  it("paramètres d'URL : liste séparée par des virgules, limite en texte, défaut 500", () => {
    const get = (qs: string) => parseGapRequest(gapParamsFromSearch(new URLSearchParams(qs)), "site.com");
    expect(get("concurrents=a.com,b.com&limite=200")).toEqual({ concurrents: ["a.com", "b.com"], limite: 200 });
    expect(get("concurrents=a.com, b.com ,")).toEqual({ concurrents: ["a.com", "b.com"], limite: 500 });
  });

  it("1 à 5 concurrents (6 domaines avec le site), message dérivé de la constante", () => {
    const max = MAX_GAP_DOMAINS - 1;
    expect(max).toBe(5);
    expect(message(() => parseGapRequest({ concurrents: [], limite: 500 }, "site.com"))).toContain(`1 à ${max} concurrents`);
    expect(message(() => parseGapRequest({}, "site.com"))).toContain(`1 à ${max} concurrents`);
    const six = ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"];
    expect(message(() => parseGapRequest({ concurrents: six, limite: 500 }, "site.com"))).toContain(`1 à ${max} concurrents`);
    expect(parseGapRequest({ concurrents: six.slice(0, 5), limite: 500 }, "site.com").concurrents).toHaveLength(5);
    expect(parseGapRequest({ concurrents: six.slice(0, 4), limite: 500 }, "site.com").concurrents).toHaveLength(4);
    expect(parseGapRequest({ concurrents: ["a.com"], limite: 500 }, "site.com").concurrents).toHaveLength(1);
  });

  it("doublons à 5 concurrents : refusés même si le total reste dans la limite", () => {
    expect(message(() => parseGapRequest({ concurrents: ["a.com", "b.com", "c.com", "d.com", "A.com"], limite: 500 }, "site.com"))).toContain("qu'une fois");
  });

  it("refuse les doublons (après normalisation) et le site lui-même", () => {
    expect(message(() => parseGapRequest({ concurrents: ["a.com", "https://www.a.com/"], limite: 500 }, "site.com"))).toContain("qu'une fois");
    expect(message(() => parseGapRequest({ concurrents: ["a.com", "www.Site.com"], limite: 500 }, "site.com"))).toContain("son propre concurrent");
  });

  it("refuse un domaine invalide dans la liste", () => {
    expect(message(() => parseGapRequest({ concurrents: ["a.com", "pas un domaine"], limite: 500 }, "site.com"))).toBe("Le domaine est invalide (ex. exemple.com).");
  });

  it("limite dans 200, 500, 1000 seulement", () => {
    for (const limite of [0, 100, 300, 501, 5000, -500, "abc", 500.5, null]) {
      expect(message(() => parseGapRequest({ concurrents: ["a.com"], limite }, "site.com"))).toContain("200, 500, 1000");
    }
    expect(parseGapRequest({ concurrents: ["a.com"] }, "site.com").limite).toBe(500);
  });
});
