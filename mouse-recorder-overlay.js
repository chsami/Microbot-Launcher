(() => {
    'use strict';

    const pad = (value) => String(value).padStart(2, '0');
    const plural = (count, word) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;

    const FULL_MOVES = 1000;

    const overlayView = ({ seconds, counts }) => {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor(seconds / 60) % 60;
        return {
            time: `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}`,
            detail: `${plural(counts.moves, 'move')}, ${plural(counts.left + counts.right, 'click')}`,
            filled: Math.min(1, counts.moves / FULL_MOVES)
        };
    };

    if (typeof document === 'undefined') {
        module.exports = { overlayView };
        return;
    }

    const $ = (id) => document.getElementById(id);
    const bar = $('bar');
    let from = null;

    window.overlay.onStatus((status) => {
        const view = overlayView(status);
        $('time').textContent = view.time;
        $('detail').textContent = view.detail;
        $('fill').style.transform = `scaleX(${view.filled})`;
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
