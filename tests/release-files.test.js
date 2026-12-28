const { createReleaseFiles, githubUrl, sha256, assertChecksum } = require('../libs/release-files.js');

const SERVER_URL = 'https://files.example/releases/microbot/stable/microbot-2.6.81.jar';
const NAME = 'microbot-2.6.81.jar';
const GITHUB_URL = 'https://github.com/chsami/Microbot/releases/download/2.6.81/microbot-2.6.81.jar';
const OURS = Buffer.from('ours');

function setup({ assets = [{ name: NAME, digest: `sha256:${sha256(OURS)}` }], apiError, files = {} } = {}) {
    const log = { warn: jest.fn() };
    const clock = { now: 1000 };
    const axios = {
        get: jest.fn(async () => {
            if (apiError) throw apiError;
            return { data: { assets } };
        })
    };
    const bodies = { [SERVER_URL]: OURS, [GITHUB_URL]: OURS, ...files };
    const download = jest.fn(async (url, checksum) => {
        if (!bodies[url]) throw new Error(`cannot reach ${url}`);
        assertChecksum(sha256(bodies[url]), checksum, NAME);
        return bodies[url];
    });
    const { fetchReleaseFile } = createReleaseFiles({ axios, log, now: () => clock.now });
    const fetch = (tag = '2.6.81') => fetchReleaseFile({ tag, name: NAME, serverUrl: SERVER_URL, download });
    return { axios, log, clock, download, fetch, urls: () => download.mock.calls.map(([url]) => url) };
}

describe('release files', () => {
    test('uses the download server while its file matches the release', async () => {
        const { fetch, urls, axios } = setup();
        expect(await fetch()).toBe(OURS);
        expect(urls()).toEqual([SERVER_URL]);
        expect(axios.get.mock.calls[0][0]).toBe('https://api.github.com/repos/chsami/Microbot/releases/tags/2.6.81');
    });

    test('takes the file from GitHub when the one on the server was changed', async () => {
        const { fetch, urls, log } = setup({ files: { [SERVER_URL]: Buffer.from('changed') } });
        expect(await fetch()).toBe(OURS);
        expect(urls()).toEqual([SERVER_URL, GITHUB_URL]);
        expect(log.warn).toHaveBeenCalledTimes(1);
    });

    test('takes the file from GitHub when the server is down', async () => {
        const { fetch } = setup({ files: { [SERVER_URL]: null } });
        expect(await fetch()).toBe(OURS);
    });

    test('fails when neither place has a file that matches', async () => {
        const changed = Buffer.from('changed');
        const { fetch } = setup({ files: { [SERVER_URL]: changed, [GITHUB_URL]: changed } });
        await expect(fetch()).rejects.toThrow('does not match its release');
    });

    test('never uses the server when the checksum cannot be read', async () => {
        const { fetch, urls } = setup({ apiError: Object.assign(new Error('rate limited'), { response: { status: 403 } }) });
        expect(await fetch()).toBe(OURS);
        expect(urls()).toEqual([GITHUB_URL]);
    });

    test('never uses the server for an old release without checksums', async () => {
        const { fetch, urls } = setup({ assets: [{ name: NAME }] });
        await fetch();
        expect(urls()).toEqual([GITHUB_URL]);
    });

    test.each([
        ['a file that is not in the release', { assets: [] }],
        ['an unknown release', { apiError: Object.assign(new Error('404'), { response: { status: 404 } }) }]
    ])('downloads nothing for %s', async (_, options) => {
        const { fetch, download } = setup(options);
        await expect(fetch()).rejects.toThrow('is not in release');
        expect(download).not.toHaveBeenCalled();
    });

    test('remembers the checksums of a release for ten minutes, but never those of the nightly', async () => {
        const { fetch, axios, clock } = setup();
        await fetch();
        await fetch();
        expect(axios.get).toHaveBeenCalledTimes(1);
        clock.now += 10 * 60 * 1000;
        await fetch();
        expect(axios.get).toHaveBeenCalledTimes(2);
        await fetch('nightly').catch(() => {});
        await fetch('nightly').catch(() => {});
        expect(axios.get).toHaveBeenCalledTimes(4);
    });

    test('builds a GitHub address that stays inside our releases', () => {
        expect(githubUrl('2.6.81', NAME)).toBe(GITHUB_URL);
        expect(githubUrl('a/b', 'c?d')).toBe('https://github.com/chsami/Microbot/releases/download/a%2Fb/c%3Fd');
    });
});
