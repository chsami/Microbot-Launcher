const fs = require('fs');
const os = require('os');
const path = require('path');
const { ensurePrivateDirectory } = require('../libs/private-directory');

const onUnix = process.platform === 'win32' ? test.skip : test;
const log = { warn: jest.fn() };
const modeOf = (directory) => fs.statSync(directory).mode & 0o777;

describe('private directory', () => {
    let home;

    beforeEach(() => {
        log.warn.mockClear();
        home = fs.mkdtempSync(path.join(os.tmpdir(), 'private-directory-'));
    });

    afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

    onUnix('creates the folder for its owner only', () => {
        const directory = path.join(home, '.microbot');
        ensurePrivateDirectory(fs, directory, log);
        expect(modeOf(directory)).toBe(0o700);
    });

    onUnix('tightens an existing folder and keeps its files', () => {
        const directory = path.join(home, '.microbot');
        fs.mkdirSync(directory);
        fs.chmodSync(directory, 0o755);
        fs.writeFileSync(path.join(directory, 'accounts.json'), '[]');
        ensurePrivateDirectory(fs, directory, log);
        expect(modeOf(directory)).toBe(0o700);
        expect(fs.readFileSync(path.join(directory, 'accounts.json'), 'utf8')).toBe('[]');
    });

    test('Windows folders are left alone', () => {
        const fake = { mkdirSync: jest.fn(), statSync: jest.fn(), chmodSync: jest.fn() };
        ensurePrivateDirectory(fake, 'C:\\Users\\player\\.microbot', log, 'win32');
        expect(fake.mkdirSync).toHaveBeenCalled();
        expect(fake.chmodSync).not.toHaveBeenCalled();
    });

    test('a folder that cannot be changed only leaves a warning', () => {
        const fake = {
            mkdirSync: jest.fn(),
            statSync: () => ({ mode: 0o40755 }),
            chmodSync: () => {
                throw new Error('not permitted');
            }
        };
        expect(() => ensurePrivateDirectory(fake, '/home/player/.microbot', log, 'linux')).not.toThrow();
        expect(log.warn).toHaveBeenCalledTimes(1);
    });
});
