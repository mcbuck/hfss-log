'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { analyze, SEVERITY } = require('./analyzer');
const { classify } = require('./paths');

const LANG = 'hfss-log';

const SEV_MAP = {
  [SEVERITY.error]: vscode.DiagnosticSeverity.Error,
  [SEVERITY.warning]: vscode.DiagnosticSeverity.Warning,
  [SEVERITY.info]: vscode.DiagnosticSeverity.Information,
  [SEVERITY.hint]: vscode.DiagnosticSeverity.Hint
};

const KIND_MAP = {
  event: vscode.SymbolKind.Event,
  class: vscode.SymbolKind.Class,
  number: vscode.SymbolKind.Number,
  milestone: vscode.SymbolKind.Event
};

// Files VS Code can't usefully open as text; reveal them in Explorer/Finder instead.
const BINARY_EXT = /\.(aedt|aedtz|aedtresults|exe|dll|so|lock|sab|sat|step|stp|x_t|gds|odb\+\+|tgz|zip|7z|png|jpe?g|bmp|pdf)$/i;

function config() {
  const c = vscode.workspace.getConfiguration('hfssLog');
  return {
    enable: c.get('diagnostics.enable', true),
    reportInfo: c.get('diagnostics.reportInfo', false),
    maxDeltaS: c.get('convergence.maxDeltaS', null),
    customErrorPatterns: c.get('customErrorPatterns', []),
    customWarningPatterns: c.get('customWarningPatterns', []),
    pathHighlight: c.get('paths.highlight', true),
    pathColor: c.get('paths.color', '#3FB6E8'),
    pathBackground: c.get('paths.background', 'rgba(63,182,232,0.12)'),
    markMissing: c.get('paths.markMissing', true),
    remotePrefixes: c.get('paths.remotePrefixes', []),
    mappings: c.get('paths.mappings', {}),
    remoteLabel: c.get('paths.remoteLabel', 'HPC'),
    milestoneHighlight: c.get('milestones.highlight', true),
    milestonesInProblems: c.get('milestones.showInProblems', true),
    milestoneColor: c.get('milestones.color', '#3FB950'),
    milestoneBackground: c.get('milestones.background', 'rgba(63,185,80,0.14)')
  };
}

// ---- Non-blocking existence checks ---------------------------------------
// fs.existsSync on an unreachable network share can stall for many seconds,
// so checks are async, time-limited and cached.
const CHECK_TIMEOUT_MS = 1500;
const CACHE_TTL_MS = 60000;
const existCache = new Map(); // path -> {state:'yes'|'no'|'unknown'|'pending', t}

function stripSlash(p) { return p.replace(/[\\/]$/, '') || p; }

function existsState(p, onDone) {
  const key = stripSlash(p);
  const hit = existCache.get(key);
  if (hit && (hit.state === 'pending' || Date.now() - hit.t < CACHE_TTL_MS)) return hit.state;
  existCache.set(key, { state: 'pending', t: Date.now() });
  let settled = false;
  const finish = state => {
    if (settled) return;
    settled = true;
    existCache.set(key, { state, t: Date.now() });
    onDone && onDone();
  };
  setTimeout(() => finish('unknown'), CHECK_TIMEOUT_MS);
  fs.promises.access(key).then(() => finish('yes'), () => finish('no'));
  return 'pending';
}

function existsNow(p) {
  return fs.promises.access(stripSlash(p)).then(() => true, () => false);
}

