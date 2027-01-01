(() => {
    'use strict';

    const PICK = '';
    const NO_PROXY = 'none';
    const TYPED = 'typed';
    const EACH = 'each';
    const SAVED = 'saved:';

    const POLL_MS = 15000;
    const ADD_AGAIN_MS = 60000;
    const SLOW_CODE_MS = 180000;
    const CODE_PAUSE_MS = 1000;
    const CODE_RETRY_MS = 5000;
    const COPIED_MS = 1500;
    const ACTIVE = ['waiting', 'creating', 'tutorial-waiting', 'tutorial-playing'];

    const plural = (count) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

    const TEXT = {
        pick: 'Pick a proxy',
        noProxy: 'No proxy',
        typed: 'Type a proxy…',
        each: 'A different proxy for each account…',
        row: (number) => `Account ${number}`,
        create: (count) => `Create ${plural(count)}`,
        creating: 'Sending your request…',
        requested: (count) => `${plural(count)} requested. You can close this screen, but keep the Launcher open or open it again later to get ${count === 1 ? 'it' : 'them'}.`,
        limit: (left, daily) => `You can create ${left} more today (limit ${daily}).`,
        limitReached: (daily) => `You reached the limit of ${plural(daily)} a day. Try again after midnight UTC.`,
        openReached: (limit) => `You already have ${plural(limit)} in the making, the most at once. Wait until one is done.`,
        proxyPick: 'With your own SOCKS5 proxy, the account is made through it and stays linked to it. You can also pick No proxy.',
        proxySaved: 'The account is made through this proxy and stays linked to it.',
        proxyNone: 'With No proxy, we make the account on our own connection and it arrives without one. You can still pick one in the Launcher before you play.',
        tutorialSelf: 'The account starts on Tutorial Island.',
        tutorialUs: 'This takes about 30 minutes more for each account.',
        tutorialNotYet: "We can't finish Tutorial Island on your own proxy yet, so you do it yourself.",
        tutorialNoProxy: "We can't finish Tutorial Island for an account without a proxy, so you do it yourself.",
        missingProxy: (number, many) => (many ? `Pick a proxy for account ${number}.` : 'Pick a proxy first.'),
        badProxy: (number, many) => `${many ? `The proxy of account ${number}` : 'That'} isn't a SOCKS5 proxy we can read. Use host:port:user:password or host:port.`,
        selfOwnProxy: (number, many) => (many ? `Pick one of your own proxies for account ${number} to sign up yourself.` : 'Pick one of your own proxies to sign up yourself.'),
        selfAdded: (count) => (count === 1 ? 'Your account is in your list, linked to its proxy.' : `${count} accounts are in your list, each linked to its proxy.`),
        selfStopped: 'Stopped. If you already made the account, add it with the normal Jagex login.',
        selfNotOpen: 'The browser is still opening. Try again in a few seconds.',
        selfTitle: (number, many) => (many > 1 ? `Account ${number} of ${many}: sign up in the browser window` : 'Sign up in the browser window'),
        selfProxy: (label) => `Proxy: ${label}`,
        selfSigned: "I've signed up",
        selfAgain: 'Try again',
        selfStop: 'Stop',
        selfStopping: 'Stopping…',
        selfSkip: 'Skip this one',
        selfFailed: (number, many) => (many > 1 ? `Account ${number} of ${many} wasn't added` : "The account wasn't added"),
        selfUnexpected: 'Something went wrong in the Launcher. Try again.',
        selfSignedOut: 'You signed out of Microbot, so the next sign-up did not start.',
        signedOut: 'Sign in to Microbot to create accounts.',
        ownEmail: 'Use your own email address. Jagex sends the code there.',
        noInbox: "We couldn't make an email address for you. Use your own, Jagex sends the code there.",
        preparing: 'Getting your details…',
        codeWaiting: 'Waiting for the email from Jagex. The code shows up here.',
        codeSlow: 'No code yet. Check that you used the email address above, then ask Jagex to send it again.',
        codeFailed: "Can't reach Microbot for the code. Trying again…",
        codeGone: "We can't read this email address any more. Stop and start again to get a new one.",
        detailsNote: 'You can use other details too. Copy the password before you go on.',
        copy: 'Copy',
        copied: 'Copied',
        copyFailed: "Couldn't copy it. Select the text and copy it yourself.",
        copyLogin: 'Copy details',
        copyLoginOf: (name) => `Copy the details of ${name}`,
        madeAdded: 'Added to your account list',
        madeMissing: 'Not added',
        madeMissingMessage: 'If you finished it at Jagex, add it with the normal Jagex login.',
        selfHint: 'Waiting for your sign-up',
        cancelling: 'Cancelling…',
        cancel: 'Cancel',
        added: 'Added to your account list',
        expired: "Couldn't be added",
        expiredMessage: 'Its Jagex sign-in ended before the Launcher could add it. Contact us on Discord.',
        adding: 'Adding it to your list',
        addingMessage: "We're signing in to Jagex through its proxy. If this stays, check that the proxy works. We try again every minute.",
        addingDirect: "We're signing in to Jagex. If this stays, check your connection. We try again every minute.",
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

    const choicesFor = (proxies, { each = false } = {}) => [
        { value: PICK, label: TEXT.pick },
        { value: NO_PROXY, label: TEXT.noProxy },
        ...proxies.map(({ address, label }) => ({ value: `${SAVED}${address}`, label })),
        { value: TYPED, label: TEXT.typed },
        ...(each ? [{ value: EACH, label: TEXT.each }] : [])
    ];

    const readChoice = ({ value, typed }, parse) => {
        if (value === NO_PROXY) return { proxy: null };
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

    const readSelf = (choices, parse) => {
        const read = readProxies(choices, parse);
        if (read.error) return read;
        const wrong = read.proxies.findIndex((proxy) => !proxy);
        return wrong < 0 ? read : { error: TEXT.selfOwnProxy(wrong + 1, choices.length > 1), wrong };
    };

    const codeText = ({ code, problem, since }, now) => {
        if (code) return code;
        if (problem) return TEXT[problem];
        return now - since > SLOW_CODE_MS ? TEXT.codeSlow : TEXT.codeWaiting;
    };

    const loginText = ({ email, name, password, birthDate }) =>
        [email && `Email: ${email}`, `Name: ${name}`, `Password: ${password}`, birthDate && `Birth date: ${birthDate}`].filter(Boolean).join('\n');

    const tutorialRefusal = (state, values) => {
        if (!state.tutorialWithoutProxy && values.includes(NO_PROXY)) return TEXT.tutorialNoProxy;
        if (!state.tutorialWithProxy && values.some((value) => value !== NO_PROXY)) return TEXT.tutorialNotYet;
        return '';
    };

    const proxyNote = (values) => {
        if (values.includes(NO_PROXY)) return TEXT.proxyNone;
        return values.every((value) => value === PICK) ? TEXT.proxyPick : TEXT.proxySaved;
    };

    const progressOf = (account) => {
        const { status, message, delivery } = account;
        if (isUndelivered(account)) return { kind: 'active', title: TEXT.adding, message: account.proxy ? TEXT.addingMessage : TEXT.addingDirect };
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
        module.exports = { TEXT, canCreate, limitText, choicesFor, readProxies, readSelf, codeText, loginText, tutorialRefusal, proxyNote, itemView, nextPoll, hintText };
        return;
    }

    const $ = (id) => document.getElementById(`account-creation-${id}`);
    let state = null;
    let proxies = [];
    let rows = [];
    let sending = false;
    let signing = null;
    let made = [];
    let owner = '';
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
        if (text) $('message').scrollIntoView({ block: 'nearest' });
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
        const allowed = Boolean(state?.allowed);
        $('closed').hidden = allowed;
        $('closed').textContent = state ? state.reason : TEXT.signedOut;
        $('form').hidden = !allowed || Boolean(signing);
        $('signing').hidden = !signing;
        drawSigning();
        drawMade();
        if (!allowed) return;
        const most = canCreate(state);
        fill($('count'), Array.from({ length: Math.max(1, most) }, (_, index) => ({ value: String(index + 1), label: String(index + 1) })));
        $('limit').textContent = limitText(state);
        fill($('proxy'), choicesFor(proxies, { each: total() > 1 }));
        while (rows.length < total()) addRow();
        rows.forEach(({ select, input }) => {
            fill(select, choicesFor(proxies));
            input.hidden = select.value !== TYPED;
        });
        $('typed').hidden = $('proxy').value !== TYPED;
        $('each').hidden = !isEach();
        if ($('each').children.length !== total()) $('each').replaceChildren(...rows.slice(0, total()).map(({ node }) => node));
        const values = choices().map(({ value }) => value);
        $('proxy-note').textContent = proxyNote(values);
        const refusal = tutorialRefusal(state, values);
        $('tutorial-us').disabled = Boolean(refusal);
        if (refusal) $('tutorial-self').checked = true;
        $('tutorial-note').textContent = refusal || ($('tutorial-us').checked ? TEXT.tutorialUs : TEXT.tutorialSelf);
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
        const items = (state?.accounts || []).map((account) => itemView(account, proxies));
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
        const keep = Boolean(signing) || mine().length > 0;
        $('open').hidden = !keep && (!state || (!state.allowed && state.accounts.length === 0));
        $('hint').textContent = signing ? TEXT.selfHint : hintText(state?.accounts || []);
        window.microbotCharacterSelect?.refresh();
        if (!state && !keep) {
            if (isOpen()) close();
            return;
        }
        drawForm();
        drawList();
    };

    const belongTo = (email) => {
        if (!email || email === owner) return;
        owner = email;
        if (signing && signing.owner !== owner) void leaveSignUp('stop');
    };

    const ask = async () => {
        const answer = await window.electron.accountCreation.state();
        belongTo(answer?.email);
        if (answer?.available === false) state = null;
        else if (answer?.state) {
            state = answer.state;
            if (answer.arrived) say(TEXT.requested(answer.arrived), true);
        } else if (answer?.error && isOpen() && !signing) say(answer.error);
        return state;
    };

    const mine = () => made.filter((entry) => entry.owner === owner);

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

    const refuse = (error, wrong) => {
        say(error);
        const row = isEach() ? rows[wrong] : { select: $('proxy'), input: $('typed') };
        (row.input.hidden ? row.select : row.input).focus();
    };

    const submit = async (event) => {
        event.preventDefault();
        if (sending) return;
        const { error, wrong, proxies: picked } = readProxies(choices(), (value) => window.parseProxyLine(value));
        if (error) {
            refuse(error, wrong);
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

    const proxyLabel = (address) => proxies.find((proxy) => proxy.address === address)?.label || window.proxyLocation(window.parseProxyLine(address));

    const copy = async (text, button) => {
        const label = button.textContent;
        const name = button.getAttribute('aria-label');
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            say(TEXT.copyFailed);
            return;
        }
        if (label === TEXT.copied) return;
        button.textContent = TEXT.copied;
        button.setAttribute('aria-label', TEXT.copied);
        setTimeout(() => {
            button.textContent = label;
            button.setAttribute('aria-label', name);
        }, COPIED_MS);
    };

    const drawSigning = () => {
        if (!signing) {
            ['email', 'code', 'name', 'password', 'birth'].forEach((id) => {
                $(id).textContent = '';
            });
            return;
        }
        const { queue, at, phase } = signing;
        const details = signing.owner === owner ? signing.details : null;
        const ready = Boolean(details);
        const failed = phase === 'failed';
        $('signing-title').textContent = (failed ? TEXT.selfFailed : TEXT.selfTitle)(at + 1, queue.length);
        $('signing-steps').hidden = failed;
        $('signing-keep').hidden = failed;
        $('details').hidden = failed && !ready;
        $('signing-proxy').textContent = TEXT.selfProxy(proxyLabel(queue[at]));
        $('email').textContent = !ready ? (signing.wanted ? TEXT.selfStopping : TEXT.preparing) : details.email || (details.inboxFailed ? TEXT.noInbox : TEXT.ownEmail);
        $('copy-email').hidden = !ready || !details.email;
        $('code-row').hidden = !ready || !details.inbox || failed;
        $('name-row').hidden = !ready;
        $('password-row').hidden = !ready;
        $('birth-row').hidden = !ready || !details.birthDate;
        $('details-note').textContent = ready ? TEXT.detailsNote : '';
        $('code').textContent = ready ? codeText(signing, Date.now()) : '';
        $('code').classList.toggle('is-code', ready && Boolean(signing.code));
        $('copy-code').hidden = !signing.code;
        $('name').textContent = details?.name || '';
        $('password').textContent = details?.password || '';
        $('birth').textContent = details?.birthDate || '';
        $('signed').textContent = failed ? TEXT.selfAgain : TEXT.selfSigned;
        $('signed').disabled = (!ready && !failed) || Boolean(signing.wanted);
        $('skip').hidden = at + 1 >= queue.length;
        $('skip').textContent = signing.wanted === 'next' ? TEXT.selfStopping : TEXT.selfSkip;
        $('skip').disabled = Boolean(signing.wanted);
        $('stop').textContent = signing.wanted === 'stop' ? TEXT.selfStopping : TEXT.selfStop;
        $('stop').disabled = Boolean(signing.wanted);
    };

    const drawMade = () => {
        const shown = mine().filter(({ details }) => details !== signing?.details);
        $('made').hidden = shown.length === 0;
        const key = JSON.stringify(shown.map(({ details, added }) => [details.name, added]));
        if ($('made-list').dataset.shown === key) return;
        $('made-list').dataset.shown = key;
        $('made-list').replaceChildren(
            ...shown.map(({ details, proxy, added }) => {
                const node = element('li', `account-creation-item is-${added ? 'ready' : 'failed'}`);
                const text = element('div', 'account-creation-item-text');
                const button = element('button', 'account-creation-cancel', TEXT.copyLogin);
                text.append(
                    element('p', 'account-creation-item-title', details.email || details.name),
                    element('p', 'account-creation-item-message', added ? TEXT.madeAdded : `${TEXT.madeMissing}. ${TEXT.madeMissingMessage}`),
                    element('p', 'account-creation-item-proxy', TEXT.selfProxy(proxyLabel(proxy)))
                );
                button.type = 'button';
                button.setAttribute('aria-label', TEXT.copyLoginOf(details.name));
                button.addEventListener('click', () => copy(loginText(details), button));
                node.append(text, button);
                return node;
            })
        );
    };

    const watchCode = async (run, details) => {
        const turn = {};
        run.watch = turn;
        const current = () => signing === run && run.watch === turn && run.phase === 'open';
        while (current()) {
            const answer = await window.electron.accountCreation.code({ inbox: details.inbox, after: run.after }).catch(() => ({ failed: true }));
            if (!current()) return;
            if (answer.after) run.after = answer.after;
            if (answer.code) run.code = answer.code;
            run.problem = answer.gone ? 'codeGone' : answer.failed ? 'codeFailed' : '';
            drawSigning();
            if (answer.gone) return;
            await new Promise((resolve) => setTimeout(resolve, answer.failed ? CODE_RETRY_MS : CODE_PAUSE_MS));
        }
    };

    const signUpOnce = async (run) => {
        const proxy = run.queue[run.at];
        Object.assign(run, { error: '', code: '', problem: '' });
        if (!run.details) {
            Object.assign(run, { phase: 'preparing', after: 0 });
            draw();
            if (!isOpen()) open();
            const details = await window.electron.accountCreation.details();
            if (run.wanted || !state) return { cancelled: true };
            run.details = details;
            made.push({ owner: run.owner, details, proxy, added: false });
        }
        Object.assign(run, { phase: 'open', since: Date.now() });
        draw();
        if (run.details.inbox) void watchCode(run, run.details);
        ($('copy-email').hidden ? $('copy-name') : $('copy-email')).focus();
        return window.electron.accountCreation.signUp(proxy);
    };

    const askAfterFailure = (run, error) => {
        Object.assign(run, { phase: 'failed', error });
        draw();
        if (!isOpen()) open();
        say(error);
        $('signed').focus();
        return new Promise((resolve) => {
            run.choose = resolve;
        });
    };

    const signUpMyself = async () => {
        if (signing || sending) return;
        const { error, wrong, proxies: queue } = readSelf(choices(), (value) => window.parseProxyLine(value));
        if (error) {
            refuse(error, wrong);
            return;
        }
        const run = { owner, queue, at: 0, details: null, wanted: '', error: '' };
        signing = run;
        say('');
        let added = 0;
        let stopped = false;
        let problem = '';
        while (run.at < queue.length) {
            if (!state) {
                problem = TEXT.selfSignedOut;
                break;
            }
            if (run.owner !== owner) {
                stopped = true;
                break;
            }
            let result;
            try {
                result = await signUpOnce(run);
            } catch (failure) {
                console.warn('A sign-up failed', failure?.message);
                result = { error: TEXT.selfUnexpected };
            }
            let next = run.wanted || (result?.cancelled ? 'stop' : 'next');
            problem = '';
            if (result?.error && run.wanted) problem = result.error;
            else if (result?.error) next = await askAfterFailure(run, result.error);
            else if (!result?.cancelled) {
                added += 1;
                const entry = made.find(({ details }) => details === run.details);
                if (entry) entry.added = true;
                window.refreshRuneliteCharacters?.();
            }
            run.wanted = '';
            run.choose = null;
            say(problem);
            if (next === 'stop') {
                stopped = true;
                break;
            }
            if (next === 'again') continue;
            run.at += 1;
            run.details = null;
        }
        signing = null;
        draw();
        if (!isOpen()) open();
        if (run.owner !== owner) say('');
        else if (problem) say(problem);
        else if (added) say(TEXT.selfAdded(added), true);
        else if (stopped) say(TEXT.selfStopped);
    };

    const signInNow = async () => {
        if (signing?.choose) {
            signing.choose('again');
            return;
        }
        const asked = await window.electron.accountCreation.signIn().catch(() => false);
        say(asked ? '' : TEXT.selfNotOpen);
    };

    const leaveSignUp = async (wanted) => {
        const run = signing;
        if (!run || run.wanted) return;
        if (run.choose) {
            run.choose(wanted);
            return;
        }
        run.wanted = wanted;
        drawSigning();
        if (run.phase === 'preparing' || (await window.electron.cancelAuthFlow().catch(() => false))) return;
        run.wanted = '';
        drawSigning();
    };

    const otherName = async () => {
        const details = signing?.details;
        if (!details) return;
        details.name = await window.electron.accountCreation.name().catch(() => details.name);
        drawSigning();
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
        say(signing?.owner === owner ? signing.error : '');
        draw();
        $('modal').classList.remove('auth-hidden');
        document.addEventListener('keydown', closeOnEscape);
        (signing ? $('signed') : state?.allowed ? $('count') : $('close')).focus();
        void refresh();
    };

    const setProxies = (next) => {
        proxies = next;
        if (state || signing || mine().length) draw();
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
    $('skip').addEventListener('click', () => leaveSignUp('next'));
    $('stop').addEventListener('click', () => leaveSignUp('stop'));
    $('other-name').addEventListener('click', otherName);
    ['email', 'code', 'name', 'password'].forEach((id) => $(`copy-${id}`).addEventListener('click', (event) => copy($(id).textContent, event.currentTarget)));
    $('form').addEventListener('change', drawForm);
    $('proxy').addEventListener('change', () => {
        drawForm();
        if ($('proxy').value === TYPED) $('typed').focus();
    });
    window.microbotAccountCreation = { refresh, setProxies };
})();
