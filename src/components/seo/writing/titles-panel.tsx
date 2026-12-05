"use client";

import { Check, Copy, Loader2, Sparkles } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { TitleDescriptionProposals, LengthKind } from "@/lib/seo/writing/types";
import type { WritingApi } from "./api-types";
import { ServiceNotice } from "./service-notice";
import { isAbortError } from "./service-error";
import {
  buildTitlesRequest,
  copyFeedback,
  copyTextToClipboard,
  draftsFromProposals,
  gaugeMinMarker,
  gaugePercent,
  lengthBounds,
  lengthStatusText,
  lengthTone,
  prepareCopyText,
  proposalStatus,
  proposeDisabledReason,
  updateDraft,
  type ProposalDrafts,
} from "./titles-logic";

export interface TitlesPanelProps {
  api: WritingApi;
  documentId: string;
  siteId: string;
  /** Mot-clé cible du document. */
  keyword: string;
  /** Titre actuel du document. */
  title: string;
  /** Contenu actuel (HTML de l'éditeur). */
  content: string;
  /** Appelé par « Utiliser ce titre » avec le titre (modifié ou non). */
  onApplyTitle?: (title: string) => void;
  /** Appelé par « Retenir comme titre SEO » avec le titre (modifié ou non). */
  onUseTitle?: (text: string) => void;
  /** Appelé par « Retenir comme méta-description » avec la description (modifiée ou non). */
  onUseDescription?: (text: string) => void;
  className?: string;
}

type Phase = { name: "idle" } | { name: "loading" } | { name: "done" } | { name: "error"; error: unknown };

