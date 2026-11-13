import type { NextRequest } from "next/server";
import { deleteProduct, updateProduct } from "@/lib/crm/products";
import { productPatchSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/products/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await updateProduct(id, productPatchSchema.parse(await readJson(req))));
});

export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/products/[id]">) => {
  const { id } = await ctx.params;
  await deleteProduct(id);
  return new Response(null, { status: 204 });
});
