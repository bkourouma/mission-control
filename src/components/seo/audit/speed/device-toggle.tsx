"use client";

/**
 * Bascule Mobile / Ordinateur. Deux modes :
 * - contrôlé (`onChange`) : groupe de boutons radio, flèches clavier, un seul arrêt de tabulation ;
 * - par adresse (`hrefFor`) : liens de navigation, `aria-current` sur l'appareil affiché, flèches pour déplacer le focus.
 */
import Link from "next/link";
import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { SPEED_DEVICES, SPEED_DEVICE_LABELS, type SpeedDevice } from "@/lib/seo/audit/types-speed";
import { deviceAfterKey } from "./speed-logic";

const ITEM =
  "inline-flex min-h-8 items-center justify-center rounded-md px-3 py-1.5 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10";
const ITEM_ACTIVE = "bg-card font-medium text-foreground shadow-sm";
const GROUP = "inline-flex gap-1 rounded-lg bg-muted/60 p-1";

export function DeviceToggle({
  value,
  onChange,
  hrefFor,
  hrefs,
  label = "Appareil",
  className,
}: {
  value: SpeedDevice;
  /** Mode contrôlé : appelé quand l'appareil change. */
  onChange?: (device: SpeedDevice) => void;
  /** Mode adresse : renvoie le lien de chaque appareil (prioritaire sur `onChange`). */
  hrefFor?: (device: SpeedDevice) => string;
  /** Mode adresse pour une page serveur : un composant client ne reçoit pas de fonction, on passe donc les liens (prioritaires sur `hrefFor`). */
  hrefs?: Record<SpeedDevice, string>;
  label?: string;
  className?: string;
}) {
  const linkOf = hrefs ? (d: SpeedDevice) => hrefs[d] : hrefFor;
  const refs = useRef(new Map<SpeedDevice, HTMLElement>());
  const setRef = (d: SpeedDevice) => (el: HTMLElement | null) => {
    if (el) refs.current.set(d, el);
    else refs.current.delete(d);
  };

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const next = deviceAfterKey(value, e.key);
    if (!next) return;
    e.preventDefault();
    refs.current.get(next)?.focus();
    // Boutons radio : la flèche sélectionne. Liens : elle déplace seulement le focus.
    if (!linkOf) onChange?.(next);
  }

  if (linkOf) {
    return (
      <nav aria-label={label} onKeyDown={onKeyDown} className={cn(GROUP, className)}>
        {SPEED_DEVICES.map((d) => (
          <Link key={d} ref={setRef(d)} href={linkOf(d)} aria-current={d === value ? "page" : undefined} className={cn(ITEM, d === value && ITEM_ACTIVE)}>
            {SPEED_DEVICE_LABELS[d]}
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn(GROUP, className)}>
      {SPEED_DEVICES.map((d) => (
        <button
          key={d}
          ref={setRef(d)}
          type="button"
          role="radio"
          aria-checked={d === value}
          tabIndex={d === value ? 0 : -1}
          onClick={() => onChange?.(d)}
          className={cn(ITEM, d === value && ITEM_ACTIVE)}
        >
          {SPEED_DEVICE_LABELS[d]}
        </button>
      ))}
    </div>
  );
}
