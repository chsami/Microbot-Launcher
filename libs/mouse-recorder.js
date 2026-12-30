const crypto = require('crypto');
const path = require('path');
const createStyleCounts = require('./mouse-recorder-counts');
const createInputSource = require('./mouse-recorder-input');
const { addCounts } = require('../mouse-style-progress');
const { createCollector, toLines, toParts, sessionLine } = require('./mouse-recorder-data');

const PROFILES_PATH = '/api/mousedata/me/profiles';
const RECORDINGS_PATH = '/api/mousedata/me/recordings';
const SESSIONS_PATH = '/api/mousedata/sessions';
const CONSENT_VERSION = 'recorder-1';
const UNSAVED_FILE = 'unsaved.json';
const COUNTS_FILE = 'counts.json';
const TIMEOUT_MS = 15000;
const PART_TIMEOUT_MS = 2 * 60 * 1000;
const TICK_MS = 1000;
const MAX_RECORDING_MS = 3 * 60 * 60 * 1000;
const MIN_MOVES = 1;
const MAX_NAME = 24;
const ID_PATTERN = /^[0-9a-f]{8}$/;

const MESSAGES = {
    signedOut: 'Sign in to your Microbot account first.',
    noAccess: 'Your account has no access to Microbot++ yet.',
    list: 'Your styles could not be loaded. Try again in a minute.',
    empty: 'Nothing usable was recorded. Move to something and click it, like you do in the game.',
    name: `Give the style a name of up to ${MAX_NAME} characters.`,
    upload: 'The recording could not be uploaded. It is kept on this PC, so you can press Save again.',
    longest: 'Stopped after 3 hours, the longest a recording can be.',
    asleep: 'Stopped because the PC went to sleep.',
    change: 'That did not work. Try again in a minute.'
};

