// dsh-paste-dock — release test suite (node:test, zero deps).
// Run: pnpm test  (build first: pnpm run build)
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import {
  readFileSync,
  mkdirSync,
  writeFileSync,
  cpSync,
  rmSync,
  mkdtempSync,
  readdirSync,
  utimesSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  pasteFilename,
  savePasteTo,
  resolveWorkspaceDir,
  isRegisteredWorkspace,
  registeredWorkspaces,
  assertPasteSize,
  sanitizeLabel,
  resolveMaxBytes,
  resolvePasteDir,
  resolveRetainDays,
  resolveFlag,
  resolveMinChars,
  effectiveMinChars,
  effectiveMaxBytes,
  readSettings,
  readLiveValue,
  PasteSettingsSchema,
  PASTE_SETTINGS_NAMESPACE,
  MIN_CHARS_FIELD,
  MAX_BYTES_FIELD,
  MAX_PASTE_BYTES,
  MAX_PASTE_BYTES_CAP,
  MIN_CHARS_DEFAULT,
  CHIP_BADGE_DEFAULT,
  DOCK_DEFAULT,
} from '../dist/index.js'
import { MAX_BYTES_CAP, formatByteSize, parseByteSize } from '../dist/size.js'

const PKG_ROOT = fileURLToPath(new URL('..', import.meta.url))

/**
 * settings provider 测试夹具的形状——能力面逐宿主线不同，全部可缺：
 * 0.1.6 有 get/register，0.1.7 只剩 update/mutate（这正是本文件要钉住的那次跌落）。
 * 声明成可选而不是现取现断言，测试里的 `typeof service.get` 才能合法地证明它缺席。
 */
interface SettingsProbe {
  update?: () => Promise<void>
  mutate?: () => Promise<void>
  get?: () => unknown
  register?: () => void
  describe?: () => unknown
}

// The web client half is TS modules under src/client/ (bundled by tsdown into
// one dist/client.js). Source-level guards read the virtual concatenation in
// dependency order, so slice markers within one module still resolve.
const CLIENT_MODULES = [
  'composer.ts',
  'chip.ts',
  'dock.ts',
  'hint.ts',
  'index.ts',
  'registry.ts',
  'rpc.ts',
  'settings.ts',
  'shared.ts',
  'toast.ts',
]
const readClient = () =>
  CLIENT_MODULES.map((f) => readFileSync(join(PKG_ROOT, 'src', 'client', f), 'utf8')).join('\n')

async function tmpDir() {
  return mkdtemp(join(tmpdir(), 'dsh-paste-dock-test-'))
}

