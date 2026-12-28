const path = require('path');
const crypto = require('crypto');
const { cleanEnv } = require('./runelite-launch');

const INFO_PATH = '/api/loader/recorder/info';
const SETTING_KEY = 'sessionRecorder';
const AGENT_COPY = 'recorder-agent.jar';
const STATUS_PREFIX = '@session-recorder ';
const INFO_TIMEOUT_MS = 10000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_JAR_BYTES = 512 * 1024 * 1024;
const MAX_TEXT = 300;
const UPDATE_EVERY_MS = 30 * 60 * 1000;
const OPEN_GRACE_MS = 6 * 60 * 1000;
const GAME_CONFIG_URL = 'https://oldschool.config.runescape.com/jav_config.ws';
const GAME_TIMEOUT_MS = 4000;
const PROTOCOL_PATH = 'net/rsprox/protocol/v';
const VERSION_PATTERN = /^[0-9]{1,6}(\.[0-9]{1,6}){1,3}$/;
const SHA_PATTERN = /^[a-f0-9]{64}$/;

const MESSAGES = {
    starting: 'Starting the Session Recorder...',
    download: 'The Session Recorder could not be downloaded. Try again in a minute.',
    damaged: 'The Session Recorder download was damaged. Try again in a minute.',
    java: 'Java 17 could not be set up on this PC. Try again in a minute.',
    start: 'The Session Recorder could not start. Try again in a minute.',
    stopped: 'The Session Recorder stopped. Turn it off and on to start it again.',
    notRunning: 'Turn the Session Recorder on first.',
    opening: 'RuneLite is starting through the Session Recorder.',
    paused: 'Recording is paused until the Session Recorder is updated for the new game version. RuneLite opens without it.',
    updating: 'Updating the Session Recorder...',
    updatingOpen: 'The Session Recorder is updating. Try again in a few seconds.'
};

