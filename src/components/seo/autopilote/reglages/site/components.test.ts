import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GENERAL_STATES, MERGE_STATES, type SitePolicyResponse } from "../types";
import { emptyOverride, siteResponse } from "./fixtures";
import { AutopilotSiteView } from "./section";
import { OverrideForm } from "./override-form";
import { SiteStatusPanel } from "./status-panel";
import { SuspensionControl } from "./suspension";

vi.mock("../api", () => ({
  fetchSitePolicy: vi.fn(),
  saveSitePolicy: vi.fn(),
  changeSiteSuspension: vi.fn(),
}));

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
const noop = () => {};

const status = (data: SitePolicyResponse) => html(createElement(SiteStatusPanel, { data }));
const form = (data: SitePolicyResponse, archived = false) => html(createElement(OverrideForm, { siteId: "s1", data, archived, onSaved: noop }));
const suspension = (paused: boolean, archived = false) => html(createElement(SuspensionControl, { siteId: "s1", paused, archived, onChanged: noop }));

describe("SiteStatusPanel", () => {
  it("actif : role=status, travaille, fusions actives", () => {
    const h = status(siteResponse());
    expect(h).toContain('role="status"');
    expect(h).toContain("L'autopilote travaille sur ce site");
    expect(h).toContain("Fusions automatiques actives");
  });
  it("dépôt non relié : raison et lien vers les sources", () => {
    const h = status(siteResponse({ effective: { active: false, inactiveReason: "REPO_NOT_LINKED", mergeActive: false, mergeInactiveReason: "REPO_NOT_LINKED" } }));
    expect(h).toContain("L'autopilote ne travaille pas sur ce site");
    expect(h).toContain("Aucun dépôt n'est relié à ce site");
    expect(h).toContain('href="#sources"');
    expect(h).toContain("Fusions à l'arrêt");
  });
  it("coupé pour ce site : ancre vers le réglage", () => {
    const h = status(siteResponse({ effective: { active: false, inactiveReason: "SITE_DISABLED", mergeActive: false } }));
    expect(h).toContain("Vous l'avez coupé pour ce site");
    expect(h).toContain('href="#autopilote-site-enabled"');
  });
  it("coupé pour tous les sites : lien vers les réglages généraux", () => {
    const h = status(siteResponse({ effective: { active: false, inactiveReason: "KILL_SWITCH", mergeActive: false } }));
    expect(h).toContain("coupé pour tous les sites");
    expect(h).toContain('href="/seo/autopilote/reglages"');
  });
  it("éteint sur le serveur : titre et raison partagés", () => {
    const h = status(siteResponse({ state: "OFF_ENV", effective: { active: false, inactiveReason: "SITE_DISABLED", mergeActive: false } }));
    expect(h).toContain("ne travaille pas sur ce site");
    expect(h).toContain("L'autopilote est éteint");
    expect(h).not.toContain("Vous l'avez coupé pour ce site");
  });
  it("fusions suspendues : date, motif et consigne", () => {
    const h = status(
      siteResponse({
        override: emptyOverride({ pausedAt: "2026-10-27T14:30:00Z" }),
        effective: { mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true, pauseReason: "Retour arrière" },
      }),
    );
    expect(h).toContain("L'autopilote travaille sur ce site");
    expect(h).toContain("Fusions suspendues");
    expect(h).toContain("27 octobre 2026");
    expect(h).toContain("Retour arrière");
  });
});

