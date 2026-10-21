import { CalendarClock, SearchX, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const settingsHref = (siteId: string) => `/seo/${encodeURIComponent(siteId)}/parametres`;

/** Encadré d'état : icône, titre, texte et action facultative. */
function Notice({ icon, title, children, className, role }: { icon: ReactNode; title: string; children: ReactNode; className?: string; role?: "status" }) {
  return (
    <section role={role} className={cn("flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center", className)}>
      <span className="text-muted-foreground" aria-hidden>
        {icon}
      </span>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="max-w-md space-y-2 text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

const linkClass = "inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10";

/** Aucun relevé (pas de mots-clés suivis, ou aucun relevé pour l'appareil). */
export function NoRankings({ siteId, deviceLabel, hasKeywords }: { siteId: string; deviceLabel?: string; hasKeywords?: boolean }) {
  return (
    <Notice icon={<SearchX className="size-6" />} title="Aucun relevé de positions" role="status">
      <p>
        {hasKeywords
          ? `Aucun relevé n'existe encore pour ${deviceLabel ? `l'appareil « ${deviceLabel} »` : "cet appareil"}. Les relevés arrivent chaque semaine.`
          : "Aucun mot-clé n'est suivi pour ce site : sans relevés, il n'y a rien à comparer."}
      </p>
      <p>
        <Link href={settingsHref(siteId)} className={linkClass}>
          Gérer les mots-clés suivis dans les réglages
        </Link>
      </p>
    </Notice>
  );
}

/** Aucun concurrent suivi : invitation, affichée au-dessus des données du site. */
export function NoCompetitors({ siteId }: { siteId: string }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-dashed border-border bg-card px-4 py-3 text-sm">
      <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p className="min-w-0 flex-1 text-muted-foreground">Aucun concurrent suivi pour l&apos;instant : seules les données de votre site sont affichées.</p>
      <Link href={settingsHref(siteId)} className={linkClass}>
        Saisir des concurrents dans les réglages
      </Link>
    </div>
  );
}

/** Une seule semaine de relevés : pas de variation ni de tendance. */
export function InsufficientHistory() {
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="min-w-0">Une seule semaine de relevés pour l&apos;instant : les variations et la tendance apparaîtront dès la semaine prochaine.</p>
    </div>
  );
}

/** Mention discrète (information, avertissement léger). */
export function InlineNote({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-xs text-muted-foreground text-pretty", className)}>{children}</p>;
}
