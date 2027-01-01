const fs = require('fs');
const os = require('os');
const path = require('path');
const setupAccountCreation = require('../libs/account-creation');
const { creationStateOf, MESSAGES } = setupAccountCreation;

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DELIVERY = 'created-0f8fad5bd9cb469fa16570867728950e';
const PROXY = '198.51.100.7:1080:player:s3cret';
const STATE = {
    allowed: true, reason: null, maxPerRequest: 10, openLimit: 3, dailyLimit: 5, leftToday: 4,
    tutorialWithProxy: false, tutorialWithoutProxy: false,
    accounts: [{ id: ID, status: 'ready', message: 'Ready.', canCancel: false, proxy: '198.51.100.7:1080', requestedAt: '2026-01-01T00:00:00Z' }]
};
const refused = (status, data) => Object.assign(new Error(`failed ${PROXY}`), { response: { status, data } });

describe('account-creation', () => {
    let dir;
    let handlers;
    let request;
    let email;
    let log;
    let keys;
    const stateFile = () => path.join(dir, 'ordered-accounts.json');

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creation-'));
        handlers = {};
        request = jest.fn();
        email = 'me@example.com';
        keys = 0;
        log = { warn: jest.fn(), info: jest.fn(), error: jest.fn() };
        setupAccountCreation({
            ipcMain: { handle: (name, fn) => { handlers[name.split(':')[1]] = fn; } },
            log, fs, auth: { email: () => email, request }, stateFile: stateFile(), newKey: () => `key-${++keys}`
        });
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const create = (payload = { proxies: [PROXY], tutorialIsland: false }) => handlers.create({}, payload);
    const sentKeys = () => request.mock.calls.map(([call]) => call.data?.key);
    const logged = () => JSON.stringify([log.warn.mock.calls, log.info.mock.calls, log.error.mock.calls]);

    test('is not there when signed out, refused, or when the API does not have it yet', async () => {
        email = null;
        expect(await handlers.state()).toEqual({ available: false });
        expect(request).not.toHaveBeenCalled();
        email = 'me@example.com';
        for (const status of [401, 403, 404]) {
            request.mockRejectedValue(refused(status));
            expect(await handlers.state()).toEqual({ available: false, email });
        }
    });

    test('shows for each account whether this Launcher added it, also after a restart', async () => {
        request.mockResolvedValue({ data: STATE });
        expect((await handlers.state()).state.accounts[0].delivery).toBe('');
        fs.writeFileSync(stateFile(), JSON.stringify({ handled: [DELIVERY] }));
        expect((await handlers.state()).state.accounts[0].delivery).toBe('added');
        fs.writeFileSync(stateFile(), JSON.stringify({ handled: [DELIVERY], expired: [DELIVERY] }));
        expect((await handlers.state()).state.accounts[0].delivery).toBe('expired');
        fs.writeFileSync(stateFile(), 'broken');
        expect((await handlers.state()).state.accounts[0].delivery).toBe('');
    });

    test('a state it can not read allows nothing', () => {
        expect(creationStateOf({ allowed: true, dailyLimit: null, leftToday: null })).toMatchObject({ dailyLimit: null, leftToday: null });
        expect(creationStateOf({ limitMessage: 'You used all 3 tries for today.' }).limitMessage).toBe('You used all 3 tries for today.');
        expect(creationStateOf({ limitMessage: null }).limitMessage).toBe('');
        expect(creationStateOf(null)).toMatchObject({ allowed: false, inbox: false, maxPerRequest: 0, leftToday: 0, accounts: [] });
        expect(creationStateOf({ accounts: [{ id: '../x' }, null] }).accounts).toEqual([]);
    });

    test('sends one proxy for each account and says how many were queued', async () => {
        request.mockResolvedValue({ data: { ids: ['a', 'b'] } });
        expect(await create({ proxies: [PROXY, ' '], tutorialIsland: true })).toEqual({ created: 2 });
        expect(request.mock.calls[0][0]).toMatchObject({ method: 'post', path: '/api/account-creation', data: { key: 'key-1', proxies: [PROXY, null], tutorialIsland: true } });
        await create({ proxies: [PROXY, ' '], tutorialIsland: true });
        expect(sentKeys()).toEqual(['key-1', 'key-2']);
    });

    test('a try after no answer repeats the same request, another request does not', async () => {
        request.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }));
        expect(await create()).toEqual({ error: MESSAGES.uncertain });
        request.mockRejectedValueOnce(refused(502));
        expect(await create()).toEqual({ error: MESSAGES.uncertain });
        request.mockResolvedValue({ data: { ids: ['a'] } });
        await create();
        await create();
        expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1', 'key-2']);

        request.mockRejectedValueOnce(refused(504));
        await create();
        await create({ proxies: [PROXY, PROXY], tutorialIsland: false });
        expect(sentKeys().slice(-2)).toEqual(['key-3', 'key-4']);
    });

    test('a request that arrived after all is confirmed by the list, and the next one is a new request', async () => {
        request.mockResolvedValueOnce({ data: { ...STATE, accounts: [] } });
        await handlers.state();
        request.mockRejectedValueOnce(refused(502));
        await create();
        request.mockResolvedValueOnce({ data: { ...STATE, accounts: [] } });
        expect((await handlers.state()).arrived).toBe(0);
        request.mockResolvedValueOnce({ data: STATE });
        expect((await handlers.state()).arrived).toBe(1);
        request.mockResolvedValue({ data: STATE });
        expect((await handlers.state()).arrived).toBe(0);
        await create();
        const keys = sentKeys().filter(Boolean);
        expect(keys).toEqual(['key-1', 'key-2']);
    });

    test('two at the same time share a key, also when only one gets an answer', async () => {
        request.mockResolvedValueOnce({ data: { ids: ['a'] } });
        request.mockRejectedValueOnce(refused(502));
        expect(await Promise.all([create(), create()])).toEqual([{ created: 1 }, { error: MESSAGES.uncertain }]);
        request.mockResolvedValue({ data: { ids: ['a'] } });
        await create();
        expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1']);
    });

    test('a refusal shows the reason of the API and never a proxy login', async () => {
        request.mockRejectedValueOnce(refused(429, { code: 'daily-limit', message: 'You reached the limit of 5 accounts a day.' }));
        expect(await create()).toEqual({ error: 'You reached the limit of 5 accounts a day.' });
        request.mockRejectedValueOnce(refused(400, { title: PROXY }));
        expect(await create()).toEqual({ error: MESSAGES.failed });
        request.mockRejectedValueOnce(refused(401));
        expect(await create()).toEqual({ error: MESSAGES.signedOut });
        request.mockRejectedValueOnce(refused(500));
        await create();
        expect(logged()).not.toContain('s3cret');
        expect(sentKeys()).toEqual(['key-1', 'key-2', 'key-3', 'key-4']);
    });

    test('cancels only by a real id', async () => {
        request.mockResolvedValue({ data: {} });
        expect(await handlers.cancel({}, '../../user')).toEqual({ error: MESSAGES.failed });
        expect(request).not.toHaveBeenCalled();
        expect(await handlers.cancel({}, ID)).toEqual({ success: true });
        expect(request.mock.calls[0][0].path).toBe(`/api/account-creation/${ID}/cancel`);
        request.mockRejectedValue(refused(409, { code: 'not-waiting', message: 'It already started.' }));
        expect(await handlers.cancel({}, ID)).toEqual({ error: 'It already started.' });
    });

    const INBOX = '1f8fad5b-d9cb-469f-a165-70867728950e';
    const asAdmin = async () => {
        request.mockResolvedValueOnce({ data: { ...STATE, inbox: true } });
        await handlers.state();
        request.mockResolvedValueOnce({ data: { id: INBOX, address: 'annahill4821@inbox.test', expiresAt: 'x' } });
        return handlers.details();
    };

    test('an admin gets an email address and its code, and nobody reads another address', async () => {
        expect(await asAdmin()).toMatchObject({ email: 'annahill4821@inbox.test', inbox: INBOX, inboxFailed: false });
        expect(request.mock.calls[1][0]).toMatchObject({ method: 'post', path: '/api/test-inbox/addresses', data: { ttlMinutes: 1440 } });
        expect(request.mock.calls[1][0].data.localPart).toMatch(/^[a-z]{5,8}\d{4}$/);
        request.mockResolvedValueOnce({ status: 204, data: '' });
        expect(await handlers.code({}, { inbox: INBOX, after: 0 })).toEqual({ after: 0 });
        request.mockResolvedValueOnce({ data: { seq: 7, kind: 'OtherLink', value: 'https://x.test' } });
        expect(await handlers.code({}, { inbox: INBOX, after: 0 })).toEqual({ after: 7, code: '' });
        request.mockResolvedValueOnce({ data: { seq: 8, kind: 'Code', value: '48213' } });
        expect(await handlers.code({}, { inbox: INBOX, after: 7 })).toEqual({ after: 8, code: '48213' });
        expect(request.mock.calls.at(-1)[0].path).toBe(`/api/test-inbox/addresses/${INBOX}/messages/next?after=7&wait=25`);
        request.mockRejectedValueOnce(refused(503));
        expect(await handlers.code({}, { inbox: INBOX, after: 8 })).toEqual({ after: 8, failed: true });
        request.mockRejectedValueOnce(refused(410));
        expect(await handlers.code({}, { inbox: INBOX, after: 8 })).toEqual({ gone: true });
        const asked = request.mock.calls.length;
        expect(await handlers.code({}, { inbox: ID, after: 0 })).toEqual({ gone: true });
        expect(request.mock.calls.length).toBe(asked);
    });

    test('the email address belongs to the one who was signed in', async () => {
        await asAdmin();
        email = null;
        expect(await handlers.code({}, { inbox: INBOX, after: 3 })).toEqual({ after: 3, failed: true });
        email = 'other@example.com';
        const asked = request.mock.calls.length;
        expect(await handlers.code({}, { inbox: INBOX, after: 3 })).toEqual({ gone: true });
        expect(await handlers.details()).toMatchObject({ email: '', birthDate: '', inboxFailed: false });
        expect(request.mock.calls.length).toBe(asked);
        email = 'me@example.com';
        request.mockRejectedValueOnce(refused(403));
        await handlers.state();
        expect(await handlers.details()).toMatchObject({ email: '', inboxFailed: false });
    });

    test('a supporter uses an own email address, and an admin too when none can be made', async () => {
        request.mockResolvedValueOnce({ data: STATE });
        await handlers.state();
        const details = await handlers.details();
        expect(details).toMatchObject({ email: '', inbox: '', inboxFailed: false, birthDate: '' });
        expect(request).toHaveBeenCalledTimes(1);
        request.mockResolvedValueOnce({ data: { ...STATE, inbox: true } });
        await handlers.state();
        request.mockRejectedValueOnce(refused(500));
        expect(await handlers.details()).toMatchObject({ email: '', inboxFailed: true });
        expect(logged()).not.toContain(details.password);
    });

    test('the suggested name and password fit what Jagex takes', async () => {
        for (let count = 0; count < 200; count++) {
            const { name, password } = await handlers.details();
            expect(name).toMatch(/^[A-Z][a-z]+[A-Z][a-z]+\d{4}$/);
            expect(name.length).toBeLessThanOrEqual(12);
            expect(password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[A-Za-z\d]{16}$/);
        }
    });
});
