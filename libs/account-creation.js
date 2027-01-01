const crypto = require('crypto');
const { readDeliveries } = require('./ordered-accounts.js');
const { newName, newMailbox, newPassword, newBirthDate } = require('./sign-up-details.js');

const CREATION_PATH = '/api/account-creation';
const INBOX_PATH = '/api/test-inbox/addresses';
const INBOX_MINUTES = 1440;
const CODE_WAIT_SECONDS = 25;
const REQUEST_TIMEOUT_MS = 30000;
const MAX_SHOWN = 100;
const ID = /^[0-9a-f-]{32,36}$/i;

const MESSAGES = {
    signedOut: 'Sign in to Microbot to create accounts.',
    unreachable: "Can't reach Microbot. Check your connection and try again.",
    uncertain: "Microbot didn't answer, so we don't know if your request arrived. Check the list below, or press Create again: that never makes the same accounts twice.",
    busy: 'Too many requests. Wait a minute and try again.',
    failed: "That didn't work. Try again in a few minutes."
};

const text = (value) => (typeof value === 'string' ? value : '');

const whole = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

function deliveryOf(id, { handled = [], expired = [] }) {
    const delivery = `created-${id.replaceAll('-', '').toLowerCase()}`;
    if (expired.includes(delivery)) return 'expired';
    return handled.includes(delivery) ? 'added' : '';
}

function creationStateOf(data, deliveries = {}) {
    const accounts = (Array.isArray(data?.accounts) ? data.accounts : [])
        .filter((account) => ID.test(text(account?.id)))
        .slice(0, MAX_SHOWN)
        .map(({ id, status, message, canCancel, proxy, requestedAt }) => ({
            id,
            status: text(status),
            message: text(message),
            canCancel: canCancel === true,
            proxy: text(proxy),
            requestedAt: text(requestedAt),
            delivery: deliveryOf(id, deliveries)
        }));
    return {
        allowed: data?.allowed === true,
        reason: text(data?.reason),
        maxPerRequest: whole(data?.maxPerRequest),
        openLimit: Number.isInteger(data?.openLimit) ? data.openLimit : null,
        dailyLimit: data?.dailyLimit === null ? null : whole(data?.dailyLimit),
        leftToday: data?.leftToday === null ? null : whole(data?.leftToday),
        limitMessage: text(data?.limitMessage),
        tutorialWithProxy: data?.tutorialWithProxy === true,
        tutorialWithoutProxy: data?.tutorialWithoutProxy === true,
        inbox: data?.inbox === true,
        accounts
    };
}

