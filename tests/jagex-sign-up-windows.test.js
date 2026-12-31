const { spawn } = require('child_process');
const { onProfile, STOP_FOUND, COUNT_FOUND } = require('../libs/jagex-sign-up.js');

const onWindows = process.platform === 'win32' ? test : test.skip;

onWindows('finds and stops only the processes of its own profile', async () => {
    const profile = `C:\\Temp\\microbot-sign-up-${process.pid}-[a] b`;
    const start = (name) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', `--user-data-dir=${name}`], { stdio: 'ignore' });
    const own = start(profile);
    const other = start('C:\\Temp\\another-profile');
    const gone = new Promise((resolve) => own.once('exit', resolve));
    try {
        expect(await onProfile(COUNT_FOUND, profile)).toBe(1);
        await onProfile(STOP_FOUND, profile);
        await gone;
        expect(await onProfile(COUNT_FOUND, profile)).toBe(0);
        expect(other.exitCode).toBeNull();
    } finally {
        own.kill();
        other.kill();
    }
}, 60000);
