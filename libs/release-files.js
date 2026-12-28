const crypto = require('crypto');

/**
 * Proves that a client file is ours. The release workflows attach every jar to a GitHub release before they copy it to
 * the download server, and GitHub keeps a SHA-256 of each attached file. So a file changed on the download server is
 * noticed here, and the same file is then taken from GitHub itself.
 */
const REPOSITORY = 'chsami/Microbot';
const NIGHTLY_TAG = 'nightly';
const REQUEST_TIMEOUT_MS = 15000;
const REMEMBER_MS = 10 * 60 * 1000;
const DIGEST = /^sha256:([0-9a-f]{64})$/i;

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

/** Settles once the file is closed: Windows can't rename, replace or fully delete a file that is still open. */
function sha256OfFile(fs, file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        let failure = null;
        fs.createReadStream(file)
            .on('error', (error) => {
                failure = error;
            })
            .on('data', (chunk) => hash.update(chunk))
            .on('close', () => (failure ? reject(failure) : resolve(hash.digest('hex'))));
    });
}

const githubUrl = (tag, name) =>
    `https://github.com/${REPOSITORY}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;

function assertChecksum(actual, expected, name) {
    if (expected && actual !== expected) throw new Error(`${name} does not match its release on GitHub`);
}

function createReleaseFiles({ axios, log, now = Date.now }) {
    const remembered = new Map();

    /** File name -> SHA-256, or null for a file GitHub has no checksum of. An unknown release has no files. */
    const releaseChecksums = async (tag) => {
        const known = remembered.get(tag);
        if (known && now() - known.at < REMEMBER_MS) return known.checksums;
        const checksums = new Map();
        try {
            const { data } = await axios.get(
                `https://api.github.com/repos/${REPOSITORY}/releases/tags/${encodeURIComponent(tag)}`,
                { timeout: REQUEST_TIMEOUT_MS, headers: { Accept: 'application/vnd.github+json' } }
            );
            if (!Array.isArray(data?.assets)) throw new Error('unexpected answer');
            for (const asset of data.assets) {
                checksums.set(asset.name, DIGEST.exec(asset.digest || '')?.[1].toLowerCase() || null);
            }
        } catch (error) {
            if (error?.response?.status !== 404) throw error;
        }
        // The nightly release is replaced every night under the same name.
        if (tag !== NIGHTLY_TAG) remembered.set(tag, { at: now(), checksums });
        return checksums;
    };

    /**
     * Runs download(url, checksum) for the download server, and for GitHub when that file can't be proven to be ours.
     * download must fail when the checksum doesn't match. The checksum is null only for a download from GitHub.
     */
    const fetchReleaseFile = async ({ tag, name, serverUrl, download }) => {
        let checksum = null;
        try {
            const checksums = await releaseChecksums(tag);
            if (!checksums.has(name)) throw Object.assign(new Error(`${name} is not in release ${tag} on GitHub`), { notReleased: true });
            checksum = checksums.get(name);
        } catch (error) {
            if (error.notReleased) throw error;
            log.warn(`Could not read the checksum of ${name}, downloading it from GitHub: ${error.message}`);
        }
        if (checksum) {
            try {
                return await download(serverUrl, checksum);
            } catch (error) {
                log.warn(`Could not use ${serverUrl}, downloading it from GitHub: ${error.message}`);
            }
        }
        return download(githubUrl(tag, name), checksum);
    };

    return { fetchReleaseFile };
}

module.exports = { NIGHTLY_TAG, createReleaseFiles, githubUrl, sha256, sha256OfFile, assertChecksum };
