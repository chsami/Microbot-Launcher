const { chromium } = require('patchright');
const crypto = require('crypto');
const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');
const http = require('http');
const log = require('electron-log');
const { getAvailableBrowsers, isOperaLauncherStub } = require('./browser-util.js');
const { toProxyUri, startLoginProxy } = require('./login-proxy.js');
const { microbotDirName } = require('./dir-module.js');
const { launcherColors } = require('./theme-settings.js');
const { createSignUp } = require('./jagex-sign-up.js');

const userHome = process.env.HOME || process.env.USERPROFILE;
const ACCOUNTS_DIR = path.join(userHome, microbotDirName);
const ACCOUNTS_FILE_PATH = path.join(ACCOUNTS_DIR, 'accounts.json');
// Written by the removed "Play Normal Account" button; names the profile that login used.
const OLD_PROFILE_PATH = path.join(ACCOUNTS_DIR, 'non-jagex-preferred-profile.json');

async function readOldProfile() {
    try {
        const profile = JSON.parse(await fs.readFile(OLD_PROFILE_PATH, 'utf-8'))?.profile;
        return typeof profile === 'string' && profile.trim() ? profile.trim() : null;
    } catch (e) {
        return null;
    }
}

/**
 * Auth complete HTML to better show the user that the auth process is complete
 * and soon gonna be redirected to the launcher. Colours are the launcher theme's (validated #rrggbb).
 */
const renderAuthComplete = (c) =>
    /* HTML */
    `<!DOCTYPE html>
        <html lang="en">
            <head>
                <meta charset="UTF-8" />
                <title>Authentication Complete</title>
                <meta
                    name="viewport"
                    content="width=device-width, initial-scale=1"
                />
                <style>
                    html,
                    body {
                        height: 100%;
                        margin: 0;
                        font-family: system-ui, -apple-system, Segoe UI, Roboto,
                            Helvetica, Arial, sans-serif;
                        background: ${c.bg};
                        color: ${c.text};
                        display: flex;
                        align-items: center;
                        justify-content: center;
                    }
                    .container {
                        text-align: center;
                        max-width: 760px;
                        padding: 2rem;
                    }
                    h1 {
                        font-size: 2.4rem;
                        margin: 0 0 1rem;
                        letter-spacing: 0.5px;
                    }
                    p {
                        font-size: 1.15rem;
                        margin: 0;
                        opacity: 0.85;
                    }
                    .spinner {
                        width: 54px;
                        height: 54px;
                        border: 6px solid ${c.line};
                        border-top-color: ${c.accent};
                        border-radius: 50%;
                        animation: spin 1s linear infinite;
                        margin: 2.25rem auto 0;
                    }
                    @keyframes spin {
                        to {
                            transform: rotate(360deg);
                        }
                    }
                    .fade-in {
                        animation: fade 0.6s ease-in-out;
                    }
                    @keyframes fade {
                        from {
                            opacity: 0;
                            transform: translateY(6px);
                        }
                        to {
                            opacity: 1;
                            transform: translateY(0);
                        }
                    }
                </style>
            </head>
            <body>
                <div class="container fade-in">
                    <h1>Authentication Complete</h1>
                    <p>
                        Successfully completed the authentication, returning to
                        the launcher...
                    </p>
                    <div class="spinner" aria-hidden="true"></div>
                </div>
            </body>
        </html>`;

/**
 * Generates a cryptographically secure random string.
 * @param {number} length The length of the random string.
 * @returns {string} The generated random string.
 */
function generateCodeVerifier(length) {
    return crypto.randomBytes(length).toString('base64url');
}

/**
 * Creates a SHA-256 hash of the code verifier.
 * @param {string} verifier The code verifier string.
 * @returns {string} The base64url encoded SHA-256 hash.
 */
function getCodeChallenge(verifier) {
    return crypto.createHash('sha256').update(verifier).digest('base64url');
}

