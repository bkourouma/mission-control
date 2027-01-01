import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { CodedApiError } from "./api-errors";
import type { KeywordListItemDto, KeywordListSummary } from "@/lib/seo/keywords-research/types";
import { DEMO_LISTS } from "./keywords-demo";
import {
  DUPLICATE_NAME_MESSAGE,
  EMPTY_LIST_FILTERS,
  LIST_COLUMNS,
  addTags,
  allListTags,
  deleteConfirmation,
  describeListError,
  figuresDateLabel,
  filterItems,
  filterLists,
  keywordCountLabel,
  listExportFileName,
  listExportRequest,
  listSummaryText,
  listsCountLabel,
  noteToSave,
  relativeUpdate,
  removeTag,
  removedTagAnnouncement,
  replaceItem,
  sortLists,
  splitTagInput,
  tagAnnouncement,
  validateListForm,
  validateNote,
  withoutItem,
} from "./lists-logic";

const NOW = new Date("2026-10-22T12:00:00.000Z");

function list(id: string, name: string, tags: string[], updatedAt: string, itemCount = 3): KeywordListSummary {
  return { id, name, tags, itemCount, updatedAt };
}

const LISTS = [
  list("1", "Audit et diagnostic", ["priorité", "services"], "2026-10-20T12:00:00.000Z", 18),
  list("2", "Idées de blog", ["blog"], "2026-10-21T12:00:00.000Z"),
  list("3", "Écoles", ["blog", "local"], "2026-09-01T12:00:00.000Z"),
];

// Recopie de `MAX_ITEMS_PER_LIST` (src/lib/seo/keywords-research/lists.ts, module serveur non importé ici).
const MAX_ITEMS_PER_LIST = 5000;

describe("étiquettes", () => {
  it("découpe sur virgules, points-virgules et retours à la ligne, normalise", () => {
    expect(splitTagInput(" Marque  Phare, blog ;\nLocal,, ")).toEqual(["marque phare", "blog", "local"]);
  });
  it("ajout : normalisé, sans doublon, annoncé", () => {
    const r = addTags(["blog"], "Local, BLOG, seo");
    expect(r.tags).toEqual(["blog", "local", "seo"]);
    expect(r.added).toEqual(["local", "seo"]);
    expect(r.duplicates).toEqual(["blog"]);
    expect(r.error).toBeNull();
    expect(tagAnnouncement(r)).toBe("2 étiquettes ajoutées.");
    expect(tagAnnouncement(addTags([], "seo"))).toBe("Étiquette « seo » ajoutée.");
    expect(tagAnnouncement(addTags(["seo"], "SEO"))).toBe("Étiquette « seo » déjà présente.");
    expect(tagAnnouncement(addTags([], "  "))).toBe("");
  });
  it("20 étiquettes au plus", () => {
    const full = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const r = addTags(full, "encore");
    expect(r.tags).toHaveLength(20);
    expect(r.error).toBe("Au plus 20 étiquettes.");
    expect(tagAnnouncement(r)).toBe("Au plus 20 étiquettes.");
    expect(addTags(["a"], "b, c", 2).tags).toEqual(["a", "b"]);
  });
  it("40 caractères au plus", () => {
    const r = addTags([], "x".repeat(41));
    expect(r.tags).toEqual([]);
    expect(r.error).toBe("Une étiquette ne doit pas dépasser 40 caractères.");
    expect(addTags([], "x".repeat(40)).tags).toHaveLength(1);
  });
  it("retrait", () => {
    expect(removeTag(["a", "b"], "a")).toEqual(["b"]);
    expect(removedTagAnnouncement("a")).toBe("Étiquette « a » retirée.");
  });
});

