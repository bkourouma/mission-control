import { getStats } from "@/lib/email/queries";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Compteurs en temps quasi réel : non-lus total et par compte, urgents, « à traiter », état des comptes. */
export const GET = apiHandler(async () => Response.json(await getStats()));
