import { describe, expect, it } from "vitest";
import { AUDIT_REPORT_IDS, AUDIT_SEVERITIES } from "./types";
import { AUDIT_CHECKS, AUDIT_REPORTS, checksByReport, defaultSeverityOf, getCheck, isInformational, reportableChecks } from "./checks-catalog";

/** Identifiants figés : stockés en base, ils ne doivent jamais être renommés. Ajouter est permis ; retirer ou renommer non. */
const FROZEN_IDS: string[] = [
  "anchor-empty",
  "anchor-generic",
  "canonical-http",
  "canonical-missing",
  "canonical-other",
  "canonical-to-error",
  "canonical-to-noindex",
  "canonical-to-redirect",
  "cert-expired",
  "cert-expiring-soon",
  "cert-hostname-mismatch",
  "content-duplicate",
  "content-thin",
  "css-too-heavy",
  "description-duplicate",
  "description-missing",
  "description-too-long",
  "description-too-short",
  "external-link-broken",
  "h1-duplicate",
  "h1-missing",
  "h1-multiple",
  "h1-too-long",
  "home-no-structured-data",
  "hreflang-duplicate-language",
  "hreflang-http",
  "hreflang-invalid-code",
  "hreflang-missing-multilingual",
  "hreflang-no-return",
  "hreflang-no-self-reference",
  "hreflang-no-x-default",
  "hreflang-target-canonical-other",
  "hreflang-target-error",
  "hreflang-target-noindex",
  "hreflang-target-redirected",
  "html-too-heavy",
  "http-no-redirect-to-https",
  "http-redirect-temporary",
  "images-too-heavy",
  "images-without-alt",
  "internal-link-broken",
  "internal-link-http",
  "internal-link-nofollow",
  "internal-link-to-noindex",
  "internal-link-to-redirect",
  "js-too-heavy",
  "lang-invalid",
  "lang-missing",
  "linkrank-very-low",
  "mixed-content",
  "page-blocked-by-robots",
  "page-http-4xx",
  "page-http-5xx",
  "page-no-outlinks",
  "page-no-response",
  "page-nofollow",
  "page-noindex",
  "page-not-in-sitemap",
  "page-one-inlink",
  "page-one-outlink",
  "page-orphan",
  "page-redirect-permanent",
  "page-redirect-temporary",
  "page-served-over-http",
  "page-too-deep",
  "page-too-many-images",
  "page-too-many-outlinks",
  "page-total-too-heavy",
  "pagespeed-cls-poor",
  "pagespeed-inp-poor",
  "pagespeed-lcp-poor",
  "pagespeed-score-low",
  "redirect-chain",
  "redirect-loop",
  "redirect-to-error",
  "response-correct",
  "response-fast",
  "response-slow",
  "response-very-slow",
  "robots-ai-ccbot-blocked",
  "robots-ai-claudebot-blocked",
  "robots-ai-google-extended-blocked",
  "robots-ai-gptbot-blocked",
  "robots-ai-perplexitybot-blocked",
  "robots-blocks-all",
  "robots-blocks-important-page",
  "robots-crawl-delay",
  "robots-invalid",
  "robots-missing",
  "robots-sitemap-not-declared",
  "robots-sitemap-unreachable",
  "robots-too-large",
  "schema-context-invalid",
  "schema-duplicate",
  "canonical-chain",
  "content-near-duplicate",
  "gsc-known-not-crawled",
  "images-legacy-format",
  "images-without-size",
  "security-csp-missing",
  "security-frame-protection-missing",
  "security-hsts-missing",
  "security-referrer-policy-missing",
  "security-x-content-type-options-missing",
  "schema-inconsistent",
  "schema-invalid-value",
  "schema-jsonld-invalid",
  "schema-recommended-missing",
  "schema-required-missing",
  "schema-types-detected",
  "site-no-organization-schema",
  "site-not-https",
  "sitemap-missing",
  "sitemap-url-blocked",
  "sitemap-url-error",
  "sitemap-url-http",
  "sitemap-url-noindex",
  "sitemap-url-redirected",
  "title-duplicate",
  "title-missing",
  "title-too-long",
  "title-too-short",
  "url-too-long",
  "url-too-many-params",
  "url-underscore",
  "url-uppercase",
];

