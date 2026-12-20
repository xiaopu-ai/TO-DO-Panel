const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createFnGesture } = require('../main/fn-shortcut');

function harness() {
  const source = fs.readFileSync(require.resolve('../main.js'), 'utf8');
  const section = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  const registrations = new Map(), handlers = new Map(), messages = [];
  const sender = { send: (channel) => messages.push(channel) };
  let now = 10000, settings = { shortcut: 'Command+P', recordingShortcut: '' };
  const context = vm.createContext({
    process: { platform: 'darwin' }, isQuitting: false, platformPolicy: require('../platform'), shortcutCapture: null,
    releaseRecordingShortcut: null, changingRecordingShortcut: false,
    mainWindow: { webContents: sender, isDestroyed: () => false, isFocused: () => true },
    Date: { now: () => now }, configuredShortcut: settings.shortcut, recordingShortcut: '',
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    globalShortcut: {
      register(key, action) {
        if (registrations.has(key) || key === 'Command+X') return false;
        registrations.set(key, action);
        return true;
      },
      unregister: key => registrations.delete(key),
    },
    readAppSettings: () => ({ ...settings }),
    publicAppSettings: () => ({ ...settings }),
    saveAppSettings: next => { settings = next; return true; },
    requestMacMediaAccess: async () => true,
  });
  vm.runInContext(section('function isValidPanelShortcut(', 'function setPanelShortcut(')
    + section("ipcMain.handle('settings:set-shortcut'", "ipcMain.handle('workspace:get'"), context);
  return {
    context, registrations, messages, sender, settings: () => settings,
    set: (key, action = 'set-recording-shortcut') => handlers.get('settings:' + action)({ sender }, key),
    tick: ms => { now += ms; },
  };
}

test('recording shortcut only signals the recorder, ignores key repeats and can be cleared', async () => {
  const h = harness();
  const key = 'Command+Shift+R';
  assert.equal((await h.set(key)).ok, true);
  assert.equal(h.settings().recordingShortcut, key);
  const press = h.registrations.get(key);
  press();
  for (let i = 0; i < 15; i++) { h.tick(100); press(); }
  h.tick(900);
  press();
  assert.deepEqual(h.messages, ['settings:changed', 'shortcut:toggle-recording', 'shortcut:toggle-recording']);
  assert.equal((await h.set('')).ok, true);
  assert.equal(h.registrations.size, 0);
  assert.equal(h.settings().recordingShortcut, '');
});

test('unsafe keys, conflicts and failed updates preserve the existing binding', async () => {
  const h = harness();
  const original = 'Control+Alt+R';
  await h.set(original);
  for (const key of ['R', 'Shift+R', 'Space', 'Control', 'Command', 'Option', 'Shift', 'CapsLock', 'Tab', 'Alt', 'Meta', 'Enter', 'F25', '0']) {
    assert.equal((await h.set(key)).error, 'invalid');
    assert.equal((await h.set('Double' + key)).error, 'invalid');
  }
  assert.equal((await h.set('Command+P')).error, 'occupied');
  assert.equal((await h.set(original, 'set-shortcut')).error, 'occupied');
  assert.equal((await h.set('Command+X')).error, 'occupied');
  h.context.saveAppSettings = () => false;
  assert.equal((await h.set('Command+R')).error, 'save_failed');
  h.context.requestMacMediaAccess = async () => false;
  assert.equal((await h.set('Command+K')).error, 'permission');
  assert.deepEqual([...h.registrations.keys()], [original]);
  assert.equal(h.settings().recordingShortcut, original);
});

function simulateModifiers(doubleTap) {
  const handle = createFnGesture(doubleTap);
  // Match JXA's NSString representation of 64-bit unsigned fields.
  return (fn, down, ms = 0, count = 0) => handle({
    type: '12', keyCode: fn ? 63 : 56, timestamp: ms / 1000,
    modifierFlags: String(down ? 0x800000 : 0),
  }, count);
}

test('single Fn fires on release, ignores held keys, repeats and chords', () => {
  const press = simulateModifiers(false);
  assert.equal(press(true, false, 0, 0), false);
  assert.equal(press(true, true, 10, 0), false);
  assert.equal(press(true, true, 300, 0), false);
  assert.equal(press(true, false, 400, 0), false);
  press(true, true, 500, 0);
  assert.equal(press(true, false, 550, 1), false);
  press(true, true, 600, 1);
  press(false);
  assert.equal(press(true, false, 660, 1), false);
  press(true, true, 700, 1);
  assert.equal(press(true, false, 760, 1), true);
  press(true, true, 800, 1);
  assert.equal(press(true, false, 830, 1), false);
  press(true, true, 1500, 1);
  assert.equal(press(true, false, 1590, 1), true);
});

test('double Fn needs two separate short taps with no intervening key', () => {
  const press = simulateModifiers(true);
  const tap = (t, count) => {
    assert.equal(press(true, true, t, count), false);
    return press(true, false, t + 50, count);
  };
  assert.equal(tap(0, 0), false);
  assert.equal(tap(700, 0), false);
  press(false);
  assert.equal(tap(800, 0), false);
  assert.equal(tap(920, 2), false);
  assert.equal(tap(1100, 2), true);
  assert.equal(tap(1300, 2), false);
  assert.equal(tap(2400, 2), false);
  assert.equal(tap(2600, 2), true);
});