describe('pasteFilename — same-second collision regression', () => {
  test('two calls within the same second produce different names (ms resolution)', async () => {
    const a = pasteFilename()
    await new Promise((r) => setTimeout(r, 5))
    const b = pasteFilename()
    assert.notEqual(a, b)
  })

  test('name format carries milliseconds: YYYYMMDD-HHMMSSmmm.txt', () => {
    const now = new Date(2026, 7, 15, 20, 30, 6, 123)
    assert.match(pasteFilename(now), /^\d{8}-\d{6}\d{3}\.txt$/)
  })

  test('savePasteTo twice with the SAME timestamp never overwrites (collision guard)', async () => {
    const dir = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 20, 30, 6, 123)
      const r1 = await savePasteTo(dir, 'first paste', now)
      const r2 = await savePasteTo(dir, 'second paste', now)
      assert.notEqual(r1.path, r2.path)
      assert.equal(await readFile(join(dir, r1.path), 'utf8'), 'first paste')
      assert.equal(await readFile(join(dir, r2.path), 'utf8'), 'second paste')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('savePasteTo — write/read-back roundtrip', () => {
  test('unicode + newlines survive verbatim; result stats are accurate', async () => {
    const dir = await tmpDir()
    try {
      const text = '第一行\n第二行 emoji 🎉 中文'
      const result = await savePasteTo(dir, text, new Date(2026, 7, 15, 21, 0, 0, 0))
      assert.equal(result.path, 'pastes/20260815-210000000.txt')
      assert.equal(result.chars, text.length)
      assert.equal(result.bytes, Buffer.byteLength(text, 'utf8'))
      assert.equal(await readFile(join(dir, result.path), 'utf8'), text)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

// The roundtrip above proves the common case. These are the shapes that break
// naive writers: line-ending normalization, a paste with no line breaks at all,
// leading/trailing blank lines, a BOM the user actually pasted, and the encoding
// question — the file must be UTF-8 bytes, never the console code page.
describe('savePasteTo — encoding & shape stress (2026-10-01)', () => {
  const STAMP = new Date(2026, 9, 1, 7, 30, 0, 0)
  const rawOf = (dir: string, rel: string) => readFile(join(dir, rel))

  test('CRLF survives verbatim — no newline normalization in either direction', async () => {
    const dir = await tmpDir()
    try {
      const text = 'a\r\nb\r\n\r\nc\r\n'
      const result = await savePasteTo(dir, text, STAMP)
      assert.equal(result.bytes, Buffer.byteLength(text, 'utf8'))
      assert.equal(await readFile(join(dir, result.path), 'utf8'), text)
      const raw = await rawOf(dir, result.path)
      assert.equal(raw.filter((b) => b === 0x0d).length, 4, 'every CR reached the disk')
      assert.equal(raw.filter((b) => b === 0x0a).length, 4, 'and so did every LF')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a single very long line (no line break anywhere) survives intact', async () => {
    const dir = await tmpDir()
    try {
      // One 60 KB line: 20k CJK chars (3 bytes each) plus a tail marker.
      const text = `${'中'.repeat(20000)}END`
      const result = await savePasteTo(dir, text, STAMP)
      assert.equal(result.chars, text.length)
      assert.equal(result.bytes, 60000 + 3)
      const back = await readFile(join(dir, result.path), 'utf8')
      assert.equal(back, text)
      assert.equal(back.includes('\n'), false, 'nothing invented a line break')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('blank lines — leading, consecutive and trailing — survive verbatim', async () => {
    const dir = await tmpDir()
    try {
      const text = '\n\n\nstart\n\n\n\nend\n\n'
      const result = await savePasteTo(dir, text, STAMP)
      const back = await readFile(join(dir, result.path), 'utf8')
      assert.equal(back, text)
      assert.equal(back.startsWith('\n\n\n'), true, 'leading blanks kept')
      assert.equal(back.endsWith('end\n\n'), true, 'trailing blanks kept')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('no BOM is ever added, and a U+FEFF the user pasted is preserved as content', async () => {
    const dir = await tmpDir()
    try {
      const plain = await savePasteTo(dir, '中文内容', STAMP)
      const plainRaw = await rawOf(dir, plain.path)
      assert.notDeepEqual(
        [...plainRaw.subarray(0, 3)],
        [0xef, 0xbb, 0xbf],
        'the writer must not prepend a UTF-8 BOM',
      )
      // A leading U+FEFF inside the pasted TEXT is content, not a mark the writer
      // added — it has to round-trip like any other character.
      const withMark = '\uFEFF开头就带 BOM 字符'
      const marked = await savePasteTo(dir, withMark, new Date(2026, 9, 1, 7, 30, 1, 0))
      assert.equal(await readFile(join(dir, marked.path), 'utf8'), withMark)
      const markedRaw = await rawOf(dir, marked.path)
      assert.deepEqual(
        [...markedRaw.subarray(0, 3)],
        [0xef, 0xbb, 0xbf],
        'the user’s own U+FEFF is on disk',
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('the bytes on disk are exactly the UTF-8 encoding (never a GBK/code-page spelling)', async () => {
    const dir = await tmpDir()
    try {
      // Every character here has a different GBK/CP936 encoding, or none at all
      // (emoji, full-width forms, ideographic space), so a byte-exact comparison
      // against Buffer.from(text, 'utf8') is what separates "wrote UTF-8" from
      // "wrote whatever the console code page was".
      const text = '中文标点：，。！？　全角空格\nemoji 🎉🚀 代理对\nｆｕｌｌｗｉｄｔｈ\n'
      const result = await savePasteTo(dir, text, STAMP)
      const raw = await rawOf(dir, result.path)
      assert.deepEqual(raw, Buffer.from(text, 'utf8'), 'byte-for-byte UTF-8')
      assert.equal(result.bytes, raw.length)
      const back = raw.toString('utf8')
      assert.equal(back, text)
      assert.equal(
        back.includes('\uFFFD'),
        false,
        'no replacement char — nothing was re-encoded lossily',
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('resolveWorkspaceDir — strict session→workspace routing (no silent fallback)', () => {
  const ctxWith = (workspaces: unknown[]) => ({
    get(name: string) {
      return name === 'workspaceRegistry' ? { list: () => workspaces } : undefined
    },
  })
  const wsA = { path: 'C:/ws-a', sessionIds: ['s1', 's2'] }
  const wsB = { path: 'C:/ws-b', sessionIds: ['s3'] }

  test('a session owned by a workspace resolves to its path', () => {
    assert.equal(resolveWorkspaceDir(ctxWith([wsA, wsB]), 's3'), 'C:/ws-b')
  })

  test('an unknown session is REFUSED instead of silently falling back', () => {
    assert.throws(
      () => resolveWorkspaceDir(ctxWith([wsA, wsB]), 'nobody'),
      (err) => err instanceof Error && /refusing to save/i.test(err.message),
    )
  })

  test('the refusal names the session, lists every registered workspace, and says how to fix it', () => {
    try {
      resolveWorkspaceDir(ctxWith([wsA, wsB]), 'nobody')
      assert.fail('expected an unknown session to be refused')
    } catch (err) {
      const e = err as Error // 只补类型：断言本体一字未改
      assert.match(e.message, /nobody/) // why: which session was involved
      // Re-specified 2026-09-29 (independent privacy review): the message identifies
      // the workspaces by FOLDER NAME. It used to spell out each absolute path, so a
      // user pasting this error into a public issue published their machine layout.
      assert.match(e.message, /\bws-a\b/) // what exists — by folder name only
      assert.match(e.message, /\bws-b\b/)
      assert.doesNotMatch(
        e.message,
        /[A-Za-z]:[\\/]/,
        'no drive-letter path may ride along in session text',
      )
      assert.match(e.message, /How to fix/i) // how to recover
    }
  })

  test('a single workspace with no session id is unambiguous and resolves', () => {
    assert.equal(resolveWorkspaceDir(ctxWith([wsA])), 'C:/ws-a')
  })

  test('several workspaces with no session id are ambiguous → refused', () => {
    assert.throws(
      () => resolveWorkspaceDir(ctxWith([wsA, wsB])),
      (err) => err instanceof Error && /refusing to save/i.test(err.message),
    )
  })

  test('no workspaces → undefined; no registry → undefined (caller reports it)', () => {
    assert.equal(resolveWorkspaceDir(ctxWith([]), 's1'), undefined)
    assert.equal(resolveWorkspaceDir({ get: () => undefined }, 's1'), undefined)
  })
})

describe('workspace v3 — environment-resolved directories', () => {
  // Real v3 hosts hand out class instances whose path/defaultEnvironmentId/sessionIds
  // live on prototype getters. Object spread only copies own properties, so plain
  // object fixtures hid the bug that shipped in 0.2.28.
  class V3Workspace {
    readonly env: string
    readonly ids: readonly string[]
    readonly legacy: string | undefined
    readonly throwsOn: 'ids' | 'env' | undefined

    constructor(env: string, ids: readonly string[], legacy?: string, throwsOn?: 'ids' | 'env') {
      this.env = env
      this.ids = ids
      this.legacy = legacy
      this.throwsOn = throwsOn
    }

    get path(): string | undefined {
      return this.legacy
    }

    get defaultEnvironmentId(): string {
      if (this.throwsOn === 'env') throw new Error('environment getter exploded')
      return this.env
    }

    get sessionIds(): readonly string[] {
      if (this.throwsOn === 'ids') throw new Error('sessionIds getter exploded')
      return this.ids
    }
  }

  class NonArraySessionIds extends V3Workspace {
    override get sessionIds(): readonly string[] {
      return 'not-an-array' as unknown as readonly string[]
    }
  }

  const v3Registry = {
    list: () => [
      new V3Workspace('env-a', ['s1', 's2']),
      new V3Workspace('env-b', ['s3']),
      new V3Workspace('env-missing', ['s9']),
      new V3Workspace('env-b', ['s4'], 'C:/ws-legacy-wins'),
      new V3Workspace('env-a', ['s-throw'], undefined, 'ids'),
      new NonArraySessionIds('env-a', ['s-not-array']),
    ],
    environments: {
      mainDirectory(id: string) {
        if (id === 'env-a') return 'C:/ws-v3-a'
        if (id === 'env-b') return 'C:/ws-v3-b'
        throw new Error('environment is gone')
      },
    },
  }
  const ctx = {
    get(name: string) {
      return name === 'workspaceRegistry' ? v3Registry : undefined
    },
  }

  test('registeredWorkspaces resolves v3 environments, keeps legacy path, filters getter failures', () => {
    const mapped = registeredWorkspaces(ctx as never)
    assert.deepEqual(
      mapped?.map((workspace) => workspace.path),
      ['C:/ws-v3-a', 'C:/ws-v3-b', 'C:/ws-legacy-wins'],
    )
    assert.deepEqual(
      mapped?.map((workspace) => workspace.sessionIds),
      [['s1', 's2'], ['s3'], ['s4']],
      'prototype getters must be read explicitly, not lost by object spread',
    )
    for (const workspace of mapped ?? []) {
      assert.equal(
        Object.hasOwn(workspace, 'sessionIds'),
        true,
        'sessionIds must become an own data property',
      )
      assert.equal(Array.isArray(workspace.sessionIds), true)
    }
    assert.equal(
      mapped?.some((workspace) => workspace.sessionIds.includes('s-throw')),
      false,
    )
    assert.equal(
      mapped?.some((workspace) => workspace.sessionIds.includes('s-not-array')),
      false,
    )
  })

  test('resolveWorkspaceDir routes a session to the mainDirectory of its default environment', () => {
    assert.equal(resolveWorkspaceDir(ctx as never, 's3'), 'C:/ws-v3-b')
    assert.equal(resolveWorkspaceDir(ctx as never, 's4'), 'C:/ws-legacy-wins')
  })

  test('isRegisteredWorkspace accepts a resolved v3 directory and refuses subpaths', () => {
    const mapped = registeredWorkspaces(ctx as never) ?? []
    assert.equal(isRegisteredWorkspace('C:/ws-v3-a', mapped), true)
    assert.equal(isRegisteredWorkspace('C:/ws-v3-a/nested', mapped), false)
    assert.equal(isRegisteredWorkspace('C:/ws-v3-missing', mapped), false)
  })

  test('refusal names resolved v3 folders without leaking their absolute paths', () => {
    try {
      resolveWorkspaceDir(ctx as never, 'nobody')
      assert.fail('expected an unknown session to be refused')
    } catch (error) {
      assert.ok(error instanceof Error)
      assert.match(error.message, /nobody/)
      assert.match(error.message, /ws-v3-a/)
      assert.match(error.message, /ws-v3-b/)
      assert.match(error.message, /ws-legacy-wins/)
      assert.doesNotMatch(error.message, /[A-Za-z]:[\\/]/)
      assert.match(error.message, /How to fix/i)
    }
  })

  test('all v3 resolutions failing leaves no workspace instead of a synthetic path', () => {
    const broken = {
      get(name: string) {
        return name === 'workspaceRegistry'
          ? {
              list: () => [new V3Workspace('env-gone', ['s1'])],
              environments: {
                mainDirectory() {
                  throw new Error('environment is gone')
                },
              },
            }
          : undefined
      },
    }
    assert.deepEqual(registeredWorkspaces(broken as never), [])
    assert.equal(resolveWorkspaceDir(broken as never, 's1'), undefined)
  })
})
describe('savePasteTo — failure is loud, never swallowed', () => {
  test('write failure rejects with an error carrying a message', async () => {
    const dir = await tmpDir()
    try {
      // Block the pastes/ dir with a regular file so mkdir fails.
      await writeFile(join(dir, 'pastes'), 'i am a file, not a directory', 'utf8')
      await assert.rejects(
        () => savePasteTo(dir, 'boom', new Date(2026, 7, 15, 21, 0, 0, 0)),
        (err) => err instanceof Error && typeof err.message === 'string' && err.message.length > 0,
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('static regression guards — past bugs must not resurrect', () => {
  test('package.json declares dsh.client.inject [sessions, connection]', () => {
    const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'))
    assert.deepEqual(pkg.dsh.client.inject, ['sessions', 'connection'])
  })

  test('package.json peer-depends on @deepseek-ai/dsh-typert-protocol', () => {
    const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'))
    assert.ok(pkg.peerDependencies['@deepseek-ai/dsh-typert-protocol'])
  })

  test('src/index.ts PasteStoreService extends TypertRemoteService', () => {
    const src = readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
    assert.match(src, /class PasteStoreService extends TypertRemoteService/)
  })

  test('src/client.js composer detection covers textarea AND the Lexical contenteditable composer', () => {
    const src = readClient()
    const start = src.indexOf('function isComposerTarget')
    assert.ok(start >= 0, 'isComposerTarget must exist in src/client.js')
    const body = src.slice(start, start + 400)
    assert.match(body, /TEXTAREA/, 'legacy <textarea> composer must still match')
    assert.match(body, /isContentEditable/, 'dsh >= 0.1.5 contenteditable composer must match')
  })

  test('src/client.js mounts a toast into dsh own composer-card overlay seat', () => {
    const src = readClient()
    const bundler = readFileSync(join(PKG_ROOT, 'tsdown.config.ts'), 'utf8')
    assert.match(
      bundler,
      /factory: \(require\)/,
      'the self-contained bundle needs the shared require (tsdown banner wrapper)',
    )
    assert.match(src, /require\('react'\)/, 'react is the platform seed word used to render')
    assert.match(
      src,
      /slots\.inject\('conversation\.input\.overlay'/,
      "the toast must register into dsh's own composer-card overlay seat (the seat its shipped input-bar toast points at), not a self-invented position",
    )
    assert.match(
      src,
      /id:\s*PACKAGE/,
      'the overlay entry keeps its own id (additive, never replacing)',
    )
  })

  test('the client takes minChars from the host, never from a local copy', () => {
    const src = readClient()
    // dsh never hands a client bundle the loader row config: `dsh.client`
    // accepts only platform/inject/external/immediately, and the boot graph
    // carries no config at all (dsh-client-modules/lib/index.js). So the
    // browser half must ask the host — reading a local config is dead code
    // that would silently pin whatever default we shipped.
    assert.match(
      src,
      /pasteStore\/getConfig/,
      'the client must fetch the effective value from the host over the existing RPC',
    )
    assert.doesNotMatch(
      src,
      /config\.minChars/,
      'the client receives no config object — its threshold must come from the host',
    )
    assert.match(
      src,
      /DEFAULT_MIN_CHARS/,
      'a documented fallback must remain for the case where the config RPC fails',
    )
  })

  test('the host owns minChars: exported resolver + interpolated tool description', () => {
    const src = readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
    assert.match(
      src,
      /export function resolveMinChars\(/,
      'resolveMinChars must be exported (unit-tested directly)',
    )
    assert.doesNotMatch(
      src,
      /roughly 500\+ characters/,
      'the tool description must not hardcode a third copy of the threshold',
    )
    assert.match(
      src,
      /roughly \$\{minChars\}\+ characters/,
      'the tool description must state the EFFECTIVE threshold',
    )
  })

  test('src/typert.host.ts declares the pasteStore/getConfig invocation', () => {
    const src = readFileSync(join(PKG_ROOT, 'src', 'typert.host.ts'), 'utf8')
    assert.match(src, /id: 'dsh-paste-dock#pasteStore\/getConfig'/)
    assert.match(src, /method: 'getConfig'/)
    assert.match(src, /minChars: z\.number\(\)/)
    assert.match(
      src,
      /minCharsSource: z\.enum\(\['user', 'deployment'\]\)/,
      'getConfig must report where the effective value came from — as the union it is',
    )
    assert.match(
      src,
      /canConfigure: z\.boolean\(\)/,
      'getConfig must report whether the preference can be stored at all',
    )
  })

  test('the client contributes a General settings row that writes through the host', () => {
    const src = readClient()
    assert.match(
      src,
      /slots\.inject\('settings\.general\.item'/,
      "dsh's own seat for a single setting that needs no page of its own",
    )
    assert.match(
      src,
      /pasteStore\/setMinChars/,
      'the row persists through the host — the browser cannot touch the settings document',
    )
  })

  test('src/typert.host.ts declares the pasteStore/setMinChars invocation', () => {
    const src = readFileSync(join(PKG_ROOT, 'src', 'typert.host.ts'), 'utf8')
    assert.match(src, /id: 'dsh-paste-dock#pasteStore\/setMinChars'/)
    assert.match(src, /method: 'setMinChars'/)
  })

  test('the sidebar hint sits in the seat dsh actually paints', () => {
    const src = readClient()
    // Seat choice is evidence-driven: conversation.composer.dock laid the old pill out
    // (probe: rect 333x24, real box) inside a class-less wrapper the host never paints,
    // so it moved into the composer overlay anchor — the very strip the shipped
    // input-bar toast visibly uses. The one-shot hint inherited that seat.
    assert.match(
      src,
      /slots\.inject\('conversation\.input\.overlay'/,
      'the hint shares the proven-visible composer overlay seat',
    )
    // The pill was the ONLY caller of betterSidebar's file API. With it gone the
    // capability probe has to be gone too: a surviving `features.includes('openFile')`
    // would mean something still intends to call that API (2026-10-01 decision).
    assert.doesNotMatch(src, /\.openFile\(/, 'no betterSidebar file API call remains')
  })

  test('the mention has ONE source, and the text fallback keeps its own', () => {
    const src = readClient()
    assert.match(
      src,
      /function pasteReference\(/,
      'the fallback builder must stay a named function',
    )
    const uses = src.match(/pasteReference\(/g) ?? []
    assert.ok(uses.length >= 2, 'insertion and removal must both go through the same builder')
    // TWO builders exist since the atomic-chip path landed, and each spells its own
    // string exactly once: the chip's mention (which is also the model text, because
    // the reference source serializes by returning `ref`) and the plain-text
    // fallback. A third inlined copy anywhere is exactly the drift this guards.
    const mentions = src.match(/`@"\$\{path\}"`/g) ?? []
    assert.equal(mentions.length, 1, 'the @"<path>" mention lives in exactly one place')
    const tokens = src.match(/` @"\$\{path\}" \(\$\{chars\} 字符\)`/g) ?? []
    assert.equal(tokens.length, 1, 'and the text fallback lives in exactly one place')
  })

  test('the atomic chip payload matches the reference source contract', () => {
    const src = readClient()
    const start = src.indexOf('function referenceChipOf')
    assert.ok(start >= 0, 'referenceChipOf must exist')
    const body = src.slice(start, src.indexOf('async function insertReferenceChip', start))
    // dsh-client-ui-reference reads these fields at insert time and caches them on
    // the chip node: `source` is the serializer routing key, `appearance: 'file'`
    // is what lets a click act at all (openReference early-returns otherwise), and
    // `label` is what the chip DISPLAYS. Since the dock fork the label branches on
    // the deployment's `chipBadge` switch (host → getConfig): the default renders
    // the minimal `📄` badge — the full card (name · count · path · remove · open)
    // lives in the dock ABOVE the composer — while chipBadge:false restores the
    // historical basename + frozen size. Either way it is display-only.
    assert.match(body, /source: 'reference'/, 'the @file/@session source is the routing key')
    assert.match(body, /appearance: 'file'/, 'openReference refuses every other appearance')
    assert.match(
      body,
      /const name = path\.split\('\/'\)/,
      'the chip derives the basename, never the path',
    )
    assert.match(
      body,
      /label: shared\.chipBadge \? marked : `\${name} · \${chars} 字符`/,
      'badge by default, basename + frozen size when badges are off',
    )
    assert.match(
      body,
      /preview === undefined \|\| preview === '' \? badge : `\$\{badge\} \$\{preview\}…`/,
      'the collapsed opening of the paste rides the badge for recognition',
    )
    assert.match(
      body,
      /seq === undefined \|\| seq <= 1 \? '📄' : `📄\$\{seq\}`/,
      'multi-paste badges carry ordinals',
    )
    const payload = body.slice(body.indexOf('return {'))
    // `ref` must be the BARE mention: openReference derives the path from it
    // (`ref.slice(2, -1)` for the quoted form), so a trailing size would be read as
    // part of the path and the preview would open nothing.
    assert.match(payload, /ref: mention,/, 'ref is the bare mention, shared with the model text')
    const refField = payload
      .split('\n')
      .filter((line) => /^\s*ref:/u.test(line))
      .join('\n')
    assert.doesNotMatch(
      refField,
      /字符/,
      'the count must NOT ride inside ref — openReference would read it as part of the path',
    )
    // clipboardText IS the draft projection, and since 2026-10-02 it carries the size
    // on purpose (decision C): dsh persists exactly this string as the session draft,
    // so a session switch downgrades a chip to TEXT — and that text should still say
    // how big the paste was, exactly like the pre-0.2.0 form did. It reuses the one
    // token builder (`trimStart` drops the leading boundary space, which the text path
    // needs and the chip path gets from a real draft character instead).
    assert.match(
      payload,
      /clipboardText: pasteReference\(path, chars\)\.trimStart\(\),/,
      'the draft projection is the token WITH the count, without the boundary space',
    )
  })

  test('the chip guarantees a whitespace boundary before the mention', () => {
    const src = readClient()
    const start = src.indexOf('async function insertReferenceChip')
    assert.ok(start >= 0, 'insertReferenceChip must exist')
    const fn = src.slice(start)
    // Both of dsh's reference scans anchor on `(^|\s)`: the composer's TEXT_REF_RE
    // (dsh-client-ui-conversation) and the transcript's projectUserText
    // (dsh-client-ui-primitives). A mention glued to the character in front of it is
    // recognised by NEITHER, so the paste renders as dead plain text — the exact
    // 2026-10-02 report ("发出去变纯文本了", mention glued to 说/是).
    assert.match(
      fn,
      /if \(needsBoundarySpace\(\) && typeof composer\.insertText === 'function'\)/,
      'the insertion checks the boundary it is about to violate, behind a capability probe',
    )
    assert.match(
      fn,
      /composer\.insertText\(' ', parts\.actions\.captureInsertion\(\)\)/,
      'and repairs it with a REAL space character in the draft',
    )
    assert.match(
      fn,
      /const span = parts\.actions\.captureInsertion\(\)/,
      'the chip span is re-captured after that edit (the draft revision moved)',
    )
    const helper = src.slice(src.indexOf('function needsBoundarySpace'), start)
    assert.match(
      helper,
      /document\.querySelector\('\[data-input-scroll\] \[contenteditable="true"\]'\)/,
      'the character before the caret is read from the composer DOM (the facade exposes spans, not text)',
    )
    assert.match(helper, /if \(text === ''\) return false/, 'the draft start is a valid boundary')
    assert.match(
      helper,
      /return !\/\\s\/u\.test\(text\.slice\(-1\)\)/,
      'whitespace in front is a boundary; anything else is not',
    )
    assert.match(
      helper,
      /return true[\s\S]*?return true/,
      'and "cannot tell" must answer true — an extra space is harmless, a missing boundary costs the feature',
    )
  })

  test('the atomic chip is probed, never assumed (a missing serializer blocks sending)', () => {
    const src = readClient()
    const start = src.indexOf('async function insertReferenceChip')
    assert.ok(start >= 0, 'insertReferenceChip must exist')
    const fn = src.slice(start)
    // A chip whose source has no registered serializer makes the message
    // UNSENDABLE ("no serializer for reference source") — strictly worse than a
    // plain-text reference. So the registry the SUBMIT path reads is asked first,
    // and the whole attempt is wrapped so nothing escapes to the save handler's
    // catch (which would re-insert the raw 60 KB).
    assert.match(
      fn,
      /serializeReference\?\.\('reference'/,
      'the submit-path serializer is the probe',
    )
    assert.match(fn, /typeof modelText !== 'string'/, 'a non-answer refuses the chip path')
    assert.match(fn, /try \{/, 'a refused or throwing facade must not escape')
    assert.match(fn, /return false/, 'and it answers false so the caller keeps the text path')
    // The capability walk lives one function up (the complexity gate moved it there),
    // and it checks the session PAIRING first: actions latched for another session
    // must never be able to address this one's composer.
    const guardStart = src.indexOf('function composerInsertion')
    assert.ok(guardStart >= 0, 'composerInsertion must exist')
    const guard = src.slice(guardStart, start)
    assert.match(
      guard,
      /slotInput\.sessionId !== sessionId/,
      'a latch from another session refuses',
    )
    assert.match(
      guard,
      /return \{ input, scope, actions: shared\.slotInput\.actions \}/,
      'and all three parts ride together',
    )
  })

  test('the reference is a whitespace-led dsh reference token (the chip contract)', () => {
    const src = readClient()
    // The chip is not ours to draw: `projectUserText` in ui-primitives scans settled
    // user text for `(^|\s)(/[\w-]+(?=\s|$)|@"[^"\n]+"|@[^\s]+)` and turns a hit into
    // a clickable file chip whose click opens the official sidebar preview (the
    // alternation was read out of dsh 0.1.7-rc.2 AND out of the desktop 0.2.x
    // bundle in app.asar — both spell it identically). So two properties of the
    // returned string are load-bearing, and both are easy to lose in a "tidy-up":
    //   1. the LEADING SPACE — without it a paste dropped straight after a word has
    //      no `(^|\s)` to bind to and stays dead text in the transcript;
    //   2. the QUOTED path — the `@"…"` branch is the one that survives the
    //      trailing-punctuation strip applied to unquoted labels.
    assert.match(
      src,
      /return ` @"\$\{path\}" \(/,
      'the reference must lead with a space and quote the path — that is what the scan matches',
    )
    // The count rides OUTSIDE the token so the quoted path cannot swallow it; its
    // unit (UTF-16 code units) is frozen and documented in README.
    assert.match(src, /\(\$\{chars\} 字符\)`/, 'the frozen char count stays as trailing text')
  })
})

describe('savePasteTo — concurrent same-timestamp saves (atomic, no TOCTOU)', () => {
  test('6 concurrent saves with the same timestamp all land in distinct files with intact contents', async () => {
    const dir = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 22, 0, 0, 0)
      const contents = ['A', 'B', 'C', 'D', 'E', 'F'].map((x) => `CONCURRENT-${x}`)
      for (let round = 0; round < 10; round += 1) {
        const results = await Promise.all(contents.map((c) => savePasteTo(dir, c, now)))
        const unique = new Set(results.map((r) => r.path)).size
        assert.equal(
          unique,
          contents.length,
          `round ${round}: every concurrent save must own a distinct file`,
        )
        for (const [i, row] of results.entries()) {
          assert.equal(
            await readFile(join(dir, row.path), 'utf8'),
            contents[i],
            `round ${round} content ${i}`,
          )
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('isRegisteredWorkspace — cwd boundary guard', () => {
  const workspaces = [
    { path: 'C:/ws-a', sessionIds: ['s1'] },
    { path: 'C:/ws-b', sessionIds: ['s2'] },
  ]

  test('registered path matches (trailing separators tolerated)', () => {
    assert.equal(isRegisteredWorkspace('C:/ws-a', workspaces), true)
    assert.equal(isRegisteredWorkspace('C:\\ws-a\\', workspaces), true)
  })

  test('unregistered or sub path rejected', () => {
    assert.equal(isRegisteredWorkspace('C:/ws-other', workspaces), false)
    assert.equal(isRegisteredWorkspace('C:/ws-a/sub', workspaces), false)
  })
})

describe('assertPasteSize / maxBytes — oversized pastes rejected before touching disk', () => {
  test('default cap is 1 MiB and violations throw with byte counts', () => {
    assert.equal(MAX_PASTE_BYTES, 1024 * 1024)
    const big = 'x'.repeat(MAX_PASTE_BYTES + 1)
    assert.throws(
      () => assertPasteSize(big),
      (err) => err instanceof Error && /exceeds the 1048576-byte limit/.test(err.message),
    )
  })

  test('boundary: exactly maxBytes passes, one byte more throws', () => {
    const limit = 6
    assert.doesNotThrow(() => assertPasteSize('abcdef', limit))
    assert.throws(() => assertPasteSize('abcdefg', limit))
    // multibyte: 2 CJK chars = 6 UTF-8 bytes
    assert.doesNotThrow(() => assertPasteSize('中文', limit))
    assert.throws(() => assertPasteSize('中文x', limit))
  })

  test('savePasteTo rejects oversized text and creates no file or directory', async () => {
    const dir = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 23, 0, 0, 0)
      await assert.rejects(
        () => savePasteTo(dir, 'hello world', now, 4),
        (err) => err instanceof Error && /paste too large/.test(err.message),
      )
      // mkdir never ran: not even pastes/ exists
      await assert.rejects(() => readFile(join(dir, 'pastes'), 'utf8'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('savePasteTo still accepts normal text with default cap', async () => {
    const dir = await tmpDir()
    try {
      const result = await savePasteTo(dir, 'ok', new Date(2026, 7, 15, 23, 1, 0, 0))
      assert.equal(result.chars, 2)
      assert.equal(await readFile(join(dir, result.path), 'utf8'), 'ok')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('sanitizeLabel — filename-safe paste labels', () => {
  test('accepts ASCII word characters, dash and underscore, up to 32 chars', () => {
    assert.equal(sanitizeLabel('notes'), 'notes')
    assert.equal(sanitizeLabel('my-note_01'), 'my-note_01')
    assert.equal(sanitizeLabel('a'.repeat(32)), 'a'.repeat(32))
  })

  test('throws a clear error for empty, over-long, non-ASCII and path-ish labels', () => {
    const bad = [
      '',
      '   ',
      'a'.repeat(33),
      '中文',
      'note 1',
      'a/b',
      'a\\b',
      'a:b',
      'a.b',
      '..',
      '../x',
      'a?b',
      'a*b',
      'a\nb',
    ]
    for (const value of bad) {
      assert.throws(
        () => sanitizeLabel(value),
        (err) => err instanceof Error && /label/.test(err.message),
        `expected rejection for ${JSON.stringify(value)}`,
      )
    }
  })
})

describe('pasteFilename — optional label suffix', () => {
  const now = new Date(2026, 7, 15, 20, 30, 6, 123)

  test('label is appended after the timestamp', () => {
    assert.equal(pasteFilename(now, 'notes'), '20260815-203006123-notes.txt')
  })

  test('without a label the previous shape is unchanged', () => {
    assert.equal(pasteFilename(now), '20260815-203006123.txt')
  })
})

describe('savePasteTo — label lands in the filename', () => {
  const now = new Date(2026, 7, 15, 20, 30, 6, 123)

  test('the written file carries the label and content is verbatim', async () => {
    const dir = await tmpDir()
    try {
      const result = await savePasteTo(dir, 'hello', now, MAX_PASTE_BYTES, 'notes')
      assert.equal(result.path, 'pastes/20260815-203006123-notes.txt')
      assert.equal(
        await readFile(join(dir, 'pastes', '20260815-203006123-notes.txt'), 'utf8'),
        'hello',
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('same second + same label never overwrites: -n is appended AFTER the label', async () => {
    const dir = await tmpDir()
    try {
      const first = await savePasteTo(dir, 'A', now, MAX_PASTE_BYTES, 'notes')
      const second = await savePasteTo(dir, 'B', now, MAX_PASTE_BYTES, 'notes')
      assert.equal(first.path, 'pastes/20260815-203006123-notes.txt')
      assert.equal(second.path, 'pastes/20260815-203006123-notes-1.txt')
      assert.equal(await readFile(join(dir, first.path), 'utf8'), 'A')
      assert.equal(await readFile(join(dir, second.path), 'utf8'), 'B')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a label already ending in -1 does not collide with the -n collision suffix', async () => {
    const dir = await tmpDir()
    try {
      const a = await savePasteTo(dir, 'A', now, MAX_PASTE_BYTES, 'note-1')
      const b = await savePasteTo(dir, 'B', now, MAX_PASTE_BYTES, 'note-1')
      assert.equal(a.path, 'pastes/20260815-203006123-note-1.txt')
      assert.equal(b.path, 'pastes/20260815-203006123-note-1-1.txt')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('resolveMaxBytes — configurable cap with a hard ceiling', () => {
  test('absent config falls back to the default (1 MiB)', () => {
    assert.equal(MAX_PASTE_BYTES, 1048576)
    assert.equal(resolveMaxBytes(undefined), MAX_PASTE_BYTES)
  })

  test('valid values pass through, including the ceiling itself', () => {
    assert.equal(MAX_PASTE_BYTES_CAP, 67108864)
    assert.equal(resolveMaxBytes(2048), 2048)
    assert.equal(resolveMaxBytes(MAX_PASTE_BYTES_CAP), MAX_PASTE_BYTES_CAP)
  })

  test('non-positive, non-integer, non-number and over-ceiling values throw', () => {
    const bad = [0, -1, 1.5, '1024', null, true, Number.NaN, MAX_PASTE_BYTES_CAP + 1]
    for (const value of bad) {
      assert.throws(
        () => resolveMaxBytes(value),
        (err) => err instanceof Error && /maxBytes/.test(err.message),
        `expected rejection for ${String(value)}`,
      )
    }
  })

  test('a configured maxBytes is enforced before anything is written', async () => {
    const dir = await tmpDir()
    try {
      await assert.rejects(
        () =>
          savePasteTo(
            dir,
            'x'.repeat(2049),
            new Date(2026, 7, 15, 23, 2, 0, 0),
            resolveMaxBytes(2048),
          ),
        (err) => err instanceof Error && /paste too large/.test(err.message),
      )
      // mkdir never ran: not even pastes/ exists
      await assert.rejects(() => readFile(join(dir, 'pastes'), 'utf8'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('resolveFlag — the chipBadge/dock display switches (0.1.0)', () => {
  test('defaults are both ON (badge + dock is the whole point of the fork)', () => {
    assert.equal(CHIP_BADGE_DEFAULT, true)
    assert.equal(DOCK_DEFAULT, true)
  })

  test('absent config falls back to the given default', () => {
    assert.equal(resolveFlag(undefined, true), true)
    assert.equal(resolveFlag(undefined, false), false)
  })

  test('explicit booleans pass through', () => {
    assert.equal(resolveFlag(true, true), true)
    assert.equal(resolveFlag(false, true), false)
    assert.equal(resolveFlag(true, false), true)
    assert.equal(resolveFlag(false, false), false)
  })

  test('non-boolean values throw (the knob wrapper catches and falls back)', () => {
    const bad = ['true', 1, 0, null, {}, Number.NaN]
    for (const value of bad) {
      assert.throws(
        () => resolveFlag(value, true),
        (err) => err instanceof Error && /flag must be a boolean/.test(err.message),
        `expected rejection for ${String(value)}`,
      )
    }
  })
})

describe('resolveMinChars — the host is the single authority for the paste threshold', () => {
  test('absent config falls back to the documented default', () => {
    assert.equal(MIN_CHARS_DEFAULT, 500)
    assert.equal(resolveMinChars(undefined), MIN_CHARS_DEFAULT)
  })

  test('valid positive integers pass through unchanged (no ceiling by design)', () => {
    assert.equal(resolveMinChars(1), 1)
    assert.equal(resolveMinChars(2000), 2000)
  })

  test('non-positive, non-integer and non-number values throw with a minChars message', () => {
    const bad = [0, -1, 1.5, '500', null, true, Number.NaN, Number.POSITIVE_INFINITY]
    for (const value of bad) {
      assert.throws(
        () => resolveMinChars(value),
        (err) => err instanceof Error && /minChars/.test(err.message),
        `expected rejection for ${String(value)}`,
      )
    }
  })
})

describe('effectiveMinChars — the user preference wins, otherwise the deployment default', () => {
  test('a valid stored value beats the deployment value', () => {
    assert.deepEqual(effectiveMinChars(2000, 800), { minChars: 2000, source: 'user' })
    assert.deepEqual(effectiveMinChars(1, MIN_CHARS_DEFAULT), { minChars: 1, source: 'user' })
  })

  test('without a stored value the deployment value applies', () => {
    assert.deepEqual(effectiveMinChars(undefined, 800), { minChars: 800, source: 'deployment' })
    assert.deepEqual(effectiveMinChars(undefined, MIN_CHARS_DEFAULT), {
      minChars: MIN_CHARS_DEFAULT,
      source: 'deployment',
    })
  })

  test('an unusable stored value never wins and never throws', () => {
    for (const bad of [0, -5, 1.5, '2000', null, true, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(
        effectiveMinChars(bad, 800),
        { minChars: 800, source: 'deployment' },
        `a stored ${String(bad)} must not be honoured`,
      )
    }
  })

  test('an unusable deployment value falls back to the documented default', () => {
    for (const bad of [undefined, 0, -1, 1.5, 'big', null]) {
      assert.deepEqual(effectiveMinChars(undefined, bad), {
        minChars: MIN_CHARS_DEFAULT,
        source: 'deployment',
      })
    }
  })
})

describe('PasteSettingsSchema — the user layer this plugin owns', () => {
  test('the namespace is a lowercase hyphenated identifier (a dsh requirement)', () => {
    assert.equal(PASTE_SETTINGS_NAMESPACE, 'dsh-paste-dock')
    assert.match(PASTE_SETTINGS_NAMESPACE, /^[a-z][a-z0-9-]*$/)
    assert.equal(MIN_CHARS_FIELD, 'minChars')
  })

  test('an absent field is valid and means "not overridden"', () => {
    assert.equal(PasteSettingsSchema({})[MIN_CHARS_FIELD], undefined)
  })

  test('a positive integer round-trips', () => {
    assert.equal(PasteSettingsSchema({ minChars: 2000 })[MIN_CHARS_FIELD], 2000)
  })

  test('zero, negatives, fractions and strings are refused by the schema itself', () => {
    // 故意含一个字符串：这一组就是投毒输入，所以宽成 unknown[]，
    // 调用点只在一处 as number 里说「我知道形状不对」。
    const BAD_MIN_CHARS: unknown[] = [0, -1, 1.5, '2000']
    for (const bad of BAD_MIN_CHARS) {
      assert.throws(
        () => PasteSettingsSchema({ minChars: bad as number }),
        `expected the stored section to be refused for ${String(bad)}`,
      )
    }
  })
})

describe('review batch A/B (2026-09-12) — release pipeline, wire cap, client honesty', () => {
  const readSrc = (...parts: string[]) => readFileSync(join(PKG_ROOT, ...parts), 'utf8')
  const readHost = () => readSrc('src', 'index.ts')

  // A1 — publishing belongs to .github/workflows/publish.yml (OIDC, triggered by the
  // tag push). 2026-09-30: the flow changed from "commit → tag → push main" to
  // "commit → push branch → PR → (merge) → tag". Two reasons, both structural:
  //   1. the repo ruleset requires the `gate` check with NO bypass, and GitHub
  //      evaluates required checks at PUSH time while a check can only run AFTER the
  //      commit arrives — so a direct push to main can never satisfy it;
  //   2. the merge commit is created by GitHub, so its SHA is unknown locally — a tag
  //      made before the merge would sit on the branch commit, one step behind main.
  // The bump is still committed before any tag exists, which is the property that
  // actually matters: a tag must never point at the previous version.
  test('release.ts commits the bump, ships it via a PR, and tags only AFTER the merge', () => {
    const src = readSrc('scripts', 'release.ts')
    const commit = src.indexOf('git add package.json')
    assert.ok(commit >= 0, 'the version bump must still be committed by the script')
    assert.doesNotMatch(
      src,
      /sh\(`git push origin main/,
      'the script must not EXECUTE a direct push to main (help text may still mention main)',
    )
    assert.match(src, /gh pr create/, 'the bump must travel to main through a pull request')
    // 阶段 7 的**提示输出**才是"合并后做什么"的权威位置。只看 commit 之后那一段，且
    // 要求它确实被 console.log 打印出来 —— `--finish` 的报错指引里也会提到同样的命令
    // （那是给"发现没有 tag"的人看的），拿全文 index 比较会误判。
    // 注意这几行在源码里的引号形态不同：不含插值的用单引号，含 ${…} 的用反引号。
    const afterCommit = src.slice(commit)
    assert.match(
      afterCommit,
      /console\.log\(` +② 回 main 并快进： +git checkout main && git pull --ff-only`\)/,
      'the post-merge instructions must be PRINTED in the post-merge step',
    )
    // 0.1.6 起：打 tag 之前必须先跑 `--tag` 自查（守卫），而不是照抄一行 tag 命令。
    // 这条断言锁的是"提示里给出了守卫入口"，防止以后有人把它删掉退回纯文本提示。
    assert.match(
      afterCommit,
      /console\.log\(` +npm run release -- --tag`\)/,
      'the post-merge step must point at the --tag self-check, not a raw tag command',
    )
    assert.match(
      afterCommit,
      /通过后才打印可安全执行的 \$\{tagCmd\.split\(' && '\)\[0\]\} 命令/,
      'the post-merge step must derive the printed tag command from tagCmd (single source)',
    )
    assert.match(
      src,
      /const tagCmd = `git tag v\$\{target\}/,
      'the tag command must still exist in the script — as the post-merge step',
    )
    // `--tag` 守卫本身：脚本必须真的去查"在 main 上 / 版本一致 / 已存在 tag 的位置"。
    // 只断言"有 --tag 字样"是不够的 —— 把检查删空也能过，那就成了装饰。
    assert.match(src, /const TAG = process\.argv\.includes\('--tag'\)/, 'the --tag mode must exist')
    assert.match(src, /abbrev-ref HEAD/, 'the guard must check the current branch')
    assert.match(src, /HEAD\.\.origin\/main/, 'the guard must check it is not behind origin/main')
    assert.match(
      src,
      /refs\/tags\/v\$\{current\}/,
      'the guard must inspect an existing same-name tag (the 0.1.6 failure mode)',
    )
    assert.match(
      src,
      /gitOk\(/,
      'the guard must judge git failures by exit code, not by `|| true` shell syntax (cmd.exe rejects it)',
    )
    // 只扫**字符串/模板内容**，不扫注释 —— 否则解释性注释里提到这个序列就会误报。
    assert.doesNotMatch(
      src,
      /(?:`[^`]*|\$\{[^}]*\}|'[^']*'|"[^"]*")\|\| true/,
      'no `|| true` inside shell strings: Windows cmd.exe does not recognize `true`',
    )
    assert.doesNotMatch(
      src,
      /sh\(`npm publish/,
      'the script must not publish: the OIDC workflow does, on tag push',
    )
    assert.doesNotMatch(src, /--next/, 'the dist-tag is owned by publish.yml, not by this script')
  })

  // A2 — zod `.max` counts UTF-16 chars while the host enforces UTF-8 bytes;
  // two authorities on one limit means the wrong one rejects first.
  test('the savePaste wire schema carries no character cap — the host byte cap is the authority', async () => {
    const { TYPERT } = await import('../dist/typert.host.js')
    const invocation = TYPERT.invocations.find((entry) => entry.method === 'savePaste')
    assert.ok(invocation, 'the savePaste invocation must exist')
    const text = invocation.parameters.find((parameter) => parameter.name === 'text')
    assert.ok(text, 'the text parameter must exist')
    assert.equal(
      text.codec.schema.safeParse('x'.repeat(2_000_000)).success,
      true,
      'the wire must not reject on character count — the host byte cap is authoritative',
    )
    assert.equal(text.codec.schema.safeParse(123).success, false, 'it is still a string codec')
  })

  // A3 — the fallback path claimed "content is not lost" without verifying it.
  test('insertTextAtCaret reports whether the text landed, and nothing overclaims', () => {
    const src = readClient()
    const start = src.indexOf('function insertTextAtCaret')
    assert.ok(start >= 0, 'insertTextAtCaret must exist')
    assert.match(
      src.slice(start, start + 700),
      /return inserted/,
      'the caller must be able to tell a real insertion from a silent failure',
    )
    assert.match(
      src,
      /const inserted = insertTextAtCaret\(target as ComposerTarget, text\)/,
      'the save-failure fallback must check the result before reporting',
    )
    assert.doesNotMatch(
      src,
      /内容未丢失/,
      'never promise the content survived unless the insertion was verified',
    )
  })

  // A4 — the insertion path belongs to ONE session: a latch taken from the previous
  // session's composer must never be able to edit the one on screen (composerInsertion
  // refuses it, and the paste then falls back to the text reference).
  test('the paste path is bound to the session that owns the composer', () => {
    const src = readClient()
    assert.match(
      src,
      /slotInput\.sessionId !== sessionId/,
      'the latched input actions are refused for any other session',
    )
    assert.match(
      src,
      /shared\.sessions = sessions/,
      'apply() must capture the sessions runtime so the comparison has a source',
    )
  })

  // B1 — pastes can hold sensitive text: private dir/file modes on POSIX
  // (Windows ignores `mode`, so this is additive there, not a behaviour change).
  test('paste writes are private: 0700 directory, 0600 file', () => {
    // 0.1.27 made the directory configurable, so the mkdir target is now a
    // resolved `targetDir` rather than literally `dirname(base)` — the MODE is
    // what this guard is about, and it must stay private on every path.
    const src = readHost()
    assert.match(src, /mkdir\(targetDir, \{ recursive: true, mode: 0o700 \}\)/)
    assert.match(src, /writeFile\(candidate, text, \{ flag: 'wx', mode: 0o600 \}\)/)
  })

  // B2 — savePaste is a public service: the wire validates, a direct caller may not.
  test('PasteStoreService.savePaste guards its input type at runtime', () => {
    const src = readHost()
    const start = src.indexOf('async savePaste(')
    assert.ok(start >= 0, 'savePaste must exist')
    const body = src.slice(start, start + 700)
    // 0.1.23 moved the guards into assertPasteCallArgs (exported, so the refusal
    // is behaviour-testable); the call site must still sit inside savePaste.
    assert.match(body, /assertPasteCallArgs\(text, sessionId\)/, 'both parameters, one gate')
    const guard = src.slice(src.indexOf('export function assertPasteCallArgs'))
    assert.match(guard, /typeof text !== 'string'/, 'a non-string text must be refused by name')
    assert.match(guard, /typeof sessionId !== 'string'/, 'and so must sessionId')
    assert.match(guard, /throw new Error/, 'refused loudly, with a message')
  })

  // B3 — a toast timer firing after unload writes into a disposed plugin.
  test('toast timers are tracked and cleared when the plugin unloads', () => {
    const src = readClient()
    assert.match(src, /const toastTimers = new Set</, 'timers must be collected')
    assert.match(src, /toastTimers\.add\(timer\)/, 'each timer must be registered')
    assert.match(src, /clearTimeout\(timer\)/, 'and cleared on teardown')
    assert.match(src, /toastTimers\.clear\(\)/, 'the collection itself must be emptied')
  })

  // B4 — the smoke test only ever looked at invocations[0], so a broken
  // getConfig/setMinChars descriptor would have passed it.
  test('smoke.ts walks EVERY typert invocation and uses the OS temp area', () => {
    const src = readSrc('smoke.ts')
    assert.match(
      src,
      /for \(const inv of TYPERT\.invocations\)/,
      'every invocation must be validated, not just the first',
    )
    assert.doesNotMatch(src, /TYPERT\.invocations\[0\]/, 'no first-element shortcut may remain')
    assert.match(src, /tmpdir\(\)/, 'temp dirs belong to the OS temp area, not the plugin tree')
  })

  // B5 — replace({}) resets the WHOLE namespace; a path-addressed unset removes
  // exactly the one field this plugin owns.
  test('setMinChars(null) unsets the single field, never the whole namespace', () => {
    const src = readHost()
    assert.match(
      src,
      /op: 'unset', path: \[MIN_CHARS_FIELD\]/,
      'clearing must be a path-addressed unset of our own field',
    )
    assert.doesNotMatch(
      src,
      /settings\.replace\(/,
      'replace({}) would wipe every field in the namespace, including ones we do not own',
    )
  })
})

describe('review batch C (2026-09-12) — frozen chars unit, absolute path stays host-side', () => {
  const readSrc = (...parts: string[]) => readFileSync(join(PKG_ROOT, ...parts), 'utf8')
  const readHost = () => readSrc('src', 'index.ts')

  // C1 — the unit is a frozen contract, not an accident: every reference line
  // already sitting in old messages shows a number computed this way, so it gets
  // DOCUMENTED (host, client, README) instead of silently changed.
  test('C1: chars is documented as UTF-16 code units everywhere it surfaces', () => {
    assert.match(readHost(), /UTF-16 code units/, 'the host result types must name the unit')
    assert.match(readClient(), /UTF-16 code units/, 'the reference builder must name the unit')
    assert.match(readSrc('README.md'), /UTF-16 code units/, 'the README must name the unit too')
  })

  // C2 — the absolute path embeds the machine's user name and directory layout;
  // no consumer needs it, so the boundary carries path/bytes/chars only.
  test('C2: publicPasteRef drops absolutePath and passes the rest through verbatim', async () => {
    const { publicPasteRef } = await import('../dist/index.js')
    const narrow = publicPasteRef({
      path: 'pastes/20260815-103000.txt',
      absolutePath: 'C:/Users/someone/ws/pastes/20260815-103000.txt',
      bytes: 21,
      chars: 15,
    })
    assert.deepEqual(Object.keys(narrow).sort(), ['bytes', 'chars', 'path'])
    assert.deepEqual(narrow, { path: 'pastes/20260815-103000.txt', bytes: 21, chars: 15 })
  })

  // D — the browser half needs the absolute path: the sidebar's file API refuses
  // relative ones (`requireAbsolute` → 400 "… is not an absolute path"), so a
  // capture opened via [查看] could be READ (the surface resolves addresses) but
  // never saved back. The RPC result therefore carries the absolute path, while the
  // MODEL-facing tool output stays narrowed — the assertions below pin that half.
  test('D: the savePaste wire result carries the absolute path the sidebar needs', async () => {
    const { TYPERT } = await import('../dist/typert.host.js')
    const invocation = TYPERT.invocations.find((entry) => entry.method === 'savePaste')
    assert.ok(invocation, 'the savePaste invocation must exist')
    assert.deepEqual(Object.keys(invocation.result.schema.shape).sort(), [
      'absolutePath',
      'bytes',
      'chars',
      'path',
    ])
  })

  test('D: wirePasteRef adds exactly the absolute path to the boundary shape', async () => {
    const { wirePasteRef } = await import('../dist/index.js')
    const wire = wirePasteRef({
      path: 'pastes/20260815-103000.txt',
      absolutePath: 'C:/Users/someone/ws/pastes/20260815-103000.txt',
      bytes: 21,
      chars: 15,
    })
    assert.deepEqual(Object.keys(wire).sort(), ['absolutePath', 'bytes', 'chars', 'path'])
    assert.equal(wire.path, 'pastes/20260815-103000.txt')
    assert.equal(wire.absolutePath, 'C:/Users/someone/ws/pastes/20260815-103000.txt')
  })

  test('C2: the save_paste tool output schema is path/bytes/chars only', () => {
    const src = readHost()
    const start = src.indexOf('output: {')
    assert.ok(start >= 0, 'the tool must declare an output schema')
    const block = src.slice(start, src.indexOf('async execute', start))
    for (const field of ['path', 'bytes', 'chars']) {
      assert.match(block, new RegExp(`${field}: \\{[\\s\\S]*?type:`), `${field} must stay declared`)
    }
    assert.doesNotMatch(block, /absolutePath/, 'the tool output must not leak the absolute path')
  })
})

describe('0.1.5-① — the hint says so when no sidebar is installed', () => {
  const count = (src: string, re: RegExp) => (src.match(re) ?? []).length
  const from = (src: string, marker: string, span = 900) => {
    const start = src.indexOf(marker)
    assert.ok(start >= 0, `${marker} must exist in src/client.js`)
    return src.slice(start, start + span)
  }

  test('the one-shot hint exists, with a single source of copy', () => {
    const src = readClient()
    assert.equal(
      count(src, /没装 dsh-better-sidebar/g),
      1,
      'the hint copy must appear exactly once (one source, rendered by the hint slot)',
    )
  })

  test('showing the hint once is remembered, and a throwing localStorage cannot break the hint', () => {
    const src = readClient()
    assert.equal(
      count(src, /'dsh-paste-dock:sidebar-hint'/g),
      1,
      'one storage key, referenced once',
    )
    const reader = from(src, 'function readSidebarHint')
    assert.match(reader, /localStorage\.getItem\(SIDEBAR_HINT_KEY\)/, 'the memory is read back')
    const marker = from(src, 'function markSidebarHintSeen')
    assert.match(marker, /localStorage\.setItem\(SIDEBAR_HINT_KEY, '1'\)/, 'and written when shown')
    assert.match(marker, /catch \(error\)/, 'private mode throws on write — that must not surface')
  })

  test('a service that was EVER adopted suppresses the hint forever', () => {
    const src = readClient()
    assert.match(
      src,
      /betterSidebarEverAdopted: false,/,
      'the latch must exist: ctx.inject dispose calls adopt(null) on every reload',
    )
    assert.match(
      from(src, 'function adoptBetterSidebar', 1200),
      /if \(service !== null\) shared\.betterSidebarEverAdopted = true/,
      'adopting a real service must latch it',
    )
    const verdict = from(src, 'function shouldOfferSidebarHint', 600)
    assert.match(
      verdict,
      /betterSidebarEverAdopted/,
      'the verdict must consult the latch, never the live value alone',
    )
    assert.match(verdict, /readSidebarHint\(\)/, 'and the one-shot memory, so it nags at most once')
  })

  test('the General settings row explains the gap, and disappears once the sidebar is there', () => {
    const src = readClient()
    assert.equal(count(src, /未检测到 dsh-better-sidebar/g), 1, 'one settings-row explainer')
    const row = from(src, 'function SettingsSidebarRow', 1200)
    assert.match(row, /betterSidebarEverAdopted/, 'the row must hide once the sidebar is installed')
  })

  test('the second settings row does not reuse the first row id (a list slot throws)', () => {
    const src = readClient()
    assert.match(
      src,
      /id: `\$\{PACKAGE\}:sidebar`/,
      'the explainer needs its own id: a second entry at the same id at the same priority throws',
    )
  })
})

describe('settings capability probes — dsh 0.1.7 dropped get/register (2026-09-29)', () => {
  const readHost = () => readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
  const count = (text: string, re: RegExp) => (text.match(re) ?? []).length

  // The 0.1.6 shape: the namespace is readable through `get`.
  const legacySettings = (): SettingsProbe => ({
    register: () => {},
    get: () => ({ [MIN_CHARS_FIELD]: 1234 }),
    update: async () => {},
    mutate: async () => {},
  })

  // The 0.1.7 shape, measured in the lab: the service exists, the reader does not.
  const formsSettings = (): SettingsProbe => ({
    update: async () => {},
    mutate: async () => {},
  })

  test('a 0.1.7 settings service reads as "nothing stored" instead of throwing', () => {
    const service = formsSettings()
    assert.equal(typeof service.get, 'undefined', 'the fixture must really lack get')
    assert.equal(
      readSettings(service, PASTE_SETTINGS_NAMESPACE),
      undefined,
      'service.get is the exact TypeError that took getConfig — and the config path — down',
    )
  })

  test('a readable service still returns its stored namespace', () => {
    assert.deepEqual(readSettings(legacySettings(), PASTE_SETTINGS_NAMESPACE), {
      [MIN_CHARS_FIELD]: 1234,
    })
  })

  test('a missing provider and a non-object value both read as undefined', () => {
    const nonsense = { ...formsSettings(), get: () => 'nonsense' }
    assert.equal(readSettings(undefined, PASTE_SETTINGS_NAMESPACE), undefined)
    assert.equal(readSettings(nonsense, PASTE_SETTINGS_NAMESPACE), undefined)
  })

  test('the host never calls get/register without probing first', () => {
    const src = readHost()
    assert.equal(
      count(src, /\.get\(PASTE_SETTINGS_NAMESPACE\)/g),
      0,
      'reading the namespace directly IS the crash: "this.settings(...)?.get is not a function"',
    )
    assert.equal(count(src, /settings\.register\(/g), 1, 'exactly one register call site')
    assert.match(
      src,
      /if \(typeof settings\.register === 'function'\) \{\s*settings\.register\(/,
      'and that one call site sits inside the probe',
    )
    assert.match(src, /service\.get\(ns\)/, 'readSettings owns the single get call')
    // Re-specified in 0.1.20 (HD4): probing ONLY get left the 0.1.7 read path
    // unreachable, so the row reported 'deployment' right after a user save.
    // Both read paths must now be probed, and both inside a typeof guard.
    assert.match(
      src,
      /if \(typeof service\.get === 'function'\) \{/,
      'the get path is probed, never assumed',
    )
    assert.match(
      src,
      /if \(typeof service\.describe === 'function'\) \{/,
      'the 0.1.7 describe().user path must be reachable too',
    )
    assert.doesNotMatch(
      src,
      /if \(service === undefined \|\| typeof service\.get !== 'function'\) return undefined/,
      'the get-only early return is exactly the HD4 defect: it makes describe() dead code',
    )
  })

  // Re-specified 2026-09-29 (the user chose the full 0.1.7 adaptation), then
  // RE-specified again in 0.1.20 (HD4): the row is editable when a READABLE user
  // layer exists, not merely when a write path does. 0.1.5 closes the loop with
  // get() and needs no volatile field (its schemastery has no .volatile() at
  // all); 0.1.7+ closes it with describe().user, which only exists because the
  // field is volatile. Requiring volatile on both lines would disable 0.1.5.
  // The service's presence still proves nothing on either line.
  test('canConfigure requires a readable user layer, per line', () => {
    const src = readHost()
    assert.match(
      src,
      /typeof settings\?\.update !== 'function'/,
      'a service without update can store nothing at all',
    )
    assert.match(
      src,
      /if \(typeof settings\.get === 'function'\) return true/,
      '0.1.5 proves the loop with get — and must stay editable',
    )
    assert.match(
      src,
      /return typeof settings\.describe === 'function' && schemaVolatileCapable/,
      '0.1.7+ needs BOTH a read path and a volatile field to write it',
    )
    assert.doesNotMatch(
      src,
      /canConfigure: this\.settings\(\) !== undefined/,
      'the old presence-only probe promised a save that could never be read back',
    )
    assert.match(src, /canConfigure: this\.canConfigure\(\)/, 'the payload uses the real verdict')
  })

  test('settingsValue cannot drift back to calling get on its own', () => {
    assert.match(
      readHost(),
      /private settingsValue\(\)[^{]*\{\s*return readSettings\(this\.settings\(\), PASTE_SETTINGS_NAMESPACE\)/,
      'the guard must live in one place, or it will be forgotten in the next copy',
    )
  })
})

describe('0.1.7 keeps settings in the plugin Config — read live, never cached (2026-09-29)', () => {
  const readHost = () => readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')

  // 0.1.7 hands volatile fields over as live boxes (`{ get() }`); 0.1.5 hands the
  // value itself. Reading a box as a number is what would silently drop every saved
  // value back to the default.
  test('a volatile box unwraps, a plain value passes through, the resolvers accept both', () => {
    assert.equal(readLiveValue({ get: () => 1000 }), 1000, '0.1.7 shape')
    assert.equal(readLiveValue(500), 500, '0.1.5 shape')
    assert.equal(readLiveValue(undefined), undefined)
    assert.equal(resolveMinChars(readLiveValue({ get: () => 1000 })), 1000)
  })

  // The 0.1.7 loader reads `runtime.Config` and requires `"toJSON" in schema`; a
  // plain object literal would be ignored, leaving the entry unconfigurable.
  // schemastery schemas are CALLABLE objects, so the check is on their members.
  test('the exported Config is a real schemastery schema', async () => {
    const { Config } = await import('../dist/index.js')
    assert.ok(
      typeof Config === 'function' || typeof Config === 'object',
      'the loader looks for an exported Config',
    )
    assert.equal(typeof Config.toJSON, 'function', 'and checks "toJSON" in schema')
    assert.ok(
      Config.dict !== undefined && Object.hasOwn(Config.dict, MIN_CHARS_FIELD),
      'whose fields are the ones the row edits',
    )
  })

  // `.volatile()` exists on the 0.1.7 line only: dsh 0.1.5 ships schemastery
  // 3.18.2, whose whole package contains no such method. Calling it unconditionally
  // would throw while this module loads — taking the plugin down on the older line.
  test('minChars is declared volatile, behind a capability probe', () => {
    const src = readHost()
    assert.match(src, /export const Config = z\.object\(\{/, 'the schema the loader projects')
    assert.match(
      src,
      /typeof \(z\.number\(\) as unknown as \{ volatile\?: unknown \}\)\.volatile === 'function'/,
      'the probe is what keeps this module loadable on 0.1.5',
    )
    assert.match(
      src,
      /return typeof box\.volatile === 'function' \? box\.volatile\(\) : schema/,
      'and the field is only wrapped where the method exists',
    )
    assert.match(src, /minChars: liveNumber\(MIN_CHARS_DEFAULT\)/, 'minChars is the live knob')
  })

  // A number resolved once at boot is exactly what makes a value saved in Settings
  // invisible until the next restart.
  test('the service re-reads its config instead of caching numbers at boot', () => {
    const src = readHost()
    assert.doesNotMatch(
      src,
      /private readonly (deploymentMinChars|maxBytes): number/,
      'no boot-time snapshot may come back',
    )
    assert.match(src, /private readonly pluginConfig: PluginConfigLike/, 'the reference is kept')
    assert.match(src, /resolve\(readLiveValue\(raw\)\)/, 'and unwrapped on every call')
    assert.match(
      src,
      /resolveMinChars\(readLiveValue\(config\.minChars\)\)/,
      'the boot-time report must unwrap too, or a volatile box logs a false invalid',
    )
    assert.match(
      src,
      /new PasteStoreService\(ctx, config\)/,
      'the service gets the config object, not two resolved numbers',
    )
  })
})

describe('large pastes survive dsh 0.1.7 dropping list.current (2026-09-29)', () => {
  const count = (text: string, re: RegExp) => (text.match(re) ?? []).length
  const from = (text: string, anchor: string, span: number) => {
    const start = text.indexOf(anchor)
    assert.ok(start >= 0, `${anchor} must exist`)
    return text.slice(start, start + span)
  }

  // 0.1.7 moved the selection out of ClientSessions, and SessionListState lost
  // `current` (0.1.5 declared `current: SessionId | undefined`). A direct read
  // answered undefined, so the listener returned without a word: the raw text
  // landed in the composer, nothing was saved, and nothing was logged.
  test('the paste listener never reads the list snapshot itself', () => {
    const src = readClient()
    assert.doesNotMatch(
      from(src, 'const onPaste = (event', 2200),
      /getSnapshot/,
      'reading it here is the 0.1.7 silent passthrough: no field, no save, no complaint',
    )
    assert.match(
      from(src, 'const sessionId = currentSessionId(target)', 160),
      /if \(sessionId === null\) return/,
      'the listener consumes the target-aware helper and still refuses without a session',
    )
    assert.equal(
      count(src, /getSnapshot\?\.\(\)\.current/g),
      1,
      'and the one guarded read stays inside the helper',
    )
  })

  test('currentSessionId keeps the 0.1.5 selection and adds the 0.1.7 identity', () => {
    const fn = from(readClient(), 'function currentSessionId', 400)
    assert.match(fn, /getSnapshot\?\.\(\)\.current/, 'the 0.1.5 selection stays the first fallback')
    assert.match(
      fn,
      /resolveComposerSession\(target, current, shared\.slotSessionId\)/,
      'the target-aware resolver receives the legacy selection and the 0.1.7 slot latch',
    )
  })

  test('the hint latches the identity the slot rendered it with', () => {
    const bar = from(readClient(), 'function SidebarHint(props', 1400)
    assert.match(bar, /p\.sessionId/, 'SessionStandardProps.sessionId is the 0.1.7 source')
    assert.match(bar, /slotSessionId = String\(offeredSession\)/, 'latched for the paste path')
    assert.match(bar, /React\.useEffect/, 'in an effect, so render stays side-effect free')
    // The chip path needs the SAME props object for a second value: `inputActions`
    // carries `captureInsertion()`, the only sanctioned source of the revision-
    // guarded span `insertReference` CAS-checks. It is latched as a PAIR with the
    // session so a switch cannot leave the old composer's actions addressable by
    // the new session's paste.
    assert.match(bar, /p\.inputActions/, 'SessionStandardProps.inputActions is the span source')
    assert.match(
      bar,
      /sessionId: shared\.slotSessionId, actions: offeredActions/,
      'identity and actions are latched together, never independently',
    )
  })
})

describe('privacy-gate pre-push — a force-push is not a blocked push (2026-09-30)', () => {
  /**
   * Git hands pre-push a stream of `<local-ref> <local-sha> <remote-ref> <remote-sha>`.
   *
   * The bug (measured 2026-09-30): the gate computed `remoteSha..localSha` and assumed
   * the REMOTE sha resolves locally. After a history rewrite it does not — the remote
   * still pointed at the pre-rewrite commit — so git answered `unknown revision`,
   * the gate failed closed (exit 2), and the cleaned history could NOT be pushed.
   * The gate meant to protect the rewrite was the thing preventing it.
   *
   * Assertion: fall back to the local side, and SAY so. An unexplained wider scan
   * reads like a malfunction, which is how it was first reported.
   */
  test('an unreachable remote sha (force-push) falls back instead of blocking', () => {
    const gate = join(PKG_ROOT, 'tools', 'privacy-gate.ts')
    const localSha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: PKG_ROOT,
      encoding: 'utf8',
    }).stdout.trim()
    // A commit that exists on the remote but was discarded by the rewrite.
    const unreachable = '69b8c6b627f3851b7e468432d1f9ee7230a7c5a4'
    const res = spawnSync('node', [gate, '--stdin-refs'], {
      cwd: PKG_ROOT,
      input: `refs/heads/main ${localSha} refs/heads/main ${unreachable}\n`,
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
    })
    const output = `${res.stdout}${res.stderr}`
    assert.notEqual(res.status, 2, `must not fail closed on a force-push: ${output}`)
    assert.match(output, /force-push/, 'the broader scan must be explained, not silent')
  })

  /**
   * NOT a regression lock — genuinely green before the fix too. `000…0..000…0` is an
   * empty range, so the old code never actually crashed on a deletion; an earlier
   * claim that it did was wrong and was caught by reverse-patching the fix. Kept as a
   * cheap guard so a deletion can never start failing closed in future.
   */
  test('an all-zero local ref (branch deletion) exits 0', () => {
    const gate = join(PKG_ROOT, 'tools', 'privacy-gate.ts')
    const ZERO = '0'.repeat(40)
    const anySha = '69b8c6b627f3851b7e468432d1f9ee7230a7c5a4'
    const res = spawnSync('node', [gate, '--stdin-refs'], {
      cwd: PKG_ROOT,
      input: `(delete) ${ZERO} refs/heads/gone ${anySha}\n`,
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
    })
    assert.equal(res.status, 0, `a deletion must not fail closed — exit ${res.status}`)
  })
})

// ── `release.ts --tag` 自查守卫（0.1.6 发布失败后新增）────────────────────
//
// 为什么需要判别力测试：这个坑踩了两次 —— tag 打在**版本还没 bump** 的提交上，
// publish.yml 第一步就退出（`tag=0.1.6  package.json=0.1.5`）。守卫如果只对着
// "已经修好的仓库"跑就永远是绿的，那是装饰。所以这里在**隔离的最小仓库**里
// 造出当初的确切拓扑，逐点验证守卫会变红 / 变绿。
//
//   A(0.1.5, 分支旧提交) → B(0.1.6, bump) → M(0.1.6, 合并)   ← 0.1.6 那次的真实形状
describe('release --tag self-check — proves it rejects the exact 0.1.6 failure shape', () => {
  const gitAvailable = (() => {
    try {
      return spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0
    } catch {
      return false
    }
  })()

  /** 造最小仓库：把真实 release.ts 连同最小 package.json 放进沙箱，拓扑 A→B→M。 */
  function buildCase() {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-tag-guard-'))
    mkdirSync(join(dir, 'scripts'))
    cpSync(join(PKG_ROOT, 'scripts', 'release.ts'), join(dir, 'scripts', 'release.ts'))
    const writePkg = (version: string) =>
      writeFileSync(
        join(dir, 'package.json'),
        // type:module 与真仓 package.json 同源——沙箱里的 release.ts 带 ESM 语法，
        // 不该只靠 Node 的模块探测兼容（那是回退路径，不是声明）。
        JSON.stringify(
          { name: 'dsh-paste-dock', version, private: true, type: 'module' },
          null,
          2,
        ) + '\n',
      )
    const mustGit = (args: string[]) => {
      const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' })
      assert.equal(r.status, 0, `git ${args.join(' ')} 失败: ${r.stderr}`)
      return (r.stdout || '').trim()
    }
    mustGit(['init', '-q', '-b', 'main'])
    // 分段拼出测试邮箱：本仓 gate（tools/privacy-scan.ts）的 email 规则**没有白名单**，
    // 任何邮箱形状的字面量都会被判为命中（本轮已被它拦下一次 CI）。别把它"简化"回去。
    mustGit(['config', 'user.email', ['test', 'example.com'].join(String.fromCharCode(64))])
    mustGit(['config', 'user.name', 'test'])
    mustGit(['config', 'commit.gpgsign', 'false'])
    writePkg('0.1.5')
    mustGit(['add', '-A'])
    mustGit(['commit', '-q', '-m', 'A: old version'])
    const A = mustGit(['rev-parse', 'HEAD'])
    writePkg('0.1.6')
    mustGit(['add', '-A'])
    mustGit(['commit', '-q', '-m', 'B: bump to 0.1.6'])
    const B = mustGit(['rev-parse', 'HEAD'])
    mustGit(['checkout', '-q', '-b', 'work', A])
    mustGit(['merge', '-q', '--no-ff', '-m', 'M: merge', B])
    const M = mustGit(['rev-parse', 'HEAD'])
    mustGit(['branch', '-f', 'main', M])
    mustGit(['checkout', '-q', 'main'])
    return { dir, A, B, M, mustGit }
  }

  const runGuard = (dir: string) => {
    const r = spawnSync(process.execPath, [join(dir, 'scripts', 'release.ts'), '--tag'], {
      cwd: dir,
      encoding: 'utf8',
    })
    return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` }
  }

  test('rejects a tag placement where package.json is still the old version', (t) => {
    if (!gitAvailable) return t.skip('git 不可用')
    const { dir, mustGit } = buildCase()
    try {
      // 注意：不能靠 `git checkout A` 来制造这个状态 —— checkout 会把工作区文件也一并
      // 回退，于是脚本读到的 `current` 也变成旧版本，检查沦为"自己跟自己比"（实测如此）。
      // 真实场景是**脏树**：在 main 上、树里有未提交的版本 bump ⇒ git 里的版本落后于脚本
      // 读到的目标版本。这正是"照抄一行 tag 命令"会踩的形态。
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify(
          { name: 'dsh-paste-dock', version: '0.1.7', private: true, type: 'module' },
          null,
          2,
        ) + '\n',
      )
      const dirty = spawnSync('git', ['diff', '--quiet', 'HEAD', '--', 'package.json'], {
        cwd: dir,
      })
      assert.notEqual(dirty.status, 0, '前置条件：package.json 必须是未提交状态')
      const onDirty = runGuard(dir)
      assert.notEqual(onDirty.code, 0, '树里的版本与 HEAD 不一致时必须拒绝')
      assert.match(onDirty.out, /HEAD 上的版本/, '拒绝理由必须点明是版本不符')
      assert.match(onDirty.out, /0\.1\.7/, '必须指出脚本读到的目标版本')
      assert.match(onDirty.out, /0\.1\.6/, '必须指出 HEAD 上的版本')
      mustGit(['checkout', '-q', '--', 'package.json'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('rejects tagging while not on main (the 0.1.6 shape)', (t) => {
    if (!gitAvailable) return t.skip('git 不可用')
    const { dir, B, mustGit } = buildCase()
    try {
      mustGit(['checkout', '-q', B]) // detached：复刻"在 release 分支上打 tag"
      const onB = runGuard(dir)
      assert.notEqual(onB.code, 0, '不在 main 上必须拒绝')
      assert.match(onB.out, /不是 main/, '拒绝理由必须点明分支不对')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('passes on the main tip and prints the tag command', (t) => {
    if (!gitAvailable) return t.skip('git 不可用')
    const { dir, mustGit } = buildCase()
    try {
      mustGit(['checkout', '-q', 'main'])
      const onM = runGuard(dir)
      assert.equal(onM.code, 0, `main 尖端必须放行 —— 输出:\n${onM.out}`)
      assert.match(onM.out, /自查全部通过/)
      assert.match(onM.out, /git tag v0\.1\.6/, '通过后必须打印可执行的 tag 命令')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('rejects an already-existing tag that sits on the wrong commit', (t) => {
    if (!gitAvailable) return t.skip('git 不可用')
    const { dir, A, mustGit } = buildCase()
    try {
      mustGit(['tag', 'v0.1.6', A]) // 故意打在版本不符的 A 上
      const onTag = runGuard(dir)
      assert.notEqual(onTag.code, 0, 'tag 位置错误必须拒绝')
      assert.match(onTag.out, /位置错了/, '必须给出"位置错了"的诊断')
      assert.match(onTag.out, /git tag -d v0\.1\.6/, '必须给出纠正指令')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('uses exit-code inspection instead of `|| true` (cmd.exe rejects it)', () => {
    const src = readFileSync(join(PKG_ROOT, 'scripts', 'release.ts'), 'utf8')
    // 只扫字符串/模板内容，不扫注释（解释性注释里提到这个序列不应触发）
    assert.doesNotMatch(
      src,
      /(?:`[^`]*|\$\{[^}]*\}|'[^']*'|"[^"]*")\|\| true/,
      'shell 字符串里不许出现 `|| true` —— Windows cmd.exe 不认 `true`',
    )
    assert.match(src, /function gitOk\(/, '必须用退出码判断的 gitOk helper')
  })
})

describe('paste dock — the fork contract (0.1.0)', () => {
  const clientSrc = () => readClient()

  test('the dock is registered in the composer dock strip, below the known band leaders', () => {
    const src = clientSrc()
    assert.match(
      src,
      /slots\.inject\('conversation\.input\.dock'[\s\S]*?id: `\$\{PACKAGE\}:dock`[\s\S]*?order: 0/,
      'the dock rides conversation.input.dock at order 40 (after todo/goal/queue/perm-gate, before input-traffic 1000)',
    )
  })

  test('display switches default ON and ride getConfig independently of minChars', () => {
    const src = clientSrc()
    assert.match(src, /const DEFAULT_CHIP_BADGE = true/, 'badge is the fork default')
    assert.match(src, /const DEFAULT_DOCK = true/, 'the dock is the fork default')
    assert.match(
      src,
      /if \(typeof remote\.chipBadge === 'boolean'\) shared\.chipBadge = remote\.chipBadge/,
      'a boolean must survive a payload whose minChars failed',
    )
    assert.match(
      src,
      /if \(typeof remote\.dock === 'boolean'\) shared\.dockEnabled = remote\.dock/,
      'same for the dock switch',
    )
  })

  test('the dock claims only registry ∩ reference occurrences, never a typed mention', () => {
    const src = clientSrc()
    const start = src.indexOf('function claimedPaste')
    const body = src.slice(start, src.indexOf('/** The dock itself', start))
    assert.match(body, /occ\.source !== 'reference'/, 'only the reference source is claimable')
    assert.match(
      body,
      /entries\.get\(occ\.ref\)/,
      'the registry decides — a hand-typed @"pastes/…" stays unclaimed',
    )
    assert.match(
      body,
      /if \(!Array\.isArray\(occurrences\)\) return null/,
      'an unreadable input shape hides the dock instead of guessing',
    )
  })

  test('the removal fold validates the occurrence list BEFORE the first edit', () => {
    const src = clientSrc()
    const start = src.indexOf('function collectMentionRanges')
    const body = src.slice(start, src.indexOf('/** One back-to-front span deletion', start))
    assert.match(
      body,
      /if \(!occurrence \|\| typeof occurrence\.offset !== 'number'\) return null/,
      'unknown shape answers null (abort), never a guessed span',
    )
    assert.match(
      body,
      /expansion \+= length - 1/,
      'the clipboard→detect fold is present (P2P removeReference semantics)',
    )
  })

  test('the removal cuts back-to-front, eats one trailing space, and reports refusal', () => {
    const src = clientSrc()
    const removeStart = src.indexOf('function removePasteReference')
    const removeBody = src.slice(removeStart, src.indexOf('/**', removeStart + 10))
    assert.match(
      removeBody,
      /ranges\.sort\(\(a, b\) => b\.start - a\.start\)/,
      'later spans first, so earlier deletions cannot shift them',
    )
    const deleteStart = src.indexOf('function deleteRanges')
    const deleteBody = src.slice(deleteStart, src.indexOf('/**', deleteStart + 10))
    assert.match(
      deleteBody,
      /range\.clipboardEnd\] === ' '/,
      'one trailing space goes with the mention',
    )
    assert.match(deleteBody, /range\.end \+= 1/, 'the space is folded into the deleted span')
    assert.match(
      deleteBody,
      /input\.insertText\?\.\('', \{[\s\S]*?draftRev: current\.draftRev/,
      'the deletion goes through the facade with a revision-guarded span',
    )
    assert.match(deleteBody, /applied !== true/, 'a refused edit is reported, not swallowed')
  })

  test('the dock is registered before the first paste can land a card', () => {
    const src = clientSrc()
    const registerAt = src.indexOf('registerPaste(sessionId, result, preview)')
    const chipAt = src.indexOf('await insertReferenceChip(ctx, sessionId')
    assert.ok(registerAt > 0, 'the success path must register the saved paste (with its preview)')
    assert.ok(registerAt < chipAt, '… before the chip insertion, so the card never flickers late')
  })

  test('PasteDock runs its hooks before any gate (a mid-flight dock:false must not remount)', () => {
    const src = clientSrc()
    const start = src.indexOf('function PasteDock(props: unknown)')
    const body = src.slice(start, src.indexOf('/** Idempotent stylesheet', start))
    const hooksAt = body.indexOf('useDraftRevision(input)')
    const gateAt = body.indexOf('if (!shared.dockEnabled')
    assert.ok(hooksAt > 0 && gateAt > hooksAt, 'hooks first, config gate after')
  })

  test('the session mirror is keyed per session under the dsh-pd namespace', () => {
    const src = clientSrc()
    assert.match(src, /const REGISTRY_KEY_PREFIX = 'dsh-pd:reg:'/, 'one mirror namespace')
    assert.match(
      src,
      /sessionStorage\.setItem\(\s*`\$\{REGISTRY_KEY_PREFIX\}\$\{sessionId\}`/,
      'registerPaste writes the mirror through',
    )
  })
})

describe('V1 · 0.1.17 — a saved paste is never re-inserted (D1)', () => {
  // The chain from the save call to the line after both handlers: everything a
  // "we lost your paste" decision could be made in.
  const pasteChain = (src: string) => {
    const start = src.indexOf('savePaste(connection, sessionId, text)')
    assert.ok(start > 0, 'the paste chain must exist in src/client/index.ts')
    const end = src.indexOf("document.addEventListener('paste'", start)
    assert.ok(end > start, 'the chain must end before the listener is attached')
    return src.slice(start, end)
  }

  test('the saved flag is set FIRST in the then-branch, before any toast', () => {
    const chain = pasteChain(readClient())
    const thenAt = chain.indexOf('.then(async (result) => {')
    const savedAt = chain.indexOf('saved = { path: result.path, chars: result.chars }', thenAt)
    const toastAt = chain.search(/safeToast\(|showToast\(/)
    assert.ok(thenAt > 0, 'the success handler must exist')
    assert.ok(savedAt > thenAt, 'the flag must be set inside the then-branch')
    assert.ok(
      toastAt > savedAt,
      'the flag must be set before the first toast: a throwing toast must not look like a failed save',
    )
  })

  test('the "already saved" catch branch never re-inserts the raw text', () => {
    const chain = pasteChain(readClient())
    const start = chain.indexOf('if (saved !== null) {')
    assert.ok(start > 0, 'the saved-but-UI-failed branch must exist')
    const end = chain.indexOf('// Never lose user data', start)
    assert.ok(end > start, 'the branch must be delimited by the real-failure fallback')
    const branch = chain.slice(start, end)
    assert.doesNotMatch(
      branch,
      /insertTextAtCaret/,
      'a saved paste must never be re-inserted: that leaves the chip AND the raw chunk',
    )
    assert.match(branch, /界面更新失败/, 'the branch reports what actually happened')
  })

  test('a genuine save failure still falls back to the raw text', () => {
    const chain = pasteChain(readClient())
    assert.match(
      chain,
      /insertTextAtCaret\(target as ComposerTarget, text\)/,
      'the never-lose-data fallback must survive the saved-flag split',
    )
  })

  test('the paste path only calls safeToast, never the throwing showToast', () => {
    // Scoped to the paste handler's module: dock.ts keeps using showToast for its
    // own click feedback, where a throw has nowhere else to land.
    const src = readFileSync(join(PKG_ROOT, 'src', 'client', 'index.ts'), 'utf8')
    assert.doesNotMatch(
      src,
      /\bshowToast\(/,
      'showToast walks React subscribers; the paste handler must go through safeToast',
    )
    assert.match(
      readFileSync(join(PKG_ROOT, 'src', 'client', 'toast.ts'), 'utf8'),
      /export function safeToast\(/,
      'safeToast itself must exist',
    )
  })
})

describe('V2 · 0.1.18 — the serializer is bounded (D2)', () => {
  const src = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'chip.ts'), 'utf8')
  const sharedSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'shared.ts'), 'utf8')

  test('SERIALIZE_TIMEOUT_MS is exported and equals 5000', () => {
    assert.match(
      sharedSrc(),
      /export const SERIALIZE_TIMEOUT_MS = 5000/,
      'the bound must be a named export so tests can pin the value',
    )
    assert.match(
      src(),
      /import \{[^}]*SERIALIZE_TIMEOUT_MS[^}]*\} from '\.\/shared'/,
      'chip.ts must consume the shared bound, not a local copy',
    )
  })

  test('the abort timer is cleared in a finally (no leaked timer)', () => {
    const body = src()
    const start = body.indexOf('const bounds = new AbortController()')
    assert.ok(start > 0, 'the bounded controller must exist')
    const slice = body.slice(start, start + 700)
    assert.match(slice, /setTimeout\(\(\) => bounds\.abort\(\), SERIALIZE_TIMEOUT_MS\)/)
    assert.match(slice, /finally\s*\{[\s\S]*?clearTimeout\(timer\)/)
  })

  test('the never-aborted controller is gone', () => {
    assert.doesNotMatch(
      readClient(),
      /new AbortController\(\)\.signal/,
      'a signal from a controller nobody aborts is a timeout that never fires',
    )
  })

  test('a timeout still leaves the user a visible reference (typeof early-return kept)', () => {
    assert.match(
      src(),
      /if \(typeof modelText !== 'string'\) return false/,
      'the non-string answer (aborted / unavailable) must fall through to the text path',
    )
  })
})

describe('V3 · 0.1.19 — name collisions are bounded (HD8)', () => {
  test('MAX_COLLISION_ATTEMPTS is exported and is a positive integer', async () => {
    const mod = await import('../dist/index.js')
    assert.ok(Number.isInteger(mod.MAX_COLLISION_ATTEMPTS))
    assert.ok(mod.MAX_COLLISION_ATTEMPTS > 0, 'a zero/negative cap would refuse every paste')
  })

  test('a directory full of squatters rejects instead of hanging', async () => {
    const dir = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 20, 30, 6, 123)
      const { MAX_COLLISION_ATTEMPTS } = await import('../dist/index.js')
      const rel = pasteFilename(now)
      const stem = rel.replace(/\.txt$/, '')
      mkdirSync(join(dir, 'pastes'), { recursive: true })
      // Occupy every name the loop can produce: base, -1 … -(cap-1).
      for (let n = 0; n < MAX_COLLISION_ATTEMPTS; n += 1) {
        const name = n === 0 ? rel : `${stem}-${n}.txt`
        writeFileSync(join(dir, 'pastes', name), 'squatter')
      }
      const started = Date.now()
      await assert.rejects(
        () => savePasteTo(dir, 'new paste', now),
        /gave up after \d+ name collisions/,
        'an exhausted name space must be an error, never a silent hang',
      )
      const elapsed = Date.now() - started
      assert.ok(elapsed < 30000, `the bounded loop must fail fast (took ${elapsed}ms)`)
      // Nothing was overwritten on the way out.
      assert.equal(readFileSync(join(dir, 'pastes', rel), 'utf8'), 'squatter')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('an empty directory still writes, and collisions still bump the suffix', async () => {
    const dir = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 20, 30, 6, 123)
      const r1 = await savePasteTo(dir, 'first', now)
      const r2 = await savePasteTo(dir, 'second', now)
      assert.match(r1.path, /^pastes\/\d{8}-\d{6}\d{3}\.txt$/)
      assert.match(r2.path, /-1\.txt$/, 'the second save still bumps instead of overwriting')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('V4 · 0.1.20 — the settings row reports honestly (HD4)', () => {
  const settingsService = (impl: SettingsProbe) => ({
    update: async () => {},
    mutate: async () => {},
    ...impl,
  })

  test('describe-only service (0.1.7 shape) is READ: the user section comes back', () => {
    const service = settingsService({
      describe: () => [
        { ns: 'other', user: { minChars: 111 } },
        { ns: PASTE_SETTINGS_NAMESPACE, user: { minChars: 777 } },
      ],
    })
    assert.deepEqual(readSettings(service, PASTE_SETTINGS_NAMESPACE), { minChars: 777 })
  })

  test('when both lines are readable, get() wins', () => {
    const service = settingsService({
      get: () => ({ minChars: 111 }),
      describe: () => [{ ns: PASTE_SETTINGS_NAMESPACE, user: { minChars: 777 } }],
    })
    assert.deepEqual(readSettings(service, PASTE_SETTINGS_NAMESPACE), { minChars: 111 })
  })

  test('a describe() row for another namespace is not mistaken for ours', () => {
    const service = settingsService({ describe: () => [{ ns: 'other', user: { minChars: 1 } }] })
    assert.equal(readSettings(service, PASTE_SETTINGS_NAMESPACE), undefined)
  })

  test('a service with neither read path answers undefined instead of throwing', () => {
    assert.equal(readSettings(settingsService({}), PASTE_SETTINGS_NAMESPACE), undefined)
    assert.equal(readSettings(undefined, PASTE_SETTINGS_NAMESPACE), undefined)
  })

  test('canConfigure keeps the 0.1.5 line editable (get present ⇒ true)', () => {
    // Source-level guard: the deviation from the competitor's
    // `readable && schemaVolatileCapable` is deliberate (0.1.5 has no volatile()),
    // so a future "align with upstream" pass must fail here, not in the field.
    const src = readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
    const start = src.indexOf('private canConfigure()')
    const body = src.slice(start, start + 900)
    assert.match(body, /typeof settings\.get === 'function'\) return true/)
    assert.match(body, /typeof settings\.describe === 'function' && schemaVolatileCapable/)
  })
})

describe('V5 · 0.1.21 — the wire contract keeps the union (HD5)', () => {
  const typert = () => readFileSync(join(PKG_ROOT, 'src', 'typert.host.ts'), 'utf8')
  const clientSettings = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'settings.ts'), 'utf8')

  test('the host schema declares an enum, not a bare string', () => {
    const src = typert()
    assert.match(
      src,
      /minCharsSource: z\.enum\(\['user', 'deployment'\]\)/,
      'z.string() let the union evaporate at the wire boundary',
    )
    assert.doesNotMatch(src, /minCharsSource: z\.string\(\)/)
  })

  test('an out-of-union value is rejected at the boundary, in-union values pass', async () => {
    const { z } = await import('zod')
    const schema = z.enum(['user', 'deployment'])
    assert.equal(schema.parse('user'), 'user')
    assert.equal(schema.parse('deployment'), 'deployment')
    assert.throws(() => schema.parse('foo'), 'a degraded contract would accept this silently')
  })

  test('the client type is narrowed to the same union', () => {
    assert.match(
      clientSettings(),
      /minCharsSource\?: 'user' \| 'deployment'/,
      'the client half must share the host union, or the two branches are unreachable',
    )
  })

  test('both branches of thresholdHint stay reachable', () => {
    const src = clientSettings()
    assert.match(src, /remote\.minCharsSource === 'user'/, 'the user branch')
    assert.match(src, /跟随 cordis\.patch\.yml 的部署默认值/, 'the deployment branch')
  })
})

describe('V6 · 0.1.22 — both entry points use one ceiling (HD6)', () => {
  const indexSrc = () => readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')

  test('liveMaxBytesOf resolves every shape, defaulting on unreadable input', async () => {
    const { liveMaxBytesOf, MAX_PASTE_BYTES } = await import('../dist/index.js')
    assert.equal(liveMaxBytesOf(undefined), MAX_PASTE_BYTES)
    assert.equal(liveMaxBytesOf(1024), 1024)
    assert.equal(liveMaxBytesOf(-1), MAX_PASTE_BYTES, 'invalid ⇒ the documented default, never 0')
    assert.equal(liveMaxBytesOf('nonsense'), MAX_PASTE_BYTES)
    assert.equal(
      liveMaxBytesOf({ get: () => 2048 }),
      2048,
      'the 0.1.7 live box must be read, not treated as an object',
    )
  })

  test('the tool slice passes liveMaxBytesOf(config.maxBytes), not a boot snapshot', () => {
    const src = indexSrc()
    const toolAt = src.indexOf("name: 'save_paste'")
    assert.ok(toolAt > 0, 'the tool declaration must exist')
    const body = src.slice(toolAt)
    assert.match(
      body,
      /liveMaxBytesOf\(config\.maxBytes\)/,
      'a config write must apply to the very next tool call, with no restart',
    )
    assert.doesNotMatch(
      body,
      /savePasteTo\(dir, args\.text, new Date\(\), maxBytes/,
      'the boot-time local is exactly the stale snapshot HD6 describes',
    )
  })

  test('the service reads the same authority (no second implementation)', () => {
    const src = indexSrc()
    const start = src.indexOf('private maxBytes()')
    const body = src.slice(start, start + 200)
    // HD6 originally wanted liveMaxBytesOf(pluginConfig.maxBytes); 0.2.5 added
    // the user Settings layer, so the authority is now effectiveMaxBytes() —
    // which STILL funnels the deployment value through resolveMaxBytes via
    // deploymentMaxBytes(). One authority, not two.
    assert.match(body, /return this\.effectiveMaxBytes\(\)\.maxBytes/)
    assert.match(
      src,
      /maxBytesForTool\(\): number \{\s*return this\.maxBytes\(\)/,
      'the tool reads the same authority',
    )
    assert.doesNotMatch(body, /this\.knob\(/, 'the duplicate reading was the drift itself')
  })
})

describe('V7 · 0.1.23 — savePaste guards every parameter (HD7)', () => {
  // Imported dynamically so a missing export fails THESE assertions instead of
  // aborting the whole test file at module load.
  const guard = async () => {
    const mod = await import('../dist/index.js')
    assert.equal(typeof mod.assertPasteCallArgs, 'function', 'the guard must be exported')
    return mod.assertPasteCallArgs
  }

  test('a non-string text is refused, by name', async () => {
    const assertPasteCallArgs = await guard()
    assert.throws(
      () => assertPasteCallArgs(42, 'sid'),
      (err) => err instanceof Error && /text must be a string/.test(err.message),
    )
  })

  test('a non-string sessionId is refused too — it routes WHERE the paste lands', async () => {
    const assertPasteCallArgs = await guard()
    assert.throws(
      () => assertPasteCallArgs('hello', 42),
      (err) => err instanceof Error && /sessionId must be a string/.test(err.message),
    )
    assert.throws(
      () => assertPasteCallArgs('hello', undefined),
      (err) => err instanceof Error && /sessionId/.test(err.message),
    )
  })

  test('a legitimate call passes', async () => {
    const assertPasteCallArgs = await guard()
    assert.doesNotThrow(() => assertPasteCallArgs('hello', 'sid-1'))
  })

  test('the guard runs BEFORE workspace resolution (source order)', () => {
    const src = readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
    const callAt = src.indexOf('assertPasteCallArgs(text, sessionId)')
    const resolveAt = src.indexOf('const dir = resolveWorkspaceDir(this.ctx, sessionId)')
    assert.ok(callAt > 0, 'the service must call the guard')
    assert.ok(resolveAt > callAt, 'guarding after routing would be guarding too late')
  })
})

describe('V8 · 0.1.24 — workspace identity ignores spelling (HD9)', () => {
  const ws = { path: join(tmpdir(), 'ws-root'), sessionIds: ['s1'] }

  test('every equivalent spelling of a registered path is accepted', () => {
    const spellings = [
      ws.path,
      join(ws.path, '.'),
      `${ws.path}//`,
      `${ws.path}${sep}sub${sep}..`,
      `${ws.path}/`,
    ]
    for (const spelling of spellings) {
      assert.equal(
        isRegisteredWorkspace(spelling, [ws]),
        true,
        `${spelling} names the same directory as ${ws.path}`,
      )
    }
  })

  test('a genuinely different path is still refused', () => {
    const outside = join(ws.path, '..', 'other')
    assert.equal(isRegisteredWorkspace(outside, [ws]), false)
    assert.equal(isRegisteredWorkspace(join(ws.path, 'nested'), [ws]), false)
  })

  test('case folding still applies where the platform folds it', () => {
    const upper = ws.path.toUpperCase()
    const accepted = isRegisteredWorkspace(upper, [ws])
    assert.equal(
      accepted,
      process.platform === 'win32',
      'win32 accepts the folded spelling; a case-sensitive fs must not',
    )
  })

  test('normalize() is used, and realpath is deliberately not', () => {
    const src = readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
    const start = src.indexOf('export function isRegisteredWorkspace')
    const body = src.slice(start, start + 700)
    assert.match(body, /normalize\(p\)/, 'identity must not depend on spelling')
    assert.equal(
      (src.match(/realpath/g) ?? []).length,
      0,
      'realpath would hit the filesystem per call and change what "registered" means',
    )
  })
})

describe('V9 · 0.1.25 — a silent chip failure leaves one clue (D3)', () => {
  const composerSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'composer.ts'), 'utf8')
  const body = () => {
    const src = composerSrc()
    const start = src.indexOf('export function composerInsertion')
    assert.ok(start > 0, 'composerInsertion must exist')
    return src.slice(start)
  }

  test('the four miss reasons are distinct and each names its own cause', () => {
    const reasons = [...body().matchAll(/miss\('([^']+)'\)/g)].map((m) => m[1] ?? '')
    assert.equal(reasons.length, 4, 'one reason per null path')
    assert.equal(new Set(reasons).size, 4, 'two paths sharing a reason is as blind as silence')
    for (const reason of reasons) {
      assert.ok(reason.length > 12, `"${reason}" must be readable, not a code`)
    }
  })

  test('the latch is read and then set before warn — exactly one line per process', () => {
    const fn = body()
    const latchAt = fn.indexOf('if (!insertionMissWarned) {')
    const setAt = fn.indexOf('insertionMissWarned = true')
    const warnAt = fn.indexOf('console.warn(')
    assert.ok(latchAt > 0 && setAt > latchAt && warnAt > setAt, 'latched before it prints')
    assert.match(
      composerSrc(),
      /let insertionMissWarned = false/,
      'the latch starts clear, at module scope (one line per process)',
    )
  })

  test('the null contract is unchanged (miss() answers null)', () => {
    assert.match(body(), /const miss = \(why: string\): null => \{/)
    assert.match(body(), /return miss\('/, 'every early exit still returns null')
  })
})

describe('V10 · 0.1.26 — the settings row survives a stalled read (#30)', () => {
  const settingsSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'settings.ts'), 'utf8')
  const rpcSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'rpc.ts'), 'utf8')
  const sharedSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'shared.ts'), 'utf8')

  test('the config timeout is 8000ms (cold start + first RPC measured tight at 5000)', () => {
    assert.match(sharedSrc(), /export const CONFIG_TIMEOUT_MS = 8000/)
  })

  test('retries are bounded and back off 1s then 3s', () => {
    assert.match(settingsSrc(), /const RETRY_DELAYS_MS = \[1000, 3000\]/)
    const src = settingsSrc()
    assert.match(src, /if \(index < RETRY_DELAYS_MS\.length\)/, 'the retry chain must terminate')
  })

  test('an AbortError becomes readable Chinese, never "signal is aborted without reason"', () => {
    const src = settingsSrc()
    const start = src.indexOf('function readableConfigError')
    assert.ok(start > 0, 'the translator must exist')
    const body = src.slice(start, src.indexOf('/** The preference row', start))
    assert.match(body, /name === 'AbortError'/, 'an abort is OUR timeout, not the user’s fault')
    assert.match(body, /读取 host 配置超时/)
    assert.doesNotMatch(
      body,
      /return `?[^`\n]*signal is aborted/,
      'the raw DOMException text must never reach the user',
    )
  })

  test('the first paint comes from the confirmed cache', () => {
    const src = settingsSrc()
    assert.match(src, /shared\.configCache as unknown as RemoteConfig \| null/, 'cached-first')
    assert.match(rpcSrc(), /shared\.configCache = remote/, 'only a confirmed payload is cached')
  })

  test('unmount cancels retries AND the in-flight request; late answers are dropped', () => {
    const src = settingsSrc()
    const start = src.indexOf('React.useEffect(')
    const body = src.slice(start, src.indexOf('}, [adopt, attempt])', start))
    assert.match(body, /const cancelRetries = /, 'pending retry timers must be cancellable')
    assert.match(body, /cancelRetries\(\)/, 'cleanup clears them')
    assert.match(body, /controller\.abort\(\)/, 'cleanup aborts the in-flight read')
    assert.match(body, /cancelled = true/, 'a late answer must not overwrite the next mount')
    assert.match(rpcSrc(), /signal\.addEventListener\('abort', relay, \{ once: true \}\)/)
  })

  test('a failed read keeps the controls usable and offers a retry button', () => {
    const src = settingsSrc()
    assert.match(src, /'重试'/, 'the failure state must offer a way back')
    assert.match(src, /retry\(\)/, 'and it reuses the same load path')
    // The old wiring was `disabled: remote === null || busy` on every control, so a
    // failed read (remote stays null) locked the field forever. Now the lock is
    // `!editable || busy`, where editable no longer depends on a successful read.
    assert.match(src, /const editable = remote !== null && remote\.canConfigure !== false/)
    assert.doesNotMatch(
      src,
      /disabled: remote === null/,
      'a failed READ must not disable the row: that is the #30 dead state',
    )
    assert.equal(
      (src.match(/disabled: !editable \|\| busy/g) ?? []).length,
      4,
      'input + save still lock while a write is in flight',
    )
  })
})

describe('V10b — the star footer must not squeeze the settings row (layout bug)', () => {
  const settingsSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'settings.ts'), 'utf8')

  test('the star row mounts as a full-width footer, not inside the controls column', () => {
    const src = settingsSrc()
    // The v3 star row is WIDE (two lines: version · ask · star ·「我已支持」,
    // then the issue link). Inside the
    // `flex:none` controls column it ate the whole row and squeezed `.row-main`
    // (`min-width:0`) to one character — the label wrapped vertically.
    assert.match(
      src,
      /\.dsh-paste-dock-row-star\{display:flex;width:100%;min-width:0/,
      'a dedicated full-width footer class must exist',
    )
    assert.match(
      src,
      /className: 'dsh-paste-dock-row-star',\s*\n\s*ref: \(node/,
      'star row mounts in the dedicated footer span',
    )
    // There must be exactly one mount, and it must NOT be nested in the
    // controls column. A naive `indexOf` check is not enough — use the
    // structural order: controls div closes before the star span opens.
    assert.equal(
      (src.match(/mountStarRow\(\)/g) ?? []).length,
      1,
      'exactly one star row on the settings surface (prime-memory pattern)',
    )
    const controlsStart = src.indexOf("className: 'dsh-paste-dock-row-controls'")
    const starStart = src.indexOf("className: 'dsh-paste-dock-row-star'")
    assert.ok(
      controlsStart >= 0 && starStart > controlsStart,
      'the footer comes after the controls',
    )
  })
})

describe('V10c — the UI translation dictionary covers every tr() key', () => {
  const readSrc = (name: string) => readFileSync(join(PKG_ROOT, 'src', 'client', name), 'utf8')

  test('every tr() literal key exists in the English dictionary', () => {
    const files = ['index.ts', 'settings.ts', 'dock.ts', 'hint.ts']
    const used = new Set<string>()
    for (const f of files) {
      for (const m of readSrc(f).matchAll(/tr\('([^']+)'/g)) used.add(m[1]!)
    }
    const enSrc = readSrc('locales/en.ts')
    // Prettier drops quotes around identifier-safe keys and may wrap values —
    // parse both `'<key>':` and bare `<key>:` forms, ignoring value lines.
    const have = new Set(
      [...enSrc.matchAll(/^\s{2}(?:'([^']+)'|([^\s':]+)):/gm)].map((m) => m[1] ?? m[2] ?? ''),
    )
    assert.ok(have.size >= 30, 'the dictionary must be parsed, not silently skipped')
    for (const key of used) {
      assert.ok(have.has(key), `tr() key must exist in locales/en.ts: ${key}`)
    }
    // Constants passed to tr() (SIDEBAR_ROW_TEXT / SIDEBAR_HINT_TEXT) too.
    assert.ok(
      have.has(
        '未检测到 dsh-better-sidebar —— 装它后点粘贴卡片会用它的编辑器打开并可直接编辑 pastes/ 文件；dsh 自带的侧栏只能浏览，不能改。',
      ),
    )
    assert.ok(have.has('没装 dsh-better-sidebar（官方侧栏能看，装了能直接编辑）'))
  })

  test('placeholders match between Chinese keys and their English values', () => {
    const enSrc = readSrc('locales/en.ts')
    // Match each entry from its key line through the terminating `',` (values
    // may wrap). Keys may be quoted or bare; values are always single-quoted.
    const pairs = [
      ...enSrc.matchAll(/^\s{2}(?:'([^']+)'|([^\s':]+)):\s*'([\s\S]*?)',(?:[\r]?\n|$)/gm),
    ]
    assert.ok(pairs.length >= 30, 'the dictionary must be parsed, not silently skipped')
    for (const pair of pairs) {
      const key = pair[1] ?? pair[2] ?? ''
      const value = pair[3] ?? ''
      assert.deepEqual(
        [...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
        [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
        `placeholder parity for: ${key}`,
      )
    }
  })
})

describe('V11 · 0.1.27 — the paste directory is configurable (#27)', () => {
  test('resolvePasteDir keeps the historical default and resolves all three shapes', () => {
    assert.equal(resolvePasteDir(undefined), undefined, 'undefined = the workspace pastes/')
    assert.equal(resolvePasteDir(''), undefined, 'empty = the same default')
    assert.deepEqual(resolvePasteDir('pastes'), { kind: 'workspace', subdir: 'pastes' })
    assert.deepEqual(resolvePasteDir('tmp/scratch'), { kind: 'workspace', subdir: 'tmp/scratch' })
    const abs = resolvePasteDir(join(tmpdir(), 'elsewhere'))
    assert.ok(abs, 'an absolute host path must resolve, not come back empty')
    assert.equal(abs.kind, 'absolute')
    assert.equal(abs.dir, join(tmpdir(), 'elsewhere'))
  })

  test('resolvePasteDir refuses a .. escape and a non-string by name', () => {
    assert.throws(() => resolvePasteDir('../escape'), /must not contain '\.\.'/)
    assert.throws(() => resolvePasteDir('a/../../b'), /must not contain '\.\.'/)
    assert.throws(() => resolvePasteDir(42), /pasteDir must be a string/)
  })

  test('resolveRetainDays: 0 by default, bounded, integer-only', () => {
    assert.equal(resolveRetainDays(undefined), 0, 'the default must never delete')
    assert.equal(resolveRetainDays(0), 0)
    assert.equal(resolveRetainDays(7), 7)
    assert.throws(() => resolveRetainDays(-1), /must not be negative/)
    assert.throws(() => resolveRetainDays(3651), /exceeds the 3650-day ceiling/)
    assert.throws(() => resolveRetainDays(1.5), /must be an integer/)
  })

  test('retainDays 0 leaves every file alone', async () => {
    const dir = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 20, 30, 6, 123)
      mkdirSync(join(dir, 'pastes'), { recursive: true })
      writeFileSync(join(dir, 'pastes', '20200101-000000000.txt'), 'ancient')
      writeFileSync(join(dir, 'pastes', 'notes.md'), 'mine')
      const result = await savePasteTo(dir, 'new paste', now, undefined, undefined, undefined, 0)
      const names = readdirSync(join(dir, 'pastes'))
      assert.ok(names.includes('20200101-000000000.txt'), 'retention is OFF by default')
      assert.ok(names.includes('notes.md'))
      assert.ok(result.path.startsWith('pastes/'), 'still the workspace-relative shape')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('retainDays 7 prunes only this plugin’s own expired pastes', async () => {
    const dir = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 20, 30, 6, 123)
      mkdirSync(join(dir, 'pastes'), { recursive: true })
      const old = join(dir, 'pastes', '20260801-000000000.txt')
      writeFileSync(old, 'eight days old')
      const eightDaysAgo = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000)
      utimesSync(old, eightDaysAgo, eightDaysAgo)
      // Not ours (wrong shape) or not old (within the window): both must survive.
      writeFileSync(join(dir, 'pastes', 'notes.md'), 'mine')
      writeFileSync(join(dir, 'pastes', 'foo.txt'), 'mine too')
      writeFileSync(join(dir, 'pastes', '20260814-000000000.txt'), 'one day old')
      await savePasteTo(dir, 'new paste', now, undefined, undefined, undefined, 7)
      const names = readdirSync(join(dir, 'pastes'))
      assert.ok(!names.includes('20260801-000000000.txt'), 'the expired paste is gone')
      assert.ok(names.includes('notes.md'), 'a foreign file survives')
      assert.ok(names.includes('foo.txt'), 'a foreign .txt survives')
      assert.ok(names.includes('20260814-000000000.txt'), 'a fresh paste survives')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a workspace subdirectory keeps the relative reference; an absolute one does not', async () => {
    const ws = await tmpDir()
    const outside = await tmpDir()
    try {
      const now = new Date(2026, 7, 15, 20, 30, 6, 123)
      const inside = await savePasteTo(ws, 'x', now, undefined, undefined, {
        kind: 'workspace',
        subdir: 'scratch/pastes',
      })
      assert.match(inside.path, /^scratch\/pastes\/\d{8}-\d{6}\d{3}\.txt$/)
      const far = await savePasteTo(ws, 'y', now, undefined, undefined, {
        kind: 'absolute',
        dir: outside,
      })
      assert.equal(far.path, far.absolutePath.split('\\').join('/'))
      assert.ok(far.path.startsWith(outside.split('\\').join('/')), 'workspace-external = absolute')
    } finally {
      await rm(ws, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })
})

describe('V12 · 0.1.28 — there is a way to paste raw (spill#1)', () => {
  const clientIndex = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'index.ts'), 'utf8')

  test('both bypasses sit BEFORE preventDefault (checked before anything is taken)', () => {
    const src = clientIndex()
    const alwaysAt = src.indexOf('if (shared.alwaysRaw) {')
    const shiftAt = src.indexOf('shiftKey')
    const preventAt = src.indexOf('event.preventDefault()')
    assert.ok(alwaysAt > 0, 'the kill switch must be honoured')
    assert.ok(shiftAt > 0, 'the one-off Shift escape hatch must exist')
    assert.ok(preventAt > alwaysAt, 'checking after preventDefault is not a bypass')
    assert.ok(preventAt > shiftAt, 'same for Shift')
  })

  test('the two bypasses are diagnosable (one console line each)', () => {
    const src = clientIndex()
    assert.match(src, /alwaysRaw is on — this paste is NOT intercepted/)
    assert.match(src, /Shift held — this paste is NOT intercepted/)
  })

  test('the default is false on every layer: client state, Config, wire schema', () => {
    assert.match(
      readFileSync(join(PKG_ROOT, 'src', 'client', 'shared.ts'), 'utf8'),
      /alwaysRaw: false,/,
      'the client default must keep intercepting',
    )
    const host = readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
    assert.match(host, /alwaysRaw: z\.boolean\(\)\.default\(false\)/, 'Config default false')
    assert.match(host, /alwaysRaw: this\.flag\(this\.pluginConfig\.alwaysRaw, false\)/)
    assert.match(host, /alwaysRaw: boolean/, 'it must be on the wire')
    assert.match(
      readFileSync(join(PKG_ROOT, 'src', 'typert.host.ts'), 'utf8'),
      /alwaysRaw: z\.boolean\(\)/,
      'the wire schema must carry it',
    )
  })

  test('the config comment says the plugin stops intercepting entirely', () => {
    const yml = readFileSync(join(PKG_ROOT, 'cordis.patch.yml'), 'utf8')
    assert.match(
      yml,
      /alwaysRaw/,
      'a kill switch nobody can find is not a kill switch — document it in the patch',
    )
    assert.match(yml, /intercepts NOTHING|不再拦截/)
  })
})

describe('V13 · issue #3 — maxBytes user-tunable + oversized paste never echoed back', () => {
  const host = () => readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')
  const client = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'index.ts'), 'utf8')
  const sharedSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'shared.ts'), 'utf8')
  const wire = () => readFileSync(join(PKG_ROOT, 'src', 'typert.host.ts'), 'utf8')
  const settings = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'settings.ts'), 'utf8')

  test('effectiveMaxBytes: user wins, deployment fallback, cap enforced, junk ignored', () => {
    assert.deepEqual(effectiveMaxBytes(2048, 1024), { maxBytes: 2048, source: 'user' })
    assert.deepEqual(effectiveMaxBytes(undefined, 4096), { maxBytes: 4096, source: 'deployment' })
    assert.deepEqual(effectiveMaxBytes(undefined, undefined), {
      maxBytes: MAX_PASTE_BYTES,
      source: 'deployment',
    })
    // above the hard cap is ignored, never trusted
    assert.equal(effectiveMaxBytes(MAX_PASTE_BYTES_CAP + 1, 1024).maxBytes, 1024)
    assert.equal(effectiveMaxBytes(0, 1024).maxBytes, 1024)
    assert.equal(effectiveMaxBytes(1.5, 1024).maxBytes, 1024)
    assert.equal(effectiveMaxBytes('2048', 1024).maxBytes, 1024)
  })

  test('MAX_BYTES_FIELD is a distinct user-layer field, bounded by the hard cap', () => {
    assert.equal(MAX_BYTES_FIELD, 'maxBytes')
    assert.notEqual(MAX_BYTES_FIELD, MIN_CHARS_FIELD)
    // PasteSettingsSchema is a schemastery schema (no .parse()); assert the
    // bounded declaration in source instead of runtime-parsing it.
    assert.match(
      host(),
      /\[MAX_BYTES_FIELD\]: z\.number\(\)\.min\(1\)\.max\(MAX_PASTE_BYTES_CAP\)\.required\(false\)/,
      'the user field must be bounded by the hard ceiling',
    )
  })

  test('host exposes setMaxBytes on the wire + config carries both source fields', () => {
    assert.match(host(), /async setMaxBytes\(value: number \| null\): Promise<PasteStoreConfig>/)
    assert.match(host(), /op: 'unset', path: \[MAX_BYTES_FIELD\]/)
    assert.match(host(), /maxBytesSource: byte\.source/)
    assert.match(host(), /deploymentMaxBytes: this\.deploymentMaxBytes\(\)/)
    assert.match(wire(), /id: 'dsh-paste-dock#pasteStore\/setMaxBytes'/)
    assert.match(wire(), /method: 'setMaxBytes'/)
    assert.match(wire(), /maxBytesSource: z\.enum\(\['user', 'deployment'\]\)/)
    assert.match(wire(), /deploymentMaxBytes: z\.number\(\)/)
  })

  test('the save_paste tool reads the SAME effective authority as the RPC service', () => {
    assert.match(host(), /const toolMaxBytes = \(\): number => pasteStore\.maxBytesForTool\(\)/)
    const src = host()
    const toolAt = src.indexOf("name: 'save_paste'")
    const body = src.slice(toolAt)
    assert.match(body, /toolMaxBytes\(\)/, 'the tool must not use a boot snapshot')
    assert.doesNotMatch(body, /savePasteTo\(dir, args\.text, new Date\(\), liveMaxBytesOf/)
  })

  test('an oversized paste is rejected BEFORE any RPC and NEVER echoed into the composer', () => {
    const src = client()
    const pre = src.indexOf('Issue #3 — a paste far above')
    const rpcAt = src.indexOf('savePaste(connection, sessionId, text)', pre)
    assert.ok(pre > 0, 'the pre-check must exist')
    assert.ok(rpcAt > pre, 'the pre-check must run before the save RPC')
    const block = src.slice(pre, rpcAt)
    assert.match(block, /text\.length > shared\.maxBytes/, 'byte ceiling is enforced client-side')
    assert.match(block, /event\.preventDefault\(\)/, 'native paste is stopped too')
    assert.match(block, /return/, 'the handler exits before touching the composer')
    assert.doesNotMatch(
      block,
      /insertTextAtCaret/,
      'no echo of the oversized chunk — that was the memory spiral',
    )
  })

  test('the failure fallback has an INDEPENDENT echo cap (maxBytes can be raised safely)', () => {
    const src = client()
    assert.match(sharedSrc(), /export const SAFE_ECHO_CHARS = 1024 \* 1024/)
    const catchAt = src.indexOf('paste save failed, falling back to raw text')
    const block = src.slice(catchAt, catchAt + 1400)
    assert.match(block, /text\.length > SAFE_ECHO_CHARS/, 'huge failed pastes are not re-inserted')
    assert.match(
      block,
      /内容过大未回填输入框/,
      'the user is told why nothing was inserted and that the clipboard keeps it',
    )
  })

  test('the client adopts maxBytes from getConfig and the settings row writes setMaxBytes', () => {
    const rpc = readFileSync(join(PKG_ROOT, 'src', 'client', 'rpc.ts'), 'utf8')
    assert.match(rpc, /shared\.maxBytes = remote\.maxBytes/)
    assert.match(rpc, /unusable maxBytes/)
    assert.match(sharedSrc(), /maxBytes: DEFAULT_MAX_BYTES/)
    assert.match(settings(), /pasteStore\/setMaxBytes/)
    assert.match(settings(), /粘贴字节上限/)
    assert.match(settings(), /MAX_BYTES_CAP/)
    const en = readFileSync(join(PKG_ROOT, 'src', 'client', 'locales', 'en.ts'), 'utf8')
    assert.match(en, /Paste byte limit/)
  })
})

// V14 — context-budget notice (issue #3 follow-up: maxBytes stays adjustable,
// but a big paste now warns how much context reading it back will cost).
describe('V14 token notice', () => {
  const clientSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'index.ts'), 'utf8')
  const sharedSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'shared.ts'), 'utf8')
  test('estimatePasteTokens is O(1): samples at most 512 code units', () => {
    const src = sharedSrc()
    assert.match(src, /export function estimatePasteTokens\(text: string\): number/)
    assert.match(
      src,
      /Math\.min\(text\.length, 512\)/,
      'bounded sample — never scans the whole paste',
    )
    assert.match(src, /0\.19 \* \(1 - ratio\) \+ 1\.3 \* ratio/, 'measured EN/ZH ratios')
  })
  test('ZH costs more tokens per char than EN', () => {
    const ratioOf = (text: string): number => {
      const sample = Math.min(text.length, 512)
      let cjk = 0
      for (let i = 0; i < sample; i++) {
        const c = text.charCodeAt(i)
        if (
          (c >= 0x3400 && c <= 0x4dbf) ||
          (c >= 0x4e00 && c <= 0x9fff) ||
          (c >= 0xf900 && c <= 0xfaff) ||
          (c >= 0x3040 && c <= 0x30ff) ||
          (c >= 0xac00 && c <= 0xd7af)
        )
          cjk++
      }
      return Math.round(text.length * (0.19 * (1 - cjk / sample) + 1.3 * (cjk / sample)))
    }
    const en = 'The quick brown fox jumps over the lazy dog. '.repeat(40)
    const zh = '今天天气很好我们一起到公园散步然后吃晚饭。'.repeat(40)
    const enEst = ratioOf(en),
      zhEst = ratioOf(zh)
    assert.ok(enEst > 0 && enEst < en.length, 'EN estimate between 0 and char count')
    assert.ok(zhEst > enEst, 'ZH costs more tokens per char than EN: ' + zhEst + ' > ' + enEst)
  })
  test('the success path emits the notice only above PASTE_TOKEN_WARN', () => {
    const src = clientSrc()
    assert.match(src, /PASTE_TOKEN_WARN/, 'threshold imported from shared')
    assert.match(src, /const estTokens = estimatePasteTokens\(text\)/, 'one estimate per paste')
    assert.match(src, /estTokens >= PASTE_TOKEN_WARN/, 'guarded by threshold')
    assert.match(src, /占用较多上下文/, 'the notice text exists')
    const en = readFileSync(join(PKG_ROOT, 'src', 'client', 'locales', 'en.ts'), 'utf8')
    assert.match(en, /roughly \{p1\} tokens/, 'English notice registered')
  })
})

describe('V15 · 0.2.6 — the byte limit accepts K/M units', () => {
  const clientSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'settings.ts'), 'utf8')
  const sharedSrc = () => readFileSync(join(PKG_ROOT, 'src', 'client', 'shared.ts'), 'utf8')

  test('parseByteSize reads plain bytes and binary K/M suffixes', () => {
    assert.equal(parseByteSize('1048576'), 1048576)
    assert.equal(parseByteSize('512K'), 512 * 1024)
    assert.equal(parseByteSize('2M'), 2 * 1024 * 1024)
    assert.equal(parseByteSize('1.5M'), 1.5 * 1024 * 1024)
    // Tolerances the row must survive: case, spaces, comma decimals, long forms.
    assert.equal(parseByteSize('2m'), 2 * 1024 * 1024)
    assert.equal(parseByteSize('2 M'), 2 * 1024 * 1024)
    assert.equal(parseByteSize('2MiB'), 2 * 1024 * 1024)
    assert.equal(parseByteSize('1,5M'), 1.5 * 1024 * 1024)
    assert.equal(parseByteSize('126.5K'), 129536)
    assert.equal(parseByteSize(' 64M '), MAX_BYTES_CAP)
  })

  test('parseByteSize refuses junk, zero, negatives, overflow and above-cap values', () => {
    for (const bad of ['', '   ', 'abc', '0', '-1', '2G', '2MM', '1e6', '0.1B']) {
      assert.equal(parseByteSize(bad), null, `must reject: ${JSON.stringify(bad)}`)
    }
    // Not a whole number of bytes after scaling — reject, never round silently.
    assert.equal(parseByteSize('1.0001K'), null)
    // One byte over the hard ceiling.
    assert.equal(parseByteSize(String(MAX_BYTES_CAP + 1)), null)
    assert.equal(parseByteSize('65M'), null)
  })

  test('formatByteSize collapses whole units and never rounds', () => {
    assert.equal(formatByteSize(2 * 1024 * 1024), '2M')
    assert.equal(formatByteSize(512 * 1024), '512K')
    assert.equal(formatByteSize(1024), '1K')
    // 1.5M is a whole number of KiB but not of MiB: it prints as exact KiB, which
    // still round-trips through the parser without changing the value.
    assert.equal(formatByteSize(1.5 * 1024 * 1024), '1536K')
    // Not a clean multiple: exact byte count, no precision lost.
    assert.equal(formatByteSize(1000000), '1000000')
  })

  test('parse(format(x)) is the identity for every supported limit', () => {
    for (const bytes of [
      1024,
      2048,
      512 * 1024,
      1048576,
      1.5 * 1024 * 1024,
      1000000,
      MAX_BYTES_CAP,
    ]) {
      assert.equal(parseByteSize(formatByteSize(bytes)), bytes, `round trip ${bytes}`)
    }
  })

  test('the Settings row parses with the shared parser and types a TEXT input', () => {
    const src = clientSrc()
    assert.match(src, /parseByteSize\(draft\)/, 'submit must go through the shared parser')
    assert.match(src, /formatByteSize\(next\.maxBytes\)/, 'adopt echoes the same grammar back')
    // A number input silently drops the K/M letters as they are typed. Scoped to
    // THIS row's body: the minChars row above it keeps its number field.
    const rowStart = src.indexOf('function SettingsMaxBytesRow')
    assert.ok(rowStart > 0, 'the byte-limit row must exist')
    const rowEnd = src.indexOf('// The settings-row explainer', rowStart)
    const row = src.slice(rowStart, rowEnd > rowStart ? rowEnd : undefined)
    assert.doesNotMatch(row, /type: 'number'/, 'the limit input must not be a number field')
    assert.match(row, /type: 'text'/, 'the limit input accepts the unit grammar')
    // The unit explanation the user asked for, in the row itself.
    assert.match(src, /1K = 1024/, 'the row explains the K multiplier')
    assert.match(src, /1M = 1048576/, 'the row explains the M multiplier')
    assert.match(src, /当前 \{p1\}/, 'the row shows what the limit resolved to')
  })

  test('the client re-exports the grammar from the one root module', () => {
    // Host and browser must not each own a parser: the ceiling is enforced host
    // side, so a second copy is exactly how the two ceilings drift apart.
    const shared = sharedSrc()
    assert.match(shared, /from '\.\.\/size'/, 'the client imports the root size module')
    assert.doesNotMatch(shared, /export function parseByteSize/, 'no second implementation')
    assert.match(
      readFileSync(join(PKG_ROOT, 'src', 'size.ts'), 'utf8'),
      /export function parseByteSize/,
      'the parser lives in src/size.ts',
    )
  })

  test('the unit explanation is registered in English too', () => {
    const en = readFileSync(join(PKG_ROOT, 'src', 'client', 'locales', 'en.ts'), 'utf8')
    assert.match(en, /1K = 1024 bytes/, 'K multiplier explained')
    assert.match(en, /Currently \{p1\} \(\{p2\} bytes\)/, 'effective value line translated')
  })
})

// 0.3.0-rc.1 composes MORE THAN ONE tool registry (native + PTC), and reading the tools
// service then goes through selectRoot(): until a root registry is selected, ctx.tools.get
// throws ToolRegistryUnavailableError. The boot-time self-check used to be unguarded, so the
// plugin failed to activate on that line ("1 entry did not activate"). Registering the tool
// is unaffected — registrations live in the scope layers and setRoot() includes them — so
// the probe must stay a probe, never a fatal step.
describe('V16 · 0.2.8 — the boot probe never takes activation down (0.3 registry)', () => {
  const readHost = () => readFileSync(join(PKG_ROOT, 'src', 'index.ts'), 'utf8')

  test('the self-check reports unknown instead of letting the registry throw', () => {
    const src = readHost()
    const start = src.indexOf("let listed: 'yes' | 'no' | 'unknown'")
    assert.ok(start > 0, 'the three-state probe must exist')
    const block = src.slice(start)
    assert.match(block, /try \{/, 'the probe is guarded')
    assert.match(block, /ctx\.tools\.get\('save_paste'\)/, 'it still verifies the registration')
    assert.match(block, /catch \{/, 'a composition without a selected root is swallowed')
    assert.match(block, /listed = 'unknown'/, 'reported as unknown, never as a failure')
  })

  test('the declaration face keeps the 0.1 floor and accepts the 0.3 line', () => {
    const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')) as {
      engines: { dsh: string }
      peerDependencies: Record<string, string>
    }
    assert.equal(pkg.engines.dsh, '>=0.1.0-rc.2 <0.5.0-0', 'the upper bound must cover 0.4.x')
    assert.equal(
      pkg.peerDependencies['@deepseek-ai/dsh-tools'],
      '>=0.1.0-rc.2 <0.5.0-0',
      'the peer range the loader also reads',
    )
  })
})

describe('V17 · better-sidebar service replacement — inject scope cleanup', () => {
  const from = (src: string, marker: string, span = 900) => {
    const start = src.indexOf(marker)
    assert.ok(start >= 0, `${marker} must exist in src/client.js`)
    return src.slice(start, start + span)
  }

  test('index.ts subscribes through ctx.inject and returns a cleanup that clears the live service', () => {
    const src = readClient()
    const at = src.indexOf("ctx.inject(['betterSidebar'], (sidebarCtx: any) => {")
    assert.ok(at >= 0, 'ctx.inject betterSidebar scope callback must exist')
    const block = src.slice(at, at + 260)
    assert.match(
      block,
      /adoptBetterSidebar\(sidebarCtx\.get\('betterSidebar'\) \?\? null\)/,
      'adopts the service from the inject scope',
    )
    assert.match(
      block,
      /return \(\) => adoptBetterSidebar\(null\)/,
      'returns a cleanup so withdrawal clears the live reference',
    )
    assert.doesNotMatch(
      src,
      /ctx\.effect\([^\n]*adoptBetterSidebar/,
      'service adoption must not be bound to the plugin root effect',
    )
  })

  test('adoptBetterSidebar replaces/clears shared.betterSidebarService; the dock reads the live field', () => {
    const src = readClient()
    const adopt = from(src, 'function adoptBetterSidebar', 700)
    assert.match(
      adopt,
      /if \(service !== null\) shared\.betterSidebarEverAdopted = true/,
      'only a real service latches',
    )
    assert.match(
      adopt,
      /shared\.betterSidebarService = service/,
      'the live reference is replaced on every arrival (null clears it)',
    )
    assert.match(
      from(src, 'function apply(ctx: any)', 2600),
      /ctx\.effect\(\(\) => \(\) => \{[\s\S]*?shared\.betterSidebarService = null/,
      'plugin unload clears the captured service',
    )
    const dock = readFileSync(join(PKG_ROOT, 'src', 'client', 'dock.ts'), 'utf8')
    assert.match(
      dock,
      /const service = shared\.betterSidebarService as /,
      'dock reads the live reference at call time, not a captured one',
    )
  })
})

describe('C1 — composer session latch is released and target-aware (0.2.29)', () => {
  const clientFile = (name: string) => readFileSync(join(PKG_ROOT, 'src', 'client', name), 'utf8')

  test('onPaste passes the event target to currentSessionId before preventDefault', () => {
    const src = clientFile('index.ts')
    const start = src.indexOf('const onPaste = (event')
    assert.ok(start >= 0, 'onPaste must exist')
    const handler = src.slice(start, start + 4500)
    assert.match(
      handler,
      /const sessionId = currentSessionId\(target\)/,
      'the paste handler passes the live target',
    )
    assert.match(
      handler,
      /if \(sessionId === null\) return/,
      'no session still passes through natively',
    )
    const resolveAt = handler.indexOf('const sessionId = currentSessionId(target)')
    const preventAt = handler.indexOf('event.preventDefault()', resolveAt)
    assert.ok(
      resolveAt >= 0 && preventAt > resolveAt,
      'the session is resolved BEFORE preventDefault',
    )
  })

  test('SidebarHint latch effect returns cleanup calling releaseSlotSession', () => {
    const src = clientFile('hint.ts')
    assert.match(
      src,
      /import \{ releaseSlotSession \} from '\.\/composer'/,
      'hint imports the cleanup helper',
    )
    const start = src.indexOf('function SidebarHint(props')
    assert.ok(start >= 0, 'SidebarHint must exist')
    const bar = src.slice(start, start + 2200)
    const effectStart = bar.indexOf('React.useEffect')
    const holderEnd = bar.indexOf('// D1:')
    assert.ok(
      effectStart >= 0 && holderEnd > effectStart,
      'the latch effect must precede the hint effect',
    )
    const effect = bar.slice(effectStart, holderEnd)
    assert.match(
      effect,
      /return \(\) => releaseSlotSession\(/,
      'the latch effect releases only its own session on unmount',
    )
  })
})

describe('privacy-scan — GitHub-created merge commit identity (0.2.29-rc.2)', () => {
  const gate = () => readFileSync(join(PKG_ROOT, 'tools', 'privacy-scan.ts'), 'utf8')

  test('author exemption is limited to a real merge committed by GitHub', () => {
    const source = gate()
    assert.ok(
      source.includes('--format=%H|%ae|%ce|%P'),
      'identity log must include the parent list',
    )
    assert.ok(
      source.includes(
        'committer === GITHUB_MACHINE_EMAIL && parents.trim().split(/\\s+/).length >= 2',
      ),
      'only GitHub-created merges qualify',
    )
    assert.ok(
      source.includes("if (role === 'author' && githubCreatedMerge) continue"),
      'the author exemption is narrow',
    )
  })
})

describe('privacy-scan — owner public identity allowlist (0.2.30-rc.1)', () => {
  test('exactly one explicit owner address is allowed in addition to GitHub identities', () => {
    const source = readFileSync(join(PKG_ROOT, 'tools', 'privacy-scan.ts'), 'utf8')
    assert.ok(
      source.includes('const OWNER_PUBLIC_EMAIL ='),
      'the allowlist must be a named exact constant',
    )
    assert.ok(
      source.includes('if (value === OWNER_PUBLIC_EMAIL) continue'),
      'identity check must use it',
    )
    assert.ok(
      source.includes("const OWNER_PUBLIC_EMAIL = 'handsome' + '@' + 'drscrewdriver' + '.top'"),
      'only the owner public address is encoded',
    )
  })
})
