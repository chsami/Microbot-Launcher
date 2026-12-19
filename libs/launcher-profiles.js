const NAME_MAX = 32;
const NAME_PATTERN = /^[A-Za-z0-9 _-]+$/;
const DEFAULT_PROFILE = 'default';
const PLAYED_ONLY = 'This profile is already set up in the client. Rename or delete it from the client\'s Profiles panel.';

module.exports = function setupLauncherProfiles({ fs, path, microbotDir, homeDir, log }) {
    const storeFile = path.join(microbotDir, 'launcher-profiles.json');
    const accountsFile = path.join(microbotDir, 'accounts.json');
    const propertiesFile = path.join(microbotDir, 'resource_versions.json');
    const clientFile = path.join(homeDir, '.runelite', 'microbot-profiles', 'profiles.json');

    const isValidName = (name) => typeof name === 'string' && name.length <= NAME_MAX && NAME_PATTERN.test(name);

    const readClientNames = () => {
        if (!fs.existsSync(clientFile)) return [];
        try {
            const profiles = JSON.parse(fs.readFileSync(clientFile, 'utf8'))?.profiles;
            if (!Array.isArray(profiles)) return [];
            const names = profiles
                .filter((profile) => profile && profile.id > 0 && typeof profile.name === 'string')
                .map((profile) => profile.name)
                .filter((name) => name !== DEFAULT_PROFILE);
            return [...new Set(names)];
        } catch (error) {
            log.error(`Error reading profiles file: ${error}`);
            return [];
        }
    };

    const readPending = () => {
        try {
            if (!fs.existsSync(storeFile)) return [];
            const names = JSON.parse(fs.readFileSync(storeFile, 'utf8'))?.profiles;
            return Array.isArray(names) ? [...new Set(names.filter(isValidName))] : [];
        } catch (error) {
            log.warn(`Could not read launcher profiles: ${error?.message || error}`);
            return [];
        }
    };

    const writePending = (names) => {
        fs.mkdirSync(microbotDir, { recursive: true });
        const temp = `${storeFile}.tmp`;
        fs.writeFileSync(temp, JSON.stringify({ profiles: names }, null, 2));
        fs.renameSync(temp, storeFile);
    };

    const details = () => {
        const client = readClientNames();
        const pending = readPending();
        const waiting = pending.filter((name) => !client.includes(name));
        if (waiting.length !== pending.length) {
            try {
                writePending(waiting);
            } catch (error) {
                log.warn(`Could not tidy launcher profiles: ${error?.message || error}`);
            }
        }
        return [
            ...client.map((name) => ({ name, pending: false })),
            ...waiting.map((name) => ({ name, pending: true }))
        ];
    };

    const names = () => details().map((profile) => profile.name);

    const validate = (raw, taken) => {
        const name = typeof raw === 'string' ? raw.trim() : '';
        if (!name) return { error: 'Enter a name for the profile.' };
        if (name.length > NAME_MAX) return { error: `Use ${NAME_MAX} characters or fewer.` };
        if (!NAME_PATTERN.test(name)) return { error: 'Use letters, numbers, spaces, dashes or underscores.' };
        const lower = name.toLowerCase();
        if (lower === DEFAULT_PROFILE) return { error: 'Default is reserved. Choose another name.' };
        if (taken.some((other) => other.toLowerCase() === lower)) {
            return { error: 'A profile with that name already exists.' };
        }
        return { name };
    };

    const moveAccounts = (from, to) => {
        try {
            if (!fs.existsSync(accountsFile)) return;
            const accounts = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
            if (!Array.isArray(accounts)) return;
            let changed = false;
            accounts.forEach((account) => {
                if (account && account.profile === from) {
                    account.profile = to;
                    changed = true;
                }
            });
            if (changed) fs.writeFileSync(accountsFile, JSON.stringify(accounts, null, 2));
        } catch (error) {
            log.warn(`Could not move accounts from profile ${from}: ${error?.message || error}`);
        }
    };

    // the starred default profile (resource_versions.json) follows a rename (pinTo) and is cleared on delete (pinTo null)
    const moveDefault = (from, pinTo) => {
        try {
            if (!fs.existsSync(propertiesFile)) return;
            const properties = JSON.parse(fs.readFileSync(propertiesFile, 'utf8'));
            if (!properties || properties.default_profile !== from) return;
            if (pinTo) properties.default_profile = pinTo;
            else delete properties.default_profile;
            fs.writeFileSync(propertiesFile, JSON.stringify(properties, null, 2));
        } catch (error) {
            log.warn(`Could not move the default profile from ${from}: ${error?.message || error}`);
        }
    };

    const save = (next, failure) => {
        try {
            writePending(next);
            return null;
        } catch (error) {
            log.error(`Could not save launcher profiles: ${error?.message || error}`);
            return { error: failure };
        }
    };

    const create = (raw) => {
        const result = validate(raw, names());
        if (result.error) return result;
        const failed = save([...readPending(), result.name], 'Could not save the profile. Try again.');
        if (failed) return failed;
        log.info(`Created profile ${result.name}`);
        return { success: true, name: result.name };
    };

    const rename = (original, raw) => {
        const current = details();
        if (!current.some((profile) => profile.pending && profile.name === original)) {
            return { error: PLAYED_ONLY };
        }
        const result = validate(raw, current.map((profile) => profile.name).filter((name) => name !== original));
        if (result.error) return result;
        if (result.name === original) return { success: true, name: original };
        const next = readPending().map((name) => (name === original ? result.name : name));
        const failed = save(next, 'Could not rename the profile. Try again.');
        if (failed) return failed;
        moveAccounts(original, result.name);
        moveDefault(original, result.name);
        log.info(`Renamed profile ${original} to ${result.name}`);
        return { success: true, name: result.name };
    };

    const remove = (name) => {
        if (!details().some((profile) => profile.pending && profile.name === name)) {
            return { error: PLAYED_ONLY };
        }
        const failed = save(readPending().filter((existing) => existing !== name), 'Could not delete the profile. Try again.');
        if (failed) return failed;
        moveAccounts(name, DEFAULT_PROFILE);
        moveDefault(name, null);
        log.info(`Deleted profile ${name}`);
        return { success: true };
    };

    return { details, names, create, rename, remove };
};
