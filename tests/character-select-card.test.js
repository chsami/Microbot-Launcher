const { TEXT, crestOf, typeText, selectView } = require('../character-select-card.js');

const TYPE = (mode, modeName, build, buildName) => ({ mode, modeName, build, buildName });
const DATA = {
    characters: [
        { accountId: 'a', displayName: 'Iron', type: TYPE('ironman', 'Ironman', 'main', 'Main') },
        { accountId: 'b', displayName: 'Skiller', type: TYPE('regular', 'Regular', 'skiller', 'Skiller') },
        { accountId: 'c', displayName: 'New', type: null }
    ],
    chosen: 'a',
    picked: true,
    missing: null
};
const LINKS = {
    proxies: [{ id: 'p1', name: 'Frankfurt', gem: '#4d8df0' }],
    accounts: [{ id: 'a', proxyId: 'p1' }, { id: 'b', proxyId: '' }, { id: 'c', proxyId: '' }, { id: '', proxyId: 'p1' }]
};

test('the picture follows the game mode first, then the build', () => {
    expect(crestOf(TYPE('ultimate-ironman', 'Ultimate Ironman', 'skiller', 'Skiller'))).toBe('helm');
    expect(crestOf(TYPE('hardcore-worlds', 'Hardcore Worlds', '', ''))).toBe('skull');
    expect(crestOf(TYPE('regular', 'Regular', 'berserker-pure', 'Berserker pure'))).toBe('axe');
    expect(crestOf(TYPE('regular', 'Regular', 'main', 'Main'))).toBe('sword');
    expect(crestOf(TYPE('', '', '', 'My own build'))).toBe('sword');
    expect(crestOf(null)).toBe('person');
    expect(typeText(null)).toBe(TEXT.noType);
    expect(typeText(TYPE('', '', 'main', 'Main'))).toBe('Main');
});

test('the cards show the chosen account, its type and its proxy', () => {
    const view = selectView(DATA, { links: LINKS, expired: ['b'] });
    expect(view.accounts.map(({ id, selected, expired, crest }) => [id, selected, expired, crest])).toEqual([
        ['a', true, false, 'helm'],
        ['b', false, true, 'pickaxe'],
        ['c', false, false, 'person']
    ]);
    expect(view.accounts[0]).toMatchObject({ type: 'Ironman, Main', proxy: { name: 'Frankfurt', gem: '#4d8df0' } });
    expect(view.accounts[1].proxy).toBeNull();
    expect(view.none).toMatchObject({ selected: false, proxy: { name: 'Frankfurt' } });
    expect(view.showIp).toBe(true);
    expect(view.tile).toEqual({ caption: TEXT.playing, name: 'Iron', crest: 'helm' });
    expect(view.sentence).toBe('Starts as Iron.');
});

test('without proxies in RuneLite the cards say nothing about IPs', () => {
    expect(selectView(DATA)).toMatchObject({ showIp: false, none: { proxy: null } });
    expect(selectView(DATA, { links: { proxies: [], accounts: [] } }).showIp).toBe(false);
});

test('no choice is No account, and a login the launcher only found is the last used one', () => {
    const none = selectView({ ...DATA, chosen: null });
    expect(none.none.selected).toBe(true);
    expect(none.tile).toEqual({ caption: TEXT.playing, name: TEXT.noAccount, crest: 'door' });
    expect(none.sentence).toBe(TEXT.asksLogin);
    expect(selectView({ ...DATA, picked: false }).tile.caption).toBe(TEXT.lastUsed);
    expect(selectView(null).accounts).toEqual([]);
});

test('an account that left the launcher selects no card', () => {
    const view = selectView({ ...DATA, chosen: null, missing: 'gone' });
    expect(view.none.selected).toBe(false);
    expect(view.accounts.some(({ selected }) => selected)).toBe(false);
    expect(view.tile.name).toBe(TEXT.missing);
});
