// settings.ts — the General-settings rows (threshold + sidebar integration).
// Both read and write go through our own pasteStore RPC, so the rows never
// need the browser-side settings service.
import * as React from 'react'
import {
  MAX_BYTES_CAP,
  PACKAGE,
  formatByteSize,
  parseByteSize,
  shared,
  type anyCtx,
} from './shared'
import { applyRemoteConfig, callPasteStore, fetchHostConfig } from './rpc'
import { subscribeSidebar, readSidebar } from './hint'
import { mountStarRow } from './star-row-copy'
import { onLocaleChange, tr } from './i18n'
import { useLocaleRevision } from './i18n-react'

// dsh's own seat for "a single setting that needs no page of its own". Its
// doc is explicit that the row draws its own internals — copy, current value
// and write path are all ours — because the section projects no label and
// passes no props.
const ROW_CSS = [
  '.dsh-paste-dock-entry{display:flex;flex-direction:column;min-width:0}',
  '.dsh-paste-dock-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:8px 0}',
  '.dsh-paste-dock-row-main{display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.dsh-paste-dock-row-label{font-size:13px;line-height:20px}',
  '.dsh-paste-dock-row-hint{font-size:12px;line-height:16px;opacity:.75}',
  '.dsh-paste-dock-row-note{font-size:12px;line-height:16px;margin-top:2px;color:var(--dsw-alias-state-business-primary,inherit)}',
  '.dsh-paste-dock-row-controls{display:flex;align-items:center;gap:8px;flex:none}',
  // The star footer is WIDE (v3: two lines — version · ask · star ·「我已支持」,
  // then the issue link). It must live on its own full-width block below the row
  // — never inside `.row-controls`, which is
  // `flex:none`: there it eats the whole row and squeezes `.row-main` (which has
  // `min-width:0`) down to one character, wrapping the label vertically (#bug).
  // Same placement as prime-memory: panel footer after all content, not a child
  // of a compact controls column.
  '.dsh-paste-dock-row-star{display:flex;width:100%;min-width:0;margin-top:2px}',
  '.dsh-paste-dock-row-input{box-sizing:border-box;width:104px;padding:4px 8px;border-radius:8px;font:inherit;font-size:13px;',
  'border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.35));',
  'background:var(--dsw-specific-input-major,transparent);color:inherit}',
  '.dsh-paste-dock-row-button{padding:4px 10px;border:0;border-radius:8px;font:inherit;font-size:12px;cursor:pointer;',
  'background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.16));color:inherit}',
  '.dsh-paste-dock-row-button:disabled{opacity:.5;cursor:default}',
].join('')

interface RemoteConfig {
  minChars: number
  maxBytes: number
  /**
   * Narrowed to the host's own union (index.ts `PasteStoreConfig`). The wire
   * schema is `z.enum(['user','deployment'])` (typert.host.ts), so anything else
   * is rejected at the boundary rather than silently reading as 'deployment'.
   */
  minCharsSource?: 'user' | 'deployment'
  maxBytesSource?: 'user' | 'deployment'
  deploymentMinChars?: number
  deploymentMaxBytes?: number
  canConfigure?: boolean
}

/**
 * Hard ceiling: shared with the parser (`parseByteSize` refuses anything above
 * it), so the row's message and the parser's rejection can never disagree.
 */

/** One line explaining where the effective value comes from, and what blocks saving. */
function thresholdHint(remote: RemoteConfig | null): string {
  if (remote === null) return tr('正在读取 host 配置…')
  if (remote.canConfigure === false) {
    return tr('当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 minChars 并重启 dsh')
  }
  if (remote.minCharsSource === 'user') {
    return tr('已自定义；部署默认值 {p1} 字符（cordis.patch.yml）', {
      p1: remote.deploymentMinChars,
    })
  }
  return tr('跟随 cordis.patch.yml 的部署默认值')
}

/**
 * Backoff between config read attempts. Why retry at all: the read used to be a
 * single request, and one timed-out fetch left `remote` null forever — the row
 * rendered "正在读取 host 配置…" with both controls disabled and no way back
 * short of unmounting the component (i.e. switching sessions). Two retries span
 * one DOM hiccup and one hot-reload window.
 */
