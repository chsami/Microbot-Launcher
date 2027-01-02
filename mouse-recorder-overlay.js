(() => {
    'use strict';

    // Where the pluses start and end in the height of the overlay, in percent.
    const LAVA_TOP = 23;
    const LAVA_BOTTOM = 30;

    const pad = (value) => String(value).padStart(2, '0');
    const { styleProgress, drawProgress } = typeof document === 'undefined' ? require('./mouse-style-progress') : window.mouseStyleProgress;

    const overlayView = ({ seconds, total, keys, into }) => {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor(seconds / 60) % 60;
        const time = `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}`;
        return { ...styleProgress(total, { keys }), title: `${time}, ${into || 'recording'}` };
    };

    if (typeof document === 'undefined') {
        module.exports = { overlayView };
        return;
    }

    const $ = (id) => document.getElementById(id);
    const bar = $('bar');
    let from = null;
    let reached = null;

    window.overlay.onStatus((status) => {
        const view = overlayView(status);
        $('time').textContent = view.title;
        $('percent').textContent = view.percent;
        $('hint').textContent = view.hint;
        const level = view.percent === 100 ? 110 : LAVA_BOTTOM + (view.percent / 100) * (100 - LAVA_BOTTOM - LAVA_TOP);
        $('moulds').style.setProperty('--level', `${level}%`);
        drawProgress($('track'), $('parts'), view);
        if (reached !== null && view.reached > reached) {
            bar.classList.remove('reached');
            void bar.offsetWidth;
            bar.classList.add('reached');
        }
        reached = view.reached;
    });
    $('stop').addEventListener('click', () => window.overlay.stop());
    $('hide').addEventListener('click', () => window.overlay.hide());

    bar.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || event.target.closest('button')) return;
        from = [event.screenX, event.screenY];
        bar.setPointerCapture(event.pointerId);
        bar.classList.add('dragging');
        window.overlay.grab();
    });
    bar.addEventListener('pointermove', (event) => {
        if (from) window.overlay.drag(event.screenX - from[0], event.screenY - from[1]);
    });
    const drop = () => {
        if (!from) return;
        from = null;
        bar.classList.remove('dragging');
        window.overlay.drop();
    };
    bar.addEventListener('pointerup', drop);
    bar.addEventListener('pointercancel', drop);
})();
