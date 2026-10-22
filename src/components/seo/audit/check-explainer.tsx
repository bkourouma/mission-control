import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { resolveExplainer, type ExplainerData } from "./issues-logic";
import { SeverityBadge } from "./severity-badge";

const CUSTOM_TEXT =
  "Ce contrôle a été défini pour votre site : il n'appartient pas au catalogue standard. Son niveau et ses seuils sont ceux que vous avez choisis.";
const UNKNOWN_TEXT =
  "Ce contrôle n'existe pas (ou plus) dans le catalogue. Il a peut-être été retiré depuis cet audit : les problèmes déjà enregistrés restent comptés.";

function Body({ data }: { data: ExplainerData }) {
  if (data.kind !== "catalog") {
    return <p className="text-sm text-muted-foreground">{data.kind === "custom" ? CUSTOM_TEXT : UNKNOWN_TEXT}</p>;
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div>
        <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Pourquoi c&apos;est un problème</h4>
        <p className="mt-1 leading-relaxed">{data.explanation}</p>
      </div>
      <div>
        <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Comment corriger</h4>
        <p className="mt-1 leading-relaxed">{data.howToFix}</p>
      </div>
    </div>
  );
}

/** Panneau d'explication d'un contrôle de l'audit, résolu dans le catalogue. Contrôle personnalisé ou inconnu : texte neutre. */
export function CheckExplainer({ checkId, className }: { checkId: string; className?: string }) {
  const data = resolveExplainer(checkId);
  return (
    <section className={cn("flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4", className)} aria-label={`Explication : ${data.label}`}>
      <div className="flex flex-col gap-2">
        <h3 className="text-base font-semibold">{data.label}</h3>
        {data.kind === "catalog" && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>Rapport : {data.reportLabel}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1.5">
              Niveau par défaut : <SeverityBadge severity={data.severity} />
            </span>
            <span aria-hidden>·</span>
            <span>{data.scope === "site" ? "Porte sur le site entier" : "Porte sur des pages"}</span>
          </p>
        )}
      </div>
      <Body data={data} />
    </section>
  );
}

/** Variante compacte repliable (<details>) à insérer sous une ligne de problème. */
export function CheckExplainerCompact({ checkId, className }: { checkId: string; className?: string }) {
  const data = resolveExplainer(checkId);
  return (
    <details className={cn("group min-w-0 rounded-lg border border-border bg-muted/30 text-sm", className)}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
        Pourquoi et comment corriger
        {data.kind !== "catalog" && <span className="font-normal">: {data.label}</span>}
      </summary>
      <div className="border-t border-border px-3 py-3">
        <Body data={data} />
      </div>
    </details>
  );
}
