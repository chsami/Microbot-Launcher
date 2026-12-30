"""Reads the mouse and keyboard of a Linux desktop without an X server, where no program may see input outside its own windows.

The launcher starts this through pkexec and reads one JSON array per line from it. It opens the input devices as root, runs as the
member the rest of the time, and ends when the launcher closes its input. It never prints which key was pressed.
"""
import ctypes
import json
import os
import pwd
import select
import subprocess
import sys

USER = pwd.getpwuid(int(os.environ["PKEXEC_UID"]))
DEVICE_ADDED, KEY, MOTION, BUTTON = 1, 300, 400, 402
PROFILES = {"flat": 1, "adaptive": 2}
BUTTONS = {0x110: 1, 0x111: 2, 0x112: 3}
PERIPHERALS = "org.gnome.desktop.peripherals."
TYPED = {*range(2, 14), *range(16, 28), *range(30, 42), *range(43, 54), 55, 57, *range(71, 84), 86, 98}
SHIFT = {42, 54, 58}
COMMAND = {29, 56, 97, 100, 125, 126}

ptr, num, real, text = ctypes.c_void_p, ctypes.c_int, ctypes.c_double, ctypes.c_char_p
OPEN = ctypes.CFUNCTYPE(num, text, num, ptr)
CLOSE = ctypes.CFUNCTYPE(None, num, ptr)


class Interface(ctypes.Structure):
    _fields_ = [("open", OPEN), ("close", CLOSE)]


def key_kind(code):
    return "typed" if code in TYPED else "shift" if code in SHIFT else "command" if code in COMMAND else "other"


def setting(kind, name):
    runtime = "/run/user/" + str(USER.pw_uid)
    env = {"PATH": "/usr/bin:/bin", "HOME": USER.pw_dir, "XDG_RUNTIME_DIR": runtime, "DBUS_SESSION_BUS_ADDRESS": "unix:path=" + runtime + "/bus"}
    try:
        return subprocess.run(["gsettings", "get", PERIPHERALS + kind, name], env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=10, check=True).stdout.strip().strip("'")
    except (OSError, subprocess.SubprocessError):
        return ""


def open_device(path, flags, _):
    os.seteuid(0)
    try:
        return os.open(path, flags)
    except OSError as error:
        return -error.errno
    finally:
        os.seteuid(USER.pw_uid)


def load(name, functions):
    library = ctypes.CDLL(name)
    for function, (result, arguments) in functions.items():
        entry = getattr(library, function)
        entry.restype, entry.argtypes = result, arguments
    return library


