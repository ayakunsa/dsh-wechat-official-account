/** 轻量回归测试：node scripts/smoke-test.mjs（无需外部依赖）。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WeChatClient, WeChatApiError } from '../wechat-api.js';
import { apply } from '../index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const jsonRes = body => ({ status: 200, json: async () => body });
const appId = 'wx0000000000000000';

// 1. token 并发 single-flight
{
	let tokenCalls = 0;
	const fetchImpl = async url => {
		if (url.includes('/cgi-bin/token')) { tokenCalls++; return jsonRes({ access_token: 'TOK', expires_in: 7200 }); }
		return jsonRes({ total_count: 1 });
	};
	const api = new WeChatClient(appId, 'secret', fetchImpl);
	const [a, b, c] = await Promise.all([api.getAccessToken(), api.getAccessToken(), api.getAccessToken()]);
	assert.equal(tokenCalls, 1);
	assert.equal(a, 'TOK'); assert.equal(b, 'TOK'); assert.equal(c, 'TOK');
}

// 2. 服务层 40001 自动刷新 token 并重试；危险工具 confirm 校验生效
{
	let tokenCalls = 0, draftCalls = 0;
	globalThis.fetch = async url => {
		if (url.includes('/cgi-bin/token')) { tokenCalls++; return jsonRes({ access_token: 'TOK' + tokenCalls, expires_in: 7200 }); }
		draftCalls++;
		return jsonRes(draftCalls === 1 ? { errcode: 40001, errmsg: 'invalid credential' } : { total_count: 7 });
	};
	const tools = [];
	const ctx = {
		credentials: {
			readRecord: async () => ({ kind: 'api-key', key: 'secret', env: { WECHAT_APP_ID: appId } }),
			describeRecord: async () => ({}),
			modifyRecord: async () => {},
			deleteRecord: async () => {},
		},
		tools: { register: def => { tools.push(def); return () => {}; } },
		provide: () => {},
		inject: () => {},
		effect: fn => { fn(); return () => {}; },
	};
	apply(ctx);
	const byName = Object.fromEntries(tools.map(t => [t.name, t]));
	assert.equal(tools.length, 17);
	assert.equal((await byName.wechat_draft_count.execute({})).total_count, 7);
	assert.equal(tokenCalls, 2);
	assert.equal(draftCalls, 2);
	// 同一凭据连续调用复用 WeChatClient（token 缓存未失效）
	await byName.wechat_draft_count.execute({});
	assert.equal(tokenCalls, 2);
	await assert.rejects(async () => byName.wechat_publish.execute({ mediaId: 'M' }), /confirm: true/);
	await assert.rejects(async () => byName.wechat_material_delete.execute({ mediaId: 'M' }), /confirm: true/);
}

// 3. 网络瞬时失败重试一次 + 非 JSON 响应报错
{
	let calls = 0;
	const api = new WeChatClient(appId, 'secret', async url => {
		if (url.includes('/cgi-bin/token')) return jsonRes({ access_token: 'TOK', expires_in: 7200 });
		calls++;
		if (calls === 1) throw new Error('ECONNRESET');
		return { status: 502, json: async () => { throw new Error('not json'); } };
	});
	await assert.rejects(api.draftCount(), err => err instanceof WeChatApiError && /非 JSON/.test(err.message));
	assert.equal(calls, 2);
}

// 4. 视频素材上传携带 description
{
	const api = new WeChatClient(appId, 'secret', async url => {
		if (url.includes('/cgi-bin/token')) return jsonRes({ access_token: 'TOK', expires_in: 7200 });
		assert.ok(url.includes('/cgi-bin/material/add_material'));
		return jsonRes({ media_id: 'MEDIA' });
	});
	const res = await api.uploadMedia('video', 'demo.mp4', Buffer.from('abc'), { description: '演示视频' });
	assert.equal(res.media_id, 'MEDIA');
}

// 5. 静态约束
{
	assert.ok(!readFileSync(resolve(root, 'index.js'), 'utf8').includes('2 * 1024 * 1024'), '请求体仍为 2MB 限制');
	assert.ok(!readFileSync(resolve(root, 'client.js'), 'utf8').includes("inject: ['slots', 'layout'"), 'client 仍 inject layout');
}

console.log('[smoke-test] 全部通过');
