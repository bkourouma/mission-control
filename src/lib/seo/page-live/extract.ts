/**
 * Extraction d'une page HTML pour la lecture « page en ligne » : titre, meta, canonique, robots, titres H1-H3, texte visible,
 * liens internes. Fonction pure (aucun réseau, aucune base), qui ne lève jamais d'exception.
 *
 * Les balises de référencement (title, meta description, canonical, robots, X-Robots-Tag, noindex) viennent de `extractHtml`
 * du robot d'audit, pour ne pas dupliquer sa logique. Un second passage htmlparser2 en flux (aucun arbre DOM) lit les titres,
 * le texte visible et les ancres. Tout le texte renvoyé est TIERS (venu du site) : jamais une consigne.
 */
import { Parser } from "htmlparser2";
import { extractHtml } from "../audit/crawl-html";
import { createUrlNormalizer } from "../audit/crawl-url";
import { LIENS_INTERNES_MAX, TEXTE_VISIBLE_MAX, type LienSortant, type PageExtraite } from "./types";

const TITRE_MAX_CAR = 200;
const BORNES_TITRES = { h1: 10, h2: 30, h3: 30 } as const;
const ANCRE_MAX = 120;
const ANCRE_TAMPON_MAX = 600;
const TITRE_TAMPON_MAX = 1_000;

/** Contenus qui ne sont pas du texte visible. */
const BALISES_IGNOREES = new Set(["script", "style", "noscript", "template", "svg", "head"]);
/** Éléments « en ligne » : ils ne séparent pas les mots. Tous les autres insèrent une espace. */
const BALISES_EN_LIGNE = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "em", "font", "i", "kbd", "label", "mark", "q", "s", "small", "span", "strong",
  "sub", "sup", "time", "u", "var",
]);
const SCHEMAS_IGNORES = /^(?:javascript|mailto|tel|sms|data):/i;
const MOT_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

const compacter = (s: string): string => s.replace(/\s+/g, " ").trim();

const couper = (s: string, max: number): string => (s.length <= max ? s : Array.from(s).slice(0, max).join(""));

/** Nom d'hôte sans « www. », en minuscules : deux hôtes équivalents donnent la même clé. */
function cleHote(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
}

function pageVide(): PageExtraite {
  return {
    title: null, metaDescription: null, canonical: null, metaRobots: null, xRobotsTag: null, noindex: false,
    h1: [], h2: [], h3: [], nombreMots: 0, texte: "", liensInternes: [], liensInternesTotal: 0,
  };
}

type AncreOuverte = { href: string; texte: string; alt: string | null };

/**
 * Extrait la page. `pageUrl` est l'adresse finale (base des liens relatifs, sauf `<base href>`), `headers` les en-têtes de la
 * réponse (X-Robots-Tag). Un document vide ou cassé donne des valeurs vides.
 */
