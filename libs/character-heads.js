const path = require('path');

const FOLDER = 'heads';
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_BYTES = 256 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

module.exports = function setupCharacterHeads({ fs, log, microbotDir }) {
    const fileOf = (accountId) => (ACCOUNT_ID.test(accountId) ? path.join(microbotDir, FOLDER, `${accountId}.png`) : null);
    const known = new Map();

    const headOf = (accountId) => {
        const file = fileOf(accountId);
        if (!file) return null;
        try {
            const stats = fs.lstatSync(file);
            if (!stats.isFile() || stats.size > MAX_BYTES) return null;
            const version = `${stats.mtimeMs} ${stats.size}`;
            if (known.get(accountId)?.version === version) return known.get(accountId).head;
            const bytes = fs.readFileSync(file);
            const head = bytes.subarray(0, PNG.length).equals(PNG) ? `data:image/png;base64,${bytes.toString('base64')}` : null;
            known.set(accountId, { version, head });
            return head;
        } catch (error) {
            if (error?.code !== 'ENOENT') log.warn(`Could not read the picture of a character: ${error?.code || error?.message || error}`);
            return null;
        }
    };

    const remove = (accountIds) => {
        for (const accountId of accountIds) {
            const file = fileOf(accountId);
            known.delete(accountId);
            try {
                if (file) fs.rmSync(file, { force: true });
            } catch (error) {
                log.warn(`Could not remove the picture of a character: ${error?.code || error?.message || error}`);
            }
        }
    };

    return { headOf, remove };
};
