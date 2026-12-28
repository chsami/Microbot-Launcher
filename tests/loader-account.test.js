const fs = require('fs');
const os = require('os');
const path = require('path');
const setupLoaderAccount = require('../libs/loader-account');
const { fingerprint, ACCOUNT_KEY, TOKEN_FILE } = require('../libs/loader-account');

const tokenOf = (letter) => `mbc_${letter.repeat(43)}`;
const OLD = tokenOf('O');
const TOKENS = { 'a@example.com': tokenOf('A'), 'b@example.com': tokenOf('B') };

describe('loader-account', () => {
    let dir;
    let tokenFile;
    let email;
    let settings;
    let access;
    let operation;
    let listeners;
    let log;
    let obtainToken;

    const setup = (overrides = {}) =>
        setupLoaderAccount({
            log,
            fs,
            auth: { email: () => email, onChange: (listener) => listeners.push(listener) },
            loaderHome: dir,
            readSettings: () => settings,
            writeSetting: (key, value) => {
                settings[key] = value;
                return true;
            },
            checkAccess: jest.fn(async () => access),
            obtainToken,
            currentOperation: () => operation,
            startBudgetMs: 50,
            ...overrides
        });

    const saved = () => fs.readFileSync(tokenFile, 'utf8').trim();
    const logged = () => [...log.info.mock.calls, ...log.warn.mock.calls].flat().join('\n');
    const signInAs = (next) => {
        email = next;
        listeners.forEach((listener) => listener(next ? { email: next } : null));
    };

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loader-account-'));
        tokenFile = path.join(dir, TOKEN_FILE);
        fs.writeFileSync(tokenFile, `${OLD}\n`);
        email = 'a@example.com';
        settings = { [ACCOUNT_KEY]: fingerprint('a@example.com'), launcherMode: 'runelite' };
        access = { available: true };
        operation = null;
        listeners = [];
        log = { info: jest.fn(), warn: jest.fn() };
        obtainToken = jest.fn(async () => TOKENS[email]);
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    test('the same account keeps its token', async () => {
        const account = setup();

        await account.refresh();

        expect(account.needsRefresh()).toBe(false);
        expect(obtainToken).not.toHaveBeenCalled();
        expect(saved()).toBe(OLD);
    });

    test('signing in with another account replaces the token', async () => {
        const account = setup();

        signInAs('b@example.com');
        await account.settled();

        expect(saved()).toBe(TOKENS['b@example.com']);
        expect(fs.readdirSync(dir)).toEqual([TOKEN_FILE]);
        if (process.platform !== 'win32') expect(fs.statSync(tokenFile).mode & 0o777).toBe(0o600);
        expect(settings).toEqual({ [ACCOUNT_KEY]: fingerprint('b@example.com'), launcherMode: 'runelite' });
        expect(JSON.stringify(settings)).not.toContain('example.com');
        expect(logged()).not.toMatch(/mbc_|example\.com/);
    });

    test('an install from before this was remembered is linked again once', async () => {
        settings = {};
        const account = setup();

        await account.refresh();
        await account.refresh();

        expect(saved()).toBe(TOKENS['a@example.com']);
        expect(obtainToken).toHaveBeenCalledTimes(1);
    });

    test('signing out, or RuneLite without Microbot, changes nothing', async () => {
        const account = setup();
        signInAs(null);
        await account.refresh();
        expect(saved()).toBe(OLD);

        fs.rmSync(tokenFile);
        signInAs('b@example.com');
        await account.refresh();

        expect(obtainToken).not.toHaveBeenCalled();
        expect(fs.existsSync(tokenFile)).toBe(false);
    });

    test('an account without access keeps the earlier link', async () => {
        access = { available: false, reason: 'unavailable' };
        const account = setup();

        signInAs('b@example.com');
        await account.settled();

        expect(saved()).toBe(OLD);
        expect(account.needsRefresh()).toBe(true);
    });

    test('a failure keeps the old token and is tried again', async () => {
        obtainToken.mockRejectedValueOnce(new Error('HTTP 500'));
        const account = setup();

        signInAs('b@example.com');
        await account.settled();
        expect(saved()).toBe(OLD);

        await account.refresh();
        expect(saved()).toBe(TOKENS['b@example.com']);
    });

    test('switching back while a link is being made ends on the last account', async () => {
        settings = {};
        let release;
        obtainToken.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(TOKENS['a@example.com']))));
        const account = setup();

        account.refresh();
        await new Promise((resolve) => setImmediate(resolve));
        signInAs('b@example.com');
        release();
        await account.settled();

        expect(saved()).toBe(TOKENS['b@example.com']);
        expect(settings[ACCOUNT_KEY]).toBe(fingerprint('b@example.com'));
    });

    test('a removal that is running is waited for, and the token does not come back', async () => {
        let finish;
        operation = new Promise((resolve) => (finish = resolve));
        const account = setup();

        signInAs('b@example.com');
        fs.rmSync(tokenFile);
        finish();
        await account.settled();

        expect(obtainToken).not.toHaveBeenCalled();
        expect(fs.existsSync(tokenFile)).toBe(false);
    });

    test('a slow server does not hold up the RuneLite start', async () => {
        obtainToken.mockImplementation(() => new Promise(() => {}));
        const account = setup();
        email = 'b@example.com';

        await account.refreshBeforeStart();

        expect(saved()).toBe(OLD);
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('linked to before'));
    });
});
