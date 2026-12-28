/**
 * Export d'un document (logique pure) et petite fonction de téléchargement côté navigateur.
 */
import type { ExportFormat } from "./api-types";
import { errorStatus } from "./service-error";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
  docx: "Exporter en Word (.docx)",
  html: "Exporter en HTML",
  md: "Exporter en Markdown (.md)",
  pdf: "Exporter le texte en PDF",
};

const EXTENSIONS: Record<ExportFormat, string> = { docx: "docx", html: "html", md: "md", pdf: "pdf" };

/** Nom de fichier de repli quand le serveur n'en renvoie pas : « document.docx ». */
export function fallbackFileName(format: ExportFormat): string {
  return `document.${EXTENSIONS[format]}`;
}

/**
 * Nom de fichier sûr : retire les séparateurs de chemin et les caractères interdits, garde l'extension attendue.
 * Un nom vide ou illisible donne le nom de repli.
 */
export function safeFileName(name: string | null | undefined, format: ExportFormat): string {
  const raw = (name ?? "").normalize("NFC");
  const base = raw
    .replace(/[\\/]+/g, "-")
    .replace(/[\u0000-\u001f<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+/, "")
    .trim()
    .slice(0, 150);
  const ext = `.${EXTENSIONS[format]}`;
  const stem = base.toLowerCase().endsWith(ext) ? base.slice(0, -ext.length).trim() : base;
  return stem ? `${stem}${ext}` : fallbackFileName(format);
}

/** Message d'erreur à afficher sous le menu : celui du serveur s'il est lisible, sinon un message générique. */
export function exportErrorMessage(error: unknown, format: ExportFormat): string {
  const generic = `L'export ${({ docx: "Word", html: "HTML", md: "Markdown", pdf: "PDF" } as const)[format]} a échoué. Réessayez dans un instant.`;
  if (!(error instanceof Error)) return generic;
  const message = error.message.trim();
  if (!message || message.length > 400 || /^Erreur( \d+)?$/.test(message)) {
    return errorStatus(error) === 501 ? "Cet export n'est pas disponible pour le moment." : generic;
  }
  return readableMessage("redaction", errorStatus(error), message);
}

/** Télécharge un fichier dans le navigateur : lien temporaire `<a download>`, puis libération de l'adresse. */
export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // Laisse le navigateur démarrer le téléchargement avant de libérer l'adresse.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
