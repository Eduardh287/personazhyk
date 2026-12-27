// The settings page run against a small made-up DOM: focus, scrolling and what is kept.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.join(__dirname, '..', 'src');
const HTML = fs.readFileSync(path.join(SRC, 'launcher.html'), 'utf8');
const tick = () => new Promise(setImmediate);

function openPage({ answers = {}, state: extra = {} } = {}) {
  let document = null;
  class Node {
    constructor(tag, id = '') {
      Object.assign(this, { tag, id, children: [], dataset: {}, listeners: {}, textContent: '', value: '', hidden: false, scrollTop: 0, parent: null });
      this.classList = { toggle: (name, on) => { this[`class-${name}`] = on; } };
      this.style = {};
    }
    append(...nodes) {
      for (const node of nodes) {
        if (typeof node !== 'object') continue;
        node.parent = this;
        this.children.push(node);
      }
    }
    replaceChildren(...nodes) {
      // As in a browser: a focused element that leaves the page loses the focus.
      if (this.children.some((c) => c.contains(document.activeElement))) document.activeElement = document.body;
      this.children = [];
      this.append(...nodes);
    }
    remove() {}
    contains(node) { return node === this || this.children.some((c) => c.contains(node)); }
    addEventListener(name, callback) { (this.listeners[name] ??= []).push(callback); }
    fire(name, event = {}) { for (const f of this.listeners[name] ?? []) f({ target: this, ...event }); }
    click() { this.focus(); this.onclick?.(); this.fire('click'); }
    focus() { if (!this.disabled) document.activeElement = this; }
    blur() { document.activeElement = document.body; }
    getContext() { return { fillRect() {} }; }
    // As a NodeList: it can be walked, but it is not an array and has none of its methods.
    querySelectorAll(tag) {
      const found = this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.querySelectorAll(tag)]);
      return { length: found.length, [Symbol.iterator]: () => found.values() };
    }
    get lastChild() { return this.children.at(-1); }
    get parentElement() { return this.parent; }
  }
  const ids = new Map([...HTML.matchAll(/<(\w+)[^>]*?\sid="([\w-]+)"/g)].map(([, tag, id]) => [id, new Node(tag, id)]));
  const tabs = [...HTML.matchAll(/data-tab="(\w+)"/g)].map(([, tab]) => Object.assign(new Node('button'), { dataset: { tab } }));
  const sections = tabs.map((b) => ids.get(b.dataset.tab));
  const main = new Node('main');
  document = {
    body: new Node('body'),
    activeElement: null,
    getElementById: (id) => ids.get(id),
    createElement: (tag) => new Node(tag),
    querySelector: (selector) => (selector === 'main' ? main : new Node('input')),
    querySelectorAll: (selector) => (selector === 'nav button' ? tabs : selector === 'section' ? sections : []),
  };
  document.activeElement = document.body;

  const state = {
    pet: 'shown', claude: 'idle', platform: 'win32', dnd: 'off', preview: null, asking: false, playing: false,
    hooks: { state: 'no', file: 'f' }, update: null, costume: '', festive: false, faceitProcesses: [], work: [],
    weather: {}, cloud: {}, notice: null, newVersion: null,
    settings: { name: '', birthday: '01.02', city: '', color: 'purple', character: 'normal', browserMedia: 'video', outfit: {}, projects: [] },
    memory: {
      level: 3, xp: 30, next: 40, tasks: 1, passed: 0, failed: 0, mood: 'glad',
      items: [{ slot: 'head', id: 'cap', title: 'Кепка', level: 1, open: true }, { slot: 'head', id: 'crown', title: 'Корона', level: 9, open: false }],
    },
    schedule: Object.fromEntries(['sleep', 'exercise', 'teeth', 'breakfast', 'lunch', 'walk', 'cooking', 'dinner', 'telescope']
      .map((name) => [name, name === 'lunch' ? [['13:00', '14:00']] : []])),
    ...extra,
  };
  let push = null;
  let tab = null;
  const ok = async () => ({ ok: true });
  const host = {
    get: async () => ({ ok: true, value: structuredClone(state) }),
    set: async (key, value) => {
      if (answers[key]) return answers[key];
      if (key === 'wear') state.settings.outfit = { ...state.settings.outfit, [value.slot]: value.id };
      return { ok: true };
    },
    schedule: async (next) => {
      state.schedule = next;
      push(structuredClone(state));
      return { ok: true };
    },
    action: ok, preview: ok, removeProject: ok, about: async () => null, report: ok,
    onState: (callback) => { push = callback; },
    onTab: (callback) => { tab = callback; },
  };
  const window = { launcher: host, Previews: require('../src/previews'), Pet: require('../src/pet'), Symbols: require('../src/lib/symbols') };
  const context = vm.createContext({ window, document, location: { hash: '' }, setInterval() {}, setTimeout, structuredClone });
  vm.runInContext(fs.readFileSync(path.join(SRC, 'launcher-view.js'), 'utf8'), context);
  return {
    $: (id) => ids.get(id), main, document, state,
    push: () => push(structuredClone(state)),
    tab: (name) => tab(name),
  };
}

