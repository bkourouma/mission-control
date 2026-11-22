import { Check } from "lucide-react";
import type { ShareOfVoiceRow } from "@/lib/seo/ai-visibility/types";
import { InfoTip } from "../ui/info-tip";
import { cn } from "@/lib/utils";
import { answersLabel, formatSharePercent } from "./logic";

/** Part de voix : votre site face aux concurrents suivis, en barres horizontales avec la valeur écrite en toutes lettres. */
export function ShareOfVoice({ rows }: { rows: ShareOfVoiceRow[] }) {
  const nobody = rows.every((r) => r.sharePercent === null);
  return (
    <section aria-labelledby="visibility-sov" className="relative rounded-xl border border-border bg-card p-4">
      <h2 id="visibility-sov" className="flex items-center gap-1 text-base font-semibold">
        Part de voix
        <InfoTip
          label="part de voix"
          text="Part des mentions qui revient à chaque site suivi dans les réponses des IA. C'est un rapport de force face à vos concurrents, pas un score absolu : si votre site pèse 30 %, il représente 30 % des citations de la liste."
        />
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Présence de votre site et de vos concurrents suivis dans les réponses des modèles d&apos;IA.</p>
      {rows.length <= 1 ? (
        <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Aucun concurrent suivi : ajoutez-en dans les réglages du site pour comparer votre visibilité.</p>
      ) : nobody ? (
        <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Aucun domaine suivi n&apos;est cité pour le moment.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const width = Math.min(100, Math.max(0, row.sharePercent ?? 0));
            return (
              <li key={row.domain}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 break-all font-medium">{row.domain}</span>
                    {row.isSite && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                        <Check className="size-3" aria-hidden /> Votre site
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    <span className="font-semibold text-foreground">{formatSharePercent(row.sharePercent)}</span> · {answersLabel(row.answers)}
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div className={cn("h-full rounded-full", row.isSite ? "bg-primary" : "bg-muted-foreground/60")} style={{ width: `${width}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
