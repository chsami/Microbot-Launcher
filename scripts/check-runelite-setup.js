const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const axios = require('axios');
const makeRuneliteInstaller = require('../libs/runelite-install.js');
const { makeFinder, launch } = require('../libs/runelite-launch.js');

const MARK = '-Dmicrobot.setup.check=kept';
const START_TIMEOUT_MS = 75 * 1000;
const { platform, arch, env } = process;
const home = os.homedir();
const logs = path.join(home, '.runelite', 'logs');
const log = { info: console.log, warn: console.warn };

const read = (file) => {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (_) {
        return '';
    }
};

async function main() {
    const finder = makeFinder({ fs, platform, env, home });
    if (finder.find(null) || fs.existsSync(path.join(home, '.runelite'))) throw new Error('RuneLite is already on this machine');

    const microbotDir = path.join(home, '.microbot');
    const installer = makeRuneliteInstaller({ fs, log, spawn, axios, platform, arch, env, home, microbotDir });
    if (await installer.registered()) throw new Error('Windows already knows a RuneLite');
    const file = await installer.install((text) => /\d%$/.test(text) || console.log(text));
    console.log(`installed ${file}`);

    const spec = finder.find(null);
    if (!spec) throw new Error('the launcher does not find the RuneLite it installed');
    if (platform === 'win32' && (await installer.registered())?.toLowerCase() !== file.toLowerCase()) throw new Error('the registry lookup does not find the RuneLite it installed');

    const settings = makeRuneliteInstaller.settingsPathFor(spec, platform, fs) || path.join(home, '.runelite', 'launcher', 'settings.json');
    if (fs.existsSync(settings)) throw new Error(`${settings} exists before RuneLite ever ran`);
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ jvmArguments: [MARK] }));
    console.log(`wrote ${settings}`);

    const started = await launch({ spawn, spec, env, platform, home });
    if (!started.ok) throw started.error;
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const kept = read(path.join(logs, 'launcher.log')).includes(MARK);
        const client = /net\.runelite\.client\.RuneLite - RuneLite.{1,3}\d\S* .*starting up/.test(read(path.join(logs, 'client.log')));
        if (kept && client) {
            console.log('RuneLite started for the first time with the settings in place.');
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    ['launcher.log', 'client.log'].forEach((name) => console.log(`--- ${name}\n${read(path.join(logs, name)).slice(0, 6000)}`));
    throw new Error('RuneLite did not start with the settings in place');
}

main().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
