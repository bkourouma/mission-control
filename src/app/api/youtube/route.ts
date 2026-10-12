import { apiHandler } from "@/lib/http";
import { getYoutubeOverview } from "@/lib/youtube/queries";

export const dynamic = "force-dynamic";

/** Vue d'ensemble : tes chaînes, la veille concurrents, les meilleures idées en attente. */
export const GET = apiHandler(async () => Response.json(await getYoutubeOverview()));
