const fs = require('fs');
const path = require('path');
const os = require('os');

const fixturePath = path.join(
    __dirname,
    '__fixtures__',
    'jagex-accounts-unnamed.json'
);

function loadFixture() {
    return JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
}

describe('mergeAccounts', () => {
    let mergeAccounts;

    beforeAll(() => {
        jest.isolateModules(() => {
            jest.doMock('patchright', () => ({ chromium: {} }));
            jest.doMock('axios', () => ({ get: jest.fn(), post: jest.fn() }));
            jest.doMock('electron-log', () => ({
                info: jest.fn(),
                error: jest.fn()
            }));
            ({ mergeAccounts } = require('../libs/oauth-jagex.js'));
        });
    });

    test('logging an account in again through another proxy makes that its launch proxy; no proxy keeps it', () => {
        const existing = [{ accountId: 'a', displayName: 'A', proxyIp: '192.0.2.1:1080', launchProxy: '192.0.2.1:1080', clientRam: '4g' }];
        const fetched = [{ accountId: 'a', displayName: 'A' }];
        const moved = mergeAccounts(existing, fetched, 's2', 'now', { proxyIp: '192.0.2.2:1080' }).accounts[0];
        // the launcher stores the new login proxy as a reference on its next read; no address is written here
        expect(moved).toMatchObject({ proxyIp: '192.0.2.2:1080', clientRam: '4g' });
        expect(moved.launchProxy).toBeUndefined();
        const same = mergeAccounts(existing, fetched, 's2', 'now', { proxyIp: '192.0.2.1:1080' }).accounts[0];
        expect(same.launchProxy).toBe('192.0.2.1:1080');
        const direct = mergeAccounts([{ ...existing[0], launchProxy: 'none' }], fetched, 's2', 'now', { proxyIp: '' }).accounts[0];
        expect(direct.launchProxy).toBe('none');
    });

    test('fills display names of every existing unnamed character', () => {
        const fetched = [
            { accountId: 'fake-char-1', displayName: 'FakeOne', userHash: 'fake-hash-a' },
            { accountId: 'fake-char-2', displayName: 'FakeTwo', userHash: 'fake-hash-a' }
        ];
        const { accounts, added, updated } = mergeAccounts(
            loadFixture(),
            fetched,
            'fake-session-new',
            '2026-10-01T00:00:00.000Z'
        );

        expect(added).toBe(0);
        expect(updated).toBe(2);
        expect(accounts.map((a) => a.displayName)).toEqual([
            'FakeOne',
            'FakeTwo',
            'FakeNamed'
        ]);
        expect(accounts[0]).toMatchObject({
            sessionId: 'fake-session-new',
            createdOn: '2026-09-01T10:00:00.000Z',
            profile: 'fake-profile-1'
        });
        expect(accounts[2].sessionId).toBe('fake-session-other');
    });

    test('replaces a stored name when the character was renamed', () => {
        const { accounts, updated } = mergeAccounts(
            [{ accountId: 'fake-char-9', displayName: 'Old', sessionId: 'fake-session-old' }],
            [{ accountId: 'fake-char-9', displayName: 'New' }],
            'fake-session-old',
            '2026-10-01T00:00:00.000Z'
        );

        expect(updated).toBe(1);
        expect(accounts[0].displayName).toBe('New');
    });

    test('records the login proxy on new and existing characters and keeps it on refresh', () => {
        const login = mergeAccounts(
            [{ accountId: 'fake-char-9', displayName: 'Old', sessionId: 'fake-session-old', proxyIp: '' }],
            [
                { accountId: 'fake-char-9', displayName: 'Old' },
                { accountId: 'fake-char-10', displayName: 'Ten' }
            ],
            'fake-session-new',
            '2026-10-01T00:00:00.000Z',
            { proxyIp: '1.2.3.4:1080' }
        );
        expect(login.accounts.map((a) => a.proxyIp)).toEqual(['1.2.3.4:1080', '1.2.3.4:1080']);

        const refresh = mergeAccounts(
            login.accounts,
            [{ accountId: 'fake-char-9', displayName: 'Renamed' }],
            'fake-session-new',
            '2026-10-02T00:00:00.000Z'
        );
        expect(refresh.accounts[0]).toMatchObject({ displayName: 'Renamed', proxyIp: '1.2.3.4:1080' });
    });

    test('keeps a known display name when the response has none', () => {
        const { accounts, updated } = mergeAccounts(
            loadFixture(),
            [{ accountId: 'fake-char-3', displayName: null, userHash: 'fake-hash-b' }],
            'fake-session-other',
            '2026-10-01T00:00:00.000Z'
        );

        expect(updated).toBe(0);
        expect(accounts[2].displayName).toBe('FakeNamed');
    });

    test('appends new characters and reports no change when nothing differs', () => {
        const existing = loadFixture();
        const first = mergeAccounts(
            existing,
            [{ accountId: 'fake-char-4', displayName: 'FakeFour', userHash: 'fake-hash-b' }],
            'fake-session-other',
            '2026-10-01T00:00:00.000Z'
        );
        expect(first.added).toBe(1);
        expect(first.accounts[3]).toEqual({
            accountId: 'fake-char-4',
            displayName: 'FakeFour',
            userHash: 'fake-hash-b',
            sessionId: 'fake-session-other',
            createdOn: '2026-10-01T00:00:00.000Z'
        });

        const second = mergeAccounts(
            first.accounts,
            [{ accountId: 'fake-char-4', displayName: 'FakeFour', userHash: 'fake-hash-b' }],
            'fake-session-other',
            '2026-10-02T00:00:00.000Z'
        );
        expect(second.added).toBe(0);
        expect(second.updated).toBe(0);
        expect(existing).toEqual(loadFixture());
    });
});