test('double Fn can cross the cooldown boundary but never reuses taps or triggers too soon', () => {
  const run = times => {
    const press = simulateModifiers(true);
    return times.filter(t => {
      assert.equal(press(true, true, t), false);
      return press(true, false, t + 50);
    });
  };
  assert.deepEqual(run([0, 180, 580, 730]), [180, 730]);
  assert.deepEqual(run([0, 180, 540, 679, 780]), [180]);
  assert.deepEqual(run([0, 180, 320, 740]), [180]);
  assert.deepEqual(run([0, 180, 580]), [180]);
  assert.deepEqual(run([0, 450]), [450]);
  assert.deepEqual(run([0, 451]), []);
});

test('other modifiers, system media keys and keys with the Fn flag do not count as Fn taps', () => {
  const handle = createFnGesture(false);
  const down = { type: 12, keyCode: 63, timestamp: 1, modifierFlags: 0x800000 };
  const up = { ...down, timestamp: 1.1, modifierFlags: 0 };
  assert.equal(handle({ ...down, keyCode: 123 }, 0), false);
  assert.equal(handle(up, 0), false);
  assert.equal(handle({ ...down, modifierFlags: 0x820000 }, 0), false);
  assert.equal(handle(up, 0), false);
  handle(down, 0);
  handle({ type: '14', subtype: '8', timestamp: 1.05 }, 0);
  assert.equal(handle(up, 0), false);
});

test('Fn monitor is macOS-only, switches modes safely and releases on clear', async () => {
  const h = harness();
  const monitors = [];
  h.context.startFnMonitor = async (double, toggle, exit) => {
    const monitor = { double, toggle, exit, stopped: false, stop: () => { monitor.stopped = true; } };
    monitors.push(monitor);
    return monitor;
  };
  h.context.process.platform = 'win32';
  assert.equal((await h.set('Fn')).error, 'invalid');
  assert.equal((await h.set('DoubleFn')).error, 'invalid');
  h.context.process.platform = 'darwin';
  assert.equal((await h.set('Fn', 'set-shortcut')).error, 'invalid');
  assert.equal((await h.set('Fn')).ok, true);
  assert.equal(monitors[0].double, false);
  monitors[0].toggle();
  assert.equal(h.messages.at(-1), 'shortcut:toggle-recording');
  assert.equal((await h.set('DoubleFn')).ok, true);
  assert.equal(monitors[0].stopped, true);
  assert.equal(monitors[1].double, true);
  assert.equal(h.registrations.size, 0);
  assert.equal(h.settings().recordingShortcut, 'DoubleFn');
  assert.equal((await h.set('')).ok, true);
  assert.equal(monitors[1].stopped, true);
  monitors[1].toggle();
  assert.equal(h.messages.at(-1), 'settings:changed');
});

test('failed Fn authorization or save preserves the previous accelerator', async () => {
  const h = harness();
  await h.set('Command+R');
  h.context.startFnMonitor = async () => ({ error: 'input_permission' });
  assert.equal((await h.set('Fn')).error, 'input_permission');
  let stopped = false;
  h.context.startFnMonitor = async () => ({ stop: () => { stopped = true; } });
  h.context.saveAppSettings = () => false;
  assert.equal((await h.set('DoubleFn')).error, 'save_failed');
  assert.equal(stopped, true);
  assert.equal(h.settings().recordingShortcut, 'Command+R');
  assert.deepEqual([...h.registrations.keys()], ['Command+R']);
});

test('one Fn tap captures the key without toggling recording or changing the binding', async () => {
  const h = harness();
  const monitors = [];
  h.context.startFnMonitor = async (double, toggle) => {
    const monitor = { double, toggle, stop: () => { monitor.stopped = true; } };
    monitors.push(monitor);
    return monitor;
  };
  await h.set('DoubleFn');
  const captured = [];
  h.sender.send = (...args) => captured.push(args);
  assert.equal((await h.set(true, 'capture-recording-key')).ok, true);
  assert.equal(monitors[1].double, false);
  monitors[0].toggle();
  monitors[1].toggle();
  assert.deepEqual(captured, [['shortcut:captured-key', 'Fn']]);
  await h.set(false, 'capture-recording-key');
  assert.equal(monitors[1].stopped, true);
  monitors[1].toggle();
  monitors[0].toggle();
  assert.deepEqual(captured.at(-1), ['shortcut:toggle-recording']);
  assert.equal(h.settings().recordingShortcut, 'DoubleFn');
});

test('a function key can switch from single to double without losing its registration', async () => {
  const h = harness();
  assert.equal((await h.set('F8')).ok, true);
  const press = h.registrations.get('F8');
  press();
  assert.equal(h.messages.at(-1), 'shortcut:toggle-recording');
  assert.equal((await h.set('DoubleF8')).ok, true);
  assert.equal(h.registrations.get('F8'), press);
  h.tick(1000);
  press();
  assert.equal(h.messages.at(-1), 'settings:changed');
  h.tick(200);
  press();
  assert.equal(h.messages.at(-1), 'shortcut:toggle-recording');
  await h.set('');
  assert.equal(h.registrations.size, 0);
});