// Pronoms de 2e personne du singulier (partout) ; frontières Unicode.
const PRONOMS_TU = /(?<![\p{L}'])(?:tu|toi|ton|ta|tes|te|t')(?![\p{L}])/iu;
// Impératifs tutoyés en début de phrase (l'indicatif de la 3e personne est identique ailleurs : « indique », « change »).
const IMPERATIF_TU = /(?:^|[.;:!?]\s+)(?:ajoute|vérifie|corrige|supprime|remplace|réduis|compresse|déclare|indique|utilise|crée|mets|renseigne|raccourcis|évite|retire|redirige|modifie|change|rédige|donne|fais|développe|simplifie|publie|renouvelle|optimise|allège|active|suis|consulte|identifie|contrôle|écris|garde|passe|propose|aligne|conserve|regroupe|émets|rétablis)(?![\p{L}])/iu;

describe("catalogue des contrôles d'audit", () => {
  it("contient au moins 50 contrôles, au moins 3 par rapport", () => {
    expect(AUDIT_CHECKS.length).toBeGreaterThanOrEqual(50);
    for (const r of AUDIT_REPORT_IDS) expect(checksByReport(r).length, r).toBeGreaterThanOrEqual(3);
  });

  it("a des identifiants uniques en kebab-case", () => {
    const ids = AUDIT_CHECKS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("garde les identifiants figés", () => {
    const ids = AUDIT_CHECKS.map((c) => c.id).sort();
    for (const frozen of FROZEN_IDS) expect(ids, `identifiant renommé ou retiré : ${frozen}`).toContain(frozen);
    expect(ids).toEqual([...FROZEN_IDS].sort());
  });

  it("utilise des rapports et des niveaux valides", () => {
    for (const c of AUDIT_CHECKS) {
      expect(AUDIT_REPORT_IDS, c.id).toContain(c.report);
      expect(AUDIT_SEVERITIES, c.id).toContain(c.defaultSeverity);
      expect(["page", "site"], c.id).toContain(c.scope);
    }
  });

  it("couvre les trois niveaux, sans multiplier les Erreurs", () => {
    for (const s of AUDIT_SEVERITIES) expect(AUDIT_CHECKS.some((c) => c.defaultSeverity === s), s).toBe(true);
    const errors = AUDIT_CHECKS.filter((c) => c.defaultSeverity === "ERROR").length;
    expect(errors / AUDIT_CHECKS.length).toBeLessThanOrEqual(0.3);
  });

  it("a des textes non vides, sans doublon de libellé", () => {
    for (const c of AUDIT_CHECKS) {
      expect(c.label.trim().length, c.id).toBeGreaterThan(0);
      expect(c.explanation.trim().length, c.id).toBeGreaterThan(0);
      expect(c.howToFix.trim().length, c.id).toBeGreaterThan(0);
    }
    const labels = AUDIT_CHECKS.map((c) => c.label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("vouvoie : aucun tutoiement dans les textes", () => {
    for (const c of AUDIT_CHECKS) {
      {
        for (const text of [c.label, c.explanation, c.howToFix]) expect(text, c.id).not.toMatch(PRONOMS_TU);
        expect(c.howToFix, c.id).not.toMatch(IMPERATIF_TU);
      }
    }
    for (const r of AUDIT_REPORTS) expect(`${r.label} ${r.description}`, r.id).not.toMatch(PRONOMS_TU);
  });

  it("a des paramètres numériques positifs et des dépendances connues", () => {
    const needs = ["links", "sitemap", "robots-txt", "https", "render", "pagespeed"];
    for (const c of AUDIT_CHECKS) {
      for (const [k, v] of Object.entries(c.params ?? {})) {
        expect(Number.isFinite(v) && v > 0, `${c.id}.${k}`).toBe(true);
      }
      for (const n of c.needs ?? []) expect(needs, c.id).toContain(n);
    }
  });

  it("décrit chaque rapport en français", () => {
    expect(AUDIT_REPORTS.map((r) => r.id)).toEqual([...AUDIT_REPORT_IDS]);
    expect(AUDIT_REPORTS.map((r) => r.label)).toEqual(["Exploration", "Robots.txt", "HTTPS", "International", "Performance", "Maillage interne", "Contenu et balises", "Balisage"]);
    for (const r of AUDIT_REPORTS) expect(r.description.trim().length).toBeGreaterThan(10);
  });

  it("retrouve les contrôles par identifiant et par rapport", () => {
    expect(getCheck("page-http-4xx")?.report).toBe("exploration");
    expect(getCheck("inconnu")).toBeUndefined();
    expect(defaultSeverityOf("page-http-4xx")).toBe("ERROR");
    expect(defaultSeverityOf("title-too-long")).toBe("WARNING");
    expect(defaultSeverityOf("schema-types-detected")).toBe("NOTICE");
    expect(() => defaultSeverityOf("inconnu")).toThrow();
    for (const r of AUDIT_REPORT_IDS) {
      for (const c of checksByReport(r)) expect(c.report).toBe(r);
    }
    expect(AUDIT_REPORT_IDS.flatMap((r) => checksByReport(r).map((c) => c.id)).sort()).toEqual(AUDIT_CHECKS.map((c) => c.id).sort());
  });

  it("garde les valeurs par défaut documentées", () => {
    expect(getCheck("title-too-long")?.params).toEqual({ maxLength: 60 });
    expect(getCheck("description-too-long")?.params).toEqual({ maxLength: 160 });
    expect(getCheck("content-thin")?.params).toEqual({ minWords: 200 });
    expect(getCheck("page-too-deep")?.params).toEqual({ maxDepth: 3 });
  });

  it("ajoute h1-too-long (contenu, Avertissement, page, seuil 70) et compte 126 contrôles (26 Erreurs, 60 Avertissements, 40 Remarques)", () => {
    const c = getCheck("h1-too-long");
    expect(c?.report).toBe("contenu");
    expect(c?.defaultSeverity).toBe("WARNING");
    expect(c?.scope).toBe("page");
    expect(c?.params).toEqual({ maxLength: 70 });
    expect(AUDIT_CHECKS).toHaveLength(126);
    const count = (sev: string) => AUDIT_CHECKS.filter((x) => x.defaultSeverity === sev).length;
    expect([count("ERROR"), count("WARNING"), count("NOTICE")]).toEqual([26, 60, 40]);
  });

  it("ajoute les dix contrôles « rivaliser » avec rapport, niveau, portée et seuils attendus", () => {
    const expected: [string, string, string, string, Record<string, number> | undefined][] = [
      ["security-hsts-missing", "https", "NOTICE", "site", undefined],
      ["security-csp-missing", "https", "NOTICE", "site", undefined],
      ["security-x-content-type-options-missing", "https", "NOTICE", "site", undefined],
      ["security-frame-protection-missing", "https", "NOTICE", "site", undefined],
      ["security-referrer-policy-missing", "https", "NOTICE", "site", undefined],
      ["images-legacy-format", "performance", "NOTICE", "page", undefined],
      ["images-without-size", "performance", "NOTICE", "page", undefined],
      ["canonical-chain", "contenu", "WARNING", "page", undefined],
      ["content-near-duplicate", "contenu", "WARNING", "page", { maxDistance: 3, minWords: 50 }],
      ["gsc-known-not-crawled", "exploration", "NOTICE", "site", undefined],
    ];
    for (const [id, report, severity, scope, params] of expected) {
      const c = getCheck(id);
      expect([c?.report, c?.defaultSeverity, c?.scope, c?.params], id).toEqual([report, severity, scope, params]);
      expect(c?.informational, id).toBeUndefined();
    }
  });

  it("textes : en-têtes de sécurité au niveau du site, sans nombre de pages en dur ; images sans largeur ou sans hauteur ; formats anciens listés", () => {
    const labels: Record<string, string> = {
      "security-hsts-missing": "En-tête HSTS absent du site (pages HTTPS)",
      "security-csp-missing": "Politique de sécurité du contenu (CSP) absente",
      "security-x-content-type-options-missing": "En-tête X-Content-Type-Options absent",
      "security-frame-protection-missing": "Protection contre l'affichage dans un cadre absente",
      "security-referrer-policy-missing": "Politique de référent (Referrer-Policy) absente",
    };
    for (const [id, label] of Object.entries(labels)) {
      const c = getCheck(id)!;
      expect(c.label, id).toBe(label);
      expect(c.explanation, id).toMatch(/une seule fois/);
      expect(`${c.label} ${c.explanation} ${c.howToFix}`, id).not.toMatch(/d+ pages/);
    }
    expect(getCheck("images-without-size")?.label).toBe("Images sans largeur ou sans hauteur");
    expect(getCheck("images-without-size")?.explanation).toMatch(/largeur ou la hauteur/);
    expect(getCheck("images-legacy-format")?.explanation).toContain("JPEG, PNG, GIF, BMP et TIFF");
  });

  it("ajoute site-not-https (HTTPS, Avertissement, site, aucun seuil)", () => {
    const c = getCheck("site-not-https");
    expect(c?.report).toBe("https");
    expect(c?.defaultSeverity).toBe("WARNING");
    expect(c?.scope).toBe("site");
    expect(c?.label).toBe("Le site n'est pas servi en HTTPS");
    expect(c?.needs).toEqual(["https"]);
    expect(c?.params).toBeUndefined();
  });

  it("marque les contrôles informatifs, tous de niveau Remarque", () => {
    for (const id of ["response-fast", "response-correct", "schema-types-detected"]) expect(isInformational(id), id).toBe(true);
    expect(isInformational("response-slow")).toBe(false);
    expect(isInformational("inconnu")).toBe(false);
    for (const c of AUDIT_CHECKS.filter((x) => x.informational)) expect(c.defaultSeverity, c.id).toBe("NOTICE");
    expect(reportableChecks().some((c) => c.informational)).toBe(false);
    expect(reportableChecks()).toHaveLength(AUDIT_CHECKS.length - 3);
  });
});
