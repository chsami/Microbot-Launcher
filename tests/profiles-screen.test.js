const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { element, select, findAll } = require('./__fixtures__/renderer-dom.js');

const STAR_PATH = 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3z';

describe('profiles screen new-account profile indicator', () => {
    let elements;
    let properties;
    let electron;
    let labelProfileOptions;

    const makeNode = (tag) => {
        const node = element({
            tagName: tag.toUpperCase(),
            textContent: '',
            className: '',
            closest(selector) {
                if (selector === 'button' && this.tagName === 'BUTTON') return this;
                return null;
            },
            querySelector(selector) {
                return findAll(this, (n) => n.tagName === selector.toUpperCase())[0] || null;
            }
        });
        node.setAttribute = function (name, value) {
            this.attributes[name] = String(value);
            if (name.startsWith('data-')) {
                const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                this.dataset[key] = String(value);
            }
        };
        return node;
    };

    const boot = async (initialProperties = {}) => {
        properties = { ...initialProperties };
        labelProfileOptions = jest.fn();
        elements = {
            'profiles-modal': makeNode('div'),
            'manage-profiles': makeNode('button'),
            'profiles-close': makeNode('button'),
            'profiles-search': makeNode('input'),
            'profiles-new': makeNode('button'),
            'profiles-new-form': makeNode('form'),
            'profiles-new-input': makeNode('input'),
            'profiles-new-cancel': makeNode('button'),
            'profiles-list': makeNode('ul'),
            'profiles-empty': makeNode('p'),
            'profiles-summary': makeNode('p'),
            'profiles-error': makeNode('p'),
            'profiles-cloud-title': makeNode('h2'),
            'profiles-cloud-text': makeNode('p'),
            'profiles-sign-in': makeNode('button'),
            profile: select()
        };
        elements.profile.appendChild({ value: 'default' });
        elements.profile.appendChild({ value: 'Alpha' });
        elements.profile.value = 'default';

        electron = {
            listProfileDetails: jest.fn(async () => [{ name: 'Alpha', pending: false }]),
            readProperties: jest.fn(async () => ({ ...properties })),
            writeProperties: jest.fn(async (next) => { properties = { ...next }; }),
            logError: jest.fn(),
            auth: { status: jest.fn(async () => ({ authenticated: false })) }
        };

        const context = vm.createContext({
            window: {
                electron,
                labelProfileOptions
            },
            document: {
                getElementById: (id) => elements[id] || null,
                createElement: (tag) => makeNode(tag),
                createElementNS: (_, tag) => makeNode(tag),
                querySelector: () => null,
                addEventListener() {},
                removeEventListener() {}
            },
            Event: class { constructor(type) { this.type = type; } },
            Option: class { constructor(text, value) { this.text = text; this.value = value; } },
            requestAnimationFrame: (fn) => fn(),
            console
        });

        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'profiles-screen.js'), 'utf8'), context);
        for (const fn of elements['manage-profiles'].listeners.click || []) await fn();
    };

    test('marks the new-account profile with a clear badge and distinct icon instead of the gold star', async () => {
        await boot({ default_profile: 'Alpha' });

        const rows = elements['profiles-list'].children;
        expect(rows).toHaveLength(2);

        // Badge clearly says "New accounts start here" on Alpha only
        const badges = rows.map((row) => findAll(row, (n) => n.className === 'profile-badge starting').map((n) => n.textContent));
        expect(badges).toEqual([[], ['New accounts start here']]);

        // Toggle buttons do not reuse the start-up account star path or "Default profile" wording
        const buttons = findAll(elements['profiles-list'], (n) => n.dataset?.action === 'default');
        expect(buttons.map((b) => b.attributes['aria-pressed'])).toEqual(['false', 'true']);
        for (const btn of buttons) {
            expect(btn.attributes.title).not.toMatch(/Default profile/i);
            expect(btn.attributes['aria-label']).not.toMatch(/Default profile/i);
            const paths = findAll(btn, (n) => n.tagName === 'PATH').map((p) => p.attributes.d);
            expect(paths.length).toBeGreaterThan(0);
            expect(paths).not.toContain(STAR_PATH);
        }
    });

    test('clicking the new-account profile button saves default_profile and clears it for Default', async () => {
        await boot({});

        const clickDefaultFor = async (name) => {
            const btn = findAll(elements['profiles-list'], (n) => n.dataset?.action === 'default' && n.dataset?.name === name)[0];
            for (const fn of elements['profiles-list'].listeners.click || []) await fn({ target: btn });
            await new Promise((r) => setImmediate(r));
        };

        await clickDefaultFor('Alpha');
        expect(properties.default_profile).toBe('Alpha');
        expect(labelProfileOptions).toHaveBeenCalled();

        await clickDefaultFor('default');
        expect(properties.default_profile).toBeUndefined();
    });

    test('a save failure logs the error and shows a plain message without Default profile wording', async () => {
        await boot({});
        electron.writeProperties.mockRejectedValueOnce(new Error('EACCES: permission denied'));

        const btn = findAll(elements['profiles-list'], (n) => n.dataset?.action === 'default' && n.dataset?.name === 'Alpha')[0];
        for (const fn of elements['profiles-list'].listeners.click || []) await fn({ target: btn });
        await new Promise((r) => setImmediate(r));

        expect(electron.logError).toHaveBeenCalledWith(expect.stringContaining('EACCES'));
        expect(elements['profiles-error'].textContent).not.toMatch(/Default profile|EACCES/i);
        expect(elements['profiles-error'].textContent).toMatch(/new accounts/i);
    });
});
