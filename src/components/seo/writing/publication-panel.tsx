"use client";

import { Plus, Trash2 } from "lucide-react";
import { useId, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { findUnsourcedClaims } from "@/lib/seo/writing/claims-check";
import { slugify } from "@/lib/seo/writing/slug";
import { PUBLICATION_LIMITS, type WritingSourceLink } from "@/lib/seo/writing/types";
import { cn } from "@/lib/utils";
import {
  CLAIM_KIND_LABEL,
  formatStructuredData,
  isBlankSource,
  seoTextMessage,
  seoTextState,
  slugMessage,
  slugPreview,
  sortFindings,
  sourceError,
  structuredDataTypes,
  validSources,
  type PublicationFields,
  type SeoTextStatus,
} from "./publication-logic";
import { ScoreSection } from "./scores-sections";

export interface PublicationPanelProps {
  fields: PublicationFields;
  onChange: (next: PublicationFields) => void;
  /** Titre (H1) du document : sert à proposer le slug. */
  documentTitle: string;
  /** HTML courant de l'éditeur (contrôle des affirmations chiffrées, calculé localement). */
  html: string;
  /** JSON-LD du dernier enregistrement (recalculé par le serveur à chaque enregistrement) et ses constats. */
  structuredData: string | null;
  structuredDataFindings: { severity: "error" | "warning"; message: string }[];
  /** Auteur par défaut de la fiche du site (null = non renseigné ou pas encore chargé). */
  profileAuthor: { name: string; bio: string } | null;
  /** Demande à l'éditeur de montrer (sélectionner, faire défiler) un passage. */
  onShowPassage: (passage: { blockIndex: number; text: string }) => void;
  disabled?: boolean;
}

const STATUS_STYLE: Record<SeoTextStatus, { text: string; symbol: string }> = {
  empty: { text: "text-muted-foreground", symbol: "·" },
  short: { text: "text-amber-500", symbol: "↑" },
  ok: { text: "text-ok", symbol: "✓" },
  long: { text: "text-urgent", symbol: "!" },
};

/** Compteur de longueur : état en toutes lettres et symbole, jamais la couleur seule. */
function LengthLine({ id, kind, value }: { id: string; kind: "title" | "description"; value: string }) {
  const { count, status } = seoTextState(kind, value);
  const style = STATUS_STYLE[status];
  return (
    <p id={id} aria-live="polite" className={cn("flex items-start gap-1.5 text-xs font-medium", style.text)}>
      <span aria-hidden className="w-3 shrink-0 text-center">
        {style.symbol}
      </span>
      <span className="min-w-0">{seoTextMessage(status, count)}</span>
    </p>
  );
}

function Hint({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-xs text-muted-foreground">
      {children}
    </p>
  );
}

/** Panneau « Publication » : titre SEO, adresse, auteur, sources, contrôles et données structurées. */
export function PublicationPanel({
  fields,
  onChange,
  documentTitle,
  html,
  structuredData,
  structuredDataFindings,
  profileAuthor,
  onShowPassage,
  disabled = false,
}: PublicationPanelProps) {
  const ids = useId();
  const set = <K extends keyof PublicationFields>(key: K, value: PublicationFields[K]) => onChange({ ...fields, [key]: value });

  const slugError = slugMessage(fields.slug);
  const preview = slugPreview(fields.slug);
  const proposedSlug = useMemo(() => slugify(documentTitle), [documentTitle]);

  const authorEmpty = fields.authorName.trim() === "" && fields.authorBio.trim() === "";
  const canTakeProfileAuthor = authorEmpty && profileAuthor !== null && (profileAuthor.name.trim() !== "" || profileAuthor.bio.trim() !== "");
  const profileHasNoAuthor = profileAuthor === null || (profileAuthor.name.trim() === "" && profileAuthor.bio.trim() === "");

  const usable = useMemo(() => validSources(fields.sources), [fields.sources]);
  const claims = useMemo(() => findUnsourcedClaims(html, usable), [html, usable]);

  const types = useMemo(() => structuredDataTypes(structuredData), [structuredData]);
  const pretty = useMemo(() => formatStructuredData(structuredData), [structuredData]);
  const findings = useMemo(() => sortFindings(structuredDataFindings), [structuredDataFindings]);

  function updateSource(index: number, patch: Partial<WritingSourceLink>) {
    set(
      "sources",
      fields.sources.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    );
  }

  const sourcesFull = fields.sources.length >= PUBLICATION_LIMITS.sources;

  return (
    <section aria-label="Publication" className="min-w-0 max-w-full space-y-3">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Publication</h3>
        <Hint>Les informations qui accompagnent l&apos;article quand il est exporté ou envoyé sur votre site. Elles sont enregistrées avec le document.</Hint>
      </div>

      <ScoreSection title="Titre SEO et méta-description">
        <div className="space-y-4">
          <Hint>
            Les propositions de l&apos;onglet Titres peuvent être retenues d&apos;un clic : le bouton « Retenir comme titre SEO » ou « Retenir comme méta-description » remplit ces champs.
          </Hint>
          <div className="space-y-1">
            <Label htmlFor={`${ids}-seo-title`}>Titre SEO</Label>
            <Input
              id={`${ids}-seo-title`}
              value={fields.seoTitle}
              disabled={disabled}
              maxLength={PUBLICATION_LIMITS.seoTitle}
              onChange={(e) => set("seoTitle", e.target.value)}
              aria-describedby={`${ids}-seo-title-count ${ids}-seo-title-help`}
              autoComplete="off"
            />
            <LengthLine id={`${ids}-seo-title-count`} kind="title" value={fields.seoTitle} />
            <Hint id={`${ids}-seo-title-help`}>
              {fields.seoTitle.trim() === "" ? "Le titre du document sera utilisé." : "C'est le titre affiché dans les résultats de Google."}
            </Hint>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${ids}-meta`}>Méta-description</Label>
            <Textarea
              id={`${ids}-meta`}
              value={fields.metaDescription}
              disabled={disabled}
              rows={3}
              maxLength={PUBLICATION_LIMITS.metaDescription}
              onChange={(e) => set("metaDescription", e.target.value)}
              aria-describedby={`${ids}-meta-count`}
              className="min-h-0 resize-y text-sm"
            />
            <LengthLine id={`${ids}-meta-count`} kind="description" value={fields.metaDescription} />
          </div>
        </div>
      </ScoreSection>

      <ScoreSection title="Adresse de la page (slug)">
        <div className="space-y-2">
          <Hint>L&apos;adresse de la page est la fin de son lien, par exemple « mon-article ». Minuscules sans accent, chiffres et tirets.</Hint>
          <Label htmlFor={`${ids}-slug`}>Adresse de la page</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={`${ids}-slug`}
              value={fields.slug}
              disabled={disabled}
              maxLength={PUBLICATION_LIMITS.slug}
              onChange={(e) => set("slug", e.target.value)}
              aria-invalid={slugError ? true : undefined}
              aria-describedby={slugError ? `${ids}-slug-error` : `${ids}-slug-preview`}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 basis-48"
            />
            <Button type="button" size="sm" variant="outline" disabled={disabled || proposedSlug === ""} onClick={() => set("slug", proposedSlug)}>
              Proposer depuis le titre
            </Button>
          </div>
          {slugError ? (
            <p id={`${ids}-slug-error`} role="alert" className="text-xs text-destructive">
              {slugError}
            </p>
          ) : (
            <p id={`${ids}-slug-preview`} className="break-all text-xs text-muted-foreground">
              {preview ? (
                <>
                  Aperçu : <span className="font-mono text-foreground">{preview}</span>
                </>
              ) : (
                "Aucune adresse choisie : WordPress la déduira du titre."
              )}
            </p>
          )}
        </div>
      </ScoreSection>

      <ScoreSection title="Auteur">
        <div className="space-y-3">
          <Hint>Le nom et la biographie sont affichés avec l&apos;article et repris dans les données structurées.</Hint>
          {canTakeProfileAuthor && profileAuthor && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => onChange({ ...fields, authorName: profileAuthor.name, authorBio: profileAuthor.bio })}
            >
              Reprendre l&apos;auteur de la fiche du site
            </Button>
          )}
          {authorEmpty && profileHasNoAuthor && (
            <Hint>Aucun auteur n&apos;est défini dans la fiche du site : vous pouvez en définir un par défaut dans la fiche du site.</Hint>
          )}
          <div className="space-y-1">
            <Label htmlFor={`${ids}-author-name`}>Nom de l&apos;auteur</Label>
            <Input
              id={`${ids}-author-name`}
              value={fields.authorName}
              disabled={disabled}
              maxLength={PUBLICATION_LIMITS.authorName}
              onChange={(e) => set("authorName", e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${ids}-author-bio`}>Biographie</Label>
            <Textarea
              id={`${ids}-author-bio`}
              value={fields.authorBio}
              disabled={disabled}
              rows={3}
              maxLength={PUBLICATION_LIMITS.authorBio}
              onChange={(e) => set("authorBio", e.target.value)}
              aria-describedby={`${ids}-author-bio-count`}
              className="min-h-0 resize-y text-sm"
            />
            <p id={`${ids}-author-bio-count`} className="text-right text-xs tabular-nums text-muted-foreground">
              {fields.authorBio.trim().length} / {PUBLICATION_LIMITS.authorBio}
            </p>
          </div>
        </div>
      </ScoreSection>

      <ScoreSection title="Sources" summary={fields.sources.length > 0 ? `${fields.sources.length} / ${PUBLICATION_LIMITS.sources}` : undefined}>
        <div className="space-y-3">
          <Hint>La génération ne citera que ces sources.</Hint>
          {fields.sources.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
              Aucune source pour le moment. Ajoutez les pages ou documents sur lesquels s&apos;appuie l&apos;article.
            </p>
          ) : (
            <ul className="space-y-3">
              {fields.sources.map((source, index) => {
                const error = sourceError(source);
                const urlId = `${ids}-source-${index}-url`;
                return (
                  <li key={index} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3">
                    <div className="space-y-1">
                      <Label htmlFor={`${ids}-source-${index}-title`}>Titre de la source {index + 1}</Label>
                      <Input
                        id={`${ids}-source-${index}-title`}
                        value={source.titre}
                        disabled={disabled}
                        maxLength={PUBLICATION_LIMITS.sourceTitle}
                        onChange={(e) => updateSource(index, { titre: e.target.value })}
                        autoComplete="off"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={urlId}>Adresse de la source {index + 1}</Label>
                      <Input
                        id={urlId}
                        type="url"
                        inputMode="url"
                        placeholder="https://"
                        value={source.url}
                        disabled={disabled}
                        onChange={(e) => updateSource(index, { url: e.target.value })}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${urlId}-error` : undefined}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {error && (
                        <p id={`${urlId}-error`} role="alert" className="text-xs text-destructive">
                          {error}
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={disabled}
                      aria-label={`Retirer la source ${index + 1}`}
                      onClick={() => set("sources", fields.sources.filter((_, i) => i !== index))}
                    >
                      <Trash2 aria-hidden data-icon="inline-start" />
                      Retirer
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || sourcesFull}
              onClick={() => set("sources", [...fields.sources, { titre: "", url: "" }])}
            >
              <Plus aria-hidden data-icon="inline-start" />
              Ajouter une source
            </Button>
            {sourcesFull && <span className="text-xs text-muted-foreground">Vous pouvez indiquer {PUBLICATION_LIMITS.sources} sources au plus.</span>}
            {fields.sources.some((s) => isBlankSource(s)) && <span className="text-xs text-muted-foreground">Les lignes vides ne sont pas enregistrées.</span>}
          </div>
        </div>
      </ScoreSection>

      <ScoreSection title="Contrôles : affirmations chiffrées à vérifier" summary={claims.length > 0 ? `${claims.length}` : undefined}>
        <div className="space-y-3">
          <Hint>Ces phrases contiennent un chiffre, une date ou un montant sans source associée. C&apos;est un avertissement : il ne bloque jamais l&apos;enregistrement.</Hint>
          {claims.length === 0 ? (
            <p role="status" className="flex items-start gap-1.5 text-sm text-ok">
              <span aria-hidden>✓</span>
              <span>Aucune affirmation chiffrée sans source.</span>
            </p>
          ) : (
            <ul className="space-y-2" aria-label="Affirmations chiffrées sans source">
              {claims.map((claim, index) => (
                <li key={`${claim.blockIndex}-${index}`} className="min-w-0 space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                  <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-amber-500">
                    <span aria-hidden>!</span>
                    <span>{CLAIM_KIND_LABEL[claim.kind]}</span>
                    <span className="text-muted-foreground">« {claim.excerpt} »</span>
                  </p>
                  <p className="break-words text-sm">{claim.sentence}</p>
                  <Button type="button" size="sm" variant="outline" onClick={() => onShowPassage({ blockIndex: claim.blockIndex, text: claim.sentence })}>
                    Voir le passage
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </ScoreSection>

      <ScoreSection title="Données structurées" defaultOpen={false} summary={types.length > 0 ? types.join(", ") : undefined}>
        <div className="space-y-3">
          <Hint>
            Ce balisage aide Google à comprendre l&apos;article. Il figure dans l&apos;export HTML et, sur option, dans l&apos;envoi vers WordPress.
          </Hint>
          {structuredData === null || structuredData.trim() === "" ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">Elles seront générées au prochain enregistrement.</p>
          ) : (
            <>
              {types.length > 0 && (
                <p className="text-sm">
                  Types présents : <span className="font-medium">{types.join(", ")}</span>
                </p>
              )}
              {findings.length === 0 ? (
                <p className="flex items-start gap-1.5 text-sm text-ok">
                  <span aria-hidden>✓</span>
                  <span>Aucun défaut relevé.</span>
                </p>
              ) : (
                <ul className="space-y-1.5" aria-label="Constats sur les données structurées">
                  {findings.map((finding, index) => (
                    <li key={index} className={cn("flex items-start gap-1.5 text-sm", finding.severity === "error" ? "text-urgent" : "text-amber-500")}>
                      <span aria-hidden className="shrink-0 font-semibold">
                        {finding.severity === "error" ? "!" : "↑"}
                      </span>
                      <span className="min-w-0">
                        <span className="font-medium">{finding.severity === "error" ? "À corriger : " : "À améliorer : "}</span>
                        {finding.message}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <details className="rounded-lg border border-border">
                <summary className="min-h-9 cursor-pointer rounded-lg px-3 py-2 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  Voir le balisage (JSON-LD)
                </summary>
                {/* tabIndex : permet de faire défiler le texte au clavier. */}
                <pre tabIndex={0} className="max-h-72 overflow-auto border-t border-border p-3 text-xs leading-relaxed whitespace-pre-wrap break-words focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
                  {pretty}
                </pre>
              </details>
            </>
          )}
        </div>
      </ScoreSection>
    </section>
  );
}
