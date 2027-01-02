(() => {
    'use strict';

    const TEXT = {
        playing: 'Playing as',
        lastUsed: 'Last used',
        account: 'Jagex account',
        pickOne: 'Pick an account',
        missing: 'Account no longer in the launcher',
        noType: 'No account type yet',
        ownIp: 'Your own IP',
        pick: ['Who are you playing?', 'Pick the account to play.'],
        first: ['Add your Jagex account', 'Microbot++ needs one to start RuneLite.'],
        add: 'Add an account',
        addHint: 'Log in, or make a new one',
        loginHint: 'Log in once to add all its characters',
        more: (name) => `More for ${name}`,
        waiting: 'Waiting for your login',
        waitingHint: 'Finish it in the Jagex window',
        cancel: 'Cancel',
        expired: 'Login expired',
        noPicture: (name) => `${name}. Its own picture appears here after you play it with Microbot++.`,
        relogin: 'Log in again',
        reloginTitle: (name) => `Log in to the Jagex account that has ${name}.`,
        removeOne: 'Remove',
        askOne: (name) => `Remove ${name}?`,
        askOneHint: 'You can add it again later',
        removeAll: (count) => `Remove all ${count} accounts`,
        askAll: (count) => `Remove all ${count} accounts from this launcher?`,
        safe: 'Only the logins and pictures saved on this PC are deleted. Your characters are safe.',
        keep: 'Keep',
        starts: (name) => `Starts as ${name}.`,
        toPlay: (count) => (count ? 'Pick an account to play.' : 'Add a Jagex account to play.')
    };

    const DEFAULT_HEAD = 'images/microbot-plus-plus/default-head.png';

    const typeText = (type) => [type?.modeName, type?.buildName].filter(Boolean).join(', ') || TEXT.noType;

    /** What the cards and the sidebar tile show for the accounts the launcher sent. `links` is the proxy view, or null when RuneLite can't use proxies. */
    const selectView = (data, { expired = [], links = null } = {}) => {
        const characters = Array.isArray(data?.characters) ? data.characters : [];
        const proxyOf = (id) => {
            const account = links?.accounts.find((entry) => entry.id === id);
            const proxy = account && links.proxies.find((entry) => entry.id === account.proxyId);
            return proxy ? { name: proxy.name, gem: proxy.gem } : null;
        };
        const missing = Boolean(data?.missing);
        const accounts = characters.map(({ accountId, displayName, type, head }) => ({
            id: accountId,
            name: displayName,
            type: typeText(type),
            head: head || DEFAULT_HEAD,
            proxy: proxyOf(accountId),
            selected: !missing && accountId === data.chosen,
            expired: expired.includes(accountId)
        }));
        const chosen = accounts.find((account) => account.selected);
        return {
            accounts,
            ready: Boolean(chosen),
            showIp: Boolean(links?.proxies.length),
            tile: {
                caption: !chosen && !missing ? TEXT.account : chosen && data.picked === false ? TEXT.lastUsed : TEXT.playing,
                name: missing ? TEXT.missing : chosen ? chosen.name : accounts.length ? TEXT.pickOne : TEXT.add,
                head: chosen ? chosen.head : ''
            },
            sentence: missing ? '' : chosen ? TEXT.starts(chosen.name) : TEXT.toPlay(accounts.length)
        };
    };

    if (typeof document === 'undefined') {
        module.exports = { TEXT, DEFAULT_HEAD, typeText, selectView };
        return;
    }

    const $ = (id) => document.getElementById(id);
    let state = { shown: false, data: null, actions: {} };
    let view = selectView(null);
    let opened = false; // asked for while the wall shows something else, such as the button that turns Microbot++ on
    let asking = null;
    let drawn = '';
    let placed = false; // the chosen card is scrolled into view once each time the screen opens

    const element = (name, className, text = '') => {
        const node = document.createElement(name);
        node.className = className;
        node.textContent = text;
        return node;
    };

    const crest = (head) => {
        const node = element('span', head ? 'crest' : 'crest empty');
        node.setAttribute('aria-hidden', 'true');
        const picture = element(head ? 'img' : 'i', '');
        if (head) {
            picture.alt = '';
            picture.draggable = false;
            picture.src = head;
        }
        node.append(picture);
        return node;
    };

    /** `key` finds the button again after a redraw, so the keyboard focus stays where it was. */
    const button = (key, className, text, press, disabled = state.disabled) => {
        const node = element('button', className, text);
        node.type = 'button';
        node.dataset.key = key;
        node.disabled = Boolean(disabled);
        node.addEventListener('click', press);
        return node;
    };

    const ask = (what) => {
        asking = what;
        draw();
        focusKey(what === null ? 'add' : 'keep');
    };

    const confirmButtons = (remove) => {
        const box = element('span', 'char-buttons');
        const go = async () => {
            asking = null;
            await remove();
            draw();
            focusKey('add');
        };
        box.append(button('keep', 'char-button', TEXT.keep, () => ask(null)), button('confirm', 'char-button danger-solid', TEXT.removeOne, go));
        return box;
    };

    const proxyLine = (account) => {
        const line = element('span', 'char-line', account.proxy ? account.proxy.name : TEXT.ownIp);
        if (account.proxy) {
            const gem = element('i', 'link-gem');
            gem.style.setProperty('--gem', account.proxy.gem);
            line.prepend(gem);
        }
        return line;
    };

    const card = (className, ...parts) => {
        const node = element('div', `char ${className}`);
        node.append(...parts);
        return node;
    };

    /** The actions on one card that are needed now and then. */
    const moreMenu = (account) => {
        const menu = element('div', 'popup-menu char-menu');
        menu.popover = 'auto';
        const item = (text, what) => {
            const node = button(`${what}-item`, 'danger', text, () => ask(what));
            menu.append(node);
        };
        item(TEXT.removeOne, account.id);
        if (view.accounts.length > 1) item(TEXT.removeAll(view.accounts.length), 'all');
        const open = button(`more-${account.id}`, 'char-more', '⋯', () => {});
        open.setAttribute('aria-label', TEXT.more(account.name));
        open.popoverTargetElement = menu;
        const anchor = `--more-${view.accounts.indexOf(account)}`;
        open.style.setProperty('anchor-name', anchor);
        menu.style.setProperty('position-anchor', anchor);
        return [open, menu];
    };

    const pictureTitle = ({ name, head }) => (head === DEFAULT_HEAD ? TEXT.noPicture(name) : name);

    const pickCard = (account) => {
        const press = () => state.actions.pick(account.id);
        const pick = button(`pick-${account.id}`, 'char-pick', '', press);
        pick.setAttribute('aria-pressed', String(account.selected));
        pick.title = pictureTitle(account);
        pick.append(crest(account.head), element('span', 'char-name', account.name), element('span', 'char-line', account.type));
        if (account.expired) pick.append(element('span', 'char-line warn', TEXT.expired));
        if (!account.expired && view.showIp) pick.append(proxyLine(account));
        const node = card(account.selected ? 'selected' : '', pick, ...moreMenu(account));
        if (!account.expired) return node;
        const waiting = state.adding === account.id;
        const login = waiting
            ? button(`login-${account.id}`, 'char-button', TEXT.cancel, () => state.actions.cancel(), false)
            : button(`login-${account.id}`, 'char-button', TEXT.relogin, () => state.actions.add(account.id));
        login.title = waiting ? TEXT.waitingHint : TEXT.reloginTitle(account.name);
        node.append(login);
        return node;
    };

    const addCard = () => {
        if (state.adding === true) {
            return card('new', element('i', 'char-plus waiting'), element('span', 'char-name', TEXT.waiting), element('span', 'char-line', TEXT.waitingHint), button('add', 'char-button', TEXT.cancel, () => state.actions.cancel(), false));
        }
        const making = makesAccounts();
        const add = button('add', 'char-pick', '', () => (makesAccounts() ? openAdd() : state.actions.add(null)));
        add.append(element('i', 'char-plus'), element('span', 'char-name', TEXT.add), element('span', 'char-line', making ? makingHint() || TEXT.addHint : TEXT.loginHint));
        if (state.addNote) add.append(element('span', 'char-line', state.addNote));
        return card('new', add);
    };

    const askCard = (account) =>
        card('asking', element('span', 'char-name', TEXT.askOne(account.name)), element('span', 'char-line', TEXT.askOneHint), confirmButtons(() => state.actions.remove(account.id)));

    const drawCards = () => {
        const [title, about] = view.accounts.length ? TEXT.pick : TEXT.first;
        $('character-select-title').textContent = title;
        $('character-select-about').textContent = about;
        $('character-select-cards').replaceChildren(...view.accounts.map((account) => (asking === account.id ? askCard(account) : pickCard(account))), addCard());
        const all = $('character-select-all');
        all.hidden = asking !== 'all';
        all.replaceChildren(...(asking === 'all' ? [confirmButtons(() => state.actions.removeAll())] : []));
    };

    const drawFoot = () => {
        const status = $('character-select-status');
        const { error, message } = state.status || {};
        const safe = [asking === 'all' ? TEXT.askAll(view.accounts.length) : '', TEXT.safe].filter(Boolean).join(' ');
        status.textContent = error || (asking !== null ? safe : message || (view.ready ? '' : view.sentence));
        status.classList.toggle('bad', Boolean(error));
        // Play in the sidebar opens RuneLite, except while it offers to turn Microbot++ on
        const open = $('character-select-start');
        open.hidden = asking !== null || state.welcome || !state.opener;
        open.textContent = state.opener?.text || '';
        open.disabled = Boolean(state.disabled || state.starting || (!view.ready && state.opener?.action !== 'find'));
        $('character-select-foot').hidden = !status.textContent && open.hidden;
    };

    const focusKey = (key) => {
        const node = [...$('character-select').querySelectorAll('[data-key]')].find((entry) => entry.dataset.key === key);
        node?.focus();
    };

    // Making a new account is offered to members who may, so the question is skipped for the others.
    const makesAccounts = () => !$('account-creation-open').hidden;
    const makingHint = () => $('account-creation-hint').textContent;

    const openAdd = () => {
        $('add-account').hidden = false;
        $('add-account-login').focus();
    };

    const closeAdd = () => {
        $('add-account').hidden = true;
    };

    const leaveAdd = () => {
        closeAdd();
        focusKey('add');
    };

    const isOpen = () => Boolean(state.shown && (opened || state.welcome));

    const withoutHeads = (name, value) => (name === 'head' ? Boolean(value) : value);

    const showHead = (node, head) => {
        const picture = node?.querySelector('.crest img');
        if (picture && picture.getAttribute('src') !== head) picture.src = head;
    };

    const drawHeads = () => {
        const picks = [...$('character-select-cards').querySelectorAll('.char-pick')];
        for (const account of view.accounts) {
            const pick = picks.find((node) => node.dataset.key === `pick-${account.id}`);
            if (!pick) continue;
            showHead(pick, account.head);
            pick.title = pictureTitle(account);
        }
    };

    const drawTile = () => {
        const tile = $('character-select-open');
        tile.hidden = !state.shown;
        const key = JSON.stringify(view.tile, withoutHeads);
        if (tile.dataset.shown !== key) {
            tile.dataset.shown = key;
            $('character-select-crest').replaceChildren(crest(view.tile.head));
            $('character-select-caption').textContent = view.tile.caption;
            $('character-select-name').textContent = view.tile.name;
        }
        showHead(tile, view.tile.head);
        tile.setAttribute('aria-expanded', String(isOpen()));
    };

    const draw = () => {
        const panel = $('character-select');
        if (!panel) return;
        panel.hidden = !isOpen();
        if (panel.hidden || state.adding) closeAdd();
        $('character-select-close').hidden = Boolean(state.welcome);
        drawTile();
        if (panel.hidden) {
            placed = false;
            return;
        }
        const cards = $('character-select-cards');
        const key = JSON.stringify([view, asking, state.adding, state.addNote, state.disabled, makesAccounts(), makingHint()], withoutHeads);
        if (key !== drawn) {
            const held = document.activeElement?.closest?.('#character-select [data-key]')?.dataset.key;
            const top = cards.scrollTop;
            drawCards();
            cards.scrollTop = top;
            drawn = key;
            if (held) focusKey(held);
        }
        drawHeads();
        drawFoot();
        if (!placed) cards.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
        placed = true;
    };

    const show = (next) => {
        state = next;
        view = selectView(next.data, { expired: next.expired, links: next.links });
        if (asking === 'all' ? view.accounts.length < 2 : !view.accounts.some(({ id }) => id === asking)) asking = null;
        draw();
    };

    // The other screens on the wall lie over this one. Each closes itself, or stays to ask about unsaved text.
    const covers = () => [...document.querySelectorAll('.molten-stage .memory-panel:not([hidden])')].filter((panel) => panel.id !== 'character-select');
    const CLOSE = { 'add-account': 'add-account-close', 'account-memory': 'account-memory-close', 'mouse-recorder': 'recorder-close', 'proxy-links': 'proxy-links-close' };

    const open = () => {
        window.showMicrobotStage?.();
        covers().forEach((panel) => $(CLOSE[panel.id])?.click());
        opened = true;
        asking = null;
        draw();
        const first = view.accounts.find(({ selected }) => selected) || view.accounts[0];
        if (!covers().length) focusKey(first ? `pick-${first.id}` : 'add');
    };

    const close = () => {
        opened = false;
        asking = null;
        draw();
        $('character-select-open').focus();
    };

    const init = () => {
        if (!$('character-select')) return;
        $('character-select-open').addEventListener('click', open);
        $('character-select-close').addEventListener('click', close);
        $('character-select-start').addEventListener('click', () => state.actions.open?.());
        $('character-select').addEventListener('keydown', (event) => {
            if (event.key !== 'Escape' || event.target.closest('.char:has(.char-menu:popover-open)')) return;
            if (asking !== null) ask(null);
            else if (!state.welcome) close();
        });
        $('add-account-close').addEventListener('click', leaveAdd);
        $('add-account').addEventListener('keydown', (event) => event.key === 'Escape' && leaveAdd());
        $('add-account-login').addEventListener('click', () => {
            closeAdd();
            state.actions.add(null);
        });
        $('account-creation-open').addEventListener('click', closeAdd);
    };

    window.microbotCharacterSelect = { show, open, refresh: draw, focusAdd: () => focusKey('add') };
    init();
})();
