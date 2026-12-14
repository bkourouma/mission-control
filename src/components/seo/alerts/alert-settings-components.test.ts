import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AlertRuleForm } from "./alert-rule-form";
import { AlertRulesPanel, RuleCard } from "./alert-rules-panel";
import { ALERT_SWITCH_KEYS, ALERT_SWITCH_TEXTS, DEFAULT_SITE_ALERT_SETTINGS, type SiteAlertSettings } from "@/lib/seo/alerts/types";
import { AlertEmailForm, AlertEmailSection, AlertSettingsForm, AlertSettingsPanel } from "./alert-settings-panel";
import { createDemoAlertSettingsApi } from "./demo-alert-settings";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const api = () => createDemoAlertSettingsApi({ now: new Date("2026-03-02T09:00:00.000Z") });
const keywords = [
  { id: "k1", keyword: "velo route" },
  { id: "k2", keyword: "velo ville" },
];

describe("AlertSettingsPanel", () => {
  it("premier rendu : état de chargement accessible", () => {
    const h = html(createElement(AlertSettingsPanel, { api: api() }));
    expect(h).toContain('role="status"');
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Chargement des réglages des alertes");
  });
});

describe("AlertRulesPanel", () => {
  it("premier rendu : état de chargement accessible", () => {
    const h = html(createElement(AlertRulesPanel, { api: api() }));
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Chargement des règles personnalisées");
  });
});

describe("AlertRuleForm", () => {
  const props = { keywords, tags: ["prioritaire", "blog"], onSubmit: async () => {}, onCancel: () => {} };

  it("création : champs étiquetés, aperçu en direct, seuil numérique", () => {
    const h = html(createElement(AlertRuleForm, { ...props, rule: null }));
    expect(h).toContain("Nouvelle règle");
    for (const label of ["Nom de la règle", "Cible", "Mot-clé", "Condition", "Seuil (N)", "Appareil", "Règle active"]) expect(h).toContain(label);
    expect(h).toContain('inputMode="numeric"');
    expect(h).toContain("Un mot-clé");
    expect(h).toContain("Les mots-clés d&#x27;une étiquette");
    expect(h).toContain("Les deux appareils");
    expect(h).toContain("Ordinateur");
    expect(h).toContain("Mobile");
    expect(h).toContain("velo route");
    expect(h).toContain("Aperçu de la règle");
    expect(h).toContain("Perd 5 places ou plus");
    expect(h).toContain("pour le mot-clé (à choisir)");
    expect(h).toContain("Créer la règle");
    expect(h).toContain('for="');
  });

  it("modification : valeurs de la règle, bouton désactivé tant que rien ne change", async () => {
    const rule = (await api().listRules())[1]!;
    const h = html(createElement(AlertRuleForm, { ...props, rule }));
    expect(h).toContain("Modifier la règle");
    expect(h).toContain("Choisir une étiquette");
    expect(h).toContain("pour les mots-clés de l&#x27;étiquette « prioritaire »");
    expect(h).toContain("Sort du top 10");
    expect(h).toMatch(/<button[^>]*disabled[^>]*>Enregistrer<\/button>/);
  });
});

