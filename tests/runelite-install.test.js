const crypto = require('crypto');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const makeRuneliteInstaller = require('../libs/runelite-install');
const { settingsPathFor, parseInstallLocation, KNOWN_RELEASE, ASSETS } = makeRuneliteInstaller;

const BODY = Buffer.from('a RuneLite installer');
const SHA = crypto.createHash('sha256').update(BODY).digest('hex');
const LATEST = 'https://api.github.com/repos/runelite/launcher/releases/latest';
const DOWNLOADS = 'https://github.com/runelite/launcher/releases/download/';

describe('runelite-install', () => {
    let dir;
    let log;
    let release;
    let axios;
    let commands;
    let onCommand;

    const make = (platform, arch = 'x64', overrides = {}) =>
        makeRuneliteInstaller({
            fs,
            log,
            axios,
            platform,
            arch,
            env: { LOCALAPPDATA: 'C:\\Users\\p\\AppData\\Local' },
            home: path.join(dir, 'home'),
            microbotDir: path.join(dir, '.microbot'),
            spawn: (command, args) => {
                const child = new EventEmitter();
                child.stdout = new EventEmitter();
                child.kill = jest.fn();
                commands.push([path.basename(command), ...args]);
                setImmediate(() => {
                    const { code = 0, stdout = '' } = onCommand(path.basename(command), args) || {};
                    if (stdout) child.stdout.emit('data', Buffer.from(stdout));
                    child.emit('close', code);
                });
                return child;
            },
            ...overrides
        });

    const releaseOf = (name, changes = {}) => ({
        assets: [{ name, size: BODY.length, digest: `sha256:${SHA}`, browser_download_url: `${DOWNLOADS}9.9.9/${name}`, ...changes }]
    });

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runelite-install-'));
        log = { info: jest.fn(), warn: jest.fn() };
        commands = [];
        onCommand = () => {};
        axios = {
            get: jest.fn(async (url) => {
                if (url === LATEST) {
                    if (release instanceof Error) throw release;
                    return { data: release };
                }
                return { headers: { 'content-length': String(BODY.length) }, data: Readable.from([BODY]) };
            })
        };
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    test('Linux gets a runnable AppImage where the launcher and the agent look', async () => {
        release = releaseOf('RuneLite.AppImage');
        const progress = [];

        const file = await make('linux').install((text) => progress.push(text));

        expect(file).toBe(path.join(dir, 'home', 'Applications', 'RuneLite.AppImage'));
        expect(fs.readFileSync(file)).toEqual(BODY);
        if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o755);
        expect(progress).toEqual(['Downloading RuneLite...', 'Downloading RuneLite... 100%', 'Installing RuneLite...']);
        expect(fs.readdirSync(path.join(dir, '.microbot'))).toEqual([]);
    });

    test('Windows runs the official installer without showing a window', async () => {
        release = releaseOf('RuneLiteSetup.exe');
        const exe = 'C:\\Users\\p\\AppData\\Local\\RuneLite\\RuneLite.exe';
        const installer = make('win32', 'x64', { fs: { ...fs, existsSync: (file) => file === exe || fs.existsSync(file) } });

        expect(await installer.install()).toBe(exe);
        expect(commands).toEqual([
            ['RuneLiteSetup.exe', '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', '/DIR=C:\\Users\\p\\AppData\\Local\\RuneLite']
        ]);
    });

    test('an installer that fails or leaves nothing behind is an error', async () => {
        release = releaseOf('RuneLiteSetup.exe');
        onCommand = () => ({ code: 5 });
        await expect(make('win32').install()).rejects.toThrow('RuneLiteSetup.exe exited with code 5');
        onCommand = () => ({ code: 0 });
        await expect(make('win32').install()).rejects.toThrow('left no RuneLite');
        expect(fs.readdirSync(path.join(dir, '.microbot'))).toEqual([]);
    });

    test("macOS falls back to the user's own Applications folder and always closes the disk image", async () => {
        release = releaseOf('RuneLite-aarch64.dmg');
        onCommand = (command, args) => {
            if (command !== 'ditto') return { code: 0 };
            const target = args[2];
            if (!target.startsWith(path.join(dir, 'home'))) return { code: 1 };
            fs.mkdirSync(target, { recursive: true });
            return { code: 0 };
        };

        const installer = make('darwin', 'arm64', { fs: { ...fs, mkdirSync: (target, options) => target === '/Applications' || fs.mkdirSync(target, options) } });

        expect(await installer.install()).toBe(path.join(dir, 'home', 'Applications', 'RuneLite.app'));
        expect(fs.readdirSync(path.join(dir, 'home', 'Applications'))).toEqual(['RuneLite.app']);
        expect(commands.map(([command, verb]) => (command === 'hdiutil' ? verb : command))).toEqual([
            'attach',
            'codesign',
            'spctl',
            'ditto',
            'ditto',
            'detach'
        ]);
        expect(commands.find(([command]) => command === 'ditto')[1]).toBe('--noqtn');
    });

    test.each(['codesign', 'spctl'])('macOS copies nothing when %s rejects the app', async (check) => {
        release = releaseOf('RuneLite-aarch64.dmg');
        onCommand = (command) => ({ code: command === check ? 3 : 0 });

        await expect(make('darwin', 'arm64').install()).rejects.toThrow(`${check} exited with code 3`);
        expect(commands.map(([command]) => command)).not.toContain('ditto');
        expect(commands.at(-1)).toEqual(expect.arrayContaining(['hdiutil', 'detach']));
    });

    test('a damaged download is never installed', async () => {
        release = releaseOf('RuneLite.AppImage', { digest: `sha256:${'0'.repeat(64)}` });

        await expect(make('linux').install()).rejects.toThrow('checksum');
        expect(fs.existsSync(path.join(dir, 'home', 'Applications'))).toBe(false);
        expect(fs.readdirSync(path.join(dir, '.microbot'))).toEqual([]);
    });

    test.each([
        ['GitHub cannot be reached', () => new Error('rate limited')],
        ['the release has no digest', () => releaseOf('RuneLite.AppImage', { digest: null })],
        ['the download is somewhere else', () => releaseOf('RuneLite.AppImage', { browser_download_url: 'https://evil.example/RuneLite.AppImage' })]
    ])('uses the known release when %s', async (_name, answer) => {
        release = answer();

        await expect(make('linux').install()).rejects.toThrow('checksum');
        expect(axios.get.mock.calls[1][0]).toBe(`${DOWNLOADS}${KNOWN_RELEASE.version}/RuneLite.AppImage`);
    });

    test('every supported PC has a known release to fall back on', () => {
        expect(Object.keys(KNOWN_RELEASE.assets).sort()).toEqual(Object.values(ASSETS).sort());
    });

    test('finds the RuneLite that Windows has registered in another folder', async () => {
        const exe = 'D:\\My Games\\RuneLite\\RuneLite.exe';
        onCommand = () => ({ stdout: '\r\nHKEY_CURRENT_USER\\Software\r\n    InstallLocation    REG_SZ    D:\\My Games\\RuneLite\\\r\n\r\n' });

        expect(await make('win32', 'x64', { fs: { ...fs, existsSync: (file) => file === exe } }).registered()).toBe(exe);
        expect(await make('win32').registered()).toBeNull();
        onCommand = () => ({ code: 1 });
        expect(await make('win32').registered()).toBeNull();
        commands = [];
        expect(await make('linux').registered()).toBeNull();
        expect(commands).toEqual([]);
    });

    test('reads nothing from a registry answer without a folder', () => {
        expect(parseInstallLocation('')).toBeNull();
        expect(parseInstallLocation('    DisplayName    REG_SZ    RuneLite')).toBeNull();
    });

    test('the settings file is the one beside the RuneLite that starts', () => {
        const all = { existsSync: () => true };
        const none = { existsSync: () => false };
        const app = { command: 'open', args: ['-a', '/Applications/RuneLite.app'] };
        const exe = { command: 'D:\\RL\\RuneLite.exe', args: [] };

        expect(settingsPathFor(exe, 'win32', all)).toBe('D:\\RL\\settings.json');
        expect(settingsPathFor(exe, 'win32', none)).toBeNull();
        expect(settingsPathFor(app, 'darwin', all)).toBe('/Applications/RuneLite.app/Contents/Resources/settings.json');
        expect(settingsPathFor(app, 'darwin', none)).toBeNull();
        expect(settingsPathFor({ command: '/opt/RuneLite.AppImage', args: [] }, 'linux', all)).toBeNull();
        expect(settingsPathFor(null, 'win32', all)).toBeNull();
    });
});
