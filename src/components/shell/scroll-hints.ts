/** Reste-t-il du contenu au-dessus ou au-dessous de la zone visible ? (testé dans scroll-hints.test.ts) */
export function scrollHints({ scrollTop, clientHeight, scrollHeight }: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
  // 1 px de tolérance : les hauteurs sont fractionnaires quand l'affichage est agrandi.
  return { top: scrollTop > 1, bottom: scrollHeight - clientHeight - scrollTop > 1 };
}
