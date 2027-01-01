"use client";

import { useQuery } from "@tanstack/react-query";
import { FileText, Globe, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { CommandDialog } from "@/components/ui/command";
import { api } from "@/lib/api-client";
import { NAV_ICONS } from "./nav-icons";
import { PALETTE_MARKER } from "./shortcut";
import { paletteEntries, type PaletteIcon, type PaletteSite } from "./palette-entries";

const ICONS: Record<PaletteIcon, LucideIcon> = { ...NAV_ICONS, page: FileText, site: Globe, light: Sun, dark: Moon, system: Monitor };

/** Recherche rapide : aller à une page, un site, ou changer de thème. */
export function CommandPalette({ pathname, open, onOpenChange }: { pathname: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { setTheme } = useTheme();
  // Les sites ne sont lus qu'à l'ouverture de la palette.
  const sites = useQuery({ queryKey: ["shell", "seo-sites"], queryFn: () => api<{ sites: PaletteSite[] }>("/api/seo/sites"), enabled: open });

  const items = paletteEntries({ pathname, sites: sites.data?.sites }).map(({ icon, href, theme, ...entry }) => {
    const Icon = ICONS[icon];
    return {
      ...entry,
      icon: <Icon />,
      onSelect: () => {
        if (theme) setTheme(theme);
        else if (href) {
          router.push(href);
          // Vers le contenu de la page choisie. CommandDialog ne transmet pas `finalFocus` : on déplace le focus
          // après la sélection, et Base UI ne le reprend pas s'il est déjà sorti du dialogue.
          setTimeout(() => document.getElementById("contenu")?.focus({ preventScroll: true }), 0);
        }
      },
    };
  });

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Recherche rapide"
      // Repère de la palette parmi les dialogues ouverts (garde de Ctrl+K).
      className={PALETTE_MARKER}
      label="Rechercher une page ou un site"
      placeholder="Aller à une page, un site…"
      emptyMessage={sites.isError ? "Aucun résultat. La liste des sites n'a pas pu être chargée : fermez puis rouvrez la recherche." : "Aucun résultat. Essayez un autre mot."}
      loading={open && sites.isLoading}
      items={items}
    />
  );
}
