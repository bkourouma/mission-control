"use client";

import { FileUp, Loader2, Plus } from "lucide-react";
import { useId, useRef, useState } from "react";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  IMPORT_SKIP_LABELS,
  MAX_KEYWORDS_PER_SITE,
  MAX_QUERY_LENGTH,
  normalizePage,
  normalizeQuery,
  normalizeTags,
  parseKeywordFile,
  type ImportReport,
} from "@/lib/seo/rank-keywords-import";
import { addKeyword, importKeywords } from "./keywords-api";
import { trackedCountLabel } from "./logic";
import { useKeywordRunner } from "./use-keyword-runner";

const MAX_FILE_BYTES = 1_000_000;
const PREVIEW_ROWS = 10;
const SKIPPED_SHOWN = 20;

/** Formulaire d'ajout d'un mot-clé (champ, étiquettes, page cible facultative). */
function AddForm({ siteId, tracked, knownQueries }: { siteId: string; tracked: number; knownQueries: string[] }) {
  const queryId = useId();
  const tagsId = useId();
  const pageId = useId();
  const { busy, run } = useKeywordRunner();
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState("");
  const [page, setPage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const full = tracked >= MAX_KEYWORDS_PER_SITE;

  async function submit() {
    const q = normalizeQuery(query);
    const p = normalizePage(page);
    if (q === "") return setError("Saisissez un mot-clé.");
    if (q.length > MAX_QUERY_LENGTH) return setError(`Un mot-clé compte ${MAX_QUERY_LENGTH} caractères au plus.`);
    if (p === "invalid") return setError("La page cible doit être une adresse complète (https://…) ou un chemin commençant par « / ».");
    if (knownQueries.includes(q)) return setError("Ce mot-clé est déjà suivi.");
    if (full) return setError(`Le plafond de ${MAX_KEYWORDS_PER_SITE} mots-clés est atteint.`);
    setError(null);
    const ok = await run("add", () => addKeyword(siteId, { query: q, tags: normalizeTags(tags), page: p }), `« ${q} » est ajouté au suivi`);
    if (ok) {
      setQuery("");
      setTags("");
      setPage("");
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 className="text-sm font-medium">Ajouter un mot-clé</h3>
      <div className="space-y-1">
        <label htmlFor={queryId} className="text-xs text-muted-foreground">
          Mot-clé
        </label>
        <Input id={queryId} value={query} onChange={(e) => setQuery(e.target.value)} maxLength={MAX_QUERY_LENGTH + 20} disabled={full} className="pointer-coarse:h-10" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={tagsId} className="text-xs text-muted-foreground">
            Étiquettes (séparées par des virgules, facultatif)
          </label>
          <Input id={tagsId} value={tags} onChange={(e) => setTags(e.target.value)} disabled={full} className="pointer-coarse:h-10" />
        </div>
        <div className="space-y-1">
          <label htmlFor={pageId} className="text-xs text-muted-foreground">
            Page cible (facultatif)
          </label>
          <Input id={pageId} value={page} onChange={(e) => setPage(e.target.value)} placeholder="/ma-page ou https://…" disabled={full} className="pointer-coarse:h-10" />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-urgent">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy !== null || full}>
        {busy === "add" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Ajouter et suivre
      </Button>
    </form>
  );
}

/** Import d'un fichier CSV ou TXT : lecture dans le navigateur, rapport et aperçu AVANT l'envoi. */
function ImportForm({ siteId, tracked, knownQueries }: { siteId: string; tracked: number; knownQueries: string[] }) {
  const fileId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { busy, run } = useKeywordRunner();
  const [report, setReport] = useState<ImportReport | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setReport(null);
    setFileName(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function onFile(file: File | undefined) {
    setReport(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError("Ce fichier est trop volumineux (1 Mo au plus). Découpez-le en plusieurs fichiers.");
      return;
    }
    try {
      const text = await file.text();
      setFileName(file.name);
      setReport(parseKeywordFile(text, { fileName: file.name, existingQueries: knownQueries, trackedCount: tracked }));
    } catch {
      setError("Ce fichier n'a pas pu être lu.");
    }
  }

  async function send() {
    if (!report || report.valid.length === 0) return;
    const rows = report.valid;
    const ok = await run("import", () => importKeywords(siteId, rows), `${rows.length} mot${rows.length > 1 ? "s-clés ajoutés" : "-clé ajouté"} au suivi`);
    if (ok) reset();
  }

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-1.5 text-sm font-medium">
        Importer un fichier
        <InfoTip
          label="Format du fichier"
          text="CSV (séparateur ; , ou tabulation) ou TXT. Colonnes : mot-clé, étiquettes (facultatif, séparées par | ), page cible (facultatif). Un TXT contient un mot-clé par ligne."
        />
      </h3>
      <div className="space-y-1">
        <label htmlFor={fileId} className="text-xs text-muted-foreground">
          Fichier .csv ou .txt (1 Mo au plus)
        </label>
        <Input
          ref={inputRef}
          id={fileId}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          onChange={(e) => void onFile(e.target.files?.[0])}
          className="h-auto py-1.5 pointer-coarse:h-auto"
        />
      </div>
      {error ? (
        <p role="alert" className="text-xs text-urgent">
          {error}
        </p>
      ) : null}
      {report ? (
        <div className="space-y-3 rounded-lg border border-border bg-background/60 p-3">
          <p className="text-sm font-medium" aria-live="polite">
            {fileName ? `${fileName} : ` : ""}
            {report.summary}
          </p>
          {report.valid.length > 0 ? (
            <div>
              <p className="mb-1 text-xs text-muted-foreground">
                Aperçu ({Math.min(PREVIEW_ROWS, report.valid.length)} sur {report.valid.length})
              </p>
              <ul className="divide-y divide-border rounded-md border border-border text-sm">
                {report.valid.slice(0, PREVIEW_ROWS).map((r) => (
                  <li key={r.query} className="flex flex-wrap gap-x-3 gap-y-0.5 px-3 py-1.5">
                    <span className="font-medium break-words">{r.query}</span>
                    {r.tags.length > 0 ? <span className="text-xs text-muted-foreground">{r.tags.join(", ")}</span> : null}
                    {r.page ? <span className="font-mono text-xs break-all text-muted-foreground">{r.page}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {report.skipped.length > 0 ? (
            <details className="text-xs">
              <summary className="cursor-pointer py-1 text-muted-foreground pointer-coarse:py-2.5">Voir les lignes ignorées ({report.skipped.length})</summary>
              <ul className="mt-1 space-y-0.5">
                {report.skipped.slice(0, SKIPPED_SHOWN).map((s) => (
                  <li key={`${s.line}-${s.reason}`} className="break-words">
                    Ligne {s.line}
                    {s.query ? ` « ${s.query} »` : ""} : {IMPORT_SKIP_LABELS[s.reason]}
                  </li>
                ))}
                {report.skipped.length > SKIPPED_SHOWN ? <li className="text-muted-foreground">… et {report.skipped.length - SKIPPED_SHOWN} autres.</li> : null}
              </ul>
            </details>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void send()} disabled={busy !== null || report.valid.length === 0}>
              {busy === "import" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <FileUp data-icon="inline-start" />} Importer {report.valid.length} mot{report.valid.length > 1 ? "s-clés" : "-clé"}
            </Button>
            <Button type="button" variant="ghost" onClick={reset} disabled={busy !== null}>
              Annuler
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Panneau « Gérer les mots-clés » : compteur, ajout, import. À ne pas afficher sur un site archivé. */
export function ManagePanel({ siteId, tracked, knownQueries, defaultOpen }: { siteId: string; tracked: number; knownQueries: string[]; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <section aria-label="Gérer les mots-clés" className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Gérer les mots-clés</h2>
          <p className="text-sm text-muted-foreground tabular-nums">{trackedCountLabel(tracked)}</p>
        </div>
        <Button type="button" variant="outline" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
          {open ? "Replier" : "Ajouter ou importer"}
        </Button>
      </div>
      {open ? (
        <div id={panelId} className="grid gap-6 lg:grid-cols-2">
          <AddForm siteId={siteId} tracked={tracked} knownQueries={knownQueries} />
          <ImportForm siteId={siteId} tracked={tracked} knownQueries={knownQueries} />
        </div>
      ) : null}
    </section>
  );
}
