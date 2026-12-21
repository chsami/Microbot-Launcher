const crypto = require('crypto');
const http = require('http');
const createBrowserSignIn = require('../libs/browser-sign-in');

const get = (url, method = 'GET') =>
    new Promise((resolve, reject) => {
        http.request(url, { method }, (res) => {
            let body = '';
            res.on('data', (chunk) => (body += chunk));
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject).end();
    });

const s256 = (verifier) =>
    crypto.createHash('sha256').update(verifier).digest('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

describe('browser-sign-in', () => {
    const log = { warn: jest.fn() };
    const os = { hostname: () => 'GAMING-PC' };
    let shell;
    let opened;

    beforeEach(() => {
        opened = new Promise((resolve) => {
            shell = { openExternal: jest.fn((url) => { resolve(url); return Promise.resolve(); }) };
        });
    });

    const start = (options = {}) =>
        createBrowserSignIn({ http, shell, log, os, dashboardUrl: 'https://dashboard.test/', colors: () => null, ...options })();

    test('opens the dashboard page with a loopback return, an S256 challenge and the PC name, and resolves with the code', async () => {
        const flow = start();

        const target = new URL(await opened);
        expect(target.origin + target.pathname).toBe('https://dashboard.test/launcher-sign-in');
        const returnUrl = target.searchParams.get('return');
        expect(returnUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/signin\/[A-Za-z0-9_-]{32}$/);
        expect(target.searchParams.get('challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(target.searchParams.get('device')).toMatch(/^GAMING-PC \(.+\)$/);

        const origin = new URL(returnUrl).origin;
        const ignored = await Promise.all([
            get(`${origin}/other?code=x`),
            get(`${origin}/signin/${'A'.repeat(32)}?code=forged`),
            get(`${returnUrl}?code=forged`, 'POST'),
            get(returnUrl),
        ]);
        const response = await get(`${returnUrl}?code=mbls_abc`);

        expect(ignored.map((r) => r.status)).toEqual([404, 404, 404, 400]);
        expect(response.status).toBe(200);
        expect(response.body).toContain('Almost done');
        const result = await flow.promise;
        expect(result.code).toBe('mbls_abc');
        expect(s256(result.verifier)).toBe(target.searchParams.get('challenge'));
        expect(result.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    });

    test('a cancel in the browser resolves as denied', async () => {
        const flow = start();
        const returnUrl = new URL(await opened).searchParams.get('return');

        const response = await get(`${returnUrl}?error=access_denied`);

        expect(response.body).toContain('Sign-in cancelled');
        await expect(flow.promise).resolves.toEqual({ error: 'denied' });
    });

    test('cancel in the launcher stops listening', async () => {
        const flow = start();
        const returnUrl = new URL(await opened).searchParams.get('return');

        flow.cancel();

        await expect(flow.promise).resolves.toEqual({ error: 'cancelled' });
        await expect(get(`${returnUrl}?code=late`)).rejects.toThrow();
    });

    test('gives up after the timeout', async () => {
        const flow = start({ timeoutMs: 20 });
        await opened;
        await expect(flow.promise).resolves.toEqual({ error: 'timeout' });
    });

    test('no browser: keeps waiting so the link can be opened by hand', async () => {
        shell = { openExternal: jest.fn(() => Promise.reject(new Error('no handler'))) };
        const flow = start();
        await new Promise((resolve) => setTimeout(resolve, 20));
        const link = new URL(flow.url());
        expect(link.origin + link.pathname).toBe('https://dashboard.test/launcher-sign-in');
        await get(`${link.searchParams.get('return')}?code=mbls_late`);
        await expect(flow.promise).resolves.toMatchObject({ code: 'mbls_late' });
    });

    test('the device name is capped and falls back to the platform', () => {
        expect(createBrowserSignIn.deviceName({ hostname: () => 'x'.repeat(100) }).length).toBeLessThanOrEqual(64);
        expect(createBrowserSignIn.deviceName({ hostname: () => { throw new Error('no'); } })).not.toBe('');
    });
});
