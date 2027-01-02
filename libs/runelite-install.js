const path = require('path');
const crypto = require('crypto');
const managedJdk = require('./managed-jdk.js');

const LATEST_RELEASE = 'https://api.github.com/repos/runelite/launcher/releases/latest';
const DOWNLOADS = 'https://github.com/runelite/launcher/releases/download/';
const RELEASE_TIMEOUT_MS = 10000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 5 * 60 * 1000;
const REGISTRY_TIMEOUT_MS = 10000;
const MAX_ASSET_BYTES = 256 * 1024 * 1024;
const DIGEST_PATTERN = /^sha256:([a-f0-9]{64})$/;
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\RuneLite Launcher_is1';
const SETUP_ARGS = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'];

const ASSETS = {
    'win32-x64': 'RuneLiteSetup.exe',
    'win32-ia32': 'RuneLiteSetup32.exe',
    'win32-arm64': 'RuneLiteSetupAArch64.exe',
    'darwin-x64': 'RuneLite-x64.dmg',
    'darwin-arm64': 'RuneLite-aarch64.dmg',
    'linux-x64': 'RuneLite.AppImage',
    'linux-arm64': 'RuneLite-aarch64.AppImage'
};

const KNOWN_RELEASE = {
    version: '2.8.1',
    assets: {
        'RuneLiteSetup.exe': { size: 30585368, checksum: '9e4444d3588c2409b5dcb45504dce0be149e17e7412f85c318eb7c642f9059ef' },
        'RuneLiteSetup32.exe': { size: 28297528, checksum: 'fcf27687487c89b70d681d8074e32381cc5c5a270b92596e34594cd4a3dd2dda' },
        'RuneLiteSetupAArch64.exe': { size: 27062472, checksum: 'ebbbcbf78bdb01b0f6dcb063c781c503404aa3e52de775ca3f11ba54782ce0e4' },
        'RuneLite-x64.dmg': { size: 38122088, checksum: '915c4d598a1972db789a2feaf188c34c5bcd89036d5ab5cd49f40c5a9902f230' },
        'RuneLite-aarch64.dmg': { size: 43525501, checksum: '133f28126a528d851cc0688ebcf5ca3c4630a0f6ba00e834bbafed47b595577e' },
        'RuneLite.AppImage': { size: 44784120, checksum: '1c76895806c0c9cce9b114bc40098347989a4aeaca6bd5668d68c2501f8fd8b7' },
        'RuneLite-aarch64.AppImage': { size: 44136968, checksum: '94db3952026686b9364a1d7fa686094f8eaf941b0b487944f07115fbf73c30e1' }
    }
};

function settingsPathFor(spec, platform, fs) {
    if (!spec) return null;
    if (platform === 'win32') {
        const directory = path.win32.dirname(spec.command);
        return fs.existsSync(path.win32.join(directory, 'RuneLite.jar')) ? path.win32.join(directory, 'settings.json') : null;
    }
    if (platform === 'darwin' && spec.command === 'open') {
        const resources = path.posix.join(spec.args[1], 'Contents', 'Resources');
        return fs.existsSync(resources) ? path.posix.join(resources, 'settings.json') : null;
    }
    return null;
}

function parseInstallLocation(output) {
    const match = /^\s*InstallLocation\s+REG_SZ\s+(.+?)\s*$/m.exec(String(output || ''));
    return match ? match[1] : null;
}

function knownAsset(name) {
    return { name, url: `${DOWNLOADS}${KNOWN_RELEASE.version}/${name}`, ...KNOWN_RELEASE.assets[name] };
}

