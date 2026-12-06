// Christmas snow, "Cracker Pull": falling snow and crystal flakes that settle on chosen elements, and crackers that land
// in the snow and can be pulled for a party hat. One self-contained function: the launcher calls it, and the embedded
// website gets it as source text (see christmas.js), so it may use only its argument and browser globals.
// opts: { root, catchers, count, giftRate, zIndex, reducedMotion } in a page; { headless: true } returns the bare simulation for tests.
function christmasSnow(opts) {
    'use strict';
    const TAU = Math.PI * 2;
    const COL = 2;
    const MAX_PILE = 9;
    const MELT = 0.06; // px per second: slow, so caps build up at full window height (tuned in tests)
    const REST_FOR = 26;
    const rnd = opts.random || Math.random;
    const rand = (a, b) => a + rnd() * (b - a);
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    const HATS = [['Red', '#d1222c'], ['Yellow', '#e9c46a'], ['Blue', '#2f6fd6'], ['Green', '#2f9a52'], ['Purple', '#8a3fc4'], ['White', '#f2f2f2']]
        .map(([name, color]) => ({ name: name + ' party hat', color }));
    const CRACKER = { name: 'Christmas cracker', cracker: true };
    const CONFETTI = HATS.map((h) => h.color);

    // ---------- simulation (no DOM) ----------
    const world = { W: 0, H: 0, t: 0, flakes: [], gifts: [], bits: [], toasts: [], surfaces: new Map() };

    const flake = (top) => {
        const z = Math.pow(rnd(), 1.3);
        const crystal = z > 0.78;
        return {
            x: rand(-10, world.W + 10), y: top ? rand(-30, -4) : rand(-20, world.H), z,
            r: crystal ? 5 + z * 8 : 0.8 + z * 2.6,
            vy: crystal ? 14 + z * 24 : 18 + z * 40,
            sway: rand(0, TAU), swaySpeed: rand(0.5, 1.4), rot: rand(0, TAU), vr: rand(-1, 1),
            crystal: crystal ? Math.floor(rnd() * 6) : -1,
        };
    };

    // a surface is a ground height per 2px column; key is whatever the caller tracks it by (an element in a page)
    function setSurface(key, x, y, w) {
        const n = Math.max(1, Math.ceil(w / COL));
        let s = world.surfaces.get(key);
        if (!s || s.n !== n) {
            const h = new Float32Array(n);
            if (s) for (let i = 0; i < n; i++) h[i] = s.h[Math.min(s.n - 1, Math.floor(i * s.n / n))]; // keep the pile on a resize
            s = { n, h };
            world.surfaces.set(key, s);
        }
        s.x = x; s.y = y; s.live = true;
        return s;
    }
    // the highest surface under x that the particle at y has not yet fallen past (reach: how far below the top edge
    // still counts as landing), so stacked surfaces such as rows of cards each catch their own snow
    const groundAt = (x, y, reach) => {
        let best = null;
        for (const s of world.surfaces.values()) {
            if (!s.live || s.y + reach < y || (best && s.y >= best.s.y)) continue;
            const i = Math.floor((x - s.x) / COL);
            if (i >= 0 && i < s.n) best = { s, i, y: s.y - s.h[i] };
        }
        return best;
    };
    function settle(s, i, amount) {
        for (let k = -3; k <= 3; k++) {
            const j = i + k;
            if (j >= 0 && j < s.n) s.h[j] = Math.min(MAX_PILE, s.h[j] + amount * (1 - Math.abs(k) / 4));
        }
    }
    const drop = (thing, x, y, vy) => world.gifts.push({ thing, x, y, vy, rot: rand(0, TAU), vr: rand(-1.2, 1.2), sway: rand(0, TAU), rest: -1 });
    const burst = (x, y, n, colors, speed) => {
        for (let i = 0; i < n; i++) {
            const a = rand(-Math.PI, 0), v = rand(speed * 0.4, speed);
            world.bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.8, 1.6), c: pick(colors), size: rand(1.5, 3.2) });
        }
    };
    const giftAt = (x, y) => world.gifts.find((g) => Math.hypot(g.x - x, g.y - y) < 20) || null;

    // true when the click hit a gift, so the page should not act on it
    function click(x, y) {
        const g = giftAt(x, y);
        if (!g) return false;
        world.gifts.splice(world.gifts.indexOf(g), 1);
        if (g.thing.cracker) {
            burst(g.x, g.y, 34, CONFETTI, 210);
            const hat = pick(HATS);
            world.toasts.push({ x: g.x, y: g.y, text: 'Bang! ' + hat.name, life: 1.5 });
            drop(hat, g.x, g.y - 6, -150); // pops out, then falls and lands
        } else {
            burst(g.x, g.y, 12, ['#ffffff'], 110);
            world.toasts.push({ x: g.x, y: g.y, text: '+1 ' + g.thing.name, life: 1.5 });
        }
        return true;
    }

    function step(dt) {
        world.t += dt;
        const wind = Math.sin(world.t * 0.23) * 12 + Math.sin(world.t * 0.71 + 1) * 5;
        while (world.flakes.length < (opts.count || 0)) world.flakes.push(flake(false));
        for (const f of world.flakes) {
            f.sway += f.swaySpeed * dt;
            f.x += (wind * (0.4 + f.z) + Math.sin(f.sway) * (5 + f.z * 9)) * dt;
            f.y += f.vy * dt;
            f.rot += f.vr * dt;
            if (f.z > 0.3) {
                const gr = groundAt(f.x, f.y, 5);
                if (gr && f.y >= gr.y - 1) {
                    settle(gr.s, gr.i, f.crystal >= 0 ? f.r * 0.7 : f.r * 2.4);
                    Object.assign(f, flake(true));
                    continue;
                }
            }
            if (f.y > world.H + 20 || f.x < -40 || f.x > world.W + 40) Object.assign(f, flake(true));
        }
        if (opts.giftRate && rnd() < opts.giftRate * dt && world.gifts.length < 3) drop(rnd() < 0.8 ? CRACKER : pick(HATS), rand(30, world.W - 30), -20, rand(22, 34));
        for (const g of world.gifts) {
            const gr = groundAt(g.x, g.y, 10);
            if (g.rest >= 0) {
                g.rest += dt;
                if (gr) g.y = gr.y - 8;
                continue;
            }
            g.sway += dt;
            g.y += g.vy * dt;
            g.vy = Math.min(g.vy + 30 * dt + (g.vy < 0 ? 270 * dt : 0), 60);
            g.x += Math.sin(g.sway * 1.3) * 14 * dt;
            g.rot += g.vr * dt;
            if (gr && g.vy > 0 && g.y + 8 >= gr.y) {
                g.y = gr.y - 8; g.rot = rand(-0.25, 0.25); g.rest = 0;
                settle(gr.s, gr.i, 1.5);
            }
        }
        world.gifts = world.gifts.filter((g) => g.rest < REST_FOR && g.y < world.H + 40);
        for (const b of world.bits) { b.life -= dt; b.vy += 260 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vx *= 0.985; }
        world.bits = world.bits.filter((b) => b.life > 0);
        for (const t of world.toasts) { t.life -= dt; t.y -= 28 * dt; }
        world.toasts = world.toasts.filter((t) => t.life > 0);
        for (const s of world.surfaces.values()) {
            for (let i = 0; i < s.n; i++) if (s.h[i] > 0) s.h[i] = Math.max(0, s.h[i] - MELT * dt);
            for (let i = 1; i < s.n - 1; i++) s.h[i] = s.h[i] * 0.9 + (s.h[i - 1] + s.h[i + 1]) * 0.05;
        }
    }

    if (opts.headless) {
        world.W = opts.width || 300; world.H = opts.height || 300;
        return { world, step, click, setSurface, drop, HATS, CRACKER };
    }

    // ---------- page: one fixed canvas over the root, redrawn each frame ----------
    // the launcher passes the user's real setting: it forces reduced motion on the embedded site to skip its 3D hero
    const reduced = opts.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return { stop() {} };
    const root = opts.root;
    const viewport = root === document.documentElement;
    const canvas = document.createElement('canvas');
    canvas.className = 'xm-snow-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = `position:fixed;pointer-events:none;z-index:${opts.zIndex || 9999};left:0;top:0`;
    document.body.appendChild(canvas);
    const g = canvas.getContext('2d');

    const sprite = (size, draw) => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        draw(c.getContext('2d'), size);
        return c;
    };
    const DOT = sprite(64, (c, s) => {
        const r = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,.8)'); r.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = r; c.fillRect(0, 0, s, s);
    });
    const CRYSTALS = Array.from({ length: 6 }, (_, n) => sprite(96, (c, s) => {
        let seed = (n + 3) * 7919;
        const r = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
        c.translate(s / 2, s / 2); c.strokeStyle = 'rgba(235,245,255,.95)'; c.lineCap = 'round';
        c.shadowColor = 'rgba(190,220,255,.9)'; c.shadowBlur = 4;
        const arm = s * 0.42;
        const spec = Array.from({ length: 2 + Math.floor(r() * 3) }, () => ({ at: 0.25 + r() * 0.6, len: 0.15 + r() * 0.3, ang: 0.5 + r() * 0.5 }));
        for (let k = 0; k < 6; k++) {
            c.save(); c.rotate(k * TAU / 6);
            c.lineWidth = 2.4; c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -arm); c.stroke();
            c.lineWidth = 1.6;
            for (const b of spec) {
                const y = -arm * b.at, l = arm * b.len;
                c.beginPath(); c.moveTo(0, y); c.lineTo(-Math.sin(b.ang) * l, y - Math.cos(b.ang) * l);
                c.moveTo(0, y); c.lineTo(Math.sin(b.ang) * l, y - Math.cos(b.ang) * l); c.stroke();
            }
            c.restore();
        }
    }));
    const hatSprite = (color) => sprite(64, (c) => {
        c.fillStyle = color; c.strokeStyle = 'rgba(0,0,0,.6)'; c.lineWidth = 2.5;
        c.beginPath(); c.moveTo(8, 50); c.lineTo(16, 20); c.lineTo(26, 38); c.lineTo(32, 12); c.lineTo(38, 38); c.lineTo(48, 20); c.lineTo(56, 50); c.closePath(); c.fill(); c.stroke();
        c.fillStyle = 'rgba(255,255,255,.35)'; c.fillRect(10, 44, 44, 4);
    });
    for (const h of HATS) h.img = hatSprite(h.color);
    CRACKER.img = sprite(64, (c) => {
        c.translate(32, 32); c.rotate(-0.35);
        c.fillStyle = '#c41c26'; c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 2;
        c.fillRect(-14, -7, 28, 14); c.strokeRect(-14, -7, 28, 14);
        c.fillStyle = '#e9c46a';
        for (const d of [-1, 1]) { c.beginPath(); c.moveTo(d * 14, -7); c.lineTo(d * 26, -11); c.lineTo(d * 26, 11); c.lineTo(d * 14, 7); c.closePath(); c.fill(); c.stroke(); }
        c.fillStyle = '#fff'; c.fillRect(-3, -7, 6, 14);
    });

    let box = { left: 0, top: 0 }, catchers = [], lastQuery = -1;
    function layout() {
        box = viewport ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : root.getBoundingClientRect();
        const W = Math.round(box.width), H = Math.round(box.height);
        const dpr = Math.min(devicePixelRatio || 1, 2);
        if (W !== world.W || H !== world.H || canvas.width !== Math.round(W * dpr)) {
            world.W = W; world.H = H;
            canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
            canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        canvas.style.transform = `translate(${box.left}px, ${box.top}px)`;
        // the elements are looked up again now and then: buttons come and go
        if (world.t - lastQuery > 0.5 || lastQuery < 0) { catchers = [...document.querySelectorAll(opts.catchers)]; lastQuery = world.t; }
        for (const s of world.surfaces.values()) s.live = false;
        for (const el of catchers) {
            const r = el.getBoundingClientRect();
            if (r.width < 8 || r.bottom < box.top || r.top > box.top + world.H) continue; // hidden or out of view
            setSurface(el, r.left - box.left + 3, r.top - box.top, r.width - 6);
        }
        for (const [el, s] of world.surfaces) if (!s.live && !el.isConnected) world.surfaces.delete(el);
    }

    function draw() {
        g.clearRect(0, 0, world.W, world.H);
        const paintFlake = (f) => {
            if (f.crystal < 0) {
                const sz = f.r * 2.6; g.globalAlpha = 0.35 + f.z * 0.55;
                g.drawImage(DOT, f.x - sz / 2, f.y - sz / 2, sz, sz); g.globalAlpha = 1; return;
            }
            g.save(); g.translate(f.x, f.y); g.rotate(f.rot); g.globalAlpha = 0.5 + f.z * 0.45;
            g.drawImage(CRYSTALS[f.crystal], -f.r, -f.r, f.r * 2, f.r * 2); g.restore();
        };
        for (const f of world.flakes) if (f.z < 0.55) paintFlake(f);
        g.fillStyle = '#f3f8ff'; g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = 3; g.shadowOffsetY = 1;
        for (const s of world.surfaces.values()) {
            if (!s.live) continue;
            let i = 0;
            while (i < s.n) {
                if (s.h[i] < 0.4) { i++; continue; }
                let j = i; while (j < s.n && s.h[j] >= 0.4) j++;
                g.beginPath(); g.moveTo(s.x + i * COL, s.y + 1.5);
                for (let k = i; k < j; k++) g.lineTo(s.x + k * COL + 1, s.y - s.h[k]);
                g.lineTo(s.x + (j - 1) * COL + 2, s.y + 1.5); g.closePath(); g.fill();
                i = j;
            }
        }
        g.shadowBlur = 0; g.shadowOffsetY = 0;
        for (const it of world.gifts) {
            g.save(); g.translate(it.x, it.y); g.rotate(it.rot);
            const fade = it.rest > REST_FOR * 0.8 ? (REST_FOR - it.rest) / (REST_FOR * 0.2) : 1;
            if (it.rest >= 0) { // a soft gold pulse so a landed gift reads as clickable
                g.globalCompositeOperation = 'lighter'; g.globalAlpha = fade * (0.25 + 0.25 * (0.5 + 0.5 * Math.sin(world.t * 3)));
                g.drawImage(DOT, -18, -18, 36, 36); g.globalCompositeOperation = 'source-over';
            }
            g.globalAlpha = fade; g.drawImage(it.thing.img, -13, -13, 26, 26); g.restore();
        }
        g.globalAlpha = 1;
        for (const f of world.flakes) if (f.z >= 0.55) paintFlake(f);
        for (const b of world.bits) { g.globalAlpha = Math.min(1, b.life); g.fillStyle = b.c; g.fillRect(b.x, b.y, b.size, b.size * 0.7); }
        g.font = '700 12px system-ui, "Segoe UI", sans-serif'; g.textAlign = 'center';
        for (const t of world.toasts) {
            g.globalAlpha = Math.min(1, t.life); g.fillStyle = 'rgba(0,0,0,.7)'; g.fillText(t.text, t.x + 1, t.y + 1);
            g.fillStyle = '#e9c46a'; g.fillText(t.text, t.x, t.y);
        }
        g.globalAlpha = 1;
    }

    // a gift takes the click before the page sees it; anything else goes through untouched
    // only when the root is what is under the pointer: a dialog drawn over the snow keeps its own clicks
    const onRoot = (e) => { const top = document.elementFromPoint(e.clientX, e.clientY); return !!top && root.contains(top); };
    const onClick = (e) => {
        if (onRoot(e) && click(e.clientX - box.left, e.clientY - box.top)) { e.preventDefault(); e.stopPropagation(); }
    };
    const onMove = (e) => document.documentElement.classList.toggle('xm-gift-hover', onRoot(e) && !!giftAt(e.clientX - box.left, e.clientY - box.top));
    document.addEventListener('click', onClick, true);
    document.addEventListener('mousemove', onMove, true);
    const cursorStyle = document.createElement('style');
    cursorStyle.textContent = '.xm-gift-hover, .xm-gift-hover * { cursor: pointer !important; }';
    document.head.appendChild(cursorStyle);

    let raf = 0, timer = 0, last = 0, running = false;
    // 30 fps is plenty for snow, and the GPU is shared with the game clients: the next frame is requested only when due,
    // so a 144 Hz display does not wake the loop 144 times a second
    const frame = (now) => {
        const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
        layout(); step(dt); draw();
        timer = setTimeout(() => { raf = requestAnimationFrame(frame); }, 1000 / 30);
    };
    const start = () => { if (running || document.hidden) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); };
    const pause = () => { running = false; clearTimeout(timer); cancelAnimationFrame(raf); };
    const onVisibility = () => (document.hidden ? pause() : start());
    document.addEventListener('visibilitychange', onVisibility);
    start();

    return {
        stop() {
            pause();
            document.removeEventListener('click', onClick, true);
            document.removeEventListener('mousemove', onMove, true);
            document.removeEventListener('visibilitychange', onVisibility);
            document.documentElement.classList.remove('xm-gift-hover');
            canvas.remove(); cursorStyle.remove();
        },
    };
}

if (typeof module !== 'undefined') module.exports = { christmasSnow };