describe("AlertSettingsForm", () => {
  const saved = { ...DEFAULT_SITE_ALERT_SETTINGS };
  const render = (s: SiteAlertSettings) => html(createElement(AlertSettingsForm, { saved: s, api: api(), onSaved: () => {} }));

  it("interrupteur général, un interrupteur par règle, seuils et étiquette", () => {
    const h = render(saved);
    expect(h).toContain("Alertes de ce site");
    for (const key of ALERT_SWITCH_KEYS) expect(h).toContain(ALERT_SWITCH_TEXTS[key].label.replace("'", "&#x27;"));
    expect(h.match(/role="switch"/g)).toHaveLength(11);
    expect(h.match(/Places perdues/g)).toHaveLength(2);
    expect(h).toContain("Cannibalisation possible");
    expect(h).toContain("Hypothèse à vérifier");
    for (const label of ["Places perdues", "Baisse minimale", "Clics minimum", "Impressions minimum"]) expect(h).toContain(label);
    for (const unit of ["places", "%", "clics", "impressions"]) expect(h).toContain(`>${unit}</span>`);
    expect(h).toContain('inputMode="numeric"');
    expect(h).toContain("Étiquette prioritaire");
    expect(h).toContain("mots-clés prioritaires");
    expect(h).toContain("10 premiers du relevé précédent");
    expect(h).toContain("Rappels des tâches");
  });

  it("Enregistrer est désactivé quand rien n'a changé", () => {
    expect(render(saved)).toMatch(/<button[^>]*disabled[^>]*>Enregistrer<\/button>/);
  });

  it("alertes coupées : les autres commandes sont désactivées mais gardent leur valeur", () => {
    const h = render({ ...saved, enabled: false });
    expect(h.match(/aria-checked="true"/g)?.length ?? 0).toBe(10);
    expect(h.match(/aria-checked="false"/g)).toHaveLength(1);
    expect(h.match(/<input[^>]*type="text"[^>]*disabled/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(h).toContain('value="30"');
  });
});

describe("Alertes par e-mail", () => {
  const off = { enabled: false, to: null };
  const render = (saved: { enabled: boolean; to: string | null }) => html(createElement(AlertEmailForm, { saved, api: api(), onSaved: () => {} }));

  it("section, case décochée par défaut, champ, notes sur l'expéditeur et les heures calmes", () => {
    const h = render(off);
    expect(h).toContain("Alertes par e-mail");
    expect(h).toContain("Recevoir aussi les alertes par e-mail");
    expect(h).toContain('role="switch"');
    expect(h).toContain('aria-checked="false"');
    expect(h).toContain("Adresse du destinataire");
    expect(h).toContain('type="email"');
    expect(h).toContain("Les e-mails partent du compte expéditeur utilisé pour les rapports de ce site. Sans rapport configuré, aucun e-mail n&#x27;est envoyé.");
    expect(h).toContain("heures calmes");
    // Ce qui gouverne l'envoi et ce qui part à l'activation.
    expect(h).toContain("« Alertes de ce site »");
    expect(h).toContain("« Alertes SEO » de la page Alertes");
    expect(h).toContain("Les hausses inhabituelles du trafic ne sont jamais envoyées");
    expect(h).toContain("le premier e-mail reprend aussi les alertes encore ouvertes des 12 dernières heures");
    expect(h).toMatch(/<button[^>]*disabled[^>]*>Enregistrer l&#x27;e-mail<\/button>/);
    expect(h).not.toContain('role="alert"');
  });

  it("réglages enregistrés : case cochée et adresse affichée", () => {
    const h = render({ enabled: true, to: "moi@exemple.com" });
    expect(h).toContain('aria-checked="true"');
    expect(h).toContain('value="moi@exemple.com"');
    expect(h).not.toContain('role="alert"');
  });

  it("chargement accessible, puis rien d'autre au premier rendu", () => {
    const h = html(createElement(AlertEmailSection, { api: api() }));
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Chargement des réglages des alertes par e-mail");
  });

  it("le panneau complet affiche aussi la section au chargement des réglages", () => {
    expect(html(createElement(AlertSettingsPanel, { api: api() }))).toContain("Chargement des réglages des alertes");
  });
});

describe("RuleCard", () => {
  it("nom, cible, phrase, appareil, interrupteur et actions", async () => {
    const demo = api();
    const [rules, keywords] = await Promise.all([demo.listRules(), demo.listKeywordChoices()]);
    const h = html(createElement(RuleCard, { rule: rules[0]!, keywords, busy: false, onToggle: () => {}, onEdit: () => {}, onDelete: () => {} }));
    expect(h).toContain("Un mot-clé : velo route");
    expect(h).toContain("Perd 5 places ou plus (mobile)");
    expect(h).toContain("Mobile");
    expect(h).toContain('role="switch"');
    expect(h).toContain("Modifier");
    expect(h).toContain("Supprimer");
  });
});
