/**
 * Kit d'interface du module SEO : un seul point d'entrée.
 * Chaque composant garde sa propre directive "use client" (DataTable, PeriodPicker, TrendChart sont des composants
 * client ; les autres s'utilisent aussi dans un composant serveur).
 */
export { ComingSoon } from "./coming-soon";
export { DataTable, type DataColumn, type DataTableProps } from "./data-table";
export { DeltaBadge } from "./delta-badge";
export { EmptyState } from "./empty-state";
export { InfoTip } from "./info-tip";
export { KpiCard } from "./kpi-card";
export { PeriodPicker, type PeriodPickerProps } from "./period-picker";
export { SectionHeader } from "./section-header";
export { Sparkline } from "./sparkline";
export { Tabs, panelId, tabId, tabPanelProps, useTabIds, type TabItem } from "./tabs";
export { TrendChart } from "./trend-chart";

// Logique pure (utilisable partout, testée)
export { deltaDirection, deltaTone, relativeChange, type DeltaDirection, type DeltaTone } from "./delta";
export {
  formatCount,
  formatDecimal,
  formatDelta,
  formatLongDate,
  formatPercent,
  formatPosition,
  formatShortDate,
  formatSignedNumber,
  formatSignedPercent,
  pointsUnit,
} from "./format";
export { SEO_CHART_VARS, seoChartColor } from "./palette";
export { SCOPE_NOTE_TEXT, ScopeNote, scopeNoteText } from "./scope-note";
