import { describe, expect, it } from "vitest";
import {
  BLOCK_TYPES,
  MAX_LOGO_BYTES,
  MAX_REPORT_BLOCKS,
  REPORT_SOURCES,
  SOURCE_DIMENSIONS,
  measureDef,
  reportBlockSchema,
  type LineBlock,
  type ReportBlock,
  type TableBlock,
} from "@/lib/seo/reports/types";
import {
  addBlock,
  blockSummary,
  changeSource,
  clampInt,
  defaultBlock,
  imageFileProblem,
  isDirty,
  moveBlock,
  newBlockId,
  removeBlock,
  sourceSupports,
  sourceUnsupportedReason,
  splitDataUrl,
  toggleMeasure,
  uploadImageProblem,
  validateBlocks,
} from "./editor-logic";

const PNG = "iVBORw0KGgoAAAANSUhEUg==";
const upload = (id: string): ReportBlock => ({ type: "image", id, alt: "x", source: "upload", mime: "image/png", data: PNG });
const heading = (id: string, text = id): ReportBlock => ({ type: "heading", id, text, level: 2 });

describe("identifiants", () => {
  it("respecte le format et l'unicité", () => {
    const id = newBlockId(new Set(), () => 0.5);
    expect(id).toMatch(/^b-[a-z0-9]{4}$/);
    // aléa figé : toutes les tentatives collisionnent, le repli reste unique et conforme
    const other = newBlockId(new Set([id]), () => 0.5);
    expect(other).not.toBe(id);
    expect(other).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
  });
});

describe("blocs par défaut", () => {
  it.each(BLOCK_TYPES)("%s est valide", (type) => {
    expect(reportBlockSchema.safeParse(defaultBlock(type, "b-test")).success).toBe(true);
  });
  it.each(REPORT_SOURCES)("les blocs de données sont valides pour la source %s", (source) => {
    for (const type of ["metric", "table", "line", "bar", "donut"] as const) {
      if (!sourceSupports(type, source)) continue; // anneau sans mesure « nombre » (Vitesse)
      expect(reportBlockSchema.safeParse(defaultBlock(type, "b-x", source)).success, `${type}/${source}`).toBe(true);
    }
  });
});

describe("liste", () => {
  it("ajoute à la fin avec un identifiant neuf", () => {
    const res = addBlock([heading("b-aaaa")], "text");
    expect(res.blocks).toHaveLength(2);
    expect(res.added?.type).toBe("text");
    expect(res.added?.id).not.toBe("b-aaaa");
  });
  it("refuse au-delà de 40 blocs", () => {
    const full = Array.from({ length: MAX_REPORT_BLOCKS }, (_, i) => heading(`b-${i}`));
    const res = addBlock(full, "text");
    expect(res.problem).toMatch(/40 blocs/);
    expect(res.blocks).toHaveLength(MAX_REPORT_BLOCKS);
  });
  it("monte et descend, sans effet aux bornes", () => {
    const list = [heading("a"), heading("b"), heading("c")];
    expect(moveBlock(list, 1, -1).map((b) => b.id)).toEqual(["b", "a", "c"]);
    expect(moveBlock(list, 1, 1).map((b) => b.id)).toEqual(["a", "c", "b"]);
    expect(moveBlock(list, 0, -1).map((b) => b.id)).toEqual(["a", "b", "c"]);
    expect(moveBlock(list, 2, 1).map((b) => b.id)).toEqual(["a", "b", "c"]);
  });
  it("supprime", () => {
    expect(removeBlock([heading("a"), heading("b")], 0).map((b) => b.id)).toEqual(["b"]);
  });
  it("limite les images ajoutées à 3", () => {
    const three = [upload("a"), upload("b"), upload("c")];
    expect(uploadImageProblem(three)).toMatch(/3 images/);
    expect(uploadImageProblem(three, "a")).toBeNull();
    expect(uploadImageProblem([upload("a")])).toBeNull();
  });
  it("détecte les modifications", () => {
    expect(isDirty([heading("a")], [heading("a")])).toBe(false);
    expect(isDirty([heading("a", "x")], [heading("a")])).toBe(true);
  });
});

describe("changement de source", () => {
  it("remet des mesures et une dimension valides pour chaque type et chaque source", () => {
    for (const type of ["metric", "table", "line", "bar", "donut"] as const) {
      for (const from of REPORT_SOURCES) {
        for (const to of REPORT_SOURCES) {
          if (!sourceSupports(type, from)) continue;
          const changed = changeSource(defaultBlock(type, "b-x", from) as never, to);
          if (!sourceSupports(type, to)) {
            expect(changed.source).toBe(from); // refusé : le bloc reste tel quel
            continue;
          }
          expect(changed.source).toBe(to);
          expect(reportBlockSchema.safeParse(changed).success, `${type} ${from}->${to}`).toBe(true);
        }
      }
    }
  });
  it("conserve titre, période et limite", () => {
    const t = { ...(defaultBlock("table", "b-x") as TableBlock), title: "Mon tableau", period: "last_7_days" as const, limit: 25 };
    const c = changeSource(t, "ga4") as TableBlock;
    expect(c).toMatchObject({ title: "Mon tableau", period: "last_7_days", limit: 25, source: "ga4" });
    expect(SOURCE_DIMENSIONS.ga4.some((d) => d.id === c.dimension)).toBe(true);
  });
  it("l'anneau ne reçoit que des mesures de type nombre", () => {
    for (const s of REPORT_SOURCES.filter((x) => sourceSupports("donut", x))) {
      const d = defaultBlock("donut", "b-x", s) as { measure: string };
      expect(measureDef(s, d.measure)?.unit).toBe("count");
    }
  });
});

