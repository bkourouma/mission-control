import type { NextRequest } from "next/server";
import { createProduct, listProducts } from "@/lib/crm/products";
import { productCreateSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (req: NextRequest) => Response.json(await listProducts({ includeArchived: req.nextUrl.searchParams.get("archived") === "1" })));

export const POST = apiHandler(async (req: NextRequest) => Response.json(await createProduct(productCreateSchema.parse(await readJson(req))), { status: 201 }));
