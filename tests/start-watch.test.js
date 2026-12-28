const fs = require('fs');
const os = require('os');
const path = require('path');
const setupStartWatch = require('../libs/start-watch');
const { MESSAGES } = require('../libs/start-watch');

const STARTED = '2026-12-28 20:14:48 CET [main] INFO  net.runelite.client.RuneLite - RuneLite 1.13.10 (launcher version 2.8.1) starting up, args: --disable-telemetry\n';

describe('start-watch', () => {
    let dir;
    let statusFile;
    let clientLog;
    let installed;
    let problems;
    let watch;

    const status = (value, at = Date.now()) => fs.writeFileSync(statusFile, JSON.stringify({ ...value, at: new Date(at).toISOString() }));
    const wait = (ms) => jest.advanceTimersByTimeAsync(ms);

    beforeEach(() => {
        jest.useFakeTimers();
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'start-watch-'));
        statusFile = path.join(dir, 'status.json');
        clientLog = path.join(dir, 'client.log');
        installed = { installed: true, enabled: true, signedIn: true, willLoad: true };
        problems = [];
        watch = setupStartWatch({
            fs,
            log: { info: jest.fn(), warn: jest.fn() },
            statusFile,
            clientLog,
            readStatus: async () => installed,
            onProblem: (problem) => problems.push(problem)
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    test('RuneLite that starts without the agent is reported once, with what to do', async () => {
        fs.writeFileSync(clientLog, STARTED);
        status({ code: 'loaded' }, Date.now() - 60000);
        watch.begin();
        await wait(20000);
        expect(problems).toEqual([]);

        fs.appendFileSync(clientLog, STARTED);
        await wait(20000);

        expect(problems).toEqual([expect.objectContaining({ text: MESSAGES.again, silent: false })]);
    });

    test.each([
        ['needs an update', { willLoad: false }, MESSAGES.update],
        ['is signed out', { signedIn: false }, MESSAGES.signedOut]
    ])('it says so when Microbot %s', async (_name, change, text) => {
        installed = { ...installed, ...change };
        watch.begin();
        fs.writeFileSync(clientLog, STARTED);
        await wait(10000);
        expect(problems.map((problem) => problem.text)).toEqual([text]);
    });

    test.each([
        ['not added', { installed: false }],
        ['switched off', { installed: true, enabled: false }],
        ['unknown', null]
    ])('nothing is said when Microbot is %s', async (_name, value) => {
        installed = value;
        watch.begin();
        fs.writeFileSync(clientLog, STARTED);
        await wait(20000);
        expect(problems).toEqual([]);
    });

    test('a start with Microbot says nothing', async () => {
        watch.begin();
        await wait(3000);
        status({ code: 'loaded', state: 'waiting' });
        fs.writeFileSync(clientLog, STARTED);
        await wait(120000);
        expect(problems).toEqual([]);
    });

    test('Microbot that fails right after it loaded is reported', async () => {
        watch.begin();
        status({ code: 'loaded', state: 'full' });
        await wait(3000);
        status({ code: 'error', state: 'failed' });
        await wait(3000);
        expect(problems).toEqual([expect.objectContaining({ text: MESSAGES.failed, silent: true })]);
    });

    test('a start the player chose to have without Microbot says nothing', async () => {
        watch.begin();
        status({ code: 'safe-mode' });
        fs.writeFileSync(clientLog, STARTED);
        await wait(20000);
        expect(problems).toEqual([]);
    });

    test('a live update in another RuneLite is not taken for this start', async () => {
        watch.begin();
        status({ code: 'loaded', state: 'full', detail: 'live update to runtime 0.108.0' });
        fs.writeFileSync(clientLog, STARTED);
        await wait(20000);
        expect(problems).toHaveLength(1);
    });

    test('a client log that starts over at midnight is still read', async () => {
        fs.writeFileSync(clientLog, 'x'.repeat(5000));
        watch.begin();
        fs.writeFileSync(clientLog, STARTED);
        await wait(20000);
        expect(problems).toHaveLength(1);
    });

    test('it gives up when RuneLite never opens', async () => {
        watch.begin();
        await wait(11 * 60 * 1000);
        fs.writeFileSync(clientLog, STARTED);
        await wait(20000);
        expect(problems).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
    });
});
