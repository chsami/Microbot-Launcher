const crypto = require('crypto');
const path = require('path');
const types = require('./account-types.js');

/**
 * The memory file Microbot++ keeps for each account (AccountMemory in Microbot-Loader). The account type is two notes
 * in that file, so the loader, the AI Assistant and the member all read the same thing, and the member can edit it.
 *
 * Until a character has logged in once, the loader only knows the character, so the file carries the character's key.
 * After that it moves the notes to the account's own file and records the link in personas.properties.
 */

const MODE_TOPIC = 'account-mode';
const BUILD_TOPIC = 'account-build';
const NEW_ACCOUNT_KEY = 'runeliteNewAccount';
const MAX_BYTES = 64000;
const HEADER = "# What Microbot's AI Assistant remembers about this account\n# One note per line. You can change or delete a line.\n\n";
const NOTE = /^- ([a-z0-9][a-z0-9-]{0,39}) \(\d{4}-\d{2}-\d{2}\): (.+)$/;
const ACCOUNT_KEY = /^account-[0-9a-f]{1,16}$/;

const MESSAGES = {
    unknown: 'That character is no longer in the launcher. Pick another one.',
    unknownType: 'That account type is not one the launcher knows. Pick another one.',
    notRead: "The memory file can't be read. Open its folder and check the file.",
    notSaved: "The memory file couldn't be saved. Check that the .microbot folder in your home folder is writable, then try again.",
    settingNotSaved: "The account type for your next account couldn't be saved. Pick it again.",
    tooBig: 'The memory file can hold up to 64 KB. Shorten the text, then save again.',
    changed: 'Microbot++ changed this file while you were editing. Copy your text, then press Reload to see the newest version.',
    notShown: "The folder couldn't be opened."
};

const sha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const characterKey = (accountId) => `pending-jx-${sha256(String(accountId)).slice(0, 16)}`;

const splitLines = (text) => text.split(/\r\n|\n|\r/);

const readNotes = (text) => {
    const notes = {};
    splitLines(text).forEach((raw) => {
        const match = NOTE.exec(raw.trim());
        if (match) notes[match[1]] = match[2].trim();
    });
    return notes;
};

