import { actionsSerialisables } from "@/lib/seo/superviseur/centre/registre";
import type { CentreActionsReponse } from "@/lib/seo/superviseur/centre/types";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";

export const dynamic = "force-dynamic";

/** Registre des actions du centre, sans fonction (les liens se construisent avec `rubrique.suffixe`). */
export const GET = superviseurHandler(async () => json({ actions: actionsSerialisables() } satisfies CentreActionsReponse));
