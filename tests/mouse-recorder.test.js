const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const setupMouseRecorder = require('../libs/mouse-recorder');
const createInputSource = require('../libs/mouse-recorder-input');
const { MESSAGES } = setupMouseRecorder;

const DESK = 'a1b2c3d4';
const httpError = (status, message) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: message ? { message } : undefined } });

describe('mouse recorder', () => {
    let dir;
    let log;
    let hook;
    let clock;
    let items;
    let sessions;
    let requests;
    let answer;
    let email;
    let views;
    let calls;

    const setup = () => {
        const handlers = new Map();
        setupMouseRecorder({
            ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
            log,
            fs,
            directory: dir,
            platform: 'win32',
            version: '9.9.9',
            env: {},
            loadHook: () => hook,
            now: () => clock,
            source: createInputSource({ log, fs, platform: 'win32', env: {}, loadHook: () => hook, now: () => clock, scale: () => 2 }),
            auth: {
                email: () => email,
                request: async (config) => {
                    requests.push(config);
                    const failed = answer(config);
                    if (failed) throw failed;
                    if (config.path.includes('/sessions?')) return { data: { value: { items: sessions } } };
                    if (config.path.endsWith('/file')) return { data: zlib.gzipSync('{"type":"move"}\n'.repeat(260)) };
                    if (config.method === 'get') return { data: { value: { items } } };
                    if (config.path.endsWith('/recordings')) {
                        return { data: { id: `session-${requests.length}`, uploadToken: 'token', expiresAt: new Date(clock + 3600000).toISOString() } };
                    }
                    return { data: {} };
                }
            },
            getWindow: () => ({ isDestroyed: () => false, webContents: { send: (_channel, view) => views.push(view) } })
        });
        calls = (name, ...args) => handlers.get(`mouse-recorder:${name}`)(null, ...args);
    };

    const event = (name, fields) => hook.emit(name, { time: clock, ...fields });
    const clickAt = (x, y) => {
        event('mousedown', { button: 1, x, y });
        clock += 80;
        event('mouseup', { button: 1, x, y });
    };
    const makeMove = () => {
        clickAt(0, 0);
        clock += 200;
        for (let i = 1; i <= 20; i++) {
            clock += 8;
            event('mousemove', { x: i * 40, y: 0 });
        }
        clock += 30;
        clickAt(800, 0);
    };
    const record = async (options) => {
        await calls('start', options);
        makeMove();
        return calls('stop');
    };
    const posted = (suffix) => requests.filter((config) => config.method === 'post' && config.path.endsWith(suffix));

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mouse-recorder-'));
        log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
        hook = Object.assign(new EventEmitter(), { start: jest.fn(), stop: jest.fn() });
        clock = 1000000;
        items = [];
        sessions = [];
        requests = [];
        views = [];
        answer = () => null;
        email = 'me@example.com';
        setup();
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    test('a recording is uploaded under its name, and nothing of it stays on the PC', async () => {
        expect(await record()).toMatchObject({ phase: 'review', counts: { moves: 1, left: 2 } });
        expect(hook.stop).toHaveBeenCalled();
        expect(hook.listenerCount('mousemove') + hook.listenerCount('keydown')).toBe(0);
        items = [{ id: DESK, name: 'Desk', durationSeconds: 600, sessions: 1, recorded: true }];

        const view = await calls('save', { name: '  Desk  ' });

        expect(view).toMatchObject({ phase: 'idle', error: '', styles: [{ id: DESK, name: 'Desk', minutes: 10, recordings: 1, recorded: true }] });
        const [{ data }] = posted('/recordings');
        expect(data.profile).toEqual({ id: expect.stringMatching(/^[0-9a-f]{8}$/), name: 'Desk' });
        expect(data.seconds).toBeGreaterThanOrEqual(1);
        const [part] = posted('/parts');
        expect(part.data).toMatchObject({ uploadToken: 'token', seq: 0, final: true });
        const lines = zlib.gunzipSync(Buffer.from(part.data.data, 'base64')).toString().trim().split('\n').map(JSON.parse);
        expect(lines[0]).toMatchObject({ type: 'session', source: 'launcher', device: 'mouse', mouseProfile: data.profile.id });
        expect(lines.slice(1).map(({ type }) => type)).toEqual(['move', 'clicks']);
        expect(lines[1].px).toBe(400);
        expect(fs.readdirSync(dir)).toEqual([]);
    });

    test('adding to a style of mine keeps its id and name', async () => {
        items = [{ id: DESK, name: 'Desk', recorded: true }];
        await calls('state');
        await record();
        await calls('save', { id: DESK, name: 'ignored' });
        expect(posted('/recordings')[0].data.profile).toEqual({ id: DESK, name: 'Desk' });
    });

    test('recording for a style counts on from what it holds, which is read from the API once', async () => {
        const files = () => requests.filter((config) => config.path.endsWith('/file')).length;
        items = [{ id: DESK, name: 'Desk', sessions: 1, recorded: true }];
        sessions = [{ id: '11111111-2222-3333-4444-555555555555', parts: 1 }];
        const counted = async () => {
            await calls('state');
            for (let i = 0; i < 100 && !views.at(-1)?.styles[0]?.counts; i++) await new Promise((resolve) => setTimeout(resolve, 5));
        };
        await counted();
        expect(await record({ id: DESK })).toMatchObject({ into: DESK, counts: { moves: 1 }, total: { moves: 261 } });
        views = [];
        setup();
        await counted();
        expect(views.at(-1).total.moves).toBe(261);
        expect(files()).toBe(1);
        expect((await record({ id: 'ffffffff' })).phase).toBe('review');
    });

    test('without a name nothing is uploaded', async () => {
        await record();
        for (const name of ['', '   ', 'a'.repeat(25), undefined]) {
            expect(await calls('save', { name })).toMatchObject({ phase: 'review', error: MESSAGES.name });
        }
        expect(posted('')).toHaveLength(0);
    });

    test('a failed upload is kept over a restart, and Save goes on with the same upload', async () => {
        await record();
        answer = (config) => (config.path.endsWith('/parts') ? new Error('offline') : null);
        expect(await calls('save', { name: 'Desk' })).toMatchObject({ phase: 'review', error: MESSAGES.upload });

        setup();
        answer = () => null;
        expect(await calls('state')).toMatchObject({ phase: 'review', counts: { moves: 1 } });
        expect(await calls('save', { name: 'Desk' })).toMatchObject({ phase: 'idle', error: '' });
        expect(posted('/recordings')).toHaveLength(1);
        const [first, second] = posted('/parts');
        expect(second.data).toEqual(first.data);
    });

    test('another name after a failed upload starts a new one', async () => {
        await record();
        answer = (config) => (config.path.endsWith('/parts') ? new Error('offline') : null);
        await calls('save', { name: 'Desk' });
        answer = () => null;
        await calls('save', { name: 'Laptop' });
        expect(posted('/recordings').map(({ data }) => data.profile.name)).toEqual(['Desk', 'Laptop']);
    });

    test('says what the API refused', async () => {
        await record();
        answer = (config) => (config.path.endsWith('/recordings') ? httpError(409, 'You can have 20 recorded styles. Delete one first.') : null);
        expect((await calls('save', { name: 'Desk' })).error).toBe('You can have 20 recorded styles. Delete one first.');
        answer = (config) => (config.path.endsWith('/recordings') ? httpError(403, 'loader_not_available') : null);
        expect((await calls('save', { name: 'Desk' })).error).toBe(MESSAGES.noAccess);
    });

    test('discarding removes the kept file', async () => {
        await record();
        expect(fs.readdirSync(dir)).toEqual(['unsaved.json']);
        expect(await calls('discard')).toMatchObject({ phase: 'idle', counts: null });
        expect(fs.readdirSync(dir)).toEqual([]);
    });

    test('an empty recording is not offered for saving', async () => {
        await calls('start');
        expect(await calls('stop')).toMatchObject({ phase: 'idle', error: MESSAGES.empty });
    });

    test('nothing is read without a sign-in, and no keys when typing is off', async () => {
        email = null;
        expect(await calls('start')).toMatchObject({ phase: 'idle', error: MESSAGES.signedOut });
        expect(hook.start).not.toHaveBeenCalled();
        email = 'me@example.com';
        await calls('start', { keys: false });
        expect(hook.listenerCount('keydown') + hook.listenerCount('keyup')).toBe(0);
    });

    test('a hook that does not load says so and leaves nothing behind', async () => {
        hook.start = () => {
            throw new Error('no display');
        };
        expect(await calls('start')).toMatchObject({ phase: 'idle', error: createInputSource.MESSAGES.failed });
        expect(hook.eventNames()).toHaveLength(0);
    });

    test('a launcher that was too busy to take the input in on time drops that move', async () => {
        await calls('start');
        clickAt(0, 0);
        for (let i = 1; i <= 20; i++) {
            clock += 8;
            hook.emit('mousemove', { time: i === 15 ? clock - 200 : clock, x: i * 40, y: 0 });
        }
        clickAt(800, 0);
        expect((await calls('stop')).phase).toBe('idle');
    });

    test('renames and deletes through the API', async () => {
        await calls('rename', { id: DESK, name: 'Laptop' });
        await calls('remove', { id: DESK });
        await calls('remove', { id: '../me' });
        expect(requests.filter(({ method }) => method !== 'get').map(({ method, path: to, data }) => [method, to, data])).toEqual([
            ['patch', `/api/mousedata/me/profiles/${DESK}`, { name: 'Laptop' }],
            ['delete', `/api/mousedata/me/profiles/${DESK}`, undefined]
        ]);
    });
});

