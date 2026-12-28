const POLL_MS = 1000;
const GRACE_MS = 5000;
const SETTLE_MS = 30000;
const GIVE_UP_MS = 10 * 60 * 1000;
const TAIL_CHARS = 400;
const MAX_READ_BYTES = 4 * 1024 * 1024;
const CLIENT_STARTED = /net\.runelite\.client\.RuneLite - RuneLite \S+ .*starting up/;
const CHOSEN = ['switched-off', 'safe-mode'];

const TITLE = 'RuneLite opened without Microbot++';
const MESSAGES = {
    again: 'RuneLite opened without Microbot++. Close RuneLite and press Open RuneLite again. If it keeps happening, press Remove from RuneLite and add Microbot++ again.',
    update: 'RuneLite opened without Microbot++. Close RuneLite, press Update here and open it again.',
    signedOut: 'RuneLite opened without Microbot++ because it needs your Microbot sign-in again. Close RuneLite, press Update here and open it again.',
    notMember: "RuneLite opened without Microbot++ because this account can't use it.",
    offline: 'RuneLite opened without Microbot++ because it could not be downloaded in time. Check your connection, then close RuneLite and open it again.',
    notReady: "Microbot++ isn't ready for the latest RuneLite update yet. RuneLite works without it until then.",
    failed: 'Microbot++ could not start inside RuneLite. Close RuneLite and open it again.'
};

const BY_CODE = {
    'signed-out': MESSAGES.signedOut,
    'not-member': MESSAGES.notMember,
    offline: MESSAGES.offline,
    'not-ready': MESSAGES.notReady
};

/**
 * Follows one RuneLite start. The agent writes status.json before RuneLite's own main runs, so a client.log that
 * says RuneLite is starting while status.json stayed old means the agent was not in that client.
 */
module.exports = function setupStartWatch(deps) {
    const { fs, log, statusFile, clientLog, readStatus, onProblem } = deps;
    const pollMs = deps.pollMs ?? POLL_MS;
    const graceMs = deps.graceMs ?? GRACE_MS;
    const settleMs = deps.settleMs ?? SETTLE_MS;
    const giveUpMs = deps.giveUpMs ?? GIVE_UP_MS;

    let current = null;

    const sizeOf = (file) => {
        try {
            return fs.statSync(file).size;
        } catch (_) {
            return 0;
        }
    };

    const freshStart = (since) => {
        try {
            const value = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
            const running = String(value?.detail || '').startsWith('live update');
            return value && !running && Date.parse(value.at) >= since ? value : null;
        } catch (_) {
            return null;
        }
    };

    const clientStarted = (watch) => {
        const size = sizeOf(clientLog);
        if (size < watch.position) {
            watch.position = 0;
            watch.tail = '';
        }
        if (size === watch.position) return false;
        const from = Math.max(watch.position, size - MAX_READ_BYTES);
        let handle = null;
        try {
            handle = fs.openSync(clientLog, 'r');
            const data = Buffer.alloc(size - from);
            const read = fs.readSync(handle, data, 0, data.length, from);
            const text = watch.tail + data.toString('utf8', 0, read);
            watch.position = from + read;
            watch.tail = text.slice(-TAIL_CHARS);
            return CLIENT_STARTED.test(text);
        } catch (_) {
            return false;
        } finally {
            if (handle !== null) fs.closeSync(handle);
        }
    };

    const stop = (watch) => {
        clearInterval(watch.timer);
        if (current === watch) current = null;
    };

    const withoutAgent = async () => {
        const status = await readStatus();
        if (!status?.installed || status.enabled === false) return;
        const text = status.signedIn === false ? MESSAGES.signedOut : status.willLoad === false ? MESSAGES.update : MESSAGES.again;
        log.warn('RuneLite started without the Microbot agent.');
        onProblem({ title: TITLE, text, silent: false });
    };

    const look = async (watch) => {
        const now = Date.now();
        if (now - watch.since > giveUpMs) return stop(watch);
        const start = freshStart(watch.since);
        if (start) {
            if (start.code === 'loaded') {
                watch.loadedAt ??= now;
                if (now - watch.loadedAt >= settleMs) stop(watch);
                return undefined;
            }
            stop(watch);
            if (CHOSEN.includes(start.code)) return undefined;
            log.warn(`RuneLite started, but Microbot did not load: ${start.code || 'no code'} (${start.detail || 'no detail'}).`);
            onProblem({ title: TITLE, text: BY_CODE[start.code] || MESSAGES.failed, silent: true });
            return undefined;
        }
        if (!watch.clientAt && clientStarted(watch)) watch.clientAt = now;
        if (watch.clientAt && now - watch.clientAt >= graceMs) {
            stop(watch);
            await withoutAgent();
        }
        return undefined;
    };

    const begin = () => {
        if (current) stop(current);
        const watch = { since: Date.now(), position: sizeOf(clientLog), tail: '', clientAt: 0, loadedAt: null, timer: null };
        current = watch;
        watch.timer = setInterval(() => {
            look(watch).catch((error) => log.warn(`Could not check whether Microbot loaded: ${error?.message || error}`));
        }, pollMs);
        watch.timer.unref?.();
        return () => stop(watch);
    };

    return { begin };
};

module.exports.MESSAGES = MESSAGES;
module.exports.TITLE = TITLE;
