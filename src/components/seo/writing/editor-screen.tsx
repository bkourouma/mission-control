"use client";

import { AlertCircle, ArrowLeft, CheckCircle2, FileText, Gauge, Loader2, Save } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Tabs, tabPanelProps, useTabIds } from "@/components/seo/ui/tabs";
import {
  MAX_TITLE_LENGTH,
  WRITING_DOC_STATUS_LABELS,
  type ContentBrief,
  type SaveVersionRequest,
  type WritingDocStatus,
  type WritingDocumentDto,
} from "@/lib/seo/writing/types";
import { cn } from "@/lib/utils";
import type { ComputeAnalysis, ComputeScores, EditorSelection, ScoreInput, WritingApi, WritingScreenContext } from "./api-types";
import { createWritingApi } from "./api-source";
import { ArticleEditor, type ArticleEditorHandle } from "./article-editor";
import { BriefPanel } from "./brief-panel";
import { DemoBanner } from "./demo-banner";
import { wordCount } from "./editor-logic";
import { clampScore } from "./scores-logic";
import {
  AUTOSAVE_DELAY_MS,
  SCORES_DEBOUNCE_MS,
  changedFields,
  highlightSourceOf,
  isBriefReady,
  isDirty,
  loadErrorMessage,
  profileAuthorOf,
  resolveCompute,
  resolveGeneration,
  sameLiveResult,
  saveStatusText,
  saveTone,
  shouldWarnBeforeUnload,
  snapshotOf,
  statusChoices,
  structuredOf,
  wordCountLabel,
  type DocumentSnapshot,
  type StructuredState,
  type LiveResult,
} from "./editor-screen-logic";
import { ExportMenu } from "./export-menu";
import { MarkdownDialog } from "./markdown-dialog";
import { LIBELLES_MARKDOWN } from "./markdown-editor-logic";
import { isCostChangedError } from "./generation-logic";
import { GenerationPanel } from "./generation-panel";
import { InternalLinksPanel } from "./internal-links-panel";
import { computeLiveAnalysis } from "./live-scores";
import type { OriginalityHighlightSource } from "./originality/highlight-logic";
import { OriginalityPanel } from "./originality/originality-panel";
import { applyRewriteChange, type RewriteApplyChange } from "./originality/rewrite";
import { PublicationPanel } from "./publication-panel";
import { publicationFieldsOf, samePublication, type PublicationFields } from "./publication-logic";
import { ScoresPanel } from "./scores-panel";
import { SelectionCommandBar } from "./selection-command-bar";
import { TitlesPanel } from "./titles-panel";
import { VersionsPanel } from "./versions-panel";

type SideTab = "notes" | "brief" | "titles" | "links" | "publication" | "originality" | "versions";

const SIDE_TABS: { value: SideTab; label: string }[] = [
  { value: "notes", label: "Notes" },
  { value: "brief", label: "Brief" },
  { value: "titles", label: "Titres" },
  { value: "links", label: "Liens" },
  { value: "publication", label: "Publication" },
  { value: "originality", label: "Originalité" },
  { value: "versions", label: "Versions" },
];

export interface EditorScreenProps {
  context: WritingScreenContext;
  documentId: string;
  api?: WritingApi;
  /** Calcul des notes seul (sans détail, donc sans surlignage) ; par défaut, le calcul complet des notes en direct. */
  computeScores?: ComputeScores;
  /** Calcul des notes avec détail : prioritaire sur `computeScores`. */
  computeAnalysis?: ComputeAnalysis;
}

type LoadState = { phase: "loading" } | { phase: "error"; id: string; error: unknown } | { phase: "ready"; id: string; document: WritingDocumentDto };

