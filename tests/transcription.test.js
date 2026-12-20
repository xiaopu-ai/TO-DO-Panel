const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

// Exercise the actual main-process IPC handlers without a microphone or cloud key.
function harness(stored) {
  const sockets = [], events = [], timers = new Map(), handlers = new Map();
  let now = 0, timerId = 0;
  class Socket extends EventEmitter {
    static OPEN = 1;
    constructor(url, options) { super(); this.url = url; this.headers = options.headers; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    open() { this.readyState = 1; this.emit('open'); }
    message(type, payload = {}) { this.emit('message', JSON.stringify({ type, ...payload })); }
    close() { this.readyState = 3; this.emit('close', 1006); }
    terminate() { this.close(); }
    ping() { this.emit('pong'); }
  }
  const sender = { id: 1, isDestroyed: () => false, send: (_, data) => events.push(data) };
  const context = vm.createContext({
    WebSocket: Socket, Buffer, AbortController, AbortSignal, crypto: require('node:crypto'),
    TRANSCRIPTION_MODEL: 'qwen3-asr-flash-realtime', TRANSCRIPTION_SAMPLE_RATE: 16000,
    TRANSCRIPTION_FINISH_TIMEOUT_MS: 7000, transcriptionSessions: new Map(),
    resolveTranscriptionConfig: () => ({ apiKey: 'test', region: 'beijing' }),
    mainWindow: { webContents: sender },
    testApiConnection: require('../main/api-connection').testApiConnection,
    readStoredTranscriptionSettings: ({ migrate }) => { assert.equal(migrate, false); return {}; },
    validatePublicHttpUrl: () => null,
    publicTranscriptionConfig: () => ({}),
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, at: now + ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
  });
  const source = fs.readFileSync(require.resolve('../main.js'), 'utf8');
  if (stored) {
    Object.assign(context, {
      URL, LINK_FETCH_TIMEOUT_MS: 5000, process: { env: {} },
      readStoredTranscriptionSettings: () => stored,
      getTranscriptionSettingsPath: () => 'settings.json',
      fs: { writeFileSync: (_, data) => { stored = JSON.parse(data); } },
      safeStorage: { isEncryptionAvailable: () => true, decryptString: bytes => bytes.toString() },
      validatePublicHttpUrl: async endpoint => new URL(endpoint),
      fetch: async () => assert.fail('unexpected network request'),
    });
    vm.runInContext(source.slice(source.indexOf('function decryptStoredApiKey('), source.indexOf('function transcriptionUrl(')), context);
    vm.runInContext(source.slice(source.indexOf('async function enrichLinkMetadata('), source.indexOf('async function inspectLink(')), context);
    vm.runInContext(source.slice(source.indexOf("ipcMain.handle('smart:organize-material'"), source.indexOf('const WINDOWS_LIST_JXA')), context);
  }
  vm.runInContext(source.slice(source.indexOf('function transcriptionUrl('), source.indexOf('// ============ 录音资料库')), context);
  const call = (name, ...args) => handlers.get(`transcription:${name}`)({ sender }, ...args);
  const tick = (ms) => {
    const end = now + ms;
    while (true) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn();
    }
    now = end;
  };
  const connect = () => { const socket = sockets.at(-1); socket.open(); socket.message('session.updated'); return socket; };
  return { sockets, events, timers, call, tick, connect, context, handlers };
}

