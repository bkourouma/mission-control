/**
 * Nombre de dollars au format français (virgule), sans le symbole : 4 décimales sous 0,01 $ (0,0066), 3 au-delà ; les zéros
 * finaux sont retirés jusqu'à `minDecimals`.
 */
export function formatUsdNumber(value: number, minDecimals: 2 | 3 = 3): string {
  const size = Math.abs(value);
  let text = value.toFixed(size > 0 && size < 0.01 ? 4 : 3);
  while (text.endsWith("0") && text.length - text.indexOf(".") - 1 > minDecimals) text = text.slice(0, -1);
  return text.replace(".", ",");
}
