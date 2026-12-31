const { EventEmitter } = require('events');
const fs = require('fs');
const http = require('http');

jest.mock('child_process', () => ({ spawn: jest.fn(), spawnSync: jest.fn() }));

const { spawn } = require('child_process');
const { createSignUp, removeOldProfiles, SIGN_UP_URL, MESSAGES } = require('../libs/jagex-sign-up.js');

const os = require('os');
const path = require('path');
const { startLoginProxy } = require('../libs/login-proxy.js');
const PROXY = 'socks5://me:secret@198.51.100.7:1080';
const NO_SUCH_PID = 99999999;
const FIELDS = { proxyIp: '198.51.100.7:1080:me:secret' };
const CHROME = { browser: 'Google Chrome', executable: '/chrome' };
const EDGE = { browser: 'Microsoft Edge', executable: '/edge' };

const running = [];

function fakeBrowser({ exitsWith } = {}) {
    const browser = Object.assign(new EventEmitter(), { pid: NO_SUCH_PID, exitCode: null, signalCode: null });
    browser.exit = (code) => {
        browser.exitCode = code;
        browser.emit('exit', code);
    };
    browser.kill = jest.fn(() => setImmediate(() => browser.exit(0)));
    running.push(browser);
    if (exitsWith !== undefined) setImmediate(() => browser.exit(exitsWith));
    return browser;
}

function ask(port, method, url, body) {
    return new Promise((resolve, reject) => {
        const request = http.request({ host: '127.0.0.1', port, path: url, method }, (response) => {
            response.resume();
            response.on('end', () => resolve({ status: response.statusCode, location: response.headers.location }));
        });
        request.on('error', reject);
        request.end(body);
    });
}

