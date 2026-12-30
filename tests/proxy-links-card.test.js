const { TEXT, GEMS, linksView, proxyOf, startSentence, clamp, curve } = require('../proxy-links-card.js');

const DATA = {
    characters: [
        { accountId: 'a', displayName: 'Ironman', proxyId: 'p1' },
        { accountId: 'b', displayName: 'Skiller', proxyId: 'p1' },
        { accountId: 'c', displayName: 'Pure', proxyId: '' }
    ],
    proxies: [
        { id: 'p1', label: 'Frankfurt (198.51.100.7:1080)', name: 'Frankfurt', location: '198.51.100.7:1080' },
        { id: 'p2', label: '192.0.2.1:1080', name: '', location: '192.0.2.1:1080' }
    ],
    chosen: 'a',
    noCharacterProxyId: 'p2'
};

test('accounts and proxies carry what the board shows, and None is linkable too', () => {
    const view = linksView(DATA);
    expect(view.summary).toBe('2 of 3 accounts linked');
    expect(view.accounts.map(({ id, proxyId }) => [id, proxyId])).toEqual([['a', 'p1'], ['b', 'p1'], ['c', ''], ['', 'p2']]);
    expect(view.proxies).toEqual([
        { id: 'p1', name: 'Frankfurt', location: '198.51.100.7:1080', gem: GEMS[0] },
        { id: 'p2', name: '192.0.2.1:1080', location: '', gem: GEMS[1] }
    ]);
    expect(proxyOf(view, 'b').name).toBe('Frankfurt');
    expect(proxyOf(view, 'c')).toBeNull();
});

test('a link to a proxy that is not listed shows as no link', () => {
    expect(linksView({ ...DATA, proxies: [] }).accounts.every(({ proxyId }) => proxyId === '')).toBe(true);
    expect(linksView(null).summary).toBe(TEXT.noAccounts);
});

test('the stage says which account starts and through what', () => {
    expect(startSentence(DATA)).toBe('Starts as Ironman through Frankfurt.');
    expect(startSentence({ ...DATA, chosen: 'c' })).toBe('Starts as Pure from your own IP.');
    expect(startSentence({ ...DATA, chosen: null })).toBe('RuneLite starts through 192.0.2.1:1080.');
    expect(startSentence({ ...DATA, chosen: null, noCharacterProxyId: '' })).toBe('');
    expect(startSentence({ ...DATA, chosen: null, missing: 'gone' })).toBe('');
});

test('wires end on the board, also for rows scrolled out of sight', () => {
    expect([clamp(-40, 0, 300), clamp(120, 0, 300), clamp(900, 0, 300)]).toEqual([0, 120, 300]);
    expect(curve(0, 10, 100, 50)).toBe('M0 10C45 10 55 50 100 50');
});