/**
 * Generates a random state string for OAuth.
 * @param {number} length The desired length of the state string.
 * @returns {string} The random state string.
 */
function generateRandomState(length) {
    const chars =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars.charAt(crypto.randomInt(chars.length));
    }
    return result;
}

function extractFragmentParams(url) {
    try {
        return new URLSearchParams(new URL(url).hash.substring(1));
    } catch (error) {
        log.error(`Error parsing URL fragment: ${error.message}`);
        return new URLSearchParams();
    }
}

/**
 * Extracts the code from a URL query parameter, similar to Java's extractCodeFromUrl.
 * @param {string} url The URL containing the code parameter.
 * @returns {string|null} The code or null if not found.
 */
function extractCodeFromUrl(url) {
    try {
        const urlObject = new URL(url);
        const params = new URLSearchParams(urlObject.search);
        return params.get('code');
    } catch (error) {
        log.error(`Error parsing URL for code: ${error.message}`);
        return null;
    }
}

/**
 * Exchanges an authorization code for an access token and ID token.
 * @param {string} code The authorization code from the redirect.
 * @returns {Promise<string|null>} The ID token or null on failure.
 */
async function getToken(code, codeVerifier, httpOptions = {}) {
    log.info('Exchanging authorization code for token...');
    try {
        const response = await axios.post(
            'https://account.jagex.com/oauth2/token',
            new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: 'com_jagex_auth_desktop_launcher',
                code: code,
                code_verifier: codeVerifier,
                redirect_uri:
                    'https://secure.runescape.com/m=weblogin/launcher-redirect'
            }),
            {
                ...httpOptions,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
            }
        );
        log.info('Token exchange successful.');
        // Return the ID token
        return response.data.id_token;
    } catch (error) {
        log.error(
            `Error getting token: ${error.response ? error.response.data : error.message
            }`
        );
        return null;
    }
}

/**
 * Gets a game session ID using the ID token.
 * @param {string} idToken The ID token.
 * @returns {Promise<string|null>} The session ID or null on failure.
 */
async function getSessionId(idToken, httpOptions = {}) {
    log.info('Fetching game session ID...');
    try {
        const response = await axios.post(
            'https://auth.jagex.com/game-session/v1/sessions',
            { idToken },
            { ...httpOptions, headers: { 'Content-Type': 'application/json' } }
        );
        log.info('Session ID fetched successfully.');
        return response.data.sessionId;
    } catch (error) {
        log.error(
            `Error getting session ID: ${error.response ? error.response.data : error.message
            }`
        );
        return null;
    }
}

function hasDisplayName(account) {
    return (
        typeof account?.displayName === 'string' &&
        account.displayName.trim().length > 0
    );
}

function mergeAccounts(existingAccounts, fetchedAccounts, sessionId, now, accountFields = {}) {
    const accounts = existingAccounts.map((acc) => ({ ...acc }));
    const fieldsFor = typeof accountFields === 'function' ? accountFields : () => accountFields;
    const indexById = new Map(
        accounts.map((acc, index) => [acc.accountId, index])
    );
    let added = 0;
    let updated = 0;

    for (const fetched of Array.isArray(fetchedAccounts) ? fetchedAccounts : []) {
        if (!fetched || !fetched.accountId) {
            continue;
        }
        const index = indexById.get(fetched.accountId);
        if (index === undefined) {
            indexById.set(fetched.accountId, accounts.length);
            accounts.push({ ...fetched, ...fieldsFor(true), sessionId, createdOn: now });
            added++;
            continue;
        }
        const current = accounts[index];
        const fields = fieldsFor(false);
        const next = { ...current, ...fetched, ...fields, sessionId };
        // logged in again through another proxy: the account now plays through that one. Clearing its saved proxy lets
        // the launcher store the new login proxy as a reference on its next read; no address is written here.
        const loginProxy = typeof fields.proxyIp === 'string' ? fields.proxyIp.trim() : '';
        if (loginProxy && loginProxy !== current.proxyIp) delete next.launchProxy;
        if (!hasDisplayName(fetched)) {
            next.displayName = current.displayName;
        }
        if (JSON.stringify(next) !== JSON.stringify(current)) {
            accounts[index] = next;
            updated++;
        }
    }

    return { accounts, added, updated };
}

