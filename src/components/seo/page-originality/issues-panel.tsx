"use client";

import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileEdit,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  buildOriginalityIssues,
  CATEGORY_COLORS,
  type TriageStatus,
} from "@/lib/seo/page-originality/triage";
import type { PageOriginalityItem } from "@/lib/seo/page-originality/types";
import { cn } from "@/lib/utils";

interface IssuesPanelProps {
  siteId: string;
  items: readonly PageOriginalityItem[];
}

type TabFilter = "all" | "pending" | "dismissed" | "fixed";

export function OriginalityIssuesPanel({ siteId, items }: IssuesPanelProps) {
  const uid = useId();
  const [tab, setTab] = useState<TabFilter>("all");
  const [expandedFixes, setExpandedFixes] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Stockage local des surcharges utilisateur par site (initialisation paresseuse synchrone)
  const storageKey = `seo_originality_triage_${siteId}`;
  const [overrides, setOverrides] = useState<Record<string, TriageStatus>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const updateStatus = (itemId: string, newStatus: TriageStatus) => {
    setOverrides((prev) => {
      const next = { ...prev, [itemId]: newStatus };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignorer si quota plein
      }
      return next;
    });
  };

  const issues = useMemo(() => {
    return buildOriginalityIssues(items, overrides);
  }, [items, overrides]);

  const counts = useMemo(() => {
    return {
      all: issues.length,
      pending: issues.filter((i) => i.status === "PENDING").length,
      dismissed: issues.filter((i) => i.status === "DISMISSED").length,
      fixed: issues.filter((i) => i.status === "FIXED").length,
    };
  }, [issues]);

  const filteredIssues = useMemo(() => {
    if (tab === "all") return issues;
    if (tab === "pending") return issues.filter((i) => i.status === "PENDING");
    if (tab === "dismissed") return issues.filter((i) => i.status === "DISMISSED");
    return issues.filter((i) => i.status === "FIXED");
  }, [issues, tab]);

  const toggleExpand = (id: string) => {
    setExpandedFixes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const copyCode = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  if (issues.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby={`${uid}-title`} className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4">
      {/* En-tête */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 id={`${uid}-title`} className="text-base font-semibold">
              Alertes & Triage des problèmes d&apos;originalité
            </h2>
            <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">
              <Sparkles className="mr-1 size-3" /> Assisté par l&apos;IA
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            L&apos;IA identifie les causes réelles des notes faibles et écarte automatiquement les faux positifs (URLs miroirs, erreurs sitemap, gabarits) pour prioriser vos actions.
          </p>
        </div>
      </div>

      {/* Onglets de filtrage */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        <Button
          type="button"
          size="sm"
          variant={tab === "all" ? "default" : "outline"}
          onClick={() => setTab("all")}
          className="h-8 text-xs"
        >
          Tous ({counts.all})
        </Button>
        <Button
          type="button"
          size="sm"
          variant={tab === "pending" ? "default" : "outline"}
          onClick={() => setTab("pending")}
          className={cn(
            "h-8 text-xs",
            counts.pending > 0 && tab !== "pending" && "border-amber-500/40 text-amber-500"
          )}
        >
          <AlertTriangle className="mr-1 size-3" /> À traiter ({counts.pending})
        </Button>
        <Button
          type="button"
          size="sm"
          variant={tab === "dismissed" ? "default" : "outline"}
          onClick={() => setTab("dismissed")}
          className="h-8 text-xs text-muted-foreground"
        >
          <Bot className="mr-1 size-3" /> Écartés par l&apos;IA ({counts.dismissed})
        </Button>
        <Button
          type="button"
          size="sm"
          variant={tab === "fixed" ? "default" : "outline"}
          onClick={() => setTab("fixed")}
          className="h-8 text-xs text-muted-foreground"
        >
          <CheckCircle2 className="mr-1 size-3" /> Résolus ({counts.fixed})
        </Button>
      </div>

      {/* Liste des anomalies */}
      <div className="space-y-3">
        {filteredIssues.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Aucun problème dans cette vue.
          </p>
        ) : (
          filteredIssues.map((issue) => {
            const isExpanded = !!expandedFixes[issue.id];
            const catColors = CATEGORY_COLORS[issue.category];

            return (
              <article
                key={issue.id}
                className={cn(
                  "relative space-y-3 rounded-lg border p-3.5 transition-colors",
                  issue.status === "FIXED"
                    ? "border-ok/30 bg-ok/5"
                    : issue.status === "DISMISSED"
                      ? "border-border/60 bg-muted/30 opacity-80"
                      : "border-border bg-background"
                )}
              >
                {/* Ligne supérieure : URL, Note, Catégorie, Statut */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", catColors.border, catColors.bg, catColors.text)}>
                        {issue.categoryLabel}
                      </span>

                      {issue.status === "PENDING" && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-500">
                          <AlertTriangle className="size-3" /> Action requise
                        </span>
                      )}
                      {issue.status === "DISMISSED" && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                          <Bot className="size-3" /> Écarté par l&apos;IA (non bloquant)
                        </span>
                      )}
                      {issue.status === "FIXED" && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-ok">
                          <CheckCircle2 className="size-3" /> Résolu
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {issue.title && <span className="text-sm font-semibold">{issue.title}</span>}
                      <a
                        href={issue.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 break-all text-xs text-primary hover:underline"
                      >
                        {issue.url}
                        <ExternalLink className="size-3 shrink-0" aria-hidden />
                      </a>
                    </div>
                  </div>

                  {/* Note & volume de mots */}
                  <div className="flex items-center gap-2 shrink-0">
                    {issue.score !== null ? (
                      <span className="text-sm font-bold tabular-nums">
                        {Math.round(issue.score)}/100
                      </span>
                    ) : (
                      <span className="rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-xs text-destructive">
                        Erreur lecture
                      </span>
                    )}
                    <span className="text-xs text-muted-foreground">
                      ({issue.wordCount} mots)
                    </span>
                  </div>
                </div>

                {/* Diagnostic IA */}
                <div className="rounded-md border border-border/70 bg-muted/40 p-2.5 text-xs">
                  <div className="flex items-start gap-1.5">
                    <Bot className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    <p className="text-foreground/90 leading-relaxed">
                      <strong className="font-medium text-foreground">Diagnostic IA :</strong> {issue.aiDiagnosis}
                    </p>
                  </div>
                </div>

                {/* Solution proposée (repliable ou direct) */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleExpand(issue.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      {isExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                      {isExpanded ? "Masquer la solution" : "Voir le correctif proposé"}
                    </button>

                    {/* Actions de statut */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {issue.fixActionHref && (
                        <Link
                          href={issue.fixActionHref}
                          className="inline-flex h-7 pointer-coarse:h-10 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20"
                        >
                          <FileEdit className="size-3" />
                          {issue.fixActionLabel ?? "Ouvrir dans l'éditeur"}
                        </Link>
                      )}

                      {issue.status === "PENDING" && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => updateStatus(issue.id, "DISMISSED")}
                            className="h-7 pointer-coarse:h-10 text-xs text-muted-foreground hover:text-foreground"
                          >
                            <XCircle className="mr-1 size-3" /> Écarter
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => updateStatus(issue.id, "FIXED")}
                            className="h-7 pointer-coarse:h-10 text-xs text-ok hover:bg-ok/10"
                          >
                            <CheckCircle2 className="mr-1 size-3" /> Marquer résolu
                          </Button>
                        </>
                      )}

                      {issue.status !== "PENDING" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => updateStatus(issue.id, "PENDING")}
                          className="h-7 pointer-coarse:h-10 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <RotateCcw className="mr-1 size-3" /> Rétablir
                        </Button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="space-y-2 rounded-md border border-border bg-card p-3 text-xs">
                      <p className="font-medium text-foreground">
                        Action recommandée :
                      </p>
                      <p className="text-muted-foreground">{issue.suggestedFix}</p>

                      {issue.fixSnippet && (
                        <div className="relative mt-2">
                          <pre className="overflow-x-auto rounded border border-border bg-muted/80 p-2 font-mono text-[11px] text-foreground">
                            <code>{issue.fixSnippet}</code>
                          </pre>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => copyCode(issue.id, issue.fixSnippet!)}
                            className="absolute right-1 top-1 h-6 pointer-coarse:h-9 px-1.5 text-[10px]"
                          >
                            <Copy className="mr-1 size-2.5" />
                            {copiedId === issue.id ? "Copié !" : "Copier"}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
