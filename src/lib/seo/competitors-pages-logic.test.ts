import { describe, expect, it } from "vitest";
import {
  baselineOf,
  checkResultMessage,
  cooldownRemainingMs,
  diffSitemap,
  displayTitle,
  isDueForWeeklyCheck,
  isNewPage,
  isReferenceOnly,
  isSitemapStatus,
  NOT_FOUND_MESSAGE,
  normalizeCompetitorUrl,
  statusMessage,
  titleFromUrl,
  windowStart,
} from "./competitors-pages-logic";

const NOW = new Date("2026-12-05T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe("diffSitemap", () => {
  it("sépare les pages nouvelles et les pages toujours présentes", () => {
    const d = diffSitemap({ known: new Set(["https://a.com/1", "https://a.com/2"]), current: ["https://a.com/2", "https://a.com/3", "https://a.com/1"], isBaseline: false });
    expect(d.stillPresent).toEqual(["https://a.com/2", "https://a.com/1"]);
    expect(d.added).toEqual(["https://a.com/3"]);
    expect(d.newPages).toEqual(["https://a.com/3"]);
  });
  it("première lecture : tout est enregistré, rien n'est une nouveauté", () => {
    const d = diffSitemap({ known: new Set(), current: ["https://a.com/1", "https://a.com/2"], isBaseline: true });
    expect(d.added).toHaveLength(2);
    expect(d.newPages).toEqual([]);
  });
  it("ignore les doublons de la lecture courante", () => {
    const d = diffSitemap({ known: new Set(), current: ["https://a.com/1", "https://a.com/1"], isBaseline: false });
    expect(d.added).toEqual(["https://a.com/1"]);
  });
  it("une page disparue du sitemap n'apparaît nulle part", () => {
    const d = diffSitemap({ known: new Set(["https://a.com/old"]), current: [], isBaseline: false });
    expect(d).toEqual({ added: [], stillPresent: [], newPages: [] });
  });
});

describe("isNewPage (fenêtre de 30 jours et lecture de référence)", () => {
  const baseline = daysAgo(60);
  it("nouvelle : après la référence et dans les 30 jours", () => {
    expect(isNewPage(daysAgo(10), baseline, NOW)).toBe(true);
    expect(isNewPage(daysAgo(30), baseline, NOW)).toBe(true); // borne incluse
  });
  it("trop ancienne : hors des 30 jours", () => {
    expect(isNewPage(daysAgo(31), baseline, NOW)).toBe(false);
  });
  it("une page de la lecture de référence n'est jamais nouvelle, même récente", () => {
    const recentBaseline = daysAgo(5);
    expect(isNewPage(recentBaseline, recentBaseline, NOW)).toBe(false);
    expect(isNewPage(new Date(recentBaseline.getTime() + 1), recentBaseline, NOW)).toBe(true);
  });
  it("sans référence connue, rien n'est nouveau", () => {
    expect(isNewPage(daysAgo(1), null, NOW)).toBe(false);
  });
  it("fenêtre personnalisable", () => {
    expect(isNewPage(daysAgo(10), baseline, NOW, 7)).toBe(false);
    expect(windowStart(NOW, 30).toISOString()).toBe("2026-11-05T12:00:00.000Z");
  });
});

describe("baselineOf / isReferenceOnly", () => {
  it("prend le plus petit horodatage", () => {
    expect(baselineOf([daysAgo(3), daysAgo(9), daysAgo(1)])?.getTime()).toBe(daysAgo(9).getTime());
    expect(baselineOf([])).toBeNull();
  });
  it("référence seule tant que le dernier contrôle est la référence", () => {
    expect(isReferenceOnly(daysAgo(2), daysAgo(2))).toBe(true);
    expect(isReferenceOnly(daysAgo(2), daysAgo(1))).toBe(false);
    expect(isReferenceOnly(null, daysAgo(1))).toBe(false);
  });
});

describe("titleFromUrl", () => {
  it("déduit le titre du dernier segment", () => {
    expect(titleFromUrl("https://a.com/blog/mon-super_article.html")).toBe("Mon super article");
    expect(titleFromUrl("https://a.com/blog/guide-seo/")).toBe("Guide seo");
    expect(titleFromUrl("https://a.com/%C3%A9t%C3%A9-2026")).toBe("Été 2026");
    expect(titleFromUrl("https://a.com/a.php?x=1")).toBe("A");
  });
  it("racine : page d'accueil", () => {
    expect(titleFromUrl("https://a.com/")).toBe("Page d'accueil");
    expect(titleFromUrl("https://a.com")).toBe("Page d'accueil");
    expect(titleFromUrl("https://a.com/index.html")).toBe("Index");
  });
  it("pourcentage mal formé et adresse illisible ne lèvent pas", () => {
    expect(titleFromUrl("https://a.com/50%-off")).toBe("50% off");
    expect(titleFromUrl("pas une adresse")).toBe("pas une adresse");
  });
  it("displayTitle préfère le titre lu", () => {
    expect(displayTitle("https://a.com/x", " Vrai titre ")).toBe("Vrai titre");
    expect(displayTitle("https://a.com/x-y", null)).toBe("X y");
    expect(displayTitle("https://a.com/x-y", "  ")).toBe("X y");
  });
});

