# HFSS Log Highlighter & Linter

A VS Code extension for Ansys HFSS / Electronics Desktop simulation logs.

## Features

- **Syntax highlighting**: `[error]` / `[warning]` / `[info]` tags, project and design names, solution type, Setup/Sweep names, adaptive passes, *Max Mag. Delta S*, success and failure phrases, times and dates, file paths, and numbers with units (GHz, GB, mm…).
- **File paths stand out**: every file and folder path (Windows drive paths with spaces, UNC `\\server\share` paths, quoted paths, and Linux paths) gets its own color, background and underline, whatever theme you use. Each path is also marked in the scrollbar.
  - **Ctrl/Cmd+click** a path: files open in the editor, and folders or binary files such as `.aedt` are revealed in Explorer/Finder.
  - Paths that **don't exist** on this machine get a wavy underline and a "⚠ not found" note.
  - **HFSS: Show All Paths in Log** (`Ctrl+Alt+P`, or the folder button in the editor title bar) lists every unique path with its line numbers. Select one to jump to it, or use the buttons to open or copy it. **HFSS: Copy All Paths in Log** copies them all.
  - The Outline view has a **Paths** group.
- **Lint / Problems panel**: `[error]` and `[warning]` lines, plus built-in patterns such as *did not converge*, *execution error*, *out of memory*, license errors, non-passive or non-causal results, and the maximum-pass limit.
- **Convergence check** (optional): set `hfssLog.convergence.maxDeltaS` (for example `0.02`) to flag a final adaptive pass whose ΔS is above that target.
- **Outline / breadcrumbs** (Ctrl+Shift+O): batch start and stop, each Project › Design, and each adaptive pass with its ΔS.
- **Status bar**: error, warning and path counts, the highest pass number, and whether a "Normal completion" line was found.

## Install

```
code --install-extension hfss-log.vsix
```

You can also open the Extensions view, click **…**, and choose **Install from VSIX…**.

## Which files it opens automatically

- Files ending in `.hfsslog`
- Files whose first line starts with "Ansys Electronics Desktop" or an `[info]`/`[warning]`/`[error]` tag
- `*.log` files inside `*.aedt.batchinfo/` folders

To use it for all your HFSS `.log` files, add this to `settings.json`:

```json
"files.associations": {
  "**/sims/**/*.log": "hfss-log"
}
```

Or click the language name in the status bar and pick **HFSS Log**.

## Settings

| Setting | Default | Purpose |
|---|---|---|
| `hfssLog.diagnostics.enable` | `true` | Turn diagnostics on or off |
| `hfssLog.diagnostics.reportInfo` | `false` | Also list `[info]` lines |
| `hfssLog.convergence.maxDeltaS` | `null` | ΔS target for the final pass |
| `hfssLog.customErrorPatterns` | `[]` | Extra regexes to treat as errors |
| `hfssLog.customWarningPatterns` | `[]` | Extra regexes to treat as warnings |
| `hfssLog.paths.highlight` | `true` | Theme-independent path highlighting |
| `hfssLog.paths.color` | `#3FB6E8` | Path text color |
| `hfssLog.paths.background` | `rgba(63,182,232,0.12)` | Path background (empty string for none) |
| `hfssLog.paths.markMissing` | `true` | Flag paths that don't exist on this machine |

## Customizing colors

Every token has a scope ending in `.hfss`, so you can recolor tokens in `settings.json`:

```json
"editor.tokenColorCustomizations": {
  "textMateRules": [
    { "scope": "variable.other.convergence.hfss", "settings": { "foreground": "#C586C0", "fontStyle": "bold" } },
    { "scope": "markup.error.message.hfss", "settings": { "foreground": "#F14C4C" } }
  ]
}
```

Run **Developer: Inspect Editor Tokens and Scopes** to see the scope under the cursor.

## Editing the extension

- Grammar: `syntaxes/hfss-log.tmLanguage.json`
- Diagnostics and outline logic: `analyzer.js` (plain Node, no VS Code dependency)
- To test the grammar: `npm i vscode-textmate vscode-oniguruma && node test/grammar-test.js sample/example.hfsslog`
- To rebuild: `npx @vscode/vsce package -o hfss-log.vsix`
