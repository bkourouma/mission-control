import { AlertTriangle } from "lucide-react";
import type { CopiedPassage, OriginalityReport, RepeatedPassage } from "@/lib/seo/originality/types";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { cn } from "@/lib/utils";
import { ellipsize, passageTitle, safeExternalUrl, sortPassages, sourceOfPassage } from "./logic";
import { PassageRewriteButton, RewriteSection } from "./rewrite";

const buttonClass =
  "block w-full min-w-0 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-10";

function textOf(plainText: string | null, start: number, end: number): string | null {
  if (plainText === null) return null;
  const t = plainText.slice(start, end).replace(/\s+/g, " ").trim();
  return t || null;
}

/**
 * Passages repris, triés par `sortPassages`. `activeIndex` est l'index dans cet ordre trié (ou null).
 * Les extraits de source sont du texte brut (jamais du HTML) et présentés comme une citation, pas comme une consigne.
 */
export function PassagesList({
  report,
  plainText,
  onSelect,
  activeIndex,
}: {
  report: OriginalityReport;
  plainText: string | null;
  onSelect: (passage: CopiedPassage) => void;
  activeIndex: number | null;
}) {
  const passages = sortPassages(report.passages);
  if (passages.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucun passage repris : votre texte ne recoupe aucune source comparée.</p>;
  }
  return (
    <section aria-labelledby="originality-passages-title" className="relative min-w-0 space-y-2">
      <h3 id="originality-passages-title" className="flex items-center gap-1 text-sm font-medium">
        Passages repris ({passages.length})
        <InfoTip
          label="passages repris"
          text="Suites de mots de votre texte qui se retrouvent à l'identique dans une autre page. Cliquez sur un passage pour le retrouver dans l'éditeur, puis réécrivez-le ou citez la source."
        />
      </h3>
      <RewriteSection report={report} />
      <ul className="space-y-2">
        {passages.map((passage, i) => {
          const source = sourceOfPassage(report, passage);
          const own = textOf(plainText, passage.start, passage.end);
          const shown = own ?? passage.excerpt;
          const title = passageTitle(passage, source);
          const active = activeIndex === i;
          return (
            <li key={`${passage.start}-${passage.end}-${passage.sourceId}`} className="min-w-0">
              <button
                type="button"
                onClick={() => onSelect(passage)}
                aria-current={active ? "true" : undefined}
                aria-label={`Aller au passage n° ${i + 1} : ${ellipsize(shown, 80)}`}
                className={cn(buttonClass, active && "border-primary bg-muted")}
              >
                <span className="block break-words">« {ellipsize(shown, 160)} »</span>
                {own !== null && (
                  <span className="mt-1.5 block border-l-2 border-border pl-2 text-xs text-muted-foreground">
                    <span className="font-medium">extrait de la source</span>{" "}
                    <span className="break-words italic">« {ellipsize(passage.excerpt, 200)} »</span>
                  </span>
                )}
                <span className="mt-1 block break-words text-xs text-muted-foreground">{title}</span>
              </button>
              <div className="mt-1">
                <PassageRewriteButton passage={passage} number={i + 1} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Répétitions internes : présentées à part, elles n'abaissent pas la note. */
export function RepeatsList({
  repeats,
  plainText,
  onSelect,
}: {
  repeats: RepeatedPassage[];
  plainText: string | null;
  onSelect: (repeat: RepeatedPassage) => void;
}) {
  if (repeats.length === 0) return null;
  return (
    <section aria-labelledby="originality-repeats-title" className="relative min-w-0 space-y-2">
      <h3 id="originality-repeats-title" className="flex items-center gap-1 text-sm font-medium">
        Répétitions dans votre texte ({repeats.length})
        <InfoTip label="répétitions" text="Phrases ou suites de mots que vous écrivez plusieurs fois dans le même texte. Elles alourdissent la lecture mais n'abaissent pas la note." />
      </h3>
      <ul className="space-y-2">
        {repeats.map((repeat, i) => {
          const own = textOf(plainText, repeat.start, repeat.end);
          return (
            <li key={`${repeat.start}-${repeat.end}`} className="min-w-0">
              <button
                type="button"
                onClick={() => onSelect(repeat)}
                aria-label={`Aller à la répétition n° ${i + 1}${own ? ` : ${ellipsize(own, 80)}` : ""}`}
                className={buttonClass}
              >
                {own && <span className="block break-words">« {ellipsize(own, 160)} »</span>}
                <span className="mt-1 block text-xs text-muted-foreground">
                  répétée {repeat.occurrences} fois — n&apos;abaisse pas la note
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Pages concurrentes qui n'ont pas pu être lues. */
export function FailuresList({ failures }: { failures: OriginalityReport["failures"] }) {
  if (failures.length === 0) return null;
  const unread = failures.filter((f) => f.url.trim()).length;
  return (
    <section aria-labelledby="originality-failures-title" className="min-w-0 space-y-2">
      <h3 id="originality-failures-title" className="flex items-center gap-1.5 text-sm font-medium">
        <AlertTriangle className="size-4 shrink-0 text-amber-500" aria-hidden />
        {unread > 0 ? `Pages non lues (${unread})` : "Remarque"}
      </h3>
      <ul className="space-y-1.5">
        {failures.map((f, index) => {
          // Une entrée sans adresse est une simple remarque du service (par exemple le mode sans concurrents) : pas de lien.
          if (!f.url.trim()) {
            return (
              <li key={`note-${index}`} className="min-w-0 break-words text-sm text-muted-foreground">
                {f.reason}
              </li>
            );
          }
          const href = safeExternalUrl(f.url);
          return (
            <li key={`${f.url}-${index}`} className="min-w-0 text-sm">
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-2 hover:text-foreground">
                  {f.url}
                </a>
              ) : (
                <span className="break-all">{f.url}</span>
              )}
              <span className="block break-words text-xs text-muted-foreground">{f.reason}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
