const { webPreferences, guardWindow } = require('../libs/window-guard');

const INDEX = 'file:///opt/launcher/index.html';

function guarded() {
    const listeners = {};
    const contents = {
        on: (event, listener) => {
            listeners[event] = listener;
        },
        setWindowOpenHandler: (handler) => {
            contents.openHandler = handler;
        }
    };
    const shell = { openExternal: jest.fn() };
    guardWindow(contents, { indexUrl: INDEX, shell, log: { warn: jest.fn() } });
    const navigate = (url) => {
        const event = { preventDefault: jest.fn() };
        listeners['will-navigate'](event, url);
        return event.preventDefault.mock.calls.length === 0;
    };
    return { contents, listeners, shell, navigate };
}

describe('window guard', () => {
    test('the launcher page runs without Node', () => {
        expect(webPreferences('/app/preload.js')).toEqual({
            preload: '/app/preload.js',
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webviewTag: true
        });
    });

    test('the window may reload its own page', () => {
        const { navigate } = guarded();
        expect(navigate(INDEX)).toBe(true);
        expect(navigate(`${INDEX}?again=1#top`)).toBe(true);
    });

    test.each([
        'https://example.com/',
        'file:///home/player/Downloads/page.html',
        'file:///opt/launcher/index.html.evil.html',
        'https://example.com/?file:///opt/launcher/index.html',
        'data:text/html,hello'
    ])('the window never leaves for %s', (url) => {
        expect(guarded().navigate(url)).toBe(false);
    });

    test('new windows are refused, and web links open in the browser', () => {
        const { contents, shell } = guarded();
        expect(contents.openHandler({ url: 'https://example.com/' })).toEqual({ action: 'deny' });
        expect(contents.openHandler({ url: 'file:///etc/passwd' })).toEqual({ action: 'deny' });
        expect(shell.openExternal.mock.calls).toEqual([['https://example.com/']]);
    });

    test('an embedded page gets no preload script and no Node', () => {
        const preferences = { preload: '/tmp/evil.js', nodeIntegration: true, contextIsolation: false, webSecurity: false, partition: 'persist:dashboard' };
        guarded().listeners['will-attach-webview']({}, preferences);
        expect(preferences).toEqual({
            nodeIntegration: false,
            nodeIntegrationInSubFrames: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            partition: 'persist:dashboard'
        });
    });
});
