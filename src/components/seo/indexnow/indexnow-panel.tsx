"use client";

import { Check, Copy, Info, KeyRound, Loader2, RefreshCw, Send, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { EmptyState, SectionHeader } from "@/components/seo/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { IndexNowSendResult, IndexNowStateDto, IndexNowSubmissionDto, IndexNowVerifyResult } from "@/lib/seo/indexnow/types";
import { cn } from "@/lib/utils";

const REMINDER = "IndexNow prévient Bing et les moteurs partenaires (Yandex, Seznam, Naver…), pas Google. Pour Google, le sitemap et Search Console restent la voie normale.";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw new Error("Le tableau de bord est injoignable. Vérifiez votre connexion et réessayez.");
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* corps vide ou illisible */
  }
  if (!res.ok) {
    const message = data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string" ? (data as { error: string }).error : `Erreur ${res.status}.`;
    throw new Error(message);
  }
  return data as T;
}

const DATE = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });
function formatWhen(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : DATE.format(d);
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
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn("rounded-md p-3 text-sm", tone === "ok" && "bg-muted", tone === "warn" && "bg-muted", tone === "error" && "bg-destructive/10 text-destructive")}
    >
      {children}
    </p>
  );
}

/** Confirmation en ligne avant de régénérer la clé (même motif que « Supprimer la clé ? ») : l'ancien fichier publié devient faux. */
export function RegenerateKeyConfirm({ busy, onConfirm, onCancel }: { busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div role="group" aria-label="Confirmer la régénération de la clé" className="flex basis-full flex-wrap items-center gap-2 rounded-md bg-muted p-3 text-sm">
      <p className="min-w-0 basis-full text-pretty">
        <span className="font-medium">Régénérer la clé ?</span> L&apos;ancien fichier de clé publié sur votre site ne sera plus valable : il faudra publier le nouveau.
      </p>
      <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
        Oui, régénérer
      </Button>
      <Button type="button" variant="outline" onClick={onCancel}>
        Annuler
      </Button>
    </div>
  );
}

function HistoryRow({ row }: { row: IndexNowSubmissionDto }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
      <span className="tabular-nums">{formatWhen(row.createdAt)}</span>
      <span>
        {row.urlCount} adresse{row.urlCount > 1 ? "s" : ""}
      </span>
      <span className={cn("font-medium", !row.ok && "text-destructive")} title={row.urlsSample.join("\n") || undefined}>
        {row.ok ? "Accepté" : "Refusé"}
        {row.httpStatus !== null ? ` (${row.httpStatus})` : " (sans réponse)"}
      </span>
      {row.error && <span className="basis-full text-xs text-muted-foreground">{row.error}</span>}
    </li>
  );
}

/** Section « IndexNow » : clé du site, fichier à déposer, vérification, envoi d'adresses et historique. Charge ses propres données. */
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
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

  const header = <SectionHeader title="IndexNow" description="Prévenez les moteurs de recherche partenaires dès qu'une page est publiée ou modifiée." />;

  if (loadError)
    return (
      <section aria-labelledby={`${uid}-t`} className="space-y-3">
        {header}
        <EmptyState
          tone="error"
          title="IndexNow n'a pas pu être chargé"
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
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Chargement d&apos;IndexNow…
        </p>
      </section>
    );

  const readOnly = state.archived;
  const urls = parseUrlLines(text);

  return (
    <section aria-labelledby={`${uid}-t`} className="space-y-4">
      <div id={`${uid}-t`}>{header}</div>

      <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 p-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0 text-pretty font-medium">{REMINDER}</span>
      </p>

      {readOnly && <Notice tone="warn">Ce site est archivé : la clé et les envois ne sont plus modifiables.</Notice>}
      {actionError && <Notice tone="error">{actionError}</Notice>}

      <div className="rounded-xl border border-border bg-card p-4">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <KeyRound className="size-4" aria-hidden /> Clé du site
        </h3>
        {!state.key ? (
          <div className="mt-2 space-y-3">
            <p className="text-sm text-muted-foreground">Aucune clé n&apos;est créée. La clé prouve aux moteurs que vous êtes bien le propriétaire du site.</p>
            <Button type="button" disabled={readOnly || busy !== null} onClick={() => void run("key", () => call<IndexNowStateDto>(`${base}/cle`, { method: "POST" }), (r) => { setState(r); setVerify(null); })}>
              {busy === "key" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <KeyRound aria-hidden />} Créer la clé
            </Button>
          </div>
        ) : (
          <div className="mt-2 space-y-4">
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
              <Button
                type="button"
                variant="outline"
                disabled={readOnly || busy !== null || confirmRegenerate}
                onClick={() => {
                  setConfirmDelete(false);
                  setConfirmRegenerate(true);
                }}
              >
                {busy === "key" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw aria-hidden />} Régénérer la clé
              </Button>
              {!confirmDelete ? (
                <Button type="button" variant="ghost" disabled={readOnly || busy !== null} onClick={() => {
                  setConfirmRegenerate(false);
                  setConfirmDelete(true);
                }}>
                  <Trash2 aria-hidden /> Supprimer la clé
                </Button>
              ) : (
                <span className="inline-flex flex-wrap items-center gap-2 text-sm">
                  Supprimer la clé ?
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={busy !== null}
                    onClick={() => {
                      setConfirmDelete(false);
                      void run("delete", () => call<IndexNowStateDto>(`${base}/cle`, { method: "DELETE" }), (r) => { setState(r); setVerify(null); });
                    }}
                  >
                    Oui, supprimer
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setConfirmDelete(false)}>
                    Annuler
                  </Button>
                </span>
              )}
              {confirmRegenerate && (
                <RegenerateKeyConfirm
                  busy={busy !== null}
                  onCancel={() => setConfirmRegenerate(false)}
                  onConfirm={() => {
                    setConfirmRegenerate(false);
                    void run("key", () => call<IndexNowStateDto>(`${base}/cle`, { method: "POST" }), (res) => { setState(res); setVerify(null); });
                  }}
                />
              )}
            </div>
            <p className="text-xs text-muted-foreground">Régénérer la clé invalide l&apos;ancienne : il faudra remplacer le fichier sur le site.</p>
            {verify && <Notice tone={verify.status === "ok" ? "ok" : verify.status === "different" ? "warn" : "error"}>{verify.message}</Notice>}
          </div>
        )}
      </div>

      {state.key && (
        <div className="rounded-xl border border-border bg-card p-4">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <Send className="size-4" aria-hidden /> Envoyer des adresses
          </h3>
          <form
            className="mt-2 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (urls.length === 0) return;
              void run("send", () => call<IndexNowSendResult>(`${base}/envoi`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ urls }) }), (r) => {
                setSent(r);
                if (r.ok) setText("");
                setReloadTick((n) => n + 1);
              });
            }}
          >
            <label htmlFor={`${uid}-urls`} className="text-sm font-medium">
              Une adresse par ligne ({state.maxUrlsPerSend} au plus)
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
              Seules les pages de {state.domain} (avec ou sans www) sont acceptées. Réponse de l&apos;API à confirmer au premier envoi réel.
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
