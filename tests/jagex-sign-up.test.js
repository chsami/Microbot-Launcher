const { EventEmitter } = require('events');
const fs = require('fs');
const http = require('http');

jest.mock('child_process', () => ({ spawn: jest.fn() }));

const { spawn } = require('child_process');
const { createSignUp, SIGN_UP_URL, MESSAGES } = require('../libs/jagex-sign-up.js');

const LOGIN_PROXY = { url: 'http://127.0.0.1:4555', httpOptions: { proxy: false } };
const FIELDS = { proxyIp: '198.51.100.7:1080:me:secret' };
const CHROME = { browser: 'Google Chrome', executable: '/chrome' };
const EDGE = { browser: 'Microsoft Edge', executable: '/edge' };

function fakeBrowser({ exitsWith } = {}) {
    const browser = Object.assign(new EventEmitter(), { pid: 1, exitCode: null, signalCode: null });
    browser.exit = (code) => {
        browser.exitCode = code;
        browser.emit('exit', code);
    };
    browser.kill = jest.fn(() => setImmediate(() => browser.exit(0)));
    if (exitsWith !== undefined) setImmediate(() => browser.exit(exitsWith));
    return browser;
}

function post(port, body) {
    return new Promise((resolve, reject) => {
        const request = http.request({ host: '127.0.0.1', port, path: '/token', method: 'POST' }, (response) => {
            response.resume();
            response.on('end', () => resolve(response.statusCode));
        });
        request.on('error', reject);
        request.end(body);
    });
}

const argOf = (call, name) => spawn.mock.calls[call][1].find((arg) => arg.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const portOf = (call = 0) => Number(argOf(call, 'host-resolver-rules').split(':').pop());

async function until(ready) {
    while (!ready()) await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('signing up in the own browser', () => {
    let deps;
    let signUp;

    beforeEach(() => {
        spawn.mockReset();
        const { tokenListener } = require('../libs/oauth-jagex.js');
        deps = {
            log: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
            getBrowsers: async () => [CHROME, EDGE],
            launchFailedMessage: () => 'no browser started',
            browserEnv: () => ({}),
            newState: () => 'state-1',
            signInUrl: (state) => `https://sign-in.test/?state=${state}`,
            tokenListener,
            saveAccounts: jest.fn(async () => ({ ok: true, added: 1, updated: 0 })),
            cancelledError: () => Object.assign(new Error('cancelled'), { code: 'CANCELLED' })
        };
        signUp = createSignUp(deps);
    });

    test('opens the Jagex sign-up through the proxy and saves the account that signs in with it', async () => {
        spawn.mockImplementation(() => fakeBrowser());
        const { result } = signUp.start(LOGIN_PROXY, FIELDS);
        await until(() => spawn.mock.calls.length === 1);

        const [executable, args] = spawn.mock.calls[0];
        const profile = argOf(0, 'user-data-dir');
        expect(executable).toBe('/chrome');
        expect(args.at(-1)).toBe(SIGN_UP_URL);
        expect(argOf(0, 'proxy-server')).toBe(LOGIN_PROXY.url);
        expect(args.join(' ')).not.toContain('secret');
        expect(fs.existsSync(profile)).toBe(true);

        expect(await post(portOf(), 'id_token=stolen&state=other')).toBe(400);
        expect(deps.saveAccounts).not.toHaveBeenCalled();
        expect(await post(portOf(), 'id_token=token-1&state=state-1')).toBe(204);
        await expect(result).resolves.toBe('Authentication successful.');

        expect(deps.saveAccounts).toHaveBeenCalledWith('token-1', LOGIN_PROXY.httpOptions, FIELDS);
        expect(spawn.mock.results[0].value.kill).toHaveBeenCalled();
        expect(fs.existsSync(profile)).toBe(false);
        expect(JSON.stringify(Object.values(deps.log).flatMap(({ mock }) => mock.calls))).not.toMatch(/token-1|secret/);
    });

    test('the sign-in opens in the same browser window once that is up', async () => {
        spawn.mockImplementation(() => fakeBrowser());
        const { result, cancel } = signUp.start(LOGIN_PROXY, FIELDS);
        expect(signUp.signIn()).toBe(false);
        await until(() => signUp.signIn());

        expect(argOf(1, 'user-data-dir')).toBe(argOf(0, 'user-data-dir'));
        expect(argOf(1, 'proxy-server')).toBe(LOGIN_PROXY.url);
        expect(spawn.mock.calls[1][1].at(-1)).toBe('https://sign-in.test/?state=state-1');
        cancel();
        await expect(result).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(signUp.signIn()).toBe(false);
    });

    test('takes the next browser when one does not start and says so when none does', async () => {
        spawn.mockImplementation((executable) => fakeBrowser(executable === '/chrome' ? { exitsWith: 1 } : {}));
        const { result, cancel } = signUp.start(LOGIN_PROXY, FIELDS);
        await until(() => spawn.mock.calls.length === 2);
        expect(spawn.mock.calls[1][0]).toBe('/edge');
        cancel();
        await expect(result).rejects.toMatchObject({ code: 'CANCELLED' });

        spawn.mockImplementation(() => fakeBrowser({ exitsWith: 1 }));
        await expect(signUp.start(LOGIN_PROXY, FIELDS).result).rejects.toThrow('no browser started');
        deps.getBrowsers = async () => [];
        await expect(createSignUp(deps).start(LOGIN_PROXY, FIELDS).result).rejects.toThrow(MESSAGES.noBrowser);
    });

    test('a closed window ends the wait, but not while the account is being saved', async () => {
        const browsers = [];
        spawn.mockImplementation(() => browsers[browsers.push(fakeBrowser()) - 1]);
        const closed = signUp.start(LOGIN_PROXY, FIELDS);
        await until(() => signUp.signIn());
        browsers[0].exit(0);
        await expect(closed.result).rejects.toThrow(MESSAGES.closed);

        spawn.mockClear();
        browsers.length = 0;
        let saved;
        deps.saveAccounts.mockImplementation(() => new Promise((resolve) => (saved = resolve)));
        const { result } = signUp.start(LOGIN_PROXY, FIELDS);
        await until(() => signUp.signIn());
        const answer = post(portOf(), 'id_token=token-1&state=state-1');
        await until(() => saved);
        browsers[0].exit(0);
        saved({ ok: true, added: 1, updated: 0 });
        expect(await answer).toBe(204);
        await expect(result).resolves.toBe('Authentication successful.');
    }, 15000);

    test('an account without a character is not called added', async () => {
        spawn.mockImplementation(() => fakeBrowser());
        deps.saveAccounts.mockResolvedValue({ ok: true, added: 0, updated: 0 });
        const { result } = signUp.start(LOGIN_PROXY, FIELDS);
        const failed = expect(result).rejects.toThrow(MESSAGES.noCharacter);
        await until(() => spawn.mock.calls.length === 1);
        expect(await post(portOf(), 'id_token=token-1&state=state-1')).toBe(500);
        await failed;
    });
});
