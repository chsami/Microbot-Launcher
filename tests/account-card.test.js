const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cheerio = require('cheerio');

jest.mock('../libs/oauth-jagex.js', () => ({
    startAuthFlow: jest.fn(),
    writeAccountsToFile: jest.fn()
}));

function element() {
    const classes = new Set();
    return {
        textContent: '',
        innerHTML: '',
        title: '',
        dataset: {},
        classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), has: (c) => classes.has(c) },
        setAttribute: () => {},
        addEventListener: () => {}
    };
}

function loadRenderer() {
    const ids = ['user-session', 'session-email', 'signin-btn', 'signout-btn', 'change-password-btn', 'remote-start-row'];
    const elements = Object.fromEntries(ids.map((id) => [id, element()]));
    const noop = () => {};
    const context = vm.createContext({
        window: { electron: { ipcRenderer: { invoke: () => Promise.resolve(), receive: noop } }, addEventListener: noop },
        document: {
            getElementById: (id) => elements[id] || null,
            createElement: () => ({}),
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener: noop
        },
        console,
        sessionStorage: { getItem: () => null, setItem: noop }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), context);
    vm.runInContext('apiAuthEnabled = true', context);
    return { elements, update: context.updateSessionEmail };
}

describe('account card', () => {
    test('signed out says the account is optional and offers Sign in', () => {
        const { elements, update } = loadRenderer();
        update('');
        expect(elements['user-session'].classList.has('hidden')).toBe(false);
        expect(elements['user-session'].classList.has('signed-in')).toBe(false);
        expect(elements['session-email'].textContent).toBe('Microbot account (optional)');
        expect(elements['signin-btn'].classList.has('hidden')).toBe(false);
        expect(elements['signout-btn'].classList.has('hidden')).toBe(true);
    });

    test('signed in shows the email and Sign out', () => {
        const { elements, update } = loadRenderer();
        update('me@example.com');
        expect(elements['user-session'].classList.has('hidden')).toBe(false);
        expect(elements['user-session'].classList.has('signed-in')).toBe(true);
        expect(elements['session-email'].textContent).toBe('me@example.com');
        expect(elements['signin-btn'].classList.has('hidden')).toBe(true);
        expect(elements['signout-btn'].classList.has('hidden')).toBe(false);
    });

    test('signing out again brings Sign in back', () => {
        const { elements, update } = loadRenderer();
        update('me@example.com');
        update('');
        expect(elements['user-session'].classList.has('signed-in')).toBe(false);
        expect(elements['signin-btn'].classList.has('hidden')).toBe(false);
    });

    test('signed in, what belongs to the account is in the menu of its email', () => {
        const $ = cheerio.load(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'));
        expect($('#session-menu-btn #session-email').length).toBe(1);
        expect($('#session-menu-btn').attr('popovertarget')).toBe('account-menu');
        expect($('#account-menu[popover]').find('#account-menu-info, #change-password-btn, #signout-btn').length).toBe(3);
        expect($('#account-menu #signin-btn').length).toBe(0);
    });

    test('sits in the logo header, with the dashboard start switch outside it', () => {
        const $ = cheerio.load(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'));
        expect($('.game-logo #user-session #signout-btn').length).toBe(1);
        expect($('.sidebar > #remote-start-row').length).toBe(1);
    });
});
