const fs = require('fs');
const os = require('os');
const path = require('path');
const setupRentedProxies = require('../libs/rented-proxies');
const { rentalKey } = setupRentedProxies;

const LOGIN = 'mb-0123456789abcdef0123';
const HOST = `${LOGIN}.proxy.example.com:1085`;
const OLD = `${HOST}:${LOGIN}:oldpass`;
const NEW = `${HOST}:${LOGIN}:newpass`;

describe('rentalKey', () => {
    test('is the same for every way to write a rental, and ignores the password', () => {
        const key = rentalKey(OLD);
        expect(key).toBeTruthy();
        [NEW, `${LOGIN}:x@${HOST}`, `socks5://${LOGIN}:x@${HOST}`, ` ${NEW} `].forEach((address) => expect(rentalKey(address)).toBe(key));
    });

    test.each([['1.2.3.4:1080:bob:pw'], ['1.2.3.4:1080'], ['socks5://bob:pw@1.2.3.4:1080'], [`${HOST}:mb-short:pw`], [''], [null]])('is empty for %s', (address) => {
        expect(rentalKey(address)).toBeNull();
    });
});

describe('rented-proxies:update', () => {
    let dir;
    let files;
    let update;
    let log;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rented-'));
        files = { accountsFile: path.join(dir, 'accounts.json'), settingsFile: path.join(dir, 'launcher-settings.json') };
        log = { warn: jest.fn() };
        const ipcMain = { handle: (_name, fn) => { update = (addresses) => fn(null, addresses); } };
        setupRentedProxies({ ipcMain, log, fs, ...files });
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

    test('gives every saved character and RuneLite the new password, and changes nothing else', () => {
        const accounts = [{ accountId: '1', sessionId: 's', proxyIp: OLD }, { accountId: '2', proxyIp: '1.2.3.4:1080:bob:pw' }, { accountId: '3', proxyIp: '' }, { accountId: '4' }];
        fs.writeFileSync(files.accountsFile, JSON.stringify(accounts));
        fs.writeFileSync(files.settingsFile, JSON.stringify({ runeliteProxy: OLD, other: true }));

        expect(update([NEW])).toEqual({ ok: true });

        expect(read(files.accountsFile)).toEqual([{ ...accounts[0], proxyIp: NEW }, ...accounts.slice(1)]);
        expect(read(files.settingsFile)).toEqual({ runeliteProxy: NEW, other: true });
        expect(fs.readdirSync(dir)).toHaveLength(2);
    });

    test('works without any saved files, and ignores proxies that are not rentals', () => {
        expect(update([NEW])).toEqual({ ok: true });
        expect(update(['1.2.3.4:1080:bob:pw'])).toEqual({ ok: true });
        expect(update(undefined)).toEqual({ ok: true });
        expect(fs.readdirSync(dir)).toEqual([]);
    });

    test('leaves an unreadable file as it is and logs no login', () => {
        fs.writeFileSync(files.accountsFile, `broken ${OLD}`);
        expect(update([NEW])).toEqual({ ok: false });
        expect(fs.readFileSync(files.accountsFile, 'utf8')).toBe(`broken ${OLD}`);
        expect(JSON.stringify(log.warn.mock.calls)).not.toMatch(/pass/);
    });
});