export function extrairePage(html: string, pageUrl: string, headers: Record<string, string> = {}): PageExtraite {
  const res = pageVide();
  const source = typeof html === "string" ? html : "";
  const entetes: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) entetes[k.toLowerCase()] = String(v);

  let hoteSite = "";
  try {
    hoteSite = cleHote(new URL(pageUrl).hostname);
  } catch {
    /* adresse de page illisible : aucun lien ne sera interne */
  }

  // Balises de référencement : on réutilise l'extraction de l'audit.
  try {
    const e = extractHtml({
      html: source,
      pageUrl,
      headers: entetes,
      normalize: createUrlNormalizer({ stripParams: [] }),
      inScope: (url) => {
        try {
          return cleHote(new URL(url).hostname) === hoteSite;
        } catch {
          return false;
        }
      },
    });
    res.title = e.title;
    res.metaDescription = e.metaDescription;
    res.canonical = e.canonical;
    res.metaRobots = e.robotsMeta;
    res.xRobotsTag = e.xRobotsTag;
    res.noindex = e.noindex;
  } catch {
    /* champs vides */
  }

  // Passage en flux : titres, texte visible, ancres.
  let baseUrl = pageUrl;
  let baseVue = false;
  const pileIgnore: boolean[] = [];
  let nbIgnore = 0;
  const morceaux: string[] = [];
  const titres: { h1: string[]; h2: string[]; h3: string[] } = { h1: [], h2: [], h3: [] };
  let titreOuvert: "h1" | "h2" | "h3" | null = null;
  let titreProfondeur = 0;
  let titreTampon = "";
  let ancre: AncreOuverte | null = null;
  const cibles = new Map<string, LienSortant>();

  const ajouterLien = (hrefBrut: string, ancreTexte: string | null): void => {
    const href = hrefBrut.trim();
    if (!href || href.startsWith("#")) return;
    if (SCHEMAS_IGNORES.test(href.replace(/[\u0000- ]/g, ""))) return;
    let u: URL;
    try {
      u = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return;
    if (!hoteSite || cleHote(u.hostname) !== hoteSite) return;
    u.hash = "";
    const cible = u.href;
    const existant = cibles.get(cible);
    if (existant) {
      if (existant.ancre === null && ancreTexte) existant.ancre = ancreTexte;
    } else {
      cibles.set(cible, { url: cible, ancre: ancreTexte });
    }
  };

  const fermerAncre = (): void => {
    if (!ancre) return;
    const a = ancre;
    ancre = null;
    const texte = compacter(a.texte);
    const alt = a.alt ? compacter(a.alt) : "";
    ajouterLien(a.href, texte ? couper(texte, ANCRE_MAX) : alt ? couper(alt, ANCRE_MAX) : null);
  };

  const parser = new Parser(
    {
      onopentag(nom, attrs) {
        // Un <body> ouvert alors qu'un <head> n'a pas été refermé : le texte du corps reste visible.
        if (nom === "body" && nbIgnore > 0) {
          for (let i = 0; i < pileIgnore.length; i++) pileIgnore[i] = false;
          nbIgnore = 0;
        }
        const ignore = BALISES_IGNOREES.has(nom);
        pileIgnore.push(ignore);
        if (ignore) nbIgnore++;
        if (!BALISES_EN_LIGNE.has(nom)) morceaux.push(" ");

        if (nom === "base") {
          if (!baseVue && attrs.href) {
            try {
              const u = new URL(attrs.href.trim(), pageUrl);
              if (u.protocol === "http:" || u.protocol === "https:") {
                baseUrl = u.href;
                baseVue = true;
              }
            } catch {
              /* base illisible : ignorée */
            }
          }
        } else if (nom === "h1" || nom === "h2" || nom === "h3") {
          if (titreOuvert === null && nbIgnore === 0) {
            titreOuvert = nom;
            titreProfondeur = 1;
            titreTampon = "";
          } else if (titreOuvert === nom) {
            titreProfondeur++;
          }
        } else if (nom === "a") {
          fermerAncre();
          if (attrs.href !== undefined) ancre = { href: attrs.href, texte: "", alt: null };
        } else if (nom === "img") {
          if (ancre && ancre.alt === null && attrs.alt && attrs.alt.trim()) ancre.alt = attrs.alt;
        } else if (nom === "area") {
          if (attrs.href !== undefined) {
            const alt = compacter(attrs.alt ?? "");
            ajouterLien(attrs.href, alt ? couper(alt, ANCRE_MAX) : null);
          }
        }
      },
      ontext(data) {
        if (ancre && ancre.texte.length < ANCRE_TAMPON_MAX) ancre.texte += data;
        if (nbIgnore === 0) {
          morceaux.push(data);
          if (titreOuvert !== null && titreTampon.length < TITRE_TAMPON_MAX) titreTampon += data;
        }
      },
      onclosetag(nom) {
        if (pileIgnore.length > 0 && pileIgnore.pop()) nbIgnore--;
        if (!BALISES_EN_LIGNE.has(nom)) morceaux.push(" ");
        if (nom === "a") fermerAncre();
        if (titreOuvert !== null && nom === titreOuvert) {
          titreProfondeur--;
          if (titreProfondeur <= 0) {
            const t = compacter(titreTampon);
            const liste = titres[titreOuvert];
            if (t && liste.length < BORNES_TITRES[titreOuvert]) liste.push(couper(t, TITRE_MAX_CAR));
            titreOuvert = null;
            titreProfondeur = 0;
          }
        }
      },
    },
    { decodeEntities: true },
  );

  try {
    parser.write(source);
    parser.end();
  } catch {
    /* document inexploitable : on garde ce qui a été lu */
  }
  try {
    fermerAncre();
  } catch {
    /* sans effet */
  }

  res.h1 = titres.h1;
  res.h2 = titres.h2;
  res.h3 = titres.h3;

  try {
    const texte = compacter(morceaux.join(""));
    let n = 0;
    MOT_RE.lastIndex = 0;
    const bas = texte.toLowerCase();
    while (MOT_RE.exec(bas) !== null) n++;
    res.nombreMots = n;
    res.texte = texte.length > TEXTE_VISIBLE_MAX ? texte.slice(0, TEXTE_VISIBLE_MAX) : texte;
  } catch {
    /* texte vide */
  }

  const tous = [...cibles.values()];
  res.liensInternesTotal = tous.length;
  res.liensInternes = tous.slice(0, LIENS_INTERNES_MAX);
  return res;
}

