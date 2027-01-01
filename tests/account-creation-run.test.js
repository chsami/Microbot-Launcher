const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const { TEXT } = require('../account-creation-card.js');

const PAGE = cheerio.load(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'));
const ID = 'account-creation-';
const PROXY = '198.51.100.7:1080:me:pw';
const STATE = { allowed: true, reason: '', maxPerRequest: 10, openLimit: null, dailyLimit: null, leftToday: null, limitMessage: '', tutorialWithProxy: true, tutorialWithoutProxy: true, inbox: true, accounts: [] };

const settle = async () => {
    for (let turn = 0; turn < 30; turn++) await Promise.resolve();
};

const element = (classes = '', hidden = false) => {
    const names = new Set(classes.split(' ').filter(Boolean));
    const listeners = {};
    const attributes = {};
    const node = {
        hidden, textContent: '', value: '', checked: false, disabled: false, dataset: {}, children: [],
        classList: {
            add: (name) => names.add(name),
            remove: (name) => names.delete(name),
            contains: (name) => names.has(name),
            toggle: (name, on) => (on ? names.add(name) : names.delete(name))
        },
        setAttribute: (name, value) => { attributes[name] = value; },
        getAttribute: (name) => attributes[name] ?? null,
        addEventListener: (name, listener) => { listeners[name] = listener; },
        append: (...added) => { node.children.push(...added); },
        replaceChildren: (...added) => { node.children = added; },
        scrollIntoView: () => {},
        focus: () => { document.activeElement = node; },
        click: () => listeners.click({ currentTarget: node, target: node })
    };
    return node;
};

const textOf = (node) => [node.textContent, ...node.children.map(textOf)].join(' ');

describe('signing up yourself', () => {
    let nodes;
    let signUps;
    let answer;
    let made;
    let details;
    let cancels;
    const $ = (id) => nodes[ID + id];
    const isOpen = () => !$('modal').classList.contains('auth-hidden');
    const click = async (id) => {
        $(id).click();
        await settle();
    };
    const end = async (result) => {
        signUps.at(-1).end(result);
        await settle();
    };
    const refresh = async (next) => {
        answer = next;
        await window.microbotAccountCreation.refresh();
        await settle();
    };
    const start = async (count) => {
        await click('open');
        $('count').value = String(count);
        $('proxy').value = `saved:${PROXY}`;
        await click('self');
    };

    beforeEach(async () => {
        nodes = {};
        PAGE(`[id^="${ID}"]`).each((_, node) => {
            const { id, class: classes, hidden } = node.attribs;
            nodes[id] = element(classes, hidden !== undefined);
        });
        signUps = [];
        made = 0;
        cancels = () => signUps.at(-1).end({ cancelled: true });
        answer = { available: true, email: 'me@example.com', state: STATE };
        details = async () => ({ name: `Name${++made}`, password: `pw${made}`, birthDate: '3 May 1990', email: `a${made}@inbox.test`, inbox: `i${made}`, inboxFailed: false });
        global.document = { getElementById: (id) => nodes[id] || null, createElement: () => element(), addEventListener: () => {}, removeEventListener: () => {} };
        global.window = {
            parseProxyLine: (address) => ({ address }),
            proxyLocation: ({ address }) => address,
            electron: {
                cancelAuthFlow: async () => {
                    cancels();
                    return true;
                },
                accountCreation: {
                    state: async () => answer,
                    details: () => details(),
                    name: async () => 'Other',
                    signIn: async () => true,
                    code: ({ after }) => new Promise((resolve) => { signUps.code = (code) => resolve({ after: after + 1, code }); }),
                    signUp: (proxy) => new Promise((resolve) => signUps.push({ proxy, end: resolve }))
                }
            }
        };
        jest.isolateModules(() => require('../account-creation-card.js'));
        window.microbotAccountCreation.setProxies([{ address: PROXY, label: 'Mine', location: '198.51.100.7:1080' }]);
        await refresh(answer);
    });
    afterEach(() => {
        delete global.document;
        delete global.window;
    });

    test('goes through the accounts one after the other and comes back into view for the next', async () => {
        await start(2);
        expect($('signing-title').textContent).toBe(TEXT.selfTitle(1, 2));
        await click('close');
        await end({ added: 1 });
        expect(signUps.map(({ proxy }) => proxy)).toEqual([PROXY, PROXY]);
        expect(isOpen()).toBe(true);
        expect($('name').textContent).toBe('Name2');
        await end({ added: 1 });
        expect($('signing').hidden).toBe(true);
        expect($('message').textContent).toBe(TEXT.selfAdded(2));
        expect($('made-list').children.length).toBe(2);
    });

    test('a failure keeps its reason after closing, and trying again drops the old code', async () => {
        await start(1);
        signUps.code('48213');
        await settle();
        expect($('code').textContent).toBe('48213');
        await end({ error: 'The window was closed.' });
        await click('close');
        await click('open');
        expect($('message').textContent).toBe('The window was closed.');
        expect($('signing-title').textContent).toBe(TEXT.selfFailed(1, 1));
        expect($('signing-steps').hidden).toBe(true);
        await click('signed');
        expect(signUps.length).toBe(2);
        expect($('name').textContent).toBe('Name1');
        expect($('code').textContent).toBe(TEXT.codeWaiting);
        expect($('message').textContent).toBe('');
    });

    test('signing out keeps the sign-up in view and starts no other one', async () => {
        await start(2);
        await refresh({ available: false });
        expect(isOpen()).toBe(true);
        expect($('open').hidden).toBe(false);
        expect($('signing').hidden).toBe(false);
        await end({ added: 1 });
        expect(signUps.length).toBe(1);
        expect($('message').textContent).toBe(TEXT.selfSignedOut);
        expect(textOf($('made-list'))).toContain('a1@inbox.test');
        expect($('form').hidden).toBe(true);
    });

    test('somebody else who signs in never sees the details', async () => {
        await start(2);
        await refresh({ available: false });
        await refresh({ available: true, email: 'other@example.com', state: STATE });
        expect(signUps.length).toBe(1);
        expect($('signing').hidden).toBe(true);
        expect($('made').hidden).toBe(true);
        expect($('made-list').children.length).toBe(0);
        expect($('name').textContent).toBe('');
        expect($('password').textContent).toBe('');
    });

    test('the next person sees nothing of a sign-up that is still saving, and the first one gets it back', async () => {
        await start(2);
        cancels = () => {};
        await click('skip');
        await refresh({ email: 'other@example.com', error: 'No answer.' });
        expect($('password').textContent).toBe('');
        expect($('email').textContent).toBe(TEXT.selfStopping);
        expect(textOf($('made-list'))).not.toContain('Name1');
        await end({ added: 1 });
        expect(signUps.length).toBe(1);
        expect($('made').hidden).toBe(true);
        await refresh({ available: true, email: 'me@example.com', state: STATE });
        expect(textOf($('made-list'))).toContain('a1@inbox.test');
        expect(textOf($('made-list'))).toContain(TEXT.madeAdded);
    });

    test('nothing stays in the closed screen for somebody else who may not create accounts', async () => {
        await start(1);
        await end({ error: 'The window was closed.' });
        expect($('password').textContent).not.toBe('');
        await refresh({ available: false, email: 'other@example.com' });
        ['email', 'code', 'name', 'password', 'birth'].forEach((id) => expect($(id).textContent).toBe(''));
        expect($('made-list').children.length).toBe(0);
        expect($('open').hidden).toBe(true);
    });

    test('details that can not be made are asked again', async () => {
        const works = details;
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        details = async () => { throw new Error('broken'); };
        await start(1);
        expect($('message').textContent).toBe(TEXT.selfUnexpected);
        expect($('signed').disabled).toBe(false);
        details = works;
        await click('signed');
        expect($('name').textContent).toBe('Name1');
        expect(signUps.length).toBe(1);
        warn.mockRestore();
    });

    test('stopping too late still tells why the account was not added', async () => {
        await start(1);
        cancels = () => {};
        await click('stop');
        await end({ error: 'Jagex has no character yet.' });
        expect($('message').textContent).toBe('Jagex has no character yet.');
        expect($('signing').hidden).toBe(true);
    });
});
