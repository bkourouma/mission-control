import type { RecommendationKind } from "../types";
import { createAutoExecutor } from "./auto";
import { createCodeExecutor } from "./code";
import { createManualExecutor } from "./manuel";
import type { Executor } from "./types";
import { createWordPressDraftExecutor } from "./wordpress";

/** Les exécuteurs réels (dépendances par défaut), un par type de recommandation. */
export function defaultExecutors(): Record<RecommendationKind, Executor> {
  return {
    CODE: createCodeExecutor(),
    WORDPRESS_DRAFT: createWordPressDraftExecutor(),
    EXTERNAL_MANUAL: createManualExecutor(),
    EXTERNAL_AUTO: createAutoExecutor(),
  };
}
