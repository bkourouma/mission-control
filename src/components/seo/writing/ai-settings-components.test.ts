import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AiSpendStatus, AiState } from "@/lib/seo/ai/types";
import { AiCapForm } from "./ai-cap-form";
import { AiSettingsSection } from "./ai-settings-section";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const ACTIVE: AiState = { configured: true, model: "modele/test", message: null };
const OFF: AiState = { configured: false, model: "", message: "Clé absente." };
const SPEND: AiSpendStatus = {
  month: "2026-10",
  spentUsd: 12.5,
  capUsd: 40,
  remainingUsd: 27.5,
  level: "ok",
  callCount: 4,
  byUsage: { article: 10, brief: 2.5 },
};
const REACHED: AiSpendStatus = { ...SPEND, spentUsd: 40, remainingUsd: 0, level: "reached" };

const section = (state: AiState, spend: AiSpendStatus | null) => html(createElement(AiSettingsSection, { siteId: "s1", state, spend }));

describe("AiSettingsSection", () => {
  it("clé configurée : modèle, dépense, champ de plafond prérempli", () => {
    const h = section(ACTIVE, SPEND);
    expect(h).toContain("Active.");
    expect(h).toContain("modele/test");
    expect(h).toContain("12,50 $ dépensés sur 40,00 $");
    expect(h).toContain('role="progressbar"');
    expect(h).toContain('value="40,00"');
    expect(h).toContain("Réglage commun à tous les sites");
    expect(h).toContain("Enregistrer");
    expect(h).not.toContain("Plafond atteint.");
  });
  it("clé non configurée : consigne affichée, plafond toujours modifiable", () => {
    const h = section(OFF, SPEND);
    expect(h).toContain("Non configurée.");
    expect(h).toContain("Transmettez ce message à la personne qui administre le tableau de bord");
    expect(h).toContain("le service d&#x27;IA n&#x27;est pas connecté");
    expect(h).not.toContain("OPENROUTER");
    expect(h).not.toContain(".env");
    expect(h).not.toContain("Détails pour la personne");
    expect(h).toContain("Enregistrer");
    expect(h).not.toMatch(/<input[^>]* disabled[=> /]/);
  });
  it("dépense indisponible : champ vide mais utilisable", () => {
    const h = section(ACTIVE, null);
    expect(h).toContain("momentanément indisponible");
    expect(h).toContain('value=""');
    expect(h).not.toMatch(/<input[^>]* disabled[=> /]/);
    expect(h).not.toContain('role="progressbar"');
  });
  it("plafond atteint : encart explicatif", () => {
    const h = section(ACTIVE, REACHED);
    expect(h).toContain("Plafond atteint.");
    expect(h).toContain("refus");
    expect(h).toContain("relevez");
  });
});

describe("AiCapForm", () => {
  it("avec plafond initial : valeur formatée, bouton désactivé, saisie décimale", () => {
    const h = html(createElement(AiCapForm, { siteId: "s1", initialCapUsd: 30 }));
    expect(h).toContain('value="30,00"');
    expect(h).toContain('inputMode="decimal"');
    expect(h).toContain("aria-describedby");
    expect(h).toMatch(/<button[^>]* disabled[=> ][^>]*>Enregistrer/);
  });
  it("sans plafond initial : champ vide, bouton actif", () => {
    const h = html(createElement(AiCapForm, { siteId: "s1", initialCapUsd: null }));
    expect(h).toContain('value=""');
    expect(h).not.toMatch(/<button[^>]* disabled[=> ]/);
  });
});
