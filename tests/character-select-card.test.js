const { TEXT, DEFAULT_HEAD, typeText, selectView } = require('../character-select-card.js');

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HEAD = 'data:image/png;base64,aaaa';
const TYPE = (mode, modeName, build, buildName) => ({ mode, modeName, build, buildName });
const DATA = {
    characters: [
        { accountId: 'a', displayName: 'Iron', type: TYPE('ironman', 'Ironman', 'main', 'Main'), head: HEAD },
        { accountId: 'b', displayName: 'Skiller', type: TYPE('regular', 'Regular', 'skiller', 'Skiller') },
        { accountId: 'c', displayName: 'New', type: null }
    ],
    chosen: 'a',
    picked: true,
    missing: null
};
const LINKS = {
    proxies: [{ id: 'p1', name: 'Frankfurt', gem: '#4d8df0' }],
    accounts: [{ id: 'a', proxyId: 'p1' }, { id: 'b', proxyId: '' }, { id: 'c', proxyId: '' }]
};

test('the type is the game mode and the build', () => {
    expect(typeText(null)).toBe(TEXT.noType);
    expect(typeText(TYPE('', '', 'main', 'Main'))).toBe('Main');
});

test('a character never seen in the game shows the default one', () => {
    expect(selectView(DATA).accounts.map(({ head }) => head)).toEqual([HEAD, DEFAULT_HEAD, DEFAULT_HEAD]);
    expect(selectView({ ...DATA, chosen: 'b' }).tile.head).toBe(DEFAULT_HEAD);
    expect(fs.existsSync(path.join(__dirname, '..', DEFAULT_HEAD))).toBe(true);
});

test('the cards show the chosen account, its type and its proxy', () => {
    const view = selectView(DATA, { links: LINKS, expired: ['b'] });
    expect(view.accounts.map(({ id, selected, expired }) => [id, selected, expired])).toEqual([
        ['a', true, false],
        ['b', false, true],
        ['c', false, false]
    ]);
    expect(view.accounts[0]).toMatchObject({ type: 'Ironman, Main', proxy: { name: 'Frankfurt', gem: '#4d8df0' } });
    expect(view.accounts[1].proxy).toBeNull();
    expect(view.ready).toBe(true);
    expect(view.showIp).toBe(true);
    expect(view.tile).toEqual({ caption: TEXT.playing, name: 'Iron', head: HEAD });
    expect(view.sentence).toBe('Starts as Iron.');
});

test('without proxies in RuneLite the cards say nothing about IPs', () => {
    expect(selectView(DATA)).toMatchObject({ showIp: false });
    expect(selectView(DATA, { links: { proxies: [], accounts: [] } }).showIp).toBe(false);
});

test('without a choice RuneLite waits for an account to be picked or added', () => {
    const none = selectView({ ...DATA, chosen: null });
    expect(none).toMatchObject({ ready: false, sentence: 'Pick an account to play.', tile: { caption: TEXT.account, name: TEXT.pickOne, head: '' } });
    expect(selectView(null)).toMatchObject({ accounts: [], ready: false, sentence: 'Add a Jagex account to play.', tile: { name: TEXT.add } });
});

test('a login the launcher only found is the last used one', () => {
    expect(selectView({ ...DATA, picked: false }).tile.caption).toBe(TEXT.lastUsed);
});

test('an account that left the launcher selects no card', () => {
    const view = selectView({ ...DATA, chosen: null, missing: 'gone' });
    expect(view.ready).toBe(false);
    expect(view.accounts.some(({ selected }) => selected)).toBe(false);
    expect(view.tile.name).toBe(TEXT.missing);
});

describe('the cards on the screen', () => {
    class Node {
        constructor(tag) {
            Object.assign(this, { tag, className: '', textContent: '', dataset: {}, children: [], attributes: {}, style: { setProperty: () => {} } });
            this.classList = { toggle: () => {} };
        }
        append(...nodes) {
            this.children.push(...nodes);
        }
        prepend(...nodes) {
            this.children.unshift(...nodes);
        }
        replaceChildren(...nodes) {
            this.children = nodes;
        }
        setAttribute(name, value) {
            this.attributes[name] = value;
        }
        getAttribute(name) {
            return name === 'src' ? this.src : this.attributes[name];
        }
        addEventListener() {}
        focus() {}
        scrollIntoView() {}
        all() {
            return this.children.flatMap((node) => [node, ...node.all()]);
        }
        querySelectorAll(selector) {
            const last = selector.split(' ').pop();
            return this.all().filter((node) => (last === '[data-key]' ? node.dataset.key : last[0] === '.' ? node.className.split(' ').includes(last.slice(1)) : node.tag === last));
        }
        querySelector(selector) {
            return this.querySelectorAll(selector)[0] || null;
        }
    }

    const open = () => {
        const elements = {};
        const document = {
            getElementById: (id) => (elements[id] ||= new Node('div')),
            createElement: (tag) => new Node(tag),
            querySelectorAll: () => [],
            activeElement: null
        };
        const tile = document.getElementById('character-select-open');
        tile.append(document.getElementById('character-select-crest'));
        const window = {};
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'character-select-card.js'), 'utf8'), { document, window });
        const show = (data, more) => window.microbotCharacterSelect.show({ shown: true, welcome: true, data, actions: {}, ...more });
        const picks = () => elements['character-select-cards'].querySelectorAll('.char-pick').filter((node) => node.dataset.key !== 'add');
        return { show, picks, tile };
    };
    const withHead = (id, head) => ({ ...DATA, characters: DATA.characters.map((character) => (character.accountId === id ? { ...character, head } : character)) });
    const sources = (nodes) => nodes.map((node) => node.querySelector('.crest img').src);

    test('a new picture changes in place, so a click that is under way still counts', () => {
        const { show, picks, tile } = open();
        show(DATA);
        const before = picks();
        const crest = tile.querySelector('.crest');
        expect(before.map((node) => node.title)).toEqual(['Iron', TEXT.noPicture('Skiller'), TEXT.noPicture('New')]);

        show(withHead('b', 'data:image/png;base64,bbbb'));
        expect(picks().every((node, i) => node === before[i])).toBe(true);
        expect(sources(picks())).toEqual([HEAD, 'data:image/png;base64,bbbb', DEFAULT_HEAD]);
        expect(picks()[1].title).toBe('Skiller');

        show(withHead('a', 'data:image/png;base64,cccc'));
        expect(tile.querySelector('.crest')).toBe(crest);
        expect(sources([tile])).toEqual(['data:image/png;base64,cccc']);
    });

    test('an expired login keeps the account type in view', () => {
        const { show, picks } = open();
        show(DATA, { expired: ['b'] });
        expect(picks()[1].querySelectorAll('.char-line').map((node) => node.textContent)).toEqual(['Regular, Skiller', TEXT.expired]);
    });
});
