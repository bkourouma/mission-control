import type { Recommendation } from "../types";
import type { ExecSite } from "./types";

/**
 * Marches à suivre des recommandations EXTERNAL_MANUAL : pur, sans accès base ni réseau.
 * Aucune promesse de résultat : on décrit des gestes à faire, jamais ce qu'ils produiront.
 */

export type GuideCategory = "SITEMAP_GSC" | "INDEXATION_URL" | "FICHE_GOOGLE" | "BING" | "ANNUAIRE_LIEN" | "GENERIQUE";

export interface GuideStep {
  text: string;
  url?: string;
}

export interface ManualGuide {
  category: GuideCategory;
  title: string;
  steps: GuideStep[];
}

const GSC_HOME = "https://search.google.com/search-console";
const FICHE_GOOGLE_URL = "https://business.google.com/";
const BING_URL = "https://www.bing.com/webmasters";
const DERNIERE_ETAPE = "Revenez ici et cliquez sur Marquer comme fait.";

/** Minuscules, sans accents. */
function normaliser(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Catégorie d'après le texte (titre + détail) ; la source ne décide pas seule. */
export function classifyGuide(rec: Pick<Recommendation, "title" | "detail" | "source">): GuideCategory {
  const t = normaliser(`${rec.title} ${rec.detail}`);
  if (/\bbing\b/.test(t)) return "BING";
  if (/fiche (d'?etablissement|google|d'?entreprise)|google business|google my business|profil d'?entreprise|etablissement google/.test(t)) return "FICHE_GOOGLE";
  if (/sitemap/.test(t)) return "SITEMAP_GSC";
  if (/indexation|indexer|inspection d'?url|inspecter l'?url/.test(t)) return "INDEXATION_URL";
  if (/annuaire|netlinking|backlink|liens? entrants?|demande de lien|obtenir un lien/.test(t)) return "ANNUAIRE_LIEN";
  return "GENERIQUE";
}

/** Nom d'hôte nu à partir du champ domaine (retire schéma, chemin, espaces). */
function hoteDe(domain: string): string {
  return domain
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .toLowerCase();
}

/** URL de page en https, normalisée (espaces et accents encodés), ou null. */
function urlHttps(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function liensGsc(site: ExecSite, pageUrl: string | null) {
  const ressource = site.gscProperty ? encodeURIComponent(site.gscProperty) : null;
  return {
    sitemaps: ressource ? `${GSC_HOME}/sitemaps?resource_id=${ressource}` : GSC_HOME,
    inspection: ressource
      ? pageUrl
        ? `${GSC_HOME}/inspect?resource_id=${ressource}&id=${encodeURIComponent(pageUrl)}`
        : `${GSC_HOME}?resource_id=${ressource}`
      : GSC_HOME,
    avecPropriete: ressource !== null,
  };
}

const ETAPE_PROPRIETE: GuideStep = { text: "Dans la liste en haut à gauche, choisissez la propriété de votre site." };

export function buildManualGuide(rec: Recommendation, site: ExecSite): ManualGuide {
  const category = classifyGuide(rec);
  const gsc = liensGsc(site, rec.pageUrl);
  const hote = hoteDe(site.domain);
  const sitemapProbable = hote ? `https://${hote}/sitemap.xml` : undefined;
  const pageHttps = urlHttps(rec.pageUrl);
  const finale: GuideStep = { text: DERNIERE_ETAPE };
  let title: string;
  let steps: GuideStep[];

  switch (category) {
    case "SITEMAP_GSC":
      title = "Soumettre le sitemap dans Search Console";
      steps = [
        { text: "Ouvrez la page Sitemaps de Search Console.", url: gsc.sitemaps },
        ...(gsc.avecPropriete ? [] : [ETAPE_PROPRIETE]),
        { text: "Vérifiez que l'adresse du sitemap s'ouvre bien dans votre navigateur (adresse probable).", url: sitemapProbable },
        { text: "Dans « Ajouter un sitemap », saisissez la fin de l'adresse (par exemple sitemap.xml) puis cliquez sur Envoyer." },
        { text: "Contrôlez la ligne ajoutée dans la liste : son état indique si Google a pu lire le fichier." },
        finale,
      ];
      break;
    case "INDEXATION_URL":
      title = "Demander l'indexation d'une URL";
      steps = [
        { text: rec.pageUrl ? "Ouvrez l'inspection de cette URL dans Search Console." : "Ouvrez Search Console.", url: gsc.inspection },
        ...(gsc.avecPropriete ? [] : [ETAPE_PROPRIETE]),
        { text: rec.pageUrl ? `Si le champ de recherche est vide, collez ${rec.pageUrl}.` : "Collez l'adresse de la page concernée dans le champ « Inspecter n'importe quelle URL »." },
        { text: "Lisez le verdict affiché, puis cliquez sur « Demander une indexation » s'il est proposé." },
        finale,
      ];
      break;
    case "FICHE_GOOGLE":
      title = "Corriger ou compléter la fiche d'établissement Google";
      steps = [
        { text: "Ouvrez votre compte de fiche d'établissement Google.", url: FICHE_GOOGLE_URL },
        { text: "Choisissez la fiche de l'établissement concerné." },
        { text: "Vérifiez ou complétez les informations visibles : nom, adresse, téléphone, horaires, catégorie, site web." },
        { text: "Enregistrez les modifications ; certaines peuvent demander une validation de la part de Google." },
        finale,
      ];
      break;
    case "BING":
      title = "Configurer Bing Webmaster Tools";
      steps = [
        { text: "Ouvrez Bing Webmaster Tools et connectez-vous.", url: BING_URL },
        { text: "Ajoutez votre site s'il n'y figure pas encore, ou sélectionnez-le dans la liste." },
        { text: "Importez-le depuis Search Console si Bing le propose, ou validez la propriété avec la méthode indiquée." },
        { text: "Dans « Sitemaps », envoyez l'adresse de votre sitemap.", url: sitemapProbable },
        finale,
      ];
      break;
    case "ANNUAIRE_LIEN":
      title = "Inscription à un annuaire ou demande de lien";
      steps = [
        { text: "Relisez le détail de la recommandation pour repérer l'annuaire ou le site à contacter." },
        { text: "Préparez les informations à fournir : nom, adresse, téléphone, description courte et adresse de votre site.", url: hote ? `https://${hote}/` : undefined },
        { text: "Faites l'inscription ou envoyez la demande de lien depuis le site concerné." },
        { text: "Notez la date de la démarche pour pouvoir relancer plus tard si besoin." },
        finale,
      ];
      break;
    default:
      title = "Marche à suivre générale";
      steps = [
        { text: "Relisez le titre, le détail et le motif de la recommandation pour savoir précisément ce qui est attendu." },
        ...(pageHttps ? [{ text: "Ouvrez la page concernée.", url: pageHttps }] : []),
        { text: "Effectuez la démarche dans l'outil ou sur le site concerné, en dehors de Mission Control." },
        { text: "Vérifiez que la modification est bien enregistrée." },
        finale,
      ];
      break;
  }

  return { category, title, steps: steps.map((s) => (s.url === undefined ? { text: s.text } : { text: s.text, url: s.url })) };
}

/** Lignes de journal lisibles : « Étape i sur N : … » puis « → lien : … » quand l'étape a un lien. */
export function renderGuide(guide: ManualGuide): string[] {
  const total = guide.steps.length;
  const lignes: string[] = [];
  guide.steps.forEach((etape, i) => {
    lignes.push(`Étape ${i + 1} sur ${total} : ${etape.text}`);
    if (etape.url) lignes.push(`→ lien : ${etape.url}`);
  });
  return lignes;
}
