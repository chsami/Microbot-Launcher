const { styleProgress } = require('../mouse-style-progress');

const counts = (moves, right = 50, gaps = 100) => ({ moves, left: moves, right, keys: gaps, gaps });
const learned = (progress) => progress.parts.filter(({ done }) => done).map(({ id }) => id);

test('each step is reached at its number of moves, and says how far the next one is', () => {
    const at = (moves) => {
        const { percent, level, hint } = styleProgress(counts(moves));
        return [percent, level, hint];
    };
    expect(at(0)).toEqual([0, '', '250 moves to Basic']);
    expect(at(249)).toEqual([24, '', '1 move to Basic']);
    expect(at(250)).toEqual([25, 'Basic', '350 moves to Good']);
    expect(at(600)).toEqual([60, 'Good', '400 moves to Full']);
    expect(at(1000)).toEqual([100, 'Full', 'Style complete']);
    expect(at(5000)).toEqual([100, 'Full', 'Style complete']);
});

test('a style is not complete without right clicks', () => {
    expect(styleProgress(counts(1500, 14))).toMatchObject({ percent: 99, level: 'Good', hint: '6 right clicks to Full' });
});

test('a part lights up once the Loader can copy it', () => {
    expect(learned(styleProgress(counts(250, 0, 0)))).toEqual(['speed']);
    expect(learned(styleProgress(counts(600, 20, 39)))).toEqual(['speed', 'aim', 'curves', 'clicks']);
    expect(learned(styleProgress(counts(1000)))).toEqual(['speed', 'aim', 'curves', 'corrections', 'clicks', 'typing']);
});

test('typing is left out when it is not recorded, unless the style already has some', () => {
    const shown = (given) => styleProgress(given, { keys: false }).parts.map(({ id }) => id);
    expect(shown(counts(10, 0, 0))).not.toContain('typing');
    expect(shown(counts(10, 0, 5))).toContain('typing');
});
