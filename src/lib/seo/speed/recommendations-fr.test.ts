import { describe, expect, it } from "vitest";
import { localizeAudit, RECOMMENDATION_IDS, RECOMMENDATIONS_FR } from "./recommendations-fr";

const OBLIGATOIRES = [
  "render-blocking-resources", "unused-javascript", "unused-css-rules", "uses-optimized-images", "modern-image-formats",
  "offscreen-images", "uses-text-compression", "uses-long-cache-ttl", "server-response-time", "redirects",
  "uses-rel-preconnect", "font-display", "largest-contentful-paint-element", "layout-shift-elements", "total-byte-weight",
  "dom-size", "bootup-time", "mainthread-work-breakdown", "third-party-summary", "unminified-css",
  "unminified-javascript", "efficient-animated-content", "duplicated-javascript", "legacy-javascript", "prioritize-lcp-image",
];

describe("recommandations Lighthouse en français", () => {
  it("compte au moins 30 entrées et contient les 25 identifiants obligatoires", () => {
    expect(RECOMMENDATION_IDS.length).toBeGreaterThanOrEqual(30);
    for (const id of OBLIGATOIRES) expect(RECOMMENDATION_IDS).toContain(id);
  });

  it("donne un titre et une description non vides à chaque entrée", () => {
    for (const id of RECOMMENDATION_IDS) {
      expect(RECOMMENDATIONS_FR[id].title.trim(), id).not.toBe("");
      expect(RECOMMENDATIONS_FR[id].description.trim(), id).not.toBe("");
    }
  });

  it("vouvoie : aucun tutoiement évident", () => {
    const tutoiement = /(?<![\p{L}'-])(tu|ton|ta|tes|toi|te)(?![\p{L}-])/iu;
    for (const id of RECOMMENDATION_IDS) {
      const { title, description } = RECOMMENDATIONS_FR[id];
      expect(`${title} ${description}`, id).not.toMatch(tutoiement);
    }
  });

  it("n'a pas deux entrées identiques", () => {
    const titres = RECOMMENDATION_IDS.map((id) => RECOMMENDATIONS_FR[id].title);
    const descriptions = RECOMMENDATION_IDS.map((id) => RECOMMENDATIONS_FR[id].description);
    expect(new Set(titres).size).toBe(titres.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  it("traduit un identifiant connu et ignore le titre anglais fourni", () => {
    const r = localizeAudit("redirects", "Avoid multiple page redirects");
    expect(r).toEqual({ ...RECOMMENDATIONS_FR.redirects, translated: true });
    expect(r.title).not.toContain("Avoid");
  });

  it("conserve et signale le titre anglais d'un identifiant inconnu", () => {
    const r = localizeAudit("audit-inconnu", "Some Google title");
    expect(r.title).toBe("Some Google title (titre de Google, non traduit)");
    expect(r.description).toMatch(/PageSpeed Insights/);
    expect(r.translated).toBe(false);
  });

  it("utilise l'identifiant si le titre anglais est nul ou vide", () => {
    expect(localizeAudit("audit-inconnu", null).title).toBe("audit-inconnu (titre de Google, non traduit)");
    expect(localizeAudit("audit-inconnu", "  ").title).toBe("audit-inconnu (titre de Google, non traduit)");
  });

  it("ne confond pas un identifiant hérité d'Object avec une entrée connue", () => {
    expect(localizeAudit("constructor", "X").translated).toBe(false);
  });
});
