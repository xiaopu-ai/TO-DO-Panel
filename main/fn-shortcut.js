'use strict';

const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

// 同时在 macOS 的 JavaScript for Automation 和 Node 测试中运行。时间单位为毫秒。
function createFnGesture(doubleTap) {
  let down = null;
  let firstTap = null;
  let blockedUntil = 0;
  return function onModifier(event, keyCount) {
    // JXA 可能把 NSUInteger 桥接成字符串。方向键也可能带有 Fn 标志，
    // 所以还要检查 flagsChanged 事件和物理键码 kVK_Function。
    const type = Number(event.type);
    if (type === 14 && Number(event.subtype) !== 8) return false;
    const time = event.timestamp * 1000;
    const flags = Number(event.modifierFlags);
    // 双击允许提前 200ms 收到下一组的第一次按下，但两次触发仍须至少相隔 500ms。
    const acceptAfter = doubleTap ? blockedUntil - 200 : blockedUntil;
    if (type !== 12 || Number(event.keyCode) !== 63 || (flags & 0x1e0000) || time < acceptAfter) {
      down = firstTap = null;
      return false;
    }
    if (flags & 0x800000) {
      if (!down) down = { time, keyCount };
      return false;
    }
    const start = down;
    down = null;
    if (!start || time < start.time || time - start.time > 350 || keyCount !== start.keyCount) {
      firstTap = null;
      return false;
    }
    if (doubleTap && (!firstTap || time - firstTap.time > 450 || keyCount !== firstTap.keyCount)) {
      firstTap = { time, keyCount };
      return false;
    }
    firstTap = null;
    if (time < blockedUntil) return false;
    blockedUntil = time + 500;
    return true;
  };
}

// 由系统 osascript 执行。只订阅修饰键变化和系统功能键，用计数排除普通组合键，
// 不读取输入字符。只向主进程发送就绪、权限和触发信号。
function monitorFn(onModifier) {
  ObjC.import('AppKit');
  ObjC.import('CoreGraphics');
  ObjC.bindFunction('getppid', ['int', []]);
  ObjC.bindFunction('CGPreflightListenEventAccess', ['bool', []]);
  const parent = $.getppid();
  const send = message => $.NSFileHandle.fileHandleWithStandardOutput.writeData(
    $(message + '\n').dataUsingEncoding($.NSUTF8StringEncoding)
  );
  if (!$.CGPreflightListenEventAccess()) {
    send('denied');
    return;
  }
  // NSEvent 需要 AppKit 分发事件，仅运行 NSRunLoop 会注册成功却收不到 Fn。
  const application = $.NSApplication.sharedApplication;
  application.setActivationPolicy(2); // NSApplicationActivationPolicyProhibited，保持后台运行
  const flagsChanged = 12, systemDefined = 14;
  const monitor = $.NSEvent.addGlobalMonitorForEventsMatchingMaskHandler(
    (1 << flagsChanged) | (1 << systemDefined), event => {
      const keyCount = Number($.CGEventSourceCounterForEventType(0, 10)) + Number($.CGEventSourceCounterForEventType(0, 11));
      if (onModifier(event, keyCount)) send('toggle');
    }
  );
  if (!monitor || monitor.isNil()) return;
  // 进入应用事件循环后才报告就绪，主进程异常退出时也要退出监听。
  $.NSTimer.scheduledTimerWithTimeIntervalRepeatsBlock(0.01, false, () => send('ready'));
  $.NSTimer.scheduledTimerWithTimeIntervalRepeatsBlock(3, true, () => {
    if (parent <= 1 || $.getppid() !== parent) application.terminate(null);
  });
  application.run;
  $.NSEvent.removeMonitor(monitor);
}

function startFnMonitor(doubleTap, onToggle, onExit) {
  const script = `(${monitorFn})((${createFnGesture})(${Boolean(doubleTap)}));`;
  const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return new Promise(resolve => {
    let active = false;
    const stop = () => {
      active = false;
      clearTimeout(timeout);
      child.kill();
    };
    const timeout = setTimeout(() => {
      stop();
      resolve({ error: 'fn_unavailable' });
    }, 4000);
    child.once('error', () => resolve({ error: 'fn_unavailable' }));
    child.once('close', () => {
      clearTimeout(timeout);
      if (active) onExit();
      resolve({ error: 'fn_unavailable' });
    });
    createInterface({ input: child.stdout }).on('line', line => {
      if (child.killed) return;
      if (line === 'denied') {
        stop();
        resolve({ error: 'input_permission' });
      } else if (line === 'ready') {
        clearTimeout(timeout);
        active = true;
        resolve({ stop });
      } else if (active && line === 'toggle') onToggle();
    });
  });
}

module.exports = { createFnGesture, startFnMonitor };
