(function(root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DebugLogger = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function(root) {
  'use strict';

  var LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
  var SECRET_KEY = /(?:pass(?:word)?|secret|token|cookie|authorization|api[_-]?key|private[_-]?key|email)/i;
  var MAX_STRING_LENGTH = 4096;
  var MAX_STACK_TEXT_LENGTH = 8192;
  var CATEGORIES = {
    network: { theme: 'network', label: 'Network', color: '#65BDFF', bg: 'rgba(101,189,255,.15)', border: '#65BDFF' },
    security: { theme: 'security', label: 'Security', color: '#a78bfa', bg: 'rgba(167,139,250,.15)', border: '#a78bfa' },
    storage: { theme: 'storage', label: 'Storage', color: '#60a5fa', bg: 'rgba(96,165,250,.15)', border: '#60a5fa' },
    validation: { theme: 'validation', label: 'Validation', color: '#2dd4bf', bg: 'rgba(45,212,191,.15)', border: '#2dd4bf' },
    runtime: { theme: 'runtime', label: 'Runtime', color: '#fb7185', bg: 'rgba(251,113,133,.15)', border: '#fb7185' },
    performance: { theme: 'performance', label: 'Performance', color: '#4ade80', bg: 'rgba(74,222,128,.15)', border: '#4ade80' },
    database: { theme: 'database', label: 'Database', color: '#fbbf24', bg: 'rgba(251,191,36,.15)', border: '#fbbf24' },
    auth: { theme: 'auth', label: 'Auth', color: '#c084fc', bg: 'rgba(192,132,252,.15)', border: '#c084fc' },
    api: { theme: 'api', label: 'API', color: '#38bdf8', bg: 'rgba(56,189,248,.15)', border: '#38bdf8' },
    ui: { theme: 'ui', label: 'UI', color: '#f472b6', bg: 'rgba(244,114,182,.15)', border: '#f472b6' },
    config: { theme: 'config', label: 'Config', color: '#94a3b8', bg: 'rgba(148,163,184,.15)', border: '#94a3b8' },
    lifecycle: { theme: 'lifecycle', label: 'Lifecycle', color: '#34d399', bg: 'rgba(52,211,153,.15)', border: '#34d399' }
  };

  function safeStorage(candidate) {
    if (candidate && typeof candidate.getItem === 'function' &&
        typeof candidate.setItem === 'function' && typeof candidate.removeItem === 'function') return candidate;
    if (typeof module === 'object' && module.exports) return null;
    try {
      var storage = root && root.localStorage;
      if (storage && typeof storage.getItem === 'function' &&
          typeof storage.setItem === 'function' && typeof storage.removeItem === 'function') return storage;
    } catch (e) {}
    return null;
  }

  function cleanText(value) {
    var text = String(value == null ? '' : value)
      .replace(/bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
      .replace(/\b(?:token|secret|password|cookie|authorization)\s*[:=]\s*[^\s,;]+/gi, '[redacted]')
      .replace(/data:[^\s"'<>]*/gi, 'data:[redacted]')
      .replace(/blob:[^\s"'<>]*/gi, 'blob:[redacted]')
      .replace(/file:\/\/[^\s"'<>]*/gi, 'file://[redacted]')
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, function(value) {
        try {
          var url = new URL(value);
          return url.origin + url.pathname + (url.search ? '?[redacted]' : '') + (url.hash ? '#[redacted]' : '');
        } catch (e) {
          return '[url]';
        }
      })
      .replace(/(^|[\s("'=])(?:[A-Za-z]:[\\/]|\/(?:home|Users|mnt|tmp|workspace|var\/www)\/)[^\s"'<>]*/gi, '$1[path]')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length > MAX_STRING_LENGTH ? text.slice(0, MAX_STRING_LENGTH) + '…' : text;
  }

  function readProperty(value, key) {
    try { return value == null ? undefined : value[key]; } catch (e) { return undefined; }
  }

  function isErrorLike(value) {
    if (!value || (typeof value !== 'object' && typeof value !== 'function')) return false;
    var message = readProperty(value, 'message');
    var name = readProperty(value, 'name');
    var stack = readProperty(value, 'stack');
    var tag = '';
    try { tag = Object.prototype.toString.call(value); } catch (e) {}
    if (tag === '[object Error]' || tag === '[object DOMException]') return true;
    if (Array.isArray(readProperty(value, 'frames'))) return false;
    return typeof message === 'string' && (typeof name === 'string' || typeof stack === 'string');
  }

  function cleanFrameText(value, maxLength) {
    return cleanText(value).slice(0, maxLength);
  }

  function cleanStackText(value) {
    return String(value || '').split(/\r?\n/).slice(0, 32)
      .map(function(line) { return cleanText(line).slice(0, 512); })
      .join('\n')
      .slice(0, MAX_STACK_TEXT_LENGTH);
  }

  function parseStackFrames(stack, maxFrames) {
    var limit = Math.max(1, Math.min(32, parseInt(maxFrames, 10) || 24));
    var lines = String(stack || '').split(/\r?\n/);
    var frames = [];
    for (var i = 0; i < lines.length && frames.length < limit; i++) {
      var raw = lines[i].trim();
      if (!raw) continue;
      var functionName = '';
      var file = '';
      var line = 0;
      var column = 0;
      var match = raw.match(/^at\s+(.*?)\s+\((.+):(\d+):(\d+)\)$/);
      if (match) {
        functionName = match[1];
        file = match[2];
        line = Number(match[3]);
        column = Number(match[4]);
      } else {
        match = raw.match(/^at\s+(.+):(\d+):(\d+)$/);
        if (match) {
          file = match[1];
          line = Number(match[2]);
          column = Number(match[3]);
        } else {
          match = raw.match(/^(.*?)@(.+):(\d+):(\d+)$/);
          if (!match) continue;
          functionName = match[1];
          file = match[2];
          line = Number(match[3]);
          column = Number(match[4]);
        }
      }
      frames.push({
        function: cleanFrameText(functionName || '(anonymous)', 256),
        file: cleanFrameText(file, 512),
        line: Number.isFinite(line) ? line : 0,
        column: Number.isFinite(column) ? column : 0,
        raw: cleanFrameText(raw, 1024)
      });
    }
    return frames;
  }

  function errorDetails(value, fallbackMessage, maxFrames) {
    var errorLike = isErrorLike(value);
    var name = readProperty(value, 'name');
    var message = readProperty(value, 'message');
    var stack = readProperty(value, 'stack');
    if (!message && typeof value === 'string') message = value;
    if (!message && errorLike) message = fallbackMessage || name || 'Error';
    if (!message && value && typeof value === 'object') {
      try { message = JSON.stringify(safeValue(value, '', new Set(), 0)); } catch (e) {}
    }
    var details = {
      name: cleanText(name || (typeof value === 'string' ? 'NonErrorRejection' : (value && typeof value === 'object' && !errorLike ? 'ObjectRejection' : 'Error'))),
      message: cleanText(message || fallbackMessage || 'Unknown error'),
      stack: cleanStackText(stack),
      frames: parseStackFrames(stack, maxFrames)
    };
    var code = errorLike ? readProperty(value, 'code') : undefined;
    if (typeof code === 'string' || typeof code === 'number') details.code = cleanText(code);
    var cause = errorLike ? readProperty(value, 'cause') : undefined;
    if (cause !== undefined && cause !== value) {
      if (isErrorLike(cause)) {
        details.cause = {
          name: cleanText(readProperty(cause, 'name') || 'Error'),
          message: cleanText(readProperty(cause, 'message') || ''),
          stack: cleanStackText(readProperty(cause, 'stack') || '').slice(0, 2048)
        };
      } else if (typeof cause === 'string') {
        details.cause = cleanText(cause);
      } else {
        details.cause = { type: cleanText(typeof cause), summary: '[non-error cause]' };
      }
    }
    return details;
  }

  function resourceTargetDetails(target) {
    if (!target || typeof target !== 'object') return null;
    var tagName = readProperty(target, 'tagName') || readProperty(target, 'nodeName') || '';
    var url = readProperty(target, 'currentSrc') || readProperty(target, 'src') || readProperty(target, 'href') || '';
    if (!tagName && !url) return null;
    return {
      tagName: cleanText(tagName).toUpperCase().slice(0, 32),
      url: cleanText(url)
    };
  }

  function summarizeConsoleArgument(value) {
    if (typeof value === 'string') return cleanText(value).slice(0, 1024);
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') return value;
    if (isErrorLike(value)) return errorDetails(value, '', 12);
    var summary = { type: '' };
    try {
      summary.type = Object.prototype.toString.call(value).slice(8, -1).slice(0, 80) || typeof value;
      if (Array.isArray(value)) {
        summary.length = value.length;
      } else {
        summary.keys = Object.keys(value).filter(function(key) { return !SECRET_KEY.test(key); })
          .slice(0, 12).map(function(key) { return cleanText(key).slice(0, 80); });
      }
    } catch (e) {
      summary.type = typeof value;
    }
    return summary;
  }

  function safeValue(value, key, seen, depth) {
    if (key && SECRET_KEY.test(key)) return '[redacted]';
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') return value;
    if (typeof value === 'string') return key === 'stack' ? cleanStackText(value) : cleanText(value);
    if (typeof value === 'bigint') return String(value);
    if (typeof value === 'function' || typeof value === 'symbol') return cleanText(String(value));
    if (isErrorLike(value)) return errorDetails(value, '', 24);
    if (value instanceof Date) {
      try { return value.toISOString(); } catch (e) { return '[invalid date]'; }
    }
    if (depth >= 6) return '[max-depth]';
    seen = seen || new Set();
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    var result;
    if (Array.isArray(value)) {
      result = value.slice(0, 50).map(function(item) { return safeValue(item, '', seen, depth + 1); });
      if (value.length > 50) result.push('[truncated]');
    } else {
      result = {};
      Object.keys(value).slice(0, 50).forEach(function(property) {
        try { result[property] = safeValue(value[property], property, seen, depth + 1); }
        catch (e) { result[property] = '[unavailable]'; }
      });
    }
    seen.delete(value);
    return result;
  }

  function normalizeLevel(level) {
    var normalized = String(level || 'debug').toLowerCase();
    return Object.prototype.hasOwnProperty.call(LEVELS, normalized) ? normalized : 'debug';
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function csvField(value) {
    var text = value == null ? '' : (typeof value === 'object' ? JSON.stringify(value) : String(value));
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function renderCsv(records) {
    var rows = [['timestamp', 'level', 'namespace', 'message', 'category', 'subcategory', 'data']];
    records.forEach(function(entry) {
      var data = entry.data && typeof entry.data === 'object' ? entry.data : {};
      var errorData = data.error && typeof data.error === 'object' ? data.error : {};
      rows.push([
        entry.timestamp,
        entry.level,
        entry.namespace,
        entry.message,
        data.category || data.errorCategory || errorData.category || '',
        data.subcategory || data.subCategory || data.errorType || errorData.subcategory || errorData.type || '',
        data
      ]);
    });
    return '\uFEFF' + rows.map(function(row) { return row.map(csvField).join(','); }).join('\r\n');
  }

  function renderHtml(namespace, records, maxChars) {
    var selected = records.slice();
    function build(entries) {
      var counts = { debug: 0, info: 0, warn: 0, error: 0 };
      entries.forEach(function(entry) { if (counts[entry.level] !== undefined) counts[entry.level]++; });
      function categoryPresentation(entry) {
        var data = entry.data && typeof entry.data === 'object' ? entry.data : {};
        var errorData = data.error && typeof data.error === 'object' ? data.error : {};
        var normalize = function(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); };
        var category = normalize(data.category || data.errorCategory || errorData.category);
        if (!category) return null;
        var subcategory = normalize(data.subcategory || data.subCategory || data.errorType || errorData.subcategory || errorData.type);
        if (category === 'network' || category === 'networking') {
          var networkThemes = { connection: 'connection', connect: 'connection', timeout: 'timeout', dns: 'dns', tls: 'tls', ssl: 'tls', http: 'http', response: 'http' };
          var networkLabels = { connection: 'Connection', timeout: 'Timeout', dns: 'DNS', tls: 'TLS', http: 'HTTP' };
          var variant = networkThemes[subcategory] || 'default';
          return { theme: 'network-' + variant, label: 'Network' + (networkLabels[variant] ? ' · ' + networkLabels[variant] : '') };
        }
        if (CATEGORIES[category]) {
          return { theme: category, label: CATEGORIES[category].label };
        }
        var themes = { filesystem: 'storage', file: 'storage', parsing: 'validation', parse: 'validation', perf: 'performance' };
        var theme = themes[category] || 'other';
        var labels = { security: 'Security', storage: 'Storage', validation: 'Validation', runtime: 'Runtime', performance: 'Performance', other: 'Other' };
        return { theme: theme, label: labels[theme] };
      }
      var categories = Object.create(null);
      var dailyCounts = Object.create(null);
      entries.forEach(function(entry) {
        var data = entry.data && typeof entry.data === 'object' ? entry.data : {};
        var errorData = data.error && typeof data.error === 'object' ? data.error : {};
        var categoryName = String(data.category || data.errorCategory || errorData.category || '')
          .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        var day = String(entry.timestamp || '').slice(0, 10);
        if (categoryName) categories[categoryName] = true;
        if (/^\d{4}-\d{2}-\d{2}$/.test(day)) dailyCounts[day] = (dailyCounts[day] || 0) + 1;
      });
      var categoryOptions = Object.keys(categories).sort().map(function(categoryName) {
        var label = CATEGORIES[categoryName] ? CATEGORIES[categoryName].label : categoryName;
        return '<option value="' + escapeHtml(categoryName) + '">' + escapeHtml(label) + '</option>';
      }).join('');
      var calendarJson = JSON.stringify(dailyCounts).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
      var groupLookup = Object.create(null);
      var occurrenceGroups = [];
      var occurrenceIndexes = [];
      var occurrencePositions = [];
      entries.forEach(function(entry, index) {
        var data = entry.data && typeof entry.data === 'object' ? entry.data : {};
        var errorData = data.error && typeof data.error === 'object' ? data.error : {};
        var normalize = function(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); };
        var signature = JSON.stringify([
          entry.namespace,
          entry.level,
          entry.message,
          normalize(data.category || data.errorCategory || errorData.category),
          normalize(data.subcategory || data.subCategory || data.errorType || errorData.subcategory || errorData.type),
          normalize(data.code || errorData.code),
          normalize(errorData.name),
          normalize(errorData.message)
        ]);
        var groupIndex = groupLookup[signature];
        if (groupIndex === undefined) {
          groupIndex = occurrenceGroups.length;
          groupLookup[signature] = groupIndex;
          occurrenceGroups.push({ namespace: entry.namespace, level: entry.level, message: entry.message, times: [] });
        }
        occurrenceIndexes[index] = groupIndex;
        occurrencePositions[index] = occurrenceGroups[groupIndex].times.length;
        occurrenceGroups[groupIndex].times.push(entry.timestamp);
      });
      var availableYears = Object.create(null);
      entries.forEach(function(entry) {
        var year = String(entry.timestamp || '').slice(0, 4);
        if (/^\d{4}$/.test(year)) availableYears[year] = true;
      });
      var yearOptions = Object.keys(availableYears).sort().reverse().map(function(year) {
        return '<option value="' + escapeHtml(year) + '">' + escapeHtml(year) + '</option>';
      }).join('');
      var categoryOptions = Object.keys(categories).sort().map(function(categoryName) {
        var label = CATEGORIES[categoryName] ? CATEGORIES[categoryName].label : categoryName;
        return '<option value="' + escapeHtml(categoryName) + '">' + escapeHtml(label) + '</option>';
      }).join('');
      var cards = entries.map(function(entry, entryIndex) {
        var data = entry.data && typeof entry.data === 'object' ? entry.data : {};
        var errorData = data.error && typeof data.error === 'object' ? data.error : {};
        var category = categoryPresentation(entry);
        var categoryClass = category ? ' entry--cat-' + category.theme : '';
        var categoryBadge = category ? '<span class="category-badge category-badge--' + category.theme + '">' + escapeHtml(category.label) + '</span>' : '';
        var categoryKey = String(data.category || data.errorCategory || errorData.category || '')
          .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        var source = data.source || data.callSite && data.callSite.source || errorData.source || {};
        if (!source.file && Array.isArray(errorData.frames) && errorData.frames.length) source = errorData.frames[0];
        var description = data.description || data.detail ||
          (errorData.message && errorData.message !== entry.message ? errorData.message : '');
        var sourceHtml = source.file || source.line || source.column
          ? '<span class="entry__source"><span><u>File</u>: <u>' + escapeHtml(source.file || '(unknown)') +
            '</u></span><span><u>Line</u>: <u>' + escapeHtml(source.line || 0) +
            '</u></span><span><u>Character</u>: <u>' + escapeHtml(source.column || 0) + '</u></span></span>'
          : '';
        var descriptionHtml = description
          ? '<span class="entry__description"><em>' + escapeHtml(description) + '</em></span>'
          : '';
        var groupIndex = occurrenceIndexes[entryIndex];
        var group = occurrenceGroups[groupIndex];
        var otherCount = group.times.length - 1;
        var occurrenceHint = otherCount ? 'Show ' + otherCount + ' other ' + (otherCount === 1 ? 'occurrence' : 'occurrences') : 'No other exact matches';
        var timestamp = String(entry.timestamp || '');
        var details = entry.data === undefined ? '' :
          '<details><summary>Details</summary><pre>' + escapeHtml(JSON.stringify(entry.data, null, 2)) + '</pre></details>';
        return '<article class="entry entry--' + escapeHtml(entry.level) + categoryClass + '" data-level="' + escapeHtml(entry.level) + '" data-category="' + escapeHtml(categoryKey) + '" data-entry-index="' + entryIndex + '" data-utc-date="' + escapeHtml(timestamp.slice(0, 10)) + '" data-utc-month="' + escapeHtml(timestamp.slice(0, 7)) + '" data-utc-year="' + escapeHtml(timestamp.slice(0, 4)) + '">' +
          '<button type="button" class="entry__summary" data-occurrence-group="' + groupIndex + '" data-occurrence-position="' + occurrencePositions[entryIndex] + '" aria-expanded="false">' +
          '<span class="entry__header"><time>' + escapeHtml(timestamp) + '</time><span class="badge badge--' + escapeHtml(entry.level) + '">' + escapeHtml(entry.level.toUpperCase()) + '</span>' + categoryBadge + '<span class="scope">' + escapeHtml(entry.namespace) + '</span></span>' +
          '<span class="entry__message' + (entry.level === 'error' ? ' entry__message--error' : '') + '">' + escapeHtml(entry.message) + '</span>' +
          descriptionHtml + sourceHtml + '<span class="entry__history-hint">' + escapeHtml(occurrenceHint) + '</span></button>' + details +
          '</article>';
      }).join('\n');
      var occurrenceJson = JSON.stringify(occurrenceGroups).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
      var reportJson = JSON.stringify(entries).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
      var styles = [
        ':root{color-scheme:dark;--bg:#0b1020;--panel:#111a2e;--border:#293750;--text:#e8eefb;--muted:#98a8c4;--debug:#38bdf8;--info:#60a5fa;--warn:#fbbf24;--error:#fb7185}',
        '*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at top,#17233d 0,var(--bg) 55%);color:var(--text);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}',
        'main{max-width:1040px;margin:0 auto;padding:28px 20px 60px}header h1{margin:4px 0 2px;font-size:25px;letter-spacing:-.03em}.eyebrow{color:var(--debug);font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}.subtitle{color:var(--muted);margin:0}',
        '.overview{display:flex;flex-wrap:wrap;gap:10px;margin:22px 0}.stat{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:8px 12px;color:var(--muted)}.stat strong{color:var(--text);margin-right:5px}',
        '.toolbar{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;align-items:end;margin:22px 0 8px;padding:14px;background:var(--panel);border:1px solid var(--border);border-radius:10px}.field{display:grid;gap:5px;color:var(--muted);font-size:12px;font-weight:600}.field input,.field select,.toolbar button{min-height:38px;border:1px solid var(--border);border-radius:7px;background:#0b1222;color:var(--text);font:inherit;padding:7px 10px}.field input:focus,.field select:focus,.toolbar button:focus-visible{outline:2px solid var(--debug);outline-offset:2px}.toolbar__actions{grid-column:1/-1;display:flex;gap:7px;flex-wrap:wrap}.toolbar button{cursor:pointer;background:#17243a}.toolbar button:hover{border-color:var(--debug)}.result-count{grid-column:1/-1;margin:0;color:var(--muted);font-size:12px}',
        '.entries{display:grid;gap:10px}.entry{background:rgba(17,26,46,.88);border:1px solid var(--border);border-left:4px solid var(--debug);border-radius:9px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.16)}.entry[hidden]{display:none}.entry--info{border-left-color:var(--info)}.entry--warn{border-left-color:var(--warn)}.entry--error{border-left-color:var(--error)}.entry__header{display:flex;align-items:center;gap:9px;flex-wrap:wrap;color:var(--muted);font:12px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace}',
        '.entry--cat-network-default{border-left-color:#f97316}.entry--cat-network-connection{border-left-color:#ea580c}.entry--cat-network-timeout{border-left-color:#f97316}.entry--cat-network-dns{border-left-color:#f59e0b}.entry--cat-network-tls{border-left-color:#fb923c}.entry--cat-network-http{border-left-color:#f59e0b}.entry--cat-security{border-left-color:#a78bfa}.entry--cat-storage{border-left-color:#60a5fa}.entry--cat-validation{border-left-color:#2dd4bf}.entry--cat-runtime{border-left-color:#fb7185}.entry--cat-performance{border-left-color:#4ade80}.entry--cat-database{border-left-color:#fbbf24}.entry--cat-auth{border-left-color:#c084fc}.entry--cat-api{border-left-color:#38bdf8}.entry--cat-ui{border-left-color:#f472b6}.entry--cat-config{border-left-color:#94a3b8}.entry--cat-lifecycle{border-left-color:#34d399}.entry--cat-other{border-left-color:#94a3b8}.category-badge{display:inline-flex;align-items:center;border-radius:99px;padding:2px 8px;font:700 10px/1.5 system-ui,sans-serif}.category-badge--network-default{background:linear-gradient(110deg,#f97316,#fbbf24);color:#241207}.category-badge--network-connection{background:linear-gradient(110deg,#ea580c,#fb923c);color:#241207}.category-badge--network-timeout{background:linear-gradient(110deg,#f97316,#facc15);color:#241207}.category-badge--network-dns{background:linear-gradient(110deg,#f59e0b,#fef08a);color:#241207}.category-badge--network-tls{background:linear-gradient(110deg,#fb923c,#fbbf24);color:#241207}.category-badge--network-http{background:linear-gradient(110deg,#f59e0b,#fcd34d);color:#241207}.category-badge--security{background:linear-gradient(110deg,#7c3aed,#c084fc);color:#fff}.category-badge--storage{background:linear-gradient(110deg,#2563eb,#7dd3fc);color:#07172e}.category-badge--validation{background:linear-gradient(110deg,#0f766e,#2dd4bf);color:#06201f}.category-badge--runtime{background:linear-gradient(110deg,#be123c,#fb7185);color:#fff}.category-badge--performance{background:linear-gradient(110deg,#15803d,#86efac);color:#06200f}.category-badge--database{background:linear-gradient(110deg,#d97706,#fbbf24);color:#1c0f00}.category-badge--auth{background:linear-gradient(110deg,#7c3aed,#c084fc);color:#fff}.category-badge--api{background:linear-gradient(110deg,#0284c7,#38bdf8);color:#04121c}.category-badge--ui{background:linear-gradient(110deg,#db2777,#f472b6);color:#fff}.category-badge--config{background:linear-gradient(110deg,#475569,#94a3b8);color:#fff}.category-badge--lifecycle{background:linear-gradient(110deg,#059669,#34d399);color:#02120a}.category-badge--other{background:linear-gradient(110deg,#475569,#94a3b8);color:#fff}' +
        '.entry--cat-network-default{background:linear-gradient(115deg,rgba(249,115,22,.18),rgba(251,191,36,.08) 58%,rgba(17,26,46,.96))}.entry--cat-network-connection{background:linear-gradient(115deg,rgba(234,88,12,.2),rgba(251,146,60,.08) 58%,rgba(17,26,46,.96))}.entry--cat-network-timeout{background:linear-gradient(115deg,rgba(249,115,22,.2),rgba(250,204,21,.09) 58%,rgba(17,26,46,.96))}.entry--cat-network-dns{background:linear-gradient(115deg,rgba(245,158,11,.18),rgba(254,240,138,.08) 58%,rgba(17,26,46,.96))}.entry--cat-network-tls{background:linear-gradient(115deg,rgba(251,146,60,.18),rgba(251,191,36,.08) 58%,rgba(17,26,46,.96))}.entry--cat-network-http{background:linear-gradient(115deg,rgba(245,158,11,.18),rgba(252,211,77,.08) 58%,rgba(17,26,46,.96))}.entry--cat-security{background:linear-gradient(115deg,rgba(124,58,237,.18),rgba(192,132,252,.08) 58%,rgba(17,26,46,.96))}.entry--cat-storage{background:linear-gradient(115deg,rgba(37,99,235,.18),rgba(125,211,252,.08) 58%,rgba(17,26,46,.96))}.entry--cat-validation{background:linear-gradient(115deg,rgba(15,118,110,.18),rgba(45,212,191,.08) 58%,rgba(17,26,46,.96))}.entry--cat-runtime{background:linear-gradient(115deg,rgba(190,18,60,.18),rgba(251,113,133,.08) 58%,rgba(17,26,46,.96))}.entry--cat-performance{background:linear-gradient(115deg,rgba(21,128,61,.18),rgba(134,239,172,.08) 58%,rgba(17,26,46,.96))}.entry--cat-other{background:linear-gradient(115deg,rgba(71,85,105,.18),rgba(148,163,184,.08) 58%,rgba(17,26,46,.96))}',
        'body{background:radial-gradient(circle at 8% 4%,rgba(124,58,237,.14),transparent 34%),radial-gradient(circle at 92% 18%,rgba(6,182,212,.1),transparent 32%),#0b1020}.page-header{position:relative;overflow:hidden;margin:4px 0 18px;padding:20px 22px;background:linear-gradient(135deg,rgba(255,255,255,.085),rgba(255,255,255,.025)),rgba(17,26,46,.62);border:1px solid rgba(255,255,255,.14);border-radius:16px;box-shadow:0 18px 48px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.09)}.page-header:after{content:"";position:absolute;inset:0 0 auto;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.34),transparent)}.stat{background:linear-gradient(145deg,rgba(255,255,255,.075),rgba(255,255,255,.025)),rgba(17,26,46,.48);border-color:rgba(255,255,255,.12);border-radius:12px;box-shadow:0 10px 26px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.06)}.toolbar{position:sticky;top:10px;z-index:20;background:linear-gradient(135deg,rgba(255,255,255,.09),rgba(255,255,255,.025) 50%),rgba(10,16,30,.76);border-color:rgba(255,255,255,.17);border-radius:16px;box-shadow:0 18px 42px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.08);backdrop-filter:blur(24px) saturate(165%);-webkit-backdrop-filter:blur(24px) saturate(165%)}.toolbar button{background:rgba(255,255,255,.065);border-color:rgba(255,255,255,.16)}.entry{position:relative;overflow:hidden;background:linear-gradient(135deg,rgba(255,255,255,.075),rgba(255,255,255,.02) 48%,rgba(8,13,24,.4)),rgba(17,26,46,.52);border-color:rgba(255,255,255,.13);border-radius:14px;box-shadow:0 15px 36px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.075);backdrop-filter:blur(17px) saturate(145%);-webkit-backdrop-filter:blur(17px) saturate(145%)}.entry::before{content:"";position:absolute;top:0;bottom:0;left:0;width:4px;background:linear-gradient(180deg,var(--debug),#4f46e5)}.entry--info::before{background:linear-gradient(180deg,#60a5fa,#22d3ee)}.entry--warn::before{background:linear-gradient(180deg,#fbbf24,#f97316)}.entry--error::before{background:linear-gradient(180deg,#fb7185,#be123c)}.entry__header,.entry__message,details{position:relative;z-index:1}@supports not (backdrop-filter:blur(1px)){.page-header,.toolbar,.stat,.entry{background-color:rgba(17,26,46,.96)}}' +
        '.entry--cat-network-default{background:linear-gradient(115deg,rgba(249,115,22,.2),rgba(251,191,36,.075) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-network-connection{background:linear-gradient(115deg,rgba(234,88,12,.22),rgba(251,146,60,.075) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-network-timeout{background:linear-gradient(115deg,rgba(249,115,22,.2),rgba(250,204,21,.09) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-network-dns{background:linear-gradient(115deg,rgba(245,158,11,.19),rgba(254,240,138,.09) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-network-tls{background:linear-gradient(115deg,rgba(251,146,60,.19),rgba(251,191,36,.075) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-network-http{background:linear-gradient(115deg,rgba(245,158,11,.19),rgba(252,211,77,.08) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}' +
        '.entry--cat-network-default::before,.entry--cat-network-timeout::before{background:linear-gradient(180deg,#f97316,#facc15)}.entry--cat-network-connection::before{background:linear-gradient(180deg,#ea580c,#fb923c)}.entry--cat-network-dns::before{background:linear-gradient(180deg,#f59e0b,#fef08a)}.entry--cat-network-tls::before{background:linear-gradient(180deg,#fb923c,#fbbf24)}.entry--cat-network-http::before{background:linear-gradient(180deg,#f59e0b,#fcd34d)}.entry--cat-security::before{background:linear-gradient(180deg,#7c3aed,#c084fc)}.entry--cat-storage::before{background:linear-gradient(180deg,#2563eb,#7dd3fc)}.entry--cat-validation::before{background:linear-gradient(180deg,#0f766e,#2dd4bf)}.entry--cat-runtime::before{background:linear-gradient(180deg,#be123c,#fb7185)}.entry--cat-performance::before{background:linear-gradient(180deg,#15803d,#86efac)}.entry--cat-database::before{background:linear-gradient(180deg,#d97706,#fbbf24)}.entry--cat-auth::before{background:linear-gradient(180deg,#7c3aed,#c084fc)}.entry--cat-api::before{background:linear-gradient(180deg,#0284c7,#38bdf8)}.entry--cat-ui::before{background:linear-gradient(180deg,#db2777,#f472b6)}.entry--cat-config::before{background:linear-gradient(180deg,#475569,#94a3b8)}.entry--cat-lifecycle::before{background:linear-gradient(180deg,#059669,#34d399)}.entry--cat-other::before{background:linear-gradient(180deg,#475569,#94a3b8)}' +
        '.entry--cat-security{background:linear-gradient(115deg,rgba(124,58,237,.18),rgba(192,132,252,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-storage{background:linear-gradient(115deg,rgba(37,99,235,.18),rgba(125,211,252,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-validation{background:linear-gradient(115deg,rgba(15,118,110,.18),rgba(45,212,191,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-runtime{background:linear-gradient(115deg,rgba(190,18,60,.18),rgba(251,113,133,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-performance{background:linear-gradient(115deg,rgba(21,128,61,.18),rgba(134,239,172,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-database{background:linear-gradient(115deg,rgba(217,119,6,.18),rgba(251,191,36,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-auth{background:linear-gradient(115deg,rgba(124,58,237,.18),rgba(192,132,252,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-api{background:linear-gradient(115deg,rgba(2,132,199,.18),rgba(56,189,248,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-ui{background:linear-gradient(115deg,rgba(219,39,119,.18),rgba(244,114,182,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-config{background:linear-gradient(115deg,rgba(71,85,105,.18),rgba(148,163,184,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-lifecycle{background:linear-gradient(115deg,rgba(5,150,105,.18),rgba(52,211,153,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}.entry--cat-other{background:linear-gradient(115deg,rgba(71,85,105,.18),rgba(148,163,184,.07) 58%,rgba(17,26,46,.52)),linear-gradient(135deg,rgba(255,255,255,.07),rgba(8,13,24,.36))}' +
        '.entry__summary{display:block;width:100%;margin:0;padding:0;border:0;border-radius:8px;background:transparent;color:inherit;text-align:left;font:inherit;cursor:pointer}.entry__summary:focus-visible{outline:2px solid var(--debug);outline-offset:5px}.entry__summary:hover .entry__message{color:#fff}.entry__history-hint{display:block;margin-top:7px;color:var(--muted);font-size:11px}.entry__summary,.entry details{position:relative;z-index:1}.occurrence-panel{position:sticky;top:96px;z-index:18;margin:10px 0;padding:16px 18px;background:linear-gradient(135deg,rgba(255,255,255,.1),rgba(255,255,255,.025) 55%),rgba(13,20,36,.82);border:1px solid rgba(255,255,255,.18);border-radius:16px;box-shadow:0 20px 48px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.1);backdrop-filter:blur(24px) saturate(165%);-webkit-backdrop-filter:blur(24px) saturate(165%)}.occurrence-panel__header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.occurrence-panel h2{margin:4px 0;font-size:17px;overflow-wrap:anywhere}.occurrence-panel__close{border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:7px 11px;background:rgba(255,255,255,.07);color:var(--text);cursor:pointer}.occurrence-panel ol{display:grid;gap:7px;margin:14px 0 0;padding-left:22px;max-height:220px;overflow:auto}.occurrence-panel li{padding:7px 10px;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:rgba(255,255,255,.035);color:var(--text);font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}' +
        '.badge{border-radius:99px;padding:2px 8px;background:rgba(56,189,248,.13);color:var(--debug);font:700 10px/1.5 system-ui,sans-serif}.badge--info{background:rgba(96,165,250,.13);color:var(--info)}.badge--warn{background:rgba(251,191,36,.14);color:var(--warn)}.badge--error{background:rgba(251,113,133,.14);color:var(--error)}.scope{color:#c3d2ea}.entry__message{margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere;font-weight:600}details{margin-top:8px;color:var(--muted)}summary{cursor:pointer;width:max-content}',
        'pre{margin:8px 0 0;padding:10px;border-radius:7px;background:#080d18;color:#c8d7ee;white-space:pre-wrap;overflow-wrap:anywhere;overflow-x:auto;font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}.empty{margin-top:18px;padding:22px;border:1px dashed var(--border);border-radius:10px;color:var(--muted);text-align:center}[hidden]{display:none!important}@media(max-width:760px){main{padding:18px 12px 40px}.toolbar{grid-template-columns:1fr}.result-count{grid-column:auto}header h1{font-size:21px}}',
        '.entry--error .entry__message,.entry__message--error{font-weight:800}.entry__description{display:block;margin-top:6px;color:#c1cde1;font-size:13px;font-style:italic}.entry__source{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;color:#9fb0ca;font:11px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}.entry__source u{text-decoration:underline;text-decoration-color:#65BDFF;text-underline-offset:3px;color:#edf5ff}.calendar{margin:18px 0;padding:16px;background:linear-gradient(145deg,rgba(255,255,255,.075),rgba(255,255,255,.02)),rgba(17,26,46,.68);border:1px solid rgba(255,255,255,.14);border-radius:16px;box-shadow:0 14px 34px rgba(0,0,0,.25)}.calendar__toolbar{display:flex;align-items:center;gap:10px;margin-bottom:12px}.calendar__toolbar h2{flex:1;margin:0;text-align:center;font-size:15px}.calendar__toolbar button{border:1px solid var(--border);border-radius:8px;padding:7px 10px;background:rgba(255,255,255,.06);color:var(--text);cursor:pointer}.calendar__weekdays,.calendar__grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;text-align:center}.calendar__weekdays{margin-bottom:5px;color:var(--muted);font-size:11px;font-weight:700}.calendar__empty{min-height:42px}.calendar__day{position:relative;min-height:42px;border:1px solid rgba(255,255,255,.09);border-radius:9px;background:rgba(255,255,255,.025);color:#64748b;font:600 12px system-ui,sans-serif}.calendar__day.has-logs{border-color:rgba(101,189,255,.35);background:linear-gradient(145deg,rgba(101,189,255,.16),rgba(74,222,128,.07));color:#f4f8ff;cursor:pointer}.calendar__day.has-logs:hover,.calendar__day.is-selected{border-color:#fbbf24;background:linear-gradient(135deg,rgba(251,191,36,.26),rgba(101,189,255,.15));color:#fff}.calendar__day-count{display:block;color:#9ecfff;font-size:9px}.calendar__summary{margin:12px 0 0;color:var(--muted);font-size:12px}.entry--cat-network-default,.entry--cat-network-connection,.entry--cat-network-timeout,.entry--cat-network-dns,.entry--cat-network-tls,.entry--cat-network-http{border-left-color:#65BDFF}.entry--cat-network-default{background:linear-gradient(115deg,rgba(101,189,255,.19),rgba(96,165,250,.08) 58%,rgba(17,26,46,.52))}.entry--cat-network-connection{background:linear-gradient(115deg,rgba(76,91,255,.19),rgba(101,189,255,.08) 58%,rgba(17,26,46,.52))}.entry--cat-network-timeout{background:linear-gradient(115deg,rgba(0,15,255,.2),rgba(76,91,255,.1) 58%,rgba(17,26,46,.52))}.entry--cat-network-dns{background:linear-gradient(115deg,rgba(59,130,246,.18),rgba(147,197,253,.08) 58%,rgba(17,26,46,.52))}.entry--cat-network-tls{background:linear-gradient(115deg,rgba(14,165,233,.18),rgba(103,232,249,.08) 58%,rgba(17,26,46,.52))}.entry--cat-network-http{background:linear-gradient(115deg,rgba(29,78,216,.2),rgba(96,165,250,.08) 58%,rgba(17,26,46,.52))}.category-badge--network-default{background:linear-gradient(110deg,#65BDFF,#bae6fd);color:#07172e}.category-badge--network-connection{background:linear-gradient(110deg,#4C5BFF,#93c5fd);color:#fff}.category-badge--network-timeout{background:linear-gradient(110deg,#000FFF,#4C5BFF);color:#fff}.category-badge--network-dns{background:linear-gradient(110deg,#3b82f6,#bfdbfe);color:#07172e}.category-badge--network-tls{background:linear-gradient(110deg,#0ea5e9,#67e8f9);color:#04121c}.category-badge--network-http{background:linear-gradient(110deg,#1d4ed8,#60a5fa);color:#fff}.entry--cat-network-default::before,.entry--cat-network-connection::before,.entry--cat-network-timeout::before,.entry--cat-network-dns::before,.entry--cat-network-tls::before,.entry--cat-network-http::before{background:linear-gradient(180deg,#65BDFF,#4C5BFF)}',
        '.page-header h1{font-family:Georgia,"Times New Roman",serif;font-weight:600;letter-spacing:-.02em}body{background:radial-gradient(circle at 8% 4%,rgba(101,189,255,.14),transparent 34%),radial-gradient(circle at 92% 18%,rgba(74,222,128,.08),transparent 32%),#0b1020}'
      ].join('');
      styles += '.range-status{grid-column:1/-1;margin:0;color:var(--muted);font-size:12px}.range-status--invalid{color:#fb7185;font-weight:700}';
      var script = [
        '(function(){',
        'var search=document.getElementById("logSearch");var level=document.getElementById("levelFilter");var categoryFilter=document.getElementById("categoryFilter");var sortOrder=document.getElementById("sortOrder");var date=document.getElementById("dateFilter");var rangeStart=document.getElementById("rangeStart");var rangeEnd=document.getElementById("rangeEnd");var rangeStatus=document.getElementById("rangeStatus");var month=document.getElementById("monthFilter");var year=document.getElementById("yearFilter");var cards=Array.prototype.slice.call(document.querySelectorAll(".entry"));var entriesContainer=document.querySelector(".entries");var count=document.getElementById("visibleCount");var empty=document.getElementById("noMatches");var groups=JSON.parse(document.getElementById("occurrenceData").textContent||"[]");var summaries=Array.prototype.slice.call(document.querySelectorAll(".entry__summary"));var occurrencePanel=document.getElementById("occurrencePanel");var occurrenceTitle=document.getElementById("occurrenceTitle");var occurrenceCount=document.getElementById("occurrenceCount");var occurrenceList=document.getElementById("occurrenceList");var closeOccurrence=document.getElementById("closeOccurrence");var logData=JSON.parse(document.getElementById("logData").textContent||"[]");var calendarCounts=JSON.parse(document.getElementById("calendarData").textContent||"{}");var calendarGrid=document.getElementById("calendarGrid");var calendarHeading=document.getElementById("calendarHeading");var calendarSummary=document.getElementById("calendarSummary");var exportJSONButton=document.getElementById("exportJson");var exportCSVButton=document.getElementById("exportCsv");var exportFormat=document.getElementById("exportFormat");var exportOtherButton=document.getElementById("exportOther");',
        'function sortCards(){if(!entriesContainer)return;cards.sort(function(a,b){var left=logData[Number(a.getAttribute("data-entry-index"))]||{};var right=logData[Number(b.getAttribute("data-entry-index"))]||{};var delta=Date.parse(left.timestamp||"")-Date.parse(right.timestamp||"");return sortOrder.value==="oldest"?delta:-delta;});cards.forEach(function(card){entriesContainer.appendChild(card);});}',
        'function filter(){var query=search.value.trim().toLowerCase();var selected=level.value;var selectedCategory=categoryFilter.value;var dateValue=date.value;var startValue=rangeStart.value;var endValue=rangeEnd.value;var invalidRange=!!(startValue&&endValue&&startValue>endValue);var monthValue=month.value;var yearValue=year.value;var visible=0;sortCards();cards.forEach(function(card){var timestamp=card.getAttribute("data-utc-date")||"";var entryMonth=card.getAttribute("data-utc-month")||timestamp.slice(0,7);var entryYear=card.getAttribute("data-utc-year")||timestamp.slice(0,4);var matchLevel=selected==="all"||card.getAttribute("data-level")===selected;var matchCategory=selectedCategory==="all"||card.getAttribute("data-category")===selectedCategory;var matchText=!query||card.textContent.toLowerCase().indexOf(query)!==-1;var matchDate=!dateValue||timestamp===dateValue;var matchRange=(!startValue||timestamp>=startValue)&&(!endValue||timestamp<=endValue);var matchMonth=!monthValue||entryMonth===monthValue;var matchYear=yearValue==="all"||entryYear===yearValue;card.hidden=invalidRange||!(matchLevel&&matchCategory&&matchText&&matchDate&&matchRange&&matchMonth&&matchYear);if(!card.hidden)visible++;});count.textContent="Showing "+visible+" of "+cards.length+" entries";empty.hidden=visible>0||cards.length===0;if(exportJSONButton)exportJSONButton.disabled=visible===0;if(exportCSVButton)exportCSVButton.disabled=visible===0;if(exportOtherButton)exportOtherButton.disabled=visible===0;if(invalidRange){rangeStatus.textContent="Start date must be on or before end date.";rangeStatus.className="range-status range-status--invalid";}else if(startValue||endValue){rangeStatus.textContent="Inclusive range: "+(startValue||"earliest")+" through "+(endValue||"latest")+"; "+visible+" log lines selected.";rangeStatus.className="range-status";}else{rangeStatus.textContent="Date ranges are inclusive (UTC).";rangeStatus.className="range-status";}if(calendarSummary)calendarSummary.textContent=date.value?(calendarCounts[date.value]||0)+" entries on "+date.value:"Choose a highlighted day to view its entries.";}',
        'search.addEventListener("input",filter);level.addEventListener("change",filter);categoryFilter.addEventListener("change",filter);sortOrder.addEventListener("change",filter);date.addEventListener("change",function(){rangeStart.value="";rangeEnd.value="";filter();renderCalendar();});rangeStart.addEventListener("change",function(){date.value="";month.value="";year.value="all";filter();});rangeEnd.addEventListener("change",function(){date.value="";month.value="";year.value="all";filter();});month.addEventListener("change",filter);year.addEventListener("change",filter);',
        'document.getElementById("clearFilters").addEventListener("click",function(){search.value="";level.value="all";categoryFilter.value="all";sortOrder.value="newest";date.value="";rangeStart.value="";rangeEnd.value="";month.value="";year.value="all";filter();renderCalendar();search.focus();});',
        'var monthNames=["January","February","March","April","May","June","July","August","September","October","November","December"];var loggedDays=Object.keys(calendarCounts).sort();var latestDay=loggedDays.length?loggedDays[loggedDays.length-1]:new Date().toISOString().slice(0,10);var calendarDate=new Date(latestDay+"T00:00:00Z");if(!Number.isFinite(calendarDate.getTime()))calendarDate=new Date();var calendarYear=calendarDate.getUTCFullYear();var calendarMonth=calendarDate.getUTCMonth();function renderCalendar(){if(!calendarGrid)return;calendarHeading.textContent=monthNames[calendarMonth]+" "+calendarYear;while(calendarGrid.firstChild)calendarGrid.removeChild(calendarGrid.firstChild);var firstDay=new Date(Date.UTC(calendarYear,calendarMonth,1)).getUTCDay();var daysInMonth=new Date(Date.UTC(calendarYear,calendarMonth+1,0)).getUTCDate();for(var blank=0;blank<firstDay;blank++){var gap=document.createElement("span");gap.className="calendar__empty";calendarGrid.appendChild(gap);}for(var dayNumber=1;dayNumber<=daysInMonth;dayNumber++){var key=calendarYear+"-"+String(calendarMonth+1).padStart(2,"0")+"-"+String(dayNumber).padStart(2,"0");var dayCount=calendarCounts[key]||0;var button=document.createElement("button");button.type="button";button.className="calendar__day"+(dayCount?" has-logs":"")+(date.value===key?" is-selected":"");button.disabled=!dayCount;button.setAttribute("role","gridcell");button.setAttribute("aria-label",key+" "+dayCount+" entries");button.textContent=String(dayNumber);if(dayCount){var badge=document.createElement("span");badge.className="calendar__day-count";badge.textContent=String(dayCount);button.appendChild(badge);(function(selectedDay){button.addEventListener("click",function(){date.value=selectedDay;rangeStart.value="";rangeEnd.value="";month.value="";year.value="all";filter();renderCalendar();});})(key);}calendarGrid.appendChild(button);}}',
        'document.getElementById("calendarPrevious").addEventListener("click",function(){calendarMonth--;if(calendarMonth<0){calendarMonth=11;calendarYear--;}renderCalendar();});document.getElementById("calendarNext").addEventListener("click",function(){calendarMonth++;if(calendarMonth>11){calendarMonth=0;calendarYear++;}renderCalendar();});document.getElementById("calendarAllDays").addEventListener("click",function(){date.value="";rangeStart.value="";rangeEnd.value="";month.value="";year.value="all";filter();renderCalendar();});',
        'var exportFormatValue="";function csvCell(value){var text=value==null?"":typeof value==="object"?JSON.stringify(value):String(value);if(exportFormatValue==="toml")return JSON.stringify(text);return "\\\""+text.replace(/\\\"/g,"\\\"\\\"")+"\\\"";}function xmlEscape(value){return String(value==null?"":value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\\\"/g,"&quot;").replace(/\\u0027/g,"&apos;");}function htmlEscape(value){return xmlEscape(value);}',
        'function exportVisible(format){exportFormatValue=format;var selected=cards.filter(function(card){return !card.hidden;}).map(function(card){return logData[Number(card.getAttribute("data-entry-index"))];}).filter(Boolean);if(!selected.length)return;var content="";var mime="text/plain;charset=utf-8";var extension=format;function entryCategory(entry){var data=entry.data&&typeof entry.data==="object"?entry.data:{};var errorData=data.error&&typeof data.error==="object"?data.error:{};return data.category||data.errorCategory||errorData.category||"";}function entryDetails(entry){var data=entry.data&&typeof entry.data==="object"?entry.data:{};var errorData=data.error&&typeof data.error==="object"?data.error:{};var source=data.source||data.callSite&&data.callSite.source||errorData.source||{};if(!source.file&&Array.isArray(errorData.frames)&&errorData.frames.length)source=errorData.frames[0];var description=data.description||data.detail||(errorData.message&&errorData.message!==entry.message?errorData.message:"");return {data:data,source:source,description:description};}if(format==="json"){content=JSON.stringify(selected,null,2);mime="application/json;charset=utf-8";}else if(format==="csv"){var csvRows=[["timestamp","level","namespace","message","category","subcategory","data"]];selected.forEach(function(entry){var data=entry.data&&typeof entry.data==="object"?entry.data:{};var errorData=data.error&&typeof data.error==="object"?data.error:{};csvRows.push([entry.timestamp,entry.level,entry.namespace,entry.message,entryCategory(entry),data.subcategory||data.subCategory||data.errorType||errorData.subcategory||errorData.type||"",data]);});content=String.fromCharCode(65279)+csvRows.map(function(row){return row.map(csvCell).join(",");}).join("\\r\\n");mime="text/csv;charset=utf-8";}else if(format==="txt"){content=selected.map(function(entry){var line=entry.timestamp+" "+entry.level.toUpperCase()+" ["+entry.namespace+"] "+entry.message;if(entry.data!==undefined)line+="\\n"+JSON.stringify(entry.data,null,2);return line;}).join("\\n\\n");mime="text/plain;charset=utf-8";}else if(format==="toml"){content=selected.map(function(entry){var data=entry.data===undefined?"":JSON.stringify(entry.data);return "[[entries]]\\ntimestamp = "+csvCell(entry.timestamp)+"\\nlevel = "+csvCell(entry.level)+"\\nnamespace = "+csvCell(entry.namespace)+"\\nmessage = "+csvCell(entry.message)+(data?"\\ndata_json = "+csvCell(data):"");}).join("\\n\\n")+"\\n";mime="text/plain;charset=utf-8";}else if(format==="xml"){content="<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>\\n<debug-log>"+selected.map(function(entry){return "<entry><timestamp>"+xmlEscape(entry.timestamp)+"</timestamp><level>"+xmlEscape(entry.level)+"</level><namespace>"+xmlEscape(entry.namespace)+"</namespace><message>"+xmlEscape(entry.message)+"</message><category>"+xmlEscape(entryCategory(entry))+"</category><data>"+xmlEscape(JSON.stringify(entry.data||{}))+"</data></entry>";}).join("")+"</debug-log>";mime="application/xml;charset=utf-8";}else{extension="html";mime="text/html;charset=utf-8";var title=document.querySelector(".page-header h1");var heading=htmlEscape(title&&title.textContent||"Bugger-Off");var cardsHtml=selected.map(function(entry){var detail=entryDetails(entry);var source=detail.source||{};var category=entryCategory(entry);return "<article class=\\"entry entry--"+htmlEscape(entry.level)+"\\"><header><time>"+htmlEscape(entry.timestamp)+"</time> <strong>"+htmlEscape(entry.level.toUpperCase())+"</strong> <span>"+htmlEscape(category)+"</span></header><h2>"+htmlEscape(entry.message)+"</h2>"+(detail.description?"<p><em>"+htmlEscape(detail.description)+"</em></p>":"")+(source.file||source.line||source.column?"<p><u>File</u>: <u>"+htmlEscape(source.file||"(unknown)")+"</u> &nbsp; <u>Line</u>: <u>"+htmlEscape(source.line||0)+"</u> &nbsp; <u>Character</u>: <u>"+htmlEscape(source.column||0)+"</u></p>":"")+(entry.data?"<details><summary>Details</summary><pre>"+htmlEscape(JSON.stringify(entry.data,null,2))+"</pre></details>":"")+"</article>";}).join("\\n");content="<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\"><meta name=\\"viewport\\" content=\\"width=device-width,initial-scale=1\\"><title>Bugger-Off | "+heading+"</title><style>body{margin:0;padding:28px;background:#0b1020;color:#e8eefb;font:14px/1.5 system-ui,sans-serif}main{max-width:1000px;margin:auto}h1{font:600 30px Georgia,serif}.entry{margin:12px 0;padding:16px;border:1px solid #293750;border-left:4px solid #65BDFF;border-radius:12px;background:linear-gradient(135deg,rgba(101,189,255,.12),rgba(17,26,46,.9))}.entry--error h2{font-weight:800}header{color:#98a8c4;font:12px ui-monospace,monospace}p em{color:#c1cde1}u{text-decoration-color:#65BDFF;text-underline-offset:3px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#080d18;padding:12px;border-radius:8px}</style></head><body><main><h1>"+heading+"</h1><p>"+selected.length+" log lines exported</p>"+cardsHtml+"</main></body></html>";}var start=rangeStart.value;var end=rangeEnd.value;var rangeName=start||end?(start||"start")+"-to-"+(end||"end"):"filtered";var header=document.querySelector(".page-header h1");var base=String(header&&header.textContent||"bugger-off").toLowerCase().replace(/[^a-z0-9-]+/g,"-");var url=URL.createObjectURL(new Blob([content],{type:mime}));var link=document.createElement("a");link.href=url;link.download=base+"-"+rangeName+"."+extension;document.body.appendChild(link);link.click();link.remove();setTimeout(function(){try{URL.revokeObjectURL(url);}catch(e){}},1000);}',
        'exportJSONButton.addEventListener("click",function(){exportVisible("json");});exportCSVButton.addEventListener("click",function(){exportVisible("csv");});exportOtherButton.addEventListener("click",function(){exportVisible(exportFormat.value);});',
        'function showOccurrences(button){var group=groups[Number(button.getAttribute("data-occurrence-group"))];var position=Number(button.getAttribute("data-occurrence-position"));if(!group)return;occurrenceTitle.textContent=group.message||"Log item";var others=[];group.times.forEach(function(time,index){if(index!==position)others.push(time);});occurrenceCount.textContent=group.times.length+" total occurrence"+(group.times.length===1?"":"s")+" · "+others.length+" other"+(others.length===1?" occurrence":" occurrences");while(occurrenceList.firstChild)occurrenceList.removeChild(occurrenceList.firstChild);if(!others.length){var emptyItem=document.createElement("li");emptyItem.textContent="No other exact matches in this log.";occurrenceList.appendChild(emptyItem);}else{others.forEach(function(timestamp){var item=document.createElement("li");var time=document.createElement("time");time.textContent=timestamp;item.appendChild(time);occurrenceList.appendChild(item);});}occurrencePanel.hidden=false;summaries.forEach(function(summary){summary.setAttribute("aria-expanded",summary===button?"true":"false");});}',
        'summaries.forEach(function(button){button.addEventListener("click",function(){showOccurrences(button);});});closeOccurrence.addEventListener("click",function(){occurrencePanel.hidden=true;summaries.forEach(function(button){button.setAttribute("aria-expanded","false");});});',
        'function setDetails(open){cards.forEach(function(card){var details=card.querySelector("details");if(details)details.open=open;});}',
        'function downloadReportBlob(content){var url=URL.createObjectURL(new Blob([content],{type:"text/html;charset=utf-8"}));var link=document.createElement("a");link.href=url;link.download="bugger-off.html";document.body.appendChild(link);link.click();link.remove();setTimeout(function(){try{URL.revokeObjectURL(url);}catch(e){}},1000);}function saveReport(){var content="<!doctype html>\\n"+document.documentElement.outerHTML;if(typeof window.showSaveFilePicker==="function"){try{return window.showSaveFilePicker({suggestedName:"bugger-off.html",types:[{description:"HTML log viewer",accept:{"text/html":[".html"]}}]}).then(function(handle){return handle.createWritable();}).then(function(writer){return Promise.resolve(writer.write(content)).then(function(){return writer.close();});}).catch(function(error){if(error&&error.name==="AbortError")return;downloadReportBlob(content);});}catch(e){}}downloadReportBlob(content);}document.getElementById("saveHtml").addEventListener("click",saveReport);',
        'document.getElementById("expandDetails").addEventListener("click",function(){setDetails(true);});document.getElementById("collapseDetails").addEventListener("click",function(){setDetails(false);});renderCalendar();filter();',
        '})();'
      ].join('\n');
      return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Bugger-Off | ' + escapeHtml(namespace) + '</title>\n<style>' + styles + '</style>\n</head>\n<body>\n<main>\n<header class="page-header"><div class="eyebrow">Bugger-Off / Daily Error Log</div><h1>' + escapeHtml(namespace) + '</h1><p class="subtitle">' + entries.length + ' entries · generated ' + escapeHtml(new Date().toISOString()) + '</p></header>\n' +
        '<section class="overview"><div class="stat"><strong>' + entries.length + '</strong>total</div><div class="stat"><strong>' + counts.debug + '</strong>debug</div><div class="stat"><strong>' + counts.info + '</strong>info</div><div class="stat"><strong>' + counts.warn + '</strong>warnings</div><div class="stat"><strong>' + counts.error + '</strong>errors</div></section>\n' +
        '<section class="toolbar" aria-label="Filter and export log entries"><label class="field" for="logSearch">Search<input id="logSearch" type="search" placeholder="Message, source, or details" autocomplete="off"></label><label class="field" for="dateFilter">Day (UTC)<input id="dateFilter" type="date"></label><label class="field" for="rangeStart">From date (UTC)<input id="rangeStart" type="date"></label><label class="field" for="rangeEnd">Through date (UTC)<input id="rangeEnd" type="date"></label><label class="field" for="monthFilter">Month (UTC)<input id="monthFilter" type="month"></label><label class="field" for="yearFilter">Year (UTC)<select id="yearFilter"><option value="all">All years</option>' + yearOptions + '</select></label><label class="field" for="levelFilter">Severity<select id="levelFilter"><option value="all">All levels</option><option value="debug">Debug</option><option value="info">Info</option><option value="warn">Warning</option><option value="error">Error</option></select></label><label class="field" for="categoryFilter">Category<select id="categoryFilter"><option value="all">All categories</option>' + categoryOptions + '</select></label><label class="field" for="sortOrder">Sort by<select id="sortOrder"><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label><label class="field" for="exportFormat">More formats<select id="exportFormat"><option value="txt">Plain text</option><option value="toml">TOML</option><option value="xml">XML</option><option value="html">HTML snapshot</option></select></label><div class="toolbar__actions"><button type="button" id="saveHtml">Save bugger-off.html</button><button type="button" id="exportJson" disabled>Export JSON</button><button type="button" id="exportCsv" disabled>Export CSV</button><button type="button" id="exportOther" disabled>Export selected</button><button type="button" id="clearFilters">Clear filters</button><button type="button" id="expandDetails">Expand details</button><button type="button" id="collapseDetails">Collapse details</button></div><p class="result-count" id="visibleCount" role="status" aria-live="polite"></p><p class="range-status" id="rangeStatus" role="status" aria-live="polite"></p></section>\n' +
        '<section class="calendar" aria-label="Daily log calendar"><div class="calendar__toolbar"><button type="button" id="calendarPrevious">Previous</button><h2 id="calendarHeading"></h2><button type="button" id="calendarNext">Next</button><button type="button" id="calendarAllDays">Show all days</button></div><div class="calendar__weekdays" aria-hidden="true"><span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span></div><div class="calendar__grid" id="calendarGrid" role="grid"></div><p class="calendar__summary" id="calendarSummary" role="status"></p></section>\n' +
        '<script type="application/json" id="occurrenceData">' + occurrenceJson + '</script>\n' +
        '<script type="application/json" id="calendarData">' + calendarJson + '</script>\n' +
        '<script type="application/json" id="logData">' + reportJson + '</script>\n' +
        '<section class="occurrence-panel" id="occurrencePanel" aria-label="Other occurrences" aria-live="polite" hidden><div class="occurrence-panel__header"><div><div class="eyebrow">Exact event history</div><h2 id="occurrenceTitle"></h2><p class="subtitle" id="occurrenceCount"></p></div><button type="button" class="occurrence-panel__close" id="closeOccurrence">Close</button></div><ol id="occurrenceList"></ol></section>\n' +
        (cards ? '<section class="entries" aria-label="Log entries">' + cards + '</section><div class="empty" id="noMatches" hidden>No entries match these filters.</div>' : '<div class="empty">No log entries yet.</div>') + '\n</main>\n<script>' + script + '</script>\n</body>\n</html>\n';
    }
    var html = build(selected);
    while (html.length > maxChars && selected.length > 1) {
      selected.shift();
      html = build(selected);
    }
    return html;
  }

  function generateTraceId() {
    var chars = '0123456789abcdef';
    var id = '';
    for (var i = 0; i < 16; i++) id += chars[Math.floor(Math.random() * 16)];
    return id;
  }

  function renderText(records, namespace) {
    var lines = [];
    records.forEach(function(entry) {
      var parts = [entry.timestamp, entry.level.toUpperCase(), '[' + entry.namespace + ']', entry.message];
      if (entry.traceId) parts.push('(trace:' + entry.traceId + ')');
      var line = parts.join(' ');
      if (entry.data !== undefined) line += '\n  ' + JSON.stringify(entry.data, null, 2).replace(/\n/g, '\n  ');
      lines.push(line);
    });
    return lines.join('\n');
  }

  function renderToml(records, namespace) {
    var lines = [];
    records.forEach(function(entry, i) {
      var prefix = '[[' + namespace + '.entries]]';
      if (i === 0) lines.push(prefix);
      else lines.push('\n' + prefix);
      lines.push('timestamp = "' + entry.timestamp + '"');
      lines.push('level = "' + entry.level + '"');
      lines.push('namespace = "' + entry.namespace.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"');
      lines.push('message = "' + entry.message.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"');
      if (entry.traceId) lines.push('trace_id = "' + entry.traceId + '"');
      if (entry.data !== undefined) {
        var dataStr = JSON.stringify(entry.data, null, 2);
        lines.push('data = """\n' + dataStr.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"') + '\n"""');
      }
    });
    return lines.join('\n') + '\n';
  }

  function renderXml(records, namespace) {
    var lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<debug-log namespace="' + escapeHtml(namespace) + '">'];
    records.forEach(function(entry) {
      lines.push('  <entry>');
      lines.push('    <timestamp>' + escapeHtml(entry.timestamp) + '</timestamp>');
      lines.push('    <level>' + escapeHtml(entry.level) + '</level>');
      lines.push('    <namespace>' + escapeHtml(entry.namespace) + '</namespace>');
      lines.push('    <message>' + escapeHtml(entry.message) + '</message>');
      if (entry.traceId) lines.push('    <trace-id>' + escapeHtml(entry.traceId) + '</trace-id>');
      if (entry.data !== undefined) {
        lines.push('    <data>');
        lines.push('      <![CDATA[' + JSON.stringify(entry.data, null, 2) + ']]>');
        lines.push('    </data>');
      }
      lines.push('  </entry>');
    });
    lines.push('</debug-log>');
    return lines.join('\n');
  }

  function createLogger(options) {
    options = options || {};
    var namespace = cleanText(options.namespace || 'app') || 'app';
    var enabled = options.enabled !== false;
    var minimumLevel = normalizeLevel(options.level || 'debug');
    var consoleOutput = options.consoleOutput !== false;
    var consoleTarget = options.console || (root && root.console);
    var maxEntries = Math.max(1, Math.min(10000, Number(options.maxEntries) || 1000));
    var maxStorageChars = Math.max(4096, Math.min(2000000, Number(options.maxStorageChars) || 250000));
    var maxFileBytes = Math.max(4096, Math.min(20000000, Number(options.maxFileBytes) || 10000000));
    var storageKey = String(options.storageKey || ('debug-logger:' + namespace));
    var storage = options.persist === false ? null : safeStorage(options.storage);
    var filePath = typeof options.filePath === 'string' ? options.filePath : '';
    var sink = typeof options.sink === 'function' ? options.sink : null;
    var sinkError = typeof options.onSinkError === 'function' ? options.onSinkError : function() {};
    var traceId = options.traceId || generateTraceId();
    var timers = Object.create(null);
    var groupStack = [];
    var entries = [];
    // Detection state: named cases accumulate bounded evidence until
    // detectFlush() emits one aggregate entry. The whole point is that 400
    // individual findings become one attributed record instead of a flood.
    var detections = Object.create(null);
    var onceKeys = Object.create(null);
    var onceKeyOrder = [];
    var MAX_ONCE_KEYS = 2000;
    var globalHandlers = null;
    var pageSessionJournal = null;
    var consoleCaptureActive = false;
    var consoleCaptureSuppressed = false;
    var nowProvider = typeof options.now === 'function' ? options.now : function() { return new Date(); };
    var dailyIndexKey = storageKey + ':daily-index:v1';
    var dailyKeyPrefix = storageKey + ':daily:v1:';
    var maxArchiveDays = Math.max(1, Math.min(366, parseInt(options.maxArchiveDays, 10) || 90));
    var maxDailyEntries = Math.max(1, Math.min(5000, parseInt(options.maxDailyEntries, 10) || 1000));
    var maxDailyChars = Math.max(4096, Math.min(500000, Number(options.maxDailyChars) || 150000));
    var maxArchiveChars = Math.max(8192, Math.min(2000000, Number(options.maxArchiveChars) || 1500000));
    var archiveDays = [];
    var archiveByDay = Object.create(null);
    var archiveSizeByDay = Object.create(null);
    var archiveChars = 0;
    var viewerHost = null;
    var viewerButton = null;

    if (storage) {
      try {
        var stored = JSON.parse(storage.getItem(storageKey) || '[]');
        if (Array.isArray(stored)) entries = stored.slice(-maxEntries).map(function(entry) {
          return safeValue(entry, '', new Set(), 0);
        });
      } catch (e) {}
    }

    function persistStorage() {
      if (!storage) return;
      try {
        var serialized = JSON.stringify(entries);
        while (serialized.length > maxStorageChars && entries.length > 1) {
          entries.shift();
          serialized = JSON.stringify(entries);
        }
        storage.setItem(storageKey, serialized);
      } catch (error) {
        try { sinkError(error); } catch (e) {}
      }
    }

    function timestampNow() {
      var value;
      try { value = nowProvider(); } catch (e) { value = new Date(); }
      var date = value instanceof Date ? value : new Date(value);
      return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
    }

    function dailyDateKey(timestamp) {
      var date = String(timestamp || '').slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
    }

    function writeDailyIndex() {
      if (!storage) return;
      try { storage.setItem(dailyIndexKey, JSON.stringify(archiveDays)); }
      catch (error) { try { sinkError(error); } catch (e) {} }
    }

    function removeDailyDate(date) {
      var index = archiveDays.indexOf(date);
      if (index >= 0) archiveDays.splice(index, 1);
      archiveChars = Math.max(0, archiveChars - (archiveSizeByDay[date] || 0));
      delete archiveSizeByDay[date];
      delete archiveByDay[date];
      if (storage) {
        try { storage.removeItem(dailyKeyPrefix + date); } catch (error) {
          try { sinkError(error); } catch (e) {}
        }
      }
    }

    function writeDailyDate(date) {
      var dayEntries = archiveByDay[date] || [];
      while (dayEntries.length > maxDailyEntries) dayEntries.shift();
      var serialized = JSON.stringify(dayEntries);
      while (serialized.length > maxDailyChars && dayEntries.length > 1) {
        dayEntries.shift();
        serialized = JSON.stringify(dayEntries);
      }
      if (serialized.length > maxDailyChars && dayEntries.length === 1) {
        dayEntries.pop();
        serialized = '[]';
      }
      archiveByDay[date] = dayEntries;
      archiveChars = Math.max(0, archiveChars - (archiveSizeByDay[date] || 0)) + serialized.length;
      archiveSizeByDay[date] = serialized.length;
      if (storage) {
        try { storage.setItem(dailyKeyPrefix + date, serialized); } catch (error) {
          try { sinkError(error); } catch (e) {}
        }
      }
    }

    function pruneDailyArchive(currentDate) {
      var changed = false;
      var guard = 0;
      while ((archiveDays.length > maxArchiveDays || archiveChars > maxArchiveChars) &&
             archiveDays.length > 0 && guard++ < maxArchiveDays + 2) {
        var oldest = archiveDays[0];
        if (archiveDays.length === 1 && oldest === currentDate) {
          var currentEntries = archiveByDay[oldest] || [];
          while (currentEntries.length > 1 && archiveChars > maxArchiveChars) {
            currentEntries.shift();
            writeDailyDate(oldest);
            changed = true;
          }
          if (archiveChars > maxArchiveChars) {
            removeDailyDate(oldest);
            changed = true;
          }
          break;
        }
        removeDailyDate(oldest);
        changed = true;
      }
      if (changed) writeDailyIndex();
    }

    function mergeRecentEntriesToDailyArchive() {
      if (!entries.length) return;
      var seen = Object.create(null);
      var changedDays = Object.create(null);
      archiveDays.forEach(function(date) {
        (archiveByDay[date] || []).forEach(function(entry) {
          var identity = [entry.timestamp, entry.namespace, entry.level, entry.message, entry.traceId].join('\u001f');
          seen[identity] = true;
        });
      });
      entries.forEach(function(entry) {
        var date = dailyDateKey(entry && entry.timestamp);
        if (!date) return;
        var identity = [entry.timestamp, entry.namespace, entry.level, entry.message, entry.traceId].join('\u001f');
        if (seen[identity]) return;
        seen[identity] = true;
        if (!archiveByDay[date]) {
          archiveByDay[date] = [];
          archiveDays.push(date);
        }
        archiveByDay[date].push(safeValue(entry, '', new Set(), 0));
        changedDays[date] = true;
      });
      Object.keys(changedDays).sort().forEach(function(date) {
        writeDailyDate(date);
      });
      archiveDays.sort();
      pruneDailyArchive(archiveDays.length ? archiveDays[archiveDays.length - 1] : '');
      writeDailyIndex();
    }

    function loadDailyArchive() {
      if (!storage) return;
      try {
        var storedDays = JSON.parse(storage.getItem(dailyIndexKey) || '[]');
        if (!Array.isArray(storedDays)) return;
        storedDays.slice(-maxArchiveDays).forEach(function(date) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return;
          var serialized = storage.getItem(dailyKeyPrefix + date);
          if (!serialized) return;
          var dayEntries = JSON.parse(serialized);
          if (!Array.isArray(dayEntries)) return;
          archiveDays.push(date);
          archiveByDay[date] = dayEntries.slice(-maxDailyEntries).map(function(entry) {
            return safeValue(entry, '', new Set(), 0);
          });
          archiveSizeByDay[date] = serialized.length;
          archiveChars += serialized.length;
        });
        archiveDays.sort();
        pruneDailyArchive('');
      } catch (error) {
        try { sinkError(error); } catch (e) {}
      }
    }

    function persistDailyEntry(entry) {
      var date = dailyDateKey(entry && entry.timestamp);
      if (!date) return;
      if (!archiveByDay[date]) {
        archiveByDay[date] = [];
        archiveDays.push(date);
        archiveDays.sort();
      }
      archiveByDay[date].push(safeValue(entry, '', new Set(), 0));
      writeDailyDate(date);
      pruneDailyArchive(date);
      writeDailyIndex();
    }

    function installPageSessionJournal(target) {
      if (!storage || !target || !readProperty(target, 'document') ||
          !readProperty(target, 'sessionStorage') ||
          typeof target.addEventListener !== 'function') return null;
      var sessionStorage = readProperty(target, 'sessionStorage');
      var sessionIdKey = storageKey + ':page-session-id:v1';
      var sessionId = '';
      try {
        sessionId = String(sessionStorage.getItem(sessionIdKey) || '');
        if (!/^[a-f0-9]{16}$/.test(sessionId)) {
          sessionId = generateTraceId();
          sessionStorage.setItem(sessionIdKey, sessionId);
        }
      } catch (error) {
        try { sinkError(error); } catch (e) {}
        return null;
      }
      var markerKey = storageKey + ':page-session:v1:' + sessionId;
      var previous = null;
      try { previous = JSON.parse(storage.getItem(markerKey) || 'null'); } catch (e) {}
      if (previous && previous.state === 'active') {
        emit('error', 'Previous page session ended without a clean pagehide', {
          category: 'runtime',
          subcategory: 'unclean-page-termination',
          suspectedCrash: true,
          detection: 'persisted-page-session-marker',
          previousStartedAt: String(previous.startedAt || ''),
          previousLastSeenAt: String(previous.lastSeenAt || previous.startedAt || ''),
          previousPageUrl: cleanText(previous.pageUrl || ''),
          currentPageUrl: cleanText(readProperty(readProperty(target, 'location'), 'href') || ''),
          note: 'A hard renderer or process kill cannot emit its final JavaScript ErrorEvent.'
        }, 'runtime');
      }

      var marker = {
        version: 1,
        state: 'active',
        sessionId: sessionId,
        startedAt: timestampNow(),
        lastSeenAt: timestampNow(),
        pageUrl: cleanText(readProperty(readProperty(target, 'location'), 'href') || '')
      };
      var writeMarker = function(state) {
        marker.state = state;
        marker.lastSeenAt = timestampNow();
        try { storage.setItem(markerKey, JSON.stringify(marker)); }
        catch (error) { try { sinkError(error); } catch (e) {} }
      };
      writeMarker('active');

      var onPageHide = function(event) {
        if (event && event.persisted) {
          writeMarker('suspended');
          return;
        }
        try { storage.removeItem(markerKey); } catch (error) {
          try { sinkError(error); } catch (e) {}
        }
      };
      var onPageShow = function(event) {
        if (event && event.persisted) writeMarker('active');
      };
      target.addEventListener('pagehide', onPageHide);
      target.addEventListener('pageshow', onPageShow);
      return {
        cleanup: function() {
          try { target.removeEventListener('pagehide', onPageHide); } catch (e) {}
          try { target.removeEventListener('pageshow', onPageShow); } catch (e) {}
          try { storage.removeItem(markerKey); } catch (error) { try { sinkError(error); } catch (e) {} }
        }
      };
    }

    function getLogDates() {
      return archiveDays.slice();
    }

    function getLogsForDate(date) {
      date = String(date || '');
      return archiveByDay[date] ? safeValue(archiveByDay[date], '', new Set(), 0) : [];
    }

    function getAllDailyLogs() {
      var all = [];
      archiveDays.forEach(function(date) {
        var dayEntries = archiveByDay[date] || [];
        all.push.apply(all, dayEntries);
      });
      if (!all.length && entries.length) all = entries.slice();
      all.sort(function(a, b) {
        return String(a && a.timestamp || '').localeCompare(String(b && b.timestamp || ''));
      });
      return safeValue(all, '', new Set(), 0);
    }

    loadDailyArchive();
    mergeRecentEntriesToDailyArchive();

    function persistFile(entry) {
      if (!filePath || typeof require !== 'function' || typeof module !== 'object' || !module.exports) return;
      try {
        var fs = require('fs');
        var path = require('path');
        var resolvedPath = path.resolve(filePath);
        fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
        var extension = path.extname(resolvedPath).toLowerCase();
        if (extension === '.html') {
          fs.writeFileSync(resolvedPath, renderHtml(namespace, getAllDailyLogs(), maxFileBytes), { encoding: 'utf8', mode: 0o600 });
          return;
        }
        if (extension === '.json') {
          fs.writeFileSync(resolvedPath, JSON.stringify(getAllDailyLogs(), null, 2), { encoding: 'utf8', mode: 0o600 });
          return;
        }
        if (extension === '.csv') {
          fs.writeFileSync(resolvedPath, renderCsv(getAllDailyLogs()), { encoding: 'utf8', mode: 0o600 });
          return;
        }
        if (extension === '.txt') {
          fs.writeFileSync(resolvedPath, renderText(getAllDailyLogs(), namespace), { encoding: 'utf8', mode: 0o600 });
          return;
        }
        if (extension === '.toml') {
          fs.writeFileSync(resolvedPath, renderToml(getAllDailyLogs(), namespace), { encoding: 'utf8', mode: 0o600 });
          return;
        }
        if (extension === '.xml') {
          fs.writeFileSync(resolvedPath, renderXml(getAllDailyLogs(), namespace), { encoding: 'utf8', mode: 0o600 });
          return;
        }
        fs.appendFileSync(resolvedPath, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
        if (fs.statSync(resolvedPath).size > maxFileBytes) {
          var lines = fs.readFileSync(resolvedPath, 'utf8').split(/\r?\n/).filter(Boolean);
          var keep = [];
          var byteCount = 0;
          for (var i = lines.length - 1; i >= 0; i--) {
            var lineBytes = typeof Buffer !== 'undefined' ? Buffer.byteLength(lines[i] + '\n', 'utf8') : lines[i].length + 1;
            if (keep.length && byteCount + lineBytes > maxFileBytes) break;
            keep.unshift(lines[i]);
            byteCount += lineBytes;
          }
          fs.writeFileSync(resolvedPath, keep.join('\n') + (keep.length ? '\n' : ''), { encoding: 'utf8', mode: 0o600 });
        }
      } catch (error) {
        try { sinkError(error); } catch (e) {}
      }
    }

    function downloadFile(filename, extension, mime, content) {
      if (!root || !root.document || !root.Blob || !root.URL || typeof root.URL.createObjectURL !== 'function') return false;
      var safeFilename = String(filename || (namespace + '-debug-log' + extension)).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 160);
      if (safeFilename.toLowerCase().slice(-extension.length) !== extension) safeFilename += extension;
      var url = '';
      try {
        url = root.URL.createObjectURL(new root.Blob([content], { type: mime }));
        var link = root.document.createElement('a');
        link.href = url;
        link.download = safeFilename;
        (root.document.body || root.document.documentElement).appendChild(link);
        link.click();
        link.remove();
        root.setTimeout(function() { try { root.URL.revokeObjectURL(url); } catch (e) {} }, 1000);
        return true;
      } catch (e) {
        if (url) { try { root.URL.revokeObjectURL(url); } catch (ignore) {} }
        return false;
      }
    }

    function reportHtml() {
      return renderHtml(namespace, getAllDailyLogs(), maxFileBytes);
    }

    function openLogViewer() {
      if (!root || !root.Blob || !root.URL || typeof root.URL.createObjectURL !== 'function' ||
          typeof root.open !== 'function') return false;
      var url = '';
      try {
        url = root.URL.createObjectURL(new root.Blob([reportHtml()], { type: 'text/html;charset=utf-8' }));
        var viewer = root.open(url, '_blank');
        if (!viewer) {
          root.URL.revokeObjectURL(url);
          return false;
        }
        if (typeof root.setTimeout === 'function') {
          root.setTimeout(function() { try { root.URL.revokeObjectURL(url); } catch (e) {} }, 60000);
        }
        return true;
      } catch (e) {
        if (url) { try { root.URL.revokeObjectURL(url); } catch (ignore) {} }
        return false;
      }
    }

    function saveBuggerOffHTML() {
      var content = reportHtml();
      if (root && typeof root.showSaveFilePicker === 'function') {
        try {
          return root.showSaveFilePicker({
            suggestedName: 'bugger-off.html',
            types: [{ description: 'HTML log viewer', accept: { 'text/html': ['.html'] } }]
          }).then(function(handle) {
            return handle.createWritable().then(function(writer) {
              return Promise.resolve(writer.write(content)).then(function() {
                return writer.close();
              }).then(function() { return true; });
            });
          }).catch(function(error) {
            if (error && error.name === 'AbortError') return false;
            return downloadFile('bugger-off.html', '.html', 'text/html;charset=utf-8', content);
          });
        } catch (e) {
          return Promise.resolve(downloadFile('bugger-off.html', '.html', 'text/html;charset=utf-8', content));
        }
      }
      return Promise.resolve(downloadFile('bugger-off.html', '.html', 'text/html;charset=utf-8', content));
    }

    function installViewerLauncher() {
      var doc = root && root.document;
      if (!doc || !doc.documentElement || typeof doc.createElement !== 'function') return false;
      if (viewerHost) return true;
      try {
        if (typeof doc.getElementById === 'function' && doc.getElementById('de-bugger-off-launcher')) return false;
        viewerHost = doc.createElement('div');
        viewerHost.id = 'de-bugger-off-launcher';
        var hasShadow = typeof viewerHost.attachShadow === 'function';
        var panel = hasShadow ? viewerHost.attachShadow({ mode: 'open' }) : viewerHost;
        var style = doc.createElement('style');
        style.textContent = hasShadow
          ? ':host{all:initial;position:fixed;right:18px;bottom:18px;z-index:2147483647}button{border:1px solid rgba(255,255,255,.28);border-radius:999px;padding:10px 15px;background:linear-gradient(120deg,#0f766e,#2563eb 60%,#fb923c);box-shadow:0 10px 28px rgba(0,0,0,.32);color:#fff;font:700 12px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer}button:hover{filter:brightness(1.12);transform:translateY(-1px)}button:focus-visible{outline:3px solid #facc15;outline-offset:3px}'
          : '#de-bugger-off-launcher{all:initial;position:fixed;right:18px;bottom:18px;z-index:2147483647}#de-bugger-off-launcher button{border:1px solid rgba(255,255,255,.28);border-radius:999px;padding:10px 15px;background:linear-gradient(120deg,#0f766e,#2563eb 60%,#fb923c);box-shadow:0 10px 28px rgba(0,0,0,.32);color:#fff;font:700 12px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer}#de-bugger-off-launcher button:hover{filter:brightness(1.12);transform:translateY(-1px)}#de-bugger-off-launcher button:focus-visible{outline:3px solid #facc15;outline-offset:3px}';
        viewerButton = doc.createElement('button');
        viewerButton.type = 'button';
        viewerButton.setAttribute('aria-label', 'Open Bugger-Off daily log viewer');
        viewerButton.title = 'Open daily error log';
        viewerButton.textContent = 'Bugger-Off';
        viewerButton.addEventListener('click', function() {
          if (!openLogViewer()) saveBuggerOffHTML();
        });
        panel.appendChild(style);
        panel.appendChild(viewerButton);
        doc.documentElement.appendChild(viewerHost);
        return true;
      } catch (e) {
        viewerHost = null;
        viewerButton = null;
        return false;
      }
    }

    function removeViewerLauncher() {
      if (!viewerHost) return false;
      try { viewerHost.remove(); } catch (e) {
        try { if (viewerHost.parentNode) viewerHost.parentNode.removeChild(viewerHost); } catch (e2) {}
      }
      viewerHost = null;
      viewerButton = null;
      return true;
    }

    function updateViewerLauncher() {
      if (!viewerButton) return;
      var errorCount = entries.filter(function(entry) { return entry && entry.level === 'error'; }).length;
      viewerButton.textContent = errorCount ? 'Bugger-Off (' + errorCount + ')' : 'Bugger-Off';
    }

    function emit(level, message, data, category) {
      level = normalizeLevel(level);
      if (!enabled || LEVELS[level] < LEVELS[minimumLevel]) return null;
      var error = isErrorLike(message) ? message : null;
      var messageText = error ? (readProperty(error, 'message') || readProperty(error, 'name') || 'Error') :
        (typeof message === 'string' ? message : JSON.stringify(safeValue(message, '', new Set(), 0)));
      var entry = {
        timestamp: timestampNow(),
        namespace: namespace,
        level: level,
        message: cleanText(messageText),
        traceId: traceId
      };
      if (data !== undefined) entry.data = safeValue(data, '', new Set(), 0);
      else if (error) entry.data = safeValue(error, '', new Set(), 0);
      if (category && CATEGORIES[category]) {
        entry.data = entry.data || {};
        entry.data.category = category;
      }
      entries.push(entry);
      if (entries.length > maxEntries) entries.splice(0, entries.length - maxEntries);
      updateViewerLauncher();
      persistStorage();
      persistDailyEntry(entry);
      persistFile(entry);
      if (sink) {
        try { sink(safeValue(entry, '', new Set(), 0)); } catch (sinkFailure) { try { sinkError(sinkFailure); } catch (e) {} }
      }
      if (consoleOutput && consoleTarget) {
        var method = typeof consoleTarget[level] === 'function' ? consoleTarget[level] : consoleTarget.log;
        if (typeof method === 'function') {
          var wasSuppressed = consoleCaptureSuppressed;
          consoleCaptureSuppressed = true;
          try {
            if (entry.data === undefined) method.call(consoleTarget, '[' + namespace + ']', entry.message);
            else method.call(consoleTarget, '[' + namespace + ']', entry.message, entry.data);
          } finally {
            consoleCaptureSuppressed = wasSuppressed;
          }
        }
      }
      return safeValue(entry, '', new Set(), 0);
    }

    function captureRuntimeEvent(event, kind, extra) {
      event = event && typeof event === 'object' ? event : { reason: event };
      kind = String(kind || 'uncaught-exception');
      var rejected = kind === 'unhandled-rejection';
      var rawError = rejected ? readProperty(event, 'reason') : readProperty(event, 'error');
      var looksLikeEvent = typeof readProperty(event, 'type') === 'string' ||
        readProperty(event, 'target') !== undefined || readProperty(event, 'reason') !== undefined;
      if (rawError === undefined && !looksLikeEvent && (isErrorLike(event) || typeof event === 'string')) rawError = event;
      var eventMessage = readProperty(event, 'message');
      var resource = kind === 'resource-load' ? resourceTargetDetails(readProperty(event, 'target')) : null;
      var fallback = eventMessage || (resource
        ? 'Failed to load ' + (resource.tagName || 'resource')
        : (rejected ? 'Unhandled promise rejection' : 'Uncaught runtime error'));
      var details = errorDetails(rawError, fallback, 24);
      var file = readProperty(event, 'filename') || readProperty(event, 'fileName') || '';
      var frame = details.frames.length ? details.frames[0] : null;
      var line = Number(readProperty(event, 'lineno') || readProperty(event, 'lineNumber')) || (frame && frame.line) || 0;
      var column = Number(readProperty(event, 'colno') || readProperty(event, 'columnNumber')) || (frame && frame.column) || 0;
      var location = readProperty(root, 'location');
      var data = {
        category: 'runtime',
        subcategory: kind,
        eventType: cleanText(readProperty(event, 'type') || kind),
        error: details,
        source: {
          file: cleanText(file || (frame && frame.file) || ''),
          line: line,
          column: column,
          function: cleanText(frame && frame.function || '')
        },
        pageUrl: cleanText(readProperty(location, 'href') || '')
      };
      if (!rawError && /^script error\.?$/i.test(String(eventMessage || '')) && !file && !frame) {
        data.crossOriginLimited = true;
      }
      if (resource) data.resource = resource;
      if (typeof readProperty(event, 'isTrusted') === 'boolean') data.isTrusted = readProperty(event, 'isTrusted');
      if (Number.isFinite(Number(readProperty(event, 'timeStamp')))) {
        data.eventTimeMs = Number(readProperty(event, 'timeStamp'));
      }
      if (extra && typeof extra === 'object') {
        Object.keys(extra).slice(0, 20).forEach(function(key) {
          if (Object.prototype.hasOwnProperty.call(data, key)) return;
          var value = readProperty(extra, key);
          if (value === null || value === undefined || typeof value === 'string' ||
              typeof value === 'number' || typeof value === 'boolean') {
            data[key] = safeValue(value, key, new Set(), 0);
          }
        });
      }

      var oldConsoleOutput = consoleOutput;
      consoleOutput = false;
      try {
        return emit('error', details.message || fallback, data, 'runtime');
      } finally {
        consoleOutput = oldConsoleOutput;
      }
    }

    function formatConsoleMessage(args) {
      return args.slice(0, 8).map(function(value) {
        var summary = summarizeConsoleArgument(value);
        if (typeof summary === 'string') return summary;
        try { return cleanText(JSON.stringify(summary)); }
        catch (e) { return cleanText(String(value)); }
      }).join(' ').slice(0, MAX_STRING_LENGTH);
    }

    function installGlobalErrorHandlers(installOptions) {
      installOptions = installOptions || {};
      var target = installOptions.target || root;
      if (!target || typeof target.addEventListener !== 'function') return false;
      if (globalHandlers && globalHandlers.target === target) return true;
      if (globalHandlers) logger.uninstallGlobalErrorHandlers();

      var onError = function(event) {
        var eventTarget = readProperty(event, 'target');
        var kind = eventTarget && eventTarget !== target ? 'resource-load' : 'uncaught-exception';
        try { captureRuntimeEvent(event, kind); } catch (error) {
          try { emit('error', 'Failed to capture browser error event', { category: 'runtime', subcategory: 'capture-handler-error' }); } catch (e) {}
        }
      };
      var onRejection = function(event) {
        try { captureRuntimeEvent(event, 'unhandled-rejection'); } catch (error) {
          try { emit('error', 'Failed to capture promise rejection', { category: 'runtime', subcategory: 'capture-handler-error' }); } catch (e) {}
        }
      };
      var consoleState = null;
      target.addEventListener('error', onError, true);
      target.addEventListener('unhandledrejection', onRejection);

      if (installOptions.captureConsoleErrors !== false && target.console &&
          typeof target.console.error === 'function') {
        var consoleObject = target.console;
        var originalError = consoleObject.error;
        var wrappedError = function() {
          var args = Array.prototype.slice.call(arguments, 0, 8);
          var result;
          var originalFailure = null;
          try { result = originalError.apply(this, arguments); }
          catch (error) { originalFailure = error; }
          if (!consoleCaptureActive && !consoleCaptureSuppressed) {
            consoleCaptureActive = true;
            try {
              var errorArgument = args.find(isErrorLike);
              var message = formatConsoleMessage(args) || 'console.error';
              var stack = errorArgument ? readProperty(errorArgument, 'stack') : (new Error('console.error call site')).stack;
              var details = errorDetails(errorArgument || { name: 'ConsoleError', message: message, stack: stack }, message, 24);
              var frames = details.frames.filter(function(item) {
                return !/(?:de-bugger-off|debug-logger)(?:\.min)?\.js/i.test(item.file);
              }).slice(0, 24);
              details.frames = frames;
              var frame = frames.length ? frames[0] : null;
              var location = readProperty(target, 'location');
              var oldConsoleOutput = consoleOutput;
              consoleOutput = false;
              try {
                emit('error', message, {
                  category: 'runtime',
                  subcategory: 'console-error',
                  eventType: 'console.error',
                  error: details,
                  source: {
                    file: cleanText(frame && frame.file || ''),
                    line: frame && frame.line || 0,
                    column: frame && frame.column || 0,
                    function: cleanText(frame && frame.function || '')
                  },
                  pageUrl: cleanText(readProperty(location, 'href') || ''),
                  arguments: args.map(summarizeConsoleArgument)
                }, 'runtime');
              } finally {
                consoleOutput = oldConsoleOutput;
              }
            } catch (error) {
              try { sinkError(error); } catch (e) {}
            } finally {
              consoleCaptureActive = false;
            }
          }
          if (originalFailure) throw originalFailure;
          return result;
        };
        try {
          consoleObject.error = wrappedError;
          if (consoleObject.error === wrappedError) {
            consoleState = { object: consoleObject, original: originalError, wrapped: wrappedError };
          }
        } catch (e) {}
      }

      pageSessionJournal = installPageSessionJournal(target);
      globalHandlers = {
        target: target,
        onError: onError,
        onRejection: onRejection,
        consoleState: consoleState,
        pageSessionJournal: pageSessionJournal
      };
      return true;
    }

    function uninstallGlobalErrorHandlers() {
      if (!globalHandlers) return false;
      var current = globalHandlers;
      globalHandlers = null;
      try { current.target.removeEventListener('error', current.onError, true); } catch (e) {}
      try { current.target.removeEventListener('unhandledrejection', current.onRejection); } catch (e) {}
      if (current.pageSessionJournal && typeof current.pageSessionJournal.cleanup === 'function') {
        current.pageSessionJournal.cleanup();
      }
      if (current.consoleState &&
          current.consoleState.object.error === current.consoleState.wrapped) {
        try { current.consoleState.object.error = current.consoleState.original; } catch (e) {}
      }
      return true;
    }

    var logger = {
      log: emit,
      debug: function(message, data) { return emit('debug', message, data); },
      info: function(message, data) { return emit('info', message, data); },
      warn: function(message, data) { return emit('warn', message, data); },
      error: function(message, data) { return emit('error', message, data); },
      capture: function(error, data) { return emit('error', error, data); },
      captureRuntimeError: function(event, kind, extra) { return captureRuntimeEvent(event, kind, extra); },
      installGlobalErrorHandlers: installGlobalErrorHandlers,
      uninstallGlobalErrorHandlers: uninstallGlobalErrorHandlers,
      category: function(name) {
        var cat = CATEGORIES[name];
        if (!cat) return logger;
        return {
          log: function(message, data) { return emit('info', message, data, name); },
          debug: function(message, data) { return emit('debug', message, data, name); },
          info: function(message, data) { return emit('info', message, data, name); },
          warn: function(message, data) { return emit('warn', message, data, name); },
          error: function(message, data) { return emit('error', message, data, name); },
          capture: function(error, data) { return emit('error', error, data, name); }
        };
      },
      time: function(label) {
        label = label || 'default';
        timers[label] = new Date().getTime();
        return label;
      },
      timeEnd: function(label) {
        label = label || 'default';
        var start = timers[label];
        if (start === undefined) return null;
        var elapsed = new Date().getTime() - start;
        delete timers[label];
        return emit('info', 'Timer "' + label + '"', { durationMs: elapsed, category: 'performance', subcategory: 'timer' });
      },
      group: function(label) {
        label = label || 'group';
        groupStack.push(label);
        if (consoleOutput && consoleTarget && typeof consoleTarget.group === 'function') {
          consoleTarget.group('[' + namespace + '] ' + label);
        }
        return emit('info', 'Group: ' + label, { category: 'group', subcategory: 'start' });
      },
      groupEnd: function() {
        var label = groupStack.pop();
        if (consoleOutput && consoleTarget && typeof consoleTarget.groupEnd === 'function') {
          consoleTarget.groupEnd();
        }
        if (label !== undefined) return emit('info', 'End group: ' + label, { category: 'group', subcategory: 'end' });
        return null;
      },
      table: function(data, columns) {
        if (!data || typeof data !== 'object') return null;
        if (consoleOutput && consoleTarget && typeof consoleTarget.table === 'function') {
          consoleTarget.table(data, columns);
        }
        var rows = Array.isArray(data) ? data : [data];
        return emit('info', 'Table (' + rows.length + ' rows)', { table: rows, columns: columns || Object.keys(rows[0] || {}), category: 'data', subcategory: 'table' });
      },
      detect: function(name, subject, detectOptions) {
        // Register one detection hit. Nothing is emitted — evidence accrues
        // until detectFlush() writes the aggregate entry.
        var key = String(name || 'detection');
        var state = detections[key];
        if (!state) {
          state = detections[key] = {
            count: 0, groups: Object.create(null), samples: [],
            level: 'warn', firstSeen: '', lastSeen: '', extra: undefined
          };
        }
        detectOptions = detectOptions || {};
        if (detectOptions.level) state.level = normalizeLevel(detectOptions.level);
        if (detectOptions.data !== undefined) state.extra = detectOptions.data;
        state.count++;
        var now = new Date().toISOString();
        if (!state.firstSeen) state.firstSeen = now;
        state.lastSeen = now;
        var groupBy = detectOptions.groupBy;
        var groupValue = '';
        try {
          groupValue = typeof groupBy === 'function' ? String(groupBy(subject) || '') :
            (groupBy ? String(subject && subject[groupBy] || '') : '');
        } catch (e) { groupValue = ''; }
        if (groupValue) state.groups[groupValue] = (state.groups[groupValue] || 0) + 1;
        var maxSamples = Math.max(1, Number(detectOptions.maxSamples) || 25);
        if (state.samples.length < maxSamples) {
          var sample = typeof detectOptions.sample === 'function' ? detectOptions.sample(subject)
            : (detectOptions.sample !== undefined ? detectOptions.sample : subject);
          state.samples.push(sample);
        }
        return { name: key, count: state.count };
      },
      detectSummary: function(name) {
        var state = detections[String(name || 'detection')];
        if (!state) return null;
        return {
          name: String(name), count: state.count,
          groups: Object.assign({}, state.groups),
          sampleCount: state.samples.length,
          firstSeen: state.firstSeen, lastSeen: state.lastSeen
        };
      },
      detectFlush: function(name, flushOptions) {
        var key = String(name || 'detection');
        var state = detections[key];
        if (!state || !state.count) return null;
        flushOptions = flushOptions || {};
        var payload = {
          detection: key,
          count: state.count,
          groups: state.groups,
          samples: state.samples,
          firstSeen: state.firstSeen,
          lastSeen: state.lastSeen
        };
        if (state.extra !== undefined) payload.data = state.extra;
        if (flushOptions.data !== undefined) payload.data = Object.assign(payload.data || {}, flushOptions.data);
        delete detections[key];
        return emit(state.level, key, payload);
      },
      detectClear: function(name) {
        if (name === undefined) detections = Object.create(null);
        else delete detections[String(name)];
        return true;
      },
      logOnce: function(key, level, message, data) {
        // Keyed dedup: the first emit per key lands; repeats return null.
        var id = String(key == null ? '' : key);
        if (!id) return null;
        if (onceKeys[id]) return null;
        if (onceKeyOrder.length >= MAX_ONCE_KEYS) {
          // The dedup set is bounded — drop the oldest half so new keys can
          // register without unbounded growth across a long session.
          var drop = onceKeyOrder.splice(0, Math.floor(MAX_ONCE_KEYS / 2));
          drop.forEach(function(k) { delete onceKeys[k]; });
        }
        onceKeys[id] = true;
        onceKeyOrder.push(id);
        return emit(level, message, data);
      },
      countBy: function(selector, filter) {
        // Ad-hoc aggregation over stored entries for triage. selector is a
        // field path ('level', 'message', 'data.discoveredBy') or a function
        // (entry) => key. filter is an optional (entry) => bool predicate.
        var counts = Object.create(null);
        var pick;
        if (typeof selector === 'function') pick = selector;
        else {
          var pathParts = String(selector || 'level').split('.');
          pick = function(entry) {
            var value = entry;
            for (var i = 0; i < pathParts.length; i++) {
              value = value && value[pathParts[i]];
            }
            return value == null ? '' : String(value);
          };
        }
        entries.forEach(function(entry) {
          if (typeof filter === 'function' && !filter(entry)) return;
          var key;
          try { key = pick(entry); } catch (e) { return; }
          if (key) counts[key] = (counts[key] || 0) + 1;
        });
        return Object.assign({}, counts);
      },
      query: function(filter) {
        // Subset of stored entries. filter: {level|levels|match|since} object
        // or a predicate (entry) => bool.
        if (typeof filter === 'function') return entries.filter(filter);
        var f = filter || {};
        var levels = f.levels || (f.level ? [f.level] : null);
        var match = f.match;
        var since = f.since ? String(f.since) : '';
        return entries.filter(function(entry) {
          if (levels && levels.indexOf(entry.level) === -1) return false;
          if (since && String(entry.timestamp) < since) return false;
          if (match instanceof RegExp && !match.test(entry.message)) return false;
          if (typeof match === 'string' && match && entry.message.indexOf(match) === -1) return false;
          return true;
        });
      },
      setEnabled: function(value) { enabled = !!value; return enabled; },
      setLevel: function(value) { minimumLevel = normalizeLevel(value); return minimumLevel; },
      configure: function(next) {
        next = next || {};
        if (Object.prototype.hasOwnProperty.call(next, 'enabled')) enabled = !!next.enabled;
        if (Object.prototype.hasOwnProperty.call(next, 'level')) minimumLevel = normalizeLevel(next.level);
        if (Object.prototype.hasOwnProperty.call(next, 'consoleOutput')) consoleOutput = next.consoleOutput !== false;
        if (Object.prototype.hasOwnProperty.call(next, 'traceId')) traceId = String(next.traceId);
        return logger;
      },
      child: function(name) {
        var childName = cleanText(name || 'child');
        var childOptions = Object.assign({}, options, { namespace: namespace + ':' + childName, traceId: traceId });
        childOptions.captureGlobalErrors = false;
        childOptions.captureConsoleErrors = false;
        childOptions.showViewerLauncher = false;
        delete childOptions.errorTarget;
        if (Object.prototype.hasOwnProperty.call(options, 'storageKey')) childOptions.storageKey = storageKey + ':' + childName;
        else delete childOptions.storageKey;
        return createLogger(childOptions);
      },
      getLogDates: getLogDates,
      getLogsForDate: getLogsForDate,
      getAllDailyLogs: getAllDailyLogs,
      getLogs: function() { return safeValue(entries, '', new Set(), 0); },
      export: reportHtml,
      exportHTML: reportHtml,
      exportJSON: function() { return JSON.stringify(getAllDailyLogs(), null, 2); },
      exportCSV: function() { return renderCsv(getAllDailyLogs()); },
      exportText: function() { return renderText(getAllDailyLogs(), namespace); },
      exportTOML: function() { return renderToml(getAllDailyLogs(), namespace); },
      exportXML: function() { return renderXml(getAllDailyLogs(), namespace); },
      openLogViewer: openLogViewer,
      saveBuggerOffHTML: saveBuggerOffHTML,
      installViewerLauncher: installViewerLauncher,
      removeViewerLauncher: removeViewerLauncher,
      downloadHTML: function(filename) {
        return downloadFile(filename || 'bugger-off.html', '.html', 'text/html;charset=utf-8', reportHtml());
      },
      downloadJSON: function(filename) { return downloadFile(filename, '.json', 'application/json;charset=utf-8', JSON.stringify(getAllDailyLogs(), null, 2)); },
      downloadCSV: function(filename) { return downloadFile(filename, '.csv', 'text/csv;charset=utf-8', renderCsv(getAllDailyLogs())); },
      downloadText: function(filename) { return downloadFile(filename, '.txt', 'text/plain;charset=utf-8', renderText(getAllDailyLogs(), namespace)); },
      downloadTOML: function(filename) { return downloadFile(filename, '.toml', 'text/plain;charset=utf-8', renderToml(getAllDailyLogs(), namespace)); },
      downloadXML: function(filename) { return downloadFile(filename, '.xml', 'application/xml;charset=utf-8', renderXml(getAllDailyLogs(), namespace)); },
      flush: function() { persistStorage(); return true; },
      clear: function() {
        entries = [];
        archiveDays.slice().forEach(removeDailyDate);
        archiveDays = [];
        archiveByDay = Object.create(null);
        archiveSizeByDay = Object.create(null);
        archiveChars = 0;
        if (storage) {
          try {
            storage.removeItem(storageKey);
            storage.removeItem(dailyIndexKey);
          } catch (e) {}
        }
        updateViewerLauncher();
        return true;
      }
    };
    Object.defineProperties(logger, {
      enabled: { enumerable: true, get: function() { return enabled; } },
      level: { enumerable: true, get: function() { return minimumLevel; } },
      namespace: { enumerable: true, get: function() { return namespace; } },
      traceId: { enumerable: true, get: function() { return traceId; } }
    });
    if (options.captureGlobalErrors === true) {
      logger.installGlobalErrorHandlers({
        target: options.errorTarget || root,
        captureConsoleErrors: options.captureConsoleErrors !== false
      });
    }
    if (options.showViewerLauncher === true) logger.installViewerLauncher();
    return logger;
  }

  function scriptOptions() {
    try {
      var script = root && root.document && root.document.currentScript;
      if (!script || typeof script.getAttribute !== 'function') {
        var browserContext = !!(root && root.document && typeof root.addEventListener === 'function');
        return {
          namespace: 'debug',
          captureGlobalErrors: browserContext,
          captureConsoleErrors: browserContext,
          showViewerLauncher: browserContext
        };
      }
      return {
        namespace: script.getAttribute('data-namespace') || 'debug',
        level: script.getAttribute('data-level') || 'debug',
        enabled: script.getAttribute('data-enabled') !== 'false',
        maxEntries: Number(script.getAttribute('data-max-entries')) || 1000,
        maxArchiveDays: Number(script.getAttribute('data-max-archive-days')) || 90,
        maxArchiveChars: Number(script.getAttribute('data-max-archive-chars')) || 1500000,
        maxDailyEntries: Number(script.getAttribute('data-max-daily-entries')) || 1000,
        maxDailyChars: Number(script.getAttribute('data-max-daily-chars')) || 150000,
        storageKey: script.getAttribute('data-storage-key') || undefined,
        captureGlobalErrors: script.getAttribute('data-capture-global-errors') !== 'false',
        captureConsoleErrors: script.getAttribute('data-capture-console-errors') !== 'false',
        showViewerLauncher: script.getAttribute('data-viewer-launcher') !== 'false'
      };
    } catch (e) {
      return { namespace: 'debug' };
    }
  }

  var defaultLogger = createLogger(scriptOptions());
  defaultLogger.createLogger = createLogger;
  defaultLogger.levels = Object.assign({}, LEVELS);
  defaultLogger.categories = Object.assign({}, CATEGORIES);
  return defaultLogger;
});
