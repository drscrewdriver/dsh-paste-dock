// C1 — the session identity is valid only while its own composer is mounted.
// Run: pnpm test (directly uses ts-hooks to import src/client/composer.ts)
import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { registerTsHooks } from './lib/ts-hooks.ts'

registerTsHooks()

type SharedState = {
  slotSessionId: string | null
  slotInput: { sessionId: string; actions: { revision: number } } | null
  sessions: unknown
}
type ComposerApi = {
  releaseSlotSession(sessionId: string): void
  resolveComposerSession(
    target: unknown,
    legacyCurrent?: unknown,
    latched?: string | null,
  ): string | null
  currentSessionId(target?: unknown): string | null
}

const { shared } = (await import(new URL('../src/client/shared.ts', import.meta.url).href)) as {
  shared: SharedState
}
const { releaseSlotSession, resolveComposerSession, currentSessionId } = (await import(
  new URL('../src/client/composer.ts', import.meta.url).href
)) as ComposerApi

type CardOptions = { session?: string; overlay?: boolean }

function targetWith(card: CardOptions) {
  const cardElement = {
    getAttribute(name: string) {
      return name === 'data-composer-session' ? (card.session ?? null) : null
    },
    querySelector(selector: string) {
      return selector === '[data-composer-overlay]' && card.overlay === true ? {} : null
    },
  }
  return {
    closest(selector: string) {
      return selector === '[data-composer-card]' ? cardElement : null
    },
  }
}

function legacyCurrentOf(current: string | undefined) {
  shared.sessions = {
    list: { getSnapshot: () => ({ current }) },
  }
}

beforeEach(() => {
  shared.slotSessionId = null
  shared.slotInput = null
  shared.sessions = null
})

describe('C1 — composer session latch lifecycle (0.2.29)', () => {
  test('A → Hero: after unmount cleanup there is no session to fall back to', () => {
    legacyCurrentOf(undefined)
    shared.slotSessionId = 'session-A'
    shared.slotInput = { sessionId: 'session-A', actions: { revision: 1 } }
    releaseSlotSession('session-A')
    assert.equal(shared.slotSessionId, null)
    assert.equal(shared.slotInput, null)
    assert.equal(currentSessionId(targetWith({ overlay: false })), null)
  })

  test('same-session actions update: old cleanup releases, the new effect re-latches', () => {
    shared.slotSessionId = 'session-A'
    shared.slotInput = { sessionId: 'session-A', actions: { revision: 1 } }
    releaseSlotSession('session-A')
    shared.slotSessionId = 'session-A'
    shared.slotInput = { sessionId: 'session-A', actions: { revision: 2 } }
    assert.equal(shared.slotSessionId, 'session-A')
    assert.equal(shared.slotInput?.sessionId, 'session-A')
    assert.equal(shared.slotInput?.actions.revision, 2)
  })

  test('cleanup of A never clears B', () => {
    const actions = { revision: 3 }
    shared.slotSessionId = 'session-B'
    shared.slotInput = { sessionId: 'session-B', actions }
    releaseSlotSession('session-A')
    assert.equal(shared.slotSessionId, 'session-B')
    assert.equal(shared.slotInput?.sessionId, 'session-B')
    assert.equal(shared.slotInput?.actions, actions)
  })

  test('0.4.1 explicit data-composer-session overrides a stale latch', () => {
    legacyCurrentOf('session-old')
    shared.slotSessionId = 'session-old'
    assert.equal(
      currentSessionId(targetWith({ session: 'session-new', overlay: false })),
      'session-new',
    )
  })

  test('0.3 card with overlay but no attribute falls back to the latched session', () => {
    legacyCurrentOf(undefined)
    shared.slotSessionId = 'session-A'
    assert.equal(currentSessionId(targetWith({ overlay: true })), 'session-A')
  })

  test('Hero card without overlay blocks the stale legacy/latch fallback', () => {
    legacyCurrentOf('session-A')
    shared.slotSessionId = 'session-A'
    assert.equal(
      resolveComposerSession(targetWith({ overlay: false }), 'session-A', 'session-A'),
      null,
    )
    assert.equal(currentSessionId(targetWith({ overlay: false })), null)
  })
})
