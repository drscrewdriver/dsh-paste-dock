// Generated-style Typert host artifact for dsh-paste-dock (hand-written,
// mirroring the @deepseek-ai/dsh-typert-generator output shape; see
// @deepseek-ai/dsh-host-plugin-inventory/lib/typert.host.js for the in-box
// reference). The typert-loader scans Loader entries for this `./typert`
// export, validates it, and registers the invocation so the host api-gateway
// dispatches `pasteStore/savePaste` RPC calls from the web client.
import { z } from 'zod';
// No character cap on the wire: zod's `.max` counts UTF-16 code units, while the
// host owns the authoritative limit as UTF-8 BYTES (MAX_PASTE_BYTES = 1 MiB,
// applied in savePasteTo before anything hits disk). Keeping a second, char-based
// cap here means the wrong authority rejects first — and the two disagree by
// design (one emoji is 1 char but 4 bytes). The host is the only cap.
const savePasteText$schema = z.string();
const savePasteSessionId$schema = z.string();
/**
 * One strict codec descriptor.
 *
 * 0.1.7-rc.2's typert-loader requires EVERY codec to carry a `create()` factory
 * (`requireStrictCodec` → "has no create() factory"); the in-box generator emits
 * `create: <schema factory>` and no `schema` field at all. We keep `schema` (the
 * 0.1.5 line reads it) AND add `create`, because this package's peer range spans
 * both lines — the factory returns that very same zod schema instance, so the two
 * fields cannot drift apart.
 */
const codecOf = (typeSymbol, schema) => ({
    mode: 'strict',
    typeSymbol,
    schema,
    create: () => schema,
});
// The RPC result carries the absolute path: the browser half hands it to the
// sidebar's file API, which refuses relative paths (`requireAbsolute` → 400
// "… is not an absolute path"). The MODEL-facing `save_paste` tool output is
// narrowed separately (SavedPasteRef) — an absolute path never reaches the model.
const savePasteResult$schema = z.object({
    path: z.string(),
    absolutePath: z.string(),
    bytes: z.number(),
    chars: z.number(),
});
// The web client's ONLY source for the effective threshold/cap: it cannot read
// the loader row config (dsh hands a client bundle no config at all), so it
// asks for the resolved values at startup — and again after every write, so a
// preference saved in Settings applies without a restart. No parameters.
const getConfigResult$schema = z.object({
    minChars: z.number(),
    maxBytes: z.number(),
    // The union, not z.string(): the host's own `PasteStoreConfig.minCharsSource`
    // is `'user' | 'deployment'`, and a plain string schema let that union evaporate
    // at the wire boundary — anything could pass and the client's two branches
    // would silently fall through to 'deployment'.
    minCharsSource: z.enum(['user', 'deployment']),
    // Same union for the byte ceiling, so the maxBytes settings row can tell the
    // user whether the value is their own or the deployment default.
    maxBytesSource: z.enum(['user', 'deployment']),
    deploymentMaxBytes: z.number(),
    deploymentMinChars: z.number(),
    canConfigure: z.boolean(),
    // Display switches, resolved host-side (defaults applied before this point) —
    // plain booleans on the wire, exactly like `canConfigure`.
    chipBadge: z.boolean(),
    dock: z.boolean(),
    // Kill switch, same live-read rule as the display switches (see Config.alwaysRaw).
    alwaysRaw: z.boolean(),
});
// One number, or null to clear the override and fall back to the deployment
// default. Deliberately permissive rather than `.min(1)`: the plugin's own
// rejection message (the same one the row config produces) should reach the
// settings row, not a wire-level zod error.
const setMinCharsValue$schema = z.number().nullable();
export const TYPERT = {
    package: 'dsh-paste-dock',
    face: 'host',
    schemas: [],
    invocations: [
        {
            id: 'dsh-paste-dock#pasteStore/savePaste',
            service: 'pasteStore',
            namespace: 'pasteStore',
            method: 'savePaste',
            invocation: { kind: 'direct' },
            parameters: [
                {
                    name: 'text',
                    wire: 'text',
                    source: 'json',
                    codec: codecOf('dsh-paste-dock/types#SavePasteText', savePasteText$schema),
                },
                {
                    name: 'sessionId',
                    wire: 'sessionId',
                    source: 'json',
                    codec: codecOf('dsh-paste-dock/types#SavePasteSessionId', savePasteSessionId$schema),
                },
            ],
            result: codecOf('dsh-paste-dock/types#SavedPasteWireRef', savePasteResult$schema),
            sourceLocation: { file: 'src/index.ts', line: 1, column: 1 },
        },
        {
            id: 'dsh-paste-dock#pasteStore/getConfig',
            service: 'pasteStore',
            namespace: 'pasteStore',
            method: 'getConfig',
            invocation: { kind: 'direct' },
            // No parameters: the effective config is host state, not client input.
            parameters: [],
            result: codecOf('dsh-paste-dock/types#PasteStoreConfig', getConfigResult$schema),
            sourceLocation: { file: 'src/index.ts', line: 1, column: 1 },
        },
        {
            id: 'dsh-paste-dock#pasteStore/setMinChars',
            service: 'pasteStore',
            namespace: 'pasteStore',
            method: 'setMinChars',
            invocation: { kind: 'direct' },
            parameters: [
                {
                    name: 'value',
                    wire: 'value',
                    source: 'json',
                    codec: codecOf('dsh-paste-dock/types#SetMinCharsValue', setMinCharsValue$schema),
                },
            ],
            // The write returns the NEW effective config, so one round trip refreshes
            // the row and the live paste threshold together.
            result: codecOf('dsh-paste-dock/types#PasteStoreConfig', getConfigResult$schema),
            sourceLocation: { file: 'src/index.ts', line: 1, column: 1 },
        },
        {
            id: 'dsh-paste-dock#pasteStore/setMaxBytes',
            service: 'pasteStore',
            namespace: 'pasteStore',
            method: 'setMaxBytes',
            invocation: { kind: 'direct' },
            // One byte ceiling or null to clear, same shape as setMinChars — a number|null.
            parameters: [
                {
                    name: 'value',
                    wire: 'value',
                    source: 'json',
                    codec: codecOf('dsh-paste-dock/types#SetMaxBytesValue', setMinCharsValue$schema),
                },
            ],
            result: codecOf('dsh-paste-dock/types#PasteStoreConfig', getConfigResult$schema),
            sourceLocation: { file: 'src/index.ts', line: 1, column: 1 },
        },
    ],
    model: {
        services: [],
        events: [],
        objects: [],
    },
};
export default TYPERT;