const RETRY_DELAYS_MS = [1000, 3000]

/**
 * Turn a raw rejection into something a user can act on. `AbortError` is OUR
 * timeout, not the user's fault and not a meaningful message — the DOMException
 * text ("signal is aborted without reason") used to be shown verbatim.
 */
function readableConfigError(reason: unknown): string {
  const name = (reason as { name?: unknown } | null)?.name
  const message = reason instanceof Error ? reason.message : String(reason ?? '')
  if (name === 'AbortError' || /aborted|AbortError/i.test(message)) {
    return tr('读取 host 配置超时（dsh 可能刚启动或正忙）——可点「重试」再读一次')
  }
  if (/connection 未就绪/.test(message)) return message
  return tr('读取 host 配置失败：') + (message || tr('未知错误'))
}

/** The preference row: current value, save, and reset back to the deployment default. */
function SettingsMinCharsRow() {
  // Locale changes re-render this root so every tr() below refreshes.
  useLocaleRevision()
  // Cached-first: a value the host already CONFIRMED paints immediately, so a
  // failed re-read can never blank a row that was correct a moment ago.
  const [remote, setRemote] = React.useState<RemoteConfig | null>(
    (shared.configCache as unknown as RemoteConfig | null) ?? null,
  )
  const [draft, setDraft] = React.useState(() =>
    shared.configCache === null ? '' : String(shared.configCache.minChars),
  )
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  // Bumping this runs the load effect again — the same path as the first read,
  // because a second, different code path would be a second thing to get wrong.
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0)

  const adopt = React.useCallback((next: RemoteConfig, message: string) => {
    setRemote(next)
    setDraft(String(next.minChars))
    setNote(message)
    setFailed(false)
    applyRemoteConfig(next as unknown as Record<string, unknown>, 'settings')
  }, [])

  React.useEffect(() => {
    if (shared.connection === null) {
      setNote(tr('connection 未就绪 —— 刷新页面后重试'))
      setFailed(true)
      return undefined
    }
    // Unmount / session switch cancels BOTH the in-flight request and any pending
    // retry, so a late answer cannot overwrite the next mount's state.
    const controller = new AbortController()
    const retryTimers: Array<ReturnType<typeof setTimeout>> = []
    const cancelRetries = (): void => {
      for (const timer of retryTimers) clearTimeout(timer)
      retryTimers.length = 0
    }
    let cancelled = false

    const oneAttempt = (index: number): void => {
      fetchHostConfig(shared.connection, controller.signal)
        .then((payload) => {
          if (cancelled) return
          adopt(payload as unknown as RemoteConfig, '')
        })
        .catch((reason: unknown) => {
          if (cancelled) return
          if (index < RETRY_DELAYS_MS.length) {
            retryTimers.push(setTimeout(() => oneAttempt(index + 1), RETRY_DELAYS_MS[index]))
            setNote(
              tr('读取 host 配置失败，正在重试（{p1}/{p2}）…', {
                p1: index + 1,
                p2: RETRY_DELAYS_MS.length,
              }),
            )
            return
          }
          setNote(readableConfigError(reason))
          setFailed(true)
        })
    }
    oneAttempt(0)

    return () => {
      cancelled = true
      cancelRetries()
      controller.abort()
    }
  }, [adopt, attempt])

  const write = (value: number | null): void => {
    if (shared.connection === null) return
    setBusy(true)
    setNote('')
    callPasteStore<RemoteConfig>(shared.connection, 'pasteStore/setMinChars', { value }, 5000)
      .then((payload) =>
        adopt(payload, value === null ? tr('已恢复部署默认值') : tr('已保存，立即生效')),
      )
      .catch((reason: Error) => setNote(tr('保存失败：') + reason.message))
      .finally(() => setBusy(false))
  }

  // The controls lock only while a WRITE is in flight. A failed READ must never
  // disable them: the row was permanently dead after one timeout (#30), which is
  // exactly what the retry button below exists to undo.
  const editable = remote !== null && remote.canConfigure !== false
  const submit = (): void => {
    const parsed = Number(draft)
    if (!Number.isInteger(parsed) || parsed <= 0) {
      setNote(tr('请输入正整数（字符数）'))
      return
    }
    write(parsed)
  }

  return React.createElement(
    'div',
    { className: 'dsh-paste-dock-entry' },
    React.createElement(
      'div',
      { className: 'dsh-paste-dock-row' },
      React.createElement(
        'div',
        { className: 'dsh-paste-dock-row-main' },
        React.createElement('div', { className: 'dsh-paste-dock-row-label' }, tr('大段粘贴阈值')),
        React.createElement(
          'div',
          { className: 'dsh-paste-dock-row-hint' },
          tr('粘贴达到该字符数时保存为 pastes/ 附件，输入框里只留一行引用。') +
            thresholdHint(remote),
        ),
        note === ''
          ? null
          : React.createElement('div', { className: 'dsh-paste-dock-row-note' }, note),
      ),
      React.createElement(
        'div',
        { className: 'dsh-paste-dock-row-controls' },
        failed
          ? React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-paste-dock-row-button',
                onClick: () => {
                  setNote('')
                  setFailed(false)
                  retry()
                },
              },
              tr('重试'),
            )
          : null,
        React.createElement('input', {
          className: 'dsh-paste-dock-row-input',
          type: 'number',
          min: 1,
          step: 1,
          value: draft,
          disabled: !editable || busy,
          'aria-label': tr('大段粘贴阈值（字符）'),
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
          onKeyDown: (event: React.KeyboardEvent) => {
            if (event.key === 'Enter') submit()
          },
        }),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-paste-dock-row-button',
            disabled: !editable || busy,
            onClick: submit,
          },
          tr('保存'),
        ),
        remote !== null && remote.minCharsSource === 'user'
          ? React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-paste-dock-row-button',
                disabled: busy,
                onClick: () => write(null),
              },
              tr('恢复默认'),
            )
          : null,
      ),
    ),
    // FULL-WIDTH FOOTER: the star row is wide (version · ask · star · issue). It
    // sits below the whole row, never inside `.row-controls` (flex:none), the way
    // prime-memory mounts it at the bottom of its panel. See ROW_CSS comment.
    React.createElement('span', {
      className: 'dsh-paste-dock-row-star',
      ref: (node: HTMLElement | null) => {
        if (node && !node.firstChild) node.appendChild(mountStarRow())
      },
    }),
  )
}

