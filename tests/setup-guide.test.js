const { HIDE_KEY, SEEN_KEY, shouldAutoShow, isHidden, autoShow, saveProperty, parseTargets, jagexStatus, microbotStatus } = require('../setup-guide.js');

describe('setup guide startup', () => {
    test('shows on startup until the player hides it', () => {
        expect(shouldAutoShow({})).toBe(true);
        expect(shouldAutoShow(null)).toBe(true);
        expect(shouldAutoShow({ [HIDE_KEY]: false })).toBe(true);
        expect(shouldAutoShow({ [HIDE_KEY]: true })).toBe(false);
    });

    test.each([
        [{}, true],
        [null, true],
        [{ hide_setup_guide: true }, false],
        [{ setup_guide_seen: true }, false],
        [{ hide_setup_guide: false, setup_guide_seen: false }, true],
        [{ hide_setup_guide: true, setup_guide_seen: true }, false]
    ])('shouldAutoShow(%j) is %s', (props, expected) => {
        expect(shouldAutoShow(props)).toBe(expected);
    });

    test('checkbox reflects hide only', () => {
        expect(isHidden({ setup_guide_seen: true })).toBe(false);
        expect(isHidden({ hide_setup_guide: true })).toBe(true);
        expect(isHidden({})).toBe(false);
    });

    const fakeWin = (props) => {
        const win = { written: null, electron: { readProperties: async () => ({ ...props }), writeProperties: async (p) => { win.written = p; } } };
        return win;
    };

    test('auto-open writes setup_guide_seen and keeps other props', async () => {
        const win = fakeWin({ keep: 'me' });
        const open = jest.fn();
        await autoShow(win, () => true, open);
        expect(open).toHaveBeenCalled();
        expect(win.written).toEqual({ keep: 'me', setup_guide_seen: true });
    });

    test.each([[{ setup_guide_seen: true }], [{ hide_setup_guide: true }]])('no auto-open or write for %j', async (props) => {
        const win = fakeWin(props);
        const open = jest.fn();
        await autoShow(win, () => true, open);
        expect(open).not.toHaveBeenCalled();
        expect(win.written).toBeNull();
    });

    test('no auto-open or write while the guide is already up', async () => {
        const win = fakeWin({});
        const open = jest.fn();
        await autoShow(win, () => false, open);
        expect(open).not.toHaveBeenCalled();
        expect(win.written).toBeNull();
    });

    test('no seen write when open does nothing', async () => {
        const win = fakeWin({});
        await autoShow(win, () => true, () => false);
        expect(win.written).toBeNull();
    });

    test('saveProperty persists when read returns null', async () => {
        const win = fakeWin({});
        win.electron.readProperties = async () => null;
        await saveProperty(win, SEEN_KEY, true);
        expect(win.written).toEqual({ setup_guide_seen: true });
    });

    test('concurrent fallback saves both persist', async () => {
        let store = {};
        const win = { electron: {
            readProperties: async () => { const snap = { ...store }; await new Promise((r) => setTimeout(r, 5)); return snap; },
            writeProperties: async (p) => { store = { ...p }; }
        } };
        await Promise.all([saveProperty(win, SEEN_KEY, true), saveProperty(win, HIDE_KEY, true)]);
        expect(store).toEqual({ setup_guide_seen: true, hide_setup_guide: true });
    });

    test('saveProperty merges through withProperties when present', async () => {
        const win = fakeWin({});
        win.withProperties = async (fn) => fn({ a: 1 });
        await saveProperty(win, HIDE_KEY, true);
        expect(win.written).toEqual({ a: 1, hide_setup_guide: true });
    });

    test('stores the choice under hide_setup_guide', () => {
        expect(SEEN_KEY).toBe('setup_guide_seen');
        expect(HIDE_KEY).toBe('hide_setup_guide');
    });
});

describe('setup guide steps', () => {
    test('the old-login help button opens a step that exists', () => {
        const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
        expect(require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer.js'), 'utf8')).toContain("openSetupGuide?.('Old login')");
        expect(html).toMatch(/class="[^"]*\bguide-step\b[^"]*"[^>]*data-title="Old login"|data-title="Old login"[^>]*class="[^"]*\bguide-step\b/);
    });
});

describe('setup guide targets', () => {
    test('reads space separated element ids in order', () => {
        expect(parseTargets('add-accounts play')).toEqual(['add-accounts', 'play']);
        expect(parseTargets('  client  ')).toEqual(['client']);
        expect(parseTargets(undefined)).toEqual([]);
    });
});

describe('setup guide Jagex status', () => {
    test('no characters yet', () => {
        expect(jagexStatus([])).toEqual({ done: false, count: 0, text: 'No Jagex characters added yet.' });
    });

    test('an accounts read error counts as none', () => {
        expect(jagexStatus({ error: 'boom' })).toMatchObject({ done: false, count: 0 });
    });

    test('names one character', () => {
        expect(jagexStatus([{ displayName: 'Zezima' }]).text).toBe('1 character added: Zezima.');
    });

    test('names up to three characters', () => {
        const accounts = [{ displayName: 'Zezima' }, { displayName: 'Lynx Titan' }, { displayName: '' }];
        expect(jagexStatus(accounts)).toEqual({
            done: true,
            count: 3,
            text: '3 characters added: Zezima, Lynx Titan and Unnamed character.'
        });
    });

    test('counts the rest past three', () => {
        const accounts = ['A', 'B', 'C', 'D', 'E'].map((displayName) => ({ displayName }));
        expect(jagexStatus(accounts).text).toBe('5 characters added: A, B, C and 2 more.');
    });
});

describe('setup guide Microbot account status', () => {
    test('signed in shows the email and hides sign in', () => {
        expect(microbotStatus({ authenticated: true, api: true, user: { email: 'player@example.com' } })).toEqual({
            done: true,
            canSignIn: false,
            text: 'Signed in as player@example.com.'
        });
    });

    test('signed out with accounts available offers sign in', () => {
        expect(microbotStatus({ authenticated: false, api: true })).toMatchObject({ done: false, canSignIn: true });
    });

    test('no account service hides sign in', () => {
        expect(microbotStatus({ authenticated: false, api: false, mock: false })).toMatchObject({ canSignIn: false });
        expect(microbotStatus(null)).toMatchObject({ canSignIn: false });
    });
});
