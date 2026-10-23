/** Feuille de style du rapport. Seules des couleurs déjà validées (#rrggbb) y sont injectées. */

export interface StyleColors {
  /** Couleur des titres (texte lisible sur blanc). */
  title: string;
  /** Couleur principale (filets, courbes). */
  primary: string;
  /** Couleur d'accent (mises en valeur). */
  accent: string;
}

export function buildStyles(c: StyleColors): string {
  return `
:root{--title:${c.title};--primary:${c.primary};--accent:${c.accent};--text:#111827;--muted:#4b5563;--line:#e5e7eb;--good:#15803d;--bad:#b91c1c}
@page{size:A4;margin:16mm 14mm 20mm}
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;background:#fff;color:var(--text);font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:10.5pt;line-height:1.45;font-variant-numeric:tabular-nums}
.page{max-width:182mm;margin:0 auto;padding:8mm 0}
h1,h2,h3{color:var(--title);line-height:1.25;margin:0 0 3mm;break-after:avoid;page-break-after:avoid}
h1{font-size:18pt}h2{font-size:14pt}h3{font-size:12pt}
.heading{margin-top:6mm}
p{margin:0 0 3mm}
.preview{background:#fef3c7;color:#78350f;border:1px solid #f59e0b;border-radius:2mm;padding:2mm 4mm;margin-bottom:5mm;font-weight:600;text-align:center;break-inside:avoid}
.report-head{border-bottom:2px solid var(--primary);padding-bottom:4mm;margin-bottom:6mm;break-inside:avoid}
.brand{display:flex;align-items:center;gap:3mm;margin-bottom:3mm}
.brand img{max-height:14mm;max-width:50mm;object-fit:contain}
.brand-name{font-size:11pt;font-weight:600;color:var(--muted)}
.report-title{font-size:20pt;font-weight:700;line-height:1.2;color:var(--title);margin:0 0 2mm}
.report-meta{color:var(--muted);font-size:9.5pt;margin:0}
.report-meta strong{color:var(--text)}
.summary{border-left:1.2mm solid var(--accent);background:#f9fafb;padding:3mm 4mm;margin-bottom:6mm;break-inside:avoid}
.summary h2{margin-bottom:2mm}
.summary ul{margin:0;padding-left:5mm}
.summary li{margin-bottom:1.2mm}
.note{color:var(--muted);font-style:italic;font-size:9.5pt;margin:2mm 0 0}
.block{margin:0 0 6mm;break-inside:avoid;page-break-inside:avoid}
.block-head{break-after:avoid;page-break-after:avoid;margin-bottom:2.5mm}
.block-title{font-size:12pt;font-weight:700;color:var(--title);margin:0}
.block-sub{font-size:8.5pt;color:var(--muted);margin:0.5mm 0 0}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin:0 0 6mm}
.grid .block{margin:0}
.metric{border:1px solid var(--line);border-top:1mm solid var(--accent);border-radius:2mm;padding:3mm}
.metric .block-title{font-size:10pt}
.metric-value{font-size:20pt;font-weight:700;line-height:1.2;margin:1.5mm 0 1mm;color:var(--text)}
.metric-change{font-size:9.5pt;font-weight:600;margin:0}
.metric-change.good{color:var(--good)}.metric-change.bad{color:var(--bad)}.metric-change.neutral{color:var(--muted)}
.metric-prev{font-size:8.5pt;color:var(--muted);font-weight:400}
table{width:100%;border-collapse:collapse;font-size:9.5pt}
thead{display:table-header-group}
th{background:#f3f4f6;color:var(--text);text-align:left;font-weight:600;padding:1.5mm 2mm;border-bottom:2px solid var(--primary)}
td{padding:1.5mm 2mm;border-bottom:1px solid var(--line);overflow-wrap:anywhere;word-break:break-word}
tr{break-inside:avoid;page-break-inside:avoid}
th.num,td.num{text-align:right;white-space:nowrap}
.chart{display:block;width:100%;height:auto}
.legend{list-style:none;margin:2mm 0 0;padding:0;display:flex;flex-wrap:wrap;gap:1mm 5mm;font-size:9pt}
.legend li{display:flex;align-items:center;gap:1.5mm;overflow-wrap:anywhere}
.legend .sw{display:inline-block;width:3mm;height:3mm;border-radius:0.6mm;flex:none}
.legend .val{color:var(--muted)}
.bars{list-style:none;margin:0;padding:0}
.bar-row{display:grid;grid-template-columns:42% 1fr 18mm;gap:2mm;align-items:center;margin-bottom:1.6mm;font-size:9.5pt;break-inside:avoid}
.bar-label{overflow-wrap:anywhere}
.bar-track{background:#f3f4f6;border-radius:1mm;height:4mm;overflow:hidden}
.bar-fill{display:block;height:100%;background:var(--primary);border-radius:1mm}
.bar-val{text-align:right;font-weight:600}
.donut-wrap{display:flex;align-items:center;gap:6mm}
.donut-wrap svg{width:46mm;height:46mm;flex:none}
.donut-wrap .legend{flex-direction:column;flex-wrap:nowrap;margin:0;gap:1.2mm}
.report-foot{margin-top:8mm;padding-top:2mm;border-top:1px solid var(--line);color:var(--muted);font-size:8.5pt;text-align:center}
.block-image{text-align:center}
.block-image img{max-width:100%;max-height:90mm}
@media print{
.page{padding:0}
.report-foot{position:fixed;left:0;right:0;bottom:-14mm;margin:0;background:#fff}
}
`.trim();
}
