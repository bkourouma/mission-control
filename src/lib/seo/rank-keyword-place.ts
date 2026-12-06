/**
 * Lieu d'un mot-clé suivi, dit en français, et messages « déjà suivi » ou « ajouté pour un lieu de plus » : fonctions PURES
 * (aucun accès base ni réseau), partagées par le service d'ajout (`site-keywords.ts`) et le formulaire « Ajouter un mot-clé ».
 *
 * Le même mot-clé peut être suivi dans plusieurs lieux d'un site (décision H70) : une ligne par lieu (clé unique
 * `seoSiteId + query + placeKey` dans `prisma/schema.prisma`). Seul le MÊME lieu est refusé (déjà suivi) ; un autre lieu
 * ajoute une ligne, qui compte comme un mot-clé suivi de plus et coûte un relevé de plus.
 */

/** Rappel sobre du coût d'un lieu de plus (affiché avec l'ajout). */
export const EACH_PLACE_COUNTS = "Chaque lieu suivi compte comme un mot-clé et coûte un relevé de plus.";

/** Article devant le nom des pays les plus courants (« la Côte d'Ivoire », « le Sénégal », « les États-Unis »). Inconnu = sans article. */
const COUNTRY_ARTICLES: Record<string, string> = {
  ci: "la ",
  fr: "la ",
  sn: "le ",
  ml: "le ",
  bf: "le ",
  bj: "le ",
  tg: "le ",
  cm: "le ",
  gn: "la ",
  ne: "le ",
  ma: "le ",
  dz: "l'",
  tn: "la ",
  be: "la ",
  ch: "la ",
  ca: "le ",
  us: "les ",
  gb: "le ",
  de: "l'",
  es: "l'",
  it: "l'",
  ga: "le ",
  cg: "le ",
  cd: "la ",
  gh: "le ",
  ng: "le ",
  lu: "le ",
  mr: "la ",
  td: "le ",
  cf: "la ",
  rw: "le ",
  bi: "le ",
  lr: "le ",
  sl: "la ",
  gm: "la ",
  gw: "la ",
  ke: "le ",
  za: "l'",
};

/** Le pays du site avec son article : « la Côte d'Ivoire ». Pays inconnu (« zz » ou vide) : « le pays du site ». */
export function countryPhrase(iso: string | null | undefined, label: string | null | undefined): string {
  const code = (iso ?? "").trim().toLowerCase();
  const name = (label ?? "").trim();
  if (!/^[a-z]{2}$/.test(code) || code === "zz" || !name || name.toUpperCase() === "ZZ") return "le pays du site";
  return `${COUNTRY_ARTICLES[code] ?? ""}${name}`;
}

export interface KeywordPlaceInput {
  locationCode: number | null;
  locationLabel: string | null;
}

export interface SitePlaceInput {
  /** Code ISO du pays du site (« ci »). */
  country: string;
  /** Nom du pays (« Côte d'Ivoire »), calculé par le serveur. */
  countryLabel: string;
  /** Code de lieu DataForSEO du pays du site, null s'il est inconnu. */
  locationCode: number | null;
}

/** Le mot-clé a son propre lieu (une ville), différent de celui du site. */
export function hasOwnPlace(keyword: KeywordPlaceInput, site: Pick<SitePlaceInput, "locationCode">): boolean {
  return keyword.locationCode !== null && keyword.locationCode !== site.locationCode;
}

/** Lieu suivi d'un mot-clé : « la Côte d'Ivoire » (lieu du site) ou « Abidjan, Côte d'Ivoire » (son propre lieu). */
export function keywordPlacePhrase(keyword: KeywordPlaceInput, site: SitePlaceInput): string {
  if (!hasOwnPlace(keyword, site)) return countryPhrase(site.country, site.countryLabel);
  return keyword.locationLabel?.trim() || `Lieu ${keyword.locationCode}`;
}

/**
 * Libellé du lieu PROPRE d'un mot-clé (« Abidjan, Côte d'Ivoire »), null pour le lieu du site. Sert à distinguer deux lignes
 * d'une même requête suivie dans deux lieux, partout où elles peuvent apparaître côte à côte.
 */
export function ownPlaceLabel(keyword: KeywordPlaceInput, site: SitePlaceInput): string | null {
  return hasOwnPlace(keyword, site) ? keywordPlacePhrase(keyword, site) : null;
}

/** Nom du lieu du site, sans article (« Côte d'Ivoire ») ; pays inconnu : « Pays du site ». */
export function sitePlaceName(site: Pick<SitePlaceInput, "country" | "countryLabel">): string {
  const phrase = countryPhrase(site.country, site.countryLabel);
  return phrase === "le pays du site" ? "Pays du site" : site.countryLabel.trim();
}

/** « Ce mot-clé est déjà suivi pour la Côte d'Ivoire. » */
export function alreadyTrackedMessage(placePhrase: string): string {
  return `Ce mot-clé est déjà suivi pour ${placePhrase}.`;
}

