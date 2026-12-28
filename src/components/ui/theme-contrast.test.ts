import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Contrastes des jetons de couleur (WCAG 2.2 AA) dans les deux thèmes, calculés depuis globals.css.
 * Tableau complet des ratios : `CONTRAST_TABLE=1 npx vitest run src/components/ui/theme-contrast.test.ts`.
 */
const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8").replace(/\r\n/g, "\n");
const css = read("src/app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");

type Vars = Record<string, string>;
type Rgb = [number, number, number];
type Rgba = { rgb: Rgb; alpha: number };
type ThemeName = "clair" | "sombre";

/** Réunit les déclarations de tous les blocs de premier niveau portant exactement ce sélecteur. */
function block(source: string, selector: string): Vars {
  const vars: Vars = {};
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const [, body] of source.matchAll(new RegExp(`^${escaped} \\{([^{}]*)\\}`, "gm"))) {
    for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[name] = value.trim();
  }
  return vars;
}

const palette: Vars = Object.fromEntries(
  [...read("node_modules/tailwindcss/theme.css").matchAll(/--(color-[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]),
);
const light = block(css, ":root");
const dark = block(css, ".dark");
const THEMES: Record<ThemeName, Vars> = {
  clair: { ...palette, ...light, ...block(css, ":root:not(.dark)") },
  sombre: { ...palette, ...light, ...dark },
};

const encode = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const decode = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const clamp = (x: number) => Math.min(1, Math.max(0, x));

function oklchToSrgb(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ].map((x) => encode(clamp(x))) as Rgb;
}

const num = (raw: string) => (raw.endsWith("%") ? parseFloat(raw) / 100 : parseFloat(raw));

function color(theme: ThemeName, token: string): Rgba {
  let value: string | undefined = THEMES[theme][token];
  for (let alias; value && (alias = /^var\(--([\w-]+)\)$/.exec(value)); ) value = THEMES[theme][alias[1]];
  const m = /^oklch\(([\d.]+%?) ([\d.]+) ([\d.]+|none)(?: \/ ([\d.]+%?))?\)$/.exec(value ?? "");
  if (!m) throw new Error(`Jeton --${token} absent ou illisible en thème ${theme} : ${value}`);
  return { rgb: oklchToSrgb(num(m[1]), Number(m[2]), m[3] === "none" ? 0 : Number(m[3])), alpha: m[4] ? num(m[4]) : 1 };
}

const over = ({ rgb, alpha }: Rgba, under: Rgb): Rgb => rgb.map((x, i) => x * alpha + under[i] * (1 - alpha)) as Rgb;
const luminance = (rgb: Rgb) => 0.2126 * decode(rgb[0]) + 0.7152 * decode(rgb[1]) + 0.0722 * decode(rgb[2]);
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

type Pair = { theme: ThemeName; label: string; ratio: number; min: number };
const pairs: Pair[] = [];

/** `fg` posé sur `surface`, avec au besoin une teinte intermédiaire (`text-ok bg-ok/15` posé sur une carte). */
function pair(theme: ThemeName, fg: string, surface: string, min: number, tint?: [token: string, alpha: number]) {
  const base = color(theme, surface).rgb;
  const under = tint ? over({ rgb: color(theme, tint[0]).rgb, alpha: tint[1] }, base) : base;
  const label = `${fg} / ${tint ? `${tint[0]} ${Math.round(tint[1] * 100)} % sur ` : ""}${surface}`;
  pairs.push({ theme, label, ratio: contrast(over(color(theme, fg), under), under), min });
}

const PAGE_SURFACES = ["background", "card", "surface-raised", "popover", "surface-sunken", "muted", "sidebar"];
const HIGHLIGHTS = ["secondary", "accent", "sidebar-accent"];
const STATUS = ["primary", "urgent", "high", "ok", "info", "success", "warning", "destructive"];
/** Teintes de la palette Tailwind écrites en dur dans des écrans non migrés : [texte, aplat, opacité la plus forte rencontrée]. */
const LEGACY: [text: string, tint: string, alpha: number][] = [
  ...["violet", "sky", "emerald", "amber", "rose", "cyan", "lime", "pink", "indigo", "slate", "red"].map(
    (hue): [string, string, number] => [`color-${hue}-300`, `color-${hue}-500`, 0.15],
  ),
  ...["lime", "yellow", "orange", "red", "fuchsia"].map((hue): [string, string, number] => [`color-${hue}-300`, `color-${hue}-400`, 0.15]),
  ["color-amber-200", "color-amber-500", 0.15],
  ["color-sky-400", "color-sky-500", 0.1],
  ["compat-text-amber-500", "color-amber-500", 0.15],
  ["compat-text-amber-600", "color-amber-500", 0.1],
  ["compat-text-emerald-600", "color-emerald-500", 0.15],
  ["compat-text-blue-500", "color-blue-500", 0.1],
  ["compat-text-purple-500", "color-purple-500", 0.1],
];

for (const theme of ["clair", "sombre"] as const) {
  for (const surface of [...PAGE_SURFACES, ...HIGHLIGHTS]) {
    for (const fg of ["foreground", "muted-foreground", ...STATUS]) pair(theme, fg, surface, 4.5);
  }
  for (const surface of PAGE_SURFACES) {
    for (const fg of STATUS) pair(theme, fg, surface, 4.5, [fg, 0.15]);
  }
  // Compteurs (bg-primary/20) et bouton destructif survolé (bg-destructive/20).
  for (const surface of ["background", "card", "popover"]) {
    for (const fg of ["primary", "destructive"]) pair(theme, fg, surface, 4.5, [fg, 0.2]);
  }
  for (const surface of ["card", "popover", "secondary", "muted", "accent", "primary", "destructive", "success", "warning"]) {
    pair(theme, surface === "muted" ? "muted-foreground" : `${surface}-foreground`, surface, 4.5);
  }
  for (const name of ["sidebar-foreground", "sidebar-accent-foreground"]) pair(theme, name, name.replace("-foreground", ""), 4.5);
  pair(theme, "sidebar-primary-foreground", "sidebar-primary", 4.5);
  for (const surface of ["background", "card"]) {
    pair(theme, "input", surface, 3);
    pair(theme, "ring", surface, 3);
    pair(theme, "primary-foreground", surface, 4.5, ["primary", 0.8]); // bouton principal survolé
    for (const [fg, alpha] of [["foreground", 0.5], ["muted-foreground", 0.3]] as const) {
      pair(theme, fg, surface, 4.5, ["input", alpha]); // champ rempli (bg-input/30) et bouton survolé (bg-input/50)
    }
    pair(theme, "foreground", surface, 4.5, ["selection", color(theme, "selection").alpha]);
  }
  // Fonds de champ réels (grep "bg-input/") : /30 au repos, /35 au survol en sombre, composés sur les surfaces des formulaires.
  for (const surface of ["background", "card", "popover"]) {
    for (const fg of ["foreground", "muted-foreground"]) {
      for (const alpha of [0.3, 0.35]) pair(theme, fg, surface, 4.5, ["input", alpha]);
    }
  }
  // Compteurs : barre latérale (ligne active comprise : sidebar-accent), puces, cartes, menus. /20 : existants ; /12 : à préférer.
  for (const surface of ["sidebar", "sidebar-accent", "background", "card", "popover"]) {
    for (const alpha of [0.2, 0.12]) pair(theme, "primary", surface, 4.5, ["primary", alpha]);
  }
  pair(theme, "ring", "sidebar", 3);
  for (let i = 1; i <= 5; i++) pair(theme, `chart-${i}`, "card", 3);
}
for (const [text, tint, alpha] of LEGACY) {
  for (const surface of ["background", "card"]) {
    pair("clair", text, surface, 4.5);
    pair("clair", text, surface, 4.5, [tint, alpha]);
  }
}

/** Simulation de Machado, Oliveira et Fernandes (2009), sévérité 1, en RVB linéaire. */
const COLOR_BLINDNESS = {
  protanopie: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutéranopie: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};

function oklab([r, g, b]: number[]): number[] {
  const root = (x: number) => Math.cbrt(Math.max(0, x));
  const l = root(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = root(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = root(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Plus petit écart perçu (OKLab × 100) entre deux séries quelconques. */
function worstSeparation(theme: ThemeName, matrix?: number[][]): number {
  const labs = [1, 2, 3, 4, 5].map((i) => {
    const linear = color(theme, `chart-${i}`).rgb.map(decode);
    return oklab(matrix ? matrix.map((row) => row.reduce((sum, k, j) => sum + k * linear[j], 0)) : linear);
  });
  let worst = Infinity;
  labs.forEach((a, i) => labs.slice(i + 1).forEach((b) => (worst = Math.min(worst, 100 * Math.hypot(...a.map((x, k) => x - b[k]))))));
  return worst;
}

const toHex = (rgb: Rgb) => `#${rgb.map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;

if (process.env.CONTRAST_TABLE) {
  for (const { theme, label, ratio, min } of pairs) console.log(`${theme}\t${label}\t${ratio.toFixed(2)}\t(min ${min})`);
}

describe.each(["clair", "sombre"] as const)("thème %s", (theme) => {
  it.each([4.5, 3])("respecte le contraste minimal de %s:1", (min) => {
    const failures = pairs.filter((p) => p.theme === theme && p.min === min && p.ratio < min).map((p) => `${p.label} = ${p.ratio.toFixed(2)}`);
    expect(failures).toEqual([]);
  });

  it("étage les surfaces du creux au popover", () => {
    const steps = ["surface-sunken", "background", "card", "surface-raised", "popover"].map((s) => luminance(color(theme, s).rgb));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(new Set(steps).size).toBe(steps.length);
  });

  it("garde les cinq couleurs de graphique distinctes, y compris pour les daltoniens", () => {
    expect(worstSeparation(theme)).toBeGreaterThanOrEqual(15);
    for (const matrix of Object.values(COLOR_BLINDNESS)) expect(worstSeparation(theme, matrix)).toBeGreaterThanOrEqual(8);
  });

  it("donne à la barre du navigateur la couleur du fond de page", () => {
    expect(THEMES[theme]["browser-chrome"]).toBe(toHex(color(theme, "background").rgb));
  });
});

it("définit chaque jeton de couleur dans les deux thèmes", () => {
  expect(Object.keys(dark).sort()).toEqual(Object.keys({ ...light, ...block(css, ":root:not(.dark)") }).filter((k) => k !== "radius" && !k.startsWith("color-")).sort());
});

/** Classes de texte clair en dur, sans variante `dark:`, que le filet du thème clair ne couvrirait pas. */
it("ne laisse aucune classe de texte clair en dur hors du filet de compatibilité", () => {
  const net = block(css, ":root:not(.dark)");
  const card = color("clair", "card").rgb;
  const missing = new Set<string>();
  for (const file of globSync("src/**/*.{ts,tsx}", { cwd: process.cwd() })) {
    if (file.includes(".test.")) continue;
    for (const [, prefix, hue, shade] of read(file).matchAll(/(?<![\w-])(dark:)?text-([a-z]+)-(200|300|400|500|600)\b/g)) {
      if (prefix || !(`color-${hue}-${shade}` in palette)) continue;
      if (contrast(color("sombre", `color-${hue}-${shade}`).rgb, card) >= 4.5) continue; // nuance d'origine déjà lisible
      if (!(`color-${hue}-${shade}` in net) && !(`compat-text-${hue}-${shade}` in net)) missing.add(`${file} : text-${hue}-${shade}`);
    }
  }
  expect([...missing]).toEqual([]);
});
