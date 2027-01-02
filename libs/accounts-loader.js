const setupProxyChoices = require('./proxy-choices.js');
const setupCharacterHeads = require('./character-heads.js');
const { isProxyRef, parseProxyEndpoint } = setupProxyChoices;
const { DIRECT_PROXY, isRamSetting } = require('./start-options.js');

// per-account launch settings; a missing field means the account follows the launcher-wide value
const LAUNCH_SETTINGS = {
    clientRam: isRamSetting,
    launchProxy: (value) => value === DIRECT_PROXY || Boolean(parseProxyEndpoint(value))
};

function orderAccounts(accounts) {
    accounts.sort(
        (a, b) => new Date(b.createdOn) - new Date(a.createdOn)
    );
    const uniqueDisplayNames = new Set();

    return accounts.filter((account) => {
        if (uniqueDisplayNames.has(account.displayName)) {
            return false;
        } else {
            if (!account.displayName) {
                account.displayName = 'Not set';
                return true;
            } else {
                uniqueDisplayNames.add(account.displayName);
                return true;
            }
        }
    });
}

module.exports = async function (deps) {
    const { fs, path, microbotDir, ipcMain, log } = deps;

    const filePath = path.resolve(microbotDir, 'accounts.json');
    const proxyChoices = setupProxyChoices({ fs, path, microbotDir });
    const heads = setupCharacterHeads({ fs, log, microbotDir });
    const savedAccountIds = () => {
        try {
            const accounts = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            return accounts.map((account) => String(account?.accountId));
        } catch (error) {
            return [];
        }
    };
    const readLauncherProperties = () => {
        try {
            const file = path.resolve(microbotDir, 'resource_versions.json');
            const value = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch (error) {
            // the message of a JSON error can quote the file, which holds proxy logins
            log.warn(`Could not read the launcher settings (${error.name}).`);
            return {};
        }
    };
    // accounts.json keeps a reference to the saved proxy, never its address or login
    const toProxyRef = (address) => proxyChoices.proxyRef(address, readLauncherProperties());

    ipcMain.handle('read-accounts', async () => {
        try {
            if (fs.existsSync(filePath)) {
                const data = fs.readFileSync(filePath, 'utf8');
                const accounts = JSON.parse(data);
                return Array.isArray(accounts)
                    ? proxyChoices.withLaunchProxies(orderAccounts(accounts), readLauncherProperties())
                    : orderAccounts(accounts);
            } else {
                // File doesn't exist, return an empty array
                log.info('Accounts file does not exist, returning empty array');
                return [];
            }
        } catch (error) {
            log.error(error.message);
            return { error: error.message };
        }
    });

    ipcMain.handle('remove-accounts', async () => {
        try {
            if (fs.existsSync(filePath)) {
                const accountIds = savedAccountIds();
                fs.unlinkSync(filePath);
                heads.remove(accountIds);
            }
        } catch (error) {
            log.error(error.message);
            return { error: error.message };
        }
    });

    ipcMain.handle('delete-account', async (event, accountId) => {
        try {
            if (!accountId) {
                return { error: 'Invalid account id' };
            }

            if (!fs.existsSync(filePath)) {
                return { error: 'Accounts file does not exist' };
            }

            const data = fs.readFileSync(filePath, 'utf8');
            let accounts = [];

            try {
                accounts = JSON.parse(data);
            } catch (parseError) {
                log.error(parseError.message);
                return { error: 'Accounts file is corrupted or unreadable' };
            }

            const updatedAccounts = accounts.filter(
                (account) => account.accountId !== accountId
            );

            if (updatedAccounts.length === accounts.length) {
                return { error: 'Account not found' };
            }

            fs.writeFileSync(filePath, JSON.stringify(updatedAccounts, null, 2));
            heads.remove([String(accountId)]);
            return { success: true };
        } catch (error) {
            log.error(error.message);
            return { error: error.message };
        }
    });

    let lastModifiedTime = null;
    let fileExistedLastCheck = fs.existsSync(filePath);

    ipcMain.handle('check-file-change', async () => {
        try {
            let val = false;
            const fileExistsNow = fs.existsSync(filePath);

            // File was deleted
            if (fileExistedLastCheck && !fileExistsNow) {
                log.info('Accounts file was deleted!');
                lastModifiedTime = null;
                fileExistedLastCheck = false;
                return true; // Signal a change occurred
            }

            // File was created
            if (!fileExistedLastCheck && fileExistsNow) {
                log.info('Accounts file was created!');
                const stats = fs.statSync(filePath);
                lastModifiedTime = stats.mtime;
                fileExistedLastCheck = true;
                return true; // Signal a change occurred
            }

            // Check for modifications if file exists
            if (fileExistsNow) {
                const stats = fs.statSync(filePath);
                const modifiedTime = stats.mtime;

                // Check if the modification time has changed
                if (!lastModifiedTime || modifiedTime > lastModifiedTime) {
                    log.info('Accounts file has been modified!');
                    lastModifiedTime = modifiedTime; // Update the last modification time
                    val = true;
                }

                fileExistedLastCheck = true;
            }

            return val;
        } catch (error) {
            log.error(error.message);
            return { error: error.message };
        }
    });

    /*
     * We find the account object in accounts.json that has the same name as the
     * accountID parameter, and set the profile property to that account object
     */
    ipcMain.handle('set-profile-jagex', async (event, accountID, profile) => {
        log.info(
            `Setting profile for Jagex account: ${accountID} to ${profile}`
        );
        try {
            if (fs.existsSync(filePath)) {
                const data = fs.readFileSync(filePath, 'utf8');
                let accounts = JSON.parse(data);
                const account = accounts.find(
                    (acc) => acc.accountId === accountID
                );
                if (account) {
                    account.profile = profile;
                    fs.writeFileSync(
                        filePath,
                        JSON.stringify(accounts, null, 2)
                    );
                    return { success: true };
                } else {
                    return { error: 'Account not found' };
                }
            }
        } catch (error) {
            log.error(error.message);
            return { error: error.message };
        }
    });

    // one read-change-write of a single account in accounts.json
    const updateAccount = (accountID, change) => {
        try {
            const accounts = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            const account = Array.isArray(accounts) ? accounts.find((acc) => acc.accountId === accountID) : null;
            if (!account) return { error: 'Account not found' };
            change(account);
            fs.writeFileSync(filePath, JSON.stringify(accounts, null, 2));
            return { success: true };
        } catch (error) {
            log.error(error.message);
            return { error: error.message };
        }
    };

    // gives every account its own profile, RAM, spoof and proxy, from the values it used before (one write)
    ipcMain.handle('complete-account-setups', async (event, defaults) => {
        try {
            if (!fs.existsSync(filePath)) return { success: true, changed: false };
            const accounts = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (!Array.isArray(accounts)) return { error: 'Accounts data is in an unexpected format.' };
            const changed = completeAccountSetups(accounts, defaults, toProxyRef);
            if (changed) fs.writeFileSync(filePath, JSON.stringify(accounts, null, 2));
            return { success: true, changed };
        } catch (error) {
            log.error(error.message);
            return { error: error.message };
        }
    });

    // value null clears the account's own setting
    ipcMain.handle('set-launch-setting-jagex', async (event, accountID, key, value) => {
        const valid = Object.prototype.hasOwnProperty.call(LAUNCH_SETTINGS, key) ? LAUNCH_SETTINGS[key] : null;
        if (!valid || (value !== null && (typeof value !== 'string' || !valid(value.trim())))) {
            return { error: 'That setting is not valid.' };
        }
        const stored = value === null || key !== 'launchProxy' || value.trim() === DIRECT_PROXY ? value : toProxyRef(value);
        return updateAccount(accountID, (account) => {
            if (stored === null) delete account[key];
            else account[key] = stored.trim();
        });
    });

    ipcMain.handle('set-hwid-spoof-jagex', async (event, accountID, enabled) => {
        if (typeof enabled !== 'boolean') return { error: 'Hardware ID spoofing must be on or off.' };
        return updateAccount(accountID, (account) => {
            account.hwidSpoof = enabled;
        });
    });
};

// Every account owns its profile, RAM, spoof and proxy. An account without them (saved before this, or just added)
// takes the values it would have launched with: its last profile, the given RAM and spoof, and the proxy
// it logged in through, else the given proxy. Proxies are stored through toRef (a reference, see proxy-choices.js); an
// address saved by an earlier build is moved to a reference too. Returns whether anything changed.
function completeAccountSetups(accounts, defaults = {}, toRef = (address) => address) {
    const ram = isRamSetting(defaults.clientRam) ? defaults.clientRam.trim().toLowerCase() : '1g';
    const proxy = typeof defaults.launchProxy === 'string' && LAUNCH_SETTINGS.launchProxy(defaults.launchProxy.trim())
        ? defaults.launchProxy.trim()
        : DIRECT_PROXY;
    const store = (address) => (address === DIRECT_PROXY ? DIRECT_PROXY : toRef(address));
    // the name reaches the client as -profile=, so only a plain profile name is accepted
    const profile = typeof defaults.profile === 'string' && /^[A-Za-z0-9 _-]{1,32}$/.test(defaults.profile.trim())
        ? defaults.profile.trim()
        : 'default';
    let changed = false;
    for (const account of accounts) {
        if (!account || typeof account !== 'object') continue;
        const before = JSON.stringify(account);
        if (typeof account.profile !== 'string' || !account.profile.trim()) account.profile = profile;
        if (!isRamSetting(account.clientRam)) account.clientRam = ram;
        if (typeof account.hwidSpoof !== 'boolean') account.hwidSpoof = defaults.hwidSpoof === true;
        const launch = typeof account.launchProxy === 'string' ? account.launchProxy.trim() : '';
        if (parseProxyEndpoint(launch)) {
            account.launchProxy = store(launch);
        } else if (launch !== DIRECT_PROXY && !isProxyRef(launch)) {
            const own = typeof account.proxyIp === 'string' ? account.proxyIp.trim() : '';
            account.launchProxy = store(own && parseProxyEndpoint(own) ? own : proxy);
        }
        if (JSON.stringify(account) !== before) changed = true;
    }
    return changed;
}

module.exports.orderAccounts = orderAccounts;
module.exports.completeAccountSetups = completeAccountSetups;
