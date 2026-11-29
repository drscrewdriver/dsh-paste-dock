/**
 * i18n pure logic — dictionary registration, key fallback, placeholder fill.
 * Mirrors dsh-prime-memory's i18n-core.ts so both plugins behave identically
 * on the host's locale service. No React dependency here.
 */

/** This plugin's namespace in the host locale registry. */
export const I18N_NS = 'dsh-paste-dock'

/** Minimal shape of the host's locale service (only what we consume). */
export interface LocaleServiceLike {
  register(ns: string, locale: string, dict: Record<string, string>): unknown
  bind(ns: string): (key: string, params?: Record<string, unknown>) => string
  getSnapshot(): { active: string; revision: number }
  subscribe(fn: () => void): () => void
}

/** Identity map: the Chinese source text IS the key, so zh never falls back to English. */
export function identityOf(dict: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of Object.keys(dict)) out[key] = key
  return out
}

/** Fill `{name}` placeholders; an unprovided placeholder stays visible (never silently dropped). */
export function fill(template: string, params: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name]
    return value === undefined ? whole : String(value)
  })
}

/**
 * Register dictionaries with the locale service. zh is derived from the en key
 * set as an identity map, so Chinese users are never hijacked onto the English
 * fallback chain.
 */
export function registerDictionaries(
  svc: LocaleServiceLike,
  dicts: { en: Record<string, string> } & Record<string, Record<string, string>>,
): void {
  svc.register(I18N_NS, 'zh', identityOf(dicts.en))
  for (const [locale, dict] of Object.entries(dicts)) svc.register(I18N_NS, locale, dict)
}

/** Lookup + placeholder fill; an unknown key returns the key itself (Chinese source). */
export function makeTr(
  svc: LocaleServiceLike,
): (key: string, params?: Record<string, unknown>) => string {
  const bound = svc.bind(I18N_NS)
  return (key, params) => {
    const text = bound(key)
    return params ? fill(text, params) : text
  }
}
