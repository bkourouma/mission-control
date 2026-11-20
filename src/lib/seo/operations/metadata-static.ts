import { Parser } from "htmlparser2";

/** Correcteur borné aux fichiers HTML statiques, sans moteur de template ni texte commercial. */
export function addMissingHtmlLanguage(
  html: string,
  language: string,
): string | null {
  if (
    !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(language) ||
    html.length > 200_000 ||
    /<%|<\?|\{\{|\{%/.test(html)
  )
    return null;
  const tags: { start: number; end: number; hasLanguage: boolean }[] = [];
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === "html")
        tags.push({
          start: parser.startIndex,
          end: parser.endIndex,
          hasLanguage: Object.hasOwn(attrs, "lang"),
        });
    },
  });
  parser.end(html);
  if (tags.length !== 1 || tags[0].hasLanguage) return null;
  const tag = tags[0];
  const opening = html.slice(tag.start, tag.end + 1);
  if (!/^<html(?:\s[^<>]*)?>$/i.test(opening) || /\/>$/.test(opening))
    return null;
  return html.slice(0, tag.end) + ` lang="${language}"` + html.slice(tag.end);
}
