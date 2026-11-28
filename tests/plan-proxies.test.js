const setupPlanProxies = require('../libs/plan-proxies');
const { mergePlanProxies, planProxiesOf } = setupPlanProxies;

const plan = (id, address, name = 'US 1') => ({ id, address, name });

describe('planProxiesOf', () => {
    test('keeps valid proxies and names unlabeled ones', () => {
        expect(planProxiesOf({ proxies: [{ id: 'a', label: ' US ', address: ' 1.2.3.4:1080:u:p ' }, { id: 'b', label: '', address: '5.6.7.8:1080' }, { id: 'c' }] }))
            .toEqual([plan('a', '1.2.3.4:1080:u:p', 'US'), plan('b', '5.6.7.8:1080', 'Microbot plan IP')]);
        expect(planProxiesOf({ open: false })).toEqual([]);
    });
});

describe('mergePlanProxies', () => {
    test('adds plan proxies after the user\'s own and reports a change', () => {
        const result = mergePlanProxies([{ name: 'Mine', address: '9.9.9.9:1080' }], '9.9.9.9:1080', [plan('a', '1.2.3.4:1080:u:p')]);
        expect(result).toEqual({
            proxies: [{ name: 'Mine', address: '9.9.9.9:1080' }, { name: 'US 1', address: '1.2.3.4:1080:u:p', planId: 'a' }],
            selected: '9.9.9.9:1080',
            changed: true
        });
    });

    test('is unchanged when everything already matches', () => {
        const saved = [{ name: 'Renamed', address: '1.2.3.4:1080:u:p', planId: 'a' }];
        expect(mergePlanProxies(saved, '', [plan('a', '1.2.3.4:1080:u:p')]).changed).toBe(false);
    });

    test('follows a rotated login and keeps it selected', () => {
        const saved = [{ name: 'US 1', address: '1.2.3.4:1080:u:old', planId: 'a' }];
        const result = mergePlanProxies(saved, '1.2.3.4:1080:u:old', [plan('a', '1.2.3.4:1080:u:new')]);
        expect(result.proxies).toEqual([{ name: 'US 1', address: '1.2.3.4:1080:u:new', planId: 'a' }]);
        expect(result.selected).toBe('1.2.3.4:1080:u:new');
    });

    test('drops unassigned plan proxies, but keeps the selected one as a plain proxy so nothing switches to no proxy', () => {
        const saved = [
            { name: 'US 1', address: '1.2.3.4:1080:u:p', planId: 'a' },
            { name: 'US 2', address: '5.6.7.8:1080:u:p', planId: 'b' }
        ];
        const result = mergePlanProxies(saved, '5.6.7.8:1080:u:p', []);
        expect(result.proxies).toEqual([{ name: 'US 2', address: '5.6.7.8:1080:u:p' }]);
        expect(result.selected).toBe('5.6.7.8:1080:u:p');
    });

    test('matches by address when the plan id changed', () => {
        const result = mergePlanProxies([{ name: 'US 1', address: '1.2.3.4:1080:u:p', planId: 'old' }], '1.2.3.4:1080:u:p', [plan('new', '1.2.3.4:1080:u:p')]);
        expect(result.proxies).toEqual([{ name: 'US 1', address: '1.2.3.4:1080:u:p', planId: 'new' }]);
        expect(result.selected).toBe('1.2.3.4:1080:u:p');
    });

    test('claims a proxy the user had pasted by hand', () => {
        const result = mergePlanProxies([{ name: '', address: '1.2.3.4:1080:u:p' }], '', [plan('a', '1.2.3.4:1080:u:p')]);
        expect(result.proxies).toEqual([{ name: 'US 1', address: '1.2.3.4:1080:u:p', planId: 'a' }]);
    });
});

describe('plan proxy IPC', () => {
    const setup = (auth) => {
        const handlers = {};
        const log = { warn: jest.fn() };
        setupPlanProxies({ ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log, auth });
        return { list: () => handlers['plan-proxies:list'](), merge: (payload) => handlers['plan-proxies:merge'](null, payload), log };
    };

    test('list loads the signed-in account\'s proxies from billing, and merge applies them', async () => {
        const request = jest.fn().mockResolvedValue({ data: { proxies: [{ id: 'a', label: 'US 1', address: '1.2.3.4:1080:u:p' }] } });
        const { list, merge } = setup({ email: () => 'me@example.com', request });

        const { plan } = await list();
        const result = merge({ proxies: [], selected: '', plan });

        expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'get', path: '/api/billing/me' }));
        expect(result.proxies).toEqual([{ name: 'US 1', address: '1.2.3.4:1080:u:p', planId: 'a' }]);
    });

    test('signed out lists no plan proxies; a network error lists none so nothing changes', async () => {
        expect(await setup({ email: () => null, request: jest.fn() }).list()).toEqual({ plan: [] });
        const offline = setup({ email: () => 'me@example.com', request: jest.fn().mockRejectedValue(new Error('ECONNRESET')) });
        expect(await offline.list()).toEqual({ plan: null });
        expect(offline.log.warn).toHaveBeenCalled();
    });
});
