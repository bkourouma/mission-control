/**
 * Lecture d'un flux « server-sent events » : renvoie le contenu de chaque ligne `data: …`.
 * Ignore les commentaires (`: OPENROUTER PROCESSING`) et les lignes vides, tolère les fragments coupés
 * (y compris au milieu d'un caractère UTF-8) et les fins de ligne CRLF, et s'arrête sur `[DONE]`.
 */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  /** Extrait les lignes complètes du tampon ; en fin de flux, la dernière ligne sans saut de ligne compte aussi. */
  function takeLines(flush: boolean): string[] {
    const lines: string[] = [];
    for (;;) {
      const match = /\r\n|\n|\r/.exec(buffer);
      if (!match) break;
      // Un « \r » en toute fin de tampon peut précéder un « \n » du fragment suivant.
      if (!flush && match[0] === "\r" && match.index + 1 === buffer.length) break;
      lines.push(buffer.slice(0, match.index));
      buffer = buffer.slice(match.index + match[0].length);
    }
    if (flush && buffer.length > 0) {
      lines.push(buffer);
      buffer = "";
    }
    return lines;
  }

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      if (done) buffer += decoder.decode();
      for (const line of takeLines(done)) {
        if (!line.startsWith("data:")) continue; // commentaires, lignes vides, autres champs
        const data = line.slice(5).replace(/^ /, "");
        if (data.trim() === "[DONE]") return;
        yield data;
      }
      if (done) return;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // flux déjà fermé
    }
  }
}
