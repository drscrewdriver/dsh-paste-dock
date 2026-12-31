// dsh-paste-dock — host half (scaffolded by create-dsh-plugin tool template,
// extended with a pasteStore Service + save_paste tool).
//
// What the host half does:
//   1. Publishes the `pasteStore` Service with `savePaste(text, sessionId)`.
//      The web client calls it over the existing connection RPC channel
//      (`/api` → typert gateway → strict descriptor in ./typert.host.ts).
//   2. Registers the `save_paste` model tool as the discipline-based fallback:
//      when the user pastes a large chunk, the model (reminded via AGENTS.md
//      or the tool description) persists it and references the file path.
//
// Registration is an EFFECT: ctx.tools.register() auto-disposes on unload.
// Pure ESM ("type": "module"); @deepseek-ai/cordis is a peerDependency —
// the host hands us `ctx` and the Service base class at runtime.
//
import { join, dirname, basename, relative, normalize, isAbsolute } from 'node:path'
import { mkdir, writeFile, readdir, stat, unlink } from 'node:fs/promises'
import z from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

// Plugin display name, shown in loader diagnostics.
export const name = 'dsh-paste-dock'

/**
 * Internal result of one saved paste, exactly as `savePasteTo` produces it. It
 * carries the absolute path for the host's own bookkeeping; everything crossing a
 * boundary is narrowed first — {@link publicPasteRef} for the model-facing tool
 * output, {@link wirePasteRef} for the browser's RPC result.
 */
export interface SavePasteResult {
  /** Workspace-relative path, forward slashes: pastes/20260815-103000.txt */
  path: string
  /** Absolute filesystem path the file was written to. Host-side only. */
  absolutePath: string
  /** UTF-8 byte length of the written text. */
  bytes: number
  /**
   * Length in UTF-16 code units (`String.prototype.length`) — NOT bytes, NOT
   * grapheme clusters: one emoji (a surrogate pair) counts as 2, one CJK char as 1.
   * The unit is frozen on purpose: this number is rendered into reference lines
   * that already sit in old messages, so changing it would silently restate them.
   */
  chars: number
}

/**
 * The MODEL-facing boundary shape (the `save_paste` tool output). The absolute path
 * stays host-side here: it embeds the machine's user name and directory layout, and
 * the model only needs something it can reference — which is exactly the
 * workspace-relative path the reference line already shows.
 */
export interface SavedPasteRef {
  /** Workspace-relative path, forward slashes: pastes/20260815-103000.txt */
  path: string
  /** UTF-8 byte length of the written text. */
  bytes: number
  /** Length in UTF-16 code units — see {@link SavePasteResult.chars}. */
  chars: number
}

/** Narrow an internal write result to the model-facing shape ({@link SavedPasteRef}). */
export function publicPasteRef(result: SavePasteResult): SavedPasteRef {
  return { path: result.path, bytes: result.bytes, chars: result.chars }
}

/**
 * The BROWSER-facing RPC shape: the boundary fields plus the absolute path, which
 * the client must pass to third-party file APIs. The sidebar's editor refuses
 * relative paths (`requireAbsolute` → 400 "… is not an absolute path"), so a
 * capture opened via [查看] could be READ but never saved back. Deliberately kept
 * out of {@link SavedPasteRef}: this path reaches our own browser half only, never
 * the model's context.
 */
export interface SavedPasteWireRef extends SavedPasteRef {
  /** Absolute filesystem path of the written file (browser half only). */
  absolutePath: string
}

/** Widen a write result to the RPC shape ({@link SavedPasteWireRef}). */
export function wirePasteRef(result: SavePasteResult): SavedPasteWireRef {
  return { ...publicPasteRef(result), absolutePath: result.absolutePath }
}

/** Longest accepted `label` (chars) — keeps names far below path limits. */
export const MAX_LABEL_CHARS = 32

/** `label` charset: ASCII word chars, dash and underscore only (filename-safe). */
const LABEL_PATTERN = /^[A-Za-z0-9_-]+$/

/**
 * Validate a paste `label` for use inside a filename. Whitelist-only, so a label
 * can never inject a path separator, a drive letter, a dot-directory or an
 * extension. Throws a descriptive error on any violation; never rewrites
 * silently, so the caller always sees the bad input.
 */
export function sanitizeLabel(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error(`label must be a non-empty ASCII string (got ${JSON.stringify(raw)})`)
  }
  if (raw.length > MAX_LABEL_CHARS) {
    throw new Error(
      `label too long: ${raw.length} chars exceeds the ${MAX_LABEL_CHARS}-char limit (got ${JSON.stringify(raw)})`,
    )
  }
  if (!LABEL_PATTERN.test(raw)) {
    throw new Error(`label may only contain [A-Za-z0-9_-] (got ${JSON.stringify(raw)})`)
  }
  return raw
}

/**
 * Windows-safe timestamp filename: `20260815-103000.txt`, or
 * `20260815-103000-<label>.txt` when a label is given. The label is
 * re-validated here — the write path never trusts an upstream check alone.
 */
