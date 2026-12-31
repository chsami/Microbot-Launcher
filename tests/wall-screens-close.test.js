const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test.each([
    ['account-memory', 'account-memory-close'],
    ['mouse-recorder', 'recorder-close'],
    ['proxy-links', 'proxy-links-close']
])('the %s screen closes with a cross at the top, not with a button at the bottom', (panel, close) => {
    const start = html.indexOf(`<div id="${panel}" class="memory-panel"`);
    const screen = html.slice(start, html.indexOf('</section>', start)).split('class="memory-panel"')[1];
    expect(screen).toMatch(new RegExp(`<button id="${close}" class="auth-close memory-close" type="button" aria-label="Close [^"]+">\\s*<svg`));
    expect(screen.indexOf(close)).toBeLessThan(screen.indexOf('class="memory-title"'));
    expect(screen).not.toMatch(/>(Close|Done)<\/button>/);
});
