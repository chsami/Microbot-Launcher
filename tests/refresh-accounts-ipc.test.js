const fs = require('fs');
const path = require('path');
const os = require('os');

// Hoisted mock with placeholder implementation; actual logic assigned per test.
jest.mock('../libs/oauth-jagex.js', () => ({
    startAuthFlow: jest.fn(),
    writeAccountsToFile: jest.fn()
}));

jest.mock('../libs/login-proxy.js', () => ({
    ...jest.requireActual('../libs/login-proxy.js'),
    startLoginProxy: jest.fn()
}));

let testTempDir; // set in beforeEach
let writeAccountsToFile; // reference to mocked function

describe('refresh-accounts IPC handler', () => {
    let ipcHandlersFn;
    let mockIpcMain;
    let registeredHandlers = {};

    beforeEach(async () => {
        // Fresh temp dir for each test
        testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mbtest-'));
        registeredHandlers = {};
        mockIpcMain = {
            handle: (channel, fn) => {
                registeredHandlers[channel] = fn;
            }
        };

        // Seed accounts.json
        fs.writeFileSync(
            path.join(testTempDir, 'accounts.json'),
            JSON.stringify([
                {
                    accountId: 'acc1',
                    displayName: 'Test Account',
                    sessionId: 'SESSION123',
                    profile: 'default'
                }
            ])
        );

        // Assign mock implementation AFTER tempDir prepared
        ({ writeAccountsToFile } = require('../libs/oauth-jagex.js'));
        writeAccountsToFile.mockImplementation(async (sessionId) => {
            const accountsFile = path.join(testTempDir, 'accounts.json');
            const raw = fs.readFileSync(accountsFile, 'utf8');
            const arr = JSON.parse(raw);
            arr.push({
                accountId: 'acc2',
                displayName: 'Refreshed',
                sessionId,
                profile: 'default'
            });
            fs.writeFileSync(accountsFile, JSON.stringify(arr, null, 2));
            return { ok: true };
        });

        // Load ipc handlers AFTER mock is in place
        ipcHandlersFn = require('../libs/ipc-handlers.js');
        const deps = {
            ipcMain: mockIpcMain,
            axios: {},
            microbotDir: testTempDir,
            packageJson: { version: '1.0.0' },
            path,
            log: { info: jest.fn(), error: jest.fn() },
            dialog: {},
            fs,
            projectDir: path.join(__dirname, '..'),
            app: {}
        };
        await ipcHandlersFn(deps);
    });

    afterEach(() => {
        // Cleanup temp directory recursively
        try {
            if (testTempDir && fs.existsSync(testTempDir)) {
                fs.rmSync(testTempDir, { recursive: true, force: true });
            }
        } catch (e) {
            // Log to console; tests shouldn't fail because cleanup failed.
            // eslint-disable-next-line no-console
            console.warn('Failed to remove temp test directory:', e);
        }
        jest.clearAllMocks();
    });

    test('refresh-accounts adds new accounts using sessionId', async () => {
        const handler = registeredHandlers['refresh-accounts'];
        expect(handler).toBeDefined();
        const result = await handler();
        expect(result.success).toBe(true);
        expect(result.accounts.length).toBe(2);
        const ids = result.accounts.map((a) => a.accountId).sort();
        expect(ids).toEqual(['acc1', 'acc2']);
    });

    test('refresh-accounts refreshes every stored Jagex session', async () => {
        const accountsFile = path.join(testTempDir, 'accounts.json');
        fs.writeFileSync(
            accountsFile,
            JSON.stringify([
                { accountId: 'acc1', displayName: null, sessionId: 'SESSION_A' },
                { accountId: 'acc2', displayName: null, sessionId: 'SESSION_A' },
                { accountId: 'acc3', displayName: null, sessionId: 'SESSION_B' }
            ])
        );
        writeAccountsToFile.mockImplementation(async (sessionId) => {
            const arr = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
            for (const account of arr) {
                if (account.sessionId === sessionId) {
                    account.displayName = `Name-${account.accountId}`;
                }
            }
            fs.writeFileSync(accountsFile, JSON.stringify(arr, null, 2));
            return { ok: true };
        });

        const result = await registeredHandlers['refresh-accounts']();

        expect(writeAccountsToFile.mock.calls).toEqual([
            ['SESSION_A'],
            ['SESSION_B']
        ]);
        expect(result.accounts.map((a) => a.displayName)).toEqual([
            'Name-acc1',
            'Name-acc2',
            'Name-acc3'
        ]);
    });

    test('refresh-accounts updates live sessions and reports an expired one', async () => {
        const accountsFile = path.join(testTempDir, 'accounts.json');
        fs.writeFileSync(
            accountsFile,
            JSON.stringify([
                { accountId: 'acc1', displayName: null, sessionId: 'SESSION_A' },
                { accountId: 'acc2', displayName: null, sessionId: 'SESSION_EXPIRED' },
                { accountId: 'acc3', displayName: null, sessionId: 'SESSION_C' }
            ])
        );
        writeAccountsToFile.mockImplementation(async (sessionId) => {
            if (sessionId === 'SESSION_EXPIRED') {
                return { ok: false, status: 401, error: 'Request failed with status code 401' };
            }
            const arr = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
            for (const account of arr) {
                if (account.sessionId === sessionId) {
                    account.displayName = `Name-${account.accountId}`;
                }
            }
            fs.writeFileSync(accountsFile, JSON.stringify(arr, null, 2));
            return { ok: true };
        });

        const result = await registeredHandlers['refresh-accounts']();

        expect(result.success).toBe(true);
        expect(result.failedSessions).toBe(1);
        expect(result.warning).toMatch(/1 of 3 Jagex session/);
        expect(result.accounts.map((a) => a.displayName)).toEqual([
            'Name-acc1',
            null,
            'Name-acc3'
        ]);
    });

    test('refresh-accounts returns an error when every session fails', async () => {
        writeAccountsToFile.mockResolvedValue({ ok: false, status: 401 });

        const result = await registeredHandlers['refresh-accounts']();

        expect(result.success).toBeUndefined();
        expect(result.failedSessions).toBe(1);
        expect(result.error).toMatch(/log in again/);
    });

    test('refresh-accounts errors when accounts.json missing', async () => {
        fs.unlinkSync(path.join(testTempDir, 'accounts.json'));
        const handler = registeredHandlers['refresh-accounts'];
        const result = await handler();
        expect(result.error).toMatch(/does not exist/);
    });

    test('refresh-accounts contacts Jagex through the proxy when one is set', async () => {
        const { startLoginProxy } = require('../libs/login-proxy.js');
        const loginProxy = { httpOptions: { proxy: false }, close: jest.fn(async () => {}) };
        startLoginProxy.mockResolvedValue(loginProxy);

        const result = await registeredHandlers['refresh-accounts']({}, { proxyIp: '1.2.3.4:1080:bob:hunter2' });

        expect(result.success).toBe(true);
        expect(startLoginProxy).toHaveBeenCalledWith('socks5://bob:hunter2@1.2.3.4:1080');
        expect(writeAccountsToFile).toHaveBeenCalledWith('SESSION123', loginProxy.httpOptions);
        expect(loginProxy.close).toHaveBeenCalled();
    });

    test('refresh-accounts does not fall back to a direct connection when the proxy cannot start', async () => {
        const { startLoginProxy } = require('../libs/login-proxy.js');
        startLoginProxy.mockRejectedValue(new Error('Unsupported proxy type "file".'));

        const result = await registeredHandlers['refresh-accounts']({}, { proxyIp: 'file:///etc/passwd' });

        expect(result.error).toMatch(/could not be refreshed/);
        expect(writeAccountsToFile).not.toHaveBeenCalled();
    });

    test('refresh-accounts refreshes each session through the proxy it was logged in with', async () => {
        const { startLoginProxy } = require('../libs/login-proxy.js');
        const bridges = [];
        startLoginProxy.mockImplementation(async (uri) => {
            const bridge = { uri, httpOptions: { via: uri }, close: jest.fn(async () => {}) };
            bridges.push(bridge);
            return bridge;
        });
        fs.writeFileSync(
            path.join(testTempDir, 'accounts.json'),
            JSON.stringify([
                { accountId: 'a1', sessionId: 'SESSION_A', proxyIp: '1.1.1.1:1080:alice:pw' },
                { accountId: 'a2', sessionId: 'SESSION_A', proxyIp: '1.1.1.1:1080:alice:pw' },
                { accountId: 'b1', sessionId: 'SESSION_B', proxyIp: '2.2.2.2:1080' },
                { accountId: 'c1', sessionId: 'SESSION_C', proxyIp: '' },
                { accountId: 'd1', sessionId: 'SESSION_D' }
            ])
        );
        writeAccountsToFile.mockResolvedValue({ ok: true });

        const result = await registeredHandlers['refresh-accounts']({}, { proxyIp: '3.3.3.3:1080' });

        expect(result.success).toBe(true);
        expect(writeAccountsToFile.mock.calls).toEqual([
            ['SESSION_A', { via: 'socks5://alice:pw@1.1.1.1:1080' }],
            ['SESSION_B', { via: 'socks5://2.2.2.2:1080' }],
            ['SESSION_C'],
            ['SESSION_D', { via: 'socks5://3.3.3.3:1080' }]
        ]);
        expect(bridges.every((bridge) => bridge.close.mock.calls.length === 1)).toBe(true);
    });

    test("refresh-accounts uses the account's own proxy for a session logged in without one, never the real IP behind it", async () => {
        const { startLoginProxy } = require('../libs/login-proxy.js');
        startLoginProxy.mockImplementation(async (uri) => ({ httpOptions: { via: uri }, close: jest.fn(async () => {}) }));
        const props = { proxies: [{ name: 'Home', address: '4.4.4.4:1080' }] };
        fs.writeFileSync(path.join(testTempDir, 'resource_versions.json'), JSON.stringify(props));
        const ref = require('../libs/proxy-choices.js')({ fs, path, microbotDir: testTempDir }).proxyRef('4.4.4.4:1080', props);
        fs.writeFileSync(
            path.join(testTempDir, 'accounts.json'),
            JSON.stringify([
                { accountId: 'e1', sessionId: 'SESSION_E', proxyIp: '', launchProxy: ref },
                { accountId: 'f1', sessionId: 'SESSION_F', proxyIp: '', launchProxy: 'none' }
            ])
        );
        writeAccountsToFile.mockResolvedValue({ ok: true });

        await registeredHandlers['refresh-accounts']({}, { proxyIp: '' });

        expect(writeAccountsToFile.mock.calls).toEqual([['SESSION_E', { via: 'socks5://4.4.4.4:1080' }], ['SESSION_F']]);
    });

    test('refresh-accounts skips a session whose saved proxy was removed instead of refreshing it from the real IP', async () => {
        fs.writeFileSync(path.join(testTempDir, 'resource_versions.json'), JSON.stringify({ proxies: [] }));
        fs.writeFileSync(
            path.join(testTempDir, 'accounts.json'),
            JSON.stringify([
                { accountId: 'g1', displayName: 'Account G', sessionId: 'SESSION_G', proxyIp: '', launchProxy: 'id:AAAAAAAAAAAAAAAAAAAAAA' },
                { accountId: 'h1', sessionId: 'SESSION_H', launchProxy: 'none' }
            ])
        );
        writeAccountsToFile.mockResolvedValue({ ok: true });

        const result = await registeredHandlers['refresh-accounts']({}, { proxyIp: '' });

        expect(writeAccountsToFile.mock.calls).toEqual([['SESSION_H']]);
        // reported apart from sessions that failed, naming the account
        expect(result.failedSessions).toBe(0);
        expect(result.skippedSessions).toBe(1);
        expect(result.warning).toContain('Not refreshed because their proxy was removed: Account G.');
    });

    test('refresh-accounts hands back accounts with their saved proxies resolved, never raw references', async () => {
        const props = { proxies: [{ name: 'Home', address: '4.4.4.4:1080' }] };
        fs.writeFileSync(path.join(testTempDir, 'resource_versions.json'), JSON.stringify(props));
        const ref = require('../libs/proxy-choices.js')({ fs, path, microbotDir: testTempDir }).proxyRef('4.4.4.4:1080', props);
        fs.writeFileSync(path.join(testTempDir, 'accounts.json'), JSON.stringify([{ accountId: 'e1', sessionId: 'SESSION_E', proxyIp: '1.1.1.1:1080', launchProxy: ref }]));
        const { startLoginProxy } = require('../libs/login-proxy.js');
        startLoginProxy.mockImplementation(async (uri) => ({ httpOptions: { via: uri }, close: jest.fn(async () => {}) }));
        writeAccountsToFile.mockResolvedValue({ ok: true });

        const result = await registeredHandlers['refresh-accounts']({}, { proxyIp: '' });

        expect(result.accounts[0].launchProxy).toBe('4.4.4.4:1080');
    });

    test('refresh-accounts looks at every character of a session, not only the first one', async () => {
        const { startLoginProxy } = require('../libs/login-proxy.js');
        startLoginProxy.mockImplementation(async (uri) => ({ httpOptions: { via: uri }, close: jest.fn(async () => {}) }));
        const props = { proxies: [{ name: 'Home', address: '4.4.4.4:1080' }] };
        fs.writeFileSync(path.join(testTempDir, 'resource_versions.json'), JSON.stringify(props));
        const ref = require('../libs/proxy-choices.js')({ fs, path, microbotDir: testTempDir }).proxyRef('4.4.4.4:1080', props);
        fs.writeFileSync(
            path.join(testTempDir, 'accounts.json'),
            JSON.stringify([
                { accountId: 'j1', sessionId: 'SESSION_J', proxyIp: '', launchProxy: 'none' },
                { accountId: 'j2', sessionId: 'SESSION_J', proxyIp: '', launchProxy: ref }
            ])
        );
        writeAccountsToFile.mockResolvedValue({ ok: true });

        await registeredHandlers['refresh-accounts']({}, { proxyIp: '' });

        expect(writeAccountsToFile.mock.calls).toEqual([['SESSION_J', { via: 'socks5://4.4.4.4:1080' }]]);
    });

    test('refresh-accounts keeps refreshing other sessions when one stored proxy cannot start', async () => {
        const { startLoginProxy } = require('../libs/login-proxy.js');
        startLoginProxy.mockImplementation(async (uri) => {
            if (uri.startsWith('file:')) throw new Error('Unsupported proxy type "file".');
            return { httpOptions: { via: uri }, close: jest.fn(async () => {}) };
        });
        fs.writeFileSync(
            path.join(testTempDir, 'accounts.json'),
            JSON.stringify([
                { accountId: 'a1', sessionId: 'SESSION_A', proxyIp: 'file:///etc/passwd' },
                { accountId: 'b1', sessionId: 'SESSION_B', proxyIp: '2.2.2.2:1080' }
            ])
        );
        writeAccountsToFile.mockResolvedValue({ ok: true });

        const result = await registeredHandlers['refresh-accounts']({}, { proxyIp: '' });

        expect(result.success).toBe(true);
        expect(result.failedSessions).toBe(1);
        expect(writeAccountsToFile.mock.calls).toEqual([['SESSION_B', { via: 'socks5://2.2.2.2:1080' }]]);
    });

    test('refresh-accounts connects directly when no proxy is set', async () => {
        const { startLoginProxy } = require('../libs/login-proxy.js');

        const result = await registeredHandlers['refresh-accounts']({}, { proxyIp: '' });

        expect(result.success).toBe(true);
        expect(startLoginProxy).not.toHaveBeenCalled();
    });
});