const post = async (port, body) => (await ask(port, 'POST', 'http://localhost/token', body)).status;
const argOf = (call, name) => spawn.mock.calls[call][1].find((arg) => arg.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const portOf = (call = 0) => Number(argOf(call, 'proxy-server').split(':').pop());

async function until(ready) {
    while (!ready()) await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('signing up in the own browser', () => {
    let deps;
    let signUp;
    const platform = process.platform;
    const actAs = (value) => Object.defineProperty(process, 'platform', { value });

    beforeEach(() => {
        actAs('linux');
        spawn.mockReset();
        running.length = 0;
        jest.spyOn(process, 'kill').mockImplementation((pid) => {
            running.filter((browser) => browser.pid === -pid && browser.exitCode === null).forEach((browser) => browser.kill());
            return true;
        });
        const { tokenListener } = require('../libs/oauth-jagex.js');
        deps = {
            log: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
            getBrowsers: async () => [CHROME, EDGE],
            launchFailedMessage: () => 'no browser started',
            browserEnv: () => ({}),
            newState: () => 'state-1',
            signInUrl: (state) => `https://sign-in.test/?state=${state}`,
            tokenListener,
            startProxy: startLoginProxy,
            saveAccounts: jest.fn(async () => ({ ok: true, added: 1, updated: 0 })),
            cancelledError: () => Object.assign(new Error('cancelled'), { code: 'CANCELLED' })
        };
        signUp = createSignUp(deps);
    });

    afterEach(() => {
        actAs(platform);
        jest.restoreAllMocks();
    });

    test('opens the Jagex sign-up through the proxy and saves the account that signs in with it', async () => {
        spawn.mockImplementation(() => fakeBrowser());
        const { result } = signUp.start(PROXY, FIELDS);
        await until(() => spawn.mock.calls.length === 1);

        const [executable, args] = spawn.mock.calls[0];
        const profile = argOf(0, 'user-data-dir');
        expect(executable).toBe('/chrome');
        expect(args.at(-1)).toBe(SIGN_UP_URL);
        expect(argOf(0, 'proxy-server')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        expect(args.join(' ')).not.toContain('secret');
        expect(fs.existsSync(profile)).toBe(true);

        expect(await post(portOf(), 'id_token=stolen&state=other')).toBe(400);
        expect(deps.saveAccounts).not.toHaveBeenCalled();
        expect(await post(portOf(), 'id_token=token-1&state=state-1')).toBe(204);
        await expect(result).resolves.toBe('Authentication successful.');

        expect(deps.saveAccounts).toHaveBeenCalledWith('token-1', expect.objectContaining({ proxy: false, timeout: 30000 }), FIELDS);
        expect(spawn.mock.results[0].value.kill).toHaveBeenCalled();
        expect(fs.existsSync(profile)).toBe(false);
        expect(JSON.stringify(Object.values(deps.log).flatMap(({ mock }) => mock.calls))).not.toMatch(/token-1|secret/);
    });

    test('the sign-in opens in the same browser window once that is up', async () => {
        spawn.mockImplementation(() => fakeBrowser());
        const { result, cancel } = signUp.start(PROXY, FIELDS);
        expect(signUp.signIn()).toBe(false);
        await until(() => signUp.signIn());

        expect(argOf(1, 'user-data-dir')).toBe(argOf(0, 'user-data-dir'));
        expect(argOf(1, 'proxy-server')).toBe(argOf(0, 'proxy-server'));
        expect(spawn.mock.calls[1][1].at(-1)).toBe('http://localhost/sign-in');
        expect(JSON.stringify(spawn.mock.calls)).not.toContain('state-1');
        expect(await ask(portOf(), 'GET', 'http://localhost/sign-in')).toEqual({ status: 302, location: 'https://sign-in.test/?state=state-1' });
        expect((await ask(portOf(), 'GET', 'http://localhost/sign-in')).status).toBe(404);
        expect((await ask(portOf(), 'GET', 'http://127.0.0.1:631/')).status).toBe(403);
        cancel();
        await expect(result).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(signUp.signIn()).toBe(false);
    });

    test('takes the next browser when one does not start and says so when none does', async () => {
        spawn.mockImplementation((executable) => fakeBrowser(executable === '/chrome' ? { exitsWith: 1 } : {}));
        const { result, cancel } = signUp.start(PROXY, FIELDS);
        await until(() => spawn.mock.calls.length === 2);
        expect(spawn.mock.calls[1][0]).toBe('/edge');
        cancel();
        await expect(result).rejects.toMatchObject({ code: 'CANCELLED' });

        spawn.mockImplementation(() => fakeBrowser({ exitsWith: 1 }));
        await expect(signUp.start(PROXY, FIELDS).result).rejects.toThrow('no browser started');
        deps.getBrowsers = async () => [];
        await expect(createSignUp(deps).start(PROXY, FIELDS).result).rejects.toThrow(MESSAGES.noBrowser);
    });

    test('a closed window ends the wait, but not while the account is being saved', async () => {
        const browsers = [];
        spawn.mockImplementation(() => browsers[browsers.push(fakeBrowser()) - 1]);
        const closed = signUp.start(PROXY, FIELDS);
        await until(() => signUp.signIn());
        browsers[0].exit(0);
        await expect(closed.result).rejects.toThrow(MESSAGES.closed);

        spawn.mockClear();
        browsers.length = 0;
        let saved;
        deps.saveAccounts.mockImplementation(() => new Promise((resolve) => (saved = resolve)));
        const { result, cancel } = signUp.start(PROXY, FIELDS);
        await until(() => signUp.signIn());
        const answer = post(portOf(), 'id_token=token-1&state=state-1');
        await until(() => saved);
        browsers[0].exit(0);
        cancel();
        saved({ ok: true, added: 1, updated: 0 });
        expect(await answer).toBe(204);
        await expect(result).resolves.toBe('Authentication successful.');
    }, 15000);

    test('profiles left by a Launcher that is gone are removed, those of a running one stay', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-up-roots-'));
        process.kill.mockImplementation((pid) => {
            if (pid === NO_SUCH_PID) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
        });
        for (const name of [`microbot-sign-up-${NO_SUCH_PID}-a`, 'microbot-sign-up-12-b', 'other']) fs.mkdirSync(path.join(root, name));
        await removeOldProfiles(deps.log, [root, path.join(root, 'missing')]);
        expect(fs.readdirSync(root).sort()).toEqual(['microbot-sign-up-12-b', 'other']);
        fs.rmSync(root, { recursive: true, force: true });
    });

    describe('on Windows', () => {
        const found = { count: 0 };
        const powershells = () => spawn.mock.calls.filter(([executable]) => executable.endsWith('powershell.exe'));
        beforeEach(() => {
            actAs('win32');
            spawn.mockImplementation((executable) => fakeBrowser(executable.endsWith('powershell.exe') ? { exitsWith: found.count } : {}));
        });

        test('a browser that hands over to another process is waited for and closed at the end', async () => {
            const { result, cancel } = signUp.start(PROXY, FIELDS);
            await until(() => running.length === 1);
            running[0].exit(0);
            await until(() => signUp.signIn());
            const profile = argOf(0, 'user-data-dir');
            cancel();
            await expect(result).rejects.toMatchObject({ code: 'CANCELLED' });
            expect(spawn.mock.calls.filter(([executable]) => executable === '/edge')).toEqual([]);
            expect(powershells()).toHaveLength(1);
            expect(powershells()[0][1].at(-1)).toContain('Stop-Process');
            expect(powershells()[0][2]).toMatchObject({ env: { MICROBOT_SIGN_UP: profile }, timeout: 10000 });
        });

        test.each([[2, 'CANCELLED'], [0, undefined]])('a late exit with %i processes left on the profile', async (count, code) => {
            const { result, cancel } = signUp.start(PROXY, FIELDS);
            const failure = result.catch((error) => error);
            await until(() => signUp.signIn());
            found.count = count;
            running[0].exit(0);
            await until(() => powershells().length > 0);
            await new Promise((resolve) => setTimeout(resolve, 50));
            cancel();
            expect((await failure).code).toBe(code);
        }, 15000);
    });

    test('an account without a character is not called added', async () => {
        spawn.mockImplementation(() => fakeBrowser());
        deps.saveAccounts.mockResolvedValue({ ok: true, added: 0, updated: 0 });
        const { result } = signUp.start(PROXY, FIELDS);
        const failed = expect(result).rejects.toThrow(MESSAGES.noCharacter);
        await until(() => spawn.mock.calls.length === 1);
        expect(await post(portOf(), 'id_token=token-1&state=state-1')).toBe(500);
        await failed;
    });
});
