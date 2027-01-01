import { ApiError, NetworkError } from "@/lib/api-client"

/**
 * `errorMessage` d'un `ConfirmDialog` : la phrase nomme l'action, complétée du message du serveur (ou de la coupure
 * réseau) quand il en dit plus. Les messages techniques sont remplacés par « Réessayez. ».
 */
function failureMessage(action: string) {
  return (error: unknown) => {
    const known = error instanceof NetworkError || (error instanceof ApiError && !/^Erreur \d+$/.test(error.message))
    const detail = known ? (error as Error).message.trim() : ""
    if (!detail) return `${action} Réessayez.`
    return `${action} ${/[.!?…]$/.test(detail) ? detail : `${detail}.`}`
  }
}

export { failureMessage }
