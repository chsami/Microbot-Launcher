const { spawn, spawnSync } = require('child_process');
const { existsSync, rmSync, promises: fs } = require('fs');
const os = require('os');
const path = require('path');

const SIGN_UP_URL = 'https://account.runescape.com/en-GB/game/begin-your-adventure';
const LOCAL_SIGN_IN_URL = 'http://localhost/sign-in';
const PROFILE_PREFIX = 'microbot-sign-up-';
const SNAP_CHROMIUM = '/snap/bin/chromium';
const TIME_LIMIT_MS = 60 * 60 * 1000;
const FAILED_START_MS = 3000;
const CLOSE_MS = 5000;
const SAVE_TIMEOUT_MS = 30000;
const SAVE_LIMIT_MS = 60000;
const POWERSHELL_MS = 10000;

const ADD_LATER = 'If you already made the account, add it with the normal Jagex login.';
const MESSAGES = {
    noBrowser: 'No supported browser found. Install Google Chrome and try again.',
    closed: `The sign-up window was closed before the account was added. ${ADD_LATER}`,
    timedOut: `The sign-up took longer than an hour, so the Launcher stopped waiting. ${ADD_LATER}`,
    noCharacter: 'Jagex has no character on this account yet. Finish the sign-up at Jagex, then add the account with the normal Jagex login.'
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const snapProfiles = () => path.join(os.homedir(), 'snap', 'chromium', 'common');

function profileRoot(name) {
    const snap = process.platform === 'linux' && /chromium/i.test(name) && existsSync(SNAP_CHROMIUM);
    return snap ? snapProfiles() : os.tmpdir();
}

function isRunning(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

async function removeProfile(profile, log) {
    try {
        await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
        log.warn(`Could not remove the sign-up browser's profile: ${error.message}`);
    }
}

async function removeOldProfiles(log, roots = [os.tmpdir(), snapProfiles()]) {
    for (const root of roots) {
        const names = await fs.readdir(root).catch(() => []);
        for (const name of names) {
            const pid = name.startsWith(PROFILE_PREFIX) && Number(name.slice(PROFILE_PREFIX.length).split('-')[0]);
            if (pid && !isRunning(pid)) await removeProfile(path.join(root, name), log);
        }
    }
}

function browserArgs(profile, proxyUrl) {
    return [
        `--user-data-dir=${profile}`,
        `--proxy-server=${proxyUrl}`,
        '--proxy-bypass-list=<-loopback>',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--edge-skip-compat-layer-relaunch',
        '--no-first-run',
        '--no-default-browser-check'
    ];
}

function signal(browser, name) {
    if (!browser?.pid) return;
    try {
        if (process.platform === 'win32') browser.kill(name);
        else process.kill(-browser.pid, name);
    } catch {
        return;
    }
}

const USING_PROFILE =
    '$found = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:MICROBOT_SIGN_UP) })';
const STOP_FOUND = `${USING_PROFILE}; $found | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
const COUNT_FOUND = `${USING_PROFILE}; exit $found.Count`;

function powershell(start, script, profile) {
    const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return start(executable, ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, MICROBOT_SIGN_UP: profile },
        stdio: 'ignore',
        windowsHide: true,
        timeout: POWERSHELL_MS
    });
}

function onProfile(script, profile) {
    return new Promise((resolve) => {
        const running = powershell(spawn, script, profile);
        running.once('exit', resolve);
        running.once('error', () => resolve(null));
    });
}

function createSignUp(deps) {
    const { log, getBrowsers, launchFailedMessage, browserEnv, newState, signInUrl, tokenListener, startProxy, saveAccounts, cancelledError, signUpUrl = SIGN_UP_URL } = deps;
    let openSignIn = null;

    function open(executable, args) {
        return spawn(executable, args, { env: browserEnv(), stdio: 'ignore', detached: process.platform !== 'win32' });
    }

    function opened(browser) {
        return new Promise((resolve) => {
            let answered = false;
            const answer = (value) => {
                answered = true;
                clearTimeout(timer);
                resolve(value);
            };
            const timer = setTimeout(() => answer('open'), FAILED_START_MS);
            timer.unref();
            const failed = (reason) => {
                if (answered) return;
                log.warn(`The sign-up browser did not stay open: ${reason}`);
                answer('failed');
            };
            browser.once('error', (error) => failed(error.message));
            browser.once('exit', (code) => (process.platform === 'win32' && code === 0 ? answer('handed over') : failed(`exit code ${code}`)));
        });
    }

    async function closeBrowser({ browser, profile }) {
        if (process.platform === 'win32' && profile) {
            await onProfile(STOP_FOUND, profile);
            return;
        }
        const running = browser?.pid && browser.exitCode === null && browser.signalCode === null;
        const gone = running ? new Promise((resolve) => browser.once('exit', resolve)) : null;
        signal(browser, 'SIGTERM');
        if (gone) await Promise.race([gone, wait(CLOSE_MS)]);
        signal(browser, 'SIGKILL');
    }

    function start(proxyUri, accountFields) {
        let finish;
        let finished = false;
        let saving = false;
        const ended = new Promise((resolve, reject) => {
            finish = (error, value) => {
                finished = true;
                error ? reject(error) : resolve(value);
            };
        });
        ended.catch(() => {});
        const giveUp = (error) => saving || finish(error);

        const run = async () => {
            const timer = setTimeout(() => giveUp(new Error(MESSAGES.timedOut)), TIME_LIMIT_MS);
            const state = newState();
            const current = {};
            let proxy;
            let signInAsked = false;
            const onQuit = () => {
                if (!current.profile) return;
                try {
                    if (process.platform === 'win32') powershell(spawnSync, STOP_FOUND, current.profile);
                    signal(current.browser, 'SIGKILL');
                    rmSync(current.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
                } catch (error) {
                    log.warn(`Could not remove the sign-up browser's profile: ${error.message}`);
                }
            };
            process.once('exit', onQuit);
            try {
                const save = async (idToken) => {
                    saving = true;
                    const { added, updated } = await saveAccounts(idToken, { ...proxy.httpOptions, timeout: SAVE_TIMEOUT_MS, signal: AbortSignal.timeout(SAVE_LIMIT_MS) }, accountFields);
                    if (!added && !updated) throw new Error(MESSAGES.noCharacter);
                };
                const takeToken = tokenListener(state, save, finish);
                proxy = await startProxy(proxyUri, (req, res) => {
                    if (req.method !== 'GET' || req.url !== '/sign-in') return takeToken(req, res);
                    if (!signInAsked) return res.writeHead(404).end();
                    signInAsked = false;
                    res.writeHead(302, { Location: signInUrl(state) }).end();
                });
                const browsers = await getBrowsers();
                if (browsers.length === 0) throw new Error(MESSAGES.noBrowser);
                let used;
                for (const { browser: name, executable } of browsers) {
                    if (finished) break;
                    if (current.profile) await removeProfile(current.profile, log);
                    const root = profileRoot(name);
                    await fs.mkdir(root, { recursive: true });
                    current.profile = await fs.mkdtemp(path.join(root, `${PROFILE_PREFIX}${process.pid}-`));
                    if (finished) break;
                    log.info(`Opening the Jagex sign-up in ${name}.`);
                    current.browser = open(executable, [...browserArgs(current.profile, proxy.url), signUpUrl]);
                    const answer = await Promise.race([opened(current.browser), ended.then(() => 'open', () => 'open')]);
                    current.handedOver = answer === 'handed over';
                    if (answer !== 'failed') {
                        used = executable;
                        break;
                    }
                }
                if (!finished && !used) throw new Error(launchFailedMessage(browsers));
                if (!finished) {
                    if (!current.handedOver) {
                        const closed = async (code) => {
                            if (process.platform === 'win32' && code === 0) {
                                await wait(1000);
                                if (!finished && (await onProfile(COUNT_FOUND, current.profile))) return;
                            }
                            giveUp(new Error(MESSAGES.closed));
                        };
                        current.browser.once('exit', closed);
                        if (current.browser.exitCode !== null) void closed(current.browser.exitCode);
                    }
                    openSignIn = () => {
                        signInAsked = true;
                        open(used, [...browserArgs(current.profile, proxy.url), LOCAL_SIGN_IN_URL]).on('error', (error) =>
                            log.warn(`Could not open the Jagex sign-in: ${error.message}`)
                        );
                    };
                }
                return await ended;
            } finally {
                openSignIn = null;
                clearTimeout(timer);
                await closeBrowser(current);
                if (current.profile) await removeProfile(current.profile, log);
                await proxy?.close();
                process.removeListener('exit', onQuit);
            }
        };
        return { result: run(), cancel: () => giveUp(cancelledError()) };
    }

    function signIn() {
        openSignIn?.();
        return Boolean(openSignIn);
    }

    return { start, signIn };
}

module.exports = { createSignUp, removeOldProfiles, onProfile, STOP_FOUND, COUNT_FOUND, browserArgs, SIGN_UP_URL, MESSAGES };