/**
 * The byte-ceiling row. Structurally the twin of SettingsMinCharsRow (same
 * cached-first read, same bounded retry, same write-through-RPC discipline), but
 * for `maxBytes` — the ceiling at which an oversized paste is refused instead
 * of dumped into the composer. Raising it lets bigger pastes be saved as files;
 * the hard cap (64 MiB) still applies so issue #3's memory spiral cannot return.
 */
function SettingsMaxBytesRow() {
  useLocaleRevision()
  const [remote, setRemote] = React.useState<RemoteConfig | null>(
    (shared.configCache as unknown as RemoteConfig | null) ?? null,
  )
  const [draft, setDraft] = React.useState(() => {
    const cached = shared.configCache?.maxBytes
    return typeof cached === 'number' ? formatByteSize(cached) : ''
  })
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0)

  const adopt = React.useCallback((next: RemoteConfig, message: string) => {
    setRemote(next)
    // Echo the value back in the same grammar the input accepts, so a limit of
    // exactly 2 MiB reads `2M` rather than 2097152 — and round-trips unchanged.
    setDraft(formatByteSize(next.maxBytes))
    setNote(message)
    setFailed(false)
    applyRemoteConfig(next as unknown as Record<string, unknown>, 'settings')
  }, [])

  React.useEffect(() => {
    if (shared.connection === null) {
      setNote(tr('connection 未就绪 —— 刷新页面后重试'))
      setFailed(true)
      return undefined
    }
    const controller = new AbortController()
    const retryTimers: Array<ReturnType<typeof setTimeout>> = []
    const cancelRetries = (): void => {
      for (const timer of retryTimers) clearTimeout(timer)
      retryTimers.length = 0
    }
    let cancelled = false

    const oneAttempt = (index: number): void => {
      fetchHostConfig(shared.connection, controller.signal)
        .then((payload) => {
          if (cancelled) return
          adopt(payload as unknown as RemoteConfig, '')
        })
        .catch((reason: unknown) => {
          if (cancelled) return
          if (index < RETRY_DELAYS_MS.length) {
            retryTimers.push(setTimeout(() => oneAttempt(index + 1), RETRY_DELAYS_MS[index]))
            setNote(
              tr('读取 host 配置失败，正在重试（{p1}/{p2}）…', {
                p1: index + 1,
                p2: RETRY_DELAYS_MS.length,
              }),
            )
            return
          }
          setNote(readableConfigError(reason))
          setFailed(true)
        })
    }
    oneAttempt(0)

    return () => {
      cancelled = true
      cancelRetries()
      controller.abort()
    }
  }, [adopt, attempt])

  const write = (value: number | null): void => {
    if (shared.connection === null) return
    setBusy(true)
    setNote('')
    callPasteStore<RemoteConfig>(shared.connection, 'pasteStore/setMaxBytes', { value }, 5000)
      .then((payload) =>
        adopt(payload, value === null ? tr('已恢复部署默认值') : tr('已保存，立即生效')),
      )
      .catch((reason: Error) => setNote(tr('保存失败：') + reason.message))
      .finally(() => setBusy(false))
  }

  const editable = remote !== null && remote.canConfigure !== false
  const submit = (): void => {
    // ONE parser for both grammars: a bare byte count and `512K`/`2M`/`1.5M` are
    // the same input, so there is no second code path that could accept a value
    // the row then displays differently.
    const parsed = parseByteSize(draft)
    if (parsed === null) {
      setNote(
        tr('请输入字节数或带单位的值，如 2097152、512K、2M（上限 {p1}）', {
          p1: formatByteSize(MAX_BYTES_CAP),
        }),
      )
      return
    }
    write(parsed)
  }

  const hint =
    remote === null
      ? tr('正在读取 host 配置…')
      : remote.canConfigure === false
        ? tr('当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 maxBytes 并重启 dsh')
        : remote.maxBytesSource === 'user'
          ? tr('已自定义；部署默认值 {p1} 字节（cordis.patch.yml）', {
              p1: remote.deploymentMaxBytes,
            })
          : tr('跟随 cordis.patch.yml 的部署默认值')

  /**
   * The limit as it stands right now, in BOTH grammars. The row is the only
   * place the number is editable, so it has to answer "what did 2M actually
   * become?" without the user doing the multiplication.
   */
  const effectiveLine =
    remote === null
      ? ''
      : tr('当前 {p1}（{p2} 字节）。', {
          p1: formatByteSize(remote.maxBytes),
          p2: remote.maxBytes,
        })

  return React.createElement(
    'div',
    { className: 'dsh-paste-dock-entry' },
    React.createElement(
      'div',
      { className: 'dsh-paste-dock-row' },
      React.createElement(
        'div',
        { className: 'dsh-paste-dock-row-main' },
        React.createElement('div', { className: 'dsh-paste-dock-row-label' }, tr('粘贴字节上限')),
        React.createElement(
          'div',
          { className: 'dsh-paste-dock-row-hint' },
          tr(
            '单个粘贴超过该字节数时拒绝并给出提示，不回填输入框。可填纯字节数，或带单位 K / M（1K = 1024 字节，1M = 1048576 字节，可写小数如 1.5M）；上限 {p1}。',
            {
              p1: formatByteSize(MAX_BYTES_CAP),
            },
          ) +
            ' ' +
            effectiveLine +
            ' ' +
            hint,
        ),
        note === ''
          ? null
          : React.createElement('div', { className: 'dsh-paste-dock-row-note' }, note),
      ),
      React.createElement(
        'div',
        { className: 'dsh-paste-dock-row-controls' },
        failed
          ? React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-paste-dock-row-button',
                onClick: () => {
                  setNote('')
                  setFailed(false)
                  retry()
                },
              },
              tr('重试'),
            )
          : null,
        React.createElement('input', {
          className: 'dsh-paste-dock-row-input',
          // TEXT, not number: the input accepts the K/M grammar (`2M`, `1.5M`),
          // and a number field silently discards the letters as you type. The
          // value is validated by parseByteSize on submit instead of by the DOM.
          type: 'text',
          inputMode: 'text',
          spellCheck: false,
          autoComplete: 'off',
          value: draft,
          disabled: !editable || busy,
          'aria-label': tr('粘贴字节上限（字节或带 K/M 单位）'),
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
          onKeyDown: (event: React.KeyboardEvent) => {
            if (event.key === 'Enter') submit()
          },
        }),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-paste-dock-row-button',
            disabled: !editable || busy,
            onClick: submit,
          },
          tr('保存'),
        ),
        remote !== null && remote.maxBytesSource === 'user'
          ? React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-paste-dock-row-button',
                disabled: busy,
                onClick: () => write(null),
              },
              tr('恢复默认'),
            )
          : null,
      ),
    ),
  )
}

