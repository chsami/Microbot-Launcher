(() => {
    'use strict';

    const NEW_STYLE = 'new';

    const TEXT = {
        rowIdle: 'Record how you move, click and type',
        rowStyles: (names) => `${names.length === 1 ? names[0] : `${names.length} styles`}. Record or manage`,
        rowRecording: (time) => `Recording, ${time}`,
        rowReview: 'A recording is waiting to be saved.',
        record: 'Record',
        starting: 'Starting...',
        password: 'Your computer asks for your password once, because this reads input outside the launcher.',
        recording: 'Play or work as you normally do. Moves that end in a click count.',
        review: 'Name the recording and save it, so you can pick it in RuneLite.',
        saving: (progress) => (progress > 0 ? `Uploading, ${Math.round(progress * 100)}%` : 'Uploading...'),
        newStyle: 'A new style',
        addTo: (name) => `Add to ${name}`,
        noStyles: 'You have no styles yet.',
        fromEmulator: 'from the Emulator',
        rename: 'Rename',
        remove: 'Delete',
        confirmRemove: (name) => `Delete ${name}?`,
        confirmRemoveDetail: 'Its recordings are deleted from your Microbot account. Game accounts that already use it keep moving the way they do now.',
        confirmDiscard: 'Discard this recording?',
        confirmDiscardDetail: 'It was not uploaded, so it is gone for good.',
        saved: (name) => `Saved. In RuneLite, open Microbot++, then Account, and pick ${name} under Mouse profile.`,
        account: (email) => (email ? `Saved to your Microbot account ${email}.` : ''),
        failed: 'Something went wrong. Try again in a minute.'
    };

    const { addCounts, styleProgress, drawProgress } = typeof document === 'undefined' ? require('./mouse-style-progress') : window.mouseStyleProgress;

    const clock = (seconds) => {
        const pad = (value) => String(value).padStart(2, '0');
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor(seconds / 60) % 60;
        return hours ? `${hours}:${pad(minutes)}:${pad(seconds % 60)}` : `${minutes}:${pad(seconds % 60)}`;
    };

    const plural = (count, word) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;

    const styleNote = (style) => {
        const parts = [];
        if (style.counts) {
            const { percent, level } = styleProgress(style.counts);
            parts.push(level ? `${level}, ${percent}%` : `${percent}%`);
        }
        if (style.minutes > 0) parts.push(`${style.minutes} min`);
        if (style.recordings > 0) parts.push(plural(style.recordings, 'recording'));
        if (!parts.length) parts.push('nothing recorded yet');
        if (!style.recorded) parts.push(TEXT.fromEmulator);
        return parts.join(', ');
    };

    /** Everything the dialog and the sidebar row show for the state the launcher sent. */
    const recorderView = (state, chosen = state?.into) => {
        const phase = state?.phase || 'idle';
        const counts = state?.counts || { moves: 0, left: 0, right: 0, keys: 0 };
        const time = clock(state?.seconds || 0);
        const styles = state?.styles || [];
        const recorded = styles.filter((style) => style.recorded);
        const live = phase === 'recording';
        const before = live ? state.into : chosen;
        const kept = phase === 'review' || phase === 'saving';
        let row = styles.length ? TEXT.rowStyles(styles.map((style) => style.name)) : TEXT.rowIdle;
        if (live) row = TEXT.rowRecording(time);
        else if (kept) row = TEXT.rowReview;
        return {
            phase,
            row,
            live,
            showIntro: phase === 'idle' || phase === 'starting',
            showMeter: live || kept,
            showSave: kept,
            showOverlay: live && state.overlayHidden === true,
            busy: phase === 'starting' || phase === 'saving',
            time,
            lead: live ? TEXT.recording : phase === 'saving' ? TEXT.saving(state.progress) : kept ? TEXT.review : '',
            tallies: [
                { label: 'moves', value: counts.moves },
                { label: 'left clicks', value: counts.left },
                { label: 'right clicks', value: counts.right },
                { label: 'typed keys', value: counts.keys }
            ],
            progress: styleProgress(addCounts(styles.find((style) => style.id === before)?.counts, counts), { keys: state?.keys !== false }),
            targets: [{ value: NEW_STYLE, label: TEXT.newStyle }, ...recorded.map((style) => ({ value: style.id, label: TEXT.addTo(style.name) }))],
            styles: styles.map((style) => ({ id: style.id, name: style.name, note: styleNote(style), editable: style.recorded })),
            canContinue: recorded.length > 0,
            password: state?.needsPassword ? TEXT.password : '',
            account: TEXT.account(state?.account),
            error: state?.error || ''
        };
    };

    if (typeof document === 'undefined') {
        module.exports = { TEXT, NEW_STYLE, clock, styleNote, recorderView };
        return;
    }

    const $ = (id) => document.getElementById(id);
    const api = () => window.electron?.mouseRecorder;
    const element = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    let latest = null;
    let saved = '';
    let renaming = null;
    let drawnStyles = '';
    let offered = null;

    const link = (text, onClick) => {
        const button = element('button', 'loader-card-link', text);
        button.type = 'button';
        button.addEventListener('click', onClick);
        return button;
    };

    const styleRow = (style) => {
        const row = element('li', 'recorder-style');
        if (renaming === style.id) {
            const form = element('form', 'recorder-rename');
            const input = element('input', 'recorder-input');
            input.value = style.name;
            input.maxLength = 24;
            input.setAttribute('aria-label', `New name of ${style.name}`);
            const save = element('button', 'loader-card-link', 'Save name');
            save.type = 'submit';
            form.append(input, save, link('Cancel', () => rename(null)));
            form.addEventListener('submit', (event) => {
                event.preventDefault();
                renaming = null;
                run(() => api().rename({ id: style.id, name: input.value }));
            });
            row.append(form);
            return row;
        }
        const text = element('span', 'recorder-style-text');
        text.append(element('span', 'recorder-style-name', style.name), element('span', 'recorder-style-note', style.note));
        row.append(text);
        if (style.editable) row.append(link(TEXT.rename, () => rename(style.id)), link(TEXT.remove, () => remove(style)));
        return row;
    };

    const drawStyles = (styles) => {
        const key = JSON.stringify([styles, renaming]);
        if (key === drawnStyles) return;
        drawnStyles = key;
        const list = $('recorder-styles');
        list.replaceChildren(...(styles.length ? styles.map(styleRow) : [element('li', 'recorder-style-note', TEXT.noStyles)]));
        list.querySelector('input')?.select();
    };

    const drawTargets = (select, targets) => {
        const key = JSON.stringify(targets);
        if (select.dataset.options !== key) {
            const before = select.value;
            select.replaceChildren(
                ...targets.map(({ value, label }) => {
                    const option = element('option', '', label);
                    option.value = value;
                    return option;
                })
            );
            select.value = targets.some(({ value }) => value === before) ? before : NEW_STYLE;
            select.dataset.options = key;
        }
    };

    const render = (state) => {
        latest = state;
        const targets = recorderView(state).targets;
        drawTargets($('recorder-into'), targets);
        drawTargets($('recorder-target'), targets);
        // The recording was started for a style, so saving offers that one until the member picks another.
        const kept = state.phase === 'review' || state.phase === 'saving';
        if (!kept) offered = null;
        else if (offered !== state.into) {
            offered = state.into;
            if (state.into && targets.some(({ value }) => value === state.into)) $('recorder-target').value = state.into;
        }
        const view = recorderView(state, $('recorder-target').value);
        $('recorder-name-row').hidden = $('recorder-target').value !== NEW_STYLE;
        $('recorder-into-row').hidden = !view.canContinue;
        $('mouse-recorder-open').classList.toggle('recording', view.live);
        $('mouse-recorder-hint').textContent = view.row;
        $('recorder-intro').hidden = !view.showIntro;
        $('recorder-password').textContent = view.password;
        $('recorder-account').textContent = view.account;
        $('recorder-meter').hidden = !view.showMeter;
        $('recorder-meter').classList.toggle('live', view.live);
        $('recorder-clock').textContent = view.time;
        $('recorder-lead').textContent = view.lead;
        $('recorder-tallies').replaceChildren(
            ...view.tallies.map(({ label, value }) => {
                const tally = element('div', 'recorder-tally');
                tally.append(element('strong', '', value.toLocaleString('en-US')), element('span', '', label));
                return tally;
            })
        );
        $('recorder-percent').textContent = `${view.progress.percent}%`;
        $('recorder-goal').textContent = view.progress.hint;
        drawProgress($('recorder-track'), $('recorder-parts'), view.progress);
        $('recorder-save-form').hidden = !view.showSave;
        $('recorder-overlay').hidden = !view.showOverlay;
        drawStyles(view.styles);
        $('recorder-start').hidden = !view.showIntro;
        $('recorder-start').textContent = view.phase === 'starting' ? TEXT.starting : TEXT.record;
        $('recorder-stop').hidden = !view.live;
        $('recorder-save').hidden = !view.showSave;
        $('recorder-discard').hidden = !view.showSave;
        for (const id of ['recorder-start', 'recorder-save', 'recorder-discard', 'recorder-target', 'recorder-name', 'recorder-into']) $(id).disabled = view.busy;
        const message = $('recorder-message');
        message.textContent = view.error || saved;
        message.classList.toggle('bad', Boolean(view.error));
    };

    const run = async (call) => {
        try {
            render(await call());
        } catch (error) {
            render({ ...latest, error: TEXT.failed });
        }
    };

    const rename = (id) => {
        renaming = id;
        render(latest);
    };

    const confirmed = async (question, detail, button) => {
        const ask = window.electron?.showConfirmationDialog;
        return (await ask(question, detail, question, 'Cancel', button, { defaultId: 0, cancelId: 0, confirmIndex: 1 })) === true;
    };

    const remove = async (style) => {
        if (await confirmed(TEXT.confirmRemove(style.name), TEXT.confirmRemoveDetail, TEXT.remove)) run(() => api().remove({ id: style.id }));
    };

    const save = async () => {
        const target = $('recorder-target').value;
        const name = target === NEW_STYLE ? $('recorder-name').value.trim() : latest.styles.find((style) => style.id === target)?.name;
        await run(() => api().save(target === NEW_STYLE ? { name } : { id: target }));
        if (latest?.phase !== 'idle' || latest.error) return;
        saved = TEXT.saved(name);
        $('recorder-name').value = '';
        render(latest);
    };

    const discard = async () => {
        if (await confirmed(TEXT.confirmDiscard, TEXT.confirmDiscardDetail, 'Discard')) run(() => api().discard());
    };

    const refresh = () => run(() => api().state());

    const open = () => {
        window.showMicrobotStage?.();
        saved = '';
        renaming = null;
        $('mouse-recorder').hidden = false;
        $('recorder-close').focus();
        refresh();
    };

    const close = () => {
        $('mouse-recorder').hidden = true;
        $('mouse-recorder-open').focus();
    };

    const init = () => {
        if (!api() || !$('mouse-recorder')) return;
        $('mouse-recorder-open').hidden = false;
        $('mouse-recorder-open').addEventListener('click', open);
        $('recorder-close').addEventListener('click', close);
        $('recorder-start').addEventListener('click', () => {
            saved = '';
            run(() => api().start({ keys: $('recorder-keys').checked, id: $('recorder-into').value }));
        });
        $('recorder-stop').addEventListener('click', () => run(() => api().stop()));
        $('recorder-save-form').addEventListener('submit', (event) => {
            event.preventDefault();
            save();
        });
        $('recorder-overlay').addEventListener('click', () => run(() => api().showOverlay()));
        $('recorder-discard').addEventListener('click', discard);
        $('recorder-target').addEventListener('change', () => render(latest));
        $('mouse-recorder').addEventListener('keydown', (event) => {
            if (event.key === 'Escape') close();
        });
        api().onStatus((state) => render(state));
        api().onOpen(() => {
            document.querySelector('.mode-option[data-mode="runelite"]')?.click();
            open();
        });
        window.electron?.ipcRenderer?.receive('auth:changed', refresh);
        refresh();
    };

    init();
})();
