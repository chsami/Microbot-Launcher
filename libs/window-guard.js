/**
 * The launcher's window can start clients and read saved logins, so it only ever shows the launcher's own page.
 */
const webPreferences = (preload) => ({
    preload,
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webviewTag: true
});

const withoutQuery = (url) => url.replace(/[?#].*$/, '');

const isLauncherPage = (url, indexUrl) => withoutQuery(url) === withoutQuery(indexUrl);

function guardWindow(contents, { indexUrl, shell, log }) {
    contents.on('will-navigate', (event, url) => {
        if (isLauncherPage(url, indexUrl)) return;
        event.preventDefault();
        log.warn('Stopped the launcher window from leaving its own page.');
    });
    contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });
    contents.on('will-attach-webview', (_event, preferences) => {
        delete preferences.preload;
        preferences.nodeIntegration = false;
        preferences.nodeIntegrationInSubFrames = false;
        preferences.contextIsolation = true;
        preferences.sandbox = true;
        preferences.webSecurity = true;
    });
}

module.exports = { webPreferences, guardWindow };
