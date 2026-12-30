(() => {
    'use strict';

    // What the Loader can copy of a hand, and from how much of it: the minimums of ProfileFit in chsami/Microbot-Loader,
    // measured in its docs/input/mouse-profile-findings.md. Below a minimum that part keeps a random style.
    const PARTS = [
        { id: 'speed', name: 'Speed', about: 'How fast you move and how you slow down', needs: { moves: 250 } },
        { id: 'aim', name: 'Aim', about: 'Where in a target you click', needs: { moves: 400 } },
        { id: 'curves', name: 'Curves', about: 'How your path bends', needs: { moves: 600 } },
        { id: 'corrections', name: 'Corrections', about: 'How you shoot past a target and come back', needs: { moves: 1000 } },
        { id: 'clicks', name: 'Clicks', about: 'How long you hold the left and right button', needs: { left: 40, right: 20 } },
        { id: 'typing', name: 'Typing', about: 'How fast you type and how long you hold a key', needs: { keys: 20, gaps: 40 } }
    ];

    // Basic is the least the Loader can use. After Full, more recording changes almost nothing.
    const STEPS = [
        { id: 'basic', name: 'Basic', moves: 250 },
        { id: 'good', name: 'Good', moves: 600 },
        { id: 'full', name: 'Full', moves: 1000, right: 20 }
    ];
    const FULL = STEPS[STEPS.length - 1];

    const WHAT = { moves: ['move', 'moves'], right: ['right click', 'right clicks'] };
    const amount = (count, what) => `${count.toLocaleString('en-US')} ${WHAT[what][count === 1 ? 0 : 1]}`;

    const addCounts = (a, b) => {
        const sum = {};
        for (const key of ['moves', 'left', 'right', 'keys', 'gaps']) sum[key] = (a?.[key] || 0) + (b?.[key] || 0);
        return sum;
    };

    /** How far a style is: a percentage, the steps on the way there and the parts it has enough of. */
    const styleProgress = (given, { keys = true } = {}) => {
        const counts = addCounts(given);
        const reached = STEPS.filter((step) => counts.moves >= step.moves && counts.right >= (step.right || 0));
        const next = STEPS[reached.length] || null;
        const share = Math.min(1, counts.moves / FULL.moves);
        let hint = 'Style complete';
        if (next) {
            const missing = ['moves', 'right'].filter((what) => (next[what] || 0) > counts[what]);
            hint = `${missing.map((what) => amount(next[what] - counts[what], what)).slice(0, 1)} to ${next.name}`;
        }
        return {
            percent: next ? Math.min(99, Math.floor(share * 100)) : 100,
            filled: share,
            level: reached.length ? reached[reached.length - 1].name : '',
            reached: reached.length,
            hint,
            steps: STEPS.map((step, i) => ({ name: step.name, at: step.moves / FULL.moves, done: i < reached.length })),
            parts: PARTS.filter((part) => part.id !== 'typing' || keys || counts.gaps > 0).map(({ id, name, about, needs }) => {
                const done = Object.entries(needs).map(([what, need]) => Math.min(1, counts[what] / need));
                return { id, name, about, filled: Math.min(...done), done: done.every((value) => value === 1) };
            })
        };
    };

    if (typeof document === 'undefined') {
        module.exports = { PARTS, STEPS, addCounts, styleProgress };
        return;
    }

    const element = (className, text) => {
        const node = document.createElement('span');
        node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    /** Draws the lava bar with its steps, and the parts under it. The second drawing on moves what is there, so it can glide. */
    const drawProgress = (track, parts, progress) => {
        if (!track.firstChild) {
            const fill = element('progress-fill');
            const channel = element('progress-channel');
            channel.append(fill);
            track.append(channel, ...progress.steps.map((step) => {
                const mark = element('progress-step', step.name);
                mark.style.left = `${step.at * 100}%`;
                return mark;
            }));
        }
        track.querySelector('.progress-fill').style.transform = `scaleX(${progress.filled})`;
        track.querySelectorAll('.progress-step').forEach((mark, i) => mark.classList.toggle('done', progress.steps[i].done));
        const shown = progress.parts.map(({ id }) => id).join();
        if (parts.dataset.shown !== shown) {
            parts.dataset.shown = shown;
            parts.replaceChildren(...progress.parts.map((part) => {
                const node = element('progress-part');
                node.title = part.about;
                node.append(element('progress-plus'), element('progress-name', part.name));
                return node;
            }));
        }
        progress.parts.forEach((part, i) => {
            parts.children[i].classList.toggle('done', part.done);
            parts.children[i].firstChild.style.setProperty('--filled', `${Math.round(part.filled * 100)}%`);
        });
    };

    window.mouseStyleProgress = { addCounts, styleProgress, drawProgress };
})();
