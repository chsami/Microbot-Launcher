const crypto = require('crypto');
const { rentalKey } = require('./rented-proxies.js');

const KEY_FILE = 'proxy-id-key';
// an account whose saved proxy was removed from the list; Play asks and dashboard starts refuse
const MISSING_PROXY = 'missing';
const PROXY_URI_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/(?:(.*)@)?([^@/]+)\/?$/i;
const SUPPORTED_PROXY_SCHEMES = ['socks', 'socks5'];

function parseHostPort(value) {
    const match = value.match(/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d+)$/i);
    if (!match) return null;
    const port = Number(match[2]);
    if (port < 1 || port > 65535) return null;
    return { host: match[1], port };
}

function parseProxyEndpoint(address) {
    if (typeof address !== 'string') return null;
    const value = address.trim();
    if (value === '') return null;
    if (value.includes('://')) {
        const match = value.match(PROXY_URI_PATTERN);
        if (!match || !SUPPORTED_PROXY_SCHEMES.includes(match[1].toLowerCase())) return null;
        return parseHostPort(match[3]);
    }
    if (value.includes('@')) {
        if (value.split(':').length !== 3) return null;
        return parseHostPort(value.slice(value.lastIndexOf('@') + 1));
    }
    const parts = value.split(':');
    if (parts.length !== 2 && parts.length < 4) return null;
    return parseHostPort(`${parts[0]}:${parts[1]}`);
}

// plan ids can hold a colon: a rented proxy's is "rental:<id>"
function isProxyRef(value) {
    return typeof value === 'string' && /^(id|plan):\S+$/.test(value);
}

module.exports = function setupProxyChoices({ fs, path, microbotDir }) {
    let key = null;

    const loadKey = () => {
        if (key) return key;
        const file = path.join(microbotDir, KEY_FILE);
        if (fs.existsSync(file)) {
            const saved = fs.readFileSync(file, 'utf8').trim();
            if (/^[0-9a-f]{64}$/.test(saved)) {
                key = Buffer.from(saved, 'hex');
                return key;
            }
        }
        key = crypto.randomBytes(32);
        fs.writeFileSync(file, key.toString('hex'), { mode: 0o600 });
        fs.chmodSync(file, 0o600);
        return key;
    };

    const hmacId = (value) => crypto.createHmac('sha256', loadKey()).update(value).digest('base64url').slice(0, 22);

    const idFor = (address) => hmacId(address.trim());

    const accountIdFor = (accountId) => `a_${hmacId(`account:${accountId}`)}`;

    const profileIdFor = (name) => `p_${hmacId(`profile:${name}`)}`;

    const savedProxies = (properties, accounts) => {
        const proxies = [];
        const add = (name, address) => {
            const value = typeof address === 'string' ? address.trim() : '';
            if (!value || proxies.some((proxy) => proxy.address === value)) return;
            const endpoint = parseProxyEndpoint(value);
            if (!endpoint) return;
            const location = `${endpoint.host}:${endpoint.port}`;
            const given = typeof name === 'string' ? name.trim() : '';
            proxies.push({ address: value, label: given ? `${given} (${location})` : location, name: given, location });
        };
        (Array.isArray(properties.proxies) ? properties.proxies : []).forEach((entry) => add(entry?.name, entry?.address));
        add('', properties.proxyip);
        accounts.forEach((account) => add('', account.proxyIp));
        return proxies.map((proxy) => ({ ...proxy, id: idFor(proxy.address) }));
    };

    // An account keeps a reference to a saved proxy, never its address or login: "plan:<planId>" for a proxy from the
    // Microbot plan (its login rotates), else "id:<id>" as in savedProxies. "none" means direct.
    const planEntries = (properties) =>
        (Array.isArray(properties?.proxies) ? properties.proxies : []).filter((entry) => typeof entry?.planId === 'string' && entry.planId);

    const sameEndpoint = (a, b) => {
        const one = parseProxyEndpoint(a);
        const two = parseProxyEndpoint(b);
        return Boolean(one && two && one.host === two.host && one.port === two.port);
    };

    const listedAddresses = (properties) =>
        (Array.isArray(properties?.proxies) ? properties.proxies : [])
            .map((entry) => (typeof entry?.address === 'string' ? entry.address.trim() : ''))
            .filter((address) => address && parseProxyEndpoint(address));

    // a proxy rented from Microbot keeps its id when its password changes
    const stableId = (address) => idFor(rentalKey(address) || address);

    // a plan proxy is matched by its address or its rental login, or by host and port when its login rotated since it
    // was saved; another saved proxy on the same host and port is not the plan's
    const proxyRef = (address, properties) => {
        const value = typeof address === 'string' ? address.trim() : '';
        const rental = rentalKey(value);
        const plans = planEntries(properties);
        const plan = plans.find((entry) => typeof entry.address === 'string' && entry.address.trim() === value) ||
            (rental && plans.find((entry) => rentalKey(entry.address) === rental)) ||
            (!rental && !listedAddresses(properties).includes(value) && plans.find((entry) => sameEndpoint(entry.address, value)));
        return plan ? `plan:${plan.planId}` : `id:${stableId(value)}`;
    };

    // the saved address a reference points at, or null when that proxy is no longer saved
    const resolveProxyRef = (ref, properties) => {
        if (typeof ref !== 'string') return null;
        if (ref.startsWith('plan:')) {
            const plan = planEntries(properties).find((entry) => entry.planId === ref.slice(5));
            return plan && parseProxyEndpoint(plan.address) ? plan.address.trim() : null;
        }
        if (ref.startsWith('id:')) {
            // only the saved proxy list: a login proxy or the last proxy picked is not a saved proxy
            return listedAddresses(properties).find((address) => stableId(address) === ref.slice(3)) || null;
        }
        return null;
    };


    // accounts as the launcher works with them: references resolved to addresses, "missing" for a removed proxy;
    // an address saved by an earlier build is passed through and marked so it is moved to a reference
    const withLaunchProxies = (accounts, properties) =>
        accounts.map((account) => {
            const launch = account?.launchProxy;
            if (isProxyRef(launch)) return { ...account, launchProxy: resolveProxyRef(launch, properties) || MISSING_PROXY };
            if (typeof launch === 'string' && parseProxyEndpoint(launch)) return { ...account, launchProxyLegacy: true };
            return account;
        });

    return { savedProxies, idFor, accountIdFor, profileIdFor, proxyRef, resolveProxyRef, isProxyRef, withLaunchProxies };
};

module.exports.isProxyRef = isProxyRef;
module.exports.parseProxyEndpoint = parseProxyEndpoint;
module.exports.MISSING_PROXY = MISSING_PROXY;
