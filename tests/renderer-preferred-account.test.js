const fs = require('fs');
const path = require('path');
const vm = require('vm');

// A loose DOM stand-in: renderer.js builds the account list with plain element calls.
function element(extra = {}) {
    const el = {
        style: {},
        dataset: {},
        children: [],
        attributes: {},
        listeners: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        getAttribute(name) { return this.attributes[name]; },
        removeAttribute(name) { delete this.attributes[name]; },
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        append(...nodes) { this.children.push(...nodes); },
        appendChild(node) { this.children.push(node); return node; },
        replaceChildren(...nodes) { this.children = nodes; },
        querySelector: () => null,
        querySelectorAll: () => [],
        focus() {},
        contains: () => false,
        closest: () => null,
        getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 }),
        cloneNode: () => element(),
        ...extra
    };
    return el;
}

function select() {
    const changes = [];
    const el = element({
        options: [],
        selectedIndex: -1,
        changes,
        dispatchEvent(event) {
            changes.push(this.value);
            (this.listeners[event.type] || []).forEach((fn) => fn({ target: this }));
        }
    });
    Object.defineProperty(el, 'value', {
        get() { return this.selectedIndex >= 0 ? this.options[this.selectedIndex].value : ''; },
        set(v) { this.selectedIndex = this.options.findIndex((o) => o.value === v); }
    });
    Object.defineProperty(el, 'innerHTML', { set() { this.options = []; this.selectedIndex = -1; } });
    el.appendChild = function (option) {
        this.options.push(option);
        if (this.selectedIndex < 0) this.selectedIndex = 0;
        return option;
    };
    return el;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function findAll(node, predicate, found = []) {
    if (!node || typeof node !== 'object') return found;
    if (predicate(node)) found.push(node);
    (node.children || []).forEach((child) => findAll(child, predicate, found));
    return found;
}

describe('a starred account and a pinned profile per account', () => {
    let context;
    let electron;
    let elements;
    let properties;
    let accountsFile;

    const load = (accounts) => {
        accountsFile = accounts;
        vm.runInContext(`accounts = ${JSON.stringify(accounts)};`, context);
        elements.character.innerHTML = '';
        accounts.forEach((a) => elements.character.appendChild({ value: a.accountId }));
    };

    beforeEach(() => {
        properties = {};
        accountsFile = [];
        elements = {
            character: select(),
            profile: select(),
            play: element(),
            logout: element(),
            'add-accounts': element(),
            'accounts-dropdown-container': element(),
            'unused': element()
        };
        ['default', 'Main', 'Alt'].forEach((value) => elements.profile.appendChild({ value }));
        const noop = () => {};
        electron = {
            ipcRenderer: { receive: noop },
            logError: noop,
            errorAlert: jest.fn(),
            readProperties: async () => JSON.parse(JSON.stringify(properties)),
            writeProperties: jest.fn(async (p) => { properties = JSON.parse(JSON.stringify(p)); }),
            readAccounts: async () => JSON.parse(JSON.stringify(accountsFile)),
            setProfileJagexAccount: jest.fn(async () => ({ success: true })),
            openClient: jest.fn(async () => ({})),
            alerts: null
        };
        context = vm.createContext({
            window: { electron, addEventListener: noop },
            document: {
                getElementById: (id) => elements[id] || null,
                createElement: () => element(),
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener: noop,
                removeEventListener: noop,
                body: element()
            },
            Event: class { constructor(type) { this.type = type; } },
            console,
            setImmediate,
            requestAnimationFrame: (fn) => fn(),
            getComputedStyle: () => ({ getPropertyValue: () => '' }),
            sessionStorage: { getItem: () => null, setItem: noop }
        });
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), context);
        vm.runInContext('wireAccountChange();', context);
    });

    test('with nothing starred, start-up selects the first account and then the last one used, as before', async () => {
        properties.selected_account = 'b1';
        load([{ accountId: 'a1', displayName: 'A' }, { accountId: 'b1', displayName: 'B' }]);
        await context.selectStartupAccount(accountsFile);
        await flush();
        expect(elements.character.changes).toEqual(['a1', 'b1']);
        expect(elements.character.value).toBe('b1');
        expect(properties.preferred_account).toBeUndefined();
    });

    test('after a restart a starred account is selected first, with no change event for another account', async () => {
        properties.selected_account = 'b1';
        properties.preferred_account = 'c1';
        load([{ accountId: 'a1' }, { accountId: 'b1' }, { accountId: 'c1' }]);
        await context.selectStartupAccount(accountsFile);
        await flush();
        expect(elements.character.changes).toEqual(['c1']);
        expect(elements.character.value).toBe('c1');
    });

    test('a star on an account that was deleted is cleared at start-up', async () => {
        properties.preferred_account = 'gone';
        properties.selected_account = 'b1';
        load([{ accountId: 'a1' }, { accountId: 'b1' }]);
        await context.selectStartupAccount(accountsFile);
        await flush();
        expect(properties.preferred_account).toBeUndefined();
        expect(elements.character.value).toBe('b1');
    });

    test('a failed accounts read does not clear the star', async () => {
        properties.preferred_account = 'a1';
        load([]);
        await context.selectStartupAccount(null);
        expect(properties.preferred_account).toBe('a1');
    });

    test('a star follows a renamed account, since it is kept by account ID', async () => {
        properties.preferred_account = 'a1';
        load([{ accountId: 'a1', displayName: 'New name' }, { accountId: 'b1' }]);
        expect(await context.resolvePreferredAccount()).toBe('a1');
    });

    test('starring one account unstars the other; starring it again removes the star', async () => {
        load([{ accountId: 'a1' }, { accountId: 'b1' }]);
        await context.togglePreferredAccount('a1');
        expect(properties.preferred_account).toBe('a1');
        await context.togglePreferredAccount('b1');
        expect(properties.preferred_account).toBe('b1');
        await context.togglePreferredAccount('b1');
        expect(properties.preferred_account).toBeUndefined();
    });

    test('the account list shows a star button that is pressed only on the starred account', async () => {
        properties.preferred_account = 'b1';
        load([{ accountId: 'a1', displayName: 'A' }, { accountId: 'b1', displayName: 'B' }]);
        await context.resolvePreferredAccount();
        context.renderAccountsList();
        const toggle = findAll(elements['accounts-dropdown-container'], (n) => n.className === 'accounts-dropdown-toggle')[0];
        toggle.listeners.click.forEach((fn) => fn({ stopPropagation() {}, preventDefault() {} }));
        const stars = findAll(elements['accounts-dropdown-container'], (n) => n.className === 'account-option-star');
        expect(stars.map((s) => s.attributes['aria-pressed'])).toEqual(['false', 'true']);
        expect(stars.every((s) => /<svg/.test(s.innerHTML))).toBe(true);
    });

    test('deleting the starred account clears the star', async () => {
        properties.preferred_account = 'a1';
        load([{ accountId: 'a1' }, { accountId: 'b1' }]);
        await context.resolvePreferredAccount();
        load([{ accountId: 'b1' }]);
        await context.resolvePreferredAccount();
        expect(properties.preferred_account).toBeUndefined();
    });

});
