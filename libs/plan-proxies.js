const { rentalKey } = require('./rented-proxies.js');

const ME_PATH = '/api/billing/me';
const STORE_PATH = '/api/proxy-store';
const RENTED_PREFIX = 'rental:';
const REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_NAME = 'Microbot plan IP';
const MAX_PLAN_PROXIES = 100;

function planProxiesOf(data) {
    if (!Array.isArray(data?.proxies)) return [];
    return data.proxies
        .filter((proxy) => typeof proxy?.id === 'string' && typeof proxy?.address === 'string' && proxy.address.trim() !== '')
        .slice(0, MAX_PLAN_PROXIES)
        .map((proxy) => ({
            id: proxy.id,
            name: typeof proxy.label === 'string' && proxy.label.trim() ? proxy.label.trim() : DEFAULT_NAME,
            address: proxy.address.trim()
        }));
}

function countryName(code) {
    if (!/^[A-Z]{2}$/.test(code || '')) return '';
    try {
        return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || '';
    } catch {
        return '';
    }
}

function rentedProxiesOf(data) {
    const rentals = (Array.isArray(data?.orders) ? data.orders : []).flatMap((order) => (Array.isArray(order?.rentals) ? order.rentals : []));
    return rentals
        .filter(({ id, connection } = {}) => typeof id === 'string' && connection?.host && connection?.port && connection?.username && connection?.password)
        .slice(0, MAX_PLAN_PROXIES)
        .map(({ id, country, connection }) => ({
            id: `${RENTED_PREFIX}${id}`,
            name: `Microbot ${countryName(country)}`.trim(),
            address: `${connection.host}:${connection.port}:${connection.username}:${connection.password}`
        }));
}

function mergePlanProxies(saved, selected, plan) {
    const byId = new Map(plan.map((proxy) => [proxy.id, proxy]));
    const byAddress = new Map(plan.map((proxy) => [proxy.address, proxy]));
    const byRental = new Map(plan.map((proxy) => [rentalKey(proxy.address), proxy]).filter(([key]) => key));
    const next = [];
    let nextSelected = selected;
    const push = (entry) => {
        if (!next.some((existing) => existing.address === entry.address)) next.push(entry);
    };
    for (const entry of saved) {
        const owned = (entry.planId && byId.get(entry.planId)) || byAddress.get(entry.address) || byRental.get(rentalKey(entry.address));
        if (owned) {
            if (selected === entry.address) nextSelected = owned.address;
            push({ name: entry.name || owned.name, address: owned.address, planId: owned.id });
        } else if (!entry.planId || selected === entry.address) {
            push({ name: entry.name, address: entry.address });
        }
    }
    plan.forEach((proxy) => push({ name: proxy.name, address: proxy.address, planId: proxy.id }));
    const same = next.length === saved.length
        && next.every((entry, index) => entry.address === saved[index].address
            && entry.name === saved[index].name
            && (entry.planId || null) === (saved[index].planId || null));
    return { proxies: next, selected: nextSelected, changed: !same || nextSelected !== selected };
}

module.exports = function setupPlanProxies({ ipcMain, log, auth }) {
    ipcMain.handle('plan-proxies:list', async () => {
        if (!auth?.email()) return { plan: [] };
        try {
            const get = (path) => auth.request({ method: 'get', path, timeout: REQUEST_TIMEOUT_MS });
            const [me, store] = await Promise.all([get(ME_PATH), get(STORE_PATH)]);
            return { plan: [...planProxiesOf(me.data), ...rentedProxiesOf(store.data)] };
        } catch (error) {
            if (error?.response?.status === 401) {
                log.warn('Could not load your Microbot proxies: the sign-in was refused');
                return { plan: [] };
            }
            log.warn(`Could not load your Microbot proxies: ${error?.message || error}`);
            return { plan: null };
        }
    });

    ipcMain.handle('plan-proxies:merge', (_event, payload) =>
        mergePlanProxies(
            Array.isArray(payload?.proxies) ? payload.proxies : [],
            typeof payload?.selected === 'string' ? payload.selected : '',
            Array.isArray(payload?.plan) ? payload.plan : []
        )
    );
};

module.exports.mergePlanProxies = mergePlanProxies;
module.exports.planProxiesOf = planProxiesOf;
module.exports.rentedProxiesOf = rentedProxiesOf;
