/**
 * Générateur d'invites : propose des questions à partir des mots-clés suivis, des concurrents et de la fiche du site, selon des
 * gabarits (meilleur choix, comparatif, avis, prix, alternative, « qu'est-ce que »). Fonction pure : ne lit rien, n'écrit rien,
 * n'appelle aucun modèle. L'utilisateur coche ensuite les propositions à ajouter.
 */
import { keywordToPromptText, normalizePromptText, promptKey, promptTextSchema } from "./prompts";
import { MAX_PROMPT_LENGTH, type PromptOrigin } from "./types";

export type SuggestionTemplate = "about" | "reviews" | "compare" | "alternative" | "best" | "price";

export interface PromptSuggestion {
  text: string;
  template: SuggestionTemplate;
  /** `keyword` si l'invite est tirée d'un mot-clé suivi, `manual` sinon (aucune autre valeur n'existe). */
  origin: PromptOrigin;
  /** Mot-clé ou concurrent à l'origine de la proposition (affiché pour s'y retrouver). */
  basis: string | null;
}

export interface GeneratorInput {
  site: { name: string; domain: string; city?: string | null; country?: string | null; language?: string | null };
  keywords: string[];
  competitors: { domain: string; name?: string | null }[];
  /** Textes des invites déjà enregistrées (dédoublonnage). */
  existing: string[];
  /** Place restante sous le plafond. */
  room: number;
}

export interface GeneratorResult {
  suggestions: PromptSuggestion[];
  /** Propositions écartées car déjà présentes parmi les invites. */
  skippedDuplicates: number;
  /** Propositions valables écartées faute de place sous le plafond. */
  skippedNoRoom: number;
}

/** Au plus, par gabarit à base de mot-clé / de concurrent. */
export const MAX_KEYWORDS_USED = 8;
export const MAX_COMPETITORS_USED = 5;
/** Au plus de propositions renvoyées en une fois. */
export const MAX_SUGGESTIONS = 40;

/** Pays → groupe prépositionnel (« en Côte d'Ivoire », « au Sénégal »). Inconnu : aucun lieu ajouté. */
const COUNTRY_FR: Record<string, string> = {
  ci: "en Côte d'Ivoire", sn: "au Sénégal", fr: "en France", ma: "au Maroc", cm: "au Cameroun", bf: "au Burkina Faso", ml: "au Mali",
  tg: "au Togo", bj: "au Bénin", ga: "au Gabon", cd: "en RD Congo", cg: "au Congo", dz: "en Algérie", tn: "en Tunisie", gn: "en Guinée",
  ne: "au Niger", mg: "à Madagascar", be: "en Belgique", ch: "en Suisse", ca: "au Canada", gh: "au Ghana", ng: "au Nigeria",
};
const COUNTRY_EN: Record<string, string> = {
  ci: "in Côte d'Ivoire", sn: "in Senegal", fr: "in France", ma: "in Morocco", cm: "in Cameroon", bf: "in Burkina Faso", ml: "in Mali",
  tg: "in Togo", bj: "in Benin", ga: "in Gabon", cd: "in DR Congo", cg: "in Congo", dz: "in Algeria", tn: "in Tunisia", gn: "in Guinea",
  ne: "in Niger", mg: "in Madagascar", be: "in Belgium", ch: "in Switzerland", ca: "in Canada", gh: "in Ghana", ng: "in Nigeria",
  us: "in the United States", gb: "in the United Kingdom",
};

const QUESTION_LIKE = /\?\s*$|^(comment|pourquoi|quel|quelle|quels|quelles|qui|où|quand|combien|est-ce|quoi|que|qu['’]|how|why|what|which|who|where|when)(?=[\s'’]|$)/i;

const clean = (s: string | null | undefined): string => normalizePromptText((s ?? "").replace(/[\u0000-\u001F\u007F-\u009F<>]/g, " "));

