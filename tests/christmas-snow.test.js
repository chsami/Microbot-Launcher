const { christmasSnow } = require('../libs/christmas-snow.js');

// a fixed sequence so falls and landings repeat run to run
const seeded = (seed = 7) => () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
const run = (sim, seconds, dt = 1 / 30) => { for (let t = 0; t < seconds; t += dt) sim.step(dt); };

describe('christmas snow: settling', () => {
    test('snow lands on a surface and builds a pile no higher than the cap', () => {
        const sim = christmasSnow({ headless: true, width: 200, height: 200, count: 120, random: seeded() });
        const s = sim.setSurface('button', 20, 150, 160);
        run(sim, 30);
        const tallest = Math.max(...s.h);
        expect(tallest).toBeGreaterThan(2);
        expect(tallest).toBeLessThanOrEqual(9);
    });

    test('a pile melts away once the snow stops', () => {
        const sim = christmasSnow({ headless: true, width: 200, height: 200, count: 0, random: seeded() });
        const s = sim.setSurface('button', 20, 150, 160);
        s.h.fill(6);
        run(sim, 110);
        expect(Math.max(...s.h)).toBe(0);
    });

    test('stacked surfaces each catch snow, not only the top one', () => {
        // two rows of cards over the same columns, like the plugin grid on the landing page
        const sim = christmasSnow({ headless: true, width: 200, height: 400, count: 150, random: seeded(5) });
        const upper = sim.setSurface('row1', 20, 120, 160);
        const lower = sim.setSurface('row2', 20, 260, 160);
        run(sim, 30);
        expect(Math.max(...upper.h)).toBeGreaterThan(2);
        expect(Math.max(...lower.h)).toBeGreaterThan(2);
    });

    test('a gift dropped between two stacked surfaces lands on the lower one', () => {
        const sim = christmasSnow({ headless: true, width: 200, height: 400, count: 0, random: seeded(3) });
        sim.setSurface('row1', 20, 120, 160);
        sim.setSurface('row2', 20, 260, 160);
        sim.drop(sim.CRACKER, 100, 150, 30);
        run(sim, 5);
        expect(sim.world.gifts[0].rest).toBeGreaterThan(0);
        expect(sim.world.gifts[0].y).toBeGreaterThan(200);
    });

    test('a resize keeps the pile instead of clearing it', () => {
        const sim = christmasSnow({ headless: true, random: seeded() });
        const s = sim.setSurface('button', 0, 100, 100);
        s.h.fill(4);
        expect(Math.min(...sim.setSurface('button', 0, 100, 160).h)).toBe(4);
    });
});

test('at full window height a cap shows within 15 seconds', () => {
    // the launcher sidebar: about 400x750 with 45 flakes, a full-width button near the top
    const sim = christmasSnow({ headless: true, width: 400, height: 750, count: 45, random: seeded(11) });
    const s = sim.setSurface('play', 20, 190, 360);
    run(sim, 15);
    expect(Math.max(...s.h)).toBeGreaterThan(4);
});

describe('christmas snow: crackers', () => {
    const landed = () => {
        const sim = christmasSnow({ headless: true, width: 200, height: 200, count: 0, random: seeded(3) });
        sim.setSurface('button', 20, 150, 160);
        sim.drop(sim.CRACKER, 100, 100, 30);
        run(sim, 3);
        return sim;
    };

    test('a falling cracker lands on the surface and rests there', () => {
        const sim = landed();
        expect(sim.world.gifts).toHaveLength(1);
        expect(sim.world.gifts[0].rest).toBeGreaterThan(0);
        expect(sim.world.gifts[0].y).toBeLessThan(150);
    });

    test('pulling a cracker bursts it and drops a party hat that lands too', () => {
        const sim = landed();
        const { x, y } = sim.world.gifts[0];
        expect(sim.click(x, y)).toBe(true);
        expect(sim.world.bits.length).toBeGreaterThan(20);
        expect(sim.world.toasts[0].text).toMatch(/^Bang! \w+ party hat$/);
        const hat = sim.world.gifts[0];
        expect(hat.thing.cracker).toBeUndefined();
        run(sim, 4);
        expect(hat.rest).toBeGreaterThan(0);
    });

    test('catching a hat counts it', () => {
        const sim = landed();
        sim.click(sim.world.gifts[0].x, sim.world.gifts[0].y);
        run(sim, 4);
        const hat = sim.world.gifts[0];
        expect(sim.click(hat.x, hat.y)).toBe(true);
        expect(sim.world.gifts).toHaveLength(0);
        expect(sim.world.toasts.at(-1).text).toMatch(/^\+1 \w+ party hat$/);
    });

    test('a click away from every gift is left for the page', () => {
        const sim = landed();
        expect(sim.click(5, 5)).toBe(false);
        expect(sim.world.gifts).toHaveLength(1);
    });

    test('a resting gift is gone after it has been buried for a while', () => {
        const sim = landed();
        run(sim, 30);
        expect(sim.world.gifts).toHaveLength(0);
    });
});
