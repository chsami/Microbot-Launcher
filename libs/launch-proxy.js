const path = require('path');
const { toProxyUri } = require('./login-proxy.js');

const FILE = 'launch-proxy.json';
const MIN_AGENT = [0, 7, 0];
const SOCKS = ['socks:', 'socks5:', 'socks5h:'];

function agentSupportsProxy(version) {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version || ''));
    if (!match) return false;
    for (let i = 0; i < 3; i++) {
        const part = Number(match[i + 1]);
        if (part !== MIN_AGENT[i]) return part > MIN_AGENT[i];
    }
    return true;
}

function proxyParts(address) {
    const uri = toProxyUri(address);
    if (!uri) return null;
    let url;
    try {
        url = new URL(uri);
    } catch (error) {
        return null;
    }
    const port = Number(url.port);
    if (
        !SOCKS.includes(url.protocol) ||
        !url.hostname ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    )
        return null;
    let username = '';
    let password = '';
    try {
        username = decodeURIComponent(url.username);
        password = decodeURIComponent(url.password);
    } catch (error) {
        return null;
    }
    return { host: url.hostname, port, username, password };
}

function handoffFile(microbotDir) {
    return path.join(microbotDir, 'loader', FILE);
}

function writeLaunchProxy({ fs, microbotDir, address, now = Date.now() }) {
    const file = handoffFile(microbotDir);
    if (!address) {
        fs.rmSync(file, { force: true });
        return { ok: true, proxy: null };
    }
    const parts = proxyParts(address);
    if (!parts) return { ok: false, reason: 'invalid' };
    const body = { host: parts.host, port: parts.port, writtenAt: now };
    if (parts.username) {
        body.username = parts.username;
        body.password = parts.password;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    return { ok: true, proxy: `${parts.host}:${parts.port}` };
}

module.exports = {
    FILE,
    agentSupportsProxy,
    proxyParts,
    handoffFile,
    writeLaunchProxy
};
