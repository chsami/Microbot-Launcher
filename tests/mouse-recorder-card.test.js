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