test('independent switches keep legacy keys, cancel active ASR and block disabled providers', async () => {
  const saved = {
    encryptedApiKey: Buffer.from('asr-test').toString('base64'),
    encryptedLlmApiKey: Buffer.from('llm-test').toString('base64'),
  };
  const h = harness(saved);
  const initial = h.call('get-config');
  assert.equal(initial.asrEnabled, true);
  assert.equal(initial.llmEnabled, true);
  const start = h.call('start');
  const live = h.connect();
  await start;
  const probe = h.call('test-connection', { provider: 'asr' });
  const state = h.call('set-config', { asrEnabled: false, llmEnabled: true });
  assert.equal(state.ok, true);
  assert.equal(state.asrEnabled, false);
  assert.equal(state.llmEnabled, true);
  assert.equal(live.readyState, 3);
  assert.equal((await probe).error, 'disabled');
  assert.equal(h.sockets[1].readyState, 3);
  h.context.process.env = { DASHSCOPE_API_KEY: 'override', NOTCH_LLM_API_KEY: 'override' };
  assert.equal(h.call('start').error, 'disabled');
  assert.equal((await h.call('test-connection', { provider: 'asr', apiKey: 'draft' })).error, 'disabled');
  h.tick(60000);
  assert.equal(h.sockets.length, 2);
  const organize = payload => h.handlers.get('smart:organize-material')({}, payload);
  let requests = 0;
  h.context.fetch = async () => { requests++; return { ok: false, status: 503 }; };
  await organize({ kind: 'note', text: '测试' });
  assert.equal(requests, 1);
  h.call('set-config', { llmEnabled: false });
  assert.equal(h.call('get-config').asrEnabled, false);
  for (const kind of ['note', 'recording']) {
    assert.equal((await organize({ kind, text: '测试' })).error, 'disabled');
  }
  assert.equal((await h.context.enrichLinkMetadata('https://example.com', '原名')).title, '原名');
  assert.equal((await h.call('test-connection', { provider: 'llm' })).error, 'disabled');
  assert.equal(requests, 1);
  h.context.process.env = {};
  const restored = h.call('set-config', { asrEnabled: true, llmEnabled: false });
  assert.equal(restored.configured && restored.llmConfigured, true);
  assert.equal(restored.llmEnabled, false);
  assert.equal(h.context.resolveTranscriptionConfig().apiKey, 'asr-test');
  assert.equal(h.context.resolveLlmConfig().apiKey, 'llm-test');
  assert.doesNotMatch(JSON.stringify(restored), /asr-test|llm-test|encryptedApiKey|encryptedLlmApiKey/);
});

