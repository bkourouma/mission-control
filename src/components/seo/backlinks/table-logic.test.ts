import { describe, expect, it, vi } from "vitest";
import { DataForSeoNotConfiguredError, translateApiError } from "@/lib/dataforseo/errors";
import { REFUSED_TEXT, SESSION_TEXT } from "./hidden-message";
import { linkGapErrorMessage } from "./link-gap-logic";
import type { SurveyQuote } from "@/lib/seo/backlinks/types";
import { SUBSCRIPTION_MISSING_MESSAGE } from "@/lib/seo/backlinks/types";
import {
  BacklinksApiError,
  DIFF_TABS,
  anchorText,
  apiErrorMessage,
  barWidth,
  comparisonUrl,
  countryName,
  diffCount,
  nextSpamAvailable,
  spamAvailableOf,
  diffUrl,
  domainsUrl,
  exportUrl,
  formatAuthority,
  formatGap,
  formatIsoDay,
  launchOffer,
  linkTypeLabel,
  linksUrl,
  nextSort,
  pageCount,
  rangeLabel,
  refreshCostUsd,
  truncateUrl,
} from "./table-logic";

const quote = (over: Partial<SurveyQuote> = {}): SurveyQuote => ({
  lines: [
    { id: "a.com", label: "Résumé de a.com", rows: 0, estimateUsd: 0.02, cached: false, cachedAt: null },
    { id: "b.com", label: "Résumé de b.com", rows: 0, estimateUsd: 0.02, cached: true, cachedAt: "2026-10-01T00:00:00.000Z" },
  ],
  payableUsd: 0.02,
  remainingUsd: 40,
  exceedsCap: false,
  allCached: false,
  ...over,
});

describe("adresses d'API", () => {
  it("domaines : paramètres complets, recherche rognée", () => {
    const url = domainsUrl({ siteId: "s 1", snapshotId: "r1", q: "  foo ", sort: "rang", order: "desc", page: 2, pageSize: 25 });
    expect(url).toBe("/api/seo/s%201/backlinks/domaines?releve=r1&q=foo&tri=rang&ordre=desc&page=2&taille=25");
  });
  it("domaines : recherche vide omise, taille par défaut", () => {
    expect(domainsUrl({ siteId: "s", snapshotId: "r", q: " ", sort: "domaine", order: "asc", page: 1 })).toBe(
      "/api/seo/s/backlinks/domaines?releve=r&tri=domaine&ordre=asc&page=1&taille=25",
    );
  });
  it("liens : filtre dofollow", () => {
    expect(linksUrl({ siteId: "s", snapshotId: "r", q: "a&b", dofollow: "oui", sort: "source", order: "asc", page: 3 })).toBe(
      "/api/seo/s/backlinks/liens?releve=r&q=a%26b&dofollow=oui&tri=source&ordre=asc&page=3&taille=25",
    );
  });
  it("filtre « à surveiller » et tri par score", () => {
    expect(domainsUrl({ siteId: "s", snapshotId: "r", q: "", sort: "spam", order: "desc", page: 1, watch: true })).toBe(
      "/api/seo/s/backlinks/domaines?releve=r&tri=spam&ordre=desc&surveiller=oui&page=1&taille=25",
    );
    expect(linksUrl({ siteId: "s", snapshotId: "r", q: "", dofollow: "tous", sort: "spam", order: "desc", page: 1, watch: false })).toBe(
      "/api/seo/s/backlinks/liens?releve=r&dofollow=tous&tri=spam&ordre=desc&page=1&taille=25",
    );
  });
  it("écarts, comparaison, export", () => {
    expect(diffUrl({ siteId: "s", genre: "domaines", direction: "perdus", page: 1 })).toBe("/api/seo/s/backlinks/ecarts?genre=domaines&sens=perdus&page=1&taille=25");
    expect(comparisonUrl("s")).toBe("/api/seo/s/backlinks/concurrents");
    expect(exportUrl("s", "nouveaux-perdus")).toBe("/api/seo/s/backlinks/export?type=nouveaux-perdus");
  });
});

