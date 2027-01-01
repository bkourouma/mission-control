import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GENERAL_STATES, MERGE_STATES, type GeneralState, type MergeState } from "../types";
import { GENERAL_STATE_TITLES, MERGE_STATE_LABELS } from "../labels";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmBody } from "./confirm-dialog";
import { RESPONSE, SITES } from "./fixtures";
import { GeneralBanner } from "./general-banner";
import { confirmationFor, policyToForm, validateForm } from "./logic";
import { MergeCard } from "./merge-card";
import { PolicyForm, type PolicyFormProps } from "./policy-form";
import { SitesList } from "./sites-list";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const noop = () => {};
/** Page sans les blocs repliables « Détail technique » : le seul endroit où un nom de variable peut figurer. */
const outsideDetails = (h: string) => h.replace(/<details[\s\S]*?<\/details>/g, "");
const FORBIDDEN = /MC_SEO_|GITHUB_MERGE_TOKEN|jeton|pull request/i;

const banner = (state: GeneralState, mergeState: MergeState = "ACTIVE") => html(createElement(GeneralBanner, { state, mergeState, onAction: noop }));

describe("action immédiate sans réponse", () => {
  const fusions = (over: object) => html(createElement(MergeCard, { policy: { mergeEnabled: true }, mergeState: "ACTIVE", onAction: noop, ...over }));
  const general = (over: object) => html(createElement(GeneralBanner, { state: "ACTIVE", mergeState: "ACTIVE", onAction: noop, ...over }));
  it("« Tout couper » n'est jamais désactivé par une autre demande", () => {
    const h = general({ blocked: true });
    expect(h).toContain("Tout couper");
    expect(h).not.toMatch(/<button[^>]* disabled=/);
    expect(h).not.toContain("Demande en cours…");
  });
  it("le bouton d'origine tourne, les autres actions sont désactivées et disent pourquoi", () => {
    for (const rendu of [fusions, (over: object) => general({ state: "OFF_POLICY", ...over })]) {
      const envoye = rendu({ busy: true });
      expect(envoye).toMatch(/<button[^>]*aria-busy="true"/);
      expect(envoye).toContain("animate-spin");
      expect(envoye).toContain("Demande en cours…");
      const autre = rendu({ blocked: true });
      expect(autre).toMatch(/<button[^>]*disabled/);
      expect(autre).not.toContain("animate-spin");
      expect(autre).toContain("Demande en cours…");
      expect(rendu({})).not.toContain("Demande en cours…");
    }
  });
});

describe("GeneralBanner", () => {
  it("actif : vert, bouton « Tout couper » et lien vers le journal", () => {
    const h = banner("ACTIVE");
    expect(h).toContain('role="status"');
    expect(h).toContain(GENERAL_STATE_TITLES.ACTIVE);
    expect(h).toContain("Tout couper");
    expect(h).toContain("border-ok/50");
    expect(h).toContain('href="/seo/autopilote"');
    expect(h).toContain("Voir le journal des actions");
    expect(h).not.toContain("Rallumer");
  });
  it("coupé par vous : rouge, bouton « Rallumer l'autopilote », pas de « Tout couper »", () => {
    const h = banner("OFF_POLICY");
    expect(h).toContain("Rallumer l'autopilote");
    expect(h).toContain("border-urgent/50");
    expect(h).not.toContain("Tout couper");
  });
  it("éteint par le serveur : ambre, explication, aucun bouton d'action", () => {
    for (const s of ["OFF_ENV", "OFF_SUPERVISOR"] as const) {
      const h = banner(s);
      expect(h).toContain("border-high/60");
      expect(h).toContain("Cela se règle à l'installation du serveur");
      expect(h).not.toContain("Tout couper");
      expect(h).not.toContain("Rallumer");
      expect(h.match(/<button/g)).toBeNull();
    }
  });
  it("bouton plein largeur sur mobile et désactivé pendant l'envoi", () => {
    const h = html(createElement(GeneralBanner, { state: "ACTIVE", mergeState: "ACTIVE", busy: true, onAction: noop }));
    expect(h).toContain("w-full");
    expect(h).toMatch(/<button[^>]*disabled/);
  });
  it("actif avec fusions actives : promet la mise en ligne", () => {
    expect(banner("ACTIVE", "ACTIVE")).toContain("met en ligne seul");
  });
  it("actif mais fusions à l'arrêt : ne promet pas la mise en ligne", () => {
    for (const m of ["OFF_POLICY", "OFF_ENV", "NO_TOKEN", "OFF_GENERAL"] as const) {
      const h = banner("ACTIVE", m);
      expect(h).toContain("Il détecte, approuve et vérifie seul ; les mises en ligne sont à l'arrêt (voir ci-dessous).");
      expect(h).not.toContain("met en ligne seul");
    }
  });
  it("éteint par le serveur : texte simple, aucun nom de réglage du serveur", () => {
    const h = banner("OFF_ENV");
    expect(h).toContain("L'autopilote n'est pas encore mis en service sur le serveur");
    expect(h).toContain("<details");
    expect(h).toContain("Détail technique");
    expect(h).not.toContain("MC_SEO_");
    expect(banner("OFF_SUPERVISOR")).not.toContain("MC_SEO_");
    expect(banner("OFF_SUPERVISOR")).toContain("Le superviseur SEO, qui prépare les propositions, est éteint sur le serveur");
    expect(banner("ACTIVE")).not.toContain("<details");
  });
  it("chaque état a un titre", () => {
    for (const s of GENERAL_STATES) expect(banner(s)).toContain(GENERAL_STATE_TITLES[s]);
  });
});