describe("validation", () => {
  it("création valide : nom rogné, étiquettes normalisées sans doublon", () => {
    const r = validateListForm("  Ma   liste ", ["Blog", "blog", "Local"]);
    expect(r).toEqual({ ok: true, input: { name: "Ma liste", tags: ["blog", "local"] } });
  });
  it("nom vide ou trop long", () => {
    const empty = validateListForm("  ", []);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.nameError).toBe("Indiquez le nom de la liste.");
    const long = validateListForm("x".repeat(81), []);
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.nameError).toContain("80 caractères");
    expect(validateListForm("x".repeat(80), []).ok).toBe(true);
  });
  it("trop d'étiquettes ou étiquette trop longue", () => {
    const many = validateListForm("Liste", Array.from({ length: 21 }, (_, i) => `t${i}`));
    expect(many.ok).toBe(false);
    if (!many.ok) {
      expect(many.tagsError).toContain("20 étiquettes");
      expect(many.nameError).toBeNull();
    }
    const long = validateListForm("Liste", ["x".repeat(41)]);
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.tagsError).toContain("40 caractères");
  });
  it("modification : le nom reste facultatif mais pas vide", () => {
    expect(validateListForm("Nouveau nom", ["a"], "update")).toEqual({ ok: true, input: { name: "Nouveau nom", tags: ["a"] } });
    expect(validateListForm("", ["a"], "update").ok).toBe(false);
  });
  it("note", () => {
    expect(validateNote("x".repeat(500))).toBeNull();
    expect(validateNote("x".repeat(501))).toContain("500 caractères");
    expect(noteToSave("  texte  ")).toBe("texte");
    expect(noteToSave("   ")).toBeNull();
  });
  it("erreurs d'API : nom déjà pris sous le champ, message lisible sinon", () => {
    expect(describeListError(new ApiError(409, "autre"))).toEqual({ field: "name", message: DUPLICATE_NAME_MESSAGE });
    expect(DUPLICATE_NAME_MESSAGE).toBe("Une liste porte déjà ce nom.");
    expect(describeListError(new ApiError(400, "Indiquez le nom de la liste."))).toEqual({ field: "name", message: "Indiquez le nom de la liste." });
    expect(describeListError(new ApiError(404, "Liste introuvable."))).toEqual({ field: "general", message: "Liste introuvable." });
    expect(describeListError(new ApiError(500, "Erreur 500")).message).toContain("Réessayez");
    expect(describeListError(new Error("x")).field).toBe("general");
  });
  // Messages et codes recopiés de src/lib/seo/keywords-research/lists.ts et route-helpers.ts.
  it.each([
    ["list_name_taken", "Une liste porte déjà ce nom : choisissez-en un autre.", "name", DUPLICATE_NAME_MESSAGE],
    ["list_full", "Limite de 100 listes atteinte : supprimez-en une avant d'en créer une autre.", "general", null],
    ["list_full", `Limite de ${MAX_ITEMS_PER_LIST} mots-clés par liste atteinte : retirez-en avant d'en ajouter d'autres.`, "general", null],
    ["site_archived", "Ce site est archivé : désarchivez-le pour modifier ses mots-clés.", "general", null],
  ])("409 %s : la cause dite par le serveur, avec l'un ou l'autre client", (code, message, field, shown) => {
    for (const error of [new CodedApiError(409, message, code), new ApiError(409, message, code)]) {
      expect(describeListError(error)).toEqual({ field, message: shown ?? message });
    }
  });
  it("confirmation de suppression", () => {
    const text = deleteConfirmation();
    expect(text).not.toContain("Supprimer la liste"); // la question est déjà le titre de la boîte
    expect(text).toContain("Les mots-clés de la liste sont supprimés avec elle ; ils ne sont pas retirés du suivi des positions");
  });
});

describe("filtre et tri des listes", () => {
  it("par texte (nom ou étiquette, sans accents ni casse)", () => {
    expect(filterLists(LISTS, { query: "ECOLES", tag: "" }).map((l) => l.id)).toEqual(["3"]);
    expect(filterLists(LISTS, { query: "priorite", tag: "" }).map((l) => l.id)).toEqual(["1"]);
    expect(filterLists(LISTS, { query: "blog", tag: "" }).map((l) => l.id)).toEqual(["2", "3"]);
    expect(filterLists(LISTS, EMPTY_LIST_FILTERS)).toHaveLength(3);
  });
  it("par étiquette, seul ou combiné au texte", () => {
    expect(filterLists(LISTS, { query: "", tag: "blog" }).map((l) => l.id)).toEqual(["2", "3"]);
    expect(filterLists(LISTS, { query: "idées", tag: "blog" }).map((l) => l.id)).toEqual(["2"]);
    expect(filterLists(LISTS, { query: "", tag: "inconnue" })).toEqual([]);
  });
  it("tri récent d'abord ou alphabétique, sans modifier l'entrée", () => {
    expect(sortLists(LISTS, "recent").map((l) => l.id)).toEqual(["2", "1", "3"]);
    expect(sortLists(LISTS, "alpha").map((l) => l.id)).toEqual(["1", "3", "2"]);
    expect(LISTS.map((l) => l.id)).toEqual(["1", "2", "3"]);
  });
  it("même date : ordre alphabétique", () => {
    const same = [list("b", "Beta", [], "2026-10-01T00:00:00.000Z"), list("a", "Alpha", [], "2026-10-01T00:00:00.000Z")];
    expect(sortLists(same, "recent").map((l) => l.id)).toEqual(["a", "b"]);
  });
  it("étiquettes disponibles et compteur", () => {
    expect(allListTags(LISTS)).toEqual(["blog", "local", "priorité", "services"]);
    expect(listsCountLabel(5, 5)).toBe("5 listes");
    expect(listsCountLabel(1, 1)).toBe("1 liste");
    expect(listsCountLabel(2, 5)).toBe("2 listes sur 5");
    expect(listsCountLabel(1, 5)).toBe("1 liste sur 5");
  });
});

