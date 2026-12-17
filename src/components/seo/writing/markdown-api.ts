import { api } from "@/lib/api-client";
import type { WritingDocumentDto } from "@/lib/seo/writing/types";

const base = (siteId: string, documentId: string) => `/api/seo/${encodeURIComponent(siteId)}/redaction/documents/${encodeURIComponent(documentId)}`;

export function fetchMarkdown(siteId: string, documentId: string): Promise<{ markdown: string; title: string }> {
  return api(`${base(siteId, documentId)}/markdown`);
}

export async function fetchApercuMarkdown(siteId: string, documentId: string, markdown: string): Promise<string> {
  const r = await api<{ html: string }>(`${base(siteId, documentId)}/markdown`, { method: "POST", body: { markdown, action: "apercu" } });
  return r.html;
}

export async function enregistrerMarkdown(siteId: string, documentId: string, markdown: string): Promise<WritingDocumentDto> {
  const r = await api<{ document: WritingDocumentDto }>(`${base(siteId, documentId)}/markdown`, { method: "POST", body: { markdown, action: "enregistrer" } });
  return r.document;
}

export async function importerFichier(siteId: string, documentId: string, fichier: File): Promise<WritingDocumentDto> {
  const corps = new FormData();
  corps.append("fichier", fichier, fichier.name);
  const res = await fetch(`${base(siteId, documentId)}/importer`, { method: "POST", body: corps, cache: "no-store" });
  const donnees = (await res.json().catch(() => null)) as { document?: WritingDocumentDto; error?: string } | null;
  if (!res.ok || !donnees?.document) throw new Error(donnees?.error ?? `Erreur ${res.status}`);
  return donnees.document;
}