class Input:
    def __init__(self):
        self.udev = load("libudev.so.1", {
            "udev_new": (ptr, []),
            "udev_device_get_property_value": (text, [ptr, text]),
            "udev_device_unref": (ptr, [ptr]),
        })
        self.lib = load("libinput.so.10", {
            "libinput_udev_create_context": (ptr, [ptr, ptr, ptr]),
            "libinput_udev_assign_seat": (num, [ptr, text]),
            "libinput_unref": (ptr, [ptr]),
            "libinput_get_fd": (num, [ptr]),
            "libinput_dispatch": (num, [ptr]),
            "libinput_get_event": (ptr, [ptr]),
            "libinput_event_destroy": (None, [ptr]),
            "libinput_event_get_type": (num, [ptr]),
            "libinput_event_get_device": (ptr, [ptr]),
            "libinput_event_get_pointer_event": (ptr, [ptr]),
            "libinput_event_get_keyboard_event": (ptr, [ptr]),
            "libinput_event_pointer_get_time_usec": (ctypes.c_uint64, [ptr]),
            "libinput_event_pointer_get_dx": (real, [ptr]),
            "libinput_event_pointer_get_dy": (real, [ptr]),
            "libinput_event_pointer_get_button": (ctypes.c_uint32, [ptr]),
            "libinput_event_pointer_get_button_state": (num, [ptr]),
            "libinput_event_keyboard_get_time_usec": (ctypes.c_uint64, [ptr]),
            "libinput_event_keyboard_get_key": (ctypes.c_uint32, [ptr]),
            "libinput_event_keyboard_get_key_state": (num, [ptr]),
            "libinput_device_has_capability": (num, [ptr, num]),
            "libinput_device_get_udev_device": (ptr, [ptr]),
            "libinput_device_config_accel_is_available": (num, [ptr]),
            "libinput_device_config_accel_set_speed": (num, [ptr, real]),
            "libinput_device_config_accel_get_default_profile": (num, [ptr]),
            "libinput_device_config_accel_set_profile": (num, [ptr, num]),
            "libinput_device_config_left_handed_is_available": (num, [ptr]),
            "libinput_device_config_left_handed_set": (num, [ptr, num]),
        })
        self.speed = float(setting("mouse", "speed") or 0)
        self.profile = PROFILES.get(setting("mouse", "accel-profile"))
        self.left_handed = setting("mouse", "left-handed") == "true"
        self.mice = {}
        self.interface = Interface(OPEN(open_device), CLOSE(lambda fd, _: os.close(fd)))
        self.context = self.lib.libinput_udev_create_context(ctypes.byref(self.interface), None, self.udev.udev_new())
        if not self.context or self.lib.libinput_udev_assign_seat(self.context, b"seat0") != 0:
            sys.exit("could not open the input devices")
        self.fd = self.lib.libinput_get_fd(self.context)

    def configure(self, device):
        lib = self.lib
        handle = lib.libinput_device_get_udev_device(device)
        other = any(self.udev.udev_device_get_property_value(handle, name) == b"1" for name in (b"ID_INPUT_TOUCHPAD", b"ID_INPUT_POINTINGSTICK"))
        self.udev.udev_device_unref(handle)
        self.mice[device] = not other
        if other or not lib.libinput_device_has_capability(device, 1):
            return
        if lib.libinput_device_config_accel_is_available(device):
            lib.libinput_device_config_accel_set_profile(device, self.profile or lib.libinput_device_config_accel_get_default_profile(device))
            lib.libinput_device_config_accel_set_speed(device, self.speed)
        if lib.libinput_device_config_left_handed_is_available(device):
            lib.libinput_device_config_left_handed_set(device, int(self.left_handed))

    def events(self):
        lib = self.lib
        lib.libinput_dispatch(self.context)
        while event := lib.libinput_get_event(self.context):
            kind = lib.libinput_event_get_type(event)
            device = lib.libinput_event_get_device(event)
            if kind == DEVICE_ADDED:
                self.configure(device)
            elif kind == KEY:
                key = lib.libinput_event_get_keyboard_event(event)
                yield "key", lib.libinput_event_keyboard_get_time_usec(key), device, lib.libinput_event_keyboard_get_key(key), lib.libinput_event_keyboard_get_key_state(key)
            elif kind in (MOTION, BUTTON):
                pointer = lib.libinput_event_get_pointer_event(event)
                at = lib.libinput_event_pointer_get_time_usec(pointer)
                if kind == MOTION:
                    yield "move", at, device, lib.libinput_event_pointer_get_dx(pointer), lib.libinput_event_pointer_get_dy(pointer)
                else:
                    yield "button", at, device, lib.libinput_event_pointer_get_button(pointer), lib.libinput_event_pointer_get_button_state(pointer)
            lib.libinput_event_destroy(event)


class Reporter:
    """Follows one mouse. The desktop's edges are unknown here, so a move that is pushed against an edge comes out a little long."""

    def __init__(self, write, is_mouse, keys):
        self.write = write
        self.is_mouse = is_mouse
        self.keys = keys
        self.base = None
        self.device = None
        self.x = self.y = 0.0
        self.held = {}
        self.presses = 0

    def handle(self, event, at, device, a, b):
        if self.base is None:
            self.base = at
        t = round((at - self.base) / 1000, 1)
        if event == "key":
            if self.keys:
                self.key(t, a, b)
            return
        if not self.is_mouse(device):
            if self.device is not None:
                self.write(["gap"])
            self.device = None
            return
        if device != self.device:
            self.device = device
            self.write(["gap"])
        if event == "move":
            self.x += a
            self.y += b
            self.write(["move", t, round(self.x, 1), round(self.y, 1)])
        elif a in BUTTONS:
            self.write(["down" if b else "up", t, BUTTONS[a], round(self.x, 1), round(self.y, 1)])

    def key(self, t, code, pressed):
        if pressed:
            self.presses += 1
            self.held[code] = self.presses
            self.write(["keydown", t, self.presses, key_kind(code)])
        elif code in self.held:
            self.write(["keyup", t, self.held.pop(code)])


def main():
    os.initgroups(USER.pw_name, USER.pw_gid)
    os.setresgid(USER.pw_gid, USER.pw_gid, USER.pw_gid)
    os.setresuid(USER.pw_uid, USER.pw_uid, 0)
    source = Input()
    reporter = Reporter(lambda row: sys.stdout.write(json.dumps(row, separators=(",", ":")) + "\n"), lambda device: source.mice.get(device), "keys" in sys.argv[1:])
    print('["ready"]', flush=True)
    while True:
        ready = select.select([0, source.fd], [], [])[0]
        if 0 in ready and not os.read(0, 4096):
            break
        for event in source.events():
            reporter.handle(*event)
        sys.stdout.flush()


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        os._exit(0)
