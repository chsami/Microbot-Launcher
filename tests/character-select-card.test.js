const { TEXT, DEFAULT_HEAD, typeText, selectView } = require('../character-select-card.js');

const fs = require('fs');
const path = require('path');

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
