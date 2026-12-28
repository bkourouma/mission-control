"use client";

import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useId, useSyncExternalStore, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const OPTIONS: { value: string; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Clair", icon: Sun },
  { value: "dark", label: "Sombre", icon: Moon },
  { value: "system", label: "Système", icon: Monitor },
];

const subscribe = () => () => {};

/** Choix enregistré, ou `undefined` au rendu serveur et pendant l'hydratation (le serveur ne connaît pas localStorage). */
function useThemeChoice() {
  const { theme, setTheme } = useTheme();
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  return { choice: hydrated ? theme : undefined, setTheme };
}

type ThemeToggleProps = {
  /** `compact` : bouton icône ouvrant un menu. `segmented` : les trois choix côte à côte, pleine largeur (icônes seules sous 16 rem). */
  variant?: "compact" | "segmented";
  className?: string;
} & Pick<ComponentProps<typeof DropdownMenuContent>, "side" | "align">; // placement du menu, variante `compact` seulement

/** Choix du thème : Clair, Sombre ou Système (suit l'appareil). */
export function ThemeToggle({ variant = "compact", ...props }: ThemeToggleProps) {
  return variant === "segmented" ? <SegmentedToggle className={props.className} /> : <CompactToggle {...props} />;
}

function CompactToggle({ className, side, align = "end" }: Omit<ThemeToggleProps, "variant">) {
  const { choice, setTheme } = useThemeChoice();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="Changer le thème" title="Changer le thème" className={cn("pointer-coarse:size-11", className)} />}
      >
        {/* L'icône suit la classe du thème : juste dès le premier affichage, sans attendre l'hydratation. */}
        <Sun className="dark:hidden" aria-hidden />
        <Moon className="hidden dark:block" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="w-40">
        <DropdownMenuRadioGroup value={choice} onValueChange={setTheme} aria-label="Thème">
          {OPTIONS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value} closeOnClick className="pointer-coarse:min-h-11">
              <Icon aria-hidden />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SegmentedToggle({ className }: { className?: string }) {
  const { choice, setTheme } = useThemeChoice();
  const name = useId(); // deux sélecteurs peuvent coexister (barre latérale et menu mobile)
  return (
    <fieldset className={cn("@container grid w-full min-w-0 grid-cols-3 gap-0.5 rounded-lg bg-muted p-0.5", className)}>
      <legend className="sr-only">Thème</legend>
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <label
          key={value}
          title={label}
          className="relative flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors select-none hover:text-foreground has-checked:bg-popover has-checked:text-foreground has-checked:shadow-sm dark:has-checked:bg-accent has-focus-visible:outline-2 has-focus-visible:outline-ring pointer-coarse:h-11"
        >
          <input
            type="radio"
            name={name}
            value={value}
            checked={choice === value}
            onChange={() => setTheme(value)}
            className="absolute inset-0 cursor-pointer appearance-none rounded-md outline-none"
          />
          <Icon className="size-3.5 shrink-0" aria-hidden />
          {/* Sous 16 rem (barre latérale), « Système » serait tronqué : on ne garde que l'icône, le libellé reste lu. */}
          <span className="sr-only @[16rem]:not-sr-only">{label}</span>
        </label>
      ))}
    </fieldset>
  );
}
