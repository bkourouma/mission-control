import { describe, expect, it } from "vitest";
import type { AddReport, ImportReport } from "@/lib/seo/site-keywords";
import {
  addKeywordMessage,
  adoptHeadline,
  attachableHeadline,
  buildGscBody,
  buildImportBody,
  gscHeadline,
  gscToast,
  ignoredLabel,
  importReadLine,
  NO_GSC_DATA_MESSAGE,
  orphansTotalLine,
  preview,
  reportHeadline,
  reportStats,
} from "./keywords-report";

const empty: AddReport = { added: 0, reactivated: 0, alreadyTracked: 0, tooShort: 0, overLimit: [], invalid: [] };

describe("reportStats / reportHeadline", () => {
  it("rapport vide : rien à ajouter", () => {
    expect(reportStats(empty, 500)).toEqual([]);
    expect(reportHeadline(empty, 500)).toBe("Rien à ajouter.");
  });
  it("décrit chaque compteur non nul, accords au pluriel, problèmes signalés", () => {
    const stats = reportStats({ added: 2, reactivated: 1, alreadyTracked: 3, tooShort: 1, overLimit: ["a", "b"], invalid: ["c"] }, 500);
    expect(stats.map((s) => s.key)).toEqual(["added", "reactivated", "alreadyTracked", "overLimit", "invalid", "tooShort"]);
    expect(stats[0].text).toBe("2 ajoutés au suivi");
    expect(stats[2].text).toBe("3 déjà suivis");
    expect(stats[3].text).toContain("2 non ajoutés");
    expect(stats[3].text).toContain("500");
    expect(reportStats({ ...empty, overLimit: ["a"] }, 3)[0].text).toBe("1 non ajouté : au-delà du plafond de 3 mots-clés suivis");
    expect(stats[4].text).toContain("1 refusé :");
    expect(stats.filter((s) => s.warning).map((s) => s.key)).toEqual(["overLimit", "invalid", "tooShort"]);
  });
  it("un seul ajout : singulier", () => {
    expect(reportHeadline({ ...empty, added: 1 }, 500)).toBe("1 ajouté au suivi.");
  });
});

describe("addKeywordMessage", () => {
  it("ajouté, remis en suivi, déjà suivi", () => {
    expect(addKeywordMessage("seo", { ...empty, added: 1 })).toBe("« seo » est ajouté au suivi");
    expect(addKeywordMessage("seo", { ...empty, reactivated: 1 })).toBe("« seo » est remis en suivi");
    expect(addKeywordMessage("seo", { ...empty, alreadyTracked: 1 })).toBe("« seo » est déjà suivi");
    expect(addKeywordMessage("seo", empty)).toBe("« seo » n'a pas été ajouté");
  });
  it("sans notice : message inchangé, même avec cityUnchanged absent ou vide", () => {
    expect(addKeywordMessage("seo", { ...empty, alreadyTracked: 1, cityUnchanged: undefined, notice: undefined })).toBe("« seo » est déjà suivi");
    expect(addKeywordMessage("seo", { ...empty, added: 1, cityUnchanged: [] })).toBe("« seo » est ajouté au suivi");
  });
  it("avec notice : le message la contient, sans répéter « est déjà suivi »", () => {
    const notice = "« seo » est déjà suivi pour la Côte d'Ivoire. Un mot-clé ne peut être suivi que dans un lieu à la fois pour l'instant : changez son lieu dans sa fiche.";
    const report = { ...empty, alreadyTracked: 1, cityUnchanged: ["seo"], notice };
    expect(addKeywordMessage("seo", report)).toBe(notice);
    expect(addKeywordMessage("seo", report).split("est déjà suivi")).toHaveLength(2); // une seule fois : pas de « est déjà suivi » ajouté devant
  });
  it("avec notice et ajout ou remise en suivi : la notice suit la phrase de base", () => {
    const notice = "« seo » est déjà suivi pour la Côte d'Ivoire. Un mot-clé ne peut être suivi que dans un lieu à la fois pour l'instant : changez son lieu dans sa fiche.";
    expect(addKeywordMessage("seo", { ...empty, added: 1, notice })).toBe(`« seo » est ajouté au suivi. ${notice}`);
    expect(addKeywordMessage("seo", { ...empty, reactivated: 1, notice })).toBe(`« seo » est remis en suivi. ${notice}`);
  });
});

describe("preview", () => {
  it("limite la liste et compte le reste", () => {
    expect(preview(["a", "b", "c"], 2)).toEqual({ shown: ["a", "b"], more: 1 });
    expect(preview(["a"], 5)).toEqual({ shown: ["a"], more: 0 });
  });
});