function activate(context) {
  const collection = vscode.languages.createDiagnosticCollection(LANG);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'workbench.actions.view.problems';
  context.subscriptions.push(collection, status);

  const results = new Map();   // uri -> analysis result
  const timers = new Map();
  let pathDeco, missingDeco, remoteDeco, convLineDeco, convTagDeco;

  function makeDecorations() {
    if (pathDeco) pathDeco.dispose();
    if (missingDeco) missingDeco.dispose();
    if (remoteDeco) remoteDeco.dispose();
    if (convLineDeco) convLineDeco.dispose();
    if (convTagDeco) convTagDeco.dispose();
    const c = config();
    convLineDeco = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: c.milestoneBackground,
      borderWidth: '0 0 0 3px',
      borderStyle: 'solid',
      borderColor: c.milestoneColor,
      gutterIconPath: context.asAbsolutePath('media/converge.svg'),
      gutterIconSize: '80%',
      overviewRulerColor: c.milestoneColor,
      overviewRulerLane: vscode.OverviewRulerLane.Right
    });
    convTagDeco = vscode.window.createTextEditorDecorationType({
      color: c.milestoneColor,
      fontWeight: 'bold'
    });
    pathDeco = vscode.window.createTextEditorDecorationType({
      color: c.pathColor,
      backgroundColor: c.pathBackground,
      textDecoration: 'underline',
      borderRadius: '2px',
      overviewRulerColor: c.pathColor,
      overviewRulerLane: vscode.OverviewRulerLane.Left
    });
    missingDeco = vscode.window.createTextEditorDecorationType({
      color: c.pathColor,
      backgroundColor: c.pathBackground,
      textDecoration: 'underline wavy',
      borderRadius: '2px',
      overviewRulerColor: c.pathColor,
      overviewRulerLane: vscode.OverviewRulerLane.Left,
      after: { contentText: ' ⚠ not found', color: new vscode.ThemeColor('editorWarning.foreground'), fontStyle: 'italic' }
    });
    remoteDeco = vscode.window.createTextEditorDecorationType({
      color: c.pathColor,
      backgroundColor: c.pathBackground,
      textDecoration: 'underline dotted',
      borderRadius: '2px',
      overviewRulerColor: c.pathColor,
      overviewRulerLane: vscode.OverviewRulerLane.Left,
      after: c.remoteLabel ? { contentText: ` ${c.remoteLabel}`, color: new vscode.ThemeColor('descriptionForeground'), fontStyle: 'italic' } : undefined
    });
    context.subscriptions.push(pathDeco, missingDeco, remoteDeco, convLineDeco, convTagDeco);
  }
  makeDecorations();

  function decorate(editor) {
    if (!editor || editor.document.languageId !== LANG) return;
    const r = results.get(editor.document.uri.toString());
    const c = config();
    if (r && c.milestoneHighlight) {
      editor.setDecorations(convLineDeco, r.milestones.map(m => ({
        range: new vscode.Range(m.line, 0, m.line, 0),
        hoverMessage: new vscode.MarkdownString(`$(pass-filled) **Convergence milestone**\n\n${m.text}`, true)
      })));
      editor.setDecorations(convTagDeco, r.milestones.map(m => new vscode.Range(m.line, m.tagStart, m.line, m.tagEnd)));
    } else {
      editor.setDecorations(convLineDeco, []);
      editor.setDecorations(convTagDeco, []);
    }
    if (!r || !c.pathHighlight) {
      editor.setDecorations(pathDeco, []);
      editor.setDecorations(missingDeco, []);
      editor.setDecorations(remoteDeco, []);
      return;
    }
    const found = [], missing = [], remote = [];
    const redo = () => decorate(editor);
    for (const p of r.paths) {
      const range = new vscode.Range(p.line, p.start, p.line, p.end);
      const cls = classify(p.path, c);
      const kindWord = p.isDir ? 'Folder' : 'File';
      let state = cls.kind === 'remote' ? 'remote' : existsState(cls.localPath, redo);
      // A mapped path we can't reach is treated as remote, not as missing.
      if (cls.kind === 'mapped' && state !== 'yes') state = 'remote';
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`**${kindWord}:** \`${p.path}\`\n\n`);
      if (cls.kind === 'mapped') md.appendMarkdown(`**Local:** \`${cls.localPath}\` _(${cls.rule})_\n\n`);
      if (state === 'remote') md.appendMarkdown(`$(cloud) Remote/HPC path — ${cls.rule || 'not reachable from here'}. Ctrl/Cmd+click copies it.`);
      else if (state === 'no') md.appendMarkdown('$(warning) Not found on this machine. Ctrl/Cmd+click copies it.');
      else md.appendMarkdown('Ctrl/Cmd+click to open');
      md.supportThemeIcons = true;
      const opt = { range, hoverMessage: md };
      if (state === 'remote' || state === 'unknown') remote.push(opt);
      else if (state === 'no' && c.markMissing) missing.push(opt);
      else found.push(opt);
    }
    editor.setDecorations(pathDeco, found);
    editor.setDecorations(missingDeco, missing);
    editor.setDecorations(remoteDeco, remote);
  }

  function refresh(doc) {
    if (doc.languageId !== LANG) return;
    const c = config();
    const r = analyze(doc.getText(), c);
    results.set(doc.uri.toString(), r);
    if (c.enable) {
      collection.set(doc.uri, r.diagnostics.map(d => {
        const diag = new vscode.Diagnostic(
          new vscode.Range(d.line, d.start, d.line, d.end), d.message, SEV_MAP[d.severity]);
        diag.source = 'HFSS';
        diag.code = d.code;
        return diag;
      }));
    } else {
      collection.delete(doc.uri);
    }
    vscode.window.visibleTextEditors.filter(e => e.document === doc).forEach(decorate);
    updateStatus();
  }

  function schedule(doc) {
    if (doc.languageId !== LANG) return;
    const key = doc.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => refresh(doc), 300));
  }

  function updateStatus() {
    const ed = vscode.window.activeTextEditor;
    const r = ed && ed.document.languageId === LANG && results.get(ed.document.uri.toString());
    if (!r) { status.hide(); return; }
    const s = r.summary;
    const done = s.completed ? '$(check) completed' : '$(question) no completion line';
    status.text = `HFSS: $(error) ${s.errors}  $(warning) ${s.warnings}  $(pass) ${s.milestones}  passes ${s.passes}  $(folder) ${s.paths}  ${done}`;
    status.tooltip = 'HFSS log summary — click to open Problems. Run "HFSS: Show All Paths" to list paths.';
    status.show();
  }

  async function openPath(p) {
    const cls = classify(p, config());
    const target = cls.localPath ? stripSlash(cls.localPath) : null;
    if (!target || !(await existsNow(target))) {
      await vscode.env.clipboard.writeText(p);
      const why = cls.kind === 'remote' ? 'Remote/HPC path' : cls.kind === 'mapped' ? `Mapped path not reachable (${target})` : 'Not found on this machine';
      vscode.window.setStatusBarMessage(`$(clippy) ${why} — copied to clipboard`, 4000);
      return;
    }
    const uri = vscode.Uri.file(target);
    const isDir = (await fs.promises.stat(target)).isDirectory();
    const binary = !isDir && BINARY_EXT.test(target);

    if (!isDir && !binary) {
      vscode.window.showTextDocument(uri, { preview: true });
      return;
    }

    // Local session: Explorer/Finder. Remote-SSH session: there is no OS file
    // manager on the cluster, so use VS Code's own Explorer or copy the path.
    if (!vscode.env.remoteName) {
      vscode.commands.executeCommand('revealFileInOS', uri);
      return;
    }
    if (vscode.workspace.getWorkspaceFolder(uri)) {
      vscode.commands.executeCommand('revealInExplorer', uri);
      return;
    }
    const choice = await vscode.window.showInformationMessage(
      `${isDir ? 'Folder' : 'File'} on ${vscode.env.remoteName === 'ssh-remote' ? 'the HPC' : 'the remote host'}: ${target}`,
      ...(isDir ? ['Open Folder in New Window'] : []), 'Copy Path');
    if (choice === 'Copy Path') vscode.env.clipboard.writeText(target);
    else if (choice) vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
  }

  async function showAllPaths() {
    const ed = vscode.window.activeTextEditor;
    if (!ed || ed.document.languageId !== LANG) {
      vscode.window.showInformationMessage('Open an HFSS log first.');
      return;
    }
    const r = results.get(ed.document.uri.toString()) || analyze(ed.document.getText(), config());
    if (!r.paths.length) { vscode.window.showInformationMessage('No file paths found in this log.'); return; }
    const seen = new Map();
    for (const p of r.paths) {
      if (!seen.has(p.path)) seen.set(p.path, { ...p, lines: [] });
      seen.get(p.path).lines.push(p.line + 1);
    }
    const c = config();
    const describe = pp => {
      const cls = classify(pp, c);
      if (cls.kind === 'remote') return '$(cloud) HPC';
      const st = existCache.get(stripSlash(cls.localPath));
      if (cls.kind === 'mapped') return st && st.state === 'yes' ? '$(link) mapped' : '$(cloud) HPC (mapped, not reachable)';
      return st && st.state === 'no' ? '$(warning) not found' : '';
    };
    const items = [...seen.values()].map(p => ({
      label: `${p.isDir ? '$(folder)' : '$(file)'} ${p.path}`,
      description: describe(p.path),
      detail: `line ${p.lines.join(', ')}`,
      p,
      buttons: [
        { iconPath: new vscode.ThemeIcon('go-to-file'), tooltip: 'Open / reveal' },
        { iconPath: new vscode.ThemeIcon('copy'), tooltip: 'Copy path' }
      ]
    }));
    const qp = vscode.window.createQuickPick();
    qp.title = `Paths in ${path.basename(ed.document.fileName)} (${items.length})`;
    qp.placeholder = 'Select to jump to the line; use the buttons to open or copy';
    qp.matchOnDetail = true;
    qp.items = items;
    qp.onDidTriggerItemButton(e => {
      if (e.button.tooltip === 'Copy path') { vscode.env.clipboard.writeText(e.item.p.path); vscode.window.setStatusBarMessage('Path copied', 2000); }
      else openPath(e.item.p.path);
    });
    qp.onDidAccept(() => {
      const it = qp.selectedItems[0];
      if (it) {
        const pos = new vscode.Position(it.p.line, it.p.start);
        ed.selection = new vscode.Selection(pos, new vscode.Position(it.p.line, it.p.end));
        ed.revealRange(ed.selection, vscode.TextEditorRevealType.InCenter);
      }
      qp.hide();
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
  }

  async function copyAllPaths() {
    const ed = vscode.window.activeTextEditor;
    if (!ed || ed.document.languageId !== LANG) return;
    const r = results.get(ed.document.uri.toString()) || analyze(ed.document.getText(), config());
    const unique = [...new Set(r.paths.map(p => p.path))];
    await vscode.env.clipboard.writeText(unique.join('\n'));
    vscode.window.showInformationMessage(`Copied ${unique.length} path(s) to the clipboard.`);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('hfssLog.openPath', openPath),
    vscode.commands.registerCommand('hfssLog.showAllPaths', showAllPaths),
    vscode.commands.registerCommand('hfssLog.copyAllPaths', copyAllPaths),

    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument(e => schedule(e.document)),
    vscode.workspace.onDidCloseTextDocument(doc => { collection.delete(doc.uri); results.delete(doc.uri.toString()); }),
    vscode.window.onDidChangeActiveTextEditor(ed => { if (ed) decorate(ed); updateStatus(); }),
    vscode.window.onDidChangeVisibleTextEditors(eds => eds.forEach(decorate)),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (!e.affectsConfiguration('hfssLog')) return;
      makeDecorations();
      vscode.workspace.textDocuments.forEach(refresh);
    }),

    // Ctrl/Cmd+click on any path
    vscode.languages.registerDocumentLinkProvider({ language: LANG }, {
      provideDocumentLinks(doc) {
        const r = results.get(doc.uri.toString()) || analyze(doc.getText(), {});
        return r.paths.map(p => {
          const link = new vscode.DocumentLink(
            new vscode.Range(p.line, p.start, p.line, p.end),
            vscode.Uri.parse(`command:hfssLog.openPath?${encodeURIComponent(JSON.stringify([p.path]))}`));
          link.tooltip = p.isDir ? 'Reveal folder' : 'Open file';
          return link;
        });
      }
    }),

    // Outline: events/designs/passes, plus a "Paths" group
    vscode.languages.registerDocumentSymbolProvider({ language: LANG }, {
      provideDocumentSymbols(doc) {
        const r = analyze(doc.getText(), {});
        const syms = r.symbols.map(s => {
          const range = doc.lineAt(s.line).range;
          return new vscode.DocumentSymbol(s.name, s.detail, KIND_MAP[s.kind] || vscode.SymbolKind.String, range, range);
        });
        if (r.paths.length) {
          const first = doc.lineAt(r.paths[0].line).range;
          const last = doc.lineAt(r.paths[r.paths.length - 1].line).range;
          const group = new vscode.DocumentSymbol(`Paths (${r.paths.length})`, '',
            vscode.SymbolKind.Package, first.union(last), first);
          group.children = r.paths.map(p => {
            const sel = new vscode.Range(p.line, p.start, p.line, p.end);
            return new vscode.DocumentSymbol(p.path, `line ${p.line + 1}`,
              p.isDir ? vscode.SymbolKind.Module : vscode.SymbolKind.File, doc.lineAt(p.line).range, sel);
          });
          syms.push(group);
        }
        return syms;
      }
    })
  );

  vscode.workspace.textDocuments.forEach(refresh);
}

function deactivate() {}

module.exports = { activate, deactivate };
