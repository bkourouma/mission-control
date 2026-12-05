/**
 * Lieu d'un mot-clé suivi, dit en français, et message « déjà suivi » : fonctions PURES (aucun accès base ni réseau),
 * partagées par le service d'ajout (`site-keywords.ts`) et le formulaire « Ajouter un mot-clé ».
 *
 * Limite actuelle du modèle : un mot-clé n'existe qu'UNE fois par site (clé unique `seoSiteId + query` dans
 * `prisma/schema.prisma`), avec un seul lieu. Le même mot-clé ne peut donc pas être suivi à la fois pour le pays et pour
 * une ville : on le dit clairement, et on renvoie vers la fiche du mot-clé pour changer son lieu.
 */

/** Seconde phrase du refus quand le lieu demandé diffère du lieu suivi. */
export const ONE_PLACE_AT_A_TIME = "Un mot-clé ne peut être suivi que dans un lieu à la fois pour l'instant : changez son lieu dans sa fiche.";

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

/** « Ce mot-clé est déjà suivi pour la Côte d'Ivoire. », suivi de la limite actuelle si le lieu demandé est différent. */
export function alreadyTrackedMessage(placePhrase: string, otherPlaceRequested: boolean): string {
  const first = `Ce mot-clé est déjà suivi pour ${placePhrase}.`;
  return otherPlaceRequested ? `${first} ${ONE_PLACE_AT_A_TIME}` : first;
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
 * Refus à afficher avant l'envoi quand la requête (déjà normalisée) est déjà suivie sur ce site, null sinon.
 * Même lieu (pas de ville et suivi au niveau du pays, ou même ville) : « déjà suivi pour … ». Autre lieu : le même message,
 * plus la limite actuelle (un seul lieu par mot-clé) et où changer le lieu.
 */
export function trackedConflictMessage(query: string, city: string, tracked: readonly TrackedKeywordPlace[]): string | null {
  const hit = tracked.find((t) => t.query === query);
  if (!hit) return null;
  const typed = city.replace(/\s+/g, " ").trim();
  const samePlace = typed === "" ? !hit.ownPlace : hit.ownPlace && sameCity(typed, hit.place);
  return alreadyTrackedMessage(hit.place, !samePlace);
}
