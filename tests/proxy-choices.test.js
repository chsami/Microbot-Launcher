const fs = require('fs');
const os = require('os');
const path = require('path');

const setupProxyChoices = require('../libs/proxy-choices.js');
const { completeAccountSetups } = require('../libs/accounts-loader.js');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-choices-'));

describe('proxy choices', () => {
    test('ids stay the same across restarts, and the key is only readable by the owner', () => {
        const microbotDir = tempDir();
        const first = setupProxyChoices({ fs, path, microbotDir }).idFor('10.0.0.8:1080');
        const second = setupProxyChoices({ fs, path, microbotDir }).idFor(' 10.0.0.8:1080 ');
        expect(second).toBe(first);
        expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/);
        if (process.platform !== 'win32') {
            expect(fs.statSync(path.join(microbotDir, 'proxy-id-key')).mode & 0o777).toBe(0o600);
        }
    });

    test('another PC gives the same proxy a different id, so ids cannot be matched to addresses', () => {
        const one = setupProxyChoices({ fs, path, microbotDir: tempDir() }).idFor('10.0.0.8:1080');
        const other = setupProxyChoices({ fs, path, microbotDir: tempDir() }).idFor('10.0.0.8:1080');
        expect(one).not.toBe(other);
    });

    test('reads every address form the launcher accepts, skips duplicates and ones it cannot use', () => {
        const { savedProxies } = setupProxyChoices({ fs, path, microbotDir: tempDir() });
        const proxies = savedProxies(
            {
                proxies: [
                    { name: 'A', address: 'socks5://u:p@1.1.1.1:1080' },
                    { name: 'B', address: 'u:p@2.2.2.2:1080' },
                    { name: '', address: '3.3.3.3:1080:user:pa:ss' },
                    { name: 'dup', address: '3.3.3.3:1080:user:pa:ss' },
                    { name: 'http', address: 'http://4.4.4.4:8080' },
                    { name: 'bad port', address: '5.5.5.5:99999' }
                ],
                proxyip: ''
            },
            [{ proxyIp: '' }, {}]
        );
        expect(proxies.map((proxy) => proxy.label)).toEqual(['A (1.1.1.1:1080)', 'B (2.2.2.2:1080)', '3.3.3.3:1080']);
    });

    test('replaces a damaged key file', () => {
        const microbotDir = tempDir();
        fs.writeFileSync(path.join(microbotDir, 'proxy-id-key'), 'garbage');
        const id = setupProxyChoices({ fs, path, microbotDir }).idFor('10.0.0.8:1080');
        expect(fs.readFileSync(path.join(microbotDir, 'proxy-id-key'), 'utf8')).toMatch(/^[0-9a-f]{64}$/);
        expect(setupProxyChoices({ fs, path, microbotDir }).idFor('10.0.0.8:1080')).toBe(id);
    });

    test('account and profile ids use the same key, stay stable and never collide with proxy ids', () => {
        const microbotDir = tempDir();
        const choices = setupProxyChoices({ fs, path, microbotDir });
        const again = setupProxyChoices({ fs, path, microbotDir });
        expect(choices.accountIdFor('123')).toMatch(/^a_[A-Za-z0-9_-]{22}$/);
        expect(choices.profileIdFor('main')).toMatch(/^p_[A-Za-z0-9_-]{22}$/);
        expect(again.accountIdFor('123')).toBe(choices.accountIdFor('123'));
        expect(again.profileIdFor('main')).toBe(choices.profileIdFor('main'));
        expect(choices.profileIdFor('123').slice(2)).not.toBe(choices.accountIdFor('123').slice(2));
        expect(choices.accountIdFor('123').slice(2)).not.toBe(choices.idFor('123'));
        expect(setupProxyChoices({ fs, path, microbotDir: tempDir() }).profileIdFor('main')).not.toBe(choices.profileIdFor('main'));
    });

    describe('an account remembers which saved proxy it uses, never its address', () => {
        const PLAN_OLD = 'socks5://planuser:oldpass@198.51.100.20:1080';
        const PLAN_NEW = 'socks5://planuser:newpass@198.51.100.20:1080';
        const OWN = '192.0.2.10:1080:me:secret';
        const props = (planAddress) => ({ proxies: [{ name: 'Mine', address: OWN }, { name: 'Plan', address: planAddress, planId: 'p-1' }] });

        test('a reference holds no address or login, and still finds a plan proxy after its login rotated', () => {
            const choices = setupProxyChoices({ fs, path, microbotDir: tempDir() });
            const own = choices.proxyRef(OWN, props(PLAN_OLD));
            const plan = choices.proxyRef(PLAN_OLD, props(PLAN_OLD));
            expect(own).toMatch(/^id:[A-Za-z0-9_-]{22}$/);
            expect(plan).toBe('plan:p-1');
            expect(JSON.stringify([own, plan])).not.toMatch(/secret|pass|192\.0\.2|198\.51/);
            expect(choices.resolveProxyRef(own, props(PLAN_NEW), [])).toBe(OWN);
            expect(choices.resolveProxyRef(plan, props(PLAN_NEW), [])).toBe(PLAN_NEW);
        });

        test('a removed proxy resolves to missing; none stays none; an old full address is marked to migrate', () => {
            const choices = setupProxyChoices({ fs, path, microbotDir: tempDir() });
            const ref = choices.proxyRef(OWN, props(PLAN_OLD));
            const view = choices.withLaunchProxies([
                { accountId: 'a', launchProxy: ref },
                { accountId: 'b', launchProxy: 'none' },
                { accountId: 'c', launchProxy: OWN },
                { accountId: 'd' }
            ], { proxies: [] });
            expect(view.map((a) => a.launchProxy)).toEqual(['missing', 'none', OWN, undefined]);
            expect(view[2].launchProxyLegacy).toBe(true);
            expect(view[0].launchProxyLegacy).toBeUndefined();
        });
    });

    test('a reference resolves only against the saved proxy list and plan entries, not login proxies', () => {
        const choices = setupProxyChoices({ fs, path, microbotDir: tempDir() });
        const LOGIN = '192.0.2.30:1080';
        const ref = choices.proxyRef(LOGIN, { proxies: [{ name: '', address: LOGIN }] });
        const view = choices.withLaunchProxies([{ accountId: 'a', proxyIp: LOGIN, launchProxy: ref }], { proxyip: LOGIN, proxies: [] });
        expect(view[0].launchProxy).toBe('missing');
    });

    test('an old address whose plan login rotated still migrates to its plan entry', () => {
        const choices = setupProxyChoices({ fs, path, microbotDir: tempDir() });
        const props = { proxies: [{ name: 'Plan', address: 'socks5://u:new@198.51.100.20:1080', planId: 'p-9' }] };
        expect(choices.proxyRef('socks5://u:old@198.51.100.20:1080', props)).toBe('plan:p-9');
    });

    describe('a proxy rented from Microbot', () => {
        const LOGIN = 'mb-0123456789abcdef0123';
        const HOST = `${LOGIN}.proxy.example.com:1085`;
        const OLD = `${HOST}:${LOGIN}:oldpass`;
        const FRESH = `socks5://${LOGIN}:newpass@${HOST}`;
        const resolved = (choices, launchProxy, proxies) => choices.withLaunchProxies([{ accountId: 'a', launchProxy }], { proxies })[0].launchProxy;

        test('added by hand keeps its account after its password changes, also once it is a plan entry', () => {
            const choices = setupProxyChoices({ fs, path, microbotDir: tempDir() });
            const ref = choices.proxyRef(OLD, { proxies: [{ name: '', address: OLD }] });
            expect(ref).toMatch(/^id:/);
            expect(resolved(choices, ref, [{ name: '', address: FRESH }])).toBe(FRESH);
            expect(resolved(choices, ref, [{ name: '', address: FRESH, planId: 'rental:r-1' }])).toBe(FRESH);
            expect(resolved(choices, ref, [])).toBe('missing');
        });

        test('from the store has a plan id with a colon, which is still a reference', () => {
            const choices = setupProxyChoices({ fs, path, microbotDir: tempDir() });
            const proxies = [{ name: 'Microbot Netherlands', address: OLD, planId: 'rental:r-1' }];
            const ref = choices.proxyRef(FRESH, { proxies });
            expect(ref).toBe('plan:rental:r-1');
            expect(resolved(choices, ref, proxies)).toBe(OLD);
            const account = { accountId: 'a', profile: 'default', clientRam: '1g', hwidSpoof: false, launchProxy: ref };
            expect(completeAccountSetups([account], {})).toBe(false);
            expect(account.launchProxy).toBe(ref);
        });
    });

    test("another saved proxy on a plan proxy's host and port keeps its own reference", () => {
        const choices = setupProxyChoices({ fs, path, microbotDir: tempDir() });
        const mine = '198.51.100.20:1080:me:secret';
        const proxies = [{ name: 'Plan', address: '198.51.100.20:1080:plan:pw', planId: 'p-9' }, { name: 'Mine', address: mine }];
        const ref = choices.proxyRef(mine, { proxies });
        expect(ref).toMatch(/^id:/);
        expect(choices.resolveProxyRef(ref, { proxies })).toBe(mine);
    });
});