module.exports = function setupSessionRecorder(deps) {
    const { ipcMain, log, fs, spawn, axios, auth, runelite, directory } = deps;
    const getWindow = deps.getWindow || (() => null);
    const updateEveryMs = deps.updateEveryMs || UPDATE_EVERY_MS;
    const env = deps.env || process.env;
    const platform = deps.platform || process.platform;

    let child = null;
    let status = null;
    let error = '';
    let starting = null;
    let version = null;
    let updating = null;
    let openedAt = 0;
    let supportedRevision = null;
    let gameRevision = null;

    const isOn = () => runelite.readSetting(SETTING_KEY) === true;

    const outdated = () => supportedRevision !== null && gameRevision !== null && gameRevision > supportedRevision;

    const push = () => {
        try {
            const win = getWindow();
            if (win && !win.isDestroyed()) win.webContents.send('session-recorder:status', view(true));
        } catch (e) {
            log.warn(`Could not show the Session Recorder status: ${e?.message || e}`);
        }
    };

    const view = (visible) => {
        if (!visible) return { visible: false };
        return {
            visible: true,
            on: isOn(),
            running: Boolean(child) && status?.state === 'ready' && !updating,
            updating: Boolean(updating),
            message: (updating && MESSAGES.updating) || error || (isOn() && outdated() && MESSAGES.paused) || status?.error || status?.message || (isOn() ? MESSAGES.starting : '')
        };
    };

    const fetchInfo = async () => {
        try {
            if (!auth?.email?.()) return null;
            const { data } = await auth.request({ method: 'get', path: INFO_PATH, timeout: INFO_TIMEOUT_MS });
            return parseInfo(data);
        } catch (e) {
            const code = e?.response?.status;
            if (code !== 401 && code !== 403 && code !== 404) log.warn(`Could not check the Session Recorder: ${e?.message || e}`);
            return null;
        }
    };

    const checkGame = async () => {
        if (supportedRevision === null || outdated()) return;
        try {
            const { data } = await axios.get(GAME_CONFIG_URL, {
                responseType: 'text',
                timeout: GAME_TIMEOUT_MS,
                signal: AbortSignal.timeout(GAME_TIMEOUT_MS)
            });
            gameRevision = parseGameRevision(data) ?? gameRevision;
        } catch (e) {
            log.warn(`Could not check the game version for the Session Recorder: ${e?.message || e}`);
        }
        if (!outdated()) return;
        log.warn(`The Session Recorder ${version} supports game version ${supportedRevision}, the game is on ${gameRevision}. Recording is paused.`);
        push();
    };

    const agentCopy = path.join(directory, AGENT_COPY);

    /**
     * The recorder keeps the agent path it was started with for as long as it runs, and installing or updating
     * Microbot renames the installed jar. So it gets a path of its own, filled again before every start.
     */
    const refreshAgent = async () => {
        let installed;
        try {
            installed = await runelite.installedAgentJar();
        } catch (e) {
            log.warn(`Could not find the installed Microbot agent, the Session Recorder keeps the one it has: ${e?.message || e}`);
            return;
        }
        try {
            if (!installed) {
                fs.rmSync(agentCopy, { force: true });
                return;
            }
            const data = fs.readFileSync(installed);
            if (fs.existsSync(agentCopy) && sha256(fs.readFileSync(agentCopy)) === sha256(data)) return;
            const temp = `${agentCopy}.${process.pid}.part`;
            fs.writeFileSync(temp, data, { mode: 0o600 });
            try {
                fs.renameSync(temp, agentCopy);
            } catch (e) {
                fs.rmSync(temp, { force: true });
                throw e;
            }
        } catch (e) {
            log.warn(`Could not hand the Microbot agent to the Session Recorder: ${e?.code || e?.message || e}`);
        }
    };

    const jarPath = (info) => path.join(directory, `session-recorder-${info.version}.jar`);

    const matches = (file, info) => {
        try {
            return fs.existsSync(file) && fs.statSync(file).size === info.size && sha256(fs.readFileSync(file)) === info.sha256;
        } catch (e) {
            return false;
        }
    };

    const download = async (info) => {
        const target = jarPath(info);
        if (matches(target, info)) return target;
        fs.mkdirSync(directory, { recursive: true });
        let response;
        try {
            response = await auth.request({
                method: 'get',
                path: info.url,
                responseType: 'arraybuffer',
                timeout: DOWNLOAD_TIMEOUT_MS,
                maxContentLength: info.size + 1
            });
        } catch (e) {
            log.warn(`Could not download the Session Recorder ${info.version}: ${e?.message || e}`);
            throw failure(MESSAGES.download);
        }
        const data = Buffer.from(response.data || []);
        if (data.length !== info.size || sha256(data) !== info.sha256) {
            log.warn(`The Session Recorder ${info.version} download did not match (size ${data.length}, expected ${info.size}).`);
            throw failure(MESSAGES.damaged);
        }
        const temp = `${target}.${process.pid}.part`;
        fs.writeFileSync(temp, data);
        fs.renameSync(temp, target);
        fs.readdirSync(directory)
            .filter((name) => /^session-recorder-.+\.jar$/.test(name) && name !== path.basename(target))
            .forEach((name) => {
                try {
                    fs.rmSync(path.join(directory, name), { force: true });
                } catch (_) {}
            });
        log.info(`Downloaded the Session Recorder ${info.version}.`);
        return target;
    };

    const onLine = (line) => {
        if (!line.startsWith(STATUS_PREFIX)) return;
        const next = parseStatus(line.slice(STATUS_PREFIX.length));
        if (!next) return;
        status = next;
        error = '';
        push();
    };

    const startNow = async (known) => {
        const info = known || await fetchInfo();
        if (!info) return;
        error = '';
        status = null;
        push();
        try {
            const jar = await download(info);
            let java;
            try {
                java = await runelite.javaForTools();
            } catch (e) {
                throw failure(MESSAGES.java);
            }
            await refreshAgent();
            if (!isOn() || child) return;
            const args = ['-jar', jar, '--agent', agentCopy];
            const proc = spawn(java, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: cleanEnv(env, platform) });
            child = proc;
            version = info.version;
            supportedRevision = readSupportedRevision(fs, jar);
            checkGame();
            let buffered = '';
            proc.stdout?.on('data', (chunk) => {
                buffered += chunk.toString();
                const lines = buffered.split(/\r?\n/);
                buffered = lines.pop();
                lines.forEach(onLine);
            });
            proc.stderr?.on('data', () => {});
            proc.stdin?.on('error', () => {});
            proc.on('error', (e) => {
                log.warn(`The Session Recorder could not start: ${e?.message || e}`);
            });
            proc.on('close', (code) => {
                if (child !== proc) return;
                child = null;
                const restart = updating;
                updating = null;
                if (status?.state !== 'stopped') {
                    log.warn(`The Session Recorder exited with code ${code}.`);
                    if (isOn()) error = MESSAGES.stopped;
                }
                push();
                if (restart && status?.state === 'stopped' && isOn()) start(restart);
            });
            if (supportedRevision === null) log.warn(`Could not tell which game version the Session Recorder ${info.version} supports.`);
            log.info(`Started the Session Recorder ${info.version}${fs.existsSync(agentCopy) ? ' with Microbot' : ''}.`);
        } catch (e) {
            error = e?.memberMessage || MESSAGES.start;
            if (!e?.memberMessage) log.warn(`The Session Recorder could not start: ${e?.message || e}`);
        }
        push();
    };

    const start = (known) => {
        if (child || starting) return starting;
        starting = startNow(known).finally(() => {
            starting = null;
        });
        return starting;
    };

    const stop = () => {
        error = '';
        if (child?.stdin?.writable) child.stdin.write('stop\n');
        push();
    };

    const idle = () => Boolean(child?.stdin?.writable) && !updating && status?.state === 'ready'
        && status.recording === 0 && Date.now() - openedAt > OPEN_GRACE_MS;

    const update = async () => {
        if (!idle()) return;
        const info = await fetchInfo();
        if (!info || info.version === version) return;
        await download(info);
        if (!idle() || !isOn()) return;
        updating = info;
        log.info(`Updating the Session Recorder from ${version} to ${info.version}.`);
        child.stdin.write('stop\n');
        push();
    };

    const timer = setInterval(() => {
        if (child) checkGame();
        update().catch((e) => log.warn(`Could not update the Session Recorder: ${e?.message || e}`));
    }, updateEveryMs);
    timer.unref?.();

    const state = async () => {
        const info = await fetchInfo();
        if (!info) return view(false);
        if (isOn() && !child && !error) start();
        else if (isOn() && child) checkGame();
        return view(true);
    };

    const setOn = async (on) => {
        if (!(await fetchInfo())) return view(false);
        runelite.writeSetting(SETTING_KEY, on === true);
        if (on === true) start();
        else stop();
        return view(true);
    };

    const cannotOpen = () => {
        if (updating) return { ok: false, error: MESSAGES.updatingOpen };
        if (!child || status?.state !== 'ready' || !child.stdin?.writable) return { ok: false, error: MESSAGES.notRunning };
        return null;
    };

    const send = () => {
        if (cannotOpen()) return cannotOpen();
        openedAt = Date.now();
        runelite.watchStart?.();
        child.stdin.write('open\n');
        return { ok: true, message: MESSAGES.opening };
    };

    const open = async () => {
        if (cannotOpen()) return cannotOpen();
        await checkGame();
        if (outdated() && !updating) return runelite.openRuneLite();
        const start = async () => {
            await refreshAgent();
            return send();
        };
        return runelite.startInTurn ? runelite.startInTurn(start) : start();
    };

    ipcMain.handle('session-recorder:state', () => state());
    ipcMain.handle('session-recorder:set-on', (_event, on) => setOn(on));
    ipcMain.handle('session-recorder:open', () => open());

    return { state, setOn, open };
};

