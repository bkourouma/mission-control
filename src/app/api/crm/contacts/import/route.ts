import type { NextRequest } from "next/server";
import { importContacts } from "@/lib/crm/contacts";
import { contactImportSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Import en masse (liste CSV d'un salon, d'un hôtel, d'un partenaire) ; les adresses déjà connues ne sont pas dupliquées. */
export const POST = apiHandler(async (req: NextRequest) => Response.json(await importContacts(contactImportSchema.parse(await readJson(req)))));
