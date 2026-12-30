const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const createRecorderOverlay = require('../libs/mouse-recorder-overlay');
const { overlayView } = require('../mouse-recorder-overlay');

const recording = (seconds = 5) => ({ phase: 'recording', seconds, total: { moves: 1, left: 2, right: 1, keys: 0, gaps: 0 }, keys: true, into: null, styles: [] });

describe('the recording overlay', () => {
    let dir;
    let file;
    let windows;
    let ipcMain;
    let stopped;
    let hidden;
    let overlay;

    class FakeWindow extends EventEmitter {
        constructor(options) {
            super();
            this.options = options;
            this.position = [options.x, options.y];
            this.webContents = Object.assign(new EventEmitter(), { send: jest.fn(), setWindowOpenHandler: jest.fn() });
            this.destroyed = false;
            windows.push(this);
        }
        isDestroyed() { return this.destroyed; }
        destroy() { this.destroyed = true; this.emit('closed'); }
        getPosition() { return this.position; }
        setBounds({ x, y }) { this.position = [x, y]; }
        setAlwaysOnTop() {}
        setVisibleOnAllWorkspaces() {}
        showInactive() { this.shown = true; }
        loadFile() { return Promise.resolve(); }
    }

    const say = (name, ...args) => ipcMain.emit(`recorder-overlay:${name}`, { sender: windows.at(-1).webContents }, ...args);

    const setup = () => {
        const workArea = { x: 0, y: 0, width: 1000, height: 600 };
        overlay = createRecorderOverlay({
            BrowserWindow: FakeWindow,
            ipcMain,
            screen: { getPrimaryDisplay: () => ({ workArea }), getDisplayMatching: () => ({ workArea }) },
            shell: {},
            log: { warn: jest.fn() },
            fs,
            file
        });
        overlay.listen({ onStop: () => stopped++, onHide: () => hidden++ });
    };

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recorder-overlay-'));
        file = path.join(dir, 'sub', 'overlay.json');
        windows = [];
        ipcMain = new EventEmitter();
        stopped = 0;
        hidden = 0;
        setup();
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    test('is there only while it records, on top and without taking the focus', () => {
        overlay.update({ phase: 'starting' });
        expect(windows).toHaveLength(0);
        overlay.update(recording());
        overlay.update(recording(6));
        expect(windows).toHaveLength(1);
        expect(windows[0].options).toMatchObject({ alwaysOnTop: true, focusable: false });
        windows[0].emit('ready-to-show');
        expect(windows[0].shown).toBe(true);
        overlay.update({ phase: 'review' });
        expect(windows[0].destroyed).toBe(true);
        expect(hidden).toBe(0);
    });

    test('hiding keeps the recording going and lasts until asked back or the next recording', () => {
        overlay.update(recording());
        say('hide');
        overlay.update(recording(6));
        expect([windows.length, stopped, hidden, overlay.isHidden()]).toEqual([1, 0, 1, true]);
        overlay.show();
        expect(windows).toHaveLength(2);
        say('hide');
        overlay.update({ phase: 'review' });
        overlay.update(recording());
        expect(windows).toHaveLength(3);
    });

    test('Stop works from the overlay only', () => {
        overlay.update(recording());
        ipcMain.emit('recorder-overlay:stop', { sender: {} });
        expect(stopped).toBe(0);
        say('stop');
        expect(stopped).toBe(1);
    });

    test('can be dragged, stays on the screen and comes back in the same place', () => {
        overlay.update(recording());
        say('drag', 10, 10);
        expect(windows[0].position).toEqual([240, 24]);
        say('grab');
        say('drag', -100, 200);
        expect(windows[0].position).toEqual([140, 224]);
        say('drag', 5000, 5000);
        say('drop');
        expect(windows[0].position).toEqual([480, 476]);
        setup();
        overlay.update(recording());
        expect(windows[1].position).toEqual([480, 476]);
    });
});

test('the overlay says how long it records, for which style and how far that style is', () => {
    const total = { moves: 420, left: 430, right: 9, keys: 0, gaps: 0 };
    expect(overlayView({ seconds: 65, total, keys: false, into: '' })).toMatchObject({ title: '1:05, recording', percent: 42, hint: '180 moves to Good' });
    expect(overlayView({ seconds: 3725, total, keys: true, into: 'Desk' }).title).toBe('1:02:05, Desk');
});