describe("sources sans axe des dates (Originalité, Visibilité dans les IA)", () => {
  it("n'acceptent pas de courbe ; les autres types oui", () => {
    for (const s of ["originality", "ai_visibility"] as const) {
      expect(sourceSupports("line", s)).toBe(false);
      expect(sourceUnsupportedReason("line", s)).toBe("indisponible pour une courbe");
      for (const t of ["metric", "table", "bar", "donut"] as const) expect(sourceSupports(t, s), `${t}/${s}`).toBe(true);
    }
    expect(sourceSupports("line", "backlinks")).toBe(true);
    expect(sourceUnsupportedReason("line", "gsc")).toBe("");
    expect(sourceUnsupportedReason("donut", "speed")).toBe("indisponible pour un anneau");
  });
  it("une courbe reste inchangée si on choisit une de ces sources", () => {
    const line = defaultBlock("line", "b-x", "gsc") as LineBlock;
    expect(changeSource(line, "originality")).toBe(line);
  });
  it("valeurs par défaut valides et mesures de départ attendues", () => {
    expect(defaultBlock("metric", "b-x", "originality")).toMatchObject({ measure: "avg_score" });
    expect(defaultBlock("table", "b-x", "originality")).toMatchObject({ dimension: "document", measures: ["avg_score"] });
    expect(defaultBlock("donut", "b-x", "originality")).toMatchObject({ measure: "texts_analyzed", dimension: "document" });
    expect(defaultBlock("bar", "b-x", "ai_visibility")).toMatchObject({ measure: "citation_rate", dimension: "model" });
    expect(defaultBlock("donut", "b-x", "ai_visibility")).toMatchObject({ measure: "answers", dimension: "model" });
    expect(defaultBlock("table", "b-x", "backlinks")).toMatchObject({ dimension: "domain", measures: ["total_backlinks"] });
    expect(defaultBlock("line", "b-x", "backlinks")).toMatchObject({ measures: ["total_backlinks"] });
  });
  it("changer de source vers l'une d'elles garde un bloc valide", () => {
    const table = { ...(defaultBlock("table", "b-x") as TableBlock), title: "Mon tableau", limit: 25 };
    const c = changeSource(table, "originality") as TableBlock;
    expect(c).toMatchObject({ source: "originality", title: "Mon tableau", limit: 25, dimension: "document", measures: ["avg_score"] });
    expect(reportBlockSchema.safeParse(c).success).toBe(true);
  });
});

describe("mesures multiples", () => {
  it("garde 1 mesure au moins et le maximum du type", () => {
    const t = defaultBlock("table", "b-x") as TableBlock;
    expect(toggleMeasure(t, "clicks")).toEqual(t);
    let table: TableBlock = t;
    for (const m of ["impressions", "ctr", "position"]) table = toggleMeasure(table, m) as TableBlock;
    expect(table.measures).toHaveLength(4);
    let line = defaultBlock("line", "b-x") as LineBlock;
    for (const m of ["impressions", "ctr", "position"]) line = toggleMeasure(line, m) as LineBlock;
    expect(line.measures).toHaveLength(3);
  });
  it("le tri suit les mesures du tableau", () => {
    let t = toggleMeasure(defaultBlock("table", "b-x") as TableBlock, "impressions") as TableBlock;
    t = toggleMeasure(t, "clicks") as TableBlock;
    expect(t.sortBy).toBe("impressions");
  });
  it("borne les entiers", () => {
    expect(clampInt(99, 1, 50, 10)).toBe(50);
    expect(clampInt(0, 2, 8, 6)).toBe(2);
    expect(clampInt(Number.NaN, 2, 8, 6)).toBe(6);
  });
});

describe("images", () => {
  it("contrôle type et taille avant lecture", () => {
    expect(imageFileProblem({ size: 1000, type: "image/png" })).toBeNull();
    expect(imageFileProblem({ size: 1000, type: "image/gif" })).toMatch(/PNG ou JPEG/);
    expect(imageFileProblem({ size: MAX_LOGO_BYTES + 1, type: "image/jpeg" })).toMatch(/300 Ko/);
  });
  it("sépare une data URL", () => {
    expect(splitDataUrl("data:image/png;base64,AAAA")).toEqual({ mime: "image/png", data: "AAAA" });
    expect(splitDataUrl("http://x")).toBeNull();
  });
});

describe("résumé et validation", () => {
  it("résume chaque type", () => {
    expect(blockSummary(defaultBlock("metric", "a"))).toBe("Clics");
    expect(blockSummary(heading("a", "Bonjour"))).toBe("Bonjour");
    expect(blockSummary({ type: "text", id: "t", text: "x".repeat(200) }).length).toBeLessThanOrEqual(80);
    expect(blockSummary(defaultBlock("image", "i"))).toBe("Logo de la structure");
  });
  it("rattache les erreurs à l'index du bloc, en français", () => {
    const bad = { ...heading("b"), text: "" };
    const v = validateBlocks([heading("a"), bad]);
    expect(v.ok).toBe(false);
    expect(v.byIndex[1]?.[0]).toBe("Le titre est obligatoire.");
    expect(v.byIndex[0]).toBeUndefined();
  });
  it("signale les doublons et la 4e image au niveau de la liste", () => {
    const v = validateBlocks([heading("a"), heading("a")]);
    expect(v.general.join(" ")).toMatch(/même identifiant/);
    const w = validateBlocks([upload("a"), upload("b"), upload("c"), upload("d")]);
    expect(w.general.join(" ")).toMatch(/3 images/);
  });
  it("accepte une liste valide", () => {
    expect(validateBlocks(BLOCK_TYPES.map((t, i) => defaultBlock(t, `b-${i}`))).ok).toBe(true);
  });
});
