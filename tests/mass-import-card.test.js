const { TEXT, MAX_ROWS, newRow, parseLines, readDraft, outcome, summary } = require('../mass-import-card.js');

const PROXIES = [{ id: 'p1', name: 'Amsterdam', location: '203.0.113.7:1080' }, { id: 'p2', name: 'Frankfurt', location: '203.0.113.8:1080' }];
const DEFAULTS = { profile: 'default', ram: '1g' };
const OPTIONS = { proxies: PROXIES, ram: ['1g', '2g'], modes: [{ id: 'ironman' }], builds: [{ id: 'main' }], defaults: DEFAULTS };

test('pasted lines become rows, with the proxy found by name or address', () => {
    const { rows } = parseLines('Fishing, amsterdam\r\n\nMining\tFrankfurt\nHerbs;203.0.113.7:1080\nPlain', PROXIES);
    expect(rows).toEqual([{ note: 'Fishing', proxy: 'p1' }, { note: 'Mining', proxy: 'p2' }, { note: 'Herbs', proxy: 'p1' }, { note: 'Plain', proxy: '' }]);
});

test('an unknown proxy name has to be picked and does not become the own IP', () => {
    expect(parseLines('Fishing, Paris', PROXIES).rows[0].proxy).toBeNull();
    expect(summary([newRow(DEFAULTS, { proxy: null })])).toMatchObject({ missing: 1, left: 1 });
});

test('a list of emails with passwords is refused, an email as a note is fine', () => {
    expect(parseLines('Fishing\nme@example.com:hunter2', PROXIES)).toEqual({ error: TEXT.passwords, rows: [] });
    expect(parseLines('me@example.com, Amsterdam', PROXIES).rows).toEqual([{ note: 'me@example.com', proxy: 'p1' }]);
});

test('a saved list is checked against what is there now', () => {
    const [kept, changed] = readDraft([{ note: 'A', proxy: 'p1', profile: 'Bossing', ram: '2g', mode: 'ironman', build: 'main' }, { note: 5, proxy: 'gone', profile: 'gone', ram: '9g', mode: 'gone', build: 'gone' }], OPTIONS, ['default', 'Bossing']);
    expect(kept).toMatchObject({ note: 'A', proxy: 'p1', profile: 'Bossing', ram: '2g', mode: 'ironman', build: 'main', status: 'todo' });
    expect(changed).toMatchObject({ note: '', proxy: null, profile: 'default', ram: '1g', mode: '', build: '' });
    expect(readDraft('nonsense', OPTIONS, [])).toEqual([]);
    expect(readDraft(Array(MAX_ROWS + 5).fill({}), OPTIONS, [])).toHaveLength(MAX_ROWS);
});

test('a row ends as added, renewed, skipped, stopped or failed', () => {
    expect(outcome({ ok: true, added: ['One', 'Two'] })).toEqual({ status: 'done', text: '2 characters added', names: ['One', 'Two'] });
    expect(outcome({ ok: true, added: [], renewed: ['One'] })).toMatchObject({ status: 'done', text: TEXT.renewed });
    expect(outcome({ ok: true, added: [], renewed: [] }).text).toBe(TEXT.none);
    expect(outcome({ cancelled: true }, { skipping: true }).status).toBe('skipped');
    expect(outcome({ cancelled: true }).status).toBe('todo');
    expect(outcome({ error: 'proxy down' })).toEqual({ status: 'failed', text: 'proxy down' });
    // the login finished before the skip reached it
    expect(outcome({ ok: true, added: ['One'] }, { skipping: true }).status).toBe('done');
});

test('the list is finished when every row is logged in', () => {
    const done = newRow(DEFAULTS, { status: 'done', names: ['One', 'Two'] });
    expect(summary([done, newRow(DEFAULTS, { status: 'skipped' })])).toMatchObject({ done: 1, left: 1, characters: 2, finished: false });
    expect(summary([done]).finished).toBe(true);
    expect(summary([]).finished).toBe(false);
});
