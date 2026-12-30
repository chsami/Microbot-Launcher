const fs = require('fs');
const os = require('os');
const path = require('path');
const setupAccountMemory = require('../libs/account-memory');
const types = require('../libs/account-types');

const { MESSAGES, HEADER, characterKey, readNotes, putNote } = setupAccountMemory;

describe('account types', () => {
    test('every mode and build has its own id and name, and its note reads back as itself', () => {
        for (const list of [types.MODES, types.BUILDS]) {
            expect(new Set(list.map((entry) => entry.id)).size).toBe(list.length);
            expect(new Set(list.map((entry) => entry.name.toLowerCase())).size).toBe(list.length);
        }
        types.MODES.forEach((mode) => expect(types.byName(types.MODES, types.modeText(mode))).toBe(mode));
        types.BUILDS.forEach((build) => {
            const text = types.buildText(build);
            expect(types.byName(types.BUILDS, text)).toBe(build);
            expect(types.parseLevels(text)).toEqual(build.levels);
            expect(text.length).toBeLessThanOrEqual(300); // AccountMemory.NOTE_CHARS in Microbot-Loader
        });
    });

    test.each([
        ['main', 126],
        ['skiller', 3],
        ['one-defence-pure', 79],
        ['berserker-pure', 94]
    ])('the combat level of %s is %i', (id, level) => {
        expect(types.combatLevel(types.findBuild(id).levels)).toBe(level);
    });

    test('levels are read in any case and order, and Hitpoints starts at 10', () => {
        expect(types.parseLevels('zerker, DEFENCE 45 and attack 60, Hitpoints 1, Strength 99, Magic 0')).toEqual({ Defence: 45, Attack: 60, Hitpoints: 10, Magic: 1 });
    });
});

