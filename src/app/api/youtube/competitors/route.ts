import { after } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { competitorCreateSchema, createCompetitor } from "@/lib/youtube/actions";
import { syncChannel } from "@/lib/youtube/sync";

export const dynamic = "force-dynamic";

/** Ajoute une chaîne à la veille (@pseudo, adresse ou identifiant) ; ses vidéos arrivent en arrière-plan. */
export const POST = apiHandler(async (req: Request) => {
  const channel = await createCompetitor(competitorCreateSchema.parse(await readJson(req)));
  after(() => syncChannel(channel.id, { force: true }));
  return Response.json({ id: channel.id, title: channel.title }, { status: 201 });
});
