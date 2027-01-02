const path = require('path');
const { orderAccounts } = require('./accounts-loader.js');
const setupProxyChoices = require('./proxy-choices.js');
const { parseProxyEndpoint } = setupProxyChoices;
const { rentalKey } = require('./rented-proxies.js');
const { refreshSession, peekSession, sessionExpired } = require('./jagex-session.js');
const credentials = require('./overwrite-credential-properties.js');
const setupCharacterHeads = require('./character-heads.js');

const CHARACTER_KEY = 'runeliteCharacter';
// One proxy for whichever character was chosen: replaced by LINKS_KEY, still read once from older settings.
const PROXY_KEY = 'runeliteProxy';
// accountId to proxy address, '' for no proxy. Older settings can hold a link for NO_CHARACTER, RuneLite without an account.
const LINKS_KEY = 'runeliteProxies';
const NO_CHARACTER = '';
const SESSION_TIMEOUT_MS = 20000;
const REQUEST_TIMEOUT_MS = 15000;

const MESSAGES = {
    expired: (name) => `${name}'s Jagex login has expired. Press Log in again, then press Open RuneLite.`,
    unchecked: (name, host) =>
        host
            ? `Couldn't check ${name}'s Jagex login through ${host}. Check that the proxy works, then try again.`
            : `Couldn't check ${name}'s Jagex login. Check your connection, then try again.`,
    notSaved: (name) => `${name}'s login could not be saved for RuneLite. Check that the .runelite folder in your home folder is writable, then try again.`,
    unknown: 'That character is no longer in the launcher. Add its Jagex account again, or pick another one.',
    pickFirst: 'Pick the Jagex account to play first.',
    addFirst: 'Add a Jagex account first. Microbot++ needs one to start RuneLite.',
    notChosen: "Couldn't save which character to log in as. Pick it again.",
    proxyNotSaved: "Couldn't save the proxy link. Try it again.",
    unknownProxy: 'That proxy is no longer saved in the launcher. Pick another one.',
    settings: "The launcher settings file (launcher-settings.json) can't be read, so the launcher doesn't know which character to log in as. Fix or delete that file in the .microbot folder, then try again.",
    loginOpen: 'A Jagex login is already open in your browser.',
    loginOpenRemove: 'A Jagex login is already open in your browser. Finish or close it, then try again.',
    startingRemove: 'RuneLite is starting. Try again in a moment.',
    notIncluded: (name) => `That login didn't include ${name}. Log in to the Jagex account that has ${name}.`,
    loginFailed: 'The Jagex login did not finish. Try again.',
    notRemoved: "Couldn't remove the login. Check that the .microbot folder in your home folder is writable, then try again."
};

function withinTime(promise, ms) {
    let timer = null;
    const late = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, timedOut: true }), ms);
    });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function proxyHost(proxyIp) {
    if (typeof proxyIp !== 'string' || !proxyIp.trim()) return null;
    const endpoint = parseProxyEndpoint(proxyIp);
    return { host: endpoint ? endpoint.host : null };
}

function byName(a, b) {
    const nameA = (a?.displayName || a?.accountId || '').toString().trim().toLowerCase();
    const nameB = (b?.displayName || b?.accountId || '').toString().trim().toLowerCase();
    if (nameA < nameB) return -1;
    if (nameA > nameB) return 1;
    return 0;
}

