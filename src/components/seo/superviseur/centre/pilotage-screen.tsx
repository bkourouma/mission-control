/** Placeholder : rempli par le lot C1. */
import { Gauge } from "lucide-react";
import { EmptyState } from "@/components/seo/ui/empty-state";

export function PilotageScreen() {
  return (
    <EmptyState
      icon={Gauge}
      title="Le pilotage sera bientôt disponible"
      description="Cet écran réunira l'état du superviseur et de ses automatisations. Vous le retrouverez ici dès sa mise en service."
    />
  );
}
