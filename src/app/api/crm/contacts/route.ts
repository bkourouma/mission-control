import type { NextRequest } from "next/server";
import { createContact, listContacts } from "@/lib/crm/contacts";
import { contactCreateSchema, contactQuerySchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (req: NextRequest) => Response.json(await listContacts(contactQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams)))));

export const POST = apiHandler(async (req: NextRequest) => Response.json(await createContact(contactCreateSchema.parse(await readJson(req))), { status: 201 }));
