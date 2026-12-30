const crypto = require('crypto');
const zlib = require('zlib');

const MIN_DISTANCE = 40;
const MAX_DURATION_MS = 4000;
const REST_MS = 150;
const REST_PX = 2;
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 5;
const MIN_HOLD_MS = 30;
const MAX_HOLD_MS = 3000;
const MAX_KEY_HOLD_MS = 1000;
const MAX_KEY_GAP_MS = 1500;
const MIN_SAMPLE_MS = 5;
const KEEP_SAMPLES_MS = 10000;
const IDLE_MS = 60000;
const LINES_PER_PART = 2000;
const VALUES_PER_LINE = 5000;
const PART_CHARS = 4 * 1024 * 1024;

const LEFT = 1;
const RIGHT = 2;

// The main block of the keyboard has the same numbers in the Windows, macOS and X11 hook and in the Linux input devices.
const TYPED = new Set([...range(2, 13), ...range(16, 27), ...range(30, 41), ...range(43, 53), 55, 57, ...range(71, 83)]);
const SHIFT = new Set([42, 54, 58]);
const COMMAND = new Set([29, 56, 97, 100, 125, 126, 3613, 3640, 3675, 3676]);

/** All that is ever kept of a key: whether it writes something, never which key it is. */
function keyKind(code) {
    if (TYPED.has(code)) return 'typed';
    if (SHIFT.has(code)) return 'shift';
    return COMMAND.has(code) ? 'command' : 'other';
}

/**
 * Turns input into the rhythm of a hand while it comes in: moves that end in a click, how long buttons and keys stay down,
 * and the time between typed keys. Moves start at 0,0 and nothing keeps the time of day, so what was clicked or typed can't be read back.
 */
function createCollector() {
    const moves = [];
    const holds = { [LEFT]: [], [RIGHT]: [] };
    const keyHolds = [];
    const keyGaps = [];
    const buttons = new Map();
    const keys = new Map();
    let pending = null;
    let waiting = null;
    let released = null;
    let lastTyped = null;
    let lastAt = null;
    let activeMs = 0;

    const seen = (t) => {
        if (lastAt !== null && t > lastAt) activeMs += Math.min(IDLE_MS, t - lastAt);
        lastAt = t;
    };

    const commandHeld = () => [...keys.values()].some((key) => key.kind === 'command');

    return {
        move(t, x, y) {
            seen(t);
            if (!pending) return;
            pending.push([t, x, y]);
            if (pending.length > 512 && t - pending[0][0] > KEEP_SAMPLES_MS * 2) pending = pending.filter((sample) => t - sample[0] <= KEEP_SAMPLES_MS);
        },
        down(t, button, x, y) {
            seen(t);
            buttons.set(button, t);
            const doubled = released && t - released[0] < DOUBLE_CLICK_MS && Math.hypot(x - released[1], y - released[2]) < DOUBLE_CLICK_PX;
            waiting = button === LEFT && pending?.length && !doubled ? { samples: pending, press: [t, x, y] } : null;
            pending = null;
        },
        up(t, button, x, y) {
            seen(t);
            const hold = t - buttons.get(button);
            buttons.delete(button);
            if (holds[button] && hold >= MIN_HOLD_MS && hold <= MAX_HOLD_MS) holds[button].push(Math.round(hold));
            if (button !== LEFT) return;
            const found = waiting && hold >= MIN_HOLD_MS ? cutMove(waiting.samples, waiting.press, hold) : null;
            if (found) moves.push(found);
            waiting = null;
            released = [t, x, y];
            pending = [released];
        },
        keyDown(t, id, kind) {
            seen(t);
            if (keys.has(id)) return;
            const typed = kind === 'typed' && !commandHeld();
            const key = { kind, typed, at: t, up: null };
            keys.set(id, key);
            if (kind === 'shift') return;
            if (typed && lastTyped && t - lastTyped.at <= MAX_KEY_GAP_MS) {
                keyGaps.push([Math.round(t - lastTyped.at), lastTyped.up === null ? 1 : 0]);
            }
            lastTyped = typed ? key : null;
        },
        keyUp(t, id) {
            seen(t);
            const key = keys.get(id);
            if (!key) return;
            keys.delete(id);
            key.up = t;
            if (key.typed && t - key.at <= MAX_KEY_HOLD_MS) keyHolds.push(Math.round(t - key.at));
        },
        /** Input went missing, so nothing before this may be joined to what comes after. */
        gap() {
            pending = null;
            waiting = null;
            released = null;
            lastTyped = null;
            buttons.clear();
            keys.clear();
        },
        counts: () => ({ moves: moves.length, left: holds[LEFT].length, right: holds[RIGHT].length, keys: keyHolds.length, gaps: keyGaps.length }),
        result: () => ({
            activeMs: Math.round(activeMs),
            moves,
            left: shuffled(holds[LEFT]),
            right: shuffled(holds[RIGHT]),
            keyHolds: shuffled(keyHolds),
            keyGaps: shuffled(keyGaps)
        })
    };
}

