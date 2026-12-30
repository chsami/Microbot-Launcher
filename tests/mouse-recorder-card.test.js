const { NEW_STYLE, clock, styleNote, recorderView } = require('../mouse-recorder-card');

const desk = { id: 'a1b2c3d4', name: 'Desk', minutes: 42, recordings: 3, recorded: true };
const emulator = { id: '00000001', name: 'Laptop', minutes: 0, recordings: 0, recorded: false };

test('clock', () => {
    expect([0, 65, 3725].map(clock)).toEqual(['0:00', '1:05', '1:02:05']);
});

test('styles say what is in them, and only recorded ones can be changed or added to', () => {
    expect(styleNote(desk)).toBe('42 min, 3 recordings');
    expect(styleNote(emulator)).toBe('nothing recorded yet, from the Emulator');
    const view = recorderView({ phase: 'idle', styles: [desk, emulator] });
    expect(view.styles.map(({ editable }) => editable)).toEqual([true, false]);
    expect(view.targets.map(({ value }) => value)).toEqual([NEW_STYLE, desk.id]);
});

test('each phase shows its own part', () => {
    const shown = (phase) => {
        const { showIntro, showMeter, showSave, live, busy } = recorderView({ phase, counts: { moves: 300, left: 1, right: 1, keys: 1 }, seconds: 61 });
        return { showIntro, showMeter, showSave, live, busy };
    };
    expect(shown('idle')).toEqual({ showIntro: true, showMeter: false, showSave: false, live: false, busy: false });
    expect(shown('recording')).toEqual({ showIntro: false, showMeter: true, showSave: false, live: true, busy: false });
    expect(shown('review')).toEqual({ showIntro: false, showMeter: true, showSave: true, live: false, busy: false });
    expect(shown('saving')).toEqual({ showIntro: false, showMeter: true, showSave: true, live: false, busy: true });
});

test('the sidebar keeps saying that it records', () => {
    expect(recorderView({ phase: 'recording', seconds: 252 }).row).toBe('Recording, 4:12');
});

test('the button names the style there is, or counts them', () => {
    expect(recorderView({ phase: 'idle', styles: [] }).row).toBe('Record how you move, click and type');
    expect(recorderView({ phase: 'idle', styles: [desk] }).row).toBe('Desk. Record or manage');
    expect(recorderView({ phase: 'idle', styles: [desk, emulator] }).row).toBe('2 styles. Record or manage');
});

test('a hidden overlay can be asked back while it records', () => {
    expect(recorderView({ phase: 'recording', overlayHidden: true }).showOverlay).toBe(true);
    expect(recorderView({ phase: 'recording', overlayHidden: false }).showOverlay).toBe(false);
    expect(recorderView({ phase: 'review', overlayHidden: true }).showOverlay).toBe(false);
});

test('a style shows how far it is, and a recording counts on top of the style it is for', () => {
    const counts = (moves) => ({ moves, left: moves, right: 0, keys: 0, gaps: 0 });
    const known = { ...desk, counts: counts(300) };
    expect(styleNote(known)).toBe('Basic, 30%, 42 min, 3 recordings');
    const state = { phase: 'recording', styles: [known], into: desk.id, counts: counts(350) };
    expect(recorderView(state).progress).toMatchObject({ percent: 65, level: 'Good' });
    expect(recorderView({ ...state, phase: 'review' }, NEW_STYLE).progress).toMatchObject({ percent: 35, level: 'Basic' });
});
