import type { Recommendation } from "../types";
import { PrerequisManquant, type ExecContext, type ExecOutcome, type ExecSite, type Executor } from "./types";

/**
 * Exécuteur WORDPRESS_DRAFT : prépare un texte (document de rédaction + rédaction IA) puis l'envoie à WordPress EN BROUILLON.
 * Jamais de publication : seul `publishDocument` parle à WordPress, et il n'envoie que des brouillons.
 */

/**
 * Hypothèse métier : un brouillon WordPress n'est pas public et sera relu dans WordPress avant toute mise en ligne ; le texte
 * est donc marqué « Validé » automatiquement juste avant l'envoi. À `false`, le texte reste en brouillon dans la rédaction et
 * l'exécution bascule en repli (l'utilisateur le valide lui-même).
 */
export const VALIDER_AVANT_ENVOI = true;

const KEYWORD_MAX = 200;
const TITLE_MAX = 300;

/** Repère écrit dans le journal pour retrouver le document lors d'un « Réessayer ». */
export const documentMarker = (docId: string): string => `[document:${docId}]`;
const MARKER_RE = /\[document:([A-Za-z0-9_-]{1,64})\]/g;

/** Extrait les identifiants de documents repérés dans un journal, du plus récent au plus ancien. */
export function documentIdsFromLog(log: string): string[] {
  return [...log.matchAll(MARKER_RE)].map((m) => m[1]).reverse();
}

const clean = (s: string): string => s.replace(/\s+/g, " ").trim();

