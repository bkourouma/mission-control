/**
 * Conversion Markdown ⇄ HTML de l'éditeur de rédaction. Le document reste stocké en HTML (celui de TipTap) : le Markdown n'existe
 * qu'à l'entrée (outils du chat, import) et à la sortie (lecture par le chat, export .md).
 *
 * Sens Markdown → HTML : `marked` puis `sanitizeEditorHtml` : seules les balises de l'éditeur survivent (h2, h3, p, ul, ol, li,
 * strong, em, a ; h1 devient h2). Tableaux, images, code, citations et HTML brut sont donc ramenés à leur TEXTE (jamais exécutés).
 * Sens HTML → Markdown : analyse simple du HTML déjà nettoyé (jeu de balises fermé).
 */
import { marked } from "marked";
import { sanitizeEditorHtml } from "./editor-html";

export function markdownToEditorHtml(markdown: string): string {
  const html = marked.parse(markdown ?? "", { async: false, gfm: true, breaks: false }) as string;
  return sanitizeEditorHtml(html);
}

const ENTITES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#x27;": "'", "&nbsp;": " " };
const decoder = (t: string) => t.replace(/&(?:amp|lt|gt|quot|#39|#x27|nbsp);/g, (m) => ENTITES[m] ?? m);

export function editorHtmlToMarkdown(html: string): string {
  const propre = sanitizeEditorHtml(html ?? "");
  const re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
  const listes: { ordonnee: boolean; n: number }[] = [];
  const liens: string[] = [];
  let sortie = "";
  for (const m of propre.matchAll(re)) {
    if (m[4] !== undefined) {
      const brut = decoder(m[4]);
      if (/^\s*$/.test(brut) && (sortie === "" || /\s$/.test(sortie))) continue;
      sortie += brut.replace(/\s+/g, " ");
      continue;
    }
    const ferme = m[1] === "/";
    const balise = m[2].toLowerCase();
    if (balise === "h2" || balise === "h3") sortie += ferme ? "\n\n" : `\n\n${balise === "h2" ? "##" : "###"} `;
    else if (balise === "p") sortie += listes.length > 0 ? (ferme ? "" : "") : "\n\n";
    else if (balise === "ul" || balise === "ol") {
      if (ferme) {
        listes.pop();
        sortie += "\n";
      } else {
        sortie += listes.length === 0 ? "\n\n" : "";
        listes.push({ ordonnee: balise === "ol", n: 0 });
      }
    } else if (balise === "li" && !ferme) {
      const niveau = listes[listes.length - 1] ?? { ordonnee: false, n: 0 };
      niveau.n += 1;
      sortie += `\n${"  ".repeat(Math.max(0, listes.length - 1))}${niveau.ordonnee ? `${niveau.n}. ` : "- "}`;
    } else if (balise === "strong") sortie += "**";
    else if (balise === "em") sortie += "*";
    else if (balise === "a") {
      if (ferme) sortie += `](${liens.pop() ?? ""})`;
      else {
        const href = /href="([^"]*)"/i.exec(m[3])?.[1] ?? "";
        liens.push(decoder(href).replace(/\)/g, "%29").replace(/ /g, "%20"));
        sortie += "[";
      }
    }
  }
  return `${sortie.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
