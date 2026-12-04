// shared.ts — the client half's module-wide state and shared types.
//
// One mutable bag on purpose: the original monolith kept these as module-level
// `let`s, and every split module below reads the same live values (the Settings
// row writes `minChars`, the config RPC flips `chipBadge`, the latches arrive
// from slot renders). A single object survives any bundler's module handling
// with zero live-binding cleverness.

/** Console prefix and module-table id for the web client half. */
export const PACKAGE = 'dsh-paste-dock'

/** FALLBACK ONLY — the host owns the threshold over `pasteStore/getConfig`. */
export const DEFAULT_MIN_CHARS = 500
/**
 * FALLBACK ONLY — byte ceiling for one paste, mirrored from the host's
 * MAX_PASTE_BYTES. The host is authoritative over `pasteStore/getConfig`; this
 * only guards the window before that answer lands. Used by the paste-size
 * pre-check so an oversized chunk is rejected WITHOUT ever being echoed back
 * into the composer (which is what drove memory to 99% in issue #3).
 */
export const DEFAULT_MAX_BYTES = 1024 * 1024
/**
 * The K/M byte-limit grammar lives in `src/size.ts`, not here: the HOST enforces
 * the same ceiling (MAX_PASTE_BYTES_CAP) and prints the same rejection, so one
 * parser shared by both halves is the only way the Settings row's display, its
 * validation and the host cap cannot drift apart. Re-exported so client modules
 * keep importing their constants from one place.
 */
export { MAX_BYTES_CAP, formatByteSize, parseByteSize } from '../size'
/**
 * Independent ceiling for echoing a FAILED paste back into the composer. Even if
 * an operator raises `maxBytes` to 64 MiB, a save failure must never dump tens of
 * millions of UTF-16 code units into the Lexical draft — that is the memory
 * death spiral from issue #3. Above this, the failure toast tells the user the
 * content is still on the clipboard instead of re-inserting it.
 */
export const SAFE_ECHO_CHARS = 1024 * 1024
/**
 * Context-budget notice threshold, in ESTIMATED tokens. A saved paste is only
 * referenced by path in the draft (~0 tokens), but reading that file back into
 * the model is what spends context. Pastes above this estimate get one extra
 * toast so the user knows a big file will eat a slice of the context window.
 * ~10% of a 1M-token window — see estimatePasteTokens for the ratio basis.
 */
export const PASTE_TOKEN_WARN = 100_000
/**
 * O(1) token estimate for that notice. Measured with tiktoken cl100k_base
 * (a proxy for DeepSeek's tokenizer) on 120k-char samples:
 *   - English ~0.19 tokens/char (~5.26 chars/token)
 *   - Chinese ~1.30 tokens/char (CJK-heavy text)
 * A FIXED 512-code-unit sample detects CJK density, so this never walks a
 * multi-megabyte paste — the work is constant regardless of paste length.
 */
export function estimatePasteTokens(text: string): number {
  const sample = Math.min(text.length, 512)
  if (sample === 0) return 0
  let cjk = 0
  for (let i = 0; i < sample; i += 1) {
    const c = text.charCodeAt(i)
    if (
      (c >= 0x3400 && c <= 0x4dbf) ||
      (c >= 0x4e00 && c <= 0x9fff) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0x3040 && c <= 0x30ff) ||
      (c >= 0xac00 && c <= 0xd7af)
    ) {
      cjk += 1
    }
  }
  const ratio = cjk / sample
  const tokensPerChar = 0.19 * (1 - ratio) + 1.3 * ratio
  return Math.round(text.length * tokensPerChar)
}
/** FALLBACK ONLY — same contract as the threshold. */
export const DEFAULT_CHIP_BADGE = true
/** FALLBACK ONLY — same contract as the threshold. */
export const DEFAULT_DOCK = true
/** RPC timeout: pastes must land quickly; failure falls back to raw text. */
export const RPC_TIMEOUT_MS = 15000
/**
 * The startup config fetch is best-effort: never stall the listener. 8000 rather
 * than 5000 because a cold start plus the FIRST RPC of the session measured
 * uncomfortably close to 5s — at 5000 the Settings row regularly lost the race
 * and rendered its failure state on a perfectly healthy host.
 */
