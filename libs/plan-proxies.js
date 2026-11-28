const ME_PATH = '/api/billing/me';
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

function mergePlanProxies(saved, selected, plan) {
    const byId = new Map(plan.map((proxy) => [proxy.id, proxy]));
    const byAddress = new Map(plan.map((proxy) => [proxy.address, proxy]));
    const next = [];
    let nextSelected = selected;
    const push = (entry) => {
        if (!next.some((existing) => existing.address === entry.address)) next.push(entry);
    };
    for (const entry of saved) {
        const owned = entry.planId ? byId.get(entry.planId) : byAddress.get(entry.address);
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
    ipcMain.handle('plan-proxies:sync', async (_event, payload) => {
        const saved = Array.isArray(payload?.proxies) ? payload.proxies : [];
        const selected = typeof payload?.selected === 'string' ? payload.selected : '';
        if (!auth?.email()) return mergePlanProxies(saved, selected, []);
        let plan;
        try {
            const { data } = await auth.request({ method: 'get', path: ME_PATH, timeout: REQUEST_TIMEOUT_MS });
            plan = planProxiesOf(data);
        } catch (error) {
            if (error?.response?.status === 401) return mergePlanProxies(saved, selected, []);
            log.warn(`Could not load your plan's proxy IPs: ${error?.message || error}`);
            return { proxies: saved, selected, changed: false };
        }
        return mergePlanProxies(saved, selected, plan);
    });
};

module.exports.mergePlanProxies = mergePlanProxies;
module.exports.planProxiesOf = planProxiesOf;
