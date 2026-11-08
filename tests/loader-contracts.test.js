const EventEmitter = require('events');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const setupRuneliteLoader = require('../libs/runelite-loader');
const { parseAgent, parseStatus, sentence, PATTERNS, LIMITS } = require('../libs/runelite-loader');
const { TOKEN_PATTERN } = require('../libs/client-alerts');
const { PROBE_ARGS } = require('../libs/java-runtime');

const FOLDER = path.join(__dirname, 'contracts', 'loader');
const LOCK = `${FOLDER}.lock`;
const SYNC_HINT = 'Microbot-Loader owns contracts/loader/; change it there and run tools/contracts-sync, never edit this copy by hand';

const load = (name) => {
    const file = JSON.parse(fs.readFileSync(path.join(FOLDER, name), 'utf8'));
    if (file.version !== 1) throw new Error(`${name} has contract version ${file.version}; these tests read version 1. ${SYNC_HINT}`);
    return file;
};

const patterns = load('patterns.json');
const access = load('access.json');
const status = load('status-json.json');
const cli = load('cli.json');

const contractRegex = (name) => new RegExp(patterns.patterns[name].regex);

const matches = (name, value) => {
    if (!contractRegex(name).test(value)) return false;
    const also = patterns.patterns[name].refuseAlso;
    return !also || !matches(also, value);
};

const atom = (type, value) => {
    switch (type) {
        case 'string':
            return typeof value === 'string';
        case 'boolean':
            return typeof value === 'boolean';
        case 'null':
            return value === null;
        case 'integer':
            return Number.isSafeInteger(value);
        case 'positive-integer':
            return Number.isSafeInteger(value) && value > 0;
        default:
            break;
    }
    if (type.startsWith('pattern:')) return typeof value === 'string' && matches(type.slice('pattern:'.length), value);
    if (type.startsWith('enum:')) return typeof value === 'string' && patterns.enums[type.slice('enum:'.length)].includes(value);
    throw new Error(`unknown contract type ${type}`);
};

const check = (schema, value, at = '$', problems = []) => {
    if (typeof schema === 'string') {
        if (!schema.split('|').some((type) => atom(type, value))) problems.push(`${at} is ${JSON.stringify(value)}, not ${schema}`);
        return problems;
    }
    if (Array.isArray(schema)) {
        if (!Array.isArray(value)) problems.push(`${at} is not an array`);
        else value.forEach((item, i) => check(schema[0], item, `${at}[${i}]`, problems));
        return problems;
    }
    if (value === null && schema.$nullable === true) return problems;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        problems.push(`${at} is ${JSON.stringify(value)}, not an object`);
        return problems;
    }
    const known = new Set();
    for (const [key, field] of Object.entries(schema)) {
        if (key === '$nullable') continue;
        const optional = key.endsWith('?');
        const name = optional ? key.slice(0, -1) : key;
        known.add(name);
        if (!(name in value)) {
            if (!optional) problems.push(`${at}.${name} is missing`);
            continue;
        }
        check(field, value[name], `${at}.${name}`, problems);
    }
    Object.keys(value)
        .filter((key) => !known.has(key))
        .forEach((key) => problems.push(`${at}.${key} is not in the contract`));
    return problems;
};

const fieldNames = (schema) => Object.keys(schema).filter((key) => key !== '$nullable').map((key) => key.replace(/\?$/, ''));

