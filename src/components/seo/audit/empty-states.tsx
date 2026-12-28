import type { ReactNode } from "react";
import { Archive, CircleAlert, SearchCheck, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Cadre commun : icône, titre, texte, zone d'action (même visuel que « ComingSoon » du kit). */
function StateFrame({
  icon: Icon,
  title,
  children,
  action,
  alert,
  className,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  alert?: boolean;
  className?: string;
}) {
  return (
    <div
      role={alert ? "alert" : undefined}
      className={cn("flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center", className)}
    >
      <span className={cn("flex size-10 items-center justify-center rounded-full bg-muted", alert ? "text-urgent" : "text-muted-foreground")}>
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {children && <div className="max-w-sm text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Aucun audit n'a encore été lancé pour ce site. */
export function NoAuditState({ action, className }: { action?: ReactNode; className?: string }) {
  return (
    <StateFrame icon={SearchCheck} title="Aucun audit" action={action} className={className}>
      <p>Un audit fait lire toutes les pages de votre site par un robot. Lancez un premier audit pour obtenir le score de santé de votre site et la liste des problèmes à corriger.</p>
    </StateFrame>
  );
}

/** Les détails de l'audit ont été supprimés (au-delà des 10 derniers audits). */
export function PurgedAuditState({ className }: { className?: string }) {
  return (
    <StateFrame icon={Archive} title="Audit purgé" className={className}>
      <p>
        Les détails (pages et problèmes) sont supprimés au-delà des 10 derniers audits. Seuls le score et les compteurs sont conservés.
      </p>
    </StateFrame>
  );
}

/** L'audit a échoué. `message` est un texte français déjà nettoyé (jamais d'identifiant, de clé ni de trace technique). */
export function FailedAuditState({ message, action, className }: { message?: string | null; action?: ReactNode; className?: string }) {
  return (
    <StateFrame icon={CircleAlert} title="Audit en échec" action={action} alert className={className}>
      <p>{message && message.trim() ? message : "L'audit n'a pas pu aboutir. Vous pouvez en relancer un."}</p>
    </StateFrame>
  );
}
