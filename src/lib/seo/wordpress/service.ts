/**
 * Service WordPress d'un site : connexion (identifiants chiffrés), test, listes de catégories/étiquettes et envoi d'un texte
 * VALIDÉ en BROUILLON. Les identifiants ne sortent jamais d'ici en clair, sauf en mémoire pour le client ; rien n'est journalisé
 * et aucune réponse ne les contient.
 */
import { decryptJson, encryptJson } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { appendStructuredData, buildPostPayload, suggestExcerpt, validSlug } from "./article";
import { createWordPressClient, type WordPressClient, type WordPressPublicationClient } from "./client";
import { wpErrorUserMessage } from "./errors";
import { wordpressConnectionInputSchema, wordpressPublishRequestSchema, wordpressTestInputSchema } from "./schemas";
import { normalizeSiteUrl } from "./site-url";
import { createWordPressTransport } from "./transport";
import {
  WordPressError,
  type WordPressConnectionDto,
  type WordPressPublishResultDto,
  type WordPressPublishStateDto,
  type WordPressSeoFieldsDto,
  type WordPressTermsDto,
  type WordPressTestDto,
  type WpSeoPlugin,
  type WpTransport,
} from "./types";

/** Les adresses locales (http://localhost) ne sont acceptées que hors production (garde SSRF). */
export const allowLocalWordPress = (): boolean => process.env.NODE_ENV !== "production";

let transportOverride: WpTransport | null = null;
/** POUR LES TESTS : remplace le transport réseau. */
export function setWordPressTransportForTests(t: WpTransport | null): void {
  transportOverride = t;
}
/** Durée maximale d'une opération complète (envoi : plusieurs requêtes enchaînées) : au-delà, on s'arrête (TIMEOUT). */
const OPERATION_DEADLINE_MS = 60_000;

/** Transport dont toutes les requêtes partagent un délai global : chaque requête est plafonnée à ce qui reste. */
function withDeadline(inner: WpTransport, totalMs: number): WpTransport {
  const deadline = Date.now() + totalMs;
  return {
    send(req) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return Promise.reject(new WordPressError("TIMEOUT", "WordPress met trop de temps à répondre : l'opération a été interrompue. Réessayez dans un instant."));
      return inner.send({ ...req, timeoutMs: Math.min(req.timeoutMs ?? remaining, remaining) });
    },
  };
}

/** Un transport neuf par opération (délai global propre). */
const transport = (): WpTransport => withDeadline(transportOverride ?? createWordPressTransport({ allowLocal: allowLocalWordPress() }), OPERATION_DEADLINE_MS);

interface Credentials {
  username: string;
  appPassword: string;
}

