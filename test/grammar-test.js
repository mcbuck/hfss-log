// Tokenizes the sample log with the real TextMate engine VS Code uses, and prints scopes.
const fs = require('fs');
const path = require('path');
const vsctm = require('vscode-textmate');
const oniguruma = require('vscode-oniguruma');

const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer;
const onigLib = oniguruma.loadWASM(wasm).then(() => ({
  createOnigScanner: p => new oniguruma.OnigScanner(p),
  createOnigString: s => new oniguruma.OnigString(s)
}));

const registry = new vsctm.Registry({
  onigLib,
  loadGrammar: async () => vsctm.parseRawGrammar(
    fs.readFileSync(path.join(__dirname, '../syntaxes/hfss-log.tmLanguage.json'), 'utf8'), 'g.json')
});

registry.loadGrammar('text.log.hfss').then(g => {
  const lines = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/);
  let stack = vsctm.INITIAL;
  lines.forEach((line, i) => {
    const r = g.tokenizeLine(line, stack);
    stack = r.ruleStack;
    const toks = r.tokens
      .filter(t => t.scopes.length > 1 && line.slice(t.startIndex, t.endIndex).trim())
      .map(t => `${JSON.stringify(line.slice(t.startIndex, t.endIndex))}→${t.scopes[t.scopes.length - 1].replace('.hfss', '')}`);
    console.log(`${i + 1}: ${toks.join('  ')}`);
  });
});
