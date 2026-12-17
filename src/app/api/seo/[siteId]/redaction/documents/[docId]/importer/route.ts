import type { NextRequest } from "next/server";
import { HttpError } from "@/lib/http";
import { lireReglagesPiecesJointes } from "@/lib/seo/chat/pieces-jointes/config";
import { detecterFichier, nettoyerNom } from "@/lib/seo/chat/pieces-jointes/detection";
import { saveVersion } from "@/lib/seo/writing/documents";
import { sanitizeEditorHtml } from "@/lib/seo/writing/editor-html";
import { markdownToEditorHtml } from "@/lib/seo/writing/markdown";
import { json, loadSite, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/importer">;

const CONTENU_MAX = 500_000;

/**
 * Importe un fichier (.md, .txt, .docx) comme NOUVELLE version du document (multipart, champ `fichier`). Le type est vérifié sur
 * le contenu (mêmes contrôles que les pièces jointes du chat : macros, archives piégées, fichiers protégés refusés) ; le HTML
 * obtenu est réduit aux balises de l'éditeur. L'historique n'est jamais réécrit.
 */
export const POST = writingHandler(async (req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  const reglages = lireReglagesPiecesJointes();
  if (!/^multipart\/form-data/i.test(req.headers.get("content-type") ?? "")) {
    throw new HttpError(400, "Envoyez le fichier en multipart/form-data (champ « fichier »).");
  }
  const declare = Number(req.headers.get("content-length"));
  if (Number.isFinite(declare) && declare > reglages.tailleMaxOctets + 64 * 1024) {
    await req.body?.cancel().catch(() => undefined);
    throw new HttpError(413, "Fichier trop volumineux.");
  }
  const formulaire = await req.formData().catch(() => null);
  const fichier = formulaire?.get("fichier");
  if (!fichier || typeof fichier === "string") throw new HttpError(400, "Aucun fichier reçu (champ « fichier »).");
  if (fichier.size > reglages.tailleMaxOctets) throw new HttpError(413, "Fichier trop volumineux.");

  const contenu = Buffer.from(await fichier.arrayBuffer());
  const detection = detecterFichier(contenu, fichier.name);
  if (!detection.ok) throw new HttpError(400, detection.message);
  if (detection.type !== "md" && detection.type !== "txt" && detection.type !== "docx") {
    throw new HttpError(400, "Seuls les fichiers .md, .txt et .docx peuvent être importés comme version.");
  }

  let html: string;
  if (detection.type === "docx") {
    try {
      const mammoth = (await import("mammoth")).default;
      html = sanitizeEditorHtml((await mammoth.convertToHtml({ buffer: contenu })).value);
    } catch {
      throw new HttpError(400, "Ce fichier Word n'a pas pu être lu.");
    }
  } else {
    html = markdownToEditorHtml(contenu.toString("utf8"));
  }
  if (html.trim() === "") throw new HttpError(400, "Aucun texte exploitable dans ce fichier.");
  if (html.length > CONTENU_MAX) throw new HttpError(413, "Le contenu importé est trop long pour un document.");

  const nom = nettoyerNom(fichier.name);
  return json(await saveVersion(site.id, docId, { kind: "MANUAL_SAVE", label: `Import : ${nom}`.slice(0, 120), content: html }), 201);
});
