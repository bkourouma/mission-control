/**
 * Lecture Prisma des questions déjà relevées dans Google (table `SeoPaaQuestion`), réservée au serveur.
 *
 * Séparée de `brief-questions.ts` : ce dernier est importé par des composants client de l'éditeur (`brief-panel.tsx`,
 * `brief-logic.ts`). Même un `import("@/lib/db")` dynamique y entraîne le client Prisma (modules `node:*`) dans le
 * découpage client, et Turbopack ne produit alors plus la page `/seo/[siteId]/redaction/[docId]` (500 sans erreur de
 * compilation). Garde-fou : `src/components/seo/writing/client-imports.test.ts`.
 */
import type { PaaQuestionStore } from "./brief-questions";

/** Nombre maximal de lignes lues dans la base (la fusion applique ensuite sa propre borne). */
const STORE_READ_LIMIT = 30;

/** Lecture Prisma (client importé à la première utilisation). `keyword` doit déjà être normalisé (minuscules, espaces simples). */
export function createPrismaPaaQuestionStore(): PaaQuestionStore {
  return {
    async list({ siteId, keyword }) {
      const { prisma } = await import("@/lib/db");
      return prisma.seoPaaQuestion.findMany({
        where: { siteId, keyword },
        orderBy: [{ seenCount: "desc" }, { lastSeenAt: "desc" }],
        take: STORE_READ_LIMIT,
        select: { question: true, seenCount: true, lastSeenAt: true },
      });
    },
  };
}
