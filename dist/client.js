window.__ModuleLoader__.load({ id: "dsh-paste-dock", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
//#region \0rolldown/runtime.js
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
	if (from && typeof from === "object" || typeof from === "function") {
		for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
			key = keys[i];
			if (!__hasOwnProp.call(to, key) && key !== except) {
				__defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
		}
	}
	return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
	value: mod,
	enumerable: true
}) : target, mod));

//#endregion
let react = require("react");
react = __toESM(react, 1);

//#region src/size.ts
/**
* Hard ceiling for the byte limit, mirrored from the host's MAX_PASTE_BYTES_CAP
* (64 MiB). Above this the host refuses to save at all, so the row must not
* accept it either.
*/
const MAX_BYTES_CAP = 67108864;
/** 1 KiB. K/M in this plugin are BINARY (1024-based), like every size it prints. */
const KIB = 1024;
const MIB = 1048576;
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
function parseByteSize(raw) {
	if (typeof raw !== "string") return null;
	const cleaned = raw.trim().replace(/[\s_]/gu, "").replace(",", ".");
	if (cleaned === "") return null;
	const match = /^(\d+(?:\.\d+)?)(b|kb|kib|k|mb|mib|m)?$/iu.exec(cleaned);
	if (match === null) return null;
	const value = Number(match[1]);
	if (!Number.isFinite(value) || value <= 0) return null;
	const unit = (match[2] ?? "").toLowerCase();
	const bytes = value * (unit === "" || unit === "b" ? 1 : unit.startsWith("k") ? KIB : MIB);
	if (!Number.isSafeInteger(bytes) || bytes <= 0) return null;
	return bytes <= 67108864 ? bytes : null;
}
/**
* Render a byte limit back into the input's own grammar, so `adopt → draft`
* never shows more precision than the value really has: whole MiB/KiB collapse
* to `2M` / `512K`, anything else stays an exact byte count.
*
* Never rounds. A rounded display that the parser then re-reads would change
* the user's limit on the next save.
*/
function formatByteSize(bytes) {
	if (!Number.isSafeInteger(bytes) || bytes <= 0) return String(bytes);
	if (bytes % MIB === 0) return `${bytes / MIB}M`;
	if (bytes % KIB === 0) return `${bytes / KIB}K`;
	return String(bytes);
}

//#endregion
//#region src/client/shared.ts
/** Console prefix and module-table id for the web client half. */
const PACKAGE = "dsh-paste-dock";
/** FALLBACK ONLY — the host owns the threshold over `pasteStore/getConfig`. */
const DEFAULT_MIN_CHARS = 500;
/**
* FALLBACK ONLY — byte ceiling for one paste, mirrored from the host's
* MAX_PASTE_BYTES. The host is authoritative over `pasteStore/getConfig`; this
* only guards the window before that answer lands. Used by the paste-size
* pre-check so an oversized chunk is rejected WITHOUT ever being echoed back
* into the composer (which is what drove memory to 99% in issue #3).
*/
const DEFAULT_MAX_BYTES = 1048576;
/**
* Independent ceiling for echoing a FAILED paste back into the composer. Even if
* an operator raises `maxBytes` to 64 MiB, a save failure must never dump tens of
* millions of UTF-16 code units into the Lexical draft — that is the memory
* death spiral from issue #3. Above this, the failure toast tells the user the
* content is still on the clipboard instead of re-inserting it.
*/
const SAFE_ECHO_CHARS = 1048576;
/**
* Context-budget notice threshold, in ESTIMATED tokens. A saved paste is only
* referenced by path in the draft (~0 tokens), but reading that file back into
* the model is what spends context. Pastes above this estimate get one extra
* toast so the user knows a big file will eat a slice of the context window.
* ~10% of a 1M-token window — see estimatePasteTokens for the ratio basis.
*/
const PASTE_TOKEN_WARN = 1e5;
/**
* O(1) token estimate for that notice. Measured with tiktoken cl100k_base
* (a proxy for DeepSeek's tokenizer) on 120k-char samples:
*   - English ~0.19 tokens/char (~5.26 chars/token)
*   - Chinese ~1.30 tokens/char (CJK-heavy text)
* A FIXED 512-code-unit sample detects CJK density, so this never walks a
* multi-megabyte paste — the work is constant regardless of paste length.
*/
function estimatePasteTokens(text) {
	const sample = Math.min(text.length, 512);
	if (sample === 0) return 0;
	let cjk = 0;
	for (let i = 0; i < sample; i += 1) {
		const c = text.charCodeAt(i);
		if (c >= 13312 && c <= 19903 || c >= 19968 && c <= 40959 || c >= 63744 && c <= 64255 || c >= 12352 && c <= 12543 || c >= 44032 && c <= 55215) cjk += 1;
	}
	const ratio = cjk / sample;
	const tokensPerChar = .19 * (1 - ratio) + 1.3 * ratio;
	return Math.round(text.length * tokensPerChar);
}
/** FALLBACK ONLY — same contract as the threshold. */
const DEFAULT_CHIP_BADGE = true;
/** FALLBACK ONLY — same contract as the threshold. */
const DEFAULT_DOCK = true;
/** RPC timeout: pastes must land quickly; failure falls back to raw text. */
const RPC_TIMEOUT_MS = 15e3;
/**
* The startup config fetch is best-effort: never stall the listener. 8000 rather
* than 5000 because a cold start plus the FIRST RPC of the session measured
* uncomfortably close to 5s — at 5000 the Settings row regularly lost the race
* and rendered its failure state on a perfectly healthy host.
*/
const CONFIG_TIMEOUT_MS = 8e3;
/**
* Bound on the chip serializer. It sits ON the paste critical path: by the time
* we await it the caller has already called preventDefault, so a serializer that
* never settles leaves the user with no chip, no text and no message. Same order
* of magnitude as the two bounds above — it is a local call.
*/
const SERIALIZE_TIMEOUT_MS = 5e3;
const shared = {
	/** Live threshold the paste listener reads (host authority, fallback above). */
	minChars: 500,
	/** Live byte ceiling for one paste (host authority, fallback above). */
	maxBytes: DEFAULT_MAX_BYTES,
	/** True: the draft chip renders as the minimal `📄` badge. */
	chipBadge: true,
	/** False: the dock slot renders nothing (saving itself is unaffected). */
	dockEnabled: true,
	/**
	* True: this plugin intercepts NOTHING. Every paste goes straight to the
	* composer — no file, no chip, no card. The deliberate "leave me alone" switch
	* (deployment-wide), plus Shift for a one-off (see client/index.ts onPaste).
	*/
	alwaysRaw: false,
	/** The connection carrier, captured in apply(). */
	connection: null,
	/** The sessions runtime, captured in apply(). */
	sessions: null,
	/** The plugin context, captured in apply() for the dock's facade lookups. */
	ctx: null,
	/** The live better-sidebar service (null whenever it reloads or unloads). */
	betterSidebarService: null,
	/** NEVER-CLEARED latch: the inject callback passes null on every reload. */
	betterSidebarEverAdopted: false,
	/** The session identity the hint/slot latched (see composer.ts). */
	slotSessionId: null,
	/** The paired input actions latch (`{ sessionId, actions }`). */
	slotInput: null,
	/**
	* The last config payload the host CONFIRMED (written by rpc.applyRemoteConfig
	* only when the payload was usable). The Settings row renders from this on its
	* first paint, so a later failed re-read can never leave the row blank when a
	* good value was already known.
	*/
	configCache: null
};
/** The platform seed word: react may be missing — everything degrades. */
let React = null;
try {
	React = require("react");
} catch (error) {
	console.warn(`[${PACKAGE}] react unavailable — save toasts disabled:`, error);
}