/**
 * Fetches account details and writes them to a JSON file.
 * @param {string} sessionId The game session ID.
 */
async function writeAccountsToFile(sessionId, httpOptions = {}, accountFields = {}) {
    log.info('Fetching account information...');
    try {
        const response = await axios.get(
            'https://auth.jagex.com/game-session/v1/accounts',
            {
                ...httpOptions,
                headers: { Authorization: `Bearer ${sessionId}` }
            }
        );

        await fs.mkdir(ACCOUNTS_DIR, { recursive: true });

        let existingAccounts = [];
        try {
            const fileContent = await fs.readFile(ACCOUNTS_FILE_PATH, 'utf-8');
            existingAccounts = JSON.parse(fileContent);
        } catch (e) {
            if (e.code !== 'ENOENT') {
                log.error(`Error reading existing accounts file: ${e.message}`);
                return { ok: false, error: 'Accounts file is unreadable' };
            }
        }
        if (!Array.isArray(existingAccounts)) {
            log.error('Existing accounts file is not a list, not overwriting it');
            return { ok: false, error: 'Accounts file is unreadable' };
        }

        const { accounts, added, updated } = mergeAccounts(
            existingAccounts,
            response.data,
            sessionId,
            new Date().toISOString(),
            accountFields
        );
        // The first Jagex account keeps the plugin settings of the old username login's profile.
        const oldProfile = existingAccounts.length === 0 && added > 0 ? await readOldProfile() : null;
        if (oldProfile && !accounts[0].profile) accounts[0].profile = oldProfile;

        if (added > 0 || updated > 0) {
            const tempPath = `${ACCOUNTS_FILE_PATH}.${process.pid}.tmp`;
            try {
                await fs.writeFile(tempPath, JSON.stringify(accounts, null, 2));
                await fs.rename(tempPath, ACCOUNTS_FILE_PATH);
            } catch (writeError) {
                await fs.unlink(tempPath).catch(() => {});
                throw writeError;
            }
            log.info(
                `Accounts file updated: ${added} new, ${updated} updated account(s) in ${ACCOUNTS_FILE_PATH}`
            );
            if (oldProfile) await fs.unlink(OLD_PROFILE_PATH).catch(() => {});
        } else {
            log.info('No account changes.');
        }
        return { ok: true, added, updated };
    } catch (error) {
        log.error(`Error writing accounts to file: ${error.message}`);
        return {
            ok: false,
            status: error.response ? error.response.status : undefined,
            error: error.message
        };
    }
}

const COMPAT_LAYER_VAR = '__COMPAT_LAYER';
const LAUNCH_ATTEMPTS_PER_BROWSER = 2;
const LAUNCH_RETRY_DELAY_MS = 1000;
const LAUNCH_TIMEOUT_MS = 60000;

function isCompatLayerKey(key) {
    return key.toUpperCase() === COMPAT_LAYER_VAR;
}

function browserLaunchEnv() {
    return Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !isCompatLayerKey(key))
    );
}

function joinNames(names, conjunction) {
    if (names.length < 2) return names.join('');
    return `${names.slice(0, -1).join(', ')} ${conjunction} ${names[names.length - 1]}`;
}