/** Écran d'un document de rédaction : charge le document puis affiche l'espace de travail. */
export function EditorScreen({ context, documentId, api, computeScores, computeAnalysis }: EditorScreenProps) {
  const defaultApi = useMemo(() => createWritingApi(context.siteId), [context.siteId]);
  const activeApi = api ?? defaultApi;
  const [load, setLoad] = useState<LoadState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    activeApi
      .getDocument(documentId)
      .then((document) => {
        if (!cancelled) setLoad({ phase: "ready", id: documentId, document });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ phase: "error", id: documentId, error });
      });
    return () => {
      cancelled = true;
    };
  }, [activeApi, documentId, attempt]);

  const compute = useMemo(() => resolveCompute(computeLiveAnalysis, computeScores, computeAnalysis), [computeScores, computeAnalysis]);

  // Un résultat qui date d'un autre document ne s'affiche pas : squelette jusqu'à l'arrivée du bon.
  if (load.phase === "loading" || load.id !== documentId) return <EditorSkeleton />;
  if (load.phase === "error") {
    return (
      <ErrorState
        title="Impossible d'ouvrir ce document"
        description={loadErrorMessage(load.error)}
        onRetry={() => {
          setLoad({ phase: "loading" });
          setAttempt((n) => n + 1);
        }}
        action={
          <Link href={`/seo/${encodeURIComponent(context.siteId)}/redaction`} className={buttonVariants({ variant: "outline" })}>
            <ArrowLeft aria-hidden />
            Retour aux documents
          </Link>
        }
      />
    );
  }
  return (
    <EditorWorkspace
      key={load.document.id}
      context={context}
      api={activeApi}
      compute={compute}
      initial={load.document}
    />
  );
}

/** Squelette affiché pendant le chargement du document. */
export function EditorSkeleton() {
  return (
    <div role="status" aria-busy="true" className="min-w-0 space-y-4">
      <span className="sr-only">Chargement du document…</span>
      <Skeleton className="h-9 w-full max-w-xl" />
      <Skeleton className="h-5 w-64 max-w-full" />
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Skeleton className="h-[28rem] w-full" />
        <Skeleton className="h-64 w-full max-xl:hidden" />
      </div>
    </div>
  );
}

const TONE_CLASSES = {
  saving: "text-muted-foreground",
  failed: "text-destructive",
  dirty: "text-warning",
  saved: "text-ok",
  idle: "text-muted-foreground",
} as const;