export function pasteFilename(now: Date = new Date(), label?: string): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
  const t = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${String(now.getMilliseconds()).padStart(3, '0')}`
  return label === undefined ? `${d}-${t}.txt` : `${d}-${t}-${sanitizeLabel(label)}.txt`
}

/** Default max UTF-8 bytes a single paste may occupy (1 MiB). */
export const MAX_PASTE_BYTES = 1024 * 1024

/** Hard ceiling for the configurable `maxBytes` (64 MiB). */
export const MAX_PASTE_BYTES_CAP = 64 * 1024 * 1024

/**
 * Resolve the configured `maxBytes`: `undefined` falls back to the default,
 * anything else must be a positive integer within the hard ceiling. Throws on
 * violation so the caller decides (boot logs it, then falls back to default).
 */
export function resolveMaxBytes(raw: unknown): number {
  if (raw === undefined) return MAX_PASTE_BYTES
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new Error(`maxBytes must be an integer (got ${JSON.stringify(raw)})`)
  }
  if (raw <= 0) {
    throw new Error(`maxBytes must be positive (got ${raw})`)
  }
  if (raw > MAX_PASTE_BYTES_CAP) {
    throw new Error(`maxBytes ${raw} exceeds the ${MAX_PASTE_BYTES_CAP}-byte hard ceiling`)
  }
  return raw
}

/**
 * The byte ceiling as configured RIGHT NOW, with the hard default on an
 * unreadable value. BOTH entry points funnel through this — the RPC service and
 * the model-facing `save_paste` tool — because two independent readings of one
 * knob is how they drift apart (the tool used to pass its boot snapshot, so a
 * config write applied to one path and not the other).
 */
export function liveMaxBytesOf(raw: unknown): number {
  try {
    return resolveMaxBytes(readLiveValue(raw))
  } catch {
    return MAX_PASTE_BYTES
  }
}

/**
 * Resolve one configured boolean flag (`chipBadge`, `dock`): `undefined` falls
 * back to the default, anything else must be exactly `true` or `false`. Throws
 * on violation so the caller decides — the service's flag wrapper catches and
 * falls back, the same contract the numeric knobs have.
 */
export function resolveFlag(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined) return fallback
  if (typeof raw !== 'boolean') {
    throw new Error(`flag must be a boolean (got ${JSON.stringify(raw)})`)
  }
  return raw
}

/**
 * Default large-paste threshold (chars). The HOST owns this number: the web
 * client cannot read the loader row config (dsh never hands a client bundle
 * one — `dsh.client` accepts only platform/inject/external/immediately, and the
 * boot graph carries no config), so it fetches the effective value from us over
 * the RPC instead. One authority, no second default to drift.
 */
export const MIN_CHARS_DEFAULT = 500

/**
 * Composer-draft chip style, on by default: the saved paste renders as the
 * smallest possible atomic badge (`📄`) and the full card (name · char count ·
 * path · remove · open) lives in the dock ABOVE the composer. Turning it off
 * restores the pre-dock label (`文件名 · N 字符`) on the chip itself. Deployment
 * default only — it reaches the browser through `pasteStore/getConfig`, exactly
 * like `minChars`, never through the loader row config.
 */
export const CHIP_BADGE_DEFAULT = true

/** Dock switch (cards above the composer). Same wire path as `chipBadge`. */
export const DOCK_DEFAULT = true

/**
 * Whether THIS schemastery build knows `.volatile()`.
 *
 * dsh 0.1.7 projects plugin settings out of the plugin's own Config, and only a
 * field marked volatile becomes editable there; dsh 0.1.5 ships schemastery 3.18.2,
 * which has no such method at all. Calling it unconditionally would therefore throw
 * while this module LOADS — taking the whole plugin down on the older line. Probe,
 * never assume: the same rule the settings service itself taught us.
 */
const schemaVolatileCapable =
  typeof (z.number() as unknown as { volatile?: unknown }).volatile === 'function'

/** A live-editable number where the running line supports it, an ordinary one where not. */
function liveNumber(defaultValue: number) {
  const schema = z.number().default(defaultValue)
  const box = schema as unknown as { volatile?: () => typeof schema }
  return typeof box.volatile === 'function' ? box.volatile() : schema
}

/**
 * The plugin's own Config — and, on dsh 0.1.7, its settings surface.
 *
 * 0.1.5 let a plugin DECLARE a namespace (`settings.register`) and kept the user's
 * value in dsh's own settings document. 0.1.7 deleted that: it projects a form out
 * of THIS schema, writes the edited field back into the profile patch, and hands
 * the plugin a LIVE box it reads with `.get()`. `minChars` AND `maxBytes` are the
 * two knobs the General rows edit, so both are live; both keep a user layer in
 * the settings document and a deployment layer here (see MAX_BYTES_FIELD).
 */
export const Config = z.object({
  minChars: liveNumber(MIN_CHARS_DEFAULT),
  maxBytes: liveNumber(MAX_PASTE_BYTES),
  // Deployment defaults for the client's two display switches (see the constants
  // above). Ordinary fields on purpose: only `minChars` is user-editable live, and
  // these reach the browser as plain values, not live boxes.
  chipBadge: z.boolean().default(CHIP_BADGE_DEFAULT),
  dock: z.boolean().default(DOCK_DEFAULT),
  // Where pastes land. '' (the default) keeps the historical workspace `pastes/`
  // — the DEFAULT MUST NOT CHANGE. A relative value is a subdirectory of the
  // workspace; an absolute one puts pastes outside it (the reference then carries
  // the absolute path). Ordinary config: a directory is a deployment decision.
  pasteDir: z.string().default(''),
  // Automatic pruning of this plugin's own pastes, in days. 0 (the default) means
  // never delete: removing user files requires an explicit opt-in.
  retainDays: z.number().default(0),
  // Kill switch: when true this plugin intercepts NOTHING — every paste goes
  // straight into the composer, no file, no chip, no dock card. Deliberately NOT
  // volatile: it is a deployment-wide decision, not a per-row toggle someone flips
  // by accident. The one-off escape hatch is the Shift key (see client/index.ts).
  alwaysRaw: z.boolean().default(false),
})

/**
 * Unwrap one config value as it stands right now.
 *
 * A volatile field arrives as a LIVE BOX (`{ get() }`) — that is exactly what makes
 * it editable without remounting the plugin — while 0.1.5 and non-volatile fields
 * arrive as plain values. One unwrapper, so every reader agrees on what it holds.
 */
export function readLiveValue(raw: unknown): unknown {
  if (
    raw !== null &&
    typeof raw === 'object' &&
    typeof (raw as { get?: unknown }).get === 'function'
  ) {
    return (raw as { get: () => unknown }).get()
  }
  return raw
}

/** Effective configuration handed to the web client (`pasteStore/getConfig`). */
export interface PasteStoreConfig {
  /** Char threshold at or above which a paste is captured into a file. */
  minChars: number
  /** UTF-8 byte ceiling for one paste (host-enforced before anything is written). */
  maxBytes: number
  /** Which layer the effective `minChars` came from. */
  minCharsSource: 'user' | 'deployment'
  /** Which layer the effective `maxBytes` came from. */
  maxBytesSource: 'user' | 'deployment'
  /** Deployment default byte ceiling, so the row can say what "reset" returns to. */
  deploymentMaxBytes: number
  /** The deployment default, so the row can say what "reset" returns to. */
  deploymentMinChars: number
  /** False when this deployment has no settings provider, so nothing can be stored. */
  canConfigure: boolean
  /** Composer chip renders as the minimal `📄` badge (false = full label on the chip). */
  chipBadge: boolean
  /** The dock above the composer is enabled. */
  dock: boolean
  /** Kill switch: the client intercepts nothing (see `alwaysRaw` in Config). */
  alwaysRaw: boolean
}

/**
 * One path-addressed edit for `settings.mutate` — the write path that can REMOVE
 * a field (`unset`), which neither a merge `update` nor a wholesale `replace`
 * expresses without collateral damage.
 */
type SettingsPathOpLike =
  { op: 'set'; path: readonly string[]; value: unknown } | { op: 'unset'; path: readonly string[] }

/**
 * The slice of dsh's settings service this plugin uses, typed structurally
 * because `@deepseek-ai/dsh-settings` is not a dependency of this package: the
 * service arrives through the composition, so we only describe what we call.
 *
 * TWO LINES, TWO SHAPES (measured: 0.1.5-rc.x vs 0.1.7-rc.2):
 *   - 0.1.5 — the plugin DECLARES a namespace (`register`) and reads it back (`get`).
 *   - 0.1.7 — `SettingsForms` dropped BOTH: settings are now projected from each
 *     plugin's own Config (fields marked `.volatile()`), and its docs say
 *     "Business plugins read their Config references directly". `update`/`mutate`
 *     survive, with an extra optional `expectedRevision`.
 * Hence `register` and `get` are OPTIONAL, and every call site probes for them.
 * Calling without the probe is a hard TypeError on 0.1.7 — measured, and it took
 * the whole web-client config path down with it.
 */
/**
 * One row of `settings.describe()` — the 0.1.7+ projection of a plugin's Config.
 * `user` is the RAW USER SECTION: a field's presence there marks it
 * user-overridden, and this is the ONLY way 0.1.7 exposes the user layer.
 */
interface SettingsDescriptorLike {
  ns: string
  /** Raw user section, when one exists. Absent (not empty) when the user never wrote. */
  user?: unknown
}

interface SettingsServiceLike {
  register?(ns: string, schema: unknown, options?: { applies?: 'live' | 'restart' }): unknown
  get?(ns: string): unknown
  /** 0.1.7+ only: every namespace this plugin declares, with its raw user section. */
  describe?(): SettingsDescriptorLike[]
  /** 0.1.7 only: per-instance settings-page policy (declining the generated page). */
  configure?(presentation: { auto?: boolean }, owner?: unknown): () => void
  update(ns: string, patch: Record<string, unknown>): Promise<void>
  mutate(ns: string, ops: readonly SettingsPathOpLike[]): Promise<void>
}

/**
 * Read one namespace back through a settings service, or undefined when this
 * deployment cannot read it back at all.
 *
 * The service's mere presence proves nothing: dsh 0.1.7 keeps `SettingsForms`
 * but drops `get` (values are projected out of each plugin's own Config instead),
 * so calling it is a TypeError — measured, and it took `getConfig`, hence the web
 * client's whole config path, down with it.
 */
export function readSettings(
  service: SettingsServiceLike | undefined,
  ns: string,
): Record<string, unknown> | undefined {
  if (service === undefined) return undefined
  // TWO LINES, TWO READ PATHS (measured: 0.1.5-rc.x vs 0.1.7-rc.2):
  //   0.1.5 keeps get(ns);  0.1.7 deleted it and projects the user's override
  //   into descriptor.user. Probing only `get` left the 0.1.7 path unreachable,
  //   so the effective threshold silently reported 'deployment' even right after
  //   a successful save (the value was right, the label was a lie).
  if (typeof service.get === 'function') {
    const value = service.get(ns)
    if (typeof value === 'object' && value !== null) return value as Record<string, unknown>
  }
  if (typeof service.describe === 'function') {
    const rows = service.describe()
    const row = Array.isArray(rows) ? rows.find((candidate) => candidate?.ns === ns) : undefined
    const user = row?.user
    if (typeof user === 'object' && user !== null) return user as Record<string, unknown>
  }
  return undefined
}

/**
 * Settings namespace this plugin owns (`settings.register` requires a lowercase
 * hyphenated identifier). The browser side backs it with a row in dsh's General
 * settings section (`settings.general.item`).
 */
export const PASTE_SETTINGS_NAMESPACE = 'dsh-paste-dock'

/** Field inside {@link PASTE_SETTINGS_NAMESPACE} carrying the user's threshold. */
export const MIN_CHARS_FIELD = 'minChars'

/** Field inside {@link PASTE_SETTINGS_NAMESPACE} carrying the user's byte ceiling. */
export const MAX_BYTES_FIELD = 'maxBytes'

/**
 * Durable user layer, deliberately `required(false)`: an absent field means "the
 * user never overrode this", which is exactly what keeps `cordis.patch.yml` the
 * deployment default instead of being shadowed by a schema default. `maxBytes` is
 * bounded by the same hard ceiling as the plugin config so a hand-edited settings
 * document cannot raise it past {@link MAX_PASTE_BYTES_CAP}.
 */
export const PasteSettingsSchema = z.object({
  [MIN_CHARS_FIELD]: z.natural().min(1).required(false),
  // Integer-ness is enforced by resolveMaxBytes on the write path; schemastery's
  // number schema here only bounds the range so a hand-edited document cannot go
  // past the hard ceiling.
  [MAX_BYTES_FIELD]: z.number().min(1).max(MAX_PASTE_BYTES_CAP).required(false),
})

/**
 * Resolve the configured `minChars`: `undefined` falls back to the default,
 * anything else must be a positive integer. Throws on violation so the caller
 * decides (boot logs it, then falls back to the default) — deliberately the
 * same shape as {@link resolveMaxBytes}.
 */
export function resolveMinChars(raw: unknown): number {
  if (raw === undefined) return MIN_CHARS_DEFAULT
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new Error(`minChars must be an integer (got ${JSON.stringify(raw)})`)
  }
  if (raw <= 0) {
    throw new Error(`minChars must be positive (got ${raw})`)
  }
  return raw
}

/**
 * Combine the two layers: a usable stored value wins, otherwise the deployment
 * value. An unusable value on either side is ignored rather than trusted — the
 * schema already refuses one at the document boundary, but this function stays
 * total so a hand-edited document can never break the paste path.
 */
export function effectiveMinChars(
  stored: unknown,
  deployment: unknown,
): { minChars: number; source: 'user' | 'deployment' } {
  const usable = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value > 0
  if (usable(stored)) return { minChars: stored, source: 'user' }
  return { minChars: usable(deployment) ? deployment : MIN_CHARS_DEFAULT, source: 'deployment' }
}

/**
 * Combine the two `maxBytes` layers with the same user-wins/deployment-fallback
 * rule as {@link effectiveMinChars}, plus the hard ceiling. A hand-edited or
 * stale settings value above the cap is ignored rather than trusted — one
 * oversized ceiling would reintroduce the very memory-exhaustion vector this
 * knob exists to bound.
 */
export function effectiveMaxBytes(
  stored: unknown,
  deployment: unknown,
): { maxBytes: number; source: 'user' | 'deployment' } {
  const usable = (value: unknown): value is number => {
    try {
      return resolveMaxBytes(value) === value
    } catch {
      return false
    }
  }
  if (usable(stored)) return { maxBytes: stored as number, source: 'user' }
  return {
    maxBytes: usable(deployment) ? (deployment as number) : MAX_PASTE_BYTES,
    source: 'deployment',
  }
}

/**
 * Guard against oversized pastes (resource-exhaustion vector): the web client
 * applies its own char floor (the host's effective `minChars`), but the RPC and
 * the model tool can be called with arbitrary text, so the server rejects
 * anything above `maxBytes` BEFORE any file is created. Throws on violation.
 */
export function assertPasteSize(text: string, maxBytes: number = MAX_PASTE_BYTES): void {
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > maxBytes) {
    throw new Error(
      `paste too large: ${bytes} bytes exceeds the ${maxBytes}-byte limit; refusing to write`,
    )
  }
}

/**
 * How many `-n` suffixes to try before a name collision becomes an error the
 * caller can report. Generous enough that no honest workload reaches it, finite
 * so that a directory full of squatting names cannot turn a paste into a hang.
 */
export const MAX_COLLISION_ATTEMPTS = 1000

/**
 * Where one paste lands. `subdir` is workspace-relative; `dir` is absolute.
 */
export type PasteDir = { kind: 'workspace'; subdir: string } | { kind: 'absolute'; dir: string }

/** Upper bound on the configurable retention window (ten years). */
export const MAX_RETAIN_DAYS = 3650

/**
 * Resolve the configured paste directory. Empty/undefined keeps the historical
 * `pastes/` inside the workspace — the DEFAULT MUST NOT CHANGE. A relative value
 * is a subdirectory of the workspace; an absolute one leaves the workspace,
 * which works because the reference then carries the absolute path (dsh's own
 * reference prompt says "relative paths resolve from the workspace root;
 * absolute paths identify files or directories on the host", and the model reads
 * them either way).
 *
 * A `..` escape is refused BY NAME rather than silently clamped: a config typo
 * must be reported, not quietly redirected to some other directory.
 */
export function resolvePasteDir(raw: unknown): PasteDir | undefined {
  if (raw === undefined || raw === '') return undefined
  if (typeof raw !== 'string') {
    throw new Error(`pasteDir must be a string (got ${JSON.stringify(raw)})`)
  }
  const trimmed = raw.trim()
  if (trimmed === '') return undefined
  if (trimmed.split(/[\\/]+/).includes('..')) {
    throw new Error(`pasteDir must not contain '..' (got ${JSON.stringify(raw)})`)
  }
  if (isAbsolute(trimmed)) return { kind: 'absolute', dir: normalize(trimmed) }
  return { kind: 'workspace', subdir: trimmed.replace(/^[\\/]+/, '').replace(/[\\/]+$/, '') }
}

/**
 * Retention in days for automatic pruning. `0` = never delete (the default: the
 * plugin must not remove user files unless explicitly asked). Bounded so a typo
 * cannot mean "delete everything older than a decade".
 */
export function resolveRetainDays(raw: unknown): number {
  if (raw === undefined) return 0
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new Error(`retainDays must be an integer (got ${JSON.stringify(raw)})`)
  }
  if (raw < 0) throw new Error(`retainDays must not be negative (got ${raw})`)
  if (raw > MAX_RETAIN_DAYS) {
    throw new Error(`retainDays ${raw} exceeds the ${MAX_RETAIN_DAYS}-day ceiling`)
  }
  return raw
}

/** File names this plugin is allowed to prune. Anything else is never touched. */
const PASTE_NAME_RE = /^\d{8}-\d{6}\d{3}(-[A-Za-z0-9_-]{1,32})?\.txt$/

/**
 * Delete this plugin's own stale pastes under one directory. Deliberately narrow:
 * only names matching the plugin's timestamp pattern, only files, never recursive,
 * so a user file that happens to share the directory survives. Returns the names
 * removed (for the log line and for tests).
 */
export async function prunePastes(
  dir: string,
  retainDays: number,
  now: Date = new Date(),
): Promise<string[]> {
  if (retainDays <= 0) return []
  const cutoff = now.getTime() - retainDays * 24 * 60 * 60 * 1000
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    // Nothing to prune in a directory the plugin has not written to yet.
    return []
  }
  const removed: string[] = []
  for (const name of entries) {
    if (!PASTE_NAME_RE.test(name)) continue
    const target = join(dir, name)
    try {
      const info = await stat(target)
      if (!info.isFile() || info.mtimeMs >= cutoff) continue
      await unlink(target)
      removed.push(name)
    } catch {
      // A file that vanished or refuses deletion is not worth failing the paste.
    }
  }
  return removed
}

/**
 * Write one paste under `<targetDir>/<timestamp>[-<label>].txt`.
 * Pure standalone function — unit-testable without a booted harness.
 * Same-second collisions append `-<n>` AFTER the label (see the loop below).
 *
 * `dirSpec` selects the directory (see resolvePasteDir); `retainDays > 0` prunes
 * this plugin's own stale pastes in that directory after a successful write.
 */
export async function savePasteTo(
  workspaceDir: string,
  text: string,
  now: Date = new Date(),
  maxBytes: number = MAX_PASTE_BYTES,
  label?: string,
  dirSpec?: PasteDir,
  retainDays: number = 0,
): Promise<SavePasteResult> {
  assertPasteSize(text, maxBytes)
  const targetDir =
    dirSpec?.kind === 'absolute'
      ? dirSpec.dir
      : join(workspaceDir, dirSpec?.kind === 'workspace' ? dirSpec.subdir : 'pastes')
  const rel = pasteFilename(now, label)
  const base = join(targetDir, rel)
  // Private by default: a paste can hold anything the user copied. 0700/0600 are
  // the POSIX answer (Windows ignores `mode`, where the per-user profile ACL
  // already scopes access, so this is additive rather than a behaviour change).
  await mkdir(targetDir, { recursive: true, mode: 0o700 })
  // Atomic exclusive create: EEXIST means another writer (concurrent
  // same-timestamp save, or an existing file) claimed this name first —
  // bump the -n suffix and retry. No check-then-write race window.
  //
  // BOUNDED on purpose: the loop used to be `for (let n = 0; ; n += 1)`, so a
  // directory full of squatters turned every paste into a silent hang. A named
  // cap converts "never finishes" into an error the user can act on.
  let target: string | undefined
  for (let n = 0; n < MAX_COLLISION_ATTEMPTS; n += 1) {
    const candidate = n === 0 ? base : join(targetDir, `${basename(rel, '.txt')}-${n}.txt`)
    try {
      await writeFile(candidate, text, { flag: 'wx', mode: 0o600 })
      target = candidate
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  if (target === undefined) {
    throw new Error(
      `paste: gave up after ${MAX_COLLISION_ATTEMPTS} name collisions for ${rel}; ` +
        'remove or rename the squatters under the paste directory and retry',
    )
  }
  // Prune only after a successful write, and only when the user opted in: this is
  // a bounded scan of THIS directory (never recursive, never another name shape).
  if (retainDays > 0) {
    const removed = await prunePastes(targetDir, retainDays, now)
    if (removed.length > 0) {
      console.log(`[dsh-paste-dock] pruned ${removed.length} paste(s) older than ${retainDays}d`)
    }
  }
  // Inside the workspace the reference stays a RELATIVE path (dsh resolves it from
  // the workspace root, and the dock/sidebar read the same string). Outside it the
  // reference must be ABSOLUTE — a relative one would be resolved against the
  // workspace and point at a file that does not exist.
  const inWorkspace = dirSpec === undefined || dirSpec.kind === 'workspace'
  return {
    path: (inWorkspace ? relative(workspaceDir, target) : target).split('\\').join('/'),
    absolutePath: target,
    bytes: Buffer.byteLength(text, 'utf8'),
    chars: text.length,
  }
}

/** Structural view of the host workspace registry (no dependency needed). */
interface WorkspaceLike {
  path: string
  sessionIds: readonly string[]
}

interface WorkspaceEntryLike {
  path?: string
  defaultEnvironmentId?: string
  sessionIds: readonly string[]
}

interface WorkspaceRegistryLike {
  list(): readonly WorkspaceEntryLike[]
  environments?: {
    mainDirectory?(id: string): string
  }
}

/** The registered workspaces, or undefined when the host exposes no registry. */
export function registeredWorkspaces(ctx: Context): WorkspaceLike[] | undefined {
  const registry = ctx.get('workspaceRegistry') as WorkspaceRegistryLike | undefined
  const entries = registry?.list()
  if (entries === undefined || entries === null) return undefined
  const resolved: WorkspaceLike[] = []
  for (const entry of entries) {
    let path: string | undefined
    if (typeof entry.path === 'string' && entry.path !== '') {
      path = entry.path
    } else {
      const id = entry.defaultEnvironmentId
      if (typeof id === 'string' && id !== '') {
        try {
          const dir = registry?.environments?.mainDirectory?.(id)
          if (typeof dir === 'string' && dir !== '') path = dir
        } catch {
          // An unresolvable v3 environment is not a usable workspace; skip it
          // instead of comparing against a synthetic path.
        }
      }
    }
    if (path === undefined) continue
    // v3 Workspace is a class whose sessionIds lives on a PROTOTYPE getter.
    // Object spread only copies own properties, so { ...entry, path } lost
    // sessionIds and the next .includes() threw TypeError on 0.4.x. Read the
    // getter once, snapshot it into an own array, and skip bad entries instead
    // of inventing a path/session list.
    let sessionIds: string[]
    try {
      const ids = entry.sessionIds
      if (!Array.isArray(ids)) continue
      sessionIds = Array.from(ids)
    } catch {
      continue
    }
    resolved.push({ path, sessionIds })
  }
  return resolved
}

/**
 * Build the refusal error. Deliberately actionable — it states WHY the write was
 * refused, WHICH session was involved, WHICH workspaces are currently registered,
 * and HOW to recover. It never offers a fallback: silently writing into the wrong
 * workspace is worse than a visible failure.
 *
 * The workspaces are named by FOLDER, never by absolute path: this text lands in
 * session output, and a user who pastes it into a public issue would otherwise
 * publish their own machine layout (re-specified 2026-09-29 after the independent
 * privacy review; the folder names still tell the candidates apart).
 */
function workspaceRefusal(reason: string, workspaces: WorkspaceLike[], sessionId?: string): Error {
  const who = sessionId === undefined ? 'this call carried no session id' : `session "${sessionId}"`
  const list = workspaces
    .map((workspace) => {
      const n = workspace.sessionIds.length
      return `  - ${basename(workspace.path)}  (${n} session${n === 1 ? '' : 's'})`
    })
    .join('\n')
  return new Error(
    `[dsh-paste-dock] refusing to save the paste: ${reason} (${who}).\n` +
      `Registered workspaces (${workspaces.length}):\n${list}\n` +
      'How to fix: paste from a session that belongs to one of those workspaces (a session is ' +
      'registered to the workspace it was started in), or start a session for the workspace you ' +
      'want and paste again. Nothing was written.',
  )
}

/**
 * Resolve the workspace directory a session belongs to. STRICT by design:
 *   - session matched to a workspace       → that path
 *   - session given but registered nowhere → throws (refuses to guess)
 *   - no session id, exactly one workspace → that path (unambiguous)
 *   - no session id, several workspaces    → throws (ambiguous)
 *   - no registry / no workspaces          → undefined (nothing to route into)
 * `undefined` therefore means "there is genuinely no workspace to write into";
 * every "could pick the wrong one" case fails loudly with a recovery hint.
 */
export function resolveWorkspaceDir(ctx: Context, sessionId?: string): string | undefined {
  const workspaces = registeredWorkspaces(ctx)
  if (workspaces === undefined || workspaces.length === 0) return undefined
  if (sessionId !== undefined) {
    const owned = workspaces.find((workspace) => workspace.sessionIds.includes(sessionId))
    if (owned !== undefined) return owned.path
    throw workspaceRefusal(
      'this session is not registered to any workspace, and guessing one could write the paste into the wrong project',
      workspaces,
      sessionId,
    )
  }
  if (workspaces.length > 1) {
    throw workspaceRefusal(
      'no session id was available, so the target workspace is ambiguous',
      workspaces,
    )
  }
  return workspaces[0]?.path
}

/** True when `dir` matches one of the registered workspace paths (platform-aware). */
export function isRegisteredWorkspace(dir: string, workspaces: WorkspaceLike[]): boolean {
  const norm = (p: string) => {
    // normalize FIRST, because identity must not depend on spelling: `ws/x`,
    // `ws/./x`, `ws/sub/../x` and `ws//x` all name the same directory, and a
    // legitimate paste would otherwise be refused as "not registered".
    // Deliberately PURE: no filesystem call here, and no symlink resolution —
    // both would change what "registered" means and cost a stat per paste.
    const cleaned = normalize(p)
      .replace(/[\\/]+$/, '')
      .replace(/\\/g, '/')
    return process.platform === 'win32' ? cleaned.toLowerCase() : cleaned
  }
  const target = norm(dir)
  return workspaces.some((workspace) => norm(workspace.path) === target)
}

