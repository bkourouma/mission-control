import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** Termes techniques des colonnes de l'explorateur, expliqués en une phrase. */
export const COLUMN_GLOSSARY: ReadonlyArray<{ term: string; text: string }> = [
  { term: "Indexable", text: "La page peut apparaître dans les résultats de Google. Elle ne l'est pas si elle est bloquée (noindex, erreur, redirection ou canonique vers une autre page)." },
  { term: "URL canonique", text: "L'adresse que vous désignez comme « la version officielle » d'une page, pour éviter que Google traite des doublons comme des pages différentes." },
  { term: "Balise meta robots / X-Robots-Tag", text: "Consignes données aux moteurs de recherche page par page, par exemple « noindex » (ne pas afficher cette page dans Google) ou « nofollow » (ne pas suivre ses liens)." },
  { term: "Bloquée par robots.txt", text: "Le fichier robots.txt de votre site interdit aux robots de visiter cette page : elle n'a donc pas pu être analysée." },
  { term: "Profondeur", text: "Nombre de clics nécessaires pour atteindre la page depuis l'accueil. Au-delà de 3 ou 4 clics, une page est plus difficile à découvrir pour Google." },
  { term: "Hreflang", text: "Indique à Google quelle version d'une page (langue ou pays) montrer à quel visiteur." },
  { term: "Données structurées (JSON-LD)", text: "Informations cachées dans la page (produit, avis, adresse…) qui permettent à Google d'afficher des résultats enrichis." },
  { term: "Contenu mixte", text: "Une page sécurisée (https) qui charge encore un élément non sécurisé (http) : les navigateurs peuvent le bloquer." },
  { term: "LinkRank interne", text: "Note d'importance d'une page selon les liens internes qui pointent vers elle : plus elle est élevée, plus la page est mise en avant dans votre site." },
  { term: "Images au format ancien", text: "Nombre d'images de la page en JPEG, PNG ou GIF. Les formats récents (WebP, AVIF) pèsent moins lourd et accélèrent l'affichage de la page." },
  { term: "Images sans largeur ou sans hauteur", text: "Nombre d'images dont la largeur ou la hauteur n'est pas indiquée dans la page (il suffit qu'une des deux manque). Sans elles, le contenu « saute » pendant le chargement, ce qui gêne la lecture." },
  { term: "Impressions et clics (28 j)", text: "Nombre de fois où la page est apparue dans les résultats de Google, et nombre de visites obtenues, sur les 28 derniers jours disponibles dans Search Console. « — » signifie que la page n'y figure pas." },
];

/** Aide repliable « Que veulent dire ces colonnes ? » (accessible au clavier, sans JavaScript). */
export function ColumnGlossary({ className }: { className?: string }) {
  return (
    <details className={cn("group rounded-xl border border-border bg-card px-3 py-2 text-sm", className)}>
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
        Que veulent dire ces colonnes ?
      </summary>
      <dl className="mt-2 grid gap-x-4 gap-y-2 pb-1 text-xs sm:grid-cols-2">
        {COLUMN_GLOSSARY.map((g) => (
          <div key={g.term}>
            <dt className="font-medium text-foreground">{g.term}</dt>
            <dd className="text-muted-foreground">{g.text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
