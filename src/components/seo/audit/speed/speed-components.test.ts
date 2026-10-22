import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeviceToggle } from "./device-toggle";
import { Distribution } from "./distribution";
import { LabScore } from "./lab-score";
import { MissingKeyNotice } from "./missing-key-notice";
import { RecommendationsList } from "./recommendations-list";
import { VitalsCard } from "./vitals-card";
import {
  READINGS_FIXTURE,
  READING_GOOD,
  READING_NEEDS_IMPROVEMENT,
  READING_ORIGIN_SCOPE,
  READING_POOR,
  RECOMMENDATIONS_FIXTURE,
} from "./fixtures-speed";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");

describe("VitalsCard", () => {
  it("portée Page", () => {
    const out = html(createElement(VitalsCard, { crux: READING_GOOD.crux }));
    expect(out).toContain("Portée : Page");
    expect(out).not.toContain("Site entier");
    expect(out).toContain("2,1 s");
    expect(out).toContain("150 ms");
    expect(out).toContain("0,05");
    expect(out).toContain("Bon");
  });
  it("portée Site entier (origine) avec infobulle explicative", () => {
    const out = html(createElement(VitalsCard, { crux: READING_ORIGIN_SCOPE.crux }));
    expect(out).toContain("Portée : Site entier (origine)");
    expect(out).toContain("Google n&#x27;a pas assez de visiteurs sur cette page : les chiffres sont ceux de l&#x27;ensemble du site.");
    expect(out).toContain("À améliorer");
  });
  it("mauvais : libellé présent", () => {
    expect(html(createElement(VitalsCard, { crux: READING_POOR.crux }))).toContain("Mauvais");
  });
  it("sans données CrUX", () => {
    const out = html(createElement(VitalsCard, { crux: null }));
    expect(out).toContain("Pas assez de visiteurs de Chrome pour que Google publie des données sur cette page.");
    expect(out).not.toContain("Portée");
  });
  it("mesure absente : tiret", () => {
    const out = html(createElement(VitalsCard, { crux: { lcpMs: 2000, inpMs: null, cls: null, scope: "URL" } }));
    expect(out.match(/—/g)?.length).toBe(2);
  });
  it("titre personnalisé", () => {
    expect(html(createElement(VitalsCard, { crux: null, title: "Visiteurs réels" }))).toContain("Visiteurs réels");
  });
});

describe("LabScore", () => {
  it("note, tranche et couleur Lighthouse", () => {
    const out = html(createElement(LabScore, { lab: READING_GOOD.lab }));
    expect(out).toContain(">96<");
    expect(out).toContain("#0cce6b");
    expect(out).toContain("Bon");
    expect(out).toContain("1,8 s");
    expect(out).toContain("0,02");
    expect(out).toContain("90 ms");
  });
  it("orange et rouge", () => {
    expect(html(createElement(LabScore, { lab: READING_NEEDS_IMPROVEMENT.lab }))).toContain("#ffa400");
    expect(html(createElement(LabScore, { lab: READING_POOR.lab }))).toContain("#ff4e42");
  });
  it("mesure en échec", () => {
    const out = html(createElement(LabScore, { lab: null }));
    expect(out).toContain("Mesure en échec");
    expect(out).not.toContain("<svg viewBox=\"0 0 100 100\"");
  });
});

describe("Distribution", () => {
  it("compteurs et alternative texte", () => {
    const out = html(createElement(Distribution, { readings: READINGS_FIXTURE }));
    expect(out).toContain("6 pages mesurées : 1 bonne, 3 à améliorer, 1 mauvaise, 1 sans donnée.");
    expect(out).toContain("Sans donnée");
    expect(out).toContain("ni données de visiteurs, ni mesure de laboratoire");
  });
  it("vide", () => {
    expect(html(createElement(Distribution, { readings: [] }))).toContain("Aucune page mesurée.");
  });
});

describe("RecommendationsList", () => {
  it("trié par gain, avec gain estimé et lecture de la suite", () => {
    const out = html(createElement(RecommendationsList, { recommendations: RECOMMENDATIONS_FIXTURE }));
    expect(out.indexOf("Éliminer les ressources")).toBeLessThan(out.indexOf("Compresser les images"));
    expect(out).toContain("gain estimé : 1,2 s");
    expect(out).toContain("Lire la suite");
    expect(out).not.toContain("Voir tout");
  });
  it("limite : « Voir tout » avec le total", () => {
    const out = html(createElement(RecommendationsList, { recommendations: RECOMMENDATIONS_FIXTURE, limit: 2 }));
    expect(out).toContain("Voir tout (4)");
  });
  it("vide", () => {
    expect(html(createElement(RecommendationsList, { recommendations: [] }))).toContain("Aucune recommandation : bravo.");
  });
});

describe("DeviceToggle", () => {
  it("mode contrôlé : radiogroup, un seul arrêt de tabulation", () => {
    const out = html(createElement(DeviceToggle, { value: "MOBILE", onChange: () => undefined }));
    expect(out).toContain('role="radiogroup"');
    expect(out).toContain('aria-checked="true"');
    expect(out).toContain("Mobile");
    expect(out).toContain("Ordinateur");
    expect(out.match(/tabindex="0"/g)?.length).toBe(1);
  });
  it("mode adresse : liens avec aria-current", () => {
    const out = html(createElement(DeviceToggle, { value: "DESKTOP", hrefFor: (d) => `/vitesse?appareil=${d}` }));
    expect(out).toContain('href="/vitesse?appareil=MOBILE"');
    expect(out).toContain('aria-current="page"');
    expect(out.match(/aria-current/g)?.length).toBe(1);
  });
  it("mode adresse sérialisable (`hrefs`) : une page serveur ne peut pas passer de fonction à ce composant client", () => {
    const out = html(createElement(DeviceToggle, { value: "MOBILE", hrefs: { MOBILE: "/v?appareil=mobile", DESKTOP: "/v?appareil=ordinateur" } }));
    expect(out).toContain('href="/v?appareil=ordinateur"');
    expect(out).toContain('href="/v?appareil=mobile"');
    expect(out.match(/aria-current/g)?.length).toBe(1);
  });
});

describe("MissingKeyNotice", () => {
  it("message et nom de variable, sans valeur", () => {
    const out = html(createElement(MissingKeyNotice, {}));
    expect(out).toContain("La clé PageSpeed Insights n&#x27;est pas configurée : les mesures utilisent le quota réduit de Google.");
    expect(out).toContain('role="status"');
    expect(out).toContain("PAGESPEED_API_KEY");
    expect(html(createElement(MissingKeyNotice, { variableName: "MA_CLE" }))).toContain("MA_CLE");
  });
});