//#endregion
//#region src/client/composer.ts
/**
* Is this paste target the dsh composer surface?
* dsh <= 0.1.1 rendered the composer as a <textarea>; dsh >= 0.1.5 renders
* it as a Lexical contenteditable div. Both carry `data-phase` and sit inside
* the input scroll wrapper ([data-input-scroll]), so key on editable-ness plus
* those anchors instead of the tag name alone.
*/
function isComposerTarget(target) {
	const el = target;
	if (!el || el.nodeType !== 1) return false;
	const t = el;
	if (!(t.tagName === "TEXTAREA" || t.isContentEditable === true)) return false;
	if (t.hasAttribute("data-phase")) return true;
	return t.closest("[data-input-scroll]") !== null;
}
/**
* Fallback insertion for a contenteditable composer: splice a text node at
* the live selection and emit a bubbling input event so editor listeners
* (Lexical's beforeinput/input pipeline) stay in sync.
*/
function insertIntoContentEditable(target, text) {
	const selection = window.getSelection();
	if (!selection || selection.rangeCount === 0) return false;
	const range = selection.getRangeAt(0);
	if (!target.contains(range.commonAncestorContainer)) return false;
	range.deleteContents();
	const node = document.createTextNode(text);
	range.insertNode(node);
	range.setStartAfter(node);
	range.collapse(true);
	selection.removeAllRanges();
	selection.addRange(range);
	try {
		target.dispatchEvent(new InputEvent("input", {
			bubbles: true,
			inputType: "insertText",
			data: text
		}));
	} catch {
		target.dispatchEvent(new Event("input", { bubbles: true }));
	}
	return true;
}
/**
* execCommand('insertText') — the one insertion primitive that works for
* both the legacy <textarea> and the current contenteditable composer.
*/
function insertViaExecCommand(text) {
	try {
		return document.execCommand("insertText", false, text) === true;
	} catch {
		return false;
	}
}
/**
* Insert text at the caret. execCommand is the primary path; setRangeText
* covers textarea/input engines without it; the Selection API covers the
* contenteditable composer when execCommand is unavailable.
*
* Returns whether the text really landed. The save-failure path has to know:
* reporting "pasted as-is" when nothing was inserted is a false promise.
*/
function insertTextAtCaret(target, text) {
	target.focus();
	let inserted = insertViaExecCommand(text);
	if (!inserted && typeof target.setRangeText === "function") {
		const start = target.selectionStart ?? target.value.length;
		const end = target.selectionEnd ?? start;
		target.setRangeText(text, start, end, "end");
		inserted = true;
	}
	if (!inserted && target.isContentEditable === true) inserted = insertIntoContentEditable(target, text) === true;
	return inserted === true;
}
/**
* Does the mention need a separating space in front of it?
*
* Both of dsh's reference scans anchor on `(^|\s)`: the composer's
* TEXT_REF_RE/FOLDER_REF_RE and the transcript's projectUserText. A chip whose
* mention ends up glued to the character in front of it is invisible to BOTH,
* so the paste renders as dead plain text. The character is read from the
* composer DOM because the facade hands out draft SPANS, not draft text.
* `true` is the fail-safe answer: an extra space is harmless, a missing
* boundary costs the whole feature.
*/
function needsBoundarySpace() {
	const root = document.querySelector("[data-input-scroll] [contenteditable=\"true\"]");
	const selection = window.getSelection();
	if (root === null || selection === null || selection.rangeCount === 0) return true;
	const caret = selection.getRangeAt(0);
	if (!root.contains(caret.startContainer)) return true;
	const before = document.createRange();
	before.selectNodeContents(root);
	before.setEnd(caret.startContainer, caret.startOffset);
	const text = before.toString();
	if (text === "") return false;
	return !/\s/u.test(text.slice(-1));
}
/**
* Release the slot latches, but only while they still belong to `sessionId`.
* React runs the previous effect's cleanup before the next effect, and an old
* composer can unmount after a newer one mounted: compare identities so stale
* cleanup can never erase the live session's latches.
*/
function releaseSlotSession(sessionId) {
	if (shared.slotSessionId === sessionId) shared.slotSessionId = null;
	if (shared.slotInput !== null && shared.slotInput.sessionId === sessionId) shared.slotInput = null;
}
/**
* Resolve the session that owns one composer target.
*
* New hosts stamp `data-composer-session` on the composer card — that explicit
* identity wins over every fallback. A card without the attribute is only
* backed by the old prop latch when the session overlay is actually mounted;
* Hero has a card but no overlay, so it blocks the stale latch. Older hosts
* without a card keep the legacy `list.getSnapshot().current` selection, then
* the slot latch.
*/
function resolveComposerSession(target, legacyCurrent, latched) {
	let card = null;
	try {
		const probe = target;
		if (probe !== null && probe !== void 0 && typeof probe.closest === "function") card = probe.closest("[data-composer-card]");
	} catch {
		card = null;
	}
	if (card !== null && card !== void 0) {
		let explicit = null;
		try {
			explicit = card.getAttribute("data-composer-session");
		} catch {
			explicit = null;
		}
		if (typeof explicit === "string" && explicit !== "") return explicit;
		let hasOverlay = false;
		try {
			hasOverlay = typeof card.querySelector === "function" && card.querySelector("[data-composer-overlay]") !== null;
		} catch {
			hasOverlay = false;
		}
		if (!hasOverlay) return null;
	}
	if (legacyCurrent) return String(legacyCurrent);
	return latched ?? null;
}
/**
* The agent session on screen right now, or null when there is none.
*
* New hosts expose the identity on the composer card; older lines either keep
* the 0.1.5 selection on the list snapshot or hand the session to the hint
* slot, which latches it into shared.slotSessionId. The target is REQUIRED to
* let the newer DOM signal win; callers without one retain the old fallback.
*/
function currentSessionId(target) {
	const current = shared.sessions?.list?.getSnapshot?.().current;
	return resolveComposerSession(target, current, shared.slotSessionId);
}
/**
* One-shot latch for the "no chip today" warning: a chip that quietly stopped
* working must leave ONE clue — zero is undebuggable, one per paste is a flood.
*/
let insertionMissWarned = false;
/**
* Resolve the composer's insertion parts for one session, or null when any of
* them is missing. The session PAIRING is checked first: actions latched from
* another session can never address this one's composer.
*
* Every null below is "no chip today" for a DIFFERENT reason, and the fallback
* (a plain-text reference) is safe — but it used to happen in total silence, so
* a deployment where the chip never worked looked identical to one that chose
* text. Report the first reason once; the null contract is unchanged.
*/
function composerInsertion(ctx, sessionId) {
	const miss = (why) => {
		if (!insertionMissWarned) {
			insertionMissWarned = true;
			console.warn(`[${PACKAGE}] atomic reference chip unavailable — ${why}; falling back to a plain-text reference`);
		}
		return null;
	};
	if (shared.slotInput === null) return miss("the composer input slot is not mounted");
	if (shared.slotInput.sessionId !== sessionId) return miss("another session owns this composer");
	const input = ctx.get("conversation")?.input;
	if (!input) return miss("the conversation.input facade is unavailable");
	const scope = shared.sessions?.scope?.(sessionId);
	if (!scope) return miss("no session scope for this session id");
	return {
		input,
		scope,
		actions: shared.slotInput.actions
	};
}
/** The one scope walk, or null. */
function sessionScopeOf(sessionId) {
	return shared.sessions?.scope?.(sessionId) ?? null;
}
/** The composer input facade for one resolved scope, or null. */
function inputFacadeOf(scope) {
	return (shared.ctx?.get?.("conversation"))?.input?.for?.(scope) ?? null;
}
/** The one facade walk every dsh line agrees on, or null. */
function facadeOfSession(sessionId) {
	const scope = sessionScopeOf(sessionId);
	return scope === null ? null : inputFacadeOf(scope);
}
/** The session's input facade, or null (try/catch — scope may refuse). */
function inputForSession(sessionId) {
	try {
		return facadeOfSession(sessionId);
	} catch {
		return null;
	}
}
/** Slot session identity → string, or null when the slot shipped none. */
function pasteSessionIdOf(sessionId) {
	return sessionId === void 0 || sessionId === null ? null : String(sessionId);
}

//#endregion
//#region src/client/registry.ts
const pasteRegistry = /* @__PURE__ */ new Map();
const REGISTRY_KEY_PREFIX = "dsh-pd:reg:";
let sessionStorageUsable = null;
function sessionStore(sessionId) {
	if (sessionStorageUsable === false) return null;
	try {
		if (sessionStorageUsable === null) {
			const probe = `${REGISTRY_KEY_PREFIX}__probe`;
			sessionStorage.setItem(probe, "1");
			sessionStorage.removeItem(probe);
		}
		sessionStorageUsable = true;
	} catch {
		sessionStorageUsable = false;
		return null;
	}
	return sessionStorage.getItem(`${REGISTRY_KEY_PREFIX}${sessionId}`);
}
function pasteNameOf(path) {
	return path.split("/").filter(Boolean).at(-1) ?? path;
}
/**
* The head of the pasted text, collapsed to one line. This is the recognition
* the composer badge and the dock card both carry: two pastes with nothing but
* an identical 📄 (or a bare filename) between them are indistinguishable at a
* glance, while their openings usually are not. DISPLAY ONLY — it never enters
* the mention, the model text, or the file.
*/
function previewOf(text) {
	return String(text ?? "").replace(/\s+/gu, " ").trim().slice(0, 10);
}
/** Record one saved paste so the dock can claim its mention. */
function registerPaste(sessionId, result, preview) {
	if (!sessionId || !result?.path) return;
	const mention = `@"${result.path}"`;
	const entry = {
		path: result.path,
		chars: result.chars,
		name: pasteNameOf(result.path),
		preview: typeof preview === "string" ? preview : ""
	};
	let entries = pasteRegistry.get(sessionId);
	if (!entries) {
		entries = /* @__PURE__ */ new Map();
		pasteRegistry.set(sessionId, entries);
	}
	entries.set(mention, entry);
	try {
		sessionStorage.setItem(`${REGISTRY_KEY_PREFIX}${sessionId}`, JSON.stringify([...entries]));
	} catch {}
}
/** The registry for one session, hydrated from sessionStorage once. */
function pastesOf(sessionId) {
	let entries = pasteRegistry.get(sessionId);
	if (entries) return entries;
	entries = /* @__PURE__ */ new Map();
	pasteRegistry.set(sessionId, entries);
	hydrateEntries(entries, sessionId, sessionStore(sessionId));
	return entries;
}
/** One mirrored registry row → a dock entry, or null when malformed. */
function parseRegistryRow(entry) {
	if (entry === null || typeof entry !== "object") return null;
	const record = entry;
	if (typeof record.path !== "string") return null;
	const row = {
		path: record.path,
		name: typeof record.name === "string" ? record.name : pasteNameOf(record.path),
		preview: typeof record.preview === "string" ? record.preview : ""
	};
	if (typeof record.chars === "number") row.chars = record.chars;
	return row;
}
/**
* Parse one sessionStorage mirror into `entries`. Corrupt or malformed rows
* are discarded and the mirror row is dropped: the mentions in the draft stay
* functional, only the dock misses their cards.
*/
function hydrateEntries(entries, sessionId, raw) {
	if (typeof raw !== "string" || raw === "") return;
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) throw new Error("registry mirror must be an entry array");
		for (const [mention, entry] of parsed) {
			if (typeof mention !== "string") continue;
			const row = parseRegistryRow(entry);
			if (row !== null) entries.set(mention, row);
		}
	} catch {
		try {
			sessionStorage.removeItem(`${REGISTRY_KEY_PREFIX}${sessionId}`);
		} catch {}
	}
}

//#endregion
//#region src/client/chip.ts
/**
* The reference line we drop into the composer. ONE source: the removal path
* searches for exactly this string, so a second copy anywhere would silently
* break anything that depends on it.
*
* FALLBACK FORM. The preferred insertion is the composer's own ATOMIC chip
* (see insertReferenceChip). This text token is what a deployment without that
* facade gets, or what a refused edit falls back to; it is plain draft text in
* the composer and becomes the clickable chip once SENT.
*
* The shape is dsh's OWN reference grammar — a quoted `@"<path>"` token, zero
* request tokens (dsh-file-reference): the transcript renderer scans user text
* for it and turns it into a clickable file chip; the model reads the file
* itself.
*
* The LEADING SPACE is load-bearing, not cosmetic. That scan accepts a token
* only at the draft start or after whitespace (`(^|\s)`), so a paste dropped
* straight after a word would stay dead text.
*
* The count stays OUTSIDE the token: it must not be swallowed by the quoted
* path. `chars` counts UTF-16 code units — the unit is frozen: references
* already sitting in old messages show numbers computed this way.
*/
function pasteReference(path, chars) {
	return ` @"${path}" (${chars} 字符)`;
}
/** The chip payload for one saved paste (see the module doc in the tests). */
function referenceChipOf(path, chars, seq, preview) {
	const mention = `@"${path}"`;
	const name = path.split("/").filter(Boolean).at(-1) ?? path;
	const badge = seq === void 0 || seq <= 1 ? "📄" : `📄${seq}`;
	const marked = preview === void 0 || preview === "" ? badge : `${badge} ${preview}…`;
	return {
		source: "reference",
		ref: mention,
		label: shared.chipBadge ? marked : `${name} · ${chars} 字符`,
		appearance: "file",
		clipboardText: pasteReference(path, chars).trimStart()
	};
}
/**
* The ordinal for the NEXT badge in this draft: one plus the count of paste
* chips already present. Multiple pastes must stay distinguishable in the
* draft itself — identical `📄` badges would not be. Unreadable state
* answers 1: the first badge never shows a number.
*/
function pasteSeqOf(sessionId) {
	const occurrences = inputForSession(sessionId)?.state?.getSnapshot?.()?.occurrences;
	if (!Array.isArray(occurrences)) return 1;
	const entries = pastesOf(sessionId);
	let count = 0;
	for (const occurrence of occurrences) if (claimedPaste(entries, occurrence) !== void 0) count += 1;
	return count + 1;
}
/**
* One draft occurrence joined against the registry, or undefined when this
* plugin does not claim it (not a reference occurrence, not one of ours).
*/
function claimedPaste(entries, occurrence) {
	const occ = occurrence;
	if (!occ || typeof occ.ref !== "string") return void 0;
	if (occ.source !== "reference") return void 0;
	return entries.get(occ.ref);
}
/**
* Insert the saved paste as the composer's OWN atomic reference chip, so the
* draft reads like dsh's own attachments instead of a path with a pill over it.
*
* What the chip buys, all of it dsh's own behaviour rather than ours: the node
* is a Lexical DECORATOR, so arrows step over it and Backspace/Delete remove
* it WHOLE; it renders `label`; and a click routes to the source's
* `openReference`, which previews the current file contents in the Sidebar.
*
* Every piece is PROBED, never assumed, and the serializer probe is the
* load-bearing one: a chip whose source has no registered serializer makes the
* message unsendable ("no serializer for reference source"), which is far
* worse than a plain-text reference. Missing facade, stale session, refused
* edit or a throw all answer false, and the caller keeps the text path.
*/
async function insertReferenceChip(ctx, sessionId, path, chars, preview) {
	const parts = composerInsertion(ctx, sessionId);
	if (parts === null) return false;
	const chip = referenceChipOf(path, chars, pasteSeqOf(sessionId), preview);
	try {
		const controller = ctx.get("inputTriggers")?.sessionOf?.(parts.scope);
		const bounds = new AbortController();
		const timer = setTimeout(() => bounds.abort(), SERIALIZE_TIMEOUT_MS);
		let modelText;
		try {
			modelText = await controller?.serializeReference?.("reference", chip.ref, bounds.signal);
		} finally {
			clearTimeout(timer);
		}
		if (typeof modelText !== "string") return false;
		const composer = parts.input.for(parts.scope);
		if (needsBoundarySpace() && typeof composer.insertText === "function") composer.insertText(" ", parts.actions.captureInsertion());
		const span = parts.actions.captureInsertion();
		return composer.insertReference(chip, span) === true;
	} catch (error) {
		console.warn(`[${PACKAGE}] atomic reference chip unavailable, using the text reference instead:`, error);
		return false;
	}
}

