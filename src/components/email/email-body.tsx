"use client";

import { ImageOff } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g;

/** Texte brut → fragments React avec liens cliquables (http/https uniquement). Rien n'est injecté en HTML. */
export function Linkified({ text }: { text: string }) {
  return (
    <>
      {text.split(URL_RE).map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-primary underline underline-offset-2 hover:text-primary/80">
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * Document affiché dans l'iframe. La politique CSP est la vraie barrière :
 *  - aucun script, aucune requête (default-src 'none') ;
 *  - images : seulement celles intégrées (data:) tant que l'utilisateur n'a pas autorisé les images distantes
 *    (elles servent souvent de pixels espions qui révèlent que tu as ouvert le message).
 */
export function buildEmailDocument(html: string, allowRemoteImages: boolean): string {
  const img = allowRemoteImages ? "img-src data: https: http:" : "img-src data:";
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; ${img}">
<meta name="color-scheme" content="light"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_blank">
<style>
  html{background:#fff}
  body{margin:0;padding:16px;font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1f2328;overflow-wrap:anywhere;word-break:break-word}
  img{max-width:100%;height:auto} table{max-width:100%} a{color:#1d4ed8}
  blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #d0d7de;color:#57606a}
  pre{white-space:pre-wrap}
</style></head><body>${html}</body></html>`;
}

const hasRemoteImages = (html: string) => /<img\b[^>]*\ssrc=["']?https?:/i.test(html);

/** Iframe isolée (sans scripts) dont la hauteur suit le contenu. */
function HtmlFrame({ html, allowImages }: { html: string; allowImages: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(240);
  const doc = useMemo(() => buildEmailDocument(html, allowImages), [html, allowImages]);

  const fit = () => {
    const d = frame.current?.contentDocument;
    if (d?.documentElement) setHeight(Math.max(120, Math.ceil(d.documentElement.scrollHeight)));
  };
  const onLoad = () => {
    fit();
    const body = frame.current?.contentDocument?.body;
    observer.current?.disconnect();
    if (body && typeof ResizeObserver !== "undefined") {
      observer.current = new ResizeObserver(fit); // les images qui finissent de charger agrandissent le message
      observer.current.observe(body);
    }
  };
  useEffect(() => () => observer.current?.disconnect(), []);

  return (
    <iframe
      ref={frame}
      title="Contenu du message"
      // allow-same-origin (SANS allow-scripts) : le parent peut mesurer la hauteur, mais aucun script du mail ne s'exécute.
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={doc}
      onLoad={onLoad}
      style={{ height }}
      className="block w-full rounded-lg border border-border bg-white"
    />
  );
}

/** Corps du message : HTML mis en forme (par défaut s'il existe) ou texte brut, avec blocage des images distantes. */
export function EmailBody({ html, text }: { html: string | null; text: string | null }) {
  const [mode, setMode] = useState<"html" | "text">(html ? "html" : "text");
  const [allowImages, setAllowImages] = useState(false);
  const blockedImages = mode === "html" && !!html && !allowImages && hasRemoteImages(html);

  return (
    <div className="space-y-3">
      {html && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs" role="group" aria-label="Affichage du message">
            {(["html", "text"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={cn("rounded-md px-2.5 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2", mode === m ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {m === "html" ? "Mis en forme" : "Texte brut"}
              </button>
            ))}
          </div>
          {blockedImages && (
            <p className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
              <ImageOff className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0">Images distantes bloquées (elles peuvent révéler que tu as ouvert le message).</span>
              <Button variant="outline" size="xs" onClick={() => setAllowImages(true)} className="pointer-coarse:h-10">
                Afficher les images
              </Button>
            </p>
          )}
        </div>
      )}

      {mode === "html" && html ? (
        <HtmlFrame html={html} allowImages={allowImages} />
      ) : (
        <div className="mx-auto max-w-[68ch] text-[14px] leading-relaxed break-words whitespace-pre-wrap">
          {text ? <Linkified text={text} /> : <span className="text-muted-foreground italic">Ce message n&apos;a pas de contenu texte.</span>}
        </div>
      )}
    </div>
  );
}
