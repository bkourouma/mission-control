// Actions en cours et fiches ouvertes, par élément (« card:<id> », « contact:<id> »…). Sans React.

function createElementRegistry() {
  const running = new Set<string>()
  const listeners = new Set<() => void>()
  const sheets = new Map<string, Set<() => void>>()
  const notify = () => listeners.forEach((listener) => listener())

  return {
    isRunning: (key: string) => running.has(key),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /**
     * Une seule action à la fois par élément, même si sa fiche est fermée puis rouverte. Un second appel est refusé
     * sans être lancé ; le verrou est rendu quand la requête se termine, quelle qu'en soit l'issue.
     */
    async run<T>(key: string, action: () => Promise<T>): Promise<T> {
      if (running.has(key)) throw new Error("Une action est déjà en cours sur cet élément.")
      running.add(key)
      notify()
      try {
        return await action()
      } finally {
        running.delete(key)
        notify()
      }
    },
    /** Déclare la fiche affichée d'un élément et la façon de la quitter ; renvoie son retrait. */
    show(key: string, leave: () => void) {
      const set = sheets.get(key) ?? new Set()
      sheets.set(key, set.add(leave))
      return () => {
        set.delete(leave)
        if (set.size === 0 && sheets.get(key) === set) sheets.delete(key)
      }
    },
    /** Ferme (ou quitte) la fiche de cet élément, seulement si elle est affichée en ce moment. */
    leave(key: string) {
      sheets.get(key)?.forEach((leave) => leave())
    },
  }
}

const elementActions = createElementRegistry()

export { createElementRegistry, elementActions }