/** The activation Config this plugin was handed; every field read live, never cached. */
interface PluginConfigLike {
  minChars?: unknown
  maxBytes?: unknown
  chipBadge?: unknown
  dock?: unknown
  /** '' / undefined = the historical workspace `pastes/`; relative = a subdir; absolute = outside. */
  pasteDir?: unknown
  /** 0 = never prune (default). See resolveRetainDays. */
  retainDays?: unknown
  /** true = this plugin stops intercepting every paste (see ALWAYS_RAW_DEFAULT). */
  alwaysRaw?: unknown
}

/**
 * Runtime guards for the two `savePaste` parameters. The wire validates its own
 * callers, but this service is public: a direct (in-process) caller can hand it
 * anything, and both values travel to a filesystem write — `sessionId` decides
 * WHICH workspace directory the paste lands in.
 *
 * Extracted (and exported) so the refusal itself is testable: the service class
 * needs a live cordis context to instantiate, which a unit test does not have.
 */
export function assertPasteCallArgs(text: unknown, sessionId: unknown): void {
  if (typeof text !== 'string') {
    throw new Error(`pasteStore.savePaste: text must be a string (got ${typeof text})`)
  }
  // Same guard for the other parameter: the promise above is about BOTH.
  if (typeof sessionId !== 'string') {
    throw new Error(`pasteStore.savePaste: sessionId must be a string (got ${typeof sessionId})`)
  }
}

