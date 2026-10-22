import { AlertTriangle, KeyRound, Wallet } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { describeServiceError, type PaidService } from "./service-error";

/**
 * Encart d'erreur des actions payantes : plafond atteint (402), service non configuré (503) ou erreur ordinaire.
 * Composant sans état, utilisable côté serveur comme côté client ; `role="alert"` pour être annoncé aux lecteurs d'écran.
 * `siteId` ajoute le lien vers la section concernée des Paramètres du site.
 */
export function ServiceNotice({ error, service, siteId, className }: { error: unknown; service: PaidService; siteId?: string; className?: string }) {
  const info = describeServiceError(error, service);
  const Icon = info.kind === "cap_reached" ? Wallet : info.kind === "not_configured" ? KeyRound : AlertTriangle;
  const tone = info.kind === "other" ? "border-destructive/40 bg-destructive/10" : "border-amber-500/40 bg-amber-500/10";
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm", tone, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{info.title}</p>
        <p className="text-muted-foreground">{info.message}</p>
        {siteId && info.settingsAnchor && (
          <p>
            <Link href={`/seo/${encodeURIComponent(siteId)}/parametres#${info.settingsAnchor}`} className="underline underline-offset-2 hover:text-foreground">
              Ouvrir les Paramètres
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
