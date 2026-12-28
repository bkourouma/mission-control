"use client";

import { Check, Copy, Info, KeyRound, Loader2, RefreshCw, Send, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { EmptyState, SectionHeader } from "@/components/seo/ui";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { IndexNowSendResult, IndexNowStateDto, IndexNowSubmissionDto, IndexNowVerifyResult } from "@/lib/seo/indexnow/types";
import { cn } from "@/lib/utils";
import { logHidden, readableMessage } from "@/components/seo/backlinks/hidden-message";

const REMINDER = "Cela prévient Bing et ses partenaires (Yandex, Seznam, Naver…), pas Google. Pour Google, rien à faire ici : il se sert du plan de votre site (sitemap) et de la Search Console.";

export const REGENERATE_KEY_CONFIRM = {
  title: "Régénérer la clé ?",
  description: "L'ancien fichier de clé publié sur votre site ne sera plus valable : il faudra publier le nouveau.",
  confirmLabel: "Oui, régénérer",
};
export const DELETE_KEY_CONFIRM = {
  title: "Supprimer la clé ?",
  description: "Vous ne pourrez plus signaler de pages à Bing tant qu'une nouvelle clé n'aura pas été créée et publiée sur votre site.",
  confirmLabel: "Oui, supprimer",
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch (err) {
    logHidden("indexnow", err);
    throw new Error("Le tableau de bord est injoignable. Vérifiez votre connexion et réessayez.");
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* corps vide ou illisible */
  }
  if (!res.ok) {
    const message = data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string" ? (data as { error: string }).error : "";
    throw new Error(readableMessage("indexnow", res.status, message));
  }
  return data as T;
}

const DATE = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });
function formatWhen(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : DATE.format(d);
}

type RunKeyAction = <T>(kind: "key" | "delete", fn: () => Promise<T>, onDone: (result: T) => void) => unknown;

/** Régénérer et supprimer la clé : le bouton ouvre seulement la confirmation, seule la confirmation appelle l'API. */
export function KeyDangerActions({ base, disabled, regenerating, run, onState }: { base: string; disabled: boolean; regenerating: boolean; run: RunKeyAction; onState: (state: IndexNowStateDto) => void }) {
  return (
    <>
      <ConfirmDialog
        trigger={
          <Button type="button" variant="outline" disabled={disabled}>
            {regenerating ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw aria-hidden />} Régénérer la clé
          </Button>
        }
        {...REGENERATE_KEY_CONFIRM}
        destructive
        onConfirm={() => void run("key", () => call<IndexNowStateDto>(`${base}/cle`, { method: "POST" }), onState)}
      />
      <ConfirmDialog
        trigger={
          <Button type="button" variant="ghost" disabled={disabled}>
            <Trash2 aria-hidden /> Supprimer la clé
          </Button>
        }
        {...DELETE_KEY_CONFIRM}
        destructive
        onConfirm={() => void run("delete", () => call<IndexNowStateDto>(`${base}/cle`, { method: "DELETE" }), onState)}
      />
    </>
  );
}

/** Lignes de la zone de saisie → adresses (une par ligne, lignes vides ignorées). */
export function parseUrlLines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setFailed(false);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setFailed(true);
        }
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied ? "Copié" : failed ? "Copie impossible" : "Copier"}
    </Button>
  );
}

function Notice({ tone, children }: { tone: "ok" | "warn" | "error"; children: React.ReactNode }) {
  return (
    <Alert variant={tone === "ok" ? "success" : tone === "warn" ? "warning" : "error"} role={tone === "error" ? "alert" : "status"}>
      {children}
    </Alert>
  );
}

/** Résultat d'un envoi ; en cas d'échec, le code de réponse est écrit (une info-bulle est inaccessible au tactile). */
export function submissionLabel({ ok, httpStatus }: Pick<IndexNowSubmissionDto, "ok" | "httpStatus">): string {
  if (ok) return "Accepté";
  return httpStatus !== null ? `Refusé (code ${httpStatus})` : "Sans réponse";
}

function HistoryRow({ row }: { row: IndexNowSubmissionDto }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
      <span className="tabular-nums">{formatWhen(row.createdAt)}</span>
      <span>
        {row.urlCount} adresse{row.urlCount > 1 ? "s" : ""}
      </span>
      <span className={cn("font-medium", row.ok ? "text-success" : "text-destructive")} title={row.urlsSample.join("\n") || undefined}>
        {submissionLabel(row)}
      </span>
      {row.error && <span className="basis-full text-xs text-muted-foreground">{row.error}</span>}
    </li>
  );
}

