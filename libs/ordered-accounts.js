const { refreshSession, sessionExpired } = require('./jagex-session.js');

const ACCOUNTS_PATH = '/api/account-orders/launcher';
const REQUEST_TIMEOUT_MS = 15000;
const JAGEX_TIMEOUT_MS = 20000;
const MAX_ACCOUNTS = 100;
const MAX_REMEMBERED = 500;

function orderedAccountsOf(data) {
    if (!Array.isArray(data?.accounts)) return [];
    return data.accounts
        .filter((account) => typeof account?.id === 'string' && account.id && typeof account?.sessionId === 'string' && account.sessionId)
        .slice(0, MAX_ACCOUNTS)
        .map(({ id, sessionId, onProxy, proxy }) => ({
            id,
            sessionId,
            onProxy: onProxy === true,
            address: proxyAddress(proxy)
        }));
}

function proxyAddress(proxy) {
    if (!proxy?.host || !proxy?.port) return '';
    if (!proxy.username && !proxy.password) return `${proxy.host}:${proxy.port}`;
    if (!proxy.username || !proxy.password) return '';
    return `${proxy.host}:${proxy.port}:${proxy.username}:${proxy.password}`;
}

function readDeliveries(fs, stateFile) {
    if (!fs.existsSync(stateFile)) return { handled: [], expired: [] };
    const value = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return {
        handled: Array.isArray(value?.handled) ? value.handled : [],
        expired: Array.isArray(value?.expired) ? value.expired : []
    };
}

module.exports = function setupOrderedAccounts({ ipcMain, log, fs, auth, writeAccountsToFile, stateFile }) {
    const remember = (id, { expired = false } = {}) => {
        const before = readDeliveries(fs, stateFile);
        const deliveries = {
            handled: [...before.handled, id].slice(-MAX_REMEMBERED),
            expired: (expired ? [...before.expired, id] : before.expired).slice(-MAX_REMEMBERED)
        };
        const temp = `${stateFile}.${process.pid}.tmp`;
        fs.writeFileSync(temp, JSON.stringify(deliveries, null, 2));
        fs.renameSync(temp, stateFile);
    };

    const add = async (account) => {
        const write = (sessionId, httpOptions) =>
            writeAccountsToFile(sessionId, httpOptions, (isNew) => (isNew ? { proxyIp: account.address } : {}));
        return refreshSession({ writeAccountsToFile: write, log }, account.sessionId, account.address, { timeoutMs: JAGEX_TIMEOUT_MS });
    };

    const sync = async () => {
        const outcome = { added: 0, expired: 0 };
        if (!auth?.email()) return outcome;
        try {
            const { data } = await auth.request({ method: 'get', path: ACCOUNTS_PATH, timeout: REQUEST_TIMEOUT_MS });
            const handled = new Set(readDeliveries(fs, stateFile).handled);
            for (const account of orderedAccountsOf(data)) {
                if (handled.has(account.id)) continue;
                if (account.onProxy && !account.address) {
                    log.info('An ordered account waits: its proxy is not available.');
                    continue;
                }
                const result = await add(account);
                if (result?.ok) {
                    remember(account.id);
                    outcome.added += result.added || 0;
                } else if (sessionExpired(result)) {
                    remember(account.id, { expired: true });
                    outcome.expired += 1;
                }
            }
        } catch (error) {
            const status = error?.response?.status;
            if (status !== 401 && status !== 404) log.warn(`Could not add your ordered accounts: ${error?.message || error}`);
        }
        return outcome;
    };

    let running = null;
    ipcMain.handle('ordered-accounts:sync', () => {
        running ||= sync().finally(() => {
            running = null;
        });
        return running;
    });
};

module.exports.orderedAccountsOf = orderedAccountsOf;
module.exports.readDeliveries = readDeliveries;
