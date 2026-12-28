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
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  buildOriginalityIssues,
  CATEGORY_COLORS,
  type TriageStatus,
} from "@/lib/seo/page-originality/triage";
import type { PageOriginalityItem } from "@/lib/seo/page-originality/types";
import { cn } from "@/lib/utils";
import { duplicateHref } from "./logic";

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
      <div className="space-y-1">
        <h2 id={`${uid}-title`} className="text-base font-semibold">
          Que corriger en premier
        </h2>
        <p className="text-sm text-muted-foreground">
          Les pages à problème, les plus urgentes d&apos;abord. Les faux problèmes (adresse en double, page introuvable, menus répétés) sont écartés automatiquement.
        </p>
      </div>

      <ScrollRow contentClassName="gap-2 items-center lg:w-0 lg:flex-wrap">
        {(
          [
            { value: "all", label: "Tous", count: counts.all, Icon: null },
            { value: "pending", label: "À traiter", count: counts.pending, Icon: AlertTriangle },
            { value: "dismissed", label: "Écartés automatiquement", count: counts.dismissed, Icon: Bot },
            { value: "fixed", label: "Résolus", count: counts.fixed, Icon: CheckCircle2 },
          ] as const
        ).map((t) => (
          <Button key={t.value} type="button" size="sm" variant={tab === t.value ? "secondary" : "outline"} aria-pressed={tab === t.value} onClick={() => setTab(t.value)} className="shrink-0">
            {t.Icon && <t.Icon aria-hidden />}
            {t.label} ({t.count})
          </Button>
        ))}
      </ScrollRow>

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
            // Le lien fourni par le diagnostic ne contient pas le site : on le reconstruit vers le document de l'éditeur.
            const editorHref = issue.fixActionHref && issue.primaryDuplicate ? duplicateHref(siteId, issue.primaryDuplicate)?.href : undefined;

            return (
              <article
                key={issue.id}
                className={cn(
                  "relative space-y-3 rounded-lg border p-3.5 transition-colors",
                  issue.status === "FIXED"
                    ? "border-success/30 bg-success/5"
                    : issue.status === "DISMISSED"
                      ? "border-border bg-muted/30"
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
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-warning">
                          <AlertTriangle className="size-3" /> Action requise
                        </span>
                      )}
                      {issue.status === "DISMISSED" && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                          <Bot className="size-3" /> Écarté automatiquement (non bloquant)
                        </span>
                      )}
                      {issue.status === "FIXED" && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                          <CheckCircle2 className="size-3" /> Résolu
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {issue.title && <h3 className="text-sm font-semibold">{issue.title}</h3>}
                      <a
                        href={issue.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-w-0 items-center gap-1 break-all text-xs text-primary hover:underline pointer-coarse:min-h-11"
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
                      <strong className="font-medium text-foreground">Ce qui se passe :</strong> {issue.aiDiagnosis}
                    </p>
                  </div>
                </div>

                {/* Solution proposée (repliable ou direct) */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleExpand(issue.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 pointer-coarse:min-h-11"
                    >
                      {isExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                      {isExpanded ? "Masquer la solution" : "Voir le correctif proposé"}
                    </button>

                    {/* Actions de statut */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {editorHref && (
                        <Link href={editorHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
                          <FileEdit aria-hidden />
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
                            className="text-muted-foreground"
                          >
                            <XCircle aria-hidden /> Écarter
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => updateStatus(issue.id, "FIXED")}
                            className="text-success"
                          >
                            <CheckCircle2 aria-hidden /> Marquer résolu
                          </Button>
                        </>
                      )}

                      {issue.status !== "PENDING" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => updateStatus(issue.id, "PENDING")}
                          className="text-muted-foreground"
                        >
                          <RotateCcw aria-hidden /> Rétablir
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
                        <details>
                          <summary className="flex min-h-11 cursor-pointer items-center rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            Détails techniques (à transmettre à la personne qui gère le site)
                          </summary>
                          <pre className="overflow-x-auto rounded border border-border bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground">
                            <code>{issue.fixSnippet}</code>
                          </pre>
                          <Button type="button" size="sm" variant="secondary" onClick={() => copyCode(issue.id, issue.fixSnippet!)} className="mt-2">
                            <Copy aria-hidden />
                            {copiedId === issue.id ? "Copié !" : "Copier"}
                          </Button>
                        </details>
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
