import { describe, expect, it, vi } from "vitest";
import { FIXTURE_HISTORY } from "./fixtures-comparison";
import {
  SAME_AUDIT_NOTICE,
  buildComparedListUrl,
  checkLabelOf,
  checkTotals,
  comparedListKey,
  comparisonHref,
  fixedCountText,
  loadComparedUrls,
  newCountText,
  pagesAddedText,
  pagesRemovedText,
  parseCompareSearch,
  parseComparedUrls,
  resolveSelection,
  selectFromHistory,
  toCheckRows,
  triggerLabel, comparisonSummary } from "./comparison-logic";

const H = FIXTURE_HISTORY; // H[0] le plus récent ... H[9] le plus ancien (purgé)

describe("parseCompareSearch", () => {
  it("lit vers et depuis, première valeur d'un tableau, rejette le mal formé", () => {
    expect(parseCompareSearch({ vers: "a1", depuis: ["b2", "c3"] })).toEqual({ vers: "a1", depuis: "b2" });
    expect(parseCompareSearch({ vers: "a b", depuis: "<x>" })).toEqual({ vers: null, depuis: null });
    expect(parseCompareSearch({})).toEqual({ vers: null, depuis: null });
    expect(parseCompareSearch({ vers: "x".repeat(65) }).vers).toBeNull();
  });
});

describe("resolveSelection", () => {
  it("par défaut : les deux derniers audits non purgés", () => {
    expect(resolveSelection(H, null, null)).toEqual({ selection: { fromId: H[1].id, toId: H[0].id }, notice: null });
  });
  it("ignore les audits purgés par défaut", () => {
    const purge = H.map((a, i) => (i < 2 ? { ...a, detailsPurged: true } : a));
    expect(resolveSelection(purge, null, null).selection).toEqual({ fromId: H[3].id, toId: H[2].id });
  });
  it("moins de deux audits utilisables : null", () => {
    expect(resolveSelection(H.slice(0, 1), null, null).selection).toBeNull();
    expect(resolveSelection([], null, null).selection).toBeNull();
    const purge = H.map((a, i) => ({ ...a, detailsPurged: i > 0 }));
    expect(resolveSelection(purge, null, null).selection).toBeNull();
  });
  it("vers et depuis explicites sont respectés", () => {
    expect(resolveSelection(H, H[0].id, H[4].id).selection).toEqual({ fromId: H[4].id, toId: H[0].id });
  });
  it("l'ordre ancien/récent est corrigé", () => {
    expect(resolveSelection(H, H[4].id, H[0].id).selection).toEqual({ fromId: H[4].id, toId: H[0].id });
  });
  it("identifiants hors historique : ordre reçu conservé", () => {
    expect(resolveSelection(H, "z-recent", "z-ancien").selection).toEqual({ fromId: "z-ancien", toId: "z-recent" });
  });
  it("le même audit deux fois est refusé : sélection par défaut et avis", () => {
    const r = resolveSelection(H, H[3].id, H[3].id);
    expect(r.selection).toEqual({ fromId: H[1].id, toId: H[0].id });
    expect(r.notice).toBe(SAME_AUDIT_NOTICE);
  });
  it("vers seul : le précédent non purgé est déduit", () => {
    expect(resolveSelection(H, H[3].id, null).selection).toEqual({ fromId: H[4].id, toId: H[3].id });
  });
  it("vers seul sur le plus ancien utilisable : pas de précédent", () => {
    expect(resolveSelection(H, H[8].id, null).selection).toBeNull();
  });
  it("depuis seul : l'audit suivant est déduit", () => {
    expect(resolveSelection(H, null, H[3].id).selection).toEqual({ fromId: H[3].id, toId: H[2].id });
    expect(resolveSelection(H, null, H[0].id).selection).toBeNull();
  });
});

describe("selectFromHistory et adresse", () => {
  const cur = { fromId: H[3].id, toId: H[1].id };
  it("plus récent que le départ : devient l'audit comparé", () => {
    expect(selectFromHistory(H, H[0].id, cur)).toEqual({ fromId: H[3].id, toId: H[0].id });
    expect(selectFromHistory(H, H[2].id, cur)).toEqual({ fromId: H[3].id, toId: H[2].id });
  });
  it("plus ancien que le départ : devient l'audit de départ", () => {
    expect(selectFromHistory(H, H[5].id, cur)).toEqual({ fromId: H[5].id, toId: H[1].id });
  });
  it("déjà sélectionné ou inconnu : inchangé", () => {
    expect(selectFromHistory(H, H[1].id, cur)).toBe(cur);
    expect(selectFromHistory(H, "inconnu", cur)).toBe(cur);
  });
  it("adresse de l'écran", () => {
    expect(comparisonHref("s 1", { fromId: "a", toId: "b" })).toBe("/seo/s%201/audit/comparaison?vers=b&depuis=a");
  });
});

