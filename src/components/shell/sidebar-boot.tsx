"use client";

import { BOOT_SCRIPT, SIDEBAR_CSS } from "./sidebar-css";

/**
 * Règles et script à placer AVANT la barre latérale. Le script ne s'exécute qu'au chargement de la page ; côté
 * navigateur React le voit comme des données (recette du guide Next « preventing-flash-before-hydration »).
 */
export function SidebarBoot() {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: SIDEBAR_CSS }} />
      <script
        type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }}
      />
    </>
  );
}