const isPlausibleId = (id: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(id);

const ARCHIVED_MESSAGE = "Ce site est archivé : la connexion et les envois WordPress sont suspendus. Désarchivez-le dans Paramètres › Zone sensible pour les reprendre.";

/** Site existant ; avec `active`, un site archivé est refusé (409) : lecture et suppression de la connexion restent possibles. */
async function requireSite(siteId: string, opts: { active?: boolean } = {}): Promise<{ archived: boolean }> {
  if (!isPlausibleId(siteId)) throw notFound("Site");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  if (opts.active && site.archivedAt) throw new HttpError(409, ARCHIVED_MESSAGE);
  return { archived: site.archivedAt !== null };
}

function readCredentials(enc: string): Credentials {
  try {
    const v = decryptJson<{ username?: unknown; appPassword?: unknown }>(enc);
    if (typeof v.username === "string" && typeof v.appPassword === "string") return { username: v.username, appPassword: v.appPassword };
  } catch {
    // message générique ci-dessous : aucun détail du déchiffrement
  }
  throw new HttpError(409, "Les identifiants WordPress enregistrés sont illisibles (clé de chiffrement modifiée ou données corrompues). Saisissez-les de nouveau dans Paramètres › WordPress.");
}

type ConnectionRow = NonNullable<Awaited<ReturnType<typeof prisma.seoWordPressConnection.findUnique>>>;

function toDto(row: ConnectionRow | null): WordPressConnectionDto {
  if (!row) return { configured: false, siteUrl: null, defaultCategoryId: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null };
  return {
    configured: true,
    siteUrl: row.url,
    defaultCategoryId: row.defaultCategoryId,
    lastTestAt: row.lastTestAt ? row.lastTestAt.toISOString() : null,
    lastTestOk: row.lastTestOk,
    lastTestMessage: row.lastTestMessage,
  };
}

export async function getConnection(siteId: string): Promise<WordPressConnectionDto> {
  await requireSite(siteId);
  return toDto(await prisma.seoWordPressConnection.findUnique({ where: { siteId } }));
}

/** Enregistre la connexion. Adresse modifiée ou première configuration : identifiants obligatoires. */
export async function saveConnection(siteId: string, rawInput: unknown): Promise<WordPressConnectionDto> {
  await requireSite(siteId, { active: true });
  const input = wordpressConnectionInputSchema.parse(rawInput);
  const url = normalizeSiteUrl(input.siteUrl, { allowLocal: allowLocalWordPress() });
  const existing = await prisma.seoWordPressConnection.findUnique({ where: { siteId } });
  const hasCreds = input.username !== undefined && input.appPassword !== undefined;
  const urlChanged = !existing || existing.url.toLowerCase() !== url.toLowerCase();
  if (urlChanged && !hasCreds) {
    throw new HttpError(400, existing ? "L'adresse a changé : saisissez de nouveau l'utilisateur et le mot de passe d'application." : "Saisissez l'utilisateur et le mot de passe d'application WordPress.");
  }
  const defaultCategoryId = input.defaultCategoryId === undefined ? (existing?.defaultCategoryId ?? null) : input.defaultCategoryId;
  const reset = hasCreds || urlChanged ? { lastTestAt: null, lastTestOk: null, lastTestMessage: null } : {};
  const credentialsEnc = hasCreds ? encryptJson({ username: input.username, appPassword: input.appPassword }) : null;
  const row = existing
    ? await prisma.seoWordPressConnection.update({ where: { siteId }, data: { url, defaultCategoryId, ...reset, ...(credentialsEnc ? { credentialsEnc } : {}) } })
    : await prisma.seoWordPressConnection.create({ data: { siteId, url, defaultCategoryId, credentialsEnc: credentialsEnc as string } });
  return toDto(row);
}

export async function deleteConnection(siteId: string): Promise<void> {
  await requireSite(siteId);
  await prisma.seoWordPressConnection.deleteMany({ where: { siteId } });
}

async function loadClient(siteId: string): Promise<{ client: WordPressClient; row: ConnectionRow }> {
  const row = await prisma.seoWordPressConnection.findUnique({ where: { siteId } });
  if (!row) throw new HttpError(400, "WordPress n'est pas relié à ce site : configurez-le dans Paramètres › WordPress.");
  const creds = readCredentials(row.credentialsEnc);
  return { client: createWordPressClient({ baseUrl: row.url, username: creds.username, appPassword: creds.appPassword, transport: transport() }), row };
}

/** Client de publication réservé au moteur de politique, avec le transport sécurisé habituel. */
export async function loadWordPressPublicationClient(siteId: string): Promise<{ client: WordPressPublicationClient; siteUrl: string }> {
  await requireSite(siteId, { active: true });
  const row = await prisma.seoWordPressConnection.findUnique({ where: { siteId } });
  if (!row) throw new HttpError(409, "Connexion WordPress absente");
  const credentials = readCredentials(row.credentialsEnc);
  return { client: createWordPressClient({ baseUrl: row.url, ...credentials, transport: transport() }), siteUrl: row.url };
}

export async function testWordPressPublicationConnection(siteId: string): Promise<boolean> {
  const { client } = await loadWordPressPublicationClient(siteId);
  try { await client.assertCanPublish(); return true; }
  catch { return false; }
}

async function recordTest(siteId: string, ok: boolean, message: string): Promise<void> {
  await prisma.seoWordPressConnection.updateMany({ where: { siteId }, data: { lastTestAt: new Date(), lastTestOk: ok, lastTestMessage: message.slice(0, 500) } });
}

/** Test de connexion : avec des valeurs saisies (non enregistrées) ou avec la connexion enregistrée. Ne lève pas pour une erreur WordPress. */
export async function testConnection(siteId: string, rawInput: unknown): Promise<WordPressTestDto> {
  const site = await requireSite(siteId);
  const input = wordpressTestInputSchema.parse(rawInput ?? {});
  const typed = "siteUrl" in input && input.siteUrl !== undefined ? (input as { siteUrl: string; username: string; appPassword: string }) : null;
  // Des identifiants saisis ne sont pas essayés sur un site archivé ; la connexion enregistrée reste testable.
  if (typed && site.archived) throw new HttpError(409, ARCHIVED_MESSAGE);
  try {
    let client: WordPressClient;
    if (typed) {
      const baseUrl = normalizeSiteUrl(typed.siteUrl, { allowLocal: allowLocalWordPress() });
      client = createWordPressClient({ baseUrl, username: typed.username, appPassword: typed.appPassword, transport: transport() });
    } else {
      client = (await loadClient(siteId)).client;
    }
    const result = await client.testConnection();
    const message = result.canEditPosts
      ? `Connexion réussie en tant que « ${result.userName} ». Les envois seront toujours des brouillons.`
      : `Connexion réussie en tant que « ${result.userName} », mais ce compte ne peut pas créer d'articles : utilisez un compte Auteur ou supérieur.`;
    if (!typed) await recordTest(siteId, result.canEditPosts, message);
    return { ok: true, message, userName: result.userName, canEditPosts: result.canEditPosts };
  } catch (err) {
    if (err instanceof WordPressError) {
      const message = wpErrorUserMessage(err);
      if (!typed) await recordTest(siteId, false, message);
      return { ok: false, message, code: err.code };
    }
    throw err;
  }
}

export async function getTerms(siteId: string): Promise<WordPressTermsDto> {
  await requireSite(siteId);
  const { client } = await loadClient(siteId);
  const [categories, tags] = await Promise.all([client.listCategories(), client.listTags()]);
  return { categories, tags };
}

/* ───────────── Envoi d'un texte ───────────── */

async function loadDocument(siteId: string, docId: string) {
  if (!isPlausibleId(docId) || !isPlausibleId(siteId)) throw notFound("Document");
  const row = await prisma.seoWritingDocument.findFirst({ where: { id: docId, siteId } });
  if (!row) throw notFound("Document");
  return row;
}

function sendBlockReason(doc: { status: string; content: string }): string | null {
  if (doc.status !== "VALIDATED") return "Seuls les textes au statut « Validé » peuvent être envoyés vers WordPress. Passez ce texte en « Validé », puis enregistrez-le.";
  if (!doc.content.trim()) return "Ce texte est vide : rien à envoyer.";
  return null;
}

/**
 * Vrai si la capacité « WORDPRESS_PUBLISH » (publication automatique) est active sur le site. Même lecture que le moteur
 * (src/lib/seo/operations/publication.ts, tickWordPressPublications). Lecture directe de la table : importer
 * operations/capacites créerait un cycle (capacites → qualification → ce service).
 */
async function isAutopublishActive(siteId: string): Promise<boolean> {
  const row = await prisma.seoCapability.findUnique({ where: { siteId_capability: { siteId, capability: "WORDPRESS_PUBLISH" } }, select: { enabled: true } });
  return row?.enabled === true;
}

const STRUCTURED_DATA_AUTOPUBLISH_MESSAGE =
  "La publication automatique est active sur ce site : les données structurées ne peuvent pas être ajoutées au contenu. Décochez la case « Inclure les données structurées » (ou désactivez la publication automatique) puis réessayez.";

export async function getPublishState(siteId: string, docId: string): Promise<WordPressPublishStateDto> {
  const site = await requireSite(siteId);
  const doc = await loadDocument(siteId, docId);
  const conn = await prisma.seoWordPressConnection.findUnique({ where: { siteId }, select: { defaultCategoryId: true } });
  const reason = site.archived ? ARCHIVED_MESSAGE : sendBlockReason(doc);
  const structuredDataBlockedByAutopublish = await isAutopublishActive(siteId);
  return {
    configured: conn !== null,
    canSend: conn !== null && reason === null,
    reason,
    previous:
      doc.wpPostId !== null
        ? { postId: doc.wpPostId, editUrl: doc.wpPostUrl, status: doc.wpStatus, sentAt: doc.wpSentAt ? doc.wpSentAt.toISOString() : null }
        : null,
    defaultCategoryId: conn?.defaultCategoryId ?? null,
    suggestedTitle: doc.title.trim() || doc.keyword,
    suggestedExcerpt: suggestExcerpt(doc.content),
    slug: validSlug(doc.slug),
    hasStructuredData: appendStructuredData("", doc.structuredData).included,
    hasSeoTitle: Boolean(doc.seoTitle?.trim()),
    hasMetaDescription: Boolean(doc.metaDescription?.trim()),
    structuredDataBlockedByAutopublish,
  };
}

const SEO_PLUGIN_LABEL: Record<WpSeoPlugin, string> = { yoast: "Yoast SEO", rank_math: "Rank Math" };

/**
 * Titre SEO et méta-description vers l'extension de référencement du site (Yoast SEO ou Rank Math), APRÈS l'envoi du brouillon.
 * Ne lève JAMAIS : tout échec devient un statut, l'envoi de l'article reste réussi.
 */
async function sendSeoFields(client: WordPressClient, postId: number, doc: { seoTitle: string | null; metaDescription: string | null }): Promise<WordPressSeoFieldsDto> {
  const title = doc.seoTitle?.trim() ?? "";
  const description = doc.metaDescription?.trim() ?? "";
  if (!title && !description) {
    return { plugin: null, status: "nothing_to_send", message: "Ce texte n'a ni titre SEO ni méta-description à transmettre à une extension de référencement." };
  }
  let plugin: WpSeoPlugin | null = null;
  try {
    plugin = await client.detectSeoPlugin();
    if (!plugin) {
      return {
        plugin: null,
        status: "not_detected",
        message: "Aucune extension de référencement (Yoast SEO ou Rank Math) n'a été détectée sur le site : le titre SEO et la méta-description n'ont pas été transmis. Renseignez-les dans WordPress si besoin.",
      };
    }
    const label = SEO_PLUGIN_LABEL[plugin];
    const accepted = await client.writeSeoFields(postId, plugin, { title, description });
    return accepted
      ? { plugin, status: "accepted", message: `Le titre SEO et la méta-description ont été transmis à ${label}.` }
      : { plugin, status: "refused", message: `Le site n'a pas accepté le titre SEO et la méta-description pour ${label} : renseignez-les dans WordPress. L'article, lui, a bien été envoyé.` };
  } catch {
    const label = plugin ? ` pour ${SEO_PLUGIN_LABEL[plugin]}` : "";
    return { plugin, status: "error", message: `Le titre SEO et la méta-description n'ont pas pu être transmis${label} : renseignez-les dans WordPress. L'article, lui, a bien été envoyé.` };
  }
}

const sending = new Set<string>();

export interface PublishDocumentOptions {
  /**
   * Écrit le titre SEO et la méta-description dans Yoast / Rank Math (détection de l'extension + écriture `meta`). FAUX par défaut :
   * le chemin automatique (superviseur) fait alors exactement les mêmes requêtes qu'avant, et `seoFields.status` vaut « not_requested ».
   * Seule la route manuelle d'envoi passe `true`.
   */
  writeSeoPluginFields?: boolean;
}

/** Envoie le texte en brouillon (création) ou met à jour le même article. Jamais de publication. */
export async function publishDocument(siteId: string, docId: string, rawInput: unknown, options: PublishDocumentOptions = {}): Promise<WordPressPublishResultDto> {
  await requireSite(siteId, { active: true });
  const input = wordpressPublishRequestSchema.parse(rawInput);
  // Le moteur de publication automatique compare le contenu du brouillon à celui qu'il calcule (sans JSON-LD) : un bloc ajouté
  // ici le ferait refuser (409) et bloquerait toutes les publications du site. On refuse donc, sans ignorer en silence.
  if (input.includeStructuredData && (await isAutopublishActive(siteId))) throw new HttpError(409, STRUCTURED_DATA_AUTOPUBLISH_MESSAGE);
  if (!isPlausibleId(docId)) throw notFound("Document");
  // Verrou pris AVANT de lire le document : sinon un envoi qui se termine entre cette lecture et le verrou laisse un
  // `wpPostId` périmé (null) et le second envoi crée un deuxième brouillon au lieu de mettre à jour le premier.
  if (sending.has(docId)) throw new HttpError(409, "Un envoi est déjà en cours pour ce texte.");
  sending.add(docId);
  try {
    const doc = await loadDocument(siteId, docId);
    const reason = sendBlockReason(doc);
    if (reason) throw new HttpError(409, reason);
    const { client, row } = await loadClient(siteId);

    // L'article précédent doit venir de CE WordPress : sinon son identifiant ne désigne pas le même article.
    const previousId = input.createNew ? null : doc.wpPostId;
    if (previousId !== null && !(doc.wpPostUrl ?? "").toLowerCase().startsWith(`${row.url.toLowerCase()}/wp-admin/`)) {
      throw new WordPressError("POST_GONE", "Ce texte a été envoyé vers une autre adresse WordPress. Envoyez-le comme nouvel article.");
    }
    // Rien n'est créé dans WordPress (étiquettes comprises) tant que l'article n'est pas reconnu comme encore modifiable.
    if (previousId !== null) await client.assertEditable(previousId);
    const newTags = input.newTags.length > 0 ? await client.findOrCreateTags(input.newTags) : [];
    const payload = buildPostPayload({
      title: doc.title,
      keyword: doc.keyword,
      contentHtml: doc.content,
      excerpt: input.excerpt,
      categoryIds: input.categoryIds,
      tagIds: [...input.tagIds, ...newTags.map((t) => t.id)],
      slug: doc.slug,
      ...(input.includeStructuredData ? { structuredData: doc.structuredData } : {}),
    });
    const result = previousId !== null ? await client.updateDraft(previousId, payload) : await client.createDraft(payload);
    const sentAt = new Date();
    try {
      await prisma.seoWritingDocument.update({
        where: { id: docId },
        data: { wpPostId: result.id, wpPostUrl: result.editUrl, wpStatus: result.status, wpSentAt: sentAt },
      });
    } catch {
      throw new HttpError(500, `L'article a bien été envoyé à WordPress (numéro ${result.id}) mais son suivi n'a pas pu être enregistré : retrouvez-le dans WordPress.`);
    }
    // Étape facultative, après le brouillon et son suivi : un refus ou une panne ne fait jamais échouer l'envoi.
    const seoFields: WordPressSeoFieldsDto = options.writeSeoPluginFields
      ? await sendSeoFields(client, result.id, doc)
      : { plugin: null, status: "not_requested", message: "L'écriture du titre SEO et de la méta-description dans une extension SEO n'a pas été demandée." };
    return {
      postId: result.id,
      editUrl: result.editUrl,
      status: result.status,
      sentAt: sentAt.toISOString(),
      updated: previousId !== null,
      slug: payload.slug ?? null,
      structuredDataIncluded: input.includeStructuredData && appendStructuredData("", doc.structuredData).included,
      seoFields,
    };
  } finally {
    sending.delete(docId);
  }
}
