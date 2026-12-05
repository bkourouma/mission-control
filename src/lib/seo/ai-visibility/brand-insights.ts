/** Rang moyen de la marque et répartition des tonalités estimées, par modèle. Fonction pure ; accepte les anciennes lignes (valeurs absentes). */
import type { ModelBrandInsight, ScoreRow, Sentiment } from "./types";
import { SENTIMENT_VALUES } from "./types";

export function parseSentiment(value: unknown): Sentiment | null {
  return typeof value === "string" && (SENTIMENT_VALUES as readonly string[]).includes(value) ? (value as Sentiment) : null;
}

export function parseBrandRank(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

/**
 * Tonalité retenue pour une réponse : elle n'existe que si la marque est nommée dans le texte (c'est-à-dire si la réponse a un rang).
 * Une tonalité stockée sur une réponse sans rang (anciennes données, démonstration) est ignorée.
 */
export function effectiveSentiment(brandRank: unknown, sentiment: unknown): Sentiment | null {
  return parseBrandRank(brandRank) === null ? null : parseSentiment(sentiment);
}

export function brandInsightsByModel(rows: ScoreRow[], models: string[]): ModelBrandInsight[] {
  return models.map((model) => {
    let rankSum = 0;
    let ranked = 0;
    let unrated = 0;
    const sentiments = { positive: 0, neutral: 0, negative: 0 };
    for (const r of rows) {
      if (r.model !== model || r.failed) continue;
      const rank = parseBrandRank(r.brandRank);
      // Rang et tonalité portent sur le même ensemble : les réponses qui nomment la marque dans le texte.
      if (rank === null) {
        unrated += 1;
        continue;
      }
      rankSum += rank;
      ranked += 1;
      const sentiment = parseSentiment(r.sentiment);
      if (sentiment) sentiments[sentiment] += 1;
      else unrated += 1;
    }
    return { model, rankedAnswers: ranked, averageRank: ranked === 0 ? null : Math.round((rankSum / ranked) * 10) / 10, sentiments, unrated };
  });
}
