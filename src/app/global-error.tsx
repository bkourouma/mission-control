"use client";

import { CSSProperties, useSyncExternalStore } from "react";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import "./globals.css";

/** Même choix que l'application : thème mémorisé, sinon sombre ; « Système » (ou mémoire illisible) suit l'appareil. */
function prefersDark(): boolean {
  let stored: string | null = "system";
  try {
    stored = window.localStorage.getItem("theme");
  } catch {
    // Stockage bloqué : on suit l'appareil.
  }
  if (stored === "light") return false;
  if (stored === "system") return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  return true;
}

const subscribe = () => () => {};

// Les polices de l'application sont chargées par le layout, absent ici : repli sur celles de l'appareil.
const FONTS = { "--font-geist-sans": "system-ui", "--font-geist-mono": "ui-monospace" } as CSSProperties;

/** Dernier recours, quand le layout racine lui-même échoue : cette page remplace tout le document. */
export default function GlobalError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const dark = useSyncExternalStore(subscribe, prefersDark, () => true);
  return (
    <html lang="fr" className={dark ? "dark" : undefined} style={FONTS} suppressHydrationWarning>
      <body className="min-h-dvh bg-background text-foreground antialiased">
        <title>Erreur · Mission Control</title>
        <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))]">
          <h1 className="sr-only">Mission Control</h1>
          <ErrorState
            title="L'application n'a pas pu s'afficher"
            description="Réessayez dans un instant. Si le problème continue, rechargez la page d'accueil."
            onRetry={() => retry()}
            action={
              // Lien classique voulu : un rechargement complet repart d'un état propre.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a href="/" className={buttonVariants({ variant: "ghost" })}>
                Retour à l&apos;accueil
              </a>
            }
          />
        </main>
      </body>
    </html>
  );
}
