(() => {
    'use strict';

    const count = (number, one) => `${number} ${one}${number === 1 ? '' : 's'}`;

    const TEXT = {
        open: { client: 'Import many accounts…', runelite: 'Import many…' },
        running: (done, all) => `Importing, ${done} of ${all}…`,
        plan: 'One row for each Jagex account. You log in on Jagex’s own page, in this order.',
        run: 'Sign in to the marked account in your browser. The next login opens by itself.',
        addRow: 'Add a row',
        paste: 'Paste from a spreadsheet…',
        share: (proxies) => (proxies === 1 ? 'Use my proxy for all' : `Share out my ${proxies} proxies`),
        pasteAbout: 'One Jagex account per line: a note, then a proxy name if you want one. No passwords.',
        pasteExample: 'Fishing account, Amsterdam\nMining account, Frankfurt',
        pasteAdd: 'Add these rows',
        cancel: 'Cancel',
        passwords: 'Leave out the passwords. You type those on Jagex’s own page, so the launcher never needs them.',
        tooMany: (most) => `The list holds up to ${most} accounts.`,
        note: 'A note, only for you',
        ownIp: 'Your own IP',
        pickProxy: 'Pick a proxy',
        noType: 'Not set',
        columns: { note: 'Note', proxy: 'Proxy', profile: 'Profile', ram: 'RAM', mode: 'Game mode', build: 'Build', login: 'Login' },
        todo: 'Not logged in yet',
        waiting: 'Waiting',
        now: 'Log in now',
        skip: 'Skip',
        skipped: 'Skipped',
        added: (number) => `${count(number, 'character')} added`,
        renewed: 'Already here, login renewed',
        none: 'No characters on it',
        removeRow: (number) => `Remove row ${number}`,
        rule: 'New characters get their row’s proxy and setup. Ones already here keep theirs.',
        missing: (number) => `Pick a proxy for ${count(number, 'row')} first.`,
        progress: (done, all) => `${done} of ${all} logged in. You can stop and go on later.`,
        start: (number) => `Log in to ${count(number, 'account')}`,
        stop: 'Stop here',
        stopping: 'Stopping…',
        finished: (characters) => (characters ? `${count(characters, 'character')} added` : 'All logged in'),
        finishedAbout: (accounts) => `From ${count(accounts, 'Jagex account')}.`,
        finish: 'Done',
        failed: 'The Jagex login did not finish. Try again.'
    };

    const MAX_ROWS = 100;
    const FIRST_ROWS = 3;
    const DRAFT_KEY = 'massImportRows';
    const FIELDS = ['note', 'proxy', 'profile', 'ram', 'mode', 'build'];
    const RAM_NAME = (value) => value.replace(/^([\d.]+)([mg])$/i, (_all, size, unit) => `${size} ${unit.toUpperCase()}B`);

    /** `proxy` is '' for the member's own IP, a proxy id, or null while it still has to be picked. */
    const newRow = (defaults, given = {}) => ({ note: '', proxy: '', profile: defaults.profile, ram: defaults.ram, mode: '', build: '', status: 'todo', text: '', names: [], ...given });

    /** Rows from pasted text. A proxy name nobody knows leaves the proxy to be picked, never the member's own IP. */
    const parseLines = (text, proxies) => {
        const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (lines.some((line) => /[^\s:]+@[^\s:]+:\S/.test(line))) return { error: TEXT.passwords, rows: [] };
        const rows = lines.map((line) => {
            const [note, name = ''] = line.split(/[\t,;]/).map((part) => part.trim());
            const wanted = name.toLowerCase();
            const known = proxies.find((proxy) => [proxy.name, proxy.location].some((value) => value.toLowerCase() === wanted));
            return { note: note.slice(0, 80), proxy: wanted ? known?.id ?? null : '' };
        });
        return { rows };
    };

    /** What a saved list still holds, checked against what the launcher knows now. */
    const readDraft = (saved, options, profiles) => {
        if (!Array.isArray(saved)) return [];
        const has = (list, id) => list.some((entry) => entry.id === id);
        return saved.slice(0, MAX_ROWS).filter((row) => row && typeof row === 'object').map((row) =>
            newRow(options.defaults, {
                note: typeof row.note === 'string' ? row.note.slice(0, 80) : '',
                proxy: row.proxy === '' || has(options.proxies, row.proxy) ? row.proxy : null,
                profile: profiles.includes(row.profile) ? row.profile : options.defaults.profile,
                ram: options.ram.includes(row.ram) ? row.ram : options.defaults.ram,
                mode: has(options.modes, row.mode) ? row.mode : '',
                build: has(options.builds, row.build) ? row.build : ''
            })
        );
    };

    /** How a row ended, from the launcher's answer. */
    const outcome = (result, { skipping = false } = {}) => {
        if (result?.ok) {
            const added = result.added || [];
            const text = result.note || (added.length ? TEXT.added(added.length) : result.renewed?.length ? TEXT.renewed : TEXT.none);
            return { status: 'done', text, names: added };
        }
        if (result?.cancelled) return { status: skipping ? 'skipped' : 'todo', text: '' };
        return { status: 'failed', text: result?.error || TEXT.failed };
    };

    const summary = (rows) => {
        const done = rows.filter((row) => row.status === 'done');
        const missing = rows.filter((row) => row.status !== 'done' && row.proxy === null).length;
        return {
            done: done.length,
            left: rows.length - done.length,
            missing,
            characters: done.reduce((sum, row) => sum + row.names.length, 0),
            finished: rows.length > 0 && done.length === rows.length
        };
    };

    if (typeof document === 'undefined') {
        module.exports = { TEXT, MAX_ROWS, newRow, parseLines, readDraft, outcome, summary };
        return;
    }

    const $ = (id) => document.getElementById(id);
    const api = () => window.electron?.massImport;
    let opened = false;
    let mode = 'client';
    let options = null;
    let profiles = [];
    let rows = [];
    let running = false;
    let stopping = false;
    let pasting = false;
    let pasteError = '';

    const element = (tag, className = '', text = '') => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    };

    const button = (key, className, text, press, disabled = false) => {
        const node = element('button', className, text);
        node.type = 'button';
        node.dataset.key = key;
        node.disabled = disabled;
        node.addEventListener('click', press);
        return node;
    };

    const focusKey = (key) => $('mass-import').querySelector(`[data-key="${key}"]`)?.focus();

    const saveDraft = () => {
        try {
            const kept = rows.filter((row) => row.status !== 'done').map((row) => Object.fromEntries(FIELDS.map((field) => [field, row[field]])));
            localStorage.setItem(DRAFT_KEY, JSON.stringify(kept));
        } catch (error) {
            // the list still works, it is only not remembered
        }
    };

    const loadDraft = () => {
        try {
            return JSON.parse(localStorage.getItem(DRAFT_KEY));
        } catch (error) {
            return null;
        }
    };

    const blankRows = () => Array.from({ length: FIRST_ROWS }, () => newRow(options.defaults));

    const addRow = () => {
        if (rows.length >= MAX_ROWS) return;
        rows.push(newRow(options.defaults));
        saveDraft();
        draw();
        const body = $('mass-import-body');
        body.scrollTop = body.scrollHeight;
        focusKey(`note-${rows.length - 1}`);
    };

    const noteField = (row, index, locked) => {
        const input = element('input', 'import-field');
        input.type = 'text';
        input.maxLength = 80;
        input.value = row.note;
        input.placeholder = locked ? '' : TEXT.note;
        input.title = row.note;
        input.disabled = locked;
        input.dataset.key = `note-${index}`;
        input.setAttribute('aria-label', `${TEXT.columns.note}, row ${index + 1}`);
        input.addEventListener('input', () => {
            row.note = input.value;
            saveDraft();
        });
        input.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' || running) return;
            if (index === rows.length - 1) addRow();
            else focusKey(`note-${index + 1}`);
        });
        return input;
    };

    const pickField = (row, index, field, choices, locked) => {
        const select = element('select', 'import-field');
        const missing = row[field] === null;
        if (missing) choices = [{ id: '?', name: TEXT.pickProxy }, ...choices];
        choices.forEach(({ id, name }) => {
            const option = element('option', '', name);
            option.value = id;
            option.disabled = id === '?';
            select.append(option);
        });
        select.value = missing ? '?' : row[field];
        select.classList.toggle('missing', missing);
        select.disabled = locked;
        select.title = select.selectedOptions[0]?.textContent || '';
        select.dataset.key = `${field}-${index}`;
        select.setAttribute('aria-label', `${TEXT.columns[field]}, row ${index + 1}`);
        select.addEventListener('change', () => {
            row[field] = select.value;
            saveDraft();
            draw();
        });
        return select;
    };

    const statusCell = (row, index) => {
        const cell = element('div', 'import-state');
        const icons = { done: 'import-ok', now: 'import-spin' };
        if (icons[row.status]) {
            const icon = element('i', icons[row.status]);
            icon.setAttribute('aria-hidden', 'true');
            cell.append(icon);
        }
        const texts = { done: row.text, now: TEXT.now, failed: row.text, skipped: TEXT.skipped, todo: running ? TEXT.waiting : TEXT.todo };
        const text = element('span', '', texts[row.status]);
        text.title = row.names.join(', ') || texts[row.status];
        cell.append(text);
        if (row.status === 'now') {
            cell.append(button(`skip-${index}`, 'import-button small', TEXT.skip, () => {
                row.skipping = true;
                draw();
                cancelLogin(row);
            }, Boolean(row.skipping || stopping)));
        } else if (!running && row.status !== 'done') {
            const remove = button(`remove-${index}`, 'import-remove', '×', () => {
                rows.splice(index, 1);
                saveDraft();
                draw();
                focusKey(`remove-${Math.min(index, rows.length - 1)}`);
            });
            remove.setAttribute('aria-label', TEXT.removeRow(index + 1));
            cell.append(remove);
        }
        return cell;
    };

    const table = () => {
        const plus = mode === 'runelite';
        const fields = plus ? ['proxy', 'mode', 'build'] : ['proxy', 'profile', 'ram'];
        const named = (list) => list.map((id) => ({ id, name: id }));
        const unset = { id: '', name: TEXT.noType };
        const choices = {
            proxy: [{ id: '', name: TEXT.ownIp }, ...options.proxies],
            profile: named(profiles).map((entry) => (entry.id === 'default' ? { ...entry, name: 'Default' } : entry)),
            ram: options.ram.map((id) => ({ id, name: RAM_NAME(id) })),
            mode: [unset, ...options.modes],
            build: [unset, ...options.builds]
        };
        const node = element('table', 'import-table');
        const head = element('tr');
        head.append(element('th', 'number'), ...['note', ...fields, 'login'].map((field) => element('th', field, TEXT.columns[field])));
        const top = element('thead');
        top.append(head);
        const body = element('tbody');
        rows.forEach((row, index) => {
            const locked = row.status === 'done' || row.status === 'now';
            const line = element('tr', row.status);
            const cells = [
                document.createTextNode(String(index + 1)),
                noteField(row, index, locked),
                ...fields.map((field) => pickField(row, index, field, choices[field], locked)),
                statusCell(row, index)
            ];
            line.append(...cells.map((content) => {
                const cell = element('td');
                cell.append(content);
                return cell;
            }));
            body.append(line);
        });
        node.append(top, body);
        return node;
    };

    const shareProxies = () => {
        const free = rows.filter((row) => row.status !== 'done');
        free.forEach((row, index) => {
            row.proxy = options.proxies[index % options.proxies.length].id;
        });
        saveDraft();
        draw();
    };

    const pasteTools = () => {
        const text = element('textarea', 'import-field import-paste');
        text.id = 'mass-import-lines';
        text.dataset.key = 'lines';
        text.placeholder = TEXT.pasteExample;
        text.setAttribute('aria-label', TEXT.pasteAbout);
        const about = element('p', pasteError ? 'import-about bad' : 'import-about', pasteError || TEXT.pasteAbout);
        about.setAttribute('role', 'status');
        const done = () => {
            pasting = false;
            pasteError = '';
            draw();
            focusKey('paste');
        };
        const add = () => {
            const parsed = parseLines(text.value, options.proxies);
            // rows nobody touched make room for the pasted ones
            const kept = rows.filter((row) => row.status !== 'todo' || row.note || row.proxy !== '' || row.mode || row.build);
            const problem = parsed.error || (kept.length + parsed.rows.length > MAX_ROWS ? TEXT.tooMany(MAX_ROWS) : '');
            if (problem) {
                about.textContent = problem;
                about.classList.add('bad');
                return;
            }
            if (parsed.rows.length) rows = [...kept, ...parsed.rows.map((row) => newRow(options.defaults, row))];
            saveDraft();
            done();
        };
        const line = element('div', 'import-tools');
        line.append(about, button('paste-cancel', 'import-button', TEXT.cancel, done), button('paste-add', 'import-button', TEXT.pasteAdd, add));
        return [text, line];
    };

    const drawTools = (finished) => {
        const tools = $('mass-import-tools');
        tools.hidden = running || finished;
        tools.classList.toggle('pasting', pasting);
        // what is being typed survives a redraw
        if (pasting && tools.querySelector('#mass-import-lines')) return;
        if (pasting) return tools.replaceChildren(...pasteTools());
        const nodes = [
            button('add-row', 'import-button', TEXT.addRow, addRow, rows.length >= MAX_ROWS),
            button('paste', 'import-button', TEXT.paste, () => {
                pasting = true;
                draw();
                focusKey('lines');
            })
        ];
        if (options.proxies.length) nodes.push(button('share', 'import-button end', TEXT.share(options.proxies.length), shareProxies, !rows.length));
        tools.replaceChildren(...nodes);
    };

    const finishView = ({ characters, done }) => {
        const node = element('div', 'import-finish');
        const icon = element('i', 'import-ok');
        icon.setAttribute('aria-hidden', 'true');
        node.append(icon, element('h3', '', TEXT.finished(characters)), element('p', '', TEXT.finishedAbout(done)));
        return node;
    };

    const drawOpeners = ({ done }) => {
        document.querySelectorAll('.import-open').forEach((node) => {
            const short = node.id === 'character-select-import';
            node.textContent = running ? TEXT.running(done, rows.length) : TEXT.open[short ? 'runelite' : 'client'];
        });
    };

    const draw = () => {
        const panel = $('mass-import');
        const sum = summary(rows);
        drawOpeners(sum);
        panel.hidden = !opened || !options;
        panel.classList.toggle('molten', mode === 'runelite');
        if (panel.hidden) return;
        const held = panel.contains(document.activeElement) ? document.activeElement.dataset.key : null;
        const finished = sum.finished && !running;
        $('mass-import-about').textContent = finished ? '' : running ? TEXT.run : TEXT.plan;
        drawTools(finished);
        const body = $('mass-import-body');
        const top = body.scrollTop;
        body.replaceChildren(finished ? finishView(sum) : table());
        body.scrollTop = top;
        const failed = rows.find((row) => row.status === 'failed');
        const status = $('mass-import-status');
        status.textContent = finished ? '' : running ? TEXT.progress(sum.done, rows.length) : sum.missing ? TEXT.missing(sum.missing) : failed ? failed.text : TEXT.rule;
        status.classList.toggle('bad', !running && !finished && Boolean(sum.missing || failed));
        const run = $('mass-import-run');
        run.dataset.key = 'run';
        run.textContent = finished ? TEXT.finish : running ? (stopping ? TEXT.stopping : TEXT.stop) : TEXT.start(sum.left);
        run.disabled = running ? stopping : !finished && (!sum.left || Boolean(sum.missing) || pasting);
        if (held && held !== document.activeElement?.dataset.key) focusKey(held);
    };

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // A login that is still starting can't be cancelled yet, so this asks until it can or the login ended.
    const cancelLogin = async (row) => {
        while (row.status === 'now' && !(await window.electron.cancelAuthFlow())) await wait(250);
    };

    const start = async () => {
        if (running || !api()) return;
        running = true;
        stopping = false;
        rows.filter((row) => row.status !== 'done').forEach((row) => Object.assign(row, { status: 'todo', text: '' }));
        while (!stopping) {
            const waiting = rows.filter((row) => row.status === 'todo');
            const row = waiting[0];
            if (!row) break;
            row.status = 'now';
            draw();
            $('mass-import-body').querySelector('tr.now')?.scrollIntoView({ block: 'nearest' });
            let result;
            try {
                result = await api().login({ proxyId: row.proxy, profile: row.profile, ram: row.ram, mode: row.mode, build: row.build, last: waiting.length === 1 });
            } catch (error) {
                result = { error: TEXT.failed };
            }
            Object.assign(row, { names: [] }, outcome(result, row), { skipping: false });
            saveDraft();
            if (result?.ok) window.refreshRuneliteCharacters?.();
            // a login that failed or was cancelled elsewhere stops the run, so windows don't keep opening for nobody
            if (row.status === 'failed' || row.status === 'todo') break;
        }
        running = false;
        stopping = false;
        opened = true;
        draw();
    };

    const stop = () => {
        stopping = true;
        draw();
        const row = rows.find((entry) => entry.status === 'now');
        if (row) cancelLogin(row);
    };

    const open = async () => {
        if (!api()) return;
        if (!running) {
            try {
                const [known, listed] = await Promise.all([api().options(), window.electron.listProfiles()]);
                options = known;
                const names = Array.isArray(listed) ? listed.filter((name) => typeof name === 'string') : [];
                profiles = [...new Set(['default', options.defaults.profile, ...names])];
            } catch (error) {
                window.electron.logError?.(`Could not open the account import: ${error?.message || error}`);
                return;
            }
            const draft = readDraft(rows.length ? rows.filter((row) => row.status !== 'done') : loadDraft(), options, profiles);
            rows = draft.length ? draft : blankRows();
            pasting = false;
        }
        opened = true;
        draw();
        focusKey(running ? 'run' : 'note-0');
    };

    /** Leaves the screen; a run goes on, and the button that opened it shows how far it is. */
    const close = () => {
        opened = false;
        draw();
    };

    const setMode = (next) => {
        if (next === mode) return;
        mode = next;
        draw();
    };

    const init = () => {
        if (!$('mass-import')) return;
        document.querySelectorAll('.import-open').forEach((node) => node.addEventListener('click', open));
        $('mass-import-close').addEventListener('click', close);
        $('mass-import-run').addEventListener('click', () => {
            if (running) stop();
            else if (summary(rows).finished) close();
            else start();
        });
        $('mass-import').addEventListener('keydown', (event) => {
            if (event.key === 'Escape') close();
        });
        // these open a screen of their own on the same wall
        $('runelite-view')?.addEventListener('click', (event) => {
            if (opened && event.target.closest('.style-button, #account-memory-open, #session-recorder-recordings, #runelite-play')) close();
        }, true);
    };

    window.microbotMassImport = { open, setMode };
    init();
})();