describe('the memory file of an account', () => {
    let home;
    let loaderHome;
    let settings;
    let shown;
    let accounts;
    const directory = () => path.join(loaderHome, 'assistant', 'memory');
    const pending = (id) => path.join(directory(), `${characterKey(id)}.md`);

    const setup = (overrides = {}) =>
        setupAccountMemory({
            fs,
            log: { warn: jest.fn() },
            home,
            loaderHome,
            readSettings: () => settings,
            writeSetting: (key, value) => {
                settings = { ...settings, [key]: value };
                return true;
            },
            accounts: () => accounts,
            now: () => new Date(2026, 11, 28, 20, 0),
            showItemInFolder: (file) => shown.push(file),
            ...overrides
        });

    beforeEach(() => {
        home = fs.mkdtempSync(path.join(os.tmpdir(), 'account-memory-'));
        loaderHome = path.join(home, '.microbot', 'loader');
        settings = {};
        shown = [];
        accounts = [{ accountId: '111' }, { accountId: '222' }];
    });

    afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

    test('the key of a character is the one PersonaStore.characterKey makes', () => {
        // sha256("123") starts with a665a45920422f9d
        expect(characterKey('123')).toBe('pending-jx-a665a45920422f9d');
        expect(characterKey(123)).toBe(characterKey('123'));
    });

    test('a mode and a build combine in one file that only this user can change', () => {
        const memory = setup();
        memory.choose('111', { mode: 'ironman' });
        const plan = memory.choose('111', { build: 'skiller' });

        expect(plan).toMatchObject({ mode: 'ironman', build: 'skiller', combat: 3, edited: false, file: `~${pending('111').slice(home.length)}` });
        expect(plan.levels).toEqual({ Attack: 1, Strength: 1, Defence: 1, Hitpoints: 10, Prayer: 1, Ranged: 1, Magic: 1 });
        expect(fs.readFileSync(pending('111'), 'utf8')).toBe(
            `${HEADER}- account-mode (2026-12-28): Ironman.\n- account-build (2026-12-28): Skiller. Highest levels: Attack 1, Strength 1, Defence 1, Hitpoints 10, Prayer 1, Ranged 1, Magic 1.\n`
        );
        expect(fs.readdirSync(directory())).toHaveLength(1);
        if (process.platform !== 'win32') expect(fs.statSync(pending('111')).mode & 0o777).toBe(0o600);
        expect(memory.plan('222')).toMatchObject({ mode: '', build: '', levels: null });
    });

    test('changing the type keeps every other line', () => {
        fs.mkdirSync(directory(), { recursive: true });
        fs.writeFileSync(pending('111'), '# mine\r\n- membership (2026-12-01): Free-to-play account.\r\n- account-build (2026-12-01): Main. No level limits.\r\nNever go into the Wilderness\r\n');
        setup().choose('111', { build: 'void-pure' });
        expect(fs.readFileSync(pending('111'), 'utf8').split('\n')).toEqual([
            '# mine',
            '- membership (2026-12-01): Free-to-play account.',
            expect.stringMatching(/^- account-build \(2026-12-28\): Void pure\. Highest levels: Attack 50, Defence 42, Prayer 52\.$/),
            'Never go into the Wilderness',
            ''
        ]);
    });

    test('a topic that is in the file twice is left once', () => {
        const text = '- account-mode (2026-12-01): Regular.\n- account-mode (2026-12-02): Ironman.\n';
        expect(readNotes(putNote(text, 'account-mode', 'Ultimate Ironman.', '2026-12-28'))).toEqual({ 'account-mode': 'Ultimate Ironman.' });
        expect(putNote(text, 'account-mode', 'Regular.', '2026-12-28').match(/account-mode/g)).toHaveLength(1);
    });

    test('once the character has logged in, the file of its account is used', () => {
        fs.mkdirSync(loaderHome, { recursive: true });
        fs.writeFileSync(path.join(loaderHome, 'personas.properties'), `#c\n${characterKey('111')}.account=account-1f2e\n${characterKey('222')}.account=../../evil\n`);
        const memory = setup();
        memory.choose('111', { mode: 'ironman' });
        memory.choose('222', { mode: 'regular' });
        expect(fs.readdirSync(directory()).sort()).toEqual(['account-1f2e.md', `${characterKey('222')}.md`]);
    });

    test("levels the member changed show as the member's own, and so does an unknown build", () => {
        const memory = setup();
        memory.choose('111', { build: 'berserker-pure' });
        const file = memory.openFile('111');
        const saved = memory.saveFile('111', file.text.replace('Defence 45', 'Defence 44'), file.version);
        expect(saved).toMatchObject({ saved: true, text: expect.stringContaining('Defence 44') });
        expect(memory.plan('111')).toMatchObject({ build: 'berserker-pure', edited: true, levels: expect.objectContaining({ Defence: 44 }) });

        memory.saveFile('111', '- account-build (2026-12-28): Karambwan pure, Attack 20', saved.version);
        expect(memory.plan('111')).toMatchObject({ build: '', ownBuild: 'Karambwan pure', levels: expect.objectContaining({ Attack: 20, Defence: 99 }) });
    });

    test('the card of an account gets the names of its type, also of a build the member wrote', () => {
        const memory = setup();
        memory.choose('111', { mode: 'ironman', build: 'skiller' });
        expect(memory.typeOf('111')).toEqual({ mode: 'ironman', modeName: 'Ironman', build: 'skiller', buildName: 'Skiller' });
        expect(memory.typeOf('222')).toEqual({ mode: '', modeName: '', build: '', buildName: '' });

        const file = memory.openFile('222');
        memory.saveFile('222', '- account-build (2026-12-28): Karambwan pure, Attack 20', file.version);
        expect(memory.typeOf('222')).toMatchObject({ build: '', buildName: 'Karambwan pure' });
    });

    test('an edit never overwrites what Microbot++ wrote in the meantime', () => {
        const memory = setup();
        const file = memory.openFile('111');
        expect(file.text).toBe(HEADER);
        fs.mkdirSync(directory(), { recursive: true });
        fs.writeFileSync(pending('111'), '- membership (2026-12-28): Members account.\n');
        expect(memory.saveFile('111', 'mine', file.version)).toEqual({ error: MESSAGES.changed, changed: true });
        expect(fs.readFileSync(pending('111'), 'utf8')).toContain('Members account');
    });

    test('a file the loader would refuse for its size is not saved', () => {
        const memory = setup();
        expect(memory.saveFile('111', 'x'.repeat(64001), memory.openFile('111').version)).toEqual({ error: MESSAGES.tooBig });
    });

    test('Show in folder makes the file first when there is none', () => {
        expect(setup().showFile('111')).toEqual({ ok: true });
        expect(shown).toEqual([pending('111')]);
        expect(fs.readFileSync(pending('111'), 'utf8')).toBe(HEADER);
    });

    test('unknown characters and types change nothing', () => {
        const memory = setup();
        expect(memory.choose('999', { mode: 'ironman' }).error).toBe(MESSAGES.unknown);
        expect(memory.choose('111', { mode: 'nonsense' }).error).toBe(MESSAGES.unknownType);
        expect(memory.openFile('999')).toEqual({ error: MESSAGES.unknown });
        expect(memory.saveFile('999', '', 'none')).toEqual({ error: MESSAGES.unknown });
        expect(fs.existsSync(directory())).toBe(false);
    });

    test('the type picked without a character goes to the accounts added next, once', () => {
        const memory = setup();
        memory.choose(null, { mode: 'hardcore-ironman' });
        expect(memory.choose(null, { build: 'main' })).toMatchObject({ accountId: null, mode: 'hardcore-ironman', build: 'main', file: null });
        memory.choose('222', { mode: 'regular' });

        expect(memory.added(['111', '222'])).toBe('Hardcore Ironman + Main');
        expect(memory.plan('111')).toMatchObject({ mode: 'hardcore-ironman', build: 'main' });
        expect(memory.plan('222')).toMatchObject({ mode: 'regular', build: '' });
        expect(memory.plan(null)).toMatchObject({ mode: '', build: '' });
        expect(memory.added(['111'])).toBe('');
    });
});
