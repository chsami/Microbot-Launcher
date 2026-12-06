const { TAGLINE, isChristmasSeason, msUntilNextDay, decorateWebview, syncWebview } = require('../libs/christmas.js');

const fakeWebview = (url = 'https://www.themicrobot.com/') => ({
    getURL: () => url,
    insertCSS: jest.fn(async () => 'key'),
    executeJavaScript: jest.fn(async () => undefined),
    removeInsertedCSS: jest.fn(async () => undefined),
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

    test('a page left open past the 26th loses its snow and recolour at the daily check', async () => {
        const webview = fakeWebview();
        await decorateWebview(webview, new Date(2026, 11, 26, 22));
        await expect(syncWebview(new Date(2026, 11, 27, 0, 0, 1))).resolves.toBe(true);
        expect(webview.executeJavaScript.mock.calls.at(-1)[0]).toContain('window.__xmSnow.stop()');
        expect(webview.removeInsertedCSS).toHaveBeenCalledWith('key');
        await expect(syncWebview(new Date(2026, 11, 28))).resolves.toBe(false); // already off
    });

    test('a page loaded before December gets its snow at the daily check on the 1st', async () => {
        const webview = fakeWebview();
        await decorateWebview(webview, new Date(2026, 10, 30, 22));
        expect(webview.executeJavaScript).not.toHaveBeenCalled();
        await expect(syncWebview(new Date(2026, 11, 1, 0, 0, 1))).resolves.toBe(true);
        expect(webview.executeJavaScript).toHaveBeenCalledTimes(1);
        await expect(syncWebview(new Date(2026, 11, 2))).resolves.toBe(false); // already on
    });

    test('a navigation during an injection leaves the new page in charge', async () => {
        let finishFirst;
        const slow = fakeWebview();
        slow.insertCSS = jest.fn(() => new Promise((resolve) => { finishFirst = () => resolve('old-key'); }));
        const first = decorateWebview(slow, new Date(2026, 11, 6));
        slow.insertCSS = jest.fn(async () => 'new-key');
        await decorateWebview(slow, new Date(2026, 11, 6)); // the next dom-ready
        finishFirst();
        await first;
        await syncWebview(new Date(2026, 11, 27));
        expect(slow.removeInsertedCSS).toHaveBeenCalledWith('new-key');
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

describe('christmas styles', () => {
    const fs = require('fs');
    const path = require('path');
    const { contrast } = require('../libs/custom-theme.js');
    const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'styles.css'), 'utf8');

    test('the red Play button text stays readable on both ends of its gradient', () => {
        const rule = css.match(/\.is-christmas #play:not\(:disabled\) \{([^}]*)\}/)[1];
        const [from, to] = rule.match(/linear-gradient\(135deg, (#[0-9a-f]{6}), (#[0-9a-f]{6})\)/).slice(1);
        const text = rule.match(/\scolor: (#[0-9a-f]{6})/)[1];
        expect(contrast(text, from)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, to)).toBeGreaterThanOrEqual(4.5);
    });

    test('every Christmas rule is scoped to the season class or its own decor', () => {
        const block = css.slice(css.indexOf('/* Christmas, 1-26 December'));
        const selectors = block.replace(/\/\*[\s\S]*?\*\//g, '').match(/^[^@\s{}][^{]*(?=\{)/gm).map((s) => s.trim());
        for (const s of selectors) expect(s).toMatch(/is-christmas|xm-|^(from|to)$/);
    });
});