function parseInfo(data) {
    if (!data || typeof data !== 'object') return null;
    const version = String(data.version ?? '');
    const sha = String(data.sha256 ?? '').toLowerCase();
    const size = Number(data.size);
    const url = String(data.url ?? '');
    if (!VERSION_PATTERN.test(version) || !SHA_PATTERN.test(sha)) return null;
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_JAR_BYTES) return null;
    if (!/^\/api\/loader\/[a-z/]+$/.test(url)) return null;
    return { version, sha256: sha, size, url };
}

function parseGameRevision(text) {
    const match = /^param=25=(\d{1,5})\s*$/m.exec(String(text ?? ''));
    return match ? Number(match[1]) : null;
}

function readSupportedRevision(fs, jar) {
    try {
        const data = fs.readFileSync(jar);
        let latest = null;
        let at = data.indexOf(PROTOCOL_PATH);
        while (at !== -1) {
            const from = at + PROTOCOL_PATH.length;
            const match = /^(\d{3,5})\//.exec(data.toString('latin1', from, from + 6));
            if (match) latest = Math.max(latest ?? 0, Number(match[1]));
            at = data.indexOf(PROTOCOL_PATH, from);
        }
        return latest;
    } catch (_) {
        return null;
    }
}

function parseStatus(text) {
    try {
        const value = JSON.parse(text);
        if (!value || typeof value !== 'object' || typeof value.state !== 'string') return null;
        return {
            state: value.state,
            message: short(value.message),
            error: short(value.error),
            recording: Number.isSafeInteger(value.recording) ? value.recording : 0,
            unrecorded: Number.isSafeInteger(value.unrecorded) ? value.unrecorded : 0
        };
    } catch (_) {
        return null;
    }
}

function short(text) {
    if (typeof text !== 'string') return '';
    const line = text.trim();
    return line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT - 1)}…` : line;
}

function sha256(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

function failure(memberMessage) {
    return Object.assign(new Error(memberMessage), { memberMessage });
}

module.exports.parseInfo = parseInfo;
module.exports.parseStatus = parseStatus;
module.exports.parseGameRevision = parseGameRevision;
module.exports.STATUS_PREFIX = STATUS_PREFIX;
