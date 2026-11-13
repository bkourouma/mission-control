import { getCrmOverview } from "@/lib/crm/overview";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Tableau de bord du CRM. */
export const GET = apiHandler(async () => Response.json(await getCrmOverview()));
