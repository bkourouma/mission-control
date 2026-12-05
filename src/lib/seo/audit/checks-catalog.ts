/**
 * Catalogue des contrôles de l'audit technique.
 *
 * Les identifiants sont STABLES : ils sont stockés en base (problèmes, réglages par site). Ne jamais en renommer un ;
 * pour retirer un contrôle, le laisser ici et le désactiver côté logique. Le moteur de contrôles écrit la logique de chaque contrôle,
 * les écrans affichent libellés et explications. Les textes sont au vouvoiement.
 *
 * Niveaux par défaut : seules les Erreurs comptent dans le score de santé (modèle Ahrefs) ; on ne met donc en Erreur
 * que ce qui est objectivement cassé ou bloque l'indexation. Le subjectif reste en Avertissement ou en Remarque.
 */
import { AUDIT_REPORT_IDS, type AuditReportId, type AuditSeverity } from "./types";

/** Données que la logique d'un contrôle doit avoir à disposition en plus des colonnes de la page. */
export type AuditCheckNeed = "links" | "sitemap" | "robots-txt" | "https" | "render" | "pagespeed";

export interface AuditCheckDef {
  /** Identifiant stable en kebab-case, stocké en base. */
  id: string;
  report: AuditReportId;
  defaultSeverity: AuditSeverity;
  /** Court, au présent. */
  label: string;
  /** Pourquoi c'est un problème. */
  explanation: string;
  /** Comment corriger. */
  howToFix: string;
  /** « page » : le problème porte sur une page ; « site » : sur le site entier (robots.txt, certificat…). */
  scope: "page" | "site";
  /** Seuils par défaut, éditables plus tard. */
  params?: Record<string, number>;
  needs?: AuditCheckNeed[];
  /** Contrôle de répartition : ne crée aucun AuditIssue comptée, n'entre ni dans les compteurs ni dans le top 10 ; sert aux répartitions de rapport. */
  informational?: boolean;
}

export interface AuditReportDef {
  id: AuditReportId;
  label: string;
  description: string;
}

export const AUDIT_REPORTS: readonly AuditReportDef[] = [
  { id: "exploration", label: "Exploration", description: "Codes HTTP, redirections, profondeur des pages et cohérence avec le sitemap." },
  { id: "robots", label: "Robots.txt", description: "Présence et validité du fichier robots.txt, pages bloquées et robots, y compris ceux des moteurs IA." },
  { id: "https", label: "HTTPS", description: "Certificat, redirection de HTTP vers HTTPS et contenu mixte." },
  { id: "international", label: "International", description: "Balises hreflang et langue déclarée des pages." },
  { id: "performance", label: "Performance", description: "Temps de réponse HTML, poids des pages et de leurs ressources, mesures PageSpeed." },
  { id: "maillage", label: "Maillage interne", description: "Liens entrants et sortants, liens cassés, pages orphelines et force interne des pages." },
  { id: "contenu", label: "Contenu et balises", description: "Titres, descriptions, H1, canonique, indexation, contenu faible ou en double, textes alternatifs." },
  { id: "balisage", label: "Balisage", description: "Données structurées détectées sur les pages, avec contrôle des propriétés requises et recommandées." },
];

type Opts = { params?: Record<string, number>; needs?: AuditCheckNeed[]; informational?: boolean };
const E = "ERROR", W = "WARNING", N = "NOTICE";

function def(id: string, report: AuditReportId, defaultSeverity: AuditSeverity, scope: "page" | "site", label: string, explanation: string, howToFix: string, opts: Opts = {}): AuditCheckDef {
  return { id, report, defaultSeverity, scope, label, explanation, howToFix, ...opts };
}

