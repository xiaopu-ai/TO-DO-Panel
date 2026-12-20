'use strict';

const { parseSmartMaterialMetadata } = require('../main-services');

const TIMEOUT_MS = 10000;

// 只返回固定错误码。服务端报错有时会包含请求字段或部分密钥。
function failure(status, error) {
  const detail = [error?.code, error?.type, error?.message].join(' ');
  if (status === 401 || /invalid[_. -]?(api[_. -]?)?key|unauthorized|authentication/i.test(detail)) return 'auth';
  if (status === 402 || /insufficient[_. -]?(balance|quota|credit)|arrear|quota[_. -]?(exhausted|exceeded)|余额不足|额度耗尽/i.test(detail)) return 'quota';
  if (/model.*(not.found|not.exist|invalid|unavailable|unsupported|not.supported)|invalid.model|模型不存在/i.test(detail)) return 'model';
  if (status === 403 || /forbidden|access.denied/i.test(detail)) return 'denied';
  if (status === 429 || /rate.limit|throttl/i.test(detail)) return 'rate';
  if (status === 408 || status === 504 || /timeout|timed.out/i.test(detail)) return 'timeout';
  if (status === 404) return 'not_found';
  return 'service';
}

// 独立会话只确认服务接受配置，不接入录音流，也不走录音的重连逻辑。
function testTranscription(config, openSocket, sendConfig, signal) {
  return new Promise((resolve) => {
    const socket = openSocket(config);
    let settled = false;
    const timer = setTimeout(() => finish('timeout'), TIMEOUT_MS);
    const cancel = () => finish('disabled');
    signal?.addEventListener('abort', cancel, { once: true });
    function finish(error) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
      resolve(error ? { ok: false, error } : { ok: true });
      socket.terminate();
    }
    socket.once('open', () => {
      try { sendConfig(socket); } catch { finish('network'); }
    });
    socket.on('message', (data) => {
      let message;
      try { message = JSON.parse(data.toString()); } catch { return finish('response'); }
      if (message?.type === 'session.updated') finish();
      else if (message?.type === 'error') finish(failure(0, message.error || message));
    });
    socket.once('unexpected-response', (_, response) => {
      response.destroy();
      finish(failure(response.statusCode));
    });
    socket.on('error', () => finish('network'));
    socket.once('close', () => finish('network'));
  });
}

async function testNaming(config, validatePublicHttpUrl, request = fetch, signal) {
  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  const timeout = new Promise((resolve) => {
    requestSignal.onabort = () => resolve({ ok: false, error: signal?.aborted ? 'disabled' : 'timeout' });
  });
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  async function run() {
    const endpoint = config.baseUrl.endsWith('/chat/completions')
      ? config.baseUrl : config.baseUrl + '/chat/completions';
    const url = await validatePublicHttpUrl(endpoint);
    if (!url) return { ok: false, error: 'endpoint' };
    requestSignal.throwIfAborted();
    const response = await request(url, {
      method: 'POST', redirect: 'manual', signal: requestSignal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
      body: JSON.stringify({
        model: config.model, max_tokens: 32, temperature: 0.1,
        response_format: { type: 'json_object' },
        ...(url.hostname.endsWith('.deepseek.com') ? { thinking: { type: 'disabled' } } : {}),
        messages: [{ role: 'user', content: '只返回 JSON：{"title":"OK"}' }],
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.error) return { ok: false, error: failure(response.status, data?.error || data) };
    const metadata = parseSmartMaterialMetadata(data?.choices?.[0]?.message?.content);
    return metadata?.title ? { ok: true } : { ok: false, error: 'response' };
  }
  try {
    return await Promise.race([run(), timeout]);
  } finally {
    requestSignal.onabort = null;
    clearTimeout(timer);
  }
}

async function testApiConnection(input, saved, services) {
  const key = String(input.apiKey || '').trim();
  const apiKey = key || saved.apiKey;
  if (!apiKey) return { ok: false, error: 'missing_key' };
  try {
    if (input.provider === 'asr') {
      const region = input.region || saved.region;
      const workspaceId = String(input.workspaceId ?? saved.workspaceId ?? '').trim();
      if (!['beijing', 'singapore'].includes(region) || !/^[A-Za-z0-9_-]{0,128}$/.test(workspaceId)) {
        return { ok: false, error: 'workspace' };
      }
      return await testTranscription({ apiKey, region, workspaceId }, services.openSocket, services.sendConfig, services.signal);
    }
    if (input.provider !== 'llm') return { ok: false, error: 'service' };
    const model = String(input.model ?? saved.model ?? '').trim();
    if (!model) return { ok: false, error: 'missing_model' };
    const url = URL.parse(String(input.baseUrl ?? saved.baseUrl).trim());
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      return { ok: false, error: 'url' };
    }
    if (!key && url.origin !== URL.parse(saved.baseUrl)?.origin) return { ok: false, error: 'new_origin' };
    const baseUrl = url.href.replace(/\/$/, '');
    return await testNaming({ apiKey, baseUrl, model }, services.validatePublicHttpUrl, services.request, services.signal);
  } catch {
    return { ok: false, error: 'network' };
  }
}

module.exports = { testApiConnection };