export const CONFIG_TIMEOUT_MS = 8000
/**
 * Bound on the chip serializer. It sits ON the paste critical path: by the time
 * we await it the caller has already called preventDefault, so a serializer that
 * never settles leaves the user with no chip, no text and no message. Same order
 * of magnitude as the two bounds above — it is a local call.
 */
export const SERIALIZE_TIMEOUT_MS = 5000

/** One saved paste as the registry (and the dock) see it. */
export interface PasteEntry {
  path: string
  chars?: number
  name: string
  preview: string
}

/** The host's savePaste result, as the wire returns it. */
export interface SavedPasteResult {
  path: string
  chars: number
  bytes?: number
}

/** The composer surface a paste event fired on (textarea or contenteditable). */
export type ComposerTarget = HTMLElement & {
  isContentEditable?: boolean
  setRangeText?: (text: string, start: number, end: number, mode?: string) => void
  value?: string
  selectionStart?: number | null
  selectionEnd?: number | null
}

/** A dsh reference occurrence as the input facade publishes it. */
export interface PasteOccurrence {
  source?: unknown
  ref?: unknown
  offset?: number
  length?: number
}

/** The input facade's state snapshot — draft, revision, reference occurrences. */
export interface InputSnapshot {
  draft?: string
  draftRev?: unknown
  occurrences?: PasteOccurrence[]
}

/** Minimal structural shape of `conversation.input.for(scope)` we rely on. */
export interface InputFacade {
  state?: {
    getSnapshot?: () => InputSnapshot
    subscribe?: (listener: () => void) => () => void
  }
  insertText?: (text: string, span: { start: number; end: number; draftRev?: unknown }) => boolean
  notify?: (level: string, message: string) => void
  occurrences?: PasteOccurrence[]
  [key: string]: unknown
}

/** React as the platform seed word hands it over — present, or degraded. */
export type ReactLike = typeof import('react') | null

/**
 * The cordis plugin context, structurally. The host half calls a typed slice of
 * it; the client half only walks it with probes, so one honest `any` alias here
 * beats a fake interface that would rot with the next dsh line.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type anyCtx = any

// ---- live module state ------------------------------------------------------

export const shared = {
  /** Live threshold the paste listener reads (host authority, fallback above). */
  minChars: DEFAULT_MIN_CHARS,
  /** Live byte ceiling for one paste (host authority, fallback above). */
  maxBytes: DEFAULT_MAX_BYTES,
  /** True: the draft chip renders as the minimal `📄` badge. */
  chipBadge: DEFAULT_CHIP_BADGE,
  /** False: the dock slot renders nothing (saving itself is unaffected). */
  dockEnabled: DEFAULT_DOCK,
  /**
   * True: this plugin intercepts NOTHING. Every paste goes straight to the
   * composer — no file, no chip, no card. The deliberate "leave me alone" switch
   * (deployment-wide), plus Shift for a one-off (see client/index.ts onPaste).
   */
  alwaysRaw: false,
  /** The connection carrier, captured in apply(). */
  connection: null as { rpc?: unknown; isLoopback?: boolean; [key: string]: unknown } | null,
  /** The sessions runtime, captured in apply(). */
  sessions: null as { scope?: unknown; list?: unknown; [key: string]: unknown } | null,
  /** The plugin context, captured in apply() for the dock's facade lookups. */
  ctx: null as anyCtx,
  /** The live better-sidebar service (null whenever it reloads or unloads). */
  betterSidebarService: null as unknown,
  /** NEVER-CLEARED latch: the inject callback passes null on every reload. */
  betterSidebarEverAdopted: false,
  /** The session identity the hint/slot latched (see composer.ts). */
  slotSessionId: null as string | null,
  /** The paired input actions latch (`{ sessionId, actions }`). */
  slotInput: null as { sessionId: string; actions: any } | null,
  /**
   * The last config payload the host CONFIRMED (written by rpc.applyRemoteConfig
   * only when the payload was usable). The Settings row renders from this on its
   * first paint, so a later failed re-read can never leave the row blank when a
   * good value was already known.
   */
  configCache: null as Record<string, unknown> | null,
}

/** The platform seed word: react may be missing — everything degrades. */
export let React: ReactLike = null
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  React = require('react') as ReactLike
} catch (error) {
  console.warn(`[${PACKAGE}] react unavailable — save toasts disabled:`, error)
}