module.exports = function setupAccountCreation({ ipcMain, log, fs, auth, stateFile, newKey = () => crypto.randomUUID() }) {
    let unanswered = null;
    let listed = [];
    let inboxOwner = '';
    const inboxes = new Map();
    const hasInbox = () => Boolean(inboxOwner) && inboxOwner === auth?.email();

    const arrivedOf = (accounts) => {
        const before = unanswered?.lost ? unanswered.listed : null;
        listed = accounts.map(({ id }) => id);
        if (!before || listed.filter((id) => !before.includes(id)).length < unanswered.count) return 0;
        const { count } = unanswered;
        unanswered = null;
        return count;
    };

    const describe = (error) => {
        const status = error?.response?.status;
        if (status === 401) return MESSAGES.signedOut;
        const message = text(error?.response?.data?.message);
        if (message && error.response.data.code) return message;
        if (status === 429) return MESSAGES.busy;
        log.warn(`Account creation: ${status ? `status ${status}` : error?.code || 'no answer'}`);
        return status ? MESSAGES.failed : MESSAGES.unreachable;
    };

    const deliveries = () => {
        try {
            return readDeliveries(fs, stateFile);
        } catch (error) {
            log.warn(`Could not read which accounts were added: ${error?.code || 'unreadable file'}`);
            return {};
        }
    };

    ipcMain.handle('account-creation:state', async () => {
        const email = auth?.email();
        if (!email) return { available: false };
        try {
            const { data } = await auth.request({ method: 'get', path: CREATION_PATH, timeout: REQUEST_TIMEOUT_MS });
            const state = creationStateOf(data, deliveries());
            inboxOwner = state.allowed && state.inbox ? email : '';
            return { available: true, email, state, arrived: arrivedOf(state.accounts) };
        } catch (error) {
            if ([401, 403, 404].includes(error?.response?.status)) {
                inboxOwner = '';
                return { available: false, email };
            }
            return { email, error: describe(error) };
        }
    });

    ipcMain.handle('account-creation:create', async (_event, payload) => {
        if (!auth?.email()) return { error: MESSAGES.signedOut };
        const proxies = (Array.isArray(payload?.proxies) ? payload.proxies : []).map((proxy) => text(proxy).trim() || null);
        const tutorialIsland = payload?.tutorialIsland === true;
        const body = JSON.stringify([proxies, tutorialIsland]);
        if (unanswered?.body !== body) unanswered = { key: newKey(), body, count: proxies.length, listed, lost: false };
        const attempt = unanswered;
        const { key } = attempt;
        try {
            const { data } = await auth.request({ method: 'post', path: CREATION_PATH, data: { key, proxies, tutorialIsland }, timeout: REQUEST_TIMEOUT_MS });
            unanswered = null;
            return { created: Array.isArray(data?.ids) ? data.ids.length : proxies.length };
        } catch (error) {
            const status = error?.response?.status;
            if (!status || (status >= 500 && !error.response.data?.code)) {
                attempt.lost = true;
                unanswered = attempt;
                log.warn(`Creating accounts got no answer: ${status ? `status ${status}` : error?.code || 'unknown error'}`);
                return { error: MESSAGES.uncertain };
            }
            unanswered = null;
            return { error: describe(error) };
        }
    });

    const newInbox = async () => {
        if (!hasInbox()) return null;
        const email = auth.email();
        try {
            const { data } = await auth.request({
                method: 'post',
                path: INBOX_PATH,
                data: { localPart: newMailbox(), ttlMinutes: INBOX_MINUTES },
                timeout: REQUEST_TIMEOUT_MS
            });
            if (!ID.test(text(data?.id)) || !text(data?.address)) throw new Error('no address');
            inboxes.set(data.id, email);
            return { id: data.id, address: data.address };
        } catch (error) {
            log.warn(`Could not get an email address for a sign-up: ${error?.response?.status || error?.code || 'no answer'}`);
            return null;
        }
    };

    ipcMain.handle('account-creation:details', async () => {
        const offered = hasInbox();
        const inbox = await newInbox();
        return {
            name: newName(),
            password: newPassword(),
            birthDate: offered ? newBirthDate() : '',
            email: inbox?.address || '',
            inbox: inbox?.id || '',
            inboxFailed: offered && !inbox
        };
    });

    ipcMain.handle('account-creation:name', () => newName());

    ipcMain.handle('account-creation:code', async (_event, payload) => {
        const id = text(payload?.inbox);
        const after = whole(payload?.after);
        if (!auth?.email()) return { after, failed: true };
        if (!inboxes.has(id) || inboxes.get(id) !== auth.email()) return { gone: true };
        try {
            const { data } = await auth.request({
                method: 'get',
                path: `${INBOX_PATH}/${id}/messages/next?after=${after}&wait=${CODE_WAIT_SECONDS}`,
                timeout: REQUEST_TIMEOUT_MS + CODE_WAIT_SECONDS * 1000
            });
            if (!data) return { after };
            return { after: whole(data.seq), code: text(data.kind).toLowerCase() === 'code' ? text(data.value) : '' };
        } catch (error) {
            const status = error?.response?.status;
            if ([403, 404, 410].includes(status)) return { gone: true };
            return { after, failed: true };
        }
    });

    ipcMain.handle('account-creation:cancel', async (_event, id) => {
        if (!ID.test(text(id))) return { error: MESSAGES.failed };
        try {
            await auth.request({ method: 'post', path: `${CREATION_PATH}/${id}/cancel`, timeout: REQUEST_TIMEOUT_MS });
            return { success: true };
        } catch (error) {
            return { error: describe(error) };
        }
    });
};

module.exports.creationStateOf = creationStateOf;
module.exports.MESSAGES = MESSAGES;