/** Host service the web client calls via the connection RPC (`/api`). */
class PasteStoreService extends TypertRemoteService {
  /**
   * The activation config, kept as a REFERENCE on purpose.
   *
   * On 0.1.7 these fields are volatile, so a Settings write reaches us as a new
   * value inside the same box. Resolving a number once at boot is exactly what would
   * make a freshly saved value invisible until the next restart.
   */
  private readonly pluginConfig: PluginConfigLike

  constructor(ctx: Context, config: PluginConfigLike) {
    super(ctx, 'pasteStore')
    this.pluginConfig = config
  }

  /**
   * One numeric knob for THIS call, falling back to the documented default.
   *
   * Silent on purpose: a bad value was already reported once at boot (see `apply`),
   * and this runs on every config read — repeating it there would be spam rather
   * than transparency.
   */
  private knob(raw: unknown, resolve: (value: unknown) => number, fallback: number): number {
    try {
      return resolve(readLiveValue(raw))
    } catch {
      return fallback
    }
  }

  /** The deployment default threshold, as configured right now. */
  private deploymentMinChars(): number {
    return this.knob(this.pluginConfig.minChars, resolveMinChars, MIN_CHARS_DEFAULT)
  }

  /** The deployment default byte ceiling, as configured right now. */
  private deploymentMaxBytes(): number {
    return this.knob(this.pluginConfig.maxBytes, resolveMaxBytes, MAX_PASTE_BYTES)
  }