test('the message stays in view while the page is scrolled', () => {
  const css = fs.readFileSync(path.join(SRC, 'launcher.css'), 'utf8');
  const rule = /#message \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /position: sticky/);
  assert.match(rule, /bottom: /);
  assert.match(rule, /background: var\(--bg\)/);
  assert.match(css, /#message:empty \{/);
});

test('a birthday that was not saved stays as typed', async () => {
  const page = openPage({ answers: { birthday: { ok: false, error: 'День народження вкажіть як ДД.ММ, наприклад 01.01.' } } });
  await tick();
  const field = page.$('birthday');
  field.focus();
  field.value = '31.13';
  field.fire('change');
  await tick();
  await tick();
  field.blur();
  page.push();
  assert.strictEqual(field.value, '31.13');
  assert.match(page.$('message').textContent, /ДД\.ММ/);
});

test('another tab starts at its top', async () => {
  const page = openPage();
  await tick();
  page.tab('behave');
  page.main.scrollTop = 500;
  page.tab('behave');
  assert.strictEqual(page.main.scrollTop, 500);
  page.tab('look');
  assert.strictEqual(page.main.scrollTop, 0);
});

test('the keyboard focus stays on a thing after it is put on', async () => {
  const page = openPage();
  await tick();
  const cap = () => [...page.$('items').querySelectorAll('button')].find((b) => b.textContent === 'Кепка');
  const button = cap();
  button.click();
  for (let i = 0; i < 5; i += 1) await tick();
  assert.strictEqual(cap().ariaPressed, 'true');
  assert.strictEqual(page.document.activeElement, cap());
});

test('the keyboard focus stays in the schedule after a change', async () => {
  const page = openPage();
  await tick();
  const row = () => page.$('hours').children.find((r) => r.children[0].textContent === 'Обід');
  const add = () => row().children.at(-1);
  add().click();
  await tick();
  assert.strictEqual([...row().querySelectorAll('input')].length, 4);
  assert.strictEqual(page.document.activeElement, add());
  // Up to four ranges: the button is off then, the focus goes to the last «×».
  add().click();
  await tick();
  add().click();
  await tick();
  assert.ok(add().disabled);
  const crosses = () => [...row().querySelectorAll('button')].filter((b) => b.textContent === '×');
  assert.strictEqual(page.document.activeElement, crosses().at(-1));
  // Removing one range leaves the focus on the «×» now in its place.
  crosses()[0].click();
  await tick();
  assert.strictEqual(page.document.activeElement, crosses()[0]);
});

test('under a film costume «Речі» say until when and how to switch it off', async () => {
  const page = openPage({ state: { costume: 'warlord', costumeUntil: '2027-01-27' } });
  await tick();
  const note = page.$('costume-note');
  assert.strictEqual(note.hidden, false);
  assert.match(note.textContent, /до 27 січня включно/);
  assert.match(note.textContent, /«Поведінка» → «Тематичні образи: ігри та кіно»/);
  // Themes off or no film: nothing to say.
  Object.assign(page.state, { costume: '', costumeUntil: '' });
  page.push();
  assert.strictEqual(note.hidden, true);
});

test('a long message scrolls in itself and hides no focused control', () => {
  const css = fs.readFileSync(path.join(SRC, 'launcher.css'), 'utf8');
  const rule = /#message \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /max-height: 40vh/);
  assert.match(rule, /overflow: auto/);
  assert.match(css, /main:has\(#message:not\(:empty\)\) \{ scroll-padding-bottom: 40vh; \}/);
});

test('the warning is written only when it changes, so that it is not read out again', async () => {
  const page = openPage({ state: { warning: 'Увага' } });
  const node = page.$('warning');
  let text = '';
  let writes = 0;
  Object.defineProperty(node, 'textContent', { get: () => text, set: (value) => { text = value; writes += 1; } });
  await tick();
  page.push();
  page.push();
  assert.deepStrictEqual([text, writes, node.hidden], ['Увага', 1, false]);
  page.state.warning = null;
  page.push();
  assert.deepStrictEqual([text, writes, node.hidden], ['', 2, true]);
});