module.exports = function setupRuneliteCharacters(deps) {
    const { fs, log, microbotDir, home, readSettings, writeSetting, settingsFile } = deps;
    const accountsFile = path.join(microbotDir, 'accounts.json');
    const propertiesFile = path.join(microbotDir, 'resource_versions.json');
    const credentialDeps = { fs, path, homeDir: home, settingsFile, log };
    const sessionTimeoutMs = deps.sessionTimeoutMs || SESSION_TIMEOUT_MS;
    const onChecking = deps.onChecking || (() => {});
    const focusWindow = deps.focusWindow || (() => {});
    const onAdded = deps.onAdded || (() => '');
    const typeOf = deps.typeOf || (() => null);
    const heads = setupCharacterHeads({ fs, log, microbotDir });
    let loginRunning = false;
    let preparing = 0;

    const checkSession =
        deps.checkSession ||
        ((account) => {
            const { writeAccountsToFile } = require('./oauth-jagex.js');
            return refreshSession({ writeAccountsToFile, log }, account.sessionId, account.proxyIp, { timeoutMs: REQUEST_TIMEOUT_MS });
        });

    const checkSavedLogin =
        deps.peekSession ||
        ((account) => peekSession({ axios: require('axios'), log }, account.sessionId, account.proxyIp, { timeoutMs: REQUEST_TIMEOUT_MS }));

    const auth = () => deps.auth || require('./oauth-jagex.js');

    const readAccounts = () => {
        try {
            if (!fs.existsSync(accountsFile)) return [];
            const accounts = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
            return Array.isArray(accounts) ? orderAccounts(accounts).filter((account) => account.accountId) : [];
        } catch (error) {
            log.warn(`Could not read the Jagex accounts for Microbot in RuneLite: ${error?.message || error}`);
            return [];
        }
    };

    const find = (accounts, id) => accounts.find((account) => String(account.accountId) === id) || null;

    const fileLogin = () => {
        try {
            return credentials.readCredentialLogin(credentialDeps);
        } catch (error) {
            return null;
        }
    };

    const fileCharacter = (accounts) => {
        const id = fileLogin()?.characterId;
        return id && find(accounts, id) ? id : null;
    };

    const rawAccounts = () => {
        try {
            const value = fs.existsSync(accountsFile) ? JSON.parse(fs.readFileSync(accountsFile, 'utf8')) : [];
            return Array.isArray(value) ? value : [];
        } catch (error) {
            return [];
        }
    };

    const readProperties = () => {
        try {
            return (fs.existsSync(propertiesFile) && JSON.parse(fs.readFileSync(propertiesFile, 'utf8'))) || {};
        } catch (error) {
            return {};
        }
    };

    const proxyChoices = setupProxyChoices({ fs, path, microbotDir });

    const sameEndpoint = (a, b) => {
        const [one, two] = [parseProxyEndpoint(a), parseProxyEndpoint(b)];
        return Boolean(one && two && one.host === two.host && one.port === two.port);
    };

    // Proxies from Microbot get new passwords; the link follows the proxy, not the old password.
    const currentAddress = (address, properties) => {
        const value = address.trim();
        const saved = Array.isArray(properties.proxies) ? properties.proxies.filter((entry) => typeof entry?.address === 'string') : [];
        if (saved.some((entry) => entry.address.trim() === value)) return value;
        const rental = rentalKey(value);
        const match = saved.find((entry) => (rental ? rentalKey(entry.address) === rental : entry.planId && sameEndpoint(entry.address, value)));
        return match ? match.address.trim() : value;
    };

    const chosenId = (settings, accounts) => {
        const saved = settings[CHARACTER_KEY];
        if (typeof saved === 'string') return saved;
        const lastUsed = saved === undefined && fileCharacter(accounts);
        return lastUsed || (accounts.length === 1 ? String(accounts[0].accountId) : NO_CHARACTER);
    };

    const readLinks = (settings, accounts) => {
        const saved = settings[LINKS_KEY];
        const links = new Map(Object.entries(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}).filter(([, address]) => typeof address === 'string'));
        const old = settings[PROXY_KEY];
        const id = chosenId(settings, accounts);
        const withoutAccount = typeof settings[CHARACTER_KEY] !== 'string' && !(settings[CHARACTER_KEY] === undefined && fileCharacter(accounts));
        const owner = withoutAccount ? NO_CHARACTER : id;
        if (typeof old === 'string' && !links.has(owner)) links.set(owner, old.trim());
        // Whoever played without an account through a proxy keeps it on the account that takes over, unless that has its own.
        const spare = links.get(NO_CHARACTER);
        links.delete(NO_CHARACTER);
        if (spare && withoutAccount && id && !links.has(id) && !find(accounts, id).proxyIp) links.set(id, spare);
        return links;
    };

    const hasOldLinks = (settings) => typeof settings[PROXY_KEY] === 'string' || typeof settings[LINKS_KEY]?.[NO_CHARACTER] === 'string';

    const saveLinks = (links) => {
        if (!writeSetting(LINKS_KEY, Object.fromEntries(links))) return false;
        return typeof (readSettings() || {})[PROXY_KEY] !== 'string' || Boolean(writeSetting(PROXY_KEY, null));
    };

    // An account without a link keeps the proxy it was added through.
    const linkedAddress = (account, links, properties) => {
        const own = typeof account.proxyIp === 'string' ? account.proxyIp : '';
        return currentAddress(links.get(String(account.accountId)) ?? own, properties);
    };

    const throughLink = (account) => ({ ...account, proxyIp: linkedAddress(account, readLinks(readSettings() || {}, readAccounts()), readProperties()) });

    const savedProxies = (linked = []) => proxyChoices.savedProxies(readProperties(), [...rawAccounts(), ...linked.map((proxyIp) => ({ proxyIp }))]);

    const proxyAddress = () => {
        const settings = readSettings() || {};
        const accounts = readAccounts();
        const account = find(accounts, chosenId(settings, accounts));
        const address = account ? linkedAddress(account, readLinks(settings, accounts), readProperties()) : '';
        return address && parseProxyEndpoint(address) ? address : '';
    };

    const proxiesSaved = () => {
        const properties = readProperties();
        const addresses = [
            ...(Array.isArray(properties.proxies) ? properties.proxies.map((entry) => entry?.address) : []),
            properties.proxyip,
            ...rawAccounts().map((account) => account?.proxyIp)
        ];
        return addresses.some((address) => typeof address === 'string' && address.trim() && parseProxyEndpoint(address));
    };

    const list = () => {
        const accounts = readAccounts();
        const settings = readSettings() || {};
        const saved = settings[CHARACTER_KEY];
        const id = chosenId(settings, accounts);
        const chosen = find(accounts, id) ? id : null;
        const lastUsed = saved === undefined && fileCharacter(accounts);
        const links = readLinks(settings, accounts);
        const properties = readProperties();
        const addresses = new Map(accounts.map((account) => [account, linkedAddress(account, links, properties)]));
        const proxies = savedProxies([...addresses.values()]);
        const idOf = (account) => proxies.find((proxy) => proxy.address === addresses.get(account))?.id || '';
        return {
            characters: [...accounts].sort(byName).map((account) => ({
                accountId: String(account.accountId),
                displayName: String(account.displayName),
                type: typeOf(String(account.accountId)),
                head: heads.headOf(String(account.accountId)),
                proxy: proxyHost(addresses.get(account)),
                proxyId: idOf(account)
            })),
            chosen,
            picked: saved !== undefined || Boolean(chosen && !lastUsed),
            missing: typeof saved === 'string' && !chosen ? saved : null,
            proxiesSaved: proxiesSaved(),
            proxies: proxies.map(({ id, label, name, location }) => ({ id, label, name, location }))
        };
    };

    const linkProxy = (accountId, proxyId) => {
        const id = typeof accountId === 'string' ? accountId : '';
        const accounts = readAccounts();
        if (!find(accounts, id)) return { ...list(), error: MESSAGES.unknown };
        const links = readLinks(readSettings() || {}, accounts);
        const properties = readProperties();
        const known = savedProxies(accounts.map((account) => linkedAddress(account, links, properties)));
        const proxy = typeof proxyId === 'string' && proxyId ? known.find((entry) => entry.id === proxyId) : null;
        if (proxyId && !proxy) return { ...list(), error: MESSAGES.unknownProxy };
        try {
            if (!saveLinks(links.set(id, proxy ? proxy.address : ''))) return { ...list(), error: MESSAGES.proxyNotSaved };
        } catch (error) {
            log.warn(`Could not save a RuneLite proxy link: ${error?.message || error}`);
            return { ...list(), error: MESSAGES.proxyNotSaved };
        }
        return list();
    };

    const choose = (accountId) => {
        const id = typeof accountId === 'string' ? accountId : '';
        const accounts = readAccounts();
        if (!find(accounts, id)) return { ...list(), error: MESSAGES.unknown };
        try {
            const settings = readSettings() || {};
            // Older proxy choices belong to the character they were made for, so they move before that changes.
            if (hasOldLinks(settings) && !saveLinks(readLinks(settings, accounts))) return { ...list(), error: MESSAGES.notChosen };
            if (!writeSetting(CHARACTER_KEY, id)) return { ...list(), error: MESSAGES.notChosen };
        } catch (error) {
            log.warn(`Could not save the RuneLite character: ${error?.message || error}`);
            return { ...list(), error: MESSAGES.notChosen };
        }
        return list();
    };

    const clearLauncherLogin = (settings) => {
        try {
            if (!credentials.launcherWroteCurrent(credentialDeps, settings)) return false;
            credentials.removeCredentialProperties(credentialDeps);
            writeSetting(credentials.WRITTEN_KEY, null);
            log.info('Removed the Jagex login the launcher wrote to credentials.properties, so RuneLite no longer uses it.');
            return true;
        } catch (error) {
            log.warn(`Could not clear credentials.properties: ${error?.code || error?.message || error}`);
            return false;
        }
    };

    const check = async (account, how = checkSession) => {
        try {
            return await withinTime(Promise.resolve(how(account)), sessionTimeoutMs);
        } catch (error) {
            return { ok: false };
        }
    };

    const checkFileLogin = async () => {
        const login = fileLogin();
        const account = find(readAccounts(), login?.characterId);
        if (!account) return { ok: false, error: MESSAGES.pickFirst };
        const name = String(account.displayName);
        const expired = { ok: false, error: MESSAGES.expired(name), relogin: true, accountId: String(account.accountId) };
        if (!login.sessionId) return expired;
        onChecking(name);
        const result = await check({ ...throughLink(account), sessionId: login.sessionId }, checkSavedLogin);
        if (!result?.ok && sessionExpired(result)) {
            log.warn('The Jagex login in credentials.properties has expired; RuneLite was not started.');
            return expired;
        }
        return { ok: true };
    };

    const prepare = async () => {
        preparing += 1;
        try {
            return await prepareNow();
        } finally {
            preparing -= 1;
        }
    };

    const prepareNow = async () => {
        const settings = readSettings();
        if (!settings) return { ok: false, error: MESSAGES.settings };
        const accounts = readAccounts();
        if (settings[CHARACTER_KEY] === undefined && fileCharacter(accounts)) return checkFileLogin();
        const saved = chosenId(settings, accounts);
        if (!saved) return { ok: false, error: accounts.length ? MESSAGES.pickFirst : MESSAGES.addFirst };
        const account = find(accounts, saved);
        if (!account) return { ok: false, error: MESSAGES.unknown };
        // The only account is the default; saved, so it stays the choice when more are added.
        const { error } = settings[CHARACTER_KEY] === saved ? {} : choose(saved);
        if (error) return { ok: false, error };
        const name = String(account.displayName);
        const linked = throughLink(account);
        const proxy = proxyHost(linked.proxyIp);
        if (!account.sessionId) return { ok: false, error: MESSAGES.expired(name), relogin: true, accountId: saved };
        onChecking(name);
        const result = await check(linked);
        if (!result?.ok) {
            const expired = sessionExpired(result);
            log.warn(`The chosen character's Jagex login ${expired ? 'has expired' : 'could not be checked'}; RuneLite was not started.`);
            if (expired) return { ok: false, error: MESSAGES.expired(name), relogin: true, accountId: saved };
            return { ok: false, error: MESSAGES.unchecked(name, proxy ? proxy.host || 'its proxy' : null) };
        }
        const fresh = readAccounts().find((entry) => String(entry.accountId) === saved && entry.sessionId) || account;
        try {
            credentials.writeCredentialProperties(credentialDeps, fresh);
        } catch (error) {
            log.warn(`Could not write credentials.properties for RuneLite: ${error?.code || 'unknown error'}`);
            return { ok: false, error: MESSAGES.notSaved(name) };
        }
        log.info('Wrote the chosen character to credentials.properties for RuneLite.');
        return { ok: true, touched: true, name };
    };

    const login = async (accountId) => {
        const { startAuthFlow, authFlowRunning } = auth();
        if (loginRunning || authFlowRunning?.()) return { ...list(), error: MESSAGES.loginOpen };
        const before = readAccounts();
        const target = typeof accountId === 'string' && accountId ? find(before, accountId) : null;
        if (accountId && !target) return { ...list(), error: MESSAGES.unknown };
        const proxyIp = target ? throughLink(target).proxyIp : '';
        loginRunning = true;
        try {
            await startAuthFlow({ proxy: { proxyIp }, keepProxies: true });
        } catch (error) {
            if (error?.code === 'CANCELLED') return { ...list(), cancelled: true };
            log.warn(`The Jagex login from the RuneLite card failed: ${error?.message || error}`);
            return { ...list(), error: error?.message || MESSAGES.loginFailed };
        } finally {
            loginRunning = false;
            focusWindow();
        }
        const after = readAccounts();
        const added = after.filter((account) => !find(before, String(account.accountId)));
        if (!target && added.length === 1) choose(String(added[0].accountId));
        const renewed = target ? Boolean(after.find((entry) => String(entry.accountId) === accountId && entry.sessionId && entry.sessionId !== target.sessionId)) : false;
        if (renewed && (readSettings() || {})[CHARACTER_KEY] === undefined) choose(accountId);
        const accountType = target ? '' : onAdded(added.map((account) => String(account.accountId)));
        const result = { ...list(), added: added.length, renewed, ...(accountType ? { accountType } : {}) };
        return target && !renewed ? { ...result, error: MESSAGES.notIncluded(String(target.displayName)) } : result;
    };

    // A login or a start in progress could write the removed accounts back.
    const cannotRemove = () => {
        if (loginRunning || auth().authFlowRunning?.()) return MESSAGES.loginOpenRemove;
        return preparing > 0 ? MESSAGES.startingRemove : '';
    };

    const removeOne = (accountId) => {
        const busy = cannotRemove();
        if (busy) return { ...list(), error: busy };
        const accounts = readAccounts();
        const id = typeof accountId === 'string' ? accountId : '';
        if (!id || !find(accounts, id)) return { ...list(), error: MESSAGES.unknown };
        if (accounts.length === 1) return removeAll();
        const settings = readSettings() || {};
        const links = readLinks(settings, accounts);
        const loggedIn = fileLogin()?.characterId === id;
        try {
            fs.writeFileSync(accountsFile, JSON.stringify(rawAccounts().filter((account) => String(account?.accountId) !== id), null, 2));
        } catch (error) {
            log.warn(`Could not remove a Jagex account: ${error?.code || 'unknown error'}`);
            return { ...list(), error: MESSAGES.notRemoved };
        }
        heads.remove([id]);
        if (loggedIn) clearLauncherLogin(settings);
        try {
            if (links.delete(id)) saveLinks(links);
            if (settings[CHARACTER_KEY] === id) writeSetting(CHARACTER_KEY, null);
        } catch (error) {
            log.warn(`Could not reset the RuneLite character: ${error?.message || error}`);
        }
        log.info('Removed 1 Jagex character from the launcher.');
        return { ...list(), removed: 1 };
    };

    const removeAll = () => {
        const busy = cannotRemove();
        if (busy) return { ...list(), error: busy };
        const accounts = readAccounts();
        const count = accounts.length;
        try {
            fs.rmSync(accountsFile, { force: true });
        } catch (error) {
            log.warn(`Could not remove the Jagex accounts: ${error?.code || error?.message || error}`);
            return { ...list(), error: MESSAGES.notRemoved };
        }
        heads.remove(accounts.map((account) => String(account.accountId)));
        const settings = readSettings() || {};
        clearLauncherLogin(settings);
        try {
            if (typeof settings[CHARACTER_KEY] === 'string') writeSetting(CHARACTER_KEY, null);
            if (settings[LINKS_KEY] || typeof settings[PROXY_KEY] === 'string') saveLinks(new Map());
        } catch (error) {
            log.warn(`Could not reset the RuneLite character: ${error?.message || error}`);
        }
        log.info(`Removed ${count} Jagex character(s) from the launcher.`);
        return { ...list(), removed: count };
    };

    return { list, accounts: readAccounts, choose, linkProxy, proxyAddress, prepare, login, removeOne, removeAll };
};

module.exports.CHARACTER_KEY = CHARACTER_KEY;
module.exports.PROXY_KEY = PROXY_KEY;
module.exports.LINKS_KEY = LINKS_KEY;
module.exports.MESSAGES = MESSAGES;
module.exports.proxyHost = proxyHost;
