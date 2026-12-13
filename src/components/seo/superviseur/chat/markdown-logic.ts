/**
 * Analyseur markdown maison pour l'écran « Discussion » du superviseur SEO. Module pur, sans React.
 *
 * Les réponses de l'IA arrivent en flux : le texte est souvent tronqué. Règles :
 *  - un marqueur non fermé (`**gras`, `[lien](http://x`, une clôture ```) reste du texte littéral, sauf le bloc de code
 *    non fermé, qui s'étend jusqu'à la fin (`ouvert: true`) ;
 *  - le HTML brut n'est jamais interprété (il reste du texte, que React échappe) ;
 *  - seuls les liens `http:` et `https:` sont cliquables (voir `urlSure`) ;
 *  - aucune exception ne sort, et le coût reste linéaire (fenêtres de recherche bornées, budget de travail par appel,
 *    profondeur d'imbrication plafonnée, pas d'expression régulière à retour arrière catastrophique).
 */

// ── Types ─────────────────────────────────────────────────────

export type InlineMarkdown =
  | { type: "texte"; texte: string }
  | { type: "gras"; enfants: InlineMarkdown[] }
  | { type: "italique"; enfants: InlineMarkdown[] }
  | { type: "barre"; enfants: InlineMarkdown[] }
  | { type: "code"; texte: string }
  | { type: "lien"; href: string; enfants: InlineMarkdown[] }
  | { type: "saut" };

export type AlignementMarkdown = "gauche" | "centre" | "droite";

export interface ElementListeMarkdown {
  blocs: BlocMarkdown[];
}

export type BlocMarkdown =
  | { type: "paragraphe"; inline: InlineMarkdown[] }
  | { type: "titre"; niveau: 1 | 2 | 3 | 4 | 5 | 6; inline: InlineMarkdown[] }
  | { type: "code"; langage: string; contenu: string; ouvert: boolean }
  | { type: "liste"; ordonnee: boolean; debut: number; elements: ElementListeMarkdown[] }
  | { type: "citation"; blocs: BlocMarkdown[] }
  | { type: "separateur" }
  | {
      type: "tableau";
      alignements: AlignementMarkdown[];
      entetes: InlineMarkdown[][];
      lignes: InlineMarkdown[][][];
    };

// ── Sûreté des URL ────────────────────────────────────────────

/** Espaces, caractères de contrôle et caractères invisibles retirés avant toute vérification. */
const CLASSE_INVISIBLES = "[\\u0000-\\u0020\\u007f-\\u009f\\u00a0\\u00ad\\u1680\\u180e\\u2000-\\u200f\\u2028-\\u202f\\u205f-\\u2064\\u3000\\ufeff]";
const INVISIBLES = new RegExp(CLASSE_INVISIBLES);
const UN_INVISIBLE = new RegExp(`^${CLASSE_INVISIBLES}$`);
function retirerBords(t: string): string {
  let a = 0;
  let b = t.length;
  while (a < b && UN_INVISIBLE.test(t[a])) a++;
  while (b > a && UN_INVISIBLE.test(t[b - 1])) b--;
  return t.slice(a, b);
}
/** Longueur maximale d'une URL acceptée (et du balayage d'une URL nue). */
const URL_LONGUEUR_MAX = 2048;

/**
 * Renvoie l'URL nettoyée si elle est en `http:` ou `https:`, sinon `null` (`javascript:`, `data:`, `vbscript:`,
 * `mailto:`, `//hote`, URL relatives, entités HTML, etc.).
 */
export function urlSure(url: string): string | null {
  if (typeof url !== "string") return null;
  // Seuls les espaces/invisibles en début et fin sont retirés ; un espace ou caractère de contrôle INTERNE refuse l'URL.
  const propre = retirerBords(url);
  if (propre.length > URL_LONGUEUR_MAX || INVISIBLES.test(propre)) return null;
  const minuscule = propre.slice(0, 8).toLowerCase();
  const longueurSchema = minuscule.startsWith("https://") ? 8 : minuscule.startsWith("http://") ? 7 : 0;
  if (longueurSchema === 0 || propre.length <= longueurSchema) return null;
  try {
    const u = new URL(propre);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
  } catch {
    return null;
  }
  return propre;
}

// ── Inline ────────────────────────────────────────────────────