describe("pagination et tri", () => {
  it("nombre de pages", () => {
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(25, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
    expect(pageCount(130, 25)).toBe(6);
  });
  it("libellé de plage", () => {
    expect(rangeLabel(130, 2, 25, 25)).toBe("26–50 sur 130");
    expect(rangeLabel(30, 2, 25, 5)).toBe("26–30 sur 30");
    expect(rangeLabel(0, 1, 25, 0)).toBe("");
  });
  it("sens du tri au clic", () => {
    const textual = ["domaine"] as const;
    expect(nextSort({ sort: "rang", order: "desc" }, "domaine", textual)).toEqual({ sort: "domaine", order: "asc" });
    expect(nextSort({ sort: "domaine", order: "asc" }, "rang", textual)).toEqual({ sort: "rang", order: "desc" });
    expect(nextSort({ sort: "rang", order: "desc" }, "rang", textual)).toEqual({ sort: "rang", order: "asc" });
  });
});

describe("mise en forme", () => {
  it("autorité à partir du rang brut", () => {
    expect(formatAuthority(423)).toBe("42");
    expect(formatAuthority(1000)).toBe("100");
    expect(formatAuthority(null)).toBe("—");
  });
  it("dates", () => {
    expect(formatIsoDay("2026-10-12T08:00:00.000Z")).toMatch(/12 oct\.? 2026/);
    expect(formatIsoDay(null)).toBe("—");
    expect(formatIsoDay("n'importe quoi")).toBe("—");
  });
  it("tronque les adresses", () => {
    expect(truncateUrl("https://www.exemple.com/")).toBe("exemple.com");
    expect(truncateUrl("https://exemple.com/" + "a".repeat(100), 20)).toHaveLength(20);
    expect(truncateUrl("https://exemple.com/" + "a".repeat(100), 20).endsWith("…")).toBe(true);
    expect(truncateUrl(null)).toBe("—");
  });
  it("texte d'ancre : jamais interprété, « (aucune) » si vide", () => {
    expect(anchorText(null)).toBe("(aucune)");
    expect(anchorText("   ")).toBe("(aucune)");
    expect(anchorText("<b>x</b>\n y")).toBe("<b>x</b> y");
    expect(anchorText("a".repeat(200), 10)).toHaveLength(10);
  });
  it("pays, types de lien, barres, écart", () => {
    expect(countryName("ci")).toMatch(/Côte d.Ivoire/);
    expect(countryName("")).toBe("—");
    expect(linkTypeLabel("image")).toBe("Image");
    expect(linkTypeLabel("zzz")).toBe("zzz");
    expect(barWidth(150)).toBe(100);
    expect(barWidth(-3)).toBe(0);
    expect(barWidth(null)).toBe(0);
    expect(formatGap(12)).toBe("+12");
    expect(formatGap(-5)).toBe("−5");
    expect(formatGap(0)).toBe("0");
    expect(formatGap(null)).toBe("—");
  });
});

describe("écarts", () => {
  it("compteurs lus par onglet", () => {
    const diff = { newLinks: 4, lostLinks: 3, newDomains: 2, lostDomains: 1, approximate: false, previousDate: "2026-09-01T00:00:00.000Z" };
    expect(DIFF_TABS.map((t) => diffCount(diff, t))).toEqual([4, 3, 2, 1]);
  });
});

describe("messages d'erreur", () => {
  it("souscription absente", () => {
    expect(apiErrorMessage(new BacklinksApiError(403, "x", "subscription_missing"))).toBe(SUBSCRIPTION_MISSING_MESSAGE);
  });
  it("devis changé", () => {
    expect(apiErrorMessage(new BacklinksApiError(409, "x", "cost_changed"))).toMatch(/prix a changé/);
  });
  it("message du serveur conservé, sinon phrase par statut", () => {
    expect(apiErrorMessage(new BacklinksApiError(402, "Plafond atteint.", "cap_reached"))).toBe("Plafond atteint.");
    expect(apiErrorMessage(new BacklinksApiError(402, "Erreur 402"))).toMatch(/plafond/i);
    expect(apiErrorMessage(new BacklinksApiError(503, "Ajoutez DATAFORSEO_LOGIN au fichier .env.", "not_configured"))).toMatch(/DataForSEO n.est pas connecté/);
    expect(apiErrorMessage(new BacklinksApiError(503, "Erreur 503"))).toMatch(/momentanément indisponible/);
    expect(apiErrorMessage(new BacklinksApiError(401, "Erreur 401"))).toBe(SESSION_TEXT);
    expect(apiErrorMessage(new BacklinksApiError(403, "Erreur 403"))).toBe(SESSION_TEXT);
    expect(apiErrorMessage(new BacklinksApiError(403, "Origine non autorisée."))).toBe("Origine non autorisée.");
    expect(apiErrorMessage(new BacklinksApiError(429, "Erreur 429"))).toMatch(/quota/);
    expect(apiErrorMessage(new BacklinksApiError(502, "Erreur 502"))).toMatch(/serveur/);
  });
  it("identifiants refusés (502, code « auth ») : texte « refusé », jamais « Réessayez » ni « pas connecté »", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const message = translateApiError(401).message;
    expect(apiErrorMessage(new BacklinksApiError(502, message, "auth"))).toBe(REFUSED_TEXT);
    expect(apiErrorMessage(new BacklinksApiError(502, message))).toBe(REFUSED_TEXT);
    expect(linkGapErrorMessage(new BacklinksApiError(502, message, "auth"))).toBe(REFUSED_TEXT);
    expect(warn).toHaveBeenCalledWith("[seo/backlinks]", message);
    expect(apiErrorMessage(new BacklinksApiError(503, new DataForSeoNotConfiguredError().message, "not_configured"))).toMatch(/n'est pas connecté/);
    expect(apiErrorMessage(new BacklinksApiError(502, translateApiError(402).message, "balance"))).toMatch(/solde/);
    expect(apiErrorMessage(new BacklinksApiError(502, translateApiError(500).message, "unavailable"))).toMatch(/momentanément indisponible/);
    expect(apiErrorMessage(new BacklinksApiError(502, "TypeError: x is not a function", "unknown"))).toBe("Une erreur est survenue côté serveur. Réessayez dans un instant.");
    warn.mockRestore();
  });
  it("erreur réseau", () => {
    expect(apiErrorMessage(new TypeError("Failed to fetch"))).toMatch(/connexion/);
  });
});

describe("devis de la comparaison", () => {
  it("coût plein = somme des estimations", () => {
    expect(refreshCostUsd(quote())).toBeCloseTo(0.04, 6);
  });
  it("needs_call : payable, grisé si plafond dépassé", () => {
    expect(launchOffer("needs_call", quote())).toEqual({ kind: "compare", costUsd: 0.02, actualiser: false, enabled: true });
    expect(launchOffer("needs_call", quote({ exceedsCap: true })).enabled).toBe(false);
  });
  it("ready : actualisation au coût plein", () => {
    const o = launchOffer("ready", quote({ payableUsd: 0 }));
    expect(o.kind).toBe("refresh");
    expect(o.actualiser).toBe(true);
    expect(o.costUsd).toBeCloseTo(0.04, 6);
    expect(launchOffer("ready", quote({ remainingUsd: 0.01 })).enabled).toBe(false);
  });
  it("plafond atteint ou identifiants absents : rien à proposer", () => {
    expect(launchOffer("cap_reached", quote()).kind).toBeNull();
    expect(launchOffer("not_configured", quote()).kind).toBeNull();
  });
});

describe("spamAvailableOf", () => {
  it("masque seulement quand la réponse dit explicitement qu'il n'y a aucun score", () => {
    expect(spamAvailableOf({ spamAvailable: false })).toBe(false);
    expect(spamAvailableOf({ spamAvailable: true })).toBe(true);
    expect(spamAvailableOf({})).toBe(true);
    expect(spamAvailableOf(null)).toBe(true);
  });
});

describe("nextSpamAvailable", () => {
  it("premier chargement : inconnu, donc faux", () => {
    expect(nextSpamAvailable(false, null)).toBe(false);
  });
  it("rechargement : garde la dernière valeur connue", () => {
    expect(nextSpamAvailable(true, null)).toBe(true);
    expect(nextSpamAvailable(false, undefined)).toBe(false);
  });
  it("réponse reçue : suit la réponse, champ absent = disponible", () => {
    expect(nextSpamAvailable(true, { spamAvailable: false })).toBe(false);
    expect(nextSpamAvailable(false, { spamAvailable: true })).toBe(true);
    expect(nextSpamAvailable(false, {})).toBe(true);
  });
});
