import Link from "next/link";
import { EyeOff } from "lucide-react";
import { indexationDetailHref } from "@/lib/seo/indexation/labels";
import type { LastImpressionNotice as NoticeModel } from "@/lib/seo/indexation/last-impression";

/**
 * Mention de l'écran Search Console quand la collecte est à jour mais qu'aucune impression n'est enregistrée depuis au
 * moins 7 jours : « Dernière impression enregistrée : 26 oct. 2026 (il y a 40 jours) », avec un lien vers la vérification
 * de l'indexation (cause la plus fréquente : la page d'accueil exclue de l'index Google).
 */
export function LastImpressionNotice({ siteId, notice }: { siteId: string; notice: NoticeModel }) {
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-50 px-4 py-3 text-sm dark:bg-amber-950/30">
      <EyeOff className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{notice.text}</p>
        <p className="text-muted-foreground">
          {notice.lastImpressionDay
            ? "La collecte fonctionne, mais Google n'a montré aucune page du site dans ses résultats depuis cette date."
            : "La collecte fonctionne, mais Google n'a montré aucune page du site dans ses résultats sur toute la période collectée."}{" "}
          Vérifiez d&apos;abord que la page d&apos;accueil est bien dans l&apos;index de Google.
        </p>
        <Link
          href={indexationDetailHref(siteId)}
          className="inline-flex min-h-10 items-center rounded-md font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-0"
        >
          Vérifier l&apos;indexation
        </Link>
      </div>
    </div>
  );
}
