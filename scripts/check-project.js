const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const roots = ['api', 'lib', 'scripts'];
const files = [];

function walk(directory) {
  if (!fs.existsSync(directory)) return;
  fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(target);
    else if (entry.isFile() && target.endsWith('.js')) files.push(target);
  });
}

roots.forEach(walk);
files.forEach((file) => execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' }));

// 本地 Node 服务没有 Serverless Function 数量上限；门禁改为阻止已删除的
// Vercel KV / 旧存储兜底重新混进服务端代码。
const banned = [
  /require\(['"]@vercel\//,
  /RONGMAP_LEGACY_MODE/,
  /locations-storage/,
  /store\.(getMeta|saveMeta)\(/
];
const checker = path.join('scripts', 'check-project.js');
const stale = files.filter((file) => file !== checker && banned.some((pattern) => pattern.test(fs.readFileSync(file, 'utf8'))));
if (stale.length) throw new Error(`服务端代码仍引用已移除的 Vercel KV / 旧存储兜底: ${stale.join(', ')}`);

const apiHandlers = [];
function collectApiHandlers(directory) {
  if (!fs.existsSync(directory)) return;
  fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) collectApiHandlers(target);
    else if (entry.isFile() && target.endsWith('.js')) apiHandlers.push(target);
  });
}
collectApiHandlers('api');

execFileSync(process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build'], { stdio: 'inherit' });
console.log(`Checked ${files.length} server/script files, ${apiHandlers.length} API handlers and the Vite production build.`);