/** Section « Signaler à Bing » (IndexNow) : clé du site, fichier à déposer, vérification, envoi d'adresses et historique. Charge ses propres données. */
export function IndexNowPanel({ siteId }: { siteId: string }) {
  const uid = useId();
  const base = `/api/seo/${encodeURIComponent(siteId)}/indexnow`;
  const [state, setState] = useState<IndexNowStateDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "key" | "delete" | "verify" | "send">(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [verify, setVerify] = useState<IndexNowVerifyResult | null>(null);
  const [sent, setSent] = useState<IndexNowSendResult | null>(null);
  const [text, setText] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    call<IndexNowStateDto>(base).then(
      (dto) => {
        if (cancelled) return;
        setState(dto);
        setLoadError(null);
      },
      (e: Error) => {
        if (!cancelled) setLoadError(e.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [base, reloadTick]);

  async function run<T>(kind: NonNullable<typeof busy>, fn: () => Promise<T>, onDone: (r: T) => void) {
    setBusy(kind);
    setActionError(null);
    try {
      onDone(await fn());
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const header = (
    <SectionHeader
      as="h2"
      title="Signaler à Bing les pages modifiées"
      description="Quand vous publiez ou corrigez une page, prévenez Bing pour qu'il vienne la relire plus vite, sans attendre son prochain passage. Ce service s'appelle IndexNow."
    />
  );

  if (loadError)
    return (
      <section aria-labelledby={`${uid}-t`} className="space-y-3">
        {header}
        <EmptyState
          tone="error"
          title="Le signalement à Bing n'a pas pu être chargé"
          description={loadError}
          action={
            <Button type="button" variant="outline" onClick={() => { setLoadError(null); setReloadTick((n) => n + 1); }}>
              <RefreshCw aria-hidden /> Réessayer
            </Button>
          }
        />
      </section>
    );

  if (!state)
    return (
      <section aria-busy="true" className="space-y-3">
        {header}
        <div role="status" aria-label="Chargement du signalement à Bing" className="space-y-3">
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      </section>
    );

  const readOnly = state.archived;
  const urls = parseUrlLines(text);

  return (
    <section aria-labelledby={`${uid}-t`} className="space-y-4">
      <div id={`${uid}-t`}>{header}</div>

      <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 p-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0 text-pretty">{REMINDER}</span>
      </p>

      {readOnly && <Notice tone="warn">Ce site est archivé : la clé et les envois ne sont plus modifiables.</Notice>}
      {actionError && <Notice tone="error">{actionError}</Notice>}

      <div className="rounded-xl border border-border bg-card p-4">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <KeyRound className="size-4" aria-hidden /> Clé du site
        </h3>
        {!state.key ? (
          <div className="mt-2 space-y-3">
            <p className="text-sm text-muted-foreground">Pour commencer, créez une clé : une suite de caractères qui prouve à Bing que le site est bien le vôtre.</p>
            <Button type="button" disabled={readOnly || busy !== null} onClick={() => void run("key", () => call<IndexNowStateDto>(`${base}/cle`, { method: "POST" }), (r) => { setState(r); setVerify(null); })}>
              {busy === "key" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <KeyRound aria-hidden />} Créer la clé
            </Button>
          </div>
        ) : (
          <div className="mt-2 space-y-4">
            <p className="text-sm text-muted-foreground">
              À faire une seule fois, avec la personne qui administre votre site, puis cliquez sur « Vérifier le fichier ».
            </p>
            <ol className="list-decimal space-y-3 pl-5 text-sm">
              <li>
                Créez à la racine de votre site un fichier nommé :
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="break-all rounded bg-muted px-2 py-1 text-xs">{state.keyFileName}</code>
                  <CopyButton text={state.keyFileName ?? ""} label="Copier le nom du fichier" />
                </div>
              </li>
              <li>
                Ce fichier ne doit contenir que la clé, sans autre texte :
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="break-all rounded bg-muted px-2 py-1 text-xs">{state.keyFileContent}</code>
                  <CopyButton text={state.keyFileContent ?? ""} label="Copier le contenu du fichier" />
                </div>
              </li>
              <li>
                Il doit s&apos;ouvrir à l&apos;adresse{" "}
                <a href={state.keyFileUrl ?? undefined} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-2">
                  {state.keyFileUrl}
                </a>
                .
              </li>
            </ol>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" disabled={readOnly || busy !== null} onClick={() => void run("verify", () => call<IndexNowVerifyResult>(`${base}/verification`, { method: "POST" }), setVerify)}>
                {busy === "verify" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <ShieldCheck aria-hidden />} Vérifier le fichier
              </Button>
              <KeyDangerActions base={base} disabled={readOnly || busy !== null} regenerating={busy === "key"} run={run} onState={(next) => { setState(next); setVerify(null); }} />
            </div>
            <p className="text-xs text-muted-foreground">Régénérer la clé invalide l&apos;ancienne : il faudra remplacer le fichier sur le site.</p>
            {verify && <Notice tone={verify.status === "ok" ? "ok" : verify.status === "different" ? "warn" : "error"}>{verify.message}</Notice>}
          </div>
        )}
      </div>

      {state.key && (
        <div className="rounded-xl border border-border bg-card p-4">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <Send className="size-4" aria-hidden /> Pages à signaler
          </h3>
          <form
            className="mt-2 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (urls.length === 0) return;
              void run("send", () => call<IndexNowSendResult>(`${base}/envoi`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ urls }) }), (r) => {
                setSent(r);
                if (r.ok) toast.success("Pages signalées à Bing");
                if (r.ok) setText("");
                setReloadTick((n) => n + 1);
              });
            }}
          >
            <label htmlFor={`${uid}-urls`} className="text-sm font-medium">
              Collez les adresses des pages nouvelles ou modifiées, une par ligne ({state.maxUrlsPerSend} au plus)
            </label>
            <Textarea
              id={`${uid}-urls`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              placeholder={`https://${state.domain}/ma-page`}
              disabled={readOnly || busy === "send"}
              aria-describedby={`${uid}-hint`}
              spellCheck={false}
            />
            <p id={`${uid}-hint`} className="text-xs text-muted-foreground">
              Seules les pages de {state.domain} (avec ou sans www) sont acceptées.
            </p>
            <Button type="submit" disabled={readOnly || busy !== null || urls.length === 0}>
              {busy === "send" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send aria-hidden />} Envoyer{urls.length > 0 ? ` (${urls.length})` : ""}
            </Button>
            {sent && <Notice tone={sent.ok ? "ok" : "error"}>{sent.message}</Notice>}
          </form>
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-4">
        <h3 className="text-base font-semibold">Derniers envois</h3>
        {state.history.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Aucun envoi pour l&apos;instant.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {state.history.map((row) => (
              <HistoryRow key={row.id} row={row} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
