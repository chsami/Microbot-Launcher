const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const { TEXT, canCreate, limitText, choicesFor, readProxies, readSelf, codeText, loginText, tutorialRefusal, proxyNote, itemView, nextPoll, hintText } = require('../account-creation-card.js');

const SUPPORTER = { maxPerRequest: 10, openLimit: 3, dailyLimit: 5, leftToday: 5, tutorialWithProxy: false, tutorialWithoutProxy: false, accounts: [] };
const ADMIN = { ...SUPPORTER, openLimit: null, dailyLimit: null, leftToday: null, tutorialWithoutProxy: true };
const SAVED = [{ address: '198.51.100.7:1080:me:pw', label: 'Frankfurt (198.51.100.7:1080)', location: '198.51.100.7:1080' }];
const parse = (line) => (/^[\d.]+:\d+/.test(line.trim()) ? { address: line.trim() } : null);
const account = (status, more = {}) => ({ id: status, status, message: 'm', canCancel: false, proxy: '198.51.100.7:1080', delivery: '', ...more });

test('the number of accounts stays within every limit and says which one is reached', () => {
    expect(canCreate(SUPPORTER)).toBe(3);
    expect(canCreate({ ...SUPPORTER, accounts: [account('waiting'), account('ready'), account('failed')] })).toBe(2);
    expect(canCreate({ ...SUPPORTER, leftToday: 1 })).toBe(1);
    expect(canCreate(ADMIN)).toBe(10);
    expect(limitText(ADMIN)).toBe('');
    expect(limitText({ ...SUPPORTER, dailyLimit: 1, leftToday: 0 })).toBe('You reached the limit of 1 account a day. Try again after midnight UTC.');
    expect(limitText({ ...SUPPORTER, leftToday: 0 })).toBe(TEXT.limitReached(5));
    expect(limitText({ ...SUPPORTER, leftToday: 0, limitMessage: 'You used all 3 tries for today.' })).toBe('You used all 3 tries for today.');
    expect(limitText({ ...SUPPORTER, accounts: ['waiting', 'creating', 'tutorial-waiting'].map((s) => account(s)) })).toBe(TEXT.openReached(3));
});

test('the form says who keeps the sign-in details before the button that creates', () => {
    const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const form = page.slice(page.indexOf('id="account-creation-form"'), page.indexOf('id="account-creation-submit"'));
    expect(form).toContain('Microbot keeps the sign-in details of the account, so contact us on Discord if it ever has to sign in again.');
});

test('creating accounts is offered on the Microbot++ tab only', () => {
    const $ = cheerio.load(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'));
    expect($('#account-creation-open').length).toBe(1);
    expect($('#runelite-stage #add-account > .memory-slab #account-creation-open').attr('hidden')).toBeDefined();
});

test('an account that arrives shows up in the Microbot++ account list', async () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8').replace(/\r\n/g, '\n');
    const start = source.indexOf('async function syncOrderedAccounts()');
    const body = source.slice(start, source.indexOf('\n}\n', start) + 2);
    const sync = async (added) => {
        const window = { electron: { syncOrderedAccounts: async () => ({ added, expired: 0 }) }, refreshRuneliteCharacters: jest.fn() };
        await new Function('window', `${body}; return syncOrderedAccounts();`)(window);
        return window.refreshRuneliteCharacters.mock.calls.length;
    };
    expect(await sync(1)).toBe(1);
    expect(await sync(0)).toBe(0);
});

test('a proxy is a choice, and the form says what each choice means', () => {
    const labels = (options) => choicesFor(SAVED, options).map(({ label }) => label);
    expect(labels()).toEqual(['Pick a proxy', 'No proxy', SAVED[0].label, TEXT.typed]);
    expect(labels({ each: true })).toEqual(['Pick a proxy', 'No proxy', SAVED[0].label, TEXT.typed, TEXT.each]);
    expect(proxyNote([''])).toBe(TEXT.proxyPick);
    expect(proxyNote(['typed'])).toBe(TEXT.proxySaved);
    expect(proxyNote(['typed', 'none'])).toBe(TEXT.proxyNone);
});