/** Une requête déjà suivie dans un autre lieu, ajoutée pour un lieu de plus. */
export interface AddedPlace {
  query: string;
  /** Lieu ajouté (« Abidjan, Côte d'Ivoire »). */
  place: string;
  /** Lieux où la requête reste suivie (« la Côte d'Ivoire »). */
  others: string[];
}

/** Requêtes citées au plus dans la notice d'un ajout en masse. */
export const ADDED_PLACES_SHOWN = 5;

const joinFr = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} et ${items[items.length - 1]}`;

/**
 * Notice d'un ajout qui crée un lieu de plus pour une requête déjà suivie ailleurs (absente s'il n'y en a pas) :
 * « « agence seo » est ajouté pour Abidjan, Côte d'Ivoire ; il reste suivi pour la Côte d'Ivoire. Chaque lieu suivi … ».
 */
export function addedPlacesNotice(added: readonly AddedPlace[]): string | undefined {
  if (added.length === 0) return undefined;
  if (added.length === 1) {
    const a = added[0]!;
    return `« ${a.query} » est ajouté pour ${a.place} ; il reste suivi pour ${joinFr(a.others)}. ${EACH_PLACE_COUNTS}`;
  }
  const shown = added.slice(0, ADDED_PLACES_SHOWN).map((a) => `« ${a.query} » pour ${a.place}`);
  const more = added.length - shown.length;
  const list = more > 0 ? `${shown.join(", ")} et ${more} autre${more > 1 ? "s" : ""}` : joinFr(shown);
  return `${added.length} mots-clés déjà suivis dans un autre lieu sont ajoutés pour un lieu de plus (${list}) ; les autres lieux restent suivis. ${EACH_PLACE_COUNTS}`;
}

// ─────────────────────────────────────────────────────────────
// Contrôle côté formulaire (avant tout envoi)
// ─────────────────────────────────────────────────────────────

/** Un mot-clé suivi du site, tel que le formulaire d'ajout le reçoit du serveur. */
export interface TrackedKeywordPlace {
  query: string;
  /** Lieu suivi, prêt à afficher (« la Côte d'Ivoire », « Abidjan, Côte d'Ivoire »). */
  place: string;
  /** Vrai si le mot-clé est suivi dans une ville (son propre lieu), faux s'il suit le lieu du site. */
  ownPlace: boolean;
}

/** Minuscules, sans accents ni espaces superflus : « Abidjan » = « abidjan » = « ABIDJAN ». */
function placeKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** La ville saisie désigne le lieu propre déjà suivi (« Abidjan » pour « Abidjan, Côte d'Ivoire »). */
function sameCity(city: string, place: string): boolean {
  const typed = placeKey(city);
  const full = placeKey(place);
  return typed === full || typed === placeKey(place.split(",")[0] ?? "");
}

/**
 * Refus à afficher avant l'envoi quand la requête (déjà normalisée) est déjà suivie DANS LE MÊME LIEU sur ce site, null sinon.
 * Même lieu : pas de ville et un suivi au niveau du pays, ou la même ville. Un autre lieu n'est pas refusé : le serveur ajoute
 * une ligne pour ce lieu (et le dit). Le serveur reste juge (une ville écrite autrement mais de même code est « déjà suivie »).
 */
export function trackedConflictMessage(query: string, city: string, tracked: readonly TrackedKeywordPlace[]): string | null {
  const typed = city.replace(/\s+/g, " ").trim();
  const hit = tracked.find((t) => t.query === query && (typed === "" ? !t.ownPlace : t.ownPlace && sameCity(typed, t.place)));
  return hit ? alreadyTrackedMessage(hit.place) : null;
}

/**
 * Avis à afficher AVANT l'envoi quand la requête (déjà normalisée) est suivie dans un AUTRE lieu : l'ajout crée un suivi de
 * plus, compté et facturé comme un mot-clé. null si elle n'est pas suivie, ou si elle l'est déjà dans ce lieu (le refus de
 * `trackedConflictMessage` s'affiche alors). `sitePlace` : lieu du site avec son article (« la Côte d'Ivoire »).
 */
export function anotherPlaceNotice(query: string, city: string, tracked: readonly TrackedKeywordPlace[], sitePlace?: string): string | null {
  if (query === "" || trackedConflictMessage(query, city, tracked)) return null;
  const places = [...new Set(tracked.filter((t) => t.query === query).map((t) => t.place))];
  if (places.length === 0) return null;
  const typed = city.replace(/\s+/g, " ").trim();
  const target = typed || sitePlace?.trim() || "le pays du site";
  return `« ${query} » est déjà suivi pour ${joinFr(places)} : l'ajouter pour ${target} crée un suivi de plus. ${EACH_PLACE_COUNTS}`;
}
