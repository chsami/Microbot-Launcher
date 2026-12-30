const path = require('path');
const { pathToFileURL } = require('url');
const { guardWindow } = require('./window-guard');

const WIDTH = 520;
const HEIGHT = 124;
const TOP = 24;
const PAGE = path.join(__dirname, '..', 'mouse-recorder-overlay.html');
const PRELOAD = path.join(__dirname, 'mouse-recorder-overlay-preload.js');

/**
 * The small window that stays on top of every program while a mouse style is recorded. It never takes the focus, so the
 * member keeps typing where they were. Hiding it does not stop the recording; the next recording shows it again.
 */
module.exports = function createRecorderOverlay(deps) {
    const { BrowserWindow, ipcMain, screen, shell, log, fs, file } = deps;
    let win = null;
    let hidden = false;
    let last = null;
    let grabbed = null;
    let onStop = () => {};
    let onHide = () => {};

    const alive = () => Boolean(win) && !win.isDestroyed();

    const inside = ({ x, y }) => {
        const { workArea } = screen.getDisplayMatching({ x, y, width: WIDTH, height: HEIGHT });
        return {
            x: Math.round(Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - WIDTH)),
            y: Math.round(Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - HEIGHT))
        };
    };

    const place = () => {
        try {
            const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return inside(saved);
        } catch (_) {}
        const { workArea } = screen.getPrimaryDisplay();
        return inside({ x: workArea.x + (workArea.width - WIDTH) / 2, y: workArea.y + TOP });
    };

    const remember = () => {
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            const [x, y] = win.getPosition();
            fs.writeFileSync(file, JSON.stringify({ x, y }));
        } catch (e) {
            log.warn(`Could not remember where the recording overlay was: ${e?.message || e}`);
        }
    };

    const send = () => {
        if (alive() && last) win.webContents.send('recorder-overlay:status', last);
    };

    const open = () => {
        win = new BrowserWindow({
            ...place(),
            width: WIDTH,
            height: HEIGHT,
            title: 'Microbot is recording',
            show: false,
            frame: false,
            transparent: true,
            hasShadow: false,
            resizable: false,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            focusable: false,
            alwaysOnTop: true,
            webPreferences: { preload: PRELOAD, nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
        });
        const shown = win;
        guardWindow(shown.webContents, { indexUrl: pathToFileURL(PAGE).href, shell, log });
        shown.setAlwaysOnTop(true, 'screen-saver');
        shown.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
        shown.once('ready-to-show', () => {
            if (shown.isDestroyed()) return;
            shown.showInactive();
            send();
        });
        shown.on('closed', () => {
            if (win !== shown) return;
            win = null;
            hidden = true;
            onHide();
        });
        shown.loadFile(PAGE).catch((e) => log.warn(`Could not open the recording overlay: ${e?.message || e}`));
    };

    const close = () => {
        const old = win;
        win = null;
        grabbed = null;
        if (old && !old.isDestroyed()) old.destroy();
    };

    const update = (view) => {
        if (view.phase !== 'recording') {
            hidden = false;
            close();
            return;
        }
        last = { seconds: view.seconds, total: view.total, keys: view.keys, into: view.styles.find(({ id }) => id === view.into)?.name || '' };
        if (hidden) return;
        if (!alive()) open();
        else send();
    };

    const show = () => {
        hidden = false;
        if (last && !alive()) open();
    };

    const from = (event) => alive() && event.sender === win.webContents;

    ipcMain.on('recorder-overlay:stop', (event) => {
        if (from(event)) onStop();
    });
    ipcMain.on('recorder-overlay:hide', (event) => {
        if (!from(event)) return;
        hidden = true;
        close();
        onHide();
    });
    // A window that never takes the focus can't be dragged by the system everywhere, so it follows the cursor itself.
    ipcMain.on('recorder-overlay:grab', (event) => {
        if (!from(event)) return;
        const [x, y] = win.getPosition();
        grabbed = { x, y };
    });
    ipcMain.on('recorder-overlay:drag', (event, dx, dy) => {
        if (!from(event) || !grabbed || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
        const to = inside({ x: grabbed.x + dx, y: grabbed.y + dy });
        win.setBounds({ ...to, width: WIDTH, height: HEIGHT });
    });
    ipcMain.on('recorder-overlay:drop', (event) => {
        if (!from(event) || !grabbed) return;
        grabbed = null;
        remember();
    });

    return {
        update,
        show,
        isHidden: () => hidden,
        listen: (listeners) => {
            onStop = listeners.onStop;
            onHide = listeners.onHide;
        }
    };
};
