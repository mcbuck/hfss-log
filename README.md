# HFSS Log Highlighter & Linter

A VS Code extension for Ansys HFSS / Electronics Desktop simulation logs.

## Features

- **Syntax highlighting**: `[error]` / `[warning]` / `[info]` tags, project and design names, solution type, Setup/Sweep names, adaptive passes, *Max Mag. Delta S*, success and failure phrases, times and dates, file paths, and numbers with units (GHz, GB, mm…).
- **File paths stand out**: every file and folder path (Windows drive paths with spaces, UNC `\\server\share` paths, quoted paths, and Linux paths) gets its own color, background and underline, whatever theme you use. Each path is also marked in the scrollbar.
  - **Ctrl/Cmd+click** a path: files open in the editor, and folders or binary files such as `.aedt` are revealed in Explorer/Finder.
  - **Remote / HPC paths** (for example `/scratch/...` in a log you're reading on Windows) get a dotted underline, an "HPC" tag and no warning. Ctrl/Cmd+click copies them. You can declare HPC-only prefixes such as `D:\\HPCjobs\\`, or map HPC prefixes to a share you can reach locally (see below).
  - Paths that *should* be local but **don't exist** get a wavy underline and a "⚠ not found" note.
  - Existence checks run in the background with a time limit, so unreachable network shares never freeze the editor.
  - **HFSS: Show All Paths in Log** (`Ctrl+Alt+P`, or the folder button in the editor title bar) lists every unique path with its line numbers. Select one to jump to it, or use the buttons to open or copy it. **HFSS: Copy All Paths in Log** copies them all.
  - The Outline view has a **Paths** group.
- **Convergence milestones**: any line containing `[CONVERGE]` is marked as a success, with a green line background and left border, a bold green `[CONVERGE]` tag, a ✓ next to the line number, and green marks in the scrollbar. Milestones also appear in the Outline as "✓ Converged", in the Problems panel as Information entries, and as a count in the status bar. They are never flagged as warnings or errors, even if the text contains words like "converge".
- **Lint / Problems panel**: `[error]` and `[warning]` lines, plus built-in patterns such as *did not converge*, *execution error*, *out of memory*, license errors, non-passive or non-causal results, and the maximum-pass limit.
- **Convergence check** (optional): set `hfssLog.convergence.maxDeltaS` (for example `0.02`) to flag a final adaptive pass whose ΔS is above that target.
- **Outline / breadcrumbs** (Ctrl+Shift+O): batch start and stop, each Project › Design, and each adaptive pass with its ΔS.
- **Status bar**: error, warning, milestone and path counts, the highest pass number, and whether a "Normal completion" line was found.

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
| `hfssLog.milestones.highlight` | `true` | Green highlighting and gutter ✓ for `[CONVERGE]` lines |
| `hfssLog.milestones.showInProblems` | `true` | List milestones in the Problems panel |
| `hfssLog.milestones.color` | `#3FB950` | Milestone accent color |
| `hfssLog.milestones.background` | `rgba(63,185,80,0.14)` | Milestone line background (empty string for none) |
| `hfssLog.paths.highlight` | `true` | Theme-independent path highlighting |
| `hfssLog.paths.color` | `#3FB6E8` | Path text color |
| `hfssLog.paths.background` | `rgba(63,182,232,0.12)` | Path background (empty string for none) |
| `hfssLog.paths.markMissing` | `true` | Flag local paths that don't exist (remote paths are never flagged) |
| `hfssLog.paths.remotePrefixes` | `[]` | Prefixes that exist only on the HPC |
| `hfssLog.paths.mappings` | `{}` | Remote prefix → local location, so Ctrl+click can open it |
| `hfssLog.paths.remoteLabel` | `"HPC"` | Label after remote paths (empty string to hide) |

## HPC / remote logs

Logs written on an HPC cluster refer to paths on the cluster's own file system. Every path is still highlighted, and how it's treated depends on where it lives:

| Path in the log | Shown as |
|---|---|
| Exists on this machine | solid underline, Ctrl+click opens it |
| Linux path viewed on Windows, or a declared remote prefix | dotted underline, no warning, Ctrl+click copies it |
| Mapped prefix that is reachable | solid underline, Ctrl+click opens the local copy |
| Should be local but missing | wavy underline + "⚠ not found" |

Example `settings.json` for a Windows desktop reading logs from a Linux cluster whose `/scratch` is shared over SMB:

```json
"hfssLog.paths.mappings": {
  "/scratch/": "\\\\hpc-fs\\scratch\\"
},
"hfssLog.paths.remotePrefixes": ["/tmp/", "/local/"]
```

If the cluster runs Windows with its own local drives, list those drive paths in `remotePrefixes` (for example `"D:\\HPCjobs\\"`). Put these settings in the workspace's `.vscode/settings.json` to share them with your team.

### Viewing logs directly on the HPC (Remote-SSH)

If you open a log on the cluster with VS Code's **Remote - SSH** extension, this extension runs on the cluster. That means `/scratch/...` paths are checked for real and can be opened.

1. Connect to the HPC with Remote-SSH.
2. Install the extension *on the host*: in the Extensions view, click **…** → **Install from VSIX…** and pick `hfss-log.vsix`. VS Code installs it into the SSH host. Alternatively, if it's already installed locally, click **Install in SSH: \<host\>** on its entry.
3. Open a log. On the cluster:
   - Text files (logs, `.s2p`, `.csv`, …) open in the editor.
   - Folders and binary files inside your open workspace folder are revealed in VS Code's Explorer.
   - Folders outside it offer **Open Folder in New Window** or **Copy Path**, since the cluster has no desktop file manager.
   - Windows paths in the log (from the desktop that submitted the job) are tagged **HPC**-style as remote, because they can't be reached from the cluster.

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
