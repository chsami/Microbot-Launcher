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
        pick: ['Who are you playing?', 'Pick an account, then open RuneLite.'],
        first: ['Add your Jagex account', 'Microbot++ needs one to start RuneLite.'],
        remove: ['Remove accounts', 'Choose which accounts this launcher should forget.'],
        startRemove: 'Remove accounts…',
        done: 'Done',
        add: 'Add a Jagex account',
        addHint: 'Log in once to add all its characters',
        waiting: 'Waiting for your login',
        waitingHint: 'Finish it in the Jagex window',
        cancel: 'Cancel',
        expired: 'Login expired',
        relogin: 'Log in again',
        reloginTitle: (name) => `Log in to the Jagex account that has ${name}.`,
        removeOne: 'Remove',
        removeOneLabel: (name) => `Remove ${name}`,
        askOne: (name) => `Remove ${name}?`,
        askOneHint: 'You can add it again later',
        removeAll: (count) => (count === 1 ? 'Remove the only account' : `Remove all ${count} accounts`),
        askAll: (count) => (count === 1 ? 'Remove the only account from this launcher?' : `Remove all ${count} accounts from this launcher?`),
        safe: 'Only the logins saved on this PC are deleted. Your characters are safe.',
        keep: 'Keep',
        starts: (name) => `Starts as ${name}.`,
        toPlay: (count) => (count ? 'Pick an account to play.' : 'Add a Jagex account to play.')
    };

    const BUILD_CRESTS = {
        skiller: 'pickaxe',
        'prayer-skiller': 'pickaxe',
        'berserker-pure': 'axe',
        'obsidian-mauler': 'axe',
        'defence-pure': 'shield',
        'f2p-tank': 'shield',
        'range-tank': 'shield'
    };
    const MODE_CRESTS = { regular: '', 'hardcore-worlds': 'skull' };

    /** The picture of an account: an Ironman's helm first, else what the build is known for. */
    const crestOf = (type) => {
        if (!type?.modeName && !type?.buildName) return 'person';
        const mode = type.mode ? (MODE_CRESTS[type.mode] ?? 'helm') : '';
        return mode || BUILD_CRESTS[type.build] || 'sword';
    };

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
        const accounts = characters.map(({ accountId, displayName, type }) => ({
            id: accountId,
            name: displayName,
            type: typeText(type),
            crest: crestOf(type),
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
                crest: chosen ? chosen.crest : 'person'
            },
            sentence: missing ? '' : chosen ? TEXT.starts(chosen.name) : TEXT.toPlay(accounts.length)
        };
    };

    if (typeof document === 'undefined') {
        module.exports = { TEXT, crestOf, typeText, selectView };
        return;
    }

    const $ = (id) => document.getElementById(id);
    let state = { shown: false, data: null, actions: {} };
    let view = selectView(null);
    let opened = null; // what the member chose; until then the screen opens with the tab when RuneLite is ready to start
    let removing = false;
    let asking = null;
    let drawn = '';
    let placed = false; // the chosen card is scrolled into view once each time the screen opens

    const element = (name, className, text = '') => {
        const node = document.createElement(name);
        node.className = className;
        node.textContent = text;
        return node;
    };

    const crest = (icon) => {
        const node = element('span', 'crest');
        node.dataset.crest = icon;
        node.setAttribute('aria-hidden', 'true');
        node.append(element('i', ''));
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
        focusKey(what === null ? 'done' : 'keep');
    };

    const confirmButtons = (remove) => {
        const box = element('span', 'char-buttons');
        const go = async () => {
            asking = null;
            await remove();
            if (!view.accounts.length) removing = false;
            draw();
            focusKey(removing ? 'done' : 'add');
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

    const pickCard = (account) => {
        const press = () => state.actions.pick(account.id);
        const pick = button(`pick-${account.id}`, 'char-pick', '', press);
        pick.setAttribute('aria-pressed', String(account.selected));
        pick.title = account.name;
        pick.append(crest(account.crest), element('span', 'char-name', account.name), element('span', account.expired ? 'char-line warn' : 'char-line', account.expired ? TEXT.expired : account.type));
        if (!account.expired && view.showIp) pick.append(proxyLine(account));
        const node = card(account.selected ? 'selected' : '', pick);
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
        const add = button('add', 'char-pick', '', () => state.actions.add(null));
        add.append(element('i', 'char-plus'), element('span', 'char-name', TEXT.add), element('span', 'char-line', TEXT.addHint));
        if (state.addNote) add.append(element('span', 'char-line', state.addNote));
        return card('new', add);
    };

    const removeCard = (account) => {
        if (asking === account.id) {
            return card('asking', element('span', 'char-name', TEXT.askOne(account.name)), element('span', 'char-line', TEXT.askOneHint), confirmButtons(() => state.actions.remove(account.id)));
        }
        const remove = button(`remove-${account.id}`, 'char-button danger', TEXT.removeOne, () => ask(account.id));
        remove.setAttribute('aria-label', TEXT.removeOneLabel(account.name));
        return card('', crest(account.crest), element('span', 'char-name', account.name), remove);
    };

    const drawCards = () => {
        const [title, about] = removing ? TEXT.remove : view.accounts.length ? TEXT.pick : TEXT.first;
        $('character-select-title').textContent = title;
        $('character-select-about').textContent = about;
        const edit = $('character-select-edit');
        edit.dataset.key = 'done';
        edit.hidden = !view.accounts.length;
        $('character-select-import').hidden = removing;
        edit.textContent = removing ? TEXT.done : TEXT.startRemove;
        edit.classList.toggle('solid', removing);
        edit.disabled = Boolean(state.disabled);
        $('character-select-cards').replaceChildren(...(removing ? view.accounts.map(removeCard) : [...view.accounts.map(pickCard), addCard()]));
        const all = $('character-select-all');
        all.hidden = !removing;
        const count = view.accounts.length;
        all.replaceChildren(...(asking === 'all' ? [confirmButtons(() => state.actions.removeAll())] : [button('all', 'char-button danger', TEXT.removeAll(count), () => ask('all'))]));
    };

    const drawFoot = () => {
        const status = $('character-select-status');
        const { error, message } = state.status || {};
        const count = view.accounts.length;
        status.textContent = error || (removing ? [asking === 'all' ? TEXT.askAll(count) : '', TEXT.safe].filter(Boolean).join(' ') : message || state.sentence || view.sentence);
        status.classList.toggle('bad', Boolean(error));
        const open = $('character-select-start');
        open.hidden = removing || !state.opener;
        open.textContent = state.opener?.text || '';
        open.disabled = Boolean(state.disabled || state.starting || (!view.ready && state.opener?.action !== 'find'));
    };

    const focusKey = (key) => {
        const node = [...$('character-select').querySelectorAll('[data-key]')].find((entry) => entry.dataset.key === key);
        node?.focus();
    };

    const isOpen = () => state.shown && (opened ?? state.welcome);

    const drawTile = () => {
        const tile = $('character-select-open');
        tile.hidden = !state.shown;
        const key = JSON.stringify(view.tile);
        if (tile.dataset.shown !== key) {
            tile.dataset.shown = key;
            $('character-select-crest').replaceChildren(crest(view.tile.crest));
            $('character-select-caption').textContent = view.tile.caption;
            $('character-select-name').textContent = view.tile.name;
        }
        tile.setAttribute('aria-expanded', String(isOpen()));
    };

    const draw = () => {
        const panel = $('character-select');
        if (!panel) return;
        panel.hidden = !isOpen();
        drawTile();
        if (panel.hidden) {
            placed = false;
            return;
        }
        const cards = $('character-select-cards');
        const key = JSON.stringify([view, removing, asking, state.adding, state.addNote, state.disabled]);
        if (key !== drawn) {
            const held = document.activeElement?.closest?.('#character-select [data-key]')?.dataset.key;
            const top = cards.scrollTop;
            drawCards();
            cards.scrollTop = top;
            drawn = key;
            if (held) focusKey(held);
        }
        drawFoot();
        if (!placed) cards.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
        placed = true;
    };

    const show = (next) => {
        state = next;
        view = selectView(next.data, { expired: next.expired, links: next.links });
        if (!view.accounts.length) removing = false;
        if (asking !== null && asking !== 'all' && !view.accounts.some(({ id }) => id === asking)) asking = null;
        if (!removing) asking = null;
        draw();
    };

    const setRemoving = (on) => {
        removing = on;
        asking = null;
        draw();
    };

    // The other screens on the wall lie over this one. Each closes itself, or stays to ask about unsaved text.
    const covers = () => [...document.querySelectorAll('.molten-stage .memory-panel:not([hidden])')].filter((panel) => panel.id !== 'character-select');
    const CLOSE = { 'account-memory': 'account-memory-close', 'mouse-recorder': 'recorder-close', 'proxy-links': 'proxy-links-close' };

    const open = () => {
        window.showMicrobotStage?.();
        covers().forEach((panel) => $(CLOSE[panel.id])?.click());
        opened = true;
        removing = false;
        asking = null;
        draw();
        const first = view.accounts.find(({ selected }) => selected) || view.accounts[0];
        if (!covers().length) focusKey(first ? `pick-${first.id}` : 'add');
    };

    const close = () => {
        opened = false;
        removing = false;
        asking = null;
        draw();
        $('character-select-open').focus();
    };

    const init = () => {
        if (!$('character-select')) return;
        $('character-select-open').addEventListener('click', () => {
            const visible = isOpen() && !covers().length && !$('runelite-stage').hidden;
            if (visible) close();
            else open();
        });
        $('character-select-edit').addEventListener('click', () => setRemoving(!removing));
        $('character-select-start').addEventListener('click', () => state.actions.open?.());
        $('character-select').addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            if (asking !== null) ask(null);
            else if (removing) setRemoving(false);
            else close();
        });
    };

    window.microbotCharacterSelect = { show, open };
    init();
})();
