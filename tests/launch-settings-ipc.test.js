const fs = require('fs');
const os = require('os');
const path = require('path');
const setupAccountsLoader = require('../libs/accounts-loader.js');

describe('saving RAM or a launch proxy on one account', () => {
    let dir;
    let file;
    let handlers;

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-settings-'));
        file = path.join(dir, 'accounts.json');
        fs.writeFileSync(file, JSON.stringify([{ accountId: 'a1', proxyIp: '' }, { accountId: 'b1' }]));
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
    const set = (...args) => handlers['set-launch-setting-jagex']({}, ...args);

    test('saves and clears RAM, direct and a proxy on that account only', async () => {
        expect(await set('a1', 'clientRam', '4g')).toEqual({ success: true });
        expect(await set('a1', 'launchProxy', 'none')).toEqual({ success: true });
        expect(read()).toEqual([{ accountId: 'a1', proxyIp: '', clientRam: '4g', launchProxy: 'none' }, { accountId: 'b1' }]);
        expect(await set('a1', 'launchProxy', '203.0.113.7:1080:ana:pw')).toEqual({ success: true });
        expect(read()[0].launchProxy).toBe('203.0.113.7:1080:ana:pw');
        await set('a1', 'clientRam', null);
        await set('a1', 'launchProxy', null);
        expect(read()).toEqual([{ accountId: 'a1', proxyIp: '' }, { accountId: 'b1' }]);
    });

    test('refuses other fields, bad RAM, a proxy that does not parse, or an unknown account', async () => {
        expect((await set('a1', 'proxyIp', 'none')).error).toBeTruthy();
        expect((await set('a1', 'clientRam', 'lots')).error).toBeTruthy();
        expect((await set('a1', 'launchProxy', 'not a proxy')).error).toBeTruthy();
        expect((await set('a1', 'launchProxy', '')).error).toBeTruthy();
        expect((await set('zz', 'clientRam', '4g')).error).toBe('Account not found');
        expect(read()).toEqual([{ accountId: 'a1', proxyIp: '' }, { accountId: 'b1' }]);
    });

    test('migration is done once: a second run changes nothing', async () => {
        const defaults = { profile: 'default', clientRam: '2g', hwidSpoof: false, launchProxy: 'none' };
        expect(await handlers['complete-account-setups']({}, defaults)).toEqual({ success: true, changed: true });
        const once = fs.readFileSync(file, 'utf8');
        expect(await handlers['complete-account-setups']({}, { ...defaults, clientRam: '8g' })).toEqual({ success: true, changed: false });
        expect(fs.readFileSync(file, 'utf8')).toBe(once);
    });

    test('a damaged accounts file is reported and left as it is', async () => {
        fs.writeFileSync(file, '[{"accountId": "a1",');
        const result = await handlers['complete-account-setups']({}, {});
        expect(result.error).toBeTruthy();
        expect(fs.readFileSync(file, 'utf8')).toBe('[{"accountId": "a1",');
    });
});
