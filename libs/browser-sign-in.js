const crypto = require('crypto');
const { launcherColors } = require('./theme-settings');

const DEFAULT_DASHBOARD_URL = 'https://dashboard.microbot.cloud';
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const ORIGINAL_COLORS = { bg: '#0f1115', text: '#c9ced8' };

const escapeHtml = (value) =>
    String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const page = (c, message) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Microbot Launcher</title>
<style>html,body{margin:0;height:100%;background:${c.bg};color:${c.text};font:15px system-ui,sans-serif}body{display:flex;align-items:center;justify-content:center;text-align:center;padding:0 16px}</style>
</head>
<body><p>${escapeHtml(message)}</p></body>
</html>`;

const MESSAGES = {
    done: "You're signed in. You can close this tab and go back to the Microbot Launcher.",
    denied: 'Sign-in cancelled. You can close this tab.'
};

const base64Url = (buffer) => buffer.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

const platformName = (platform) => ({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' })[platform] || platform;

const deviceName = (os) => {
    let host = '';
    try {
        host = String(os.hostname() || '').trim();
    } catch (error) {
        host = '';
    }
    const platform = platformName(process.platform);
    return (host ? `${host.slice(0, 40)} (${platform})` : platform).slice(0, 64);
};

// "Sign in with your browser": opens the dashboard's /launcher-sign-in page with a
// PKCE challenge and a one-off 127.0.0.1 return address, then waits for the
// browser to come back with a code (or a cancel). See Microbot-Api docs/launcher-sign-in.md.
module.exports = function createBrowserSignIn({
    http,
    shell,
    log,
    os = require('os'),
    dashboardUrl,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    colors = launcherColors
}) {
    const baseUrl = (dashboardUrl || process.env.MICROBOT_DASHBOARD_URL || DEFAULT_DASHBOARD_URL).replace(/\/+$/, '');

    return () => {
        const verifier = base64Url(crypto.randomBytes(48));
        const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
        const callbackPath = `/signin/${base64Url(crypto.randomBytes(24))}`;
        let finish = () => {};
        let opened = null;

        const promise = new Promise((resolve) => {
            let done = false;
            let timer = null;
            const server = http.createServer((req, res) => {
                const url = new URL(req.url, 'http://127.0.0.1');
                if (req.method !== 'GET' || url.pathname !== callbackPath || done) {
                    res.writeHead(404);
                    res.end();
                    return;
                }
                const code = url.searchParams.get('code');
                const denied = url.searchParams.get('error') === 'access_denied';
                if (!code && !denied) {
                    res.writeHead(400);
                    res.end();
                    return;
                }
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(page(colors() || ORIGINAL_COLORS, code ? MESSAGES.done : MESSAGES.denied));
                finish(code ? { code, verifier } : { error: 'denied' });
            });

            finish = (result) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                server.close();
                resolve(result);
            };

            server.on('error', (error) => {
                log.warn(`Could not start the browser sign-in: ${error?.message || error}`);
                finish({ error: 'unavailable' });
            });
            server.listen(0, '127.0.0.1', () => {
                if (done) return;
                const target = new URL(`${baseUrl}/launcher-sign-in`);
                target.searchParams.set('return', `http://127.0.0.1:${server.address().port}${callbackPath}`);
                target.searchParams.set('challenge', challenge);
                target.searchParams.set('device', deviceName(os));
                opened = target.toString();
                timer = setTimeout(() => finish({ error: 'timeout' }), timeoutMs);
                Promise.resolve(shell.openExternal(opened)).catch((error) => {
                    log.warn(`Could not open the browser to sign in: ${error?.message || error}`);
                    finish({ error: 'no-browser', url: opened });
                });
            });
        });

        return { promise, cancel: () => finish({ error: 'cancelled' }), url: () => opened };
    };
};

module.exports.deviceName = deviceName;