const EDGE_PUNCT = /^[\s"'«»“”‘’.,;:!?\-–—()[\]]+|[\s"'«»“”‘’.,;:!?\-–—()[\]]+$/g;

/** Mot-clé cible dérivé du titre : sans préfixe « SEO : », ponctuation superflue retirée, 200 caractères maximum, jamais vide. */
export function deriveKeyword(rec: Pick<Recommendation, "title">): string {
  const title = clean(rec.title ?? "");
  let s = clean(title.replace(/^SEO\s*[:：]\s*/i, "").replace(EDGE_PUNCT, ""));
  if (s.length > KEYWORD_MAX) s = s.slice(0, KEYWORD_MAX).trim();
  if (s) return s;
  return title.slice(0, KEYWORD_MAX) || "Recommandation SEO";
}

/** Document de rédaction tel que l'exécuteur en a besoin. */
export interface DraftDocument {
  id: string;
  title: string;
  content: string;
}

export interface GeneratedContent {
  html: string;
  /** Coût IA (brief + article), en dollars. */
  costUsd: number;
  /** Coût du relevé des résultats de Google, s'il est connu. */
  serpCostUsd?: number;
}

export interface PublishInput {
  categoryIds: number[];
  tagIds: number[];
  newTags: string[];
  excerpt: string;
}

export interface WordPressDraftDeps {
  hasConnection(siteId: string): Promise<boolean>;
  /** Document créé par une exécution précédente de cette recommandation, s'il existe encore. */
  findPreviousDocumentId(rec: Recommendation, site: ExecSite): Promise<DraftDocument | null>;
  createDocument(site: ExecSite, input: { keyword: string; title: string; type: "ARTICLE"; sourceUrl?: string }): Promise<DraftDocument>;
  /** Peut lever une erreur d'indisponibilité (IA non configurée, plafond, DataForSEO…) : l'exécution bascule alors en repli. */
  generateContent(site: ExecSite, document: DraftDocument): Promise<GeneratedContent>;
  /** Enregistre le texte généré (version « génération IA ») et remet le document en brouillon. */
  saveContent(site: ExecSite, docId: string, html: string, title: string): Promise<void>;
  /** Passe le document au statut « Validé ». */
  validate(site: ExecSite, docId: string): Promise<void>;
  /** Envoie en brouillon WordPress (`publishDocument`). */
  publish(siteId: string, docId: string, input: PublishInput): Promise<{ editUrl: string | null }>;
  defaultCategoryId(siteId: string): Promise<number | null>;
}

/** Chemin de l'éditeur de rédaction pour ce document. */
export const editorPath = (siteId: string, docId: string): string => `/seo/${siteId}/redaction/${docId}`;

const DEP_KEYS: (keyof WordPressDraftDeps)[] = ["hasConnection", "findPreviousDocumentId", "createDocument", "generateContent", "saveContent", "validate", "publish", "defaultCategoryId"];

async function resolveDeps(partial: Partial<WordPressDraftDeps>): Promise<WordPressDraftDeps> {
  if (DEP_KEYS.every((k) => partial[k])) return partial as WordPressDraftDeps;
  // Chargement différé : les tests qui injectent tout n'importent jamais les modules réels (base, réseau, IA).
  const { defaultWordPressDraftDeps } = await import("./wordpress-reel");
  return { ...defaultWordPressDraftDeps(), ...Object.fromEntries(Object.entries(partial).filter(([, v]) => v)) } as WordPressDraftDeps;
}

/** Raison lisible (français, sans secret) d'une impossibilité de rédiger. */
function reasonOf(err: unknown): string {
  const m = err instanceof Error ? clean(err.message) : "";
  const reason = (m || "erreur inattendue pendant la rédaction").replace(/[.\s]+$/, "");
  return reason.length > 300 ? `${reason.slice(0, 299)}…` : reason;
}

export function createWordPressDraftExecutor(deps: Partial<WordPressDraftDeps> = {}): Executor {
  return {
    kind: "WORDPRESS_DRAFT",
    background: true,

    async check(_rec, site) {
      const d = await resolveDeps(deps);
      if (!(await d.hasConnection(site.id))) {
        throw new PrerequisManquant("Reliez d'abord WordPress à ce site : Paramètres › WordPress, puis cliquez de nouveau sur Appliquer.");
      }
    },

    async run(ctx: ExecContext): Promise<ExecOutcome> {
      const d = await resolveDeps(deps);
      const { rec, site, log } = ctx;

      // 1. Document de rédaction
      let doc = await d.findPreviousDocumentId(rec, site);
      if (doc) {
        await log(`Document de rédaction réutilisé (exécution précédente) ${documentMarker(doc.id)}`);
      } else {
        const keyword = deriveKeyword(rec);
        const title = clean(rec.title).slice(0, TITLE_MAX) || keyword;
        doc = await d.createDocument(site, { keyword, title, type: "ARTICLE", ...(rec.pageUrl ? { sourceUrl: rec.pageUrl } : {}) });
        await log(`Document de rédaction créé ${documentMarker(doc.id)} (mot-clé : « ${keyword} »)`);
      }
      const link = editorPath(site.id, doc.id);
      await log(`Éditeur de rédaction : ${link}`);

      const fallback = async (reason: string, costUsd: number): Promise<ExecOutcome> => {
        await log(`Repli : ${reason}`);
        return {
          type: "waiting",
          costUsd: costUsd > 0 ? costUsd : null,
          summary: `Le texte n'a pas pu être rédigé automatiquement (${reason}). Un document pré-rempli vous attend dans la rédaction : ${link}. Rédigez-le, validez-le puis envoyez-le à WordPress, ou marquez cette recommandation comme faite.`,
        };
      };

      // 2. Génération (seulement si le document n'a pas déjà de contenu)
      let costUsd = 0;
      if (doc.content.trim()) {
        await log("Le document contient déjà un texte : pas de nouvelle rédaction.");
      } else {
        await log("Rédaction du texte par l'IA (brief puis article)…");
        let generated: GeneratedContent;
        try {
          generated = await d.generateContent(site, doc);
        } catch (err) {
          return fallback(reasonOf(err), 0);
        }
        costUsd = generated.costUsd;
        await log(`Coût IA : ${generated.costUsd.toFixed(4)} $`);
        if (generated.serpCostUsd !== undefined && generated.serpCostUsd > 0) await log(`Coût du relevé des résultats de Google : ${generated.serpCostUsd.toFixed(4)} $`);
        if (!generated.html.trim()) return fallback("la rédaction a renvoyé un texte vide", costUsd);
        await d.saveContent(site, doc.id, generated.html, doc.title);
        await log("Texte enregistré dans le document (version « Génération IA »).");
      }

      // 3. Envoi en brouillon
      if (!VALIDER_AVANT_ENVOI) return fallback("l'envoi exige que vous validiez d'abord le texte", costUsd);
      await d.validate(site, doc.id);
      await log("Texte marqué Validé pour l'envoi en brouillon");
      try {
        const categoryId = await d.defaultCategoryId(site.id);
        const result = await d.publish(site.id, doc.id, { categoryIds: categoryId !== null ? [categoryId] : [], tagIds: [], newTags: [], excerpt: "" });
        await log(`Brouillon WordPress créé : ${result.editUrl ?? "(adresse non communiquée)"}`);
        return {
          type: "done",
          costUsd: costUsd > 0 ? costUsd : null,
          summary: `Brouillon WordPress prêt : ${result.editUrl ?? "ouvrez WordPress, rubrique Articles"}. Relisez-le dans WordPress avant toute mise en ligne (rien n'est publié).`,
        };
      } catch (err) {
        await log(`Envoi à WordPress refusé : le document est conservé dans la rédaction (${link}).`);
        const message = err instanceof Error && err.message ? err.message.replace(/[.\s]+$/, "") : "erreur inattendue";
        throw new Error(`L'envoi à WordPress a échoué : ${message}. Le document est conservé dans la rédaction : ${link}.`, { cause: err });
      }
    },
  };
}