const folderHash = (folder) => {
    const lines = fs
        .readdirSync(folder)
        .filter((name) => fs.statSync(path.join(folder, name)).isFile())
        .sort((a, b) => (Buffer.from(a) < Buffer.from(b) ? -1 : Buffer.from(a) > Buffer.from(b) ? 1 : 0))
        .map((name) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(folder, name))).digest('hex')}  ${name}\n`)
        .join('');
    return crypto.createHash('sha256').update(lines, 'utf8').digest('hex');
};

const cases = (name) => [
    ...patterns.patterns[name].accept.map((value) => [value, true]),
    ...patterns.patterns[name].refuse.map((value) => [value, false])
];

describe('loader contracts', () => {
    test('the copy is the one tools/contracts-sync wrote', () => {
        expect(fs.existsSync(LOCK)).toBe(true);
        const locked = (fs.readFileSync(LOCK, 'utf8').match(/^sha256=([0-9a-f]{64})$/m) || [])[1];
        const actual = folderHash(FOLDER);
        if (actual !== locked) {
            throw new Error(`tests/contracts/loader/ (sha256 ${actual}) is not the copy loader.lock records (sha256 ${locked}). ${SYNC_HINT}`);
        }
    });

    describe('patterns.json', () => {
        test('every pattern holds its own accept and refuse cases', () => {
            for (const name of Object.keys(patterns.patterns)) {
                for (const [value, accepted] of cases(name)) {
                    expect([name, value, matches(name, value)]).toEqual([name, value, accepted]);
                }
            }
        });

        test("the launcher's regexes are the contract's", () => {
            expect(PATTERNS.agentVersion.source).toBe(patterns.patterns.agentVersion.regex);
            expect(PATTERNS.sha256.source).toBe(patterns.patterns.sha256.regex);
            expect(TOKEN_PATTERN.source).toBe(patterns.patterns.clientToken.regex);
            expect([PATTERNS.agentVersion.flags, PATTERNS.sha256.flags, TOKEN_PATTERN.flags]).toEqual(['', '', '']);
        });

        test("the launcher's checks accept and refuse the contract cases", () => {
            for (const [pattern, regex] of [
                ['agentVersion', PATTERNS.agentVersion],
                ['sha256', PATTERNS.sha256],
                ['clientToken', TOKEN_PATTERN]
            ]) {
                for (const [value, accepted] of cases(pattern)) {
                    expect([pattern, value, regex.test(value)]).toEqual([pattern, value, accepted]);
                }
            }
        });

        test("the limits are the launcher's", () => {
            expect(LIMITS.agentMaxBytes).toBe(patterns.limits.agentMaxBytes);
            expect(LIMITS.sentenceMaxChars).toBe(patterns.limits.sentenceMaxChars);
        });

        test('every lastStart code the launcher reads is a contract code', () => {
            const source = fs.readFileSync(path.join(__dirname, '..', 'libs', 'runelite-loader.js'), 'utf8');
            const read = [...source.matchAll(/lastStart\?\.code === '([^']+)'/g)].map((m) => m[1]);
            expect(read.length).toBeGreaterThan(0);
            for (const code of read) expect(patterns.enums.lastStartCodes).toContain(code);
        });
    });

    describe('access.json', () => {
        test('the examples follow the contract', () => {
            for (const [name, example] of Object.entries(access.examples)) {
                expect([name, check(example.available ? access.availableSchema : access.unavailableSchema, example)]).toEqual([name, []]);
            }
        });

        test('parseAgent keeps every field of the available answer', () => {
            const agent = access.examples.available.agent;
            expect(parseAgent(agent)).toEqual({ version: agent.version, sha256: agent.sha256, size: agent.size, path: access.agentUrl });
            expect(parseAgent({ ...agent, version: '0.5.0-rc1' })).toBeNull();
            expect(parseAgent({ ...agent, size: patterns.limits.agentMaxBytes + 1 })).toBeNull();
            expect(parseAgent({ ...agent, size: patterns.limits.agentMaxBytes })).not.toBeNull();
        });

        test('the access check keeps the reason of every unavailable answer and reads 401 as signed out', async () => {
            for (const [name, example] of Object.entries(access.examples)) {
                const { loader } = harness({ access: example });
                const answer = await loader.checkAccess();
                if (example.available) expect([name, answer]).toEqual([name, { available: true, agent: parseAgent(example.agent) }]);
                else expect([name, answer]).toEqual([name, { available: false, reason: example.reason }]);
            }
            const unauthorized = Object.assign(new Error('HTTP 401'), { response: { status: access.unauthorized.status, data: access.unauthorized.body } });
            expect(await harness({ access: unauthorized }).loader.checkAccess()).toEqual({ available: false, reason: 'signed-out' });
        });
    });

    describe('status-json.json', () => {
        test('the examples follow the schema', () => {
            for (const [name, example] of Object.entries(status.examples)) {
                expect([name, check(status.schema, example)]).toEqual([name, []]);
                expect([name, Object.keys(example)]).toEqual([name, fieldNames(status.schema)]);
            }
        });

        test('parseStatus reads every field of every example, also behind JVM noise', () => {
            for (const [name, example] of Object.entries(status.examples)) {
                for (const stdout of [JSON.stringify(example), `Picked up JAVA_TOOL_OPTIONS: -Dfile.encoding=UTF-8\n${JSON.stringify(example)}\n`]) {
                    const parsed = parseStatus(stdout);
                    for (const field of fieldNames(status.schema)) {
                        expect([name, field, parsed[field]]).toEqual([name, field, example[field]]);
                    }
                }
            }
        });

        test('every example gives a card, and the codes the launcher reads give theirs', async () => {
            const agent = { ...access.examples.available.agent, sha256: JAR_SHA, size: JAR.length };
            const states = {};
            for (const [name, example] of Object.entries(status.examples)) {
                const shown = example.installed ? { ...example, agentSha256: JAR_SHA } : example;
                const { loader } = harness({ access: { available: true, agent }, status: JSON.stringify(shown), jar: true });
                const view = await loader.state();
                expect([name, view.visible]).toEqual([name, true]);
                states[name] = view;
            }
            expect(states.notInstalled.state).toBe('not-added');
            expect(states.loaded.state).toBe('added');
            expect(states.switchedOff.state).toBe('switched-off');
            expect(states.reflectMode).toMatchObject({ state: 'update', reason: 'not-loading' });
            expect(states.signedOutAtLastStart).toMatchObject({ state: 'update', reason: 'signed-out' });
            expect(states.notReadyAtLastStart).toMatchObject({ state: 'added', note: 'not-ready' });
        });
    });

    describe('cli.json', () => {
        const sentences = () => {
            const all = [cli.unexpected, cli.olderAgent.stderr, ...cli.usage.stderr];
            for (const command of Object.values(cli.commands)) {
                for (const stream of ['stdout', 'stderr', 'stderrExit2']) {
                    if (Array.isArray(command[stream])) all.push(...command[stream]);
                }
            }
            return all;
        };

        test('every sentence is one line the launcher shows whole', () => {
            for (const line of sentences()) {
                expect(line).not.toMatch(/[\r\n]/);
                expect(line.endsWith('.')).toBe(true);
                expect(line.length).toBeLessThanOrEqual(LIMITS.sentenceMaxChars);
                expect(sentence(`Picked up JAVA_TOOL_OPTIONS: -Xmx1g\n${line}\n`)).toBe(line);
                expect(sentence(`${line}\r\n`)).toBe(line);
            }
        });

        test('an older agent without --prefetch is recognised by its usage answer', () => {
            expect(cli.olderAgent.exit).toBe(2);
            expect(PATTERNS.olderAgent.source).toBe(cli.olderAgent.launcherPattern);
            expect(PATTERNS.olderAgent.test(cli.olderAgent.stderr)).toBe(true);
            for (const line of cli.commands.prefetch.stderr) expect(PATTERNS.olderAgent.test(line)).toBe(false);
        });

        test('install shows the sentence the agent printed, on success and on failure', async () => {
            for (const line of cli.commands.install.stdout) {
                const run = harness({ install: { code: 0, stdout: `${line}\n` } });
                expect(await run.loader.install()).toMatchObject({ message: line });
            }
            for (const line of cli.commands.install.stderr) {
                const run = harness({ install: { code: 1, stderr: `${line}\n` } });
                expect(await run.loader.install()).toMatchObject({ error: line });
            }
            for (const line of cli.commands.install.stderrExit2) {
                const run = harness({ install: { code: 2, stderr: `${line}\n` } });
                expect(await run.loader.install()).toMatchObject({ error: line });
            }
        });

        test('remove shows the sentence the agent printed, on success and on failure', async () => {
            for (const line of cli.commands.remove.stdout) {
                const run = harness({ remove: { code: 0, stdout: `${line}\n` }, status: JSON.stringify(status.examples.loaded), jar: true });
                expect(await run.loader.remove()).toMatchObject({ message: line });
            }
            for (const line of cli.commands.remove.stderr) {
                const run = harness({ remove: { code: 1, stderr: `${line}\n` }, status: JSON.stringify(status.examples.loaded), jar: true });
                expect(await run.loader.remove()).toMatchObject({ error: line });
            }
        });

        test('prefetch: success, failure and an older agent never fail the install', async () => {
            const outcomes = [
                ...cli.commands.prefetch.stdout.map((line) => ({ code: 0, stdout: `${line}\n` })),
                ...cli.commands.prefetch.stderr.map((line) => ({ code: 1, stderr: `${line}\n` })),
                { code: cli.olderAgent.exit, stderr: `${cli.olderAgent.stderr}\n` }
            ];
            for (const prefetch of outcomes) {
                const run = harness({ prefetch });
                const result = await run.loader.install();
                expect(result.error).toBeUndefined();
                const logged = run.logged();
                if (prefetch.code === 0) expect(logged).toContain(`Microbot prefetch: ${prefetch.stdout.trim()}`);
                else if (prefetch.code === 2) expect(logged).toContain('cannot prefetch yet');
                else expect(logged).toContain(`Microbot prefetch failed: ${prefetch.stderr.trim()}`);
            }
        });
    });
});

const JAR = Buffer.from('PK\u0003\u0004 microbot agent contract');
const JAR_SHA = crypto.createHash('sha256').update(JAR).digest('hex');
const TOKEN = `mbc_${'C'.repeat(43)}`;

const harnessDirs = [];
afterAll(() => harnessDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function harness(options = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loader-contracts-'));
    harnessDirs.push(dir);
    const agentJar = path.join(dir, 'loader', 'agent.jar');
    if (options.jar) {
        fs.mkdirSync(path.dirname(agentJar), { recursive: true });
        fs.writeFileSync(agentJar, JAR);
    }
    const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const accessAnswer = options.access || { available: true, agent: { version: '0.5.0', sha256: JAR_SHA, size: JAR.length, url: '/api/loader/agent' } };
    const statusLine = options.status || JSON.stringify({ ...status.examples.loaded, agentSha256: JAR_SHA });
    const answers = {
        '--install': options.install || { code: 0, stdout: `${cli.commands.install.stdout[0]}\n` },
        '--status': { code: 0, stdout: `${statusLine}\n` },
        '--remove': options.remove || { code: 0, stdout: `${cli.commands.remove.stdout[0]}\n` },
        '--prefetch': options.prefetch || { code: 0, stdout: `${cli.commands.prefetch.stdout[0]}\n` }
    };
    const respond = (child, { code = 0, stdout = '', stderr = '' }) => {
        if (stdout) child.stdout.emit('data', Buffer.from(stdout));
        if (stderr) child.stderr.emit('data', Buffer.from(stderr));
        child.emit('close', code);
    };
    const spawn = jest.fn((command, args) => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = jest.fn();
        child.stdin = Object.assign(new EventEmitter(), {
            end: jest.fn(() => {
                if (args[2] === '--install') setImmediate(() => respond(child, answers['--install']));
            })
        });
        if (args === PROBE_ARGS) setImmediate(() => respond(child, { stderr: '    java.version = 17.0.12\n    java.home = /usr/lib/jvm/17\n' }));
        else if (args[2] !== '--install' && answers[args[2]]) setImmediate(() => respond(child, answers[args[2]]));
        return child;
    });
    const auth = {
        email: () => 'player@example.com',
        request: jest.fn(async (config) => {
            if (config.path === '/api/loader/access') {
                if (accessAnswer instanceof Error) throw accessAnswer;
                return { data: accessAnswer };
            }
            if (config.path === '/api/loader/agent') return { data: JAR, headers: { 'x-content-sha256': JAR_SHA } };
            throw Object.assign(new Error('HTTP 404'), { response: { status: 404 } });
        })
    };
    const loader = setupRuneliteLoader({
        ipcMain: { handle: () => {} },
        log,
        fs,
        spawn,
        auth,
        alerts: { tokenForLoader: jest.fn(async () => TOKEN), forgetLoaderToken: jest.fn(async () => {}) },
        axios: {},
        microbotDir: dir,
        downloadsDir: path.join(dir, 'loader', 'downloads'),
        agentJar,
        settingsFile: path.join(dir, 'launcher-settings.json'),
        managedJdk: { javaPath: () => path.join(dir, 'jdk', 'bin', 'java'), install: jest.fn() },
        finder: { find: () => null, fromPath: () => null },
        env: { PATH: '/usr/bin', HOME: dir },
        home: dir,
        getWindow: () => null
    });
    const logged = () => [...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls].map((args) => args.join(' ')).join('\n');
    return { loader, spawn, log, logged };
}
