import { describe, expect, it } from "vitest";
import { matchError, matchProject, normalizeRef, type ProjectCandidate } from "@/lib/agent/resolve";

const p = (id: string, name: string, repos: string[] = [], status: ProjectCandidate["status"] = "ACTIVE"): ProjectCandidate => ({ id, name, status, repos });

const projects = [
  p("cm1", "Immotopia", ["bkourouma/immotopia"]),
  p("cm2", "Évolution Immo", ["bkourouma/evolution-immo", "bkourouma/evolution-api"]),
  p("cm3", "OpenSEO", ["Bkourouma/OpenSEO"]),
];

const foundId = (ref: string, list = projects) => {
  const m = matchProject(ref, list);
  return m.kind === "found" ? m.project.id : m.kind;
};

describe("normalizeRef", () => {
  it("retire accents, casse et espaces", () => expect(normalizeRef("  ÉvoLution   Immo ")).toBe("evolution immo"));
});

describe("matchProject", () => {
  it("trouve par id exact", () => expect(foundId("cm2")).toBe("cm2"));
  it("l'id est sensible à la casse (identifiant, pas un nom)", () => expect(foundId("CM2")).toBe("none"));
  it("trouve par nom exact", () => expect(foundId("Immotopia")).toBe("cm1"));
  it("ignore la casse", () => expect(foundId("immotopia")).toBe("cm1"));
  it("ignore les accents dans les deux sens", () => {
    expect(foundId("evolution immo")).toBe("cm2");
    expect(foundId("ÉVOLUTION IMMO")).toBe("cm2");
    expect(foundId("openseo", [p("x", "Opénseo")])).toBe("x");
  });
  it("ignore les espaces aux extrémités et tolère les doubles espaces", () => {
    expect(foundId("  Immotopia \n")).toBe("cm1");
    expect(foundId("Évolution   Immo")).toBe("cm2");
  });
  it("trouve par nom court de dépôt", () => {
    expect(foundId("evolution-api")).toBe("cm2");
    expect(foundId("Evolution-API")).toBe("cm2");
  });
  it("trouve par nom complet de dépôt, sans tenir compte de la casse", () => expect(foundId("bkourouma/openseo")).toBe("cm3"));
  it("le nom du projet prime sur un dépôt homonyme d'un autre projet", () => {
    const list = [p("a", "Api"), p("b", "Autre", ["x/api"])];
    expect(foundId("api", list)).toBe("a");
  });
  it("renvoie none pour une référence inconnue ou vide", () => {
    expect(foundId("inconnu")).toBe("none");
    expect(foundId("   ")).toBe("none");
    expect(foundId("")).toBe("none");
  });
  it("ne fait pas de correspondance partielle", () => expect(foundId("Immo")).toBe("none"));

  it("signale l'ambiguïté quand deux projets portent le même nom", () => {
    const list = [p("a", "Site"), p("b", "site")];
    const m = matchProject("SITE", list);
    expect(m.kind).toBe("ambiguous");
    if (m.kind === "ambiguous") expect(m.candidates.map((c) => c.id)).toEqual(["a", "b"]);
  });
  it("signale l'ambiguïté quand deux dépôts du même nom court sont dans deux projets", () => {
    const list = [p("a", "A", ["x/app"]), p("b", "B", ["y/app"])];
    expect(matchProject("app", list).kind).toBe("ambiguous");
  });
  it("privilégie les projets non terminés", () => {
    const list = [p("old", "Site", [], "DONE"), p("new", "Site", [], "ACTIVE")];
    expect(foundId("site", list)).toBe("new");
  });
  it("retombe sur un projet terminé s'il n'y a que lui, et reste ambigu entre deux terminés", () => {
    expect(foundId("site", [p("old", "Site", [], "DONE")])).toBe("old");
    expect(matchProject("site", [p("a", "Site", [], "DONE"), p("b", "Site", [], "DONE")]).kind).toBe("ambiguous");
  });
});

describe("matchError", () => {
  it("404 pour une référence inconnue", () => {
    const err = matchError("Zorglub", { kind: "none" });
    expect(err.status).toBe(404);
    expect(err.message).toContain("Zorglub");
  });
  it("409 avec l'id et le nom de chaque candidat", () => {
    const err = matchError("site", { kind: "ambiguous", candidates: [p("a", "Site A"), p("b", "Site B")] });
    expect(err.status).toBe(409);
    expect(err.message).toContain("« Site A » (id a)");
    expect(err.message).toContain("« Site B » (id b)");
  });
});