function EditorWorkspace({
  context,
  api,
  compute,
  initial,
}: {
  context: WritingScreenContext;
  api: WritingApi;
  compute: (input: ScoreInput) => LiveResult;
  initial: WritingDocumentDto;
}) {
  const documentId = initial.id;
  const editorRef = useRef<ArticleEditorHandle>(null);
  const tabBase = useTabIds();

  // Ce que l'écran peut modifier, et la dernière version connue du serveur.
  const [title, setTitle] = useState(initial.title);
  const [content, setContent] = useState(initial.content);
  const [status, setStatus] = useState<WritingDocStatus>(initial.status);
  const [brief, setBrief] = useState<ContentBrief>(initial.brief);
  const [publication, setPublication] = useState<PublicationFields>(() => publicationFieldsOf(initial));
  // Données structurées (JSON-LD) et constats : recalculés par le serveur à chaque enregistrement.
  const [structured, setStructured] = useState<StructuredState>(() => structuredOf(initial));
  const [saved, setSavedState] = useState<DocumentSnapshot>(() => snapshotOf(initial));
  const savedRef = useRef(saved);
  const setSaved = useCallback((snapshot: DocumentSnapshot) => {
    savedRef.current = snapshot;
    setSavedState(snapshot);
  }, []);

  const current = useMemo<DocumentSnapshot>(() => ({ title, content, status, brief, publication }), [title, content, status, brief, publication]);
  const currentRef = useRef(current);
  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const inflight = useRef<Promise<void> | null>(null);

  const [generating, setGenerating] = useState(false);
  const contentBeforeGeneration = useRef(initial.content);
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const [versionsKey, setVersionsKey] = useState(0);
  const [markdownOpen, setMarkdownOpen] = useState(false);
  const [tab, setTab] = useState<SideTab>("notes");
  // Sous la largeur « xl », on voit le texte OU les notes et outils. Les deux restent montés : aucun travail en cours n'est perdu.
  const [view, setView] = useState<"text" | "help">("text");
  const topRef = useRef<HTMLDivElement>(null);
  const [showTopics, setShowTopics] = useState(true);
  const [originalityRuns, setOriginalityRuns] = useState(0);
  const [originalityHighlights, setOriginalityHighlights] = useState<OriginalityHighlightSource | null>(null);
  const [validated, setValidated] = useState(() => isBriefReady(initial.brief));
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<unknown>(undefined);

  // Adresses des pages connues du dernier audit, une fois le panneau « Liens » analysé : le contrôle SEO s'appuie alors dessus.
  const [knownUrls, setKnownUrls] = useState<readonly string[] | undefined>(undefined);
  const [knownUrlsTruncated, setKnownUrlsTruncated] = useState(false);
  const [profileAuthor, setProfileAuthor] = useState<{ name: string; bio: string } | null>(null);
  const [live, setLive] = useState<LiveResult | null>(null);
  const scores = live?.scores ?? null;
  // Texte pour lequel les notes affichées ont été calculées : différent du texte actuel = recalcul en attente.
  const [scoredFor, setScoredFor] = useState<{ content: string; title: string; brief: ContentBrief; knownUrls: readonly string[] | undefined; knownUrlsTruncated: boolean } | null>(null);
  const computeRef = useRef(compute);
  useEffect(() => {
    computeRef.current = compute;
  }, [compute]);

  const scoresPending = !scoredFor || scoredFor.content !== content || scoredFor.title !== title || scoredFor.brief !== brief || scoredFor.knownUrls !== knownUrls || scoredFor.knownUrlsTruncated !== knownUrlsTruncated;
  const dirty = isDirty(saved, current);

  /* ---- Enregistrement ---------------------------------------------------- */

  /**
   * Envoie ce qui a changé, puis crée une version si demandé. `override` sert quand l'état React n'est pas encore à jour
   * (fin d'une génération). Les enregistrements se suivent : un seul à la fois.
   */
  const persist = useCallback(
    async (override?: Partial<DocumentSnapshot>, version?: Pick<SaveVersionRequest, "kind" | "label">): Promise<boolean> => {
      if (inflight.current) await inflight.current.catch(() => undefined);
      const snapshot: DocumentSnapshot = { ...currentRef.current, ...override };
      const changes = changedFields(savedRef.current, snapshot);
      if (!changes && !version) return true;
      setSaving(true);
      const job = (async () => {
        if (changes) {
          const updated = await api.updateDocument(documentId, changes);
          setSaved({ ...snapshot, status: changes.status ?? savedRef.current.status });
          // Le serveur recalcule les données structurées quand le contenu, le titre ou la publication changent.
          setStructured(structuredOf(updated));
        }
        if (version) {
          const request: SaveVersionRequest = { kind: version.kind, content: snapshot.content };
          if (version.label) request.label = version.label;
          if (version.kind === "MANUAL_SAVE") request.title = snapshot.title;
          await api.saveVersion(documentId, request);
          setVersionsKey((key) => key + 1);
        }
      })();
      inflight.current = job;
      try {
        await job;
        setSaveFailed(false);
        setSavedAt(Date.now());
        return true;
      } catch {
        setSaveFailed(true);
        return false;
      } finally {
        if (inflight.current === job) inflight.current = null;
        setSaving(false);
      }
    },
    [api, documentId, setSaved],
  );

  // Enregistrement automatique : 30 s après la dernière modification, sans créer de version.
  useEffect(() => {
    if (!dirty || saving || generating) return;
    const timer = window.setTimeout(() => {
      void persist();
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [dirty, saving, generating, title, content, status, brief, publication, persist]);

  // Réécriture anti-reprise acceptée : une version est créée dès que le contenu modifié est dans l'état de l'écran.
  const pendingRewriteVersion = useRef(false);
  function onApplyRewrite(change: RewriteApplyChange): boolean {
    const editor = editorRef.current;
    if (!editor || !applyRewriteChange(editor, change)) return false;
    pendingRewriteVersion.current = true;
    return true;
  }
  useEffect(() => {
    if (!pendingRewriteVersion.current || generating) return;
    pendingRewriteVersion.current = false;
    void persist({ content }, { kind: "AI_COMMAND", label: "Réécriture anti-reprise" });
  }, [content, generating, persist]);

  const warnBeforeUnload = shouldWarnBeforeUnload({ dirty, saving });
  useEffect(() => {
    if (!warnBeforeUnload) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [warnBeforeUnload]);

  /* ---- Notes en direct --------------------------------------------------- */

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const next = computeRef.current({ html: content, title, keyword: initial.keyword, brief, siteDomain: context.siteDomain, knownInternalUrls: knownUrls, knownInternalUrlsTruncated: knownUrlsTruncated });
        setLive((previous) => sameLiveResult(previous, next));
      } catch {
        // Un calcul qui échoue ne doit pas bloquer l'écriture : les dernières notes restent affichées.
      }
      setScoredFor({ content, title, brief, knownUrls, knownUrlsTruncated });
    }, SCORES_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [content, title, brief, initial.keyword, context.siteDomain, knownUrls, knownUrlsTruncated]);

  // Auteur par défaut de la fiche du site : une indication, jamais bloquante (échec = aucune indication).
  useEffect(() => {
    let cancelled = false;
    api
      .getProfile()
      .then((profile) => {
        if (!cancelled) setProfileAuthor(profileAuthorOf(profile));
      })
      .catch(() => {
        if (!cancelled) setProfileAuthor(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Recalculé seulement quand l'analyse change (le moteur renvoie le même objet pour un contenu inchangé).
  const liveDetails = live?.details ?? null;
  const highlights = useMemo(() => highlightSourceOf(liveDetails), [liveDetails]);

  /* ---- Actions ----------------------------------------------------------- */

  function onSaveClick() {
    void persist(undefined, { kind: "MANUAL_SAVE" });
  }

  function onBriefChange(next: ContentBrief) {
    setBrief(next);
    setValidated(false);
  }

  /**
   * Construction du brief après confirmation du devis (`maxCostUsd` : total confirmé, vérifié par le serveur). Un 409
   * `cost_changed` est relevé pour le panneau, qui réaffiche le devis à jour ; toute autre erreur s'affiche sous le bouton.
   */
  async function onBuildBrief(confirmed?: { maxCostUsd: number }) {
    setBuilding(true);
    setBuildError(undefined);
    try {
      const built = await api.buildBrief(documentId, confirmed ? { maxCostUsd: confirmed.maxCostUsd } : undefined);
      // Le brief construit est déjà enregistré dans le document par le serveur.
      setBrief(built);
      setSaved({ ...savedRef.current, brief: built });
      setValidated(false);
    } catch (error) {
      if (isCostChangedError(error)) throw error;
      setBuildError(error);
    } finally {
      setBuilding(false);
    }
  }

  function onValidateBrief() {
    setValidated(true);
    void persist();
  }

  function onGenerationStart() {
    contentBeforeGeneration.current = currentRef.current.content;
    setGenerating(true);
  }

  /**
   * Après une génération, le serveur a déjà enregistré le texte dans le document et créé la version « génération »
   * (texte complet, ou partiel si le flux a été arrêté ou interrompu) : l'écran ne renvoie rien, il relit le document.
   * Si la relecture échoue, le texte affiché est conservé et l'enregistrement automatique s'en charge.
   */
  async function settleGeneration(shownContent: string) {
    let fresh: WritingDocumentDto | null = null;
    try {
      fresh = await api.getDocument(documentId);
    } catch {
      fresh = null;
    }
    setVersionsKey((key) => key + 1);
    if (!fresh) return;
    // Si l'utilisateur a déjà retouché le texte, on ne l'écrase pas : seul l'état du serveur sert de référence.
    if (currentRef.current.content === shownContent && fresh.content !== shownContent) {
      editorRef.current?.setContent(fresh.content);
      setContent(fresh.content);
    }
    setStatus(fresh.status);
    // Les champs de publication de l'écran ne sont remplacés que s'ils n'ont pas été retouchés depuis le dernier enregistrement.
    if (samePublication(savedRef.current.publication, currentRef.current.publication)) setPublication(publicationFieldsOf(fresh));
    setStructured(structuredOf(fresh));
    setSaved(snapshotOf(fresh));
  }

  function onGenerationFinish(html: string) {
    setGenerating(false);
    // Rien produit (erreur ou arrêt avant le premier mot) : le texte d'avant revient.
    const shown = resolveGeneration(html, contentBeforeGeneration.current);
    editorRef.current?.setContent(shown);
    setContent(shown);
    void settleGeneration(shown);
  }

  function onRestored(restored: WritingDocumentDto) {
    editorRef.current?.setContent(restored.content);
    setTitle(restored.title);
    setContent(restored.content);
    setSaved({ ...savedRef.current, title: restored.title, content: restored.content });
    setStructured(structuredOf(restored));
    setVersionsKey((key) => key + 1);
  }

  function onAccept(text: string, how: "replace" | "insert_after", html?: string) {
    const options = html ? { html } : undefined;
    if (how === "replace") editorRef.current?.replaceSelection(text, options);
    else editorRef.current?.insertAfterSelection(text, options);
  }

  function onUsePublicationText(field: "seoTitle" | "metaDescription", text: string) {
    setPublication((previous) => ({ ...previous, [field]: text }));
    setTab("publication");
  }

  /** Montre un passage dans le texte : sur petit écran, revient d'abord au texte puis refait le défilement une fois visible. */
  function revealInText(show: () => boolean): boolean {
    const found = show();
    if (found && view === "help") {
      setView("text");
      requestAnimationFrame(() => requestAnimationFrame(() => void show()));
    }
    return found;
  }

  function onShowPassage(passage: { blockIndex: number; text: string }) {
    revealInText(() => editorRef.current?.showPassage(passage) ?? false);
  }

  function toggleView() {
    setView((previous) => (previous === "text" ? "help" : "text"));
    topRef.current?.scrollIntoView({ block: "start" });
  }

  const tone = saveTone({ dirty, saving, failed: saveFailed, savedAt });
  const statusText = saveStatusText({ dirty, saving, failed: saveFailed, savedAt });
  const words = useMemo(() => wordCount(content), [content]);

  return (
    <div className="min-w-0 space-y-4">
      <h1 className="sr-only">Document de rédaction</h1>
      <div className="flex min-w-0 items-center">
        <Link
          href={`/seo/${encodeURIComponent(context.siteId)}/redaction`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Tous les documents
        </Link>
      </div>

      {api.demo && <DemoBanner what="Le document, les notes et les propositions de l'IA sont simulés : rien n'est enregistré sur le serveur." />}

      <header className="min-w-0 space-y-3">
        <div className="space-y-1">
          <label htmlFor={`${tabBase}-title`} className="sr-only">
            Titre du document
          </label>
          <Input
            id={`${tabBase}-title`}
            value={title}
            maxLength={MAX_TITLE_LENGTH}
            placeholder="Document sans titre"
            autoComplete="off"
            onChange={(e) => setTitle(e.target.value)}
            className="h-11 text-lg font-semibold md:text-xl"
          />
        </div>
        <div className="relative flex min-w-0 items-center gap-x-3">
          <p className="min-w-0 text-sm">
            <span className="text-muted-foreground">Mot-clé visé : </span>
            <span className="font-medium break-words">{initial.keyword || "—"}</span>
            <span className="ml-1 inline-flex align-middle">
              <InfoTip label="Mot-clé visé" text="L'expression que les internautes tapent dans Google et pour laquelle cet article doit se classer. Les notes SEO sont calculées par rapport à elle." />
            </span>
          </p>
          <p className="shrink-0 text-sm tabular-nums text-muted-foreground">{wordCountLabel(words)}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <div className="w-40 max-w-full space-y-1">
            <label htmlFor={`${tabBase}-status`} className="block text-xs text-muted-foreground">
              Statut
            </label>
            <NativeSelect id={`${tabBase}-status`} value={status} onChange={(e) => setStatus(e.target.value as WritingDocStatus)} disabled={generating}>
              {statusChoices(status).map((value) => (
                <option key={value} value={value} disabled={value === "GENERATING"}>
                  {WRITING_DOC_STATUS_LABELS[value]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <p role="status" aria-live="polite" className={cn("flex min-h-10 min-w-0 items-center gap-1.5 text-sm font-medium sm:ml-auto", TONE_CLASSES[tone])}>
            {tone === "saving" ? (
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
            ) : tone === "failed" ? (
              <AlertCircle className="size-4 shrink-0" aria-hidden />
            ) : tone === "saved" ? (
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            ) : null}
            {statusText}
          </p>
          {/* Sur téléphone, les boutons passent sous le statut. */}
          <span className="basis-full sm:hidden" aria-hidden />
          <Button type="button" variant={dirty || saveFailed ? "default" : "outline"} onClick={onSaveClick} disabled={saving || generating}>
            <Save aria-hidden />
            Enregistrer
          </Button>
          <ExportMenu
            api={api}
            originalityApi={api}
            originalityRefreshKey={`${originalityRuns}-${savedAt ?? 0}`}
            documentId={documentId}
            siteId={context.siteId}
            unsaved={dirty}
            disabled={dirty || saving || generating}
            extraAction={
              <Button type="button" variant="outline" className="justify-start" onClick={() => setMarkdownOpen(true)} disabled={dirty || saving || generating} title={dirty ? LIBELLES_MARKDOWN.ouvrirBloque : undefined}>
                <FileText aria-hidden />
                {LIBELLES_MARKDOWN.ouvrir}
              </Button>
            }
          />
        </div>
        <MarkdownDialog siteId={context.siteId} documentId={documentId} open={markdownOpen} onOpenChange={setMarkdownOpen} onSaved={onRestored} />
        {saveFailed && <p role="alert" className="text-xs text-destructive">Vos modifications sont conservées à l&apos;écran. Vérifiez votre connexion puis cliquez sur « Enregistrer » pour réessayer.</p>}
        {dirty && <p className="text-xs text-muted-foreground">L&apos;export reprend la dernière version enregistrée : enregistrez d&apos;abord vos modifications.</p>}
      </header>

      <div ref={topRef} className="grid min-w-0 scroll-mt-16 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className={cn("min-w-0 space-y-3", view === "help" && "max-xl:hidden")}>
          <GenerationPanel
            api={api}
            documentId={documentId}
            siteId={context.siteId}
            hasContent={wordCount(content) > 0}
            briefReady={validated}
            targetWords={brief.wordCount?.target}
            onStart={onGenerationStart}
            onProgress={(html) => editorRef.current?.setContent(html)}
            onFinish={onGenerationFinish}
          />
          <SelectionCommandBar
            api={api}
            documentId={documentId}
            siteId={context.siteId}
            selection={generating ? null : selection}
            onAccept={onAccept}
          />
          {/* L'éditeur affiche lui-même sa barre d'outils de mise en forme. */}
          <ArticleEditor
            ref={editorRef}
            content={initial.content}
            onChange={setContent}
            onSelectionChange={setSelection}
            highlights={highlights}
            showHighlights={showTopics}
            originalityHighlights={originalityHighlights}
            editable={!generating}
          />
        </div>

        <aside aria-label="Panneaux d'aide à la rédaction" className={cn("min-w-0 space-y-3 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:self-start xl:overflow-y-auto xl:pr-1", view === "text" && "max-xl:hidden")}>
          {/* Sur ordinateur, les sept onglets passent à la ligne au lieu de défiler. */}
          <Tabs
            base={tabBase}
            label="Panneaux d'aide à la rédaction"
            items={SIDE_TABS}
            value={tab}
            onChange={setTab}
            className="md:[&_[data-slot=scroll-row-content]]:w-full md:[&_[role=tablist]]:min-w-0 md:[&_[role=tablist]]:flex-wrap"
          />
          <div {...tabPanelProps(tabBase, "notes")} hidden={tab !== "notes"} className="min-w-0">
            <ScoresPanel
              scores={scores}
              stats={liveDetails?.stats}
              brief={brief}
              showTopics={showTopics}
              onShowTopicsChange={setShowTopics}
              onFocusText={(text) => void revealInText(() => editorRef.current?.focusText(text) ?? false)}
              pending={scoresPending}
            />
          </div>
          <div {...tabPanelProps(tabBase, "brief")} hidden={tab !== "brief"} className="min-w-0">
            <BriefPanel
              brief={brief}
              onChange={onBriefChange}
              onBuild={onBuildBrief}
              building={building}
              buildError={buildError}
              validated={validated}
              onValidate={onValidateBrief}
              siteId={context.siteId}
              api={api}
              documentId={documentId}
            />
          </div>
          <div {...tabPanelProps(tabBase, "titles")} hidden={tab !== "titles"} className="min-w-0">
            <TitlesPanel
              api={api}
              documentId={documentId}
              siteId={context.siteId}
              keyword={initial.keyword}
              title={title}
              content={content}
              onApplyTitle={setTitle}
              onUseTitle={(text) => onUsePublicationText("seoTitle", text)}
              onUseDescription={(text) => onUsePublicationText("metaDescription", text)}
            />
          </div>
          <div {...tabPanelProps(tabBase, "links")} hidden={tab !== "links"} className="min-w-0">
            <InternalLinksPanel
              api={api}
              documentId={documentId}
              siteId={context.siteId}
              title={title}
              getHtml={() => editorRef.current?.getHTML() ?? content}
              onApplyHtml={(html) => void editorRef.current?.applyHtml(html)}
              onShowPassage={onShowPassage}
              onKnownUrlsChange={setKnownUrls}
              onKnownUrlsTruncatedChange={setKnownUrlsTruncated}
              disabled={generating}
            />
          </div>
          <div {...tabPanelProps(tabBase, "publication")} hidden={tab !== "publication"} className="min-w-0">
            <PublicationPanel
              fields={publication}
              onChange={setPublication}
              documentTitle={title}
              html={content}
              structuredData={structured.data}
              structuredDataFindings={structured.findings}
              profileAuthor={profileAuthor}
              onShowPassage={onShowPassage}
              disabled={generating}
            />
          </div>
          <div {...tabPanelProps(tabBase, "originality")} hidden={tab !== "originality"} className="min-w-0">
            <OriginalityPanel
              api={api}
              documentId={documentId}
              siteId={context.siteId}
              content={content}
              dirty={dirty}
              disabled={saving || generating}
              active={tab === "originality"}
              onHighlightsChange={setOriginalityHighlights}
              onRunComplete={() => setOriginalityRuns((n) => n + 1)}
              onApplyRewrite={onApplyRewrite}
              onSelectRange={(range) => revealInText(() => editorRef.current?.selectOriginalityRange(range) ?? false)}
            />
          </div>
          <div {...tabPanelProps(tabBase, "versions")} hidden={tab !== "versions"} className="min-w-0">
            <VersionsPanel api={api} documentId={documentId} refreshKey={versionsKey} onRestored={onRestored} />
          </div>
        </aside>
      </div>

      {/* Barre basse opaque, collée au-dessus de la navigation mobile : elle garde sa place dans la page et ne flotte pas sur le texte. */}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t border-border bg-background py-2 md:bottom-0 md:pb-[max(0.5rem,env(safe-area-inset-bottom))] xl:hidden">
        <Button type="button" variant="secondary" onClick={toggleView} className="w-full border-border-strong">
          {view === "text" ? <Gauge aria-hidden /> : <FileText aria-hidden />}
          {view === "help" ? "Revenir au texte" : scores ? `Notes et outils · ${clampScore(scores.content.score)}/100` : "Notes et outils"}
        </Button>
      </div>
    </div>
  );
}
