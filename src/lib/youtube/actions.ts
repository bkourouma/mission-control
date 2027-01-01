import { z } from "zod";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { createCard } from "@/lib/projects";
import { DUB_LANGUAGES, parseSubtitles } from "@/lib/youtube/core";
import { fetchVideos, updateLocalizations, YT_WRITE_SCOPE } from "@/lib/youtube/google";
import { resetYoutubeCache } from "@/lib/youtube/queries";
import { addCompetitor, ownedClientFor } from "@/lib/youtube/sync";

/** Modifications demandées depuis le dashboard (validation zod partagée avec les formulaires). */

export const competitorCreateSchema = z.object({
  input: z.string().trim().min(2, "Collez le @pseudo ou l'adresse de la chaîne").max(300),
  competitorOfId: z.string().nullish(),
});

export const videoPatchSchema = z
  .object({
    /** Sous-titres SRT ou WebVTT (export Descript) ; null pour les retirer. */
    transcript: z.string().max(600_000).nullable(),
    dubbedLanguages: z.array(z.enum(DUB_LANGUAGES)).max(DUB_LANGUAGES.length),
  })
  .partial();

const localized = z.object({ title: z.string().trim().min(1, "Titre requis").max(100, "100 caractères au plus (limite de YouTube)"), description: z.string().max(5000, "5 000 caractères au plus") });
export const localizationsSchema = z.object({
  defaultLanguage: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).default("fr"),
  localizations: z.record(z.enum(DUB_LANGUAGES), localized).refine((v) => Object.keys(v).length > 0, "Ajoutez au moins une langue."),
});

export const ideaCreateSchema = z.object({
  title: z.string().trim().min(3, "Donnez un titre à l'idée").max(200),
  detail: z.string().max(2000).nullish(),
  channelRef: z.string().nullish(),
});
export const ideaPatchSchema = z.object({ status: z.enum(["NEW", "PLANNED", "DISMISSED"]) });
export const ideaKanbanSchema = z.object({ projectId: z.string().min(1, "Choisissez un projet") });

export async function createCompetitor(input: z.infer<typeof competitorCreateSchema>) {
  if (input.competitorOfId) {
    const owned = await prisma.youtubeChannel.findFirst({ where: { id: input.competitorOfId, kind: "OWNED" } });
    if (!owned) throw notFound("Chaîne");
  }
  return addCompetitor(input.input, input.competitorOfId ?? null);
}

export async function deleteChannel(id: string): Promise<void> {
  const r = await prisma.youtubeChannel.deleteMany({ where: { id } });
  if (!r.count) throw notFound("Chaîne");
  resetYoutubeCache();
}

export async function patchVideo(videoId: string, patch: z.infer<typeof videoPatchSchema>): Promise<void> {
  const data: { transcript?: string | null; dubbedLanguages?: string | null } = {};
  if (patch.transcript !== undefined) {
    if (patch.transcript && !parseSubtitles(patch.transcript).length) {
      throw new HttpError(400, "Sous-titres illisibles : collez un fichier SRT ou WebVTT (avec les lignes « 00:00:01,000 --> 00:00:04,000 »). Dans Descript : Exporter → Sous-titres → SRT.");
    }
    data.transcript = patch.transcript || null;
  }
  if (patch.dubbedLanguages !== undefined) data.dubbedLanguages = patch.dubbedLanguages.length ? patch.dubbedLanguages.join(",") : null;
  const r = await prisma.youtubeVideo.updateMany({ where: { videoId }, data });
  if (!r.count) throw notFound("Vidéo");
}

/** Publie les titres / descriptions traduits sur YouTube, puis relit la vidéo pour afficher ce qui est réellement en ligne. */
export async function publishLocalizations(videoId: string, input: z.infer<typeof localizationsSchema>): Promise<void> {
  const video = await prisma.youtubeVideo.findUnique({ where: { videoId }, include: { channel: true } });
  if (!video) throw notFound("Vidéo");
  const c = video.channel;
  if (c.kind !== "OWNED" || c.isDemo) throw new HttpError(400, "On ne peut publier des traductions que sur une de vos chaînes reliées.");
  if (!(c.scopes ?? "").split(" ").includes(YT_WRITE_SCOPE)) {
    throw new HttpError(403, "La chaîne n'a pas encore autorisé la modification des vidéos : cliquez « Autoriser la publication » sur la page de la chaîne.");
  }
  const client = ownedClientFor(c);
  await updateLocalizations(client, videoId, input.defaultLanguage, input.localizations as Record<string, { title: string; description: string }>);
  const [fresh] = await fetchVideos(client, [videoId], true);
  await prisma.youtubeVideo.update({ where: { id: video.id }, data: { localizationsJson: JSON.stringify(fresh?.localizations ?? input.localizations), defaultLanguage: fresh?.defaultLanguage ?? input.defaultLanguage } });
}

export async function createIdea(input: z.infer<typeof ideaCreateSchema>) {
  return prisma.youtubeIdea.create({ data: { dedupKey: `manual:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, source: "MANUAL", title: input.title, detail: input.detail ?? null, channelRef: input.channelRef ?? null, score: 50 } });
}

export async function setIdeaStatus(id: string, status: "NEW" | "PLANNED" | "DISMISSED") {
  const r = await prisma.youtubeIdea.updateMany({ where: { id }, data: { status } });
  if (!r.count) throw notFound("Idée");
}

/** Transforme l'idée en carte « À faire » dans un projet du Kanban, avec la source et le lien. */
export async function ideaToKanban(id: string, projectId: string): Promise<{ cardId: string }> {
  const idea = await prisma.youtubeIdea.findUnique({ where: { id } });
  if (!idea) throw notFound("Idée");
  const card = await createCard(projectId, {
    title: `🎬 ${idea.title}`.slice(0, 200),
    description: [idea.detail, idea.url ? `Source : ${idea.url}` : null, "Idée venue du tableau de bord YouTube."].filter(Boolean).join("\n\n").slice(0, 4000),
  });
  await prisma.youtubeIdea.update({ where: { id }, data: { status: "PLANNED", cardId: card.id } });
  return { cardId: card.id };
}
