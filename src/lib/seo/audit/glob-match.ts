/**
 * Correspondance de motif à jokers (« * ») en temps borné, sans expression régulière. Logique pure.
 */

/**
 * Compare `text` à `body` depuis le début de `text`. « * » remplace toute suite de caractères (y compris vide, retours à la ligne
 * compris) ; tout autre caractère est littéral. Sans `anchored`, le motif est un préfixe (le reste de `text` est libre) ; avec
 * `anchored`, il doit couvrir `text` en entier.
 *
 * Algorithme à deux pointeurs avec retour sur le DERNIER « * » rencontré : au pire O(n·m), jamais d'explosion exponentielle.
 */
export function globMatch(body: string, text: string, anchored: boolean): boolean {
  const m = body.length;
  const n = text.length;
  let p = 0;
  let t = 0;
  let star = -1; // position du dernier « * » dans le motif
  let mark = 0; // position du texte où ce « * » a cessé d'absorber
  for (;;) {
    if (p === m && (!anchored || t === n)) return true;
    if (p < m && body[p] === "*") {
      star = p;
      mark = t;
      p++;
    } else if (p < m && t < n && body[p] === text[t]) {
      p++;
      t++;
    } else if (star >= 0 && mark < n) {
      mark++;
      t = mark;
      p = star + 1;
    } else {
      return false;
    }
  }
}