module.exports = function setupMouseRecorder(deps) {
    const { ipcMain, log, fs, auth, directory } = deps;
    const getWindow = deps.getWindow || (() => null);
    const source = deps.source || createInputSource(deps);
    const now = deps.now || Date.now;
    const overlay = deps.overlay || null;
    const file = path.join(directory, UNSAVED_FILE);
    const styleCounts = createStyleCounts({ fs, log, auth, file: path.join(directory, COUNTS_FILE), profilesPath: PROFILES_PATH, sessionsPath: '/api/mousedata/me/sessions' });

    let phase = 'idle';
    let error = '';
    let styles = null;
    let collector = null;
    let stopInput = null;
    let startedAt = 0;
    let timer = null;
    let unsaved = null;
    let progress = 0;
    let keysOn = true;
    let into = null;

    const view = () => {
        const counts = phase === 'recording' ? collector.counts() : unsaved?.counts || null;
        const target = phase === 'recording' ? into : unsaved?.into || null;
        return {
            phase,
            error,
            styles: styles || [],
            account: auth.email() || null,
            needsPassword: source.needsPassword === true,
            seconds: phase === 'recording' ? Math.round((now() - startedAt) / 1000) : unsaved?.seconds || 0,
            counts,
            total: addCounts((styles || []).find(({ id }) => id === target)?.counts, counts),
            into: target,
            keys: phase === 'recording' ? keysOn : unsaved?.keys !== false,
            progress,
            overlayHidden: phase === 'recording' && overlay?.isHidden() === true
        };
    };

    const push = () => {
        overlay?.update(view());
        const win = getWindow();
        if (win && !win.isDestroyed()) win.webContents.send('mouse-recorder:status', view());
    };

    const refreshStyles = async () => {
        if (!auth.email()) {
            styles = null;
            error = MESSAGES.signedOut;
            return;
        }
        try {
            const { data } = await auth.request({ method: 'get', path: PROFILES_PATH, timeout: TIMEOUT_MS });
            const counted = new Map((styles || []).map(({ id, counts }) => [id, counts]));
            styles = parseStyles(data).map((style) => ({ ...style, counts: counted.get(style.id) || null }));
            styleCounts.fill(styles).then((changed) => changed && push());
            if ([MESSAGES.signedOut, MESSAGES.list].includes(error)) error = '';
        } catch (e) {
            error = e?.response?.status === 401 ? MESSAGES.signedOut : MESSAGES.list;
            log.warn(`Could not load the mouse styles: ${e?.message || e}`);
        }
    };

    const state = async () => {
        if (phase !== 'recording' && phase !== 'saving') await refreshStyles();
        return view();
    };

    const start = async ({ keys, id } = {}) => {
        if (phase !== 'idle') return view();
        if (!auth.email()) {
            error = MESSAGES.signedOut;
            return view();
        }
        phase = 'starting';
        error = '';
        push();
        const fresh = createCollector();
        try {
            stopInput = await source.start(fresh, { keys: keys !== false, onEnd: (message) => finish(message) });
        } catch (e) {
            phase = 'idle';
            error = e?.memberMessage || MESSAGES.change;
            return view();
        }
        collector = fresh;
        keysOn = keys !== false;
        into = (styles || []).find((style) => style.id === id && style.recorded)?.id || null;
        startedAt = now();
        phase = 'recording';
        timer = setInterval(() => {
            if (now() - startedAt >= MAX_RECORDING_MS) finish(MESSAGES.longest);
            else push();
        }, TICK_MS);
        timer.unref?.();
        log.info(`Started recording a mouse style${keys !== false ? ' with key timing' : ''}.`);
        push();
        return view();
    };

    const finish = (message = '') => {
        if (phase !== 'recording') return view();
        clearInterval(timer);
        try {
            stopInput?.();
        } catch (e) {
            log.warn(`Could not stop reading the input: ${e?.message || e}`);
        }
        stopInput = null;
        const seconds = Math.max(1, Math.round((now() - startedAt) / 1000));
        const result = collector.result();
        const counts = collector.counts();
        collector = null;
        error = message;
        if (counts.moves < MIN_MOVES) {
            phase = 'idle';
            error = message || MESSAGES.empty;
        } else {
            unsaved = { day: new Date(startedAt).toISOString().slice(0, 10), seconds, counts, keys: keysOn, into, result, upload: null };
            phase = 'review';
            keep();
        }
        log.info(`Stopped recording a mouse style after ${seconds} s: ${counts.moves} moves, ${counts.keys} keys.`);
        push();
        return view();
    };

    /** Stopping from the overlay leaves the member in another program, so the launcher comes up to name the recording. */
    const finishFromOverlay = () => {
        finish();
        deps.showLauncher?.();
        const win = getWindow();
        if (win && !win.isDestroyed()) win.webContents.send('mouse-recorder:open');
    };

    const showOverlay = () => {
        overlay?.show();
        return view();
    };

    overlay?.listen({ onStop: finishFromOverlay, onHide: push });

    const keep = () => {
        try {
            fs.mkdirSync(directory, { recursive: true });
            fs.writeFileSync(file, JSON.stringify(unsaved), { mode: 0o600 });
        } catch (e) {
            log.warn(`Could not keep the recording on this PC: ${e?.message || e}`);
        }
    };

    const drop = () => {
        unsaved = null;
        phase = 'idle';
        progress = 0;
        fs.rmSync(file, { force: true });
    };

    const discard = () => {
        if (phase !== 'review') return view();
        drop();
        error = '';
        return view();
    };

    const save = async ({ id, name } = {}) => {
        if (phase !== 'review') return view();
        const known = (styles || []).find((style) => style.id === id && style.recorded);
        const label = known ? known.name : cleanName(name);
        if (!label) {
            error = MESSAGES.name;
            return view();
        }
        phase = 'saving';
        error = '';
        progress = 0;
        push();
        try {
            await upload(known ? known.id : null, label);
            drop();
            await refreshStyles();
        } catch (e) {
            phase = 'review';
            error = describe(e, MESSAGES.upload);
            log.warn(`Could not upload the mouse recording: ${e?.message || e}`);
            keep();
        }
        push();
        return view();
    };

    /** Goes on where a failed upload stopped, unless the member picked another style or account since. */
    const upload = async (knownId, name) => {
        const account = auth.email();
        const target = JSON.stringify([account, knownId, name]);
        const { day, seconds, result } = unsaved;
        if (unsaved.upload?.target !== target || Date.parse(unsaved.upload.expiresAt) <= now()) {
            const profileId = knownId || crypto.randomBytes(4).toString('hex');
            const line = sessionLine({
                session: crypto.randomBytes(8).toString('hex'),
                day,
                profileId,
                activeMs: result.activeMs,
                version: deps.version,
                platform: deps.platform || process.platform
            });
            const { data } = await auth.request({
                method: 'post',
                path: RECORDINGS_PATH,
                data: { consentVersion: CONSENT_VERSION, session: line, profile: { id: profileId, name }, seconds },
                timeout: TIMEOUT_MS
            });
            unsaved.upload = { target, line, id: data.id, token: data.uploadToken, expiresAt: data.expiresAt, sent: 0 };
        }
        const current = unsaved.upload;
        const parts = toParts([JSON.stringify(current.line), ...toLines(result)]);
        for (let seq = current.sent; seq < parts.length; seq++) {
            await auth.request({
                method: 'post',
                path: `${SESSIONS_PATH}/${encodeURIComponent(current.id)}/parts`,
                data: { uploadToken: current.token, seq, final: seq === parts.length - 1, data: parts[seq].toString('base64') },
                timeout: PART_TIMEOUT_MS
            }).catch((e) => {
                if ([401, 404, 409].includes(e?.response?.status)) unsaved.upload = null;
                throw e;
            });
            current.sent = seq + 1;
            progress = current.sent / parts.length;
            push();
        }
        log.info(`Uploaded a mouse recording in ${parts.length} part(s).`);
    };

    const change = async (config) => {
        if (!ID_PATTERN.test(String(config.id))) return view();
        error = '';
        try {
            await auth.request({ method: config.method, path: `${PROFILES_PATH}/${config.id}`, data: config.data, timeout: TIMEOUT_MS });
        } catch (e) {
            error = describe(e, MESSAGES.change);
        }
        const failed = error;
        await refreshStyles();
        if (failed) error = failed;
        return view();
    };

    const rename = ({ id, name } = {}) => {
        const label = cleanName(name);
        if (!label) {
            error = MESSAGES.name;
            return view();
        }
        return change({ method: 'patch', id, data: { name: label } });
    };

    const remove = ({ id } = {}) => change({ method: 'delete', id });

    try {
        if (fs.existsSync(file)) {
            const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (Array.isArray(kept?.result?.moves) && kept.counts) {
                unsaved = kept;
                phase = 'review';
            }
        }
    } catch (e) {
        log.warn(`Could not read the kept recording: ${e?.message || e}`);
    }

    deps.powerMonitor?.on?.('suspend', () => finish(MESSAGES.asleep));

    ipcMain.handle('mouse-recorder:state', () => state());
    ipcMain.handle('mouse-recorder:start', (_event, options) => start(options));
    ipcMain.handle('mouse-recorder:stop', () => finish());
    ipcMain.handle('mouse-recorder:show-overlay', () => showOverlay());
    ipcMain.handle('mouse-recorder:save', (_event, choice) => save(choice));
    ipcMain.handle('mouse-recorder:discard', () => discard());
    ipcMain.handle('mouse-recorder:rename', (_event, choice) => rename(choice));
    ipcMain.handle('mouse-recorder:remove', (_event, choice) => remove(choice));

    return { state, start, stop: finish, save, discard, rename, remove };
};

function parseStyles(data) {
    const items = data?.value?.items ?? data?.items;
    if (!Array.isArray(items)) return [];
    return items
        .filter((item) => ID_PATTERN.test(String(item?.id)))
        .map((item) => ({
            id: item.id,
            name: typeof item.name === 'string' && item.name ? item.name.slice(0, MAX_NAME) : `Style ${item.id.slice(0, 4)}`,
            minutes: Math.round((Number(item.durationSeconds) || 0) / 60),
            recordings: Number(item.sessions) || 0,
            recorded: item.recorded === true
        }));
}

function cleanName(value) {
    const name = String(value ?? '').replace(/\s+/g, ' ').trim();
    return name.length <= MAX_NAME ? name : '';
}

function describe(e, fallback) {
    const status = e?.response?.status;
    if (status === 401) return MESSAGES.signedOut;
    if (status === 403) return MESSAGES.noAccess;
    const text = e?.response?.data?.message;
    return typeof text === 'string' && /^[A-Z].*\.$/.test(text) && text.length < 200 ? text : fallback;
}

module.exports.MESSAGES = MESSAGES;
module.exports.parseStyles = parseStyles;
