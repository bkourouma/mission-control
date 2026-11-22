"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Check, FileCode2, FileText, Loader2, Plus, Sparkles, Tag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";
import { cn } from "@/lib/utils";
import { createBlogTasks, fetchBlogSites } from "./api";
import { apiErrorText } from "./logic";
import type { BlogSiteOptionDto, CreateBlogTasksResponseDto } from "./types";

export const MAX_BLOG_KEYWORDS = 10;

/** Découpe une saisie de mots-clés (séparés par virgule, point-virgule ou retour à la ligne), sans vide ni doublon. */
export function parseKeywordsInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\n\r,;]+/)) {
    const cleaned = part.trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

/** Ajoute ou retire un mot-clé dans le texte saisi. */
export function toggleKeywordInInput(raw: string, keyword: string): string {
  const target = keyword.trim().replace(/\s+/g, " ");
  if (!target) return raw;
  const current = parseKeywordsInput(raw);
  const exists = current.some((k) => k.toLowerCase() === target.toLowerCase());
  const next = exists
    ? current.filter((k) => k.toLowerCase() !== target.toLowerCase())
    : [...current, target];
  return next.join("\n");
}

/** Libellé lisible du format de blog d'un site. */
export function formatBlogBadge(site: Pick<BlogSiteOptionDto, "blogFormat" | "blogFilePath">): string {
  if (site.blogFormat === "MDX" || site.blogFilePath.endsWith(".mdx")) {
    return `MDX (${site.blogFilePath})`;
  }
  return site.blogFilePath || "src/lib/blog.ts";
}

const AUTO_APPLY_BASE =
  "Si coché, la tâche est approuvée et confiée à Claude Code, qui prépare l'article sur une branche dédiée et ouvre la Pull Request GitHub, sous réserve des plafonds (PR ouvertes, budget d'IA). Si un plafond est atteint, la tâche reste « approuvée » et attend. Sinon, la tâche est ajoutée dans « À décider ».";

/** Aide de la case « Approuver et lancer » : texte fixe, plus l'état réel de l'attente quand il est connu. */
export function autoApplyHelp(attente?: AttenteDto | null): string {
  const main = attente?.main;
  if (!main || main.reason.code === "UNKNOWN") return AUTO_APPLY_BASE;
  const n = main.count;
  return `${AUTO_APPLY_BASE} En ce moment, ${n} ${n > 1 ? "recommandations approuvées attendent" : "recommandation approuvée attend"} déjà : ${main.reason.label}.`;
}

export interface CreateBlogTaskDialogProps {
  open: boolean;
  attente?: AttenteDto | null;
  defaultSiteId?: string;
  onClose: () => void;
  onCreated: (result: CreateBlogTasksResponseDto) => void;
  /**
   * Appelé quand la création échoue. Le serveur crée les tâches une à une : un refus peut arriver après la création
   * d'une partie d'entre elles (« N tâche(s) déjà créée(s) avant ce refus »), la liste doit donc être rafraîchie.
   */
  onSubmitFailed?: () => void;
}

export function CreateBlogTaskDialog({
  open,
  defaultSiteId,
  attente,
  onClose,
  onCreated,
  onSubmitFailed,
}: CreateBlogTaskDialogProps) {
  const uid = useId();
  const [sites, setSites] = useState<BlogSiteOptionDto[]>([]);
  const [loadingSites, setLoadingSites] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedSiteIds, setSelectedSiteIds] = useState<string[]>([]);
  const [keywordsText, setKeywordsText] = useState("");
  const [autoApply, setAutoApply] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function loadSites() {
      setLoadingSites(true);
      setLoadError(null);
      setSubmitError(null);
      try {
        const res = await fetchBlogSites();
        if (cancelled) return;
        const list = res.sites ?? [];
        setSites(list);
        setSelectedSiteIds((prev) => {
          const validPrev = prev.filter((id) => list.some((s) => s.id === id));
          if (validPrev.length > 0) return validPrev;
          if (defaultSiteId && list.some((s) => s.id === defaultSiteId)) {
            return [defaultSiteId];
          }
          return list[0] ? [list[0].id] : [];
        });
      } catch (err: unknown) {
        if (cancelled) return;
        setLoadError(apiErrorText(err, "liste"));
      } finally {
        if (!cancelled) setLoadingSites(false);
      }
    }

    void loadSites();

    return () => {
      cancelled = true;
    };
  }, [open, defaultSiteId]);

  const parsedKeywords = useMemo(() => parseKeywordsInput(keywordsText), [keywordsText]);
  const selectedSites = useMemo(
    () => sites.filter((s) => selectedSiteIds.includes(s.id)),
    [sites, selectedSiteIds]
  );

  // Suggestions issues des mots-clés suivis (SeoKeyword) et des defaultKeywords des sites sélectionnés
  const trackedSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of selectedSites) {
      for (const kw of s.trackedKeywords ?? []) {
        const clean = kw.trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        out.push(clean);
      }
    }
    return out.slice(0, 20);
  }, [selectedSites]);

  const defaultSuggestions = useMemo(() => {
    const seen = new Set<string>(trackedSuggestions.map((k) => k.toLowerCase()));
    const out: string[] = [];
    for (const s of selectedSites) {
      for (const kw of s.defaultKeywords ?? []) {
        const clean = kw.trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        out.push(clean);
      }
    }
    return out;
  }, [selectedSites, trackedSuggestions]);

  function toggleSite(siteId: string) {
    setSubmitError(null);
    setSelectedSiteIds((prev) =>
      prev.includes(siteId) ? prev.filter((id) => id !== siteId) : [...prev, siteId]
    );
  }

  function toggleAllSites() {
    setSubmitError(null);
    if (selectedSiteIds.length === sites.length) {
      setSelectedSiteIds([]);
    } else {
      setSelectedSiteIds(sites.map((s) => s.id));
    }
  }

  function handleSuggestionClick(keyword: string) {
    setSubmitError(null);
    setKeywordsText((prev) => toggleKeywordInInput(prev, keyword));
  }

  function isKeywordSelected(keyword: string): boolean {
    const target = keyword.trim().toLowerCase();
    return parsedKeywords.some((k) => k.toLowerCase() === target);
  }

  const tooManyKeywords = parsedKeywords.length > MAX_BLOG_KEYWORDS;
  const totalTasksCount = selectedSiteIds.length * parsedKeywords.length;
  const canSubmit =
    !loadingSites &&
    !submitting &&
    selectedSiteIds.length > 0 &&
    parsedKeywords.length > 0 &&
    !tooManyKeywords;

  // Pourquoi le bouton « Créer » est grisé (le cas « trop de mots-clés » a déjà son message d'alerte).
  const submitHint =
    loadingSites || submitting || tooManyKeywords || sites.length === 0
      ? null
      : selectedSiteIds.length === 0
        ? "Cochez au moins un site cible pour pouvoir créer la tâche."
        : parsedKeywords.length === 0
          ? "Saisissez au moins un mot-clé pour pouvoir créer la tâche."
          : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await createBlogTasks({
        siteIds: selectedSiteIds,
        keywords: parsedKeywords,
        autoApply,
      });
      setKeywordsText("");
      setAutoApply(false);
      onCreated(result);
    } catch (err: unknown) {
      setSubmitError(apiErrorText(err, "appliquer"));
      // Des tâches ont pu être créées avant l'échec : la liste du superviseur est relue, comme après un succès.
      onSubmitFailed?.();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && !submitting && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Ajouter un article de blog par mot-clé</DialogTitle>
          <DialogDescription>
            Créez à la demande une ou plusieurs tâches de rédaction de blog dans le Superviseur SEO. Chaque tâche contient le plan détaillé, la FAQ et les consignes d&apos;intégration pour le dépôt du site.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {/* 1. Choix des sites */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-sm font-medium">
                Sites cibles ({selectedSiteIds.length}/{sites.length})
              </Label>
              {sites.length > 1 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={toggleAllSites}
                  className="text-xs font-medium text-primary underline-offset-2 hover:underline disabled:opacity-50"
                >
                  {selectedSiteIds.length === sites.length ? "Tout désélectionner" : "Tout sélectionner"}
                </button>
              )}
            </div>

            {loadingSites ? (
              <div role="status" className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Chargement des sites disposant d&apos;un blog…
              </div>
            ) : loadError ? (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {loadError}
              </p>
            ) : sites.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                Aucun site actif avec un profil de blog configuré n&apos;a été trouvé.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {sites.map((site) => {
                  const checked = selectedSiteIds.includes(site.id);
                  const isMdx = site.blogFormat === "MDX" || site.blogFilePath.endsWith(".mdx");
                  return (
                    <label
                      key={site.id}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-left text-sm transition-colors",
                        checked
                          ? "border-primary bg-primary/5"
                          : "border-border bg-card hover:bg-muted/40",
                        submitting && "pointer-events-none opacity-60"
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={submitting}
                        onChange={() => toggleSite(site.id)}
                        className="mt-0.5 size-4 rounded border-border"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate font-medium">{site.name}</span>
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{site.domain}</p>
                        <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                          {isMdx ? (
                            <FileText className="size-3 shrink-0" aria-hidden />
                          ) : (
                            <FileCode2 className="size-3 shrink-0" aria-hidden />
                          )}
                          <span className="truncate">{formatBlogBadge(site)}</span>
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. Saisie des mots-clés */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`${uid}-keywords`}>Mots-clés cibles</Label>
              <span
                className={cn(
                  "text-xs tabular-nums",
                  tooManyKeywords ? "font-medium text-destructive" : "text-muted-foreground"
                )}
              >
                {parsedKeywords.length} / {MAX_BLOG_KEYWORDS} max
              </span>
            </div>
            <Textarea
              id={`${uid}-keywords`}
              value={keywordsText}
              disabled={submitting}
              rows={3}
              placeholder="Saisissez un ou plusieurs mots-clés (séparés par une virgule ou un retour à la ligne)…"
              onChange={(e) => {
                setSubmitError(null);
                setKeywordsText(e.target.value);
              }}
            />
            <p className="text-xs text-muted-foreground">
              Séparez plusieurs mots-clés par une virgule ou un retour à la ligne, ou cliquez sur les suggestions ci-dessous.
            </p>

            {parsedKeywords.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Mots-clés retenus">
                {parsedKeywords.map((kw) => (
                  <span
                    key={kw.toLowerCase()}
                    className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-foreground"
                  >
                    <span>{kw}</span>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleSuggestionClick(kw)}
                      aria-label={`Retirer le mot-clé ${kw}`}
                      className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {tooManyKeywords && (
              <p role="alert" className="text-xs text-destructive">
                Vous pouvez créer au plus {MAX_BLOG_KEYWORDS} articles de blog par envoi. Retirez {parsedKeywords.length - MAX_BLOG_KEYWORDS} mot(s)-clé(s).
              </p>
            )}
          </div>

          {/* 3. Suggestions de mots-clés */}
          {selectedSites.length > 0 && (trackedSuggestions.length > 0 || defaultSuggestions.length > 0) && (
            <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
              {trackedSuggestions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Tag className="size-3.5 shrink-0" aria-hidden />
                    Mots-clés suivis sur le(s) site(s) sélectionné(s)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {trackedSuggestions.map((kw) => {
                      const active = isKeywordSelected(kw);
                      return (
                        <button
                          key={kw.toLowerCase()}
                          type="button"
                          disabled={submitting}
                          onClick={() => handleSuggestionClick(kw)}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                            active
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-card hover:bg-muted"
                          )}
                        >
                          {active ? <Check className="size-3 shrink-0" aria-hidden /> : <Plus className="size-3 shrink-0" aria-hidden />}
                          <span>{kw}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {defaultSuggestions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Sparkles className="size-3.5 shrink-0" aria-hidden />
                    Suggestions thématiques du profil éditorial
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {defaultSuggestions.map((kw) => {
                      const active = isKeywordSelected(kw);
                      return (
                        <button
                          key={kw.toLowerCase()}
                          type="button"
                          disabled={submitting}
                          onClick={() => handleSuggestionClick(kw)}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                            active
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-card hover:bg-muted"
                          )}
                        >
                          {active ? <Check className="size-3 shrink-0" aria-hidden /> : <Plus className="size-3 shrink-0" aria-hidden />}
                          <span>{kw}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 4. Option d'exécution immédiate par Claude Code */}
          <label
            htmlFor={`${uid}-auto-apply`}
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3 text-sm",
              submitting && "pointer-events-none opacity-60"
            )}
          >
            <input
              id={`${uid}-auto-apply`}
              type="checkbox"
              checked={autoApply}
              disabled={submitting}
              onChange={(e) => setAutoApply(e.target.checked)}
              className="mt-0.5 size-4 rounded border-border"
            />
            <div className="space-y-0.5">
              <span className="font-medium">
                Approuver et lancer la rédaction par Claude Code
              </span>
              <p className="text-xs text-muted-foreground">
                {autoApplyHelp(attente)}
              </p>
            </div>
          </label>

          {submitError && (
            <p role="alert" className="break-words rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {submitError}
            </p>
          )}

          {submitHint && (
            <p id={`${uid}-submit-hint`} role="status" className="text-xs text-muted-foreground">
              {submitHint}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
              Annuler
            </Button>
            <Button type="submit" disabled={!canSubmit} aria-busy={submitting} aria-describedby={submitHint ? `${uid}-submit-hint` : undefined}>
              {submitting && <Loader2 className="animate-spin" aria-hidden />}
              {submitting
                ? "Création en cours…"
                : totalTasksCount > 1
                  ? `Créer ${totalTasksCount} tâches de blog`
                  : "Créer la tâche de blog"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
