const zlib = require('zlib');
const { LEFT, RIGHT, keyKind, createCollector, toLines, toParts, countLines } = require('../libs/mouse-recorder-data');

const click = (into, t, x, y, button = LEFT, hold = 90) => {
    into.down(t, button, x, y);
    into.up(t + hold, button, x, y);
    return t + hold;
};
const travel = (into, t, from, to, steps = 20, every = 8) => {
    for (let i = 1; i <= steps; i++) into.move(t + i * every, from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
    return t + steps * every;
};
const type = (into, t, code, hold = 80) => {
    into.keyDown(t, code, keyKind(code));
    into.keyUp(t + hold, code);
};

test('a move that ends in a click is kept from 0,0, without where or when it happened', () => {
    const into = createCollector();
    let t = click(into, 5000, 900, 700);
    t = travel(into, t + 400, [900, 700], [1100, 600]);
    click(into, t + 60, 1100, 600);

    const { moves } = into.result();

    expect(moves).toHaveLength(1);
    expect(moves[0].s.slice(0, 3)).toEqual([0, 0, 0]);
    expect([moves[0].px, moves[0].py]).toEqual([200, -100]);
    expect(moves[0].pt).toBe(16 + 19 * 8 + 60);
    expect(moves[0].hold).toBe(90);
    expect(JSON.stringify(moves)).not.toMatch(/1100|900|5000/);
});

test.each([
    ['too short', (into, t) => travel(into, t, [0, 0], [20, 0]), [20, 0]],
    ['too slow', (into, t) => travel(into, t, [0, 0], [400, 0], 45, 100), [400, 0]]
])('a move that is %s is left out', (_name, move, to) => {
    const into = createCollector();
    const t = move(into, click(into, 0, 0, 0) + 10);
    click(into, t + 10, ...to);
    expect(into.result().moves).toHaveLength(0);
});

test('only the part after the last rest counts as the move', () => {
    const into = createCollector();
    let t = travel(into, click(into, 0, 0, 0), [0, 0], [300, 0]);
    t = travel(into, t + 900, [300, 0], [300, 200]);
    click(into, t + 40, 300, 200);

    const [move] = into.result().moves;
    expect([move.px, move.py]).toEqual([0, 200]);
});

test('missing input breaks the move, so nothing is joined over the hole', () => {
    const into = createCollector();
    let t = travel(into, click(into, 0, 0, 0), [0, 0], [300, 0]);
    into.gap();
    t = travel(into, t, [300, 0], [500, 0]);
    click(into, t + 40, 500, 0);
    expect(into.result().moves).toHaveLength(0);
});

test('a mouse that reports 1000 times a second is thinned, and the end of the path stays', () => {
    const into = createCollector();
    const t = travel(into, click(into, 0, 0, 0) + 200, [0, 0], [500, 0], 400, 1);
    click(into, t + 20, 500, 0);
    const [{ s, px, py }] = into.result().moves;
    expect(s.length / 3).toBeLessThan(90);
    expect(s.slice(-2)).toEqual([px, py]);
});

test('holds are counted per button', () => {
    const into = createCollector();
    click(into, 0, 5, 5, LEFT, 70);
    click(into, 1000, 5, 5, RIGHT, 110);
    click(into, 2000, 5, 5, 3, 90);
    expect(into.result()).toMatchObject({ left: [70], right: [110] });
});

test('typing keeps holds and gaps, with a flag for keys that overlap', () => {
    const into = createCollector();
    type(into, 0, 30);
    into.keyDown(200, 31, keyKind(31));
    into.keyDown(260, 32, keyKind(32));
    into.keyDown(290, 32, keyKind(32));
    into.keyUp(280, 31);
    into.keyUp(340, 32);
    type(into, 5000, 33);

    const { keyHolds, keyGaps } = into.result();
    expect([...keyHolds].sort((a, b) => a - b)).toEqual([80, 80, 80, 80]);
    expect([...keyGaps].sort((a, b) => a[0] - b[0])).toEqual([
        [60, 1],
        [200, 0]
    ]);
});

test('shortcuts, arrows and held keys are not typing, and shift does not break a word', () => {
    const into = createCollector();
    into.keyDown(0, 29, keyKind(29));
    type(into, 50, 46);
    into.keyUp(200, 29);
    type(into, 1000, 57419);
    type(into, 2000, 17, 4000);
    expect(into.result()).toMatchObject({ keyHolds: [], keyGaps: [] });

    type(into, 10000, 30);
    into.keyDown(10100, 42, keyKind(42));
    type(into, 10150, 31);
    expect(into.result().keyGaps).toEqual([[150, 0]]);
});

test('a typed password leaves nothing to read back', () => {
    const lines = [];
    for (const word of [[25, 30, 31, 31], [2, 3, 4, 5]]) {
        const into = createCollector();
        word.forEach((code, i) => type(into, i * 150, code));
        lines.push(toLines(into.result()).join('\n'));
    }
    expect(lines[0]).toBe(lines[1]);
    expect(lines[0]).toBe('{"type":"typing","holds":[80,80,80,80],"gaps":[[150,0],[150,0],[150,0]]}');
});

test('the values come out in another order than they were made', () => {
    const into = createCollector();
    for (let i = 0; i < 200; i++) click(into, i * 1000, 0, 0, LEFT, 40 + i);
    const { left } = into.result();
    expect(left).not.toEqual([...left].sort((a, b) => a - b));
    expect(left).toHaveLength(200);
});

test('time away from the PC does not count as playing', () => {
    const into = createCollector();
    into.move(0, 0, 0);
    into.move(3600000, 5, 5);
    expect(into.result().activeMs).toBe(60000);
});

test('parts stay under the limits of the API and give the same bytes again', () => {
    const lines = Array.from({ length: 4500 }, (_, i) => JSON.stringify({ type: 'move', i }));
    const parts = toParts(lines);
    expect(parts).toHaveLength(3);
    expect(parts.map((part) => zlib.gunzipSync(part).toString()).join('')).toBe(`${lines.join('\n')}\n`);
    expect(toParts(lines).every((part, i) => part.equals(parts[i]))).toBe(true);
});

test('an uploaded recording is counted the way it was while recording', () => {
    const lines = toLines({ moves: [{ pt: 1, hold: 1, px: 1, py: 1, s: [] }, { pt: 1, hold: 1, px: 1, py: 1, s: [] }], left: [80, 90, 70], right: [60], keyHolds: [50, 60], keyGaps: [[120, 0]] });
    const text = ['{"type":"session","source":"launcher"}', ...lines, '{"type":"trial","left":[1]}', ''].join('\n');
    expect(countLines(text)).toEqual({ moves: 2, left: 3, right: 1, keys: 2, gaps: 1 });
});
