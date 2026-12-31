const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'styles.css'), 'utf8');
const rule = (selector) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)));

test('the launcher update banner stays in view while the sidebar is scrolled', () => {
    expect(rule('\n.launcher-update-banner')).toMatch(/position:\s*sticky/);
});

test.each(['\n.launcher-update-banner', '.launcher-update-banner[data-state="error"]'])(
    '%s has a solid background, so the sidebar does not show through it',
    (selector) => {
        expect(rule(selector)).toMatch(/background:\s*var\(--surface\)/);
    }
);

test('the Microbot++ tab keeps the launcher update banner', () => {
    const hidden = css.match(/\.sidebar\.mode-runelite > ([^{]+)\{\s*display: none/);
    expect(hidden[1]).toContain(':not(#launcher-update-banner)');
});