describe("ConfirmBody", () => {
  it("coupure : ce qui s'arrête et ce qui continue", () => {
    const h = html(createElement(Dialog, { open: true }, createElement(ConfirmBody, { info: confirmationFor("cut") })));
    expect(h).toContain("Tout couper ?");
    expect(h).toContain("Ce qui s'arrête");
    expect(h).toContain("Plus aucune fusion automatique");
    expect(h).toContain("alerte importante");
    expect(h).toContain("analyse hebdomadaire planifiée");
    expect(h).toContain("Ce qui continue");
    expect(h).toContain("La surveillance et le retour arrière des fusions déjà faites continuent");
  });
  it("rallumage : pas de rubrique « s'arrête »", () => {
    const h = html(createElement(Dialog, { open: true }, createElement(ConfirmBody, { info: confirmationFor("relight") })));
    expect(h).not.toContain("Ce qui s'arrête");
    expect(h).toContain("Rallumer l'autopilote ?");
  });
});

describe("MergeCard (détail technique)", () => {
  it("serveur : précision repliée, sans nom de réglage", () => {
    const h = html(createElement(MergeCard, { policy: { mergeEnabled: true }, mergeState: "OFF_ENV", onAction: noop }));
    expect(h).toContain("Le serveur interdit les mises en ligne automatiques. Cela se règle à l'installation du serveur.");
    expect(h).toContain("Détail technique");
    expect(h).not.toMatch(FORBIDDEN);
    const t = html(createElement(MergeCard, { policy: { mergeEnabled: true }, mergeState: "NO_TOKEN", onAction: noop }));
    expect(t).toContain("l'autorisation de mise en ligne n'est pas configurée sur le serveur");
    expect(t).not.toMatch(FORBIDDEN);
  });
});

