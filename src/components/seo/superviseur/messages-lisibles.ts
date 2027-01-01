/**
 * Messages du serveur rendus lisibles pour l'utilisateur (pur). Les messages reconnus par leur texte (sources citées ci-dessous) sont
 * reformulés où qu'ils se trouvent dans la phrase. Tout autre message GARDE sa phrase, donc sa cause : seuls les noms de
 * réglage, le fichier .env, les documents et les commandes y sont remplacés sur place par des mots neutres.
 * Trois entrées : `messageLisible` (message d'erreur), `messageEchec` (échec d'une requête, avec repli propre à l'écran) et
 * `texteSansReglage` (phrase d'information).
 */
export const MESSAGE_ERREUR_SANS_DETAIL = "Une erreur est survenue.";
const A_REGLER = "à régler par la personne qui installe l'application.";
const PREVENIR = "Prévenez la personne qui gère le serveur.";
export const MESSAGE_IA_NON_CONFIGUREE = `L'IA du chat n'est pas configurée\u00a0: l'accès au service d'IA est ${A_REGLER}`;
const IA_ABSENTE = `L'IA n'est pas configurée\u00a0: l'accès au service d'IA est ${A_REGLER}`;
const CLE_REFUSEE = `Le service d'IA a refusé la clé d'accès\u00a0: ${A_REGLER}`;
const ADRESSE_INVALIDE = `L'adresse du service d'IA n'est pas valide\u00a0: ${A_REGLER}`;
const ABONNEMENT = `L'abonnement Claude n'est pas configuré\u00a0: aucune tâche IA n'est lancée. À régler par la personne qui installe l'application.`;
const GITHUB = `L'accès à GitHub n'est pas configuré\u00a0: ${A_REGLER}`;
const MODELE = `Le modèle d'IA choisi pour le chat n'est pas reconnu\u00a0: ${A_REGLER}`;
const POSITIONS_ABSENTS = `Les identifiants DataForSEO (service de relevé des positions) ne sont pas renseignés\u00a0: ${A_REGLER}`;
const POSITIONS_REFUSES = `DataForSEO (service de relevé des positions) a refusé les identifiants\u00a0: ${A_REGLER}`;
const FUSION = `L'autorisation de fusion (mise en ligne) n'est pas configurée sur le serveur\u00a0: ${A_REGLER}`;
const BING = `La clé d'accès à Bing Webmaster Tools n'est pas configurée\u00a0: ${A_REGLER}`;
const BING_REFUSEE = `Bing a refusé l'accès à Bing Webmaster Tools\u00a0: la clé d'accès est fausse ou a été remplacée. ${PREVENIR}`;
const PAGESPEED = `La clé d'accès à PageSpeed (mesure de vitesse) n'est pas configurée\u00a0: ${A_REGLER}`;
const PAGESPEED_QUOTA = `Le quota de PageSpeed (mesure de vitesse) est atteint\u00a0: il est réduit tant qu'aucune clé d'accès n'est renseignée. La série reprendra plus tard. Pour un quota plus large, prévenez la personne qui gère le serveur.`;
const PAGESPEED_REDUIT = `Aucune clé d'accès à PageSpeed n'est renseignée\u00a0: les mesures fonctionnent, mais avec un quota réduit. Pour l'élargir, prévenez la personne qui gère le serveur.`;
// Le même texte du serveur sert à Search Console et à Google Analytics (src/lib/seo/ga4.ts) : les deux sont nommés.
const GOOGLE_REFUSE = `Google a refusé l'accès à Search Console (ou à Analytics)\u00a0: la clé du compte de service est refusée ou illisible. ${PREVENIR}`;
const GOOGLE_ILLISIBLE = `L'accès à Google (Search Console, Analytics) est impossible\u00a0: la clé du compte de service est illisible. ${PREVENIR}`;
const GOOGLE_ABSENT = `Search Console n'est pas configuré sur le serveur\u00a0: la clé du compte de service Google manque. ${PREVENIR}`;
const GMAIL = "L'envoi par Gmail n'est pas configuré sur le serveur. Prévenez la personne qui le gère.";
const CHIFFREMENT = `Les identifiants enregistrés ne peuvent pas être lus\u00a0: la clé de chiffrement du serveur est absente ou incorrecte, ou les données sont abîmées. ${PREVENIR}`;
const UMAMI_INJOIGNABLE = `Umami (mesure des visites) est injoignable\u00a0: il est arrêté, ou son adresse est mal réglée. ${PREVENIR}`;
const UMAMI_REFUSE = `Umami (mesure des visites) a refusé l'identifiant ou le mot de passe. ${PREVENIR}`;
const NAVIGATEUR_ABSENT = `Le navigateur du serveur (Chromium), nécessaire à cette opération, est introuvable. ${PREVENIR}`;
const NAVIGATEUR_EN_PANNE = `Le navigateur du serveur (Chromium), nécessaire à cette opération, n'a pas pu démarrer. ${PREVENIR}`;
const VISIBILITE_PARTIELLE = `Partiel\u00a0: un modèle d'IA est indisponible chez le fournisseur, les autres ont répondu. Attendez son retour puis lancez un nouveau relevé, ou faites-le retirer par la personne qui installe l'application.`;
const VISIBILITE_MODELE_RETIRE = `Relevé partiel\u00a0: un modèle d'IA n'existe plus chez le fournisseur. Les réponses obtenues et leurs coûts sont conservés. Créez un nouveau relevé avec les modèles disponibles.`;
const VISIBILITE_SANS_REPONSE = `Aucun modèle d'IA n'a répondu\u00a0: au moins un n'existe plus chez le fournisseur. La liste des modèles est ${A_REGLER} Créez ensuite un nouveau relevé.`;