function browserLaunchFailedMessage(browsers) {
    const names = [...new Set(browsers.map((b) => b.browser))];
    const steps = [];
    if (browsers.some(isOperaLauncherStub)) {
        steps.push('Close any empty browser windows the launcher opened.');
    }
    if (process.platform === 'win32') {
        steps.push(
            'If the Microbot Launcher runs as administrator or in compatibility mode, turn that off ' +
            '(right-click its shortcut → Properties → Compatibility) and restart the launcher.'
        );
    } else {
        steps.push(`Close all ${joinNames(names, 'and')} windows, restart the launcher and try again.`);
    }
    if (!names.includes('Google Chrome')) {
        steps.push('Install Google Chrome and try again.');
    }
    return [
        `Could not open the Jagex login window in ${joinNames(names, 'or')}.`,
        '',
        ...steps.map((step, index) => `${index + 1}. ${step}`),
        '',
        'If it still fails, ask for help in the Microbot Discord.'
    ].join('\n');
}

async function launchLoginBrowser(browsers, loginProxy, isCancelled) {
    const compatLayerSet = Object.keys(process.env).some(isCompatLayerKey);
    log.info(
        `Login browser candidates: ${browsers.map((b) => b.browser).join(', ')}. ` +
        `${COMPAT_LAYER_VAR} ${compatLayerSet ? 'is set, removing it for the login browser' : 'is not set'}.`
    );
    const env = browserLaunchEnv();
    const args = ['--edge-skip-compat-layer-relaunch'];
    if (loginProxy) args.push('--force-webrtc-ip-handling-policy=disable_non_proxied_udp');

    for (const candidate of browsers) {
        for (let attempt = 1; attempt <= LAUNCH_ATTEMPTS_PER_BROWSER; attempt++) {
            if (isCancelled()) return null;
            log.info(
                `Starting the login browser ${candidate.browser} (${candidate.executable}), ` +
                `attempt ${attempt}/${LAUNCH_ATTEMPTS_PER_BROWSER}.`
            );
            try {
                return await chromium.launch({
                    headless: false,
                    executablePath: candidate.executable,
                    timeout: LAUNCH_TIMEOUT_MS,
                    env,
                    args,
                    ...(loginProxy && { proxy: { server: loginProxy.url } })
                });
            } catch (error) {
                log.warn(
                    `Login browser ${candidate.browser} (${candidate.executable}) failed to start, ` +
                    `attempt ${attempt}/${LAUNCH_ATTEMPTS_PER_BROWSER}: ${error.message}`
                );
                if (error.name === 'TimeoutError') break;
                if (attempt < LAUNCH_ATTEMPTS_PER_BROWSER) {
                    await new Promise((resolve) => setTimeout(resolve, LAUNCH_RETRY_DELAY_MS));
                }
            }
        }
    }
    if (isCancelled()) return null;
    log.error(`Could not start any login browser: ${browsers.map((b) => b.browser).join(', ')}.`);
    throw new Error(browserLaunchFailedMessage(browsers));
}

async function createSessionAndSaveAccounts(idToken, httpOptions, accountFields) {
    const sessionId = await getSessionId(idToken, httpOptions);
    if (!sessionId) throw new Error('Could not create a game session.');
    const written = await writeAccountsToFile(sessionId, httpOptions, accountFields);
    if (!written?.ok) throw new Error(written?.error || 'Could not save the accounts.');
    return written;
}

/**
 * Starts the authentication flow using Playwright.
 * @returns {Promise<string>} A promise that resolves when the authentication is complete.
 * @throws {Error} If the authentication fails or is interrupted.
 * @description This function launches a Chromium browser, navigates to the Jagex OAuth login page,
 * and handles the authentication flow. It captures the ID token and session ID, then writes
 * the account information to a JSON file.
 * It uses Playwright's Chromium browser for the UI interaction (Patchwright for bot detection bypass).
 * It also handles the redirect to localhost after successful authentication.
 */