describe("rapport d'import", () => {
  const report: ImportReport = { ...empty, added: 3, ignored: [{ line: 4, reason: "Ligne sans mot-clé exploitable." }], read: 5 };
  it("ligne de lecture et lignes ignorées", () => {
    expect(importReadLine(report)).toBe("5 lignes lues, dont 1 ignorée");
    expect(importReadLine({ ...report, ignored: [], read: 1 })).toBe("1 ligne lue");
    expect(ignoredLabel(report.ignored[0])).toBe("Ligne 4 : Ligne sans mot-clé exploitable.");
  });
});

describe("buildImportBody", () => {
  it("envoie le contenu brut, sans analyse ; nom et étiquettes seulement s'ils existent", () => {
    expect(buildImportBody("a;b\nc", undefined, "")).toEqual({ content: "a;b\nc" });
    expect(buildImportBody("x", "liste.csv", "Blog, guide, blog")).toEqual({ content: "x", filename: "liste.csv", tags: ["blog", "guide"] });
  });
});

describe("buildGscBody", () => {
  it("rien de saisi : corps vide (défauts du serveur)", () => {
    expect(buildGscBody({ days: "", limit: " ", minImpressions: "" }, 500)).toEqual({ ok: true, body: {} });
  });
  it("n'envoie que les valeurs saisies", () => {
    expect(buildGscBody({ days: "30", limit: "", minImpressions: "0", tags: "Gsc" }, 500)).toEqual({ ok: true, body: { days: 30, minImpressions: 0, tags: ["gsc"] } });
  });
  it("refuse hors bornes, décimaux et texte, avec un message en français", () => {
    for (const fields of [
      { days: "0", limit: "", minImpressions: "" },
      { days: "481", limit: "", minImpressions: "" },
      { days: "", limit: "501", minImpressions: "" },
      { days: "", limit: "", minImpressions: "-1" },
      { days: "1.5", limit: "", minImpressions: "" },
      { days: "abc", limit: "", minImpressions: "" },
    ]) {
      const r = buildGscBody(fields, 500);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("nombre entier compris entre");
    }
  });
  it("la borne du nombre de mots-clés suit le plafond reçu du serveur", () => {
    expect(buildGscBody({ days: "", limit: "4", minImpressions: "" }, 3)).toEqual({
      ok: false,
      error: "Le nombre de mots-clés doit être un nombre entier compris entre 1 et 3.",
    });
    expect(buildGscBody({ days: "", limit: "3", minImpressions: "" }, 3)).toEqual({ ok: true, body: { limit: 3 } });
  });
});

describe("import Search Console", () => {
  it("aucune requête candidate : message clair", () => {
    const result = { candidates: 0, selected: 0, report: empty };
    expect(gscHeadline(result, 500)).toBe(NO_GSC_DATA_MESSAGE);
    expect(gscToast(result)).toBe("Aucune requête Search Console à importer");
  });
  it("candidates, retenues, rapport", () => {
    const result = { candidates: 80, selected: 50, report: { ...empty, added: 50 } };
    expect(gscHeadline(result, 500)).toBe("80 requêtes candidates, 50 retenues. 50 ajoutés au suivi.");
    expect(gscToast(result)).toBe("50 mots-clés ajoutés depuis Search Console");
    expect(gscToast({ candidates: 3, selected: 1, report: { ...empty, alreadyTracked: 1 } })).toBe("Aucun mot-clé ajouté depuis Search Console");
  });
});

describe("orphelins", () => {
  it("bandeau, rattachables, rapport", () => {
    expect(attachableHeadline(0)).toBe("Aucun mot-clé hérité ne correspond à ce site.");
    expect(attachableHeadline(1)).toBe("1 mot-clé hérité peut être repris par ce site.");
    expect(attachableHeadline(4)).toBe("4 mots-clés hérités peuvent être repris par ce site.");
    expect(orphansTotalLine(5, 5)).toBe("5 mots-clés hérités ne sont rattachés à aucun site au total.");
    expect(orphansTotalLine(5, 2)).toBe("5 mots-clés hérités ne sont rattachés à aucun site au total (3 appartiennent à un autre site ou à un site supprimé).");
    expect(orphansTotalLine(2, 1)).toBe("2 mots-clés hérités ne sont rattachés à aucun site au total (1 appartient à un autre site ou à un site supprimé).");
    expect(adoptHeadline({ adopted: 0, skipped: 0, overLimit: 0 })).toBe("Rien à rattacher.");
    expect(adoptHeadline({ adopted: 3, skipped: 1, overLimit: 2 })).toBe(
      "3 rattachés à ce site ; 1 ignoré (déjà présents sur ce site) ; 2 laissés de côté : au-delà du plafond de mots-clés suivis.",
    );
    expect(adoptHeadline({ adopted: 3, skipped: 1, overLimit: 2 }, 500)).toContain("au-delà du plafond de 500 mots-clés suivis.");
    expect(adoptHeadline({ adopted: 0, skipped: 0, overLimit: 2 }, 3)).toBe("2 laissés de côté : au-delà du plafond de 3 mots-clés suivis.");
  });
});