describe("normalizeCompetitorUrl", () => {
  it("minuscule l'hôte, retire le fragment, garde les paramètres", () => {
    expect(normalizeCompetitorUrl("https://WWW.Rival.com/Page?a=1#haut", "rival.com")).toBe("https://www.rival.com/Page?a=1");
  });
  it("accepte l'hôte nu et sa variante www, refuse le reste", () => {
    expect(normalizeCompetitorUrl("http://rival.com/x", "rival.com")).toBe("http://rival.com/x");
    expect(normalizeCompetitorUrl("https://blog.rival.com/x", "rival.com")).toBeNull();
    expect(normalizeCompetitorUrl("https://autre.com/x", "rival.com")).toBeNull();
    expect(normalizeCompetitorUrl("https://rival.com.evil.com/x", "rival.com")).toBeNull();
  });
  it("refuse les protocoles autres que http(s), les identifiants et les adresses illisibles", () => {
    expect(normalizeCompetitorUrl("ftp://rival.com/x", "rival.com")).toBeNull();
    expect(normalizeCompetitorUrl("javascript:alert(1)", "rival.com")).toBeNull();
    expect(normalizeCompetitorUrl("https://u:p@rival.com/x", "rival.com")).toBeNull();
    expect(normalizeCompetitorUrl("", "rival.com")).toBeNull();
  });
  it("résout une adresse relative par rapport à la base", () => {
    expect(normalizeCompetitorUrl("/a/b", "rival.com", "https://rival.com/sitemap.xml")).toBe("https://rival.com/a/b");
  });
  it("refuse une adresse de plus de 2000 caractères", () => {
    expect(normalizeCompetitorUrl(`https://rival.com/${"a".repeat(2001)}`, "rival.com")).toBeNull();
  });
});

describe("libellés de statut", () => {
  it("jamais contrôlé", () => {
    expect(statusMessage(null)).toBe("Pas encore vérifié");
  });
  it("introuvable", () => {
    expect(statusMessage("not_found")).toBe(NOT_FOUND_MESSAGE);
    expect(NOT_FOUND_MESSAGE).toBe("Aucun sitemap trouvé : ni dans robots.txt, ni à /sitemap.xml. La veille ne peut pas fonctionner pour ce concurrent.");
  });
  it("erreur, avec et sans motif", () => {
    expect(statusMessage("error", "délai dépassé")).toBe("Le sitemap n'a pas pu être lu (délai dépassé) : nouvel essai au prochain contrôle.");
    expect(statusMessage("error")).toBe("Le sitemap n'a pas pu être lu : nouvel essai au prochain contrôle.");
    expect(statusMessage("error", "motif. ")).toContain("(motif)");
  });
  it("reconnaît les valeurs fermées du contrat", () => {
    expect(isSitemapStatus("ok")).toBe(true);
    expect(isSitemapStatus("blocked")).toBe(false);
    expect(isSitemapStatus(null)).toBe(false);
  });
  it("résumé d'un contrôle", () => {
    const base = { domain: "rival.com", status: "ok" as const, reason: null, urlsRead: 12, newPages: 0, baseline: true };
    expect(checkResultMessage(base)).toContain("état de référence enregistré (12 pages lues)");
    expect(checkResultMessage({ ...base, baseline: false })).toContain("aucune nouvelle page");
    expect(checkResultMessage({ ...base, baseline: false, newPages: 1, urlsRead: 1 })).toBe("rival.com : 1 nouvelle page détectée (1 page lue).");
    expect(checkResultMessage({ ...base, baseline: false, newPages: 3 })).toContain("3 nouvelles pages détectées");
    expect(checkResultMessage({ ...base, status: "not_found" })).toContain("Aucun sitemap trouvé");
  });
});

describe("cadence", () => {
  it("anti-abus : 10 minutes entre deux contrôles d'un même concurrent", () => {
    expect(cooldownRemainingMs(null, NOW)).toBe(0);
    expect(cooldownRemainingMs(new Date(NOW.getTime() - 4 * 60_000), NOW)).toBe(6 * 60_000);
    expect(cooldownRemainingMs(new Date(NOW.getTime() - 10 * 60_000), NOW)).toBe(0);
    expect(cooldownRemainingMs(new Date(NOW.getTime() + 60_000), NOW)).toBe(0);
  });
  it("contrôle hebdomadaire : jamais contrôlé ou plus de 7 jours", () => {
    expect(isDueForWeeklyCheck(null, NOW)).toBe(true);
    expect(isDueForWeeklyCheck(daysAgo(7), NOW)).toBe(false);
    expect(isDueForWeeklyCheck(new Date(daysAgo(7).getTime() - 1), NOW)).toBe(true);
    expect(isDueForWeeklyCheck(daysAgo(2), NOW)).toBe(false);
  });
});
