import { TriangleAlert } from "lucide-react";
import { partialAuditMessage, type PartialAuditNotice } from "./overview/overview-logic";

/**
 * Bandeau « audit partiel » (composant serveur sans état) : l'exploration s'est arrêtée avant la fin ou le Crawl-delay
 * la rend incomplète. Absent si rien à signaler. Bordure conservée pour rester lisible à l'impression.
 */
export function PartialAuditBanner({ notice }: { notice: PartialAuditNotice | null | undefined }) {
  if (!notice) return null;
  const messages = partialAuditMessage(notice);
  if (messages.length === 0) return null;
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl border border-high/40 bg-high/5 p-4 text-sm break-inside-avoid">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-high" aria-hidden />
      <div className="min-w-0 space-y-1">
        {messages.map((m) => (
          <p key={m} className="break-words">
            {m}
          </p>
        ))}
      </div>
    </div>
  );
}