//#endregion
//#region src/client/toast.ts
/** How long one toast stays on screen. */
const TOAST_MS = 2600;
const toastTimers = /* @__PURE__ */ new Set();
let toastList = [];
let toastSeq = 0;
const toastListeners = /* @__PURE__ */ new Set();
const publishToasts = () => {
	for (const listener of toastListeners) listener();
};
const subscribeToasts = (listener) => {
	toastListeners.add(listener);
	return () => {
		toastListeners.delete(listener);
	};
};
const readToasts = () => toastList;
/** Show one transient line in dsh's frame-wide overlay; auto-dismisses. */
function showToast(text, level) {
	const id = toastSeq += 1;
	toastList = [...toastList, {
		id,
		text,
		level: level === "error" ? "error" : "info"
	}];
	publishToasts();
	const timer = setTimeout(() => {
		toastTimers.delete(timer);
		toastList = toastList.filter((entry) => entry.id !== id);
		publishToasts();
	}, TOAST_MS);
	toastTimers.add(timer);
}
/**
* A toast must never take the paste path down with it: `showToast` walks the
* React listeners (`publishToasts`), so one throwing subscriber propagates out
* of the caller — and in the paste handler the caller is the `.then` of a save
* that ALREADY wrote the file (see client/index.ts). There the thrown toast
* would land in the `.catch` meant for save failures.
*/
function safeToast(text, level) {
	try {
		showToast(text, level);
	} catch (error) {
		console.error(`[${PACKAGE}] toast surface threw; the paste itself is unaffected:`, error);
	}
}
/** Cancel every pending auto-dismiss (unload hygiene — see index.ts). */
function clearToastTimers() {
	for (const timer of toastTimers) clearTimeout(timer);
	toastTimers.clear();
}
const TOAST_CSS = [
	".dsh-paste-dock-toasts{position:absolute;left:0;right:0;bottom:8px;display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none}",
	".dsh-paste-dock-toast{box-sizing:border-box;max-width:100%;padding:8px 14px;border-radius:999px;",
	"border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.35));",
	"background:var(--dsw-alias-bg-layer-1,rgba(28,28,30,.94));",
	"color:var(--dsw-alias-label-primary,#f5f5f5);font-size:13px;line-height:18px;",
	"box-shadow:0 6px 24px rgba(0,0,0,.18);animation:dsh-paste-dock-toast-in .16s ease-out}",
	".dsh-paste-dock-toast-error{border-color:var(--dsw-alias-state-error-primary,#e5484d);",
	"color:var(--dsw-alias-state-error-primary,#e5484d)}",
	"@keyframes dsh-paste-dock-toast-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}"
].join("");
/** The overlay occupant: renders whatever the store currently holds. */
function ToastHost() {
	const items = react.useSyncExternalStore(subscribeToasts, readToasts);
	if (items.length === 0) return null;
	return react.createElement("div", { className: "dsh-paste-dock-toasts" }, items.map((entry) => react.createElement("div", {
		key: entry.id,
		role: "status",
		className: `dsh-paste-dock-toast${entry.level === "error" ? " dsh-paste-dock-toast-error" : ""}`
	}, entry.text)));
}
/**
* Best-effort toast surface: an additive entry in the composer card's own
* overlay seat (`conversation.input.overlay`, replaceRisk "none" — a fresh
* id sits BESIDE the shipped entries, never replacing them).
*
* Returns false when the surface is unavailable, in which case saves still
* work and merely go unreported.
*/
function mountToastSurface(ctx) {
	if (react === null) return false;
	const slotsService = ctx.get("slots");
	if (slotsService === void 0 || typeof slotsService.inject !== "function") return false;
	ctx.effect(() => {
		const style = document.createElement("style");
		style.textContent = TOAST_CSS;
		document.head.appendChild(style);
		return () => style.remove();
	});
	ctx.effect(() => slotsService.inject("conversation.input.overlay", () => slotsService.register({
		name: "conversation.input.overlay",
		id: PACKAGE,
		order: 100,
		label: "dsh-paste-dock toasts"
	}, ToastHost)));
	return true;
}

//#endregion
//#region src/client/i18n-core.ts
/**
* i18n pure logic — dictionary registration, key fallback, placeholder fill.
* Mirrors dsh-prime-memory's i18n-core.ts so both plugins behave identically
* on the host's locale service. No React dependency here.
*/
/** This plugin's namespace in the host locale registry. */
const I18N_NS = "dsh-paste-dock";
/** Identity map: the Chinese source text IS the key, so zh never falls back to English. */
function identityOf(dict) {
	const out = {};
	for (const key of Object.keys(dict)) out[key] = key;
	return out;
}
/** Fill `{name}` placeholders; an unprovided placeholder stays visible (never silently dropped). */
function fill(template, params) {
	return template.replace(/\{(\w+)\}/g, (whole, name) => {
		const value = params[name];
		return value === void 0 ? whole : String(value);
	});
}
/**
* Register dictionaries with the locale service. zh is derived from the en key
* set as an identity map, so Chinese users are never hijacked onto the English
* fallback chain.
*/
function registerDictionaries(svc, dicts) {
	svc.register(I18N_NS, "zh", identityOf(dicts.en));
	for (const [locale, dict] of Object.entries(dicts)) svc.register(I18N_NS, locale, dict);
}
/** Lookup + placeholder fill; an unknown key returns the key itself (Chinese source). */
function makeTr(svc) {
	const bound = svc.bind(I18N_NS);
	return (key, params) => {
		const text = bound(key);
		return params ? fill(text, params) : text;
	};
}

//#endregion
//#region src/client/locales/en.ts
/** English dictionary — key = Chinese source text (gettext style). */
const en = {
	大段粘贴阈值: "Large-paste threshold",
	侧栏集成: "Sidebar integration",
	"粘贴达到该字符数时保存为 pastes/ 附件，输入框里只留一行引用。": "Pastes reaching this character count are saved as a pastes/ attachment, leaving a single reference in the input.",
	"正在读取 host 配置…": "Reading host config…",
	"当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 minChars 并重启 dsh": "This dsh cannot save the value in the UI — edit minChars in cordis.patch.yml and restart dsh",
	"已自定义；部署默认值 {p1} 字符（cordis.patch.yml）": "Customized; deployment default {p1} characters (cordis.patch.yml)",
	"跟随 cordis.patch.yml 的部署默认值": "Following the cordis.patch.yml deployment default",
	"读取 host 配置超时（dsh 可能刚启动或正忙）——可点「重试」再读一次": "Timed out reading host config (dsh may be starting or busy) — click Retry to try again",
	"读取 host 配置失败：": "Failed to read host config: ",
	未知错误: "Unknown error",
	"connection 未就绪 —— 刷新页面后重试": "connection not ready — refresh the page and retry",
	"读取 host 配置失败，正在重试（{p1}/{p2}）…": "Failed to read host config, retrying ({p1}/{p2})…",
	已恢复部署默认值: "Restored the deployment default",
	"已保存，立即生效": "Saved, effective immediately",
	"保存失败：": "Save failed: ",
	"请输入正整数（字符数）": "Enter a positive integer (character count)",
	重试: "Retry",
	保存: "Save",
	恢复默认: "Restore default",
	"大段粘贴阈值（字符）": "Large-paste threshold (characters)",
	"未检测到 dsh-better-sidebar —— 装它后点粘贴卡片会用它的编辑器打开并可直接编辑 pastes/ 文件；dsh 自带的侧栏只能浏览，不能改。": "dsh-better-sidebar not detected — install it to open paste cards in its editor and edit pastes/ files directly; the built-in sidebar is view-only.",
	字符: "characters",
	"{p1} 字符 · ": "{p1} characters · ",
	打开全文: "Open full text",
	打开: "Open",
	"从草稿移除（文件保留在 pastes/）": "Remove from draft (file stays in pastes/)",
	"移除 {p1}": "Remove {p1}",
	"点击草稿中的 📄 徽标可在侧栏预览全文": "Click the 📄 badge in the draft to preview the full text in the sidebar",
	"点击草稿中的 📄 徽标可在侧栏预览（{p1}）": "Click the 📄 badge in the draft to preview in the sidebar ({p1})",
	"better-sidebar 打开失败，且当前部署不支持系统打开": "better-sidebar failed to open, and this deployment does not support system open",
	"打开失败：": "Failed to open: ",
	宿主拒绝打开该路径: "Host refused to open that path",
	"dsh-paste-dock: 草稿已变化，未能移除该引用，请手动删除": "dsh-paste-dock: draft changed, could not remove the reference — delete it manually",
	"没装 dsh-better-sidebar（官方侧栏能看，装了能直接编辑）": "dsh-better-sidebar not installed (the built-in sidebar is view-only; install it to edit)",
	"知道了，不再提示": "Got it, do not show again",
	"已保存为 {p1}（{p2} 字符）": "Saved as {p1} ({p2} characters)",
	"已保存为 {p1}（{p2} 字符），但界面更新失败——文件在，可从侧栏打开": "Saved as {p1} ({p2} characters), but updating the UI failed — the file is there, open it from the sidebar",
	"大段粘贴保存失败，已按原样粘贴回输入框": "Failed to save the large paste; pasted it back into the input as-is",
	"大段粘贴保存失败，也没能自动插回输入框——内容还在剪贴板，请手动 Ctrl+V 重试": "Failed to save the large paste and could not insert it back into the input — the content is still on the clipboard, press Ctrl+V to retry",
	粘贴字节上限: "Paste byte limit",
	"单个粘贴超过该字节数时拒绝并给出提示，不回填输入框。可填纯字节数，或带单位 K / M（1K = 1024 字节，1M = 1048576 字节，可写小数如 1.5M）；上限 {p1}。": "A single paste above this byte count is refused with a notice and never echoed into the input. Enter plain bytes, or a K / M suffix (1K = 1024 bytes, 1M = 1048576 bytes; decimals such as 1.5M are fine); cap {p1}.",
	"当前 {p1}（{p2} 字节）。": "Currently {p1} ({p2} bytes).",
	"当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 maxBytes 并重启 dsh": "This dsh cannot save the value in the UI — edit maxBytes in cordis.patch.yml and restart dsh",
	"已自定义；部署默认值 {p1} 字节（cordis.patch.yml）": "Customized; deployment default {p1} bytes (cordis.patch.yml)",
	"请输入字节数或带单位的值，如 2097152、512K、2M（上限 {p1}）": "Enter a byte count, or a value with a K / M unit such as 2097152, 512K, 2M (cap {p1})",
	"粘贴字节上限（字节或带 K/M 单位）": "Paste byte limit (bytes, or with a K/M unit)",
	"粘贴内容过大（{p1} 字符，上限 {p2} 字节），未写入输入框——内容仍在剪贴板，可调大字节上限或用 save_paste 保存": "Paste too large ({p1} chars, cap {p2} bytes) — not written into the input; content is still on the clipboard. Raise the byte limit or use save_paste.",
	"大段粘贴保存失败，内容过大未回填输入框——内容仍在剪贴板，请调大字节上限或用 save_paste 保存后引用路径": "Failed to save the large paste; too large to echo back — content is still on the clipboard. Raise the byte limit or use save_paste and reference the path.",
	"这个文件约 {p1} tokens，读取进对话会占用较多上下文（当前阈值 {p2}）——只是存成附件，不放心可直接引用路径处理": "This file is roughly {p1} tokens; reading it back into chat uses a lot of context (current notice threshold {p2}). It was only saved as an attachment — if unsure, just reference the path."
};