describe('writeAccountsToFile', () => {
    let tempHome;
    let originalHome;
    let originalUserProfile;
    let writeAccountsToFile;
    let axiosGet;

    beforeEach(() => {
        tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mbtest-home-'));
        originalHome = process.env.HOME;
        originalUserProfile = process.env.USERPROFILE;
        process.env.HOME = tempHome;
        process.env.USERPROFILE = tempHome;
        fs.mkdirSync(path.join(tempHome, '.microbot'));
        fs.copyFileSync(
            fixturePath,
            path.join(tempHome, '.microbot', 'accounts.json')
        );
        axiosGet = jest.fn();
        jest.isolateModules(() => {
            jest.doMock('patchright', () => ({ chromium: {} }));
            jest.doMock('axios', () => ({ get: axiosGet, post: jest.fn() }));
            jest.doMock('electron-log', () => ({
                info: jest.fn(),
                error: jest.fn()
            }));
            ({ writeAccountsToFile } = require('../libs/oauth-jagex.js'));
        });
    });

    afterEach(() => {
        process.env.HOME = originalHome;
        if (originalUserProfile === undefined) {
            delete process.env.USERPROFILE;
        } else {
            process.env.USERPROFILE = originalUserProfile;
        }
        fs.rmSync(tempHome, { recursive: true, force: true });
    });

    test('re-login writes names of already stored characters', async () => {
        axiosGet.mockResolvedValue({
            data: [
                { accountId: 'fake-char-1', displayName: 'FakeOne', userHash: 'fake-hash-a' },
                { accountId: 'fake-char-2', displayName: 'FakeTwo', userHash: 'fake-hash-a' }
            ]
        });

        const status = await writeAccountsToFile('fake-session-new');

        expect(status).toEqual({ ok: true, added: 0, updated: 2 });

        expect(axiosGet).toHaveBeenCalledWith(
            'https://auth.jagex.com/game-session/v1/accounts',
            { headers: { Authorization: 'Bearer fake-session-new' } }
        );
        const stored = JSON.parse(
            fs.readFileSync(
                path.join(tempHome, '.microbot', 'accounts.json'),
                'utf8'
            )
        );
        expect(stored).toHaveLength(3);
        expect(
            stored.map((a) => [a.accountId, a.displayName, a.sessionId])
        ).toEqual([
            ['fake-char-1', 'FakeOne', 'fake-session-new'],
            ['fake-char-2', 'FakeTwo', 'fake-session-new'],
            ['fake-char-3', 'FakeNamed', 'fake-session-other']
        ]);
    });

    test('reports a failed session and leaves the file untouched', async () => {
        const accountsFile = path.join(tempHome, '.microbot', 'accounts.json');
        const before = fs.readFileSync(accountsFile, 'utf8');
        const error = new Error('Request failed with status code 401');
        error.response = { status: 401, data: {} };
        axiosGet.mockRejectedValue(error);

        const status = await writeAccountsToFile('fake-session-expired');

        expect(status).toMatchObject({ ok: false, status: 401 });
        expect(fs.readFileSync(accountsFile, 'utf8')).toBe(before);
    });

    test('the first Jagex account takes the profile of the old username login, once', async () => {
        const dir = path.join(tempHome, '.microbot');
        fs.rmSync(path.join(dir, 'accounts.json'));
        fs.writeFileSync(path.join(dir, 'non-jagex-preferred-profile.json'), JSON.stringify({ profile: 'Ironman' }));
        axiosGet.mockResolvedValue({
            data: [
                { accountId: 'fake-char-1', displayName: 'FakeOne' },
                { accountId: 'fake-char-2', displayName: 'FakeTwo' }
            ]
        });

        await writeAccountsToFile('fake-session-new');

        const stored = JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8'));
        expect(stored.map((a) => a.profile)).toEqual(['Ironman', undefined]);
        expect(fs.existsSync(path.join(dir, 'non-jagex-preferred-profile.json'))).toBe(false);
    });

    test('accounts added later leave the old login profile alone', async () => {
        const oldFile = path.join(tempHome, '.microbot', 'non-jagex-preferred-profile.json');
        fs.writeFileSync(oldFile, JSON.stringify({ profile: 'Ironman' }));
        axiosGet.mockResolvedValue({ data: [{ accountId: 'fake-char-9', displayName: 'FakeNine' }] });

        await writeAccountsToFile('fake-session-new');

        const stored = JSON.parse(fs.readFileSync(path.join(tempHome, '.microbot', 'accounts.json'), 'utf8'));
        expect(stored.find((a) => a.accountId === 'fake-char-9').profile).toBeUndefined();
        expect(fs.existsSync(oldFile)).toBe(true);
    });

    test('does not overwrite an unreadable accounts file', async () => {
        const accountsFile = path.join(tempHome, '.microbot', 'accounts.json');
        fs.writeFileSync(accountsFile, '{ not json');
        axiosGet.mockResolvedValue({
            data: [{ accountId: 'fake-char-1', displayName: 'FakeOne' }]
        });

        const status = await writeAccountsToFile('fake-session-new');

        expect(status.ok).toBe(false);
        expect(fs.readFileSync(accountsFile, 'utf8')).toBe('{ not json');
        expect(
            fs.readdirSync(path.join(tempHome, '.microbot')).filter((f) =>
                f.endsWith('.tmp')
            )
        ).toEqual([]);
    });
});
