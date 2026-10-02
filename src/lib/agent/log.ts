import type { CardPatch } from "@/lib/schemas";

/**
 * Une ligne de journal par écriture de l'agent. Jamais de secret ni de contenu d'email :
 * seulement des identifiants, le titre (tronqué, sur une seule ligne) et le nom du projet.
 */

const oneLine = (s: string, max = 80) => s.replace(/\s+/g, " ").trim().slice(0, max);

export const projectCreatedLine = (name: string) => `[agent] projet créé « ${oneLine(name)} »`;

export const cardCreatedLine = (title: string, projectName: string) => `[agent] carte créée « ${oneLine(title)} » dans « ${oneLine(projectName)} »`;

/** `carte <id> → BLOCKED` si le statut change, sinon la liste des champs modifiés. */
export function cardUpdatedLine(id: string, patch: CardPatch): string {
  const fields = Object.keys(patch).filter((k) => patch[k as keyof CardPatch] !== undefined && k !== "status");
  const parts = [patch.status ? `→ ${patch.status}` : null, fields.length ? `(${fields.join(", ")})` : null].filter(Boolean);
  return `[agent] carte ${id} ${parts.join(" ") || "modifiée"}`;
}

export const logAgent = (line: string) => console.log(line);
