const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

const isolatedUserData = process.env.TODO_TEST_USER_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'to-do-panel-electron-test-'));
app.setPath('userData', isolatedUserData);
// 托管的 macOS 构建机上测试窗口可能被判定为「被遮挡 / 不可见」，Chromium 随即暂停 requestAnimationFrame，
// 而展开与收起都要等动画帧——表现为收起停在 expanded closing、或展开永远等不到 expanded。
// 窗口选项里的 backgroundThrottling: false 在新镜像上不足以阻止这一点，这里在进程级别关掉遮挡检测与后台降频。
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
function diagnostic(message) {
  console.log(message);
  if (process.env.TODO_TEST_LOG) fs.appendFileSync(process.env.TODO_TEST_LOG, `${message}\n`);
}
process.on('uncaughtException', (error) => { diagnostic(error.stack); app.exit(1); });
// Windows keeps Chromium's files locked until process exit. The parent test runner
// cleans up the isolated profile after the child has exited, never in will-quit.

async function checkIslandAlertClicks() {
  const island = new BrowserWindow({
    width: 380, height: 102, frame: false, show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload-island.js'), backgroundThrottling: false },
  });
  const actions = [];
  const open = () => actions.push('panel');
  ipcMain.on('island:open-panel', open);
  ipcMain.handle('task-notification:activate', (_, id) => { actions.push(id); return true; });
  try {
    await island.loadFile(path.join(__dirname, '..', 'renderer', 'island.html'));
    const page = island.webContents;
    page.send('island:layout', { mode: 'alert', centerX: 190, menuBarHeight: 38, coreWidth: 200 });
    for (const [eventId, y] of [['top', 18], ['task', 68]]) {
      page.send('task-notification:show', { eventId, source: 'codex' });
      const dismissed = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('提醒未收起 ' + eventId)), 5000);
        ipcMain.once('task-notification:dismissed', (_, id) => {
          clearTimeout(timer);
          resolve(id);
        });
      });
      const click = page.executeJavaScript(`
        (async () => {
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          const target = document.elementFromPoint(190, ${y});
          target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 190, clientY: ${y} }));
        })()
      `);
      const [id] = await Promise.all([dismissed, click]);
      assert.equal(id, eventId);
    }
    assert.deepEqual(actions, process.platform === 'win32' ? ['panel'] : ['panel', 'task']);

    const layout = { centerX: 190, menuBarHeight: 38, coreWidth: 200, earWidth: 62, leftEar: true };
    const leftState = () => page.executeJavaScript(`
      (() => {
        const left = document.getElementById('ear-left');
        return left.hidden ? 'hidden' : left.dataset.state === 'recording'
          ? getComputedStyle(left.querySelector('.ear-value')).backgroundColor
          : left.querySelector('.ear-value').textContent;
      })()
    `);
    page.send('island:layout', { ...layout, mode: 'live', recording: true });
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.equal(await leftState(), 'rgb(255, 211, 61)', '没有 AI 会话时录音灯仍须常亮');
    page.send('island:usage', { tools: [{ tool: 'codex', contextPercent: 47 }] });
    for (const mode of ['peek', 'alert', 'live']) {
      page.send('island:layout', { ...layout, mode, recording: true });
      assert.equal(await leftState(), 'rgb(255, 211, 61)');
    }
    page.send('island:layout', { ...layout, mode: 'live', recording: false });
    assert.equal(await leftState(), '47%', '停止录音后应显示当前上下文用量');
  } finally {
    ipcMain.removeListener('island:open-panel', open);
    ipcMain.removeHandler('task-notification:activate');
    island.destroy();
  }
}

// 让上一条的最后一个音频事件晚于下一条启动，并让文件按相反顺序保存。
async function checkContinuousRecording(page) {
  const result = await page.executeJavaScript(`
    (async () => {
      const original = [window.notchAPI, window.MediaRecorder, navigator.mediaDevices.getUserMedia];
      const recorders = [], lights = [], tracks = [];
      const toggle = window.NotchWorkspace.toggleRecordingFromShortcut;
      let allowFirstSave;
      const gate = new Promise(resolve => { allowFirstSave = resolve; });
      const saved = () => JSON.parse(localStorage.getItem('notch-recordings') || '[]');
      try {
        window.notchAPI = {
          ensureMicrophone: async () => true,
          setRecordingIndicator: value => lights.push(value),
          readRecording: async () => null,
          saveRecording: async ({ bytes }) => {
            const key = new TextDecoder().decode(bytes);
            if (key === 'A1A2') await gate;
            return { ok: true, audioPath: key + '.webm', mimeType: 'audio/webm' };
          },
        };
        navigator.mediaDevices.getUserMedia = async () => {
          const track = { readyState: 'live', addEventListener() {}, stop() { this.readyState = 'ended'; } };
          tracks.push(track);
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        };
        window.MediaRecorder = class {
          static isTypeSupported() { return true; }
          start() { recorders.push(this); queueMicrotask(() => this.onstart()); }
          emit(text) { this.ondataavailable({ data: new Blob([text], { type: 'audio/webm' }) }); }
          stop() { this.state = 'inactive'; }
        };
        await toggle();
        const a = recorders[0];
        a.emit('A1');
        toggle();
        await toggle();
        const b = recorders[1];
        b.emit('B1');
        a.emit('A2');
        a.onstop();
        a.onerror();
        const during = [tracks[0].readyState, tracks[1].readyState, lights.at(-1),
          document.querySelectorAll('.recording-item.is-live').length];
        toggle();
        b.emit('B2');
        b.onstop();
        const deadline = Date.now() + 2000;
        while (!saved().length && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
        const early = saved().map(row => row.audioPath);
        allowFirstSave();
        await window.NotchWorkspace.flushRecordingSaves();
        return { during, early, lights, paths: saved().map(row => row.audioPath),
          selected: document.querySelector('.recording-item.active').dataset.id === saved()[0].id };
      } finally {
        allowFirstSave();
        [window.notchAPI, window.MediaRecorder, navigator.mediaDevices.getUserMedia] = original;
      }
    })()
  `);
  assert.deepEqual(result, {
    during: ['ended', 'live', true, 1], early: ['B1B2.webm'], lights: [true, false, true, false],
    paths: ['B1B2.webm', 'A1A2.webm'], selected: true,
  });
}

