import type { NextRequest } from "next/server";
import { patchEmail } from "@/lib/email/actions";
import { getEmail } from "@/lib/email/queries";
import { apiHandler, HttpError, notFound, readJson } from "@/lib/http";
import { emailPatchSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/emails/[id]">) => {
  const { id } = await ctx.params;
  const email = await getEmail(id);
  if (!email) throw notFound("Email");
  return Response.json(email);
});

/** Change lu/non lu, archive, ou le statut de traitement (« nécessite action » / « en attente »). */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/emails/[id]">) => {
  const { id } = await ctx.params;
  const patch = emailPatchSchema.parse(await readJson(req));
  if (patch.archived === false) throw new HttpError(400, "Le désarchivage n'est pas encore pris en charge.");
  const email = await patchEmail(id, { isRead: patch.isRead, workflow: patch.workflow, archived: patch.archived });
  return Response.json(email);
});