// The settings-row explainer copy, kept beside its row: this is where a user
// lands after dismissing (or never noticing) the one-shot hint.
const SIDEBAR_ROW_TEXT =
  '未检测到 dsh-better-sidebar —— 装它后点粘贴卡片会用它的编辑器打开并可直接编辑 pastes/ 文件；dsh 自带的侧栏只能浏览，不能改。'

// The missing integration, explained where a user would go looking for it. It
// disappears for good once better-sidebar is adopted — the same latch the hint
// uses — and subscribes to the same snapshot so it reacts to the async arrival.
function SettingsSidebarRow() {
  React.useSyncExternalStore(subscribeSidebar, readSidebar)
  useLocaleRevision()
  if (shared.betterSidebarEverAdopted) return null
  return React.createElement(
    'div',
    { className: 'dsh-paste-dock-row' },
    React.createElement(
      'div',
      { className: 'dsh-paste-dock-row-main' },
      React.createElement('div', { className: 'dsh-paste-dock-row-label' }, tr('侧栏集成')),
      React.createElement('div', { className: 'dsh-paste-dock-row-hint' }, tr(SIDEBAR_ROW_TEXT)),
    ),
  )
}

/**
 * Additive entries in the General settings section (`settings.general.item`,
 * replaceRisk "none": fresh ids sit beside the shipped rows). Returns false
 * when the surface is unavailable — saving pastes never depends on it.
 */
