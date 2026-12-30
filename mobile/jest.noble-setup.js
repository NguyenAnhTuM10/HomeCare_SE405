/**
 * @noble 2.x chỉ có ESM, jest (không bật vm modules) không nạp được. Trước khi chạy test, đổi các gói này sang
 * CommonJS vào `node_modules/.cache`; `moduleNameMapper` trong jest.config.js trỏ tới bản đó.
 */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const out = path.join(__dirname, 'node_modules', '.cache', 'noble-cjs');
const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 };

function convert(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'src' && entry.name !== 'node_modules') convert(source, target);
    } else if (entry.name.endsWith('.js')) {
      const code = fs.readFileSync(source, 'utf8');
      fs.writeFileSync(target, ts.transpileModule(code, { compilerOptions }).outputText);
    }
  }
}

module.exports = async () => {
  for (const name of ['ciphers', 'curves', 'hashes'])
    convert(path.join(__dirname, 'node_modules', '@noble', name), path.join(out, name));
  fs.writeFileSync(path.join(out, 'package.json'), '{"type":"commonjs"}');
};