/** [début du message, sa fin (à défaut, ou si le serveur l'a tronqué : jusqu'au bout du texte), reformulation]. */
const CONNUS: readonly [debut: RegExp, fin: RegExp | null, lisible: string][] = [
  // src/lib/seo/chat/moteur-logique.ts (MESSAGES_MOTEUR.IA_NON_CONFIGUREE)
  [/L'IA n'est pas configurée sur le serveur \(clé ANTHROPIC_API_KEY ou OPENROUTER_API_KEY absente\)/, /absente\)/, MESSAGE_IA_NON_CONFIGUREE],
  // src/lib/seo/ai-visibility/{quote,runner}.ts, writing/brief-quote.ts (relevé et brief, sans rapport avec le chat)
  [/L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY (?:pour|dans le fichier \.env du serveur\. )/, /pour lancer un relevé|pour construire un brief|du serveur/, IA_ABSENTE],
  // src/lib/seo/ai/anthropic-client.ts (MESSAGE_ANTHROPIC_NON_CONFIGURE), ai/client.ts (NOT_CONFIGURED_MESSAGE)
  [/L'IA n'est pas configurée : ajoutez la clé (?:ANTHROPIC_API_KEY|OPENROUTER_API_KEY)\b/, /redémarrez l'application/, MESSAGE_IA_NON_CONFIGUREE],
  // src/lib/seo/ai/anthropic-erreurs.ts (MESSAGE_CLE), ai/errors.ts (statut 401)
  [/Anthropic a refusé la clé : vérifiez ANTHROPIC_API_KEY\b/, /redémarrez l'application/, CLE_REFUSEE],
  [/Le fournisseur d'IA a refusé la clé : vérifiez OPENROUTER_API_KEY\b/, /du serveur/, CLE_REFUSEE],
  // src/lib/seo/ai/client.ts, ai/anthropic-client.ts (adresse de base invalide)
  [/La variable (?:OPENROUTER|ANTHROPIC)_BASE_URL du fichier \.env du serveur n'est pas une adresse/, /retirez-la/, ADRESSE_INVALIDE],
  // src/lib/seo/ai/anthropic-modeles.ts (modèle inconnu)
  [/Le modèle du chat « .*? » \(variable SEO_CHAT_MODEL\)/, null, MODELE],
  // src/lib/seo/autopilote/authentification.ts (NOT_READY_MESSAGE)
  [/L'abonnement Claude n'est pas configuré alors que le mode abonnement est requis/, /MC_CLAUDE_SUBSCRIPTION_READY=1/, ABONNEMENT],
  // src/lib/seo/superviseur/github.ts (jeton absent)
  [/Aucun jeton GitHub \([A-Z_]+\) n'est configuré côté serveur/, /côté serveur/, GITHUB],
  // src/lib/dataforseo/errors.ts (DataForSeoNotConfiguredError), seo/competitors-labs.ts, seo/rank-collect.ts, lib/seo-keywords.ts
  [/Les identifiants DataForSEO ne sont pas renseignés : ajoutez DATAFORSEO_LOGIN\b/, /redémarrez le dashboard/, POSITIONS_ABSENTS],
  [/DataForSEO n'est pas configuré : ajoutez DATAFORSEO_LOGIN\b/, /redémarrez le dashboard/, POSITIONS_ABSENTS],
  // src/lib/dataforseo/errors.ts (translateApiError, statut 401)
  [/DataForSEO a refusé les identifiants : vérifiez DATAFORSEO_LOGIN\b/, /compte DataForSEO\)/, POSITIONS_REFUSES],
  // src/lib/seo/autopilote/fusion.ts, fusion-rapport.ts (jeton de fusion absent)
  [/Aucun jeton de fusion (?:n'est configuré côté serveur )?\(GITHUB_MERGE_TOKEN\)/, /(?=\.(?:\s|$))/, FUSION],
  // src/lib/seo/ai/anthropic-erreurs.ts (statut 404)
  [/Anthropic ne connaît pas le modèle demandé \(404\) : vérifiez SEO_CHAT_MODEL\b/, /SEO_CHAT_MODEL/, MODELE],
  // src/lib/seo/bing/sync.ts (clé absente), src/lib/bing/client.ts (clé refusée)
  [/La clé d'API Bing Webmaster Tools n'est pas configurée sur le serveur \(BING_WEBMASTER_API_KEY\)/, /API_KEY\)/, BING],
  [/Bing a refusé la clé d'API : vérifiez BING_WEBMASTER_API_KEY\b/, /remplace l'ancienne\)/, BING_REFUSEE],
  // src/lib/seo/superviseur/centre/lanceurs/vitesse.ts (MESSAGE_CLE_PAGESPEED_ABSENTE), seo/speed/pagespeed-client.ts
  [/Clé PageSpeed absente : renseignez PAGESPEED_API_KEY\b/, /sur le serveur/, PAGESPEED],
  [/Le quota PageSpeed est atteint\. Renseignez la variable d'environnement PAGESPEED_API_KEY\b/, /reprendra plus tard/, PAGESPEED_QUOTA],
  [/Aucune clé PageSpeed n'est renseignée : les mesures fonctionnent, mais avec un quota réduit/, /PAGESPEED_API_KEY du serveur/, PAGESPEED_REDUIT],
  // src/lib/gsc.ts (clé du compte de service refusée ou illisible), seo/sites-sources.ts
  [/Google a refusé la clé du compte de service\b/, /dans GSC_CREDENTIALS/, GOOGLE_REFUSE],
  [/GSC_CREDENTIALS est illisible\b/, /encodage base64\)|illisible(?=\.)/, GOOGLE_ILLISIBLE],
  // src/lib/seo/gsc-refusals.ts, seo/changement-propriete-gsc.ts, lib/seo-audits.ts (clé absente)
  [/Search Console n'est pas configuré sur (?:ce|le) serveur \(GSC_CREDENTIALS(?: manquant)?\)/, /(?=\.(?:\s|$))/, GOOGLE_ABSENT],
  [/Aucun accès Search Console configuré \(GSC_CREDENTIALS absent\)/, /absent\)/, GOOGLE_ABSENT],
  // src/lib/email/gmail.ts (connexion Google non configurée) ; la première forme est l'ancien texte, encore enregistré en base
  [/(?:GOOGLE_CLIENT_ID \/ GOOGLE_CLIENT_SECRET manquants dans \.env|Réglage du serveur manquant : identifiants Google) \(voir docs\/GMAIL_SETUP\.md\)/, /\.md\)/, GMAIL],
  // src/lib/crypto.ts (identifiants chiffrés : WordPress, comptes e-mail)
  [/ENCRYPTION_KEY (?:manquante\. Génère-la|invalide : )/, null, CHIFFREMENT],
  [/Déchiffrement impossible : mauvaise ENCRYPTION_KEY\b/, /données corrompues/, CHIFFREMENT],
  // src/lib/umami.ts
  [/Umami est injoignable \(.*?\)\. Vérifie qu'il tourne et que UMAMI_URL\b/, /est correcte/, UMAMI_INJOIGNABLE],
  [/Umami a refusé l'identifiant ou le mot de passe \(UMAMI_USERNAME\b/, /UMAMI_PASSWORD\)/, UMAMI_REFUSE],
  // src/lib/seo/audit/render-path.ts, audit/render.ts, reports/pdf/launcher.ts (Chromium)
  [/Le rendu JavaScript est activé pour ce site, mais Chromium est introuvable\b/, /installez Chromium/, `Le rendu JavaScript est activé pour ce site, mais le navigateur du serveur (Chromium) est introuvable. Désactivez ce rendu dans les réglages d'audit, ou prévenez la personne qui gère le serveur.`],
  [/La production du PDF demande Chromium, introuvable sur ce serveur\b/, /AUDIT_CHROMIUM_PATH\)/, NAVIGATEUR_ABSENT],
  [/Le navigateur Chromium n'a pas pu démarrer\. Vérifiez\b/, /AUDIT_CHROMIUM_PATH/, NAVIGATEUR_EN_PANNE],
  // src/lib/seo/superviseur/centre/suivi-runs.ts (MESSAGE_VISIBILITE_PARTIELLE)
  [/Partiel : un modèle est indisponible chez le fournisseur, les autres ont répondu\./, /lancez un nouveau relevé/, VISIBILITE_PARTIELLE],
  // src/lib/seo/ai-visibility/runner.ts (modèle refusé définitivement : avec ou sans réponse des autres)
  [/Relevé partiel : un modèle a été refusé définitivement \(HTTP 404\)\./, /ne sera pas relancé/, VISIBILITE_MODELE_RETIRE],
  [/Aucun modèle n'a répondu : au moins un a été refusé définitivement \(HTTP 404\)\./, /ne sera pas relancé/, VISIBILITE_SANS_REPONSE],
];

/**
 * Variable d'environnement, reconnue à sa forme (terminaison ou début habituels) ou à son nom (.env.example). Tout autre mot en
 * MAJUSCULES_AVEC_SOULIGNÉS reste tel quel : c'est souvent le code d'erreur d'un outil (NO_FCP, ERR_NAME_NOT_RESOLVED), donc la cause.
 */
const REGLAGE = /^(?:NEXT_PUBLIC|MC)_|_(?:KEY|TOKEN|LOGIN|USERNAME|PASSWORD|SECRET|CREDENTIALS|ID|SID|URL|PATH|DIR|INSTANCE|PROVIDER|MODELS?|READY|ENABLED|USD)$/;
const AUTRES_REGLAGES = new Set([
  "ANTHROPIC_API_VERSION", "AUTH_2FA", "CHAT_EFFORT", "CHAT_FOURNISSEUR", "EVENT_TIMEZONE", "INITIAL_SYNC_DAYS", "INITIAL_SYNC_MAX_MESSAGES", "NODE_ENV",
  "SEO_COMPETITOR_HISTORY_AUTO", "SEO_MAX_KEYWORDS_PER_SITE", "SYNC_INTERVAL_SECONDS", "TWILIO_WHATSAPP_FROM", "VIP_SENDERS", "WHATSAPP_TO",
]);
const CODE_ERREUR = /^(?:ERR|ERROR|NO|NOT|INVALID|MISSING|UNKNOWN|EXPIRED|BAD|WRONG|DUPLICATE|FOREIGN|PRIMARY|UNIQUE)_/;
const estReglage = (nom: string) => !CODE_ERREUR.test(nom) && (REGLAGE.test(nom) || AUTRES_REGLAGES.has(nom));
/** Codes d'état de l'application ajoutés entre parenthèses par le serveur : la phrase dit déjà la même chose. */
const CODES_REDONDANTS = new Set(["VERIFIER_REFUSED"]);

/** Nom en majuscules, isolé : jamais un morceau d'adresse, de chemin ou de clé (« /FAQ_PAGE »). */
const BRUT = "[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+";
const NOM = `(?<![\\w/.@=-])(?:\\$\\{?)?(?:(?:process\\.|import\\.meta\\.)?env\\.|secrets\\.)?${BRUT}\\}?`;
const NOMS = `${NOM}(?:\\s*(?:,|/|\\bet\\b|\\bou\\b)\\s*${BRUT})*(?![\\w/@-])`;
const DOCUMENT = "(?:[\\w.-]+/)*\\bdocs/[\\w./-]*\\.md\\b";
const ENV = "(?<![\\w-])(?:[\\w.-]*/)*\\.env(?:\\.[a-z]\\w*)*\\b";
const nomsDe = (texte: string) => texte.match(new RegExp(BRUT, "g")) ?? [];

/** Parenthèse qui ne contient que des réglages, un code redondant ou un renvoi à un document : elle s'enlève sans rien perdre. */
const PARENTHESE = new RegExp(`\\s*\\(((?:variables? |clé )?${NOMS}(?: (?:absent|manquant)e?s?)?|(?:voir )?${DOCUMENT})\\)`, "g");
const sansParentheses = (texte: string) => texte.replace(PARENTHESE, (tout, dedans: string) => (nomsDe(dedans).every((n) => estReglage(n) || CODES_REDONDANTS.has(n)) ? "" : tout));

const AVEC_DEVANT = new RegExp(`((?:(?:[Ll][ae]s?|[Uu]ne|[Dd]es) )?[Vv]ariables?(?: d'environnement)? |(?:clés?|jetons?|identifiants?) )?(\`?)(${NOMS})\\2`, "g");
function sansNoms(texte: string): string {
  return texte.replace(AVEC_DEVANT, (tout, devant: string | undefined, _guillemet: string, noms: string) => {
    const liste = nomsDe(noms);
    if (!liste.some(estReglage)) return tout;
    if (!liste.every(estReglage)) return tout.replace(new RegExp(BRUT, "g"), (n) => (estReglage(n) ? "un réglage du serveur" : n));
    // « la clé GSC_KEY » : le mot qui précède dit déjà de quoi il s'agit.
    if (devant && !/variable/i.test(devant)) return devant.trimEnd();
    return liste.length > 1 ? "des réglages du serveur" : "un réglage du serveur";
  });
}

/** « la variable X est refusée » devient « un réglage du serveur est refusé » : le mot suivant s'accorde. */
const accorder = (texte: string) =>
  texte.replace(/(réglages? du serveur (?:(?:est|sont|était|semble|n'est pas|ne sont pas) )?)([a-zéèê]+?)(ée|ante|ente|ecte|ide|ise)(s?)(?![\wéèê])/g, (tout, avant: string, racine: string, fin: string, pluriel: string) =>
    /^(?:val|inval)$/.test(racine) || racine + fin === "vide" ? tout : `${avant}${racine}${fin.slice(0, -1)}${pluriel && !fin.endsWith("se") ? "s" : ""}`,
  );

const DEVANT_FICHIER: Record<string, string> = { du: "du", de: "du", au: "au", à: "au", un: "un" };
/** Remplace sur place réglages, fichier .env, documents et commandes par des mots neutres ; tout le reste, dont la cause, est conservé. */
function nettoyer(texte: string): string {
  return sansParentheses(texte)
    .split(/(https?:\/\/[^\s)»]+)/)
    .map((bout, i) =>
      i % 2 === 1
        ? bout
        : accorder(sansNoms(bout))
            .replace(new RegExp(`(?:\\b(d)u fichier |\\ble fichier )?\`?${DOCUMENT}\`?`, "g"), (_t, du?: string) => `${du ? "de " : ""}la documentation d'installation`)
            .replace(new RegExp(`(?:(?<![\\wà])(du|de|au|à|un|les?|des) )?(?:fichiers? )?\`?${ENV}\`?`, "g"), (_t, article?: string) => `${DEVANT_FICHIER[article ?? ""] ?? "le"} fichier de réglages`)
            .replace(/(?:\b[Ll](?:a commande|a|e) )?(?:« ?npm (?:ci|install) ?»|`npm (?:ci|install)`|\bnpm (?:ci|install)\b)/g, "la commande d'installation")
            .replace(/(?:\b[Ll](?:a commande|a|e) )?(?:« ?npm run ([\w:.-]*\w) ?»|`npm run ([\w:.-]*\w)`|\bnpm run ([\w:.-]*\w))/g, (_t, a?: string, b?: string, c?: string) => `la commande « ${a ?? b ?? c} »`)
            .replace(/(?:\b[Ll](?:a commande|a|e) )?`?(?:\bclaude )?\bsetup-token\b`?/g, "la commande de connexion de Claude"),
    )
    .join("")
    .replace(/\b(du|au) la commande\b/g, (_t, mot: string) => `${mot === "du" ? "de" : "à"} la commande`)
    .replace(/(réglages?(?: du serveur)?) (?:du|sur le|côté) serveur\b/g, (_t, r: string) => (r.endsWith("serveur") ? r : `${r} du serveur`))
    .replace(/(^|[.!?…] )(un|des|la|le)(?= (?:réglages? du serveur|commande (?:d'installation|de connexion|«)|documentation d'installation|fichier de réglages))/g, (_t, avant: string, mot: string) => `${avant}${mot[0].toUpperCase()}${mot.slice(1)}`);
}

/** Remplace le premier message connu trouvé dans le texte ; ce qui l'entoure est nettoyé et conservé. Rien si aucun n'est reconnu. */
function reformuler(message: string): string | undefined {
  for (const [debut, fin, connu] of CONNUS) {
    const m = debut.exec(message);
    if (!m) continue;
    const reste = message.slice(m.index);
    const f = fin?.exec(reste);
    let apres = f ? reste.slice(f.index + f[0].length) : "";
    // La reformulation finit déjà par un point.
    apres = apres.replace(/^\s*[.…]/, "");
    const avant = nettoyer(message.slice(0, m.index));
    let lisible = connu;
    // « Envoi impossible : L'envoi par Gmail… » : sans répétition ; et pas de majuscule après deux-points.
    if (connu === GMAIL && /envoi impossible\s*:\s*$/i.test(avant)) lisible = connu.replace("L'envoi par Gmail", "Gmail");
    else if (/:\s*$/.test(avant)) lisible = connu.replace(/^(?:L'|L[ea]s? |Aucune? |Relevé |Partiel)/, (mot) => mot.toLowerCase());
    return `${avant}${lisible}${apres.trim() ? ` ${texteSansReglage(apres.trim())}` : ""}`;
  }
  return undefined;
}

/** Message d'erreur : la phrase du serveur, donc sa cause, est toujours conservée ; le générique ne sert que s'il n'y a pas de message. */
export function messageLisible(message: string): string {
  return message.trim() ? texteSansReglage(message) : MESSAGE_ERREUR_SANS_DETAIL;
}

/** Échec d'une requête : message du serveur rendu lisible, ou `repli` (propre à l'écran) s'il n'y a rien de lisible à dire. */
export function messageEchec(err: unknown, repli: string): string {
  // Coupure du réseau ou réponse illisible : le navigateur n'en donne qu'un texte technique en anglais.
  const technique = err instanceof TypeError || err instanceof SyntaxError;
  const brut = err instanceof Error && !technique ? err.message.trim() : "";
  return brut ? messageLisible(brut) : repli;
}

/** Phrase du serveur (journal, historique, cause) : reformulée si elle est connue ; sinon seuls les noms internes sont remplacés sur place. */
export function texteSansReglage(texte: string): string {
  return reformuler(texte) ?? nettoyer(texte);
}
