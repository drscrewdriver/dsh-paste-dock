// index.ts — the client half's entry: name, inject, apply, teardown.
//
// Flow on a large paste into the composer:
//   capture-phase 'paste' → text >= minChars → intercept →
//   connection.rpc.call('/api', 'pasteStore/savePaste', { args }) →
//   host writes <workspace>/pastes/<timestamp>.txt →
//   a file-path reference lands in the composer (atomic chip with a minimal
//   badge, else the text token), the full card joins the dock above the
//   composer, and a transient toast reports the outcome in the composer card's
//   own overlay seat. On any failure the original text is inserted instead —
//   user data is never lost, the paste just falls back to normal behavior.
import {
  DEFAULT_MIN_CHARS,
  PACKAGE,
  PASTE_TOKEN_WARN,
  SAFE_ECHO_CHARS,
  estimatePasteTokens,
  shared,
  type ComposerTarget,
} from './shared'
import { currentSessionId, insertTextAtCaret, isComposerTarget } from './composer'
import { insertReferenceChip, pasteReference } from './chip'
import { previewOf, registerPaste } from './registry'
import { mountPasteDock } from './dock'
import { mountSettingsRow } from './settings'
import { adoptBetterSidebar, mountSidebarHint, offerSidebarHint } from './hint'
import { applyRemoteConfig, fetchHostConfig, savePaste } from './rpc'
import { clearToastTimers, mountToastSurface, safeToast } from './toast'
import { installLocale, tr } from './i18n'

/** The module-table id and console prefix (dsh.client platform: web). */
const name = PACKAGE

/** Wait until the connection carrier and the sessions runtime are live. */
const inject = ['sessions', 'connection']

/** The paste listener, so the teardown effect can remove exactly it. */
let activePasteListener: ((event: ClipboardEvent) => void) | null = null

