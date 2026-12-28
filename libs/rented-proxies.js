const PROXY_KEY = 'runeliteProxy';
const RENTAL_LOGIN = 'mb-[0-9a-f]{20}';
const LINE_PATTERN = new RegExp(`^([a-z0-9.-]+:\\d+):(${RENTAL_LOGIN}):.+$`, 'i');
const URI_PATTERN = new RegExp(`^(?:socks5?://)?(${RENTAL_LOGIN}):.*@([a-z0-9.-]+:\\d+)/?$`, 'i');

// Only proxies rented from Microbot: other suppliers can sell several proxies that differ in the password alone.
function rentalKey(address) {
    const value = typeof address === 'string' ? address.trim() : '';
    const line = value.match(LINE_PATTERN);
    if (line) return `${line[1]}|${line[2]}`.toLowerCase();
    const uri = value.match(URI_PATTERN);
    return uri ? `${uri[2]}|${uri[1]}`.toLowerCase() : null;
}

module.exports = function setupRentedProxies({ ipcMain, log, fs, accountsFile, settingsFile }) {
    const change = (file, update) => {
        if (!fs.existsSync(file)) return;
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!update(data)) return;
        const temp = `${file}.${process.pid}.rented.tmp`;
        try {
            fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: fs.statSync(file).mode });
            fs.renameSync(temp, file);
        } catch (error) {
            fs.rmSync(temp, { force: true });
            throw error;
        }
    };

    ipcMain.handle('rented-proxies:update', (_event, addresses) => {
        const current = new Map();
        for (const address of Array.isArray(addresses) ? addresses : []) {
            const key = rentalKey(address);
            if (key) current.set(key, address.trim());
        }
        const newer = (address) => {
            const next = current.get(rentalKey(address));
            return next && next !== address.trim() ? next : null;
        };
        if (current.size === 0) return { ok: true };
        let ok = true;
        const attempt = (what, file, update) => {
            try {
                change(file, update);
            } catch (error) {
                ok = false;
                log.warn(`Could not update a rented proxy in ${what}: ${error?.code || error?.name}`);
            }
        };
        attempt('the saved characters', accountsFile, (accounts) => {
            let changed = false;
            for (const account of Array.isArray(accounts) ? accounts : []) {
                const next = newer(account?.proxyIp);
                if (!next) continue;
                account.proxyIp = next;
                changed = true;
            }
            return changed;
        });
        attempt('the RuneLite settings', settingsFile, (settings) => {
            const next = newer(settings?.[PROXY_KEY]);
            if (next) settings[PROXY_KEY] = next;
            return Boolean(next);
        });
        return { ok };
    });
};

module.exports.rentalKey = rentalKey;