const FENETRE = 4000;
/** Travail maximal par caractère du texte (coût total linéaire ; 12 reste largement suffisant pour du markdown réel). */
const BUDGET_PAR_CARACTERE = 12;
const PROFONDEUR_INLINE_MAX = 6;

interface ContexteInline {
  /** Travail restant (caractères parcourus à la main) : garantit un coût linéaire quelle que soit l'entrée. */
  budget: number;
}

const estEspace = (c: string | undefined): boolean => c === undefined || c === " " || c === "\n" || c === "\t" || c === "\r" || c === " ";
const MOT = /[\p{L}\p{N}]/u;
const estMot = (c: string | undefined): boolean => c !== undefined && MOT.test(c);
const PONCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

/** Cherche `aiguille` à partir de `depuis`, avec mémoïsation (les échecs ne sont pas refaits : coût amorti linéaire). */
function trouver(s: string, cache: Map<string, { depuis: number; pos: number }>, aiguille: string, depuis: number): number {
  const c = cache.get(aiguille);
  if (c && c.depuis <= depuis && (c.pos === -1 || c.pos >= depuis)) return c.pos;
  const pos = s.indexOf(aiguille, depuis);
  cache.set(aiguille, { depuis, pos });
  return pos;
}

function texteBrut(noeuds: InlineMarkdown[]): string {
  let r = "";
  for (const n of noeuds) {
    if (n.type === "texte" || n.type === "code") r += n.texte;
    else if (n.type === "saut") r += " ";
    else r += texteBrut(n.enfants);
  }
  return r;
}

/** Cherche la fermeture d'un `*`/`_` de longueur `m` ouvert en `i` (run de `n` caractères). */
function fermetureEmphase(s: string, cache: Map<string, { depuis: number; pos: number }>, ctx: ContexteInline, i: number, n: number, c: string): { finContenu: number; suite: number } | null {
  let depuis = i + n;
  while (ctx.budget > 0) {
    const p = trouver(s, cache, c, depuis);
    if (p < 0 || p - i > FENETRE) return null;
    let L = 1;
    while (s[p + L] === c) L++;
    ctx.budget -= L + 1;
    const avant = s[p - 1];
    const apres = s[p + L];
    const ferme = p > i + n && !estEspace(avant) && (c === "*" || !estMot(apres));
    if (ferme && (L === n || (L === 3 && n < 3))) {
      const finContenu = p + L - n;
      if (finContenu > i + n) return { finContenu, suite: p + L };
    }
    depuis = p + L;
  }
  return null;
}

/** Position du `]` qui ferme le `[` en `i` (crochets imbriqués, échappements). */
function crochetFermant(s: string, ctx: ContexteInline, i: number): number {
  let prof = 0;
  const limite = Math.min(s.length, i + FENETRE);
  for (let j = i; j < limite && ctx.budget > 0; j++) {
    ctx.budget--;
    const c = s[j];
    if (c === "\\") j++;
    else if (c === "[") prof++;
    else if (c === "]" && --prof === 0) return j;
  }
  return -1;
}

/** Position du `)` qui ferme la `(` en `i` (parenthèses équilibrées). */
function parentheseFermante(s: string, ctx: ContexteInline, i: number): number {
  let prof = 0;
  const limite = Math.min(s.length, i + FENETRE);
  for (let j = i; j < limite && ctx.budget > 0; j++) {
    ctx.budget--;
    const c = s[j];
    if (c === "\\") j++;
    else if (c === "(") prof++;
    else if (c === ")" && --prof === 0) return j;
  }
  return -1;
}

/** Sépare `url "titre"` et renvoie la seule URL. */
function urlDuLien(interieur: string): string {
  let u = interieur.trim();
  if (u.endsWith('"')) {
    const debutTitre = u.indexOf(' "');
    if (debutTitre > 0) u = u.slice(0, debutTitre).trim();
  }
  if (u.startsWith("<") && u.endsWith(">")) u = u.slice(1, -1);
  return u;
}

function lienOuTexte(href: string, enfants: InlineMarkdown[]): InlineMarkdown[] {
  const sure = urlSure(href);
  if (sure) return [{ type: "lien", href: sure, enfants: enfants.length > 0 ? enfants : [{ type: "texte", texte: sure }] }];
  const libelle = texteBrut(enfants).trim();
  const brute = href.trim();
  if (libelle === "") return brute ? [{ type: "texte", texte: brute }] : [];
  return brute && brute !== libelle ? [...enfants, { type: "texte", texte: ` (${brute})` }] : enfants;
}