function cutMove(raw, press, hold) {
    const samples = [];
    for (const sample of raw) {
        if (samples.length && sample[0] - samples[samples.length - 1][0] < 0.5) samples[samples.length - 1] = sample;
        else samples.push(sample);
    }
    const cut = samples.slice(onset(samples));
    if (cut.length < 3) return null;
    if (cut[1][0] - cut[0][0] > 24) cut[0] = [cut[1][0] - 16, cut[0][1], cut[0][2]];
    const [t0, x0, y0] = cut[0];
    const duration = press[0] - t0;
    if (Math.hypot(press[1] - x0, press[2] - y0) < MIN_DISTANCE || duration <= 0 || duration > MAX_DURATION_MS) return null;
    const s = [];
    let kept = -Infinity;
    cut.forEach(([t, x, y], i) => {
        if (i !== cut.length - 1 && t - kept < MIN_SAMPLE_MS) return;
        kept = t;
        s.push(Math.round(t - t0), Math.round(x - x0), Math.round(y - y0));
    });
    return { pt: Math.round(duration), hold: Math.round(hold), px: Math.round(press[1] - x0), py: Math.round(press[2] - y0), s };
}

function onset(samples) {
    let start = 0;
    for (let i = samples.length - 1; i > 0; i--) {
        if (samples[i][0] - samples[i - 1][0] >= REST_MS) {
            start = i - 1;
            break;
        }
    }
    for (let i = start; i < samples.length - 1; i++) {
        if (Math.hypot(samples[i + 1][1] - samples[start][1], samples[i + 1][2] - samples[start][2]) > REST_PX) return i;
    }
    return start;
}

/** How much of everything an uploaded recording holds. Lines of the Emulator are not counted. */
function countLines(text) {
    const counts = { moves: 0, left: 0, right: 0, keys: 0, gaps: 0 };
    for (const line of text.split('\n')) {
        if (!/^\{"type":"(move|clicks|typing)"/.test(line)) continue;
        const record = JSON.parse(line);
        if (record.type === 'move') counts.moves++;
        counts.left += record.left?.length || 0;
        counts.right += record.right?.length || 0;
        counts.keys += record.holds?.length || 0;
        counts.gaps += record.gaps?.length || 0;
    }
    return counts;
}

/** The recording as the lines the Loader reads, without the session line. */
function toLines(result) {
    const lines = result.moves.map((move) => JSON.stringify({ type: 'move', ...move }));
    for (const [left, right] of zipChunks(result.left, result.right)) lines.push(JSON.stringify({ type: 'clicks', left, right }));
    for (const [holds, gaps] of zipChunks(result.keyHolds, result.keyGaps)) lines.push(JSON.stringify({ type: 'typing', holds, gaps }));
    return lines;
}

function sessionLine({ session, day, profileId, activeMs, version, platform }) {
    return {
        type: 'session',
        source: 'launcher',
        app: 'launcher',
        appVersion: version,
        platform,
        session,
        day,
        device: 'mouse',
        mode: 'desktop',
        mouseProfile: profileId,
        activeMs
    };
}

/** Gzipped parts small enough for the API. The same lines always give the same bytes, so a part can be sent again. */
function toParts(lines) {
    const parts = [];
    let part = [];
    let size = 0;
    for (const line of lines) {
        if (part.length && (part.length >= LINES_PER_PART || size + line.length > PART_CHARS)) {
            parts.push(part);
            part = [];
            size = 0;
        }
        part.push(line);
        size += line.length + 1;
    }
    if (part.length) parts.push(part);
    return parts.map((entry) => zlib.gzipSync(`${entry.join('\n')}\n`));
}

function zipChunks(first, second) {
    const chunks = [];
    for (let i = 0; i < Math.max(first.length, second.length); i += VALUES_PER_LINE) {
        chunks.push([first.slice(i, i + VALUES_PER_LINE), second.slice(i, i + VALUES_PER_LINE)]);
    }
    return chunks;
}

function shuffled(values) {
    const out = [...values];
    for (let i = out.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

function range(from, to) {
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

module.exports = { LEFT, RIGHT, keyKind, createCollector, toLines, toParts, sessionLine, countLines };
