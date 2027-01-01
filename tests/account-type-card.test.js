const { TEXT, typeView, nextOption, textAfter } = require('../account-type-card.js');
const types = require('../libs/account-types');

const plan = (extra) => ({ modes: types.MODES, builds: types.BUILDS, mode: '', build: '', ownMode: '', ownBuild: '', levels: null, accountId: '1', ...extra });

describe('account type on the Microbot++ tab', () => {
    test('nothing picked yet', () => {
        expect(typeView(plan(), { name: 'Emberfen' })).toMatchObject({ modeLabel: 'Game mode', buildLabel: 'Build', names: [], value: 'Not set', levels: [], note: TEXT.unset, canOpenFile: true, memoryTitle: 'Memory of Emberfen' });
    });

    test('without a character the pick is for the next account, which has no file yet', () => {
        expect(typeView(plan({ accountId: null, mode: 'ironman' }))).toMatchObject({ note: TEXT.next, canOpenFile: false });
    });

    test('a mode and a build show together, with a mold per combat skill', () => {
        const view = typeView(plan({ mode: 'ironman', build: 'skiller', levels: { Attack: 1, Hitpoints: 10, Magic: 99 }, combat: 3 }));
        expect(view.names).toEqual(['Ironman', 'Skiller']);
        expect(view.levels.map(({ label, heat }) => [label, Number(heat.toFixed(2))])).toEqual([['Attack', 0], ['Hits', 0.09], ['Magic', 1]]);
        expect(view).toMatchObject({ about: 'Combat level up to 3', note: TEXT.inGame, modeIcon: 'ironman' });
    });

    test('names and levels from the edited file show as written', () => {
        expect(typeView(plan({ mode: 'regular', ownBuild: 'Karambwan pure', levels: { Attack: 20 }, combat: 80 }))).toMatchObject({ buildLabel: 'Karambwan pure', value: 'Regular, Karambwan pure', buildSet: true, note: TEXT.saved });
        expect(typeView(plan({ build: 'main', levels: {}, combat: 126, edited: true })).about).toBe('Combat level up to 126, with your own levels');
    });

    test('keys and typing move through the list', () => {
        const names = ['Main', 'Skiller', 'Magic pure', 'Moon pure'];
        expect(nextOption(names, 0, 'ArrowDown')).toBe(1);
        expect(nextOption(names, 3, 'ArrowDown')).toBe(3);
        expect(nextOption(names, 0, 'ArrowUp')).toBe(0);
        expect(nextOption(names, 1, 'End')).toBe(3);
        expect(nextOption(names, 0, 'm', 'm')).toBe(2);
        expect(nextOption(names, 2, 'o', 'mo')).toBe(3);
        expect(nextOption(names, 2, 'x', 'x')).toBe(2);
    });

    test('text typed while the memory file loads or saves is kept', () => {
        expect(textAfter('old', 'old', 'new')).toBe('new');
        expect(textAfter('old and more', 'old', 'new')).toBe('old and more');
    });
});
