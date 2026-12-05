import type { CitedDomainsSummary } from "@/lib/seo/ai-visibility/types";
import { InfoTip } from "../ui/info-tip";
import { answersLabel, formatSharePercent } from "./logic";

/** Sites cités par les IA dans leurs sources, toutes réponses confondues : la liste des sites où obtenir une mention. */
export function CitedDomains({ summary }: { summary: CitedDomainsSummary }) {
  const { rows, totalAnswers, runs } = summary;
  return (
    <section aria-labelledby="visibility-cited" className="relative rounded-xl border border-border bg-card p-4">
      <h2 id="visibility-cited" className="flex items-center gap-1 text-base font-semibold">
        Sites cités par les IA
        <InfoTip
          label="sites cités par les IA"
          text="Les sites que les assistants d'IA citent comme sources dans leurs réponses, à vos questions. C'est la liste des sites où obtenir une mention : être présent sur ces sites augmente vos chances d'être cité à votre tour."
        />
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">
        La liste des sites où obtenir une mention
        {totalAnswers > 0 ? ` : ${answersLabel(totalAnswers)} analysée${totalAnswers > 1 ? "s" : ""} sur ${runs} relevé${runs > 1 ? "s" : ""} récent${runs > 1 ? "s" : ""}.` : "."}
      </p>
      {rows.length === 0 ? (
        <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          Aucune source citée pour le moment. Les sites apparaîtront ici après un relevé dont les réponses indiquent leurs sources.
        </p>
      ) : (
        <div tabIndex={0} role="region" aria-label="Sites cités par les IA (défilable)" className="overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
          <table className="w-full min-w-[26rem] border-collapse text-sm">
            <caption className="sr-only">Sites les plus cités en source par les assistants d&apos;IA</caption>
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Site
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Réponses qui le citent
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Part des réponses
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.domain} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <span className="break-all font-medium">{row.domain}</span>
                    {row.isSite && <span className="ml-1.5 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Votre site</span>}
                    {row.isCompetitor && <span className="ml-1.5 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Concurrent suivi</span>}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">{row.answers}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatSharePercent(row.sharePercent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
