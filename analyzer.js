// Pure log analysis — no VS Code dependency, so it can be unit-tested with plain Node.
'use strict';

const SEVERITY = { error: 0, warning: 1, info: 2, hint: 3 };

const BUILTIN_ERRORS = [
  /\bdid not converge\b/i,
  /\bnot converged\b/i,
  /\bexecution error\b/i,
  /\bout of memory\b/i,
  /\blicense (?:error|denied|checkout failed)\b/i,
  /\bsimulation (?:failed|aborted|terminated)\b/i,
  /\bfatal\b/i
];

const BUILTIN_WARNINGS = [
  /\bmaximum number of (?:adaptive )?passes\b/i,
  /\bnon-?passive\b/i,
  /\bnon-?causal\b/i,
  /\bport .* (?:not|mis)aligned\b/i,
  /\bmesh (?:failed|quality)\b/i,
  /\bconvergence (?:criteria|criterion) (?:not met|was not met)\b/i
];

const CONVERGE_RE = /\[CONVERGE\]/i;
const TAG_RE = /^\s*\[(error|warning|info)\]\s*(.*)$/i;
const PASS_RE = /\bAdaptive\s+Pass(?:es)?\s*#?\s*(\d+)/i;
const DELTA_RE = /\bMax(?:imum)?\s+Mag\.?\s+Delta\s+S\b\s*[:=]?\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?)/i;
const DESIGN_RE = /\bProject\s*:\s*([^,\s]+)\s*,\s*Design\s*:\s*([^,(\s]+)(?:\s*\(([^)]+)\))?/i;
const BATCH_RE = /^\s*(Starting|Stopping) Batch Run\s*:?(.*)$/i;

// File paths: Windows drive paths (spaces allowed inside folder names), UNC paths,
// quoted paths, and POSIX paths with at least two segments.
const SEG_CHARS = '[^\\\\/:*?"<>|\\r\\n,;()\\[\\]]';
const LAST_CHARS = '[^\\s\\\\/:*?"<>|,;()\\[\\]]';
const SEG = '(?! )' + SEG_CHARS + '+';                 // folder name (may contain spaces)
const PATH_RE = new RegExp(
  '"((?:[A-Za-z]:[\\\\/]|\\\\\\\\|/)[^"\\r\\n]+)"' +                    // "quoted"
  '|((?:[A-Za-z]:\\\\|\\\\\\\\)(?:' + SEG + '\\\\)*' + LAST_CHARS + '*' +   // C:\a\b  or \\server\share
  '|[A-Za-z]:/(?:' + SEG + '/)*' + LAST_CHARS + '*)' +                            // C:/a/b (one separator style per path)
  '|((?<![\\w.:/\\\\])/(?:[\\w.+~-]+/)+[\\w.+~-]*)',                              // /unix/style
  'g');

function findPaths(line) {
  const out = [];
  PATH_RE.lastIndex = 0;
  let m;
  while ((m = PATH_RE.exec(line))) {
    let p = m[1] || m[2] || m[3];
    let start = m.index + (m[1] ? 1 : 0);
    p = p.replace(/[.\s]+$/, '');                  // drop trailing sentence dot/space
    if (p.length < 3) continue;
    out.push({ path: p, start, end: start + p.length,
      isDir: /[\\/]$/.test(p) || !/\.[A-Za-z0-9]{1,8}$/.test(p) });
  }
  return out;
}

function compile(patterns) {
  const out = [];
  for (const p of patterns || []) {
    try { out.push(new RegExp(p, 'i')); } catch (_) { /* ignore bad user regex */ }
  }
  return out;
}

/**
 * @param {string} text
 * @param {{reportInfo?:boolean, maxDeltaS?:number|null, customErrorPatterns?:string[], customWarningPatterns?:string[]}} opts
 * @returns {{diagnostics: Array, symbols: Array, summary: object}}
 */
