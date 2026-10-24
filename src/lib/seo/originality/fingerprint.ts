/**
 * Empreinte d'un texte : sert à savoir si un relevé d'originalité correspond encore au contenu courant.
 * Sans état, sans réseau.
 */
import { createHash } from "node:crypto";
import { htmlToText } from "@/lib/seo/writing/types";

/** NFC, toute suite d'espaces ou de sauts de ligne (y compris insécables) réduite à un espace, trim. Casse et accents conservés. */
export function normalizeForHash(text: string): string {
  return text.normalize("NFC").replace(/[\s ]+/g, " ").trim();
}

/** sha256 (hex) du texte normalisé. */
export function contentHashOf(plainText: string): string {
  return createHash("sha256").update(normalizeForHash(plainText), "utf8").digest("hex");
}

/** Empreinte d'un contenu HTML de l'éditeur (converti en texte brut d'abord). */
export function contentHashOfHtml(html: string): string {
  return contentHashOf(htmlToText(html));
}

/** Vrai si le relevé ne correspond plus au texte courant. */
export function isRunStale(runContentHash: string, currentPlainText: string): boolean {
  return runContentHash !== contentHashOf(currentPlainText);
}
