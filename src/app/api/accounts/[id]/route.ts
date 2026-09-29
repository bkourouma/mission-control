import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { toAccountDto } from "@/lib/email/accounts";
import { apiHandler, notFound, readJson } from "@/lib/http";
import { accountPatchSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/accounts/[id]">) => {
  const { id } = await ctx.params;
  const patch = accountPatchSchema.parse(await readJson(req));
  const account = await prisma.account.findUnique({ where: { id } });
  if (!account) throw notFound("Compte");

  const updated = await prisma.account.update({
    where: { id },
    data: {
      ...patch,
      // Suspendre / reprendre : « En pause » tant que désactivé ; à la réactivation on repart d'un état sain.
      ...(patch.enabled === false ? { status: "PAUSED" as const } : {}),
      ...(patch.enabled === true && account.status === "PAUSED" ? { status: "ACTIVE" as const, failCount: 0 } : {}),
    },
  });
  return Response.json(toAccountDto(updated));
});

/** Supprime le compte, ses secrets chiffrés et tous ses emails locaux (les vrais messages restent chez le fournisseur). */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/accounts/[id]">) => {
  const { id } = await ctx.params;
  const { count } = await prisma.account.deleteMany({ where: { id } });
  if (!count) throw notFound("Compte");
  return new Response(null, { status: 204 });
});
