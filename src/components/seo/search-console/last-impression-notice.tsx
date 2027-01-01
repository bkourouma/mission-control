import Link from "next/link";
import { EyeOff } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { indexationDetailHref } from "@/lib/seo/indexation/labels";
import type { LastImpressionNotice as NoticeModel } from "@/lib/seo/indexation/last-impression";

/**
 * Mention de l'écran Search Console quand la collecte est à jour mais qu'aucune impression n'est enregistrée depuis au
 * moins 7 jours : « Dernière impression enregistrée : 26 oct. 2026 (il y a 40 jours) », avec un lien vers la vérification
 * de l'indexation (cause la plus fréquente : la page d'accueil exclue de l'index Google).
 */
export function LastImpressionNotice({ siteId, notice }: { siteId: string; notice: NoticeModel }) {
  return (
    <Alert
      variant="warning"
      role="status"
      icon={<EyeOff />}
      title={notice.text}
      action={
        <Link href={indexationDetailHref(siteId)} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Vérifier l&apos;indexation
        </Link>
      }
    >
      <p className="text-muted-foreground">
        {notice.lastImpressionDay
          ? "La collecte fonctionne, mais Google n'a montré aucune page du site dans ses résultats depuis cette date."
          : "La collecte fonctionne, mais Google n'a montré aucune page du site dans ses résultats sur toute la période collectée."}{" "}
        Vérifiez d&apos;abord que la page d&apos;accueil est bien dans l&apos;index de Google.
      </p>
    </Alert>
  );
}
