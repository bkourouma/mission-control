import type { LocalizedAudit } from "./types";

/**
 * Recommandations Lighthouse en français, au vouvoiement, pour un responsable de site non développeur.
 * Clé : identifiant d'audit Lighthouse ; valeur : titre court et conseil actionnable. Aucun chiffre n'est inventé.
 */
export const RECOMMENDATIONS_FR: Record<string, { title: string; description: string }> = {
  "render-blocking-resources": {
    title: "Éliminer les ressources qui bloquent l'affichage",
    description:
      "Des fichiers de style ou de script retardent l'apparition de la page. Demandez à votre prestataire de les charger en différé (async, defer) ou d'intégrer directement le strict nécessaire.",
  },
  "unused-javascript": {
    title: "Réduire le JavaScript inutilisé",
    description:
      "Une partie du code chargé ne sert pas sur cette page. Retirez les extensions ou bibliothèques superflues, ou faites charger le code uniquement là où il est utile.",
  },
  "unused-css-rules": {
    title: "Réduire les styles CSS inutilisés",
    description:
      "Des règles de mise en forme sont téléchargées sans être utilisées sur cette page. Supprimez les thèmes ou extensions dont vous ne vous servez pas et nettoyez les feuilles de style.",
  },
  "uses-optimized-images": {
    title: "Compresser correctement les images",
    description:
      "Certaines images sont plus lourdes que nécessaire. Compressez-les avant de les mettre en ligne, ou activez une extension de compression automatique.",
  },
  "modern-image-formats": {
    title: "Utiliser des formats d'image modernes",
    description:
      "Les formats WebP ou AVIF sont bien plus légers que JPEG et PNG à qualité égale. Convertissez vos images ou activez cette conversion dans votre gestionnaire de contenu.",
  },
  "offscreen-images": {
    title: "Différer le chargement des images hors écran",
    description:
      "Des images situées plus bas dans la page sont chargées dès l'ouverture. Activez le chargement différé (lazy loading) afin qu'elles ne se téléchargent qu'au défilement.",
  },
  "uses-text-compression": {
    title: "Activer la compression du texte",
    description:
      "Les pages, styles et scripts sont envoyés sans compression. Demandez à votre hébergeur d'activer la compression Gzip ou Brotli, ce qui réduit nettement le volume transféré.",
  },
  "uses-long-cache-ttl": {
    title: "Conserver plus longtemps les fichiers statiques en mémoire",
    description:
      "Les images, styles et scripts sont retéléchargés trop souvent par vos visiteurs. Demandez à votre hébergeur de définir une durée de conservation longue (en-têtes de cache).",
  },
  "server-response-time": {
    title: "Accélérer la réponse du serveur",
    description:
      "Votre serveur met trop de temps à répondre à la première requête. Un hébergement plus performant, un système de cache ou la réduction des traitements côté serveur y remédient.",
  },
  redirects: {
    title: "Éviter les redirections multiples",
    description:
      "Les visiteurs passent par plusieurs adresses avant d'arriver sur la page. Faites pointer vos liens directement vers l'adresse définitive pour supprimer ces détours.",
  },
  "uses-rel-preconnect": {
    title: "Préparer la connexion aux services externes",
    description:
      "Votre page appelle des services tiers (polices, statistiques, etc.) dont la connexion peut être préparée à l'avance. Demandez l'ajout de la directive preconnect pour les plus importants.",
  },
  "font-display": {
    title: "Garder le texte visible pendant le chargement des polices",
    description:
      "Pendant le téléchargement des polices, le texte peut rester invisible. Demandez d'ajouter la consigne font-display: swap afin qu'il s'affiche immédiatement.",
  },
  "largest-contentful-paint-element": {
    title: "Élément principal affiché le plus tardivement",
    description:
      "Le plus grand élément visible (souvent une image ou un titre) apparaît tard. Allégez-le, chargez-le en priorité et évitez qu'il dépende de scripts pour s'afficher.",
  },
  "layout-shift-elements": {
    title: "Éviter les décalages de mise en page",
    description:
      "Des éléments se déplacent pendant le chargement et font sauter le contenu sous les yeux des visiteurs. Réservez leur place en indiquant la largeur et la hauteur des images, bannières et publicités.",
  },
  "total-byte-weight": {
    title: "Réduire le poids total de la page",
    description:
      "La page transfère un volume de données élevé, surtout pénalisant sur mobile. Allégez les images, supprimez les vidéos ou scripts non essentiels et compressez les fichiers.",
  },
  "dom-size": {
    title: "Alléger la structure de la page",
    description:
      "La page contient un très grand nombre d'éléments (taille du DOM), ce qui la ralentit. Simplifiez la mise en page, évitez les blocs imbriqués inutiles et paginez les longues listes.",
  },
  "bootup-time": {
    title: "Réduire le temps d'exécution du JavaScript",
    description:
      "L'exécution des scripts mobilise longtemps le navigateur. Supprimez les scripts superflus et demandez à votre prestataire de découper ou d'alléger le code.",
  },
  "mainthread-work-breakdown": {
    title: "Réduire le travail du navigateur",
    description:
      "Le navigateur passe beaucoup de temps à préparer la page (scripts, mise en forme, affichage). Moins de scripts, moins d'animations et des pages plus simples le soulagent.",
  },
  "third-party-summary": {
    title: "Limiter l'impact des services tiers",
    description:
      "Des services externes (publicités, statistiques, widgets, réseaux sociaux) ralentissent la page. Gardez uniquement ceux dont vous avez réellement besoin et chargez-les en différé.",
  },
  "unminified-css": {
    title: "Alléger les fichiers de style (minification CSS)",
    description:
      "Les feuilles de style contiennent des espaces et commentaires inutiles. Demandez leur minification, qu'un outil de construction ou une extension réalise automatiquement.",
  },
  "unminified-javascript": {
    title: "Alléger les scripts (minification JavaScript)",
    description:
      "Les scripts contiennent des espaces et commentaires inutiles. Demandez leur minification, qu'un outil de construction ou une extension réalise automatiquement pour les fichiers JavaScript.",
  },
  "efficient-animated-content": {
    title: "Remplacer les GIF animés par des vidéos",
    description:
      "Les images GIF animées sont très lourdes. Remplacez-les par de courtes vidéos (MP4 ou WebM) qui offrent le même rendu pour un poids bien moindre.",
  },
  "duplicated-javascript": {
    title: "Supprimer les doublons de JavaScript",
    description:
      "Les mêmes morceaux de code sont téléchargés plusieurs fois. Demandez à votre prestataire d'éliminer ces doublons pour alléger la page.",
  },
  "legacy-javascript": {
    title: "Ne plus envoyer de JavaScript pour anciens navigateurs",
    description:
      "Du code de compatibilité avec de très vieux navigateurs alourdit inutilement la page. Demandez de cibler uniquement les navigateurs actuels lors de la construction du site.",
  },
  "prioritize-lcp-image": {
    title: "Charger l'image principale en priorité",
    description:
      "L'image la plus visible à l'ouverture est téléchargée trop tard. Demandez de lui donner la priorité (fetchpriority) et de ne pas la charger en différé.",
  },
  "uses-responsive-images": {
    title: "Adapter la taille des images à l'écran",
    description:
      "Des images trop grandes sont envoyées à des écrans plus petits. Proposez plusieurs tailles (attribut srcset) ou redimensionnez-les à la taille réellement affichée.",
  },
  "uses-rel-preload": {
    title: "Précharger les ressources essentielles",
    description:
      "Certaines ressources indispensables sont découvertes tardivement. Demandez d'ajouter la directive preload pour les charger plus tôt, en la réservant aux fichiers vraiment critiques.",
  },
  "lcp-lazy-loaded": {
    title: "Ne pas différer l'image principale",
    description:
      "L'image la plus visible à l'ouverture est chargée en différé, ce qui retarde son apparition. Retirez le chargement différé (lazy loading) pour cette image.",
  },
  "long-tasks": {
    title: "Découper les tâches longues",
    description:
      "Des traitements trop longs figent la page et la rendent peu réactive. Demandez à votre prestataire de les fractionner ou de retirer les scripts responsables.",
  },
  "non-composited-animations": {
    title: "Éviter les animations coûteuses",
    description:
      "Certaines animations saccadent car elles sollicitent trop le navigateur. Privilégiez des animations simples de déplacement, d'échelle ou de transparence.",
  },
  "third-party-facades": {
    title: "Remplacer les services tiers lourds par des aperçus",
    description:
      "Des vidéos, cartes ou messageries intégrées se chargent dès l'ouverture. Affichez d'abord une simple image (façade) et ne chargez le service complet qu'au clic.",
  },
  "critical-request-chains": {
    title: "Raccourcir les chaînes de requêtes critiques",
    description:
      "Des fichiers n'en appellent d'autres qu'après leur propre chargement, ce qui retarde l'affichage. Réduisez le nombre de fichiers dépendants les uns des autres ou chargez-les en parallèle.",
  },
  "user-timings": {
    title: "Repères de mesure personnalisés",
    description:
      "Le site déclenche des repères de mesure internes (User Timing). Ils sont utiles aux développeurs ; si leur nombre est élevé, demandez de ne conserver que ceux dont vous avez besoin.",
  },
  "no-document-write": {
    title: "Ne plus utiliser document.write()",
    description:
      "Une méthode ancienne d'insertion de contenu ralentit la page et peut la bloquer. Demandez à votre prestataire ou à l'éditeur de l'extension concernée de la remplacer.",
  },
  "lcp-discovery-insight": {
    title: "Faciliter la découverte de l'image principale",
    description:
      "Le navigateur trouve trop tard l'élément principal de la page. Faites figurer l'image directement dans le contenu de la page, sans dépendre d'un script, et chargez-la en priorité.",
  },
  "document-latency-insight": {
    title: "Réduire le délai de chargement de la page",
    description:
      "La page elle-même met du temps à arriver : redirections, réponse lente ou absence de compression. Corrigez ces points avec votre hébergeur.",
  },
  "render-blocking-insight": {
    title: "Réduire les requêtes qui bloquent l'affichage",
    description:
      "Des fichiers de style ou de script empêchent la page de s'afficher. Chargez-les en différé ou intégrez uniquement le strict nécessaire.",
  },
  "image-delivery-insight": {
    title: "Améliorer l'envoi des images",
    description:
      "Les images pourraient être plus légères et mieux adaptées. Compressez-les, choisissez un format moderne (WebP, AVIF) et envoyez la taille réellement affichée.",
  },
  "font-display-insight": {
    title: "Afficher le texte pendant le chargement des polices",
    description:
      "Le texte reste invisible tant que les polices ne sont pas chargées. Demandez d'activer l'affichage immédiat du texte (font-display) avec une police de secours.",
  },
  "dom-size-insight": {
    title: "Optimiser la taille de la structure de la page",
    description:
      "La page contient trop d'éléments, ce qui ralentit son affichage et ses mises à jour. Simplifiez la mise en page et paginez les longues listes.",
  },
  "cls-culprits-insight": {
    title: "Identifier les causes des décalages de mise en page",
    description:
      "Des éléments précis déplacent le contenu pendant le chargement. Réservez-leur de la place (dimensions des images, bannières, polices) pour que la page reste stable.",
  },
  "network-dependency-tree-insight": {
    title: "Simplifier l'enchaînement des chargements",
    description:
      "Les fichiers se chargent les uns après les autres au lieu de se charger ensemble. Réduisez leurs dépendances et préparez à l'avance les plus importants.",
  },
  "forced-reflow-insight": {
    title: "Éviter les recalculs forcés de la mise en page",
    description:
      "Des scripts obligent le navigateur à recalculer l'affichage en cours de route, ce qui ralentit la page. Demandez à votre prestataire de corriger ou de retirer les scripts concernés.",
  },
  "third-parties-insight": {
    title: "Maîtriser les services tiers",
    description:
      "Des services externes alourdissent la page. Supprimez ceux qui ne sont pas indispensables et chargez les autres en différé.",
  },
  "duplicated-javascript-insight": {
    title: "Supprimer le JavaScript en double",
    description:
      "Les mêmes morceaux de code sont envoyés plusieurs fois. Demandez à votre prestataire de les regrouper pour alléger la page.",
  },
  "legacy-javascript-insight": {
    title: "Supprimer le JavaScript destiné aux anciens navigateurs",
    description:
      "Du code de compatibilité inutile alourdit la page. Demandez de ne cibler que les navigateurs actuels.",
  },
  "lcp-breakdown-insight": {
    title: "Comprendre où se perd le temps d'affichage principal",
    description:
      "Le délai d'apparition de l'élément principal se répartit entre réponse du serveur, découverte, chargement et affichage. Agissez d'abord sur l'étape la plus longue indiquée dans le détail.",
  },
  "viewport-insight": {
    title: "Adapter la page aux écrans mobiles",
    description:
      "La page n'indique pas correctement comment s'afficher sur mobile, ce qui peut retarder les interactions. Demandez d'ajouter la balise « viewport » adaptée.",
  },
};

/** Identifiants connus de la table. */
export const RECOMMENDATION_IDS: readonly string[] = Object.freeze(Object.keys(RECOMMENDATIONS_FR));

const NON_TRADUIT_SUFFIXE = " (titre de Google, non traduit)";
const NON_TRADUIT_DESCRIPTION =
  "Cette recommandation de Google n'est pas encore traduite. Consultez le détail dans PageSpeed Insights pour savoir quoi corriger.";

/** Texte français d'un audit ; pour un identifiant inconnu, le titre anglais de Google est conservé et signalé. */
export function localizeAudit(id: string, englishTitle: string | null): LocalizedAudit {
  const connu = Object.prototype.hasOwnProperty.call(RECOMMENDATIONS_FR, id) ? RECOMMENDATIONS_FR[id] : null;
  if (connu) return { title: connu.title, description: connu.description, translated: true };
  const titre = englishTitle && englishTitle.trim() ? englishTitle.trim() : id;
  return { title: `${titre}${NON_TRADUIT_SUFFIXE}`, description: NON_TRADUIT_DESCRIPTION, translated: false };
}
