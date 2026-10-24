/** Moteur d'originalité du service : le moteur pur du lot 1 (déterministe, sans E/S). `failures` y vaut toujours [] : le service le remplit. */
import { computeOriginality } from "./engine";
import type { ComputeOriginality } from "./ports";

export const defaultCompute: ComputeOriginality = (input) => computeOriginality(input);
