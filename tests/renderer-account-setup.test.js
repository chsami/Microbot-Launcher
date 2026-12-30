const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { element, select, flush, findAll } = require('./__fixtures__/renderer-dom.js');
const { completeAccountSetups } = require('../libs/accounts-loader.js');

const P7 = '203.0.113.7:1080';
const P9 = '198.51.100.9:1080';

// Account C: no proxy, spoof on, 10 GB. Account F: another profile, 2 GB, spoof on, Proxy 7. Account K shares Proxy 7.
const C = { accountId: 'c', displayName: 'Account C', profile: 'default', clientRam: '10g', hwidSpoof: true, launchProxy: 'none' };
const F = { accountId: 'f', displayName: 'Account F', profile: 'Alpha', clientRam: '2g', hwidSpoof: true, launchProxy: P7 };
const K = { accountId: 'k', displayName: 'Account K', profile: 'default', clientRam: '1g', hwidSpoof: false, launchProxy: P7 };

describe('each account owns its profile, RAM, spoof and proxy', () => {
    let context;
    let electron;
    let elements;
    let properties;
    let accountsFile;

    const clone = (value) => JSON.parse(JSON.stringify(value));
    const setAccount = (id, change) => {
        const account = accountsFile.find((a) => a.accountId === id);
        if (!account) return { error: 'Account not found' };
        change(account);
        return { success: true };
    };

    const boot = async () => {
        elements = {
            character: select(),
            profile: select(),
            'client-ram': select(),
            'hwid-spoof': element({ checked: false }),
            'proxy-ip': select(),
            'account-setup-note': element({ textContent: '' }),
            'loader-container': element(),
            'accounts-dropdown-container': element(),
            play: element(),
            logout: element(),
            'add-accounts': element()
        };
        ['1g', '2g', '4g'].forEach((value) => elements['client-ram'].appendChild({ value, dataset: {} }));
        const noop = () => {};
        electron = {
            ipcRenderer: { receive: noop },
            logError: jest.fn(),
            errorAlert: jest.fn(),
            readProperties: async () => clone(properties),
            writeProperties: jest.fn(async (p) => { properties = clone(p); }),
            readAccounts: async () => clone(accountsFile),
            listProfiles: async () => ['Alpha', 'Beta'],
            completeAccountSetups: jest.fn(async (defaults) => {
                const changed = completeAccountSetups(accountsFile, defaults);
                return { success: true, changed };
            }),
            setProfileJagexAccount: jest.fn(async (id, profile) => setAccount(id, (a) => { a.profile = profile; })),
            setHwidSpoofJagexAccount: jest.fn(async (id, on) => setAccount(id, (a) => { a.hwidSpoof = on; })),
            setLaunchSettingJagexAccount: jest.fn(async (id, key, value) => setAccount(id, (a) => { a[key] = value; })),
            showConfirmationDialog: jest.fn(async () => false),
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
        vm.runInContext('resolveLaunchVersion = async () => "2.0.0"; recordClientUse = async () => {}; maybeShowProxyLoginInfo = async () => {};', context);
        vm.runInContext('wireAccountChange();', context);
        context.populateProfileSelector(['Alpha', 'Beta'], null);
        await context.setupRamInput();
        await context.setupHwidSpoofInput();
        await context.setupProxyInput();
        const data = await context.safeReadAccounts();
        vm.runInContext(`accounts = ${JSON.stringify(data)};`, context);
        await context.selectStartupAccount(data);
        await settle();
    };
    const settle = async () => {
        for (let i = 0; i < 6; i++) await flush();
    };
    const pick = async (id) => {
        context.updateCharacterSelection(id, { suppressRender: true });
        await settle();
    };
    const shown = () => ({
        profile: elements.profile.value,
        ram: elements['client-ram'].value,
        spoof: elements['hwid-spoof'].checked,
        proxy: elements['proxy-ip'].value
    });
    const change = async (id, value) => {
        const el = elements[id];
        if (id === 'hwid-spoof') el.checked = value;
        else el.value = value;
        for (const fn of el.listeners.change || []) await fn({ target: el });
        await settle();
    };

    beforeEach(async () => {
        properties = {
            client_ram: '4g',
            hwid_spoof: 'false',
            proxyip: P9,
            proxies: [{ name: 'Proxy 7', address: P7 }, { name: 'Proxy 9', address: P9 }]
        };
        accountsFile = [clone(C), clone(F), clone(K)];
        await boot();
    });

    test('C to F to C: all four values swap in place and each account comes back exactly', async () => {
        await pick('c');
        expect(shown()).toEqual({ profile: 'default', ram: '10g', spoof: true, proxy: '' });
        await pick('f');
        expect(shown()).toEqual({ profile: 'Alpha', ram: '2g', spoof: true, proxy: P7 });
        expect(elements['account-setup-note'].textContent).toBe('These settings apply to Account F only');
        await pick('c');
        expect(shown()).toEqual({ profile: 'default', ram: '10g', spoof: true, proxy: '' });
        expect(elements['account-setup-note'].textContent).toBe('These settings apply to Account C only');
    });

    test('a change saves to the selected account only', async () => {
        await pick('c');
        await change('client-ram', '4g');
        await change('hwid-spoof', false);
        await change('proxy-ip', P9);
        await change('profile', 'Beta');
        expect(accountsFile.find((a) => a.accountId === 'c')).toMatchObject({ clientRam: '4g', hwidSpoof: false, launchProxy: P9, profile: 'Beta' });
        expect(accountsFile.find((a) => a.accountId === 'f')).toEqual(F);
        await pick('f');
        expect(shown()).toEqual({ profile: 'Alpha', ram: '2g', spoof: true, proxy: P7 });
    });

    test('No proxy is a remembered choice: picking it saves direct on the account and Play starts direct', async () => {
        await pick('f');
        await change('proxy-ip', '');
        expect(accountsFile.find((a) => a.accountId === 'f').launchProxy).toBe('none');
        await context.openClient();
        expect(electron.openClient.mock.calls[0][1]).toEqual({ proxyIp: '' });
        expect(electron.showConfirmationDialog).not.toHaveBeenCalled();
    });

    test('after a restart both accounts keep their setup, and the starred one opens first', async () => {
        properties.preferred_account = 'f';
        await boot();
        expect(elements.character.value).toBe('f');
        expect(shown()).toEqual({ profile: 'Alpha', ram: '2g', spoof: true, proxy: P7 });
        await pick('c');
        expect(shown()).toEqual({ profile: 'default', ram: '10g', spoof: true, proxy: '' });
    });

    test('K shares Proxy 7 with F and starts through it without a warning', async () => {
        await pick('k');
        expect(shown().proxy).toBe(P7);
        await context.openClient();
        expect(electron.showConfirmationDialog).not.toHaveBeenCalled();
        expect(electron.openClient.mock.calls[0][1]).toEqual({ proxyIp: P7 });
    });

    test('the proxy menu says who uses each proxy', async () => {
        await pick('c');
        const labels = elements['proxy-ip'].options.map((o) => o.textContent);
        // the selected account is not repeated: the closed menu stays as short as before
        expect(labels).toContain('No proxy');
        expect(labels.find((l) => l.startsWith('Proxy 7'))).toBe('Proxy 7 (203.0.113.7:1080) · also used by Account F, Account K');
        // the selected entry keeps its plain name, so the closed menu looks as before
        await pick('f');
        const after = elements['proxy-ip'].options.map((o) => o.textContent);
        expect(after).toContain('Proxy 7 (203.0.113.7:1080)');
        expect(after).toContain('No proxy · also used by Account C');
        expect(labels.find((l) => l.startsWith('Proxy 9'))).toBe('Proxy 9 (198.51.100.9:1080)');
    });

    test('the profile menu marks the profile new accounts start on and who uses each profile', async () => {
        properties.default_profile = 'Beta';
        await boot();
        const labels = elements.profile.options.map((o) => o.textContent);
        expect(labels).toEqual(['Default', 'Alpha · also used by Account F', 'Beta · new accounts start here']);
        // the menu is filled again when profiles change; the labels come back with it
        context.populateProfileSelector(['Alpha', 'Beta'], 'default');
        expect(elements.profile.options.map((o) => o.textContent)).toEqual(labels);
    });

    test('each account row shows a star icon and one line with its setup', async () => {
        properties.preferred_account = 'f';
        await boot();
        context.renderAccountsList();
        const toggle = findAll(elements['accounts-dropdown-container'], (n) => n.className === 'accounts-dropdown-toggle')[0];
        toggle.listeners.click.forEach((fn) => fn({ stopPropagation() {}, preventDefault() {} }));
        const lines = findAll(elements['accounts-dropdown-container'], (n) => n.className === 'account-option-meta').map((n) => n.textContent);
        expect(lines).toEqual([
            'Default · 10 GB · Spoof on · No proxy',
            'Alpha · 2 GB · Spoof on · Proxy 7',
            'Default · 1 GB · Spoof off · Proxy 7'
        ]);
        const stars = findAll(elements['accounts-dropdown-container'], (n) => n.className === 'account-option-star');
        expect(stars.map((s) => s.attributes['aria-pressed'])).toEqual(['false', 'true', 'false']);
        expect(stars.every((s) => /<svg/.test(s.innerHTML))).toBe(true);
    });

    test('existing accounts start from the shared values they used before (migration)', async () => {
        const LOGIN = '192.0.2.5:1080';
        accountsFile = [{ accountId: 'old1', displayName: 'Old 1' }, { accountId: 'old2', displayName: 'Old 2', profile: 'Alpha', proxyIp: LOGIN }];
        properties.hwid_spoof = 'true';
        await boot();
        expect(accountsFile).toEqual([
            { accountId: 'old1', displayName: 'Old 1', profile: 'default', clientRam: '4g', hwidSpoof: true, launchProxy: P9 },
            { accountId: 'old2', displayName: 'Old 2', profile: 'Alpha', proxyIp: LOGIN, clientRam: '4g', hwidSpoof: true, launchProxy: LOGIN }
        ]);
        // the proxy it logged in through joins the saved list, as selecting the account used to do
        expect(properties.proxies.map((p) => p.address)).toContain(LOGIN);
        expect(properties.proxyip).toBe(P9);
    });

    test('a new account starts from the default profile plus the RAM, spoof and proxy of the account used last', async () => {
        properties.default_profile = 'Beta';
        await pick('c');
        await change('client-ram', '2g');
        await change('proxy-ip', '');
        accountsFile.push({ accountId: 'n', displayName: 'Account N' });
        const data = await context.safeReadAccounts();
        expect(data.find((a) => a.accountId === 'n')).toEqual({
            accountId: 'n', displayName: 'Account N', profile: 'Beta', clientRam: '2g', hwidSpoof: true, launchProxy: 'none'
        });
    });

    test('a proxy removed from the list asks before starting; Cancel starts nothing', async () => {
        accountsFile[1].launchProxy = '192.0.2.99:1080';
        await boot();
        await pick('f');
        expect(shown().proxy).toBe('missing');
        await context.openClient();
        expect(electron.showConfirmationDialog).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(electron.showConfirmationDialog.mock.calls[0])).not.toContain('192.0.2.99');
        expect(electron.openClient).not.toHaveBeenCalled();
        electron.showConfirmationDialog.mockResolvedValueOnce(true);
        await context.openClient();
        expect(electron.openClient.mock.calls[0][1]).toEqual({ proxyIp: '' });
    });

    test('redrawing the proxy menu (proxy manager, plan sync) keeps showing the account proxy', async () => {
        await pick('f');
        context.renderProxySelect(context.readSavedProxies(properties), P9);
        expect(shown().proxy).toBe(P7);
    });

    test('migration on start-up uses the saved values, even when an account with its own values is already selected', async () => {
        accountsFile.push({ accountId: 'old', displayName: 'Old' });
        vm.runInContext(`accounts = ${JSON.stringify([C, F, K])}; setupsCompletedOnce = false;`, context);
        await pick('f');
        vm.runInContext('setupsCompletedOnce = false;', context);
        await context.safeReadAccounts();
        expect(accountsFile.find((a) => a.accountId === 'old')).toMatchObject({ clientRam: '4g', hwidSpoof: false, launchProxy: P9 });
    });

    test('two reads at once both get the completed accounts', async () => {
        accountsFile.push({ accountId: 'n', displayName: 'Account N' });
        const [a, b] = await Promise.all([context.safeReadAccounts(), context.safeReadAccounts()]);
        expect(a.find((x) => x.accountId === 'n').launchProxy).toBeTruthy();
        expect(b.find((x) => x.accountId === 'n').launchProxy).toBeTruthy();
    });

    test('an invalid saved value is repaired', async () => {
        accountsFile[0].clientRam = 'lots';
        const data = await context.safeReadAccounts();
        expect(data.find((x) => x.accountId === 'c').clientRam).toMatch(/^\d+[mg]$/);
    });

    test('a profile change that finishes after another account was picked saves on the first account only', async () => {
        await pick('c');
        let release;
        electron.setProfileJagexAccount.mockImplementationOnce((id, profile) => new Promise((r) => { release = () => r(setAccount(id, (a) => { a.profile = profile; })); }));
        elements.profile.value = 'Beta';
        const done = elements.profile.listeners.change[0]({ target: elements.profile });
        context.updateCharacterSelection('f', { suppressRender: true });
        release();
        await done;
        await settle();
        expect(accountsFile.find((a) => a.accountId === 'c').profile).toBe('Beta');
        expect(vm.runInContext("accounts.find((a) => a.accountId === 'f').profile", context)).toBe('Alpha');
    });

    test('a plan proxy whose login rotated still counts its accounts', async () => {
        properties.proxies = [{ name: 'Plan', address: '203.0.113.7:1080:user:newpass', planId: 'p1' }, { name: 'Proxy 9', address: P9 }];
        accountsFile[1].launchProxy = '203.0.113.7:1080:user:oldpass';
        accountsFile[2].launchProxy = '203.0.113.7:1080:user:oldpass';
        await boot();
        await pick('c');
        expect(elements['proxy-ip'].options.map((o) => o.textContent)).toContain('Plan (203.0.113.7:1080) · also used by Account F, Account K');
    });

    test('Play right after a switch starts the new account with its own setup, even before the menus catch up', async () => {
        await pick('c');
        elements.character.value = 'f';
        await context.openClient();
        const [, proxy, account, ram, spoof] = electron.openClient.mock.calls[0];
        expect({ proxy, profile: account.profile, ram, spoof }).toEqual({ proxy: { proxyIp: P7 }, profile: 'Alpha', ram: '2g', spoof: true });
        await settle();
    });

    test('first run with no accounts shows the saved values and the default profile', async () => {
        accountsFile = [];
        properties.default_profile = 'Beta';
        await boot();
        expect(shown()).toEqual({ profile: 'Beta', ram: '4g', spoof: false, proxy: P9 });
        expect(elements['account-setup-note'].textContent).toBe('');
    });

    test('removing a proxy that accounts use says which, warns about the web dashboard, and keeps it on Cancel', async () => {
        elements['proxy-list'] = element();
        await pick('c');
        context.renderProxyList(context.readSavedProxies(properties), '');
        const removes = findAll(elements['proxy-list'], (n) => n.className === 'proxy-row-remove');
        await removes[0].listeners.click[0]();
        expect(electron.showConfirmationDialog).toHaveBeenCalledTimes(1);
        expect(electron.showConfirmationDialog.mock.calls[0][1]).toContain('Account F, Account K');
        expect(electron.showConfirmationDialog.mock.calls[0][1]).toMatch(/web dashboard will not start them/i);
        expect(properties.proxies.map((p) => p.address)).toContain(P7);
        // the selected account is named too when it is one of them
        await pick('f');
        context.renderProxyList(context.readSavedProxies(properties), '');
        await findAll(elements['proxy-list'], (n) => n.className === 'proxy-row-remove')[0].listeners.click[0]();
        expect(electron.showConfirmationDialog.mock.calls[1][1]).toContain('Account F, Account K');
    });

    test('a proxy or RAM change that fails to save shows the saved value again', async () => {
        await pick('f');
        electron.setLaunchSettingJagexAccount.mockResolvedValueOnce({ error: 'disk full' });
        await change('proxy-ip', P9);
        expect(shown().proxy).toBe(P7);
        electron.setLaunchSettingJagexAccount.mockResolvedValueOnce({ error: 'disk full' });
        await change('client-ram', '4g');
        expect(shown().ram).toBe('2g');
        expect(electron.errorAlert).toHaveBeenCalledTimes(2);
        // the message names the setting and keeps the raw error for the log
        expect(electron.errorAlert.mock.calls.map((c) => c[0])).toEqual([
            "Couldn't save the Proxy for Account F. Try again.",
            "Couldn't save the Client RAM for Account F. Try again."
        ]);
    });

    test('Use in the proxy manager saves on the account selected when it was pressed', async () => {
        elements['proxy-list'] = element();
        await pick('c');
        context.renderProxyList(context.readSavedProxies(properties), '');
        const use = findAll(elements['proxy-list'], (n) => n.className === 'proxy-row-use')[1];
        const done = use.listeners.click[0]();
        elements.character.value = 'k';
        await done;
        await settle();
        expect(accountsFile.find((a) => a.accountId === 'c').launchProxy).toBe(P9);
        expect(accountsFile.find((a) => a.accountId === 'k').launchProxy).toBe(P7);
    });

    test('a failed first migration still migrates from the saved values on the next read', async () => {
        await pick('f');
        accountsFile.push({ accountId: 'old', displayName: 'Old' });
        vm.runInContext('setupsCompletedOnce = false;', context);
        electron.completeAccountSetups.mockResolvedValueOnce({ error: 'busy' });
        await context.safeReadAccounts();
        await context.safeReadAccounts();
        expect(accountsFile.find((a) => a.accountId === 'old')).toMatchObject({ clientRam: '4g', launchProxy: P9 });
    });

    test("setting up the RAM menu after start-up keeps the starred account's RAM", async () => {
        properties.preferred_account = 'f';
        await boot();
        await context.setupRamInput();
        expect(shown().ram).toBe('2g');
    });

    test('Play reads the accounts again, so a profile renamed or deleted meanwhile is the one it starts', async () => {
        await pick('f');
        accountsFile.find((a) => a.accountId === 'f').profile = 'Gamma';
        await context.openClient();
        expect(electron.openClient.mock.calls[0][2].profile).toBe('Gamma');
    });

    test('Use in the proxy manager with an account selected changes only that account', async () => {
        elements['proxy-list'] = element();
        await pick('c');
        context.renderProxyList(context.readSavedProxies(properties), '');
        await findAll(elements['proxy-list'], (n) => n.className === 'proxy-row-use')[0].listeners.click[0]();
        expect(accountsFile.find((a) => a.accountId === 'c').launchProxy).toBe(P7);
        expect(properties.proxyip).toBe(P9);
    });

    test('an account whose saved proxy was removed says so, starts nothing without asking, and is not re-migrated', async () => {
        accountsFile[1].launchProxy = 'missing';
        await boot();
        expect(electron.completeAccountSetups).not.toHaveBeenCalled();
        await pick('f');
        expect(shown().proxy).toBe('missing');
        context.renderAccountsList();
        await context.openClient();
        expect(electron.showConfirmationDialog).toHaveBeenCalledTimes(1);
        expect(electron.openClient).not.toHaveBeenCalled();
        expect(context.accountSetupLine(accountsFile[1])).toBe('Alpha · 2 GB · Spoof on · Proxy removed');
    });

    test('an address saved by an earlier build is handed back for migration, and joins the saved list first', async () => {
        const LEGACY = '192.0.2.77:1080';
        accountsFile[0].launchProxy = LEGACY;
        accountsFile[0].launchProxyLegacy = true;
        await boot();
        expect(electron.completeAccountSetups).toHaveBeenCalled();
        expect(properties.proxies.map((p) => p.address)).toContain(LEGACY);
    });

    test('a slower switch handler for an earlier pick does not save or show that account after a later pick', async () => {
        await pick('c');
        electron.writeProperties.mockClear();
        let release;
        const slow = new Promise((r) => { release = r; });
        const fastRead = electron.readProperties;
        electron.readProperties = jest.fn(async () => { await slow; return fastRead(); });
        context.updateCharacterSelection('f', { suppressRender: true });
        await flush();
        electron.readProperties = fastRead;
        context.updateCharacterSelection('k', { suppressRender: true });
        await settle();
        release();
        await settle();
        expect(properties.selected_account).toBe('k');
        expect(shown()).toEqual({ profile: 'default', ram: '1g', spoof: false, proxy: P7 });
    });

    test('a profile that fails to save shows the saved profile again, logs the error, and shows a plain message', async () => {
        await pick('f');
        electron.setProfileJagexAccount.mockResolvedValueOnce({ error: 'disk full' });
        await change('profile', 'Beta');
        expect(shown().profile).toBe('Alpha');
        expect(electron.logError).toHaveBeenCalledWith(expect.stringContaining('disk full'));
        expect(electron.errorAlert).toHaveBeenCalledWith("Couldn't save the Profile for Account F. Try again.");
    });

    test('a save that finishes after the accounts were read again updates the current entry', async () => {
        await pick('f');
        electron.setLaunchSettingJagexAccount.mockImplementationOnce(async (id, key, value) => {
            vm.runInContext('accounts = JSON.parse(JSON.stringify(accounts));', context);
            return setAccount(id, (a) => { a[key] = value; });
        });
        await change('client-ram', '4g');
        expect(vm.runInContext("accounts.find((a) => a.accountId === 'f').clientRam", context)).toBe('4g');
    });

    test('a RAM save that fails after another account was picked leaves that account on its own RAM', async () => {
        await pick('c');
        let release;
        electron.setLaunchSettingJagexAccount.mockImplementationOnce(() => new Promise((r) => { release = () => r({ error: 'disk full' }); }));
        elements['client-ram'].value = '4g';
        const done = elements['client-ram'].listeners.change[0]({ target: elements['client-ram'] });
        await pick('f');
        release();
        await done;
        expect(shown().ram).toBe('2g');
    });

    test('defaults for no account selected are not drawn over an account picked meanwhile', async () => {
        await pick('f');
        let release;
        const fastRead = electron.readProperties;
        electron.readProperties = jest.fn(async () => { await new Promise((r) => { release = r; }); return fastRead(); });
        elements.character.value = '';
        const done = context.syncLaunchSettings(null);
        electron.readProperties = fastRead;
        elements.character.value = 'f';
        release();
        await done;
        expect(shown().ram).toBe('2g');
        expect(shown().profile).toBe('Alpha');
    });

    test('the proxy manager marks the proxy of the selected account as in use, never a launcher-wide one it does not use', async () => {
        elements['proxy-list'] = element();
        await pick('c');
        context.renderProxyList(context.readSavedProxies(properties), P7);
        const rows = findAll(elements['proxy-list'], (n) => typeof n.className === 'string' && n.className.startsWith('proxy-row') && n.className !== 'proxy-row-details' && !n.className.includes('-name') && !n.className.includes('-use') && !n.className.includes('-remove') && !n.className.includes('-location'));
        expect(rows.map((r) => r.className)).toEqual(['proxy-row', 'proxy-row']);
        await pick('f');
        context.renderProxyList(context.readSavedProxies(properties), P9);
        const after = findAll(elements['proxy-list'], (n) => n.className === 'proxy-row in-use');
        expect(after).toHaveLength(1);
    });

    test('adding the first proxy with an account on No proxy keeps that account on No proxy and marks nothing in use', async () => {
        properties.proxies = [];
        properties.proxyip = '';
        await boot();
        elements['proxy-list'] = element();
        await pick('c');
        await context.addProxiesFromText(P7);
        expect(shown().proxy).toBe('');
        expect(findAll(elements['proxy-list'], (n) => n.className === 'proxy-row in-use')).toHaveLength(0);
    });

    test('a removed proxy shows as a selected "Proxy removed: pick one", and picking No proxy saves direct', async () => {
        accountsFile[1].launchProxy = 'missing';
        await boot();
        await pick('f');
        const placeholder = elements['proxy-ip'].options.find((o) => o.value === 'missing');
        expect(placeholder.textContent).toBe('Proxy removed: pick one');
        expect(elements['proxy-ip'].value).toBe('missing');
        await change('proxy-ip', '');
        expect(accountsFile[1].launchProxy).toBe('none');
    });

    test('the removed-proxy question says the dashboard will not start the account either', async () => {
        accountsFile[1].launchProxy = 'missing';
        await boot();
        await pick('f');
        await context.openClient();
        expect(electron.showConfirmationDialog.mock.calls[0][1]).toContain('The web dashboard will not start Account F until you pick a proxy for it.');
    });

    test('a removed proxy maps getProxyValues() to empty, skips the proxy login notice, and matches the tooltip', async () => {
        accountsFile[1].launchProxy = 'missing';
        await boot();
        await pick('f');
        expect(elements['proxy-ip'].value).toBe('missing');
        expect(elements['proxy-ip'].title).toBe('Proxy removed: pick one');
        expect(context.getProxyValues()).toEqual({ proxyIp: '' });

        // Jagex login must not treat 'missing' as an active proxy or pop up the proxy login notice
        const proxyModal = element();
        const classes = new Set(['auth-hidden']);
        proxyModal.classList = {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c)
        };
        elements['proxy-login-info-modal'] = proxyModal;
        elements['proxy-login-info-ok'] = element();
        electron.startAuthFlow = jest.fn(async () => 'Authentication successful.');
        vm.runInContext('maybeShowProxyLoginInfo = function () { if (proxyLoginInfoShown || hideProxyLoginInfo || getProxyValues().proxyIp.trim() === "") return null; proxyLoginInfoShown = true; return Promise.resolve(); };', context);
        await context.runJagexLogin(elements['add-accounts']);
        expect(electron.startAuthFlow).toHaveBeenCalledWith({ proxyIp: '' });
        expect(vm.runInContext('proxyLoginInfoShown', context)).toBe(false);

        // Switching to an account with No proxy restores the direct tooltip
        await pick('c');
        expect(elements['proxy-ip'].title).toBe('Connect without a proxy');
    });
});
