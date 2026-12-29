// Path classification — no VS Code dependency, so it can be unit-tested with plain Node.
'use strict';

const norm = s => s.replace(/\\/g, '/').toLowerCase();

/**
 * Decide whether a path from the log can be checked on this machine.
 *
 * @param {string} p          path as written in the log
 * @param {object} opts
 * @param {Object<string,string>} [opts.mappings]   remote prefix -> local prefix
 * @param {string[]} [opts.remotePrefixes]          prefixes that only exist on the HPC
 * @param {string}  [opts.platform]                 process.platform (for tests)
 * @returns {{kind:'local'|'mapped'|'remote', localPath:string|null, rule:string}}
 */
function classify(p, opts = {}) {
  const platform = opts.platform || process.platform;
  const isWin = platform === 'win32';
  const np = norm(p);

  // 1. Explicit mappings win (longest prefix first).
  const maps = Object.entries(opts.mappings || {}).sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of maps) {
    if (from && np.startsWith(norm(from))) {
      let rest = p.slice(from.length);
      const sep = isWin ? '\\' : '/';
      rest = rest.replace(/[\\/]/g, sep);
      let base = to;
      if (base && !/[\\/]$/.test(base) && rest && !/^[\\/]/.test(rest)) base += sep;
      return { kind: 'mapped', localPath: base + rest, rule: `mapping "${from}" → "${to}"` };
    }
  }

  // 2. Prefixes the user has declared HPC-only.
  for (const pre of opts.remotePrefixes || []) {
    if (pre && np.startsWith(norm(pre))) return { kind: 'remote', localPath: null, rule: `remote prefix "${pre}"` };
  }

  // 3. Paths that can't exist on this OS.
  if (isWin && p.startsWith('/')) return { kind: 'remote', localPath: null, rule: 'Linux path on Windows' };
  if (!isWin && /^[A-Za-z]:[\\/]/.test(p)) return { kind: 'remote', localPath: null, rule: 'Windows path on this OS' };

  return { kind: 'local', localPath: p, rule: '' };
}

module.exports = { classify };
