import { ComingSoon } from "@/components/seo/ui/coming-soon";

/** Encart commun des écrans squelettes du chantier « seo-positions » : ce que l'écran contiendra une fois terminé. */
export function UnderConstruction({ description }: { description: string }) {
  return <ComingSoon title="Cet écran est en cours de construction" description={description} className="max-w-none" />;
}
