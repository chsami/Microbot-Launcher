const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('the hardware ID switch follows the selected account', () => {
    let context;
    let electron;
    let checkbox;
    let character;
    let properties;
    let onChange;

    beforeEach(async () => {
        properties = { hwid_spoof: 'true' };
        checkbox = { checked: false, addEventListener: (type, fn) => type === 'change' && (onChange = fn) };
        character = { value: 'none' };
        const noop = () => {};
        electron = {
            ipcRenderer: { receive: noop },
            logError: jest.fn(),
            errorAlert: jest.fn(),
            readProperties: async () => ({ ...properties }),
            writeProperties: jest.fn(async (p) => (properties = { ...p })),
            setHwidSpoofJagexAccount: jest.fn().mockResolvedValue({ success: true })
        };
        const elements = { 'hwid-spoof': checkbox, character };
        context = vm.createContext({
            window: { electron, addEventListener: noop },
            document: {
                getElementById: (id) => elements[id] || null,
                createElement: () => ({}),
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener: noop
            },
            console,
            getComputedStyle: () => ({ getPropertyValue: () => '' }),
            sessionStorage: { getItem: () => null, setItem: noop }
        });
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), context);
        vm.runInContext(`accounts = [
            { accountId: 'a1', displayName: 'Alice', hwidSpoof: false },
            { accountId: 'b1', displayName: 'Bob' }
        ];`, context);
        await context.setupHwidSpoofInput();
    });

    test('with no account selected it shows and edits the saved default, as before', async () => {
        expect(checkbox.checked).toBe(true);
        checkbox.checked = false;
        await onChange();
        expect(properties.hwid_spoof).toBe('false');
        expect(electron.setHwidSpoofJagexAccount).not.toHaveBeenCalled();
    });

    test('an account with its own choice shows it; one without shows the default', async () => {
        character.value = 'a1';
        await context.syncHwidSpoofSwitch();
        expect(checkbox.checked).toBe(false);
        character.value = 'b1';
        await context.syncHwidSpoofSwitch();
        expect(checkbox.checked).toBe(true);
    });

    test('flipping it with an account selected saves only that account', async () => {
        character.value = 'b1';
        await context.syncHwidSpoofSwitch();
        checkbox.checked = false;
        await onChange();
        expect(electron.setHwidSpoofJagexAccount).toHaveBeenCalledWith('b1', false);
        expect(electron.writeProperties).not.toHaveBeenCalled();
        expect(properties.hwid_spoof).toBe('true');
        character.value = 'b1';
        await context.syncHwidSpoofSwitch();
        expect(checkbox.checked).toBe(false);
    });

    test('a failed save puts the switch back, logs the raw error, and shows a plain message', async () => {
        character.value = 'b1';
        await context.syncHwidSpoofSwitch();
        electron.setHwidSpoofJagexAccount.mockResolvedValueOnce({ error: 'Account not found' });
        checkbox.checked = false;
        await onChange();
        expect(checkbox.checked).toBe(true);
        expect(electron.logError).toHaveBeenCalledWith(expect.stringContaining('Account not found'));
        expect(electron.errorAlert).toHaveBeenCalledTimes(1);
        expect(electron.errorAlert).toHaveBeenCalledWith("Couldn't save the hardware ID setting for Bob. Try again.");
    });

    test('switching account while a save is in flight never changes the newly selected account', async () => {
        character.value = 'b1';
        await context.syncHwidSpoofSwitch();
        let finish;
        electron.setHwidSpoofJagexAccount.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
        checkbox.checked = false;
        const saving = onChange();
        character.value = 'a1';
        checkbox.checked = false; // a1's own choice, as the account switch would show it
        finish({ error: 'disk full' });
        await saving;
        expect(checkbox.checked).toBe(false);
        expect(vm.runInContext("accounts.find((a) => a.accountId === 'a1').hwidSpoof", context)).toBe(false);
        expect(vm.runInContext("accounts.find((a) => a.accountId === 'b1').hwidSpoof", context)).toBeUndefined();
    });
});
