import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VITAL_METRICS, type WebVitalMetricSummaryDto, type WebVitalsKeyStateDto, type WebVitalsOverviewDto } from "@/lib/seo/web-vitals/api-types";
import { RealSpeedPanel, RealSpeedPanelView } from "./real-speed-panel";
import { WebVitalsSettings, WebVitalsSettingsView } from "./web-vitals-settings";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");
const noop = () => {};

const on: WebVitalsKeyStateDto = { enabled: true, key: "cle-publique", scriptUrl: "https://t.example.com/mc-vitals.js", snippet: null };
const off: WebVitalsKeyStateDto = { enabled: false, key: null, scriptUrl: on.scriptUrl, snippet: null };

const metric = (m: (typeof VITAL_METRICS)[number], p75: number | null): WebVitalMetricSummaryDto => ({
  metric: m,
  p75,
  rating: p75 === null ? null : "good",
  samples: p75 === null ? 0 : 40,
  good: p75 === null ? 0 : 40,
  needsImprovement: 0,
  poor: 0,
  goodShare: p75 === null ? null : 1,
});
const metrics = (filled: boolean) => VITAL_METRICS.map((m) => metric(m, filled ? (m === "CLS" ? 0.05 : 1200) : null));

function overview(key: WebVitalsKeyStateDto, hasData: boolean, capped = false): WebVitalsOverviewDto {
  return {
    site: { id: "s", name: "Site", domain: "example.com", archived: false },
    key,
    limits: { maxPathsPerDay: 200, maxBeaconsPerMinute: 600 },
    summary: {
      periodDays: 28,
      from: "2026-11-08",
      to: "2026-12-05",
      hasData,
      metrics: metrics(hasData),
      devices: (["desktop", "mobile", "tablet"] as const).map((device) => ({ device, metrics: metrics(hasData && device !== "tablet") })),
      pages: hasData
        ? [
            { path: "/tarifs", isOther: false, samples: 200, metrics: metrics(true) },
            ...(capped ? [{ path: "(autres pages)", isOther: true, samples: 90, metrics: metrics(true) }] : []),
          ]
        : [],
      trend: [
        { day: "2026-12-04", p75: { LCP: 2000, INP: null, CLS: null, FCP: null, TTFB: null }, samples: { LCP: 4, INP: 0, CLS: 0, FCP: 0, TTFB: 0 } },
        { day: "2026-12-05", p75: { LCP: 2100, INP: null, CLS: null, FCP: null, TTFB: null }, samples: { LCP: 5, INP: 0, CLS: 0, FCP: 0, TTFB: 0 } },
      ],
      pagesCapped: capped,
    },
  };
}
const panel = (o: WebVitalsOverviewDto) => html(createElement(RealSpeedPanelView, { siteId: "s1", overview: o, days: 28, onDays: noop }));

describe("WebVitalsSettingsView", () => {
  const view = (keyState: WebVitalsKeyStateDto, extra = {}) =>
    html(createElement(WebVitalsSettingsView, { keyState, maxBeaconsPerMinute: 600, onCreate: noop, onRegenerate: noop, onRevoke: noop, ...extra }));

  it("deux avertissements sur les adresses enregistrées et sur l'adresse du tableau de bord, avant et après activation", () => {
    for (const state of [off, on]) {
      const h = view(state).replace(/&#x27;/g, "'");
      expect(h).toContain("L'adresse de vos pages est enregistrée sans ses paramètres. Si une adresse contient une information personnelle (jeton, nom), elle sera enregistrée telle quelle.");
      expect(h).toContain("La balise rend visible l'adresse de ce tableau de bord dans le code de votre site.");
    }
  });

  it("désactivé : bouton d'activation, pas de balise", () => {
    const h = view(off);
    expect(h).toContain("Activer la mesure");
    expect(h).not.toContain("Copier la balise");
  });
  it("actif : balise, copie, échantillonnage, aides, actions", () => {
    const h = view(on);
    for (const t of ["Copier la balise", "Part des visites mesurées", "data-key=&quot;cle-publique&quot;", "Régénérer la clé", "Désactiver la mesure", "script-src", "connect-src", "https://t.example.com", "600 envois par minute", "ni adresse IP, ni cookie", "&lt;/head&gt;"]) {
      expect(h).toContain(t);
    }
    expect(h).toContain('aria-live="polite"');
  });
  it("erreur annoncée, site archivé : actions désactivées", () => {
    const h = view(on, { error: "Boum", archived: true });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Boum");
    expect(h).toContain("est archivé");
  });
  it("le conteneur affiche un chargement accessible avant la réponse", () => {
    const h = html(createElement(WebVitalsSettings, { siteId: "s" }));
    expect(h).toContain("Chargement");
    expect(h).toContain('aria-busy="true"');
  });
});

describe("RealSpeedPanelView", () => {
  it("avec données : indicateurs, notes en texte, appareils, pages, tendance, mention d'estimation", () => {
    const h = panel(overview(on, true));
    for (const t of ["Vitesse réelle chez vos visiteurs", "7 jours", "28 jours", "90 jours", "Affichage du contenu principal", "1,2 s", "0,05", "Bon", "100 % de mesures bonnes", "40 mesures", "Ordinateur", "Tablette", "/tarifs", "Évolution par jour", "est exacte", "approchée"]) {
      expect(h).toContain(t);
    }
    expect(h).toContain('aria-pressed="true"');
  });
  it("tablette sans mesure : « Pas de mesure » et tiret", () => {
    const h = panel(overview(on, true));
    expect(h).toContain("Pas de mesure");
    expect(h).toContain("—");
  });
  it("plafond atteint : ligne « autres pages » expliquée", () => {
    const h = panel(overview(on, true, true));
    expect(h).toContain("Autres pages (au-delà du plafond quotidien)");
    expect(h).toContain("regroupées dans la ligne");
  });
  it("sans clé : invitation, état « désactivée » et lien vers Paramètres, aucun contrôle de modification", () => {
    const h = panel(overview(off, false));
    expect(h).toContain("n&#x27;est pas activée");
    expect(h).toContain("Mesure chez les visiteurs : désactivée");
    expect(h).toContain('href="/seo/s1/parametres#vitesse-reelle"');
    expect(h).toContain("Modifier dans Paramètres");
    for (const t of ["Activer la mesure", "Copier la balise", "Régénérer la clé", "Désactiver la mesure", "<input", "<textarea", "<form"]) expect(h).not.toContain(t);
  });
  it("activée avec données : état « activée », lien, aucun contrôle de modification", () => {
    const h = panel(overview(on, true));
    expect(h).toContain("Mesure chez les visiteurs : activée");
    expect(h).toContain('href="/seo/s1/parametres#vitesse-reelle"');
    for (const t of ["Activer la mesure", "Copier la balise", "Régénérer la clé", "Désactiver la mesure", "Part des visites mesurées"]) expect(h).not.toContain(t);
  });
  it("clé sans mesure : en attente des premières mesures", () => {
    const h = panel(overview(on, false));
    expect(h).toContain("En attente des premières mesures");
    expect(h).toContain("Mesure chez les visiteurs : activée");
    expect(h).toContain("Aucune donnée reçue");
    expect(h).not.toContain("Par appareil");
  });
  it("le conteneur affiche un squelette de chargement", () => {
    const h = html(createElement(RealSpeedPanel, { siteId: "s" }));
    expect(h).toContain("Chargement de la vitesse réelle");
    expect(h).toContain('aria-busy="true"');
  });
});