export const AUDIT_CHECKS: readonly AuditCheckDef[] = [
  // ───────────── Exploration ─────────────
  // verifiable : statusCode entre 400 et 499.
  def("page-http-4xx", "exploration", E, "page", "Pages en erreur 4xx", "Une page qui répond par une erreur 4xx (introuvable, interdite…) est inutilisable pour les visiteurs et pour les moteurs, et les liens qui y mènent sont perdus.", "Rétablissez la page, ou redirigez son adresse vers la page la plus proche par une redirection 301, puis corrigez les liens qui y mènent."),
  // verifiable : statusCode entre 500 et 599.
  def("page-http-5xx", "exploration", E, "page", "Pages en erreur 5xx", "Une erreur serveur 5xx signale un dysfonctionnement ; si elle dure, les moteurs réduisent la fréquence d'exploration et peuvent retirer la page de leur index.", "Consultez les journaux du serveur pour identifier la cause, corrigez-la, puis relancez l'audit pour vérifier que la page répond de nouveau."),
  // verifiable : statusCode nul (délai dépassé, connexion refusée, DNS) alors que la page est liée ou dans le sitemap.
  def("page-no-response", "exploration", E, "page", "Pages sans réponse", "Le robot n'a obtenu aucune réponse (délai dépassé, connexion coupée) : les moteurs et les visiteurs rencontrent probablement le même blocage.", "Vérifiez que le serveur est stable et suffisamment rapide, et qu'aucun pare-feu ne coupe les connexions de façon intermittente."),
  // verifiable : statusCode 301 ou 308 en début de redirectChain.
  def("page-redirect-permanent", "exploration", W, "page", "Pages en redirection permanente (301)", "Une redirection permanente fait perdre un échange à chaque visite et dilue légèrement la transmission de popularité ; les liens internes ne devraient pas en dépendre.", "Mettez à jour les liens internes pour qu'ils pointent directement vers l'adresse finale."),
  // verifiable : statusCode 302, 303 ou 307 en début de redirectChain.
  def("page-redirect-temporary", "exploration", W, "page", "Pages en redirection temporaire (302)", "Une redirection temporaire indique aux moteurs de conserver l'ancienne adresse ; si le changement est définitif, la nouvelle adresse risque de ne pas être retenue.", "Si le déplacement est définitif, remplacez-la par une redirection permanente 301 ; sinon, supprimez le lien vers l'adresse redirigée."),
  // verifiable : longueur de redirectChain supérieure à maxHops.
  def("redirect-chain", "exploration", W, "page", "Chaînes de redirections", "Plusieurs redirections à la suite ralentissent le chargement et font perdre de la popularité ; les moteurs abandonnent après quelques sauts.", "Faites pointer l'adresse d'origine directement vers l'adresse finale, en une seule redirection.", { params: { maxHops: 1 } }),
  // verifiable : redirectChain revient sur une adresse déjà visitée.
  def("redirect-loop", "exploration", E, "page", "Boucles de redirection", "Des redirections qui se renvoient l'une à l'autre ne mènent jamais à une page : elle est inaccessible pour tous.", "Identifiez les règles de redirection en conflit (serveur, application, extension) et supprimez celle qui boucle."),
  // verifiable : redirectChain dont l'adresse finale a un statusCode 4xx, 5xx ou nul.
  def("redirect-to-error", "exploration", E, "page", "Redirections vers une page en erreur", "Une redirection qui aboutit à une erreur envoie visiteurs et moteurs dans une impasse.", "Redirigez l'adresse vers une page existante et pertinente, ou rétablissez la page de destination."),
  // verifiable : depth supérieure à maxDepth (clics depuis l'accueil).
  def("page-too-deep", "exploration", W, "page", "Pages trop profondes", "Une page à plus de trois clics de l'accueil reçoit peu de popularité interne et est explorée moins souvent.", "Reliez-la depuis une page plus proche de l'accueil (menu, page de catégorie, pages liées).", { params: { maxDepth: 3 }, needs: ["links"] }),
  // verifiable : URL du sitemap dont le statusCode est 4xx, 5xx ou nul.
  def("sitemap-url-error", "exploration", E, "page", "Pages du sitemap introuvables ou en erreur", "Le sitemap annonce aux moteurs des adresses qui ne fonctionnent pas, ce qui réduit leur confiance dans ce fichier.", "Retirez ces adresses du sitemap ou rétablissez les pages correspondantes.", { needs: ["sitemap"] }),
  // verifiable : URL du sitemap dont le statusCode est une redirection.
  def("sitemap-url-redirected", "exploration", W, "page", "Pages du sitemap redirigées", "Le sitemap devrait ne contenir que des adresses finales ; une adresse redirigée gaspille de l'exploration.", "Remplacez dans le sitemap l'adresse redirigée par son adresse finale.", { needs: ["sitemap"] }),
  // verifiable : URL du sitemap avec indexable faux à cause d'un noindex (robotsMeta ou xRobotsTag).
  def("sitemap-url-noindex", "exploration", E, "page", "Pages du sitemap en noindex", "Le sitemap demande l'indexation d'une page que sa directive noindex interdit d'indexer : les deux signaux se contredisent.", "Retirez la page du sitemap, ou supprimez la directive noindex si elle doit être indexée.", { needs: ["sitemap"] }),
  // verifiable : URL du sitemap avec blockedByRobots vrai.
  def("sitemap-url-blocked", "exploration", W, "page", "Pages du sitemap bloquées par robots.txt", "Le sitemap annonce une page que le fichier robots.txt interdit d'explorer ; les moteurs ne peuvent pas la lire.", "Retirez la page du sitemap, ou autorisez-la dans le fichier robots.txt.", { needs: ["sitemap", "robots-txt"] }),
  // verifiable : page indexable explorée avec inSitemap faux, alors qu'un sitemap existe.
  def("page-not-in-sitemap", "exploration", N, "page", "Pages explorées absentes du sitemap", "Une page indexable qui ne figure pas dans le sitemap est découverte plus lentement par les moteurs.", "Ajoutez-la au sitemap si elle doit être indexée ; sinon, indiquez-le par une directive noindex.", { needs: ["sitemap"] }),
  // verifiable : le sitemap est absent ou illisible (fait du site).
  def("sitemap-missing", "exploration", W, "site", "Sitemap absent ou illisible", "Sans sitemap, les moteurs dépendent uniquement des liens pour découvrir vos pages.", "Générez un sitemap XML, publiez-le à la racine du site et déclarez-le dans le fichier robots.txt.", { needs: ["sitemap"] }),
  // verifiable : nombre de paramètres de l'URL supérieur à maxParams.
  def("url-too-many-params", "exploration", N, "page", "URL avec trop de paramètres", "Les adresses chargées de paramètres multiplient les variantes d'une même page et se partagent mal.", "Simplifiez ces adresses ou limitez les paramètres aux seuls cas utiles, et déclarez la version de référence en canonique.", { params: { maxParams: 2 } }),
  // verifiable : longueur de l'URL supérieure à maxLength.
  def("url-too-long", "exploration", W, "page", "URL trop longues", "Les adresses très longues sont tronquées dans les résultats et difficiles à partager.", "Raccourcissez l'adresse en gardant les mots essentiels.", { params: { maxLength: 115 } }),
  // verifiable : l'URL contient des majuscules dans le chemin.
  def("url-uppercase", "exploration", N, "page", "URL avec majuscules", "Les adresses sont sensibles à la casse : une majuscule peut créer des doublons de la même page.", "Utilisez des adresses en minuscules et redirigez les variantes avec majuscules vers elles."),
  // verifiable : l'URL contient un trait de soulignement dans le chemin.
  def("url-underscore", "exploration", N, "page", "URL avec soulignés", "Les moteurs lisent mieux les tirets que les soulignés comme séparateurs de mots.", "Remplacez les soulignés par des tirets, avec une redirection 301 depuis l'ancienne adresse."),
  // verifiable : des adresses du site reçoivent des impressions sur 28 jours dans Search Console alors qu'aucune page de l'audit (url ou finalUrl) ne leur correspond ; muet si l'exploration est partielle ou sans données Search Console.
  def("gsc-known-not-crawled", "exploration", N, "site", "Pages connues de Google mais introuvables par l'exploration", "Ces adresses reçoivent des impressions dans Google alors que l'exploration ne les a trouvées ni par les liens du site ni dans le sitemap : elles sont peut-être orphelines ou anciennes, et risquent de se dégrader sans que vous le voyiez.", "Pour chaque adresse : si la page est utile, reliez-la depuis une page proche et ajoutez-la au sitemap ; si elle est obsolète, redirigez-la (301) vers la page la plus proche."),

  // ───────────── Robots.txt ─────────────
  // verifiable : le fichier robots.txt répond 404 ou est absent.
  def("robots-missing", "robots", W, "site", "Fichier robots.txt absent", "Sans fichier robots.txt, vous ne pouvez pas guider les robots ni déclarer votre sitemap à un seul endroit.", "Créez un fichier robots.txt à la racine du site, avec au minimum la déclaration du sitemap.", { needs: ["robots-txt"] }),
  // verifiable : lignes du robots.txt syntaxiquement invalides (directive inconnue, valeur manquante), erreur 5xx ou page HTML renvoyée.
  def("robots-invalid", "robots", W, "site", "Fichier robots.txt invalide", "Des lignes mal formées sont ignorées : les règles que vous pensez appliquer peuvent ne pas l'être.", "Corrigez la syntaxe (une directive par ligne, de la forme « Directive: valeur ») et testez-la.", { needs: ["robots-txt"] }),
  // verifiable : « Disallow: / » pour User-agent: * (ou Googlebot).
  def("robots-blocks-all", "robots", E, "site", "Robots.txt bloque tout le site", "Une règle « Disallow: / » interdit l'exploration de l'ensemble du site : il disparaîtra des résultats.", "Supprimez cette règle, ou restreignez-la aux seuls dossiers privés, hors période de préproduction.", { needs: ["robots-txt"] }),
  // verifiable : blockedByRobots vrai pour une page indexable présente dans le sitemap ou fortement liée (inlinks).
  def("robots-blocks-important-page", "robots", E, "page", "Pages importantes bloquées par robots.txt", "Une page du sitemap ou très liée en interne, interdite d'exploration, ne peut pas être lue ni bien classée.", "Retirez la règle qui la bloque dans le fichier robots.txt.", { params: { minInlinks: 3 }, needs: ["robots-txt", "sitemap"] }),
  // verifiable : blockedByRobots vrai (toute page).
  def("page-blocked-by-robots", "robots", N, "page", "Pages bloquées par robots.txt", "Ces pages ne sont pas explorées. C'est normal pour des zones privées, mais vérifiez qu'aucune page utile n'y figure.", "Contrôlez la liste ; si une page doit être visible, retirez la règle qui la bloque.", { needs: ["robots-txt"] }),
  // verifiable : aucune ligne Sitemap dans robots.txt.
  def("robots-sitemap-not-declared", "robots", W, "site", "Sitemap non déclaré dans robots.txt", "La déclaration dans robots.txt est la façon la plus simple de signaler le sitemap à tous les moteurs.", "Ajoutez une ligne « Sitemap: » suivie de l'adresse complète du sitemap.", { needs: ["robots-txt"] }),
  // verifiable : adresse Sitemap déclarée dans robots.txt dont le statusCode est 4xx, 5xx ou nul.
  def("robots-sitemap-unreachable", "robots", E, "site", "Sitemap déclaré dans robots.txt introuvable", "Le fichier robots.txt renvoie vers un sitemap inaccessible : les moteurs ne peuvent pas l'utiliser.", "Corrigez l'adresse déclarée ou publiez le sitemap à cet emplacement.", { needs: ["robots-txt", "sitemap"] }),
  // verifiable : robots.txt contient Crawl-delay.
  def("robots-crawl-delay", "robots", N, "site", "Délai d'exploration demandé (Crawl-delay)", "Cette directive ralentit certains robots et est ignorée par Google ; mal réglée, elle limite le nombre de pages explorées.", "Retirez-la, sauf si votre serveur a réellement besoin de ce ralentissement.", { needs: ["robots-txt"] }),
  // verifiable : taille du robots.txt supérieure à maxBytes.
  def("robots-too-large", "robots", W, "site", "Fichier robots.txt trop volumineux", "Google ignore le contenu au-delà de 500 Kio : des règles risquent de ne pas être lues.", "Regroupez et simplifiez les règles pour rester sous la limite.", { params: { maxBytes: 512000 }, needs: ["robots-txt"] }),
  // verifiable : GPTBot (OpenAI) interdit par robots.txt (groupe dédié ou *).
  def("robots-ai-gptbot-blocked", "robots", N, "site", "Robot GPTBot (OpenAI) bloqué", "Information : GPTBot ne peut pas explorer le site, qui ne sera pas utilisé pour l'entraînement des modèles d'OpenAI. C'est un choix, pas une erreur.", "Si vous souhaitez y apparaître, retirez la règle qui bloque GPTBot ; sinon, conservez-la.", { needs: ["robots-txt"] }),
  // verifiable : ClaudeBot (Anthropic) interdit par robots.txt.
  def("robots-ai-claudebot-blocked", "robots", N, "site", "Robot ClaudeBot (Anthropic) bloqué", "Information : ClaudeBot ne peut pas explorer le site. C'est un choix, pas une erreur.", "Si vous souhaitez y apparaître, retirez la règle qui bloque ClaudeBot ; sinon, conservez-la.", { needs: ["robots-txt"] }),
  // verifiable : PerplexityBot interdit par robots.txt.
  def("robots-ai-perplexitybot-blocked", "robots", N, "site", "Robot PerplexityBot bloqué", "Information : PerplexityBot ne peut pas explorer le site, qui risque de ne pas être cité dans ses réponses. C'est un choix, pas une erreur.", "Si vous souhaitez y apparaître, retirez la règle qui bloque PerplexityBot ; sinon, conservez-la.", { needs: ["robots-txt"] }),
  // verifiable : Google-Extended interdit par robots.txt.
  def("robots-ai-google-extended-blocked", "robots", N, "site", "Robot Google-Extended bloqué", "Information : le site est exclu de l'entraînement et des réponses génératives de Google (sans effet sur le classement classique). C'est un choix, pas une erreur.", "Retirez la règle qui bloque Google-Extended si vous souhaitez participer ; sinon, conservez-la.", { needs: ["robots-txt"] }),
  // verifiable : CCBot (Common Crawl) interdit par robots.txt.
  def("robots-ai-ccbot-blocked", "robots", N, "site", "Robot CCBot (Common Crawl) bloqué", "Information : CCBot, dont les données servent à entraîner de nombreux modèles, ne peut pas explorer le site. C'est un choix, pas une erreur.", "Retirez la règle qui bloque CCBot si vous souhaitez y figurer ; sinon, conservez-la.", { needs: ["robots-txt"] }),

  // ───────────── HTTPS ─────────────
  // verifiable : date d'expiration du certificat dépassée (fait du site).
  def("cert-expired", "https", E, "site", "Certificat HTTPS expiré", "Les navigateurs affichent un avertissement de sécurité plein écran : la plupart des visiteurs quittent le site.", "Renouvelez le certificat sans attendre et mettez en place un renouvellement automatique.", { needs: ["https"] }),
  // verifiable : expiration du certificat dans moins de days jours.
  def("cert-expiring-soon", "https", W, "site", "Certificat HTTPS bientôt expiré", "Sans renouvellement, le site affichera bientôt un avertissement de sécurité.", "Renouvelez le certificat et vérifiez que le renouvellement automatique fonctionne.", { params: { days: 30 }, needs: ["https"] }),
  // verifiable : le nom du site ne figure pas dans les noms couverts par le certificat.
  def("cert-hostname-mismatch", "https", E, "site", "Certificat ne couvrant pas ce domaine", "Le certificat est émis pour un autre nom : les navigateurs affichent une alerte de sécurité.", "Émettez un certificat qui couvre exactement ce domaine (et sa variante www si elle est utilisée).", { needs: ["https"] }),
  // verifiable : la version http:// de l'accueil répond sans redirection vers https://.
  def("http-no-redirect-to-https", "https", E, "site", "HTTP ne redirige pas vers HTTPS", "Le site reste accessible en HTTP non sécurisé, avec deux versions concurrentes de chaque page.", "Redirigez tout le trafic HTTP vers HTTPS par une redirection permanente 301.", { needs: ["https"] }),
  // verifiable : la redirection de http:// vers https:// est temporaire (302, 307).
  def("http-redirect-temporary", "https", W, "site", "Redirection HTTP vers HTTPS temporaire", "Une redirection temporaire n'indique pas aux moteurs que HTTPS est la version définitive.", "Remplacez-la par une redirection permanente 301.", { needs: ["https"] }),
  // verifiable : l'URL de départ du site est en http:// (accueil exploré en http) et http.redirectsToHttps n'est pas vrai.
  def("site-not-https", "https", W, "site", "Le site n'est pas servi en HTTPS", "Le site est accessible uniquement en HTTP non sécurisé : les navigateurs le signalent « non sécurisé », ce qui freine les visiteurs et pénalise le référencement.", "Installez un certificat HTTPS, puis redirigez tout le trafic HTTP vers HTTPS par une redirection permanente 301.", { needs: ["https"] }),
  // verifiable : URL de la page en http:// alors que le site est en https://, ou redirectChain qui repasse de https à http.
  def("page-served-over-http", "https", E, "page", "Pages servies en HTTP", "Une page accessible en HTTP non sécurisé est signalée « non sécurisée » et se classe moins bien.", "Redirigez-la vers sa version HTTPS et corrigez les liens qui y mènent.", { needs: ["https"] }),
  // verifiable : mixedContentCount supérieur à 0.
  def("mixed-content", "https", E, "page", "Contenu mixte", "Une page HTTPS qui charge des ressources en HTTP est bloquée ou signalée par les navigateurs (images ou scripts manquants).", "Chargez toutes les ressources en HTTPS en mettant à jour leurs adresses.", { needs: ["https"] }),
  // verifiable : lien interne dont l'adresse cible commence par http:// sur un site en https://.
  def("internal-link-http", "https", W, "page", "Liens internes vers des pages HTTP", "Ces liens font passer le visiteur par une redirection ou vers une version non sécurisée.", "Mettez à jour ces liens pour utiliser les adresses HTTPS.", { needs: ["links", "https"] }),
  // verifiable : canonical commence par http:// sur un site en https://.
  def("canonical-http", "https", W, "page", "Canonique en HTTP", "La canonique désigne une version non sécurisée comme référence, ce qui contredit votre passage à HTTPS.", "Faites pointer la canonique vers l'adresse HTTPS.", { needs: ["https"] }),
  // verifiable : une adresse hreflang de la page commence par http:// sur un site en https://.
  def("hreflang-http", "https", W, "page", "Hreflang vers des adresses HTTP", "Les versions de langue sont désignées par des adresses non sécurisées, donc redirigées.", "Utilisez les adresses HTTPS dans toutes les balises hreflang.", { needs: ["https"] }),
  // verifiable : une adresse du sitemap commence par http:// sur un site en https://.
  def("sitemap-url-http", "https", W, "page", "Adresses HTTP dans le sitemap", "Le sitemap devrait annoncer les versions sécurisées des pages.", "Régénérez le sitemap avec des adresses HTTPS.", { needs: ["https", "sitemap"] }),
  // verifiable (site) : au moins une page HTTPS (adresse finale, sinon adresse) en 2xx HTML dont securityHeaders.hsts est faux ; aucune page mesurée = aucun problème. Une occurrence par audit.
  def("security-hsts-missing", "https", N, "site", "En-tête HSTS absent du site (pages HTTPS)", "Sans l'en-tête Strict-Transport-Security, un navigateur peut encore tenter une première connexion non chiffrée vers votre site, qu'un intermédiaire malveillant peut intercepter. Cet en-tête se règle une seule fois, sur le serveur ou chez l'hébergeur, pour tout le site : il est signalé une fois par audit, pas page par page.", "Une fois tout le site servi en HTTPS, ajoutez l'en-tête Strict-Transport-Security (par exemple « max-age=31536000 ») dans la configuration du serveur ou de l'hébergeur ; un seul réglage vaut pour toutes les pages."),
  // verifiable (site) : au moins une page HTML 2xx dont securityHeaders.csp est faux. Une occurrence par audit.
  def("security-csp-missing", "https", N, "site", "Politique de sécurité du contenu (CSP) absente", "La politique de sécurité du contenu limite les scripts et ressources que le navigateur accepte de charger : elle réduit fortement le risque d'injection de code malveillant. Cet en-tête se règle une seule fois, sur le serveur ou chez l'hébergeur, pour tout le site.", "Définissez un en-tête Content-Security-Policy adapté aux ressources réellement utilisées, dans la configuration du serveur ou de l'hébergeur ; testez-le d'abord en mode « Report-Only », qui signale sans rien bloquer."),
  // verifiable (site) : au moins une page HTML 2xx dont securityHeaders.xContentTypeOptions est faux. Une occurrence par audit.
  def("security-x-content-type-options-missing", "https", N, "site", "En-tête X-Content-Type-Options absent", "Sans « X-Content-Type-Options: nosniff », le navigateur peut deviner lui-même le type d'un fichier et exécuter comme script un fichier qui n'en est pas un. Cet en-tête se règle une seule fois, sur le serveur ou chez l'hébergeur, pour tout le site.", "Ajoutez l'en-tête « X-Content-Type-Options: nosniff » à toutes les réponses, dans la configuration du serveur ou de l'hébergeur."),
  // verifiable (site) : au moins une page HTML 2xx dont securityHeaders.xFrameOptions est faux. Une occurrence par audit.
  def("security-frame-protection-missing", "https", N, "site", "Protection contre l'affichage dans un cadre absente", "Une page qui peut s'afficher dans un cadre (iframe) d'un autre site s'expose au détournement de clics : le site tiers superpose votre page à des boutons piégés. Cet en-tête se règle une seule fois, sur le serveur ou chez l'hébergeur, pour tout le site.", "Ajoutez l'en-tête « X-Frame-Options: SAMEORIGIN » ou la directive « frame-ancestors 'self' » dans votre politique de sécurité du contenu, dans la configuration du serveur ou de l'hébergeur."),
  // verifiable (site) : au moins une page HTML 2xx dont securityHeaders.referrerPolicy est faux. Une occurrence par audit.
  def("security-referrer-policy-missing", "https", N, "site", "Politique de référent (Referrer-Policy) absente", "Sans politique de référent, l'adresse complète de vos pages, paramètres compris, peut être transmise aux sites vers lesquels vous faites des liens. Cet en-tête se règle une seule fois, sur le serveur ou chez l'hébergeur, pour tout le site.", "Ajoutez l'en-tête « Referrer-Policy: strict-origin-when-cross-origin » dans la configuration du serveur ou de l'hébergeur, ou une balise meta referrer équivalente."),

  // ───────────── International ─────────────
  // verifiable : lang ou hreflang indiquent plusieurs langues sur le site mais aucune page n'a de hreflang.
  def("hreflang-missing-multilingual", "international", W, "site", "Site multilingue sans hreflang", "Sans hreflang, les moteurs peuvent présenter la mauvaise version de langue à vos visiteurs.", "Ajoutez des balises hreflang reliant chaque page à ses équivalents dans les autres langues."),
  // verifiable : un code de hreflang ne respecte pas le format langue ou langue-pays (ISO 639-1, ISO 3166-1) ni x-default.
  def("hreflang-invalid-code", "international", E, "page", "Code de langue hreflang invalide", "Un code incorrect (« en-UK », « fr_FR ») est ignoré par les moteurs.", "Utilisez un code valide comme « fr », « en » ou « fr-CA » (pays après un tiret)."),
  // verifiable : la page cible d'un hreflang ne renvoie pas vers la page d'origine.
  def("hreflang-no-return", "international", E, "page", "Hreflang sans lien retour", "Les liens entre versions de langue doivent être réciproques, sinon Google ignore la déclaration.", "Faites pointer la page cible vers la page d'origine avec sa propre balise hreflang.", { needs: ["links"] }),
  // verifiable : la liste hreflang de la page ne contient pas sa propre adresse.
  def("hreflang-no-self-reference", "international", W, "page", "Hreflang sans auto-référence", "Chaque page devrait se déclarer elle-même dans son ensemble hreflang pour que la liste soit complète.", "Ajoutez une balise hreflang qui désigne la page avec sa propre langue."),
  // verifiable : la page cible d'un hreflang a un statusCode 4xx, 5xx ou nul.
  def("hreflang-target-error", "international", E, "page", "Hreflang vers une page en erreur", "Une version de langue désignée qui ne répond pas rend la déclaration inutile.", "Corrigez l'adresse dans la balise ou rétablissez la page de destination."),
  // verifiable : la page cible d'un hreflang est une redirection.
  def("hreflang-target-redirected", "international", W, "page", "Hreflang vers une page redirigée", "Les adresses hreflang doivent être les adresses finales, non des redirections.", "Remplacez l'adresse par l'adresse finale de la page."),
  // verifiable : la page cible d'un hreflang est non indexable (noindex).
  def("hreflang-target-noindex", "international", E, "page", "Hreflang vers une page en noindex", "Désigner une page qui ne peut pas être indexée comme version de langue est contradictoire.", "Retirez le noindex de la page cible ou supprimez la balise hreflang."),
  // verifiable : la page cible d'un hreflang a une canonique vers une autre adresse.
  def("hreflang-target-canonical-other", "international", W, "page", "Hreflang vers une page dont la canonique diffère", "La page désignée se déclare équivalente à une autre : les moteurs ne savent plus quelle version retenir.", "Alignez l'adresse du hreflang et la canonique de la page cible."),
  // verifiable : plusieurs adresses différentes déclarées pour le même code de langue sur la page.
  def("hreflang-duplicate-language", "international", W, "page", "Plusieurs hreflang pour une même langue", "Deux adresses pour le même code créent une ambiguïté : les moteurs peuvent ignorer les deux.", "Conservez une seule adresse par code de langue et de pays."),
  // verifiable : les balises hreflang de la page ne comportent pas x-default.
  def("hreflang-no-x-default", "international", N, "page", "Hreflang sans version par défaut (x-default)", "La valeur x-default indique la page à proposer aux visiteurs dont la langue n'est pas couverte.", "Ajoutez une balise hreflang « x-default » pointant vers votre page de sélection ou votre langue principale."),
  // verifiable : lang vide sur la balise html.
  def("lang-missing", "international", W, "page", "Attribut lang absent", "L'attribut lang aide les navigateurs, lecteurs d'écran et moteurs à identifier la langue de la page.", "Ajoutez par exemple lang=\"fr\" à la balise html."),
  // verifiable : lang présent mais ne respecte pas le format de code de langue.
  def("lang-invalid", "international", W, "page", "Attribut lang invalide", "Une valeur de langue incorrecte est ignorée.", "Utilisez un code valide, par exemple « fr » ou « fr-FR »."),

  // ───────────── Performance ─────────────
  // verifiable : responseMs inférieur à maxMs.
  def("response-fast", "performance", N, "page", "Pages rapides (moins de 0,5 s)", "Information : ces pages répondent en moins d'une demi-seconde, ce qui est excellent.", "Aucune action requise.", { params: { maxMs: 500 }, informational: true }),
  // verifiable : responseMs entre 500 ms et maxMs.
  def("response-correct", "performance", N, "page", "Pages à temps de réponse correct (0,5 à 1 s)", "Information : ces pages répondent en une demi-seconde à une seconde, un temps acceptable.", "Si vous visez mieux, activez la mise en cache ou optimisez les requêtes serveur.", { params: { maxMs: 1000 }, informational: true }),
  // verifiable : responseMs entre 1 s et maxMs.
  def("response-slow", "performance", N, "page", "Pages lentes à répondre (1 à 3 s)", "Un temps de réponse supérieur à une seconde dégrade l'expérience et l'exploration.", "Mettez en cache les pages, optimisez les requêtes de base de données et envisagez un réseau de diffusion.", { params: { maxMs: 3000 } }),
  // verifiable : responseMs supérieur à maxMs.
  def("response-very-slow", "performance", W, "page", "Pages très lentes à répondre (plus de 3 s)", "Au-delà de trois secondes, de nombreux visiteurs partent et les moteurs réduisent l'exploration.", "Recherchez la cause (requêtes lentes, serveur sous-dimensionné) et mettez la page en cache.", { params: { maxMs: 3000 } }),
  // verifiable : htmlBytes supérieur à maxBytes.
  def("html-too-heavy", "performance", W, "page", "Pages HTML trop lourdes", "Un document HTML volumineux est long à télécharger et à analyser, et Google n'explore que ses premiers mégaoctets.", "Allégez le code (scripts en ligne, données superflues) et paginez les contenus très longs.", { params: { maxBytes: 2097152 } }),
  // verifiable : cssBytes supérieur à maxBytes.
  def("css-too-heavy", "performance", W, "page", "Feuilles de style trop lourdes", "Les CSS bloquent l'affichage : plus elles sont lourdes, plus la page tarde à apparaître.", "Supprimez le CSS inutilisé, minifiez et activez la compression.", { params: { maxBytes: 300000 } }),
  // verifiable : jsBytes supérieur à maxBytes.
  def("js-too-heavy", "performance", W, "page", "Scripts JavaScript trop lourds", "Un volume important de JavaScript ralentit l'affichage et la réactivité, surtout sur mobile.", "Retirez les scripts inutiles, fractionnez le code et chargez les scripts non essentiels en différé.", { params: { maxBytes: 1000000 } }),
  // verifiable : imageBytes supérieur à maxBytes.
  def("images-too-heavy", "performance", W, "page", "Images trop lourdes", "Des images non optimisées sont la première cause de pages lentes.", "Compressez les images, utilisez des formats modernes (WebP, AVIF) et adaptez leurs dimensions.", { params: { maxBytes: 3000000 } }),
  // verifiable : somme htmlBytes + cssBytes + jsBytes + imageBytes supérieure à maxBytes.
  def("page-total-too-heavy", "performance", W, "page", "Poids total de la page trop élevé", "Une page de plusieurs mégaoctets est lente sur mobile et coûteuse en données.", "Réduisez les images, scripts et styles les plus lourds en priorité.", { params: { maxBytes: 5000000 } }),
  // verifiable : imagesCount supérieur à maxCount.
  def("page-too-many-images", "performance", N, "page", "Pages avec beaucoup d'images", "Un grand nombre d'images multiplie les requêtes et alourdit le chargement.", "Activez le chargement différé des images ou regroupez-les en planches.", { params: { maxCount: 60 } }),
  // verifiable : note de performance mobile PageSpeed (Lighthouse) inférieure à minScore.
  def("pagespeed-score-low", "performance", W, "page", "Note PageSpeed mobile faible", "Une note basse signale une page lente à charger et à utiliser sur mobile.", "Suivez les recommandations de Google affichées avec la mesure, en commençant par les plus rentables.", { params: { minScore: 50 }, needs: ["pagespeed"] }),
  // verifiable : LCP des visiteurs réels (CrUX) supérieur à maxMs.
  def("pagespeed-lcp-poor", "performance", W, "page", "LCP médiocre (affichage du contenu principal)", "Un LCP supérieur à 4 secondes est jugé mauvais par Google et pénalise l'expérience.", "Optimisez l'image ou le bloc principal visible : compression, priorité de chargement, serveur plus rapide.", { params: { maxMs: 4000 }, needs: ["pagespeed"] }),
  // verifiable : INP des visiteurs réels (CrUX) supérieur à maxMs.
  def("pagespeed-inp-poor", "performance", W, "page", "INP médiocre (réactivité)", "Un INP supérieur à 500 ms signifie que la page réagit lentement aux clics et aux saisies.", "Réduisez le JavaScript exécuté sur le fil principal et fractionnez les tâches longues.", { params: { maxMs: 500 }, needs: ["pagespeed"] }),
  // verifiable : CLS des visiteurs réels (CrUX) supérieur à maxCls.
  def("pagespeed-cls-poor", "performance", W, "page", "CLS médiocre (stabilité visuelle)", "Un CLS élevé signifie que le contenu se déplace pendant le chargement, ce qui provoque des clics manqués.", "Réservez la place des images, publicités et polices avec des dimensions explicites.", { params: { maxCls: 0.25 }, needs: ["pagespeed"] }),
  // verifiable : imagesLegacyFormat supérieur à 0 (images ni WebP ni AVIF) ; valeur nulle = non mesuré, aucun problème.
  def("images-legacy-format", "performance", N, "page", "Images dans un format ancien (ni WebP ni AVIF)", "À qualité égale, les formats WebP et AVIF sont généralement bien plus légers que JPEG ou PNG : des images plus légères s'affichent plus vite, ce qui compte pour les visiteurs comme pour Google. Les formats comptés comme anciens sont JPEG, PNG, GIF, BMP et TIFF.", "Convertissez ces images en WebP ou AVIF (beaucoup d'hébergeurs et d'extensions le font automatiquement), en gardant si besoin une version JPEG ou PNG de secours dans une balise picture."),
  // verifiable : imagesWithoutSize supérieur à 0 (images sans attributs width et height) ; valeur nulle = non mesuré, aucun problème.
  def("images-without-size", "performance", N, "page", "Images sans largeur ou sans hauteur", "Dès qu'il manque la largeur ou la hauteur d'une image (l'un des deux attributs suffit à la compter), le navigateur ne sait pas quelle place réserver : le contenu se décale pendant le chargement, ce qui gêne la lecture et dégrade l'indicateur de stabilité visuelle (CLS) de Google.", "Ajoutez les attributs width et height à chaque balise img (les dimensions réelles de l'image suffisent ; la feuille de style l'adapte ensuite à l'écran)."),

  // ───────────── Maillage interne ─────────────
  // verifiable : inlinks égal à 0 (page trouvée uniquement par le sitemap).
  def("page-orphan", "maillage", W, "page", "Pages orphelines", "Aucune page du site ne renvoie vers elle : elle reçoit peu de popularité et est découverte lentement.", "Ajoutez des liens vers cette page depuis des pages pertinentes, ou retirez-la si elle est obsolète.", { needs: ["links", "sitemap"] }),
  // verifiable : brokenLinksOut supérieur à 0 sur des liens internes (cible en 4xx, 5xx).
  def("internal-link-broken", "maillage", E, "page", "Liens internes cassés", "Un lien qui mène à une erreur frustre les visiteurs et gaspille de l'exploration.", "Corrigez l'adresse du lien, remplacez-le par une page équivalente ou supprimez-le.", { needs: ["links"] }),
  // verifiable : lien interne dont la cible a un statusCode de redirection.
  def("internal-link-to-redirect", "maillage", W, "page", "Liens internes vers des redirections", "Chaque lien redirigé ajoute un échange réseau et affaiblit la transmission de popularité.", "Faites pointer le lien directement vers l'adresse finale.", { needs: ["links"] }),
  // verifiable : lien interne vers une page non indexable (noindex).
  def("internal-link-to-noindex", "maillage", N, "page", "Liens internes vers des pages en noindex", "Vous transmettez de la popularité à une page qui n'apparaîtra pas dans les résultats.", "Vérifiez si le lien est utile ; sinon, supprimez-le ou ajoutez-lui nofollow.", { needs: ["links"] }),
  // verifiable : inlinks égal à 1 pour une page indexable.
  def("page-one-inlink", "maillage", N, "page", "Pages avec un seul lien entrant", "Une page liée depuis un seul endroit est fragile : si ce lien disparaît, elle devient orpheline.", "Ajoutez d'autres liens depuis des pages voisines ou des contenus associés.", { needs: ["links"] }),
  // verifiable : internalLinksOut supérieur à maxLinks.
  def("page-too-many-outlinks", "maillage", W, "page", "Pages avec trop de liens sortants", "Trop de liens diluent la popularité transmise et nuisent à la lisibilité.", "Retirez les liens superflus ou répartissez le contenu sur plusieurs pages.", { params: { maxLinks: 200 }, needs: ["links"] }),
  // verifiable : internalLinksOut égal à 0.
  def("page-no-outlinks", "maillage", W, "page", "Pages sans lien interne sortant", "Une impasse n'oriente ni les visiteurs ni les robots vers la suite du site.", "Ajoutez des liens vers des pages connexes et vers les pages principales.", { needs: ["links"] }),
  // verifiable : internalLinksOut égal à 1.
  def("page-one-outlink", "maillage", N, "page", "Pages avec un seul lien interne sortant", "Un seul lien sortant laisse peu de chemins aux visiteurs et à l'exploration.", "Proposez quelques liens utiles vers des contenus voisins.", { needs: ["links"] }),
  // verifiable : lien interne dont le texte d'ancre est vide (pas de texte, pas d'attribut alt d'image).
  def("anchor-empty", "maillage", W, "page", "Liens internes sans texte d'ancre", "Sans ancre, ni les moteurs ni les lecteurs d'écran ne comprennent la destination.", "Donnez un texte descriptif au lien, ou un texte alternatif à l'image qui le porte.", { needs: ["links"] }),
  // verifiable : texte d'ancre d'un lien interne parmi une liste générique (« cliquez ici », « en savoir plus », « lire la suite »…).
  def("anchor-generic", "maillage", N, "page", "Liens internes avec ancre générique", "Des ancres comme « cliquez ici » ne disent rien du sujet de la page cible.", "Remplacez-les par une ancre décrivant la page, par exemple le nom du sujet.", { needs: ["links"] }),
  // verifiable : linkRank inférieur à maxRank (échelle 0-100) pour une page indexable.
  def("linkrank-very-low", "maillage", N, "page", "LinkRank interne très faible", "Cette page reçoit très peu de force interne par rapport au reste du site.", "Liez-la depuis des pages à fort LinkRank, comme l'accueil ou les pages principales.", { params: { maxRank: 10 }, needs: ["links"] }),
  // verifiable : lien interne avec rel="nofollow".
  def("internal-link-nofollow", "maillage", N, "page", "Liens internes en nofollow", "Un lien nofollow vers vos propres pages empêche la transmission de popularité interne.", "Retirez le nofollow, sauf s'il est volontaire (page privée, connexion).", { needs: ["links"] }),
  // verifiable : brokenLinksOut sur des liens externes (cible en 4xx, 5xx).
  def("external-link-broken", "maillage", W, "page", "Liens externes cassés", "Un lien sortant qui mène à une erreur dégrade la qualité perçue de la page.", "Mettez à jour ou supprimez le lien.", { needs: ["links"] }),

  // ───────────── Contenu et balises ─────────────
  // verifiable : title vide ou absent.
  def("title-missing", "contenu", E, "page", "Titres absents", "Le titre est le premier élément affiché dans les résultats : sans lui, le moteur en invente un.", "Rédigez un titre unique qui décrit le sujet de la page."),
  // verifiable : même title sur plusieurs pages indexables.
  def("title-duplicate", "contenu", W, "page", "Titres en double", "Deux pages avec le même titre se concurrencent et se distinguent mal dans les résultats.", "Donnez à chaque page un titre propre à son sujet."),
  // verifiable : titleLength inférieure à minLength.
  def("title-too-short", "contenu", N, "page", "Titres trop courts", "Un titre très court exploite mal l'espace disponible pour décrire la page.", "Développez-le avec le sujet principal et un élément distinctif.", { params: { minLength: 30 } }),
  // verifiable : titleLength supérieure à maxLength.
  def("title-too-long", "contenu", W, "page", "Titres trop longs", "Au-delà d'environ 60 caractères, le titre est tronqué dans les résultats.", "Raccourcissez-le en plaçant les mots importants au début.", { params: { maxLength: 60 } }),
  // verifiable : metaDescription vide ou absente.
  def("description-missing", "contenu", W, "page", "Meta descriptions absentes", "Sans description, le moteur extrait un passage au hasard, ce qui réduit le taux de clic.", "Rédigez une description unique et incitative de la page."),
  // verifiable : même metaDescription sur plusieurs pages.
  def("description-duplicate", "contenu", W, "page", "Meta descriptions en double", "Des descriptions identiques n'aident pas à distinguer les pages dans les résultats.", "Écrivez une description propre à chaque page."),
  // verifiable : metaDescriptionLength inférieure à minLength.
  def("description-too-short", "contenu", N, "page", "Meta descriptions trop courtes", "Une description très courte n'utilise pas l'espace disponible pour convaincre.", "Développez-la pour présenter le contenu et son intérêt.", { params: { minLength: 70 } }),
  // verifiable : metaDescriptionLength supérieure à maxLength.
  def("description-too-long", "contenu", W, "page", "Meta descriptions trop longues", "Au-delà d'environ 160 caractères, la description est tronquée dans les résultats.", "Raccourcissez-la en gardant l'essentiel au début.", { params: { maxLength: 160 } }),
  // verifiable : h1Count égal à 0.
  def("h1-missing", "contenu", W, "page", "H1 absents", "Le H1 résume le sujet de la page pour les visiteurs et les moteurs.", "Ajoutez un seul H1 décrivant le sujet de la page."),
  // verifiable : h1 length > maxLength (colonne h1).
  def("h1-too-long", "contenu", W, "page", "H1 trop longs", "Un H1 très long dilue le sujet de la page et se lit mal ; au-delà d'environ 70 caractères, il perd en clarté.", "Raccourcissez le H1 en gardant les mots essentiels au début.", { params: { maxLength: 70 } }),
  // verifiable : même h1 sur plusieurs pages.
  def("h1-duplicate", "contenu", N, "page", "H1 en double", "Le même H1 sur plusieurs pages brouille leur différence de sujet.", "Rédigez un H1 propre à chaque page."),
  // verifiable : h1Count supérieur à 1.
  def("h1-multiple", "contenu", W, "page", "Plusieurs H1 sur une page", "Plusieurs H1 diluent le sujet principal de la page.", "Gardez un seul H1 et passez les autres titres en H2 ou H3."),
  // verifiable : canonical vide ou absente sur une page indexable.
  def("canonical-missing", "contenu", N, "page", "Canoniques absentes", "Sans canonique, les variantes d'adresse d'une page peuvent être traitées comme des doublons.", "Ajoutez une balise canonique qui désigne l'adresse de référence."),
  // verifiable : canonical différente de l'adresse de la page.
  def("canonical-other", "contenu", W, "page", "Canoniques pointant vers une autre page", "La page se déclare comme copie d'une autre et ne sera probablement pas indexée seule.", "Vérifiez que c'est voulu ; sinon, faites pointer la canonique vers la page elle-même."),
  // verifiable : la cible de canonical a un statusCode 4xx, 5xx ou nul.
  def("canonical-to-error", "contenu", E, "page", "Canoniques vers une page en erreur", "La canonique désigne une page qui n'existe pas : le signal est inutilisable et la page peut disparaître de l'index.", "Corrigez l'adresse de la canonique ou rétablissez la page cible.", { needs: ["links"] }),
  // verifiable : la cible de canonical est une redirection.
  def("canonical-to-redirect", "contenu", W, "page", "Canoniques vers une page redirigée", "La canonique devrait désigner l'adresse finale, non une redirection.", "Remplacez-la par l'adresse finale.", { needs: ["links"] }),
  // verifiable : la cible de canonical est non indexable (noindex).
  def("canonical-to-noindex", "contenu", E, "page", "Canoniques vers une page en noindex", "Vous désignez comme référence une page qui ne peut pas être indexée : aucune version ne sera retenue.", "Supprimez le noindex de la page cible ou changez la canonique.", { needs: ["links"] }),
  // verifiable : robotsMeta ou xRobotsTag contient noindex.
  def("page-noindex", "contenu", N, "page", "Pages en noindex", "Ces pages ne seront pas indexées. Vérifiez qu'il s'agit bien de pages à exclure.", "Retirez le noindex des pages qui doivent apparaître dans les résultats."),
  // verifiable : robotsMeta ou xRobotsTag contient nofollow.
  def("page-nofollow", "contenu", N, "page", "Pages en nofollow", "Les liens de ces pages ne transmettent pas de popularité.", "Retirez nofollow si ce n'est pas voulu."),
  // verifiable : wordCount inférieur à minWords sur une page indexable.
  def("content-thin", "contenu", W, "page", "Contenu faible", "Une page très courte apporte peu de valeur et se classe difficilement.", "Enrichissez la page avec des informations utiles, ou regroupez-la avec une page voisine.", { params: { minWords: 200 } }),
  // verifiable : même contentHash sur plusieurs pages indexables.
  def("content-duplicate", "contenu", W, "page", "Contenu en double", "Des pages au contenu identique se concurrencent et diluent leur classement.", "Fusionnez-les, différenciez-les ou désignez la version de référence par une canonique."),
  // verifiable : imagesWithoutAlt supérieur à 0.
  def("images-without-alt", "contenu", W, "page", "Images sans texte alternatif", "Sans texte alternatif, l'image est invisible pour les lecteurs d'écran et mal comprise par les moteurs.", "Ajoutez un attribut alt décrivant chaque image qui apporte du sens."),
  // verifiable : la canonique de la page désigne une autre page connue de l'audit, dont la propre canonique désigne une troisième adresse.
  def("canonical-chain", "contenu", W, "page", "Chaînes de canoniques", "La page canonique désignée indique elle-même une autre page canonique : Google doit suivre plusieurs indications successives et risque de n'en retenir aucune.", "Faites pointer la balise canonique directement vers la page finale, celle qui se désigne elle-même comme canonique.", { needs: ["links"] }),
  // verifiable : simhash à distance de Hamming de maxDistance au plus d'une autre page indexable, sans contentHash identique (les doublons exacts relèvent de content-duplicate) ; wordCount d'au moins minWords.
  def("content-near-duplicate", "contenu", W, "page", "Contenu presque identique à une autre page", "Deux pages au texte presque identique se concurrencent dans les résultats : Google n'en affiche généralement qu'une, pas forcément celle que vous préférez.", "Différenciez réellement le contenu de ces pages, regroupez-les en une seule (avec une redirection 301) ou désignez la page principale par une balise canonique.", { params: { maxDistance: 3, minWords: 50 } }),

  // ───────────── Balisage ─────────────
  // verifiable : page d'accueil (depth 0) avec schemaTypes vide.
  def("home-no-structured-data", "balisage", N, "page", "Aucune donnée structurée sur la page d'accueil", "Les données structurées aident les moteurs à comprendre l'entreprise et peuvent enrichir les résultats.", "Ajoutez au moins un balisage Organization ou WebSite en JSON-LD."),
  // verifiable : schemaTypes non vide, à lister par type.
  def("schema-types-detected", "balisage", N, "page", "Données structurées détectées", "Information : liste des types de données structurées trouvés sur la page, sans validation détaillée.", "Aucune action requise ; vérifiez leur validité avec l'outil de test de Google.", { informational: true }),
  // verifiable : un bloc JSON-LD de la page ne s'analyse pas comme du JSON valide.
  def("schema-jsonld-invalid", "balisage", W, "page", "JSON-LD invalide", "Un bloc JSON-LD illisible est ignoré par les moteurs : l'enrichissement attendu n'apparaît pas.", "Corrigez la syntaxe (virgules, guillemets) et testez-le avec l'outil de validation de Google."),
  // verifiable : le validateur de données structurées relève une propriété requise absente ou vide (constat « required-missing »).
  def("schema-required-missing", "balisage", E, "page", "Propriété requise absente des données structurées", "Sans toutes ses propriétés requises, un balisage n'est pas éligible aux résultats enrichis de Google.", "Renseignez les propriétés requises signalées dans le détail, puis testez la page avec l'outil de résultats enrichis de Google."),
  // verifiable : le validateur relève une valeur au mauvais format (constat « invalid-value »).
  def("schema-invalid-value", "balisage", E, "page", "Valeur invalide dans les données structurées", "Une valeur mal formée (date, prix, devise, adresse, note) est ignorée ou rejetée par les moteurs.", "Corrigez les valeurs signalées en respectant le format attendu (date ISO 8601, devise ISO 4217, adresse complète)."),
  // verifiable : le validateur relève un @context absent ou différent de schema.org (constat « context-invalid »).
  def("schema-context-invalid", "balisage", E, "page", "@context absent ou erroné dans les données structurées", "Sans @context valide pointant vers schema.org, les moteurs ne reconnaissent pas le vocabulaire du balisage.", "Ajoutez \"@context\": \"https://schema.org\" à chaque bloc JSON-LD."),
  // verifiable : le validateur relève une propriété recommandée absente ou vide (constat « recommended-missing »).
  def("schema-recommended-missing", "balisage", W, "page", "Propriété recommandée absente des données structurées", "Les propriétés recommandées enrichissent l'affichage dans les résultats et améliorent la compréhension de la page.", "Complétez le balisage avec les propriétés recommandées signalées dans le détail."),
  // verifiable : le validateur relève une même entité déclarée plusieurs fois (constat « duplicate »).
  def("schema-duplicate", "balisage", N, "page", "Données structurées en double", "Une même entité déclarée plusieurs fois (ou dans deux syntaxes) alourdit la page et peut brouiller l'interprétation.", "Conservez une seule déclaration par entité, de préférence en JSON-LD."),
  // verifiable : le validateur relève une incohérence entre valeurs (constat « inconsistent »).
  def("schema-inconsistent", "balisage", W, "page", "Données structurées incohérentes", "Des valeurs contradictoires (dates inversées, nombre d'avis nul avec une note) rendent le balisage peu fiable.", "Harmonisez les valeurs signalées pour qu'elles soient cohérentes entre elles et avec le contenu visible."),
  // verifiable : aucune page du site n'a Organization ni WebSite dans schemaTypes.
  def("site-no-organization-schema", "balisage", N, "site", "Aucun balisage Organization ou WebSite sur le site", "Ces balisages renseignent l'identité de l'entreprise (nom, logo, réseaux) auprès des moteurs.", "Ajoutez un balisage Organization ou WebSite en JSON-LD sur la page d'accueil."),
];

