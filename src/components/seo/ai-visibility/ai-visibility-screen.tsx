"use client";

import { useMemo } from "react";
import { createVisibilityApi } from "./api-source";
import { VisibilityScreen } from "./visibility-screen";

/** Écran « Visibilité IA » d'un site, branché sur l'API réelle `/api/seo/{siteId}/visibilite-ia`. */
export function AiVisibilityScreen({ siteId }: { siteId: string }) {
  const api = useMemo(() => createVisibilityApi(siteId), [siteId]);
  return <VisibilityScreen siteId={siteId} api={api} />;
}
