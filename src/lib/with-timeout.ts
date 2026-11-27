export class TimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} didn't respond within ${Math.round(ms / 1000)} s`);
    this.name = "TimeoutError";
  }
}

/**
 * Rejects if `promise` hasn't settled after `ms`. Some browser AI APIs never
 * settle when the model service is missing (e.g. in headless Chromium).
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(what, ms)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