function place(site: GeneratorInput["site"], english: boolean): string {
  const city = clean(site.city);
  if (city) return english ? ` in ${city}` : ` à ${city}`;
  const country = (site.country ?? "").trim().toLowerCase();
  const label = (english ? COUNTRY_EN : COUNTRY_FR)[country];
  return label ? ` ${label}` : "";
}

/** Coupe sans casser un mot, pour laisser de la place au gabarit. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trim();
}

export function generatePromptSuggestions(input: GeneratorInput): GeneratorResult {
  const english = (input.site.language ?? "fr").toLowerCase().startsWith("en");
  const brand = clean(input.site.name) || clean(input.site.domain);
  const where = place(input.site, english);

  const competitors = input.competitors
    .map((c) => ({ label: clean(c.name) || clean(c.domain), domain: clean(c.domain) }))
    .filter((c) => c.label && c.domain)
    .slice(0, MAX_COMPETITORS_USED);

  const seenKeywords = new Set<string>();
  const keywords: string[] = [];
  for (const raw of input.keywords) {
    const kw = clean(raw).toLowerCase();
    if (!kw || kw.length > 80 || QUESTION_LIKE.test(kw) || seenKeywords.has(promptKey(kw))) continue;
    seenKeywords.add(promptKey(kw));
    keywords.push(kw);
    if (keywords.length >= MAX_KEYWORDS_USED) break;
  }

  const candidates: PromptSuggestion[] = [];
  const add = (template: SuggestionTemplate, text: string, origin: PromptOrigin, basis: string | null) => candidates.push({ text, template, origin, basis });
  const brandShort = shorten(brand, 80);

  // Ordre : de la marque vers les concurrents, puis les mots-clés ; une limite de place garde donc d'abord le plus pertinent.
  if (brandShort) {
    if (english) {
      add("about", `What is ${brandShort}?`, "manual", null);
      add("reviews", `${brandShort} reviews: is it worth it?`, "manual", null);
    } else {
      add("about", `Qu'est-ce que ${brandShort} ?`, "manual", null);
      add("reviews", `Quels sont les avis sur ${brandShort} ?`, "manual", null);
    }
  }
  for (const c of competitors) {
    const label = shorten(c.label, 80);
    if (brandShort) {
      add("compare", english ? `${brandShort} vs ${label}: which one should I choose?` : `${brandShort} ou ${label} : lequel choisir ?`, "manual", c.label);
    }
    add("alternative", english ? `What is the best alternative to ${label}?` : `Quelle est la meilleure alternative à ${label} ?`, "manual", c.label);
  }
  for (const kw of keywords) {
    const topic = shorten(kw, 120);
    add("best", english ? `What is the best ${topic}${where}?` : `Quel est le meilleur choix pour ${topic}${where} ?`, "keyword", kw);
    add("price", english ? `How much does ${topic} cost${where}?` : `Quel est le prix pour ${topic}${where} ?`, "keyword", kw);
  }
  // Un mot-clé déjà formulé en question reste proposé tel quel (même transformation que l'import).
  for (const raw of input.keywords) {
    const kw = clean(raw);
    if (kw && QUESTION_LIKE.test(kw) && candidates.length < MAX_SUGGESTIONS * 2) {
      const text = keywordToPromptText(kw);
      if (text) add("best", text, "keyword", kw);
    }
  }

  const seen = new Set(input.existing.map(promptKey));
  const room = Number.isFinite(input.room) ? Math.max(0, Math.floor(input.room)) : 0;
  const limit = Math.min(room, MAX_SUGGESTIONS);
  const suggestions: PromptSuggestion[] = [];
  let skippedDuplicates = 0;
  let skippedNoRoom = 0;
  for (const c of candidates) {
    const text = shorten(c.text, MAX_PROMPT_LENGTH);
    const parsed = promptTextSchema.safeParse(text);
    if (!parsed.success) continue;
    const key = promptKey(parsed.data);
    if (seen.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(key);
    if (suggestions.length < limit) suggestions.push({ ...c, text: parsed.data });
    else skippedNoRoom += 1;
  }
  return { suggestions, skippedDuplicates, skippedNoRoom };
}