  /** Where pastes land, as configured right now (see resolvePasteDir). */
  private pasteDir(): PasteDir | undefined {
    try {
      return resolvePasteDir(readLiveValue(this.pluginConfig.pasteDir))
    } catch {
      return undefined
    }
  }

  /** Retention window, as configured right now; 0 means never prune. */
  private retainDays(): number {
    try {
      return resolveRetainDays(readLiveValue(this.pluginConfig.retainDays))
    } catch {
      return 0
    }
  }

  /**
   * The EFFECTIVE byte ceiling right now: the user's Settings value wins over
   * the deployment default in cordis.patch.yml. Every enforcement point (RPC
   * service + model tool) goes through {@link effectiveMaxBytes} so a value
   * saved in Settings applies to the very next paste with no restart.
   *
   * Kept as one authority — a second `liveMaxBytesOf(pluginConfig.maxBytes)`
   * here would silently ignore the user layer and reintroduce the drift this
   * knob was split to remove.
   */
  private maxBytes(): number {
    return this.effectiveMaxBytes().maxBytes
  }

  /** The effective byte ceiling together with the layer it came from. */
  private effectiveMaxBytes(): { maxBytes: number; source: 'user' | 'deployment' } {
    return effectiveMaxBytes(this.settingsValue()?.[MAX_BYTES_FIELD], this.deploymentMaxBytes())
  }

