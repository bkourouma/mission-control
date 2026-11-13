import type { NextRequest } from "next/server";
import { createEvent, listEvents } from "@/lib/crm/events";
import { eventCreateSchema, eventQuerySchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (req: NextRequest) => Response.json({ events: await listEvents(eventQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams))) }));

export const POST = apiHandler(async (req: NextRequest) => Response.json(await createEvent(eventCreateSchema.parse(await readJson(req))), { status: 201 }));
