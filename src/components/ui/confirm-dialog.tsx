"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { createConfirmController, IDLE } from "@/components/ui/confirm-controller"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

const DEFAULT_ERROR = "L'action a échoué. Réessayez."

type ErrorMessage = string | ((error: unknown) => string)

/** Exécute l'action et traduit un échec en message affichable. */
async function runConfirm(
  action: () => unknown,
  errorMessage: ErrorMessage = DEFAULT_ERROR
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await action()
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      message: typeof errorMessage === "function" ? errorMessage(error) : errorMessage,
    }
  }
}

type ConfirmDialogProps = {
  /** Élément qui ouvre le dialogue (un Button, par exemple). */
  trigger?: React.ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  title: React.ReactNode
  description: React.ReactNode
  /** Verbe explicite : « Supprimer le site », « Archiver »… */
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
  /**
   * Peut renvoyer une promesse ; un rejet laisse le dialogue ouvert. Sans réponse au bout de 10 s,
   * le dialogue peut être fermé (la requête continue ; un échec est alors signalé par un toast).
   * Un échec est affiché par le dialogue (`errorMessage`) : l'appelant le laisse remonter, sans toast.
   */
  onConfirm: () => unknown
  /** Désactive le bouton de confirmation (saisie incomplète, par exemple). */
  confirmDisabled?: boolean
  /** Message d'échec qui nomme l'action (voir `failureMessage`). */
  errorMessage?: ErrorMessage
  /** Contenu supplémentaire sous la description. */
  children?: React.ReactNode
}

function ConfirmDialog({
  trigger,
  open: openProp,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Annuler",
  destructive = false,
  onConfirm,
  confirmDisabled = false,
  errorMessage,
  children,
}: ConfirmDialogProps) {
  const [innerOpen, setInnerOpen] = React.useState(false)
  const [{ pending, locked, closable, error }, setState] = React.useState(IDLE)
  const [controller] = React.useState(() =>
    createConfirmController({ onChange: setState, onLostError: (message) => toast.error(message) })
  )
  const cancelRef = React.useRef<HTMLButtonElement>(null)
  const open = openProp ?? innerOpen

  React.useEffect(() => {
    controller.attach()
    return () => controller.detach()
  }, [controller])

  // Avant l'affichage : une erreur précédente ne doit pas réapparaître à la réouverture.
  React.useLayoutEffect(() => {
    if (open) controller.opened()
    else controller.closed()
  }, [controller, open])

  function setOpen(next: boolean) {
    setInnerOpen(next)
    onOpenChange?.(next)
  }

  function requestOpenChange(next: boolean) {
    if (next || controller.dismiss()) setOpen(next)
  }

  function confirm() {
    if (confirmDisabled) return
    return controller.confirm(
      () => runConfirm(onConfirm, errorMessage),
      () => setOpen(false)
    )
  }

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={requestOpenChange}
      onOpenChangeComplete={(next) => {
        // Fermeture terminée ; après une réouverture pendant l'animation de sortie, `opened` a déjà eu lieu.
        if (!next) controller.reset()
      }}
    >
      {trigger && <DialogTrigger render={trigger} />}
      <DialogContent role="alertdialog" showCloseButton={false} initialFocus={cancelRef}>
        <DialogHeader>
          <DialogTitle className="leading-snug">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error && (
          <p role="alert" className="type-body text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            ref={cancelRef}
            variant="outline"
            className="pointer-coarse:h-11"
            disabled={pending && !closable}
            onClick={() => requestOpenChange(false)}
          >
            {pending && closable ? "Fermer" : cancelLabel}
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            className={cn(
              "pointer-coarse:h-11",
              // Dernier geste avant une suppression : aplat plein, pas la teinte pâle des boutons de liste.
              destructive &&
                "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80 dark:bg-destructive dark:hover:bg-destructive/90"
            )}
            loading={pending}
            disabled={confirmDisabled || locked}
            onClick={confirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export { ConfirmDialog, runConfirm, type ConfirmDialogProps }
