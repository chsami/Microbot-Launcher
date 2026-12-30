const fs = require('fs');
const os = require('os');
const path = require('path');
const setupLauncherProfiles = require('../libs/launcher-profiles.js');

describe('launcher profiles', () => {
    let root;
    let microbotDir;
    let homeDir;
    let clientFile;
    let log;

    const make = () => setupLauncherProfiles({ fs, path, microbotDir, homeDir, log });

    const writeClientProfiles = (text) => {
        fs.mkdirSync(path.dirname(clientFile), { recursive: true });
        fs.writeFileSync(clientFile, text);
    };

    const writeAccounts = (accounts) =>
        fs.writeFileSync(path.join(microbotDir, 'accounts.json'), JSON.stringify(accounts));

    const readAccounts = () => JSON.parse(fs.readFileSync(path.join(microbotDir, 'accounts.json'), 'utf8'));

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-profiles-'));
        microbotDir = path.join(root, '.microbot');
        homeDir = root;
        clientFile = path.join(homeDir, '.runelite', 'microbot-profiles', 'profiles.json');
        fs.mkdirSync(microbotDir, { recursive: true });
        log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    test('a created profile is still listed after the launcher restarts', () => {
        expect(make().create('  Ironman ')).toEqual({ success: true, name: 'Ironman' });

        expect(make().names()).toEqual(['Ironman']);
        expect(make().details()).toEqual([{ name: 'Ironman', pending: true }]);
    });

    test('lists client profiles first and skips internal and default ones', () => {
        writeClientProfiles(JSON.stringify({
            profiles: [
                { id: -1, name: '$rsprofile' },
                { id: 5, name: 'default' },
                { id: 7, name: 'Main' }
            ]
        }));
        make().create('Pure');

        expect(make().details()).toEqual([
            { name: 'Main', pending: false },
            { name: 'Pure', pending: true }
        ]);
    });

    test('never writes the client profiles file, so large profile ids stay exact', () => {
        const original = '{"profiles":[{"id":1234567890123456789,"name":"Main","sync":false,"rev":-1}]}';
        writeClientProfiles(original);

        make().create('Alt');

        expect(fs.readFileSync(clientFile, 'utf8')).toBe(original);
    });

    test('drops a new profile from its own list once the client has set it up', () => {
        const profiles = make();
        profiles.create('Skiller');
        writeClientProfiles(JSON.stringify({ profiles: [{ id: 9, name: 'Skiller' }] }));

        expect(profiles.details()).toEqual([{ name: 'Skiller', pending: false }]);
        expect(JSON.parse(fs.readFileSync(path.join(microbotDir, 'launcher-profiles.json'), 'utf8'))).toEqual({ profiles: [] });
    });

    test('refuses empty, reserved, invalid and taken names', () => {
        writeClientProfiles(JSON.stringify({ profiles: [{ id: 3, name: 'Main' }] }));
        const profiles = make();

        expect(profiles.create('   ')).toEqual({ error: 'Enter a name for the profile.' });
        expect(profiles.create('Default')).toEqual({ error: 'Default is reserved. Choose another name.' });
        expect(profiles.create('bad/name')).toEqual({ error: 'Use letters, numbers, spaces, dashes or underscores.' });
        expect(profiles.create('x'.repeat(33))).toEqual({ error: 'Use 32 characters or fewer.' });
        expect(profiles.create('main')).toEqual({ error: 'A profile with that name already exists.' });
        expect(profiles.names()).toEqual(['Main']);
    });

    test('works when the client has never created its profiles file', () => {
        expect(make().names()).toEqual([]);
        expect(make().create('First')).toEqual({ success: true, name: 'First' });
        expect(log.error).not.toHaveBeenCalled();
    });

    test('renames a new profile and moves the accounts that use it', () => {
        writeAccounts([{ accountId: 'a', profile: 'Alt' }, { accountId: 'b', profile: 'default' }]);
        const profiles = make();
        profiles.create('Alt');

        expect(profiles.rename('Alt', 'Alt two')).toEqual({ success: true, name: 'Alt two' });
        expect(profiles.names()).toEqual(['Alt two']);
        expect(readAccounts()).toEqual([{ accountId: 'a', profile: 'Alt two' }, { accountId: 'b', profile: 'default' }]);
    });

    test('deletes a new profile and moves its accounts back to Default', () => {
        writeAccounts([{ accountId: 'a', profile: 'Alt' }]);
        const profiles = make();
        profiles.create('Alt');

        expect(profiles.remove('Alt')).toEqual({ success: true });
        expect(profiles.names()).toEqual([]);
        expect(readAccounts()).toEqual([{ accountId: 'a', profile: 'default' }]);
    });

    test('the default profile for new accounts follows a rename and is cleared on delete', () => {
        const props = path.join(microbotDir, 'resource_versions.json');
        fs.writeFileSync(props, JSON.stringify({ default_profile: 'Alt', client_ram: '2g' }));
        const profiles = make();
        profiles.create('Alt');

        profiles.rename('Alt', 'Alt two');
        expect(JSON.parse(fs.readFileSync(props, 'utf8'))).toEqual({ default_profile: 'Alt two', client_ram: '2g' });
        profiles.remove('Alt two');
        expect(JSON.parse(fs.readFileSync(props, 'utf8'))).toEqual({ client_ram: '2g' });
    });

    test('leaves profiles the client already set up to the client', () => {
        writeClientProfiles(JSON.stringify({ profiles: [{ id: 3, name: 'Main' }] }));
        const profiles = make();

        expect(profiles.rename('Main', 'Other').error).toMatch(/client's Profiles panel/);
        expect(profiles.remove('Main').error).toMatch(/client's Profiles panel/);
        expect(profiles.names()).toEqual(['Main']);
    });

    test('a broken client profiles file still lists the launcher profiles', () => {
        writeClientProfiles('{not json');
        make().create('Alt');

        expect(make().names()).toEqual(['Alt']);
        expect(log.error).toHaveBeenCalled();
    });
});