async function startPatchrightAuthFlow(loginProxy = null, accountFields = { proxyIp: '' }) {
    return new Promise(async (resolve, reject) => {
        let finished = false;
        let browser = null;
        const state = generateRandomState(8);
        const codeVerifier = generateCodeVerifier(45);
        const codeChallenge = getCodeChallenge(codeVerifier);

        function fail(err) {
            if (finished) return;
            finished = true;
            reject(err);
        }

        function closeBrowser() {
            return browser
                ?.close()
                .catch((error) => log.warn(`Could not close the login browser: ${error.message}`));
        }

        cancelCurrentAuth = () => {
            fail(cancelledError());
            closeBrowser();
        };

        try {
            const availableBrowsers = await getAvailableBrowsers();
            if (finished) return;

            if (availableBrowsers.length === 0) {
                return fail(
                    new Error(
                        'No supported browser found on the system, please have a Chromium-based browser installed.'
                    )
                );
            }

            try {
                browser = await launchLoginBrowser(availableBrowsers, loginProxy, () => finished);
            } catch (error) {
                return fail(error);
            }
            if (finished) {
                await closeBrowser();
                return;
            }
            const context = await browser.newContext();
            const page = await context.newPage();

            const initialUrl = `https://account.jagex.com/oauth2/auth?auth_method=&login_type=&flow=launcher&response_type=code&client_id=com_jagex_auth_desktop_launcher&redirect_uri=https%3A%2F%2Fsecure.runescape.com%2Fm%3Dweblogin%2Flauncher-redirect&code_challenge=${codeChallenge}&code_challenge_method=S256&prompt=login&scope=openid+offline+gamesso.token.create+user.profile.read&state=${state}`;

            log.info('Starting authentication flow...');

            /**
             * Handles the unexpected closure of the authentication flow.
             */
            page.once('close', () => {
                if (finished) return;
                fail(
                    new Error(
                        'Browser was closed before authentication flow completed.'
                    )
                );
                closeBrowser();
            });

            page.on('framenavigated', async (frame) => {
                if (finished) return;
                const url = frame.url();

                try {
                    if (url.includes('id_token=')) {
                        log.info(
                            'Found the URL with the id_token query parameter.'
                        );
                        const params = extractFragmentParams(url);
                        const idToken = params.get('id_token');
                        if (idToken && params.get('state') !== state) {
                            log.warn('Ignoring an id_token with a mismatched state.');
                        } else if (idToken) {
                            finished = true;
                            const error = await createSessionAndSaveAccounts(
                                idToken,
                                loginProxy?.httpOptions,
                                accountFields
                            ).then(() => null, (err) => err);
                            await closeBrowser();
                            if (error) return reject(error);
                            log.info('Authentication flow complete.');
                            resolve('Authentication successful.');
                        }
                    } else if (url.includes('code=') && !url.includes('locale?')) {
                        log.info('Found the URL with the code query parameter.');
                        const code = extractCodeFromUrl(url);
                        if (code) {
                            log.info(
                                'The URL contains the specified code query parameter.'
                            );
                            const idTokenFromCode = await getToken(code, codeVerifier, loginProxy?.httpOptions);
                            if (idTokenFromCode && !finished) {
                                const nonce = generateRandomState(48);
                                const nextAuthUrl =
                                    `https://account.jagex.com/oauth2/auth?id_token_hint=${idTokenFromCode}` +
                                    `&nonce=${nonce}` +
                                    `&prompt=consent` +
                                    `&redirect_uri=http%3A%2F%2Flocalhost` +
                                    `&response_type=id_token+code` +
                                    `&state=${state}` +
                                    `&client_id=1fddee4e-b100-4f4e-b2b0-097f9088f9d2` +
                                    `&scope=openid+offline`;

                                log.info(
                                    'Navigating to the next authentication URL.'
                                );
                                await page.goto(nextAuthUrl);
                            }
                        }
                    }
                } catch (error) {
                    error.message =
                        'An error occurred during the authentication flow.';
                    fail(error);
                    await closeBrowser();
                }
            });

            await page.route('http://localhost/', async (route) => {
                if (finished) return;
                log.info('Intercepted navigation to localhost.');

                await page.waitForTimeout(50); // Small delay to ensure the URL is updated
                finalUrl = page.url();

                // Fulfill with the auth complete HTML which indicates the auth process is complete
                await route.fulfill({
                    status: 200,
                    contentType: 'text/html',
                    body: authCompleteHtml()
                });
            });

            try {
                await page.goto(initialUrl);
            } catch (error) {
                if (finished) return;
                fail(
                    new Error(
                        loginProxy
                            ? `Could not reach Jagex through the proxy: ${error.message}`
                            : `Could not open the Jagex login page: ${error.message}`
                    )
                );
                await closeBrowser();
            }
        } catch (error) {
            fail(error);
            await closeBrowser();
        }
    });
}

