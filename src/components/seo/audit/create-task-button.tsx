"use client";

import { Check, ListPlus, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { InfoTip } from "@/components/seo/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  actionsHref,
  CREATE_TASK_ACTIONS_LABEL,
  CREATE_TASK_LABEL,
  CREATE_TASK_PENDING_LABEL,
  CREATE_TASK_UNAVAILABLE_TIP,
  createTaskFromIssue,
  doneState,
  stopRowKeys,
  usableIssueId,
} from "./create-task-logic";

/**
 * Bouton « Créer une tâche » : crée (ou retrouve) la tâche du plan d'actions liée à une occurrence du problème.
 * `issueId` est l'occurrence représentative (`sampleIssueId`) ; sans elle ou sans `siteId`, le bouton est désactivé et
 * une infobulle l'explique. `compact` masque le texte visible sur petit écran (le nom accessible reste complet).
 * Le clic, Entrée et Espace ne remontent pas à la ligne qui le contient (pas de sélection de la ligne) ; Échap remonte
 * et ferme le panneau qui contient le bouton.
 */
export function CreateTaskButton({
  label,
  siteId,
  issueId,
  compact = false,
  variant = "outline",
  className,
}: {
  label: string;
  siteId?: string;
  issueId?: number | null;
  compact?: boolean;
  variant?: "outline" | "ghost";
  className?: string;
}) {
  const [pending, setPending] = useState(false);
  // Une fois la tâche créée (ou retrouvée), le bouton reste dans cet état : un second clic ne crée rien.
  const [done, setDone] = useState<ReturnType<typeof doneState> | null>(null);
  const busy = useRef(false);
  const available = Boolean(siteId) && usableIssueId(issueId);

  const onClick = async () => {
    if (!siteId || busy.current || done) return;
    busy.current = true;
    setPending(true);
    try {
      const outcome = await createTaskFromIssue(fetch, siteId, issueId);
      if (outcome.kind === "error") {
        toast.error(outcome.message);
        return;
      }
      const state = doneState(outcome, siteId);
      setDone(state);
      const action = { label: CREATE_TASK_ACTIONS_LABEL, onClick: () => window.location.assign(actionsHref(siteId)) };
      if (outcome.kind === "created") toast.success(outcome.message, { action });
      else toast.info(outcome.message, { action });
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return (
    <span
      className={cn("relative z-10 inline-flex items-center gap-0.5", className)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={stopRowKeys}
    >
      <Button
        type="button"
        variant={variant}
        size="sm"
        disabled={!available || pending || done !== null}
        aria-disabled={!available || pending || done ? "true" : undefined}
        aria-busy={pending ? "true" : undefined}
        aria-label={done ? `${done.label} : ${label}` : `${CREATE_TASK_LABEL} : ${label}`}
        onClick={available && !done ? onClick : undefined}
      >
        {pending ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden /> : done ? <Check aria-hidden /> : <ListPlus aria-hidden />}{" "}
        <span className={compact && !done ? "max-sm:sr-only" : undefined}>{pending ? CREATE_TASK_PENDING_LABEL : done ? done.label : CREATE_TASK_LABEL}</span>
      </Button>
      {done ? (
        <span role="status" className="inline-flex flex-wrap items-center gap-x-1.5 text-xs">
          <span className="text-ok">{done.message}</span>
          <Link href={done.href} className="font-medium text-foreground underline underline-offset-2">
            {done.linkLabel}
          </Link>
        </span>
      ) : null}
      {!available && <InfoTip label={CREATE_TASK_LABEL} text={CREATE_TASK_UNAVAILABLE_TIP} />}
    </span>
  );
}
