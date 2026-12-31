const fs = require('fs');
const os = require('os');
const path = require('path');
const setupOrderedAccounts = require('../libs/ordered-accounts');

const LOGIN = 'mb-0123456789abcdef0123';
const proxy = { host: `${LOGIN}.proxy.example.com`, port: 1080, username: LOGIN, password: 'pw' };
const ADDRESS = `${proxy.host}:1080:${LOGIN}:pw`;

describe('ordered-accounts:sync', () => {
    let dir;
    let sync;
    let request;
    let write;
    let email;
    const stateFile = () => path.join(dir, 'ordered-accounts.json');

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ordered-'));
        email = 'me@example.com';
        request = jest.fn();
        write = jest.fn().mockResolvedValue({ ok: true, added: 1, updated: 0 });
        const log = { warn: jest.fn(), info: jest.fn(), error: jest.fn() };
        const ipcMain = { handle: (_name, fn) => { sync = fn; } };
        setupOrderedAccounts({ ipcMain, log, fs, auth: { email: () => email, request }, writeAccountsToFile: write, stateFile: stateFile() });
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const offer = (...accounts) => request.mockResolvedValue({ data: { accounts } });

    test('adds an account once, through its proxy, and only sets the proxy when it is new', async () => {
        offer({ id: 'o-1', sessionId: 's1', onProxy: true, proxy });
        expect(await sync()).toEqual({ added: 1, expired: 0 });
        expect(await sync()).toEqual({ added: 0, expired: 0 });

        expect(write).toHaveBeenCalledTimes(1);
        const [sessionId, httpOptions, fields] = write.mock.calls[0];
        expect(sessionId).toBe('s1');
        expect(httpOptions.httpsAgent).toBeDefined();
        expect(fields(true)).toEqual({ proxyIp: ADDRESS });
        expect(fields(false)).toEqual({});
        expect(fs.readFileSync(stateFile(), 'utf8')).not.toContain('s1');
    });

    test('never signs in without the proxy an account was made on', async () => {
        offer({ id: 'o-1', sessionId: 's1', onProxy: true, proxy: null });
        expect(await sync()).toEqual({ added: 0, expired: 0 });
        expect(write).not.toHaveBeenCalled();

        offer({ id: 'o-1', sessionId: 's1', onProxy: true, proxy });
        expect((await sync()).added).toBe(1);
    });

    test('an ended sign-in is reported once, a network problem is tried again', async () => {
        offer({ id: 'o-1', sessionId: 's1', onProxy: false, proxy: null }, { id: 'o-2', sessionId: 's2', onProxy: false, proxy: null });
        write.mockImplementation(async (id) => (id === 's1' ? { ok: false, status: 401 } : { ok: false, error: 'ECONNRESET' }));
        expect(await sync()).toEqual({ added: 0, expired: 1 });
        write.mockClear();
        write.mockResolvedValue({ ok: true, added: 1 });
        expect(await sync()).toEqual({ added: 1, expired: 0 });
        expect(write.mock.calls.map(([id]) => id)).toEqual(['s2']);
    });

    test('a proxy without a login is a proxy, half a login is not', async () => {
        offer({ id: 'created-1', sessionId: 's1', onProxy: true, proxy: { host: '198.51.100.7', port: 1080, username: 'me', password: null } });
        expect((await sync()).added).toBe(0);
        offer({ id: 'created-1', sessionId: 's1', onProxy: true, proxy: { host: '198.51.100.7', port: 1080, username: null, password: null } });
        expect((await sync()).added).toBe(1);
        const [, httpOptions, fields] = write.mock.calls[0];
        expect(httpOptions.httpsAgent).toBeDefined();
        expect(fields(true)).toEqual({ proxyIp: '198.51.100.7:1080' });
    });

    test('remembers which accounts could not be added', async () => {
        offer({ id: 'created-1', sessionId: 's1', onProxy: false, proxy: null }, { id: 'created-2', sessionId: 's2', onProxy: false, proxy: null });
        write.mockImplementation(async (id) => (id === 's1' ? { ok: false, status: 401 } : { ok: true, added: 1 }));
        await sync();
        expect(JSON.parse(fs.readFileSync(stateFile(), 'utf8'))).toEqual({ handled: ['created-1', 'created-2'], expired: ['created-1'] });
    });

    test('does nothing when signed out or offline, and runs once at a time', async () => {
        email = null;
        await sync();
        expect(request).not.toHaveBeenCalled();
        email = 'me@example.com';
        request.mockRejectedValue(new Error('ECONNRESET'));
        expect(await sync()).toEqual({ added: 0, expired: 0 });
        offer({ id: 'o-1', sessionId: 's1', onProxy: false, proxy: null });
        await Promise.all([sync(), sync()]);
        expect(write).toHaveBeenCalledTimes(1);
    });
});