function analyze(text, opts = {}) {
  const lines = text.split(/\r?\n/);
  const diagnostics = [];
  const symbols = [];
  const paths = [];
  const errRes = BUILTIN_ERRORS.concat(compile(opts.customErrorPatterns));
  const warnRes = BUILTIN_WARNINGS.concat(compile(opts.customWarningPatterns));

  let lastPass = null; // {line, pass, deltaS}
  let currentPassLine = null;
  const designsSeen = new Set();
  const summary = { errors: 0, warnings: 0, passes: 0, completed: false, milestones: 0 };
  const milestones = [];

  const push = (line, start, end, severity, message, code) => {
    diagnostics.push({ line, start, end, severity, message, code });
    if (severity === SEVERITY.error) summary.errors++;
    if (severity === SEVERITY.warning) summary.warnings++;
  };

  lines.forEach((raw, i) => {
    const line = raw;
    const firstNonWs = Math.max(0, line.search(/\S/));
    const tag = TAG_RE.exec(line);
    let flagged = false;

    // Convergence milestones: success, never linted as a problem.
    const conv = CONVERGE_RE.exec(line);
    if (conv) {
      const text = line.replace(CONVERGE_RE, '').replace(/^\s*\[(info|warning|error)\]\s*/i, '').replace(/\s{2,}/g, ' ').trim() || 'Converged';
      milestones.push({ line: i, start: firstNonWs, end: line.length, tagStart: conv.index, tagEnd: conv.index + conv[0].length, text });
      summary.milestones++;
      if (opts.milestonesInProblems !== false) {
        diagnostics.push({ line: i, start: firstNonWs, end: line.length, severity: SEVERITY.info,
          message: `✓ Converged: ${text}`, code: 'hfss-converge' });
      }
      symbols.push({ name: '✓ Converged', detail: text, line: i, kind: 'milestone' });
      // An explicit [error]/[warning] tag on the same line is still reported.
      if (!tag || tag[1].toLowerCase() === 'info') flagged = true;
    }

    if (tag && !(conv && tag[1].toLowerCase() === 'info')) {
      const kind = tag[1].toLowerCase();
      const msg = tag[2].trim() || `[${kind}]`;
      if (kind === 'error') { push(i, firstNonWs, line.length, SEVERITY.error, msg, 'hfss-error'); flagged = true; }
      else if (kind === 'warning') { push(i, firstNonWs, line.length, SEVERITY.warning, msg, 'hfss-warning'); flagged = true; }
      else if (opts.reportInfo && !conv) { push(i, firstNonWs, line.length, SEVERITY.info, msg, 'hfss-info'); }
    }
    if (tag && /normal completion/i.test(line)) summary.completed = true;

    if (!flagged) {
      const e = errRes.find(r => r.test(line));
      if (e) { push(i, firstNonWs, line.length, SEVERITY.error, line.trim(), 'hfss-pattern-error'); flagged = true; }
    }
    if (!flagged && !conv) {
      const w = warnRes.find(r => r.test(line));
      if (w) push(i, firstNonWs, line.length, SEVERITY.warning, line.trim(), 'hfss-pattern-warning');
    }

    for (const p of findPaths(line)) paths.push({ ...p, line: i });

    // Outline: batch run markers
    const b = BATCH_RE.exec(line);
    if (b) symbols.push({ name: `${b[1]} Batch Run`, detail: b[2].trim(), line: i, kind: 'event' });

    // Outline: designs
    const d = DESIGN_RE.exec(line);
    if (d) {
      const key = `${d[1]}/${d[2]}`;
      if (!designsSeen.has(key)) {
        designsSeen.add(key);
        symbols.push({ name: `${d[1]} › ${d[2]}`, detail: d[3] || '', line: i, kind: 'class' });
      }
    }

    // Adaptive passes and Delta S
    const p = conv ? null : PASS_RE.exec(line);
    if (p) {
      currentPassLine = i;
      lastPass = { line: i, pass: Number(p[1]), deltaS: null };
      summary.passes = Math.max(summary.passes, lastPass.pass);
      symbols.push({ name: `Adaptive Pass ${p[1]}`, detail: '', line: i, kind: 'number' });
    }
    const ds = DELTA_RE.exec(line);
    if (ds && lastPass) {
      lastPass.deltaS = Number(ds[1]);
      lastPass.deltaLine = i;
      const sym = symbols.slice().reverse().find(s => s.line === currentPassLine);
      if (sym) sym.detail = `ΔS = ${ds[1]}`;
    }
  });

  if (opts.maxDeltaS != null && lastPass && lastPass.deltaS != null && lastPass.deltaS > opts.maxDeltaS) {
    const ln = lastPass.deltaLine;
    push(ln, Math.max(0, lines[ln].search(/\S/)), lines[ln].length, SEVERITY.warning,
      `Final adaptive pass ${lastPass.pass} has Max Mag. Delta S = ${lastPass.deltaS}, above the target ${opts.maxDeltaS}.`,
      'hfss-delta-s');
  }

  summary.paths = paths.length;
  return { diagnostics, symbols, paths, milestones, summary };
}

module.exports = { analyze, findPaths, SEVERITY };
