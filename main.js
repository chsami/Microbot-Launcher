const { app, BrowserWindow, dialog, shell, nativeImage, clipboard, safeStorage, session, Tray, Menu, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const https = require('https');
const { autoUpdater } = require('electron-updater');
const log = require('electron-log');
const { ipcMain } = require('electron');
const AdmZip = require('adm-zip');
const packageJson = require(path.join(__dirname, 'package.json'));
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const windowGuard = require(path.join(__dirname, 'libs', 'window-guard.js'));
const { microbotDir, openLocation } = require(path.join(
    __dirname,
    'libs',
    'dir-module.js'
));

process.on('uncaughtException', (error) => {
    log.error('Uncaught Exception:', error);
});

let mainWindow = null;
let remoteStart = null;
let mouseRecorder = null;

// Ensure the .microbot directory exists
require(path.join(__dirname, 'libs', 'private-directory.js')).ensurePrivateDirectory(fs, microbotDir, log);

const background = require(path.join(__dirname, 'libs', 'background-mode.js'))({
    app,
    ipcMain,
    Tray,
    Menu,
    nativeImage,
    Notification,
    log,
    fs,
    settingsFile: path.join(microbotDir, 'launcher-settings.json'),
    iconPath: path.join(__dirname, 'images', 'microbot_transparent.png'),
    getWindow: () => mainWindow
});

async function loadLibraries() {
    log.info('Loading libraries...');

    const ipcHandlersPath = path.join(__dirname, 'libs', 'ipc-handlers.js');

    try {
        log.info('Requiring ipc-handlers...');
        const handler = require(ipcHandlersPath);
        const deps = {
            AdmZip: AdmZip,
            axios: axios,
            ipcMain: ipcMain,
            microbotDir: microbotDir,
            packageJson: packageJson,
            path: path,
            log: log,
            spawn: spawn,
            dialog: dialog,
            shell: shell,
            clipboard: clipboard,
            projectDir: __dirname,
            fs: fs,
            app: app,
            mainWindow: mainWindow,
            launchQueue: require(path.join(__dirname, 'libs', 'launch-queue.js'))()
        };
        let apiAuth = null;
        try {
            const useMockAuth = process.env.MOCK_AUTH === '1' || process.env.MOCK_AUTH === 'true';
            if (useMockAuth) {
                require(path.join(__dirname, 'libs', 'mock-auth.js'))({ ipcMain, log });
            } else {
                apiAuth = require(path.join(__dirname, 'libs', 'api-auth.js'))({
                    ipcMain,
                    log,
                    axios,
                    fs,
                    safeStorage,
                    sessionFile: path.join(microbotDir, 'session.dat'),
                    browserSignIn: require(path.join(__dirname, 'libs', 'browser-sign-in.js'))({
                        http: require('http'),
                        shell,
                        log
                    }),
                    onBrowserSignedIn: () => {
                        if (!mainWindow || mainWindow.isDestroyed()) return;
                        if (mainWindow.isMinimized()) mainWindow.restore();
                        mainWindow.show();
                        mainWindow.focus();
                    },
                    captcha: require(path.join(__dirname, 'libs', 'captcha-window.js'))({
                        BrowserWindow,
                        shell,
                        getParent: () => mainWindow,
                        log,
                        openInBrowser: require(path.join(__dirname, 'libs', 'captcha-browser.js'))({
                            http: require('http'),
                            shell,
                            log
                        })
                    })
                });
            }
        } catch (authError) {
            log.error('Error setting up auth:', authError);
        }
        try {
            require(path.join(__dirname, 'libs', 'rented-proxies.js'))({
                ipcMain,
                log,
                fs,
                accountsFile: path.join(microbotDir, 'accounts.json'),
                settingsFile: path.join(microbotDir, 'launcher-settings.json')
            });
        } catch (rentedProxiesError) {
            log.error('Error setting up rented proxies:', rentedProxiesError);
        }
        if (apiAuth) {
            try {
                require(path.join(__dirname, 'libs', 'dashboard-session.js'))({
                    ipcMain,
                    log,
                    session,
                    auth: apiAuth,
                    getWindow: () => mainWindow
                });
            } catch (dashboardError) {
                log.error('Error setting up the dashboard session:', dashboardError);
            }
            try {
                require(path.join(__dirname, 'libs', 'plan-proxies.js'))({ ipcMain, log, auth: apiAuth });
            } catch (planProxiesError) {
                log.error('Error setting up plan proxy IPs:', planProxiesError);
            }
            try {
                require(path.join(__dirname, 'libs', 'ordered-accounts.js'))({
                    ipcMain,
                    log,
                    fs,
                    auth: apiAuth,
                    writeAccountsToFile: (...args) => require(path.join(__dirname, 'libs', 'oauth-jagex.js')).writeAccountsToFile(...args),
                    stateFile: path.join(microbotDir, 'ordered-accounts.json')
                });
            } catch (orderedAccountsError) {
                log.error('Error setting up ordered accounts:', orderedAccountsError);
            }
            try {
                require(path.join(__dirname, 'libs', 'account-creation.js'))({
                    ipcMain,
                    log,
                    fs,
                    auth: apiAuth,
                    stateFile: path.join(microbotDir, 'ordered-accounts.json')
                });
            } catch (accountCreationError) {
                log.error('Error setting up account creation:', accountCreationError);
            }
        }
        if (apiAuth) {
            try {
                const { powerMonitor, screen, systemPreferences } = require('electron');
                mouseRecorder = require(path.join(__dirname, 'libs', 'mouse-recorder.js'))({
                    ipcMain,
                    log,
                    fs,
                    spawn,
                    auth: apiAuth,
                    powerMonitor,
                    directory: path.join(microbotDir, 'mouse-recorder'),
                    version: packageJson.version,
                    scale: () => screen.getPrimaryDisplay().scaleFactor,
                    trusted: () => systemPreferences.isTrustedAccessibilityClient(true),
                    getWindow: () => mainWindow,
                    showLauncher: () => background.showWindow(),
                    overlay: require(path.join(__dirname, 'libs', 'mouse-recorder-overlay.js'))({
                        BrowserWindow,
                        ipcMain,
                        screen,
                        shell,
                        log,
                        fs,
                        file: path.join(microbotDir, 'mouse-recorder', 'overlay.json')
                    })
                });
                app.on('will-quit', () => mouseRecorder.stop());
            } catch (mouseRecorderError) {
                log.error('Error setting up the mouse recorder:', mouseRecorderError);
            }
        }
        try {
            deps.alerts = require(path.join(__dirname, 'libs', 'client-alerts.js'))({
                ipcMain,
                log,
                fs,
                safeStorage,
                auth: apiAuth,
                linksFile: path.join(microbotDir, 'alert-links.dat'),
                settingsFile: path.join(microbotDir, 'alert-profiles.json'),
                accountsFile: path.join(microbotDir, 'accounts.json')
            });
        } catch (alertsError) {
            log.error('Error setting up bot alerts:', alertsError);
        }
        let runelite = null;
        if (apiAuth) {
            try {
                const loaderHome = path.join(require('os').homedir(), '.microbot', 'loader');
                runelite = require(path.join(__dirname, 'libs', 'runelite-loader.js'))({
                    ipcMain,
                    log,
                    fs,
                    spawn,
                    axios,
                    auth: apiAuth,
                    alerts: deps.alerts,
                    microbotDir,
                    downloadsDir: path.join(loaderHome, 'downloads'),
                    agentJar: path.join(loaderHome, 'agent.jar'),
                    settingsFile: path.join(microbotDir, 'launcher-settings.json'),
                    launchQueue: deps.launchQueue,
                    dialog,
                    getWindow: () => mainWindow,
                    notify: (title, body, onClick) => {
                        if (!Notification.isSupported()) return;
                        const notice = new Notification({ title, body });
                        notice.on('click', onClick);
                        notice.show();
                    }
                });
                require(path.join(__dirname, 'libs', 'session-recorder.js'))({
                    ipcMain,
                    log,
                    fs,
                    spawn,
                    axios,
                    auth: apiAuth,
                    runelite,
                    directory: loaderHome,
                    getWindow: () => mainWindow
                });
            } catch (loaderError) {
                log.error('Error setting up Microbot in RuneLite:', loaderError);
            }
        }
        try {
            require(path.join(__dirname, 'libs', 'mass-import.js'))({
                ipcMain,
                log,
                fs,
                path,
                microbotDir,
                setUpAdded: (accountIds, setup) => runelite?.setUpAdded(accountIds, setup) || '',
                focusWindow: () => {
                    if (!mainWindow || mainWindow.isDestroyed()) return;
                    if (mainWindow.isMinimized()) mainWindow.restore();
                    mainWindow.show();
                    mainWindow.focus();
                }
            });
        } catch (massImportError) {
            log.error('Error setting up the account import:', massImportError);
        }
        if (typeof handler === 'function') {
            const launcher = await handler(deps);
            if (apiAuth && launcher) {
                try {
                    remoteStart = require(path.join(__dirname, 'libs', 'remote-start.js'))({
                        ipcMain,
                        log,
                        fs,
                        safeStorage,
                        axios,
                        auth: apiAuth,
                        alerts: deps.alerts,
                        background,
                        launchProfile: launcher.launchProfile,
                        launchAccount: launcher.launchAccount,
                        launchOptions: launcher.launchOptions,
                        listProxies: launcher.listProxies,
                        startOptions: launcher.startOptions,
                        settingsFile: path.join(microbotDir, 'launcher-settings.json'),
                        launcherFile: path.join(microbotDir, 'launcher-link.dat'),
                        launcherName: require('os').hostname(),
                        version: packageJson.version,
                        notify: (title, body) => {
                            if (Notification.isSupported()) new Notification({ title, body }).show();
                        }
                    });
                } catch (remoteStartError) {
                    log.error('Error setting up dashboard starts:', remoteStartError);
                }
            }
        } else {
            log.error('ipcHandlers does not export a function');
        }
        log.info('Done requiring ipcHandlers...');
    } catch (error) {
        log.error('Error requiring ipcHandlers:', error);
    }
}

async function createWindow() {
    // Create the main window, but don't show it yet
    mainWindow = new BrowserWindow({
        width: 1280,
        height: process.env.DEBUG !== 'true' ? 750 : 800,
        minWidth: 900,
        show: false, // Don't show the main window immediately
        title: 'Microbot Launcher',
        autoHideMenuBar: process.env.DEBUG !== 'true',
        icon: path.join(__dirname, 'images/microbot_transparent.ico'),
        webPreferences: windowGuard.webPreferences(path.join(__dirname, 'preload.js')),
        titleBarStyle: process.env.DEBUG !== 'true' ? 'hidden' : '',
        frame: process.env.DEBUG === 'true'
    });
    const indexFile = path.join(__dirname, 'index.html');
    windowGuard.guardWindow(mainWindow.webContents, { indexUrl: pathToFileURL(indexFile).href, shell, log });
    background.attachWindow(mainWindow);
    // The overlay is a window too, so it would keep the launcher running after its own window closed.
    mainWindow.on('closed', () => mouseRecorder?.stop());

    if (process.platform === 'darwin') {
        mainWindow.setWindowButtonVisibility(false);
    }

    require(path.join(__dirname, 'libs', 'theme-settings.js')).register(ipcMain, log);
    require(path.join(__dirname, 'libs', 'theme-library.js')).register(ipcMain, shell, log, dialog, undefined, BrowserWindow);

    try {
        const extraHandlers = require(path.join(
            __dirname,
            'libs',
            'extra-ipc-handlers.js'
        ));
        if (typeof extraHandlers === 'function') {
            await extraHandlers(
                app,
                ipcMain,
                mainWindow,
                log,
                openLocation,
                (url) => shell.openExternal(url),
                () => background.close()
            );
        } else {
            log.error('extra-ipc-handlers does not export a function');
        }
    } catch (e) {
        log.error('Failed to load extra-ipc-handlers:', e);
    }

    await mainWindow.loadFile(indexFile);
}

const launcherUpdater = require(path.join(__dirname, 'libs', 'launcher-updater.js')).registerLauncherUpdater({
    autoUpdater,
    ipcMain,
    log,
    send: (status) => mainWindow?.webContents.send('launcher-update', status),
    Notification,
    showWindow: () => background.showWindow(),
    beforeInstall: () => background.allowQuit()
});

app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;
    contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });
    // Under reduced motion the site skips its 3D hero, which redraws every frame on the GPU the clients share.
    try {
        contents.debugger.attach();
        contents.debugger
            .sendCommand('Emulation.setEmulatedMedia', {
                features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
            })
            .catch((error) => log.warn(`Could not set reduced motion for the embedded site: ${error.message}`));
    } catch (error) {
        log.warn(`Could not set reduced motion for the embedded site: ${error.message}`);
    }
});

app.whenReady().then(async () => {
    log.info('App starting...');
    if (!background.claimInstance()) {
        app.quit();
        return;
    }

    require(path.join(__dirname, 'libs', 'hwid-agent.js')).settleHwidSpoofChoice({
        fs,
        log,
        microbotDir,
        defaults: require(path.join(__dirname, 'libs', 'properties.js')).defaultProperties
    });
    await loadLibraries();
    await createWindow();
    background.start();
    remoteStart?.start();

    mainWindow.show();
    if (process.env.DEBUG !== 'true') launcherUpdater.watch(mainWindow);
});

app.on('window-all-closed', function () {
    if (process.platform !== 'darwin') app.quit();
});
