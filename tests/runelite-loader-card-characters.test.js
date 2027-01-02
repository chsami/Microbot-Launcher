const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cheerio = require('cheerio');
const { TEXT, characterView, offersCharacters, cardView } = require('../runelite-loader-card.js');

const CHARACTERS = {
    characters: [
        { accountId: 'char-new', displayName: 'Lynx Titan', proxy: { host: '203.0.113.7' } },
        { accountId: 'char-odd', displayName: 'Odd', proxy: { host: null } },
        { accountId: 'char-old', displayName: 'Zezima', proxy: null }
    ],
    chosen: null,
    picked: true,
    missing: null,
    proxiesSaved: true
};

const PROXY_WARNING =
    "Lynx Titan uses the proxy 203.0.113.7 in the Microbot client. RuneLite doesn't use proxies, so Lynx Titan will connect from your own IP. To keep the proxy, play Lynx Titan in the Microbot client.";

describe('character picker data', () => {
    test('nothing chosen has no name or warning, with the IP note when proxies are saved', () => {
        expect(characterView(CHARACTERS)).toEqual({ accountId: null, name: null, missing: false, warning: '', addNote: TEXT.ownIp });
        expect(characterView({ ...CHARACTERS, proxiesSaved: false }).addNote).toBe('');
        expect(characterView(null)).toMatchObject({ accountId: null, missing: false });
        expect(characterView({ ...CHARACTERS, chosen: 'char-old' })).toMatchObject({ accountId: 'char-old', name: 'Zezima' });
    });

    test('a chosen character with a proxy explains that RuneLite connects from the member’s own IP', () => {
        expect(characterView({ ...CHARACTERS, chosen: 'char-new' }).warning).toBe(PROXY_WARNING);
        expect(characterView({ ...CHARACTERS, chosen: 'char-odd' }).warning).toBe(
            "Odd uses a proxy in the Microbot client. RuneLite doesn't use proxies, so Odd will connect from your own IP. To keep the proxy, play Odd in the Microbot client."
        );
        expect(characterView({ ...CHARACTERS, chosen: 'char-old' }).warning).toBe('');
    });

    test('a picked character that left the launcher gets a hint', () => {
        const view = characterView({ ...CHARACTERS, missing: 'char-gone' });

        expect(view).toMatchObject({ missing: true, accountId: null });
        expect(view.warning).toBe('That character is no longer in the launcher. Add its Jagex account again, or pick another one.');
    });

    test('the picker is offered only where the card can open RuneLite', () => {
        expect(offersCharacters(cardView({ visible: true, state: 'added', opener: 'open' }))).toBe(true);
        expect(offersCharacters(cardView({ visible: true, state: 'added', opener: 'find' }))).toBe(true);
        expect(offersCharacters(cardView({ visible: true, state: 'switched-off', opener: 'open' }))).toBe(true);
        expect(offersCharacters(cardView({ visible: true, state: 'not-added' }))).toBe(false);
        expect(offersCharacters(cardView({ visible: true, state: 'update', reason: 'new-version' }))).toBe(false);
        expect(offersCharacters(cardView({ visible: true, state: 'remove-only' }))).toBe(false);
        expect(offersCharacters(cardView({ visible: true, state: 'working' }))).toBe(false);
        expect(offersCharacters(cardView({ visible: false }))).toBe(false);
    });
});

