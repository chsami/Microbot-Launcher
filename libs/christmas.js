(() => {
    'use strict';

    const TAGLINE = 'Happy Holidays';

    const isChristmasSeason = (date) => date.getMonth() === 11 && date.getDate() <= 26;

    const msUntilNextDay = (date) => {
        const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
        return next.getTime() - date.getTime() + 1000;
    };

    // the snow engine (libs/christmas-snow.js): a global in the launcher page, a module in tests
    const snowEngine = () => (typeof christmasSnow === 'function' ? christmasSnow : require('./christmas-snow.js').christmasSnow);

    // The landing page, recoloured to the Christmas palette: pine tint over its background art (an inset shadow paints
    // above a background but under the content) and pine cards. Its own red and gold stay.
    const SITE_CSS = `
        .c-header, .c-main-header, .c-latest-release-section, .c-content-section, .c-discord-section, .c-footer {
            box-shadow: inset 0 0 0 9999px rgba(6, 36, 20, .32);
        }
        .c-latest-release { background: radial-gradient(120% 140% at 0% 0%, rgba(200, 35, 44, .3), transparent 60%), #10201a !important;
            border-color: #2f5a3f !important; }
        .c-top-plugin { background: linear-gradient(#13261c, #0b1610) !important; border-color: #2f5a3f !important; }
        .c-footer-cc { background: #0a1610 !important; border-color: #1d3a29 !important; }`;
    // where snow settles and crackers land on the landing page
    const SITE_SNOW = { catchers: '#downloadBtn, .c-top-plugins__button, .c-button--discord, .c-latest-release, .c-top-plugin', count: 70, giftRate: 0.05 };
    // any other page in the panel just gets light snow
    const OTHER_SNOW = { catchers: ':not(*)', count: 50, giftRate: 0 };

    const isMicrobotSite = (url) => typeof url === 'string' && url.startsWith('https://www.themicrobot.com');

    // the last embedded page decorated, so the daily check can start or stop it while the launcher stays open
    // gen counts decorations, so a slow injection that finishes after a navigation cannot mark the new page
    const shown = { webview: null, cssKey: null, on: false, gen: 0 };

    // The embedded website: called at each dom-ready, since a navigation drops what was injected.
    function decorateWebview(webview, now = new Date()) {
        const gen = ++shown.gen;
        Object.assign(shown, { webview, on: false, cssKey: null });
        if (!isChristmasSeason(now)) return Promise.resolve(false);
        const site = isMicrobotSite(webview.getURL());
        // the site itself always reports reduced motion (main.js forces it), so it gets the user's real setting from here
        const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        const opts = JSON.stringify({ ...(site ? SITE_SNOW : OTHER_SNOW), reducedMotion });
        // the guard keeps a second dom-ready on the same document from starting a second snowfall
        const script = `if (!window.__xmSnow) { window.__xmSnow = (${snowEngine()})(Object.assign(${opts}, { root: document.documentElement })); }`;
        return Promise.all([
            site ? webview.insertCSS(SITE_CSS) : Promise.resolve(),
            webview.executeJavaScript(script),
        ])
            .then(([cssKey]) => {
                if (shown.gen === gen) Object.assign(shown, { on: true, cssKey: cssKey || null });
                return true;
            })
            .catch((err) => {
                console.error('Christmas snow injection failed', err);
                return false;
            });
    }

    // At a season boundary: start the snow on a page loaded before 1 December, stop it and take the recolour off after the 26th.
    function syncWebview(now = new Date()) {
        const { webview, cssKey, on } = shown;
        if (!webview) return Promise.resolve(false);
        if (isChristmasSeason(now)) return on ? Promise.resolve(false) : decorateWebview(webview, now);
        if (!on) return Promise.resolve(false);
        shown.gen++; // a decoration still in flight must not switch it back on
        Object.assign(shown, { on: false, cssKey: null });
        return Promise.all([
            webview.executeJavaScript('if (window.__xmSnow) { window.__xmSnow.stop(); window.__xmSnow = null; }'),
            cssKey ? webview.removeInsertedCSS(cssKey) : Promise.resolve(),
        ])
            .then(() => true)
            .catch((err) => {
                console.error('Christmas snow removal failed', err);
                return false;
            });
    }

    if (typeof document === 'undefined') {
        module.exports = { TAGLINE, isChristmasSeason, msUntilNextDay, decorateWebview, syncWebview };
        return;
    }

    window.Christmas = { decorateWebview };

    let defaultTagline = null;
    let snow = null;

    const decorate = (logo) => {
        if (logo.querySelector('.xm-decor')) {
            return;
        }
        document.body.classList.add('is-christmas');

        const mark = logo.querySelector('.game-logo-mark');
        if (mark) {
            const hat = document.createElement('img');
            hat.src = 'images/christmas/hat.svg';
            hat.alt = '';
            hat.className = 'xm-decor xm-hat';
            mark.appendChild(hat);
        }

        const tagline = logo.querySelector('.game-logo-tagline');
        if (tagline) {
            defaultTagline = tagline.textContent;
            tagline.textContent = TAGLINE;
        }

        const lights = document.createElement('span');
        lights.className = 'xm-decor xm-lights';
        lights.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 9; i++) {
            lights.appendChild(document.createElement('i'));
        }
        logo.appendChild(lights);

        // the website has its own snowfall, so the launcher's covers only the sidebar; under the app's dialogs
        const sidebar = logo.closest('.sidebar');
        if (sidebar) {
            snow = snowEngine()({
                root: sidebar,
                catchers: '.sidebar :is(.play-button:not(:disabled), .add-accounts, .account-card:not(.account-card--quiet) .account-action.primary, .loader-card-actions .account-action.primary)',
                count: 45,
                giftRate: 0.05,
                zIndex: 40,
            });
        }
    };

    const undecorate = (logo) => {
        document.body.classList.remove('is-christmas');
        document.querySelectorAll('.xm-decor').forEach((element) => element.remove());
        snow?.stop();
        snow = null;
        const tagline = logo.querySelector('.game-logo-tagline');
        if (tagline && defaultTagline !== null) {
            tagline.textContent = defaultTagline;
        }
    };

    const apply = () => {
        const now = new Date();
        const logo = document.querySelector('.game-logo');
        if (logo) {
            if (isChristmasSeason(now)) {
                decorate(logo);
            } else {
                undecorate(logo);
            }
        }
        syncWebview(now);
        setTimeout(apply, msUntilNextDay(now));
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', apply);
    } else {
        apply();
    }
})();
