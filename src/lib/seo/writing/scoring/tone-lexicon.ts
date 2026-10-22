/**
 * Lexiques du ton : données seules, utilisées par `tone.ts`.
 *
 * Toutes les entrées sont déjà normalisées (minuscules, sans accent, apostrophe droite) pour être comparées au
 * texte passé par `normalizeText`. Les pluriels réguliers (« -s ») sont reconnus par le code : inutile de les
 * lister. Une entrée de plusieurs mots (expression) est cherchée dans le texte entouré d'espaces.
 */

/** Argot fort : pèse davantage dans l'estimation du ton. */
const STRONG_SLANG_LIST: readonly string[] = [
  "bagnole", "fric", "meuf", "flic", "keuf", "taf", "relou", "ouf", "bordel", "foutre", "bouffer",
  "fringues", "chelou", "mec", "pognon", "thune", "flemme", "merde", "putain", "con", "connard",
  "connasse", "foutu", "bosser", "kiffer", "kiffe", "nana", "mdr", "ptdr", "lol",
];

/** Vocabulaire familier courant (hors argot fort). */
const FAMILIAR_LIST: readonly string[] = [
  "bouquin", "boulot", "bosse", "bossent", "bagnoles", "gamin", "gamine", "pote", "truc", "machin",
  "sympa", "cool", "super", "nickel", "ouais", "ben", "bof", "carrement", "vachement", "hyper",
  "galere", "galerer", "kiffent", "chouette", "marrant", "rigolo", "balese", "costaud", "genial",
  "ouf", "bouffe", "zapper", "planquer", "bidule", "gosse", "bosseur",
  "baraque", "bouiner", "barbant", "craignos", "dingue", "debile", "naze", "ras-le-bol",
  "pepouze", "peinard", "gonflant", "chiant", "casse-pieds", "paumer",
  "balancer", "bidonner", "chouia",
  "illico", "nanana", "wouah", "waouh", "hop", "zou", "yep", "salut",
  "coucou", "tkt", "pk", "pcq", "ya",
  // Contractions orales
  "j'sais", "t'as", "t'es", "j'suis", "j'veux", "j'crois", "j'peux", "j'fais", "j'te", "t'sais",
  "y'a", "chuis", "chais", "jsuis", "p'tit", "p'tite", "c'te",
];

/** Expressions familières. */
const FAMILIAR_PHRASE_LIST: readonly string[] = [
  "du coup", "en gros", "n'importe quoi", "pas mal", "pas terrible", "trop bien", "au top", "a fond",
  "a mort", "a donf", "a la rache", "ca marche", "ca roule", "ca craint", "ca dechire", "ca fait plaisir",
  "je te jure", "tu vois", "tu sais", "pas de souci", "pas de panique", "un tas de", "plein de",
  "tout plein", "a peu pres", "vite fait", "bien sur que", "c'est top", "c'est cool", "c'est nul",
  "c'est genial", "en mode", "genre de", "a tout hasard", "se prendre la tete",
  "se faire des films", "ras le bol", "c'est parti", "on y va", "mine de rien", "tout ca", "et hop",
  "ni vu ni connu", "sans prise de tete", "prise de tete", "a la bonne franquette", "coup de main",
  "coup de fil", "coup de bol", "coup de chance",
];

/** Vocabulaire soutenu (mots simples). */
const FORMAL_LIST: readonly string[] = [
  "neanmoins", "toutefois", "cependant", "nonobstant", "subsequemment", "lesdits", "lesdites",
  "ledit", "ladite", "moyennant", "requerir", "requiert", "apprehender", "lequel", "laquelle",
  "lesquels", "lesquelles", "duquel", "auquel", "desquels", "desquelles", "auxquels", "auxquelles",
  "quoique", "ci-apres", "ci-dessus", "ci-dessous", "ci-joint", "susmentionne", "susdit", "susvise",
  "inherent", "ulterieurement", "anterieurement", "corollaire", "perenniser",
  "modalites", "prerogatives", "prealablement", "prealable", "averer", "avere", "averent", "averait",
  "averaient", "incombe", "incombent", "stipule", "stipulent", "acquitter", "assujetti", "ressortissant",
  "preambule", "souscripteur", "contractant", "resilier", "resiliation", "forclusion",
  "veuillez", "daigner", "sied", "advenir", "dorenavant", "quiconque", "naguere",
  "jadis", "emane", "emanent", "pareillement", "derechef", "gageure", "empreint", "fallacieux",
  "auxdits", "auxdites", "dument", "s'averer", "s'agissant", "afferent", "afferents",
  "subsidiairement", "conjointement", "solidairement", "concomitamment", "inopposable",
  "subsequent", "dependances", "iceux",
  "sus-mentionne", "consequemment", "conformement",
];

/** Expressions soutenues. */
const FORMAL_PHRASE_LIST: readonly string[] = [
  "des lors", "en outre", "par consequent", "il convient", "aupres de",
  "eu egard", "a cet egard", "au demeurant", "en sus", "quant a", "au sein de", "pourvu que", "bien que",
  "tandis que", "d'autant que", "vous etes pries", "il y a lieu", "en vertu de", "aux termes de",
  "sous reserve de", "a l'egard de", "en application de", "conformement a", "aux fins de", "en l'espece",
  "le cas echeant", "de surcroit", "il importe", "force est de", "en sus de",
  "de sorte que", "a l'effet de", "dans la mesure ou",
  "au titre de", "a ce titre", "sans prejudice",
  "il appert", "il echet", "a l'exclusion de", "a l'instar de", "en deca de",
  "pour autant que", "dans l'hypothese ou", "au regard de", "a l'issue de",
];

export const STRONG_SLANG_WORDS: ReadonlySet<string> = new Set(STRONG_SLANG_LIST);
export const FAMILIAR_WORDS: ReadonlySet<string> = new Set([...STRONG_SLANG_LIST, ...FAMILIAR_LIST]);
export const FORMAL_WORDS: ReadonlySet<string> = new Set(FORMAL_LIST);
export const FAMILIAR_PHRASES: readonly string[] = FAMILIAR_PHRASE_LIST;
export const FORMAL_PHRASES: readonly string[] = FORMAL_PHRASE_LIST;