export function mountSettingsRow(ctx: anyCtx): boolean {
  if (React === null) return false
  const slots = ctx.get('slots')
  if (slots === undefined || typeof slots.inject !== 'function') return false
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = ROW_CSS
    document.head.appendChild(style)
    return () => style.remove()
  })
  // Slot labels are evaluated at registration time, so a locale switch needs a
  // re-registration — the same onLocaleChange pattern as prime-memory's entry.
  // The inject callback reads tr() fresh each time it runs.
  ctx.effect(() => {
    let dispose: (() => void) | undefined
    const register = (): void => {
      dispose?.()
      dispose = slots.inject('settings.general.item', () =>
        slots.register(
          {
            name: 'settings.general.item',
            // 30 = right after the shipped composer-enter row (20).
            id: PACKAGE,
            order: 30,
            label: tr('大段粘贴阈值'),
          },
          SettingsMinCharsRow,
        ),
      )
    }
    register()
    onLocaleChange(register)
    return () => dispose?.()
  })
  // A DISTINCT id for the byte ceiling: same slot, next order.
  ctx.effect(() => {
    let dispose: (() => void) | undefined
    const register = (): void => {
      dispose?.()
      dispose = slots.inject('settings.general.item', () =>
        slots.register(
          {
            name: 'settings.general.item',
            id: `${PACKAGE}:max-bytes`,
            order: 31,
            label: tr('粘贴字节上限'),
          },
          SettingsMaxBytesRow,
        ),
      )
    }
    register()
    onLocaleChange(register)
    return () => dispose?.()
  })
  // A DISTINCT id: the same id at the same priority inside one list slot throws.
  ctx.effect(() => {
    let dispose: (() => void) | undefined
    const register = (): void => {
      dispose?.()
      dispose = slots.inject('settings.general.item', () =>
        slots.register(
          {
            name: 'settings.general.item',
            id: `${PACKAGE}:sidebar`,
            order: 32,
            label: tr('侧栏集成'),
          },
          SettingsSidebarRow,
        ),
      )
    }
    register()
    onLocaleChange(register)
    return () => dispose?.()
  })
  return true
}
