import type { PrismaClient } from "@/generated/prisma/client";
import { PAA_DEFAULT_LIMIT, PAA_MAX_LIMIT, type PaaQuestionDto, type PaaQuestionsDto } from "@/lib/seo/rank-paa-types";

export type { PaaQuestionDto, PaaQuestionsDto } from "@/lib/seo/rank-paa-types";

/**
 * Questions « Autres questions posées » (People Also Ask) relevées dans les pages de résultats. Elles sont lues dans les
 * relevés de positions déjà payés : aucun appel DataForSEO supplémentaire, ni à l'écriture ni à la lecture.
 */

/** Texte de mot-clé comme dans SeoKeyword.query : minuscules, espaces normalisés. */
export function normalizePaaKeyword(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export interface PaaRecordInput {
  siteId: string;
  keywordId: string;
  /** Texte du mot-clé (normalisé ici). */
  keyword: string;
  locationCode: number | null;
  languageCode: string | null;
  questions: readonly string[];
  now: Date;
}

/**
 * Enregistre les questions d'un relevé : une ligne par (site, mot-clé, question) ; une question déjà connue voit son compteur
 * augmenter et sa date de dernier relevé avancer. Boucle séquentielle simple (20 questions au plus par relevé).
 * Retourne le nombre de questions écrites.
 */
export async function recordPaaQuestions(db: PrismaClient, input: PaaRecordInput): Promise<number> {
  const keyword = normalizePaaKeyword(input.keyword);
  if (!keyword || input.questions.length === 0) return 0;
  let written = 0;
  for (const question of input.questions) {
    if (!question.trim()) continue;
    await db.seoPaaQuestion.upsert({
      where: { siteId_keyword_question: { siteId: input.siteId, keyword, question } },
      create: {
        siteId: input.siteId,
        keywordId: input.keywordId,
        keyword,
        question,
        locationCode: input.locationCode,
        languageCode: input.languageCode,
        firstSeenAt: input.now,
        lastSeenAt: input.now,
        seenCount: 1,
      },
      update: {
        keywordId: input.keywordId,
        locationCode: input.locationCode,
        languageCode: input.languageCode,
        lastSeenAt: input.now,
        seenCount: { increment: 1 },
      },
    });
    written++;
  }
  return written;
}

/** Limite demandée ramenée dans les bornes. */
export function clampPaaLimit(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return PAA_DEFAULT_LIMIT;
  return Math.min(PAA_MAX_LIMIT, Math.max(1, Math.floor(value)));
}

/** Questions d'un site, les plus récemment vues d'abord (puis les plus fréquentes) ; filtre facultatif par mot-clé d'origine. */
export async function listPaaQuestions(db: PrismaClient, siteId: string, opts: { keyword?: string | null; limit?: number | null } = {}): Promise<PaaQuestionsDto> {
  const limit = clampPaaLimit(opts.limit);
  const keyword = opts.keyword ? normalizePaaKeyword(opts.keyword) : "";
  const rows = await db.seoPaaQuestion.findMany({
    where: { siteId, ...(keyword ? { keyword } : {}) },
    orderBy: [{ lastSeenAt: "desc" }, { seenCount: "desc" }, { id: "asc" }],
    take: limit + 1,
  });
  const questions: PaaQuestionDto[] = rows.slice(0, limit).map((r) => ({
    id: r.id,
    keyword: r.keyword,
    keywordId: r.keywordId,
    question: r.question,
    locationCode: r.locationCode,
    languageCode: r.languageCode,
    firstSeenAt: r.firstSeenAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
    seenCount: r.seenCount,
  }));
  return { questions, truncated: rows.length > limit };
}