function apply(ctx: any): void {
  const sessions = ctx.sessions
  const connection = ctx.connection
  shared.connection = connection ?? null
  shared.sessions = sessions ?? null
  shared.ctx = ctx

  // Locale is an OPTIONAL host service: lazily resolve with bounded retries;
  // when absent every tr() call returns the Chinese source key.
  installLocale(ctx)

  ctx.inject(['betterSidebar'], (sidebarCtx: any) => {
    adoptBetterSidebar(sidebarCtx.get('betterSidebar') ?? null)
    return () => adoptBetterSidebar(null)
  })

  // The host is the authority. Until its answer lands — or if it never does —
  // the documented fallback (already sitting in `minChars`) stays in force, so
  // the paste listener is never blocked on a round trip.
  if (connection) {
    fetchHostConfig(connection)
      .then((remote) => applyRemoteConfig(remote, 'host'))
      .catch((error: unknown) => {
        console.warn(
          `[${PACKAGE}] host config unavailable — keeping the ${shared.minChars}-char fallback threshold:`,
          error,
        )
      })
  }

  if (!mountToastSurface(ctx)) {
    console.warn(
      `[${PACKAGE}] toast surface unavailable — saves still work, just without the on-screen confirmation`,
    )
  }
  // Unload hygiene: pending auto-dismiss timers must not fire into the
  // disposed plugin, so they are all cancelled when this fiber tears down.
  ctx.effect(() => () => {
    clearToastTimers()
  })
  if (!mountSettingsRow(ctx)) {
    console.warn(
      `[${PACKAGE}] settings row unavailable — minChars stays adjustable via cordis.patch.yml only`,
    )
  }
  if (!mountSidebarHint(ctx)) {
    console.warn(
      `[${PACKAGE}] sidebar hint unavailable — pastes still save; only the one-shot hint is skipped`,
    )
  }
  if (!mountPasteDock(ctx)) {
    console.warn(
      `[${PACKAGE}] paste dock unavailable — pastes still save; the draft chip is the only surface`,
    )
  }
  // Unload hygiene for the module-level handles the dock reads: a disposed
  // plugin must not keep a stale facade path alive.
  ctx.effect(() => () => {
    shared.ctx = null
    shared.betterSidebarService = null
  })
  console.log(
    `[${PACKAGE}] client paste listener ready — waiting for the optional betterSidebar service`,
  )

  const onPaste = (event: ClipboardEvent): void => {
    const target = event.target
    if (!isComposerTarget(target)) return
    // Two bypasses, deliberately BEFORE anything intercepts:
    //   - alwaysRaw : the user told this plugin to stop intercepting entirely;
    //   - Shift     : a one-off escape hatch, so "paste it raw just this once"
    //                 does not require editing configuration and restarting.
    // Both must be checked before preventDefault/stopImmediatePropagation, or the
    // text is already ours and there is nothing left to "not intercept".
    if (shared.alwaysRaw) {
      console.log(`[${PACKAGE}] alwaysRaw is on — this paste is NOT intercepted`)
      return
    }
    // `ClipboardEvent` inherits `Event` in the DOM types and therefore carries no
    // `shiftKey`, but every shipping browser mirrors the modifier state onto the
    // paste event (that is what "Shift+Insert" paste handlers read). Probed
    // structurally: an absent field reads as "not held", which just means normal
    // interception — the safe fallback.
    if ((event as unknown as { shiftKey?: boolean }).shiftKey === true) {
      console.log(`[${PACKAGE}] Shift held — this paste is NOT intercepted`)
      return
    }
    const clipboard = event.clipboardData
    if (!clipboard) return
    const text = clipboard.getData('text/plain')
    if (!text || text.length < shared.minChars) return

    // Issue #3 — a paste far above the host's byte ceiling used to be refused by
    // the server and then echoed back into the composer IN FULL by the failure
    // fallback: a 6.6 MB JSON drove dsh memory from 1.1 GB to 4.9 GB and froze it.
    // Reject it here, before any RPC and before any composer write. `text.length`
    // counts UTF-16 code units; UTF-8 bytes are ALWAYS >= that (every code unit
    // encodes to at least one byte), so this is a safe upper-bound rejection with
    // ZERO extra allocation — no Blob/TextEncoder copy of a multi-megabyte string.
    // preventDefault stops the browser's native paste too; the clipboard is
    // untouched, so the text is never lost, just not dumped into the composer.
    if (text.length > shared.maxBytes) {
      event.preventDefault()
      event.stopImmediatePropagation()
      console.warn(
        `[${PACKAGE}] paste rejected: ${text.length} chars exceeds the ${shared.maxBytes}-byte ceiling — not echoing it back into the composer (issue #3)`,
      )
      safeToast(
        tr(
          '粘贴内容过大（{p1} 字符，上限 {p2} 字节），未写入输入框——内容仍在剪贴板，可调大字节上限或用 save_paste 保存',
          { p1: text.length, p2: shared.maxBytes },
        ),
        'error',
      )
      return
    }

    // Hardening: if the injected services never arrived, warn loudly and
    // fall back to plain paste instead of a silent TypeError mid-listener.
    if (!sessions || !connection) {
      console.warn(
        `[${PACKAGE}] sessions/connection services unavailable — large paste falls back to raw text (check dsh.client.inject in package.json, restart dsh, hard-refresh)`,
      )
      return
    }

    // The session that owns THIS composer; no session means no workspace to
    // write into — plain paste. The live target lets new hosts' explicit
    // data-composer-session identity beat a latch left by a previous session.
    const sessionId = currentSessionId(target)
    if (sessionId === null) return

    // Intercept: the large chunk lands in a file and the composer gets
    // a path reference (attachment behavior).
    event.preventDefault()
    event.stopImmediatePropagation()

    // The saved paste, once the host confirmed it. This distinguishes "the save
    // failed" (fall back to raw text — never lose data) from "the save
    // succeeded but a later UI step threw" — the latter must NEVER re-insert the
    // text: that leaves the chip AND the whole raw chunk in the composer at
    // once, exactly the shape this plugin exists to prevent.
    let saved: { path: string; chars: number } | null = null
    savePaste(connection, sessionId, text)
      .then(async (result) => {
        // FIRST statement, before any surface that can throw: from here on the
        // bytes are on disk and "we lost your paste" would be a lie.
        saved = { path: result.path, chars: result.chars }
        // The head-of-text preview rides the registry (dock card) and the chip
        // label — the recognition two pastes need to tell each other apart.
        // Display only; never enters the mention or the file.
        const preview = previewOf(text)
        registerPaste(sessionId, result, preview)
        // Context-budget notice (O(1) estimate — never scans the whole chunk).
        // The draft only holds a path reference, but reading that file back into
        // the model spends context; warn once when the estimate is large.
        const estTokens = estimatePasteTokens(text)
        if (estTokens >= PASTE_TOKEN_WARN) {
          safeToast(
            tr(
              '这个文件约 {p1} tokens，读取进对话会占用较多上下文（当前阈值 {p2}）——只是存成附件，不放心可直接引用路径处理',
              { p1: estTokens.toLocaleString(), p2: PASTE_TOKEN_WARN.toLocaleString() },
            ),
          )
        }
        // Preferred: the composer's own atomic chip — one Backspace to remove,
        // click to preview. The helper never throws (it answers false), so the
        // catch below stays reserved for a genuine save failure.
        if (await insertReferenceChip(ctx, sessionId, result.path, result.chars, preview)) {
          console.log(
            `[${PACKAGE}] saved paste (${result.chars} chars) -> ${result.path} as an atomic reference chip`,
          )
          safeToast(tr('已保存为 {p1}（{p2} 字符）', { p1: result.path, p2: result.chars }))
          offerSidebarHint()
          return
        }
        // Fallback: plain draft text (older dsh lines, a busy composer, or a
        // lost span race). Same mention, so the model text is identical.
        const ref = pasteReference(result.path, result.chars)
        insertTextAtCaret(target as ComposerTarget, ref)
        console.log(`[${PACKAGE}] saved paste (${result.chars} chars) -> ${result.path}`)
        safeToast(tr('已保存为 {p1}（{p2} 字符）', { p1: result.path, p2: result.chars }))
      })
      .catch((error: unknown) => {
        // The save itself worked; a UI step after it threw. Report the file
        // that exists — and deliberately do NOT touch the composer.
        if (saved !== null) {
          console.error(
            `[${PACKAGE}] paste saved to ${saved.path}, but updating the composer failed:`,
            error,
          )
          safeToast(
            tr('已保存为 {p1}（{p2} 字符），但界面更新失败——文件在，可从侧栏打开', {
              p1: saved.path,
              p2: saved.chars,
            }),
            'error',
          )
          return
        }
        // Never lose user data: on failure insert the original text — but NEVER
        // echo a multi-megabyte chunk back into the composer. That is the exact
        // memory death spiral from issue #3: an oversized paste that the host
        // refused would be re-inserted in full, and every keystroke/render then
        // rescans the giant draft. The clipboard keeps the content either way.
        console.error(`[${PACKAGE}] paste save failed, falling back to raw text:`, error)
        if (text.length > SAFE_ECHO_CHARS) {
          console.warn(
            `[${PACKAGE}] failed paste is ${text.length} chars — not echoing it back (clipboard keeps it)`,
          )
          safeToast(
            tr(
              '大段粘贴保存失败，内容过大未回填输入框——内容仍在剪贴板，请调大字节上限或用 save_paste 保存后引用路径',
            ),
            'error',
          )
          return
        }
        const inserted = insertTextAtCaret(target as ComposerTarget, text)
        safeToast(
          inserted
            ? tr('大段粘贴保存失败，已按原样粘贴回输入框')
            : tr('大段粘贴保存失败，也没能自动插回输入框——内容还在剪贴板，请手动 Ctrl+V 重试'),
          'error',
        )
      })
  }

  document.addEventListener('paste', onPaste, true)
  activePasteListener = onPaste
  ctx.effect(() => () => {
    if (activePasteListener !== null) {
      document.removeEventListener('paste', activePasteListener, true)
      activePasteListener = null
    }
  })
  console.log(
    `[${PACKAGE}] client paste listener attached — threshold ${DEFAULT_MIN_CHARS} chars until the host's config arrives`,
  )
}

export { name, inject, apply }
