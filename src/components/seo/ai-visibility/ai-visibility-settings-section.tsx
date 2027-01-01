import { CheckCircle2, KeyRound } from "lucide-react";
import Link from "next/link";
import { plainMessage } from "./masked-message";
import { prisma } from "@/lib/db";
import { getAiState } from "@/lib/seo/ai/client";
import { getAvailableVisibilityModels, modelLabel } from "@/lib/seo/ai-visibility/models";
import { buildQuote, formatQuoteUsd } from "@/lib/seo/ai-visibility/quote";

export interface AiVisibilitySettingsViewProps {
  siteId: string;
  models: string[];
  ai: { configured: boolean; message: string | null };
  activePrompts: number;
}

/** Texte du coût estimé d'un relevé complet (partie pure, testable sans base). */
export function describeFullRunCost(activePrompts: number, models: string[]): string {
  if (activePrompts < 1) return "Aucune question active pour le moment : ajoutez-en pour obtenir une estimation.";
  const quote = buildQuote({ prompts: activePrompts, models, remainingUsd: null });
  return `Un relevé complet (${activePrompts} question${activePrompts > 1 ? "s" : ""} × ${models.length} modèle${models.length > 1 ? "s" : ""}, soit ${quote.calls} appel${quote.calls > 1 ? "s" : ""}) coûterait au plus ${formatQuoteUsd(quote.totalUsd)}.`;
}

/** Vue de l'encart « Visibilité IA » (sans accès aux données : tout vient des propriétés). */
export function AiVisibilitySettingsView({ siteId, models, ai, activePrompts }: AiVisibilitySettingsViewProps) {
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Visibilité IA</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Cette fonction pose les questions de vos clients à plusieurs assistants d&apos;IA et vérifie s&apos;ils citent votre site. Elle consomme du crédit d&apos;IA à la demande : un relevé n&apos;est
          jamais lancé automatiquement, et son coût estimé vous est présenté avant que vous confirmiez.
        </p>
      </div>

      <div className="space-y-2">
        <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Modèles interrogés</h4>
        <ul className="space-y-1 text-sm">
          {models.map((m) => (
            <li key={m} className="font-medium">
              {modelLabel(m)}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">Cette liste est fixée par la personne qui installe l&apos;application.</p>
      </div>

      <div role="status" className="flex items-start gap-2 text-sm">
        {ai.configured ? (
          <>
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <p>
              <strong className="font-medium">Service d&apos;IA activé.</strong> <span className="text-muted-foreground">Les relevés peuvent être lancés.</span>
            </p>
          </>
        ) : (
          <>
            <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <p>
              <strong className="font-medium">Service d&apos;IA non activé.</strong>{" "}
              <span className="text-muted-foreground">{plainMessage(ai.message) ?? "Demandez à la personne qui a installé l'application d'activer le service d'IA pour lancer un relevé."}</span>
            </p>
          </>
        )}
      </div>

      <div className="space-y-1 text-sm">
        <p>
          <strong className="font-medium tabular-nums">{activePrompts}</strong> question{activePrompts > 1 ? "s" : ""} active{activePrompts > 1 ? "s" : ""} pour ce site.
        </p>
        <p className="text-muted-foreground">{describeFullRunCost(activePrompts, models)}</p>
      </div>

      <Link href={`/seo/${encodeURIComponent(siteId)}/visibilite-ia`} className="inline-block text-sm font-medium text-primary underline underline-offset-2">
        Ouvrir la Visibilité IA
      </Link>
    </div>
  );
}

/** Encart « Visibilité IA » de la section IA des Paramètres (composant serveur, sans appel réseau). */
export async function AiVisibilitySettingsSection({ siteId }: { siteId: string }) {
  const [activePrompts, ai] = await Promise.all([prisma.seoAiPrompt.count({ where: { siteId, active: true } }), Promise.resolve(getAiState())]);
  return <AiVisibilitySettingsView siteId={siteId} models={getAvailableVisibilityModels()} ai={{ configured: ai.configured, message: ai.message }} activePrompts={activePrompts} />;
}
