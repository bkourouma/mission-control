/**
 * Mots vides français, déjà NORMALISÉS (minuscules, sans accent : voir `normalizeWord` de ./normalize).
 *
 * Liste volontairement CONSERVATRICE : seuls les mots grammaticaux sans valeur pour un contenu
 * référencé y figurent (articles, prépositions, pronoms, conjonctions, adverbes très courants,
 * possessifs, démonstratifs, formes d'« être » et d'« avoir », restes d'élision).
 * Aucun mot porteur de sens (« prix », « service », « voyage », « faire », « été »…) n'y est admis.
 */
export const STOPWORDS: ReadonlySet<string> = new Set([
  // Articles et contractions
  "le", "la", "les", "un", "une", "des", "du", "de", "au", "aux",
  // Restes d'élision (« l'assurance », « qu'il », « jusqu'à »)
  "l", "d", "j", "m", "t", "s", "n", "c", "qu", "jusqu", "lorsqu", "puisqu",
  // Prépositions
  "a", "dans", "par", "pour", "sur", "sous", "avec", "sans", "chez", "vers", "entre",
  "contre", "depuis", "pendant", "avant", "apres", "selon", "malgre", "durant", "parmi",
  "hors", "envers", "lors",
  // Pronoms personnels et réfléchis
  "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "me", "te", "se",
  "moi", "toi", "soi", "lui", "eux", "leur", "leurs", "y", "en",
  // Démonstratifs
  "ce", "cet", "cette", "ces", "ceci", "cela", "ca", "celui", "celle", "ceux", "celles",
  // Possessifs
  "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "notre", "nos", "votre", "vos",
  // Relatifs et interrogatifs
  "qui", "que", "quoi", "dont", "ou", "quel", "quelle", "quels", "quelles", "lequel",
  "laquelle", "lesquels", "lesquelles", "auquel", "duquel",
  // Conjonctions
  "et", "mais", "donc", "or", "ni", "car", "si", "comme", "quand", "lorsque", "puisque",
  "parce", "tandis", "pourtant", "cependant", "toutefois", "neanmoins",
  // Adverbes et quantificateurs très courants
  "ne", "pas", "plus", "moins", "tres", "bien", "aussi", "tout", "tous", "toute", "toutes",
  "trop", "deja", "encore", "ainsi", "alors", "puis", "meme", "memes", "peu", "assez",
  "tant", "autant", "ici", "voici", "voila", "chaque", "plusieurs", "quelques", "aucun",
  "aucune", "jamais", "toujours", "voire", "surtout",
  // « être »
  "etre", "suis", "es", "est", "sommes", "etes", "sont", "etais", "etait", "etions",
  "etiez", "etaient", "fut", "serai", "seras", "sera", "serons", "serez", "seront",
  "serais", "serait", "seriez", "seraient", "soit", "soient", "sois", "soyez", "etant",
  // « avoir »
  "avoir", "ai", "as", "avons", "avez", "ont", "avais", "avait", "avions", "aviez",
  "avaient", "aurai", "auras", "aura", "aurons", "aurez", "auront", "aurais", "aurait",
  "auraient", "eu", "eue", "eus", "eues", "ayant", "aie", "aient",
  // « pouvoir » à la 3e personne, formes grammaticales sans portée thématique
  "peut", "peuvent",
]);
