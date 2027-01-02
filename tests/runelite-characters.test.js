const EventEmitter = require('events');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const setupRuneliteLoader = require('../libs/runelite-loader');
const setupRuneliteCharacters = require('../libs/runelite-characters');
const { MESSAGES } = require('../libs/runelite-characters');
const accountsLoader = require('../libs/accounts-loader');
const createLaunchQueue = require('../libs/launch-queue');
const { writeCredentialProperties, WRITTEN_KEY } = require('../libs/overwrite-credential-properties');
const { sessionExpired, refreshSession } = require('../libs/jagex-session');

class FakeIpcMain {
    constructor() {
        this.handlers = new Map();
    }

    handle(channel, handler) {
        this.handlers.set(channel, handler);
    }

    invoke(channel, ...args) {
        return this.handlers.get(channel)(null, ...args);
    }
}

const SESSION_A = 'fake-session-aaaaaaaaaaaaaaaa';
const SESSION_B = 'fake-session-bbbbbbbbbbbbbbbb';
const STARTING = 'RuneLite is starting. Microbot++ will be in the sidebar.';

const ACCOUNTS = [
    { accountId: 'char-old', displayName: 'zezima', sessionId: SESSION_A, createdOn: '2026-01-01T00:00:00.000Z', profile: 'default' },
    { accountId: 'char-new', displayName: 'Lynx Titan', sessionId: SESSION_B, createdOn: '2026-11-01T00:00:00.000Z', proxyIp: '203.0.113.7:1080:user:secretpass' },
    { accountId: 'char-dupe', displayName: 'zezima', sessionId: SESSION_A, createdOn: '2025-06-01T00:00:00.000Z' },
    { accountId: 'char-unnamed', sessionId: SESSION_A, createdOn: '2026-05-01T00:00:00.000Z' },
    { accountId: 'char-alpha', displayName: 'Alpha', sessionId: SESSION_A, createdOn: '2026-04-01T00:00:00.000Z', proxyIp: '' }
];

const flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