describe("Écran complet : aucun terme technique hors « Détail technique »", () => {
  it("pour chaque état général et chaque état des fusions", () => {
    const draft = policyToForm(RESPONSE.policy);
    for (const state of GENERAL_STATES) {
      for (const mergeState of MERGE_STATES) {
        const page = [
          html(createElement(GeneralBanner, { state, mergeState, onAction: noop })),
          html(createElement(MergeCard, { policy: { mergeEnabled: mergeState !== "OFF_POLICY" }, mergeState, onAction: noop })),
          html(createElement(PolicyForm, formProps({ draft, advancedOpen: true }))),
          html(createElement(SitesList, { sites: SITES, mergeState, state })),
        ].join("\n");
        expect(outsideDetails(page), `${state}/${mergeState}`).not.toMatch(FORBIDDEN);
        expect(page).not.toMatch(/Mode d'authentification|Workflow de déploiement/);
      }
    }
    for (const a of ["cut", "relight", "suspendMerge", "resumeMerge"] as const) {
      const h = html(createElement(Dialog, { open: true }, createElement(ConfirmBody, { info: confirmationFor(a) })));
      expect(outsideDetails(h), a).not.toMatch(FORBIDDEN);
    }
  });
  it("origine « Positions » : case désactivée avec sa note, jamais cochée", () => {
    const h = form({ advancedOpen: true });
    expect(h).toMatch(/<input[^>]*id="source-POSITIONS"[^>]*>|<button[^>]*id="source-POSITIONS"[^>]*>/);
    expect(h).toMatch(/id="source-POSITIONS"[^>]*disabled|disabled[^>]*id="source-POSITIONS"/);
    expect(h).toContain("un relevé hebdomadaire peut se tromper");
  });
  it("origine « Discussion (chat) » : case désactivée avec sa note, jamais cochée", () => {
    const h = form({ advancedOpen: true });
    expect(h).toMatch(/id="source-CHAT"[^>]*disabled|disabled[^>]*id="source-CHAT"/);
    expect(h).toContain("doit être validée par une personne avant d");
  });
  it("formulaire : « Mode de paiement de l'IA », libellés simples, motifs de chemins expliqués", () => {
    const h = form({ advancedOpen: true });
    expect(h).toContain("Mode de paiement de l'IA");
    expect(h).toContain("Clé API (paiement à l'usage)");
    expect(h).toContain("Abonnement Claude");
    expect(h).toContain("Clé API, puis abonnement à la date choisie");
    expect(h).toContain("Propositions de modification (PR) ouvertes en même temps, par site");
    expect(h).toContain("* remplace n'importe quel nom dans un dossier, ** remplace n'importe quels dossiers");
    expect(h).toContain("« docs/** » protège tout le dossier docs");
  });
});

describe("MergeCard", () => {
  const card = (mergeEnabled: boolean, mergeState: (typeof MERGE_STATES)[number]) => html(createElement(MergeCard, { policy: { mergeEnabled }, mergeState, onAction: noop }));
  it("actives : bouton de suspension", () => {
    const h = card(true, "ACTIVE");
    expect(h).toContain(MERGE_STATE_LABELS.ACTIVE);
    expect(h).toContain("Suspendre toutes les fusions");
    expect(h).not.toContain("Reprendre les fusions");
  });
  it("suspendues par les réglages : bouton de reprise", () => {
    const h = card(false, "OFF_POLICY");
    expect(h).toContain("Reprendre les fusions");
    expect(h).not.toContain("Suspendre toutes");
  });
  it("interdites par le serveur : explication sans bouton", () => {
    for (const s of ["OFF_ENV", "NO_TOKEN", "OFF_GENERAL"] as const) {
      const h = card(true, s);
      expect(h).toContain(MERGE_STATE_LABELS[s]);
      expect(h).not.toContain("<button");
    }
  });
});

const formProps = (over: Partial<PolicyFormProps> = {}): PolicyFormProps => {
  const draft = policyToForm(RESPONSE.policy);
  return {
    draft,
    errors: {},
    spentThisMonthUsd: 12.5,
    currentAuthMode: "API",
    authSwitchedAt: null,
    dirty: false,
    saving: false,
    serverError: null,
    advancedOpen: false,
    onToggleAdvanced: noop,
    onChange: noop,
    onSubmit: noop,
    onCancel: noop,
    ...over,
  };
};
const form = (over: Partial<PolicyFormProps> = {}) => html(createElement(PolicyForm, formProps(over)));

/** Balise ouvrante de l'élément portant cet identifiant. */
const DISABLED = /\sdisabled=""/;
const CHECKED = /\schecked=""/;
const tagOf = (h: string, id: string) => new RegExp(`<[^>]*id="${id}"[^>]*>`).exec(h)?.[0] ?? "";

describe("PolicyForm", () => {
  it("EXTERNAL_MANUAL : affiché, décoché, désactivé, avec sa mention", () => {
    const h = form();
    const tag = tagOf(h, "type-EXTERNAL_MANUAL");
    expect(tag).not.toBe("");
    expect(tag).toMatch(DISABLED);
    expect(tag).not.toMatch(CHECKED);
    expect(h).toContain("Toujours à faire par vous, jamais approuvé automatiquement");
  });
  it("les autres types sont cochables, les cases par défaut cochées", () => {
    const h = form();
    expect(tagOf(h, "type-CODE")).toMatch(CHECKED);
    expect(tagOf(h, "type-CODE")).not.toMatch(DISABLED);
    expect(tagOf(h, "effort-LARGE")).not.toMatch(CHECKED);
  });
  it("même si EXTERNAL_MANUAL figure dans le brouillon, la case reste décochée", () => {
    const draft = { ...policyToForm(RESPONSE.policy), kinds: ["CODE" as const, "EXTERNAL_MANUAL" as const] };
    expect(tagOf(form({ draft }), "type-EXTERNAL_MANUAL")).not.toMatch(CHECKED);
  });
  it("plafonds, budget et dépense du mois, avec libellés liés", () => {
    const h = form();
    for (const id of ["ap-maxApprovalsPerDay", "ap-maxOpenPrs", "ap-maxMergesPerDay", "ap-siteMonthlyBudgetUsd", "ap-monthlyBudgetUsd", "ap-subscriptionMonthlyBudgetUsd", "ap-eventMinIntervalMinutes"]) {
      expect(h).toContain(`for="${id}"`);
      expect(tagOf(h, id)).toContain("aria-describedby");
    }
    expect(h).toContain("Dépense de l'IA ce mois-ci");
    expect(h).toContain("12,50 $");
    expect(h).toContain("rien n'est facturé en abonnement");
  });
  it("dépense non mesurable", () => {
    expect(form({ spentThisMonthUsd: null })).toContain("non mesurable pour l'instant");
  });
  it("mode d'authentification : date modifiable seulement pour « API puis abonnement »", () => {
    expect(tagOf(form(), "ap-apiUntil")).not.toMatch(DISABLED);
    expect(tagOf(form(), "ap-apiUntil")).toContain('value="2026-11-16"');
    const api = { ...policyToForm(RESPONSE.policy), authMode: "API" as const };
    expect(tagOf(form({ draft: api }), "ap-apiUntil")).toMatch(DISABLED);
  });
  it("mode en cours et date de bascule", () => {
    const h = form({ currentAuthMode: "SUBSCRIPTION", authSwitchedAt: "2026-11-16T00:00:00.000Z" });
    expect(h).toContain("Abonnement");
    expect(h).toContain("bascule effectuée le 16 novembre 2026");
    expect(form({ currentAuthMode: null })).toContain("pas encore déterminé");
  });
  it("enregistrement désactivé sans modification, actif avec", () => {
    const off = form();
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Enregistrer les réglages/);
    expect(off).toContain("Aucune modification en attente");
    const on = form({ dirty: true });
    expect(on).not.toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Enregistrer les réglages/);
    expect(on).toContain("Vous avez des modifications non enregistrées");
    expect(on).toContain("Annuler les modifications");
  });
  it("réglages avancés repliés par défaut, ouverts à la demande ou sur erreur", () => {
    expect(form()).not.toContain("ap-protectedPaths");
    expect(form()).toContain('aria-expanded="false"');
    const open = form({ advancedOpen: true });
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain("ap-protectedPaths");
    expect(open).toContain("pages légales, les prix, les formulaires, les secrets et la mise en ligne sont déjà protégés");
    const draft = { ...policyToForm(RESPONSE.policy), deployTimeoutMinutes: "1" };
    expect(form({ draft, errors: validateForm(draft) })).toContain("Attente du déploiement : 5 au minimum.");
  });
  it("erreurs : alerte, champ invalide ; erreur du serveur affichée", () => {
    const draft = { ...policyToForm(RESPONSE.policy), maxOpenPrs: "0" };
    const h = form({ draft, errors: validateForm(draft), serverError: "Le serveur refuse ce réglage." });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Propositions ouvertes : 1 au minimum.");
    expect(tagOf(h, "ap-maxOpenPrs")).toContain('aria-invalid="true"');
    expect(h).toContain("Le serveur refuse ce réglage.");
    expect(tagOf(h, "ap-maxOpenPrs")).toContain('value="0"');
  });
});

