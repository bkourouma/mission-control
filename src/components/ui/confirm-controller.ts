// Logique de `ConfirmDialog`, sans React : verrou de la confirmation, attente, sortie de secours.

/** Au-delà, une requête sans réponse n'empêche plus de fermer la boîte. */
const CONFIRM_CLOSE_DELAY_MS = 10_000

type ConfirmState = {
  /** La requête lancée par la confirmation n'est pas terminée. */
  pending: boolean
  /** La confirmation ne peut plus être déclenchée. */
  locked: boolean
  /** La requête dure : la boîte peut être fermée sans l'attendre. */
  closable: boolean
  error: string | null
}

type ConfirmResult = { ok: true } | { ok: false; message: string }

const IDLE: ConfirmState = { pending: false, locked: false, closable: false, error: null }

function createConfirmController(handlers: {
  onChange: (state: ConfirmState) => void
  /** Échec que la boîte ne peut plus montrer : elle a été fermée ou retirée de la page. */
  onLostError: (message: string) => void
}) {
  let state = IDLE
  /** La boîte a été fermée pendant la requête en cours. */
  let dismissed = false
  let detached = false
  /** La boîte est fermée ou en train de se fermer. */
  let shut = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function update(patch: Partial<ConfirmState>) {
    state = { ...state, ...patch }
    if (!detached) handlers.onChange(state)
  }

  function startTimer() {
    timer = setTimeout(() => update({ closable: true }), CONFIRM_CLOSE_DELAY_MS)
  }

  /** La boîte est fermée (par l'utilisateur ou par le parent). */
  function closed() {
    shut = true
    if (!state.pending) return
    dismissed = true
    clearTimeout(timer)
    // À la réouverture, « Fermer » est disponible sans attendre.
    update({ closable: true })
  }

  return {
    async confirm(run: () => Promise<ConfirmResult>, close: () => void) {
      if (state.locked) return
      dismissed = false
      shut = false
      update({ pending: true, locked: true, closable: false, error: null })
      startTimer()
      const result = await run()
      clearTimeout(timer)
      if (!result.ok && (dismissed || detached)) handlers.onLostError(result.message)
      // Boîte fermée entre-temps : sans refermer ni salir une boîte rouverte. Tant qu'elle n'est pas rouverte, le verrou
      // reste : le bouton ne redevient pas cliquable pendant l'animation de fermeture (`reset` ou `opened` le rendra).
      if (dismissed) update({ pending: false, locked: shut, closable: false })
      else if (result.ok) {
        // Verrou gardé jusqu'à la fermeture complète.
        update({ pending: false, closable: false })
        if (!detached) close()
      } else update({ pending: false, locked: false, closable: false, error: result.message })
    },
    /** Demande de fermeture (bouton, Échap) : refusée tant que l'attente reste courte. */
    dismiss() {
      if (state.pending && !state.closable) return false
      closed()
      return true
    },
    closed,
    /** La boîte est ouverte (ou rouverte). */
    opened() {
      shut = false
      if (!state.pending) update(IDLE)
    },
    /** Fermeture complète : repart de zéro, sauf si une requête court encore. */
    reset() {
      if (!state.pending) update(IDLE)
    },
    /** Montage et démontage : aucune minuterie ni mise à jour après le démontage. */
    attach() {
      detached = false
      if (state.pending && !state.closable) startTimer()
      handlers.onChange(state)
    },
    detach() {
      detached = true
      clearTimeout(timer)
    },
  }
}

export { CONFIRM_CLOSE_DELAY_MS, createConfirmController, IDLE, type ConfirmState }
