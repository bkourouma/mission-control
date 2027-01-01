/**
 * Position d'un mot-clé sur les DEUX appareils (« Desktop 4 · Mobile 1 ») : les relevés mobile et desktop peuvent différer fortement
 * (ex. 4 contre 1, 51 contre 23) et l'écran ne montre qu'une série à la fois ; ce libellé rend l'écart visible. PUR.
 */
import { NOT_RANKED_LABEL, RANK_DEVICES, RANK_DEVICE_BADGE_LABELS, type RankDevice } from "@/lib/seo/rank-types";

interface DevicePosition {
  device: RankDevice;
  /** Faux = aucun relevé de cet appareil. */
  checked: boolean;
  /** null = hors top 100 (si `checked`). */
  position: number | null;
  /** Libellé d'un relevé incertain (« Non confirmé »…). */
  positionNote?: string;
}

/** « 4 », « Hors top 100 » (jamais « >100 » ni « 100 ») ou « pas relevé ». */
export function positionText(position: number | null, checked = true, note?: string): string {
  if (!checked) return "pas relevé";
  return position === null ? (note ?? NOT_RANKED_LABEL) : String(position);
}

/**
 * « Desktop 4 · Mobile 1 » : toujours Desktop puis Mobile (ordre stable, quel que soit l'appareil affiché), chaque côté valant un rang,
 * « Hors top 100 » ou « pas relevé ». Chaîne vide si l'autre appareil n'est pas fourni.
 */
export function devicesComparisonLabel(current: DevicePosition, other: DevicePosition | null | undefined): string {
  if (!other || other.device === current.device) return "";
  const byDevice = new Map<RankDevice, DevicePosition>([[current.device, current], [other.device, other]]);
  return RANK_DEVICES.map((d) => {
    const p = byDevice.get(d);
    return p ? `${RANK_DEVICE_BADGE_LABELS[d]} ${positionText(p.position, p.checked, p.positionNote)}` : null;
  })
    .filter((x): x is string => x !== null)
    .join(" · ");
}