async function listenOnLoopback(handler) {
    const listen = (host) =>
        new Promise((resolve, reject) => {
            const server = http.createServer(handler);
            server.once('error', reject);
            server.listen(80, host, () => resolve(server));
        });
    const ipv4 = await listen('127.0.0.1');
    const ipv6 = await listen('::1').catch((err) => {
        log.warn(`Could not listen on [::1]:80: ${err.message}`);
        return null;
    });
    return [ipv4, ipv6].filter(Boolean);
}

let pendingSystemBrowserAuth = null;
let cancelCurrentAuth = null;

function cancelledError() {
    const error = new Error('Login cancelled.');
    error.code = 'CANCELLED';
    return error;
}

function cancelAuthFlow() {
    if (!cancelCurrentAuth) return false;
    log.info('Jagex login cancelled by the user.');
    cancelCurrentAuth();
    return true;
}

function localhostLoginUrl(state) {
    return (
        'https://account.jagex.com/oauth2/auth' +
        `?nonce=${generateRandomState(48)}` +
        `&prompt=login` +
        `&redirect_uri=http%3A%2F%2Flocalhost` +
        `&response_type=id_token+code` +
        `&state=${state}` +
        `&client_id=1fddee4e-b100-4f4e-b2b0-097f9088f9d2` +
        `&scope=openid+offline`
    );
}

function tokenListener(flowState, save, finish) {
    return async (req, res) => {
        if (req.method === 'GET' && req.url.split('?')[0] === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(
                authCompleteHtml().replace(
                    '</body>',
                    `<script>fetch('/token',{method:'POST',body:(location.hash||location.search).slice(1)}).then(r=>r.ok||(document.querySelector('h1').textContent='Authentication Failed'))</script></body>`
                )
            );
            return;
        }
        if (req.method !== 'POST' || req.url !== '/token') {
            res.writeHead(404).end();
            return;
        }
        let body = '';
        for await (const chunk of req) body += chunk;
        const params = new URLSearchParams(body);
        if (params.get('state') !== flowState) {
            res.writeHead(400).end();
            return;
        }
        const idToken = params.get('id_token');
        if (!idToken) {
            res.writeHead(400).end();
            finish(
                new Error(
                    params.get('error_description') ||
                        params.get('error') ||
                        'Jagex did not return an id_token.'
                )
            );
            return;
        }
        try {
            await save(idToken);
            // the next login listens on this port too, so the browser may not reuse this connection
            res.writeHead(204, { Connection: 'close' }).end();
            log.info('Authentication flow complete.');
            finish(null, 'Authentication successful.');
        } catch (error) {
            res.writeHead(500).end();
            finish(error);
        }
    };
}

function startSystemBrowserAuthFlow(accountFields = { proxyIp: '' }) {
    if (pendingSystemBrowserAuth) {
        log.info('Jagex login already pending, reopening the system browser.');
        require('electron').shell.openExternal(pendingSystemBrowserAuth.authUrl);
        return pendingSystemBrowserAuth.result;
    }

    const { shell } = require('electron');
    const flowState = generateRandomState(32);
    const authUrl = localhostLoginUrl(flowState);
    let servers = [];
    let timeout;

    const result = new Promise((resolve, reject) => {
        const finish = (err, value) => {
            clearTimeout(timeout);
            servers.forEach((s) => s.close());
            pendingSystemBrowserAuth = null;
            err ? reject(err) : resolve(value);
        };
        timeout = setTimeout(
            () => finish(new Error('Timed out waiting for the Jagex login to complete.')),
            10 * 60 * 1000
        );
        cancelCurrentAuth = () => finish(cancelledError());

        listenOnLoopback(
            tokenListener(flowState, (idToken) => createSessionAndSaveAccounts(idToken, {}, accountFields), finish)
        )
            .then((s) => {
                servers = s;
                log.info('Opening Jagex login in the system browser...');
                return shell.openExternal(authUrl);
            })
            .catch((err) => finish(err));
    });
    pendingSystemBrowserAuth = { authUrl, result };
    return result;
}

