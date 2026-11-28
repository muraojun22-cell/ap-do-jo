#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const htmlPath = path.join(repoRoot, 'pm_dojo.html');
const dataPath = path.join(repoRoot, 'pm_questions.js');

const html = fs.readFileSync(htmlPath, 'utf8');
const dataJs = fs.readFileSync(dataPath, 'utf8');

// 1. Structural & size checks
const htmlBytes = Buffer.byteLength(html, 'utf8');
assert(htmlBytes < 60_000, `pm_dojo.html should stay lightweight (<60KB, keep questions in pm_questions.js), got ${htmlBytes} bytes`);
assert(html.includes('<script src="./pm_questions.js"></script>'), 'pm_dojo.html must load ./pm_questions.js');
assert(!html.includes('speechSynthesis'), 'Audio/TTS code must not be present');
assert(!html.includes('import-json-text'), 'JSON import UI must not be present');

const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert(scriptMatches.length === 1, `Expected 1 inline <script> block, found ${scriptMatches.length}`);
const appJs = scriptMatches[0][1];

// 2. Syntax checks via vm.Script
new vm.Script(dataJs, { filename: 'pm_questions.js' });
new vm.Script(appJs, { filename: 'pm_dojo.html' });

// 3. Validate question dataset & image files
{
  const dataSandbox = { window: {} };
  vm.createContext(dataSandbox);
  vm.runInContext(dataJs, dataSandbox);
  const qs = dataSandbox.window.INITIAL_QUESTIONS;
  assert(Array.isArray(qs) && qs.length === 425, `Expected 425 questions, got ${qs?.length}`);
  const years = new Set(qs.map(q => q.year));
  assert.strictEqual(years.size, 17, `Expected 17 years, got ${years.size}`);
  for (const q of qs) {
    assert(q.id && q.question && Array.isArray(q.options) && q.options.length === 4 && q.answer, `Invalid question: ${q?.id}`);
    if (q.image) {
      const imgAbs = path.join(repoRoot, q.image);
      assert(fs.existsSync(imgAbs), `Missing referenced image: ${q.image}`);
    }
  }
  console.log(`CHECK 1 (structure, syntax, 425 questions, 17 years, images, pm_dojo.html=${(htmlBytes / 1024).toFixed(1)}KB): PASS`);
}

// Lightweight DOM & localStorage harness
function createHarness() {
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  function makeEl(tag, id = null) {
    const el = {
      tagName: tag.toUpperCase(),
      id,
      style: {},
      className: '',
      textContent: '',
      value: '',
      disabled: false,
      src: '',
      children: [],
      options: [],
      listeners: {},
      attributes: {},
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      },
      appendChild(child) {
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
          this.options.push(child);
        }
        return child;
      },
      removeAttribute(a) { delete this[a]; delete this.attributes[a]; },
      setAttribute(a, v) { this.attributes[a] = v; },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      dispatch(ev, evtObj = {}) {
        evtObj.target = evtObj.target || this;
        if (this['on' + ev]) this['on' + ev](evtObj);
        (this.listeners[ev] || []).forEach(fn => fn(evtObj));
      },
      querySelector(sel) {
        if (sel === '.option-key') return this.children.find(c => c.className === 'option-key');
        return null;
      },
      click() { this.dispatch('click'); },
      remove() {}
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return ''; },
      set(v) { if (v === '') { this.children = []; this.options = []; } }
    });
    return el;
  }

  const ids = [
    'exam-scope-badge', 'btn-open-settings', 'select-year', 'select-mode',
    'stat-progress', 'stat-correct', 'stat-wrong', 'stat-rate',
    'round-notice', 'round-notice-text', 'btn-close-notice',
    'quiz-card', 'q-exam', 'q-num', 'q-history-badge', 'q-question',
    'q-figure', 'q-figure-img', 'options-container',
    'nav-below-options', 'result-section', 'result-banner',
    'result-icon', 'result-text', 'explanation-box', 'explanation-content',
    'nav-in-result', 'lightbox', 'lightbox-img',
    'settings-modal', 'btn-close-modal', 'btn-reset-settings',
    'btn-reset-history', 'btn-export-data'
  ];
  const byId = {};
  ids.forEach(id => {
    const tag = id.startsWith('select-') ? 'select' : id.startsWith('btn-') ? 'button' : 'div';
    byId[id] = makeEl(tag, id);
  });
  ['from_start', 'wrong_first', 'wrong_or_unanswered'].forEach(v => {
    const o = makeEl('option');
    o.value = v;
    byId['select-mode'].appendChild(o);
  });

  const prevBtns = [makeEl('button'), makeEl('button')];
  const nextBtns = [makeEl('button'), makeEl('button')];

  const document = {
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => makeEl(tag),
    querySelectorAll: (sel) => {
      if (sel === '[data-nav="prev"]') return prevBtns;
      if (sel === '[data-nav="next"]') return nextBtns;
      if (sel === '.option-btn') return byId['options-container'].children;
      return [];
    },
    body: makeEl('body')
  };

  const windowObj = { scrollTo: () => {}, addEventListener: () => {} };
  const sandbox = {
    document,
    window: windowObj,
    localStorage,
    confirm: () => true,
    alert: () => {},
    console, Date, Set, Map, Array, JSON, Math, encodeURIComponent
  };
  vm.createContext(sandbox);
  vm.runInContext(dataJs, sandbox);
  vm.runInContext(appJs, sandbox);
  return { byId, prevBtns, nextBtns, localStorage, sandbox };
}

