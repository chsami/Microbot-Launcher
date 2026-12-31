const setupProxyChoices = require('./proxy-choices.js');
const { DEFAULT_PROFILE, DIRECT_PROXY, RAM_CHOICES, isRamSetting, sanitizeRam } = require('./start-options.js');
const types = require('./account-types.js');

const NEW_PROFILE_KEY = 'default_profile';
const MAX_PROFILE_LENGTH = 128;

const MESSAGES = {
    loginOpen: 'A Jagex login is already open in your browser. Finish or cancel it first.',
    unknownProxy: 'That proxy is no longer saved in the launcher. Pick another one.',
    unknownSetup: 'That setup is not one the launcher knows. Pick it again.',
    settings: 'The saved proxies could not be read. Nothing was logged in.',
    failed: 'The Jagex login did not finish. Try again.',
    notSetUp: 'Added, but its account type or proxy link could not be saved. Set it by hand.'
};

/**
 * Logs in to one row of the member's import list and gives its new characters that row's setup. The screen walks
 * through the rows. A row names a saved proxy by id, so no proxy login reaches the screen, and it never has a Jagex
 * email or password: the member signs in on Jagex's own page.
 */
module.exports = function setupMassImport(deps) {
    const { ipcMain, fs, path, microbotDir, log } = deps;
    const focusWindow = deps.focusWindow || (() => {});
    const setUpAdded = deps.setUpAdded || (() => '');
    const auth = () => deps.jagexAuth || require('./oauth-jagex.js');
    const proxyChoices = setupProxyChoices({ fs, path, microbotDir });

    const readJson = (name, fallback) => {
        const file = path.join(microbotDir, name);
        return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
    };

    // the message of a JSON error can quote the file, which holds proxy logins, so only its name is logged
    const readProperties = () => {
        try {
            const value = readJson('resource_versions.json', {});
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch (error) {
            log.warn(`Could not read the saved proxies for the import (${error.name}).`);
            return null;
        }
    };

    const readAccounts = () => {
        try {
            const value = readJson('accounts.json', []);
            return Array.isArray(value) ? value.filter((account) => account?.accountId) : [];
        } catch (error) {
            return [];
        }
    };

    // only the saved list: an account's reference to its proxy is resolved from there
    const savedProxies = (properties) => proxyChoices.savedProxies({ proxies: properties.proxies }, []);

    const defaultProfile = (properties) => (typeof properties[NEW_PROFILE_KEY] === 'string' && properties[NEW_PROFILE_KEY].trim()) || DEFAULT_PROFILE;

    const options = () => {
        const properties = readProperties() || {};
        const ram = sanitizeRam(properties.client_ram);
        return {
            proxies: savedProxies(properties).map(({ id, name, location }) => ({ id, name: name || location, location })),
            ram: RAM_CHOICES.includes(ram) ? RAM_CHOICES : [...RAM_CHOICES, ram],
            modes: types.MODES.map(({ id, name }) => ({ id, name })),
            builds: types.BUILDS.map(({ id, name }) => ({ id, name })),
            defaults: { profile: defaultProfile(properties), ram }
        };
    };

    const validProfile = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_PROFILE_LENGTH && !/[\u0000-\u001f]/.test(value);

    /** The fields a new account starts with, or the reason they can't be used. */
    const setupOf = (row, properties) => {
        const proxy = row?.proxyId ? savedProxies(properties).find((entry) => entry.id === row.proxyId) : null;
        // never falls back to the member's own IP
        if (row?.proxyId !== '' && !proxy) return { error: MESSAGES.unknownProxy };
        if ((row.mode && !types.findMode(row.mode)) || (row.build && !types.findBuild(row.build))) return { error: MESSAGES.unknownSetup };
        if ((row.profile && !validProfile(row.profile)) || (row.ram && !isRamSetting(row.ram))) return { error: MESSAGES.unknownSetup };
        const address = proxy ? proxy.address : '';
        const fields = { launchProxy: proxy ? proxyChoices.proxyRef(address, properties) : DIRECT_PROXY };
        // the default profile is left out, so a first account can still take over the old username login's profile
        if (row.profile && row.profile.trim() !== defaultProfile(properties)) fields.profile = row.profile.trim();
        if (row.ram) fields.clientRam = sanitizeRam(row.ram);
        return { address, fields };
    };

    const login = async (row) => {
        const { startAuthFlow, authFlowRunning } = auth();
        if (authFlowRunning()) return { error: MESSAGES.loginOpen };
        const properties = readProperties();
        if (!properties) return { error: MESSAGES.settings };
        const setup = setupOf(row, properties);
        if (setup.error) return { error: setup.error };
        const before = new Map(readAccounts().map((account) => [String(account.accountId), account.sessionId]));
        try {
            await startAuthFlow({ proxy: { proxyIp: setup.address }, keepProxies: true, newAccountFields: setup.fields });
        } catch (error) {
            if (error?.code === 'CANCELLED') return { cancelled: true };
            log.warn(`A Jagex login of the import failed: ${error?.message || error}`);
            focusWindow();
            return { error: error?.message || MESSAGES.failed };
        }
        const after = readAccounts();
        const added = after.filter((account) => !before.has(String(account.accountId)));
        const renewed = after.filter((account) => before.has(String(account.accountId)) && before.get(String(account.accountId)) !== account.sessionId);
        const names = (accounts) => accounts.map((account) => (typeof account.displayName === 'string' && account.displayName.trim()) || 'Not set');
        let note = '';
        try {
            if (setUpAdded(added.map((account) => String(account.accountId)), { proxyId: row.proxyId, mode: row.mode, build: row.build })) note = MESSAGES.notSetUp;
        } catch (error) {
            log.warn(`Could not set up imported accounts: ${error?.code || error?.name || 'unknown error'}`);
            note = MESSAGES.notSetUp;
        }
        // between two rows the browser stays in front, for the next login
        if (row.last) focusWindow();
        return { ok: true, added: names(added), renewed: names(renewed), ...(note ? { note } : {}) };
    };

    ipcMain.handle('mass-import:options', () => options());
    ipcMain.handle('mass-import:login', (_event, row) => login(row));

    return { options, login };
};

module.exports.MESSAGES = MESSAGES;
