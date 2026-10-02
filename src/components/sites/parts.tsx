import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyPanel } from "@/components/dashboard/panel";
import { RANGE_LABEL, RANGES, formatCount, percentChange, type MetricRow, type Range } from "@/lib/analytics";
import { cn } from "@/lib/utils";

/** Choix de la période : de vrais liens (adresse partageable, boutons précédent/suivant du navigateur). */
export function RangeTabs({ basePath, range }: { basePath: string; range: Range }) {
  return (
    <nav aria-label="Période" className="flex gap-1 rounded-lg bg-muted/60 p-1">
      {RANGES.map((r) => (
        <Link
          key={r}
          href={`${basePath}?range=${r}`}
          replace
          scroll={false}
          aria-current={r === range ? "true" : undefined}
          className={cn(
            "rounded-md px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground pointer-coarse:py-2",
            r === range && "bg-card font-medium text-foreground shadow-sm",
          )}
        >
          {RANGE_LABEL[r]}
        </Link>
      ))}
    </nav>
  );
}

/** « +12 % » en vert, « −8 % » en orange (pour du trafic, baisser est mauvais) ; sans repère si la période d'avant était vide. */
export function Delta({ current, previous }: { current: number; previous: number }) {
  const change = percentChange(current, previous);
  if (change === null) return <span className="text-xs text-muted-foreground">nouveau</span>;
  if (change === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
        <Minus className="size-3" aria-hidden /> stable
      </span>
    );
  }
  const up = change > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium", up ? "text-ok" : "text-high")}>
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{up ? "en hausse de" : "en baisse de"}</span>
      {up ? "+" : "−"}
      {Math.abs(change)} %
      <span className="sr-only"> par rapport à la période précédente</span>
    </span>
  );
}

export function StatTile({ label, value, hint, className, children }: { label: string; value: string; hint?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4", className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      <div className="mt-1 min-h-4">{children ?? (hint && <span className="text-xs text-muted-foreground">{hint}</span>)}</div>
    </div>
  );
}

/** Visiteurs sur le site à cet instant. Rien d'affiché à zéro : un point vert « 0 » ferait croire à un problème. */
export function ActiveNow({ count }: { count: number }) {
  if (count <= 0) return <span className="text-xs text-muted-foreground">Personne en ce moment</span>;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ok">
      <span className="size-1.5 rounded-full bg-ok" aria-hidden />
      {count} {count > 1 ? "visiteurs" : "visiteur"} en ce moment
    </span>
  );
}

/** Classement (pages, origines, pays…) : barre fine proportionnelle + chiffre aligné à droite. Le libellé vient d'Umami : texte, jamais du HTML. */
export function BarList({ title, valueLabel, rows, format = (r) => r.label, empty }: { title: string; valueLabel: string; rows: MetricRow[]; format?: (row: MetricRow) => string; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="rounded-xl border border-border bg-card">
      <header className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs text-muted-foreground">{valueLabel}</span>
      </header>
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((row) => (
            <li key={row.label} className="relative px-4 py-2">
              <span aria-hidden className="absolute inset-y-1 left-2 rounded-md bg-primary/10" style={{ width: `calc(${(row.value / max) * 100}% - 1rem)` }} />
              <div className="relative flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate" title={format(row)}>
                  {format(row)}
                </span>
                <span className="tabular-nums text-muted-foreground">{formatCount(row.value)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const SNIPPET = `import Script from "next/script";

// dans app/layout.tsx, à l'intérieur de <body> :
<Script
  defer
  src="https://analytics.allianceconsultants.net/script.js"
  data-website-id="L'ID DU SITE (affiché dans Umami)"
/>`;

/** Ce qu'il reste à faire pour voir des chiffres ici. */
export function SetupPanel({ reason }: { reason: "not-configured" | "no-sites" }) {
  return (
    <section className="rounded-xl border border-border bg-card">
      {reason === "not-configured" ? (
        <EmptyPanel
          title="Umami n'est pas encore relié au dashboard."
          code={`# .env du dashboard\nUMAMI_URL=http://umami:3000        # en local : http://localhost:3300\nUMAMI_USERNAME=admin\nUMAMI_PASSWORD=…`}
        >
          Umami est l&apos;outil (auto-hébergé, sans cookie) qui compte les visites de tes sites. Le dashboard n&apos;a besoin que de ces trois lignes pour les afficher ici. Pas à pas : <code className="font-mono">docs/ANALYTICS.md</code>.
        </EmptyPanel>
      ) : (
        <EmptyPanel title="Aucun site dans Umami pour l'instant." code={SNIPPET}>
          Dans Umami → Réglages → Sites web → Ajouter, crée un site par site marketing. Copie son identifiant dans ce bout de code, à placer dans le site Next.js, puis redéploie-le : les premières visites apparaissent ici en quelques secondes.
        </EmptyPanel>
      )}
    </section>
  );
}
