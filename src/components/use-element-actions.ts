"use client"

import * as React from "react"
import { elementActions } from "@/components/element-actions"

/** Vrai tant qu'une action lancée sur cet élément court, depuis cette fiche ou une précédente. */
function useElementBusy(key: string | undefined) {
  return React.useSyncExternalStore(
    elementActions.subscribe,
    () => key !== undefined && elementActions.isRunning(key),
    () => false
  )
}

/** Déclare la fiche ou la page de l'élément comme affichée tant qu'elle est montée : voir `elementActions.leave`. */
function useElementSheet(key: string | undefined, leave: () => void) {
  const latest = React.useRef(leave)
  React.useEffect(() => {
    latest.current = leave
  })
  React.useEffect(() => {
    if (key === undefined) return
    return elementActions.show(key, () => latest.current())
  }, [key])
}

/** `current` passe à faux au démontage : une réponse tardive ne ferme ni ne redirige plus rien. */
function useMounted() {
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return mounted
}

export { useElementBusy, useElementSheet, useMounted }