describe('character picker on the card', () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] }));
    afterEach(() => jest.useRealTimers());

    const flush = async () => {
        for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
    };

    function fakeElement(extra = {}) {
        const listeners = {};
        const classes = new Set();
        const attributes = {};
        const element = {
            hidden: true,
            disabled: false,
            textContent: '',
            title: '',
            value: '',
            dataset: {},
            children: [],
            classList: {
                toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
                contains: (name) => classes.has(name)
            },
            setAttribute: (name, value) => (attributes[name] = value),
            getAttribute: (name) => attributes[name],
            addEventListener: (type, fn) => (listeners[type] = fn),
            replaceChildren: (...children) => (element.children = children),
            click() {
                return listeners.click?.();
            },
            change(value) {
                element.value = value;
                return listeners.change?.({ target: element });
            },
            ...extra
        };
        return element;
    }


    function loadCard({ state, characters = CHARACTERS, openResult = { ok: true, message: 'RuneLite is starting. Microbot will be in the sidebar.' }, characterApi = true } = {}) {
        const ids = [
            'launcher-mode',
            'runelite-view',
            'runelite-loader',
            'runelite-loader-hint',
            'runelite-loader-note',
            'runelite-loader-starts',
            'runelite-loader-starts-label',
            'runelite-loader-change',
            'runelite-loader-open',
            'runelite-loader-error',
            'runelite-loader-action',
            'runelite-loader-remove',
            'runelite-loader-character',
            'runelite-loader-character-warning',
            'runelite-loader-character-message'
        ];
        const elements = Object.fromEntries(ids.map((id) => [id, fakeElement()]));
        let data = JSON.parse(JSON.stringify(characters));
        let launchStatus = null;
        const hints = [];
        const runeliteLoader = {
            state: jest.fn(async () => state || { visible: true, state: 'added', opener: 'open', mode: 'runelite' }),
            install: jest.fn(),
            remove: jest.fn(),
            open: jest.fn(async () => {
                launchStatus?.({ text: "Checking Lynx Titan's Jagex login..." });
                hints.push(elements['runelite-loader-hint'].textContent);
                return typeof openResult === 'function' ? openResult() : openResult;
            }),
            find: jest.fn(async () => ({ cancelled: true })),
            setMode: jest.fn(async (mode) => ({ mode })),
            characters: jest.fn(async () => data),
            setCharacter: jest.fn(async (accountId) => {
                data = { ...data, chosen: accountId, picked: true };
                return data;
            }),
            login: jest.fn(async () => data),
            removeCharacter: jest.fn(async (accountId) => {
                data = { ...data, characters: data.characters.filter((character) => character.accountId !== accountId) };
                return { ...data, removed: 1 };
            }),
            removeCharacters: jest.fn(async () => {
                const removed = data.characters.length;
                data = { ...data, characters: [], chosen: null, missing: null };
                return { ...data, removed };
            }),
            onLaunchStatus: jest.fn((fn) => (launchStatus = fn)),
            onProgress: jest.fn()
        };
        if (!characterApi) {
            ['characters', 'setCharacter', 'login', 'onLaunchStatus'].forEach((name) => delete runeliteLoader[name]);
        }
        const select = { show: jest.fn(), open: jest.fn() };
        const focus = [];
        const window = { addEventListener: (type, fn) => type === 'focus' && focus.push(fn), microbotCharacterSelect: select, electron: { runeliteLoader, logError: jest.fn(), cancelAuthFlow: jest.fn(async () => true), ipcRenderer: { receive: () => {} } } };
        const context = vm.createContext({
            setTimeout: (...args) => setTimeout(...args),
            clearTimeout: (...args) => clearTimeout(...args),
            URL,
            window,
            document: {
                getElementById: (id) => elements[id] || null,
                querySelector: () => null,
                querySelectorAll: () => [],
                createElement: () => fakeElement()
            }
        });
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'runelite-loader-card.js'), 'utf8'), context);
        return {
            elements,
            runeliteLoader,
            window,
            focus: () => focus.forEach((fn) => fn()),
            select,
            hints,
            setData: (next) => (data = next),
            // what the character select screen was last told, and what its buttons do
            shown: () => select.show.mock.lastCall[0],
            names: () => select.show.mock.lastCall[0].data.characters.map(({ displayName }) => displayName),
            press: (action, ...args) => select.show.mock.lastCall[0].actions[action](...args)
        };
    }

    test('shows the characters when RuneLite can be opened, with the IP note', async () => {
        const card = loadCard();
        await flush();

        expect(card.elements['runelite-loader-character'].hidden).toBe(false);
        expect(card.names()).toEqual(['Lynx Titan', 'Odd', 'Zezima']);
        expect(card.shown()).toMatchObject({ shown: true, welcome: true, adding: false, disabled: false, addNote: TEXT.ownIp, opener: { text: 'Open RuneLite', action: 'open' } });
    });

    test('removing all accounts empties the screen and says so', async () => {
        const card = loadCard();
        await flush();

        await card.press('removeAll');

        expect(card.runeliteLoader.removeCharacters).toHaveBeenCalledTimes(1);
        expect(card.names()).toEqual([]);
        expect(card.elements['runelite-loader-character-message'].textContent).toBe(TEXT.removedAll(3));
        expect(card.shown().status).toEqual({ error: '', message: TEXT.removedAll(3) });
    });

    test('removing one account keeps the others', async () => {
        const card = loadCard();
        await flush();

        await card.press('remove', 'char-odd');

        expect(card.runeliteLoader.removeCharacter).toHaveBeenCalledWith('char-odd');
        expect(card.runeliteLoader.removeCharacters).not.toHaveBeenCalled();
        expect(card.names()).toEqual(['Lynx Titan', 'Zezima']);
        expect(card.shown().status.message).toBe('Removed Odd.');
    });

    test('a removal that failed says why', async () => {
        const card = loadCard();
        await flush();
        card.runeliteLoader.removeCharacters.mockImplementationOnce(async () => ({ ...CHARACTERS, error: 'denied' }));

        await card.press('removeAll');

        expect(card.elements['runelite-loader-error'].textContent).toBe('denied');
        expect(card.shown().status).toEqual({ error: 'denied', message: '' });
        expect(card.names()).toHaveLength(3);
    });

    test('a switched-off Microbot++ keeps its Turn on button in view', async () => {
        const card = loadCard({ state: { visible: true, state: 'switched-off', opener: 'open', mode: 'runelite' } });
        await flush();

        expect(card.shown()).toMatchObject({ shown: true, welcome: false, opener: { action: 'open' } });
    });

    test('stays hidden before Microbot is added to RuneLite', async () => {
        const card = loadCard({ state: { visible: true, state: 'not-added', mode: 'runelite' } });
        await flush();

        expect(card.elements['runelite-loader-character'].hidden).toBe(true);
    });

    test('never picked shows the login file’s character, and picking that character is a choice', async () => {
        const card = loadCard({ characters: { ...CHARACTERS, chosen: 'char-old', picked: false } });
        await flush();
        expect(card.shown().data).toMatchObject({ chosen: 'char-old', picked: false });

        card.press('pick', 'char-old');
        await flush();
        expect(card.runeliteLoader.setCharacter).toHaveBeenCalledWith('char-old');
        expect(card.shown().data.picked).toBe(true);

        card.press('pick', 'char-old');
        await flush();
        expect(card.runeliteLoader.setCharacter).toHaveBeenCalledTimes(1);
    });

    test('coming back to the launcher shows the new look of a character', async () => {
        const card = loadCard({ mode: 'runelite' });
        await flush();
        const seen = { ...CHARACTERS, characters: CHARACTERS.characters.map((character) => ({ ...character, head: 'data:image/png;base64,aaaa' })) };
        card.runeliteLoader.characters.mockResolvedValueOnce(seen);

        card.focus();
        await flush();
        expect(card.shown().data).toEqual(seen);
    });

    test('a start refused because no account is chosen opens the character select screen', async () => {
        const error = 'Pick the Jagex account to play first.';
        const card = loadCard({ openResult: { ok: false, error } });
        await flush();

        card.elements['runelite-loader-action'].click();
        await flush();
        expect(card.select.open).toHaveBeenCalledTimes(1);
        expect(card.shown().status.error).toBe(error);

        card.press('pick', 'char-old');
        await flush();
        expect(card.shown().status.error).toBe('');
    });

    test('a missing character’s sentence shows once when the start fails with it', async () => {
        const sentence = 'That character is no longer in the launcher. Add its Jagex account again, or pick another one.';
        const card = loadCard({ characters: { ...CHARACTERS, missing: 'char-gone' }, openResult: { ok: false, error: sentence } });
        await flush();
        expect(card.elements['runelite-loader-character-warning'].textContent).toBe(sentence);

        card.elements['runelite-loader-action'].click();
        await flush();

        expect(card.elements['runelite-loader-error'].textContent).toBe(sentence);
        expect(card.elements['runelite-loader-character-warning'].textContent).toBe('');
    });

    test('Add that finds no new characters says the logins were renewed', async () => {
        const card = loadCard();
        await flush();
        card.runeliteLoader.login.mockResolvedValueOnce({ ...CHARACTERS, added: 0, renewed: false });

        await card.press('add');
        await flush();

        expect(card.elements['runelite-loader-character-message'].textContent).toBe("No new characters. Your existing characters' logins were renewed.");
    });

    test('Log in again with a login that did not include the character says so', async () => {
        const sentence = "That login didn't include Zezima. Log in to the Jagex account that has Zezima.";
        const card = loadCard({
            characters: { ...CHARACTERS, chosen: 'char-old' },
            openResult: { ok: false, error: "Zezima's Jagex login has expired. Press Log in again, then press Open RuneLite.", relogin: true, accountId: 'char-old' }
        });
        await flush();
        card.elements['runelite-loader-action'].click();
        await flush();
        card.runeliteLoader.login.mockResolvedValueOnce({ ...CHARACTERS, chosen: 'char-old', added: 0, renewed: false, error: sentence });

        await card.press('add', 'char-old');
        await flush();

        expect(card.elements['runelite-loader-error'].textContent).toBe(sentence);
        expect(card.elements['runelite-loader-character-message'].textContent).toBe('');
        expect(card.shown().expired).toEqual(['char-old']);
    });

    test('picking a character saves it and shows the proxy warning, and RuneLite can still be opened', async () => {
        const card = loadCard();
        await flush();

        card.press('pick', 'char-new');
        await flush();

        expect(card.runeliteLoader.setCharacter).toHaveBeenCalledWith('char-new');
        expect(card.elements['runelite-loader-character-warning'].textContent).toBe(PROXY_WARNING);
        expect(card.elements['runelite-loader-action'].disabled).toBe(false);

        card.elements['runelite-loader-action'].click();
        await flush();

        expect(card.runeliteLoader.open).toHaveBeenCalledTimes(1);
        expect(card.hints).toEqual(["Checking Lynx Titan's Jagex login..."]);
    });

    test('Open RuneLite waits for a choice that is still being saved', async () => {
        const card = loadCard();
        await flush();
        let release;
        card.runeliteLoader.setCharacter.mockImplementation(
            (accountId) => new Promise((resolve) => (release = () => resolve({ ...CHARACTERS, chosen: accountId, picked: true })))
        );

        card.press('pick', 'char-old');
        card.elements['runelite-loader-action'].click();
        await flush();
        expect(card.runeliteLoader.open).not.toHaveBeenCalled();

        release();
        await flush();
        expect(card.runeliteLoader.open).toHaveBeenCalledTimes(1);
    });

    test('an expired login shows the message, and Log in again belongs to that character only', async () => {
        const error = "Zezima's Jagex login has expired. Press Log in again, then press Open RuneLite.";
        const card = loadCard({ characters: { ...CHARACTERS, chosen: 'char-old', picked: true }, openResult: { ok: false, error, relogin: true, accountId: 'char-old' } });
        await flush();

        card.elements['runelite-loader-action'].click();
        await flush();

        expect(card.elements['runelite-loader-error'].textContent).toBe(error);
        expect(card.elements['runelite-loader-hint'].textContent).toBe(TEXT.added);
        expect(card.shown().expired).toEqual(['char-old']);

        card.press('pick', 'char-new');
        await flush();
        expect(card.shown().expired).toEqual(['char-old']);
    });

    test('Log in again logs in for that character and leaves the mode only when its session is renewed', async () => {
        const error = "Zezima's Jagex login has expired. Press Log in again, then press Open RuneLite.";
        const card = loadCard({ characters: { ...CHARACTERS, chosen: 'char-old', picked: true }, openResult: { ok: false, error, relogin: true, accountId: 'char-old' } });
        await flush();
        card.elements['runelite-loader-action'].click();
        await flush();

        card.runeliteLoader.login.mockResolvedValueOnce({ ...CHARACTERS, chosen: 'char-old', picked: true, added: 0, renewed: false });
        await card.press('add', 'char-old');
        await flush();
        expect(card.runeliteLoader.login).toHaveBeenLastCalledWith('char-old');
        expect(card.shown().expired).toEqual(['char-old']);

        card.runeliteLoader.login.mockResolvedValueOnce({ ...CHARACTERS, chosen: 'char-old', picked: true, added: 0, renewed: true });
        await card.press('add', 'char-old');
        await flush();
        expect(card.shown().expired).toEqual([]);
    });

    test('Add Jagex account logs in from the card and shows the one new character the launcher selected', async () => {
        const card = loadCard();
        await flush();
        const added = { characters: [...CHARACTERS.characters, { accountId: 'char-woox', displayName: 'Woox', proxy: null }], chosen: 'char-woox', picked: true, added: 1, renewed: false };
        card.runeliteLoader.login.mockResolvedValueOnce(added);

        await card.press('add');
        await flush();

        expect(card.runeliteLoader.login).toHaveBeenCalledWith(null);
        expect(card.names()).toContain('Woox');
        expect(card.shown().data.chosen).toBe('char-woox');
        expect(card.elements['runelite-loader-character-message'].textContent).toBe('');
    });

    test('several new characters ask the member to pick one', async () => {
        const card = loadCard();
        await flush();
        card.runeliteLoader.login.mockResolvedValueOnce({ ...CHARACTERS, added: 3, renewed: false });

        await card.press('add');
        await flush();

        expect(card.elements['runelite-loader-character-message'].textContent).toBe('Added 3 characters. Pick the one to play.');
    });

    test('a login already open shows one sentence', async () => {
        const card = loadCard();
        await flush();
        card.runeliteLoader.login.mockResolvedValueOnce({ ...CHARACTERS, error: 'A Jagex login is already open in your browser.' });

        await card.press('add');
        await flush();

        expect(card.elements['runelite-loader-error'].textContent).toBe('A Jagex login is already open in your browser.');
    });

    test('a login in progress can be cancelled, and nothing else can start', async () => {
        const card = loadCard();
        await flush();
        let finish;
        card.runeliteLoader.login.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({ ...CHARACTERS, cancelled: true }))));

        card.press('add');
        await flush();
        expect(card.shown()).toMatchObject({ adding: true, disabled: true });

        card.press('add');
        card.press('removeAll');
        card.press('cancel');
        await flush();
        expect(card.window.electron.cancelAuthFlow).toHaveBeenCalledTimes(1);
        expect(card.runeliteLoader.login).toHaveBeenCalledTimes(1);
        expect(card.runeliteLoader.removeCharacters).not.toHaveBeenCalled();

        finish();
        await flush();
        expect(card.shown()).toMatchObject({ adding: false, disabled: false });
    });

    test('the result is shown on the latest card state, not the one from before the check', async () => {
        const card = loadCard({
            characters: { ...CHARACTERS, chosen: 'char-old', picked: true },
            openResult: () => ({ ok: true, message: 'RuneLite is starting as Zezima. Microbot will be in the sidebar.', opener: undefined })
        });
        await flush();

        card.elements['runelite-loader-action'].click();
        await flush();

        expect(card.elements['runelite-loader-hint'].textContent).toBe('RuneLite is starting as Zezima. Microbot will be in the sidebar.');
        jest.advanceTimersByTime(6000);
        expect(card.elements['runelite-loader-hint'].textContent).toBe(TEXT.added);
    });

    test('the sidebar can refresh the picker', async () => {
        const card = loadCard();
        await flush();
        card.setData({ ...CHARACTERS, characters: [CHARACTERS.characters[2]] });

        await card.window.refreshRuneliteCharacters();

        expect(card.names()).toEqual(['Zezima']);
    });

    test('without the character calls (older main process) the card still works', async () => {
        const card = loadCard({ characterApi: false });
        await flush();

        expect(card.elements['runelite-loader-action'].textContent).toBe('Open RuneLite');
        expect(card.shown().shown).toBe(false);
        card.elements['runelite-loader-action'].click();
        await flush();
        expect(card.runeliteLoader.open).toHaveBeenCalledTimes(1);
        expect(card.hints).toEqual([TEXT.added]);
    });
});

