const test = require('node:test');
const assert = require('node:assert/strict');
const { testApiConnection } = require('../main/api-connection');

const saved = Object.freeze({ apiKey: 'saved', model: 'default', baseUrl: 'https://example.com/v1' });
function probe(input, request, config = saved) {
  return testApiConnection({ provider: 'llm', ...input }, config, {
    validatePublicHttpUrl: async value => new URL(value),
    request,
  });
}

test('naming test uses only the selected settings and a fixed short prompt', async () => {
  for (const input of [{}, { apiKey: 'new', baseUrl: 'https://other.example/chat/completions', model: 'other' }]) {
    let sent;
    const reply = await probe({ ...input, text: 'private recording' }, async (url, options) => {
      sent = { url, ...options };
      return Response.json({ choices: [{ message: { content: '{"title":"OK"}' } }] });
    });
    assert.deepEqual(reply, { ok: true });
    assert.equal(sent.url.href, input.baseUrl || saved.baseUrl + '/chat/completions');
    assert.equal(sent.headers.Authorization, 'Bearer ' + (input.apiKey || saved.apiKey));
    assert.equal(sent.redirect, 'manual');
    assert.equal(JSON.parse(sent.body).model, input.model || saved.model);
    assert.doesNotMatch(sent.body, /private recording/);
  }
});

test('missing credentials, invalid URLs and changed origins cannot send saved keys', async () => {
  let calls = 0;
  const request = () => { calls++; };
  assert.equal((await probe({}, request, {})).error, 'missing_key');
  assert.equal((await probe({ model: '' }, request)).error, 'missing_model');
  assert.equal((await probe({ baseUrl: 'http://example.com' }, request)).error, 'url');
  assert.equal((await probe({ baseUrl: 'https://other.example' }, request)).error, 'new_origin');
  const invalid = await testApiConnection({ provider: 'llm' }, saved, { validatePublicHttpUrl: async () => null, request });
  assert.equal(invalid.error, 'endpoint');
  assert.equal(calls, 0);
});

test('naming test distinguishes quota, rate limits and service errors without returning raw content', async () => {
  for (const [status, code, error] of [
    [401, '', 'auth'], [402, '', 'quota'], [429, 'insufficient_quota', 'quota'],
    [429, '', 'rate'], [403, '', 'denied'], [404, 'model_not_found', 'model'],
    [504, '', 'timeout'], [500, '', 'service'], [200, 'invalid_api_key', 'auth'],
  ]) {
    const reply = await probe({}, async () => Response.json({ error: { code, message: 'private' } }, { status }));
    assert.deepEqual(reply, { ok: false, error });
  }
  assert.equal((await probe({}, async () => new Response('<html>'))).error, 'response');
  assert.equal((await probe({}, async () => { throw Error('private'); })).error, 'network');
});

test('naming timeout also covers DNS validation and prevents a late request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let release, sent = false;
  const pending = testApiConnection({ provider: 'llm' }, saved, {
    validatePublicHttpUrl: () => new Promise(resolve => { release = resolve; }),
    request: () => { sent = true; },
  });
  t.mock.timers.tick(10000);
  assert.equal((await pending).error, 'timeout');
  release(new URL(saved.baseUrl));
  await Promise.resolve();
  assert.equal(sent, false);
});
