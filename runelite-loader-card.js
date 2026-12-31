(() => {
    'use strict';

    const TEXT = {
        add: 'Add Microbot++ to my RuneLite',
        update: 'Update',
        added: 'Added. Open RuneLite the usual way; Microbot++ is in the sidebar.',
        newVersion: 'A new version of Microbot++ is ready for your RuneLite.',
        signedOut: 'Microbot++ in RuneLite needs your Microbot sign-in again.',
        notLoading: "RuneLite won't load Microbot++ right now. Press Update to fix it.",
        removeOnly: 'Microbot++ is still in your RuneLite.',
        notReady: 'Microbot++ is waiting for an update for the latest RuneLite.',
        open: 'Open RuneLite',
        play: 'Play',
        starting: 'Starting...',
        switchedOff: 'Microbot++ is switched off in your RuneLite.',
        turnOn: 'Turn Microbot++ on',
        find: 'Find RuneLite…',
        working: 'Working...',
        recordings: 'Your recordings',
        back: 'Back to Microbot++',
        failed: 'Something went wrong. Try again in a minute.',
        ownIp: 'Through your own IP',
        missingHint: 'That character is no longer in the launcher. Add its Jagex account again, or pick another one.',
        addedMany: (count) => `Added ${count} characters. Pick the one to play.`,
        addedAs: (type, count) => `The new ${count === 1 ? 'account is' : 'accounts are'} set to ${type}.`,
        removedOne: (name) => `Removed ${name}.`,
        removedAll: (count) => (count === 1 ? 'Removed 1 account.' : `Removed ${count} accounts.`),
        noneAdded: "No new characters. Your existing characters' logins were renewed.",
        proxy: (name, host) =>
            `${name} ${host ? `uses the proxy ${host}` : 'uses a proxy'} in the Microbot client. RuneLite doesn't use proxies, so ${name} will connect from your own IP. To keep the proxy, play ${name} in the Microbot client.`
    };

    const MODES = ['client', 'runelite'];
    const FLASH_MS = 6000;

    const layout = (view, chosen) => {
        if (!view?.visible) return { switchHidden: true, mode: 'client' };
        return { switchHidden: false, mode: MODES.includes(chosen) ? chosen : 'client' };
    };

    // The lava behind Microbot++: cold until it runs in RuneLite, heating while the launcher works on it.
    const heat = (view) => {
        if (view?.state === 'working') return 'heating';
        const running = view?.state === 'added' || (view?.state === 'update' && !['signed-out', 'not-loading'].includes(view.reason));
        return running ? 'molten' : 'cold';
    };

    // The stage covers the website, so it steps aside while the member looks at their recordings there.
    const stageView = (view, mode, websiteShown) => ({
        hidden: layout(view, mode).mode !== 'runelite' || Boolean(websiteShown),
        heat: heat(view)
    });

    const cardView = (view) => {
        if (!view?.visible) return { hidden: true };
        const base = {
            hidden: false,
            button: null,
            action: null,
            secondary: null,
            secondaryAction: null,
            starts: '',
            change: false,
            remove: false,
            error: view.error || '',
            hint: '',
            note: ''
        };
        const find = view.opener === 'find';
        const opener = {
            text: find ? TEXT.find : TEXT.open,
            action: find ? 'find' : 'open',
            starts: !find && view.starts ? `Starts ${view.starts}` : '',
            change: !find
        };
        if (view.state === 'working') return { ...base, hint: view.progress || TEXT.working };
        if (view.state === 'added') {
            return {
                ...base,
                hint: view.flash || TEXT.added,
                note: view.note === 'not-ready' ? TEXT.notReady : '',
                button: opener.text,
                action: opener.action,
                starts: opener.starts,
                change: opener.change,
                remove: true
            };
        }
        if (view.state === 'switched-off') {
            return {
                ...base,
                hint: view.flash || TEXT.switchedOff,
                button: TEXT.turnOn,
                action: 'install',
                secondary: opener.text,
                secondaryAction: opener.action,
                starts: opener.starts,
                change: opener.change,
                remove: true
            };
        }
        if (view.state === 'remove-only') return { ...base, hint: TEXT.removeOnly, remove: true };
        if (view.state === 'update') {
            const hints = { 'signed-out': TEXT.signedOut, 'not-loading': TEXT.notLoading };
            return { ...base, hint: hints[view.reason] || TEXT.newVersion, button: TEXT.update, action: 'install', remove: true };
        }
        return { ...base, button: TEXT.add, action: 'install' };
    };

    // The sidebar's copy of the stage's main button: always in the same place, whatever the stage shows.
    const playView = (view) => {
        const shown = cardView(view);
        const working = view?.state === 'working';
        if (shown.hidden || (!shown.button && !working)) return { hidden: true, label: '', icon: false };
        if (working) return { hidden: false, label: TEXT.working, icon: false };
        if (view.flash) return { hidden: false, label: TEXT.starting, icon: false };
        const opens = shown.action === 'open';
        return { hidden: false, label: opens ? TEXT.play : shown.button, icon: opens };
    };

    const OPENERS = ['open', 'find'];

    const characterView = (data, { proxies = false } = {}) => {
        const characters = Array.isArray(data?.characters) ? data.characters : [];
        const chosen = characters.find((character) => character.accountId === data?.chosen) || null;
        const missing = !chosen && typeof data?.missing === 'string' && data.missing !== '';
        let warning = '';
        if (missing) warning = TEXT.missingHint;
        else if (chosen?.proxy && !proxies) warning = TEXT.proxy(chosen.displayName, chosen.proxy.host);
        return {
            accountId: chosen ? chosen.accountId : null,
            name: chosen ? chosen.displayName : null,
            missing,
            warning,
            addNote: data?.proxiesSaved ? TEXT.ownIp : ''
        };
    };

    /** The button that opens RuneLite, wherever the card shows it. */
    const openerOf = (shown) => {
        if (OPENERS.includes(shown.action)) return { text: shown.button, action: shown.action };
        return OPENERS.includes(shown.secondaryAction) ? { text: shown.secondary, action: shown.secondaryAction } : null;
    };

    const offersCharacters = (shown) => !shown.hidden && openerOf(shown) !== null;

    if (typeof document === 'undefined') {
        module.exports = { TEXT, MODES, cardView, playView, layout, stageView, characterView, openerOf, offersCharacters };
        return;
    }

    const $ = (id) => document.getElementById(id);
    let busy = false;
    let latest = { visible: false };
    let mode = 'client';
    let requests = 0;
    let characterData = null;
    let expired = [];
    let adding = false; // true for a new account, or the id of the account that logs in again
    let removing = false;
    let choosing = null;
    let characterMessage = '';
    let websiteShown = false;
    let startProblem = '';

    const currentView = () => characterView(characterData, { proxies: latest.proxies === true });

    const renderCharacters = () => {
        const box = $('runelite-loader-character');
        if (!box) return;
        box.hidden = !offersCharacters(cardView(latest));
        const view = currentView();
        const warning = $('runelite-loader-character-warning');
        if (warning) warning.textContent = view.warning && view.warning === latest.error ? '' : view.warning;
        const message = $('runelite-loader-character-message');
        if (message) message.textContent = characterMessage;
        window.microbotAccountType?.show({
            shown: Boolean(box && !box.hidden && characterData && !view.missing),
            accountId: view.accountId,
            name: view.name,
            disabled: Boolean(busy || adding)
        });
        const links = renderProxies(!box.hidden);
        renderSelect(!box.hidden, view, links);
    };

    const renderSelect = (shown, view, links) => {
        const shownCard = cardView(latest);
        const opener = openerOf(shownCard);
        window.microbotCharacterSelect?.show({
            shown: shown && Boolean(characterData),
            welcome: OPENERS.includes(shownCard.action),
            data: characterData,
            expired,
            links: links && links.view,
            sentence: links ? links.sentence : '',
            addNote: view.addNote,
            adding,
            disabled: Boolean(busy || adding || removing),
            starting: Boolean(latest.flash),
            opener,
            status: { error: shownCard.error || startProblem, message: latest.flash || characterMessage || view.warning || shownCard.note },
            actions: {
                pick: chooseCharacter,
                add: addAccount,
                cancel: () => window.electron?.cancelAuthFlow?.(),
                remove: (accountId) => removeCharacters(accountId),
                removeAll: () => removeCharacters(),
                open: () => opener && launchRuneLite(opener.action)
            }
        });
    };

    const linkProxy = (accountId, proxyId) => {
        const pending = (async () => {
            let data;
            try {
                data = await api().linkProxy(accountId, proxyId);
            } catch (error) {
                data = { error: TEXT.failed };
            }
            if (Array.isArray(data?.characters)) characterData = data;
            if (choosing === pending) choosing = null;
            renderCharacters();
            return data?.error || '';
        })();
        choosing = pending;
        return pending;
    };

    /** Shows the linked proxies, and returns them for the cards when RuneLite can use them. */
    const renderProxies = (shown) => {
        const links = window.microbotProxyLinks;
        if (!links) return null;
        const supported = shown && latest.proxies === true;
        links.show({ shown: supported, data: characterData, disabled: Boolean(busy || adding || removing), link: linkProxy });
        const hint = $('runelite-loader-hint');
        const sentence = supported ? links.startSentence(characterData) : '';
        const onStage = hint.textContent === TEXT.added ? sentence : '';
        hint.hidden = Boolean(onStage);
        $('runelite-loader-route').textContent = onStage;
        return supported ? { view: links.linksView(characterData), sentence } : null;
    };

    const applyLayout = () => {
        const shown = layout(latest, mode);
        const modeSwitch = $('launcher-mode');
        if (modeSwitch) modeSwitch.hidden = shown.switchHidden;
        document.querySelectorAll('.mode-option').forEach((option) => {
            option.setAttribute('aria-pressed', option.dataset.mode === shown.mode ? 'true' : 'false');
        });
        document.querySelector('.sidebar')?.classList.toggle('mode-runelite', shown.mode === 'runelite');
        const runeliteView = $('runelite-view');
        if (runeliteView) runeliteView.hidden = shown.mode !== 'runelite';
        window.microbotMassImport?.setMode(shown.mode);
        renderStage();
    };

    const renderStage = () => {
        const stage = $('runelite-stage');
        if (stage) {
            const shown = stageView(latest, mode, websiteShown);
            stage.hidden = shown.hidden;
            stage.dataset.heat = shown.heat;
        }
        const recordings = $('session-recorder-recordings');
        if (recordings) recordings.textContent = websiteShown ? TEXT.back : TEXT.recordings;
    };

    const showWebsite = (on) => {
        websiteShown = on;
        renderStage();
    };

    const renderPlay = (disabled) => {
        const play = $('runelite-play');
        if (!play) return;
        const shown = playView(latest);
        play.hidden = shown.hidden;
        play.disabled = disabled || latest.state === 'working';
        $('runelite-play-label').textContent = shown.label;
        $('runelite-play-icon').toggleAttribute('hidden', !shown.icon);
    };

    const render = (view) => {
        latest = view || { visible: false };
        if (!latest.visible) mode = 'client';
        else if (MODES.includes(latest.mode)) mode = latest.mode;
        applyLayout();
        const card = $('runelite-loader');
        if (!card) return;
        const shown = cardView(latest);
        card.hidden = shown.hidden;
        if (shown.hidden) return;
        $('runelite-loader-hint').textContent = shown.hint;
        const intro = $('runelite-stage-intro');
        if (intro) intro.hidden = Boolean(shown.hint);
        const later = $('runelite-loader-later');
        if (later) later.hidden = latest.state !== 'not-added';
        const button = $('runelite-loader-action');
        button.hidden = !shown.button;
        button.textContent = shown.button || '';
        button.disabled = busy || Boolean(latest.flash);
        button.dataset.action = shown.action || '';
        renderPlay(button.disabled);
        const secondary = $('runelite-loader-open');
        if (secondary) {
            secondary.hidden = !shown.secondary;
            secondary.textContent = shown.secondary || '';
            secondary.disabled = busy || Boolean(latest.flash);
            secondary.dataset.action = shown.secondaryAction || '';
        }
        const starts = $('runelite-loader-starts');
        if (starts) {
            starts.hidden = !shown.starts;
            const label = $('runelite-loader-starts-label');
            if (label) label.textContent = shown.starts;
        }
        const change = $('runelite-loader-change');
        if (change) {
            change.hidden = !shown.change;
            change.disabled = busy;
        }
        const remove = $('runelite-loader-remove');
        remove.hidden = !shown.remove;
        remove.disabled = busy;
        $('runelite-loader-error').textContent = shown.error || (latest.state === 'working' ? '' : startProblem);
        const playError = $('runelite-play-error');
        if (playError) playError.textContent = $('runelite-loader-error').textContent;
        const note = $('runelite-loader-note');
        if (note) note.textContent = shown.note;
        renderCharacters();
    };

    const api = () => window.electron?.runeliteLoader;
    const recorderApi = () => window.electron?.sessionRecorder;
    let recorder = { visible: false };

    const renderRecorder = (view) => {
        recorder = view || { visible: false };
        const row = $('session-recorder-row');
        if (!row) return;
        row.classList.toggle('hidden', !recorder.visible);
        $('session-recorder-switch').checked = recorder.on === true;
        $('session-recorder-hint').textContent = recorder.message || '';
    };

    const refreshRecorder = async () => {
        if (!recorderApi()) return renderRecorder(null);
        try {
            renderRecorder(await recorderApi().state());
        } catch (error) {
            renderRecorder(null);
        }
    };

    const openRecordings = async () => {
        if (websiteShown) return showWebsite(false);
        const webview = $('website');
        const result = await window.electron?.dashboard?.open();
        if (!webview || !result?.url) return;
        webview.src = new URL('/admin/mousedata?tab=runs', result.url).href;
        showWebsite(true);
    };

    const toggleRecorder = async (on) => {
        try {
            renderRecorder(await recorderApi().setOn(on));
        } catch (error) {
            renderRecorder({ ...recorder, message: TEXT.failed });
        }
    };

    const refreshCharacters = async () => {
        if (!api()?.characters) return;
        try {
            characterData = await api().characters();
        } catch (error) {
            characterData = null;
        }
        renderCharacters();
    };

    const chooseCharacter = (accountId) => {
        if (!api()?.setCharacter || (characterData?.picked === true && !characterData.missing && characterData.chosen === accountId)) return;
        characterMessage = '';
        characterData = { ...(characterData || {}), chosen: accountId, picked: true, missing: null };
        render({ ...latest, error: '' });
        const pending = (async () => {
            try {
                const data = await api().setCharacter(accountId);
                if (data && Array.isArray(data.characters)) characterData = data;
                if (data?.error) render({ ...latest, error: data.error });
            } catch (error) {
                render({ ...latest, error: TEXT.failed });
            }
            if (choosing === pending) choosing = null;
            renderCharacters();
        })();
        choosing = pending;
    };

    /** Logs in to add the characters of a Jagex account, or again for the account `target`. */
    const addAccount = async (target = null) => {
        if (!api()?.login || busy || adding || removing) return;
        adding = target || true;
        characterMessage = '';
        render({ ...latest, error: '' });
        let result;
        try {
            result = await api().login(target);
        } catch (error) {
            result = { error: TEXT.failed };
        }
        adding = false;
        if (result && Array.isArray(result.characters)) characterData = result;
        if (target && result?.renewed) expired = expired.filter((id) => id !== target);
        if (!target && result?.added > 1) characterMessage = TEXT.addedMany(result.added);
        if (!target && result?.accountType) characterMessage = [characterMessage, TEXT.addedAs(result.accountType, result.added)].filter(Boolean).join(' ');
        if (!target && result?.added === 0 && !result.error && !result.cancelled) characterMessage = TEXT.noneAdded;
        if (result?.error) render({ ...latest, error: result.error });
        else render(latest);
    };

    /** Removes one account, or all of them. The member has already confirmed it on the character select screen. */
    const removeCharacters = async (accountId = null) => {
        if (busy || adding || removing) return;
        const characters = Array.isArray(characterData?.characters) ? characterData.characters : [];
        const name = characters.find((character) => character.accountId === accountId)?.displayName;
        removing = true;
        characterMessage = '';
        renderCharacters();
        let result;
        try {
            result = accountId ? await api().removeCharacter(accountId) : await api().removeCharacters();
        } catch (error) {
            result = { error: TEXT.failed };
        }
        removing = false;
        if (Array.isArray(result?.characters)) characterData = result;
        if (!result?.error) {
            expired = accountId ? expired.filter((id) => id !== accountId) : [];
            characterMessage = accountId ? TEXT.removedOne(name) : TEXT.removedAll(result?.removed ?? characters.length);
        }
        render({ ...latest, error: result?.error || '' });
    };

    const refresh = async () => {
        refreshRecorder();
        refreshCharacters();
        if (!api()) return render({ visible: false });
        const request = ++requests;
        let view;
        try {
            view = await api().state();
        } catch (error) {
            view = { visible: false };
        }
        if (busy || request !== requests) return;
        render(view);
    };

    const choose = async (next) => {
        if (!MODES.includes(next) || !latest.visible) return;
        showWebsite(false);
        if (next === mode) return;
        mode = next;
        latest = { ...latest, mode: next };
        applyLayout();
        if (next === 'runelite') refreshCharacters();
        try {
            await api()?.setMode?.(next);
        } catch (error) {
            window.electron?.logError?.(`Could not save the launcher view: ${error?.message || error}`);
        }
    };

    const act = async (action) => {
        if (busy || !api()) return;
        const before = latest;
        startProblem = '';
        busy = true;
        requests += 1;
        render({ visible: true, state: 'working', progress: TEXT.working, mode });
        let view;
        try {
            view = await api()[action]();
        } catch (error) {
            view = { ...before, error: TEXT.failed };
        }
        busy = false;
        render(view);
    };

    let flashTimer = null;

    const launchRuneLite = async (action) => {
        if (busy || !api()?.[action]) return;
        startProblem = '';
        busy = true;
        if (choosing) await choosing;
        render({ ...latest, error: '' });
        const chosen = currentView().accountId;
        let result;
        try {
            result = action === 'open' && recorder.on && (recorder.running || recorder.updating) ? await recorderApi().open() : await api()[action]();
        } catch (error) {
            result = { ok: false, error: TEXT.failed };
        }
        busy = false;
        if (result?.cancelled) return render({ ...latest, flash: '' });
        if (result?.relogin && result.accountId && !expired.includes(result.accountId)) expired = [...expired, result.accountId];
        if (result?.ok && chosen) expired = expired.filter((id) => id !== chosen);
        if (result?.ok) characterMessage = '';
        const opener = result?.opener || latest.opener;
        const starts = result?.starts || (opener === 'find' ? undefined : latest.starts);
        if (!result?.ok) {
            render({ ...latest, opener, starts, flash: '', error: result?.error || TEXT.failed });
            if (characterData && !chosen) window.microbotCharacterSelect?.open?.();
            return;
        }
        clearTimeout(flashTimer);
        render({ ...latest, opener, starts, error: '', flash: result.message });
        flashTimer = setTimeout(() => {
            if (latest.flash) render({ ...latest, flash: '' });
        }, FLASH_MS);
    };

    const press = () => {
        const action = $('runelite-loader-action')?.dataset.action;
        if (action === 'open' || action === 'find') launchRuneLite(action);
        else act('install');
    };

    const init = () => {
        $('runelite-loader-action')?.addEventListener('click', press);
        $('runelite-play')?.addEventListener('click', () => {
            // progress and errors show on the stage, so bring it back from behind the website
            showWebsite(false);
            press();
        });
        $('runelite-loader-open')?.addEventListener('click', () => {
            const action = $('runelite-loader-open').dataset.action;
            if (action === 'open' || action === 'find') launchRuneLite(action);
        });
        $('runelite-loader-change')?.addEventListener('click', () => launchRuneLite('find'));
        $('runelite-loader-remove')?.addEventListener('click', () => act('remove'));
        document.querySelectorAll('.mode-option').forEach((option) => {
            option.addEventListener('click', () => choose(option.dataset.mode));
        });
        $('session-recorder-switch')?.addEventListener('change', (event) => toggleRecorder(event.target.checked));
        $('session-recorder-recordings')?.addEventListener('click', () => openRecordings().catch(() => {}));
        recorderApi()?.onStatus?.((view) => renderRecorder(view));
        api()?.onLaunchStatus?.((data) => {
            if (busy && data?.text) render({ ...latest, flash: data.text });
        });
        api()?.onStartProblem?.((data) => {
            if (!data?.text) return;
            startProblem = data.text;
            render({ ...latest, flash: '' });
            refresh();
        });
        api()?.onProgress?.((data) => {
            if (busy && data?.text) render({ visible: true, state: 'working', progress: data.text, mode });
        });
        window.electron?.ipcRenderer?.receive('auth:changed', () => refresh());
        refresh();
    };

    window.refreshRuneliteLoader = refresh;
    window.refreshRuneliteCharacters = refreshCharacters;
    window.showMicrobotStage = () => showWebsite(false);
    init();
})();
