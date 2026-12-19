const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { element, select, flush, findAll } = require('./__fixtures__/renderer-dom.js');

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
            'preferred-profile': element({ hidden: true })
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
            setProfileJagexAccount: jest.fn(async (id, profile) => {
                const account = accountsFile.find((a) => a.accountId === id);
                if (account) account.profile = profile;
                return { success: true };
            }),
            setPreferredProfileJagexAccount: jest.fn(async (id, profile) => {
                const account = accountsFile.find((a) => a.accountId === id);
                if (!account) return { error: 'Account not found' };
                if (profile) account.preferredProfile = profile;
                else delete account.preferredProfile;
                return { success: true };
            }),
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
    });

    test('deleting the starred account clears the star', async () => {
        properties.preferred_account = 'a1';
        load([{ accountId: 'a1' }, { accountId: 'b1' }]);
        await context.resolvePreferredAccount();
        load([{ accountId: 'b1' }]);
        await context.resolvePreferredAccount();
        expect(properties.preferred_account).toBeUndefined();
    });

    test('Play starts the profile just picked, even before accounts.json is read again', async () => {
        load([{ accountId: 'a1', profile: 'Alt' }]);
        context.updateCharacterSelection('a1', { suppressRender: true });
        await flush();
        elements.profile.value = 'Main';
        for (const fn of elements.profile.listeners.change) await fn({ target: elements.profile });
        vm.runInContext('resolveLaunchVersion = async () => "2.0.0"; recordClientUse = async () => {};', context);
        elements['loader-container'] = element();
        await context.openClient();
        expect(electron.openClient.mock.calls[0][2].profile).toBe('Main');
    });
});
