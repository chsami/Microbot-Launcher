/**
 * The account types a member can plan in Microbot++: a game mode combined with a build.
 *
 * Levels are the highest level a build trains a skill to; a skill that isn't named goes to 99. The combat levels
 * are the example builds of https://oldschool.runescape.wiki/w/Account_builds and /w/Free-to-play_account_builds.
 */

const COMBAT_SKILLS = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Prayer', 'Ranged', 'Magic'];
const OTHER_SKILLS = [
    'Mining',
    'Smithing',
    'Fishing',
    'Cooking',
    'Firemaking',
    'Woodcutting',
    'Runecraft',
    'Crafting',
    'Thieving',
    'Agility',
    'Herblore',
    'Fletching',
    'Hunter',
    'Farming',
    'Construction',
    'Sailing',
    'Slayer'
];
const SKILLS = [...COMBAT_SKILLS, ...OTHER_SKILLS];
const MAX_LEVEL = 99;
const LEAST = { Hitpoints: 10 };

const MODES = [
    { id: 'regular', name: 'Regular', about: 'Trades and uses the Grand Exchange.', icon: 'regular' },
    { id: 'ironman', name: 'Ironman', about: 'Stands alone: no trading, no Grand Exchange.', icon: 'ironman' },
    { id: 'hardcore-ironman', name: 'Hardcore Ironman', about: 'An Ironman with one life.', icon: 'hardcore' },
    { id: 'ultimate-ironman', name: 'Ultimate Ironman', about: 'An Ironman without a bank.', icon: 'ultimate' },
    { id: 'group-ironman', name: 'Group Ironman', about: 'Trades only with its own group.', icon: 'group' },
    { id: 'hardcore-group-ironman', name: 'Hardcore Group Ironman', about: 'A group that shares its lives.', icon: 'hardcore' },
    { id: 'hardcore-worlds', name: 'Hardcore Worlds', about: 'One life on the members Hardcore Worlds. Not an Ironman.', icon: 'skull' }
];

const levels = (attack, strength, defence, hitpoints, prayer, ranged, magic) => {
    const all = { Attack: attack, Strength: strength, Defence: defence, Hitpoints: hitpoints, Prayer: prayer, Ranged: ranged, Magic: magic };
    return Object.fromEntries(Object.entries(all).filter(([, level]) => level < MAX_LEVEL));
};

const BUILDS = [
    { id: 'main', group: 'Everyday', name: 'Main', about: 'Trains everything, with no limits.', levels: {} },
    { id: 'skiller', group: 'Everyday', name: 'Skiller', about: 'Combat level 3. Trains every skill except combat.', levels: levels(1, 1, 1, 10, 1, 1, 1) },
    { id: 'prayer-skiller', group: 'Everyday', name: 'Prayer skiller', about: 'A skiller that trains Prayer too.', levels: levels(1, 1, 1, 10, 99, 1, 1) },
    {
        id: 'combat-only',
        group: 'Everyday',
        name: 'Combat only',
        about: 'The reverse of a skiller: combat and Slayer, nothing else.',
        levels: Object.fromEntries(OTHER_SKILLS.filter((skill) => skill !== 'Slayer').map((skill) => [skill, 1]))
    },
    { id: 'one-defence-pure', group: 'Pures', name: '1 Defence pure', about: 'The classic pure: hits hard, stays low.', levels: levels(50, 99, 1, 99, 52, 99, 99) },
    { id: 'f2p-pure', group: 'Pures', name: 'Free-to-play pure', about: 'Stops at 40 Attack for rune weapons.', levels: levels(40, 99, 1, 99, 45, 99, 99) },
    { id: 'obsidian-mauler', group: 'Pures', name: 'Obsidian mauler', about: '1 Attack, all Strength. Also called a strength pure.', levels: levels(1, 99, 1, 99, 31, 67, 67) },
    { id: 'magic-pure', group: 'Pures', name: 'Magic pure', about: 'Built around Magic at 1 Defence.', levels: levels(75, 70, 1, 75, 1, 1, 99) },
    { id: '13-defence-pure', group: 'Pures', name: '13 Defence pure', about: 'Nature Spirit done, for adamant gloves and fairy rings.', levels: levels(60, 99, 13, 99, 52, 99, 99) },
    { id: 'initiate-pure', group: 'Pures', name: 'Initiate pure', about: '20 Defence for initiate armour and mystic robes.', levels: levels(60, 99, 20, 99, 63, 99, 99) },
    { id: 'clan-pure', group: 'Pures', name: 'Clan pure', about: '25 Defence, the usual limit of pure clans.', levels: levels(99, 99, 25, 99, 99, 99, 99) },
    { id: 'adamant-pure', group: 'Pures', name: 'Adamant pure', about: '30 Defence for free-to-play adamant armour.', levels: levels(49, 99, 30, 99, 44, 99, 99) },
    { id: 'rune-pure', group: 'Pures', name: 'Rune pure', about: '40 Defence for rune armour.', levels: levels(50, 99, 40, 99, 45, 99, 99) },
    { id: 'void-pure', group: 'Pures', name: 'Void pure', about: '42 Defence for Void Knight armour.', levels: levels(50, 99, 42, 99, 52, 99, 99) },
    { id: 'berserker-pure', group: 'Pures', name: 'Berserker pure', about: 'A zerker: 45 Defence for the berserker helm.', levels: levels(60, 99, 45, 99, 55, 99, 99) },
    { id: 'moon-pure', group: 'Pures', name: 'Moon pure', about: '50 Defence for Moons equipment.', levels: levels(60, 99, 50, 99, 63, 99, 99) },
    { id: 'medium-level', group: 'Mediums and tanks', name: 'Medium level', about: 'Close to a main, at a lower combat level.', levels: levels(75, 99, 70, 99, 84, 99, 99) },
    { id: 'range-tank', group: 'Mediums and tanks', name: 'Range tank', about: 'All Ranged and Defence, limited melee.', levels: levels(75, 70, 99, 99, 77, 99, 99) },
    { id: 'f2p-tank', group: 'Mediums and tanks', name: 'Free-to-play tank', about: 'Maxed Defence, light on damage.', levels: levels(40, 40, 99, 88, 43, 50, 50) },
    { id: 'defence-pure', group: 'Mediums and tanks', name: 'Defence pure', about: 'Trains Defence and leaves attacking alone.', levels: levels(1, 1, 75, 66, 1, 1, 1) }
];

