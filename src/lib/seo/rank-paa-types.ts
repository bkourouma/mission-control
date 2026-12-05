/** Types partagés (serveur et écran) des questions « Autres questions posées » relevées avec les positions. */

export interface PaaQuestionDto {
  id: number;
  /** Mot-clé d'origine (minuscules, espaces normalisés). */
  keyword: string;
  /** Mot-clé suivi d'origine ; null s'il n'est plus suivi. */
  keywordId: string | null;
  question: string;
  locationCode: number | null;
  languageCode: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  /** Nombre de relevés où la question est apparue. */
  seenCount: number;
}

export interface PaaQuestionsDto {
  questions: PaaQuestionDto[];
  /** Vrai si d'autres questions existent au-delà de la limite demandée. */
  truncated: boolean;
}

/** Limite par défaut et maximale d'une lecture. */
export const PAA_DEFAULT_LIMIT = 200;
export const PAA_MAX_LIMIT = 500;