test('turning off intelligent naming cancels ongoing requests and leaves live ASR connected', async () => {
  const h = harness({});
  h.context.process.env = { DASHSCOPE_API_KEY: 'test', NOTCH_LLM_API_KEY: 'test' };
  const start = h.call('start');
  const live = h.connect();
  await start;
  const signals = [];
  h.context.fetch = (_, { signal }) => new Promise((resolve, reject) => {
    signals.push(signal);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const link = h.context.enrichLinkMetadata('https://example.com', '原名');
  const note = h.handlers.get('smart:organize-material')({}, { kind: 'note', text: '笔记' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(signals.length, 2);
  assert.equal(h.call('set-config', { llmEnabled: false }).ok, true);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal((await link).title, '原名');
  assert.equal((await note).ok, false);
  assert.equal(live.readyState, 1);
  h.context.closeAllTranscriptionSessions();
});

test('testing ASR waits for acknowledgement without audio, replacing a live session or retrying', async () => {
  const h = harness();
  const start = h.call('start');
  const live = h.connect();
  await start;
  h.context.resolveTranscriptionConfig = () => assert.fail('draft tests must not decrypt stored credentials');
  const input = { provider: 'asr', region: 'singapore', workspaceId: 'demo', apiKey: 'draft' };
  const test = h.call('test-connection', input);
  const probe = h.sockets[1];
  probe.open();
  probe.message('session.created');
  assert.equal((await h.call('test-connection', input)).error, 'busy');
  assert.match(probe.url, /^wss:\/\/demo\.ap-southeast-1\./);
  assert.equal(probe.headers.Authorization, 'Bearer draft');
  assert.equal(probe.headers['X-DashScope-WorkSpace'], 'demo');
  assert.deepEqual(probe.sent.map(m => m.type), ['session.update']);
  probe.message('session.updated');
  assert.deepEqual(await test, { ok: true });
  assert.equal(probe.readyState, 3);
  h.call('audio', Buffer.from([1, 2]));
  assert.equal(live.sent.at(-1).type, 'input_audio_buffer.append');
  h.context.closeAllTranscriptionSessions();
  h.tick(60000);
  assert.equal(h.sockets.length, 2);
});

test('ASR rejects failed WebSocket handshakes without sending a session update', async () => {
  const h = harness();
  const pending = h.call('test-connection', { provider: 'asr' });
  const socket = h.sockets[0];
  socket.emit('unexpected-response', null, { statusCode: 401, destroy() {} });
  assert.deepEqual(await pending, { ok: false, error: 'auth' });
  assert.equal(socket.sent.length, 0);
  assert.equal(socket.readyState, 3);
});

test('ASR test uses the saved key, redacts provider errors and closes on timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  const input = { provider: 'asr', workspaceId: '' };
  const first = h.call('test-connection', input);
  const socket = h.sockets[0];
  assert.equal(socket.headers.Authorization, 'Bearer test');
  socket.open();
  socket.message('error', { error: { code: 'InvalidApiKey', message: 'private details' } });
  assert.deepEqual(await first, { ok: false, error: 'auth' });
  const stalled = h.call('test-connection', input);
  t.mock.timers.tick(10000);
  assert.deepEqual(await stalled, { ok: false, error: 'timeout' });
  assert.equal(h.sockets[1].readyState, 3);
  assert.equal((await h.call('test-connection', { ...input, workspaceId: 'bad/path' })).error, 'workspace');
  assert.equal(h.sockets.length, 2);
});

test('unexpected close reconnects, buffers new audio and preserves earlier transcript', async () => {
  const h = harness();
  const start = h.call('start');
  const first = h.connect(); await start;
  first.message('conversation.item.input_audio_transcription.completed', { transcript: '前半段' });
  first.close();
  assert.equal(h.events.at(-1).status, 'reconnecting');
  h.call('audio', Buffer.from([1, 2]));
  h.tick(1000);
  assert.equal(h.sockets.length, 2);
  const second = h.connect();
  assert.equal(second.sent.find((m) => m.type === 'input_audio_buffer.append').audio, 'AQI=');
  first.message('conversation.item.input_audio_transcription.completed', { transcript: '过期消息' });
  second.message('conversation.item.input_audio_transcription.completed', { transcript: '后半段' });
  assert.equal(h.events.at(-1).final, '前半段 后半段');
  const finish = h.call('finish');
  second.message('session.finished');
  assert.equal((await finish).transcript, '前半段 后半段');
  h.tick(60000);
  assert.equal(h.sockets.length, 2);
  assert.equal(h.timers.size, 0);
});

test('service error and unexpected session.finished recover instead of silently stopping', async () => {
  for (const type of ['error', 'session.finished']) {
    const h = harness(); const start = h.call('start'); const socket = h.connect(); await start;
    socket.message(type, { error: { message: 'temporary failure' } });
    assert.equal(h.events.at(-1).status, 'reconnecting');
    h.tick(1000); assert.equal(h.sockets.length, 2);
    h.call('finish');
    h.tick(7000);
    assert.equal(h.timers.size, 0);
  }
});

test('stop during reconnect returns existing text and cancels retries', async () => {
  const h = harness(); const start = h.call('start'); const socket = h.connect(); await start;
  socket.message('conversation.item.input_audio_transcription.text', { text: '末尾未完成' });
  socket.close();
  const result = await h.call('finish');
  assert.equal(result.transcript, '末尾未完成');
  assert.equal(result.ok, false);
  h.tick(60000); assert.equal(h.sockets.length, 1); assert.equal(h.timers.size, 0);
});

test('connection is ready only after configuration acknowledgement; replacement settles old start', async () => {
  const h = harness(); const start = h.call('start'); h.sockets[0].open();
  h.call('audio', Buffer.from([1, 2]));
  assert.equal(h.sockets[0].sent.filter((m) => m.type === 'input_audio_buffer.append').length, 0);
  const replacement = h.call('start');
  assert.equal((await start).ok, false);
  h.connect(); assert.equal((await replacement).ok, true);
  h.context.closeAllTranscriptionSessions(); assert.equal(h.timers.size, 0);
});

test('buffer overflow is visible and reconnect attempts are bounded', async () => {
  const h = harness(); const start = h.call('start'); const socket = h.connect(); await start;
  socket.close();
  for (let i = 0; i < 40; i++) h.call('audio', Buffer.alloc(32000));
  assert.ok(h.events.some((e) => e.type === 'warning' && e.code === 'audio_gap'));
  h.tick(180000);
  assert.equal(h.events.at(-1).type, 'error');
  assert.ok(h.sockets.length <= 6);
  assert.equal(h.timers.size, 0);
});

test('half-open socket is detected even without a close event', async () => {
  const h = harness(); const start = h.call('start'); const socket = h.connect(); await start;
  socket.ping = () => {};
  h.tick(30000);
  assert.equal(h.events.at(-1).status, 'reconnecting');
  h.context.closeAllTranscriptionSessions(); assert.equal(h.timers.size, 0);
});

test('finishing ASR keeps its tail and cannot consume the next recording', async () => {
  const h = harness();
  const first = h.call('start', 'first');
  const a = h.connect();
  await first;
  const tail = h.call('finish', 'first');
  const second = h.call('start', 'second');
  const b = h.connect();
  await second;
  assert.equal(a.readyState, 1);
  h.call('audio', Buffer.from([1]), 'first');
  h.call('audio', Buffer.from([2]), 'second');
  assert.equal(b.sent.filter(m => m.type === 'input_audio_buffer.append').length, 1);
  b.message('conversation.item.input_audio_transcription.completed', { transcript: '第二段' });
  a.message('conversation.item.input_audio_transcription.completed', { transcript: '第一段尾句' });
  assert.equal(h.events.at(-1).sessionId, 'first');
  const later = h.call('finish', 'second');
  b.message('session.finished');
  assert.equal((await later).transcript, '第二段');
  h.tick(7000);
  const result = await tail;
  assert.equal(result.error, 'finish_timeout');
  assert.equal(result.transcript, '第一段尾句');
  assert.equal(h.timers.size, 0);
  assert.equal(h.context.transcriptionSessions.size, 0);
});

test('repeated spoken sentences survive, duplicate item delivery does not', async () => {
  const h = harness(); const start = h.call('start'); const socket = h.connect(); await start;
  for (const item_id of ['one', 'one', 'two']) {
    socket.message('conversation.item.input_audio_transcription.completed', { item_id, transcript: '你好' });
  }
  assert.equal(h.events.at(-1).final, '你好 你好');
  h.context.closeAllTranscriptionSessions();
});

function rendererHarness() {
  const source = fs.readFileSync(require.resolve('../renderer/workspace.js'), 'utf8');
  let listener, finishCalls = 0;
  const context = vm.createContext({
    window: { notchAPI: {
      onTranscriptionEvent: (fn) => { listener = fn; },
      finishTranscription: async () => { finishCalls++; return { ok: false, error: 'connection_closed', transcript: '已有文字 末尾' }; },
    } },
    recordingStatus: 'recording', recordingTranscript: '已有文字', interimTranscript: '', transcriptionPrefix: '',
    recordingCaptureIssue: '', transcriptionStatus: 'connected', transcriptionAudioGap: false,
    transcriptionConfig: { configured: true }, recordingStartTask: { isPending: () => false },
    transcriptionId: 'test', uid: () => 'test',
    stopTranscriptionAudioPipeline() {}, updateRecordingUi() {},
  });
  vm.runInContext(source.slice(source.indexOf('  function currentRecordingText()'), source.indexOf('  function beginRecordingDraft()')), context);
  vm.runInContext(source.slice(source.indexOf('  async function finishCloudTranscription()'), source.indexOf('  function updateRecordingUi()')), context);
  return { context, event: (e) => listener({ sessionId: 'test', ...e }), finishCalls: () => finishCalls };
}

test('disabled transcription ignores late events and preserves earlier text when resumed', async () => {
  const h = rendererHarness();
  h.context.transcriptionConfig.asrEnabled = false;
  h.event({ type: 'transcript', final: '迟到的回调' });
  assert.equal(h.context.recordingTranscript, '已有文字');
  assert.match(h.context.currentRecordingFeedback(), /转写已关闭/);
  h.context.transcriptionPrefix = h.context.recordingTranscript;
  h.context.transcriptionConfig.asrEnabled = true;
  h.event({ type: 'transcript', final: '继续转写' });
  assert.equal(h.context.recordingTranscript, '已有文字 继续转写');
  h.context.window.notchAPI.finishTranscription = async () => ({ ok: true, transcript: '继续转写' });
  assert.equal(await h.context.finishCloudTranscription(), '已有文字 继续转写');
  assert.equal(h.context.recordingTranscript, '已有文字 继续转写');
});

test('renderer follows reconnect status and still finishes a disconnected session', async () => {
  const h = rendererHarness();
  h.event({ type: 'status', status: 'reconnecting' });
  assert.equal(h.context.transcriptionStatus, 'reconnecting');
  assert.match(h.context.currentRecordingFeedback(), /重连/);
  const finishing = h.context.finishCloudTranscription();
  h.context.transcriptionId = 'next';
  h.context.recordingTranscript = '下一条';
  h.event({ type: 'transcript', final: '迟到的旧文字' });
  assert.equal(h.finishCalls(), 1);
  assert.equal(await finishing, '已有文字 末尾');
  assert.equal(h.context.recordingTranscript, '下一条');
});

test('renderer keeps a visible gap warning after connection recovers', () => {
  const h = rendererHarness();
  h.event({ type: 'warning', code: 'audio_gap' });
  h.event({ type: 'status', status: 'connected' });
  assert.match(h.context.currentRecordingFeedback(), /缺失/);
});

test('existing transcript does not hide reconnect feedback in recording detail', () => {
  const h = rendererHarness();
  const feedback = { textContent: '' }, transcript = { value: '' };
  Object.assign(h.context, {
    activeRecordingDraft: () => ({ id: 'draft' }),
    currentDuration: () => 50000, recordingList: null, CSS: { escape: (s) => s },
    selectedRecordingId: 'draft', formatClock: () => '00:50',
    recordingDetail: { querySelector: (selector) => ({
      '[data-recording-live-feedback]': feedback, '[data-recording-live-transcript]': transcript,
    })[selector] },
  });
  const source = fs.readFileSync(require.resolve('../renderer/workspace.js'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('  function syncRecordingDraftUi()'), source.indexOf('  function stopTranscriptionAudioPipeline()')), h.context);
  h.event({ type: 'status', status: 'reconnecting' });
  h.context.syncRecordingDraftUi();
  assert.equal(transcript.value, '已有文字');
  assert.match(feedback.textContent, /重连/);
});

test('stop during initial connection settles start immediately and leaves no timers', async () => {
  const h = harness(); const start = h.call('start');
  const finish = await h.call('finish');
  assert.equal(finish.ok, false);
  assert.equal((await start).ok, false);
  h.tick(180000); assert.equal(h.sockets.length, 1); assert.equal(h.timers.size, 0);
});

test('late start reply cannot hide an already reported reconnect', async () => {
  const h = rendererHarness();
  const source = fs.readFileSync(require.resolve('../renderer/workspace.js'), 'utf8');
  Object.assign(h.context, { mediaStream: {}, startTranscriptionAudioPipeline() {} });
  h.context.window.notchAPI.startTranscription = async () => {
    h.event({ type: 'status', status: 'reconnecting' });
    return { ok: true };
  };
  vm.runInContext(source.slice(source.indexOf('  async function startCloudTranscription()'), source.indexOf('  async function finishCloudTranscription()')), h.context);
  await h.context.startCloudTranscription();
  assert.equal(h.context.transcriptionStatus, 'reconnecting');
});
