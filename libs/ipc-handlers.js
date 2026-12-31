module.exports = async function (deps) {
    const {
        ipcMain,
        axios,
        microbotDir,
        packageJson,
        path,
        log,
        dialog,
        fs,
        projectDir,
        app
    } = deps;

    const url = 'https://microbot.cloud';
    const filestorage = 'https://files.microbot.cloud';

    const { startAuthFlow, startSignUpFlow, signInAfterSignUp, cancelAuthFlow, authFlowRunning } = require(path.join(
        projectDir,
        'libs',
        'oauth-jagex.js'
    ));
    const { removeOldProfiles } = require(path.join(projectDir, 'libs', 'jagex-sign-up.js'));
    void removeOldProfiles(log);
    const {
        listClientJars,
        markClientDownloaded,
        isSafeClientVersion,
        customClientVersion,
        parseClientJar
    } = require(path.join(projectDir, 'libs', 'client-jars.js'));
    const { ensureHwidAgentJar } = require(path.join(projectDir, 'libs', 'hwid-agent.js'));
    const { prepareNightly, nightlyStatus, isCompleteJar } = require(path.join(
        projectDir,
        'libs',
        'nightly-client.js'
    ));
    const { createReleaseFiles, sha256, assertChecksum } = require(path.join(projectDir, 'libs', 'release-files.js'));
    const releaseFiles = createReleaseFiles({ axios, log });
    let nightlyInFlight = null;

    function invalidVersionResult(version) {
        const message = `Invalid client version: ${JSON.stringify(String(version))}`;
        log.error(message);
        return { error: message };
    }

    const runAuthFlow = async (event, start) => {
        const bringLauncherToFront = () => {
            const win = require('electron').BrowserWindow.fromWebContents(event.sender);
            if (!win || win.isDestroyed()) return;
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
        };
        if (authFlowRunning?.()) return { error: 'A Jagex login is already open in your browser.' };
        try {
            const result = await start();
            bringLauncherToFront();
            return result;
        } catch (error) {
            if (error.code === 'CANCELLED') {
                return { cancelled: true };
            }
            log.error(`Error during authentication flow: ${error.message}`);
            bringLauncherToFront();
            return { error: error.message };
        }
    };

    ipcMain.handle('start-auth-flow', (event, proxy) => runAuthFlow(event, () => startAuthFlow({ proxy })));
    ipcMain.handle('start-sign-up', (event, proxyIp) => runAuthFlow(event, () => startSignUpFlow({ proxyIp })));
    ipcMain.handle('sign-in-after-sign-up', () => signInAfterSignUp());
    ipcMain.handle('cancel-auth-flow', () => cancelAuthFlow());

    const propertiesHandler = require(path.join(
        projectDir,
        'libs',
        'properties.js'
    ));
    await propertiesHandler(deps);
    const overwriteCredentialsHandler = require(path.join(
        projectDir,
        'libs',
        'overwrite-credential-properties.js'
    ));
    const launchQueue = deps.launchQueue || require(path.join(projectDir, 'libs', 'launch-queue.js'))();
    const writeCredentials = (account) =>
        overwriteCredentialsHandler.writeCredentialProperties(
            { fs, path, homeDir: require('os').homedir(), settingsFile: path.join(microbotDir, 'launcher-settings.json'), log },
            account
        );
    await overwriteCredentialsHandler({ ...deps, launchQueue });
    const accountLoaderHandler = require(path.join(
        projectDir,
        'libs',
        'accounts-loader.js'
    ));
    await accountLoaderHandler(deps);
    const jarExecutorHandler = require(path.join(
        projectDir,
        'libs',
        'jar-executor.js'
    ));
    const versionCheckedChannels = new Set(['open-client']);
    const versionCheckedIpcMain = new Proxy(ipcMain, {
        get(target, prop) {
            if (prop === 'handle') {
                return (channel, handler) =>
                    target.handle(
                        channel,
                        versionCheckedChannels.has(channel)
                            ? (event, version, ...rest) =>
                                  isSafeClientVersion(version)
                                      ? handler(event, version, ...rest)
                                      : invalidVersionResult(version)
                            : handler
                    );
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
    const jarExecutor = await jarExecutorHandler({ ...deps, ipcMain: versionCheckedIpcMain, launchQueue, writeCredentials });
    const packageVersion = packageJson.version;

    const jagexSession = require(path.join(projectDir, 'libs', 'jagex-session.js'));
    const refreshSession = (writeAccountsToFile, sessionId, proxyIp) =>
        jagexSession.refreshSession({ writeAccountsToFile, log }, sessionId, proxyIp);

    ipcMain.handle('refresh-accounts', async (event, proxy) => {
        try {
            const { writeAccountsToFile } = require(path.join(
                projectDir,
                'libs',
                'oauth-jagex.js'
            ));

            const accountsPath = path.join(microbotDir, 'accounts.json');
            if (!fs.existsSync(accountsPath)) {
                return { error: 'accounts.json does not exist' };
            }

            let accountsData = [];
            try {
                const raw = fs.readFileSync(accountsPath, 'utf8');
                accountsData = JSON.parse(raw);
            } catch (err) {
                log.error('Failed to read accounts.json for refresh:', err.message);
                return { error: 'Failed to read accounts.json' };
            }

            if (!Array.isArray(accountsData) || accountsData.length === 0) {
                return { error: 'No accounts found to refresh' };
            }

            // a session logged in without a proxy refreshes through the account's own saved proxy when it has one, so Jagex
            // never sees the real IP of an account the launcher shows behind a proxy
            let properties = {};
            try {
                const propertiesPath = path.join(microbotDir, 'resource_versions.json');
                if (fs.existsSync(propertiesPath)) properties = JSON.parse(fs.readFileSync(propertiesPath, 'utf8')) || {};
            } catch (err) {
                // the message of a JSON error can quote the file, which holds proxy logins
                log.warn(`Could not read the saved proxies for refresh (${err.name}).`);
            }
            const proxyChoices = require(path.join(projectDir, 'libs', 'proxy-choices.js'))({ fs, path, microbotDir });
            const viewed = proxyChoices.withLaunchProxies(accountsData, properties);

            // the login proxy, else the account's own saved proxy, else (older accounts) the proxy the launcher shows;
            // null when the account's saved proxy was removed: that session is not refreshed from the real IP
            // One refresh per Jagex session, through: the login proxy of any of its characters, else a character's own
            // saved proxy, else (older accounts) the proxy the launcher shows. A session with a character whose saved
            // proxy was removed is not refreshed rather than refreshed from the real IP.
            const sessions = new Map();
            for (const account of viewed) {
                if (!account?.sessionId) continue;
                if (!sessions.has(account.sessionId)) sessions.set(account.sessionId, []);
                sessions.get(account.sessionId).push(account);
            }
            if (sessions.size === 0) {
                return { error: 'No sessionId found in accounts.json' };
            }
            const text = (value) => (typeof value === 'string' ? value.trim() : '');
            const sessionProxy = (characters) => {
                const login = characters.map((account) => text(account.proxyIp)).find(Boolean);
                if (login) return login;
                if (characters.some((account) => text(account.launchProxy) === 'missing')) return null;
                const own = characters.map((account) => text(account.launchProxy)).find((launch) => launch && launch !== 'none');
                if (own) return own;
                const first = characters[0];
                return (text(first.launchProxy) || typeof first.proxyIp === 'string') ? '' : proxy?.proxyIp;
            };

            let failedSessions = 0;
            const skippedNames = [];
            let skippedSessions = 0;
            for (const [sessionId, characters] of sessions) {
                const proxyIp = sessionProxy(characters);
                if (proxyIp === null) {
                    skippedSessions++;
                    characters
                        .filter((account) => text(account.launchProxy) === 'missing')
                        .forEach((account) => skippedNames.push(text(account.displayName) || 'a Jagex account'));
                    continue;
                }
                const status = await refreshSession(writeAccountsToFile, sessionId, proxyIp);
                if (!status || !status.ok) {
                    failedSessions++;
                }
            }
            const refreshed = sessions.size - skippedSessions;
            const warnings = [];
            if (failedSessions > 0) {
                warnings.push(`${failedSessions} of ${refreshed} Jagex session(s) could not be refreshed (expired or proxy unreachable?). Please log in again with those accounts.`);
            }
            if (skippedSessions > 0) {
                warnings.push(`Not refreshed because their proxy was removed: ${skippedNames.join(', ')}. Pick a proxy for them, then refresh again.`);
            }
            const warning = warnings.length ? warnings.join(' ') : undefined;
            if (failedSessions + skippedSessions === sessions.size) {
                return { error: warning, failedSessions, skippedSessions };
            }

            // Re-read accounts after refresh
            try {
                const updatedRaw = fs.readFileSync(accountsPath, 'utf8');
                const updatedAccounts = JSON.parse(updatedRaw);
                return {
                    success: true,
                    accounts: Array.isArray(updatedAccounts) ? proxyChoices.withLaunchProxies(updatedAccounts, properties) : updatedAccounts,
                    failedSessions,
                    skippedSessions,
                    warning
                };
            } catch (err) {
                log.error('Failed to read updated accounts.json after refresh:', err.message);
                return { success: true, failedSessions, warning };
            }
        } catch (error) {
            log.error('Error refreshing accounts:', error.message);
            return { error: error.message };
        }
    });

    async function downloadClient(version, send = () => {}) {
        if (!isSafeClientVersion(version)) {
            return invalidVersionResult(version);
        }
        const name = `microbot-${version}.jar`;
        const filePath = path.join(microbotDir, name);
        const partialPath = `${filePath}.part`;
        try {
            send({
                percent: 90,
                status: 'Downloading Microbot-' + version + ''
            });
            if (fs.existsSync(filePath)) {
                return { success: true, path: filePath };
            }
            const download = async (url, checksum) => {
                const response = await axios({
                    method: 'get',
                    url: url,
                    responseType: 'arraybuffer',
                    onDownloadProgress: (progressEvent) => {
                        if (progressEvent.total) {
                            const progress = (
                                (progressEvent.loaded * 100) /
                                progressEvent.total
                            ).toFixed(2);
                            // Scale from 10% to 90% for download progress
                            let currentPercent = (10 + progress * 0.8).toFixed(2);
                            send({
                                percent: currentPercent,
                                status: `Downloading client ${version}... (${progress}%)`
                            });
                        } else {
                            // Fallback
                            const downloadedMB = (
                                progressEvent.loaded /
                                (1024 * 1024)
                            ).toFixed(1);
                            send({
                                percent: 50,
                                status: `Downloading client ${version}... (${downloadedMB}MB)`
                            });
                        }
                    }
                });
                const body = Buffer.from(response.data);
                assertChecksum(sha256(body), checksum, name);
                return body;
            };
            const data = await releaseFiles.fetchReleaseFile({
                tag: version,
                name,
                serverUrl: `${filestorage}/releases/microbot/stable/${name}`,
                download
            });
            fs.writeFileSync(partialPath, data);
            fs.renameSync(partialPath, filePath);
            try {
                markClientDownloaded(fs, microbotDir, version);
            } catch (markError) {
                log.error(`Failed to record downloaded client ${version}: ${markError.message}`);
            }
            await ensureHwidAgentJar({ axios, fs, log, microbotDir, filestorage, version, releaseFiles });
            send({
                percent: 100,
                status: 'Completed!'
            });
            return { success: true, path: filePath };
        } catch (error) {
            try {
                fs.rmSync(partialPath, { force: true });
            } catch (_) {}
            log.error(`Error downloading client ${version}:`, error);
            return { error: error.message };
        }
    }

    ipcMain.handle('download-client', async (event, version) =>
        downloadClient(version, (progress) => event.sender.send('progress', progress))
    );

    function prepareNightlyOnce(progress = () => {}) {
        if (!nightlyInFlight) {
            nightlyInFlight = prepareNightly({
                axios,
                fs,
                log,
                microbotDir,
                filestorage,
                releaseFiles,
                progress
            }).finally(() => {
                nightlyInFlight = null;
            });
        }
        return nightlyInFlight;
    }

    ipcMain.handle('prepare-nightly', async (event) =>
        prepareNightlyOnce((percent, status) => {
            if (!event.sender.isDestroyed()) event.sender.send('progress', { percent, status });
        })
    );

    ipcMain.handle('nightly-status', async (event, checkRemote) =>
        nightlyStatus({ axios, fs, log, microbotDir, filestorage, checkRemote: checkRemote === true })
    );

    ipcMain.handle('fetch-launcher-version', async () => {
        try {
            const response = await axios.get(url + '/api/version/launcher');
            return response.data;
        } catch (error) {
            log.error(`Error fetching launcher version: ${error}`);
            return { error: error.message };
        }
    });

    ipcMain.handle('fetch-client-version', async () => {
        try {
            const response = await axios.get(url + '/api/version/client');
            return response.data;
        } catch (error) {
            log.error(`Error fetching client version: ${error}`);
            return { error: error.message };
        }
    });

    ipcMain.handle('client-exists', async (event, version) => {
        if (!isSafeClientVersion(version)) {
            invalidVersionResult(version);
            return false;
        }
        try {
            const filePath = path.join(microbotDir, `microbot-${version}.jar`);
            log.info(filePath);
            if (!version.startsWith('nightly-') && fs.existsSync(filePath)) {
                ensureHwidAgentJar({ axios, fs, log, microbotDir, filestorage, version, releaseFiles }).catch((error) =>
                    log.warn(`HWID agent ensure failed (${version}): ${error.message}`)
                );
            }
            return fs.existsSync(filePath);
        } catch (error) {
            log.error(`Error checking if client exists: ${error}`);
            return { error: error.message };
        }
    });

    ipcMain.handle('list-jars', async () => {
        try {
            return listClientJars(fs, microbotDir).map((entry) => entry.file);
        } catch (error) {
            log.error(`Unable to scan directory: ${error}`);
            return [];
        }
    });

    ipcMain.handle('list-client-jars', async (event, latestVersion) => {
        try {
            return listClientJars(fs, microbotDir, latestVersion);
        } catch (error) {
            log.error(`Unable to scan directory: ${error}`);
            return [];
        }
    });

    ipcMain.handle('load-custom-client-jar', async () => {
        if (!dialog || typeof dialog.showOpenDialog !== 'function') {
            return { error: 'The file picker is not available.' };
        }
        let selection;
        try {
            const warning = await dialog.showMessageBox({
                type: 'warning',
                title: 'Load a custom client JAR',
                message: 'Only load a client you built yourself.',
                detail: 'The client you load gets your account login, just like the official one. Never load a JAR someone sent you: that is how accounts get stolen.',
                buttons: ['Cancel', 'Choose JAR'],
                defaultId: 0,
                cancelId: 0,
                noLink: true
            });
            if (warning?.response !== 1) {
                return { canceled: true };
            }
            selection = await dialog.showOpenDialog({
                title: 'Load a custom client JAR',
                properties: ['openFile'],
                filters: [{ name: 'Client JAR', extensions: ['jar'] }]
            });
        } catch (error) {
            log.error(`Could not open the custom JAR picker: ${error.message}`);
            return { error: error.message };
        }
        if (!selection || selection.canceled || !selection.filePaths?.length) {
            return { canceled: true };
        }
        const source = selection.filePaths[0];
        if (path.extname(source).toLowerCase() !== '.jar') {
            return { error: 'Choose a .jar file.' };
        }
        const version = customClientVersion(source);
        if (!version) {
            return { error: 'That file name cannot be used for a custom client.' };
        }
        try {
            if (!fs.statSync(source).isFile()) {
                return { error: 'Choose a .jar file.' };
            }
            if (!isCompleteJar(fs, source)) {
                return { error: 'That file is not a complete JAR.' };
            }
            fs.mkdirSync(microbotDir, { recursive: true });
            const target = path.join(microbotDir, `microbot-${version}.jar`);
            if (path.resolve(source) !== path.resolve(target)) {
                const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
                try {
                    fs.copyFileSync(source, temporary);
                    fs.renameSync(temporary, target);
                } catch (error) {
                    try {
                        fs.rmSync(temporary, { force: true });
                    } catch (_) {}
                    if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) {
                        return { error: 'Close any client using this custom JAR, then try again.' };
                    }
                    throw error;
                }
            }
            log.info(`Loaded custom client ${source} as ${path.basename(target)}`);
            return { success: true, file: path.basename(target), version };
        } catch (error) {
            log.error(`Could not load custom client ${source}: ${error.message}`);
            return { error: error.message };
        }
    });

    ipcMain.handle('remove-custom-client-jar', async (event, version) => {
        if (!isSafeClientVersion(version)) {
            return invalidVersionResult(version);
        }
        const entry = parseClientJar(`microbot-${version}.jar`);
        if (!entry || entry.kind !== 'custom') {
            return { error: 'Only custom client JARs can be removed.' };
        }
        const filePath = path.join(microbotDir, entry.file);
        try {
            if (!fs.statSync(filePath).isFile()) {
                return { error: 'Custom client JAR not found.' };
            }
        } catch (error) {
            if (error.code === 'ENOENT') {
                return { error: 'Custom client JAR not found.' };
            }
            log.error(`Could not inspect custom client ${filePath}: ${error.message}`);
            return { error: error.message };
        }
        try {
            fs.rmSync(filePath);
            log.info(`Removed custom client ${entry.file}`);
            return { success: true, version, file: entry.file };
        } catch (error) {
            if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) {
                return { error: 'Close any client using this custom JAR, then try again.' };
            }
            log.error(`Could not remove custom client ${filePath}: ${error.message}`);
            return { error: error.message };
        }
    });

    const profiles = require(path.join(projectDir, 'libs', 'launcher-profiles.js'))({
        fs,
        path,
        microbotDir,
        homeDir: process.env.USERPROFILE || process.env.HOME,
        log
    });

    ipcMain.handle('list-profiles', async () => profiles.names());
    ipcMain.handle('list-profile-details', async () => profiles.details());
    ipcMain.handle('create-profile', async (event, name) => profiles.create(name));
    ipcMain.handle('rename-profile', async (event, from, to) => profiles.rename(from, to));
    ipcMain.handle('delete-profile', async (event, name) => profiles.remove(name));

    ipcMain.handle('launcher-version', async () => {
        return packageVersion;
    });

    ipcMain.handle('log-error', async (event, message) => {
        log.error(message);
    });

    ipcMain.handle('error-alert', async (event, message) => {
        try {
            const result = await dialog.showMessageBox({
                type: 'error',
                title: 'Error',
                message: message
            });
            return result;
        } catch (error) {
            log.error(`Error showing error alert: ${error}`);
            return { error: error.message };
        }
    });

    /**
     * Show a confirmation dialog with the given message and options
     * @param {string} message - The message to display in the dialog
     * @param {string} [defaultTitle="Confirm"] - The title of the dialog
     * @param {string} [yesButton="Yes"] - The text for the "Yes" button
     * @param {string} [noButton="No"] - The text for the "No" button
     */
    ipcMain.handle(
        'show-confirmation-dialog',
        async (
            event,
            message,
            detail,
            defaultTitle = 'Confirm',
            yesButton = 'Yes',
            noButton = 'No',
            options = {}
        ) => {
            try {
                const dialogOptions = {
                    type: options?.type || 'warning',
                    title: defaultTitle,
                    message: message,
                    detail: detail,
                    buttons: [yesButton, noButton],
                    defaultId:
                        typeof options?.defaultId === 'number'
                            ? options.defaultId
                            : 1,
                    cancelId:
                        typeof options?.cancelId === 'number'
                            ? options.cancelId
                            : 1,
                    noLink: false
                };

                const confirmIndex =
                    typeof options?.confirmIndex === 'number'
                        ? options.confirmIndex
                        : 0;

                const result = await dialog.showMessageBox(dialogOptions);
                return result.response === confirmIndex; // Return true if confirm button is clicked
            } catch (error) {
                log.error(`Error showing confirmation dialog: ${error}`);
                return { error: error.message };
            }
        }
    );

    /**
     * Cleans up unused client jar files in the microbotDir that haven't been used
     * in the past 3 days, except for the latest version which is always kept.
     * Uses a JSON file to track the last used timestamps for each version.
     * @param {string} latestVersion - The latest version string to exclude from deletion.
     * @returns {Object} Result object with success status or error message.
     */
    ipcMain.handle(
        'cleanup-unused-clients-jar',
        async (event, latestVersion) => {
            const { cleanupUnusedClientsJar } = require(path.join(
                projectDir,
                'libs',
                'dir-module.js'
            ));
            return await cleanupUnusedClientsJar(latestVersion);
        }
    );

    /**
     * Updates the last used timestamp for a specific client version.
     * @param {string} version - The client version to update.
     * @returns {Object} Result object indicating success or failure.
     */
    ipcMain.handle('update-client-jar-ttl', async (event, version) => {
        const { updateClientJarTTL } = require(path.join(
            projectDir,
            'libs',
            'dir-module.js'
        ));
        return await updateClientJarTTL(version);
    });

    const { updateClientJarTTL } = require(path.join(projectDir, 'libs', 'dir-module.js'));
    return require(path.join(projectDir, 'libs', 'profile-launcher.js'))({
        fs,
        path,
        log,
        microbotDir,
        launch: jarExecutor.launch,
        launchQueue,
        writeCredentials,
        isSafeClientVersion,
        downloadClient: (version) => downloadClient(version),
        prepareNightly: () => prepareNightlyOnce(),
        fetchLatestVersion: async () => (await axios.get(url + '/api/version/client')).data,
        recordClientUse: async (version) => {
            const result = await updateClientJarTTL(version);
            if (result?.error) throw new Error(result.error);
        },
        proxyChoices: require(path.join(projectDir, 'libs', 'proxy-choices.js'))({ fs, path, microbotDir }),
        listProfiles: () => profiles.names(),
        listVersions: () =>
            listClientJars(fs, microbotDir)
                .filter((entry) => entry.kind === 'official')
                .map((entry) => entry.version)
    });
};
