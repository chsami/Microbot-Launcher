const path = require('path');
const { promisify } = require('util');
const zlib = require('zlib');
const { countLines } = require('./mouse-recorder-data');
const { addCounts } = require('../mouse-style-progress');

const gunzip = promisify(zlib.gunzip);
const TIMEOUT_MS = 60000;
const MAX_BYTES = 64 * 1024 * 1024;
const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/**
 * How much each recorded style already holds, over all its recordings and from any PC. The API doesn't know, so every
 * recording is read once and only its counts are kept in the file.
 */
module.exports = function createStyleCounts({ fs, log, auth, file, profilesPath, sessionsPath }) {
    let known = null;
    let filling = Promise.resolve(false);

    const read = () => {
        try {
            const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (kept && typeof kept === 'object' && !Array.isArray(kept)) return kept;
        } catch (_) {}
        return {};
    };

    const keep = () => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(known), { mode: 0o600 });
    };

    const sessionsOf = async (style) => {
        const sessions = [];
        for (let page = 1; page <= MAX_PAGES; page++) {
            const { data } = await auth.request({
                method: 'get',
                path: `${profilesPath}/${style.id}/sessions?page=${page}&pageSize=${PAGE_SIZE}`,
                timeout: TIMEOUT_MS
            });
            const items = data?.value?.items ?? data?.items ?? [];
            sessions.push(...items.filter(({ id, parts }) => ID.test(String(id)) && parts > 0));
            if (items.length < PAGE_SIZE) break;
        }
        return sessions;
    };

    const countSession = async ({ id, parts }) => {
        const key = `${id}:${parts}`;
        if (known[key]) return known[key];
        const { data } = await auth.request({
            method: 'get',
            path: `${sessionsPath}/${id}/file`,
            responseType: 'arraybuffer',
            maxContentLength: MAX_BYTES,
            timeout: TIMEOUT_MS
        });
        known[key] = countLines((await gunzip(Buffer.from(data), { maxOutputLength: MAX_BYTES * 8 })).toString('utf8'));
        keep();
        return known[key];
    };

    const fillAll = async (styles) => {
        known = known || read();
        let changed = false;
        for (const style of styles) {
            if (!style.recorded || !style.recordings) continue;
            try {
                let sum = addCounts();
                for (const session of await sessionsOf(style)) sum = addCounts(sum, await countSession(session));
                style.counts = sum;
                changed = true;
            } catch (e) {
                log.warn(`Could not count what is in a mouse style: ${e?.message || e}`);
            }
        }
        return changed;
    };

    return {
        /** Sets `counts` on the styles, one call after the other. Resolves to whether any was set. */
        fill: (styles) => {
            filling = filling.then(() => fillAll(styles));
            return filling;
        }
    };
};