function inline(s: string, prof: number, dansLien: boolean, ctx: ContexteInline): InlineMarkdown[] {
  const out: InlineMarkdown[] = [];
  if (prof > PROFONDEUR_INLINE_MAX) return s ? [{ type: "texte", texte: s }] : out;
  const cache = new Map<string, { depuis: number; pos: number }>();
  const n = s.length;
  let tampon = "";
  const vider = () => {
    if (tampon) {
      out.push({ type: "texte", texte: tampon });
      tampon = "";
    }
  };
  let i = 0;
  while (i < n) {
    const c = s[i];

    if (c === "\\") {
      const suivant = s[i + 1];
      if (suivant === "\n") {
        vider();
        out.push({ type: "saut" });
        i += 2;
        while (s[i] === " " || s[i] === "\t") i++;
      } else if (suivant !== undefined && PONCTUATION.includes(suivant)) {
        tampon += suivant;
        i += 2;
      } else {
        tampon += c;
        i++;
      }
      continue;
    }

    if (c === "\n") {
      let fin = tampon.length;
      while (fin > 0 && tampon[fin - 1] === " ") fin--;
      const dur = tampon.length - fin >= 2;
      tampon = tampon.slice(0, fin);
      i++;
      while (s[i] === " " || s[i] === "\t") i++;
      if (dur) {
        vider();
        out.push({ type: "saut" });
      } else tampon += " ";
      continue;
    }

    if (c === "`") {
      let run = 1;
      while (s[i + run] === "`") run++;
      let fermeture = -1;
      let j = i + run;
      const limite = Math.min(n, i + FENETRE);
      while (j < limite && ctx.budget > 0) {
        const p = trouver(s, cache, "`", j);
        if (p < 0 || p >= limite) break;
        let L = 1;
        while (s[p + L] === "`") L++;
        ctx.budget -= L + 1;
        if (L === run) {
          fermeture = p;
          break;
        }
        j = p + L;
      }
      if (fermeture > i + run - 1 && fermeture >= i + run) {
        let contenu = s.slice(i + run, fermeture).replace(/\n/g, " ");
        if (contenu.length > 2 && contenu.startsWith(" ") && contenu.endsWith(" ") && contenu.trim() !== "") contenu = contenu.slice(1, -1);
        vider();
        out.push({ type: "code", texte: contenu });
        i = fermeture + run;
      } else {
        tampon += s.slice(i, i + run);
        i += run;
      }
      continue;
    }

    if (c === "!" && s[i + 1] === "[") {
      const fin = crochetFermant(s, ctx, i + 1);
      if (fin > 0 && s[fin + 1] === "(") {
        const fp = parentheseFermante(s, ctx, fin + 1);
        if (fp > 0) {
          vider();
          const alt = texteBrut(inline(s.slice(i + 2, fin), prof + 1, true, ctx));
          if (alt) out.push({ type: "texte", texte: alt });
          i = fp + 1;
          continue;
        }
      }
      tampon += c;
      i++;
      continue;
    }

    if (c === "[") {
      if (!dansLien) {
        const fin = crochetFermant(s, ctx, i);
        if (fin > 0 && s[fin + 1] === "(") {
          const fp = parentheseFermante(s, ctx, fin + 1);
          if (fp > 0) {
            vider();
            const enfants = inline(s.slice(i + 1, fin), prof + 1, true, ctx);
            out.push(...lienOuTexte(urlDuLien(s.slice(fin + 2, fp)), enfants));
            i = fp + 1;
            continue;
          }
        }
      }
      tampon += c;
      i++;
      continue;
    }

    if (c === "<") {
      const apercu = s.slice(i + 1, i + 9).toLowerCase();
      if (!dansLien && (apercu.startsWith("http://") || apercu.startsWith("https://"))) {
        const p = trouver(s, cache, ">", i + 1);
        if (p > 0 && p - i <= FENETRE) {
          const contenu = s.slice(i + 1, p);
          ctx.budget -= contenu.length;
          if (!/[\s<]/.test(contenu) && urlSure(contenu)) {
            vider();
            out.push(...lienOuTexte(contenu, [{ type: "texte", texte: contenu }]));
            i = p + 1;
            continue;
          }
        }
      }
      tampon += c;
      i++;
      continue;
    }

    if (c === "~" && s[i + 1] === "~" && s[i + 2] !== "~" && s[i - 1] !== "~") {
      if (prof < PROFONDEUR_INLINE_MAX && !estEspace(s[i + 2])) {
        let depuis = i + 2;
        let fermeture = -1;
        while (ctx.budget > 0) {
          const p = trouver(s, cache, "~~", depuis);
          if (p < 0 || p - i > FENETRE) break;
          ctx.budget -= 2;
          if (p > i + 2 && !estEspace(s[p - 1]) && s[p + 2] !== "~") {
            fermeture = p;
            break;
          }
          depuis = p + 2;
        }
        if (fermeture > 0) {
          vider();
          out.push({ type: "barre", enfants: inline(s.slice(i + 2, fermeture), prof + 1, dansLien, ctx) });
          i = fermeture + 2;
          continue;
        }
      }
      tampon += "~~";
      i += 2;
      continue;
    }

    if (c === "*" || c === "_") {
      let run = 1;
      while (s[i + run] === c) run++;
      const avant = s[i - 1];
      const apres = s[i + run];
      const peutOuvrir = run <= 3 && !estEspace(apres) && (c === "*" || !estMot(avant));
      if (peutOuvrir && prof < PROFONDEUR_INLINE_MAX) {
        const f = fermetureEmphase(s, cache, ctx, i, run, c);
        if (f) {
          vider();
          const enfants = inline(s.slice(i + run, f.finContenu), prof + 1, dansLien, ctx);
          out.push(run === 1 ? { type: "italique", enfants } : run === 2 ? { type: "gras", enfants } : { type: "gras", enfants: [{ type: "italique", enfants }] });
          i = f.suite;
          continue;
        }
      }
      tampon += s.slice(i, i + run);
      i += run;
      continue;
    }

    if ((c === "h" || c === "H") && !dansLien && (i === 0 || !estMot(s[i - 1])) && s[i - 1] !== "<" && !(s[i - 1] === "(" && s[i - 2] === "]")) {
      const apercu = s.slice(i, i + 8).toLowerCase();
      const ls = apercu.startsWith("https://") ? 8 : apercu.startsWith("http://") ? 7 : 0;
      if (ls > 0 && ctx.budget > 0) {
        let j = i + ls;
        const limiteJ = Math.min(n, i + URL_LONGUEUR_MAX + 1);
        while (j < limiteJ && !estEspace(s[j]) && s[j] !== "<") j++;
        ctx.budget -= j - i;
        const tropLongue = j - i > URL_LONGUEUR_MAX;
        let fin = j;
        let ouvrantes = 0;
        let fermantes = 0;
        for (let k = i + ls; k < j; k++) {
          if (s[k] === "(") ouvrantes++;
          else if (s[k] === ")") fermantes++;
        }
        while (fin > i + ls) {
          const ch = s[fin - 1];
          if (".,;:!?*_~'\"".includes(ch)) fin--;
          else if (ch === ")" && fermantes > ouvrantes) {
            fermantes--;
            fin--;
          } else break;
        }
        const url = s.slice(i, fin);
        if (!tropLongue && fin > i + ls && urlSure(url)) {
          vider();
          out.push(...lienOuTexte(url, [{ type: "texte", texte: url }]));
          i = fin;
          continue;
        }
      }
    }

    tampon += c;
    i++;
  }
  vider();
  return out;
}

