const fs = require('fs');
const os = require('os');
const path = require('path');
const setupAccountsLoader = require('../libs/accounts-loader.js');

describe('saving hardware ID spoofing on one account', () => {
    let dir;
    let file;
    let handlers;

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwid-account-'));
        file = path.join(dir, 'accounts.json');
        fs.writeFileSync(file, JSON.stringify([
            { accountId: 'a1', displayName: 'Alice', profile: 'main' },
            { accountId: 'b1', displayName: 'Bob' }
        ]));
        handlers = {};
        await setupAccountsLoader({
            ipcMain: { handle: (channel, fn) => (handlers[channel] = fn) },
            fs,
            path,
            microbotDir: dir,
            log: { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
        });
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));

    test('writes only that account\'s choice', async () => {
        expect(await handlers['set-hwid-spoof-jagex']({}, 'a1', false)).toEqual({ success: true });
        expect(read()).toEqual([
            { accountId: 'a1', displayName: 'Alice', profile: 'main', hwidSpoof: false },
            { accountId: 'b1', displayName: 'Bob' }
        ]);
    });

    test('refuses anything but on or off, and unknown accounts', async () => {
        expect(await handlers['set-hwid-spoof-jagex']({}, 'a1', 'true')).toEqual({ error: expect.any(String) });
        expect(await handlers['set-hwid-spoof-jagex']({}, 'zz', true)).toEqual({ error: 'Account not found' });
        expect(read()[0].hwidSpoof).toBeUndefined();
    });
});
