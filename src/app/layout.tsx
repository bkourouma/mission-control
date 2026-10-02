import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/app-shell";
import { Providers } from "@/components/providers";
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
  appleWebApp: { capable: true, title: "Mission Control", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: "#14161f", colorScheme: "dark", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}>
      <body className="min-h-full">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