/** Analyse le markdown « en ligne » (gras, italique, code, liens…). Ne lève jamais d'exception. */
export function parserInline(texte: string): InlineMarkdown[] {
  if (typeof texte !== "string" || texte === "") return [];
  try {
    return inline(texte, 0, false, { budget: BUDGET_PAR_CARACTERE * texte.length + 20_000 });
  } catch {
    return [{ type: "texte", texte }];
  }
}

// ── Blocs ─────────────────────────────────────────────────────

const PROFONDEUR_BLOCS_MAX = 8;
const RE_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const RE_TITRE = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const RE_HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const RE_MARQUEUR = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*)$/;
const RE_CITATION = /^ {0,3}>/;
const RE_SEP_CELLULE = /^:?-+:?$/;

const estVide = (l: string): boolean => /^\s*$/.test(l);

function indentation(l: string): number {
  let c = 0;
  for (let k = 0; k < l.length; k++) {
    if (l[k] === " ") c++;
    else if (l[k] === "\t") c += 4;
    else break;
  }
  return c;
}

function retirerIndent(l: string, n: number): string {
  let c = 0;
  let k = 0;
  while (k < l.length && c < n) {
    if (l[k] === " ") {
      c++;
      k++;
    } else if (l[k] === "\t") {
      if (c + 4 <= n) {
        c += 4;
        k++;
      } else return " ".repeat(c + 4 - n) + l.slice(k + 1);
    } else break;
  }
  return l.slice(k);
}

