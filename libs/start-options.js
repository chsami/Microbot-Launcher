const DEFAULT_PROFILE = 'default';
const DEFAULT_CLIENT_RAM = '1g';
const RAM_CHOICES = ['256m', '512m', '1g', '2g', '4g', '6g', '8g'];
const STABLE_VERSION_PATTERN = /^\d+(\.\d+){1,3}$/;
const MAX_ACCOUNTS = 50;
const MAX_PROFILES = 50;
const MAX_VERSIONS = 20;
const MAX_LABEL_LENGTH = 80;
const MAX_PROFILE_LENGTH = 128;

// launchProxy on an account: this value means start direct, not the launcher-wide proxy
const DIRECT_PROXY = 'none';

function isRamSetting(value) {
    return typeof value === 'string' && /^\d+(\.\d+)?[mg]$/i.test(value.trim());
}

function sanitizeRam(value) {
    if (typeof value !== 'string') return DEFAULT_CLIENT_RAM;
    const match = value.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)([mg])$/);
    return match ? `${match[1]}${match[2]}` : DEFAULT_CLIENT_RAM;
}

function ramChoicesFor(properties, accounts = []) {
    const choices = [...RAM_CHOICES];
    const add = (value) => {
        const saved = sanitizeRam(value);
        if (!choices.includes(saved)) choices.push(saved);
    };
    add(properties?.client_ram);
    if (Array.isArray(accounts)) accounts.forEach((account) => add(ramFor(account, properties)));
    return choices;
}

function profileName(value) {
    return (typeof value === 'string' && value.trim()) || DEFAULT_PROFILE;
}

function isUsableProfile(name) {
    return name.length <= MAX_PROFILE_LENGTH && !/[\u0000-\u001f]/.test(name);
}

function stableVersion(value) {
    const version = typeof value === 'string' ? value.trim() : '';
    return STABLE_VERSION_PATTERN.test(version) && version !== '0.0.0' ? version : null;
}

function cleanLabel(value, fallback) {
    const label = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
    return (label || fallback).slice(0, MAX_LABEL_LENGTH);
}

function profileNames({ profiles = [], accounts = [] }) {
    const names = [DEFAULT_PROFILE];
    const add = (value) => {
        if (typeof value !== 'string') return;
        const name = profileName(value);
        if (isUsableProfile(name) && !names.includes(name)) names.push(name);
    };
    (Array.isArray(profiles) ? profiles : []).forEach(add);
    accounts.forEach((account) => add(account.profile));
    return names;
}

function playAccount(accounts, properties) {
    return accounts.find((account) => account.accountId === properties.selected_account) || accounts[0] || null;
}

function playProxyAddress(account, properties) {
    const launch = typeof account?.launchProxy === 'string' ? account.launchProxy.trim() : '';
    if (launch) return launch === DIRECT_PROXY ? '' : launch;
    const own = typeof account?.proxyIp === 'string' ? account.proxyIp.trim() : '';
    if (own) return own;
    return typeof properties.proxyip === 'string' ? properties.proxyip.trim() : '';
}

function linkIdOf(links, key) {
    const value = links && Object.prototype.hasOwnProperty.call(links, key) ? links[key] : null;
    return typeof value === 'string' && value ? value : null;
}

function buildStartOptions({
    accounts = [],
    profiles = [],
    properties = {},
    versions = [],
    latestVersion = null,
    linked = {},
    linkedAccounts = {},
    proxies = [],
    ids
}) {
    const usableAccounts = accounts.filter((account) => typeof account?.accountId === 'string' && account.accountId).slice(0, MAX_ACCOUNTS);
    const names = profileNames({ profiles, accounts: usableAccounts }).slice(0, MAX_PROFILES);
    const reported = new Set(proxies.map((proxy) => proxy.id));
    const proxyIdOf = (address) => {
        const value = typeof address === 'string' ? address.trim() : '';
        if (!value) return null;
        const id = ids.proxy(value);
        return reported.has(id) ? id : null;
    };
    const profileIdOf = (value) => {
        const name = profileName(value);
        return ids.profile(names.includes(name) ? name : DEFAULT_PROFILE);
    };
    const channel = properties.client_channel === 'nightly' ? 'nightly' : 'stable';
    const account = playAccount(usableAccounts, properties);
    return {
        accounts: usableAccounts.map((entry) => ({
            id: ids.account(entry.accountId),
            label: cleanLabel(entry.displayName, 'Jagex account'),
            profileId: profileIdOf(entry.profile),
            // each account's own setup, so a dashboard start of this account uses its values
            ram: ramFor(entry, properties),
            hwidSpoof: hwidSpoofFor(entry, properties),
            proxyId: proxyIdOf(playProxyAddress(entry, properties)),
            clientLinkId: linkIdOf(linkedAccounts, entry.accountId)
        })),
        profiles: names.map((name) => ({
            id: ids.profile(name),
            label: name === DEFAULT_PROFILE ? 'Default' : cleanLabel(name, name),
            clientLinkId: linkIdOf(linked, name)
        })),
        versions: [...new Set(versions.map(stableVersion).filter(Boolean))].slice(0, MAX_VERSIONS),
        latestVersion: stableVersion(latestVersion),
        // every account's own RAM is offered too, so the dashboard has a menu entry for any account's RAM
        ramChoices: ramChoicesFor(properties, usableAccounts),
        defaults: {
            accountId: account ? ids.account(account.accountId) : null,
            profileId: profileIdOf(account?.profile),
            channel,
            version: channel === 'stable' ? stableVersion(properties.version_pref) : null,
            ram: ramFor(account, properties),
            hwidSpoof: hwidSpoofFor(account, properties),
            proxyId: proxyIdOf(playProxyAddress(account, properties))
        }
    };
}

// an account's own RAM wins; accounts that never chose follow the launcher-wide RAM
function ramFor(account, properties) {
    return sanitizeRam(isRamSetting(account?.clientRam) ? account.clientRam : properties?.client_ram);
}

// an account's own on/off wins; accounts that never chose follow the saved default, so nobody's ID changes on upgrade
function hwidSpoofFor(account, properties) {
    return typeof account?.hwidSpoof === 'boolean' ? account.hwidSpoof : properties?.hwid_spoof === 'true';
}

module.exports = {
    DEFAULT_PROFILE,
    DIRECT_PROXY,
    RAM_CHOICES,
    STABLE_VERSION_PATTERN,
    buildStartOptions,
    hwidSpoofFor,
    isRamSetting,
    profileNames,
    profileName,
    ramChoicesFor,
    ramFor,
    sanitizeRam
};
