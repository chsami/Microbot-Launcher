(() => {
    'use strict';

    const TEXT = {
        linked: (count, total) => `${count} of ${total} ${total === 1 ? 'account' : 'accounts'} linked`,
        noAccounts: 'Add a Jagex account to link it',
        ownIp: 'Your own IP',
        saved: 'Saved as you go. Used the next time RuneLite starts.',
        pickProxy: (name) => `Now click the proxy for ${name}.`,
        pickAccount: (name) => `Now click the account that should use ${name}.`,
        done: (account, proxy) => (proxy ? `${account} now uses ${proxy}.` : `${account} now uses your own IP.`),
        unlink: (account, proxy) => `Unlink ${account} from ${proxy}`,
        sentence: (account, proxy) => `Starts as ${account} ${proxy ? `through ${proxy}` : 'from your own IP'}.`
    };

    // A gem per proxy, so the same proxy is recognised in the list and on the board.
    const GEMS = ['#e2483d', '#4d8df0', '#43b56a', '#a866dd', '#e8c33a', '#3cc4c9', '#ee7fb0', '#c9c4ba'];

    const linksView = (data) => {
        const proxies = (Array.isArray(data?.proxies) ? data.proxies : []).map((proxy, index) => ({
            id: proxy.id,
            name: proxy.name || proxy.location || proxy.label,
            location: proxy.name ? proxy.location : '',
            gem: GEMS[index % GEMS.length]
        }));
        const known = (id) => (proxies.some((proxy) => proxy.id === id) ? id : '');
        const characters = Array.isArray(data?.characters) ? data.characters : [];
        const accounts = characters.map(({ accountId, displayName, proxyId }) => ({ id: accountId, name: displayName, proxyId: known(proxyId) }));
        const linked = accounts.filter((account) => account.proxyId).length;
        return {
            proxies,
            accounts,
            summary: accounts.length ? TEXT.linked(linked, accounts.length) : TEXT.noAccounts
        };
    };

    const proxyOf = (view, accountId) => {
        const account = view.accounts.find(({ id }) => id === accountId);
        return (account && view.proxies.find(({ id }) => id === account.proxyId)) || null;
    };

    /** The proxies the chosen account can use, as the sidebar offers them. */
    const choicesOf = (view, chosen) => {
        const account = view.accounts.find(({ id }) => id === chosen);
        if (!account) return { value: view.summary, gem: '', choices: [] };
        const used = proxyOf(view, account.id);
        const own = { id: '', name: TEXT.ownIp, gem: '' };
        return {
            value: used ? used.name : TEXT.ownIp,
            gem: used ? used.gem : '',
            choices: view.proxies.length ? [own, ...view.proxies].map(({ id, name, gem }) => ({ id, name, gem, selected: id === account.proxyId })) : []
        };
    };

    const startSentence = (data) => {
        const view = linksView(data);
        const account = view.accounts.find(({ id }) => id === data?.chosen);
        return account ? TEXT.sentence(account.name, proxyOf(view, account.id)?.name) : '';
    };

    // Ends of a wire stay on the board while their row is scrolled out of sight.
    const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));

    const curve = (x1, y1, x2, y2) => {
        const bend = (x2 - x1) * 0.45;
        return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
    };

    if (typeof document === 'undefined') {
        module.exports = { TEXT, GEMS, linksView, proxyOf, choicesOf, startSentence, clamp, curve };
        return;
    }

    const $ = (id) => document.getElementById(id);
    const DRAG_PX = 6;
    let view = linksView(null);
    let link = null;
    let disabled = false;
    let pick = null;
    let undo = null;
    let dragging = null;
    let dragEnded = false;
    let message = '';
    let drawn = '';
    let chosen = null;
    let drawnChoices = '';

    const element = (name, className, text = '') => {
        const node = document.createElement(name);
        node.className = className;
        node.textContent = text;
        return node;
    };

    const shape = (name, attributes) => {
        const node = document.createElementNS('http://www.w3.org/2000/svg', name);
        Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
        return node;
    };

    const isPicked = (side, id) => pick?.side === side && pick.id === id;
    const nodeOf = (side, id) => [...$(`proxy-links-${side}`).querySelectorAll('.link-node')].find((node) => node.dataset.id === id);

    const row = (side, { id, name, hint, gem, live }) => {
        const node = element('button', 'link-node');
        node.type = 'button';
        node.dataset.side = side;
        node.dataset.id = id;
        node.disabled = disabled;
        node.classList.toggle('live', live);
        node.classList.toggle('picked', isPicked(side, id));
        node.setAttribute('aria-pressed', String(isPicked(side, id)));
        if (gem) {
            const stone = element('i', 'link-gem');
            stone.style.setProperty('--gem', gem);
            node.append(stone);
        }
        const text = element('span', 'link-text');
        text.append(element('span', 'link-name', name));
        if (hint) text.append(element('span', 'link-hint', hint));
        node.append(text);
        node.title = name;
        return node;
    };

    // Where a row's end of the wire sits on the board.
    const port = (side, id) => {
        const node = nodeOf(side, id);
        const column = $(`proxy-links-${side}`);
        if (!node) return null;
        const y = node.offsetTop + node.offsetHeight / 2 - column.scrollTop;
        const x = side === 'accounts' ? node.offsetLeft + node.offsetWidth : node.offsetLeft;
        return { x, y: clamp(y, column.offsetTop, column.offsetTop + column.clientHeight) };
    };

    const drawWires = () => {
        const svg = $('proxy-links-wires');
        const wires = [];
        for (const account of view.accounts) {
            const proxy = proxyOf(view, account.id);
            const from = port('accounts', account.id);
            const to = proxy && port('proxies', proxy.id);
            if (!from || !to) continue;
            const d = curve(from.x, from.y, to.x, to.y);
            const wire = shape('g', {});
            const hit = shape('path', { d, class: 'link-hit', tabindex: '0', role: 'button', 'aria-label': TEXT.unlink(account.name, proxy.name) });
            hit.dataset.account = account.id;
            const cut = shape('g', { class: 'link-cut', transform: `translate(${(from.x + to.x) / 2} ${(from.y + to.y) / 2})` });
            cut.append(shape('circle', { r: 13 }), shape('path', { d: 'M-4.500-4.500 4.500 4.500M4.500-4.500-4.500 4.500' }));
            wire.append(...['glow', 'edge', 'lava', 'flow'].map((layer) => shape('path', { d, class: `link-wire link-${layer}` })), hit, cut);
            wires.push(wire);
        }
        svg.replaceChildren(...wires, shape('path', { id: 'proxy-links-loose', class: 'link-loose' }));
    };

    const draw = () => {
        if ($('proxy-links').hidden || dragging) return;
        const key = JSON.stringify([view, pick, disabled]);
        if (key !== drawn) {
            const focused = document.activeElement?.closest?.('.link-node')?.dataset;
            const held = focused && { side: focused.side, id: focused.id };
            const used = new Set(view.accounts.map(({ proxyId }) => proxyId));
            $('proxy-links-accounts').replaceChildren(
                ...view.accounts.map((account) => row('accounts', { ...account, hint: account.proxyId ? '' : TEXT.ownIp, live: Boolean(account.proxyId) }))
            );
            $('proxy-links-proxies').replaceChildren(...view.proxies.map((proxy) => row('proxies', { ...proxy, hint: proxy.location, live: used.has(proxy.id) })));
            $('proxy-links-board').classList.toggle('dense', Math.max(view.accounts.length, view.proxies.length) > 6);
            drawn = key;
            if (held) nodeOf(held.side, held.id)?.focus();
        }
        drawWires();
        $('proxy-links-none').hidden = view.proxies.length > 0;
        $('proxy-links-undo').disabled = disabled || !undo;
        const name = pick && (pick.side === 'accounts' ? view.accounts : view.proxies).find(({ id }) => id === pick.id)?.name;
        $('proxy-links-message').textContent = name ? (pick.side === 'accounts' ? TEXT.pickProxy(name) : TEXT.pickAccount(name)) : message || (view.accounts.length ? TEXT.saved : TEXT.noAccounts);
    };

    const save = async (accountId, proxyId, { undoing = false } = {}) => {
        const account = view.accounts.find(({ id }) => id === accountId);
        pick = null;
        if (!link || disabled || !account || account.proxyId === proxyId) return draw();
        const before = account.proxyId;
        const error = await link(accountId, proxyId);
        if (!error) undo = undoing ? null : { accountId, proxyId: before };
        message = error || TEXT.done(account.name, view.proxies.find(({ id }) => id === proxyId)?.name);
        draw();
    };

    const connect = (one, other) => (one.side === 'accounts' ? save(one.id, other.id) : save(other.id, one.id));

    const press = (node) => {
        const { side, id } = node.dataset;
        if (pick && pick.side !== side) return connect(pick, { side, id });
        pick = isPicked(side, id) ? null : { side, id };
        draw();
    };

    const startDrag = (event) => {
        const node = event.target.closest('.link-node');
        dragEnded = false;
        if (!node || node.disabled || event.button !== 0) return;
        const { side, id } = node.dataset;
        const board = $('proxy-links-board');
        let over = null;
        const move = ({ clientX, clientY }) => {
            if (!dragging && Math.hypot(clientX - event.clientX, clientY - event.clientY) < DRAG_PX) return;
            dragging = node;
            board.classList.add('dragging');
            const bounds = board.getBoundingClientRect();
            const from = port(side, id);
            if (from) $('proxy-links-loose').setAttribute('d', curve(from.x, from.y, clientX - bounds.left, clientY - bounds.top));
            const under = document.elementFromPoint(clientX, clientY)?.closest('.link-node');
            over?.classList.remove('picked');
            over = under && under.dataset.side !== side ? under : null;
            over?.classList.add('picked');
        };
        const stop = (last) => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', stop);
            window.removeEventListener('pointercancel', stop);
            if (!dragging) return;
            dragging = null;
            drawn = '';
            dragEnded = true;
            board.classList.remove('dragging');
            if (over && last.type === 'pointerup') connect({ side, id }, { side: over.dataset.side, id: over.dataset.id });
            else draw();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
    };

    const open = () => {
        window.showMicrobotStage?.();
        pick = null;
        undo = null;
        message = '';
        drawn = '';
        $('proxy-links').hidden = false;
        draw();
        $('proxy-links-close').focus();
    };

    const close = () => {
        $('proxy-links').hidden = true;
        $('proxy-links-open').focus();
    };

    const chooseProxy = async (proxyId) => {
        const error = link && !disabled ? await link(chosen, proxyId) : '';
        $('account-proxy-error').textContent = error || '';
    };

    const named = (node, { name, gem }) => {
        const label = element('span', 'proxy-choice-name', name);
        node.title = name;
        if (!gem) return node.replaceChildren(label);
        const stone = element('i', 'link-gem');
        stone.style.setProperty('--gem', gem);
        node.replaceChildren(stone, label);
    };

    /** The proxy of the chosen account, on its card in the sidebar. */
    const drawChoices = () => {
        const { value, gem, choices } = choicesOf(view, chosen);
        const key = JSON.stringify([chosen, value, gem, choices, disabled]);
        if (key === drawnChoices) return;
        if (JSON.parse(drawnChoices || '[]')[0] !== chosen) $('account-proxy-error').textContent = '';
        drawnChoices = key;
        named($('account-proxy-value'), { name: value, gem });
        const box = $('account-proxy-choices');
        const held = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
        box.hidden = !choices.length;
        box.replaceChildren(
            ...choices.map((choice) => {
                const node = element('button', 'proxy-choice');
                node.type = 'button';
                node.dataset.id = choice.id;
                node.disabled = disabled;
                node.setAttribute('aria-pressed', String(choice.selected));
                named(node, choice);
                node.addEventListener('click', () => !choice.selected && chooseProxy(choice.id));
                return node;
            })
        );
        if (held !== null) [...box.children].find((node) => node.dataset.id === held)?.focus();
    };

    const show = (next) => {
        view = linksView(next.data);
        link = next.link;
        disabled = Boolean(next.disabled);
        chosen = next.data?.chosen || null;
        $('account-proxy').hidden = !next.shown;
        drawChoices();
        if (!next.shown) $('proxy-links').hidden = true;
        draw();
    };

    const init = () => {
        const board = $('proxy-links-board');
        if (!board) return;
        $('proxy-links-open').addEventListener('click', open);
        $('proxy-links-close').addEventListener('click', close);
        $('proxy-links-undo').addEventListener('click', () => undo && save(undo.accountId, undo.proxyId, { undoing: true }));
        $('proxy-links-add').addEventListener('click', () => $('manage-proxies')?.click());
        board.addEventListener('pointerdown', startDrag);
        board.addEventListener('click', (event) => {
            if (dragEnded) {
                dragEnded = false;
                return;
            }
            const node = event.target.closest('.link-node');
            const wire = event.target.closest('.link-hit');
            if (node) press(node);
            else if (wire) save(wire.dataset.account, '');
        });
        $('proxy-links').addEventListener('keydown', (event) => {
            const wire = event.target.closest?.('.link-hit');
            if (wire && ['Enter', ' ', 'Delete'].includes(event.key)) {
                event.preventDefault();
                save(wire.dataset.account, '');
            } else if (event.key === 'Escape') {
                if (!pick) return close();
                pick = null;
                draw();
            }
        });
        for (const side of ['accounts', 'proxies']) $(`proxy-links-${side}`).addEventListener('scroll', () => !dragging && drawWires());
        new ResizeObserver(draw).observe(board);
    };

    window.microbotProxyLinks = { show, linksView, proxyOf, startSentence };
    init();
})();