// Test 1: from_start end-of-round & persistence
{
  const h = createHarness();
  h.byId['select-year'].value = '2025_R07';
  h.byId['select-year'].dispatch('change');
  assert.strictEqual(h.byId['stat-progress'].textContent, '1/25');
  for (let i = 0; i < 24; i++) h.nextBtns[0].click();
  assert.strictEqual(h.byId['stat-progress'].textContent, '25/25');
  h.nextBtns[0].click();
  assert.strictEqual(h.byId['round-notice'].style.display, 'flex');
  assert(h.byId['round-notice-text'].textContent.includes('最後まで回答しました、はじめから再開いたします。'));
  assert.strictEqual(h.byId['stat-progress'].textContent, '1/25');
  const saved = JSON.parse(h.localStorage.getItem('pm_am2_settings_v2'));
  assert.strictEqual(saved.positions['2025_R07__from_start'], 'PM_2025_R07_Q01');
  h.byId['options-container'].children[0].click();
  assert.strictEqual(h.byId['round-notice'].style.display, 'none');
  console.log('TEST 1 (from_start end-of-round & persistence): PASS');
}

// Test 2 & 3: wrong_or_unanswered restart + 1-question edge case + all-solved
{
  const h = createHarness();
  h.byId['select-year'].value = '2025_R07';
  h.byId['select-year'].dispatch('change');
  h.byId['select-mode'].value = 'wrong_or_unanswered';
  h.byId['select-mode'].dispatch('change');

  for (let i = 1; i <= 25; i++) {
    const opts = h.byId['options-container'].children;
    const correctAns = vm.runInContext('filteredQuestions[currentIndex].answer', h.sandbox);
    if (i === 3 || i === 10) {
      opts.find(b => b.querySelector('.option-key').textContent !== correctAns).click();
    } else if (i !== 25) {
      opts.find(b => b.querySelector('.option-key').textContent === correctAns).click();
    }
    h.nextBtns[0].click();
  }

  assert.strictEqual(h.byId['stat-progress'].textContent, '1/3');
  const idsAfter = Array.from(vm.runInContext('filteredQuestions.map(q => q.id)', h.sandbox));
  assert.deepStrictEqual(idsAfter, ['PM_2025_R07_Q03', 'PM_2025_R07_Q10', 'PM_2025_R07_Q25']);
  console.log('TEST 2 (wrong_or_unanswered restart re-filter): PASS');

  for (let idx = 0; idx < 3; idx++) {
    const opts = h.byId['options-container'].children;
    const correctAns = vm.runInContext('filteredQuestions[currentIndex].answer', h.sandbox);
    if (idx < 2) opts.find(b => b.querySelector('.option-key').textContent === correctAns).click();
    else opts.find(b => b.querySelector('.option-key').textContent !== correctAns).click();
    h.nextBtns[0].click();
  }
  assert.strictEqual(h.byId['stat-progress'].textContent, '1/1');
  assert.strictEqual(h.nextBtns[0].disabled, false);

  // Answer last question correctly -> 0 remaining
  const opts = h.byId['options-container'].children;
  const correctAns = vm.runInContext('filteredQuestions[currentIndex].answer', h.sandbox);
  opts.find(b => b.querySelector('.option-key').textContent === correctAns).click();
  h.nextBtns[0].click();
  assert.strictEqual(h.byId['stat-progress'].textContent, '0/0');
  assert(h.byId['round-notice-text'].textContent.includes('すべて正解済み'));
  console.log('TEST 3 (1-question edge case & all-solved): PASS');
}

// Test 4: wrong_first re-sort on restart
{
  const h = createHarness();
  h.byId['select-year'].value = '2025_R07';
  h.byId['select-year'].dispatch('change');
  h.byId['select-mode'].value = 'wrong_first';
  h.byId['select-mode'].dispatch('change');
  for (let i = 0; i < 24; i++) h.nextBtns[0].click();
  const opts = h.byId['options-container'].children;
  const correctAns = vm.runInContext('filteredQuestions[currentIndex].answer', h.sandbox);
  opts.find(b => b.querySelector('.option-key').textContent !== correctAns).click();
  h.nextBtns[0].click();
  assert.strictEqual(h.byId['stat-progress'].textContent, '1/25');
  assert.strictEqual(h.byId['q-num'].textContent, '問25');
  console.log('TEST 4 (wrong_first re-sort on restart): PASS');
}

// Test 5: settings reset preserves history; history reset clears both
{
  const h = createHarness();
  h.byId['select-year'].value = '2024_R06';
  h.byId['select-year'].dispatch('change');
  h.byId['options-container'].children[0].click();
  assert(h.localStorage.getItem('pm_am2_history_v1'), 'History must exist');

  h.byId['btn-reset-settings'].click();
  assert.strictEqual(h.byId['select-year'].value, 'all');
  assert(h.localStorage.getItem('pm_am2_history_v1'), 'Settings reset must keep history');

  h.byId['btn-reset-history'].click();
  assert.strictEqual(h.localStorage.getItem('pm_am2_history_v1'), null);
  console.log('TEST 5 (settings reset vs full history reset): PASS');
}

console.log('ALL VERIFICATION CHECKS PASSED!');
