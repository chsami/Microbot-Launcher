const fs = require('fs');
const os = require('os');
const path = require('path');
const setupMassImport = require('../libs/mass-import');
const { mergeAccounts } = require('../libs/oauth-jagex');
const { completeAccountSetups } = require('../libs/accounts-loader');
const { MESSAGES } = setupMassImport;

const AMS = '203.0.113.7:1080:user:secretpass';
const FRA = '203.0.113.8:1080:user:otherpass';

describe('logging in to the rows of an import list', () => {
    let dir;
    let auth;
    let handlers;
    let setUpAdded;
    let focusWindow;
    let log;
    let characters;

    const accountsFile = () => path.join(dir, 'accounts.json');
    const readAccounts = () => (fs.existsSync(accountsFile()) ? JSON.parse(fs.readFileSync(accountsFile(), 'utf8')) : []);
    const writeProperties = (value) => fs.writeFileSync(path.join(dir, 'resource_versions.json'), JSON.stringify(value));
    const login = (row) => handlers['mass-import:login'](null, { proxyId: '', profile: 'default', ram: '1g', mode: '', build: '', ...row });
    const proxyId = (name) => handlers['mass-import:options']().proxies.find((proxy) => proxy.name === name).id;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-import-'));
        handlers = {};
        characters = [{ accountId: 'c1', displayName: 'One' }, { accountId: 'c2', displayName: 'Two' }];
        let session = 0;
        // stands in for the Jagex login, and merges the accounts the way the real one does
        auth = {
            authFlowRunning: jest.fn(() => false),
            startAuthFlow: jest.fn(async ({ proxy, newAccountFields }) => {
                const fields = (isNew) => (isNew ? { proxyIp: proxy.proxyIp, ...newAccountFields } : {});
                fs.writeFileSync(accountsFile(), JSON.stringify(mergeAccounts(readAccounts(), characters, `s${++session}`, 'now', fields).accounts));
            })
        };
        setUpAdded = jest.fn(() => '');
        focusWindow = jest.fn();
        log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
        writeProperties({ proxies: [{ name: 'Amsterdam', address: AMS }, { name: 'Frankfurt', address: FRA }], proxyip: FRA, client_ram: '2g' });
        setupMassImport({ ipcMain: { handle: (channel, handler) => (handlers[channel] = handler) }, fs, path, microbotDir: dir, log, jagexAuth: auth, setUpAdded, focusWindow });
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    test('the screen gets proxy names and ids, never a proxy login', () => {
        const options = handlers['mass-import:options']();
        expect(options.proxies.map(({ name }) => name)).toEqual(['Amsterdam', 'Frankfurt']);
        expect(options.defaults).toEqual({ profile: 'default', ram: '2g' });
        expect(JSON.stringify(options)).not.toMatch(/secretpass|otherpass|user/);
    });

    test('new characters start with the proxy, profile and RAM of their row', async () => {
        const id = proxyId('Amsterdam');
        const result = await login({ proxyId: id, profile: 'Bossing', ram: '4g', mode: 'ironman', build: 'main' });

        expect(result).toEqual({ ok: true, added: ['One', 'Two'], renewed: [] });
        expect(auth.startAuthFlow.mock.calls[0][0]).toMatchObject({ proxy: { proxyIp: AMS }, keepProxies: true });
        expect(readAccounts()[0]).toMatchObject({ proxyIp: AMS, profile: 'Bossing', clientRam: '4g', launchProxy: `id:${id}` });
        expect(setUpAdded).toHaveBeenCalledWith(['c1', 'c2'], { proxyId: id, mode: 'ironman', build: 'main' });
    });

    test('a row on the own IP stays direct, whatever proxy the account used last has', async () => {
        await login({});
        const accounts = readAccounts();
        completeAccountSetups(accounts, { launchProxy: FRA });
        expect(accounts[0]).toMatchObject({ proxyIp: '', launchProxy: 'none' });
    });

    test('characters already in the launcher keep their setup and only get a new login', async () => {
        fs.writeFileSync(accountsFile(), JSON.stringify([{ accountId: 'c1', displayName: 'One', sessionId: 'old', proxyIp: FRA, profile: 'Mine', launchProxy: 'none' }]));
        const result = await login({ proxyId: proxyId('Amsterdam'), profile: 'Bossing' });

        expect(result).toMatchObject({ added: ['Two'], renewed: ['One'] });
        expect(readAccounts()[0]).toMatchObject({ sessionId: 's1', proxyIp: FRA, profile: 'Mine', launchProxy: 'none' });
        expect(setUpAdded.mock.calls[0][0]).toEqual(['c2']);
    });

    test('a proxy that is gone never falls back to the own IP', async () => {
        for (const gone of ['nope', null, undefined]) expect(await login({ proxyId: gone })).toEqual({ error: MESSAGES.unknownProxy });
        fs.writeFileSync(path.join(dir, 'resource_versions.json'), '{ broken "secretpass"');
        expect(await login({})).toEqual({ error: MESSAGES.settings });
        expect(auth.startAuthFlow).not.toHaveBeenCalled();
        expect(JSON.stringify(log.warn.mock.calls)).not.toContain('secretpass');
    });

    test('a setup the launcher does not know is refused before the login', async () => {
        for (const wrong of [{ mode: 'x' }, { build: 'x' }, { ram: 'lots' }, { profile: 'a\nb' }]) expect(await login(wrong)).toEqual({ error: MESSAGES.unknownSetup });
        expect(auth.startAuthFlow).not.toHaveBeenCalled();
    });

    test('the default profile is left to the launcher, which can keep the old login\'s profile', async () => {
        await login({ profile: 'default' });
        expect(readAccounts()[0]).not.toHaveProperty('profile');
    });

    test('a cancelled, failed or second login is told apart', async () => {
        auth.startAuthFlow.mockRejectedValueOnce(Object.assign(new Error('Login cancelled.'), { code: 'CANCELLED' }));
        expect(await login({})).toEqual({ cancelled: true });
        auth.startAuthFlow.mockRejectedValueOnce(new Error('proxy down'));
        expect(await login({})).toEqual({ error: 'proxy down' });
        auth.authFlowRunning.mockReturnValue(true);
        expect(await login({})).toEqual({ error: MESSAGES.loginOpen });
    });

    test('the launcher comes to the front after the last row only', async () => {
        await login({});
        expect(focusWindow).not.toHaveBeenCalled();
        await login({ last: true });
        expect(focusWindow).toHaveBeenCalledTimes(1);
    });

    test('accounts that were added stay added when their type could not be saved', async () => {
        setUpAdded.mockReturnValue('no');
        expect(await login({ mode: 'ironman' })).toMatchObject({ ok: true, added: ['One', 'Two'], note: MESSAGES.notSetUp });
    });
});