//#endregion
//#region src/client/i18n.ts
/**
* UI-localization entry — optional host `locale` service, Chinese when absent.
*
* Same design as dsh-prime-memory: lazily resolve `ctx.get('locale')` with
* bounded retries (the locale plugin may load after us), register our
* dictionaries, and expose `tr(key, params?)`. Keys are the Chinese source text
* (gettext style); a missing key falls back to the key itself, so no bare keys.
*/
let service = null;
let translate = null;
let attempted = false;
/** Subscribers waiting for the locale service (may arrive late). */
const pendingListeners = /* @__PURE__ */ new Set();
/** Subscribe to locale readiness/changes (works even before the service exists). */
function onLocaleChange(cb) {
	if (service) {
		service.subscribe(cb);
		return;
	}
	pendingListeners.add(cb);
}
/** Stable subscription for React's useSyncExternalStore; also fires on late arrival. */
function subscribeLocale(cb) {
	if (service) return service.subscribe(cb);
	pendingListeners.add(cb);
	return () => pendingListeners.delete(cb);
}
/** Install dictionaries into the locale service, with bounded retries. */
function installLocale(ctx) {
	if (attempted) return;
	attempted = true;
	const found = readService(ctx);
	if (found) {
		adopt(found);
		return;
	}
	for (const delay of [
		200,
		1e3,
		3e3
	]) setTimeout(() => {
		if (service) return;
		const late = readService(ctx);
		if (late) adopt(late);
	}, delay);
}
function readService(ctx) {
	try {
		const svc = ctx.get("locale");
		if (svc && typeof svc.register === "function" && typeof svc.bind === "function") return svc;
	} catch {}
	return null;
}
/** Current locale service (null until ready) — used by the React subscription. */
function getLocaleService() {
	return service;
}
function adopt(svc) {
	try {
		registerDictionaries(svc, { en });
	} catch (err) {
		console.warn("[dsh-paste-dock] dictionary registration refused, falling back to bind:", err);
	}
	try {
		translate = makeTr(svc);
		service = svc;
		for (const cb of pendingListeners) svc.subscribe(cb);
		for (const cb of pendingListeners) cb();
		pendingListeners.clear();
		console.info(`[dsh-paste-dock] locale ready: ${svc.getSnapshot().active}`);
	} catch (err) {
		console.warn("[dsh-paste-dock] locale bind failed, UI stays Chinese:", err);
	}
}
/** Translate one UI string. Falls back to the Chinese key when untranslated. */
function tr(key, params) {
	if (translate) return translate(key, params);
	return params ? fill(key, params) : key;
}

//#endregion
//#region src/client/i18n-react.ts
/**
* React subscription for locale changes — separate file so i18n.ts stays
* React-free (pure node tests can import the translation logic).
*/
/** Subscribe once at the root; the root re-render refreshes all descendant tr() text. */
function useLocaleRevision() {
	return react.useSyncExternalStore(subscribeLocale, () => getLocaleService()?.getSnapshot().revision ?? 0, () => 0);
}

//#endregion
//#region src/client/dock.ts
/** Slot `inject` hook — see the long doc on injectPasteDock below. */
function injectPasteDock(sessionId) {
	try {
		const facade = facadeOfSession(String(sessionId));
		if (facade === null) return {};
		return {
			pasteInput: facade,
			pasteSessionId: pasteSessionIdOf(sessionId)
		};
	} catch {
		return {};
	}
}
/**
* Expanded length of one occurrence in the CLIPBOARD projection. Chips sit in
* the draft as a single character while their mention text is longer; dsh
* publishes the expansion here when it knows it, and the removal below needs
* it to fold clipboard coordinates back onto the edit spans the facade
* accepts. Anything unusable answers 1 (no expansion).
*/
function occurrenceLength(occurrence) {
	const length = occurrence.length;
	return typeof length === "number" && Number.isSafeInteger(length) && length > 0 ? length : 1;
}
/**
* Fold the EXPANDED coordinates of every occurrence of `mention` onto the
* DETECT projection the edit spans address, back-to-front. Answers null
* when the occurrence list has a shape this function cannot understand —
* BEFORE any edit happens, so a wrong guess can never delete a wrong span.
*/
function collectMentionRanges(snapshot, mention) {
	if (!Array.isArray(snapshot.occurrences)) return null;
	let expansion = 0;
	const ranges = [];
	for (const occurrence of snapshot.occurrences) {
		if (!occurrence || typeof occurrence.offset !== "number") return null;
		const length = occurrenceLength(occurrence);
		const start = occurrence.offset - expansion;
		if (occurrence.source === "reference" && occurrence.ref === mention) ranges.push({
			start,
			end: start + 1,
			clipboardEnd: occurrence.offset + length
		});
		expansion += length - 1;
	}
	return ranges;
}
/** One back-to-front span deletion, re-reading the revision between cuts. */
function deleteRanges(input, ranges) {
	for (const range of ranges) {
		const current = input.state?.getSnapshot?.();
		if (!current) return false;
		if (current.draft?.[range.clipboardEnd] === " ") range.end += 1;
		if (input.insertText?.("", {
			start: range.start,
			end: range.end,
			draftRev: current.draftRev
		}) !== true) {
			input.notify?.("error", tr("dsh-paste-dock: 草稿已变化，未能移除该引用，请手动删除"));
			return false;
		}
	}
	return true;
}
/**
* Remove every occurrence of one paste mention from the draft.
*
* Coordinates: `occurrences` address the EXPANDED draft (the clipboard
* projection where a chip occupies its whole mention text), while an edit span
* addresses the DETECT projection (every chip is one character). Ranges are
* cut back-to-front so earlier deletions can never shift later spans; a single
* trailing space goes with the mention. The file on disk is untouched — this
* only unwires the reference from the draft.
*/
function removePasteReference(sessionId, mention) {
	const input = facadeOfSession(sessionId);
	const snapshot = input?.state?.getSnapshot?.();
	if (!input || !snapshot) return false;
	const ranges = collectMentionRanges(snapshot, mention);
	if (ranges === null || ranges.length === 0) return false;
	ranges.sort((a, b) => b.start - a.start);
	return deleteRanges(input, ranges);
}
/** better-sidebar's editor opener, when the service exposes one we know. */
function betterSidebarOpener() {
	const service = shared.betterSidebarService;
	if (service === null || typeof service !== "object") return null;
	for (const name of [
		"openFile",
		"openPath",
		"open"
	]) if (typeof service[name] === "function") return service[name].bind(service);
	return null;
}
/** The host's authenticated system-app opener (loopback only), or null. */
function hostOpener() {
	const connection = shared.connection;
	const remote = shared.ctx?.remote;
	const remoteOpen = remote?.session?.openWorkspacePath;
	if (connection?.isLoopback !== true || typeof remoteOpen !== "function") return null;
	return (path) => Promise.resolve(remoteOpen.call(remote.session, { path })).then((result) => {
		if (result && result.ok === false) throw new Error(result?.error?.message || tr("宿主拒绝打开该路径"));
	});
}
function canOpenPasteFiles() {
	return betterSidebarOpener() !== null || hostOpener() !== null;
}
function openPastePath(path) {
	const viaSidebar = betterSidebarOpener();
	if (viaSidebar !== null) try {
		const outcome = viaSidebar(path);
		if (outcome && typeof outcome.catch === "function") outcome.catch(() => {
			const viaHost = hostOpener();
			if (viaHost === null) showToast(tr("better-sidebar 打开失败，且当前部署不支持系统打开"), "error");
			else viaHost(path).catch((error) => showToast(tr("打开失败：") + (error?.message || error), "error"));
		});
		return;
	} catch {}
	const viaHost = hostOpener();
	if (viaHost !== null) {
		viaHost(path).catch((error) => showToast(tr("打开失败：") + (error?.message || error), "error"));
		return;
	}
	showToast(tr("点击草稿中的 📄 徽标可在侧栏预览全文"));
}
/**
* Re-render trigger: subscribe to the draft revision so a Backspace on a
* badge re-renders the dock on the next tick. Without `state.subscribe` this
* reads one snapshot and never fires — the dock then renders once at mount
* (degraded, still correct), never loops.
*/
function useDraftRevision(input) {
	const state = input?.state ?? null;
	const subscribe = react.useCallback((listener) => typeof state?.subscribe === "function" ? state.subscribe(listener) : () => {}, [state]);
	const getSnapshot = react.useCallback(() => state ? String(state.getSnapshot?.()?.draftRev ?? "") : "", [state]);
	react.useSyncExternalStore(subscribe, getSnapshot, () => "");
}
/**
* The cards one dock render shows: the draft's reference occurrences joined
* against this plugin's registry, in draft order. Pure — every guard lives
* here so the component below stays a flat render. Null = the input shape
* is unreadable (hide the dock), [] = readable but empty.
*/
function visiblePasteCards(sessionId, input) {
	const occurrences = input?.state?.getSnapshot?.()?.occurrences;
	if (!Array.isArray(occurrences)) return null;
	const entries = pastesOf(sessionId);
	const visible = [];
	for (const occurrence of occurrences) {
		const item = claimedPaste(entries, occurrence);
		if (item !== void 0) visible.push({
			occurrence,
			item
		});
	}
	return visible;
}
/** One saved paste, drawn as a dock card. */
function DockCard({ sessionId, mention, item, canOpen }) {
	useLocaleRevision();
	const [busy, setBusy] = react.useState(false);
	function remove() {
		if (busy) return;
		setBusy(true);
		try {
			removePasteReference(sessionId, mention);
		} finally {
			setBusy(false);
		}
	}
	return react.createElement("div", { className: "dsh-pd-card" }, react.createElement("span", {
		className: "dsh-pd-icon",
		"aria-hidden": "true"
	}, "📄"), react.createElement("div", {
		className: "dsh-pd-meta",
		title: canOpen ? item.path : tr("点击草稿中的 📄 徽标可在侧栏预览（{p1}）", { p1: item.path }),
		onClick: () => canOpen && openPastePath(item.path)
	}, react.createElement("div", { className: "dsh-pd-name" }, item.name), react.createElement("div", { className: "dsh-pd-sub" }, `${item.preview ? `${item.preview}… · ` : ""}${item.chars === void 0 ? "" : tr("{p1} 字符 · ", { p1: item.chars })}${item.path}`)), canOpen ? react.createElement("button", {
		type: "button",
		className: "dsh-pd-button",
		title: tr("打开全文"),
		onClick: () => openPastePath(item.path)
	}, tr("打开")) : null, react.createElement("button", {
		type: "button",
		className: "dsh-pd-button dsh-pd-remove",
		title: tr("从草稿移除（文件保留在 pastes/）"),
		"aria-label": tr("移除 {p1}", { p1: item.name }),
		disabled: busy,
		onClick: remove
	}, "×"));
}
/**
* The dock itself: `conversation.input.dock` renders above the composer, so
* this is where "the display moved out of the text" physically lands. Its
* working parts arrive through `injectPasteDock` — any shape this cannot
* read renders null and the paste path above is untouched.
*/
function PasteDock(props) {
	const p = props ?? {};
	const input = p.pasteInput ?? null;
	const sessionId = p.pasteSessionId ?? null;
	useDraftRevision(input);
	if (!shared.dockEnabled || sessionId === null || !input) return null;
	const visible = visiblePasteCards(sessionId, input);
	if (visible === null || visible.length === 0) return null;
	const canOpen = canOpenPasteFiles();
	return react.createElement("div", { className: "dsh-pd-dock" }, visible.map(({ occurrence, item }) => react.createElement(DockCard, {
		key: `${occurrence.ref}@${occurrence.offset}`,
		sessionId,
		mention: occurrence.ref,
		item,
		canOpen
	})));
}
/** Idempotent stylesheet: one <style> tag, keyed, removed on teardown. */
function injectDockStyles() {
	if (document.getElementById("dsh-pd-styles") !== null) return;
	const style = document.createElement("style");
	style.id = "dsh-pd-styles";
	style.textContent = `
.dsh-pd-dock { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 2px 8px; }
.dsh-pd-card { display: flex; align-items: center; gap: 8px; padding: 4px 10px; border-radius: 8px; font-size: 12px; line-height: 1.4; min-width: 0; width: auto; max-width: min(560px, 92%); background: rgba(255, 255, 255, 0.92); color: #1f2328; border: 1px solid rgba(31, 35, 40, 0.18); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); backdrop-filter: blur(6px); }
@media (prefers-color-scheme: dark) { .dsh-pd-card { background: rgba(32, 33, 36, 0.92); color: #e8eaed; border-color: rgba(232, 234, 237, 0.2); } }
.dsh-pd-icon { flex: none; }
.dsh-pd-meta { flex: 0 1 auto; min-width: 0; cursor: default; }
.dsh-pd-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-pd-sub { opacity: 0.7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-pd-button { flex: none; border: none; background: transparent; color: inherit; opacity: 0.7; cursor: pointer; font: inherit; font-size: 12px; padding: 2px 6px; border-radius: 6px; }
.dsh-pd-button:hover { opacity: 1; background: rgba(127, 127, 127, 0.2); }
.dsh-pd-remove { font-size: 14px; line-height: 1; }
.dsh-pd-button:disabled { opacity: 0.35; cursor: default; }
`;
	document.head.appendChild(style);
}
/**
* Additive entry in the composer dock strip; order 0 leads the band (the todo
* entry also claims 0 — tie order is undefined in dsh, so this is a declared
* intent, not a guarantee). Returns false when React or the slots service is
* missing — saving never depends on it.
*/
function mountPasteDock(ctx) {
	if (react === null) return false;
	const slots = ctx.get("slots");
	if (slots === void 0 || typeof slots.inject !== "function") return false;
	ctx.effect(() => {
		injectDockStyles();
		return () => document.getElementById("dsh-pd-styles")?.remove();
	});
	ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register({
		name: "conversation.input.dock",
		id: `${PACKAGE}:dock`,
		order: 0,
		registrant: PACKAGE,
		label: "dsh-paste-dock cards",
		inject: injectPasteDock
	}, PasteDock)));
	console.log(`[${PACKAGE}] paste dock attached to conversation.input.dock (order 0)`);
	return true;
}

