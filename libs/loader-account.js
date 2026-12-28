const path = require('path');
const crypto = require('crypto');

const TOKEN_FILE = 'client-token';
const ACCOUNT_KEY = 'loaderAccount';
const TOKEN_PATTERN = /^mbc_[A-Za-z0-9_-]{43}$/;
const START_BUDGET_MS = 8000;

// Keeps Microbot in RuneLite on the account that is signed in to the launcher.
module.exports = function setupLoaderAccount(deps) {
    const { log, fs, auth, loaderHome, readSettings, writeSetting, checkAccess, obtainToken, currentOperation } = deps;
    const startBudgetMs = deps.startBudgetMs ?? START_BUDGET_MS;
    const tokenFile = loaderHome ? path.join(loaderHome, TOKEN_FILE) : null;

    let linked = null;
    let refreshing = null;
    let refreshingFor = null;

    const signedInEmail = () => {
        try {
            return auth?.email() || null;
        } catch (error) {
            return null;
        }
    };

    const needsRefresh = () => {
        const email = signedInEmail();
        if (!email || !tokenFile || !fs.existsSync(tokenFile)) return false;
        return (linked || readSettings()?.[ACCOUNT_KEY]) !== fingerprint(email);
    };

    const remember = (email) => {
        linked = fingerprint(email);
        try {
            writeSetting(ACCOUNT_KEY, linked);
        } catch (error) {
            log.warn(`Could not remember which account RuneLite is linked to: ${error?.message || error}`);
        }
    };

    const replaceToken = (token) => {
        const temp = `${tokenFile}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
        try {
            fs.writeFileSync(temp, `${token}\n`, { mode: 0o600 });
            fs.renameSync(temp, tokenFile);
        } finally {
            fs.rmSync(temp, { force: true });
        }
    };

    const refreshNow = async () => {
        await currentOperation();
        if (!needsRefresh()) return;
        const email = signedInEmail();
        const access = await checkAccess();
        if (!access.available || signedInEmail() !== email) return;
        const token = await obtainToken();
        if (signedInEmail() !== email || !fs.existsSync(tokenFile)) return;
        if (!TOKEN_PATTERN.test(String(token))) throw new Error('the client link has no valid token');
        replaceToken(token);
        remember(email);
        log.info('Microbot in RuneLite now uses the account that is signed in to the launcher.');
    };

    const refresh = () => {
        const email = signedInEmail();
        if (refreshing && refreshingFor === email) return refreshing;
        if (!needsRefresh()) return refreshing || Promise.resolve();
        const current = Promise.resolve(refreshing)
            .then(refreshNow)
            .catch((error) => log.warn(`Could not link RuneLite to the signed-in account; will try again: ${error?.message || error}`))
            .finally(() => {
                if (refreshing === current) refreshing = null;
            });
        refreshing = current;
        refreshingFor = email;
        return current;
    };

    const refreshBeforeStart = async () => {
        let timer = null;
        const budget = new Promise((resolve) => {
            timer = setTimeout(resolve, startBudgetMs);
        });
        await Promise.race([refresh(), budget]);
        clearTimeout(timer);
        if (needsRefresh()) log.warn('RuneLite starts with the Microbot account it was linked to before.');
    };

    auth?.onChange?.((user) => {
        if (user) refresh();
    });

    return {
        needsRefresh,
        refresh,
        refreshBeforeStart,
        remember,
        email: signedInEmail,
        settled: () => refreshing
    };
};

function fingerprint(email) {
    return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 16);
}

module.exports.fingerprint = fingerprint;
module.exports.TOKEN_FILE = TOKEN_FILE;
module.exports.ACCOUNT_KEY = ACCOUNT_KEY;
