import { describe, expect, it } from "vitest";
import { annotationMarkerLabel, annotationsToChartMarkers, mergeAnnotations, mergeChartMarkers } from "./convert";
import { annotationCreateSchema, annotationPatchSchema, annotationRangeSchema } from "./schema";
import { annotationsWindow } from "./index";
import type { ChartAnnotationDto } from "./types";

const ok = { date: "2026-03-13", type: "google_update", label: "Core update de mars" };
const msg = (r: { success: boolean; error?: { issues: { message: string }[] } }) => r.error?.issues[0]?.message;

describe("annotationCreateSchema", () => {
  it("accepte une saisie valide et nettoie le libellé", () => {
    const r = annotationCreateSchema.parse({ ...ok, label: "  Core \n update   de mars\u0007 ", url: " https://developers.google.com/search/updates ", scope: "all" });
    expect(r).toMatchObject({ date: "2026-03-13", type: "google_update", label: "Core update de mars", scope: "all" });
    expect(r.url).toBe("https://developers.google.com/search/updates");
  });
  it("portée « ce site » par défaut, lien vide = aucun lien", () => {
    expect(annotationCreateSchema.parse({ ...ok, url: "" })).toMatchObject({ scope: "site", url: null });
    expect(annotationCreateSchema.parse(ok).url).toBeUndefined();
  });
  it("refuse les dates qui n'existent pas ou mal écrites", () => {
    for (const date of ["2026-02-30", "13/03/2026", "2026-3-1", "", "1999-12-31"]) expect(annotationCreateSchema.safeParse({ ...ok, date }).success, date).toBe(false);
    expect(msg(annotationCreateSchema.safeParse({ ...ok, date: "2026-02-30" }))).toContain("date");
  });
  it("refuse un type inconnu", () => {
    const r = annotationCreateSchema.safeParse({ ...ok, type: "autre" });
    expect(r.success).toBe(false);
    expect(msg(r)).toBe("Le type d'annotation n'est pas reconnu.");
  });
  it("refuse un libellé vide, blanc ou trop long", () => {
    expect(msg(annotationCreateSchema.safeParse({ ...ok, label: "   " }))).toBe("Le libellé est obligatoire.");
    expect(annotationCreateSchema.safeParse({ ...ok, label: "a".repeat(81) }).success).toBe(false);
    expect(annotationCreateSchema.safeParse({ ...ok, label: "a".repeat(80) }).success).toBe(true);
  });
  it("refuse un lien qui n'est pas http(s) ou trop long", () => {
    for (const url of ["javascript:alert(1)", "ftp://exemple.com/x", "exemple.com", "https://" + "a".repeat(600) + ".com"]) expect(annotationCreateSchema.safeParse({ ...ok, url }).success, url).toBe(false);
  });
  it("refuse une portée inconnue", () => {
    expect(annotationCreateSchema.safeParse({ ...ok, scope: "groupe" }).success).toBe(false);
  });
});

describe("annotationPatchSchema et plage", () => {
  it("exige au moins un champ", () => {
    expect(msg(annotationPatchSchema.safeParse({}))).toBe("Aucune modification à enregistrer.");
    expect(annotationPatchSchema.parse({ label: " Nouveau " })).toMatchObject({ label: "Nouveau" });
    expect(annotationPatchSchema.parse({ url: null }).url).toBeNull();
  });
  it("valide les bornes du/au", () => {
    expect(annotationRangeSchema.safeParse({ du: "2026-02-30" }).success).toBe(false);
    expect(annotationRangeSchema.safeParse({ du: "2026-05-01", au: "2026-04-01" }).success).toBe(false);
    expect(annotationRangeSchema.safeParse({}).success).toBe(true);
  });
});

const dto = (over: Partial<ChartAnnotationDto>): ChartAnnotationDto => ({ id: "a", date: "2026-03-13", type: "manual", label: "x", url: null, scope: "site", source: "manual", editable: true, ...over });

describe("conversion en repères", () => {
  it("préfixe le libellé par le type", () => {
    expect(annotationMarkerLabel({ type: "google_update", label: "Core update de mars" })).toBe("Mise à jour Google : Core update de mars");
    expect(annotationsToChartMarkers([dto({ type: "deploy", label: "Refonte" })])).toEqual([{ date: "2026-03-13", label: "Mise en ligne : Refonte" }]);
    expect(annotationsToChartMarkers([])).toEqual([]);
  });
  it("fusionne les repères des tâches et des annotations, triés, sans doublon exact", () => {
    const tasks = [{ date: "2026-03-20", label: "Page réécrite" }];
    const notes = annotationsToChartMarkers([dto({ date: "2026-03-13", label: "A" }), dto({ date: "2026-03-13", label: "A" })]);
    expect(mergeChartMarkers(tasks, notes)).toEqual([
      { date: "2026-03-13", label: "Autre : A" },
      { date: "2026-03-20", label: "Page réécrite" },
    ]);
  });
  it("fusionne annotations manuelles et automatiques, plus récentes d'abord, sans doublon d'identifiant", () => {
    const manual = [dto({ id: "m1", date: "2026-03-01" })];
    const auto = [dto({ id: "auto:publication:p1", date: "2026-03-10", type: "content", source: "automatic", editable: false }), dto({ id: "m1", date: "2026-03-01" })];
    expect(mergeAnnotations(manual, auto).map((a) => a.id)).toEqual(["auto:publication:p1", "m1"]);
  });
});

describe("annotationsWindow", () => {
  it("couvre au moins 2 ans en arrière et un an en avant", () => {
    expect(annotationsWindow(null, "2026-12-05")).toEqual({ from: "2024-12-05", to: "2027-12-06" });
    expect(annotationsWindow({ from: "2022-01-03", to: "2026-12-01" }, "2026-12-05").from).toBe("2022-01-03");
  });
});
