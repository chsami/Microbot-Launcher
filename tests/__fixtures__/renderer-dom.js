// A loose DOM stand-in for renderer.js tests: it builds the account list with plain element calls.
function element(extra = {}) {
    const el = {
        style: {},
        dataset: {},
        children: [],
        attributes: {},
        listeners: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        getAttribute(name) { return this.attributes[name]; },
        removeAttribute(name) { delete this.attributes[name]; },
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        append(...nodes) { this.children.push(...nodes); },
        appendChild(node) { this.children.push(node); return node; },
        replaceChildren(...nodes) { this.children = nodes; },
        querySelector: () => null,
        querySelectorAll: () => [],
        focus() {},
        contains: () => false,
        closest: () => null,
        getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 }),
        cloneNode: () => element(),
        ...extra
    };
    return el;
}

function select() {
    const changes = [];
    const el = element({
        options: [],
        selectedIndex: -1,
        changes,
        dispatchEvent(event) {
            changes.push(this.value);
            (this.listeners[event.type] || []).forEach((fn) => fn({ target: this }));
        }
    });
    Object.defineProperty(el, 'value', {
        get() { return this.selectedIndex >= 0 ? this.options[this.selectedIndex].value : ''; },
        set(v) { this.selectedIndex = this.options.findIndex((o) => o.value === v); }
    });
    Object.defineProperty(el, 'innerHTML', { set() { this.options = []; this.selectedIndex = -1; } });
    el.appendChild = function (option) {
        this.options.push(option);
        if (this.selectedIndex < 0) this.selectedIndex = 0;
        return option;
    };
    return el;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function findAll(node, predicate, found = []) {
    if (!node || typeof node !== 'object') return found;
    if (predicate(node)) found.push(node);
    (node.children || []).forEach((child) => findAll(child, predicate, found));
    return found;
}

module.exports = { element, select, flush, findAll };
