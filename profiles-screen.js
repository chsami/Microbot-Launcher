(() => {
    'use strict';

    const NAME_MAX = 32;
    const DEFAULT_NAME = 'default';

    const state = {
        profiles: [],
        query: '',
        editing: null,
        confirming: null,
        busy: false,
        // profile that new accounts start on (resource_versions.json default_profile)
        defaultProfile: DEFAULT_NAME,
    };

    const names = () => state.profiles.map((profile) => profile.name);

    const $ = (id) => document.getElementById(id);

    const icon = (paths) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '15');
        svg.setAttribute('height', '15');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        paths.forEach((d) => {
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', d);
            svg.appendChild(path);
        });
        return svg;
    };

    const ICONS = {
        rename: ['M4 20h4L19 9l-4-4L4 16v4z', 'M13.5 6.5l4 4'],
        remove: ['M6 6l12 12', 'M18 6L6 18'],
        newAccount: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8z', 'M19 8v6', 'M22 11h-6'],
    };

    const button = (className, label, attributes = {}) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = className;
        element.textContent = label;
        Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
        return element;
    };

    const iconButton = (action, name, label, paths, extraClass = '') => {
        const element = button(`profile-icon-button ${extraClass}`.trim(), '', {
            'data-action': action,
            'data-name': name,
            title: label,
            'aria-label': label,
        });
        element.appendChild(icon(paths));
        return element;
    };

    const displayName = (name) => (name === DEFAULT_NAME ? 'Default' : name);

    const sortNames = (names) => [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

    const activeName = () => $('profile')?.value || DEFAULT_NAME;

    const setError = (message) => {
        const element = $('profiles-error');
        if (element) element.textContent = message;
    };

    const updateSummary = () => {
        const count = state.profiles.length + 1;
        const summary = $('profiles-summary');
        if (summary) {
            summary.textContent = `${count} ${count === 1 ? 'profile' : 'profiles'} on this PC`;
        }
    };

    const buildNameLine = (name) => {
        const line = document.createElement('div');
        line.className = 'profile-name-line';
        const label = document.createElement('span');
        label.className = 'profile-name';
        label.textContent = displayName(name);
        line.appendChild(label);
        if (name === activeName()) {
            const badge = document.createElement('span');
            badge.className = 'profile-badge in-use';
            badge.textContent = 'In use';
            line.appendChild(badge);
        }
        if (name === state.defaultProfile) {
            const badge = document.createElement('span');
            badge.className = 'profile-badge starting';
            badge.textContent = 'New accounts start here';
            line.appendChild(badge);
        }
        return line;
    };

    const isPending = (name) => state.profiles.some((profile) => profile.pending && profile.name === name);

    const buildMeta = (name) => {
        const meta = document.createElement('div');
        meta.className = 'profile-meta';
        const chip = document.createElement('span');
        chip.className = 'sync-chip local';
        if (name === DEFAULT_NAME) {
            chip.textContent = 'Built in';
        } else if (isPending(name)) {
            chip.textContent = 'New';
            chip.title = 'Set up the first time you start a client with this profile';
        } else {
            chip.textContent = 'On this PC';
        }
        meta.appendChild(chip);
        return meta;
    };

    const buildEditRow = (name) => {
        const row = document.createElement('li');
        row.className = 'profile-row is-editing';
        const form = document.createElement('form');
        form.className = 'profile-edit-form';
        form.dataset.name = name;
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = NAME_MAX;
        input.value = name;
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('aria-label', `New name for ${name}`);
        input.className = 'profile-edit-input';
        const save = button('profiles-inline-primary', 'Save', { type: 'submit' });
        save.type = 'submit';
        const cancel = button('profiles-inline-secondary', 'Cancel', { 'data-action': 'cancel-edit' });
        form.append(input, save, cancel);
        row.appendChild(form);
        return row;
    };

    const buildConfirmRow = (name) => {
        const row = document.createElement('li');
        row.className = 'profile-row is-confirming';
        const text = document.createElement('p');
        text.className = 'profile-confirm-text';
        text.textContent = `Delete "${name}"? This can't be undone.`;
        const actions = document.createElement('div');
        actions.className = 'profile-confirm-actions';
        const cancel = button('profiles-inline-secondary', 'Keep', { 'data-action': 'cancel-delete' });
        const confirm = button('profiles-inline-danger', 'Delete', { 'data-action': 'confirm-delete', 'data-name': name });
        actions.append(cancel, confirm);
        row.append(text, actions);
        return row;
    };

    const buildRow = (name) => {
        if (name === state.editing) return buildEditRow(name);
        if (name === state.confirming) return buildConfirmRow(name);

        const row = document.createElement('li');
        row.className = 'profile-row';
        if (name === activeName()) row.classList.add('is-active');

        const main = document.createElement('div');
        main.className = 'profile-main';
        main.append(buildNameLine(name), buildMeta(name));

        const actions = document.createElement('div');
        actions.className = 'profile-actions';
        const isStarting = name === state.defaultProfile;
        const startHere = iconButton(
            'default',
            name,
            isStarting ? `New accounts start here (${displayName(name)})` : `Start new accounts on ${displayName(name)}`,
            ICONS.newAccount,
            'profile-default-button'
        );
        startHere.setAttribute('aria-pressed', isStarting ? 'true' : 'false');
        actions.appendChild(startHere);
        const inUse = name === activeName();
        const use = button(inUse ? 'profile-use-button is-current' : 'profile-use-button', inUse ? 'In use' : 'Use', {
            'data-action': 'use',
            'data-name': name,
        });
        use.disabled = inUse;
        actions.appendChild(use);

        if (isPending(name)) {
            actions.append(
                iconButton('rename', name, `Rename ${name}`, ICONS.rename),
                iconButton('delete', name, `Delete ${name}`, ICONS.remove, 'profile-delete-button')
            );
        }

        row.append(main, actions);
        return row;
    };

    const render = () => {
        const list = $('profiles-list');
        const empty = $('profiles-empty');
        if (!list) return;
        const query = state.query.trim().toLowerCase();
        const visible = [DEFAULT_NAME, ...sortNames(names())].filter(
            (name) => !query || displayName(name).toLowerCase().includes(query)
        );
        list.replaceChildren(...visible.map(buildRow));
        if (empty) empty.classList.toggle('auth-hidden', visible.length > 0);
        updateSummary();
    };

    const load = async () => {
        let profiles = [];
        try {
            const result = await window.electron.listProfileDetails();
            if (Array.isArray(result)) profiles = result;
        } catch (error) {
            profiles = [];
        }
        try {
            const saved = (await window.electron.readProperties())?.default_profile;
            state.defaultProfile = typeof saved === 'string' && saved ? saved : DEFAULT_NAME;
        } catch (error) {
            state.defaultProfile = DEFAULT_NAME;
        }
        state.profiles = profiles.filter(
            (profile) => typeof profile?.name === 'string' && profile.name.toLowerCase() !== DEFAULT_NAME
        );
    };

    const syncSelect = (selected) => {
        const select = $('profile');
        if (!select) return;
        const options = [DEFAULT_NAME, ...names()].map((name) => new Option(displayName(name), name));
        select.replaceChildren(...options);
        select.value = names().includes(selected) ? selected : DEFAULT_NAME;
    };

    const run = async (action) => {
        if (state.busy) return null;
        state.busy = true;
        try {
            return await action();
        } catch (error) {
            return { error: 'Something went wrong. Try again.' };
        } finally {
            state.busy = false;
        }
    };

    const hideNewForm = () => {
        $('profiles-new-form')?.classList.add('auth-hidden');
        const input = $('profiles-new-input');
        if (input) input.value = '';
    };

    const showNewForm = () => {
        state.editing = null;
        state.confirming = null;
        setError('');
        $('profiles-new-form')?.classList.remove('auth-hidden');
        $('profiles-new-input')?.focus();
        render();
    };

    const startEdit = (name) => {
        hideNewForm();
        state.confirming = null;
        state.editing = name;
        setError('');
        render();
        const input = document.querySelector('.profile-edit-input');
        input?.focus();
        input?.select();
    };

    const finishEdit = async (original, raw) => {
        const wasActive = activeName() === original;
        const result = await run(() => window.electron.renameProfile(original, raw));
        if (!result) return;
        if (result.error) {
            setError(result.error);
            document.querySelector('.profile-edit-input')?.focus();
            return;
        }
        await load();
        syncSelect(wasActive ? result.name : activeName());
        state.editing = null;
        setError('');
        render();
    };

    const remove = async (name) => {
        const result = await run(() => window.electron.deleteProfile(name));
        if (!result) return;
        if (result.error) {
            setError(result.error);
            return;
        }
        await load();
        syncSelect(activeName() === name ? DEFAULT_NAME : activeName());
        state.confirming = null;
        setError('');
        render();
    };

    const createProfile = async (input) => {
        const result = await run(() => window.electron.createProfile(input.value));
        if (!result) return;
        if (result.error) {
            setError(result.error);
            input.focus();
            return;
        }
        await load();
        syncSelect(activeName());
        hideNewForm();
        setError('');
        render();
    };

    const useProfile = (name) => {
        const select = $('profile');
        if (select) {
            if (![...select.options].some((option) => option.value === name)) {
                select.add(new Option(displayName(name), name));
            }
            select.value = name;
            select.dispatchEvent(new Event('change'));
        }
        close();
    };

    const onKey = (event) => {
        if (event.key !== 'Escape') return;
        if (state.editing || state.confirming) {
            state.editing = null;
            state.confirming = null;
            setError('');
            render();
            return;
        }
        if (!$('profiles-new-form')?.classList.contains('auth-hidden')) {
            hideNewForm();
            setError('');
            return;
        }
        close();
    };

    const renderCloudCard = async () => {
        let status = null;
        try {
            status = await window.electron.auth.status();
        } catch (error) {
            status = null;
        }
        const email = status?.authenticated ? status?.user?.email : '';
        const title = $('profiles-cloud-title');
        const text = $('profiles-cloud-text');
        if (title) title.textContent = email ? `Signed in as ${email}` : 'Bot alerts';
        if (text) {
            text.textContent = email
                ? 'Turn bot alerts on or off for each Jagex account with "Show this account on the dashboard", under the Jagex Account list. Cloud backup for profiles is coming soon.'
                : 'Sign in to hear on Discord or by email when a bot stops. Profile backup is coming soon.';
        }
        $('profiles-sign-in')?.classList.toggle('auth-hidden', Boolean(email));
    };

    // one profile for new accounts; picking Default clears the saved choice
    const setStartingProfile = async (name) => {
        const save = async (properties) => {
            if (name === DEFAULT_NAME) delete properties.default_profile;
            else properties.default_profile = name;
            await window.electron.writeProperties(properties);
            window.labelProfileOptions?.(properties);
        };
        try {
            await (typeof window.withProperties === 'function'
                ? window.withProperties(save)
                : save(await window.electron.readProperties()));
        } catch (error) {
            window.electron.logError?.(`Could not save the profile for new accounts: ${error?.message || error}`);
            setError('Could not save which profile new accounts start on. Try again.');
            return;
        }
        setError('');
        state.defaultProfile = name;
        render();
    };

    const open = async () => {
        await Promise.all([load(), renderCloudCard()]);
        state.query = '';
        state.editing = null;
        state.confirming = null;
        const search = $('profiles-search');
        if (search) search.value = '';
        hideNewForm();
        setError('');
        render();
        $('profiles-modal')?.classList.remove('auth-hidden');
        document.addEventListener('keydown', onKey);
        requestAnimationFrame(() => search?.focus());
    };

    const close = () => {
        $('profiles-modal')?.classList.add('auth-hidden');
        document.removeEventListener('keydown', onKey);
        $('manage-profiles')?.focus();
    };

    const init = () => {
        const modal = $('profiles-modal');
        if (!modal) return;

        $('manage-profiles')?.addEventListener('click', open);
        $('profiles-close')?.addEventListener('click', close);
        modal.addEventListener('click', (event) => {
            if (event.target === modal) close();
        });

        $('profiles-search')?.addEventListener('input', (event) => {
            state.query = event.target.value;
            render();
        });

        $('profiles-new')?.addEventListener('click', showNewForm);
        $('profiles-new-cancel')?.addEventListener('click', () => {
            hideNewForm();
            setError('');
        });
        $('profiles-new-form')?.addEventListener('submit', (event) => {
            event.preventDefault();
            createProfile($('profiles-new-input'));
        });

        $('profiles-list')?.addEventListener('click', (event) => {
            const target = event.target.closest('button');
            if (!target) return;
            const action = target.dataset.action;
            const name = target.dataset.name;
            if (action === 'use') useProfile(name);
            if (action === 'default') setStartingProfile(name);
            if (action === 'rename') startEdit(name);
            if (action === 'delete') {
                state.editing = null;
                state.confirming = name;
                setError('');
                render();
            }
            if (action === 'cancel-edit') {
                state.editing = null;
                setError('');
                render();
            }
            if (action === 'cancel-delete') {
                state.confirming = null;
                render();
            }
            if (action === 'confirm-delete') remove(name);
        });

        $('profiles-list')?.addEventListener('submit', (event) => {
            const form = event.target.closest('.profile-edit-form');
            if (!form) return;
            event.preventDefault();
            finishEdit(form.dataset.name, form.querySelector('input').value);
        });

        $('profiles-sign-in')?.addEventListener('click', () => {
            close();
            if (typeof window.showAuthModal === 'function') window.showAuthModal();
        });
    };

    init();
})();