async function main() {
  diagnostic('Renderer test: waiting for Electron');
  await app.whenReady();
  diagnostic('Renderer test: Electron ready');
  const window = new BrowserWindow({
    width: 200,
    height: 38,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      // 与生产主窗口一致，避免 macOS 将重复运行的测试窗口判为遮挡后暂停 rAF。
      backgroundThrottling: false,
    },
  });

  try {
    // 先保留主窗口，避免销毁灵动岛测试窗口时触发 Electron 自动退出。
    await checkIslandAlertClicks();
    await window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    diagnostic('Renderer test: page loaded');
    const freshProfileClipboardState = await window.webContents.executeJavaScript(`
      (() => ({
        history: localStorage.getItem('notch-clip-history'),
        favorites: localStorage.getItem('notch-clip-favorites'),
        imageRows: document.querySelectorAll('#clip-list [data-type="image"]').length,
      }))()
    `);
    assert.deepEqual(freshProfileClipboardState, {
      history: null,
      favorites: null,
      imageRows: 0,
    }, '全新用户目录不得预置任何剪贴板文本、收藏或图片记录');

    await window.webContents.debugger.attach('1.3');
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    window.show();
    window.focus();
    window.webContents.focus();
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    const focusStyle = await window.webContents.executeJavaScript(`
      (async () => {
        const notch = document.getElementById('notch');
        const deadline = performance.now() + 5000;
        let result;
        do {
          const notchStyle = getComputedStyle(notch);
          const dotStyle = getComputedStyle(notch.querySelector('.notch-dot'));
          result = {
            active: document.activeElement === notch,
            focusVisible: notch.matches(':focus-visible'),
            outlineStyle: notchStyle.outlineStyle,
            outlineWidth: notchStyle.outlineWidth,
            dotBoxShadow: dotStyle.boxShadow,
          };
          if (result.active && result.focusVisible) return result;
          await new Promise((resolve) => setTimeout(resolve, 20));
        } while (performance.now() < deadline);
        return result;
      })()
    `);

    assert.equal(focusStyle.active, true, '折叠条应能通过键盘获得焦点');
    assert.equal(focusStyle.focusVisible, true, '键盘焦点应保持可见提示');
    assert.equal(
      focusStyle.outlineStyle,
      'none',
      `折叠外壳不能画焦点描边，当前为 ${focusStyle.outlineWidth} ${focusStyle.outlineStyle}`
    );
    assert.notEqual(focusStyle.dotBoxShadow, 'none', '焦点提示应转移到中间抓握条');

    const collapsedPanelLayers = await window.webContents.executeJavaScript(`
      (() => {
        const panel = document.querySelector('.panel');
        return {
          contentClipPath: getComputedStyle(panel).clipPath,
          shellClipPath: getComputedStyle(panel, '::before').clipPath,
        };
      })()
    `);
    assert.equal(
      collapsedPanelLayers.contentClipPath,
      'none',
      '折叠动效不得裁剪承载全部组件的内容层'
    );
    assert.notEqual(
      collapsedPanelLayers.shellClipPath,
      'none',
      '折叠轮廓应由独立背景外壳承担'
    );

    window.setSize(1240, 616);
    const topbarBlankToggle = await window.webContents.executeJavaScript(`
      (async () => {
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const waitForClass = async (name) => {
          const deadline = performance.now() + 5000;
          while (performance.now() < deadline) {
            if (document.getElementById('app').classList.contains(name)) return true;
            await sleep(10);
          }
          return false;
        };
        // 生产默认开启超过四个 Tab，会进入左右分栏并让容器横跨整条顶栏。
        document.getElementById('tabs').classList.add('is-split');
        document.getElementById('notch').click();
        const opened = await waitForClass('expanded');
        const topbar = document.querySelector('.topbar').getBoundingClientRect();
        const x = topbar.left + topbar.width / 2;
        const y = topbar.top + topbar.height / 2;
        const hitTarget = document.elementFromPoint(x, y);
        const interceptedByTabs = Boolean(hitTarget?.closest('.tabs'));
        hitTarget?.dispatchEvent(new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        }));
        const collapsed = await waitForClass('collapsed');
        return {
          opened,
          collapsed,
          interceptedByTabs,
          hitTarget: hitTarget?.id || hitTarget?.className || hitTarget?.tagName || '',
          appClass: document.getElementById('app').className,
          panelAriaHidden: document.querySelector('.panel').getAttribute('aria-hidden'),
        };
      })()
    `);
    assert.equal(topbarBlankToggle.opened, true, '折叠岛点击后必须展开');
    assert.equal(
      topbarBlankToggle.interceptedByTabs,
      false,
      `顶部中央空白不得被 Tab 容器截获，当前命中 ${topbarBlankToggle.hitTarget}`
    );
    assert.equal(
      topbarBlankToggle.collapsed,
      true,
      `展开后点击顶部中央空白必须收起；最终状态 ${topbarBlankToggle.appClass} / aria-hidden=${topbarBlankToggle.panelAriaHidden}`
    );

    const topbarTabAndSpaceToggle = await window.webContents.executeJavaScript(`
      (async () => {
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const waitForClass = async (name) => {
          const deadline = performance.now() + 5000;
          while (performance.now() < deadline) {
            if (document.getElementById('app').classList.contains(name)) return true;
            await sleep(10);
          }
          return false;
        };
        // 诊断：记录等待期间实际跑了多少动画帧、用了多久，失败时能分清「帧被暂停」与「逻辑卡住」。
        let frames = 0;
        let counting = true;
        const countFrame = () => { frames += 1; if (counting) requestAnimationFrame(countFrame); };
        requestAnimationFrame(countFrame);
        const classBefore = document.getElementById('app').className;
        const startedAt = performance.now();
        document.getElementById('notch').click();
        const opened = await waitForClass('expanded');
        counting = false;
        const openDiagnostics = {
          classBefore,
          classAfter: document.getElementById('app').className,
          frames,
          elapsedMs: Math.round(performance.now() - startedAt),
          visibility: document.visibilityState,
          focused: document.hasFocus(),
        };
        const todoButton = document.getElementById('tab-button-todo');
        const rect = todoButton.getBoundingClientRect();
        const hitTarget = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        hitTarget?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await sleep(30);
        const todoActivated = document.getElementById('tab-todo').classList.contains('active');
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: ' ',
          code: 'Space',
          bubbles: true,
          cancelable: true,
        }));
        const collapsedBySpace = await waitForClass('collapsed');
        return {
          opened,
          openDiagnostics,
          todoActivated,
          tabHit: Boolean(hitTarget?.closest('#tab-button-todo')),
          collapsedBySpace,
        };
      })()
    `);
    assert.equal(topbarTabAndSpaceToggle.opened, true, `收起后再次点击刘海必须展开；${JSON.stringify(topbarTabAndSpaceToggle.openDiagnostics)}`);
    assert.equal(topbarTabAndSpaceToggle.tabHit, true, '空白穿透不得破坏真实 Tab 的点击命中');
    assert.equal(topbarTabAndSpaceToggle.todoActivated, true, '真实 Tab 点击必须继续切换页面');
    assert.equal(topbarTabAndSpaceToggle.collapsedBySpace, true, '展开后 Space 必须继续收起');

    window.setSize(1240, 616);
    const settingsSurface = await window.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const appSurface = document.getElementById('app');
        appSurface.classList.remove('collapsed');
        appSurface.classList.add('expanded');
        document.getElementById('tab-button-settings').click();
        setTimeout(() => {
          const page = document.getElementById('settings-page');
          const panel = document.querySelector('.panel');
          const shellClipPath = getComputedStyle(panel, '::before').clipPath;
          resolve({
            contentClipPath: getComputedStyle(panel).clipPath,
            shellOwnsExpandedOutline: shellClipPath !== 'none' && !shellClipPath.includes('calc'),
            rightmostTab: document.querySelector('.tab[data-tab]:last-of-type')?.dataset.tab,
            activePanel: document.getElementById('tab-settings')?.classList.contains('active'),
            display: getComputedStyle(page).display,
            columns: getComputedStyle(page).gridTemplateColumns.split(' ').filter(Boolean).length,
            api: Boolean(document.getElementById('settings-api-configure')),
            mirror: Boolean(document.getElementById('settings-mirror-choose')),
            features: document.querySelectorAll('[data-settings-feature]').length,
            homeModules: document.querySelectorAll('[data-settings-home-module]').length,
            shortcut: Boolean(document.getElementById('settings-shortcut-change')),
            defaultTab: {
              exists: Boolean(document.getElementById('settings-default-tab')),
              value: document.getElementById('settings-default-tab')?.value,
              options: document.getElementById('settings-default-tab')?.options.length,
            },
            workspace: Boolean(document.getElementById('settings-workspace-choose')),
            autoLaunch: Boolean(document.getElementById('settings-auto-launch')),
          });
        }, 80);
      })
    `);

    assert.deepEqual(settingsSurface, {
      contentClipPath: 'none',
      shellOwnsExpandedOutline: true,
      rightmostTab: 'settings',
      activePanel: true,
      display: 'grid',
      columns: 2,
      api: true,
      mirror: true,
      features: 6,
      homeModules: 7,
      shortcut: true,
      defaultTab: { exists: true, value: 'home', options: 8 },
      workspace: true,
      autoLaunch: true,
    });

    const defaultTabOpening = await window.webContents.executeJavaScript(`
      (async () => {
        const appSurface = document.getElementById('app');
        const features = {
          home: true,
          todo: true,
          notes: true,
          links: true,
          recordings: true,
          credentials: true,
          clip: false,
        };
        appSurface.classList.remove('expanded', 'opening', 'closing');
        appSurface.classList.add('collapsed');
        applyFeatureSettings({ features, defaultTab: 'todo' });
        await setMode(true);
        const preferredOpened = document.getElementById('tab-todo').classList.contains('active');
        await setMode(false);

        applyFeatureSettings({ features: { ...features, todo: false }, defaultTab: 'todo' });
        await setMode(true);
        const result = {
          preferredOpened,
          hiddenPreferenceFallsBackHome: document.getElementById('tab-home').classList.contains('active'),
        };
        await setMode(false);
        applyFeatureSettings({ features, defaultTab: 'home' });
        return result;
      })()
    `);
    assert.deepEqual(defaultTabOpening, {
      preferredOpened: true,
      hiddenPreferenceFallsBackHome: true,
    }, '每次展开应进入设置的默认页，不可见的默认页应回退到首页');

    const credentialSelectionAudit = await window.webContents.executeJavaScript(`
      (async () => {
        const originalApi = window.notchAPI;
        const item = {
          id: 'credential-selection-test',
          service: 'Example',
          account: 'me@example.com',
          password: 'secret',
          passwordMask: '**********',
        };
        window.notchAPI = {
          saveCredential: async () => ({ ok: true }),
          listCredentials: async () => ({ items: [item], secureStorage: true }),
          getCredential: async () => ({ ok: true, item }),
          deleteCredentials: async () => ({ ok: true }),
          copyCredential: async () => true,
        };
        document.getElementById('tab-button-credentials').click();
        document.getElementById('credential-service').value = item.service;
        document.getElementById('credential-account').value = item.account;
        document.getElementById('credential-password').value = item.password;
        document.getElementById('credential-save').click();
        const deadline = performance.now() + 2000;
        while (!document.querySelector('.credential-item[data-id="credential-selection-test"]')
          && performance.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        let row = document.querySelector('.credential-item[data-id="credential-selection-test"]');
        row.querySelector('.credential-copy').dispatchEvent(new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          shiftKey: true,
        }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const bulkDelete = document.getElementById('credential-bulk-delete');
        const selected = document.querySelector('.credential-item[data-id="credential-selection-test"]');
        const searchRect = document.getElementById('credential-search').getBoundingClientRect();
        const deleteRect = bulkDelete.getBoundingClientRect();
        const selectedState = {
          card: selected.classList.contains('multi-selected'),
          deleteVisible: !bulkDelete.hidden && getComputedStyle(bulkDelete).display !== 'none',
          actionsShareOneRow: Math.abs(
            (searchRect.top + searchRect.bottom) / 2 - (deleteRect.top + deleteRect.bottom) / 2
          ) < 2 && deleteRect.left >= searchRect.right,
        };
        selected.querySelector('.credential-copy').click();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        row = document.querySelector('.credential-item[data-id="credential-selection-test"]');
        const clearedState = {
          card: row.classList.contains('multi-selected'),
          deleteHidden: bulkDelete.hidden && getComputedStyle(bulkDelete).display === 'none',
          editing: row.classList.contains('editing'),
        };
        window.notchAPI = originalApi;
        return { selectedState, clearedState };
      })()
    `);
    assert.deepEqual(credentialSelectionAudit, {
      selectedState: { card: true, deleteVisible: true, actionsShareOneRow: true },
      clearedState: { card: false, deleteHidden: true, editing: false },
    }, '密钥批量删除应与搜索框同行，并在取消选中后隐藏');

    const recordingPermissionConcurrency = await window.webContents.executeJavaScript(`
      (async () => {
        const originalApi = window.notchAPI;
        const originalMediaRecorder = window.MediaRecorder;
        const originalGetUserMedia = navigator.mediaDevices.getUserMedia;
        const waitFor = async (predicate, label, timeout = 2000) => {
          const startedAt = Date.now();
          while (!predicate()) {
            if (Date.now() - startedAt > timeout) throw new Error('timeout: ' + label);
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        };
        let releasePermission;
        let permissionRequests = 0;
        let streamRequests = 0;
        let recorderStarts = 0;
        const track = {
          readyState: 'live',
          addEventListener() {},
          stop() {},
        };
        const stream = {
          getAudioTracks: () => [track],
          getTracks: () => [track],
        };
        class FakeMediaRecorder {
          static isTypeSupported() { return true; }
          constructor() { this.mimeType = 'audio/webm'; }
          start() {
            recorderStarts += 1;
            queueMicrotask(() => this.onstart?.({ target: this }));
          }
          pause() {}
          resume() {}
          stop() { queueMicrotask(() => this.onstop?.()); }
        }
        try {
          window.MediaRecorder = FakeMediaRecorder;
          navigator.mediaDevices.getUserMedia = async () => {
            streamRequests += 1;
            return stream;
          };
          window.notchAPI = {
            ...originalApi,
            ensureMicrophone: () => {
              permissionRequests += 1;
              return new Promise((resolve) => { releasePermission = resolve; });
            },
          };
          document.getElementById('tab-button-recordings').click();
          document.getElementById('record-start').dispatchEvent(new MouseEvent('click', { bubbles: true }));
          document.getElementById('recording-new').dispatchEvent(new MouseEvent('click', { bubbles: true }));
          await waitFor(() => (
            permissionRequests === 1
            && document.getElementById('record-start').disabled
            && document.getElementById('recording-new').disabled
            && document.getElementById('home-live-transcript').textContent === '等待确认麦克风权限…'
          ), 'permission pending UI');
          const pending = {
            indicator: document.getElementById('app').classList.contains('is-recording'),
            permissionRequests,
            streamRequests,
            recorderStarts,
            startDisabled: document.getElementById('record-start').disabled,
            newDisabled: document.getElementById('recording-new').disabled,
            feedback: document.getElementById('home-live-transcript').textContent,
            drafts: document.querySelectorAll('.recording-item.is-live').length,
          };
          releasePermission(true);
          await waitFor(() => (
            recorderStarts === 1
            && window.NotchWorkspace.isRecordingActive()
            && document.querySelectorAll('.recording-item.is-live').length === 1
          ), 'recording start');
          const started = {
            indicator: document.getElementById('app').classList.contains('is-recording'),
            permissionRequests,
            streamRequests,
            recorderStarts,
            drafts: document.querySelectorAll('.recording-item.is-live').length,
            active: window.NotchWorkspace.isRecordingActive(),
          };
          document.getElementById('record-stop').click();
          await waitFor(() => (
            !window.NotchWorkspace.isRecordingActive()
            && document.querySelectorAll('.recording-item.is-live').length === 0
          ), 'recording cleanup');
          const cleaned = {
            indicator: document.getElementById('app').classList.contains('is-recording'),
            drafts: document.querySelectorAll('.recording-item.is-live').length,
            active: window.NotchWorkspace.isRecordingActive(),
          };
          return { pending, started, cleaned };
        } finally {
          if (window.NotchWorkspace.isRecordingActive()) {
            document.getElementById('record-stop').click();
            await waitFor(() => !window.NotchWorkspace.isRecordingActive(), 'emergency recording cleanup')
              .catch(() => {});
          }
          window.MediaRecorder = originalMediaRecorder;
          navigator.mediaDevices.getUserMedia = originalGetUserMedia;
          window.notchAPI = originalApi;
        }
      })()
    `);
    assert.deepEqual(recordingPermissionConcurrency, {
      pending: {
        indicator: false,
        permissionRequests: 1,
        streamRequests: 0,
        recorderStarts: 0,
        startDisabled: true,
        newDisabled: true,
        feedback: '等待确认麦克风权限…',
        drafts: 0,
      },
      started: {
        indicator: true,
        permissionRequests: 1,
        streamRequests: 1,
        recorderStarts: 1,
        drafts: 1,
        active: true,
      },
      cleaned: {
        indicator: false,
        drafts: 0,
        active: false,
      },
    }, '权限等待期间的多入口连点只能启动一次录音');

    const todoCalendarNavigation = await window.webContents.executeJavaScript(`
      new Promise((resolve) => {
        document.getElementById('tab-button-todo').click();
        const trigger = document.querySelector('.todo-deadline-trigger[data-deadline-priority="P0"]');
        trigger.click();
        const previous = document.getElementById('todo-calendar-previous');
        const next = document.getElementById('todo-calendar-next');
        if (!previous || !next) {
          resolve({ controls: false });
          return;
        }
        const base = new Date();
        const popover = document.getElementById('todo-date-popover');
        const previousRect = previous.getBoundingClientRect();
        const nextRect = next.getBoundingClientRect();
        const clicksToJanuary = 12 - base.getMonth();
        for (let index = 0; index < clicksToJanuary; index += 1) next.click();
        const expectedYear = base.getFullYear() + 1;
        const januaryLabel = document.getElementById('todo-editor-month').textContent.trim();
        const day = [...document.querySelectorAll('#todo-calendar-grid [data-day]')]
          .find((button) => button.dataset.day === '2');
        day.click();
        const selected = new Date(trigger.dataset.deadline);
        previous.click();
        resolve({
          controls: true,
          popoverVisible: !popover.hidden && getComputedStyle(popover).display !== 'none',
          controlsUsable: [previousRect.width, previousRect.height, nextRect.width, nextRect.height]
            .every((size) => size >= 18),
          januaryLabel,
          decemberLabel: document.getElementById('todo-editor-month').textContent.trim(),
          selected: [selected.getFullYear(), selected.getMonth(), selected.getDate()],
          expectedYear,
        });
      })
    `);

    assert.deepEqual(todoCalendarNavigation, {
      controls: true,
      popoverVisible: true,
      controlsUsable: true,
      januaryLabel: `${new Date().getFullYear() + 1}年 1月`,
      decemberLabel: `${new Date().getFullYear()}年 12月`,
      selected: [new Date().getFullYear() + 1, 0, 2],
      expectedYear: new Date().getFullYear() + 1,
    });

    const todoDeadlineReset = await window.webContents.executeJavaScript(`
      (() => {
        const priority = 'P0';
        const input = document.querySelector('.add-row input[data-priority="P0"]');
        const trigger = document.querySelector('.todo-deadline-trigger[data-deadline-priority="P0"]');
        const popover = document.getElementById('todo-date-popover');
        const manuallySelected = trigger.dataset.deadline;
        const submit = (text) => {
          input.value = text;
          input.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            bubbles: true,
            cancelable: true,
          }));
        };

        submit('deadline-reset-first');
        const resetDeadline = new Date(trigger.dataset.deadline);
        const now = new Date();
        submit('deadline-reset-second');

        const stored = JSON.parse(localStorage.getItem('notch-todo-data'))[priority];
        const first = stored.find((item) => item.text === 'deadline-reset-first');
        const second = stored.find((item) => item.text === 'deadline-reset-second');
        return {
          firstKeptManualDeadline: first?.deadline === manuallySelected,
          secondUsedResetDeadline: second?.deadline === trigger.dataset.deadline,
          resetSource: trigger.dataset.deadlineSource,
          resetParts: [
            resetDeadline.getFullYear(),
            resetDeadline.getMonth(),
            resetDeadline.getDate(),
            resetDeadline.getHours(),
            resetDeadline.getMinutes(),
          ],
          todayParts: [now.getFullYear(), now.getMonth(), now.getDate(), 23, 30],
          popoverHidden: popover.hidden,
        };
      })()
    `);
    assert.equal(todoDeadlineReset.firstKeptManualDeadline, true, '当前待办应使用本次手动选择的截止时间');
    assert.equal(todoDeadlineReset.secondUsedResetDeadline, true, '下一条待办不得沿用上一条的截止时间');
    assert.equal(todoDeadlineReset.resetSource, 'default');
    assert.deepEqual(todoDeadlineReset.resetParts, todoDeadlineReset.todayParts, '新建表单应重置为当天 23:30');
    assert.equal(todoDeadlineReset.popoverHidden, true, '提交后应关闭旧日期选择器');

    const todoRollover = await window.webContents.executeJavaScript(`
      (async () => {
        const RealDate = window.Date;
        let now = new RealDate(2026, 8, 11, 22).getTime();
        window.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        const triggers = [...document.querySelectorAll('.todo-deadline-trigger[data-deadline-priority]')];
        const input = document.querySelector('.add-row input[data-priority="P0"]');
        const trigger = triggers[0];
        const today = () => new RealDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 23, 30).toISOString();
        const stale = () => triggers.forEach(t => resetTodoDraftDeadline(t, new RealDate(2026, 8, 11, 22)));
        const submit = (text) => {
          input.value = text;
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
          return JSON.parse(localStorage.getItem('notch-todo-data')).P0.find(t => t.text === text)?.deadline;
        };
        try {
          stale();
          // Let the resident timer observe the previous day before crossing midnight.
          // Otherwise the test's target date may equal the real launch day's cache.
          await new Promise(resolve => setTimeout(resolve, 1200));
          now = new RealDate(2026, 8, 12, 9).getTime();
          // Real timer on the production page: there are no legacy clock DOM nodes.
          await new Promise(resolve => setTimeout(resolve, 1200));
          const automatic = triggers.every(t => t.dataset.deadline === today());
          stale();
          window.dispatchEvent(new Event('focus'));
          const wake = triggers.every(t => t.dataset.deadline === today());
          stale();
          document.dispatchEvent(new CustomEvent('notch:modechange', { detail: { expanded: true } }));
          const expand = triggers.every(t => t.dataset.deadline === today());
          stale();
          document.dispatchEvent(new CustomEvent('notch:tabchange', { detail: { tab: 'todo' } }));
          const tab = triggers.every(t => t.dataset.deadline === today());
          stale();
          input.dispatchEvent(new Event('focus'));
          const inputFocus = trigger.dataset.deadline === today();
          stale();
          trigger.click();
          const calendar = document.querySelector('#todo-calendar-grid .selected')?.dataset.day === '12'
            && trigger.dataset.deadline === today();
          closeTodoEditor();
          const submits = [];
          for (const parts of [[2026, 8, 12, 9], [2027, 0, 1, 0], [2028, 1, 29, 9], [2028, 2, 1, 9], [2028, 2, 1, 23, 50]]) {
            stale(); now = new RealDate(...parts).getTime();
            submits.push(submit('rollover-' + parts.join('-')) === today());
          }
          const manualDeadline = new RealDate(2028, 2, 5, 18).toISOString();
          trigger.dataset.deadline = manualDeadline;
          trigger.dataset.deadlineSource = 'manual';
          window.dispatchEvent(new Event('focus'));
          input.dispatchEvent(new Event('focus'));
          const manual = submit('rollover-manual') === manualDeadline;
          const resetAfterManual = trigger.dataset.deadline === today() && trigger.dataset.deadlineSource === 'default';
          return { automatic, wake, expand, tab, inputFocus, calendar, submits, manual, resetAfterManual };
        } finally {
          window.Date = RealDate;
          closeTodoEditor();
          triggers.forEach(t => resetTodoDraftDeadline(t));
        }
      })()
    `);
    assert.deepEqual(todoRollover, {
      automatic: true, wake: true, expand: true, tab: true, inputFocus: true, calendar: true,
      submits: [true, true, true, true, true], manual: true, resetAfterManual: true,
    }, '常驻跨天、唤醒和直接提交都应使用当天 23:30；本次手选日期应保留');

    await window.webContents.executeJavaScript(`
      window.__measureHomepage = function measureHomepage() {
        const surface = document.getElementById('home-bento').getBoundingClientRect();
        const protectedSelectors = {
          music: ['.music-copy', '.music-controls'],
          pomodoro: ['.pomodoro-readout', '.pomodoro-toggle', '.pomodoro-reset:not([hidden])'],
          recorder: ['.recorder-head', '.home-transcript:not([hidden])', '.recorder-controls'],
          windows: ['.tile-head', '.window-list'],
          mirror: ['.mirror-stage'],
          note: ['.note-toolbar', '.note-body'],
          commands: ['.tile-head', '.command-add', '.command-list'],
        };
        const tiles = [...document.querySelectorAll('#home-bento [data-home-module]')]
          .filter((tile) => !tile.hidden)
          .map((tile) => {
            const rect = tile.getBoundingClientRect();
            const regions = (protectedSelectors[tile.dataset.homeModule] || [])
              .map((selector) => tile.querySelector(selector))
              .filter(Boolean)
              .map((node) => {
                const region = node.getBoundingClientRect();
                return { left: region.left, top: region.top, right: region.right, bottom: region.bottom };
              })
              .filter((region) => region.right > region.left && region.bottom > region.top);
            const outsideControls = [...tile.querySelectorAll('button:not([hidden]), input:not([hidden]), textarea:not([hidden])')]
              .filter((control) => {
                const child = control.getBoundingClientRect();
                return child.width > 0 && child.height > 0 && !(
                  child.left >= rect.left - 1 && child.right <= rect.right + 1
                  && child.top >= rect.top - 1 && child.bottom <= rect.bottom + 1
                );
              })
              .map((control) => {
                const controlRect = control.getBoundingClientRect();
                return {
                  name: control.id || control.className || control.tagName,
                  rect: { left: controlRect.left, top: controlRect.top, right: controlRect.right, bottom: controlRect.bottom },
                };
              });
            return {
              id: tile.dataset.homeModule,
              rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
              controlsInside: outsideControls.length === 0,
              outsideControls,
              variant: tile.dataset.layoutVariant,
              area: Number(tile.dataset.layoutWidth) * Number(tile.dataset.layoutHeight),
              regions,
            };
          });
        return {
          surface: { left: surface.left, top: surface.top, right: surface.right, bottom: surface.bottom },
          tiles,
          sizeControls: [...document.querySelectorAll('#home-bento [data-widget-size-cycle]')].map((control) => ({
            hidden: control.hidden,
            disabled: control.disabled,
            tabIndex: control.tabIndex,
            size: control.dataset.currentSize,
          })),
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          ghostCount: document.querySelectorAll('.home-layout-ghost').length,
          animations: document.getElementById('home-bento').getAnimations().map((animation) => ({
            name: animation.animationName || '',
            playState: animation.playState,
            target: animation.effect?.target?.className || '',
            duration: animation.effect?.getTiming?.().duration,
          })),
        };
      };
      void 0;
    `);

    function assertHomepageMeasurement(measurement, visibleCount) {
      assert.equal(measurement.tiles.length, visibleCount);
      assert.equal(measurement.tiles.reduce((total, tile) => total + tile.area, 0), 48);
      const outside = measurement.tiles.filter((tile) => !tile.controlsInside)
        .map((tile) => `${tile.id}(${tile.variant}): ${JSON.stringify(tile.outsideControls)} tile=${JSON.stringify(tile.rect)}`);
      assert.deepEqual(outside, [], `组件控件必须保持在各自卡片内：${outside.join('; ')}`);
      assert.equal(measurement.reducedMotion, true);
      assert.equal(measurement.ghostCount, 0, '减弱动态效果时不得创建 Auto Layout ghost');
      assert.ok(
        measurement.animations.every((animation) => Number(animation.duration) <= 0.01),
        `减弱动态效果时不得创建有感布局动画：${JSON.stringify(measurement.animations)}`
      );
      measurement.tiles.forEach((tile) => {
        assert.ok(tile.rect.left >= measurement.surface.left - 1, `${tile.id} 越过首页左边界`);
        assert.ok(tile.rect.right <= measurement.surface.right + 1, `${tile.id} 越过首页右边界`);
        assert.ok(tile.rect.top >= measurement.surface.top - 1, `${tile.id} 越过首页上边界`);
        assert.ok(tile.rect.bottom <= measurement.surface.bottom + 1, `${tile.id} 越过首页下边界`);
        assert.ok(['mini', 'compact', 'wide', 'tall', 'full'].includes(tile.variant));
        for (let left = 0; left < tile.regions.length; left += 1) {
          for (let right = left + 1; right < tile.regions.length; right += 1) {
            const a = tile.regions[left];
            const b = tile.regions[right];
            const overlaps = a.left < b.right - 1 && a.right > b.left + 1
              && a.top < b.bottom - 1 && a.bottom > b.top + 1;
            assert.equal(overlaps, false, `${tile.id}(${tile.variant}) 的关键内容区域发生重叠：${JSON.stringify([a, b])}`);
          }
        }
      });
      for (let left = 0; left < measurement.tiles.length; left += 1) {
        for (let right = left + 1; right < measurement.tiles.length; right += 1) {
          const a = measurement.tiles[left].rect;
          const b = measurement.tiles[right].rect;
          const overlaps = a.left < b.right - 1 && a.right > b.left + 1
            && a.top < b.bottom - 1 && a.bottom > b.top + 1;
          assert.equal(overlaps, false, '首页组件矩形不得重叠');
        }
      }
      if (visibleCount < 7) {
        assert.ok(measurement.sizeControls.every((control) => control.hidden && control.disabled && control.tabIndex === -1));
      } else {
        assert.ok(measurement.sizeControls.every((control) => !control.hidden && !control.disabled && control.tabIndex === 0));
      }
    }

    for (const [width, height] of [[1240, 616], [1000, 576]]) {
      window.setSize(width, height);
      const matrix = await window.webContents.executeJavaScript(`
        (async () => {
          const ids = ['music', 'pomodoro', 'recorder', 'windows', 'mirror', 'note', 'commands'];
          ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
          const results = [];
          for (let count = 7; count >= 1; count -= 1) {
            document.getElementById('tab-button-home').click();
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            results.push(window.__measureHomepage());
            if (count > 1) {
              document.getElementById('tab-button-settings').click();
              const input = document.querySelector('[data-settings-home-module="' + ids[7 - count] + '"]');
              input.checked = false;
              input.dispatchEvent(new Event('change', { bubbles: true }));
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
          }
          return results;
        })()
      `);
      matrix.forEach((measurement, index) => assertHomepageMeasurement(measurement, 7 - index));

      const finalWidgetGuard = await window.webContents.executeJavaScript(`
        (async () => {
          document.getElementById('tab-button-settings').click();
          const enabled = [...document.querySelectorAll('[data-settings-home-module]')].find((input) => input.checked);
          enabled.checked = false;
          enabled.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 20));
          return {
            checked: enabled.checked,
            visibleCount: window.NotchHome.getVisibility().visibleIds.length,
            storedCount: JSON.parse(localStorage.getItem('notch-home-hidden-modules-v1')).length,
            message: document.getElementById('status-toast-message').textContent,
          };
        })()
      `);
      assert.equal(finalWidgetGuard.checked, true);
      assert.equal(finalWidgetGuard.visibleCount, 1);
      assert.equal(finalWidgetGuard.storedCount, 6);
      assert.match(finalWidgetGuard.message, /至少保留一个/);
    }

    const transactionAudit = await window.webContents.executeJavaScript(`
      (() => {
        const ids = ['music', 'pomodoro', 'recorder', 'windows', 'mirror', 'note', 'commands'];
        ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
        const first = window.NotchHome.setModuleVisible('mirror', false);
        const second = window.NotchHome.setModuleVisible('note', false);
        const rapidHidden = [...window.NotchHome.getVisibility().hiddenIds];
        ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
        window.NotchHome.setModuleVisible('commands', false);
        window.NotchHome.setModuleVisible('commands', true);
        window.NotchHome.setModuleVisible('commands', false);
        let eventCount = 0;
        const onChange = () => { eventCount += 1; };
        document.addEventListener('notch:home-modules-changed', onChange);
        const storageBeforeNoop = localStorage.getItem('notch-home-hidden-modules-v1');
        const noop = window.NotchHome.setModuleVisible('commands', false);
        const noOpStorageStable = storageBeforeNoop === localStorage.getItem('notch-home-hidden-modules-v1');
        document.removeEventListener('notch:home-modules-changed', onChange);
        const beforeRollback = {
          hidden: JSON.stringify(window.NotchHome.getVisibility().hiddenIds),
          stored: localStorage.getItem('notch-home-hidden-modules-v1'),
          visible: [...document.querySelectorAll('[data-home-module]')].filter((tile) => !tile.hidden).map((tile) => tile.dataset.homeModule).join(','),
          styles: [...document.querySelectorAll('[data-home-module]')].map((tile) => tile.getAttribute('style')).join('|'),
        };
        const originalResolver = window.NotchDomain.resolveHomeWidgetLayout;
        window.NotchDomain.resolveHomeWidgetLayout = () => null;
        const rollback = window.NotchHome.setModuleVisible('music', false);
        window.NotchDomain.resolveHomeWidgetLayout = originalResolver;
        const afterRollback = {
          hidden: JSON.stringify(window.NotchHome.getVisibility().hiddenIds),
          stored: localStorage.getItem('notch-home-hidden-modules-v1'),
          visible: [...document.querySelectorAll('[data-home-module]')].filter((tile) => !tile.hidden).map((tile) => tile.dataset.homeModule).join(','),
          styles: [...document.querySelectorAll('[data-home-module]')].map((tile) => tile.getAttribute('style')).join('|'),
        };
        ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
        const originalWorkspace = window.NotchWorkspace;
        window.NotchWorkspace = { ...originalWorkspace, isRecordingActive: () => true };
        document.dispatchEvent(new CustomEvent('notch:recording-state-changed', { detail: { active: true } }));
        const recordingGuard = window.NotchHome.setModuleVisible('recorder', false);
        window.NotchWorkspace = originalWorkspace;
        const durations = [];
        for (let index = 0; index < 100; index += 1) {
          const start = performance.now();
          window.NotchHome.setModuleVisible('note', index % 2 === 0 ? false : true);
          durations.push(performance.now() - start);
        }
        durations.sort((a, b) => a - b);
        return {
          first, second, rapidHidden, noop, eventCount,
          noOpStorageStable,
          rollback, rollbackStable: JSON.stringify(beforeRollback) === JSON.stringify(afterRollback),
          recordingGuard,
          p95: durations[Math.floor(durations.length * .95)],
          maximum: durations[durations.length - 1],
          animationCount: document.getElementById('home-bento').getAnimations().length,
        };
      })()
    `);
    assert.equal(transactionAudit.first.ok, true);
    assert.equal(transactionAudit.second.ok, true);
    assert.deepEqual(transactionAudit.rapidHidden, ['mirror', 'note']);
    assert.equal(transactionAudit.noop.changed, false);
    assert.equal(transactionAudit.eventCount, 0);
    assert.equal(transactionAudit.noOpStorageStable, true);
    assert.equal(transactionAudit.rollback.error, 'layout_invalid');
    assert.equal(transactionAudit.rollbackStable, true);
    assert.equal(transactionAudit.recordingGuard.error, 'recording_active');
    assert.ok(transactionAudit.p95 < 16, `显隐事务 p95 ${transactionAudit.p95.toFixed(2)}ms 超过 16ms`);
    assert.ok(transactionAudit.maximum < 50, `显隐事务最长 ${transactionAudit.maximum.toFixed(2)}ms 超过 50ms`);
    assert.ok(transactionAudit.animationCount <= 1);

    const persistenceAndRecorderAudit = await window.webContents.executeJavaScript(`
      (() => {
        const ids = ['music', 'pomodoro', 'recorder', 'windows', 'mirror', 'note', 'commands'];
        ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
        const originalSetItem = Storage.prototype.setItem;
        const storedBefore = localStorage.getItem('notch-home-hidden-modules-v1');
        Storage.prototype.setItem = function setItem(key, value) {
          if (key === 'notch-home-hidden-modules-v1') throw new Error('simulated quota failure');
          return originalSetItem.call(this, key, value);
        };
        const degraded = window.NotchHome.setModuleVisible('mirror', false);
        const degradedState = window.NotchHome.getVisibility();
        const degradedStatus = document.getElementById('settings-home-module-status').textContent;
        const degradedStorageStable = storedBefore === localStorage.getItem('notch-home-hidden-modules-v1');
        ['music', 'pomodoro', 'recorder', 'windows', 'note'].forEach((id) => {
          window.NotchHome.setModuleVisible(id, false);
        });
        const rejectedWhileDirty = window.NotchHome.setModuleVisible('commands', false);
        Storage.prototype.setItem = originalSetItem;
        const recovered = window.NotchHome.setModuleVisible('music', true);
        const recoveredState = window.NotchHome.getVisibility();
        const recoveredStored = JSON.parse(localStorage.getItem('notch-home-hidden-modules-v1'));

        ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
        const recorderHidden = window.NotchHome.setModuleVisible('recorder', false);
        const originalWorkspace = window.NotchWorkspace;
        window.NotchWorkspace = { ...originalWorkspace, isRecordingActive: () => true };
        document.dispatchEvent(new CustomEvent('notch:recording-state-changed', { detail: { active: true } }));
        const recorderSwitch = document.querySelector('[data-settings-home-module="recorder"]');
        const hiddenSwitchEnabled = !recorderSwitch.disabled && !recorderSwitch.checked;
        const recorderRestored = window.NotchHome.setModuleVisible('recorder', true);
        document.dispatchEvent(new CustomEvent('notch:recording-state-changed', { detail: { active: true } }));
        const visibleSwitchLocked = recorderSwitch.disabled && recorderSwitch.checked;
        const recordingsActionAvailable = !document.getElementById('recording-new').disabled;
        window.NotchWorkspace = originalWorkspace;
        document.dispatchEvent(new CustomEvent('notch:recording-state-changed', { detail: { active: false } }));

        const noteInput = document.getElementById('home-note');
        noteInput.focus();
        const noteTile = noteInput.closest('[data-home-module]');
        window.NotchHome.setModuleVisible('note', false);
        const focusReleased = !noteTile.contains(document.activeElement)
          && noteTile.hidden
          && noteTile.querySelector('[data-widget-size-cycle]').tabIndex === -1;
        window.NotchHome.setModuleVisible('note', true);
        return {
          degraded,
          degradedPersisted: degradedState.persisted,
          degradedStorageStable,
          degradedStatus,
          rejectedWhileDirty,
          recovered,
          recoveredPersisted: recoveredState.persisted,
          recoveredStored,
          recorderHidden,
          hiddenSwitchEnabled,
          recorderRestored,
          visibleSwitchLocked,
          recordingsActionAvailable,
          focusReleased,
        };
      })()
    `);
    assert.equal(persistenceAndRecorderAudit.degraded.ok, true);
    assert.equal(persistenceAndRecorderAudit.degraded.persisted, false);
    assert.equal(persistenceAndRecorderAudit.degradedPersisted, false);
    assert.equal(persistenceAndRecorderAudit.degradedStorageStable, true);
    assert.match(persistenceAndRecorderAudit.degradedStatus, /仅当前会话/);
    assert.equal(persistenceAndRecorderAudit.rejectedWhileDirty.ok, false);
    assert.equal(persistenceAndRecorderAudit.rejectedWhileDirty.persisted, false);
    assert.equal(persistenceAndRecorderAudit.recovered.ok, true);
    assert.equal(persistenceAndRecorderAudit.recovered.persisted, true);
    assert.equal(persistenceAndRecorderAudit.recoveredPersisted, true);
    assert.ok(Array.isArray(persistenceAndRecorderAudit.recoveredStored));
    assert.equal(persistenceAndRecorderAudit.recorderHidden.ok, true);
    assert.equal(persistenceAndRecorderAudit.hiddenSwitchEnabled, true);
    assert.equal(persistenceAndRecorderAudit.recorderRestored.ok, true);
    assert.equal(persistenceAndRecorderAudit.visibleSwitchLocked, true);
    assert.equal(persistenceAndRecorderAudit.recordingsActionAvailable, true);
    assert.equal(persistenceAndRecorderAudit.focusReleased, true);

    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
    });
    const panelMotionAudit = await window.webContents.executeJavaScript(`
      (async () => {
        const appSurface = document.getElementById('app');
        appSurface.classList.remove('expanded', 'opening', 'closing');
        appSurface.classList.add('collapsed');
        const waitForClass = async (name) => {
          const deadline = performance.now() + 5000;
          while (performance.now() < deadline) {
            if (appSurface.classList.contains(name)) return true;
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          return false;
        };
        document.getElementById('notch').click();
        const opened = await waitForClass('expanded');
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const tileEntranceAnimations = [...document.querySelectorAll('#home-bento [data-home-module]')]
          .flatMap((tile) => tile.getAnimations())
          .filter((animation) => animation.animationName === 'bento-masonry-in').length;
        const contentLayerHasScale = [
          document.querySelector('.panel > .topbar'),
          document.querySelector('.panel > .panels'),
        ].filter(Boolean).some((layer) => layer.getAnimations().some((animation) => (
          animation.effect?.getKeyframes?.().some((frame) => {
            if (!frame.transform || frame.transform === 'none') return false;
            const matrix = new DOMMatrixReadOnly(frame.transform);
            const scaleX = Math.hypot(matrix.a, matrix.b);
            const scaleY = Math.hypot(matrix.c, matrix.d);
            return Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001;
          })
        )));
        const masonryReveal = document.getElementById('home-bento').classList.contains('masonry-reveal');
        document.getElementById('notch').click();
        const collapsed = await waitForClass('collapsed');
        return { opened, collapsed, tileEntranceAnimations, contentLayerHasScale, masonryReveal };
      })()
    `);
    assert.equal(panelMotionAudit.opened, true);
    assert.equal(panelMotionAudit.collapsed, true);
    assert.equal(panelMotionAudit.tileEntranceAnimations, 0, '展开时不得再同时启动七张卡片的错峰缩放入场');
    assert.equal(panelMotionAudit.masonryReveal, false, '首页卡片不应在每次展开时重播入场');
    assert.equal(panelMotionAudit.contentLayerHasScale, false, '展开/收起不应缩放整个大面积内容层');

    const lifecycleAudit = await window.webContents.executeJavaScript(`
      (async () => {
        const ids = ['music', 'pomodoro', 'recorder', 'windows', 'mirror', 'note', 'commands'];
        ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
        document.getElementById('tab-button-home').click();
        document.getElementById('app').classList.remove('collapsed', 'closing', 'opening');
        document.getElementById('app').classList.add('expanded');
        document.dispatchEvent(new CustomEvent('notch:modechange', { detail: { expanded: true } }));
        let windowScans = 0;
        window.notchAPI = {
          listWindows: async () => { windowScans += 1; return { items: [] }; },
        };
        await new Promise((resolve) => setTimeout(resolve, 30));
        windowScans = 0;
        window.NotchHome.setModuleVisible('windows', false);
        await window.NotchWorkspace.refreshWindows(true);
        await window.NotchWorkspace.refreshWindows(true);
        const scansWhileHidden = windowScans;
        window.NotchHome.setModuleVisible('windows', true);
        await new Promise((resolve) => setTimeout(resolve, 30));
        const scansAfterRestore = windowScans;

        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        window.NotchHome.setModuleVisible('music', false);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const musicStopped = document.getElementById('music-color-bends').dataset.effectRunning === 'false';
        window.NotchHome.setModuleVisible('music', true);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const musicIdleAfterRestore = document.getElementById('music-color-bends').dataset.effectRunning === 'false';
        const musicTile = document.getElementById('music-color-bends').parentElement;
        musicTile.dispatchEvent(new PointerEvent('pointerenter'));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const musicAnimatingOnHover = document.getElementById('music-color-bends').dataset.effectRunning === 'true';
        musicTile.dispatchEvent(new PointerEvent('pointerleave'));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const musicStoppedAfterHover = document.getElementById('music-color-bends').dataset.effectRunning === 'false';

        const minutes = document.getElementById('pomodoro-minutes');
        const seconds = document.getElementById('pomodoro-seconds');
        minutes.value = '00';
        seconds.value = '10';
        seconds.dispatchEvent(new Event('blur'));
        document.getElementById('pomodoro-toggle').click();
        const before = Number(minutes.value) * 60 + Number(seconds.value);
        window.NotchHome.setModuleVisible('pomodoro', false);
        await new Promise((resolve) => setTimeout(resolve, 1150));
        const whileHidden = Number(minutes.value) * 60 + Number(seconds.value);
        window.NotchHome.setModuleVisible('pomodoro', true);
        const after = Number(minutes.value) * 60 + Number(seconds.value);
        document.getElementById('pomodoro-reset').click();
        return {
          scansWhileHidden,
          scansAfterRestore,
          musicStopped,
          musicIdleAfterRestore,
          musicAnimatingOnHover,
          musicStoppedAfterHover,
          before,
          whileHidden,
          after,
        };
      })()
    `);
    assert.equal(lifecycleAudit.scansWhileHidden, 0);
    assert.equal(lifecycleAudit.scansAfterRestore, 1);
    assert.equal(lifecycleAudit.musicStopped, true);
    assert.equal(lifecycleAudit.musicIdleAfterRestore, true);
    assert.equal(lifecycleAudit.musicAnimatingOnHover, true);
    assert.equal(lifecycleAudit.musicStoppedAfterHover, true);
    assert.ok(lifecycleAudit.whileHidden < lifecycleAudit.before, '番茄钟隐藏后应继续计时');
    assert.equal(lifecycleAudit.after, lifecycleAudit.whileHidden);

    const idlePerformanceAudit = await window.webContents.executeJavaScript(`
      (async () => {
        const appSurface = document.getElementById('app');
        const canvas = document.getElementById('music-color-bends');
        document.getElementById('tab-button-home').click();
        appSurface.classList.remove('collapsed');
        appSurface.classList.add('expanded');
        document.dispatchEvent(new CustomEvent('notch:modechange', { detail: { expanded: true } }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const stoppedWhileExpandedIdle = canvas.dataset.effectRunning === 'false';
        const hasInfinitePanelEffect = document.getElementById('panel').getAnimations({ subtree: true })
          .some((animation) => animation.animationName === 'bento-border-breathe'
            && animation.effect?.getTiming?.().iterations === Infinity);
        const panelBackdropFilter = getComputedStyle(document.getElementById('panel'), '::before').backdropFilter;
        appSurface.classList.remove('expanded');
        appSurface.classList.add('collapsed');
        document.dispatchEvent(new CustomEvent('notch:modechange', { detail: { expanded: false } }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const stoppedWhileCollapsed = canvas.dataset.effectRunning === 'false';
        appSurface.classList.remove('collapsed');
        appSurface.classList.add('expanded');
        document.dispatchEvent(new CustomEvent('notch:modechange', { detail: { expanded: true } }));
        return {
          stoppedWhileExpandedIdle,
          stoppedWhileCollapsed,
          hasInfinitePanelEffect,
          panelBackdropFilter,
        };
      })()
    `);
    assert.equal(idlePerformanceAudit.stoppedWhileExpandedIdle, true, '首页静置时 WebGL 不得保留空转 RAF');
    assert.equal(idlePerformanceAudit.stoppedWhileCollapsed, true, '收起后 WebGL 不得保留空转 RAF');
    assert.equal(idlePerformanceAudit.hasInfinitePanelEffect, false, '展开后不得运行大面积无限边框滤镜动画');
    assert.equal(idlePerformanceAudit.panelBackdropFilter, 'none', '近乎不透明的面板不得使用大面积实时背景模糊');

    const autoLayoutMotionAudit = await window.webContents.executeJavaScript(`
      (async () => {
        const ids = ['music', 'pomodoro', 'recorder', 'windows', 'mirror', 'note', 'commands'];
        ids.forEach((id) => window.NotchHome.setModuleVisible(id, true));
        document.getElementById('tab-button-home').click();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const sizeButton = document.querySelector('[data-widget-size-cycle="music"]');
        const beforeSize = sizeButton.dataset.currentSize;
        sizeButton.click();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const ghosts = [...document.querySelectorAll('.home-layout-ghost')];
        const tileAnimations = [...document.querySelectorAll('#home-bento [data-home-module]:not([hidden])')]
          .flatMap((tile) => tile.getAnimations());
        const tileDurations = tileAnimations
          .map((animation) => Number(animation.effect?.getTiming?.().duration) || 0)
          .filter((duration) => duration > 0);
        const animatedOpacities = tileAnimations.flatMap((animation) => (
          animation.effect?.getKeyframes?.().map((frame) => Number(frame.opacity)).filter(Number.isFinite) || []
        ));
        const minimumTileOpacity = animatedOpacities.length ? Math.min(...animatedOpacities) : 1;
        const realTileHasScale = [...document.querySelectorAll('#home-bento [data-home-module]:not([hidden])')]
          .some((tile) => tile.getAnimations().some((animation) => (
            animation.effect?.getKeyframes?.().some((frame) => /scale/.test(String(frame.transform || '')))
          )));
        const during = {
          beforeSize,
          afterSize: sizeButton.dataset.currentSize,
          ghostCount: ghosts.length,
          tileDurations,
          minimumTileOpacity,
          realTileHasScale,
        };
        await new Promise((resolve) => setTimeout(resolve, 700));
        const ghostsAfter = document.querySelectorAll('.home-layout-ghost').length;
        const tileAnimationsAfter = [...document.querySelectorAll('#home-bento [data-home-module]:not([hidden])')]
          .reduce((count, tile) => count + tile.getAnimations().length, 0);
        sizeButton.click();
        sizeButton.click();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const rapidGhostIds = [...document.querySelectorAll('.home-layout-ghost')]
          .map((ghost) => ghost.dataset.homeLayoutGhost);
        const rapidDuplicateGhosts = new Set(rapidGhostIds).size !== rapidGhostIds.length;
        const rapidMaxTileAnimations = Math.max(...[...document.querySelectorAll('#home-bento [data-home-module]:not([hidden])')]
          .map((tile) => tile.getAnimations().length));
        await new Promise((resolve) => setTimeout(resolve, 700));
        return {
          ...during,
          ghostsAfter,
          tileAnimationsAfter,
          rapidDuplicateGhosts,
          rapidMaxTileAnimations,
          rapidGhostsAfter: document.querySelectorAll('.home-layout-ghost').length,
        };
      })()
    `);
    assert.notEqual(autoLayoutMotionAudit.afterSize, autoLayoutMotionAudit.beforeSize);
    assert.equal(autoLayoutMotionAudit.ghostCount, 0, '尺寸切换不得用空外壳遮成黑块');
    assert.ok(
      autoLayoutMotionAudit.tileDurations.length > 0
        && autoLayoutMotionAudit.tileDurations.every((duration) => duration >= 500 && duration <= 650),
      'Auto Layout 应保留过程感，也不得拖沓'
    );
    assert.ok(autoLayoutMotionAudit.minimumTileOpacity >= 0.72, '重排期间真实卡片不得熄灭成黑块');
    assert.equal(autoLayoutMotionAudit.realTileHasScale, true, '真实卡片应恢复连续 FLIP 几何过渡');
    assert.equal(autoLayoutMotionAudit.ghostsAfter, 0, 'Auto Layout ghost 必须在动画后清理');
    assert.equal(autoLayoutMotionAudit.tileAnimationsAfter, 0, '重排动画结束后不得残留组件动画');
    assert.equal(autoLayoutMotionAudit.rapidDuplicateGhosts, false, '连续切换必须先清理上一轮 Auto Layout ghost');
    assert.ok(autoLayoutMotionAudit.rapidMaxTileAnimations <= 1, '连续切换不得叠加多轮组件动画');
    assert.equal(autoLayoutMotionAudit.rapidGhostsAfter, 0, '连续切换结束后不得残留 Auto Layout ghost');
    await checkContinuousRecording(window.webContents);
  } finally {
    if (window.webContents.debugger.isAttached()) window.webContents.debugger.detach();
    window.destroy();
  }
}

main().then(
  () => { diagnostic('Renderer interaction checks passed'); app.quit(); },
  (error) => {
    diagnostic(error.stack);
    app.exit(1);
  }
);