/** Puts a note in the text, in place of the topic's old one; every other line stays as it is. */
const putNote = (text, topic, value, date) => {
    const line = `- ${topic} (${date}): ${value}`;
    const lines = splitLines(text || HEADER);
    const isTopic = (raw) => NOTE.exec(raw.trim())?.[1] === topic;
    const at = lines.findIndex(isTopic);
    if (at >= 0) return lines.map((raw, index) => (index === at ? line : raw)).filter((raw, index) => index === at || !isTopic(raw)).join('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const separator = lines.length && lines[lines.length - 1].startsWith('#') ? [''] : [];
    return [...lines, ...separator, line, ''].join('\n');
};

const localDate = (now) => {
    const pad = (value) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

module.exports = function setupAccountMemory(deps) {
    const { fs, log, loaderHome, home, readSettings, writeSetting, accounts } = deps;
    const now = deps.now || (() => new Date());
    const showItemInFolder = deps.showItemInFolder || ((file) => require('electron').shell.showItemInFolder(file));
    const directory = path.join(loaderHome, 'assistant', 'memory');

    const known = (accountId) => accounts().find((account) => String(account.accountId) === String(accountId)) || null;

    const linkedKey = (key) => {
        try {
            const text = fs.readFileSync(path.join(loaderHome, 'personas.properties'), 'utf8');
            const line = splitLines(text).find((raw) => raw.trim().startsWith(`${key}.account=`));
            const linked = line ? line.trim().slice(key.length + '.account='.length).trim() : '';
            return ACCOUNT_KEY.test(linked) ? linked : null;
        } catch (error) {
            if (error?.code !== 'ENOENT') log.warn(`Could not read which account a character belongs to: ${error?.code || 'unknown error'}`);
            return null;
        }
    };

    const fileFor = (accountId) => {
        const key = characterKey(accountId);
        const before = path.join(directory, `${key}.md`);
        const linked = linkedKey(key);
        if (!linked) return before;
        const after = path.join(directory, `${linked}.md`);
        return !fs.existsSync(after) && fs.existsSync(before) ? before : after;
    };

    const shortPath = (file) => (home && file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file);

    const readText = (file) => {
        try {
            if (fs.statSync(file).size > MAX_BYTES) throw Object.assign(new Error('too big'), { code: 'EFBIG' });
            return fs.readFileSync(file, 'utf8');
        } catch (error) {
            if (error?.code === 'ENOENT') return null;
            throw error;
        }
    };

    // The loader ignores a memory file that other users of this computer could change, so it is written for the owner only.
    const writeText = (file, text) => {
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        const temporary = `${file}.${process.pid}.tmp`;
        try {
            fs.writeFileSync(temporary, text, { mode: 0o600 });
            fs.renameSync(temporary, file);
        } catch (error) {
            fs.rmSync(temporary, { force: true });
            throw error;
        }
    };

    const describe = (modeNote, buildNote) => {
        const mode = types.byName(types.MODES, modeNote);
        const build = types.byName(types.BUILDS, buildNote);
        const limits = types.parseLevels(buildNote);
        const own = (note, entry) => (note && !entry ? types.nameOf(note).slice(0, 40) : '');
        return {
            mode: mode ? mode.id : '',
            build: build ? build.id : '',
            ownMode: own(modeNote, mode),
            ownBuild: own(buildNote, build),
            levels: buildNote ? Object.fromEntries(types.COMBAT_SKILLS.map((skill) => [skill, limits[skill] ?? types.MAX_LEVEL])) : null,
            combat: buildNote ? types.combatLevel(limits) : null,
            edited: Boolean(build && !types.sameLevels(limits, build.levels))
        };
    };

    const catalogue = () => ({
        modes: types.MODES,
        builds: types.BUILDS.map(({ id, group, name, about, levels }) => ({ id, group, name, about, combat: types.combatLevel(levels) }))
    });

    const nextAccount = () => {
        const saved = (readSettings() || {})[NEW_ACCOUNT_KEY];
        return { mode: types.findMode(saved?.mode), build: types.findBuild(saved?.build) };
    };

    /** The account type of a character, or, without one, the type the next added account gets. */
    const plan = (accountId) => {
        if (!accountId) {
            const next = nextAccount();
            return { ...catalogue(), ...describe(next.mode && types.modeText(next.mode), next.build && types.buildText(next.build)), accountId: null, file: null };
        }
        if (!known(accountId)) return { ...catalogue(), ...describe(), accountId: null, file: null, error: MESSAGES.unknown };
        const file = fileFor(accountId);
        try {
            const notes = readNotes(readText(file) || '');
            return { ...catalogue(), ...describe(notes[MODE_TOPIC], notes[BUILD_TOPIC]), accountId, file: shortPath(file) };
        } catch (error) {
            log.warn(`Could not read an account's memory: ${error?.code || 'unknown error'}`);
            return { ...catalogue(), ...describe(), accountId, file: shortPath(file), error: MESSAGES.notRead };
        }
    };

    /** The names and ids of an account's type, without its levels: what its card in the launcher shows. */
    const typeOf = (accountId) => {
        try {
            const notes = readNotes(readText(fileFor(accountId)) || '');
            const { mode, build, ownMode, ownBuild } = describe(notes[MODE_TOPIC], notes[BUILD_TOPIC]);
            return { mode, build, modeName: types.findMode(mode)?.name || ownMode, buildName: types.findBuild(build)?.name || ownBuild };
        } catch (error) {
            log.warn(`Could not read an account's type: ${error?.code || 'unknown error'}`);
            return null;
        }
    };

    const save = (accountId, { mode, build }) => {
        const file = fileFor(accountId);
        const date = localDate(now());
        let text = readText(file) || '';
        if (mode) text = putNote(text, MODE_TOPIC, types.modeText(mode), date);
        if (build) text = putNote(text, BUILD_TOPIC, types.buildText(build), date);
        writeText(file, text);
    };

    const choose = (accountId, choice) => {
        const mode = choice?.mode ? types.findMode(choice.mode) : null;
        const build = choice?.build ? types.findBuild(choice.build) : null;
        if ((choice?.mode && !mode) || (choice?.build && !build)) return { ...plan(accountId), error: MESSAGES.unknownType };
        try {
            if (accountId) {
                if (!known(accountId)) return plan(accountId);
                save(accountId, { mode, build });
            } else {
                const next = nextAccount();
                const saved = { mode: (mode || next.mode)?.id, build: (build || next.build)?.id };
                if (!writeSetting(NEW_ACCOUNT_KEY, saved)) return { ...plan(null), error: MESSAGES.settingNotSaved };
            }
        } catch (error) {
            log.warn(`Could not save an account type: ${error?.code || 'unknown error'}`);
            return { ...plan(accountId), error: accountId ? MESSAGES.notSaved : MESSAGES.settingNotSaved };
        }
        return plan(accountId);
    };

    /** Gives accounts that were just added the type picked for the next account. Accounts that already have one keep it. */
    const added = (accountIds) => {
        const next = nextAccount();
        if (!accountIds.length || (!next.mode && !next.build)) return '';
        let count = 0;
        try {
            accountIds.forEach((accountId) => {
                const notes = readNotes(readText(fileFor(accountId)) || '');
                if (notes[MODE_TOPIC] || notes[BUILD_TOPIC]) return;
                save(accountId, next);
                count += 1;
            });
            writeSetting(NEW_ACCOUNT_KEY, null);
        } catch (error) {
            log.warn(`Could not give a new account its type: ${error?.code || 'unknown error'}`);
            return '';
        }
        return count ? [next.mode, next.build].filter(Boolean).map((entry) => entry.name).join(' + ') : '';
    };

    const version = (text) => (text === null ? 'none' : sha256(text));

    const openFile = (accountId) => {
        if (!known(accountId)) return { error: MESSAGES.unknown };
        const file = fileFor(accountId);
        try {
            const text = readText(file);
            return { text: text ?? HEADER, version: version(text), file: shortPath(file) };
        } catch (error) {
            log.warn(`Could not read an account's memory: ${error?.code || 'unknown error'}`);
            return { error: MESSAGES.notRead, file: shortPath(file) };
        }
    };

    const saveFile = (accountId, text, seen) => {
        if (!known(accountId)) return { error: MESSAGES.unknown };
        if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_BYTES) return { error: MESSAGES.tooBig };
        const file = fileFor(accountId);
        try {
            if (version(readText(file)) !== seen) return { error: MESSAGES.changed, changed: true };
            writeText(file, text.endsWith('\n') ? text : `${text}\n`);
            return { ...openFile(accountId), saved: true };
        } catch (error) {
            log.warn(`Could not save an account's memory: ${error?.code || 'unknown error'}`);
            return { error: MESSAGES.notSaved };
        }
    };

    const showFile = (accountId) => {
        if (!known(accountId)) return { error: MESSAGES.unknown };
        const file = fileFor(accountId);
        try {
            if (readText(file) === null) writeText(file, HEADER);
            showItemInFolder(file);
            return { ok: true };
        } catch (error) {
            log.warn(`Could not show an account's memory: ${error?.code || 'unknown error'}`);
            return { error: MESSAGES.notShown };
        }
    };

    return { plan, typeOf, choose, added, openFile, saveFile, showFile };
};

Object.assign(module.exports, { MESSAGES, HEADER, MODE_TOPIC, BUILD_TOPIC, NEW_ACCOUNT_KEY, characterKey, readNotes, putNote });
