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
        expect(read()[0].launchProxy).toMatch(/^id:/);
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

    describe('proxy references in accounts.json', () => {
        const OWN = '203.0.113.7:1080:ana:pw';
        const writeProps = (props) => fs.writeFileSync(path.join(dir, 'resource_versions.json'), JSON.stringify(props));

        test('saving a proxy stores a reference, and reading the accounts gives the address back', async () => {
            writeProps({ proxies: [{ name: 'Home', address: OWN }] });
            expect(await set('a1', 'launchProxy', OWN)).toEqual({ success: true });
            const raw = fs.readFileSync(file, 'utf8');
            expect(raw).not.toContain('203.0.113.7');
            expect(raw).not.toContain(':pw');
            expect(read()[0].launchProxy).toMatch(/^id:/);
            const view = await handlers['read-accounts']({});
            expect(view.find((a) => a.accountId === 'a1').launchProxy).toBe(OWN);
        });

        test('a proxy removed from the list reads as missing, not as direct', async () => {
            writeProps({ proxies: [{ name: 'Home', address: OWN }] });
            await set('a1', 'launchProxy', OWN);
            writeProps({ proxies: [] });
            const view = await handlers['read-accounts']({});
            expect(view.find((a) => a.accountId === 'a1').launchProxy).toBe('missing');
        });

        test('an old full address is migrated to a reference without losing the choice', async () => {
            writeProps({ proxies: [{ name: 'Home', address: OWN }] });
            fs.writeFileSync(file, JSON.stringify([{ accountId: 'a1', profile: 'default', clientRam: '2g', hwidSpoof: true, launchProxy: OWN }]));
            const result = await handlers['complete-account-setups']({}, {});
            expect(result).toEqual({ success: true, changed: true });
            expect(read()[0].launchProxy).toMatch(/^id:/);
            expect(fs.readFileSync(file, 'utf8')).not.toContain(':pw');
            expect((await handlers['read-accounts']({}))[0].launchProxy).toBe(OWN);
        });

        test('migration stores the login proxy and the saved proxy as references too', async () => {
            writeProps({ proxyip: OWN, proxies: [{ name: 'Home', address: OWN }] });
            fs.writeFileSync(file, JSON.stringify([{ accountId: 'a1' }, { accountId: 'b1', proxyIp: OWN }]));
            await handlers['complete-account-setups']({}, { launchProxy: OWN });
            expect(read().map((a) => a.launchProxy)).toEqual([expect.stringMatching(/^id:/), expect.stringMatching(/^id:/)]);
        });
    });

    test('a profile name for new accounts that is not a plain name falls back to default', async () => {
        fs.writeFileSync(file, JSON.stringify([{ accountId: 'a1' }, { accountId: 'b1' }]));
        await handlers['complete-account-setups']({}, { profile: '--evil -Dx=1' });
        expect(read().map((a) => a.profile)).toEqual(['default', 'default']);
        fs.writeFileSync(file, JSON.stringify([{ accountId: 'a1' }]));
        await handlers['complete-account-setups']({}, { profile: 'Main_2 alt-1' });
        expect(read()[0].profile).toBe('Main_2 alt-1');
    });

});
