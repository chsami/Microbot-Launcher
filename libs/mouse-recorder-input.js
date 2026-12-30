const path = require('path');
const { cleanEnv } = require('./runelite-launch');
const { LEFT, RIGHT, keyKind } = require('./mouse-recorder-data');

const HELPER = path.join(__dirname, 'mouse-recorder-linux.py');
const PYTHON = '/usr/bin/python3';
const LAG_MS = 40;
const PKEXEC_DISMISSED = 126;
const PKEXEC_REFUSED = 127;

const MESSAGES = {
    permission: 'Allow Microbot Launcher under System Settings > Privacy & Security > Accessibility, then press Record again.',
    refused: 'Your computer asks for your password because recording outside the launcher needs it. Press Record to try again.',
    failed: 'Your mouse and keyboard could not be read on this computer.'
};

/** Starts reading the mouse and keyboard of the whole desktop into a collector. Resolves to a function that stops it. */
module.exports = function createInputSource(deps) {
    const { log, fs, spawn } = deps;
    const platform = deps.platform || process.platform;
    const env = deps.env || process.env;
    const loadHook = deps.loadHook || (() => require('uiohook-napi').uIOhook);
    const now = deps.now || (() => performance.now());
    const scale = deps.scale || (() => 1);
    const trusted = deps.trusted || (() => true);

    const startHook = (collector, { keys }) => {
        if (platform === 'darwin' && !trusted()) throw failure(MESSAGES.permission);
        const factor = platform === 'darwin' ? 1 : scale() || 1;
        // The hook's own clock is too coarse to use, but it shows when the launcher was too busy to take the input in on time.
        let earliest = Infinity;
        const at = (event) => {
            const t = now();
            if (platform === 'darwin' || !Number.isFinite(event.time)) return t;
            const delay = t - event.time;
            if (delay < earliest || delay > earliest + 60000) earliest = delay;
            if (delay - earliest > LAG_MS) collector.gap();
            return t;
        };
        const place = (event) => [event.x / factor, event.y / factor];
        const listeners = {
            mousemove: (event) => collector.move(at(event), ...place(event)),
            mousedown: (event) => collector.down(at(event), button(event.button), ...place(event)),
            mouseup: (event) => collector.up(at(event), button(event.button), ...place(event))
        };
        if (keys) {
            listeners.keydown = (event) => collector.keyDown(at(event), event.keycode, keyKind(event.keycode));
            listeners.keyup = (event) => collector.keyUp(at(event), event.keycode);
        }
        let hook;
        const remove = () => Object.entries(listeners).forEach(([name, listener]) => hook?.removeListener(name, listener));
        try {
            hook = loadHook();
            Object.entries(listeners).forEach(([name, listener]) => hook.on(name, listener));
            hook.start();
        } catch (e) {
            remove();
            log.warn(`Could not start the input hook: ${e?.message || e}`);
            throw failure(MESSAGES.failed);
        }
        return () => {
            remove();
            hook.stop();
        };
    };

    const startHelper = (collector, { keys, onEnd }) =>
        new Promise((resolve, reject) => {
            const args = [PYTHON, '-I', '-c', fs.readFileSync(HELPER, 'utf8'), ...(keys ? ['keys'] : [])];
            const child = spawn('pkexec', args, { stdio: ['pipe', 'pipe', 'pipe'], env: cleanEnv(env, platform) });
            let ready = false;
            let stopped = false;
            let buffered = '';
            let errors = '';
            const stop = () => {
                stopped = true;
                child.stdin.end();
            };
            const ended = (code) => {
                if (stopped) return;
                stopped = true;
                if (errors) log.warn(`The input reader ended with code ${code}: ${errors.trim().slice(-500)}`);
                if (ready) return onEnd(MESSAGES.failed);
                const refused = code === PKEXEC_DISMISSED || code === PKEXEC_REFUSED;
                reject(failure(refused ? MESSAGES.refused : MESSAGES.failed));
            };
            const take = (row) => {
                if (row[0] === 'ready') {
                    ready = true;
                    resolve(stop);
                } else if (stopped) return;
                else if (row[0] === 'move') collector.move(row[1], row[2], row[3]);
                else if (row[0] === 'down') collector.down(row[1], row[2], row[3], row[4]);
                else if (row[0] === 'up') collector.up(row[1], row[2], row[3], row[4]);
                else if (row[0] === 'keydown') collector.keyDown(row[1], row[2], row[3]);
                else if (row[0] === 'keyup') collector.keyUp(row[1], row[2]);
                else if (row[0] === 'gap') collector.gap();
            };
            child.stdout.on('data', (chunk) => {
                const lines = (buffered + chunk).split('\n');
                buffered = lines.pop();
                lines.forEach((line) => take(JSON.parse(line)));
            });
            child.stderr.on('data', (chunk) => {
                errors = (errors + chunk).slice(-2000);
            });
            child.stdin.on('error', () => {});
            child.on('error', (e) => {
                errors = e.message;
                ended(null);
            });
            child.on('close', ended);
        });

    const usesHelper = platform === 'linux' && (env.XDG_SESSION_TYPE === 'wayland' || Boolean(env.WAYLAND_DISPLAY));

    return {
        needsPassword: usesHelper,
        start: async (collector, options) => (usesHelper ? startHelper(collector, options) : startHook(collector, options))
    };
};

function button(number) {
    if (number === 1) return LEFT;
    return number === 2 ? RIGHT : 3;
}

function failure(memberMessage) {
    return Object.assign(new Error(memberMessage), { memberMessage });
}

module.exports.MESSAGES = MESSAGES;