  /**
   * Public read of the same effective ceiling for the `save_paste` tool, which
   * lives in `apply()` and has no service object of its own. One authority — the
   * tool and the RPC service must never enforce two different numbers.
   */
  maxBytesForTool(): number {
    return this.maxBytes()
  }

  /**
   * One boolean switch for THIS call, falling back to its documented default.
   * Same silence contract as {@link knob}: a bad value was reported once at boot.
   */
  private flag(raw: unknown, fallback: boolean): boolean {
    try {
      return resolveFlag(readLiveValue(raw), fallback)
    } catch {
      return fallback
    }
  }

  /** The settings service for this context, or undefined without a provider. */
  private settings(): SettingsServiceLike | undefined {
    return this.ctx.get('settings') as SettingsServiceLike | undefined
  }

  /** The effective threshold right now, together with the layer it came from. */
  private effective(): { minChars: number; source: 'user' | 'deployment' } {
    const stored = this.settingsValue()
    return effectiveMinChars(stored?.[MIN_CHARS_FIELD], this.deploymentMinChars())
  }

  /**
   * The user layer as stored, or undefined when nothing is stored, no provider
   * exists, or the running line has no `get` to read it back with (see
   * `readSettings`). Falling back to the deployment default keeps every paste
   * feature working; the General row reports the situation instead of failing.
   */
  private settingsValue(): Record<string, unknown> | undefined {
    return readSettings(this.settings(), PASTE_SETTINGS_NAMESPACE)
  }

