const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    agentSupportsProxy,
    proxyParts,
    writeLaunchProxy,
    handoffFile
} = require('../libs/launch-proxy');

describe('handing a proxy to the Microbot agent in RuneLite', () => {
    let dir;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-proxy-'));
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    test('only agents from 0.7.0 read the handoff', () => {
        expect(agentSupportsProxy('0.7.0')).toBe(true);
        expect(agentSupportsProxy('0.12.1')).toBe(true);
        expect(agentSupportsProxy('1.0.0')).toBe(true);
        expect(agentSupportsProxy('0.6.9')).toBe(false);
        expect(agentSupportsProxy('')).toBe(false);
        expect(agentSupportsProxy(undefined)).toBe(false);
    });

    test('every saved proxy format becomes host, port and login', () => {
        expect(proxyParts('203.0.113.7:1080')).toEqual({
            host: '203.0.113.7',
            port: 1080,
            username: '',
            password: ''
        });
        expect(proxyParts('203.0.113.7:1080:ana:s3cr:et')).toEqual({
            host: '203.0.113.7',
            port: 1080,
            username: 'ana',
            password: 's3cr:et'
        });
        expect(
            proxyParts('socks5://ana:p%40ss@proxy.example.net:9050')
        ).toEqual({
            host: 'proxy.example.net',
            port: 9050,
            username: 'ana',
            password: 'p@ss'
        });
        expect(proxyParts('ana:pass@203.0.113.7:1080')).toEqual({
            host: '203.0.113.7',
            port: 1080,
            username: 'ana',
            password: 'pass'
        });
        expect(proxyParts('http://203.0.113.7:3128')).toBeNull();
        expect(proxyParts('203.0.113.7:99999')).toBeNull();
        expect(proxyParts('')).toBeNull();
    });

    test('the handoff is owner-only and goes away when no proxy is chosen', () => {
        const written = writeLaunchProxy({
            fs,
            microbotDir: dir,
            address: '203.0.113.7:1080:ana:s3cret',
            now: 1764430000000
        });
        expect(written).toEqual({ ok: true, proxy: '203.0.113.7:1080' });
        const file = handoffFile(dir);
        expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
            host: '203.0.113.7',
            port: 1080,
            username: 'ana',
            password: 's3cret',
            writtenAt: 1764430000000
        });
        if (process.platform !== 'win32')
            expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        expect(writeLaunchProxy({ fs, microbotDir: dir, address: '' })).toEqual(
            { ok: true, proxy: null }
        );
        expect(fs.existsSync(file)).toBe(false);
        expect(
            writeLaunchProxy({
                fs,
                microbotDir: dir,
                address: 'http://203.0.113.7:3128'
            })
        ).toEqual({ ok: false, reason: 'invalid' });
        expect(fs.existsSync(file)).toBe(false);
    });

    test('a proxy without a login carries no login fields', () => {
        writeLaunchProxy({
            fs,
            microbotDir: dir,
            address: 'proxy.example.net:1080',
            now: 1
        });
        expect(JSON.parse(fs.readFileSync(handoffFile(dir), 'utf8'))).toEqual({
            host: 'proxy.example.net',
            port: 1080,
            writtenAt: 1
        });
    });
});