describe('reading input on a Wayland desktop', () => {
    let child;
    let spawn;
    let collector;
    let onEnd;
    const source = () => createInputSource({ log: { warn: jest.fn() }, fs, spawn, platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland' } });

    beforeEach(() => {
        child = Object.assign(new EventEmitter(), {
            stdout: new EventEmitter(),
            stderr: new EventEmitter(),
            stdin: Object.assign(new EventEmitter(), { end: jest.fn() })
        });
        spawn = jest.fn(() => child);
        onEnd = jest.fn();
        collector = Object.fromEntries(['move', 'down', 'up', 'keyDown', 'keyUp', 'gap'].map((name) => [name, jest.fn()]));
    });

    test('asks through pkexec for a fixed program, and stops when its input closes', async () => {
        const starting = source().start(collector, { keys: true, onEnd });
        const [command, args] = spawn.mock.calls[0];
        expect([command, ...args.slice(0, 3)]).toEqual(['pkexec', '/usr/bin/python3', '-I', '-c']);
        expect(args[4]).toBe('keys');
        child.stdout.emit('data', '["ready"]\n["move",1.5,2,');
        child.stdout.emit('data', '3]\n["down",2,1,2,3]\n["keydown",3,1,"typed"]\n');
        const stop = await starting;
        expect(collector.move).toHaveBeenCalledWith(1.5, 2, 3);
        expect(collector.down).toHaveBeenCalledWith(2, 1, 2, 3);
        expect(collector.keyDown).toHaveBeenCalledWith(3, 1, 'typed');
        stop();
        child.emit('close', 0);
        expect(child.stdin.end).toHaveBeenCalled();
        expect(onEnd).not.toHaveBeenCalled();
    });

    test('a closed password prompt is told apart from a failure', async () => {
        const refused = source().start(collector, { keys: true, onEnd });
        child.emit('close', 126);
        await expect(refused).rejects.toMatchObject({ memberMessage: createInputSource.MESSAGES.refused });
    });

    test('a reader that dies ends the recording', async () => {
        const starting = source().start(collector, { keys: true, onEnd });
        child.stdout.emit('data', '["ready"]\n');
        await starting;
        child.emit('close', 1);
        expect(onEnd).toHaveBeenCalledWith(createInputSource.MESSAGES.failed);
    });
});
