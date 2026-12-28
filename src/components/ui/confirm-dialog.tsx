"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"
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
  /** Peut renvoyer une promesse ; un rejet laisse le dialogue ouvert. */
  onConfirm: () => unknown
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
  errorMessage,
  children,
}: ConfirmDialogProps) {
  const [innerOpen, setInnerOpen] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const pendingRef = React.useRef(false)
  const cancelRef = React.useRef<HTMLButtonElement>(null)
  const open = openProp ?? innerOpen

  // Une erreur précédente ne doit pas réapparaître à la réouverture.
  const [wasOpen, setWasOpen] = React.useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (open) setError(null)
  }

  function setOpen(next: boolean) {
    setInnerOpen(next)
    onOpenChange?.(next)
  }

  async function confirm() {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    const result = await runConfirm(onConfirm, errorMessage)
    pendingRef.current = false
    setPending(false)
    if (result.ok) setOpen(false)
    else setError(result.message)
  }

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!pendingRef.current) setOpen(next)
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
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            {cancelLabel}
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