describe('characters on the Microbot in RuneLite card', () => {
    let dir;
    let home;
    let microbotDir;
    let settingsFile;
    let log;
    let checkSession;
    let peekSession;

    const credentialsFile = () => path.join(home, '.runelite', 'credentials.properties');
    const logged = () => [...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls].map((args) => args.join(' ')).join('\n');
    const writeAccounts = (accounts) => fs.writeFileSync(path.join(microbotDir, 'accounts.json'), JSON.stringify(accounts, null, 2));
    const readAccountsFile = () => JSON.parse(fs.readFileSync(path.join(microbotDir, 'accounts.json'), 'utf8'));
    const readSettings = () => (fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {});
    const writeSettings = (value) => fs.writeFileSync(settingsFile, JSON.stringify(value));
    const launcherWrite = (account) => writeCredentialProperties({ fs, path, homeDir: home, settingsFile, log }, account);
    const foreignFile = (text) => {
        fs.mkdirSync(path.dirname(credentialsFile()), { recursive: true });
        fs.writeFileSync(credentialsFile(), text);
    };

    const launchable = () => {
        const spawn = jest.fn(() => {
            const child = new EventEmitter();
            child.unref = jest.fn();
            child.credentialsAtSpawn = fs.existsSync(credentialsFile()) ? fs.readFileSync(credentialsFile(), 'utf8') : null;
            setImmediate(() => child.emit('spawn'));
            spawn.children.push(child);
            return child;
        });
        spawn.children = [];
        return spawn;
    };

    const setupLoader = (overrides = {}) => {
        const ipcMain = new FakeIpcMain();
        const webContents = { send: jest.fn() };
        const spec = { command: '/home/p/Downloads/RuneLite.AppImage', args: [], source: 'appimage', label: 'RuneLite' };
        const loader = setupRuneliteLoader({
            ipcMain,
            log,
            fs,
            spawn: launchable(),
            auth: null,
            alerts: null,
            axios: {},
            microbotDir,
            downloadsDir: path.join(dir, 'downloads'),
            agentJar: path.join(dir, 'agent.jar'),
            settingsFile,
            finder: { find: () => spec, fromPath: () => spec },
            env: { PATH: '/usr/bin', HOME: home },
            home,
            platform: 'linux',
            checkSession,
            peekSession,
            getWindow: () => ({ isDestroyed: () => false, webContents, isMinimized: () => false, show: jest.fn(), focus: jest.fn() }),
            ...overrides
        });
        return { ipcMain, loader, webContents };
    };

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runelite-characters-'));
        home = path.join(dir, 'home');
        microbotDir = path.join(home, '.microbot');
        fs.mkdirSync(microbotDir, { recursive: true });
        settingsFile = path.join(microbotDir, 'launcher-settings.json');
        log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
        checkSession = jest.fn(async () => ({ ok: true, added: 0, updated: 0 }));
        peekSession = jest.fn(async () => ({ ok: true }));
        writeAccounts(ACCOUNTS);
    });

    afterEach(() => {
        jest.useRealTimers();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    describe('removing all characters', () => {
        test('deletes every account, the login the launcher saved for RuneLite and the chosen character', async () => {
            writeSettings({});
            const { ipcMain } = setupLoader();
            await ipcMain.invoke('runelite-loader:set-character', 'char-new');
            launcherWrite(ACCOUNTS[1]);
            expect(fs.existsSync(credentialsFile())).toBe(true);

            const result = await ipcMain.invoke('runelite-loader:remove-characters');

            expect(result.removed).toBe(4);
            expect(result.error).toBeUndefined();
            expect(result.characters).toEqual([]);
            expect(result.chosen).toBeNull();
            expect(result.missing).toBeNull();
            expect(fs.existsSync(path.join(microbotDir, 'accounts.json'))).toBe(false);
            expect(fs.existsSync(credentialsFile())).toBe(false);
            expect(readSettings().runeliteCharacter).toBeNull();
            expect(logged()).not.toContain(SESSION_B);
        });

        test("keeps a RuneLite login the launcher didn't write", async () => {
            writeSettings({});
            foreignFile('JX_SESSION_ID=someone-elses-session\n');

            const result = await setupLoader().ipcMain.invoke('runelite-loader:remove-characters');

            expect(result.removed).toBe(4);
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe('JX_SESSION_ID=someone-elses-session\n');
        });

        test('works when there are no accounts', async () => {
            fs.rmSync(path.join(microbotDir, 'accounts.json'));

            const result = await setupLoader().ipcMain.invoke('runelite-loader:remove-characters');

            expect(result.removed).toBe(0);
            expect(result.error).toBeUndefined();
        });

        test('waits for a Jagex login that is still open in the browser', async () => {
            const jagexAuth = { authFlowRunning: () => true, startAuthFlow: jest.fn() };

            const result = await setupLoader({ jagexAuth }).ipcMain.invoke('runelite-loader:remove-characters');

            expect(result.error).toBe(MESSAGES.loginOpenRemove);
            expect(readAccountsFile()).toHaveLength(5);
        });

        test('waits while RuneLite is starting so the check cannot write the characters back', async () => {
            writeSettings({});
            let finish;
            checkSession.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
            const { ipcMain } = setupLoader();
            await ipcMain.invoke('runelite-loader:set-character', 'char-new');
            const opening = ipcMain.invoke('runelite-loader:open');
            await flush();

            const result = await ipcMain.invoke('runelite-loader:remove-characters');

            expect(result.error).toBe(MESSAGES.startingRemove);
            expect(readAccountsFile()).toHaveLength(5);
            finish({ ok: true, added: 0, updated: 0 });
            await opening;
            expect((await ipcMain.invoke('runelite-loader:remove-characters')).removed).toBe(4);
        });

        test('drops links to removed accounts, and a proxy that only came from one', async () => {
            writeSettings({ runeliteProxies: { '': '203.0.113.7:1080:user:secretpass', 'char-old': '198.51.100.2:1080' } });

            await setupLoader().ipcMain.invoke('runelite-loader:remove-characters');

            expect(readSettings().runeliteProxies).toEqual({});
        });

        test('says so when accounts.json cannot be removed', async () => {
            const failing = { ...fs, rmSync: jest.fn(() => { const error = new Error('denied'); error.code = 'EACCES'; throw error; }) };

            const result = await setupLoader({ fs: failing }).ipcMain.invoke('runelite-loader:remove-characters');

            expect(result.error).toBe(MESSAGES.notRemoved);
            expect(result.characters).toHaveLength(4);
        });
    });

    describe('the head of a character', () => {
        const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
        const headFile = (id) => path.join(microbotDir, 'heads', `${id}.png`);
        const headsOf = ({ characters }) => Object.fromEntries(characters.map(({ accountId, head }) => [accountId, head]));
        const save = (id, bytes) => {
            fs.mkdirSync(path.dirname(headFile(id)), { recursive: true });
            fs.writeFileSync(headFile(id), bytes);
        };

        test('is the picture the game saved, and nothing for a character it never saw', async () => {
            save('char-old', PNG);
            const { ipcMain } = setupLoader();
            const heads = headsOf(await ipcMain.invoke('runelite-loader:characters'));
            expect(heads['char-old']).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
            expect(heads['char-new']).toBeNull();

            const other = Buffer.concat([PNG, Buffer.from([4])]);
            save('char-old', other);
            expect(headsOf(await ipcMain.invoke('runelite-loader:characters'))['char-old']).toBe(`data:image/png;base64,${other.toString('base64')}`);
            expect(log.warn).not.toHaveBeenCalled();
        });

        test('is left out when the file is not a picture, or too big', async () => {
            save('char-old', 'text');
            save('char-new', Buffer.concat([PNG, Buffer.alloc(300 * 1024)]));
            fs.mkdirSync(headFile('char-alpha'));
            const { ipcMain } = setupLoader();
            expect(Object.values(headsOf(await ipcMain.invoke('runelite-loader:characters'))).filter(Boolean)).toEqual([]);
        });

        test('goes with the character', async () => {
            ['char-old', 'char-new', 'char-alpha'].forEach((id) => save(id, PNG));
            const { ipcMain } = setupLoader();
            await ipcMain.invoke('runelite-loader:remove-character', 'char-new');
            expect(fs.readdirSync(path.join(microbotDir, 'heads')).sort()).toEqual(['char-alpha.png', 'char-old.png']);
            await ipcMain.invoke('runelite-loader:remove-characters');
            expect(fs.readdirSync(path.join(microbotDir, 'heads'))).toEqual([]);
        });
    });

    describe('removing accounts on the Microbot client tab', () => {
        const heads = () => fs.readdirSync(path.join(microbotDir, 'heads')).sort();
        let ipcMain;

        beforeEach(async () => {
            fs.mkdirSync(path.join(microbotDir, 'heads'));
            ['char-old', 'char-new'].forEach((id) => fs.writeFileSync(path.join(microbotDir, 'heads', `${id}.png`), 'picture'));
            ipcMain = new FakeIpcMain();
            await accountsLoader({ fs, path, microbotDir, ipcMain, log });
        });

        test('one account takes its picture with it', async () => {
            expect(await ipcMain.invoke('delete-account', 'char-gone')).toEqual({ error: 'Account not found' });
            expect(heads()).toEqual(['char-new.png', 'char-old.png']);
            expect(await ipcMain.invoke('delete-account', 'char-new')).toEqual({ success: true });
            expect(heads()).toEqual(['char-old.png']);
        });

        test('all accounts take their pictures with them', async () => {
            expect(await ipcMain.invoke('remove-accounts')).toBeUndefined();
            expect(heads()).toEqual([]);
        });

        test('a file that cannot be read is still removed', async () => {
            fs.writeFileSync(path.join(microbotDir, 'accounts.json'), '{ broken');
            expect(await ipcMain.invoke('remove-accounts')).toBeUndefined();
            expect(fs.existsSync(path.join(microbotDir, 'accounts.json'))).toBe(false);
        });
    });

    describe('removing one character', () => {
        const remove = (ipcMain, id) => ipcMain.invoke('runelite-loader:remove-character', id);

        test('deletes only that account, its login for RuneLite, its proxy link and the choice', async () => {
            writeSettings({ runeliteProxies: { 'char-new': '198.51.100.2:1080', 'char-old': '198.51.100.3:1080' } });
            const { ipcMain } = setupLoader();
            await ipcMain.invoke('runelite-loader:set-character', 'char-new');
            launcherWrite(ACCOUNTS[1]);
            const kept = readAccountsFile().filter((account) => account.accountId !== 'char-new');

            const result = await remove(ipcMain, 'char-new');

            expect(result).toMatchObject({ removed: 1, chosen: null, missing: null });
            expect(result.error).toBeUndefined();
            expect(result.characters.map(({ accountId }) => accountId)).not.toContain('char-new');
            expect(result.characters).toHaveLength(3);
            expect(readAccountsFile()).toEqual(kept);
            expect(fs.existsSync(credentialsFile())).toBe(false);
            expect(readSettings()).toMatchObject({ runeliteCharacter: null, runeliteProxies: { 'char-old': '198.51.100.3:1080' } });
        });

        test('leaves the choice and the RuneLite login of another character alone', async () => {
            writeSettings({});
            const { ipcMain } = setupLoader();
            await ipcMain.invoke('runelite-loader:set-character', 'char-new');
            launcherWrite(ACCOUNTS[1]);

            const result = await remove(ipcMain, 'char-old');

            expect(result.chosen).toBe('char-new');
            expect(fs.existsSync(credentialsFile())).toBe(true);
        });

        test('an unknown character removes nothing', async () => {
            const { ipcMain } = setupLoader();
            for (const id of ['char-gone', '', undefined]) expect((await remove(ipcMain, id)).error).toBe(MESSAGES.unknown);
            expect(readAccountsFile()).toHaveLength(5);
        });

        test('waits for an open Jagex login', async () => {
            const { ipcMain } = setupLoader({ jagexAuth: { authFlowRunning: () => true, startAuthFlow: jest.fn() } });
            expect((await remove(ipcMain, 'char-old')).error).toBe(MESSAGES.loginOpenRemove);
            expect(readAccountsFile()).toHaveLength(5);
        });
    });

    describe('the picker list', () => {
        test('is deduplicated by the shared read-accounts code and sorted A-Z like the sidebar', async () => {
            const ipcMain = new FakeIpcMain();
            await accountsLoader({ fs, path, microbotDir, ipcMain, log });
            const sidebar = await ipcMain.invoke('read-accounts');

            const { characters } = await setupLoader().ipcMain.invoke('runelite-loader:characters');

            expect(new Set(characters.map((character) => character.accountId))).toEqual(new Set(sidebar.map((account) => account.accountId)));
            expect(characters.map((character) => character.displayName)).toEqual(['Alpha', 'Lynx Titan', 'Not set', 'zezima']);
            expect(characters.find((character) => character.displayName === 'zezima').accountId).toBe('char-old');
        });

        test('never carries a session id or proxy login to the card', async () => {
            const data = await setupLoader().ipcMain.invoke('runelite-loader:characters');
            const text = JSON.stringify(data);

            expect(text).not.toContain(SESSION_A);
            expect(text).not.toContain(SESSION_B);
            expect(text).not.toContain('secretpass');
            expect(text).not.toContain('user');
            expect(data.characters.find((character) => character.accountId === 'char-new').proxy).toEqual({ host: '203.0.113.7' });
            expect(data.characters.find((character) => character.accountId === 'char-alpha').proxy).toBeNull();
        });

        test('never picked shows the character credentials.properties holds when the launcher knows it', async () => {
            foreignFile('JX_CHARACTER_ID=char-new\nJX_SESSION_ID=whatever\n');

            expect(await setupLoader().ipcMain.invoke('runelite-loader:characters')).toMatchObject({ chosen: 'char-new', picked: false, missing: null });

            foreignFile('JX_CHARACTER_ID=someone-else\n');
            expect(await setupLoader().ipcMain.invoke('runelite-loader:characters')).toMatchObject({ chosen: null, picked: false });
        });

        test('RuneLite without an account is no longer a choice', async () => {
            writeSettings({ launcherMode: 'runelite', runeliteCharacter: 'char-old' });
            const { ipcMain } = setupLoader();

            for (const none of [null, '', undefined]) expect(await ipcMain.invoke('runelite-loader:set-character', none)).toMatchObject({ chosen: 'char-old', error: MESSAGES.unknown });
            expect(readSettings()).toEqual({ launcherMode: 'runelite', runeliteCharacter: 'char-old' });
        });

        test('the only account is the default, also for who last chose No account', async () => {
            writeAccounts([ACCOUNTS[0]]);
            const { ipcMain } = setupLoader();
            for (const settings of [{}, { runeliteCharacter: null }]) {
                writeSettings(settings);
                expect(await ipcMain.invoke('runelite-loader:characters')).toMatchObject({ chosen: 'char-old', picked: true, missing: null });
            }
        });

        test('with several accounts and no choice the member picks', async () => {
            writeSettings({ runeliteCharacter: null });
            expect(await setupLoader().ipcMain.invoke('runelite-loader:characters')).toMatchObject({ chosen: null, picked: true, missing: null });
        });

        describe('proxy links', () => {
            const OWN = '203.0.113.7:1080:user:secretpass';
            const HOME = '198.51.100.2:1080:ana:pw';
            const save = (proxies) => fs.writeFileSync(path.join(microbotDir, 'resource_versions.json'), JSON.stringify({ proxies }));
            const proxyOf = (data, id) => data.proxies.find((proxy) => proxy.id === data.characters.find((character) => character.accountId === id).proxyId)?.location || '';
            const characters = () => setupRuneliteCharacters({
                fs,
                log,
                microbotDir,
                home,
                settingsFile,
                readSettings,
                writeSetting: (key, value) => {
                    writeSettings({ ...readSettings(), [key]: value });
                    return true;
                },
                checkSession
            });

            beforeEach(() => save([{ name: 'Home', address: HOME }]));

            test('every character keeps its own proxy, whichever one is chosen', () => {
                const loader = characters();
                const home = loader.list().proxies.find((proxy) => proxy.name === 'Home').id;
                expect(proxyOf(loader.list(), 'char-new')).toBe('203.0.113.7:1080');

                loader.linkProxy('char-old', home);
                const data = loader.linkProxy('char-new', '');
                expect([proxyOf(data, 'char-old'), proxyOf(data, 'char-new')]).toEqual(['198.51.100.2:1080', '']);
                expect(JSON.stringify(data)).not.toMatch(/secretpass|ana:pw/);

                loader.choose('char-old');
                expect(loader.proxyAddress()).toBe(HOME);
                loader.choose('char-new');
                expect(loader.proxyAddress()).toBe('');
                loader.choose('char-old');
                expect(loader.proxyAddress()).toBe(HOME);
                expect(readAccountsFile().find((account) => account.accountId === 'char-new').proxyIp).toBe(OWN);
            });

            test('the Jagex login of a character is checked through its linked proxy', async () => {
                const loader = characters();
                loader.linkProxy('char-old', loader.list().proxies.find((proxy) => proxy.name === 'Home').id);
                loader.choose('char-old');
                await loader.prepare();
                expect(checkSession.mock.calls[0][0]).toMatchObject({ accountId: 'char-old', proxyIp: HOME });
            });

            test('the single proxy of older versions stays with the character it was chosen for', () => {
                writeSettings({ runeliteCharacter: 'char-old', runeliteProxy: HOME });
                const loader = characters();
                expect(proxyOf(loader.list(), 'char-old')).toBe('198.51.100.2:1080');
                expect(loader.proxyAddress()).toBe(HOME);

                loader.choose('char-alpha');
                expect(loader.proxyAddress()).toBe('');
                expect(readSettings()).toMatchObject({ runeliteProxy: null, runeliteProxies: { 'char-old': HOME } });
                loader.choose('char-old');
                expect(loader.proxyAddress()).toBe(HOME);
            });

            test('the proxy of No account moves to the only account, unless that has its own', async () => {
                for (const old of [{ runeliteProxies: { '': HOME } }, { runeliteProxy: HOME }]) {
                    writeAccounts([ACCOUNTS[0]]);
                    writeSettings({ runeliteCharacter: null, ...old });
                    const loader = characters();
                    expect(proxyOf(loader.list(), 'char-old')).toBe('198.51.100.2:1080');
                    expect(await loader.prepare()).toMatchObject({ ok: true, name: 'zezima' });
                    expect(checkSession.mock.lastCall[0].proxyIp).toBe(HOME);
                    expect(readSettings()).toMatchObject({ runeliteCharacter: 'char-old', runeliteProxies: { 'char-old': HOME } });
                    expect(readSettings().runeliteProxies).not.toHaveProperty(['']);
                }
                writeAccounts([ACCOUNTS[1]]);
                for (const old of [{ runeliteProxies: { '': HOME } }, { runeliteProxy: HOME }, { runeliteProxy: '' }]) {
                    for (const never of [{ runeliteCharacter: null }, {}]) {
                        writeSettings({ ...never, ...old });
                        const loader = characters();
                        expect(loader.proxyAddress()).toBe(OWN);
                        loader.choose('char-new');
                        expect(loader.proxyAddress()).toBe(OWN);
                    }
                }
            });

            test('the proxy also moves to the only account when no account was ever picked', () => {
                writeAccounts([ACCOUNTS[0]]);
                for (const old of [{ runeliteProxies: { '': HOME } }, { runeliteProxy: HOME }]) {
                    writeSettings(old);
                    expect(characters().proxyAddress()).toBe(HOME);
                }
            });

            test('a link follows a Microbot proxy to its new password', () => {
                writeSettings({ runeliteCharacter: 'char-old', runeliteProxies: { 'char-old': HOME } });
                save([{ name: 'Home', address: '198.51.100.2:1080:ana:next', planId: 'plan-1' }]);
                expect(characters().proxyAddress()).toBe('198.51.100.2:1080:ana:next');
            });

            test('another supplier’s proxy at the same address is not swapped in', () => {
                writeSettings({ runeliteCharacter: 'char-old', runeliteProxies: { 'char-old': HOME } });
                save([{ name: 'Other', address: '198.51.100.2:1080:bob:pw' }]);
                expect(characters().proxyAddress()).toBe(HOME);
            });

            test('a linked proxy that was removed from the launcher stays visible while it is used', () => {
                writeSettings({ runeliteCharacter: 'char-old', runeliteProxies: { 'char-old': HOME } });
                save([]);
                const loader = characters();
                expect(proxyOf(loader.list(), 'char-old')).toBe('198.51.100.2:1080');
                expect(loader.proxyAddress()).toBe(HOME);
            });

            test('unknown accounts and proxies are refused', async () => {
                const { ipcMain } = setupLoader();
                expect((await ipcMain.invoke('runelite-loader:link-proxy', 'char-gone', '')).error).toBe(MESSAGES.unknown);
                expect((await ipcMain.invoke('runelite-loader:link-proxy', 'char-old', 'no-such-id')).error).toBe(MESSAGES.unknownProxy);
                expect(readSettings().runeliteProxies).toBeUndefined();
            });
        });

        test('an unknown character is refused and not saved', async () => {
            const result = await setupLoader().ipcMain.invoke('runelite-loader:set-character', 'char-gone');

            expect(result).toMatchObject({ error: 'That character is no longer in the launcher. Add its Jagex account again, or pick another one.' });
            expect(readSettings().runeliteCharacter).toBeUndefined();
        });

        test('a picked character that left accounts.json is reported as missing', async () => {
            writeSettings({ runeliteCharacter: 'char-gone' });

            expect(await setupLoader().ipcMain.invoke('runelite-loader:characters')).toMatchObject({ chosen: null, picked: true, missing: 'char-gone' });
        });

        test('unreadable launcher settings are not overwritten by the choice', async () => {
            fs.writeFileSync(settingsFile, '{ broken');

            const result = await setupLoader().ipcMain.invoke('runelite-loader:set-character', 'char-old');

            expect(result.error).toBe("Couldn't save which character to log in as. Pick it again.");
            expect(fs.readFileSync(settingsFile, 'utf8')).toBe('{ broken');
        });
    });

    describe('never picked: the login RuneLite last used', () => {
        test('the file’s login is checked read-only and credentials.properties is never written or removed', async () => {
            foreignFile('JX_CHARACTER_ID=char-new\nJX_SESSION_ID=file-session\n');
            const accountsBefore = fs.readFileSync(path.join(microbotDir, 'accounts.json'), 'utf8');
            const spawn = launchable();
            const { loader, webContents } = setupLoader({ spawn });

            expect(await loader.openRuneLite()).toEqual({ ok: true, message: STARTING });

            expect(peekSession).toHaveBeenCalledTimes(1);
            expect(peekSession.mock.calls[0][0]).toMatchObject({ accountId: 'char-new', sessionId: 'file-session', proxyIp: '203.0.113.7:1080:user:secretpass' });
            expect(checkSession).not.toHaveBeenCalled();
            expect(webContents.send).toHaveBeenCalledWith('runelite-loader:launch-status', { text: "Checking Lynx Titan's Jagex login..." });
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe('JX_CHARACTER_ID=char-new\nJX_SESSION_ID=file-session\n');
            expect(fs.readFileSync(path.join(microbotDir, 'accounts.json'), 'utf8')).toBe(accountsBefore);
            expect(readSettings()).toEqual({});
            expect(spawn).toHaveBeenCalledTimes(1);
        });

        test('an expired file login asks to log in again and RuneLite does not start', async () => {
            launcherWrite(ACCOUNTS[0]);
            const before = fs.readFileSync(credentialsFile(), 'utf8');
            peekSession.mockResolvedValue({ ok: false, status: 401 });
            const spawn = launchable();

            expect(await setupLoader({ spawn }).loader.openRuneLite()).toEqual({
                ok: false,
                error: MESSAGES.expired('zezima'),
                relogin: true,
                accountId: 'char-old'
            });
            expect(spawn).not.toHaveBeenCalled();
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe(before);
        });

        test('a file login that cannot be checked starts RuneLite as before', async () => {
            launcherWrite(ACCOUNTS[0]);
            peekSession.mockResolvedValue({ ok: false });

            expect(await setupLoader().loader.openRuneLite()).toEqual({ ok: true, message: STARTING });
        });

        test('a file without a session asks to log in again', async () => {
            foreignFile('JX_CHARACTER_ID=char-old\n');

            expect(await setupLoader().loader.openRuneLite()).toMatchObject({ ok: false, relogin: true, accountId: 'char-old' });
            expect(peekSession).not.toHaveBeenCalled();
        });

        test('the read-only check only asks Jagex, through the proxy, and closes the bridge', async () => {
            jest.resetModules();
            const close = jest.fn(async () => {});
            jest.doMock('../libs/login-proxy.js', () => ({
                ...jest.requireActual('../libs/login-proxy.js'),
                startLoginProxy: jest.fn(async () => ({ httpOptions: { proxy: false }, close }))
            }));
            const fresh = require('../libs/jagex-session');
            const expired = Object.assign(new Error('Request failed with status code 401'), { response: { status: 401 } });
            const axios = { get: jest.fn(async () => { throw expired; }) };

            const result = await fresh.peekSession({ axios, log }, 'file-session', '203.0.113.7:1080', { timeoutMs: 15000 });

            expect(result).toEqual({ ok: false, status: 401 });
            expect(fresh.sessionExpired(result)).toBe(true);
            expect(axios.get).toHaveBeenCalledWith('https://auth.jagex.com/game-session/v1/accounts', {
                proxy: false,
                timeout: 15000,
                headers: { Authorization: 'Bearer file-session' }
            });
            expect(close).toHaveBeenCalledTimes(1);
            expect(logged()).not.toContain('file-session');
            axios.get.mockResolvedValue({ data: [] });
            expect(await fresh.peekSession({ axios, log }, 'file-session', '')).toEqual({ ok: true });
            jest.dontMock('../libs/login-proxy.js');
        });

        test('unreadable launcher settings stop the start with a clear message', async () => {
            fs.writeFileSync(settingsFile, '{ broken');
            const spawn = launchable();

            const result = await setupLoader({ spawn }).loader.openRuneLite();

            expect(result).toEqual({ ok: false, error: MESSAGES.settings });
            expect(result.error).toContain("launcher-settings.json) can't be read");
            expect(spawn).not.toHaveBeenCalled();
            expect(fs.readFileSync(settingsFile, 'utf8')).toBe('{ broken');
        });
    });

    describe('Open RuneLite with a character chosen', () => {
        test('checks the session, writes its login owner-only and records it, then starts RuneLite as that character', async () => {
            writeSettings({ runeliteCharacter: 'char-old' });
            const spawn = launchable();
            const { loader, webContents } = setupLoader({ spawn, env: { PATH: '/usr/bin', HOME: home, JX_SESSION_ID: 'inherited-session' } });

            expect(await loader.openRuneLite()).toEqual({ ok: true, message: 'RuneLite is starting as zezima. Microbot++ will be in the sidebar.' });

            expect(checkSession.mock.calls[0][0]).toMatchObject({ accountId: 'char-old', sessionId: SESSION_A });
            expect(webContents.send).toHaveBeenCalledWith('runelite-loader:launch-status', { text: "Checking zezima's Jagex login..." });
            const written = fs.readFileSync(credentialsFile(), 'utf8');
            expect(written).toContain('JX_CHARACTER_ID=char-old\n');
            expect(written).toContain(`JX_SESSION_ID=${SESSION_A}\n`);
            expect(written).toContain('JX_DISPLAY_NAME=zezima\n');
            expect(spawn.children[0].credentialsAtSpawn).toBe(written);
            expect(spawn.mock.calls[0][2].env).toEqual({ PATH: '/usr/bin', HOME: home });
            if (process.platform !== 'win32') expect(fs.statSync(credentialsFile()).mode & 0o777).toBe(0o600);
            expect(readSettings()[WRITTEN_KEY]).toBe(crypto.createHash('sha256').update(written).digest('hex'));
            expect(JSON.stringify(readSettings())).not.toContain(SESSION_A);
            expect(logged()).not.toContain(SESSION_A);
        });

        test('an expired session asks the member to log in again and RuneLite does not start', async () => {
            writeSettings({ runeliteCharacter: 'char-old' });
            launcherWrite(ACCOUNTS[1]);
            const before = fs.readFileSync(credentialsFile(), 'utf8');
            checkSession.mockResolvedValue({ ok: false, status: 401, error: 'Request failed with status code 401' });
            const spawn = launchable();

            const result = await setupLoader({ spawn }).ipcMain.invoke('runelite-loader:open');

            expect(result).toEqual({
                ok: false,
                error: "zezima's Jagex login has expired. Press Log in again, then press Open RuneLite.",
                relogin: true,
                accountId: 'char-old'
            });
            expect(spawn).not.toHaveBeenCalled();
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe(before);
            expect(logged()).not.toContain(SESSION_A);
        });

        test('a character without a session is expired without calling Jagex', async () => {
            writeAccounts([{ accountId: 'char-old', displayName: 'zezima', createdOn: '2026-01-01T00:00:00.000Z' }]);
            writeSettings({ runeliteCharacter: 'char-old' });

            expect(await setupLoader().loader.openRuneLite()).toMatchObject({ ok: false, relogin: true, accountId: 'char-old' });
            expect(checkSession).not.toHaveBeenCalled();
        });

        test('a check that fails says how, with and without a proxy, and nothing starts', async () => {
            checkSession.mockResolvedValue({ ok: false, error: 'getaddrinfo ENOTFOUND auth.jagex.com' });
            const spawn = launchable();

            writeSettings({ runeliteCharacter: 'char-old' });
            expect((await setupLoader({ spawn }).loader.openRuneLite()).error).toBe(
                "Couldn't check zezima's Jagex login. Check your connection, then try again."
            );
            writeSettings({ runeliteCharacter: 'char-new' });
            expect((await setupLoader({ spawn }).loader.openRuneLite()).error).toBe(
                "Couldn't check Lynx Titan's Jagex login through 203.0.113.7. Check that the proxy works, then try again."
            );
            checkSession.mockRejectedValue(new Error('boom'));
            expect((await setupLoader({ spawn }).loader.openRuneLite()).ok).toBe(false);
            checkSession.mockImplementation(() => new Promise(() => {}));
            expect((await setupLoader({ spawn, sessionTimeoutMs: 20 }).loader.openRuneLite()).ok).toBe(false);
            expect(spawn).not.toHaveBeenCalled();
        });

        test('a picked character that left the launcher does not start RuneLite', async () => {
            writeSettings({ runeliteCharacter: 'char-gone' });
            const spawn = launchable();

            expect(await setupLoader({ spawn }).loader.openRuneLite()).toEqual({ ok: false, error: MESSAGES.unknown });
            expect(spawn).not.toHaveBeenCalled();
        });

        test('Find RuneLite… checks after the file is chosen', async () => {
            writeSettings({ runeliteCharacter: 'char-old' });
            checkSession.mockResolvedValue({ ok: false, status: 401 });
            const chosen = path.join(dir, 'RuneLite.AppImage');
            fs.writeFileSync(chosen, '');
            const order = [];
            const dialog = {
                showOpenDialog: jest.fn(async () => {
                    order.push('dialog');
                    return { canceled: false, filePaths: [chosen] };
                })
            };
            const spawn = launchable();
            const { loader, webContents } = setupLoader({ spawn, dialog, finder: undefined });
            webContents.send.mockImplementation((channel) => channel === 'runelite-loader:launch-status' && order.push('checking'));

            expect(await loader.findAndOpen()).toMatchObject({ ok: false, relogin: true, opener: 'open' });
            expect(order).toEqual(['dialog', 'checking']);
            expect(spawn).not.toHaveBeenCalled();
            expect(readSettings().runelitePath).toBe(chosen);
        });
    });

    describe('Open RuneLite without an account chosen', () => {
        const blocked = async (error) => {
            const spawn = launchable();
            expect(await setupLoader({ spawn }).loader.openRuneLite()).toEqual({ ok: false, error });
            expect(spawn).not.toHaveBeenCalled();
            expect(checkSession).not.toHaveBeenCalled();
            expect(peekSession).not.toHaveBeenCalled();
        };

        test('no account in the launcher asks for one and leaves RuneLite’s own login alone', async () => {
            fs.rmSync(path.join(microbotDir, 'accounts.json'));
            foreignFile('JX_CHARACTER_ID=char-old\nJX_SESSION_ID=theirs\n');
            await blocked(MESSAGES.addFirst);
            writeSettings({ runeliteCharacter: null });
            await blocked(MESSAGES.addFirst);
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe('JX_CHARACTER_ID=char-old\nJX_SESSION_ID=theirs\n');
        });

        test('several accounts and none picked, or No account from before, asks to pick one', async () => {
            await blocked(MESSAGES.pickFirst);
            writeSettings({ runeliteCharacter: null });
            await blocked(MESSAGES.pickFirst);
            foreignFile('JX_CHARACTER_ID=someone-else\nJX_SESSION_ID=theirs\n');
            writeSettings({});
            await blocked(MESSAGES.pickFirst);
        });

        test('the only account starts by itself and stays the choice', async () => {
            writeAccounts([ACCOUNTS[0]]);
            writeSettings({ runeliteCharacter: null });

            expect(await setupLoader().loader.openRuneLite()).toEqual({ ok: true, message: 'RuneLite is starting as zezima. Microbot++ will be in the sidebar.' });
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toContain('JX_CHARACTER_ID=char-old\n');
            expect(readSettings().runeliteCharacter).toBe('char-old');
        });
    });

    describe('the login in credentials.properties after removing all accounts', () => {
        const removeAll = async () => expect((await setupLoader().ipcMain.invoke('runelite-loader:remove-characters')).error).toBeUndefined();

        test('removes the login the launcher itself last wrote, even for a character no longer in accounts.json', async () => {
            launcherWrite({ accountId: 'char-deleted', displayName: 'Gone', sessionId: 'live-session' });
            writeSettings({ ...readSettings(), runeliteCharacter: null });

            await removeAll();

            expect(fs.existsSync(credentialsFile())).toBe(false);
            expect(readSettings()[WRITTEN_KEY]).toBeNull();
        });

        test('never deletes a file the launcher did not write, even for a character the launcher knows', async () => {
            writeSettings({ runeliteCharacter: null });
            foreignFile('JX_CHARACTER_ID=char-old\nJX_SESSION_ID=theirs\n');

            await removeAll();
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe('JX_CHARACTER_ID=char-old\nJX_SESSION_ID=theirs\n');
        });

        test('clears a file the launcher wrote before this update, recognised by its own format', async () => {
            launcherWrite(ACCOUNTS[0]);
            writeSettings({ runeliteCharacter: null });

            expect(readSettings()[WRITTEN_KEY]).toBeUndefined();
            await removeAll();
            expect(fs.existsSync(credentialsFile())).toBe(false);
        });

        test('leaves a file RuneLite wrote itself, with its tokens filled in', async () => {
            writeSettings({ runeliteCharacter: null });
            const runeliteFile = [
                '#Do not share this file with anyone',
                '#Fri Nov 21 10:00:00 CET 2026',
                'JX_CHARACTER_ID=char-old',
                'JX_SESSION_ID=theirs',
                'JX_REFRESH_TOKEN=refresh-value',
                'JX_DISPLAY_NAME=zezima',
                'JX_ACCESS_TOKEN=access-value',
                ''
            ].join('\n');
            foreignFile(runeliteFile);

            await removeAll();
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe(runeliteFile);
        });

        test('leaves a Java-written file even with empty tokens', async () => {
            writeSettings({ runeliteCharacter: null });
            const javaFile = [
                '#Do not share this file with anyone',
                '#Sat Nov 21 17:28:19 CET 2026',
                'JX_CHARACTER_ID=char-old',
                'JX_SESSION_ID=theirs',
                'JX_REFRESH_TOKEN=',
                'JX_DISPLAY_NAME=zezima',
                'JX_ACCESS_TOKEN=',
                ''
            ].join('\n');
            foreignFile(javaFile);

            await removeAll();
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toBe(javaFile);
        });

        test('leaves a file that changed since the launcher wrote it', async () => {
            launcherWrite(ACCOUNTS[0]);
            writeSettings({ ...readSettings(), runeliteCharacter: null });
            fs.appendFileSync(credentialsFile(), 'JX_EXTRA=1\n');

            await removeAll();
            expect(fs.existsSync(credentialsFile())).toBe(true);
        });

        test('the Microbot client path records its writes too', async () => {
            const ipcMain = new FakeIpcMain();
            const overwrite = require('../libs/overwrite-credential-properties');
            const homedir = jest.spyOn(os, 'homedir').mockReturnValue(home);
            try {
                await overwrite({ fs, path, ipcMain, log, microbotDir });
                await ipcMain.invoke('overwrite-credential-properties', ACCOUNTS[0]);
            } finally {
                homedir.mockRestore();
            }
            expect(typeof readSettings()[WRITTEN_KEY]).toBe('string');
            writeSettings({ ...readSettings(), runeliteCharacter: null });

            await removeAll();
            expect(fs.existsSync(credentialsFile())).toBe(false);
        });
    });

    describe('the shared launch queue', () => {
        test('a card start waits for a Microbot client start that holds the queue', async () => {
            writeSettings({ runeliteCharacter: 'char-old' });
            const launchQueue = createLaunchQueue();
            let releaseClient;
            const clientDone = launchQueue.run(() => new Promise((resolve) => (releaseClient = resolve)));
            const spawn = launchable();
            const { loader, webContents } = setupLoader({ spawn, launchQueue, credentialsHoldMs: 0 });

            const opening = loader.openRuneLite();
            await flush();
            expect(webContents.send).toHaveBeenCalledWith('runelite-loader:launch-status', { text: 'Waiting for the previous client to finish starting...' });
            expect(checkSession).not.toHaveBeenCalled();
            expect(fs.existsSync(credentialsFile())).toBe(false);

            releaseClient();
            await clientDone;
            expect((await opening).ok).toBe(true);
            expect(spawn).toHaveBeenCalledTimes(1);
        });

        test('a Microbot client start queued after a card start waits out RuneLite reading the file', async () => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
            writeSettings({ runeliteCharacter: 'char-old' });
            const launchQueue = createLaunchQueue();
            const { loader } = setupLoader({ launchQueue, credentialsHoldMs: 20000 });

            expect((await loader.openRuneLite()).ok).toBe(true);
            const client = jest.fn();
            const clientDone = launchQueue.run(client);
            await flush();
            expect(client).not.toHaveBeenCalled();

            jest.advanceTimersByTime(20000);
            await clientDone;
            expect(client).toHaveBeenCalledTimes(1);
        });

        test('a card start that changes nothing does not hold the queue', async () => {
            foreignFile('JX_CHARACTER_ID=char-old\nJX_SESSION_ID=file-session\n');
            const launchQueue = createLaunchQueue();
            const { loader } = setupLoader({ launchQueue, credentialsHoldMs: 60000 });

            expect((await loader.openRuneLite()).ok).toBe(true);
            const client = jest.fn();
            await launchQueue.run(client);
            expect(client).toHaveBeenCalledTimes(1);
        });

        test('the Session Recorder open goes through the queue and stops on an expired session', async () => {
            writeSettings({ runeliteCharacter: 'char-old', sessionRecorder: true });
            checkSession.mockResolvedValue({ ok: false, status: 401 });
            const launchQueue = createLaunchQueue();
            const { loader } = setupLoader({ launchQueue, credentialsHoldMs: 0 });
            const setupSessionRecorder = require('../libs/session-recorder');
            const { STATUS_PREFIX } = require('../libs/session-recorder');
            const ipcMain = new FakeIpcMain();
            const written = [];
            const child = new EventEmitter();
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            child.stdin = { writable: true, write: (text) => written.push(text) };
            const jar = fs.readFileSync(__filename);
            const sha = crypto.createHash('sha256').update(jar).digest('hex');
            setupSessionRecorder({
                ipcMain,
                log,
                fs,
                spawn: () => child,
                directory: dir,
                runelite: { ...loader, javaForTools: async () => '/jdk/bin/java', installedAgentJar: async () => '/agent.jar' },
                auth: {
                    email: () => 'admin@example.com',
                    request: async (config) =>
                        config.path === '/api/loader/recorder/info'
                            ? { data: { version: '1.0.0', sha256: sha, size: jar.length, url: '/api/loader/recorder' } }
                            : { data: jar }
                },
                getWindow: () => null
            });
            await ipcMain.invoke('session-recorder:state');
            await flush();
            child.stdout.emit('data', Buffer.from(STATUS_PREFIX + JSON.stringify({ state: 'ready', message: 'On.', recording: 0, unrecorded: 0 }) + '\n'));

            let releaseClient;
            launchQueue.run(() => new Promise((resolve) => (releaseClient = resolve)));
            const opening = ipcMain.invoke('session-recorder:open');
            await flush();
            expect(checkSession).not.toHaveBeenCalled();
            releaseClient();

            expect(await opening).toMatchObject({ ok: false, relogin: true });
            expect(written).toEqual([]);

            checkSession.mockResolvedValue({ ok: true });
            expect((await ipcMain.invoke('session-recorder:open')).ok).toBe(true);
            expect(written).toEqual(['open\n']);
            expect(fs.readFileSync(credentialsFile(), 'utf8')).toContain('JX_CHARACTER_ID=char-old\n');
        });
    });

    describe('logging in from the card', () => {
        const authWith = (fetched, { error } = {}) => {
            const { mergeAccounts } = jest.requireActual('../libs/oauth-jagex.js');
            const startAuthFlow = jest.fn(async ({ proxy, keepProxies }) => {
                if (error) throw error;
                const fields = keepProxies ? (isNew) => (isNew ? { proxyIp: proxy.proxyIp } : {}) : { proxyIp: proxy.proxyIp };
                const { accounts } = mergeAccounts(readAccountsFile(), fetched, 'fresh-session', '2026-11-21T00:00:00.000Z', fields);
                writeAccounts(accounts);
                return 'Authentication successful.';
            });
            return { startAuthFlow, authFlowRunning: jest.fn(() => false) };
        };

        test('Add Jagex account logs in without a proxy and keeps every existing proxyIp; one new character is selected', async () => {
            const jagexAuth = authWith([
                { accountId: 'char-new', displayName: 'Lynx Titan' },
                { accountId: 'char-woox', displayName: 'Woox' }
            ]);

            const result = await setupLoader({ jagexAuth }).ipcMain.invoke('runelite-loader:login', null);

            expect(jagexAuth.startAuthFlow).toHaveBeenCalledWith({ proxy: { proxyIp: '' }, keepProxies: true });
            const stored = readAccountsFile();
            expect(stored.find((account) => account.accountId === 'char-new').proxyIp).toBe('203.0.113.7:1080:user:secretpass');
            expect(stored.find((account) => account.accountId === 'char-old').proxyIp).toBeUndefined();
            expect(stored.find((account) => account.accountId === 'char-woox').proxyIp).toBe('');
            expect(result).toMatchObject({ added: 1, chosen: 'char-woox', picked: true });
            expect(readSettings().runeliteCharacter).toBe('char-woox');
        });

        test('several new characters are counted and none is picked for the member', async () => {
            const jagexAuth = authWith([
                { accountId: 'char-x', displayName: 'Xenon' },
                { accountId: 'char-y', displayName: 'Yew' }
            ]);

            const result = await setupLoader({ jagexAuth }).ipcMain.invoke('runelite-loader:login', null);

            expect(result).toMatchObject({ added: 2, chosen: null });
            expect(readSettings().runeliteCharacter).toBeUndefined();
        });

        test('Log in again goes through the character’s own proxy, changes no proxy and reports the new session', async () => {
            const jagexAuth = authWith([{ accountId: 'char-new', displayName: 'Lynx Titan' }, { accountId: 'char-alpha', displayName: 'Alpha' }]);

            const result = await setupLoader({ jagexAuth }).ipcMain.invoke('runelite-loader:login', 'char-new');

            expect(jagexAuth.startAuthFlow).toHaveBeenCalledWith({ proxy: { proxyIp: '203.0.113.7:1080:user:secretpass' }, keepProxies: true });
            const stored = readAccountsFile();
            expect(stored.find((account) => account.accountId === 'char-new')).toMatchObject({ proxyIp: '203.0.113.7:1080:user:secretpass', sessionId: 'fresh-session' });
            expect(stored.find((account) => account.accountId === 'char-alpha').proxyIp).toBe('');
            expect(result).toMatchObject({ renewed: true, added: 0 });
            expect(JSON.stringify(result)).not.toContain('fresh-session');
        });

        test('Log in again into a Jagex account without that character is not a renewal and says so', async () => {
            const jagexAuth = authWith([{ accountId: 'char-other', displayName: 'Other' }]);

            expect(await setupLoader({ jagexAuth }).ipcMain.invoke('runelite-loader:login', 'char-old')).toMatchObject({
                renewed: false,
                error: "That login didn't include zezima. Log in to the Jagex account that has zezima."
            });
        });

        test('Log in again for the never-picked file character makes it the choice once renewed', async () => {
            launcherWrite(ACCOUNTS[0]);
            const jagexAuth = authWith([{ accountId: 'char-old', displayName: 'zezima' }]);

            const result = await setupLoader({ jagexAuth }).ipcMain.invoke('runelite-loader:login', 'char-old');

            expect(result).toMatchObject({ renewed: true, chosen: 'char-old', picked: true });
            expect(readSettings().runeliteCharacter).toBe('char-old');
        });

        test('the list says whether the launcher has saved proxies', async () => {
            expect((await setupLoader().ipcMain.invoke('runelite-loader:characters')).proxiesSaved).toBe(true);
            writeAccounts([ACCOUNTS[0]]);
            expect((await setupLoader().ipcMain.invoke('runelite-loader:characters')).proxiesSaved).toBe(false);
            fs.writeFileSync(path.join(microbotDir, 'resource_versions.json'), JSON.stringify({ proxies: [{ name: 'home', address: '198.51.100.2:1080' }] }));
            expect((await setupLoader().ipcMain.invoke('runelite-loader:characters')).proxiesSaved).toBe(true);
        });

        test('a login already open says so and starts nothing', async () => {
            const jagexAuth = authWith([]);
            jagexAuth.authFlowRunning.mockReturnValue(true);

            expect(await setupLoader({ jagexAuth }).ipcMain.invoke('runelite-loader:login', null)).toMatchObject({ error: 'A Jagex login is already open in your browser.' });
            expect(jagexAuth.startAuthFlow).not.toHaveBeenCalled();
        });

        test('a cancelled login reports cancelled, a failed one its message', async () => {
            const cancelled = Object.assign(new Error('Login cancelled.'), { code: 'CANCELLED' });
            expect(await setupLoader({ jagexAuth: authWith([], { error: cancelled }) }).ipcMain.invoke('runelite-loader:login', null)).toMatchObject({ cancelled: true });
            expect(await setupLoader({ jagexAuth: authWith([], { error: new Error('Browser was closed before authentication flow completed.') }) }).ipcMain.invoke('runelite-loader:login', null)).toMatchObject({
                error: 'Browser was closed before authentication flow completed.'
            });
        });
    });

    describe('oauth-jagex keeps proxies for card logins', () => {
        let mergeAccounts;

        beforeAll(() => {
            jest.isolateModules(() => {
                jest.doMock('patchright', () => ({ chromium: {} }));
                jest.doMock('axios', () => ({ get: jest.fn(), post: jest.fn() }));
                jest.doMock('electron-log', () => ({ info: jest.fn(), error: jest.fn(), warn: jest.fn() }));
                ({ mergeAccounts } = require('../libs/oauth-jagex.js'));
            });
        });

        test('fields for new characters only leave existing proxies alone', () => {
            const { accounts } = mergeAccounts(
                [{ accountId: 'a', displayName: 'A', proxyIp: '1.2.3.4:1080', sessionId: 'old' }],
                [{ accountId: 'a', displayName: 'A' }, { accountId: 'b', displayName: 'B' }],
                'new',
                '2026-11-21T00:00:00.000Z',
                (isNew) => (isNew ? { proxyIp: '' } : {})
            );

            expect(accounts).toEqual([
                { accountId: 'a', displayName: 'A', proxyIp: '1.2.3.4:1080', sessionId: 'new' },
                { accountId: 'b', displayName: 'B', proxyIp: '', sessionId: 'new', createdOn: '2026-11-21T00:00:00.000Z' }
            ]);
        });

        test('the sidebar login still sets the proxy on every character it logs in', () => {
            const { accounts } = mergeAccounts(
                [{ accountId: 'a', displayName: 'A', proxyIp: '1.2.3.4:1080', sessionId: 'old' }],
                [{ accountId: 'a', displayName: 'A' }],
                'new',
                '2026-11-21T00:00:00.000Z',
                { proxyIp: '' }
            );

            expect(accounts[0].proxyIp).toBe('');
        });
    });

    describe('credentials file details', () => {
        test('an existing file is tightened to owner-only', () => {
            if (process.platform === 'win32') return;
            fs.mkdirSync(path.dirname(credentialsFile()), { recursive: true });
            fs.writeFileSync(credentialsFile(), 'old\n', { mode: 0o644 });
            fs.chmodSync(credentialsFile(), 0o644);

            launcherWrite(ACCOUNTS[0]);

            expect(fs.statSync(credentialsFile()).mode & 0o777).toBe(0o600);
        });

        test('a chmod EPERM is logged by code and the write still counts', () => {
            const eperm = Object.assign(new Error('operation not permitted, chmod /secret/path'), { code: 'EPERM' });
            const fakeFs = { ...fs, chmodSync: jest.fn(() => { throw eperm; }) };

            expect(() => writeCredentialProperties({ fs: fakeFs, path, homeDir: home, settingsFile, log }, ACCOUNTS[0])).not.toThrow();

            expect(fs.readFileSync(credentialsFile(), 'utf8')).toContain('JX_CHARACTER_ID=char-old\n');
            expect(log.warn).toHaveBeenCalledWith('Could not make credentials.properties owner-only: EPERM');
            expect(typeof readSettings()[WRITTEN_KEY]).toBe('string');
        });

        test('other chmod failures still fail the write', () => {
            const eio = Object.assign(new Error('io'), { code: 'EIO' });
            const fakeFs = { ...fs, chmodSync: () => { throw eio; } };

            expect(() => writeCredentialProperties({ fs: fakeFs, path, homeDir: home }, ACCOUNTS[0])).toThrow('io');
        });
    });

    describe('session check', () => {
        test('401 and 403 are expired, anything else is unchecked', () => {
            expect(sessionExpired({ ok: false, status: 401 })).toBe(true);
            expect(sessionExpired({ ok: false, status: 403 })).toBe(true);
            expect(sessionExpired({ ok: false, status: 500 })).toBe(false);
            expect(sessionExpired({ ok: false })).toBe(false);
        });

        test('the request gets its own timeout, and the proxy bridge closes when it fails', async () => {
            jest.resetModules();
            const close = jest.fn(async () => {});
            jest.doMock('../libs/login-proxy.js', () => ({
                ...jest.requireActual('../libs/login-proxy.js'),
                startLoginProxy: jest.fn(async () => ({ httpOptions: { proxy: false }, close }))
            }));
            const fresh = require('../libs/jagex-session');
            const timedOut = Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' });
            const writeAccountsToFile = jest.fn(async () => {
                throw timedOut;
            });

            await expect(fresh.refreshSession({ writeAccountsToFile, log }, SESSION_B, '203.0.113.7:1080', { timeoutMs: 15000 })).rejects.toThrow('timeout');
            expect(writeAccountsToFile).toHaveBeenCalledWith(SESSION_B, { proxy: false, timeout: 15000 });
            expect(close).toHaveBeenCalledTimes(1);

            const direct = jest.fn(async () => ({ ok: true }));
            await fresh.refreshSession({ writeAccountsToFile: direct, log }, SESSION_A, '', { timeoutMs: 15000 });
            expect(direct).toHaveBeenCalledWith(SESSION_A, { timeout: 15000 });
            jest.dontMock('../libs/login-proxy.js');
        });

        test('Refresh accounts keeps calling it without a timeout', async () => {
            const direct = jest.fn(async () => ({ ok: true }));
            await refreshSession({ writeAccountsToFile: direct, log }, SESSION_A, '');
            expect(direct).toHaveBeenCalledWith(SESSION_A);
        });

        test('the card’s default check uses the account proxy and a request timeout', async () => {
            jest.resetModules();
            const writeAccountsToFile = jest.fn(async () => ({ ok: true }));
            jest.doMock('../libs/oauth-jagex.js', () => ({ writeAccountsToFile }));
            jest.doMock('../libs/login-proxy.js', () => ({
                ...jest.requireActual('../libs/login-proxy.js'),
                startLoginProxy: jest.fn(async () => ({ httpOptions: { proxy: false, marker: 'via-proxy' }, close: async () => {} }))
            }));
            const freshSetup = require('../libs/runelite-characters');
            const settings = { runeliteCharacter: 'char-new' };
            const characters = freshSetup({ fs, log, microbotDir, home, readSettings: () => settings, writeSetting: () => true });

            expect(await characters.prepare()).toMatchObject({ ok: true, touched: true, name: 'Lynx Titan' });
            expect(writeAccountsToFile).toHaveBeenCalledWith(SESSION_B, { proxy: false, marker: 'via-proxy', timeout: 15000 });
            jest.dontMock('../libs/oauth-jagex.js');
            jest.dontMock('../libs/login-proxy.js');
        });
    });

    test('the card reads accounts.json without changing it', async () => {
        const before = fs.readFileSync(path.join(microbotDir, 'accounts.json'), 'utf8');
        const settings = {};
        const characters = setupRuneliteCharacters({
            fs,
            log,
            microbotDir,
            home,
            readSettings: () => settings,
            writeSetting: (key, value) => {
                settings[key] = value;
                return true;
            },
            checkSession
        });

        characters.list();
        characters.choose('char-old');
        await characters.prepare();

        expect(fs.readFileSync(path.join(microbotDir, 'accounts.json'), 'utf8')).toBe(before);
    });
});