async function startProxiedAuthFlow(proxyUri, accountFields) {
    log.info('Proxy set, logging in to Jagex in an isolated browser through the proxy.');
    const loginProxy = await startLoginProxy(proxyUri);
    try {
        return await startPatchrightAuthFlow(loginProxy, accountFields);
    } finally {
        await loginProxy.close();
    }
}

async function startUnproxiedAuthFlow(accountFields) {
    try {
        return await startSystemBrowserAuthFlow(accountFields);
    } catch (error) {
        if (error.code !== 'EACCES' && error.code !== 'EADDRINUSE') throw error;
        log.warn(`Port 80 unavailable (${error.code}), falling back to patchright browser.`);
        return await startPatchrightAuthFlow(null, accountFields);
    }
}

function loginFields(proxyIp, keepProxies, newAccountFields) {
    return keepProxies ? (isNew) => (isNew ? { proxyIp, ...newAccountFields } : {}) : { proxyIp };
}

let activeAuthFlows = 0;

// newAccountFields: the setup new accounts start with, only used with keepProxies
async function startAuthFlow({ proxy, keepProxies = false, newAccountFields = {} } = {}) {
    const proxyUri = toProxyUri(proxy?.proxyIp);
    activeAuthFlows += 1;
    try {
        return proxyUri
            ? await startProxiedAuthFlow(proxyUri, loginFields(proxy.proxyIp.trim(), keepProxies, newAccountFields))
            : await startUnproxiedAuthFlow(loginFields('', keepProxies, newAccountFields));
    } finally {
        activeAuthFlows -= 1;
        cancelCurrentAuth = null;
    }
}

const signUp = createSignUp({
    log,
    getBrowsers: async () => (await getAvailableBrowsers()).filter((browser) => !isOperaLauncherStub(browser)),
    launchFailedMessage: browserLaunchFailedMessage,
    browserEnv: browserLaunchEnv,
    newState: () => generateRandomState(32),
    signInUrl: localhostLoginUrl,
    tokenListener,
    startProxy: startLoginProxy,
    saveAccounts: createSessionAndSaveAccounts,
    cancelledError
});

async function startSignUpFlow({ proxyIp } = {}) {
    const proxyUri = toProxyUri(proxyIp);
    if (!proxyUri) throw new Error('Pick a proxy first.');
    activeAuthFlows += 1;
    try {
        const running = signUp.start(proxyUri, { proxyIp: proxyIp.trim() });
        cancelCurrentAuth = running.cancel;
        return await running.result;
    } finally {
        activeAuthFlows -= 1;
        cancelCurrentAuth = null;
    }
}

function authFlowRunning() {
    return Boolean(activeAuthFlows > 0 || cancelCurrentAuth || pendingSystemBrowserAuth);
}

// no theme picked (null): the page keeps its original colours
const ORIGINAL_AUTH_COLORS = { bg: '#0d1117', text: '#e6edf3', line: '#2d333b', accent: '#2f81f7' };
const authCompleteHtml = (c = launcherColors()) => renderAuthComplete(c || ORIGINAL_AUTH_COLORS);

module.exports = { tokenListener, startAuthFlow, startSignUpFlow, signInAfterSignUp: signUp.signIn, cancelAuthFlow, authFlowRunning, writeAccountsToFile, mergeAccounts, authCompleteHtml };