describe("SiteStatusPanel : état des fusions et termes simples", () => {
  const FORBIDDEN = /MC_SEO_|GITHUB_MERGE_TOKEN|jeton|pull request/i;
  const outside = (h: string) => h.replace(/<details[\s\S]*?<\/details>/g, "");
  it("fusions coupées par un réglage : « à l'arrêt », pas « suspendues »", () => {
    const h = status(siteResponse({ mergeState: "OFF_POLICY", effective: { mergeActive: false, mergeInactiveReason: "MERGE_DISABLED" } }));
    expect(h).toContain("Fusions à l'arrêt");
    expect(h).not.toMatch(/font-semibold">Fusions suspendues</);
    expect(h).toMatch(/font-semibold">Fusions à l'arrêt</);
  });
  it("serveur sans autorisation : détail technique repliable", () => {
    const h = status(siteResponse({ mergeState: "NO_TOKEN", effective: { mergeActive: false, mergeInactiveReason: "MERGE_TOKEN_MISSING" } }));
    expect(h).toContain("<details");
    expect(h).toContain("Détail technique");
    expect(h).toContain("GITHUB_MERGE_TOKEN");
    expect(outside(h)).not.toMatch(FORBIDDEN);
  });
  it("bandeau actif sans promesse de mise en ligne quand les fusions sont à l'arrêt", () => {
    const h = status(siteResponse({ state: "OFF_ENV", mergeState: "OFF_GENERAL", effective: { active: false, mergeActive: false } }));
    expect(h).toContain("MC_SEO_AUTONOMY_ENABLED");
    expect(outside(h)).not.toMatch(FORBIDDEN);
  });
  it("aucun terme technique hors « Détail technique », pour chaque état", () => {
    for (const state of GENERAL_STATES) {
      for (const mergeState of MERGE_STATES) {
        const data = siteResponse({ state, mergeState, effective: { active: state === "ACTIVE", mergeActive: false, mergeInactiveReason: "MERGE_TOKEN_MISSING" } });
        const page = html(createElement(AutopilotSiteView, { siteId: "s1", archived: false, data, onData: noop }));
        expect(outside(page), `${state}/${mergeState}`).not.toMatch(FORBIDDEN);
      }
    }
  });
  it("champs avancés : motifs de chemins expliqués, fichier de mise en ligne nommé simplement", () => {
    const h = form(siteResponse());
    expect(h).toContain("* remplace n'importe quel nom dans un dossier, ** remplace n'importe quels dossiers");
    expect(h).toContain("Fichier de mise en ligne (workflow)");
    expect(h).not.toContain("Workflow de déploiement");
    expect(h).toContain("Modification du site (proposition de modification, PR)");
  });
});

describe("SuspensionControl", () => {
  it("non suspendu : propose de suspendre", () => {
    const h = suspension(false);
    expect(h).toContain("Suspendre les fusions");
    expect(h).not.toContain("Reprendre les fusions");
    expect(h).not.toMatch(/ disabled(=|>| )/);
  });
  it("suspendu : propose de reprendre", () => {
    const h = suspension(true);
    expect(h).toContain("Reprendre les fusions");
    expect(h).not.toContain("Suspendre les fusions");
  });
  it("site archivé : bouton désactivé", () => {
    expect(suspension(false, true)).toMatch(/ disabled(=|>| )/);
  });
});

describe("OverrideForm", () => {
  it("héritage : « Comme le réglage général » coché avec la valeur héritée, rien de personnalisé affiché", () => {
    const h = form(siteResponse());
    expect(h).toContain("Comme le réglage général");
    expect(h).toContain("(3 par jour)");
    expect(h).toContain("(30 $ par mois)");
    expect(h).toContain('id="autopilote-site-enabled"');
    expect(h).not.toMatch(/aria-label="Propositions ouvertes"/);
    expect(h).not.toContain("Toujours à faire par vous");
  });
  it("personnalisé : la saisie apparaît avec la valeur du site", () => {
    const h = form(siteResponse({ override: emptyOverride({ maxOpenPrs: 2 }) }));
    expect(h).toMatch(/aria-label="Propositions ouvertes"[^>]*value="2"|value="2"[^>]*aria-label="Propositions ouvertes"/);
    expect(h).toContain("Personnalisé pour ce site");
  });
  it("POSITIONS : désactivé et décoché dans une surcharge, avec « Toujours à faire par vous »", () => {
    const h = form(siteResponse({ override: emptyOverride({ autoApproveSources: ["AUDIT", "POSITIONS"] }) }));
    expect(h).toContain("Toujours à faire par vous");
    expect(h).not.toMatch(/id="[^"]*POSITIONS[^"]*"[^>]*data-state="checked"|data-state="checked"[^>]*id="[^"]*POSITIONS[^"]*"/);
  });
  it("CHAT : désactivé et décoché dans une surcharge, avec « Toujours à faire par vous »", () => {
    const h = form(siteResponse({ override: emptyOverride({ autoApproveSources: ["AUDIT", "CHAT"] }) }));
    expect(h).toContain("Toujours à faire par vous");
    expect(h).not.toMatch(/id="[^"]*CHAT[^"]*"[^>]*data-state="checked"|data-state="checked"[^>]*id="[^"]*CHAT[^"]*"/);
  });
  it("EXTERNAL_MANUAL : désactivé, avec « Toujours à faire par vous »", () => {
    const h = form(siteResponse({ override: emptyOverride({ autoApproveKinds: ["CODE"] }) }));
    expect(h).toContain("Action à faire vous-même");
    expect(h).toContain("Toujours à faire par vous");
    // Seules les cases des types autorisés restent actives.
    const manual = h.slice(h.indexOf("Action à faire vous-même") - 700, h.indexOf("Action à faire vous-même"));
    expect(manual).toMatch(/disabled/);
  });
  it("boutons d'enregistrement désactivés sans modification, indication absente", () => {
    const h = form(siteResponse());
    expect(h).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Enregistrer les réglages du site/);
    expect(h).toContain("Annuler les modifications");
    expect(h).not.toContain("Modifications non enregistrées");
  });
  it("réglages avancés repliés : aide sur les fichiers de règles et les pages clés", () => {
    const h = form(siteResponse());
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain("Réglages avancés");
    expect(h).toContain("ce qu'elle a le droit d'affirmer sur le site");
    expect(h).toContain("docs/seo/regles-editoriales.md");
    expect(h).toContain("la page d'accueil est toujours contrôlée");
  });
  it("site archivé : note et champs désactivés", () => {
    const h = form(siteResponse({ override: emptyOverride({ maxOpenPrs: 2 }) }), true);
    expect(h).toContain("Ce site est archivé");
    expect(h).not.toMatch(/<input[^>]*type="radio"(?![^>]*disabled)[^>]*>/);
  });
  it("pas de vocabulaire technique en trop", () => {
    const h = form(siteResponse());
    const texte = h.replace(/<[^>]*>/g, " ");
    expect(texte).not.toMatch(/merge|token|jeton|pull request/i);
  });
});

describe("AutopilotSiteView", () => {
  it("assemble l'état, la suspension, le formulaire et les liens", () => {
    const h = html(createElement(AutopilotSiteView, { siteId: "s1", archived: false, data: siteResponse(), onData: noop }));
    expect(h).toContain("L'autopilote travaille sur ce site");
    expect(h).toContain("Suspendre les fusions");
    expect(h).toContain("Enregistrer les réglages du site");
    expect(h).toContain('href="/seo/autopilote/reglages"');
    expect(h).toContain("Réglages généraux de l'autopilote");
    expect(h).toContain('href="/seo/autopilote"');
    expect(h).toContain("Journal des actions");
  });
  it("archivé : note sous le bouton de suspension", () => {
    const h = html(createElement(AutopilotSiteView, { siteId: "s1", archived: true, data: siteResponse(), onData: noop }));
    expect(h).toContain("les fusions ne peuvent pas être modifiées");
  });
});