function ouvertureCode(l: string): { car: string; longueur: number; langage: string } | null {
  const m = RE_FENCE.exec(l);
  if (!m) return null;
  const info = m[2].trim();
  if (m[1][0] === "`" && info.includes("`")) return null;
  const espace = info.search(/\s/);
  return { car: m[1][0], longueur: m[1].length, langage: espace < 0 ? info : info.slice(0, espace) };
}

function fermetureCode(l: string, car: string, longueur: number): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(l);
  return !!m && m[1][0] === car && m[1].length >= longueur;
}

/** Plafonds des tableaux : colonnes, lignes rendues, caractères par cellule. L'excédent est tronqué (jamais rendu). */
const TABLEAU_COLONNES_MAX = 20;
const TABLEAU_LIGNES_MAX = 200;
const TABLEAU_CELLULE_MAX = 2000;

/** Découpe une ligne de tableau en cellules ; s'arrête après `max` cellules (coût borné, quelle que soit la ligne). */
function cellules(ligne: string, max = TABLEAU_COLONNES_MAX + 1): string[] {
  let s = ligne.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const res: string[] = [];
  let cur = "";
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (c === "\\" && s[k + 1] === "|") {
      cur += "|";
      k++;
    } else if (c === "|") {
      res.push(cur.trim());
      cur = "";
      if (res.length >= max) return res;
    } else if (cur.length <= TABLEAU_CELLULE_MAX) cur += c;
  }
  res.push(cur.trim());
  return res;
}

function alignementsSeparateur(ligne: string): AlignementMarkdown[] | null {
  if (!ligne.includes("|") || !ligne.includes("-")) return null;
  const cs = cellules(ligne);
  const res: AlignementMarkdown[] = [];
  for (const c of cs) {
    if (!RE_SEP_CELLULE.test(c)) return null;
    const g = c.startsWith(":");
    const d = c.endsWith(":");
    res.push(g && d ? "centre" : d ? "droite" : "gauche");
  }
  return res;
}

function debutTableau(lignes: string[], k: number): AlignementMarkdown[] | null {
  if (k + 1 >= lignes.length || !lignes[k].includes("|")) return null;
  const al = alignementsSeparateur(lignes[k + 1]);
  if (!al) return null;
  return cellules(lignes[k]).length === al.length ? al : null;
}

function debutDeBloc(lignes: string[], k: number): boolean {
  const l = lignes[k];
  return (
    ouvertureCode(l) !== null ||
    RE_TITRE.test(l) ||
    RE_HR.test(l) ||
    RE_CITATION.test(l) ||
    RE_MARQUEUR.test(l) ||
    debutTableau(lignes, k) !== null
  );
}

function paragrapheBrut(lignes: string[]): BlocMarkdown[] {
  const texte = lignes.map((l) => l.trim()).filter(Boolean).join("\n");
  return texte ? [{ type: "paragraphe", inline: [{ type: "texte", texte }] }] : [];
}

