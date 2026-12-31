const { spawn } = require('child_process');
const { rmSync, promises: fs } = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const SIGN_UP_URL = 'https://account.runescape.com/en-GB/game/begin-your-adventure';
const TIME_LIMIT_MS = 60 * 60 * 1000;
const FAILED_START_MS = 3000;

const ADD_LATER = 'If you already made the account, add it with the normal Jagex login.';
const MESSAGES = {
    noBrowser: 'No supported browser found. Install Google Chrome and try again.',
    closed: `The sign-up window was closed before the account was added. ${ADD_LATER}`,
    timedOut: `The sign-up took longer than an hour, so the Launcher stopped waiting. ${ADD_LATER}`,
    noCharacter: 'Jagex has no character on this account yet. Finish the sign-up at Jagex, then add the account with the normal Jagex login.'
};

function browserArgs(profile, proxyUrl, port) {
    return [
        `--user-data-dir=${profile}`,
        `--proxy-server=${proxyUrl}`,
        `--host-resolver-rules=MAP localhost:80 127.0.0.1:${port}`,
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--edge-skip-compat-layer-relaunch',
        '--no-first-run',
        '--no-default-browser-check'
    ];
}

function listen(handler) {
    return new Promise((resolve, reject) => {
        const server = http.createServer(handler);
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

function createSignUp(deps) {
    const { log, getBrowsers, launchFailedMessage, browserEnv, newState, signInUrl, tokenListener, saveAccounts, cancelledError, signUpUrl = SIGN_UP_URL } = deps;
    let openSignIn = null;

    function open(executable, args) {
        return spawn(executable, args, { env: browserEnv(), stdio: 'ignore' });
    }

    function opened(browser) {
        return new Promise((resolve) => {
            let up = false;
            const timer = setTimeout(() => resolve((up = true)), FAILED_START_MS);
            timer.unref();
            const failed = (reason) => {
                if (up) return;
                clearTimeout(timer);
                resolve(false);
                log.warn(`The sign-up browser did not stay open: ${reason}`);
            };
            browser.once('error', (error) => failed(error.message));
            browser.once('exit', (code) => failed(`exit code ${code}`));
        });
    }

    async function removeProfile(profile) {
        try {
            await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
        } catch (error) {
            log.warn(`Could not remove the sign-up browser's profile: ${error.message}`);
        }
    }

    function start(loginProxy, accountFields) {
        let finish;
        let finished = false;
        const ended = new Promise((resolve, reject) => {
            finish = (error, value) => {
                finished = true;
                error ? reject(error) : resolve(value);
            };
        });
        ended.catch(() => {});

        const run = async () => {
            const timer = setTimeout(() => finish(new Error(MESSAGES.timedOut)), TIME_LIMIT_MS);
            const state = newState();
            let server;
            let profile;
            let browser;
            const onQuit = () => {
                browser?.kill();
                if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
            };
            process.once('exit', onQuit);
            try {
                let saving = false;
                const save = async (idToken) => {
                    saving = true;
                    const { added, updated } = await saveAccounts(idToken, loginProxy.httpOptions, accountFields);
                    if (!added && !updated) throw new Error(MESSAGES.noCharacter);
                };
                server = await listen(tokenListener(state, save, finish));
                const browsers = await getBrowsers();
                if (browsers.length === 0) throw new Error(MESSAGES.noBrowser);
                profile = await fs.mkdtemp(path.join(os.tmpdir(), 'microbot-sign-up-'));
                const args = browserArgs(profile, loginProxy.url, server.address().port);
                let used;
                for (const { browser: name, executable } of browsers) {
                    if (finished) break;
                    log.info(`Opening the Jagex sign-up in ${name}.`);
                    browser = open(executable, [...args, signUpUrl]);
                    if (await Promise.race([opened(browser), ended.then(() => true, () => true)])) {
                        used = executable;
                        break;
                    }
                }
                if (!finished && !used) throw new Error(launchFailedMessage(browsers));
                if (!finished) {
                    const closed = () => saving || finish(new Error(MESSAGES.closed));
                    browser.once('exit', closed);
                    if (browser.exitCode !== null) closed();
                    openSignIn = () => {
                        open(used, [...args, signInUrl(state)]).on('error', (error) =>
                            log.warn(`Could not open the Jagex sign-in: ${error.message}`)
                        );
                    };
                }
                return await ended;
            } finally {
                openSignIn = null;
                clearTimeout(timer);
                server?.close();
                server?.closeAllConnections?.();
                if (browser && browser.exitCode === null && browser.signalCode === null && browser.pid) {
                    const gone = new Promise((resolve) => browser.once('exit', resolve));
                    browser.kill();
                    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 5000))]);
                }
                if (profile) await removeProfile(profile);
                process.removeListener('exit', onQuit);
            }
        };
        return { result: run(), cancel: () => finish(cancelledError()) };
    }

    function signIn() {
        openSignIn?.();
        return Boolean(openSignIn);
    }

    return { start, signIn };
}

module.exports = { createSignUp, browserArgs, SIGN_UP_URL, MESSAGES };
