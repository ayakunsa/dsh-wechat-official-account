/**
 * 发布前一致性校验（npm run check / prepublishOnly）。
 * 防止 1.0.1 那类「package.json 与 client.js / cordis.patch.yml 标识符不同步」
 * 导致发布版凭据保险箱选取能力失效的问题复发。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(resolve(root, p), 'utf8');
const files = ['package.json', 'client.js', 'cordis.patch.yml', 'index.js', 'wechat-api.js', 'README.md'];

const errors = [];
const pkg = JSON.parse(read('package.json'));
const name = pkg.name;
if (!name || !name.startsWith('@')) errors.push('package.json 的 name 必须是 scoped 包名。');

const client = read('client.js');
const patch = read('cordis.patch.yml');
const clientId = /^\s*id:\s*'([^']+)'/m.exec(client)?.[1];
const patchName = /^\s*name:\s*'([^']+)'/m.exec(patch)?.[1];

if (clientId !== name) errors.push(`client.js id (${clientId}) 与 package.json name (${name}) 不一致`);
if (patchName !== name) errors.push(`cordis.patch.yml name (${patchName}) 与 package.json name (${name}) 不一致`);

for (const f of files) {
	if (read(f).includes('@local/')) errors.push(`${f} 仍包含 @local/ 残留标识符`);
}

// 保险箱 callerId 一旦发布就不可更改，否则用户已授权的凭据会全部失配。
const VAULT_CALLER_ID = 'dsh-wechat-official-account';
if (!client.includes(`callerId: '${VAULT_CALLER_ID}'`)) {
	errors.push(`client.js 的保险箱 callerId 必须是稳定的 '${VAULT_CALLER_ID}'`);
}

// Cordis inject 是硬门禁，未使用的可选服务会导致 fiber 停在 waitingFor。
if (/inject:\s*\[[^\]]*\blayout\b[^\]]*\]/.test(client)) {
	errors.push('client.js 不应 inject 未使用的可选服务 layout');
}

if (errors.length) {
	console.error('[check-publish] 失败：');
	for (const e of errors) console.error('  - ' + e);
	process.exit(1);
}
console.log(`[check-publish] 通过：${name}@${pkg.version}，callerId=${VAULT_CALLER_ID}`);