/** Une proposition modifiable : champ, compteur, jauge, statut en texte et actions. */
export function ProposalCard({
  kind,
  index,
  value,
  onChange,
  onCopy,
  onApply,
  onUse,
}: {
  kind: LengthKind;
  index: number;
  value: string;
  onChange: (value: string) => void;
  onCopy: () => void;
  onApply?: () => void;
  /** Retient la proposition comme titre SEO (titre) ou méta-description (description). */
  onUse?: () => void;
}) {
  const id = useId();
  const status = proposalStatus(kind, value);
  const tone = lengthTone(status);
  const percent = gaugePercent(kind, value);
  const noun = kind === "title" ? "Titre" : "Description";
  const bounds = lengthBounds(kind);
  return (
    <li className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {noun} {index + 1}
      </label>
      <Textarea
        id={id}
        value={value}
        rows={kind === "title" ? 2 : 4}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-status`}
        className="min-h-0 resize-y text-sm"
      />
      <div
        role="meter"
        aria-label={`Longueur du ${noun.toLowerCase()} ${index + 1}`}
        aria-valuemin={0}
        aria-valuemax={bounds.max}
        aria-valuenow={Math.min(bounds.max, Math.round((percent / 100) * bounds.max))}
        aria-valuetext={lengthStatusText(kind, value)}
        className="relative h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full transition-[width]", tone.bar)} style={{ width: `${percent}%` }} />
        <span aria-hidden className="absolute inset-y-0 w-px bg-foreground/40" style={{ left: `${gaugeMinMarker(kind)}%` }} />
      </div>
      <p id={`${id}-status`} className={cn("flex items-start gap-1.5 text-xs font-medium", tone.text)}>
        <span aria-hidden className="w-3 shrink-0 text-center">
          {tone.symbol}
        </span>
        <span className="min-w-0">{lengthStatusText(kind, value)}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {onApply && (
          <Button type="button" size="sm" onClick={onApply}>
            <Check aria-hidden data-icon="inline-start" />
            Utiliser ce titre
          </Button>
        )}
        {onUse && (
          <Button type="button" size="sm" variant="outline" onClick={onUse}>
            <Check aria-hidden data-icon="inline-start" />
            {kind === "title" ? "Retenir comme titre SEO" : "Retenir comme méta-description"}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={onCopy}>
          <Copy aria-hidden data-icon="inline-start" />
          Copier
        </Button>
      </div>
    </li>
  );
}

/** Aperçu façon résultat de recherche : titre bleu puis description. Texte seulement, sans adresse inventée. */
function SearchPreview({ title, description }: { title: string; description: string }) {
  const cleanTitle = prepareCopyText(title);
  const cleanDescription = prepareCopyText(description);
  if (!cleanTitle && !cleanDescription) return null;
  return (
    <figure aria-label="Aperçu dans Google" className="min-w-0 space-y-1 rounded-lg border border-border bg-muted/30 p-3">
      <figcaption className="text-xs font-medium text-muted-foreground">Aperçu dans Google (premier titre et première description)</figcaption>
      <p className="break-words text-base leading-snug text-info">{cleanTitle || "Titre à renseigner"}</p>
      <p className="break-words text-sm text-muted-foreground">{cleanDescription || "Description à renseigner"}</p>
    </figure>
  );
}

/** Panneau « Titres et descriptions » : trois propositions de chaque, modifiables, avec contrôle de longueur. */
export function TitlesPanel({ api, documentId, siteId, keyword, title, content, onApplyTitle, onUseTitle, onUseDescription, className }: TitlesPanelProps) {
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [drafts, setDrafts] = useState<ProposalDrafts | null>(null);
  const [feedback, setFeedback] = useState("");
  const controllerRef = useRef<AbortController | null>(null);

  // Annulation de l'appel en cours si le panneau disparaît.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const disabledReason = useMemo(() => proposeDisabledReason({ keyword, content }), [keyword, content]);
  const loading = phase.name === "loading";
  const blocked = disabledReason !== null || loading;

  async function propose() {
    if (blocked) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase({ name: "loading" });
    setFeedback("");
    try {
      const proposals: TitleDescriptionProposals = await api.proposeTitles(documentId, buildTitlesRequest({ keyword, title, content }), controller.signal);
      if (controller.signal.aborted) return;
      setDrafts(draftsFromProposals(proposals));
      setPhase({ name: "done" });
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        if (controllerRef.current === controller) setPhase({ name: "idle" });
        return;
      }
      setPhase({ name: "error", error });
    }
  }

  async function copy(text: string, what: string) {
    const ok = await copyTextToClipboard(prepareCopyText(text));
    setFeedback(copyFeedback(ok, what));
  }

  return (
    <section aria-label="Titres et descriptions" aria-busy={loading || undefined} className={cn("min-w-0 max-w-full space-y-3 rounded-lg border border-border bg-card p-3", className)}>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Titres et descriptions</h3>
        <p className="text-xs text-muted-foreground">
          Trois titres et trois descriptions pour Google. Cette action fait appel à l&apos;IA : elle est facturée selon votre fournisseur et comptée dans votre plafond mensuel.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" aria-disabled={blocked || undefined} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" onClick={() => void propose()}>
          {loading ? <Loader2 aria-hidden className="animate-spin" data-icon="inline-start" /> : <Sparkles aria-hidden data-icon="inline-start" />}
          Proposer des titres et descriptions
        </Button>
        {loading && (
          <Button type="button" size="sm" variant="outline" onClick={() => controllerRef.current?.abort()}>
            Annuler
          </Button>
        )}
      </div>
      {disabledReason && <p className="text-xs text-muted-foreground">{disabledReason}</p>}

      <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
        {loading ? "Rédaction des propositions en cours…" : feedback}
      </p>

      {phase.name === "error" && <ServiceNotice error={phase.error} service="ai" siteId={siteId} />}

      {drafts && (
        <div className="space-y-4">
          <SearchPreview title={drafts.titles[0] ?? ""} description={drafts.descriptions[0] ?? ""} />
          <div className="space-y-2">
            <h4 className="text-sm font-medium">Titres</h4>
            <ul className="space-y-2">
              {drafts.titles.map((value, index) => (
                <ProposalCard
                  key={`title-${index}`}
                  kind="title"
                  index={index}
                  value={value}
                  onChange={(next) => setDrafts((current) => (current ? updateDraft(current, "title", index, next) : current))}
                  onCopy={() => void copy(value, "Titre")}
                  onApply={onApplyTitle ? () => onApplyTitle(prepareCopyText(value)) : undefined}
                  onUse={onUseTitle ? () => onUseTitle(prepareCopyText(value)) : undefined}
                />
              ))}
            </ul>
          </div>
          <div className="space-y-2">
            <h4 className="text-sm font-medium">Descriptions</h4>
            <ul className="space-y-2">
              {drafts.descriptions.map((value, index) => (
                <ProposalCard
                  key={`description-${index}`}
                  kind="description"
                  index={index}
                  value={value}
                  onChange={(next) => setDrafts((current) => (current ? updateDraft(current, "description", index, next) : current))}
                  onCopy={() => void copy(value, "Description")}
                  onUse={onUseDescription ? () => onUseDescription(prepareCopyText(value)) : undefined}
                />
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