test('every account needs a choice, and a typed proxy must be readable', () => {
    const saved = { value: `saved:${SAVED[0].address}`, typed: '' };
    expect(readProxies([saved, { value: 'typed', typed: ' 192.0.2.1:1080 ' }, { value: 'none', typed: '' }], parse)).toEqual({ proxies: [SAVED[0].address, '192.0.2.1:1080', null] });
    expect(readProxies([{ value: '', typed: '' }], parse)).toEqual({ error: 'Pick a proxy first.', wrong: 0 });
    expect(readProxies([saved, { value: 'typed', typed: ' ' }], parse)).toEqual({ error: 'Pick a proxy for account 2.', wrong: 1 });
    expect(readProxies([saved, { value: 'typed', typed: 'nope' }], parse).error).toMatch(/^The proxy of account 2 isn't/);
});

test('Tutorial Island is only offered when it can be played on every chosen proxy', () => {
    expect(tutorialRefusal(SUPPORTER, ['typed'])).toBe(TEXT.tutorialNotYet);
    expect(tutorialRefusal({ ...SUPPORTER, tutorialWithProxy: true }, ['typed'])).toBe('');
    expect(tutorialRefusal({ ...SUPPORTER, tutorialWithProxy: true }, ['typed', 'none'])).toBe(TEXT.tutorialNoProxy);
    expect(tutorialRefusal(ADMIN, ['none', 'none'])).toBe('');
    expect(tutorialRefusal(ADMIN, ['none', 'typed'])).toBe(TEXT.tutorialNotYet);
});

test('each account says where it is, and only counts as added when it is', () => {
    expect(itemView(account('waiting', { canCancel: true }), SAVED)).toEqual({ id: 'waiting', kind: 'active', title: 'Waiting', message: 'm', proxy: `Proxy: ${SAVED[0].label}`, canCancel: true });
    expect(itemView(account('failed', { proxy: '' }))).toMatchObject({ kind: 'failed', title: 'Failed', message: 'm', proxy: '' });
    expect(itemView(account('ready'))).toMatchObject({ kind: 'active', title: TEXT.adding, message: TEXT.addingMessage });
    expect(itemView(account('ready', { proxy: '' })).message).toBe(TEXT.addingDirect);
    expect(itemView(account('ready', { delivery: 'added' }))).toMatchObject({ kind: 'ready', title: TEXT.added, message: 'm' });
    expect(itemView(account('ready', { delivery: 'expired' }))).toMatchObject({ kind: 'failed', title: TEXT.expired });
});

test('asks again only while something still happens', () => {
    expect(nextPoll([account('creating'), account('ready')])).toBe(15000);
    expect(nextPoll([account('ready')])).toBe(60000);
    expect(nextPoll([account('ready', { delivery: 'added' }), account('failed'), account('cancelled')])).toBe(0);
    expect(hintText([account('waiting'), account('failed')])).toBe('1 account in the making');
    expect(hintText([])).toBe('');
});

test('signing up yourself takes a proxy of your own for every account', () => {
    const own = { value: 'saved:198.51.100.7:1080:me:pw', typed: '' };
    expect(readSelf([own, { value: 'typed', typed: ' 198.51.100.8:1080 ' }], parse)).toEqual({ proxies: ['198.51.100.7:1080:me:pw', '198.51.100.8:1080'] });
    expect(readSelf([{ value: '', typed: '' }], parse)).toEqual({ error: 'Pick a proxy first.', wrong: 0 });
    expect(readSelf([{ value: 'none', typed: '' }], parse)).toEqual({ error: TEXT.selfOwnProxy(1, false), wrong: 0 });
    expect(readSelf([own, { value: 'none', typed: '' }], parse)).toEqual({ error: TEXT.selfOwnProxy(2, true), wrong: 1 });
});

test('says what happens with the email code', () => {
    expect(codeText({ code: '', problem: '', since: 0 }, 1000)).toBe(TEXT.codeWaiting);
    expect(codeText({ code: '', problem: '', since: 0 }, 200000)).toBe(TEXT.codeSlow);
    expect(codeText({ code: '', problem: 'codeGone', since: 0 }, 0)).toBe(TEXT.codeGone);
    expect(codeText({ code: '48213', problem: 'codeFailed', since: 0 }, 200000)).toBe('48213');
});

test('the copied details leave out an email we did not give', () => {
    expect(loginText({ email: 'a@b.c', name: 'N', password: 'P', birthDate: '3 May 1990' })).toBe('Email: a@b.c\nName: N\nPassword: P\nBirth date: 3 May 1990');
    expect(loginText({ email: '', name: 'N', password: 'P', birthDate: '' })).toBe('Name: N\nPassword: P');
});