const BY_ID = new Map(AUDIT_CHECKS.map((c) => [c.id, c]));
const REPORT_IDS: readonly string[] = AUDIT_REPORT_IDS;

/** Retourne la définition d'un contrôle, ou undefined si l'identifiant est inconnu. */
export function getCheck(id: string): AuditCheckDef | undefined {
  return BY_ID.get(id);
}

/** Contrôles d'un rapport, dans l'ordre du catalogue. */
export function checksByReport(report: AuditReportId): AuditCheckDef[] {
  return AUDIT_CHECKS.filter((c) => c.report === report);
}

/** Niveau par défaut d'un contrôle ; lève si l'identifiant est inconnu. */
export function defaultSeverityOf(id: string): AuditSeverity {
  const check = BY_ID.get(id);
  if (!check) throw new Error(`Contrôle d'audit inconnu : ${id}`);
  return check.defaultSeverity;
}

export function isAuditReportId(value: string): value is AuditReportId {
  return REPORT_IDS.includes(value);
}

/** Vrai si le contrôle est purement informatif (répartition de rapport, aucun problème compté). */
export function isInformational(id: string): boolean {
  return BY_ID.get(id)?.informational === true;
}

/** Contrôles qui peuvent créer des problèmes comptés (non informatifs), dans l'ordre du catalogue. */
export function reportableChecks(): AuditCheckDef[] {
  return AUDIT_CHECKS.filter((c) => !c.informational);
}