module.exports = function makeRuneliteInstaller({ fs, log, spawn, axios, platform, arch, env, home, microbotDir }) {
    const run = (command, args, { timeoutMs = COMMAND_TIMEOUT_MS, read = false } = {}) =>
        new Promise((resolve, reject) => {
            const name = path.basename(command);
            let output = '';
            const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', read ? 'pipe' : 'ignore', 'ignore'] });
            const timer = setTimeout(() => {
                try {
                    child.kill();
                } catch (_) {}
                reject(new Error(`${name} timed out`));
            }, timeoutMs);
            child.stdout?.on('data', (chunk) => (output += chunk.toString()));
            child.on('error', (error) => {
                clearTimeout(timer);
                reject(new Error(`${name} could not start: ${error.code || error.message}`));
            });
            child.on('close', (code) => {
                clearTimeout(timer);
                if (code === 0) resolve(output);
                else reject(new Error(`${name} exited with code ${code}`));
            });
        });

    const latestAsset = async (name) => {
        const { data } = await axios.get(LATEST_RELEASE, {
            timeout: RELEASE_TIMEOUT_MS,
            headers: { Accept: 'application/vnd.github+json' }
        });
        const asset = Array.isArray(data?.assets) ? data.assets.find((entry) => entry?.name === name) : null;
        const digest = DIGEST_PATTERN.exec(String(asset?.digest || ''));
        const url = String(asset?.browser_download_url || '');
        const size = Number(asset?.size);
        if (!digest || !url.startsWith(DOWNLOADS) || !Number.isSafeInteger(size) || size <= 0 || size > MAX_ASSET_BYTES) {
            throw new Error(`the latest RuneLite release has no usable ${name}`);
        }
        return { name, url, size, checksum: digest[1] };
    };

    const pickAsset = async () => {
        const name = ASSETS[`${platform}-${arch}`];
        if (!name) throw new Error(`RuneLite has no launcher for ${platform} ${arch}`);
        try {
            return await latestAsset(name);
        } catch (error) {
            log.warn(`Could not look up the latest RuneLite, using ${KNOWN_RELEASE.version}: ${error?.message || error}`);
            return knownAsset(name);
        }
    };

    const registered = async () => {
        if (platform !== 'win32') return null;
        try {
            const folder = parseInstallLocation(await run('reg', ['query', UNINSTALL_KEY, '/v', 'InstallLocation'], { timeoutMs: REGISTRY_TIMEOUT_MS, read: true }));
            const file = folder && path.win32.join(folder, 'RuneLite.exe');
            return file && fs.existsSync(file) ? file : null;
        } catch (_) {
            return null;
        }
    };

    const installWindows = async (setup) => {
        const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
        const folder = path.win32.join(local, 'RuneLite');
        await run(setup, [...SETUP_ARGS, `/DIR=${folder}`]);
        return path.win32.join(folder, 'RuneLite.exe');
    };

    const copyApp = async (source, folder) => {
        fs.mkdirSync(folder, { recursive: true });
        const target = path.join(folder, 'RuneLite.app');
        const partial = path.join(folder, `.RuneLite-${crypto.randomBytes(4).toString('hex')}.app`);
        try {
            await run('ditto', ['--noqtn', source, partial]);
            fs.renameSync(partial, target);
        } finally {
            fs.rmSync(partial, { recursive: true, force: true });
        }
        return target;
    };

    const installMac = async (image, staging) => {
        const mount = path.join(staging, 'mount');
        fs.mkdirSync(mount);
        await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, image]);
        try {
            const source = path.join(mount, 'RuneLite.app');
            await run('codesign', ['--verify', '--deep', '--strict', source]);
            await run('spctl', ['--assess', '--type', 'execute', source]);
            try {
                return await copyApp(source, '/Applications');
            } catch (error) {
                log.warn(`Could not put RuneLite in /Applications, using the user's own folder: ${error?.message || error}`);
                return await copyApp(source, path.join(home, 'Applications'));
            }
        } finally {
            await run('hdiutil', ['detach', '-force', mount]).catch((error) => log.warn(`Could not close the RuneLite disk image: ${error.message}`));
        }
    };

    const installLinux = (image) => {
        const folder = path.join(home, 'Applications');
        fs.mkdirSync(folder, { recursive: true });
        const target = path.join(folder, 'RuneLite.AppImage');
        const partial = `${target}.${crypto.randomBytes(4).toString('hex')}.part`;
        try {
            fs.copyFileSync(image, partial);
            fs.chmodSync(partial, 0o755);
            fs.renameSync(partial, target);
        } finally {
            fs.rmSync(partial, { force: true });
        }
        return target;
    };

    const install = async (onProgress = () => {}) => {
        onProgress('Downloading RuneLite...');
        const asset = await pickAsset();
        fs.mkdirSync(microbotDir, { recursive: true });
        const staging = fs.mkdtempSync(path.join(microbotDir, 'runelite-setup-'));
        try {
            const file = path.join(staging, asset.name);
            await managedJdk.downloadVerified(
                axios,
                asset,
                file,
                (fraction) => onProgress(`Downloading RuneLite... ${Math.min(100, Math.floor(fraction * 100))}%`),
                AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
            );
            onProgress('Installing RuneLite...');
            const installed = platform === 'win32' ? await installWindows(file) : platform === 'darwin' ? await installMac(file, staging) : installLinux(file);
            if (!fs.existsSync(installed)) throw new Error('the RuneLite installer left no RuneLite behind');
            log.info(`Installed RuneLite from ${asset.url}.`);
            return installed;
        } finally {
            try {
                fs.rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
            } catch (error) {
                log.warn(`Could not delete the RuneLite download: ${error?.message || error}`);
            }
        }
    };

    return { registered, install };
};

module.exports.settingsPathFor = settingsPathFor;
module.exports.parseInstallLocation = parseInstallLocation;
module.exports.KNOWN_RELEASE = KNOWN_RELEASE;
module.exports.ASSETS = ASSETS;