  /**
   * Whether the user can store a preference from the UI — this is what the General
   * row renders as an editable field.
   *
   * A READABLE user layer, not just a write path: the service's mere presence once
   * made the row promise a save whose value the plugin could never read back.
   * Which read path counts differs by line —
   *   - 0.1.5 keeps the user's value and reads it back with `get`, closing the
   *     loop, and needs NO volatile field (dsh keeps the value in its own
   *     settings document);
   *   - 0.1.7+ reads it back with `describe().user`, and can only WRITE because
   *     the field is declared volatile.
   * Requiring `volatile` on both lines would silently disable the row on 0.1.5,
   * where `.volatile()` does not exist at all (see schemaVolatileCapable) — that
   * would be a regression, not a hardening. Anything else (no provider, no
   * `update`, neither read path) leaves the row in its honest "edit
   * cordis.patch.yml" state.
   */
  private canConfigure(): boolean {
    const settings = this.settings()
    if (typeof settings?.update !== 'function') return false
    if (typeof settings.get === 'function') return true
    return typeof settings.describe === 'function' && schemaVolatileCapable
  }

  /** Build the wire payload the browser reads (and re-reads after every write). */
  private config(): PasteStoreConfig {
    const { minChars, source } = this.effective()
    const byte = this.effectiveMaxBytes()
    return {
      minChars,
      maxBytes: byte.maxBytes,
      minCharsSource: source,
      maxBytesSource: byte.source,
      deploymentMaxBytes: this.deploymentMaxBytes(),
      deploymentMinChars: this.deploymentMinChars(),
      canConfigure: this.canConfigure(),
      chipBadge: this.flag(this.pluginConfig.chipBadge, CHIP_BADGE_DEFAULT),
      dock: this.flag(this.pluginConfig.dock, DOCK_DEFAULT),
      alwaysRaw: this.flag(this.pluginConfig.alwaysRaw, false),
    }
  }

  /**
   * The effective configuration, for the web client. This is the ONLY way the
   * threshold reaches the browser: a client bundle never receives the loader row
   * config, so without this call the client would be stuck on its own built-in
   * default and the documented knob would be silently inert. Re-read on every
   * call, so a preference saved in Settings applies without a restart.
   */
  getConfig(): PasteStoreConfig {
    return this.config()
  }

  /**
   * Store the user's threshold, or clear it (`null`). Clearing is a path-addressed
   * `unset` of OUR OWN field: `replace(ns, {})` resets the whole namespace (and
   * would silently drop any field this plugin does not own), while a merge
   * `update` cannot express removal at all. `mutate` is the precise way back to
   * the deployment default.
   */
  async setMinChars(value: number | null): Promise<PasteStoreConfig> {
    const settings = this.settings()
    if (settings === undefined) {
      throw new Error(
        'pasteStore.setMinChars: this deployment has no settings provider, so the preference cannot be stored — set minChars in cordis.patch.yml and restart dsh instead',
      )
    }
    if (value === null) {
      await settings.mutate(PASTE_SETTINGS_NAMESPACE, [{ op: 'unset', path: [MIN_CHARS_FIELD] }])
    } else {
      // Same validation as the row config, so both entry points reject identically.
      await settings.update(PASTE_SETTINGS_NAMESPACE, { [MIN_CHARS_FIELD]: resolveMinChars(value) })
    }
    return this.config()
  }

  /**
   * Store the user's byte ceiling, or clear it (`null`) back to the deployment
   * value. Path-addressed `unset` for the same reason as {@link setMinChars}:
   * it removes exactly our own field, never the whole namespace. Validation goes
   * through {@link resolveMaxBytes}, so the hard ceiling ({@link MAX_PASTE_BYTES_CAP})
   * holds on this write path too — an oversized value is refused, not silently
   * clamped, exactly like the row-config path.
   */
  async setMaxBytes(value: number | null): Promise<PasteStoreConfig> {
    const settings = this.settings()
    if (settings === undefined) {
      throw new Error(
        'pasteStore.setMaxBytes: this deployment has no settings provider, so the preference cannot be stored — set maxBytes in cordis.patch.yml and restart dsh instead',
      )
    }
    if (value === null) {
      await settings.mutate(PASTE_SETTINGS_NAMESPACE, [{ op: 'unset', path: [MAX_BYTES_FIELD] }])
    } else {
      await settings.update(PASTE_SETTINGS_NAMESPACE, { [MAX_BYTES_FIELD]: resolveMaxBytes(value) })
    }
    return this.config()
  }

  /** Save one pasted text chunk into the session workspace's pastes/ dir. */
  async savePaste(text: string, sessionId: string): Promise<SavedPasteWireRef> {
    // Both parameters guarded before anything touches the filesystem — the doc
    // promise is "refuses anything a direct caller hands it", and `sessionId`
    // decides which workspace directory the paste lands in.
    assertPasteCallArgs(text, sessionId)
    const dir = resolveWorkspaceDir(this.ctx, sessionId)
    if (dir === undefined)
      throw new Error('pasteStore: no workspace available to save the paste into')
    // The browser half also gets the absolute path: the sidebar's file API refuses
    // relative ones, so [查看] would open a file it could never save back.
    return wirePasteRef(
      await savePasteTo(
        dir,
        text,
        new Date(),
        this.maxBytes(),
        undefined,
        this.pasteDir(),
        this.retainDays(),
      ),
    )
  }
}

// Wait until the host's tool registry (ctx.tools) is ready before running.
export const inject = ['tools']

