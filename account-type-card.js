(() => {
    'use strict';

    const TEXT = {
        pickMode: 'Game mode',
        pickBuild: 'Build',
        notSet: 'Not set',
        next: 'For the next Jagex account you add.',
        unset: 'Pick what this account should become.',
        saved: 'Saved in its memory file.',
        inGame: "On a new account, pick this at the Ironman tutor before leaving Tutorial Island. It can't be turned on later.",
        hardcoreWorlds: "On a new account, join at Death's Delegate before leaving Tutorial Island. Members only.",
        combat: (level) => `Combat level up to ${level}`,
        edited: 'with your own levels',
        memoryOf: (name) => `Memory of ${name}`,
        savedFile: 'Saved.',
        unsaved: 'You have unsaved changes. Close again to drop them.',
        failed: 'Something went wrong. Try again in a minute.'
    };

    const SHORT = { Attack: 'Attack', Strength: 'Strength', Defence: 'Defence', Hitpoints: 'Hits', Prayer: 'Prayer', Ranged: 'Ranged', Magic: 'Magic' };
    const MAX_LEVEL = 99;

    const find = (list, id) => (list || []).find((entry) => entry.id === id) || null;

    /** What the picker and the stage show for the plan the launcher sent. */
    const typeView = (plan, { name = null } = {}) => {
        const mode = find(plan?.modes, plan?.mode);
        const build = find(plan?.builds, plan?.build);
        const modeName = mode ? mode.name : plan?.ownMode || '';
        const buildName = build ? build.name : plan?.ownBuild || '';
        const levels = plan?.levels ? Object.entries(plan.levels).map(([skill, level]) => ({ skill, label: SHORT[skill] || skill, level, heat: (level - 1) / (MAX_LEVEL - 1) })) : [];
        let note = TEXT.unset;
        if (!plan?.accountId) note = TEXT.next;
        else if (mode?.id === 'hardcore-worlds') note = TEXT.hardcoreWorlds;
        else if (mode && mode.id !== 'regular') note = TEXT.inGame;
        else if (modeName || buildName) note = TEXT.saved;
        const about = buildName ? [TEXT.combat(plan.combat), plan.edited ? TEXT.edited : ''].filter(Boolean).join(', ') : mode ? mode.about : '';
        return {
            modeLabel: modeName || TEXT.pickMode,
            buildLabel: buildName || TEXT.pickBuild,
            modeIcon: mode ? mode.icon : 'none',
            modeSet: Boolean(modeName),
            buildSet: Boolean(buildName),
            names: [modeName, buildName].filter(Boolean),
            value: [modeName, buildName].filter(Boolean).join(', ') || TEXT.notSet,
            levels,
            about,
            note,
            error: plan?.error || '',
            canOpenFile: Boolean(plan?.accountId),
            memoryTitle: TEXT.memoryOf(name || '')
        };
    };

    /** The option the arrow keys, Home, End and typing move to. */
    const nextOption = (names, current, key, typed = '') => {
        const last = names.length - 1;
        if (key === 'ArrowDown') return Math.min(last, current + 1);
        if (key === 'ArrowUp') return Math.max(0, current - 1);
        if (key === 'Home') return 0;
        if (key === 'End') return last;
        if (!typed) return current;
        const start = typed.length === 1 ? current + 1 : current;
        const order = names.map((_, index) => (Math.max(0, start) + index) % names.length);
        const match = order.find((index) => names[index].toLowerCase().startsWith(typed.toLowerCase()));
        return match === undefined ? current : match;
    };

    /** What the text box holds after an answer from the launcher: what the member typed while waiting is kept. */
    const textAfter = (typed, before, answer) => (typed === before ? answer : typed);

    if (typeof document === 'undefined') {
        module.exports = { TEXT, typeView, nextOption, textAfter };
        return;
    }

    const $ = (id) => document.getElementById(id);
    const api = () => window.electron?.runeliteLoader;
    const element = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    let target = { shown: false, accountId: null, name: null, disabled: false };
    let plan = null;
    let requests = 0;
    let memory = null;
    let dropWarned = false;

    const badge = (icon) => {
        const node = element('span', 'type-badge');
        node.dataset.icon = icon;
        node.setAttribute('aria-hidden', 'true');
        return node;
    };

    const picker = (kind, options) => {
        const button = $(`account-${kind}-button`);
        const list = $(`account-${kind}-list`);
        let active = -1;
        let typed = '';
        let typedAt = 0;

        const rows = () => [...list.querySelectorAll('[role="option"]')];
        const isOpen = () => !list.hidden;

        const mark = (index) => {
            active = index;
            rows().forEach((row, position) => row.classList.toggle('active', position === index));
            const row = rows()[index];
            if (!row) return;
            button.setAttribute('aria-activedescendant', row.id);
            row.scrollIntoView({ block: 'nearest' });
        };

        const close = () => {
            list.hidden = true;
            button.setAttribute('aria-expanded', 'false');
            button.removeAttribute('aria-activedescendant');
        };

        const draw = () => {
            let group = null;
            const nodes = [];
            options().forEach((option, index) => {
                if (option.group && option.group !== group) {
                    group = option.group;
                    nodes.push(element('div', 'type-group', group));
                }
                const selected = option.id === plan?.[kind];
                const row = element('div', 'type-option');
                row.id = `account-${kind}-${option.id}`;
                row.setAttribute('role', 'option');
                row.setAttribute('aria-selected', String(selected));
                if (option.icon) row.append(badge(option.icon));
                const text = element('span', 'type-option-text');
                text.append(element('span', 'type-option-name', option.name), element('span', 'type-option-about', option.about));
                row.append(text);
                if (option.combat) row.append(element('span', 'type-option-combat', `Lvl ${option.combat}`));
                row.addEventListener('mousemove', () => active !== index && mark(index));
                row.addEventListener('click', () => pick(index));
                nodes.push(row);
            });
            list.replaceChildren(...nodes);
        };

        const open = () => {
            if (button.disabled) return;
            pickers.forEach((other) => other.close());
            draw();
            list.hidden = false;
            button.setAttribute('aria-expanded', 'true');
            list.scrollIntoView({ block: 'nearest' });
            mark(Math.max(0, options().findIndex((option) => option.id === plan?.[kind])));
        };

        const pick = (index) => {
            const option = options()[index];
            close();
            button.focus();
            if (option && option.id !== plan?.[kind]) choose({ [kind]: option.id });
        };

        button.addEventListener('click', () => (isOpen() ? close() : open()));
        button.addEventListener('blur', () => close());
        // keeps the focus on the button, so the click on an option arrives before the list closes
        list.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('keydown', (event) => {
            const { key } = event;
            if (key === 'Tab') return;
            if (key === 'Escape') {
                if (isOpen()) event.stopPropagation();
                return close();
            }
            if (!isOpen()) {
                if (key === 'ArrowDown' || key === 'ArrowUp') {
                    event.preventDefault();
                    open();
                }
                return;
            }
            if (key === 'Enter' || (key === ' ' && !typed)) {
                event.preventDefault();
                return pick(active);
            }
            const letter = key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
            if (letter) {
                typed = event.timeStamp - typedAt > 700 ? key : typed + key;
                typedAt = event.timeStamp;
            } else typed = '';
            const next = nextOption(options().map((option) => option.name), active, key, letter ? typed : '');
            if (letter || next !== active) event.preventDefault();
            if (next !== active) mark(next);
        });
        return { close };
    };

    const label = (button, text, set, icon) => {
        const key = JSON.stringify([text, set, icon]);
        if (button.dataset.shown === key) return;
        button.dataset.shown = key;
        button.classList.toggle('unset', !set);
        button.replaceChildren(...(icon ? [badge(icon)] : []), element('span', 'type-button-text', text));
        button.title = set ? text : '';
    };

    const renderForge = (view) => {
        const forge = $('account-forge');
        forge.hidden = !target.shown || !view.names.length;
        const name = $('account-forge-name');
        name.replaceChildren(...view.names.flatMap((part, index) => (index ? [element('i', 'forge-plus'), element('span', '', part)] : [element('span', '', part)])));
        $('account-forge-about').textContent = view.about;
        const box = $('account-forge-levels');
        box.hidden = !view.levels.length;
        if (box.children.length !== view.levels.length) {
            box.replaceChildren(
                ...view.levels.map(() => {
                    const mold = element('div', 'forge-mold');
                    mold.append(element('b'), element('span'));
                    return mold;
                })
            );
            void box.offsetHeight; // the molds start empty, so the lava rises when the levels arrive
        }
        view.levels.forEach((entry, index) => {
            const mold = box.children[index];
            mold.style.setProperty('--fill', entry.heat.toFixed(3));
            mold.classList.toggle('cold', entry.heat < 0.12);
            mold.children[0].textContent = entry.level;
            mold.children[1].textContent = entry.label;
        });
    };

    const render = () => {
        const box = $('account-type');
        if (!box) return;
        const view = typeView(plan, target);
        box.hidden = !target.shown || !plan;
        label($('account-mode-button'), view.modeLabel, view.modeSet, view.modeIcon);
        label($('account-build-button'), view.buildLabel, view.buildSet, null);
        ['mode', 'build'].forEach((kind) => ($(`account-${kind}-button`).disabled = target.disabled));
        $('account-type-value').textContent = view.value;
        $('account-type-value').title = view.value;
        $('account-type-note').textContent = view.note;
        $('account-type-error').textContent = box.hidden ? '' : view.error;
        $('account-memory-open').hidden = !view.canOpenFile;
        renderForge(view);
    };

    const refresh = async () => {
        if (!target.shown || !api()?.accountType) return;
        const request = ++requests;
        let next;
        try {
            next = await api().accountType(target.accountId);
        } catch (error) {
            next = plan && { ...plan, error: TEXT.failed };
        }
        if (request !== requests) return;
        plan = next;
        render();
    };

    const choose = async (choice) => {
        const request = ++requests;
        const { accountId } = target;
        let next;
        try {
            next = await api().setAccountType(accountId, choice);
        } catch (error) {
            next = { ...plan, error: TEXT.failed };
        }
        if (request !== requests) return;
        plan = next;
        render();
        window.refreshRuneliteCharacters?.();
        if (memory?.accountId === accountId && !dirty()) loadMemory();
    };

    const show = (next) => {
        const moved = next.shown !== target.shown || next.accountId !== target.accountId;
        target = next;
        if (moved) {
            pickers.forEach((entry) => entry.close());
            if (memory && (!next.shown || memory.accountId !== next.accountId) && !dirty()) closeMemory();
            refresh();
        }
        render();
    };

    const dirty = () => Boolean(memory) && $('account-memory-text').value !== memory.text.replace(/\r\n?/g, '\n');

    const say = (text, bad = false) => {
        const message = $('account-memory-message');
        message.textContent = text;
        message.classList.toggle('bad', bad);
    };

    const showMemory = (result, before) => {
        if (result.text === undefined) {
            say(result.error || TEXT.failed, true);
            $('account-memory-reload').hidden = !result.changed;
            return;
        }
        memory = { ...memory, text: result.text, version: result.version };
        const box = $('account-memory-text');
        const kept = textAfter(box.value, before, result.text);
        if (box.value !== kept) box.value = kept;
        $('account-memory-path').textContent = result.file;
        $('account-memory-path').title = result.file;
        $('account-memory-reload').hidden = true;
        dropWarned = false;
        say(result.saved ? TEXT.savedFile : '');
    };

    const loadMemory = async () => {
        const { accountId } = memory;
        const before = $('account-memory-text').value;
        let result;
        try {
            result = await api().memory(accountId);
        } catch (error) {
            result = { error: TEXT.failed };
        }
        if (memory?.accountId === accountId) showMemory(result, before);
    };

    const openMemory = async () => {
        if (!target.accountId) return;
        if (memory?.accountId === target.accountId) return $('account-memory-text').focus();
        if (dirty()) return say(TEXT.unsaved, true);
        window.showMicrobotStage?.();
        memory = { accountId: target.accountId, text: '', version: null };
        $('account-memory-text').value = '';
        $('account-memory-path').textContent = '';
        $('account-memory-title').textContent = TEXT.memoryOf(target.name);
        say('');
        $('account-memory').hidden = false;
        await loadMemory();
        $('account-memory-text').focus();
    };

    function closeMemory() {
        memory = null;
        $('account-memory').hidden = true;
    }

    const leaveMemory = () => {
        if (dirty() && !dropWarned) {
            dropWarned = true;
            return say(TEXT.unsaved, true);
        }
        closeMemory();
        $('account-memory-open').focus();
    };

    const saveMemory = async () => {
        if (!memory || memory.version === null) return;
        const { accountId, version } = memory;
        const save = $('account-memory-save');
        const before = $('account-memory-text').value;
        save.disabled = true;
        let result;
        try {
            result = await api().saveMemory(accountId, before, version);
        } catch (error) {
            result = { error: TEXT.failed };
        }
        save.disabled = false;
        if (memory?.accountId !== accountId) return;
        showMemory(result, before);
        if (result.saved) {
            refresh();
            window.refreshRuneliteCharacters?.();
        }
    };

    const showFolder = async () => {
        if (!memory) return;
        try {
            const result = await api().showMemory(memory.accountId);
            if (result?.error) say(result.error, true);
        } catch (error) {
            say(TEXT.failed, true);
        }
    };

    const pickers = $('account-type') ? [picker('mode', () => plan?.modes || []), picker('build', () => plan?.builds || [])] : [];
    $('account-memory-open')?.addEventListener('click', () => openMemory());
    $('account-memory-close')?.addEventListener('click', () => leaveMemory());
    $('account-memory-reload')?.addEventListener('click', () => loadMemory());
    $('account-memory-save')?.addEventListener('click', () => saveMemory());
    $('account-memory-folder')?.addEventListener('click', () => showFolder());
    $('account-memory-text')?.addEventListener('input', () => {
        dropWarned = false;
        say('');
    });
    $('account-memory')?.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') leaveMemory();
        if (event.key.toLowerCase() === 's' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            saveMemory();
        }
    });
    // the member may have edited the file in another program
    window.addEventListener('focus', () => {
        refresh();
        if (target.shown) window.refreshRuneliteCharacters?.();
        if (memory && !dirty()) loadMemory();
    });

    window.microbotAccountType = { show };
})();
