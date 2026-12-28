import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/app-shell";
import { Providers } from "@/components/providers";
import { THEME_COLOR_SCRIPT } from "@/components/ui/theme-color-script";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Mission Control", template: "%s · Mission Control" },
  description: "Tableau de bord centralisé : emails multi-comptes, OpenClaw, WhatsApp et projets.",
  robots: { index: false, follow: false }, // outil privé : jamais indexé
  applicationName: "Mission Control",
  icons: { apple: "/pwa-icon/180" },
  // « Ajouter à l'écran d'accueil » : s'ouvre en plein écran, comme une appli (iPhone : via ces métadonnées ; Android : via manifest.ts).
  // Barre d'état iPhone en « default » : la page commence dessous et iOS accorde la couleur du texte. « black-translucent » impose un texte blanc, illisible en thème clair.
  appleWebApp: { capable: true, title: "Mission Control", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

// Pas de `themeColor` ici : une balise écrite par le serveur ne connaît pas le thème choisi (voir THEME_COLOR_SCRIPT).
export const viewport: Viewport = { colorScheme: "dark light", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning : next-themes pose la classe du thème sur <html> avant l'hydratation.
    <html lang="fr" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_COLOR_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
