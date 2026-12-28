import { memo, type ReactNode } from "react";
import { LIBELLES } from "./chat-libelles";
import { parserMarkdown, urlSure, type AlignementMarkdown, type BlocMarkdown, type InlineMarkdown } from "./markdown-logic";

/**
 * Rendu React du markdown du chat (AST de `markdown-logic`). Composant sans état, mémoïsé : il est rendu à chaque
 * fragment du flux. Aucun HTML brut n'est jamais injecté : tout passe par des éléments React (texte échappé).
 */

const TITRES: Record<number, string> = {
  1: "mt-4 text-base font-semibold text-foreground first:mt-0",
  2: "mt-4 text-[0.95rem] font-semibold text-foreground first:mt-0",
  3: "mt-3 text-sm font-semibold text-foreground first:mt-0",
  4: "mt-3 text-sm font-semibold text-foreground first:mt-0",
  5: "mt-3 text-sm font-medium text-foreground first:mt-0",
  6: "mt-3 text-sm font-medium text-muted-foreground first:mt-0",
};

function texteDe(noeuds: InlineMarkdown[]): string {
  let r = "";
  for (const n of noeuds) {
    if (n.type === "texte" || n.type === "code") r += n.texte;
    else if (n.type === "saut") r += " ";
    else r += texteDe(n.enfants);
  }
  return r;
}

const hoteDe = (u: string): string | null => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/**
 * Anti-hameçonnage : si le texte du lien ressemble lui-même à une adresse web (http://, https:// ou www.) dont le
 * domaine diffère de celui du href, renvoie le domaine réel à afficher en clair à côté du texte.
 */
function domaineTrompeur(enfants: InlineMarkdown[], href: string): string | null {
  const t = texteDe(enfants).trim();
  if (!/^(https?:\/\/|www\.)/i.test(t)) return null;
  const affiche = hoteDe(/^www\./i.test(t) ? `https://${t}` : t);
  const reel = hoteDe(href);
  if (!reel || affiche === reel) return null;
  return new URL(href).hostname;
}

const ALIGNEMENT: Record<AlignementMarkdown, string> = { gauche: "text-left", centre: "text-center", droite: "text-right" };

function Inline({ noeuds }: { noeuds: InlineMarkdown[] }): ReactNode {
  return noeuds.map((n, i): ReactNode => {
    switch (n.type) {
      case "texte":
        return n.texte;
      case "gras":
        return (
          <strong key={i} className="font-semibold">
            <Inline noeuds={n.enfants} />
          </strong>
        );
      case "italique":
        return (
          <em key={i}>
            <Inline noeuds={n.enfants} />
          </em>
        );
      case "barre":
        return (
          <del key={i}>
            <Inline noeuds={n.enfants} />
          </del>
        );
      case "code":
        return (
          <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground">
            {n.texte}
          </code>
        );
      case "saut":
        return <br key={i} />;
      case "lien": {
        const href = urlSure(n.href);
        if (!href) return <Inline key={i} noeuds={n.enfants} />;
        const trompeur = domaineTrompeur(n.enfants, href);
        return (
          <a
            key={i}
            href={href}
            title={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2 [overflow-wrap:anywhere] hover:opacity-80 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Inline noeuds={n.enfants} />
            {trompeur ? ` (${trompeur})` : null}
          </a>
        );
      }
    }
  });
}

function Blocs({ blocs }: { blocs: BlocMarkdown[] }): ReactNode {
  return blocs.map((b, i): ReactNode => {
    switch (b.type) {
      case "paragraphe":
        return (
          <p key={i} className="mt-2 first:mt-0">
            <Inline noeuds={b.inline} />
          </p>
        );
      case "titre": {
        const Balise = `h${b.niveau}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
        return (
          <Balise key={i} className={TITRES[b.niveau]}>
            <Inline noeuds={b.inline} />
          </Balise>
        );
      }
      case "code":
        return (
          <pre
            key={i}
            className="mt-2 max-w-full overflow-x-auto rounded-md border border-border bg-muted p-3 font-mono text-xs leading-relaxed text-foreground outline-none first:mt-0 focus-visible:ring-3 focus-visible:ring-ring/50"
            tabIndex={0}
            role="region"
            aria-label={LIBELLES.codeAria}
            data-langage={b.langage || undefined}
            data-ouvert={b.ouvert ? "true" : undefined}
          >
            <code>{b.contenu}</code>
          </pre>
        );
      case "liste": {
        const Balise = b.ordonnee ? "ol" : "ul";
        return (
          <Balise
            key={i}
            start={b.ordonnee && b.debut !== 1 ? b.debut : undefined}
            className={`mt-2 space-y-1 pl-5 first:mt-0 ${b.ordonnee ? "list-decimal" : "list-disc"}`}
          >
            {b.elements.map((el, j) => (
              <li key={j} className="pl-0.5 marker:text-muted-foreground">
                <Blocs blocs={el.blocs} />
              </li>
            ))}
          </Balise>
        );
      }
      case "citation":
        return (
          <blockquote key={i} className="mt-2 border-l-2 border-border pl-3 text-muted-foreground first:mt-0">
            <Blocs blocs={b.blocs} />
          </blockquote>
        );
      case "separateur":
        return <hr key={i} className="my-3 border-border" />;
      case "tableau":
        return (
          <div
            key={i}
            className="mt-2 overflow-x-auto max-w-full rounded-sm outline-none first:mt-0 focus-visible:ring-3 focus-visible:ring-ring/50"
            tabIndex={0}
            role="region"
            aria-label={LIBELLES.tableauAria}
          >
            <table className="w-full border-collapse text-left text-xs [overflow-wrap:normal]">
              <thead>
                <tr>
                  {b.entetes.map((c, j) => (
                    <th key={j} className={`border border-border bg-muted px-2 py-1 font-semibold ${ALIGNEMENT[b.alignements[j] ?? "gauche"]}`}>
                      <Inline noeuds={c} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.lignes.map((r, j) => (
                  <tr key={j}>
                    {r.map((c, k) => (
                      <td key={k} className={`border border-border px-2 py-1 align-top ${ALIGNEMENT[b.alignements[k] ?? "gauche"]}`}>
                        <Inline noeuds={c} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export interface MarkdownViewProps {
  texte: string;
  className?: string;
  /** Réponse en cours de flux : ajoute simplement `data-flux` (aucune animation). */
  enFlux?: boolean;
}

function MarkdownViewBase({ texte, className, enFlux }: MarkdownViewProps) {
  return (
    <div
      className={`max-w-prose text-sm leading-relaxed break-words text-foreground [overflow-wrap:anywhere] ${className ?? ""}`.trim()}
      data-flux={enFlux ? "true" : undefined}
    >
      <Blocs blocs={parserMarkdown(texte)} />
    </div>
  );
}

export const MarkdownView = memo(MarkdownViewBase);
