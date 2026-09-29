import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { toAccountDto, updateAccount } from "@/lib/email/accounts";
import { apiHandler, notFound, readJson } from "@/lib/http";
import { accountPatchSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Nom, couleur, activation, nom d'expéditeur, signature, serveur d'envoi (SMTP). */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/accounts/[id]">) => {
  const { id } = await ctx.params;
  const patch = accountPatchSchema.parse(await readJson(req));
  return Response.json(toAccountDto(await updateAccount(id, patch)));
});

/** Supprime le compte, ses secrets chiffrés et tous ses emails locaux (les vrais messages restent chez le fournisseur). */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/accounts/[id]">) => {
  const { id } = await ctx.params;
  const { count } = await prisma.account.deleteMany({ where: { id } });
  if (!count) throw notFound("Compte");
  return new Response(null, { status: 204 });
});
