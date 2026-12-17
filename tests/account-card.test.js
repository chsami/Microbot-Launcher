const fs = require('fs');
const path = require('path');
const vm = require('vm');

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
    const ids = ['user-session', 'session-email', 'session-hint', 'account-avatar', 'signin-btn', 'signout-btn',
        'change-password-btn', 'remote-start-row'];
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
    test('signed out is the quiet one-line card with a Sign in link', () => {
        const { elements, update } = loadRenderer();
        update('');
        expect(elements['user-session'].classList.has('hidden')).toBe(false);
        expect(elements['user-session'].classList.has('account-card--quiet')).toBe(true);
        expect(elements['user-session'].classList.has('signed-in')).toBe(false);
        expect(elements['session-email'].textContent).toBe('Microbot account (optional)');
        expect(elements['signin-btn'].classList.has('hidden')).toBe(false);
        expect(elements['signout-btn'].classList.has('hidden')).toBe(true);
    });

    test('signed in is unchanged: email, hint, initial, Sign out', () => {
        const { elements, update } = loadRenderer();
        update('me@example.com');
        expect(elements['user-session'].classList.has('hidden')).toBe(false);
        expect(elements['user-session'].classList.has('account-card--quiet')).toBe(false);
        expect(elements['user-session'].classList.has('signed-in')).toBe(true);
        expect(elements['session-email'].textContent).toBe('me@example.com');
        expect(elements['session-hint'].textContent).toBe('Microbot account');
        expect(elements['account-avatar'].textContent).toBe('M');
        expect(elements['signin-btn'].classList.has('hidden')).toBe(true);
        expect(elements['signout-btn'].classList.has('hidden')).toBe(false);
    });

    test('signing out again restores the quiet card', () => {
        const { elements, update } = loadRenderer();
        update('me@example.com');
        update('');
        expect(elements['user-session'].classList.has('account-card--quiet')).toBe(true);
    });

    test('the quiet card stays out of the snow catchers and keeps a faint background on theme images', () => {
        const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
        expect(read('libs/christmas.js')).toContain('.account-card:not(.account-card--quiet) .account-action.primary');
        expect(read('css/styles.css')).toMatch(/:root\[data-theme-image="on"\] \.account-card--quiet \{[^}]*background: color-mix/);
    });
});