describe("libellés et lignes", () => {
  it("libellé du catalogue, contrôle personnalisé, inconnu", () => {
    expect(checkLabelOf("title-missing")).toBeTruthy();
    expect(checkLabelOf("custom:x1", { "custom:x1": " Mon contrôle " })).toBe("Mon contrôle");
    expect(checkLabelOf("custom:x2")).toBe("Contrôle personnalisé");
    expect(checkLabelOf("inconnu-xyz")).toBe("inconnu-xyz");
  });
  it("lignes triées, portée et totaux", () => {
    const rows = toCheckRows(
      [
        { checkId: "h1-missing", severity: "WARNING", newCount: 0, fixedCount: 7, unchangedCount: 1 },
        { checkId: "title-missing", severity: "WARNING", newCount: 5, fixedCount: 0, unchangedCount: 2 },
        { checkId: "custom:c", severity: "NOTICE", newCount: 5, fixedCount: 0, unchangedCount: 0 },
        { checkId: "site-no-organization-schema", severity: "NOTICE", newCount: 1, fixedCount: 0, unchangedCount: 0 },
      ],
      { "custom:c": "Sans prix" },
    );
    // Nouveaux décroissants ; à égalité, le niveau (Avertissement avant Remarque).
    expect(rows.map((r) => r.checkId)).toEqual(["title-missing", "custom:c", "site-no-organization-schema", "h1-missing"]);
    expect(rows[1]).toMatchObject({ label: "Sans prix", isCustom: true, scope: "page" });
    expect(rows[2].scope).toBe("site");
    expect(checkTotals(rows)).toEqual({ newCount: 11, fixedCount: 7, unchangedCount: 3 });
  });
  it("accords au singulier et au pluriel", () => {
    expect(newCountText(1)).toBe("1 nouveau");
    expect(newCountText(3)).toBe("3 nouveaux");
    expect(fixedCountText(0)).toBe("0 corrigé");
    expect(fixedCountText(2)).toBe("2 corrigés");
    expect(pagesAddedText(1)).toBe("1 page ajoutée");
    expect(pagesAddedText(14)).toBe("14 pages ajoutées");
    expect(pagesRemovedText(2)).toBe("2 pages disparues");
    expect(triggerLabel("SCHEDULED")).toBe("Planifié");
    expect(triggerLabel("MANUAL")).toBe("Manuel");
    expect(triggerLabel(null)).toBe("—");
  });
});

describe("adresses des listes à la demande", () => {
  it("problèmes d'un contrôle", () => {
    const u = buildComparedListUrl({ source: "issues", siteId: "s1", fromId: "a", toId: "b", checkId: "custom:x y", type: "nouveaux" }, 2);
    expect(u).toBe("/api/seo/s1/audit/compare/problemes?controle=custom%3Ax+y&type=nouveaux&vers=b&depuis=a&page=2&taille=50");
  });
  it("pages ajoutées, page ramenée à 1 au minimum", () => {
    const u = buildComparedListUrl({ source: "pages", siteId: "s1", fromId: "a", toId: "b", type: "ajoutees" }, 0);
    expect(u).toBe("/api/seo/s1/audit/compare/pages?type=ajoutees&vers=b&depuis=a&page=1&taille=50");
  });
  it("clé distincte selon la liste", () => {
    const a = comparedListKey({ source: "pages", siteId: "s", fromId: "a", toId: "b", type: "ajoutees" });
    const b = comparedListKey({ source: "pages", siteId: "s", fromId: "a", toId: "b", type: "disparues" });
    expect(a).not.toBe(b);
  });
});

describe("lecture et chargement", () => {
  const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it("lecture tolérante", () => {
    expect(parseComparedUrls({ total: 3, page: 2, pageSize: 50, urls: ["https://a.test/", 5, "https://b.test/"] })).toEqual({
      total: 3,
      page: 2,
      pageSize: 50,
      urls: ["https://a.test/", "https://b.test/"],
    });
    expect(parseComparedUrls(null)).toEqual({ total: 0, page: 1, pageSize: 50, urls: [] });
  });
  it("succès", async () => {
    const f = vi.fn().mockResolvedValue(res(200, { total: 1, page: 1, pageSize: 50, urls: ["https://a.test/"] }));
    const o = await loadComparedUrls(f, "/x");
    expect(o).toMatchObject({ kind: "ok", data: { total: 1 } });
    expect(f).toHaveBeenCalledWith("/x", { signal: undefined });
  });
  it("409 : message du serveur tel quel", async () => {
    const o = await loadComparedUrls(vi.fn().mockResolvedValue(res(409, { error: "Le détail est purgé." })), "/x");
    expect(o).toEqual({ kind: "purged", message: "Le détail est purgé." });
  });
  it("autre erreur : message du serveur ou texte par défaut", async () => {
    expect(await loadComparedUrls(vi.fn().mockResolvedValue(res(404, { error: "Audit introuvable." })), "/x")).toEqual({ kind: "error", message: "Audit introuvable." });
    expect((await loadComparedUrls(vi.fn().mockResolvedValue(res(500, null)), "/x")).kind).toBe("error");
    expect((await loadComparedUrls(vi.fn().mockRejectedValue(new Error("réseau")), "/x")).kind).toBe("error");
  });
  it("annulation", async () => {
    const c = new AbortController();
    const f = vi.fn().mockImplementation(async () => {
      c.abort();
      return res(200, {});
    });
    expect(await loadComparedUrls(f, "/x", c.signal)).toEqual({ kind: "aborted" });
  });
});

describe("comparisonSummary", () => {
  const norm = (l: string[]) => l.join(" ").replace(/\s/g, " ");
  it("écrit le sens des écarts en toutes lettres", () => {
    expect(norm(comparisonSummary(-5.7, { ERROR: 6, WARNING: -5, NOTICE: 0 }))).toBe("Le score de santé a baissé de 5,7 points. 6 erreurs de plus, 5 avertissements de moins.");
    expect(norm(comparisonSummary(1, { ERROR: 0, WARNING: 0, NOTICE: -1 }))).toBe("Le score de santé a monté de 1 point. 1 remarque de moins.");
  });
  it("aucun écart et score indisponible", () => {
    expect(norm(comparisonSummary(0, { ERROR: 0, WARNING: 0, NOTICE: 0 }))).toBe("Le score de santé n'a pas changé. Autant d'erreurs, d'avertissements et de remarques qu'avant.");
    expect(comparisonSummary(null, { ERROR: 0, WARNING: 0, NOTICE: 0 })).toHaveLength(1);
  });
});
