'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { analyze, SEVERITY } = require('./analyzer');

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
  number: vscode.SymbolKind.Number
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
    markMissing: c.get('paths.markMissing', true)
  };
}

function exists(p) {
  try { return fs.existsSync(p.replace(/[\\/]$/, '') || p); } catch (_) { return false; }
}

function activate(context) {
  const collection = vscode.languages.createDiagnosticCollection(LANG);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'workbench.actions.view.problems';
  context.subscriptions.push(collection, status);

  const results = new Map();   // uri -> analysis result
  const timers = new Map();
  let pathDeco, missingDeco;

  function makeDecorations() {
    if (pathDeco) pathDeco.dispose();
    if (missingDeco) missingDeco.dispose();
    const c = config();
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
    context.subscriptions.push(pathDeco, missingDeco);
  }
  makeDecorations();

  function decorate(editor) {
    if (!editor || editor.document.languageId !== LANG) return;
    const r = results.get(editor.document.uri.toString());
    const c = config();
    if (!r || !c.pathHighlight) {
      editor.setDecorations(pathDeco, []);
      editor.setDecorations(missingDeco, []);
      return;
    }
    const found = [], missing = [];
    for (const p of r.paths) {
      const range = new vscode.Range(p.line, p.start, p.line, p.end);
      const opt = { range, hoverMessage: new vscode.MarkdownString(
        `**${p.isDir ? 'Folder' : 'File'}:** \`${p.path}\`\n\nCtrl/Cmd+click to open`) };
      (c.markMissing && !exists(p.path) ? missing : found).push(opt);
    }
    editor.setDecorations(pathDeco, found);
    editor.setDecorations(missingDeco, missing);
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
    status.text = `HFSS: $(error) ${s.errors}  $(warning) ${s.warnings}  passes ${s.passes}  $(folder) ${s.paths}  ${done}`;
    status.tooltip = 'HFSS log summary — click to open Problems. Run "HFSS: Show All Paths" to list paths.';
    status.show();
  }

  async function openPath(p) {
    const clean = p.replace(/[\\/]$/, '');
    if (!exists(clean)) {
      const pick = await vscode.window.showWarningMessage(`Path not found on this machine: ${p}`, 'Copy Path');
      if (pick) vscode.env.clipboard.writeText(p);
      return;
    }
    const uri = vscode.Uri.file(clean);
    const isDir = fs.statSync(clean).isDirectory();
    if (isDir || BINARY_EXT.test(clean)) {
      vscode.commands.executeCommand('revealFileInOS', uri);
    } else {
      vscode.window.showTextDocument(uri, { preview: true });
    }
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
    const items = [...seen.values()].map(p => ({
      label: `${p.isDir ? '$(folder)' : '$(file)'} ${p.path}`,
      description: exists(p.path) ? '' : 'not found',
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
