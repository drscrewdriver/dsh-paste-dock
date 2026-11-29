/**
 * UI-localization entry — optional host `locale` service, Chinese when absent.
 *
 * Same design as dsh-prime-memory: lazily resolve `ctx.get('locale')` with
 * bounded retries (the locale plugin may load after us), register our
 * dictionaries, and expose `tr(key, params?)`. Keys are the Chinese source text
 * (gettext style); a missing key falls back to the key itself, so no bare keys.
 */
import { type LocaleServiceLike, fill, makeTr, registerDictionaries } from './i18n-core'
import { en } from './locales/en'

export * from './i18n-core'

let service: LocaleServiceLike | null = null
let translate: ((key: string, params?: Record<string, unknown>) => string) | null = null
let attempted = false
/** Subscribers waiting for the locale service (may arrive late). */
const pendingListeners = new Set<() => void>()

/** Subscribe to locale readiness/changes (works even before the service exists). */
export function onLocaleChange(cb: () => void): void {
  if (service) {
    service.subscribe(cb)
    return
  }
  pendingListeners.add(cb)
}

/** Stable subscription for React's useSyncExternalStore; also fires on late arrival. */
export function subscribeLocale(cb: () => void): () => void {
  if (service) return service.subscribe(cb)
  pendingListeners.add(cb)
  return () => pendingListeners.delete(cb)
}

/** Install dictionaries into the locale service, with bounded retries. */
export function installLocale(ctx: { get(name: string): unknown }): void {
  if (attempted) return
  attempted = true
  const found = readService(ctx)
  if (found) {
    adopt(found)
    return
  }
  for (const delay of [200, 1000, 3000]) {
    setTimeout(() => {
      if (service) return
      const late = readService(ctx)
      if (late) adopt(late)
    }, delay)
  }
}

function readService(ctx: { get(name: string): unknown }): LocaleServiceLike | null {
  try {
    const svc = ctx.get('locale') as LocaleServiceLike | undefined
    if (svc && typeof svc.register === 'function' && typeof svc.bind === 'function') return svc
  } catch {
    /* service absent: stay Chinese */
  }
  return null
}

/** Current locale service (null until ready) — used by the React subscription. */
export function getLocaleService(): LocaleServiceLike | null {
  return service
}

function adopt(svc: LocaleServiceLike): void {
  // Register and bind are separate try blocks: the namespace is a global
  // singleton, so a second bundle instance may be refused registration but can
  // still bind the dictionaries the first instance registered.
  try {
    registerDictionaries(svc, { en })
  } catch (err) {
    console.warn('[dsh-paste-dock] dictionary registration refused, falling back to bind:', err)
  }
  try {
    translate = makeTr(svc)
    service = svc
    for (const cb of pendingListeners) svc.subscribe(cb)
    for (const cb of pendingListeners) cb()
    pendingListeners.clear()
    console.info(`[dsh-paste-dock] locale ready: ${svc.getSnapshot().active}`)
  } catch (err) {
    console.warn('[dsh-paste-dock] locale bind failed, UI stays Chinese:', err)
  }
}

/** Translate one UI string. Falls back to the Chinese key when untranslated. */
export function tr(key: string, params?: Record<string, unknown>): string {
  if (translate) return translate(key, params)
  return params ? fill(key, params) : key
}
