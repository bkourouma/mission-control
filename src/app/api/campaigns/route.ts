import type { NextRequest } from "next/server";
import { createCampaign, listCampaigns } from "@/lib/crm/events";
import { campaignCreateSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async () => Response.json({ campaigns: await listCampaigns() }));

export const POST = apiHandler(async (req: NextRequest) => Response.json(await createCampaign(campaignCreateSchema.parse(await readJson(req))), { status: 201 }));
