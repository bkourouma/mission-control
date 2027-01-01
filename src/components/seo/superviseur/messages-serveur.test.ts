// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { huskyMessage, retryScheduledLine } from "@/lib/seo/superviseur/executeurs/echecs";
import { humaniserTexte } from "../operations/labels";
import { readableError } from "../reports/runs-logic";
import { messageErreur } from "./centre/centre-erreurs";
import { detailCellule, texteInfoCellule } from "./centre/pilotage-logic";
import { actionErrorText } from "./logic";
import { messageEchec, messageLisible, texteSansReglage } from "./messages-lisibles";

/**
 * Messages réels du serveur (recopiés) qui parlent d'identifiants, de clé, de jeton, d'autorisation, de quota ou de réglage et
 * qui citent un nom interne, le fichier .env ou un document : [fichier sous src/lib, message, cause qui doit rester lisible].
 */
const CITANT_UN_REGLAGE: [string, string, RegExp][] = [
  ["gsc.ts", "Google a refusé la clé du compte de service (clé supprimée, illisible, ou horloge du serveur décalée). Créez une nouvelle clé JSON et mettez-la dans GSC_CREDENTIALS.", /Google a refusé l'accès à Search Console .*clé du compte de service est refusée ou illisible/],
  ["gsc.ts", "GSC_CREDENTIALS est illisible : collez la clé JSON du compte de service Google (ou son encodage base64).", /Google \(Search Console.*clé du compte de service est illisible/],
  ["seo/sites-sources.ts", "GSC_CREDENTIALS est illisible.", /clé du compte de service est illisible/],
  ["seo/gsc-refusals.ts", "Search Console n'est pas configuré sur le serveur (GSC_CREDENTIALS manquant).", /Search Console n'est pas configuré.*clé du compte de service Google manque/],
  ["seo-audits.ts", "Aucun accès Search Console configuré (GSC_CREDENTIALS absent)", /Search Console n'est pas configuré/],
  ["bing/client.ts", "Bing a refusé la clé d'API : vérifiez BING_WEBMASTER_API_KEY (Bing Webmaster Tools → Paramètres → Accès API ; une clé régénérée remplace l'ancienne).", /Bing a refusé l'accès.*clé d'accès est fausse ou a été remplacée/],
  ["seo/bing/sync.ts", "La clé d'API Bing Webmaster Tools n'est pas configurée sur le serveur (BING_WEBMASTER_API_KEY).", /Bing Webmaster Tools n'est pas configurée/],
  ["email/gmail.ts", "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET manquants dans .env (voir docs/GMAIL_SETUP.md).", /L'envoi par Gmail n'est pas configuré sur le serveur\. Prévenez la personne qui le gère\./],
  ["email/gmail.ts", "Réglage du serveur manquant : identifiants Google (voir docs/GMAIL_SETUP.md).", /L'envoi par Gmail n'est pas configuré sur le serveur\. Prévenez la personne qui le gère\./],
  ["seo/speed/pagespeed-client.ts", "Le quota PageSpeed est atteint. Renseignez la variable d'environnement PAGESPEED_API_KEY du serveur pour obtenir un quota plus large ; la série reprendra plus tard.", /Le quota de PageSpeed .*est atteint.*reprendra plus tard/],
  ["seo/speed/pagespeed-client.ts", "Aucune clé PageSpeed n'est renseignée : les mesures fonctionnent, mais avec un quota réduit. Pour l'élargir, renseignez la variable d'environnement PAGESPEED_API_KEY du serveur.", /les mesures fonctionnent, mais avec un quota réduit/],
  ["seo/superviseur/centre/lanceurs/vitesse.ts", "Clé PageSpeed absente : renseignez PAGESPEED_API_KEY sur le serveur.", /PageSpeed .*n'est pas configurée/],
  ["dataforseo/errors.ts", "Les identifiants DataForSEO ne sont pas renseignés : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier .env (identifiants API sur https://app.dataforseo.com/api-access), puis redémarrez le dashboard.", /identifiants DataForSEO .*ne sont pas renseignés/],
  ["dataforseo/errors.ts", "DataForSEO a refusé les identifiants : vérifiez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD (page « API Access » de votre compte DataForSEO).", /DataForSEO .*a refusé les identifiants/],
  ["seo/rank-collect.ts", "DataForSEO n'est pas configuré : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier .env, puis redémarrez le dashboard. Aucun relevé de position n'est lancé sans ces identifiants.", /identifiants DataForSEO .*Aucun relevé de position n'est lancé/],
  ["seo/ai/client.ts", "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur, puis redémarrez l'application.", /L'IA .*n'est pas configurée/],
  ["seo/ai-visibility/quote.ts", "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY pour lancer un relevé.", /^(?!.*chat).*L'IA n'est pas configurée/],
  ["seo/ai-visibility/runner.ts", "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur. Le relevé pourra être repris ensuite.", /^(?!.*chat).*L'IA n'est pas configurée.*Le relevé pourra être repris ensuite\./],
  ["seo/ai-visibility/runner.ts", "Relevé partiel : un modèle a été refusé définitivement (HTTP 404). Les réponses obtenues et leurs coûts sont conservés. Il ne sera plus proposé dans le devis suivant : créez un nouveau relevé avec les modèles disponibles (ou corrigez SEO_AI_VISIBILITY_MODELS) ; ce relevé historique ne sera pas relancé.", /Relevé partiel.*n'existe plus chez le fournisseur/],
  ["seo/ai/errors.ts", "Le fournisseur d'IA a refusé la clé : vérifiez OPENROUTER_API_KEY dans le fichier .env du serveur.", /a refusé la clé d'accès/],
  ["seo/autopilote/fusion.ts", "Aucun jeton de fusion n'est configuré côté serveur (GITHUB_MERGE_TOKEN) : la PR ne peut pas être fusionnée d'ici.", /autorisation de fusion .*n'est pas configurée/],
  ["seo/autopilote/authentification.ts", "L'abonnement Claude n'est pas configuré alors que le mode abonnement est requis : aucune tâche IA n'est lancée. Générez le jeton (claude setup-token), saisissez-le sur le serveur puis posez MC_CLAUDE_SUBSCRIPTION_READY=1.", /abonnement Claude n'est pas configuré/],
  ["crypto.ts", "Déchiffrement impossible : mauvaise ENCRYPTION_KEY ou données corrompues.", /identifiants enregistrés ne peuvent pas être lus.*clé de chiffrement/],
  ["umami.ts", "Umami a refusé l'identifiant ou le mot de passe (UMAMI_USERNAME / UMAMI_PASSWORD).", /Umami .*a refusé l'identifiant ou le mot de passe/],
  ["umami.ts", "Umami est injoignable (http://localhost:3000). Vérifie qu'il tourne et que UMAMI_URL est correcte.", /Umami .*est injoignable/],
  ["seo/audit/render-path.ts", "Le rendu JavaScript est activé pour ce site, mais Chromium est introuvable sur ce serveur (variable AUDIT_CHROMIUM_PATH). Désactivez le rendu JavaScript dans les réglages d'audit, ou installez Chromium.", /rendu JavaScript est activé.*introuvable/],
  ["seo/audit/render.ts", "Le navigateur Chromium n'a pas pu démarrer. Vérifiez l'installation de Chromium et la variable AUDIT_CHROMIUM_PATH.", /Chromium.*n'a pas pu démarrer/],
  ["seo/reports/pdf/launcher.ts", "La production du PDF demande Chromium, introuvable sur ce serveur (variable AUDIT_CHROMIUM_PATH).", /Chromium.*introuvable/],
  ["seo/superviseur/verdict-fusion.ts", "ATTENTION : cette PR a été fusionnée alors que le vérificateur avait REFUSÉ son dernier commit (VERIFIER_REFUSED).", /REFUSÉ son dernier commit/],
];

/** Mêmes sujets, sans nom interne : la cause est déjà lisible, le message doit sortir mot pour mot. */
const DEJA_LISIBLES: [string, string][] = [
  ["dataforseo/errors.ts", "Le solde du compte DataForSEO est insuffisant : rechargez-le sur app.dataforseo.com."],
  ["dataforseo/errors.ts", "Votre compte DataForSEO n'a pas accès à cette API : activez l'abonnement correspondant sur app.dataforseo.com (page « Subscriptions »)."],
  ["bing/client.ts", "Bing refuse l'accès (clé d'API invalide ou sans droit sur ce site)."],
  ["bing/client.ts", "Bing refuse l'accès à ce site avec cette clé : le site doit être ajouté et vérifié dans le compte Bing Webmaster Tools qui a créé la clé."],
  ["email/errors.ts", "L'autorisation Google a expiré ou a été révoquée : reconnectez le compte."],
  ["email/errors.ts", "Google limite temporairement le débit de cette boîte (quota par minute dépassé). La synchronisation reprend toute seule."],
  ["email/gmail.ts", "Ce compte Gmail n'a pas encore l'autorisation d'envoyer. Cliquez sur « Reconnecter avec Google » dans Comptes pour l'accorder."],
  ["email/accounts.ts", "Aucun serveur d'envoi (SMTP) n'est configuré pour ce compte. Ajoutez-le dans Comptes → Réglages."],
  ["gsc.ts", "Google limite le nombre de requêtes : réessayez dans une minute."],
  ["seo/speed/pagespeed-client.ts", "Le quota journalier de la clé PageSpeed est atteint : la série reprendra plus tard."],
  ["seo/ai/errors.ts", "Le crédit OpenRouter est épuisé : rechargez votre compte sur openrouter.ai, puis réessayez."],
  ["seo/ai-visibility/runner.ts", "La clé OpenRouter est refusée : le relevé est interrompu. Vérifiez la clé, puis reprenez le relevé."],
  ["seo/wordpress/service.ts", "WordPress n'est pas relié à ce site : configurez-le dans Paramètres › WordPress."],
  ["seo/operations/business.ts", "Quota quotidien métier atteint pour cette source."],
  ["seo/superviseur/centre/lanceurs/positions.ts", "DataForSEO n'est pas configuré : aucun relevé de position ne peut être lancé."],
];

const cellule = (statut: string, message: string) => ({ siteId: "s1", actionId: "SEARCH_CONSOLE", statut, message }) as never;
/** Tout ce qui met un message du serveur à l'écran dans ces rubriques. */
const REFORMULATEURS: Record<string, (m: string) => string> = {
  messageLisible,
  texteSansReglage,
  humaniserTexte,
  readableError,
  messageEchec: (m) => messageEchec(new Error(m), "Repli."),
  messageErreur: (m) => messageErreur(new ApiError(500, m)),
  actionErrorText: (m) => actionErrorText(new ApiError(500, m), "appliquer"),
  "case en échec": (m) => detailCellule(cellule("ECHEC", m)) ?? "",
  "case en cours": (m) => detailCellule(cellule("EN_COURS", m)) ?? "",
  "info-bulle": (m) => texteInfoCellule(cellule("EN_COURS", m)),
};
const PREFIXES = ["", "Nouvelle tentative prévue : ", "Dernière tentative en échec : ", "Essai 1 sur 3 : "];
const INTERNE = /[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|\.env\b|docs\/|\.md\b|npm run|setup-token/;

const source = (fichier: string) => readFileSync(new URL(`../../../lib/${fichier}`, import.meta.url), "utf8");

describe("messages réels du serveur : la cause reste, le nom interne disparaît", () => {
  it.each(CITANT_UN_REGLAGE)("%s : %s", (fichier, message, attendue) => {
    const cause = new RegExp(attendue.source, "i"); // pas de majuscule après « … : »
    expect(source(fichier)).toContain(message.slice(0, 16));
    for (const [nom, reformuler] of Object.entries(REFORMULATEURS)) {
      for (const prefixe of PREFIXES) {
        const sortie = reformuler(prefixe + message);
        expect(sortie, nom).not.toMatch(INTERNE);
        expect(sortie, nom).not.toMatch(/du serveur du serveur|\(\s*\)|\s[.,]|\.\./);
        // `s` : l'info-bulle ajoute le statut et la date autour de la phrase.
        expect(sortie.split("\n").some((l) => cause.test(l)) || cause.test(sortie.slice(prefixe.length)), `${nom} : ${sortie}`).toBe(true);
        expect(sortie, nom).toContain(prefixe.trim());
      }
    }
  });

  it.each(DEJA_LISIBLES)("%s : inchangé : %s", (fichier, message) => {
    expect(source(fichier)).toContain(message);
    for (const [nom, reformuler] of Object.entries(REFORMULATEURS)) expect(reformuler(message), nom).toContain(message);
  });

  it("message tronqué par le serveur au milieu de la phrase : la cause est encore reconnue", () => {
    expect(messageLisible("Nouvelle tentative prévue : Google a refusé la clé du compte de service (clé supprimée, illis…")).toMatch(/^Nouvelle tentative prévue : Google a refusé l'accès à Search Console/);
  });
  it("ce qui suit le message connu est conservé, et nettoyé lui aussi", () => {
    expect(texteSansReglage("GSC_CREDENTIALS est illisible. Voir GITHUB_TOKEN.")).toMatch(/clé du compte de service est illisible\. Prévenez .* Voir un réglage du serveur\.$/);
  });
});

/** Causes libres (messages de Claude, d'un outil ou du réseau) : la phrase reste, codes d'erreur compris. Sorties exactes. */
const MAINTENANT = new Date("2026-12-28T05:20:00Z");
const CAUSES_LIBRES: [string, string][] = [
  [
    retryScheduledLine(1, "Claude a signalé une erreur : npm ci a échoué (network error).", MAINTENANT).lastError,
    "Nouvelle tentative automatique 1/2 vers 05:30 UTC après un échec passager : Claude a signalé une erreur : la commande d'installation a échoué (network error).",
  ],
  [
    huskyMessage("npm ci a échoué (code 1)"),
    "Le contrôle de qualité du dépôt (husky, avant commit) a refusé la modification de Claude : la commande d'installation a échoué (code 1). Corrigez la cause dans le dépôt (lint, types ou tests), puis réessayez.",
  ],
  [
    "Claude a signalé une erreur : la variable CLAUDE_CODE_OAUTH_TOKEN est refusée (authentication failed).",
    "Claude a signalé une erreur : un réglage du serveur est refusé (authentication failed).",
  ],
  [
    "Claude a signalé une erreur : le build échoue car NEXT_PUBLIC_SITE_URL est absente.",
    "Claude a signalé une erreur : le build échoue car un réglage du serveur est absent.",
  ],
  [
    "PageSpeed n'a pas pu analyser cette page (code 500) : Lighthouse returned error: NO_FCP. The page did not paint any content.",
    "PageSpeed n'a pas pu analyser cette page (code 500) : Lighthouse returned error: NO_FCP. The page did not paint any content.",
  ],
  ["Navigation impossible : net::ERR_NAME_NOT_RESOLVED", "Navigation impossible : net::ERR_NAME_NOT_RESOLVED"],
];

describe("message non reconnu : sa phrase, donc sa cause, est gardée", () => {
  it.each(CAUSES_LIBRES)("%s", (message, attendu) => {
    for (const [nom, reformuler] of Object.entries(REFORMULATEURS)) expect(reformuler(message), nom).toContain(attendu);
    expect(messageLisible(message)).toBe(attendu);
  });

  it.each([
    ["Vérifiez la variable d'environnement NOUVEAU_REGLAGE_KEY du serveur.", "Vérifiez un réglage du serveur."],
    ["La variable FOO_URL est requise", "Un réglage du serveur est requis"],
    ["FOO_CLIENT_ID / FOO_CLIENT_SECRET manquants dans .env (voir docs/FOO.md).", "Des réglages du serveur manquants dans le fichier de réglages."],
    ["process.env.NEXT_PUBLIC_X est vide, `secrets.DEPLOY_KEY` aussi", "Un réglage du serveur est vide, un réglage du serveur aussi"],
    ["Vérifiez la clé NOUVEAU_SERVICE_KEY", "Vérifiez la clé"],
    ["Lisez docs/seo/GUIDE.md puis apps/web/.env.local", "Lisez la documentation d'installation puis le fichier de réglages"],
    ["Erreur du fichier .env du serveur", "Erreur du fichier de réglages du serveur"],
    ["npm ci a échoué. Le « npm run lint » aussi.", "La commande d'installation a échoué. La commande « lint » aussi."],
  ])("remplacement sur place : %s", (message, attendu) => {
    expect(messageLisible(message)).toBe(attendu);
  });

  it("un code d'erreur, un code d'état, une adresse ou un chemin ne sont pas des réglages", () => {
    for (const m of [
      "read ECONNRESET",
      "INVALID_API_KEY (HTTP 401)",
      "ERR_INVALID_URL",
      "Étape PR_OPEN atteinte (SCOPE_CREEP)",
      "Page https://exemple.fr/FAQ_PAGE?x=AB_KEY introuvable",
      "voir /FAQ_URL et acme/SITE_KEY",
    ])
      expect(messageLisible(m)).toBe(m);
  });

  it("chaque réglage de .env.example est reconnu", () => {
    const exemple = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
    const noms = [...exemple.matchAll(/^#?\s*([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)=/gm)].map((m) => m[1]);
    expect(noms.length).toBeGreaterThan(20);
    for (const nom of noms) expect(messageLisible(`Échec : ${nom} absent.`)).toBe("Échec : un réglage du serveur absent.");
  });

  it("Gmail non configuré à l'envoi : ni répétition, ni majuscule après les deux-points", () => {
    const gmail = "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET manquants dans .env (voir docs/GMAIL_SETUP.md).";
    expect(messageLisible(`Envoi impossible : ${gmail}`)).toBe("Envoi impossible : Gmail n'est pas configuré sur le serveur. Prévenez la personne qui le gère.");
    expect(messageLisible(`Essai 1 sur 3 : ${gmail}`)).toBe("Essai 1 sur 3 : l'envoi par Gmail n'est pas configuré sur le serveur. Prévenez la personne qui le gère.");
  });

  it("Gmail non configuré, texte actuel du serveur : même sortie qu'avec l'ancien", () => {
    const gmail = "Réglage du serveur manquant : identifiants Google (voir docs/GMAIL_SETUP.md).";
    expect(source("email/gmail.ts")).toContain(gmail);
    expect(messageLisible(gmail)).toBe("L'envoi par Gmail n'est pas configuré sur le serveur. Prévenez la personne qui le gère.");
    expect(messageLisible(`Envoi impossible : ${gmail}`)).toBe("Envoi impossible : Gmail n'est pas configuré sur le serveur. Prévenez la personne qui le gère.");
    expect(messageLisible(`Essai 1 sur 3 : ${gmail}`)).toBe("Essai 1 sur 3 : l'envoi par Gmail n'est pas configuré sur le serveur. Prévenez la personne qui le gère.");
  });
});