function blocs(lignes: string[], prof: number, ctx: ContexteInline): BlocMarkdown[] {
  if (prof > PROFONDEUR_BLOCS_MAX) return paragrapheBrut(lignes);
  const res: BlocMarkdown[] = [];
  const n = lignes.length;
  let i = 0;
  while (i < n) {
    const l = lignes[i];
    if (estVide(l)) {
      i++;
      continue;
    }

    const ouv = ouvertureCode(l);
    if (ouv) {
      const contenu: string[] = [];
      let k = i + 1;
      let ferme = false;
      while (k < n) {
        if (fermetureCode(lignes[k], ouv.car, ouv.longueur)) {
          ferme = true;
          k++;
          break;
        }
        contenu.push(lignes[k]);
        k++;
      }
      res.push({ type: "code", langage: ouv.langage, contenu: contenu.join("\n"), ouvert: !ferme });
      i = k;
      continue;
    }

    const t = RE_TITRE.exec(l);
    if (t && t[2] !== undefined && t[2].trim() !== "") {
      const texte = t[2].replace(/[ \t]+#+[ \t]*$/, "").trim();
      res.push({ type: "titre", niveau: t[1].length as 1 | 2 | 3 | 4 | 5 | 6, inline: inline(texte, 0, false, ctx) });
      i++;
      continue;
    }

    if (RE_HR.test(l)) {
      res.push({ type: "separateur" });
      i++;
      continue;
    }

    if (RE_CITATION.test(l)) {
      const interieur: string[] = [];
      let k = i;
      while (k < n && RE_CITATION.test(lignes[k])) {
        interieur.push(lignes[k].replace(/^ {0,3}> ?/, ""));
        k++;
      }
      res.push({ type: "citation", blocs: blocs(interieur, prof + 1, ctx) });
      i = k;
      continue;
    }

    const al = debutTableau(lignes, i);
    if (al) {
      // Colonnes, lignes et cellules plafonnées (troncature) ; une ligne courte reste courte (pas de remplissage).
      const colonnes = Math.min(al.length, TABLEAU_COLONNES_MAX);
      const entetes = cellules(l).slice(0, colonnes).map((c) => inline(c, 0, false, ctx));
      const rangees: InlineMarkdown[][][] = [];
      let k = i + 2;
      while (k < n && !estVide(lignes[k]) && lignes[k].includes("|")) {
        if (rangees.length < TABLEAU_LIGNES_MAX && ctx.budget > 0) {
          const cs = cellules(lignes[k]).slice(0, colonnes);
          rangees.push(cs.map((c) => inline(c, 0, false, ctx)));
        }
        k++;
      }
      res.push({ type: "tableau", alignements: al.slice(0, colonnes), entetes, lignes: rangees });
      i = k;
      continue;
    }

    const mq = RE_MARQUEUR.exec(l);
    if (mq) {
      const base = indentation(mq[1]);
      const ordonnee = /\d/.test(mq[2][0]);
      const debut = ordonnee ? parseInt(mq[2], 10) : 1;
      const elements: ElementListeMarkdown[] = [];
      let k = i;
      while (k < n) {
        const m = RE_MARQUEUR.exec(lignes[k]);
        if (!m || RE_HR.test(lignes[k]) || indentation(m[1]) > base || /\d/.test(m[2][0]) !== ordonnee) break;
        const premiere = m[3] ?? "";
        k++;
        const suite: string[] = [];
        let vides = 0;
        while (k < n) {
          const x = lignes[k];
          if (estVide(x)) {
            vides++;
            k++;
          } else if (indentation(x) > base) {
            for (; vides > 0; vides--) suite.push("");
            suite.push(x);
            k++;
          } else break;
        }
        let minimum = Infinity;
        for (const x of suite) if (!estVide(x)) minimum = Math.min(minimum, indentation(x));
        const interieur = [premiere, ...suite.map((x) => (estVide(x) ? "" : retirerIndent(x, Number.isFinite(minimum) ? minimum : 0)))];
        elements.push({ blocs: blocs(interieur, prof + 1, ctx) });
      }
      res.push({ type: "liste", ordonnee, debut, elements });
      i = k;
      continue;
    }

    // Paragraphe : lignes contiguës jusqu'à une ligne vide ou un nouveau bloc.
    const brutes: string[] = [l];
    let k = i + 1;
    while (k < n && !estVide(lignes[k]) && !debutDeBloc(lignes, k)) {
      brutes.push(lignes[k]);
      k++;
    }
    const texte = brutes.map((x, idx) => (idx === brutes.length - 1 ? x.trim() : x.trimStart())).join("\n");
    res.push({ type: "paragraphe", inline: inline(texte, 0, false, ctx) });
    i = k;
  }
  return res;
}

/** Analyse un texte markdown (éventuellement tronqué) en blocs. Ne lève jamais d'exception. */
export function parserMarkdown(texte: string): BlocMarkdown[] {
  if (typeof texte !== "string" || texte === "") return [];
  try {
    const lignes = texte.replace(/\r\n?/g, "\n").split("\n");
    return blocs(lignes, 0, { budget: BUDGET_PAR_CARACTERE * texte.length + 20_000 });
  } catch {
    return [{ type: "paragraphe", inline: [{ type: "texte", texte }] }];
  }
}
