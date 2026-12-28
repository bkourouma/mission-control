"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { useShownRef } from "@/components/seo/actions/action-lock";
import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { Check, FileCode2, FileText, Plus, Sparkles, Tag, X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";
import { cn } from "@/lib/utils";
import { createBlogTasks, fetchBlogSites } from "./api";
import { apiErrorText } from "./logic";
import type { BlogSiteOptionDto, CreateBlogTasksResponseDto } from "./types";
import { creerVerrou } from "./verrou";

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

/** Résumé avant l'envoi : combien de tâches, et ce qu'elles deviennent. */
export function submitSummary(count: number, autoApply: boolean): string {
  const tasks = count > 1 ? `${count} tâches de blog` : "1 tâche de blog";
  if (autoApply) {
    return `${tasks} : approbation et lancement de la rédaction par Claude Code, avec ouverture d'une proposition de modification (PR), sous réserve des plafonds.`;
  }
  return `${tasks} : ajout dans « À décider ».`;
}

export interface CreateBlogTaskDialogProps {
  open: boolean;
  attente?: AttenteDto | null;
  defaultSiteId?: string;
  onClose: () => void;
  onCreated: (result: CreateBlogTasksResponseDto) => void;
}

export function CreateBlogTaskDialog({
  open,
  defaultSiteId,
  attente,
  onClose,
  onCreated,
}: CreateBlogTaskDialogProps) {
  const uid = useId();
  const [verrou] = useState(creerVerrou);
  const affiche = useShownRef(open);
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !verrou.prendre()) return;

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
      const message = apiErrorText(err, "appliquer");
      if (affiche.current) setSubmitError(message);
      else toast.error(`Article de blog : ${message}`);
    } finally {
      verrou.liberer();
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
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
                <Button type="button" variant="link" size="sm" disabled={submitting} onClick={toggleAllSites}>
                  {selectedSiteIds.length === sites.length ? "Tout désélectionner" : "Tout sélectionner"}
                </Button>
              )}
            </div>

            {loadingSites ? (
              <div role="status" aria-busy="true" aria-label="Chargement des sites disposant d'un blog" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-20 w-full" />
              </div>
            ) : loadError ? (
              <Alert variant="error">{loadError}</Alert>
            ) : sites.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                Aucun site actif n&apos;est encore préparé pour recevoir des articles de blog. À régler par la personne qui installe
                l&apos;application.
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
                      <Checkbox checked={checked} disabled={submitting} onCheckedChange={() => toggleSite(site.id)} className="mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate font-medium">{site.name}</span>
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{site.domain}</p>
                        <span className="inline-flex max-w-full items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground" title={formatBlogBadge(site)}>
                          {isMdx ? (
                            <FileText className="size-3 shrink-0" aria-hidden />
                          ) : (
                            <FileCode2 className="size-3 shrink-0" aria-hidden />
                          )}
                          <span className="truncate">{isMdx ? "Article en fichier séparé" : "Article dans le code du site"}</span>
                        </span>
                        {checked && (
                          <span className="block text-xs break-all text-muted-foreground">Format : {formatBlogBadge(site)}</span>
                        )}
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
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={submitting}
                      onClick={() => handleSuggestionClick(kw)}
                      aria-label={`Retirer le mot-clé ${kw}`}
                    >
                      <X aria-hidden />
                    </Button>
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
                        <Button
                          key={kw.toLowerCase()}
                          type="button"
                          size="sm"
                          variant={active ? "default" : "outline"}
                          aria-pressed={active}
                          disabled={submitting}
                          onClick={() => handleSuggestionClick(kw)}
                          className="h-auto min-h-7 max-w-full rounded-full text-left whitespace-normal pointer-coarse:h-auto"
                        >
                          {active ? <Check aria-hidden /> : <Plus aria-hidden />}
                          <span className="min-w-0 break-words">{kw}</span>
                        </Button>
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
                        <Button
                          key={kw.toLowerCase()}
                          type="button"
                          size="sm"
                          variant={active ? "default" : "outline"}
                          aria-pressed={active}
                          disabled={submitting}
                          onClick={() => handleSuggestionClick(kw)}
                          className="h-auto min-h-7 max-w-full rounded-full text-left whitespace-normal pointer-coarse:h-auto"
                        >
                          {active ? <Check aria-hidden /> : <Plus aria-hidden />}
                          <span className="min-w-0 break-words">{kw}</span>
                        </Button>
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
            <Checkbox id={`${uid}-auto-apply`} checked={autoApply} disabled={submitting} onCheckedChange={(v) => setAutoApply(v === true)} className="mt-0.5" />
            <div className="space-y-0.5">
              <span className="font-medium">
                Approuver et lancer la rédaction par Claude Code
              </span>
              <p className="text-xs text-muted-foreground">
                {autoApplyHelp(attente)}
              </p>
            </div>
          </label>

          {totalTasksCount > 0 && !tooManyKeywords && (
            <p role="status" className="rounded-lg bg-surface-sunken p-3 text-sm font-medium break-words">
              {submitSummary(totalTasksCount, autoApply)}
            </p>
          )}

          {submitError && <Alert variant="error">{submitError}</Alert>}

          <SendingNote active={submitting} />

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {exitLabel(submitting)}
            </Button>
            <Button type="submit" disabled={!canSubmit} loading={submitting}>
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
