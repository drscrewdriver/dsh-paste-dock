// size.ts — the paste byte-limit grammar, shared by BOTH halves.
//
// Why a root module and not a helper inside the client: the Settings row is the
// only place the limit is typed, but the host is the only place it is enforced
// (assertPasteSize) and the only place the ceiling lives. One parser, imported
// by the client bundle and reachable from the host build, keeps the row's
// display, its validation and the host's cap from drifting apart.
//
// Pure: no DOM, no node builtins, no I/O — safe to bundle into the browser half
// and to unit-test directly against the built output.
/**
 * Hard ceiling for the byte limit, mirrored from the host's MAX_PASTE_BYTES_CAP
 * (64 MiB). Above this the host refuses to save at all, so the row must not
 * accept it either.
 */
export const MAX_BYTES_CAP = 64 * 1024 * 1024;
/** 1 KiB. K/M in this plugin are BINARY (1024-based), like every size it prints. */
const KIB = 1024;
const MIB = 1024 * 1024;
/**
 * Parse a user-typed byte limit.
 *
 * Accepts a bare byte count (`1048576`) or a K/M-suffixed value (`512K`, `2M`,
 * `1.5M`, `2MiB`, `1,5M`). Case-insensitive, tolerant of spaces and underscores
 * between the number and the unit.
 *
 * Why the suffix exists: the row used to demand raw bytes, so "2 MiB" meant
 * typing 2097152 with the zeros counted by hand — and one missing zero silently
 * changed the limit by an order of magnitude.
 *
 * Returns null for anything unparseable, non-positive, not a whole number of
 * bytes after scaling, or above MAX_BYTES_CAP. Pure — the caller picks the
 * message; this never throws and never logs.
 */
export function parseByteSize(raw) {
    if (typeof raw !== 'string')
        return null;
    const cleaned = raw.trim().replace(/[\s_]/gu, '').replace(',', '.');
    if (cleaned === '')
        return null;
    const match = /^(\d+(?:\.\d+)?)(b|kb|kib|k|mb|mib|m)?$/iu.exec(cleaned);
    if (match === null)
        return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0)
        return null;
    const unit = (match[2] ?? '').toLowerCase();
    const scale = unit === '' || unit === 'b' ? 1 : unit.startsWith('k') ? KIB : MIB;
    const bytes = value * scale;
    // Fractional bytes are a typo, not a limit: reject rather than round, because
    // a silently rounded value is a limit the user never asked for.
    if (!Number.isSafeInteger(bytes) || bytes <= 0)
        return null;
    return bytes <= MAX_BYTES_CAP ? bytes : null;
}
/**
 * Render a byte limit back into the input's own grammar, so `adopt → draft`
 * never shows more precision than the value really has: whole MiB/KiB collapse
 * to `2M` / `512K`, anything else stays an exact byte count.
 *
 * Never rounds. A rounded display that the parser then re-reads would change
 * the user's limit on the next save.
 */
export function formatByteSize(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0)
        return String(bytes);
    if (bytes % MIB === 0)
        return `${bytes / MIB}M`;
    if (bytes % KIB === 0)
        return `${bytes / KIB}K`;
    return String(bytes);
}