//#endregion
//#region src/client/rpc.ts
/**
* One `pasteStore` call over the existing connection RPC, with a timeout and
* the gateway's ok/error envelope unwrapped. The single place the wire shape
* is known, so the callers cannot drift apart; the endpoint stays a literal at
* each call site, so the wire name is greppable where it is used.
*/
async function callPasteStore(connection, endpoint, args, timeoutMs, signal) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const relay = () => controller.abort();
	if (signal !== void 0) {
		if (signal.aborted) controller.abort();
		else signal.addEventListener("abort", relay, { once: true });
	}
	try {
		const result = await connection?.rpc?.call?.("/api", endpoint, { args }, controller.signal);
		if (result && result.ok && result.value) return result.value;
		const detail = result && result.error ? `${result.error.code}: ${result.error.message}` : "unknown error";
		throw new Error(`${endpoint} failed: ${detail}`);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", relay);
	}
}
/** Call the host pasteStore service over the existing connection RPC. */
function savePaste(connection, sessionId, text) {
	return callPasteStore(connection, "pasteStore/savePaste", {
		text,
		sessionId
	}, RPC_TIMEOUT_MS);
}
/**
* Fetch the host's effective config. The paste decision has to be synchronous
* (`preventDefault` must run inside the paste event itself), so this runs once
* at startup instead of at paste time; the listener always reads whichever
* value is current.
*/
function fetchHostConfig(connection, signal) {
	return callPasteStore(connection, "pasteStore/getConfig", {}, CONFIG_TIMEOUT_MS, signal);
}
/**
* Adopt a config payload from the host. Shared by the startup fetch and the
* Settings row, so both paths validate and report identically; returns false
* when the payload is unusable and the previous value stays in force.
*/
function applyRemoteConfig(remote, origin) {
	let usable = false;
	if (typeof remote.minChars === "number" && Number.isInteger(remote.minChars) && remote.minChars > 0) {
		shared.minChars = remote.minChars;
		usable = true;
	} else console.warn(`[${PACKAGE}] ${origin} sent an unusable minChars (${JSON.stringify(remote.minChars)}) — keeping the ${shared.minChars}-char threshold`);
	if (typeof remote.maxBytes === "number" && Number.isInteger(remote.maxBytes) && remote.maxBytes > 0 && remote.maxBytes <= 67108864) shared.maxBytes = remote.maxBytes;
	else console.warn(`[${PACKAGE}] ${origin} sent an unusable maxBytes (${JSON.stringify(remote.maxBytes)}) — keeping the ${shared.maxBytes}-byte ceiling`);
	if (typeof remote.chipBadge === "boolean") shared.chipBadge = remote.chipBadge;
	if (typeof remote.dock === "boolean") shared.dockEnabled = remote.dock;
	if (typeof remote.alwaysRaw === "boolean") shared.alwaysRaw = remote.alwaysRaw;
	if (usable) {
		shared.configCache = remote;
		console.log(`[${PACKAGE}] config from ${origin}: minChars=${remote.minChars} (${remote.minCharsSource}), maxBytes=${remote.maxBytes}, chipBadge=${shared.chipBadge}, dock=${shared.dockEnabled}, alwaysRaw=${shared.alwaysRaw}`);
	}
	return usable;
}

//#endregion
//#region src/client/hint.ts
const SIDEBAR_HINT_KEY = "dsh-paste-dock:sidebar-hint";
let sidebarHintSeen = null;
/** Has the one-shot hint been shown already? Cached — the hint re-renders often. */
function readSidebarHint() {
	if (sidebarHintSeen === null) try {
		sidebarHintSeen = window.localStorage.getItem(SIDEBAR_HINT_KEY) === "1";
	} catch (error) {
		console.warn(`[${PACKAGE}] localStorage unavailable — the sidebar hint may return:`, error);
		sidebarHintSeen = false;
	}
	return sidebarHintSeen;
}
/** Remember that the hint has been shown. Best effort: storage may be denied. */
function markSidebarHintSeen() {
	if (sidebarHintSeen === true) return;
	sidebarHintSeen = true;
	try {
		window.localStorage.setItem(SIDEBAR_HINT_KEY, "1");
	} catch (error) {
		console.warn(`[${PACKAGE}] could not persist the sidebar hint state:`, error);
	}
}
let sidebarState = {
	adopted: false,
	hintWanted: false
};
const sidebarListeners = /* @__PURE__ */ new Set();
function publishSidebar(next) {
	const merged = {
		...sidebarState,
		...next
	};
	if (merged.adopted === sidebarState.adopted && merged.hintWanted === sidebarState.hintWanted) return;
	sidebarState = merged;
	for (const listener of sidebarListeners) listener();
}
const subscribeSidebar = (listener) => {
	sidebarListeners.add(listener);
	return () => {
		sidebarListeners.delete(listener);
	};
};
const readSidebar = () => sidebarState;
const HINT_CSS = [
	".dsh-paste-dock-hint{position:absolute;left:50%;transform:translateX(-50%);bottom:40px;display:flex;",
	"align-items:center;gap:6px;padding:2px 8px;border-radius:8px;",
	"max-width:min(100%,var(--dsh-composer-card-max-width,640px));",
	"font-size:11px;line-height:16px;white-space:nowrap;pointer-events:auto;",
	"background:var(--dsw-alias-bg-layer-1,rgba(28,28,30,.72));",
	"color:var(--dsw-alias-label-primary,#f5f5f5);opacity:.85}",
	".dsh-paste-dock-hint-text{min-width:0;overflow:hidden;text-overflow:ellipsis}",
	".dsh-paste-dock-hint-close{flex:none;padding:0 4px;border:0;border-radius:999px;font:inherit;font-size:11px;",
	"cursor:pointer;background:transparent;color:inherit;opacity:.7}",
	".dsh-paste-dock-hint-close:hover{opacity:1}"
].join("");
const SIDEBAR_HINT_TEXT = "没装 dsh-better-sidebar（官方侧栏能看，装了能直接编辑）";
/**
* Should the one-shot "no sidebar" hint be offered? It fires for a paste that
* landed as an atomic chip, and only while the integration was NEVER there
* (see the never-cleared latch above).
*/
function shouldOfferSidebarHint() {
	if (shared.betterSidebarEverAdopted) return false;
	return !readSidebarHint();
}
/** Raise the one-shot hint. The slot marks it seen once it actually renders. */
function offerSidebarHint() {
	if (!shouldOfferSidebarHint()) return;
	publishSidebar({ hintWanted: true });
}
/** The one-shot annotation itself; rendering marks it seen (D1). */
function SidebarHint(props) {
	const { hintWanted } = react.useSyncExternalStore(subscribeSidebar, readSidebar);
	useLocaleRevision();
	const [open, setOpen] = react.useState(false);
	const p = props ?? {};
	const offeredSession = p.sessionId;
	const offeredActions = p.inputActions;
	react.useEffect(() => {
		if (offeredSession === void 0 || offeredSession === null) return;
		shared.slotSessionId = String(offeredSession);
		const latched = shared.slotSessionId;
		shared.slotInput = offeredActions === void 0 || offeredActions === null ? null : {
			sessionId: shared.slotSessionId,
			actions: offeredActions
		};
		return () => releaseSlotSession(latched);
	}, [offeredSession, offeredActions]);
	react.useEffect(() => {
		if (!hintWanted) return;
		markSidebarHintSeen();
		setOpen(true);
	}, [hintWanted]);
	if (!hintWanted || !open) return null;
	return react.createElement("div", { className: "dsh-paste-dock-hint" }, react.createElement("span", { className: "dsh-paste-dock-hint-text" }, tr(SIDEBAR_HINT_TEXT)), react.createElement("button", {
		type: "button",
		className: "dsh-paste-dock-hint-close",
		title: tr("知道了，不再提示"),
		onClick: () => setOpen(false)
	}, "×"));
}
/**
* Additive entry in the composer overlay (an ambient annotation over the
* composer card). Returns false when the surface is unavailable.
*/
function mountSidebarHint(ctx) {
	if (react === null) return false;
	const slots = ctx.get("slots");
	if (slots === void 0 || typeof slots.inject !== "function") return false;
	ctx.effect(() => {
		const style = document.createElement("style");
		style.textContent = HINT_CSS;
		document.head.appendChild(style);
		return () => style.remove();
	});
	ctx.effect(() => slots.inject("conversation.input.overlay", () => slots.register({
		name: "conversation.input.overlay",
		id: `${PACKAGE}:hint`,
		order: 90,
		label: "dsh-paste-dock sidebar hint"
	}, SidebarHint)));
	return true;
}
/**
* Note whether the OPTIONAL betterSidebar service is around. A one-shot
* `ctx.get()` at activation is NOT enough: a service provided by a
* later-activating plugin is simply not there yet (measured).
*
* The live service IS kept (the dock card's open action prefers its editor);
* the never-cleared latch drives the one-shot hint and the settings row.
*/
function adoptBetterSidebar(service) {
	if (service !== null) shared.betterSidebarEverAdopted = true;
	shared.betterSidebarService = service;
	console.log(`[${PACKAGE}] betterSidebar ${service === null ? "gone" : "present"}`);
	publishSidebar({ adopted: shared.betterSidebarEverAdopted });
}

