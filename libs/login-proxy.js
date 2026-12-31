const { RequestError, Server } = require('proxy-chain');
const { HttpsProxyAgent } = require('https-proxy-agent');

const DEFAULT_SCHEME = 'socks5';
const SUPPORTED_PROTOCOLS = ['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'];
const REMOTE_DNS_PROTOCOLS = { 'socks4:': 'socks4a:', 'socks5:': 'socks5h:' };

function toProxyUri(raw) {
    if (typeof raw !== 'string' || raw.trim() === '') return null;
    raw = raw.trim();
    if (raw.includes('://')) return raw;

    const parts = raw.split(':');
    if (parts.length === 2) {
        const [host, port] = parts;
        return `${DEFAULT_SCHEME}://${host}:${port}`;
    }
    if (parts.length >= 4) {
        const [host, port, user] = parts;
        const pass = parts.slice(3).join(':');
        return `${DEFAULT_SCHEME}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
    }
    return `${DEFAULT_SCHEME}://${raw}`;
}

function toUpstreamProxyUrl(proxyUri) {
    let url;
    try {
        url = new URL(proxyUri);
    } catch {
        throw new Error('The proxy address is not valid.');
    }
    if (!SUPPORTED_PROTOCOLS.includes(url.protocol)) {
        throw new Error(`Unsupported proxy type "${url.protocol.slice(0, -1)}".`);
    }
    if (REMOTE_DNS_PROTOCOLS[url.protocol]) url.protocol = REMOTE_DNS_PROTOCOLS[url.protocol];
    return url.href;
}

function answerWith(handler, request) {
    return new Promise((resolve, reject) => {
        const answer = { statusCode: 200, headers: {}, body: '' };
        const url = new URL(request.url, 'http://localhost');
        const req = Object.assign(request, { url: url.pathname + url.search });
        const res = {
            writeHead(statusCode, headers = {}) {
                Object.assign(answer, { statusCode, headers });
                return res;
            },
            end(body = '') {
                resolve({ ...answer, body });
            }
        };
        Promise.resolve(handler(req, res)).catch(reject);
    });
}

const isLoopback = (hostname) => /^(localhost|.+\.localhost|127\..+|0\.0\.0\.0|\[?::1?\]?)$/i.test(hostname);

async function startLoginProxy(proxyUri, onLocalhost) {
    const upstreamProxyUrl = toUpstreamProxyUrl(proxyUri);
    const server = new Server({
        host: '127.0.0.1',
        port: 0,
        prepareRequestFunction: ({ request, hostname, port, isHttp }) => {
            if (!onLocalhost || !isLoopback(hostname)) return { upstreamProxyUrl };
            if (!isHttp || hostname !== 'localhost' || Number(port) !== 80) throw new RequestError('Not available', 403);
            return { customResponseFunction: () => answerWith(onLocalhost, request) };
        }
    });
    await server.listen();
    const url = `http://127.0.0.1:${server.port}`;
    const agent = new HttpsProxyAgent(url);
    return {
        url,
        httpOptions: { httpAgent: agent, httpsAgent: agent, proxy: false },
        close: () => server.close(true)
    };
}

module.exports = { toProxyUri, startLoginProxy };
