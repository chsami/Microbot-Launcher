const { TEXT, GEMS, linksView, proxyOf, choicesOf, startSentence, clamp, curve } = require('../proxy-links-card.js');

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
    chosen: 'a'
};

test('accounts and proxies carry what the board shows', () => {
    const view = linksView(DATA);
    expect(view.summary).toBe('2 of 3 accounts linked');
    expect(view.accounts.map(({ id, proxyId }) => [id, proxyId])).toEqual([['a', 'p1'], ['b', 'p1'], ['c', '']]);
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

test('the sidebar offers the proxies of the chosen account, and its own IP', () => {
    const view = linksView(DATA);
    const { value, gem, choices } = choicesOf(view, 'a');
    expect([value, gem]).toEqual(['Frankfurt', GEMS[0]]);
    expect(choices.map(({ id, name, selected }) => [id, name, selected])).toEqual([['', TEXT.ownIp, false], ['p1', 'Frankfurt', true], ['p2', '192.0.2.1:1080', false]]);
    expect(choicesOf(view, 'c')).toMatchObject({ value: TEXT.ownIp, gem: '', choices: [{ selected: true }, { selected: false }, { selected: false }] });
});

test('without a chosen account or a saved proxy there is nothing to choose', () => {
    expect(choicesOf(linksView(DATA), null)).toEqual({ value: '2 of 3 accounts linked', gem: '', choices: [] });
    expect(choicesOf(linksView({ ...DATA, proxies: [] }), 'a')).toEqual({ value: TEXT.ownIp, gem: '', choices: [] });
});

test('the stage says which account starts and through what', () => {
    expect(startSentence(DATA)).toBe('Starts as Ironman through Frankfurt.');
    expect(startSentence({ ...DATA, chosen: 'c' })).toBe('Starts as Pure from your own IP.');
    expect(startSentence({ ...DATA, chosen: null })).toBe('');
    expect(startSentence({ ...DATA, chosen: null, missing: 'gone' })).toBe('');
});

test('wires end on the board, also for rows scrolled out of sight', () => {
    expect([clamp(-40, 0, 300), clamp(120, 0, 300), clamp(900, 0, 300)]).toEqual([0, 120, 300]);
    expect(curve(0, 10, 100, 50)).toBe('M0 10C45 10 55 50 100 50');
});