describe('character picker markup and wiring', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const $ = cheerio.load(html);

    test('sits inside the card, hidden until the card shows it', () => {
        expect($('#runelite-loader #runelite-loader-character').length).toBe(1);
        expect($('#runelite-loader-character').attr('hidden')).toBeDefined();
        expect($('#runelite-loader-character #character-select-open').attr('aria-controls')).toBe('character-select');
        expect($('#runelite-stage #character-select').attr('hidden')).toBeDefined();
        // the other screens on the wall lie over it, so they come later
        expect($('#character-select ~ #account-memory, #character-select ~ #proxy-links, #character-select ~ #mouse-recorder').length).toBe(3);
        expect($('script[src="character-select-card.js"] ~ script[src="runelite-loader-card.js"]').length).toBe(1);
        expect($('#runelite-loader-character #runelite-loader-character-message').length).toBe(1);
    });

    test('one card holds the account with its type, its proxy and the only Play button', () => {
        expect($('.account-card').find('#character-select-open, #account-type, #account-proxy, #runelite-play').length).toBe(4);
        expect($('#account-type, #account-proxy').map((_, node) => $(node).attr('name')).get()).toEqual(['account-setting', 'account-setting']);
        expect($('.recordings-card').find('#mouse-recorder-open, #session-recorder-switch').length).toBe(2);
        expect($('#mouse-recorder #session-recorder-recordings').length).toBe(1);
    });

    test('the preload exposes the character calls', () => {
        const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
        expect(preload).toContain("characters: () => ipcRenderer.invoke('runelite-loader:characters')");
        expect(preload).toContain("setCharacter: (accountId) => ipcRenderer.invoke('runelite-loader:set-character', accountId)");
        expect(preload).toContain("removeCharacter: (accountId) => ipcRenderer.invoke('runelite-loader:remove-character', accountId)");
        expect(preload).toContain("login: (accountId) => ipcRenderer.invoke('runelite-loader:login', accountId)");
        expect(preload).toContain("ipcRenderer.on('runelite-loader:launch-status'");
    });

    test('the sidebar refreshes the picker wherever it changes accounts', () => {
        const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
        const calls = renderer.split('window.refreshRuneliteCharacters?.()').length - 1;
        expect(calls).toBe(8);
        expect(renderer).toMatch(/renderProxyList\(result\.proxies, properties\['proxyip'\]\);\r?\n\s*window\.refreshRuneliteCharacters\?\.\(\);/);
        expect(renderer).toMatch(/startAuthFlow\(getProxyValues\(\)\);\r?\n\s*window\.refreshRuneliteCharacters\?\.\(\);/);
        expect(renderer).toMatch(/deleteAccount\(accountId\);\r?\n\s*window\.refreshRuneliteCharacters\?\.\(\);/);
        expect(renderer).toMatch(/removeAccounts\(\);\r?\n\s*window\.refreshRuneliteCharacters\?\.\(\);/);
        expect(renderer).toMatch(/refreshAccounts\(getProxyValues\(\)\);\r?\n\s*window\.refreshRuneliteCharacters\?\.\(\);/);
        expect(renderer).toMatch(/if \(hasChanged\) \{\r?\n\s*window\.refreshRuneliteCharacters\?\.\(\);/);
    });

    test('main.js gives the card the same launch queue as the client launches', () => {
        const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
        const handlers = fs.readFileSync(path.join(__dirname, '..', 'libs', 'ipc-handlers.js'), 'utf8');
        expect(main).toContain("launchQueue: require(path.join(__dirname, 'libs', 'launch-queue.js'))()");
        expect(main).toContain('launchQueue: deps.launchQueue,');
        expect(handlers).toContain("const launchQueue = deps.launchQueue || require(path.join(projectDir, 'libs', 'launch-queue.js'))();");
    });

    describe('the linked proxies', () => {
        test('the old own-IP warning goes away once RuneLite can use the proxy', () => {
            expect(characterView({ ...CHARACTERS, chosen: 'char-new' }).warning).toBe(PROXY_WARNING);
            expect(characterView({ ...CHARACTERS, chosen: 'char-new' }, { proxies: true }).warning).toBe('');
        });
    });
});
