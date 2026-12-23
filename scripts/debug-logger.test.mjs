import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';

const loggerSource = fs.readFileSync(new URL('../de-bugger-off.js', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const DebugLogger = require('../de-bugger-off.js');

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

test('browser script tag configures the global logger without package imports', () => {
  const values = new Map();
  const output = [];
  const attrs = {
    'data-namespace': 'sample-site',
    'data-level': 'info',
    'data-enabled': 'true',
    'data-storage-key': 'sample-site-logs'
  };
  const context = {
    URL,
    localStorage: {
      getItem(key) { return values.has(key) ? values.get(key) : null; },
      setItem(key, value) { values.set(key, String(value)); },
      removeItem(key) { values.delete(key); }
    },
    document: { currentScript: { getAttribute(name) { return attrs[name] || null; } } },
    console: { debug: (...args) => output.push(args), info: (...args) => output.push(args), warn: (...args) => output.push(args), error: (...args) => output.push(args) }
  };
  context.globalThis = context;
  vm.runInNewContext(loggerSource, context);

  context.DebugLogger.debug('filtered');
  context.DebugLogger.info('started');

  assert.equal(context.DebugLogger.namespace, 'sample-site');
  assert.equal(context.DebugLogger.level, 'info');
  assert.equal(output.length, 1);
  assert.ok(values.has('sample-site-logs'));
});

test('browser script injects a viewer launcher and generates a savable daily HTML report', async () => {
  const values = new Map();
  const listeners = {};
  const createdBlobs = [];
  const opened = [];
  let savedHtml = '';
  let saveOptions = null;
  function node(tagName) {
    return {
      tagName,
      children: [],
      listeners: {},
      style: {},
      appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
      attachShadow() { this.shadowRoot = node('shadow'); return this.shadowRoot; },
      addEventListener(name, handler) { this.listeners[name] = handler; },
      setAttribute() {},
      remove() {},
      click() { if (this.listeners.click) this.listeners.click({}); }
    };
  }
  const documentElement = node('html');
  const attrs = { 'data-namespace': 'single-file', 'data-viewer-launcher': 'true' };
  const document = {
    currentScript: { getAttribute(name) { return attrs[name] || null; } },
    documentElement,
    body: documentElement,
    getElementById() { return null; },
    createElement: node
  };
  class TestURL extends URL {}
  TestURL.createObjectURL = blob => {
    createdBlobs.push(blob);
    return 'blob:bugger-off-' + createdBlobs.length;
  };
  TestURL.revokeObjectURL = () => {};
  const context = {
    URL: TestURL,
    Blob: function(parts, options) { this.text = parts.map(String).join(''); this.type = options.type; },
    localStorage: {
      getItem(key) { return values.has(key) ? values.get(key) : null; },
      setItem(key, value) { values.set(key, String(value)); },
      removeItem(key) { values.delete(key); }
    },
    document,
    location: { href: 'https://app.example/page' },
    console: { debug() {}, info() {}, warn() {}, error() {} },
    addEventListener(type, handler) { listeners[type] = handler; },
    removeEventListener() {},
    setTimeout() { return 1; },
    open(url) { opened.push(url); return { focus() {} }; },
    showSaveFilePicker(options) {
      saveOptions = options;
      return Promise.resolve({
        createWritable() {
          return Promise.resolve({
            write(content) { savedHtml = content; return Promise.resolve(); },
            close() { return Promise.resolve(); }
          });
        }
      });
    }
  };
  context.globalThis = context;
  vm.runInNewContext(loggerSource, context);
  context.DebugLogger.error('renderer failed', {
    category: 'runtime',
    description: 'The renderer could not build the page.',
    source: { file: 'src/render.js', line: 12, column: 7 }
  });

  const host = documentElement.children.find(child => child.id === 'de-bugger-off-launcher');
  assert.ok(host, 'loading one script should add an isolated viewer launcher');
  const button = host.shadowRoot.children[1];
  assert.match(button.textContent, /Bugger-Off \(1\)/);
  button.click();
  assert.deepEqual(opened, ['blob:bugger-off-1']);
  assert.match(createdBlobs[0].text, /calendarGrid/);
  assert.match(createdBlobs[0].text, /src\/render\.js/);

  await context.DebugLogger.saveBuggerOffHTML();
  assert.equal(saveOptions.suggestedName, 'bugger-off.html');
  assert.match(savedHtml, /id="calendarGrid"/);
  assert.match(savedHtml, /renderer failed/);
});

test('browser script automatically records uncaught errors and promise rejections with source frames', () => {
  const values = new Map();
  const listeners = {};
  const attrs = {
    'data-namespace': 'crash-site',
    'data-capture-console-errors': 'false'
  };
  const context = {
    URL,
    location: { href: 'https://app.example/page?session=private' },
    localStorage: {
      getItem(key) { return values.has(key) ? values.get(key) : null; },
      setItem(key, value) { values.set(key, String(value)); },
      removeItem(key) { values.delete(key); }
    },
    document: { currentScript: { getAttribute(name) { return attrs[name] || null; } } },
    console: { debug() {}, info() {}, warn() {}, error() {} },
    addEventListener(type, handler, capture) { listeners[type] = { handler, capture }; },
    removeEventListener() {}
  };
  context.globalThis = context;
  vm.runInNewContext(loggerSource, context);
  const windowTarget = vm.runInNewContext('globalThis', context);

  assert.ok(listeners.error, 'window error listener must install from the browser script tag');
  assert.equal(listeners.error.capture, true, 'capture phase also sees failed resource loads');
  assert.ok(listeners.unhandledrejection, 'unhandled promise rejections must be captured');

  const runtimeError = new TypeError('script failed');
  runtimeError.code = 'ERR_RENDER';
  runtimeError.cause = new Error('render data unavailable');
  const stackLines = [
    'TypeError: script failed',
    '    at render (https://app.example/main.js?token=private:44:9)',
    '    at https://app.example/bootstrap.js:10:3'
  ];
  for (let index = 0; index < 40; index++) {
    stackLines.push('    at worker' + index + ' (https://app.example/worker.js:' + (index + 1) + ':2)');
  }
  runtimeError.stack = stackLines.join('\n');
  listeners.error.handler({
    type: 'error',
    message: 'script failed',
    filename: 'https://app.example/main.js?token=private',
    lineno: 44,
    colno: 9,
    error: runtimeError,
    target: windowTarget,
    isTrusted: true
  });
  listeners.unhandledrejection.handler({ type: 'unhandledrejection', reason: 'promise failed', target: windowTarget });
  const logs = context.DebugLogger.getLogs();

  assert.equal(logs.length, 2);
  assert.equal(logs[0].message, 'script failed');
  assert.equal(logs[0].data.category, 'runtime');
  assert.equal(logs[0].data.subcategory, 'uncaught-exception');
  assert.equal(logs[0].data.error.name, 'TypeError');
  assert.equal(logs[0].data.error.code, 'ERR_RENDER');
  assert.equal(logs[0].data.error.cause.message, 'render data unavailable');
  assert.match(logs[0].data.error.stack, /\n/, 'stack frames must remain line-separated for export');
  assert.ok(logs[0].data.error.frames.length <= 24, 'captured frames must remain bounded');
  assert.equal(logs[0].data.source.line, 44);
  assert.equal(logs[0].data.source.column, 9);
  assert.equal(logs[0].data.error.frames[0].function, 'render');
  assert.match(logs[0].data.error.frames[0].file, /main\.js/);
  assert.equal(logs[1].data.subcategory, 'unhandled-rejection');
  assert.equal(logs[1].data.error.message, 'promise failed');
  assert.doesNotMatch(JSON.stringify(logs), /token=private|session=private/);
  listeners.error.handler({
    type: 'error',
    message: 'Script error.',
    filename: '',
    lineno: 0,
    colno: 0,
    error: null,
    target: windowTarget
  });
  assert.equal(context.DebugLogger.getLogs().at(-1).data.crossOriginLimited, true);
});

test('browser logger records an unclean page termination on the next load', () => {
  const localStorage = memoryStorage();
  const sessionStorage = memoryStorage();
  const attrs = {
    'data-namespace': 'crash-session',
    'data-storage-key': 'crash-session-logs',
    'data-viewer-launcher': 'false',
    'data-capture-console-errors': 'false'
  };
  const makePage = () => {
    const listeners = {};
    const context = {
      URL,
      location: { href: 'https://app.example/work?secret=private' },
      localStorage,
      sessionStorage,
      document: { currentScript: { getAttribute(name) { return attrs[name] || null; } } },
      console: { debug() {}, info() {}, warn() {}, error() {} },
      addEventListener(type, handler) {
        (listeners[type] || (listeners[type] = [])).push(handler);
      },
      removeEventListener(type, handler) {
        listeners[type] = (listeners[type] || []).filter(candidate => candidate !== handler);
      }
    };
    context.globalThis = context;
    vm.runInNewContext(loggerSource, context);
    return { context, listeners };
  };

  const cleanPage = makePage();
  assert.equal(cleanPage.context.DebugLogger.getLogs().length, 0);
  cleanPage.listeners.pagehide[0]({ persisted: false });
  const nextCleanPage = makePage();
  assert.equal(nextCleanPage.context.DebugLogger.getLogs().filter(entry =>
    entry.data && entry.data.subcategory === 'unclean-page-termination').length, 0,
  'a normal pagehide must clear the crash marker');
  nextCleanPage.listeners.pagehide[0]({ persisted: false });

  const crashedPage = makePage();
  assert.equal(crashedPage.context.DebugLogger.getLogs().filter(entry =>
    entry.data && entry.data.subcategory === 'unclean-page-termination').length, 0);
  // Simulate the renderer being killed: pagehide is never delivered.
  const recoveredPage = makePage();
  const unclean = recoveredPage.context.DebugLogger.getLogs().filter(entry =>
    entry.data && entry.data.subcategory === 'unclean-page-termination');
  assert.equal(unclean.length, 1);
  assert.equal(unclean[0].data.suspectedCrash, true);
  assert.match(unclean[0].data.previousPageUrl, /app\.example\/work/);
  assert.doesNotMatch(unclean[0].data.previousPageUrl, /secret=private/);
});

test('browser logger captures errors when loaded dynamically without currentScript', () => {
  const listeners = {};
  const context = {
    URL,
    document: {},
    console: { debug() {}, info() {}, warn() {}, error() {} },
    addEventListener(type, handler) { listeners[type] = handler; },
    removeEventListener() {}
  };
  context.globalThis = context;
  vm.runInNewContext(loggerSource, context);

  assert.equal(typeof listeners.error, 'function');
  assert.equal(typeof listeners.unhandledrejection, 'function');
});

test('resource failures and console errors retain bounded DevTools-style context', () => {
  const listeners = {};
  const nativeErrors = [];
  const attrs = {
    'data-namespace': 'resource-site',
    'data-capture-global-errors': 'true',
    'data-capture-console-errors': 'true'
  };
  const context = {
    URL,
    location: { href: 'https://app.example/page' },
    document: { currentScript: { getAttribute(name) { return attrs[name] || null; } } },
    console: {
      debug() {},
      info() {},
      warn() {},
      error(...args) { nativeErrors.push(args); }
    },
    addEventListener(type, handler, capture) { listeners[type] = { handler, capture }; },
    removeEventListener() {}
  };
  context.globalThis = context;
  vm.runInNewContext(loggerSource, context);

  listeners.error.handler({
    type: 'error',
    target: {
      tagName: 'IMG',
      currentSrc: 'https://cdn.example/photo.webp?token=private'
    },
    message: ''
  });
  context.console.error('request failed https://api.example/api?token=private', vm.runInNewContext('new Error("timeout")', context));
  const logs = context.DebugLogger.getLogs();

  assert.equal(logs.length, 2);
  assert.equal(logs[0].data.subcategory, 'resource-load');
  assert.equal(logs[0].data.resource.tagName, 'IMG');
  assert.match(logs[0].data.resource.url, /photo\.webp/);
  assert.equal(logs[1].data.subcategory, 'console-error');
  assert.equal(logs[1].data.error.name, 'Error');
  assert.ok(Array.isArray(logs[1].data.error.frames));
  assert.doesNotMatch(JSON.stringify(logs), /token=private/);
  assert.equal(nativeErrors.length, 1, 'capture must preserve the original console.error call');
  assert.doesNotMatch(JSON.stringify(logs), /token=private/);
});

test('global error capture can be disabled or removed without leaving console hooks', () => {
  const listeners = {};
  const attrs = {
    'data-namespace': 'opt-out',
    'data-capture-global-errors': 'false',
    'data-capture-console-errors': 'false'
  };
  const context = {
    URL,
    document: { currentScript: { getAttribute(name) { return attrs[name] || null; } } },
    console: { debug() {}, info() {}, warn() {}, error() {} },
    addEventListener(type, handler) { listeners[type] = handler; },
    removeEventListener() {}
  };
  context.globalThis = context;
  vm.runInNewContext(loggerSource, context);
  assert.equal(Object.keys(listeners).length, 0);

  const removed = [];
  const target = {
    console: { error() {} },
    addEventListener(type, handler) { listeners[type] = handler; },
    removeEventListener(type) { removed.push(type); }
  };
  const originalConsoleError = target.console.error;
  const logger = DebugLogger.createLogger({ namespace: 'teardown', consoleOutput: false, persist: false });
  assert.equal(logger.installGlobalErrorHandlers({ target, captureConsoleErrors: true }), true);
  assert.notEqual(target.console.error, originalConsoleError);
  assert.equal(logger.uninstallGlobalErrorHandlers(), true);
  assert.deepEqual(removed.sort(), ['error', 'unhandledrejection']);
  assert.equal(target.console.error, originalConsoleError);
  assert.equal(logger.uninstallGlobalErrorHandlers(), false);
});

test('portable logger captures configured levels to a supplied local sink', () => {
  assert.equal(globalThis.DebugLogger, DebugLogger);
  const written = [];
  const logger = DebugLogger.createLogger({
    namespace: 'example-project',
    enabled: true,
    level: 'debug',
    consoleOutput: false,
    persist: false,
    sink: entry => written.push(entry)
  });

  logger.debug('startup', { ready: true });
  logger.warn('retrying', { attempt: 2 });

  assert.equal(written.length, 2);
  assert.equal(written[0].namespace, 'example-project');
  assert.equal(written[0].level, 'debug');
  assert.equal(logger.getLogs().length, 2);
});

test('logger defaults to verbose output and can be configured or disabled', () => {
  const output = [];
  const logger = DebugLogger.createLogger({
    namespace: 'levels',
    consoleOutput: true,
    console: { debug: (...args) => output.push(args), info: (...args) => output.push(args), warn: (...args) => output.push(args), error: (...args) => output.push(args) },
    persist: false
  });

  logger.debug('visible');
  logger.setLevel('warn');
  logger.info('filtered');
  logger.error('visible error');
  logger.setEnabled(false);
  logger.error('disabled');

  assert.equal(output.length, 2);
  assert.equal(logger.getLogs().length, 2);
});

test('local storage persistence is bounded and redacts secrets and URL queries', () => {
  const storage = memoryStorage();
  const options = { namespace: 'privacy', storage: storage, maxEntries: 2, consoleOutput: false };
  const logger = DebugLogger.createLogger(options);

  logger.info('download attempt', {
    url: 'https://media.example/video.mp4?token=private&session=secret',
    credentials: { password: 'hidden', authorization: 'Bearer hidden-token' },
    contact: 'person@example.com',
    localPath: 'D:/Users/alice/private/trace.jsonl'
  });
  const firstSaved = storage.getItem('debug-logger:privacy');
  assert.ok(firstSaved);
  assert.doesNotMatch(firstSaved, /private|secret|hidden-token|person@example\.com/);
  assert.match(firstSaved, /https:\/\/media\.example\/video\.mp4\?\[redacted\]/);
  assert.match(firstSaved, /\[path\]/);

  logger.info('second event');
  logger.info('third event');
  assert.equal(logger.getLogs().length, 2);
  assert.equal(DebugLogger.createLogger(options).getLogs().length, 2);
});

test('daily archive persists by UTC day, prunes old days, and restores from localStorage', () => {
  const storage = memoryStorage();
  let now = new Date('2026-11-01T10:00:00.000Z');
  const options = {
    namespace: 'daily-archive',
    storage,
    consoleOutput: false,
    maxEntries: 2,
    maxArchiveDays: 2,
    maxDailyEntries: 5,
    maxArchiveChars: 100000,
    maxDailyChars: 40000,
    now: () => now
  };
  const logger = DebugLogger.createLogger(options);
  logger.info('first day');
  logger.error('first day error token=private-value', { category: 'runtime', password: 'private-secret' });
  assert.doesNotMatch(JSON.stringify(logger.getLogsForDate('2026-11-01')), /private-value|private-secret/);
  now = new Date('2026-11-02T10:00:00.000Z');
  logger.warn('second day');
  now = new Date('2026-11-03T10:00:00.000Z');
  logger.info('third day');

  assert.deepEqual(logger.getLogDates(), ['2026-11-02', '2026-11-03']);
  assert.equal(logger.getLogsForDate('2026-11-01').length, 0);
  assert.equal(logger.getLogsForDate('2026-11-02')[0].message, 'second day');
  assert.deepEqual(logger.getAllDailyLogs().map(entry => entry.message), ['second day', 'third day']);

  const restored = DebugLogger.createLogger(options);
  assert.deepEqual(restored.getLogDates(), ['2026-11-02', '2026-11-03']);
  assert.equal(restored.getLogsForDate('2026-11-03')[0].message, 'third day');
});

test('daily archive stays within its total character budget', () => {
  const storage = memoryStorage();
  let now = new Date('2026-11-01T10:00:00.000Z');
  const logger = DebugLogger.createLogger({
    namespace: 'daily-budget',
    storage,
    consoleOutput: false,
    maxArchiveDays: 10,
    maxArchiveChars: 8192,
    maxDailyChars: 4096,
    now: () => now
  });
  logger.info('a'.repeat(3500));
  now = new Date('2026-11-02T10:00:00.000Z');
  logger.info('b'.repeat(3500));
  now = new Date('2026-11-03T10:00:00.000Z');
  logger.info('c'.repeat(3500));

  assert.deepEqual(logger.getLogDates(), ['2026-11-02', '2026-11-03']);
  assert.equal(logger.getLogsForDate('2026-11-01').length, 0);
});

test('HTML export is self-contained, styled, and escapes log content', () => {
  const logger = DebugLogger.createLogger({ namespace: 'html-app', consoleOutput: false, persist: false });
  logger.error('<script>alert(1)</script>', {
    detail: '<b>unsafe</b>',
    description: '<em>unsafe description</em>',
    source: { file: '<img src=x>', line: 12, column: 4 }
  });

  const html = logger.export();
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /<style>/);
  assert.match(html, /\.page-header\{position:relative;overflow:hidden/);
  assert.match(html, /\.toolbar\{position:sticky;top:10px/);
  assert.match(html, /backdrop-filter:blur\(24px\) saturate\(165%\)/);
  assert.match(html, /backdrop-filter:blur\(17px\) saturate\(145%\)/);
  assert.match(html, /\.entry::before\{content:/);
  assert.match(html, /id="logSearch"/);
  assert.match(html, /id="levelFilter"/);
  assert.match(html, /id="visibleCount"/);
  assert.match(html, /id="expandDetails"/);
  assert.match(html, /id="collapseDetails"/);
  assert.match(html, /class="entry entry--error"/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;b&gt;unsafe&lt;\/b&gt;/);
  assert.match(html, /&lt;em&gt;unsafe description&lt;\/em&gt;/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(logger.exportJSON(), /"level": "error"/);
});

test('generated Bugger-Off report includes clickable daily calendar, sorting, categories, and source emphasis', () => {
  const logger = DebugLogger.createLogger({ namespace: 'viewer', consoleOutput: false, persist: false });
  logger.error('Request timed out', {
    category: 'network',
    subcategory: 'timeout',
    description: 'The image service did not respond before the request deadline.',
    source: { file: 'src/network/fetch-image.js', line: 84, column: 16 }
  });

  const html = logger.exportHTML();
  assert.match(html, /id="calendarGrid"/);
  assert.match(html, /id="calendarPrevious"/);
  assert.match(html, /id="categoryFilter"/);
  assert.match(html, /id="sortOrder"/);
  assert.match(html, /class="entry__description"/);
  assert.match(html, /class="entry__source"/);
  assert.match(html, /fetch-image\.js/);
  assert.match(html, /font-weight:800/);
  assert.match(html, /font-style:italic/);
  assert.match(html, /text-decoration:underline/);
  assert.equal(typeof logger.openLogViewer, 'function');
  assert.equal(typeof logger.saveBuggerOffHTML, 'function');
});

test('explicit error categories use semantic gradients without guessing from messages', () => {
  const logger = DebugLogger.createLogger({ namespace: 'category-test', consoleOutput: false, persist: false });
  logger.error('Connection failed', { category: 'networking', subcategory: 'connection' });
  logger.error('Request timed out', { category: 'networking', subcategory: 'timeout' });
  logger.error('DNS lookup failed', { category: 'networking', subcategory: 'dns' });
  logger.error('Disk is full', { category: 'storage' });
  logger.error('Network timeout without category metadata');

  const html = logger.exportHTML();
  assert.equal((html.match(/<span class="category-badge category-badge--/g) || []).length, 4);
  assert.match(html, /entry--cat-network-connection/);
  assert.match(html, /entry--cat-network-timeout/);
  assert.match(html, /entry--cat-network-dns/);
  assert.match(html, /category-badge--network-timeout\{background:linear-gradient\(110deg,#000FFF,#4C5BFF\)/);
  assert.match(html, /\.entry--cat-network-dns\{background:linear-gradient\(115deg,rgba\(59,130,246/);
  const unclassified = html.match(/<article class="entry entry--error" data-level="error"[\s\S]*?>([\s\S]*?)<\/article>/);
  assert.ok(unclassified);
  assert.doesNotMatch(unclassified[1], /category-badge/);
});

test('HTML viewer filters by search, severity, UTC date/month/year, shows occurrences, and controls details', () => {
  let now = new Date('2026-10-05T10:00:00.000Z');
  const logger = DebugLogger.createLogger({ namespace: 'filter-test', consoleOutput: false, persist: false, now: () => now });
  logger.debug('cache miss');
  now = new Date('2026-10-06T10:00:00.000Z');
  logger.error('disk failed', { category: 'storage' });
  now = new Date('2025-12-06T10:01:00.000Z');
  logger.error('disk failed', { category: 'storage' });
  const html = logger.exportHTML();
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const groups = JSON.parse(html.match(/<script type="application\/json" id="occurrenceData">([\s\S]*?)<\/script>/)[1]);
  const listeners = {};
  const logEntries = logger.getAllDailyLogs();
  const details = logEntries.map(() => ({ open: false }));
  const dates = logEntries.map(entry => {
    const day = entry.timestamp.slice(0, 10);
    return [day, day.slice(0, 7), day.slice(0, 4)];
  });
  const cards = logEntries.map((entry, index) => ({
    hidden: false,
    textContent: entry.level + ' ' + entry.message,
    getAttribute(name) {
      if (name === 'data-level') return entry.level;
      if (name === 'data-category') return entry.data && entry.data.category || '';
      if (name === 'data-entry-index') return String(index);
      if (name === 'data-utc-date') return dates[index][0];
      if (name === 'data-utc-month') return dates[index][1];
      if (name === 'data-utc-year') return dates[index][2];
      return '';
    },
    querySelector: () => details[index]
  }));
  const summaries = cards.map((card, index) => {
    const entry = logEntries[index];
    const groupIndex = groups.findIndex(group => group.message === entry.message && group.level === entry.level);
    const attrs = {
      'data-occurrence-group': String(groupIndex),
      'data-occurrence-position': String(groups[groupIndex].times.indexOf(entry.timestamp))
    };
    return {
      getAttribute(name) { return attrs[name]; },
      setAttribute(name, value) { attrs[name] = value; },
      addEventListener(name, handler) { listeners['summary:' + index + ':' + name] = handler; }
    };
  });
  const search = { value: '', addEventListener: (name, handler) => { listeners['search:' + name] = handler; }, focus() {} };
  const level = { value: 'all', addEventListener: (name, handler) => { listeners['level:' + name] = handler; } };
  const categoryFilter = { value: 'all', addEventListener: (name, handler) => { listeners['category:' + name] = handler; } };
  const sortOrder = { value: 'newest', addEventListener: (name, handler) => { listeners['sort:' + name] = handler; } };
  const date = { value: '', addEventListener: (name, handler) => { listeners['date:' + name] = handler; } };
  const rangeStart = { value: '', addEventListener: (name, handler) => { listeners['rangeStart:' + name] = handler; } };
  const rangeEnd = { value: '', addEventListener: (name, handler) => { listeners['rangeEnd:' + name] = handler; } };
  const rangeStatus = { textContent: '', className: '' };
  const month = { value: '', addEventListener: (name, handler) => { listeners['month:' + name] = handler; } };
  const year = { value: 'all', addEventListener: (name, handler) => { listeners['year:' + name] = handler; } };
  const count = { textContent: '' };
  const noMatches = { hidden: true };
  const occurrencePanel = { hidden: true };
  const occurrenceTitle = { textContent: '' };
  const occurrenceCount = { textContent: '' };
  const occurrenceItems = [];
  const occurrenceList = {
    get firstChild() { return occurrenceItems[0] || null; },
    appendChild(item) { occurrenceItems.push(item); return item; },
    removeChild(item) { occurrenceItems.splice(occurrenceItems.indexOf(item), 1); return item; }
  };
  const clear = { addEventListener: (name, handler) => { listeners['clear:' + name] = handler; } };
  const exportJson = { disabled: true, addEventListener: (name, handler) => { listeners['exportJson:' + name] = handler; } };
  const exportCsv = { disabled: true, addEventListener: (name, handler) => { listeners['exportCsv:' + name] = handler; } };
  const exportFormat = { value: 'txt' };
  const exportOther = { disabled: true, addEventListener: (name, handler) => { listeners['exportOther:' + name] = handler; } };
  const expand = { addEventListener: (name, handler) => { listeners['expand:' + name] = handler; } };
  const collapse = { addEventListener: (name, handler) => { listeners['collapse:' + name] = handler; } };
  const close = { addEventListener: (name, handler) => { listeners['close:' + name] = handler; } };
  const calendarChildren = [];
  const calendarGrid = {
    get firstChild() { return calendarChildren[0] || null; },
    appendChild(item) { calendarChildren.push(item); return item; },
    removeChild(item) { calendarChildren.splice(calendarChildren.indexOf(item), 1); return item; }
  };
  const calendarHeading = { textContent: '' };
  const calendarSummary = { textContent: '' };
  const renderedCards = [];
  const entriesContainer = {
    appendChild(card) {
      const previousIndex = renderedCards.indexOf(card);
      if (previousIndex >= 0) renderedCards.splice(previousIndex, 1);
      renderedCards.push(card);
      return card;
    }
  };
  const previous = { addEventListener: (name, handler) => { listeners['calendarPrevious:' + name] = handler; } };
  const next = { addEventListener: (name, handler) => { listeners['calendarNext:' + name] = handler; } };
  const allDays = { addEventListener: (name, handler) => { listeners['calendarAll:' + name] = handler; } };
  const saveHtml = { addEventListener: (name, handler) => { listeners['saveHtml:' + name] = handler; } };
  const calendarCounts = {};
  logEntries.forEach(entry => { const day = entry.timestamp.slice(0, 10); calendarCounts[day] = (calendarCounts[day] || 0) + 1; });
  const nodes = { logSearch: search, levelFilter: level, categoryFilter, sortOrder, dateFilter: date, rangeStart, rangeEnd, rangeStatus, monthFilter: month, yearFilter: year, exportFormat, visibleCount: count, noMatches, clearFilters: clear, exportJson, exportCsv, exportOther, expandDetails: expand, collapseDetails: collapse, saveHtml, calendarPrevious: previous, calendarNext: next, calendarAllDays: allDays, calendarGrid, calendarHeading, calendarSummary, occurrenceData: { textContent: JSON.stringify(groups) }, calendarData: { textContent: JSON.stringify(calendarCounts) }, logData: { textContent: JSON.stringify(logEntries) }, occurrencePanel, occurrenceTitle, occurrenceCount, occurrenceList, closeOccurrence: close };
  const createdBlobs = [];
  const downloads = [];
  const FakeBlob = function(parts, options) { this.content = parts.map(String).join(''); this.type = options.type; };
  const documentMock = {
    body: { appendChild() {} },
    getElementById: id => nodes[id],
    querySelectorAll: selector => selector === '.entry' ? cards : selector === '.entry__summary' ? summaries : [],
    querySelector: selector => selector === '.page-header h1' ? { textContent: 'filter-test' } :
      selector === '.entries' ? entriesContainer : null,
    createElement(tagName) {
      return {
        tagName: tagName,
        textContent: '',
        children: [],
        listeners: {},
        attrs: {},
        addEventListener(name, handler) { this.listeners[name] = handler; },
        getAttribute(name) { return this.attrs[name] || ''; },
        setAttribute(name, value) { this.attrs[name] = value; },
        appendChild(child) { this.children.push(child); this.textContent += child.textContent || ''; return child; },
        click() {
          if (this.listeners.click) this.listeners.click();
          if (tagName === 'a') downloads.push({ filename: this.download, blob: createdBlobs[createdBlobs.length - 1] });
        },
        remove() {}
      };
    }
  };
  vm.runInNewContext(script, {
    document: documentMock,
    Blob: FakeBlob,
    URL: { createObjectURL(blob) { createdBlobs.push(blob); return 'blob:test-' + createdBlobs.length; }, revokeObjectURL() {} },
    setTimeout(callback) { callback(); }
  });

  assert.equal(count.textContent, 'Showing 3 of 3 entries');
  assert.deepEqual(renderedCards.map(card => Number(card.getAttribute('data-entry-index'))), [2, 1, 0]);
  search.value = 'disk';
  listeners['search:input']();
  assert.deepEqual(cards.map(card => card.hidden), [false, true, false]);
  assert.equal(count.textContent, 'Showing 2 of 3 entries');
  listeners['exportJson:click']();
  const filteredJson = JSON.parse(downloads[0].blob.content);
  assert.equal(downloads[0].filename, 'filter-test-filtered.json');
  assert.equal(filteredJson.length, 2);
  assert.ok(filteredJson.every(entry => entry.message === 'disk failed'));
  listeners['exportCsv:click']();
  assert.equal(downloads[1].filename, 'filter-test-filtered.csv');
  assert.ok(downloads[1].blob.content.startsWith('\uFEFF'));
  assert.match(downloads[1].blob.content, /disk failed/);
  assert.doesNotMatch(downloads[1].blob.content, /cache miss/);
  level.value = 'debug';
  listeners['level:change']();
  assert.equal(noMatches.hidden, false);
  listeners['clear:click']();
  assert.deepEqual(cards.map(card => card.hidden), [false, false, false]);
  month.value = '2026-10';
  year.value = '2026';
  listeners['month:change']();
  listeners['year:change']();
  assert.deepEqual(cards.map(card => card.hidden), [true, false, false]);
  date.value = '2026-10-06';
  listeners['date:change']();
  assert.deepEqual(cards.map(card => card.hidden), [true, true, false]);
  listeners['clear:click']();
  listeners['summary:2:click']();
  assert.equal(occurrencePanel.hidden, false);
  assert.equal(occurrenceTitle.textContent, 'disk failed');
  assert.equal(occurrenceItems.length, 1);
  assert.equal(occurrenceItems[0].textContent, groups[0].times[0]);
  listeners['close:click']();
  assert.equal(occurrencePanel.hidden, true);
  listeners['expand:click']();
  assert.deepEqual(details.map(item => item.open), [true, true, true]);
  listeners['collapse:click']();
  assert.deepEqual(details.map(item => item.open), [false, false, false]);
  sortOrder.value = 'oldest';
  listeners['sort:change']();
  assert.deepEqual(renderedCards.map(card => Number(card.getAttribute('data-entry-index'))), [0, 1, 2]);
  categoryFilter.value = 'storage';
  listeners['category:change']();
  assert.deepEqual(cards.map(card => card.hidden), [false, true, false]);
  const clickedDay = calendarChildren.find(child => child.getAttribute('aria-label').indexOf('2026-10-06') === 0);
  assert.ok(clickedDay, 'the logged day must be visible in the calendar');
  clickedDay.click();
  assert.equal(date.value, '2026-10-06');
  assert.deepEqual(cards.map(card => card.hidden), [true, true, false]);

  categoryFilter.value = 'all';
  listeners['category:change']();
  rangeStart.value = '2026-10-05';
  rangeEnd.value = '2026-10-06';
  listeners['rangeStart:change']();
  listeners['rangeEnd:change']();
  assert.deepEqual(cards.map(card => card.hidden), [true, false, false], 'date-range endpoints are inclusive');
  assert.match(rangeStatus.textContent, /Inclusive range: 2026-10-05 through 2026-10-06/);
  exportFormat.value = 'txt';
  listeners['exportOther:click']();
  assert.match(downloads[2].filename, /2026-10-05-to-2026-10-06\.txt$/);
  assert.match(downloads[2].blob.content, /cache miss/);
  assert.match(downloads[2].blob.content, /disk failed/);

  exportFormat.value = 'toml';
  listeners['exportOther:click']();
  assert.match(downloads[3].blob.content, /^\[\[entries\]\]/);
  assert.match(downloads[3].blob.content, /message = "cache miss"/);
  exportFormat.value = 'xml';
  listeners['exportOther:click']();
  assert.match(downloads[4].blob.content, /<debug-log>/);
  assert.match(downloads[4].blob.content, /<message>disk failed<\/message>/);
  exportFormat.value = 'html';
  listeners['exportOther:click']();
  assert.match(downloads[5].blob.content, /<!doctype html>/i);
  assert.match(downloads[5].blob.content, /2 log lines exported/);

  rangeStart.value = '2026-10-06';
  rangeEnd.value = '2026-10-05';
  listeners['rangeStart:change']();
  listeners['rangeEnd:change']();
  assert.match(rangeStatus.textContent, /Start date must be on or before end date/);
  assert.equal(exportOther.disabled, true);
});

test('CSV export safely quotes fields and writes a readable Node CSV file', () => {
  const logger = DebugLogger.createLogger({ namespace: 'csv-app', consoleOutput: false, persist: false });
  logger.error('Request, "timed out"', { category: 'networking', subcategory: 'timeout' });
  const csv = logger.exportCSV();
  const rows = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /"timestamp","level","namespace"/);
  assert.match(rows[1], /"Request, ""timed out"""/);
  assert.match(rows[1], /"networking","timeout"/);

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'debug-logger-csv-'));
  const filePath = path.join(directory, 'debug.csv');
  try {
    const fileLogger = DebugLogger.createLogger({ namespace: 'csv-file', filePath: filePath, consoleOutput: false, persist: false });
    fileLogger.info('saved');
    const saved = fs.readFileSync(filePath, 'utf8');
    assert.ok(saved.startsWith('\uFEFF'));
    assert.match(saved, /"saved"/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('an HTML file path produces an openable styled report', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'debug-logger-html-'));
  const filePath = path.join(directory, 'debug.html');
  try {
    const logger = DebugLogger.createLogger({ namespace: 'html-file', filePath: filePath, consoleOutput: false, persist: false });
    logger.info('startup complete');
    const html = fs.readFileSync(filePath, 'utf8');
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /html-file/);
    assert.match(html, /startup complete/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Node JSONL file output remains available when configured', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'debug-logger-'));
  const filePath = path.join(directory, 'trace.jsonl');
  try {
    const logger = DebugLogger.createLogger({ namespace: 'node-app', filePath: filePath, maxFileBytes: 4096, consoleOutput: false, persist: false });
    logger.error('failure', { error: new Error('safe message') });
    const entry = JSON.parse(fs.readFileSync(filePath, 'utf8').trim());
    assert.equal(entry.namespace, 'node-app');
    assert.equal(entry.level, 'error');
    assert.equal(entry.data.error.message, 'safe message');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('performance timing with time and timeEnd measures elapsed duration', () => {
  const logger = DebugLogger.createLogger({ namespace: 'perf', consoleOutput: false, persist: false });
  logger.time('operation');
  const result = logger.timeEnd('operation');
  assert.ok(result);
  assert.equal(result.level, 'info');
  assert.equal(result.data.category, 'performance');
  assert.ok(result.data.durationMs >= 0);
  assert.equal(logger.getLogs().length, 1);
});

test('group and groupEnd create collapsible log sections', () => {
  const logger = DebugLogger.createLogger({ namespace: 'groups', consoleOutput: false, persist: false });
  logger.group('section-a');
  logger.info('inside group');
  logger.groupEnd();
  const logs = logger.getLogs();
  assert.equal(logs.length, 3);
  assert.equal(logs[0].data.subcategory, 'start');
  assert.equal(logs[2].data.subcategory, 'end');
});

test('table logs structured tabular data', () => {
  const logger = DebugLogger.createLogger({ namespace: 'tables', consoleOutput: false, persist: false });
  const rows = [{ id: 1, name: 'Alice' }, { id: 2, name: 'Bob' }];
  logger.table(rows);
  const logs = logger.getLogs();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].data.table.length, 2);
  assert.equal(logs[0].data.columns[0], 'id');
});

test('trace IDs are generated and propagated to child loggers', () => {
  const logger = DebugLogger.createLogger({ namespace: 'traced', consoleOutput: false, persist: false });
  const child = logger.child('sub');
  logger.info('parent message');
  child.info('child message');
  const logs = logger.getLogs();
  assert.equal(logs[0].traceId, logger.traceId);
  assert.equal(child.traceId, logger.traceId);
  const childLogs = child.getLogs();
  assert.equal(childLogs[0].traceId, logger.traceId);
});

test('custom trace ID can be configured', () => {
  const logger = DebugLogger.createLogger({ namespace: 'custom-trace', traceId: 'abc123', consoleOutput: false, persist: false });
  logger.info('hello');
  assert.equal(logger.traceId, 'abc123');
  assert.equal(logger.getLogs()[0].traceId, 'abc123');
});

test('plain text export produces readable log lines', () => {
  const logger = DebugLogger.createLogger({ namespace: 'text-export', consoleOutput: false, persist: false });
  logger.info('first message');
  logger.error('second message', { code: 'ERR_001' });
  const text = logger.exportText();
  assert.match(text, /first message/);
  assert.match(text, /second message/);
  assert.match(text, /ERR_001/);
  assert.match(text, /\[text-export\]/);
});

test('TOML export produces valid structured output', () => {
  const logger = DebugLogger.createLogger({ namespace: 'toml-export', consoleOutput: false, persist: false });
  logger.info('toml message', { key: 'value' });
  const toml = logger.exportTOML();
  assert.match(toml, /\[\[toml-export\.entries\]\]/);
  assert.match(toml, /level = "info"/);
  assert.match(toml, /message = "toml message"/);
  assert.match(toml, /trace_id = "/);
});

test('XML export produces well-formed markup', () => {
  const logger = DebugLogger.createLogger({ namespace: 'xml-export', consoleOutput: false, persist: false });
  logger.warn('xml message', { detail: 'test' });
  const xml = logger.exportXML();
  assert.match(xml, /<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<debug-log namespace="xml-export">/);
  assert.match(xml, /<level>warn<\/level>/);
  assert.match(xml, /<message>xml message<\/message>/);
  assert.match(xml, /<trace-id>/);
  assert.match(xml, /<\/debug-log>/);
});

test('predefined categories apply consistent color schemes and labels', () => {
  const logger = DebugLogger.createLogger({ namespace: 'cats', consoleOutput: false, persist: false });
  logger.category('network').info('Connection established');
  logger.category('database').warn('Slow query', { durationMs: 2500 });
  logger.category('auth').error('Token expired');
  logger.category('performance').info('Render completed', { durationMs: 42 });
  const logs = logger.getLogs();
  assert.equal(logs[0].data.category, 'network');
  assert.equal(logs[1].data.category, 'database');
  assert.equal(logs[2].data.category, 'auth');
  assert.equal(logs[3].data.category, 'performance');

  const html = logger.exportHTML();
  assert.match(html, /category-badge--network/);
  assert.match(html, /category-badge--database/);
  assert.match(html, /category-badge--auth/);
  assert.match(html, /category-badge--performance/);
  assert.match(html, /\.entry--cat-network-default,.entry--cat-network-connection,.entry--cat-network-timeout/);
  assert.match(html, /entry--cat-database\{border-left-color:#fbbf24/);
  assert.match(html, /entry--cat-auth\{border-left-color:#c084fc/);
  assert.match(html, /entry--cat-performance\{border-left-color:#4ade80/);
  assert.match(html, /category-badge--database\{background:linear-gradient\(110deg,#d97706,#fbbf24\)/);
  assert.match(html, /category-badge--auth\{background:linear-gradient\(110deg,#7c3aed,#c084fc\)/);
  assert.equal(DebugLogger.categories.network.color, '#65BDFF');
});

test('unknown category name falls back to unscoped logger', () => {
  const logger = DebugLogger.createLogger({ namespace: 'unknown-cat', consoleOutput: false, persist: false });
  const fallback = logger.category('nonexistent');
  assert.equal(fallback, logger);
});

test('CATEGORIES constant is exposed with all predefined groups', () => {
  assert.ok(DebugLogger.categories);
  assert.ok(DebugLogger.categories.network);
  assert.ok(DebugLogger.categories.security);
  assert.ok(DebugLogger.categories.storage);
  assert.ok(DebugLogger.categories.validation);
  assert.ok(DebugLogger.categories.runtime);
  assert.ok(DebugLogger.categories.performance);
  assert.ok(DebugLogger.categories.database);
  assert.ok(DebugLogger.categories.auth);
  assert.ok(DebugLogger.categories.api);
  assert.ok(DebugLogger.categories.ui);
  assert.ok(DebugLogger.categories.config);
  assert.ok(DebugLogger.categories.lifecycle);
  assert.equal(DebugLogger.categories.network.label, 'Network');
  assert.equal(DebugLogger.categories.database.label, 'Database');
  assert.equal(DebugLogger.categories.auth.label, 'Auth');
});

test('detect accumulates grouped bounded evidence and detectFlush emits one aggregate', () => {
  const written = [];
  const logger = DebugLogger.createLogger({
    namespace: 'detect-app', consoleOutput: false, persist: false,
    sink: entry => written.push(entry)
  });

  // 30 hits across three sources — samples bound at 5.
  for (let i = 0; i < 30; i++) {
    const source = i % 3 === 0 ? 'anchor' : i % 3 === 1 ? 'upgrade' : 'img';
    logger.detect('size-unknown-detected', { src: 'https://cdn.example/img' + i + '.jpg?token=x', source: source }, {
      groupBy: item => item.source,
      maxSamples: 5,
      sample: item => ({ src: item.src, source: item.source })
    });
  }

  // Nothing emitted yet — detections accrue silently.
  assert.equal(written.length, 0);
  const summary = logger.detectSummary('size-unknown-detected');
  assert.equal(summary.count, 30);
  assert.deepEqual(summary.groups, { anchor: 10, upgrade: 10, img: 10 });
  assert.equal(summary.sampleCount, 5);
  assert.ok(summary.firstSeen && summary.lastSeen);

  const emitted = logger.detectFlush('size-unknown-detected');
  assert.equal(written.length, 1);
  assert.equal(emitted.level, 'warn');
  assert.equal(emitted.message, 'size-unknown-detected');
  assert.equal(emitted.data.detection, 'size-unknown-detected');
  assert.equal(emitted.data.count, 30);
  assert.deepEqual(emitted.data.groups, { anchor: 10, upgrade: 10, img: 10 });
  assert.equal(emitted.data.samples.length, 5);
  // Samples pass through the same redaction pipeline.
  assert.doesNotMatch(JSON.stringify(emitted.data.samples), /token=x/);

  // Flush resets — a second flush is a no-op and the name is reusable.
  assert.equal(logger.detectFlush('size-unknown-detected'), null);
  assert.equal(logger.detectSummary('size-unknown-detected'), null);
});

test('detect honors per-case level and data, detectClear drops pending state', () => {
  const logger = DebugLogger.createLogger({ namespace: 'detect-opts', consoleOutput: false, persist: false });
  logger.detect('probe-skipped', { src: 'a.jpg' }, { level: 'info', data: { scanId: 's1' } });
  const emitted = logger.detectFlush('probe-skipped', { data: { note: 'flushed at scan end' } });
  assert.equal(emitted.level, 'info');
  assert.deepEqual(emitted.data.data, { scanId: 's1', note: 'flushed at scan end' });

  logger.detect('discarded', { x: 1 });
  logger.detectClear('discarded');
  assert.equal(logger.detectFlush('discarded'), null);
  logger.detect('kept', { x: 1 });
  logger.detectClear();
  assert.equal(logger.detectFlush('kept'), null);
  assert.equal(logger.getLogs().length, 1);
});

test('logOnce emits only the first hit per key', () => {
  const logger = DebugLogger.createLogger({ namespace: 'once-app', consoleOutput: false, persist: false });
  assert.ok(logger.logOnce('dup-key', 'warn', 'first only'));
  assert.equal(logger.logOnce('dup-key', 'warn', 'first only'), null);
  assert.equal(logger.logOnce('dup-key', 'error', 'different message'), null);
  assert.ok(logger.logOnce('other-key', 'info', 'distinct'));
  assert.equal(logger.getLogs().length, 2);
});

test('countBy aggregates stored entries by field or function', () => {
  const logger = DebugLogger.createLogger({ namespace: 'count-app', consoleOutput: false, persist: false });
  logger.info('a', { source: 'anchor' });
  logger.warn('b', { source: 'img' });
  logger.warn('c', { source: 'img' });
  logger.error('d');

  assert.deepEqual(logger.countBy('level'), { info: 1, warn: 2, error: 1 });
  assert.deepEqual(logger.countBy('data.source'), { anchor: 1, img: 2 });
  assert.deepEqual(logger.countBy(entry => entry.level === 'error' ? 'errs' : 'others'), { others: 3, errs: 1 });
  assert.deepEqual(logger.countBy('level', entry => entry.message !== 'a'), { warn: 2, error: 1 });
});

test('query filters entries by level, message match, and since', () => {
  const logger = DebugLogger.createLogger({ namespace: 'query-app', consoleOutput: false, persist: false });
  logger.info('alpha event');
  logger.warn('beta event');
  logger.error('alpha failure');

  assert.equal(logger.query({ level: 'warn' }).length, 1);
  assert.equal(logger.query({ levels: ['warn', 'error'] }).length, 2);
  assert.equal(logger.query({ match: 'alpha' }).length, 2);
  assert.equal(logger.query({ match: /fail/ }).length, 1);
  assert.equal(logger.query({ since: '9999-01-01' }).length, 0);
  assert.equal(logger.query(entry => entry.level === 'error').length, 1);
  assert.equal(logger.query().length, 3);
});

test('file output supports txt, toml, and xml extensions', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'debug-logger-formats-'));
  try {
    const txtLogger = DebugLogger.createLogger({ namespace: 'txt-file', filePath: path.join(directory, 'log.txt'), consoleOutput: false, persist: false });
    txtLogger.info('text file entry');
    assert.match(fs.readFileSync(path.join(directory, 'log.txt'), 'utf8'), /text file entry/);

    const tomlLogger = DebugLogger.createLogger({ namespace: 'toml-file', filePath: path.join(directory, 'log.toml'), consoleOutput: false, persist: false });
    tomlLogger.info('toml file entry');
    assert.match(fs.readFileSync(path.join(directory, 'log.toml'), 'utf8'), /\[\[toml-file\.entries\]\]/);

    const xmlLogger = DebugLogger.createLogger({ namespace: 'xml-file', filePath: path.join(directory, 'log.xml'), consoleOutput: false, persist: false });
    xmlLogger.info('xml file entry');
    assert.match(fs.readFileSync(path.join(directory, 'log.xml'), 'utf8'), /<debug-log namespace="xml-file">/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
