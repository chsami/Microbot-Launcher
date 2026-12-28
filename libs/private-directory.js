const PRIVATE_MODE = 0o700;

/**
 * Creates the launcher's folder, readable only by the user it belongs to: it holds Jagex sign-ins and proxy passwords.
 * An existing folder is tightened too. Windows already keeps a home folder private.
 */
function ensurePrivateDirectory(fs, directory, log, platform = process.platform) {
    fs.mkdirSync(directory, { recursive: true, mode: PRIVATE_MODE });
    if (platform === 'win32') return;
    try {
        if ((fs.statSync(directory).mode & 0o077) !== 0) fs.chmodSync(directory, PRIVATE_MODE);
    } catch (error) {
        log.warn(`Could not make ${directory} private: ${error?.message || error}`);
    }
}

module.exports = { ensurePrivateDirectory };
