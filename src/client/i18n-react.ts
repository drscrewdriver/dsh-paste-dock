/**
 * React subscription for locale changes — separate file so i18n.ts stays
 * React-free (pure node tests can import the translation logic).
 */
import * as React from 'react'
import { getLocaleService, subscribeLocale } from './i18n'

/** Subscribe once at the root; the root re-render refreshes all descendant tr() text. */
export function useLocaleRevision(): number {
  return React.useSyncExternalStore(
    subscribeLocale,
    () => getLocaleService()?.getSnapshot().revision ?? 0,
    () => 0,
  )
}
