"use client";

/** Messages de l'écran Backlinks : un bloc par situation, texte en français, jamais la couleur seule. */
import { AlertTriangle, Ban, CircleCheck, KeyRound, Link2, Loader2, RefreshCw, Archive } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SUBSCRIPTION_MISSING_MESSAGE } from "@/lib/seo/backlinks/types";
import { cn } from "@/lib/utils";
import type { NoticeKind } from "./screen-logic";

function Box({ icon, title, children, tone = "neutral", role, className }: { icon: ReactNode; title: string; children?: ReactNode; tone?: "neutral" | "warn" | "ok"; role?: "alert" | "status"; className?: string }) {
  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
        tone === "warn" ? "border-high/40 bg-high/10" : tone === "ok" ? "border-ok/40 bg-ok/10" : "border-border bg-card",
        className,
      )}
    >
      <span className={cn("mt-0.5 shrink-0", tone === "warn" ? "text-high" : tone === "ok" ? "text-ok" : "text-muted-foreground")} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{title}</p>
        {children ? <div className="space-y-1 break-words text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}

/** Message d'un échec de lancement. `onReread` relit le devis (cas « devis modifié »). */
export function LaunchNotice({ kind, message, onReread, rereading }: { kind: NoticeKind; message: string; onReread: () => void; rereading?: boolean }) {
  switch (kind) {
    case "subscription_missing":
      return (
        <Box role="alert" tone="warn" icon={<KeyRound className="size-4" />} title="Souscription Backlinks absente">
          <p>{SUBSCRIPTION_MISSING_MESSAGE}</p>
        </Box>
      );
    case "not_configured":
      return (
        <Box role="alert" tone="warn" icon={<KeyRound className="size-4" />} title="Identifiants DataForSEO absents">
          <p>Renseignez les identifiants DataForSEO dans la configuration du serveur pour lancer un relevé. Les données déjà enregistrées restent consultables.</p>
        </Box>
      );
    case "cap_reached":
      return (
        <Box role="alert" tone="warn" icon={<Ban className="size-4" />} title="Plafond mensuel atteint">
          <p>{message}</p>
          <p>Le relevé n’a pas été lancé et rien n’a été facturé. Les données de moins de 30 jours restent utilisables sans coût.</p>
        </Box>
      );
    case "cost_changed":
      return (
        <Box role="alert" tone="warn" icon={<RefreshCw className="size-4" />} title="Le devis a changé">
          <p>Le coût du relevé n’est plus celui que vous avez validé. Rien n’a été facturé. Relisez le devis avant de confirmer à nouveau.</p>
          <Button type="button" variant="outline" size="sm" onClick={onReread} disabled={rereading} className="mt-1 pointer-coarse:min-h-10">
            {rereading ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
            Relire le devis
          </Button>
        </Box>
      );
    case "site_archived":
      return (
        <Box role="alert" tone="warn" icon={<Archive className="size-4" />} title="Site archivé">
          <p>Ce site est archivé : aucun relevé ne peut être lancé. Désarchivez-le pour reprendre le suivi.</p>
        </Box>
      );
    default:
      return (
        <Box role="alert" tone="warn" icon={<AlertTriangle className="size-4" />} title="Le relevé a échoué">
          <p>{message}</p>
          <p>Si un montant a été engagé, il apparaîtra dans la dépense du mois. Vous pouvez réessayer.</p>
        </Box>
      );
  }
}

/** Succès d'un relevé. */
export function SuccessNotice({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <Box role="status" tone="ok" icon={<CircleCheck className="size-4" />} title="Relevé terminé">
      <p>{message}</p>
      <Button type="button" variant="ghost" size="sm" onClick={onClose} className="-ml-2 pointer-coarse:min-h-10">
        Fermer
      </Button>
    </Box>
  );
}

/** État vide : aucun relevé encore. */
export function EmptyState({ domain }: { domain: string }) {
  return (
    <Box icon={<Link2 className="size-4" />} title="Aucun relevé de backlinks pour le moment">
      <p>
        Un relevé rassemble l’autorité de {domain || "votre domaine"}, ses domaines référents, ses liens entrants et ses textes d’ancre. Lancez le premier relevé depuis le panneau ci-dessus : le coût vous est présenté avant tout envoi.
      </p>
    </Box>
  );
}

/** Erreur de lecture avec « Réessayer ». */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-high/40 bg-high/10 px-4 py-4 text-sm">
      <p className="flex items-start gap-2 font-medium">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-high" aria-hidden />
        Impossible de charger les backlinks
      </p>
      <p className="break-words text-muted-foreground">{message}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry} className="pointer-coarse:min-h-10">
        <RefreshCw aria-hidden />
        Réessayer
      </Button>
    </div>
  );
}

/** Note de méthode permanente. */
export function MethodNote() {
  return (
    <p className="rounded-xl border border-border bg-card px-4 py-3 text-xs leading-relaxed text-muted-foreground">
      Les données viennent de DataForSEO. Un relevé n’est jamais lancé automatiquement : il est payant et se lance uniquement sur votre demande, après confirmation du coût. L’autorité du domaine est une estimation de DataForSEO, pas une mesure officielle de Google.
    </p>
  );
}