//#endregion
//#region src/client/star-row-copy.ts
/**
* star-row 真源（面板 star 快车道行，v1）——纯 DOM 实现，零依赖。
*
* 副本约束：生成文件名 star-row-copy.ts，头部须保留 /** 块注释，单行 ≤140
* 字宽（sidebar-fold 仓 lint 门禁：max-line + file-header）。
*
* 契约（对齐 panel-star-row spec）：
*  - 渲染一行 <a>：GitHub 单色 SVG + `owner/name`；variant A 追加一句工程话术；
*  - 整行即链接（A/L 档），新标签页打开；不做弹窗、不做按钮交互；
*  - 文案内嵌 10 语，按 `document.documentElement.lang` 前缀自选
*    （同 sidebar-fold `pickDictionary` 口径），不依赖宿主 locale 服务，
*    避免逐仓动字典文件；
*  - 样式一次性注入 <style data-dsh-star-row>，色随 currentColor，深浅主题自适应；
*  - 副本由 _tools/star-row/sync.mjs 生成到各仓 `src/client/star-row-copy.ts`
*    （文件名含 copy，locale 守卫豁免规则命中），改副本无效，改真源后重跑 sync。
*
* 每仓生成时在文件头部烘焙 REPO_URL / STAR_NS / STAR_VARIANT 三个常量。
*/
/** 生成段：REPO_URL / STAR_NS / STAR_VARIANT 由 sync 注入。 */
const REPO_URL = "https://github.com/drscrewdriver/dsh-paste-dock";
const STAR_NS = "paste-dock";
const STAR_LANGS = [
	"zh",
	"en",
	"ja",
	"ko",
	"fr",
	"de",
	"it",
	"ru",
	"es",
	"pt"
];
/** GitHub mark（Simple Icons / octicon 轮廓，24 视口），fill 随 currentColor。 */
const GITHUB_MARK_PATH = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332 -5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";
const STYLE_ID = "dsh-star-row-style";
const STYLE_CSS = [
	".dsh-star-row{display:flex;align-items:center;gap:7px;font-size:12px;",
	"line-height:1.5;color:inherit;text-decoration:none;opacity:.72;padding:3px 0;",
	"margin-top:6px;min-width:0;flex-wrap:wrap}",
	".dsh-star-row:hover{opacity:1;text-decoration:underline}",
	".dsh-star-row svg{width:14px;height:14px;flex:none;display:block}",
	".dsh-star-row .dsh-star-ask{opacity:.85;font-weight:400}"
].join("");
const STAR_FOOT_COPY = {
	zh: {
		ask: "觉得好用？",
		star: "去 GitHub 点个 Star",
		issue: "反馈建议 / 提 issue",
		support: "我已支持"
	},
	en: {
		ask: "Finding it useful?",
		star: "Star on GitHub",
		issue: "Feedback / open an issue",
		support: "Supported, thanks"
	},
	ja: {
		ask: "お役に立っていますか？",
		star: "GitHub でスター",
		issue: "ご意見・不具合報告",
		support: "サポートしました"
	},
	ko: {
		ask: "유용한가요?",
		star: "GitHub 에서 스타",
		issue: "피드백 / 이슈 열기",
		support: "지원했습니다"
	},
	fr: {
		ask: "Utile ?",
		star: "Une étoile sur GitHub",
		issue: "Retour / ouvrir un ticket",
		support: "Déjà soutenu"
	},
	de: {
		ask: "Hilfreich?",
		star: "Stern auf GitHub",
		issue: "Feedback / Issue öffnen",
		support: "Unterstützt, danke"
	},
	it: {
		ask: "Ti è utile?",
		star: "Stella su GitHub",
		issue: "Feedback / apri una issue",
		support: "Ho già supportato"
	},
	ru: {
		ask: "Полезно?",
		star: "Звезда на GitHub",
		issue: "Отзыв / открыть issue",
		support: "Уже поддержал"
	},
	es: {
		ask: "¿Te resulta útil?",
		star: "Danos una estrella",
		issue: "Sugerencias / abrir issue",
		support: "Ya lo apoyé"
	},
	pt: {
		ask: "Achou útil?",
		star: "Dê uma estrela no GitHub",
		issue: "Feedback / abrir uma issue",
		support: "Já apoiei"
	}
};
const STAR_FOOT_STYLE_ID = "dsh-star-foot-style";
const STAR_FOOT_STYLE = [
	".dsh-star-foot{display:flex;flex-direction:column;align-items:flex-start;gap:6px;",
	"font-size:12px;line-height:1.6;color:inherit;opacity:.85;margin-top:10px}",
	".dsh-star-foot:hover{opacity:1}",
	".dsh-star-foot-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}",
	".dsh-star-foot .dsh-star-ver{opacity:.6;font-variant-numeric:tabular-nums}",
	".dsh-star-foot .dsh-star-dot{opacity:.4}",
	".dsh-star-foot .dsh-star-ask{opacity:.8;font-weight:400}",
	".dsh-star-btn{display:inline-flex;align-items:center;gap:4px;flex:none;appearance:none;",
	"font:inherit;font-size:11px;line-height:1.5;padding:2px 10px;border-radius:999px;",
	"border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer;",
	"text-decoration:none;opacity:.75}",
	".dsh-star-btn:hover{opacity:1;text-decoration:none}",
	".dsh-star-foot-collapsed{display:flex;align-items:center;gap:8px;flex-wrap:wrap;",
	"font-size:12px;line-height:1.6;color:inherit;opacity:.72;margin-top:10px}",
	".dsh-star-foot-collapsed .dsh-star-row{display:inline-flex;align-items:center;gap:7px;",
	"color:inherit;text-decoration:none}",
	".dsh-star-foot-collapsed a{color:inherit;text-decoration:none}"
].join("");
/** 宿主语言标签归一：取 `documentElement.lang` 的前缀，命中 STAR_LANGS 即用。 */
function starLang() {
	const low = (typeof document !== "undefined" && document.documentElement.lang || "").toLowerCase();
	for (const cand of STAR_LANGS) if (low.startsWith(cand)) return cand;
	return "en";
}
/** v4 确认键：只有按「我已支持」才写（v3 的 `v3.supported` 已作废，加载即清）。 */
const STAR_SUPPORT_KEY = "dsh.star.paste-dock.v4.supported";
/** 三个作废旧键：读到即清、不迁值。 */
const STAR_SUPPORTED_KEY_V3 = "dsh.star.paste-dock.v3.supported";
const STAR_DISMISS_KEY_V2 = "dsh.star.paste-dock.v2.dismissed";
const STAR_DISMISS_KEY_V1 = "dsh.star.paste-dock.dismissed";
/** 是否已确认支持过。隐私模式读失败按未确认处理（只影响本次会话）。 */
function starSupported() {
	try {
		return localStorage.getItem(STAR_SUPPORT_KEY) === "1";
	} catch {
		return false;
	}
}
/** 加载即清三个旧键（v3.supported + v2 误点自动收敛的脏数据），不迁值。 */
function cleanLegacyStarKeys() {
	try {
		if (localStorage.getItem(STAR_SUPPORTED_KEY_V3) !== null) localStorage.removeItem(STAR_SUPPORTED_KEY_V3);
		if (localStorage.getItem(STAR_DISMISS_KEY_V2) !== null) localStorage.removeItem(STAR_DISMISS_KEY_V2);
		if (localStorage.getItem(STAR_DISMISS_KEY_V1) !== null) localStorage.removeItem(STAR_DISMISS_KEY_V1);
	} catch {}
}
/** 记住「我已支持」。隐私模式写失败不报错：本次收敛、刷新复活。 */
function starSupport() {
	try {
		localStorage.setItem(STAR_SUPPORT_KEY, "1");
	} catch {}
}
/** 一次性注入页脚样式。 */
function injectFootStyle(d) {
	if (d.getElementById(STAR_FOOT_STYLE_ID)) return;
	const style = d.createElement("style");
	style.id = STAR_FOOT_STYLE_ID;
	style.textContent = STAR_FOOT_STYLE;
	d.head.appendChild(style);
}
/** 页脚里的一段：可点即 <a>，纯文字即 <span>。 */
function footItem(d, tag, text, href) {
	const el = d.createElement(tag);
	el.className = "dsh-star-ask";
	if (tag === "a" && href) {
		const a = el;
		a.href = href;
		a.target = "_blank";
		a.rel = "noopener noreferrer";
	}
	el.textContent = text;
	return el;
}
/** 描边胶囊动作：链接与按钮共用一套外观（issue 也不再是裸链接）。 */
function footBtn(d, tag, text, href) {
	const el = d.createElement(tag);
	el.className = "dsh-star-btn";
	if (tag === "a" && href) {
		const a = el;
		a.href = href;
		a.target = "_blank";
		a.rel = "noopener noreferrer";
	}
	if (tag === "button") el.type = "button";
	el.textContent = text;
	return el;
}
/** 分隔点。 */
function footDot(d) {
	const dot = d.createElement("span");
	dot.className = "dsh-star-dot";
	dot.textContent = "·";
	return dot;
}
/** 收敛态：仓库地址（中性链接）+ 独立 💬 issue；星号话术与按钮都不再出现。 */
function collapsedFoot(neutral, d, issuesUrl) {
	const box = d.createElement("div");
	box.className = "dsh-star-foot-collapsed";
	neutral.className = "dsh-star-row";
	box.appendChild(neutral);
	box.appendChild(footBtn(d, "a", "💬 " + (STAR_FOOT_COPY[starLang()] ?? STAR_FOOT_COPY.en).issue, issuesUrl));
	return box;
}
/**
* S 档：两行页脚；非 S 档返回 null（走裸链接原路径）。
* 已确认支持 → 收敛态；⭐ / 💬 仅跳转不收敛；只有「我已支持」按钮写 v4 新键并收敛。
*/
function extendedStarRow(neutral, d) {
	cleanLegacyStarKeys();
	const copy = STAR_FOOT_COPY[starLang()] ?? STAR_FOOT_COPY.en;
	const issuesUrl = REPO_URL.replace(/\/+$/, "") + "/issues/new";
	if (starSupported()) return collapsedFoot(neutral, d, issuesUrl);
	injectFootStyle(d);
	const row = d.createElement("div");
	row.className = "dsh-star-foot";
	const line1 = d.createElement("div");
	line1.className = "dsh-star-foot-line";
	const ver = d.createElement("span");
	ver.className = "dsh-star-ver";
	ver.textContent = "v0.2.30-rc.1";
	line1.appendChild(ver);
	line1.appendChild(footDot(d));
	line1.appendChild(footItem(d, "span", copy.ask));
	line1.appendChild(footBtn(d, "a", "⭐ " + copy.star, REPO_URL));
	line1.appendChild(footDot(d));
	const support = d.createElement("button");
	support.type = "button";
	support.className = "dsh-star-btn dsh-star-support";
	support.textContent = copy.support;
	support.addEventListener("click", function() {
		starSupport();
		if (row.parentNode) row.parentNode.replaceChild(collapsedFoot(neutral, d, issuesUrl), row);
	});
	line1.appendChild(support);
	const line2 = d.createElement("div");
	line2.className = "dsh-star-foot-line";
	line2.appendChild(footBtn(d, "a", "💬 " + copy.issue, issuesUrl));
	row.appendChild(line1);
	row.appendChild(line2);
	return row;
}
/** 在目标文档上建出快车道行（一次性注入样式）。纯 DOM，React 仓经 ref 回调挂载。 */
function mountStarRow(doc) {
	const d = doc ?? document;
	if (!d.getElementById(STYLE_ID)) {
		const tag = d.createElement("style");
		tag.id = STYLE_ID;
		tag.textContent = STYLE_CSS;
		d.head.appendChild(tag);
	}
	const match = REPO_URL.match(/github\.com\/([^/]+\/[^/#?]+)/);
	const repo = match ? match[1] : "drscrewdriver";
	const a = d.createElement("a");
	a.className = "dsh-star-row";
	a.href = REPO_URL;
	a.target = "_blank";
	a.rel = "noreferrer";
	a.dataset.starNs = STAR_NS;
	const svg = d.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	const path = d.createElementNS("http://www.w3.org/2000/svg", "path");
	path.setAttribute("fill", "currentColor");
	path.setAttribute("d", GITHUB_MARK_PATH);
	svg.appendChild(path);
	a.appendChild(svg);
	const label = d.createElement("span");
	label.textContent = repo;
	a.appendChild(label);
	const row = extendedStarRow(a, d);
	if (row) return row;
	return a;
}

//#endregion
//#region src/client/settings.ts
const ROW_CSS = [
	".dsh-paste-dock-entry{display:flex;flex-direction:column;min-width:0}",
	".dsh-paste-dock-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:8px 0}",
	".dsh-paste-dock-row-main{display:flex;flex-direction:column;gap:2px;min-width:0}",
	".dsh-paste-dock-row-label{font-size:13px;line-height:20px}",
	".dsh-paste-dock-row-hint{font-size:12px;line-height:16px;opacity:.75}",
	".dsh-paste-dock-row-note{font-size:12px;line-height:16px;margin-top:2px;color:var(--dsw-alias-state-business-primary,inherit)}",
	".dsh-paste-dock-row-controls{display:flex;align-items:center;gap:8px;flex:none}",
	".dsh-paste-dock-row-star{display:flex;width:100%;min-width:0;margin-top:2px}",
	".dsh-paste-dock-row-input{box-sizing:border-box;width:104px;padding:4px 8px;border-radius:8px;font:inherit;font-size:13px;",
	"border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.35));",
	"background:var(--dsw-specific-input-major,transparent);color:inherit}",
	".dsh-paste-dock-row-button{padding:4px 10px;border:0;border-radius:8px;font:inherit;font-size:12px;cursor:pointer;",
	"background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.16));color:inherit}",
	".dsh-paste-dock-row-button:disabled{opacity:.5;cursor:default}"
].join("");
/**
* Hard ceiling: shared with the parser (`parseByteSize` refuses anything above
* it), so the row's message and the parser's rejection can never disagree.
*/
/** One line explaining where the effective value comes from, and what blocks saving. */
function thresholdHint(remote) {
	if (remote === null) return tr("正在读取 host 配置…");
	if (remote.canConfigure === false) return tr("当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 minChars 并重启 dsh");
	if (remote.minCharsSource === "user") return tr("已自定义；部署默认值 {p1} 字符（cordis.patch.yml）", { p1: remote.deploymentMinChars });
	return tr("跟随 cordis.patch.yml 的部署默认值");
}
/**
* Backoff between config read attempts. Why retry at all: the read used to be a
* single request, and one timed-out fetch left `remote` null forever — the row
* rendered "正在读取 host 配置…" with both controls disabled and no way back
* short of unmounting the component (i.e. switching sessions). Two retries span
* one DOM hiccup and one hot-reload window.
*/
const RETRY_DELAYS_MS = [1e3, 3e3];
/**
* Turn a raw rejection into something a user can act on. `AbortError` is OUR
* timeout, not the user's fault and not a meaningful message — the DOMException
* text ("signal is aborted without reason") used to be shown verbatim.
*/
function readableConfigError(reason) {
	const name = reason?.name;
	const message = reason instanceof Error ? reason.message : String(reason ?? "");
	if (name === "AbortError" || /aborted|AbortError/i.test(message)) return tr("读取 host 配置超时（dsh 可能刚启动或正忙）——可点「重试」再读一次");
	if (/connection 未就绪/.test(message)) return message;
	return tr("读取 host 配置失败：") + (message || tr("未知错误"));
}
/** The preference row: current value, save, and reset back to the deployment default. */
function SettingsMinCharsRow() {
	useLocaleRevision();
	const [remote, setRemote] = react.useState(shared.configCache ?? null);
	const [draft, setDraft] = react.useState(() => shared.configCache === null ? "" : String(shared.configCache.minChars));
	const [note, setNote] = react.useState("");
	const [busy, setBusy] = react.useState(false);
	const [failed, setFailed] = react.useState(false);
	const [attempt, retry] = react.useReducer((n) => n + 1, 0);
	const adopt = react.useCallback((next, message) => {
		setRemote(next);
		setDraft(String(next.minChars));
		setNote(message);
		setFailed(false);
		applyRemoteConfig(next, "settings");
	}, []);
	react.useEffect(() => {
		if (shared.connection === null) {
			setNote(tr("connection 未就绪 —— 刷新页面后重试"));
			setFailed(true);
			return;
		}
		const controller = new AbortController();
		const retryTimers = [];
		const cancelRetries = () => {
			for (const timer of retryTimers) clearTimeout(timer);
			retryTimers.length = 0;
		};
		let cancelled = false;
		const oneAttempt = (index) => {
			fetchHostConfig(shared.connection, controller.signal).then((payload) => {
				if (cancelled) return;
				adopt(payload, "");
			}).catch((reason) => {
				if (cancelled) return;
				if (index < RETRY_DELAYS_MS.length) {
					retryTimers.push(setTimeout(() => oneAttempt(index + 1), RETRY_DELAYS_MS[index]));
					setNote(tr("读取 host 配置失败，正在重试（{p1}/{p2}）…", {
						p1: index + 1,
						p2: RETRY_DELAYS_MS.length
					}));
					return;
				}
				setNote(readableConfigError(reason));
				setFailed(true);
			});
		};
		oneAttempt(0);
		return () => {
			cancelled = true;
			cancelRetries();
			controller.abort();
		};
	}, [adopt, attempt]);
	const write = (value) => {
		if (shared.connection === null) return;
		setBusy(true);
		setNote("");
		callPasteStore(shared.connection, "pasteStore/setMinChars", { value }, 5e3).then((payload) => adopt(payload, value === null ? tr("已恢复部署默认值") : tr("已保存，立即生效"))).catch((reason) => setNote(tr("保存失败：") + reason.message)).finally(() => setBusy(false));
	};
	const editable = remote !== null && remote.canConfigure !== false;
	const submit = () => {
		const parsed = Number(draft);
		if (!Number.isInteger(parsed) || parsed <= 0) {
			setNote(tr("请输入正整数（字符数）"));
			return;
		}
		write(parsed);
	};
	return react.createElement("div", { className: "dsh-paste-dock-entry" }, react.createElement("div", { className: "dsh-paste-dock-row" }, react.createElement("div", { className: "dsh-paste-dock-row-main" }, react.createElement("div", { className: "dsh-paste-dock-row-label" }, tr("大段粘贴阈值")), react.createElement("div", { className: "dsh-paste-dock-row-hint" }, tr("粘贴达到该字符数时保存为 pastes/ 附件，输入框里只留一行引用。") + thresholdHint(remote)), note === "" ? null : react.createElement("div", { className: "dsh-paste-dock-row-note" }, note)), react.createElement("div", { className: "dsh-paste-dock-row-controls" }, failed ? react.createElement("button", {
		type: "button",
		className: "dsh-paste-dock-row-button",
		onClick: () => {
			setNote("");
			setFailed(false);
			retry();
		}
	}, tr("重试")) : null, react.createElement("input", {
		className: "dsh-paste-dock-row-input",
		type: "number",
		min: 1,
		step: 1,
		value: draft,
		disabled: !editable || busy,
		"aria-label": tr("大段粘贴阈值（字符）"),
		onChange: (event) => setDraft(event.target.value),
		onKeyDown: (event) => {
			if (event.key === "Enter") submit();
		}
	}), react.createElement("button", {
		type: "button",
		className: "dsh-paste-dock-row-button",
		disabled: !editable || busy,
		onClick: submit
	}, tr("保存")), remote !== null && remote.minCharsSource === "user" ? react.createElement("button", {
		type: "button",
		className: "dsh-paste-dock-row-button",
		disabled: busy,
		onClick: () => write(null)
	}, tr("恢复默认")) : null)), react.createElement("span", {
		className: "dsh-paste-dock-row-star",
		ref: (node) => {
			if (node && !node.firstChild) node.appendChild(mountStarRow());
		}
	}));
}
/**
* The byte-ceiling row. Structurally the twin of SettingsMinCharsRow (same
* cached-first read, same bounded retry, same write-through-RPC discipline), but
* for `maxBytes` — the ceiling at which an oversized paste is refused instead
* of dumped into the composer. Raising it lets bigger pastes be saved as files;
* the hard cap (64 MiB) still applies so issue #3's memory spiral cannot return.
*/
function SettingsMaxBytesRow() {
	useLocaleRevision();
	const [remote, setRemote] = react.useState(shared.configCache ?? null);
	const [draft, setDraft] = react.useState(() => {
		const cached = shared.configCache?.maxBytes;
		return typeof cached === "number" ? formatByteSize(cached) : "";
	});
	const [note, setNote] = react.useState("");
	const [busy, setBusy] = react.useState(false);
	const [failed, setFailed] = react.useState(false);
	const [attempt, retry] = react.useReducer((n) => n + 1, 0);
	const adopt = react.useCallback((next, message) => {
		setRemote(next);
		setDraft(formatByteSize(next.maxBytes));
		setNote(message);
		setFailed(false);
		applyRemoteConfig(next, "settings");
	}, []);
	react.useEffect(() => {
		if (shared.connection === null) {
			setNote(tr("connection 未就绪 —— 刷新页面后重试"));
			setFailed(true);
			return;
		}
		const controller = new AbortController();
		const retryTimers = [];
		const cancelRetries = () => {
			for (const timer of retryTimers) clearTimeout(timer);
			retryTimers.length = 0;
		};
		let cancelled = false;
		const oneAttempt = (index) => {
			fetchHostConfig(shared.connection, controller.signal).then((payload) => {
				if (cancelled) return;
				adopt(payload, "");
			}).catch((reason) => {
				if (cancelled) return;
				if (index < RETRY_DELAYS_MS.length) {
					retryTimers.push(setTimeout(() => oneAttempt(index + 1), RETRY_DELAYS_MS[index]));
					setNote(tr("读取 host 配置失败，正在重试（{p1}/{p2}）…", {
						p1: index + 1,
						p2: RETRY_DELAYS_MS.length
					}));
					return;
				}
				setNote(readableConfigError(reason));
				setFailed(true);
			});
		};
		oneAttempt(0);
		return () => {
			cancelled = true;
			cancelRetries();
			controller.abort();
		};
	}, [adopt, attempt]);
	const write = (value) => {
		if (shared.connection === null) return;
		setBusy(true);
		setNote("");
		callPasteStore(shared.connection, "pasteStore/setMaxBytes", { value }, 5e3).then((payload) => adopt(payload, value === null ? tr("已恢复部署默认值") : tr("已保存，立即生效"))).catch((reason) => setNote(tr("保存失败：") + reason.message)).finally(() => setBusy(false));
	};
	const editable = remote !== null && remote.canConfigure !== false;
	const submit = () => {
		const parsed = parseByteSize(draft);
		if (parsed === null) {
			setNote(tr("请输入字节数或带单位的值，如 2097152、512K、2M（上限 {p1}）", { p1: formatByteSize(MAX_BYTES_CAP) }));
			return;
		}
		write(parsed);
	};
	const hint = remote === null ? tr("正在读取 host 配置…") : remote.canConfigure === false ? tr("当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 maxBytes 并重启 dsh") : remote.maxBytesSource === "user" ? tr("已自定义；部署默认值 {p1} 字节（cordis.patch.yml）", { p1: remote.deploymentMaxBytes }) : tr("跟随 cordis.patch.yml 的部署默认值");
	/**
	* The limit as it stands right now, in BOTH grammars. The row is the only
	* place the number is editable, so it has to answer "what did 2M actually
	* become?" without the user doing the multiplication.
	*/
	const effectiveLine = remote === null ? "" : tr("当前 {p1}（{p2} 字节）。", {
		p1: formatByteSize(remote.maxBytes),
		p2: remote.maxBytes
	});
	return react.createElement("div", { className: "dsh-paste-dock-entry" }, react.createElement("div", { className: "dsh-paste-dock-row" }, react.createElement("div", { className: "dsh-paste-dock-row-main" }, react.createElement("div", { className: "dsh-paste-dock-row-label" }, tr("粘贴字节上限")), react.createElement("div", { className: "dsh-paste-dock-row-hint" }, tr("单个粘贴超过该字节数时拒绝并给出提示，不回填输入框。可填纯字节数，或带单位 K / M（1K = 1024 字节，1M = 1048576 字节，可写小数如 1.5M）；上限 {p1}。", { p1: formatByteSize(MAX_BYTES_CAP) }) + " " + effectiveLine + " " + hint), note === "" ? null : react.createElement("div", { className: "dsh-paste-dock-row-note" }, note)), react.createElement("div", { className: "dsh-paste-dock-row-controls" }, failed ? react.createElement("button", {
		type: "button",
		className: "dsh-paste-dock-row-button",
		onClick: () => {
			setNote("");
			setFailed(false);
			retry();
		}
	}, tr("重试")) : null, react.createElement("input", {
		className: "dsh-paste-dock-row-input",
		type: "text",
		inputMode: "text",
		spellCheck: false,
		autoComplete: "off",
		value: draft,
		disabled: !editable || busy,
		"aria-label": tr("粘贴字节上限（字节或带 K/M 单位）"),
		onChange: (event) => setDraft(event.target.value),
		onKeyDown: (event) => {
			if (event.key === "Enter") submit();
		}
	}), react.createElement("button", {
		type: "button",
		className: "dsh-paste-dock-row-button",
		disabled: !editable || busy,
		onClick: submit
	}, tr("保存")), remote !== null && remote.maxBytesSource === "user" ? react.createElement("button", {
		type: "button",
		className: "dsh-paste-dock-row-button",
		disabled: busy,
		onClick: () => write(null)
	}, tr("恢复默认")) : null)));
}
const SIDEBAR_ROW_TEXT = "未检测到 dsh-better-sidebar —— 装它后点粘贴卡片会用它的编辑器打开并可直接编辑 pastes/ 文件；dsh 自带的侧栏只能浏览，不能改。";
function SettingsSidebarRow() {
	react.useSyncExternalStore(subscribeSidebar, readSidebar);
	useLocaleRevision();
	if (shared.betterSidebarEverAdopted) return null;
	return react.createElement("div", { className: "dsh-paste-dock-row" }, react.createElement("div", { className: "dsh-paste-dock-row-main" }, react.createElement("div", { className: "dsh-paste-dock-row-label" }, tr("侧栏集成")), react.createElement("div", { className: "dsh-paste-dock-row-hint" }, tr(SIDEBAR_ROW_TEXT))));
}
/**
* Additive entries in the General settings section (`settings.general.item`,
* replaceRisk "none": fresh ids sit beside the shipped rows). Returns false
* when the surface is unavailable — saving pastes never depends on it.
*/
function mountSettingsRow(ctx) {
	if (react === null) return false;
	const slots = ctx.get("slots");
	if (slots === void 0 || typeof slots.inject !== "function") return false;
	ctx.effect(() => {
		const style = document.createElement("style");
		style.textContent = ROW_CSS;
		document.head.appendChild(style);
		return () => style.remove();
	});
	ctx.effect(() => {
		let dispose;
		const register = () => {
			dispose?.();
			dispose = slots.inject("settings.general.item", () => slots.register({
				name: "settings.general.item",
				id: PACKAGE,
				order: 30,
				label: tr("大段粘贴阈值")
			}, SettingsMinCharsRow));
		};
		register();
		onLocaleChange(register);
		return () => dispose?.();
	});
	ctx.effect(() => {
		let dispose;
		const register = () => {
			dispose?.();
			dispose = slots.inject("settings.general.item", () => slots.register({
				name: "settings.general.item",
				id: `${PACKAGE}:max-bytes`,
				order: 31,
				label: tr("粘贴字节上限")
			}, SettingsMaxBytesRow));
		};
		register();
		onLocaleChange(register);
		return () => dispose?.();
	});
	ctx.effect(() => {
		let dispose;
		const register = () => {
			dispose?.();
			dispose = slots.inject("settings.general.item", () => slots.register({
				name: "settings.general.item",
				id: `${PACKAGE}:sidebar`,
				order: 32,
				label: tr("侧栏集成")
			}, SettingsSidebarRow));
		};
		register();
		onLocaleChange(register);
		return () => dispose?.();
	});
	return true;
}

//#endregion
//#region src/client/index.ts
/** The module-table id and console prefix (dsh.client platform: web). */
const name = PACKAGE;
/** Wait until the connection carrier and the sessions runtime are live. */
const inject = ["sessions", "connection"];
/** The paste listener, so the teardown effect can remove exactly it. */
let activePasteListener = null;
function apply(ctx) {
	const sessions = ctx.sessions;
	const connection = ctx.connection;
	shared.connection = connection ?? null;
	shared.sessions = sessions ?? null;
	shared.ctx = ctx;
	installLocale(ctx);
	ctx.inject(["betterSidebar"], (sidebarCtx) => {
		adoptBetterSidebar(sidebarCtx.get("betterSidebar") ?? null);
		return () => adoptBetterSidebar(null);
	});
	if (connection) fetchHostConfig(connection).then((remote) => applyRemoteConfig(remote, "host")).catch((error) => {
		console.warn(`[${PACKAGE}] host config unavailable — keeping the ${shared.minChars}-char fallback threshold:`, error);
	});
	if (!mountToastSurface(ctx)) console.warn(`[${PACKAGE}] toast surface unavailable — saves still work, just without the on-screen confirmation`);
	ctx.effect(() => () => {
		clearToastTimers();
	});
	if (!mountSettingsRow(ctx)) console.warn(`[${PACKAGE}] settings row unavailable — minChars stays adjustable via cordis.patch.yml only`);
	if (!mountSidebarHint(ctx)) console.warn(`[${PACKAGE}] sidebar hint unavailable — pastes still save; only the one-shot hint is skipped`);
	if (!mountPasteDock(ctx)) console.warn(`[${PACKAGE}] paste dock unavailable — pastes still save; the draft chip is the only surface`);
	ctx.effect(() => () => {
		shared.ctx = null;
		shared.betterSidebarService = null;
	});
	console.log(`[${PACKAGE}] client paste listener ready — waiting for the optional betterSidebar service`);
	const onPaste = (event) => {
		const target = event.target;
		if (!isComposerTarget(target)) return;
		if (shared.alwaysRaw) {
			console.log(`[${PACKAGE}] alwaysRaw is on — this paste is NOT intercepted`);
			return;
		}
		if (event.shiftKey === true) {
			console.log(`[${PACKAGE}] Shift held — this paste is NOT intercepted`);
			return;
		}
		const clipboard = event.clipboardData;
		if (!clipboard) return;
		const text = clipboard.getData("text/plain");
		if (!text || text.length < shared.minChars) return;
		if (text.length > shared.maxBytes) {
			event.preventDefault();
			event.stopImmediatePropagation();
			console.warn(`[${PACKAGE}] paste rejected: ${text.length} chars exceeds the ${shared.maxBytes}-byte ceiling — not echoing it back into the composer (issue #3)`);
			safeToast(tr("粘贴内容过大（{p1} 字符，上限 {p2} 字节），未写入输入框——内容仍在剪贴板，可调大字节上限或用 save_paste 保存", {
				p1: text.length,
				p2: shared.maxBytes
			}), "error");
			return;
		}
		if (!sessions || !connection) {
			console.warn(`[${PACKAGE}] sessions/connection services unavailable — large paste falls back to raw text (check dsh.client.inject in package.json, restart dsh, hard-refresh)`);
			return;
		}
		const sessionId = currentSessionId(target);
		if (sessionId === null) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		let saved = null;
		savePaste(connection, sessionId, text).then(async (result) => {
			saved = {
				path: result.path,
				chars: result.chars
			};
			const preview = previewOf(text);
			registerPaste(sessionId, result, preview);
			const estTokens = estimatePasteTokens(text);
			if (estTokens >= 1e5) safeToast(tr("这个文件约 {p1} tokens，读取进对话会占用较多上下文（当前阈值 {p2}）——只是存成附件，不放心可直接引用路径处理", {
				p1: estTokens.toLocaleString(),
				p2: PASTE_TOKEN_WARN.toLocaleString()
			}));
			if (await insertReferenceChip(ctx, sessionId, result.path, result.chars, preview)) {
				console.log(`[${PACKAGE}] saved paste (${result.chars} chars) -> ${result.path} as an atomic reference chip`);
				safeToast(tr("已保存为 {p1}（{p2} 字符）", {
					p1: result.path,
					p2: result.chars
				}));
				offerSidebarHint();
				return;
			}
			const ref = pasteReference(result.path, result.chars);
			insertTextAtCaret(target, ref);
			console.log(`[${PACKAGE}] saved paste (${result.chars} chars) -> ${result.path}`);
			safeToast(tr("已保存为 {p1}（{p2} 字符）", {
				p1: result.path,
				p2: result.chars
			}));
		}).catch((error) => {
			if (saved !== null) {
				console.error(`[${PACKAGE}] paste saved to ${saved.path}, but updating the composer failed:`, error);
				safeToast(tr("已保存为 {p1}（{p2} 字符），但界面更新失败——文件在，可从侧栏打开", {
					p1: saved.path,
					p2: saved.chars
				}), "error");
				return;
			}
			console.error(`[${PACKAGE}] paste save failed, falling back to raw text:`, error);
			if (text.length > 1048576) {
				console.warn(`[${PACKAGE}] failed paste is ${text.length} chars — not echoing it back (clipboard keeps it)`);
				safeToast(tr("大段粘贴保存失败，内容过大未回填输入框——内容仍在剪贴板，请调大字节上限或用 save_paste 保存后引用路径"), "error");
				return;
			}
			const inserted = insertTextAtCaret(target, text);
			safeToast(inserted ? tr("大段粘贴保存失败，已按原样粘贴回输入框") : tr("大段粘贴保存失败，也没能自动插回输入框——内容还在剪贴板，请手动 Ctrl+V 重试"), "error");
		});
	};
	document.addEventListener("paste", onPaste, true);
	activePasteListener = onPaste;
	ctx.effect(() => () => {
		if (activePasteListener !== null) {
			document.removeEventListener("paste", activePasteListener, true);
			activePasteListener = null;
		}
	});
	console.log(`[${PACKAGE}] client paste listener attached — threshold ${500} chars until the host's config arrives`);
}

//#endregion
exports.apply = apply;
exports.inject = inject;
exports.name = name;
return module.exports; } });