const LEVELS_INTRO = 'Highest levels:';
const NO_LIMITS = 'No level limits.';

const find = (list, id) => list.find((entry) => entry.id === id) || null;
const findMode = (id) => find(MODES, id);
const findBuild = (id) => find(BUILDS, id);

/** The text of the note, which the loader reads back: the name first, then the limits a member can edit. */
const modeText = (mode) => `${mode.name}.`;
const buildText = (build) => {
    const limits = SKILLS.filter((skill) => build.levels[skill] !== undefined).map((skill) => `${skill} ${build.levels[skill]}`);
    return `${build.name}. ${limits.length ? `${LEVELS_INTRO} ${limits.join(', ')}.` : NO_LIMITS}`;
};

const nameOf = (text) => String(text || '').split(/[.:,;]/)[0].trim();
const byName = (list, text) => list.find((entry) => entry.name.toLowerCase() === nameOf(text).toLowerCase()) || null;

const LEVEL = new RegExp(`\\b(${SKILLS.join('|')})\\s+(\\d{1,2})\\b`, 'gi');

const parseLevels = (text) => {
    const found = {};
    for (const [, skill, level] of String(text || '').matchAll(LEVEL)) {
        const name = SKILLS.find((entry) => entry.toLowerCase() === skill.toLowerCase());
        const least = LEAST[name] || 1;
        const value = Math.max(least, Number(level));
        if (value < MAX_LEVEL) found[name] = value;
    }
    return found;
};

const sameLevels = (a, b) => SKILLS.every((skill) => (a[skill] ?? MAX_LEVEL) === (b[skill] ?? MAX_LEVEL));

/** The combat level of these limits, by https://oldschool.runescape.wiki/w/Combat_level */
const combatLevel = (limits) => {
    const level = (skill) => limits[skill] ?? MAX_LEVEL;
    const base = (level('Defence') + level('Hitpoints') + Math.floor(level('Prayer') / 2)) / 4;
    const melee = (13 / 40) * (level('Attack') + level('Strength'));
    const other = (13 / 40) * Math.floor((Math.max(level('Ranged'), level('Magic')) * 3) / 2);
    return Math.floor(base + Math.max(melee, other));
};

module.exports = { COMBAT_SKILLS, SKILLS, MAX_LEVEL, MODES, BUILDS, findMode, findBuild, modeText, buildText, nameOf, byName, parseLevels, sameLevels, combatLevel };
