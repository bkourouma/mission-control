import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDocument, getVersion, saveVersion } from "@/lib/seo/writing/documents";
import { editorHtmlToMarkdown, markdownToEditorHtml } from "@/lib/seo/writing/markdown";
import { json, loadSite, readBody, writingHandler, WRITING_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/markdown">;

/** Plafond du Markdown reçu (le HTML d'un document va jusqu'à 500 000 caractères). */
const MARKDOWN_MAX = 400_000;

const corpsSchema = z.object({
  markdown: z.string({ error: "Le Markdown doit être un texte." }).max(MARKDOWN_MAX, "Le texte est trop long."),
  /** `apercu` : renvoie seulement le HTML nettoyé ; `enregistrer` : crée une nouvelle version (jamais d'écrasement). */
  action: z.enum(["apercu", "enregistrer"]),
  libelle: z.string().trim().max(120).nullish(),
});

/** Le contenu du document (ou d'une version avec `?version=`) en Markdown, pour l'éditeur Markdown. */
export const GET = writingHandler(async (req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  const versionId = req.nextUrl.searchParams.get("version");
  const source = versionId ? await getVersion(site.id, docId, versionId) : await getDocument(site.id, docId);
  return json({ markdown: editorHtmlToMarkdown(source.content), title: source.title });
});

/**
 * `POST { markdown, action }` : `apercu` → `{ html }` (HTML de l'éditeur, nettoyé : balises de l'éditeur seulement, jamais de
 * script) ; `enregistrer` → nouvelle version (« Markdown » ou le libellé donné) et `{ document, version }`.
 */
export const POST = writingHandler(async (req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  const corps = await readBody(req, corpsSchema, { maxBytes: WRITING_BODY_MAX_BYTES });
  const html = markdownToEditorHtml(corps.markdown);
  if (corps.action === "apercu") return json({ html });
  if (html.trim() === "") throw new HttpError(400, "Le texte est vide : rien à enregistrer.");
  return json(await saveVersion(site.id, docId, { kind: "MANUAL_SAVE", label: corps.libelle || "Édité en Markdown", content: html }), 201);
});
