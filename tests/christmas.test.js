const { TAGLINE, isChristmasSeason, msUntilNextDay, decorateWebview } = require('../libs/christmas.js');

const fakeWebview = (url = 'https://www.themicrobot.com/') => ({
    getURL: () => url,
    insertCSS: jest.fn(async () => 'key'),
    executeJavaScript: jest.fn(async () => undefined),
});

describe('christmas snow on the embedded website', () => {
    test('starts the snow engine in the page once, in season', async () => {
        const webview = fakeWebview();
        await expect(decorateWebview(webview, new Date(2026, 11, 6))).resolves.toBe(true);
        const script = webview.executeJavaScript.mock.calls[0][0];
        expect(script).toMatch(/^if \(!window\.__xmSnow\) \{ window\.__xmSnow = \(function christmasSnow\(opts\)/);
        expect(() => new Function(script)).not.toThrow(); // the injected source parses
    });

    test('recolours only the Microbot landing page and lets snow settle there; other pages get light snow', async () => {
        const site = fakeWebview();
        await decorateWebview(site, new Date(2026, 11, 6));
        expect(site.insertCSS.mock.calls[0][0]).toContain('.c-top-plugin');
        expect(site.executeJavaScript.mock.calls[0][0]).toContain('#downloadBtn');
        expect(site.executeJavaScript.mock.calls[0][0]).toContain('"giftRate":0.05');
        // the user's own setting, not the reduced motion main.js forces on the site
        expect(site.executeJavaScript.mock.calls[0][0]).toContain('"reducedMotion":false');

        const other = fakeWebview('https://example.com/');
        await decorateWebview(other, new Date(2026, 11, 6));
        expect(other.insertCSS).not.toHaveBeenCalled();
        expect(other.executeJavaScript.mock.calls[0][0]).not.toContain('#downloadBtn');
        expect(other.executeJavaScript.mock.calls[0][0]).toContain('"giftRate":0');
    });

    test('leaves the website alone out of season', async () => {
        const webview = fakeWebview();
        await expect(decorateWebview(webview, new Date(2026, 6, 1))).resolves.toBe(false);
        expect(webview.insertCSS).not.toHaveBeenCalled();
        expect(webview.executeJavaScript).not.toHaveBeenCalled();
    });

    test('a failed injection is logged, never thrown', async () => {
        const webview = { getURL: () => '', insertCSS: jest.fn(async () => {}), executeJavaScript: jest.fn(async () => { throw new Error('gone'); }) };
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        await expect(decorateWebview(webview, new Date(2026, 11, 6))).resolves.toBe(false);
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });
});

describe('christmas season', () => {
    test('runs from 1 to 26 December', () => {
        expect(isChristmasSeason(new Date(2026, 11, 1))).toBe(true);
        expect(isChristmasSeason(new Date(2026, 11, 25, 12))).toBe(true);
        expect(isChristmasSeason(new Date(2026, 11, 26, 23, 59))).toBe(true);
    });

    test('is off the rest of the year', () => {
        expect(isChristmasSeason(new Date(2026, 10, 30, 23, 59))).toBe(false);
        expect(isChristmasSeason(new Date(2026, 11, 27))).toBe(false);
        expect(isChristmasSeason(new Date(2027, 0, 1))).toBe(false);
        expect(isChristmasSeason(new Date(2026, 9, 31))).toBe(false);
    });

    test('comes back every year', () => {
        expect(isChristmasSeason(new Date(2027, 11, 10))).toBe(true);
    });

    test('replaces the tagline with a greeting', () => {
        expect(TAGLINE).toBe('Happy Holidays');
    });

    test('rechecks just after the next local midnight', () => {
        expect(msUntilNextDay(new Date(2026, 11, 26, 23, 59, 0))).toBe(61000);
    });
});
