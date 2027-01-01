(() => {
    'use strict';

    const PICK = '';
    const MICROBOT = 'microbot';
    const TYPED = 'typed';
    const EACH = 'each';
    const SAVED = 'saved:';

    const POLL_MS = 15000;
    const ADD_AGAIN_MS = 60000;
    const ACTIVE = ['waiting', 'creating', 'tutorial-waiting', 'tutorial-playing'];

    const plural = (count) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

    const TEXT = {
        pick: 'Pick a proxy',
        microbot: "Microbot's proxy",
        typed: 'Type a proxy…',
        each: 'A different proxy for each account…',
        row: (number) => `Account ${number}`,
        create: (count) => `Create ${plural(count)}`,
        creating: 'Sending your request…',
        requested: (count) => `${plural(count)} requested. You can close this screen, but keep the Launcher open or open it again later to get ${count === 1 ? 'it' : 'them'}.`,
        limit: (left, daily) => `You can create ${left} more today (limit ${daily}).`,
        limitReached: (daily) => `You reached the limit of ${plural(daily)} a day. Try again after midnight UTC.`,
        openReached: (limit) => `You already have ${plural(limit)} in the making, the most at once. Wait until one is done.`,
        proxyRequired: 'Every account is made through your own SOCKS5 proxy and stays linked to it.',
        proxySaved: 'The account is made through this proxy and stays linked to it.',
        proxyMicrobot: 'The account arrives without a proxy. Pick one in the Launcher before you play.',
        tutorialSelf: 'The account starts on Tutorial Island.',
        tutorialUs: 'This takes about 30 minutes more for each account.',
        tutorialNotYet: "We can't finish Tutorial Island on your own proxy yet, so you do it yourself.",
        missingProxy: (number, many) => (many ? `Pick a proxy for account ${number}.` : 'Pick a proxy first.'),
        badProxy: (number, many) => `${many ? `The proxy of account ${number}` : 'That'} isn't a SOCKS5 proxy we can read. Use host:port:user:password or host:port.`,
        selfOne: 'You sign up for one account at a time. Pick one proxy above.',
        selfOwnProxy: 'Pick one of your own proxies to sign up yourself.',
        selfAdded: 'Your account is in your list, linked to its proxy.',
        selfCancelled: 'Cancelled. If you already made the account, add it with the normal Jagex login.',
        selfNotOpen: 'The browser is still opening. Try again in a few seconds.',
        selfHint: 'Waiting for your sign-up',
        cancelling: 'Cancelling…',
        cancel: 'Cancel',
        added: 'Added to your account list',
        expired: "Couldn't be added",
        expiredMessage: 'Its Jagex sign-in ended before the Launcher could add it. Contact us on Discord.',
        adding: 'Adding it to your list',
        addingMessage: "We're signing in to Jagex through its proxy. If this stays, check that the proxy works. We try again every minute.",
        makingHint: (count) => `${plural(count)} in the making`,
        titles: {
            waiting: 'Waiting',
            creating: 'Being made',
            'tutorial-waiting': 'Waiting for Tutorial Island',
            'tutorial-playing': 'Playing Tutorial Island',
            failed: 'Failed',
            cancelled: 'Cancelled'
        }
    };

    const isActive = ({ status }) => ACTIVE.includes(status);
    const isUndelivered = ({ status, delivery }) => status === 'ready' && !delivery;

    const canCreate = (state) => {
        const open = state.openLimit === null ? Infinity : state.openLimit - state.accounts.filter(isActive).length;
        return Math.max(0, Math.min(state.maxPerRequest, state.leftToday ?? Infinity, open));
    };

    const limitText = (state) => {
        if (state.leftToday === 0) return state.limitMessage || TEXT.limitReached(state.dailyLimit);
        if (canCreate(state) === 0) return TEXT.openReached(state.openLimit);
        return state.leftToday === null ? '' : TEXT.limit(state.leftToday, state.dailyLimit);
    };

    const choicesFor = (state, proxies, { each = false } = {}) => [
        { value: PICK, label: TEXT.pick },
        ...(state.proxyRequired ? [] : [{ value: MICROBOT, label: TEXT.microbot }]),
        ...proxies.map(({ address, label }) => ({ value: `${SAVED}${address}`, label })),
        { value: TYPED, label: TEXT.typed },
        ...(each ? [{ value: EACH, label: TEXT.each }] : [])
    ];

    const readChoice = ({ value, typed }, parse) => {
        if (value === MICROBOT) return { proxy: null };
        if (value.startsWith(SAVED)) return { proxy: value.slice(SAVED.length) };
        if (value === TYPED && typed.trim()) {
            const proxy = parse(typed)?.address;
            return proxy ? { proxy } : { error: TEXT.badProxy };
        }
        return { error: TEXT.missingProxy };
    };

    const readProxies = (choices, parse) => {
        const read = choices.map((choice) => readChoice(choice, parse));
        const wrong = read.findIndex(({ error }) => error);
        if (wrong >= 0) return { error: read[wrong].error(wrong + 1, choices.length > 1), wrong };
        return { proxies: read.map(({ proxy }) => proxy) };
    };

    const readSelf = (choice, parse) => {
        if (choice.value === EACH) return { error: TEXT.selfOne };
        const { proxy, error } = readChoice(choice, parse);
        if (error) return { error: error(1, false) };
        return proxy ? { proxy } : { error: TEXT.selfOwnProxy };
    };

    const tutorialOffer = (state, values) => {
        const own = values.some((value) => value !== MICROBOT);
        const direct = values.some((value) => value === MICROBOT);
        return (!own || state.tutorialWithProxy) && (!direct || state.tutorialWithoutProxy);
    };

    const progressOf = (account) => {
        const { status, message, delivery } = account;
        if (isUndelivered(account)) return { kind: 'active', title: TEXT.adding, message: TEXT.addingMessage };
        if (status === 'ready' && delivery === 'expired') return { kind: 'failed', title: TEXT.expired, message: TEXT.expiredMessage };
        if (status === 'ready') return { kind: 'ready', title: TEXT.added, message };
        return { kind: status === 'failed' ? 'failed' : 'active', title: TEXT.titles[status] || status, message };
    };

    const itemView = (account, proxies = []) => {
        const saved = proxies.find(({ location }) => location === account.proxy);
        return {
            id: account.id,
            ...progressOf(account),
            proxy: account.proxy ? `Proxy: ${saved?.label || account.proxy}` : '',
            canCancel: account.canCancel
        };
    };

    const nextPoll = (accounts) => (accounts.some(isActive) ? POLL_MS : accounts.some(isUndelivered) ? ADD_AGAIN_MS : 0);

    const hintText = (accounts) => {
        const active = accounts.filter(isActive).length;
        return active ? TEXT.makingHint(active) : '';
    };

    if (typeof document === 'undefined') {
        module.exports = { TEXT, canCreate, limitText, choicesFor, readProxies, readSelf, tutorialOffer, itemView, nextPoll, hintText };
        return;
    }

    const $ = (id) => document.getElementById(`account-creation-${id}`);
    let state = null;
    let proxies = [];
    let rows = [];
    let sending = false;
    let signing = false;
    let timer = null;
    let asking = null;
    let triedAt = 0;
    let tried = new Set();
    let drawnList = '';

    const element = (name, className, text = '') => {
        const node = document.createElement(name);
        node.className = className;
        node.textContent = text;
        return node;
    };

    const fill = (select, choices) => {
        const key = JSON.stringify(choices);
        if (select.dataset.choices === key) return;
        select.dataset.choices = key;
        const before = select.value;
        select.replaceChildren(
            ...choices.map(({ value, label }) => {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = label;
                return option;
            })
        );
        select.value = choices.some(({ value }) => value === before) ? before : choices[0].value;
    };

    const say = (text, good = false) => {
        $('message').textContent = text;
        $('message').classList.toggle('success', good);
    };

    const total = () => Number($('count').value) || 1;
    const isEach = () => $('proxy').value === EACH;

    const choices = () =>
        isEach()
            ? rows.slice(0, total()).map(({ select, input }) => ({ value: select.value, typed: input.value }))
            : Array.from({ length: total() }, () => ({ value: $('proxy').value, typed: $('typed').value }));

    const addRow = () => {
        const number = rows.length + 1;
        const node = element('div', 'account-creation-row');
        const label = element('label', '', TEXT.row(number));
        const select = element('select', 'account-creation-select');
        const input = element('input', '');
        select.id = `account-creation-proxy-${number}`;
        label.htmlFor = select.id;
        input.type = 'text';
        input.hidden = true;
        input.spellcheck = false;
        input.autocomplete = 'off';
        input.placeholder = $('typed').placeholder;
        input.setAttribute('aria-label', `Proxy address of account ${number}`);
        select.addEventListener('change', () => {
            drawForm();
            if (select.value === TYPED) input.focus();
        });
        node.append(label, select, input);
        rows.push({ node, select, input });
    };

    const drawForm = () => {
        const most = canCreate(state);
        $('closed').hidden = state.allowed;
        $('closed').textContent = state.reason;
        $('form').hidden = !state.allowed || signing;
        $('signing').hidden = !signing;
        if (!state.allowed) return;
        fill($('count'), Array.from({ length: Math.max(1, most) }, (_, index) => ({ value: String(index + 1), label: String(index + 1) })));
        $('limit').textContent = limitText(state);
        fill($('proxy'), choicesFor(state, proxies, { each: total() > 1 }));
        while (rows.length < total()) addRow();
        rows.forEach(({ select, input }) => {
            fill(select, choicesFor(state, proxies));
            input.hidden = select.value !== TYPED;
        });
        $('typed').hidden = $('proxy').value !== TYPED;
        $('each').hidden = !isEach();
        if ($('each').children.length !== total()) $('each').replaceChildren(...rows.slice(0, total()).map(({ node }) => node));
        const values = choices().map(({ value }) => value);
        $('proxy-note').textContent = values.includes(MICROBOT) ? TEXT.proxyMicrobot : state.proxyRequired ? TEXT.proxyRequired : TEXT.proxySaved;
        const offered = tutorialOffer(state, values);
        $('tutorial-us').disabled = !offered;
        if (!offered) $('tutorial-self').checked = true;
        $('tutorial-note').textContent = !offered ? TEXT.tutorialNotYet : $('tutorial-us').checked ? TEXT.tutorialUs : TEXT.tutorialSelf;
        $('submit').disabled = sending || most === 0;
        $('submit').textContent = sending ? TEXT.creating : TEXT.create(total());
    };

    const cancel = async (id, button) => {
        button.disabled = true;
        button.textContent = TEXT.cancelling;
        const result = await window.electron.accountCreation.cancel(id);
        say(result?.error || '');
        drawnList = '';
        await refresh();
    };

    const drawList = () => {
        const items = state.accounts.map((account) => itemView(account, proxies));
        const key = JSON.stringify(items);
        if (key === drawnList) return;
        drawnList = key;
        $('progress').hidden = items.length === 0;
        $('list').replaceChildren(
            ...items.map((item) => {
                const node = element('li', `account-creation-item is-${item.kind}`);
                const text = element('div', 'account-creation-item-text');
                text.append(element('p', 'account-creation-item-title', item.title), element('p', 'account-creation-item-message', item.message));
                if (item.proxy) text.append(element('p', 'account-creation-item-proxy', item.proxy));
                node.append(text);
                if (item.canCancel) {
                    const button = element('button', 'account-creation-cancel', TEXT.cancel);
                    button.type = 'button';
                    button.addEventListener('click', () => cancel(item.id, button));
                    node.append(button);
                }
                return node;
            })
        );
    };

    const isOpen = () => !$('modal').classList.contains('auth-hidden');

    const draw = () => {
        $('open').hidden = !state || (!state.allowed && state.accounts.length === 0);
        $('hint').textContent = signing ? TEXT.selfHint : hintText(state?.accounts || []);
        window.microbotCharacterSelect?.refresh();
        if (!state) {
            if (isOpen()) close();
            return;
        }
        drawForm();
        drawList();
    };

    const ask = async () => {
        const answer = await window.electron.accountCreation.state();
        if (answer?.available === false) state = null;
        else if (answer?.state) {
            state = answer.state;
            if (answer.arrived) say(TEXT.requested(answer.arrived), true);
        } else if (answer?.error && isOpen()) say(answer.error);
        return state;
    };

    const addFinished = async () => {
        const waiting = state.accounts.filter(isUndelivered);
        if (waiting.length === 0) return;
        if (waiting.every(({ id }) => tried.has(id)) && Date.now() - triedAt < ADD_AGAIN_MS) return;
        waiting.forEach(({ id }) => tried.add(id));
        triedAt = Date.now();
        await window.syncOrderedAccounts?.();
        await ask();
    };

    const update = async () => {
        clearTimeout(timer);
        try {
            if (await ask()) {
                draw();
                await addFinished();
            }
            draw();
        } catch (error) {
            console.warn('Could not read your new accounts', error?.message);
        }
        const wait = state ? nextPoll(state.accounts) : 0;
        clearTimeout(timer);
        if (wait) timer = setTimeout(refresh, wait);
    };

    const refresh = () => {
        asking ||= update().finally(() => {
            asking = null;
        });
        return asking;
    };

    const submit = async (event) => {
        event.preventDefault();
        if (sending) return;
        const { error, wrong, proxies: picked } = readProxies(choices(), (value) => window.parseProxyLine(value));
        if (error) {
            say(error);
            const row = isEach() ? rows[wrong] : { select: $('proxy'), input: $('typed') };
            (row.input.hidden ? row.select : row.input).focus();
            return;
        }
        sending = true;
        say('');
        drawForm();
        let result;
        try {
            result = await window.electron.accountCreation.create({ proxies: picked, tutorialIsland: $('tutorial-us').checked });
        } finally {
            sending = false;
            drawForm();
        }
        if (result?.error) {
            say(result.error);
        } else {
            say(TEXT.requested(result.created), true);
            $('count').value = '1';
        }
        if (asking) await asking;
        await refresh();
    };

    const signUpMyself = async () => {
        if (signing || sending) return;
        const { proxy, error } = readSelf({ value: $('proxy').value, typed: $('typed').value }, (value) => window.parseProxyLine(value));
        if (error) {
            say(error);
            ($('typed').hidden ? $('proxy') : $('typed')).focus();
            return;
        }
        signing = true;
        say('');
        $('stop').disabled = false;
        $('stop').textContent = TEXT.cancel;
        draw();
        $('signed').focus();
        let result;
        try {
            result = await window.electron.accountCreation.signUp(proxy);
        } catch (failure) {
            result = { error: failure.message };
        } finally {
            signing = false;
            draw();
        }
        if (!isOpen()) open();
        if (result?.cancelled) say(TEXT.selfCancelled);
        else if (result?.error) say(result.error);
        else {
            window.refreshRuneliteCharacters?.();
            say(TEXT.selfAdded, true);
        }
    };

    const signInNow = async () => {
        say((await window.electron.accountCreation.signIn()) ? '' : TEXT.selfNotOpen);
    };

    const stopSignUp = async () => {
        $('stop').disabled = true;
        $('stop').textContent = TEXT.cancelling;
        if (await window.electron.cancelAuthFlow()) return;
        $('stop').disabled = false;
        $('stop').textContent = TEXT.cancel;
    };

    const closeOnEscape = (event) => {
        if (event.key === 'Escape') close();
    };

    const close = () => {
        $('modal').classList.add('auth-hidden');
        document.removeEventListener('keydown', closeOnEscape);
        window.microbotCharacterSelect?.focusAdd();
    };

    const open = () => {
        say('');
        draw();
        $('modal').classList.remove('auth-hidden');
        document.addEventListener('keydown', closeOnEscape);
        (state?.allowed ? $('count') : $('close')).focus();
        void refresh();
    };

    const setProxies = (next) => {
        proxies = next;
        if (state) draw();
    };

    if (!$('modal') || !window.electron?.accountCreation) return;
    $('open').addEventListener('click', open);
    $('close').addEventListener('click', close);
    $('modal').addEventListener('click', (event) => {
        if (event.target === $('modal')) close();
    });
    $('form').addEventListener('submit', submit);
    $('self').addEventListener('click', signUpMyself);
    $('signed').addEventListener('click', signInNow);
    $('stop').addEventListener('click', stopSignUp);
    $('form').addEventListener('change', drawForm);
    $('proxy').addEventListener('change', () => {
        drawForm();
        if ($('proxy').value === TYPED) $('typed').focus();
    });
    window.microbotAccountCreation = { refresh, setProxies };
})();
