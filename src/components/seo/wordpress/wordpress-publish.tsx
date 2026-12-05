"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  WP_LIMITS,
  type WordPressPublishResultDto,
  type WordPressPublishStateDto,
  type WordPressSendInfo,
  type WordPressTermsDto,
} from "@/lib/seo/wordpress/types";
import {
  canSubmit,
  describeSeoFields,
  describeSlug,
  describeStatus,
  describeStructuredData,
  formatSentAt,
  publishErrorHint,
  SEO_FIELDS_OVERWRITE_NOTICE,
  structuredDataEnabled,
  structuredDataHelp,
  toggleId,
} from "./publish-logic";
import { apiErrorMessage, getPublishState, getTerms, publishDocument, WordPressApiError } from "./wordpress-api";
import { alreadyPublishedNotice } from "@/components/seo/writing/publication-logic";
import { buildPublishRequest, initialDialogState, isHttpUrl, publishButtonLabel, type DialogFormState } from "./wordpress-logic";

export interface PublishError {
  message: string;
  code?: string;
  /** Adresse publique de l'article déjà en ligne, si connue. */
  liveUrl?: string;
}

/** Résumé permanent du dernier envoi (statut, date, lien). */
export function PreviousSendSummary({ previous, now }: { previous: WordPressSendInfo; now?: Date }) {
  return (
    <p className="min-w-0 break-words text-xs text-muted-foreground">
      Dans WordPress : {describeStatus(previous.status)}, {formatSentAt(previous.sentAt, now)}.{" "}
      {isHttpUrl(previous.editUrl) && (
        <a href={previous.editUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
          Ouvrir dans WordPress
        </a>
      )}
    </p>
  );
}

/** Messages après l'envoi : titre SEO et méta-description (extension SEO), données structurées. */
export function SendResultNotices({ result, requestedStructuredData }: { result: WordPressPublishResultDto; requestedStructuredData: boolean }) {
  const seo = describeSeoFields(result.seoFields);
  const structured = describeStructuredData(requestedStructuredData, result.structuredDataIncluded);
  if (!seo && !structured) return null;
  return (
    <div role="status" className="min-w-0 space-y-1 break-words text-xs text-muted-foreground">
      {seo && <p className={seo.tone === "warn" ? "text-foreground" : undefined}>{seo.text}</p>}
      {structured && <p>{structured}</p>}
    </div>
  );
}

export interface PublishFormProps {
  title: string;
  /** Adresse (slug) qui sera transmise ; absente ou `null` : aucune. */
  slug?: string | null;
  /** Le texte a des données structurées valides (la case « Inclure » est alors utilisable). */
  hasStructuredData?: boolean;
  /** Publication automatique active : la case JSON-LD est grisée. */
  structuredDataBlockedByAutopublish?: boolean;
  /** Mise à jour d'un brouillon déjà envoyé (envoi précédent présent). */
  hasPreviousSend?: boolean;
  form: DialogFormState;
  onChange: (patch: Partial<DialogFormState>) => void;
  terms: WordPressTermsDto | null;
  termsLoading: boolean;
  termsError: string | null;
  busy: boolean;
  error: PublishError | null;
  onSubmit: () => void;
  onSubmitNew: () => void;
  onCancel: () => void;
}

const checkRow =
  "flex min-h-8 items-center gap-2 rounded-md px-1 text-sm pointer-coarse:min-h-10 has-[:disabled]:opacity-50";
const checkInput = "size-4 shrink-0 accent-primary pointer-coarse:size-5";

/** Contenu du dialogue d'envoi (sans accès réseau). */
export function PublishForm(p: PublishFormProps) {
  const hint = publishErrorHint(p.error?.code);
  const notice = p.error ? alreadyPublishedNotice({ code: p.error.code, liveUrl: p.error.liveUrl }) : null;
  const sdUsable = structuredDataEnabled({ hasStructuredData: Boolean(p.hasStructuredData), blockedByAutopublish: p.structuredDataBlockedByAutopublish });
  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!p.busy) p.onSubmit();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="wp-title">Titre</Label>
        <Input id="wp-title" type="text" value={p.title} readOnly className="pointer-coarse:h-10" />
      </div>

      <p className="break-words text-xs text-muted-foreground" data-testid="wp-slug">
        {describeSlug(p.slug)}
      </p>

      <div className="space-y-1.5">
        <div className="relative flex items-center gap-1">
          <Label htmlFor="wp-excerpt">Extrait / méta description</Label>
          <InfoTip
            label="extrait et méta description"
            text="Court résumé de l'article (160 caractères environ). WordPress l'affiche dans les listes d'articles et Google peut le reprendre sous le titre dans ses résultats."
          />
        </div>
        <Textarea
          id="wp-excerpt"
          value={p.form.excerpt}
          maxLength={WP_LIMITS.excerptMax}
          rows={3}
          disabled={p.busy}
          onChange={(e) => p.onChange({ excerpt: e.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          {p.form.excerpt.length} / {WP_LIMITS.excerptMax} caractères
        </p>
      </div>

      <fieldset className="min-w-0 space-y-1" disabled={p.busy}>
        <legend className="mb-1 text-sm font-medium">Catégories</legend>
        {p.termsLoading && (
          <p role="status" className="text-xs text-muted-foreground">
            Chargement des catégories et des étiquettes…
          </p>
        )}
        {p.termsError && <p className="text-xs text-muted-foreground">{p.termsError}</p>}
        {p.terms && p.terms.categories.length === 0 && !p.termsLoading && (
          <p className="text-xs text-muted-foreground">Aucune catégorie disponible.</p>
        )}
        <div className="max-h-40 overflow-y-auto">
          {p.terms?.categories.map((c) => (
            <label key={c.id} className={checkRow}>
              <input
                type="checkbox"
                className={checkInput}
                checked={p.form.categoryIds.includes(c.id)}
                onChange={() => p.onChange({ categoryIds: toggleId(p.form.categoryIds, c.id) })}
              />
              <span className="min-w-0 break-words">{c.name}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="min-w-0 space-y-1" disabled={p.busy}>
        <legend className="mb-1 text-sm font-medium">Étiquettes</legend>
        {p.terms && p.terms.tags.length === 0 && !p.termsLoading && (
          <p className="text-xs text-muted-foreground">Aucune étiquette existante.</p>
        )}
        <div className="max-h-40 overflow-y-auto">
          {p.terms?.tags.map((t) => (
            <label key={t.id} className={checkRow}>
              <input
                type="checkbox"
                className={checkInput}
                checked={p.form.tagIds.includes(t.id)}
                onChange={() => p.onChange({ tagIds: toggleId(p.form.tagIds, t.id) })}
              />
              <span className="min-w-0 break-words">{t.name}</span>
            </label>
          ))}
        </div>
        <div className="space-y-1.5 pt-1">
          <Label htmlFor="wp-new-tags">Nouvelles étiquettes (séparées par des virgules)</Label>
          <Input
            id="wp-new-tags"
            type="text"
            value={p.form.newTagsText}
            disabled={p.busy}
            autoComplete="off"
            onChange={(e) => p.onChange({ newTagsText: e.target.value })}
            className="pointer-coarse:h-10"
          />
        </div>
      </fieldset>

      <div className="space-y-1">
        <label className={checkRow}>
          <input
            id="wp-structured-data"
            type="checkbox"
            className={checkInput}
            checked={Boolean(sdUsable && p.form.includeStructuredData)}
            disabled={p.busy || !sdUsable}
            aria-describedby="wp-structured-data-help"
            onChange={() => p.onChange({ includeStructuredData: !p.form.includeStructuredData })}
          />
          <span className="min-w-0 break-words">Inclure les données structurées (JSON-LD)</span>
        </label>
        <p id="wp-structured-data-help" className="pl-7 text-xs text-muted-foreground">
          {structuredDataHelp({ hasStructuredData: Boolean(p.hasStructuredData), blockedByAutopublish: p.structuredDataBlockedByAutopublish })}
        </p>
      </div>

      {p.hasPreviousSend && (
        <p className="break-words text-xs text-muted-foreground" data-testid="wp-seo-overwrite">
          {SEO_FIELDS_OVERWRITE_NOTICE}
        </p>
      )}

      {p.error && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          {notice ? (
            <>
              <p className="break-words">{notice.message}</p>
              {notice.url && (
                <p>
                  <a href={notice.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                    {notice.linkLabel}
                  </a>
                </p>
              )}
            </>
          ) : (
            <p className="break-words">{p.error.message}</p>
          )}
          {hint && <p className="break-words text-muted-foreground">{hint}</p>}
          {p.error.code === "POST_GONE" && (
            <Button type="button" variant="outline" disabled={p.busy} onClick={p.onSubmitNew} className="pointer-coarse:h-10">
              Envoyer comme nouvel article
            </Button>
          )}
        </div>
      )}

      <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
        {p.busy ? "Envoi vers WordPress en cours, ne fermez pas cette fenêtre…" : ""}
      </p>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={p.busy} onClick={p.onCancel} className="pointer-coarse:h-10">
          Annuler
        </Button>
        <Button type="submit" disabled={p.busy} className="pointer-coarse:h-10">
          {p.busy && <Loader2 className="animate-spin" aria-hidden />}
          Envoyer
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Corps du dialogue d'envoi : encart facultatif (non bloquant) au-dessus du formulaire. */
export function PublishDialogBody({ notice, ...form }: PublishFormProps & { notice?: ReactNode }) {
  return (
    <>
      {notice}
      <PublishForm {...form} />
    </>
  );
}

export function WordPressPublish({
  siteId,
  documentId,
  refreshKey,
  unsaved = false,
  busy: externalBusy = false,
  notice,
  className,
}: {
  siteId: string;
  documentId: string;
  refreshKey?: unknown;
  /** Vrai : l'éditeur a des modifications non enregistrées (l'envoi reprendrait la dernière version enregistrée). */
  unsaved?: boolean;
  /** Vrai : l'éditeur enregistre ou génère (envoi impossible pour l'instant). */
  busy?: boolean;
  /** Encart facultatif en tête du dialogue d'envoi (ex. avertissement d'originalité, non bloquant). */
  notice?: ReactNode;
  className?: string;
}) {
  const [state, setState] = useState<WordPressPublishStateDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<DialogFormState>({ excerpt: "", categoryIds: [], tagIds: [], newTagsText: "", includeStructuredData: false });
  const [terms, setTerms] = useState<WordPressTermsDto | null>(null);
  const [termsLoading, setTermsLoading] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PublishError | null>(null);
  const [result, setResult] = useState<WordPressPublishResultDto | null>(null);
  const [requestedStructuredData, setRequestedStructuredData] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      const s = await getPublishState(siteId, documentId);
      if (!mounted.current) return;
      setState(s);
      setLoadError(null);
    } catch (e: unknown) {
      if (mounted.current) setLoadError(apiErrorMessage(e, "L'état de l'envoi WordPress est indisponible."));
    }
  }, [siteId, documentId]);

  useEffect(() => {
    let live = true;
    getPublishState(siteId, documentId)
      .then((s) => {
        if (!live) return;
        setState(s);
        setLoadError(null);
      })
      .catch((e: unknown) => {
        if (live) setLoadError(apiErrorMessage(e, "L'état de l'envoi WordPress est indisponible."));
      });
    return () => {
      live = false;
    };
  }, [siteId, documentId, refreshKey]);

  const openDialog = () => {
    if (!state) return;
    setForm(initialDialogState(state));
    setError(null);
    setResult(null);
    setTerms(null);
    setTermsError(null);
    setTermsLoading(true);
    setOpen(true);
    getTerms(siteId)
      .then((t) => {
        if (!mounted.current) return;
        setTerms(t);
      })
      .catch(() => {
        if (mounted.current)
          setTermsError("Les catégories et étiquettes n'ont pas pu être chargées : WordPress est injoignable. Vous pouvez tout de même envoyer le texte.");
      })
      .finally(() => {
        if (mounted.current) setTermsLoading(false);
      });
  };

  const submit = async (createNew: boolean) => {
    if (busyRef.current || !state) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const request = buildPublishRequest(form, state, createNew);
      const r = await publishDocument(siteId, documentId, request);
      if (!mounted.current) return;
      setRequestedStructuredData(request.includeStructuredData === true);
      setResult(r);
      setOpen(false);
      void reload();
    } catch (e: unknown) {
      if (!mounted.current) return;
      setError({
        message: apiErrorMessage(e, "L'envoi vers WordPress a échoué."),
        code: e instanceof WordPressApiError ? e.code : undefined,
        liveUrl: e instanceof WordPressApiError ? e.liveUrl : undefined,
      });
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  if (!state) {
    return loadError ? (
      <p role="alert" className={cn("text-xs text-destructive", className)}>
        {loadError}
      </p>
    ) : null;
  }

  if (!state.configured) {
    return (
      <p className={cn("min-w-0 text-xs text-muted-foreground", className)}>
        WordPress n&apos;est pas relié à ce site.{" "}
        <Link href={`/seo/${encodeURIComponent(siteId)}/parametres#wordpress`} className="text-primary underline underline-offset-2">
          Relier WordPress
        </Link>
      </p>
    );
  }

  const gate = externalBusy
    ? { ok: false, reason: "Enregistrement ou génération en cours : patientez avant l'envoi." }
    : canSubmit({ configured: state.configured, canSend: state.canSend, reason: state.reason, busy: false, saved: !unsaved });

  return (
    <div className={cn("min-w-0 max-w-full space-y-2", className)}>
      <Button type="button" variant="outline" disabled={!gate.ok} onClick={openDialog} className="pointer-coarse:h-10">
        <Send aria-hidden />
        {publishButtonLabel(state)}
      </Button>
      {!gate.ok && gate.reason && <p className="text-xs text-muted-foreground">{gate.reason}</p>}

      {result && (
        <p role="status" className="flex min-w-0 items-start gap-1.5 break-words text-sm">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
          <span className="min-w-0">
            {result.updated ? "Brouillon mis à jour dans WordPress." : "Brouillon créé dans WordPress."} {describeStatus(result.status)},{" "}
            {formatSentAt(result.sentAt, new Date())}.{" "}
            {isHttpUrl(result.editUrl) && (
              <a href={result.editUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
                Ouvrir dans WordPress
              </a>
            )}
          </span>
        </p>
      )}
      {result && <SendResultNotices result={result} requestedStructuredData={requestedStructuredData} />}
      {!result && state.previous && <PreviousSendSummary previous={state.previous} />}

      <Dialog open={open} onOpenChange={(v) => (busy ? undefined : setOpen(v))}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{publishButtonLabel(state)}</DialogTitle>
            <DialogDescription>
              {state.previous
                ? "Cet article existe déjà dans WordPress : le titre, le texte, l'extrait et les catégories seront remplacés, et les modifications faites depuis dans WordPress seront perdues. Il reste un brouillon."
                : "L'article sera créé en brouillon : vous le publierez dans WordPress."}
            </DialogDescription>
          </DialogHeader>
          <PublishDialogBody
            notice={notice}
            title={state.suggestedTitle}
            slug={state.slug}
            hasStructuredData={state.hasStructuredData}
            structuredDataBlockedByAutopublish={state.structuredDataBlockedByAutopublish}
            hasPreviousSend={state.previous !== null}
            form={form}
            onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
            terms={terms}
            termsLoading={termsLoading}
            termsError={termsError}
            busy={busy}
            error={error}
            onSubmit={() => void submit(false)}
            onSubmitNew={() => void submit(true)}
            onCancel={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