export function apply(ctx: Context, config: PluginConfigLike = {}) {
  // An invalid value must never pass silently: log it, then fall back to the
  // default, so a typo in the row config stays visible instead of taking the
  // plugin down. Same shape for both knobs.
  //
  // These locals are the BOOT-TIME REPORT only (this log line). What is ENFORCED
  // is re-read from `config` on every call — both by PasteStoreService (see
  // liveMaxBytesOf / knob) and by the save_paste tool — because on 0.1.7 a
  // Settings write lands in that same config while dsh keeps running.
  let minChars = MIN_CHARS_DEFAULT
  try {
    minChars = resolveMinChars(readLiveValue(config.minChars))
  } catch (error) {
    console.error(
      `[dsh-paste-dock] invalid minChars in config — falling back to ${MIN_CHARS_DEFAULT} chars:`,
      error,
    )
  }
  let maxBytes = MAX_PASTE_BYTES
  try {
    maxBytes = resolveMaxBytes(readLiveValue(config.maxBytes))
  } catch (error) {
    console.error(
      `[dsh-paste-dock] invalid maxBytes in config — falling back to ${MAX_PASTE_BYTES} bytes:`,
      error,
    )
  }
  // Declare the user-preference namespace when this deployment has a settings
  // provider. Deliberately optional: a profile without settings still gets the
  // plugin, it just keeps the cordis.patch.yml value (and the General row says so
  // instead of failing).
  ctx.inject(['settings'], (settingsCtx) => {
    // `settings` is provided by the composition, so the Cordis Context type does
    // not carry it; the cast only names the slice we call (SettingsServiceLike).
    const settings = (settingsCtx as unknown as { settings: SettingsServiceLike }).settings
    // dsh 0.1.7 dropped `register`: it projects settings from each plugin's own
    // Config instead, so there is nothing left to declare here. Probe, never assume.
    if (typeof settings.register === 'function') {
      settings.register(PASTE_SETTINGS_NAMESPACE, PasteSettingsSchema, { applies: 'live' })
    }
    // 0.1.7 generates a settings page for every entry that HAS volatile fields.
    // Ours has its own General row (which writes through this very service), so it
    // declines the generated duplicate. The disposer rides the child's effects —
    // the official shape.
    const configure = settings.configure?.bind(settings)
    if (configure !== undefined) {
      settingsCtx.effect(() => configure({ auto: false }, ctx.fiber))
    }
  })

  const pasteStore = new PasteStoreService(ctx, config)

  // The save_paste tool has no service object of its own, but it must enforce the
  // SAME effective ceiling as the RPC service — including the user's Settings
  // layer. Keep one instance and read its authority at execute time, so a value
  // saved in Settings applies to the very next tool call with no restart.
  const toolMaxBytes = (): number => pasteStore.maxBytesForTool()

  ctx.tools.register(
    defineTool({
      // The name the model uses to call this tool.
      name: 'save_paste',
      // Discipline fallback: the model persists big user pastes and references
      // the file path instead of echoing the whole chunk back.
      description: `Persist a large pasted text chunk to pastes/<timestamp>.txt in the current session workspace, and return the workspace-relative path to reference in the reply. Use this whenever the user pastes a big block of text (roughly ${minChars}+ characters): save it, then work against the file instead of echoing the raw text.`,

      parameters: {
        text: {
          type: 'string',
          required: true,
          description: 'The full pasted text chunk to persist verbatim.',
        },
        label: {
          type: 'string',
          description:
            'Optional short label appended after the timestamp in the filename: pastes/<timestamp>-<label>.txt. ASCII [A-Za-z0-9_-], max 32 chars; an invalid label fails the call.',
        },
      },

      output: {
        // Boundary shape (SavedPasteRef): the absolute path is deliberately absent —
        // the tool result is what lands in the model's context.
        schema: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              required: true,
              description: 'Workspace-relative file path (pastes/<timestamp>.txt).',
            },
            bytes: { type: 'integer', required: true, description: 'UTF-8 bytes written.' },
            chars: {
              type: 'integer',
              required: true,
              description: 'Length in UTF-16 code units (an emoji counts as 2).',
            },
          },
          additionalProperties: false,
        },
        render: (_args: unknown, value: SavedPasteRef) => [
          {
            type: 'text',
            text: `Saved paste to ${value.path} (${value.bytes} bytes). Reference this file path in your reply.`,
          },
        ],
      },

      // The tool call executes in the calling agent's session; its header cwd
      // is the session workspace directory (same source dsh-tool-pwsh uses).
      async execute(args: { text: string; label?: string }, exec: ToolExecution) {
        const headerCwd: unknown = exec.agent?.session?.header?.cwd
        const dir =
          typeof headerCwd === 'string' && headerCwd.length > 0
            ? headerCwd
            : resolveWorkspaceDir(ctx)
        if (dir === undefined)
          throw new Error('save_paste: cannot resolve the session workspace directory')
        // Defense: only write inside a registered workspace (header.cwd is
        // dsh-controlled in practice, but never trust it blindly).
        const registered = registeredWorkspaces(ctx) ?? []
        if (!isRegisteredWorkspace(dir, registered)) {
          // Folder name only — same privacy rule as workspaceRefusal above.
          throw new Error(
            `save_paste: refusing to write outside a registered workspace (${basename(dir)})`,
          )
        }
        // Re-read HERE instead of reusing the boot-time snapshot: a config/settings
        // write lands while dsh keeps running, and the tool must enforce exactly
        // what the RPC service enforces — INCLUDING the user's Settings layer,
        // which is why this reads the service's effective authority rather than
        // just liveMaxBytesOf(config.maxBytes) (the deployment layer only).
        // Same live-read rule as maxBytes: the configured directory and retention
        // are read HERE, so a config edit applies to the next tool call.
        let toolDirSpec: PasteDir | undefined
        try {
          toolDirSpec = resolvePasteDir(readLiveValue(config.pasteDir))
        } catch (error) {
          console.error(
            '[dsh-paste-dock] invalid pasteDir — falling back to workspace pastes/:',
            error,
          )
        }
        let toolRetainDays = 0
        try {
          toolRetainDays = resolveRetainDays(readLiveValue(config.retainDays))
        } catch (error) {
          console.error('[dsh-paste-dock] invalid retainDays — not pruning:', error)
        }
        return publicPasteRef(
          await savePasteTo(
            dir,
            args.text,
            new Date(),
            toolMaxBytes(),
            args.label,
            toolDirSpec,
            toolRetainDays,
          ),
        )
      },
    }),
  )

  // Self-check (spike-proven): confirm the tool actually landed in the registry.
  //
  // 0.3.0-rc.1 composes MORE THAN ONE tool registry (native + PTC), and reading the
  // tools service then goes through selectRoot(): until a root registry is selected
  // it throws ToolRegistryUnavailableError. A boot-time diagnostic must never be the
  // reason a plugin fails to activate, so the probe is guarded and reports
  // `unknown` when the composition has not picked a root yet.
  let listed: 'yes' | 'no' | 'unknown' = 'unknown'
  try {
    listed = ctx.tools.get('save_paste') !== undefined ? 'yes' : 'no'
  } catch {
    listed = 'unknown'
  }
  console.log(
    `[dsh-paste-dock] host ready — pasteStore service + save_paste tool listed=${listed} (minChars=${minChars}, maxBytes=${maxBytes})`,
  )
}
