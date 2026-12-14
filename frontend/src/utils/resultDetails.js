/**
 * The result details line of the shared spec (epic 6.1): `<verb> in <N> s · <provider> · <model>`,
 * e.g. `Translated in 28 s · Synthetic · syn:small:text`. The time is the server's `elapsed_ms`;
 * the page never times a call itself.
 */

/** One decimal under 10 s, whole seconds from 10 s, `under 1 s` below one. */
export const formatElapsed = (ms) => {
  if (ms < 1000) return 'under 1 s';
  const tenths = Math.round(ms / 100) / 10;
  return tenths < 10 ? `${tenths.toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
};

/**
 * The line for a translation answer, or a file report (`model`, `provider`, `elapsed_ms`,
 * `cached`). A cached answer says `from cache` and no time; a provider of null (a custom
 * `LLM_BASE_URL`) is left out; an answer with no time (history saved before `elapsed_ms`)
 * keeps the older `Translated with <model>`. Empty when no model was called.
 */
export const resultDetails = (result, verb = 'Translated') => {
  if (!result?.model) return '';
  const rest = [result.provider, result.model].filter(Boolean).join(' · ');
  if (result.cached) return `from cache · ${rest}`;
  if (typeof result.elapsed_ms !== 'number') return `${verb} with ${rest}`;
  return `${verb} in ${formatElapsed(result.elapsed_ms)} · ${rest}`;
};
