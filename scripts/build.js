'use strict';
/* Reforço Prof. Igor — build estático.
 * Copia index.html, css/, js/, assets/ e sw.js para dist/,
 * limpando dist/ antes e mantendo caminhos relativos.
 * Uso: npm run build
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) copyFile(s, d);
  }
}

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

copyFile(path.join(root, 'index.html'), path.join(dist, 'index.html'));
copyFile(path.join(root, 'sw.js'), path.join(dist, 'sw.js'));
copyDir(path.join(root, 'css'), path.join(dist, 'css'));
copyDir(path.join(root, 'js'), path.join(dist, 'js'));
copyDir(path.join(root, 'assets'), path.join(dist, 'assets'));

// Evita o Jekyll no GitHub Pages.
fs.writeFileSync(path.join(dist, '.nojekyll'), '');

console.log('Build concluído em dist/');
console.log('Arquivos:');
(function list(dir, prefix) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) list(p, prefix + entry.name + '/');
    else console.log('  ' + prefix + entry.name);
  }
})(dist, '');
