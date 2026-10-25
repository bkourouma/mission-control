/**
 * Lecture des pages à débit limité : 4 lectures en parallèle au plus et au moins `delayMs` entre deux DÉPARTS de lecture.
 * Une erreur de lecture donne un résultat d'échec (message français borné, sans secret) au lieu de lever.
 */
import { HttpError } from "@/lib/http";
import { FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import { readSitePage, type ReadPage } from "@/lib/seo/writing/page-reader";

export const READ_ERROR_MAX_CHARS = 300;
export const DEFAULT_READ_DELAY_MS = 250;
export const DEFAULT_READ_CONCURRENCY = 4;
const GENERIC_READ_ERROR = "Lecture impossible : une erreur inattendue est survenue.";

export type ReadOutcome =
  | { url: string; index: number; ok: true; page: ReadPage }
  | { url: string; index: number; ok: false; error: string };

export interface RateLimitedReaderOptions {
  readPage?: (url: string, domain: string) => Promise<ReadPage>;
  delayMs?: number;
  concurrency?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ReadAllOptions {
  /** Contrôlé avant chaque lecture (et après l'attente du débit) : vrai = plus aucune lecture ne démarre. */
  isCanceled?: () => boolean;
  /** Appelé dès qu'une page est lue (ou en échec), dans l'ordre d'arrivée. */
  onResult?: (outcome: ReadOutcome) => void;
}

export interface RateLimitedReader {
  /** Lit les adresses ; les pages non lues à cause d'une annulation sont absentes du résultat (triées par position). */
  readAll(urls: string[], domain: string, options?: ReadAllOptions): Promise<ReadOutcome[]>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Message d'échec en français, borné, sans trace ni détail interne. */
export function describeReadError(err: unknown): string {
  const raw = err instanceof HttpError || err instanceof FetchGuardError ? err.message : GENERIC_READ_ERROR;
  const clean = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() || GENERIC_READ_ERROR;
  return clean.length > READ_ERROR_MAX_CHARS ? `${clean.slice(0, READ_ERROR_MAX_CHARS - 1)}…` : clean;
}

export function createRateLimitedReader(options: RateLimitedReaderOptions = {}): RateLimitedReader {
  const readPage = options.readPage ?? ((url: string, domain: string) => readSitePage(url, domain));
  const delayMs = Math.max(0, options.delayMs ?? DEFAULT_READ_DELAY_MS);
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_READ_CONCURRENCY));
  const sleep = options.sleep ?? defaultSleep;

  return {
    async readAll(urls, domain, opts = {}) {
      const isCanceled = opts.isCanceled ?? (() => false);
      const outcomes: ReadOutcome[] = [];
      let next = 0;
      let departed = false;
      // Chaîne des départs : chaque départ attend le précédent, puis `delayMs`.
      let gate: Promise<void> = Promise.resolve();

      const waitForSlot = (): Promise<void> => {
        const slot = gate.then(async () => {
          if (departed) await sleep(delayMs);
          departed = true;
        });
        gate = slot.catch(() => undefined);
        return slot;
      };

      const worker = async (): Promise<void> => {
        for (;;) {
          if (isCanceled() || next >= urls.length) return;
          const index = next++;
          const url = urls[index];
          await waitForSlot();
          if (isCanceled()) return;
          let outcome: ReadOutcome;
          try {
            outcome = { url, index, ok: true, page: await readPage(url, domain) };
          } catch (err) {
            outcome = { url, index, ok: false, error: describeReadError(err) };
          }
          outcomes.push(outcome);
          opts.onResult?.(outcome);
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, () => worker()));
      return outcomes.sort((a, b) => a.index - b.index);
    },
  };
}