describe("SitesList", () => {
  it("nom, domaine, badges, raisons et lien encodé", () => {
    const h = html(createElement(SitesList, { sites: SITES, mergeState: "ACTIVE" }));
    expect(h).toContain("Alliance Consultants");
    expect(h).toContain("immotopia.cloud");
    expect(h).toContain("Actif");
    expect(h).toContain("Inactif");
    expect(h).toContain("aucun dépôt relié");
    expect(h).toContain("Fusions actives");
    expect(h).toContain("Fusions à l'arrêt : fusions suspendues pour ce site");
    expect(h).toContain('href="/seo/s1/parametres#autopilote"');
    expect(h).toContain('href="/seo/s%202/parametres#autopilote"');
    expect(h).toContain("Régler ce site");
    expect(h).toContain("<table");
  });
  it("fusions globalement à l'arrêt : jamais « Fusions actives »", () => {
    for (const m of ["OFF_POLICY", "OFF_ENV", "NO_TOKEN", "OFF_GENERAL"] as const) {
      const h = html(createElement(SitesList, { sites: SITES, mergeState: m }));
      expect(h).not.toContain("Fusions actives");
      expect(h).toContain("Fusions à l'arrêt :");
    }
    expect(html(createElement(SitesList, { sites: SITES, mergeState: "OFF_POLICY" }))).toContain("Fusions à l'arrêt : fusions suspendues par vos réglages");
  });
  it("aucun site", () => {
    expect(html(createElement(SitesList, { sites: [], mergeState: "ACTIVE" }))).toContain("Aucun site");
  });
});