describe("résumé d'une liste", () => {
  it("ancienneté relative", () => {
    expect(relativeUpdate("2026-10-22T11:59:30.000Z", NOW)).toBe("à l’instant");
    expect(relativeUpdate("2026-10-22T11:55:00.000Z", NOW)).toBe("il y a 5 min");
    expect(relativeUpdate("2026-10-22T09:00:00.000Z", NOW)).toBe("il y a 3 h");
    expect(relativeUpdate("2026-10-21T08:00:00.000Z", NOW)).toBe("hier");
    expect(relativeUpdate("2026-10-20T11:00:00.000Z", NOW)).toBe("il y a 2 jours");
    expect(relativeUpdate("2026-09-01T12:00:00.000Z", NOW)).toBe("le 1 septembre 2026");
    expect(relativeUpdate("pas une date", NOW)).toBe("à une date inconnue");
  });
  it("phrase de synthèse", () => {
    expect(listSummaryText({ itemCount: 18, updatedAt: "2026-10-20T11:00:00.000Z" }, NOW)).toBe("18 mots-clés · mis à jour il y a 2 jours");
    expect(listSummaryText({ itemCount: 1, updatedAt: "2026-10-22T09:00:00.000Z" }, NOW)).toBe("1 mot-clé · mis à jour il y a 3 h");
    expect(keywordCountLabel(0)).toBe("Aucun mot-clé");
  });
});

describe("éléments d'une liste", () => {
  const items = DEMO_LISTS[0]!.items;

  it("filtre par mot-clé, étiquette ou note", () => {
    expect(filterItems(items, "")).toHaveLength(items.length);
    expect(filterItems(items, "GRATUIT").map((i) => i.keyword)).toEqual(["audit seo gratuit"]);
    expect(filterItems(items, "page pilier").map((i) => i.keyword)).toEqual(["audit seo", "audit seo gratuit"]);
    expect(filterItems(items, "ressource").map((i) => i.keyword)).toEqual(["checklist audit seo"]);
    expect(filterItems(items, "zzz")).toEqual([]);
  });
  it("remplacement et retrait sans modifier l'entrée", () => {
    const updated: KeywordListItemDto = { ...items[0]!, tags: ["nouveau"] };
    const replaced = replaceItem(items, updated);
    expect(replaced[0]!.tags).toEqual(["nouveau"]);
    expect(replaced).toHaveLength(items.length);
    expect(items[0]!.tags).not.toEqual(["nouveau"]);
    expect(withoutItem(items, items[0]!.id)).toHaveLength(items.length - 1);
    expect(withoutItem(items, "inconnu")).toHaveLength(items.length);
  });
  it("date des chiffres figés", () => {
    expect(figuresDateLabel({ dataAt: "2026-10-05T10:00:00.000Z", data: null })).toBe("données du 05/10/2026");
    expect(figuresDateLabel({ dataAt: null, data: null })).toBe("chiffres non disponibles");
  });
  it("colonnes : secondaires masquées sur mobile, mot-clé et actions toujours visibles", () => {
    const visible = LIST_COLUMNS.filter((c) => !c.hideOnMobile).map((c) => c.key);
    expect(visible).toEqual(["keyword", "volume", "difficulty", "actions"]);
    expect(LIST_COLUMNS.find((c) => c.key === "volume")!.numeric).toBe(true);
  });
});

describe("export", () => {
  it("nom de fichier de repli", () => {
    expect(listExportFileName("csv", "Idées de blog", "2026-10-22")).toBe("liste-idees-de-blog-2026-10-22.csv");
    expect(listExportFileName("xlsx", "***", "2026-10-22")).toBe("liste-2026-10-22.xlsx");
  });
  it("requête : source liste et colonnes par défaut", () => {
    const r = listExportRequest("list-1", "xlsx");
    expect(r.format).toBe("xlsx");
    expect(r.source).toEqual({ type: "list", listId: "list-1" });
    expect(r.columns).toContain("keyword");
    expect(r.columns).toHaveLength(7);
  });
});
