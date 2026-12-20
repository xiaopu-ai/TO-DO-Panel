(function initWorkspace() {
  const Domain = window.NotchDomain;
  if (!Domain) return;

  const COMMANDS_KEY = 'notch-home-commands';
  const LINKS_KEY = 'notch-link-groups';
  const RECORDINGS_KEY = 'notch-recordings';
  const HIDDEN_WINDOWS_KEY = 'notch-hidden-windows';

  const COPY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
  const DELETE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M7 7l1 12h8l1-12"/></svg>';
  const ADD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  const EDIT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 20 4.5-1 10-10-3.5-3.5-10 10zM13.8 6.7l3.5 3.5"/></svg>';
  const OPEN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5h5v5M19 5l-8 8"/><path d="M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';

  function uid(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `${prefix}-${window.crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  // 删除类操作统一给 5 秒撤销。commit 用于「撤销窗口过了才真正执行」的不可逆动作
  //（删磁盘文件、删保险库记录）；被下一条提示顶掉或页面卸载时同样会触发。
  function offerUndo(message, undo, commit) {
    if (typeof showStatusToast !== 'function') {
      if (commit) commit();
      return;
    }
    showStatusToast(message, { actionLabel: '撤销', duration: 5000, onAction: undo, onExpire: commit });
  }

  function restoreCommands(before) {
    // 撤销窗口内新增的指令保留在前面（新增是插到头部的）。
    const known = new Set(before.map((item) => item.id));
    commands = [...commands.filter((item) => !known.has(item.id)), ...before];
    persistCommands();
    renderCommands();
  }

  function restoreLinkGroups(before) {
    linkGroups = before;
    persistLinks();
    renderLinkGroups();
  }

  function loadJson(key, fallback) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key));
      return parsed == null ? fallback : parsed;
    } catch (error) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  function formatClock(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function formatShortDate(timestamp) {
    return new Intl.DateTimeFormat('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  }

  // ============ 常用指令 ============
  const commandInput = document.getElementById('command-add');
  const commandList = document.getElementById('command-list');
  const commandBulkDelete = document.getElementById('command-bulk-delete');
  let commands = loadJson(COMMANDS_KEY, [])
    .map((item) => Domain.createCommand(item && item.text, item && item.id, item && item.createdAt))
    .filter(Boolean);
  let commandSelection = new Set();
  let commandSelectionAnchor = null;

  function persistCommands() {
    saveJson(COMMANDS_KEY, commands);
  }

  function renderCommands() {
    if (!commandList) return;
    commandList.replaceChildren();
    if (commandBulkDelete) {
      commandBulkDelete.hidden = commandSelection.size === 0;
      commandBulkDelete.textContent = '删除';
      commandBulkDelete.setAttribute('aria-label', commandSelection.size
        ? `删除 ${commandSelection.size} 项`
        : '删除所选');
    }
    if (!commands.length) {
      const empty = document.createElement('div');
      empty.className = 'command-empty';
      empty.textContent = '把常用命令、提示词或回复模板放在这里';
      commandList.appendChild(empty);
      return;
    }
    commands.forEach((command) => {
      const row = document.createElement('div');
      row.className = `command-item${commandSelection.has(command.id) ? ' multi-selected' : ''}`;
      row.dataset.id = command.id;

      const textButton = document.createElement('button');
      textButton.className = 'command-text';
      textButton.type = 'button';
      textButton.dataset.action = 'edit-command';
      textButton.title = '点击修改';
      textButton.textContent = command.text;

      const actions = document.createElement('div');
      actions.className = 'command-actions';
      const copy = document.createElement('button');
      copy.className = 'icon-button';
      copy.type = 'button';
      copy.dataset.action = 'copy-command';
      copy.setAttribute('aria-label', '复制指令');
      copy.innerHTML = COPY_ICON;
      const remove = document.createElement('button');
      remove.className = 'icon-button danger';
      remove.type = 'button';
      remove.dataset.action = 'delete-command';
      remove.setAttribute('aria-label', '删除指令');
      remove.innerHTML = DELETE_ICON;
      actions.append(copy, remove);
      row.append(textButton, actions);
      commandList.appendChild(row);
    });
  }

  function editCommand(row) {
    const command = commands.find((item) => item.id === row.dataset.id);
    if (!command || row.querySelector('input')) return;
    const button = row.querySelector('.command-text');
    const input = document.createElement('input');
    input.className = 'command-edit';
    input.value = command.text;
    button.replaceWith(input);
    input.focus();
    input.select();
    let finished = false;
    const finish = (save) => {
      if (finished) return;
      finished = true;
      const value = input.value.trim();
      if (save && value) command.text = value;
      persistCommands();
      renderCommands();
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) finish(true);
      if (event.key === 'Escape') finish(false);
    });
  }

  if (commandInput) {
    commandInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.repeat) return;
      event.preventDefault();
      const command = Domain.createCommand(commandInput.value, uid('command'), Date.now());
      if (!command) return;
      commands.unshift(command);
      commandInput.value = '';
      persistCommands();
      renderCommands();
    });
  }

  if (commandList) {
    commandList.addEventListener('click', async (event) => {
      const row = event.target.closest('.command-item');
      if (!row) return;
      const command = commands.find((item) => item.id === row.dataset.id);
      if (!command) return;
      if (event.shiftKey) {
        event.preventDefault();
        const result = Domain.updateRangeSelection(
          commands.map((item) => item.id),
          [...commandSelection],
          command.id,
          commandSelectionAnchor,
          true
        );
        commandSelection = new Set(result.selected);
        commandSelectionAnchor = result.anchor;
        renderCommands();
        return;
      }
      commandSelectionAnchor = command.id;
      const action = event.target.closest('[data-action]');
      if (!action) return;
      if (action.dataset.action === 'edit-command') editCommand(row);
      if (action.dataset.action === 'delete-command') {
        const before = commands;
        commands = commands.filter((item) => item.id !== command.id);
        commandSelection.delete(command.id);
        persistCommands();
        renderCommands();
        offerUndo('指令已删除', () => restoreCommands(before));
      }
      if (action.dataset.action === 'copy-command' && window.notchAPI) {
        const copied = await window.notchAPI.writeClipboard({ type: 'text', text: command.text });
        if (copied) {
          row.classList.add('copied');
          setTimeout(() => row.classList.remove('copied'), 700);
        }
      }
    });
  }
  commandBulkDelete?.addEventListener('click', () => {
    if (!commandSelection.size) return;
    const before = commands;
    commands = commands.filter((command) => !commandSelection.has(command.id));
    commandSelection.clear();
    commandSelectionAnchor = null;
    persistCommands();
    renderCommands();
    offerUndo(`已删除 ${before.length - commands.length} 条指令`, () => restoreCommands(before));
  });

  // ============ 链接收藏夹 ============
  const linkInput = document.getElementById('link-add');
  const linkBulkDelete = document.getElementById('link-bulk-delete');
  const linkGroupsEl = document.getElementById('link-groups');
  const linksStatus = document.getElementById('links-status');
  let linkGroups = loadJson(LINKS_KEY, []);
  if (!Array.isArray(linkGroups)) linkGroups = [];
  let linkSelection = new Set();
  let linkSelectionAnchor = null;
  let addingLinkGroupId = '';

  function persistLinks() {
    saveJson(LINKS_KEY, linkGroups);
  }

  function setLinksStatus(message, tone = '') {
    if (linksStatus) {
      linksStatus.textContent = '';
      linksStatus.dataset.tone = tone;
    }
    if (message && typeof showStatusToast === 'function') showStatusToast(message);
  }

  function allLinks() {
    return linkGroups.flatMap((group) => Array.isArray(group.links) ? group.links : []);
  }

  function updateLinkBulkAction() {
    if (!linkBulkDelete) return;
    linkBulkDelete.hidden = linkSelection.size === 0;
    linkBulkDelete.textContent = '删除';
    linkBulkDelete.setAttribute('aria-label', linkSelection.size
      ? `删除 ${linkSelection.size} 项`
      : '删除所选');
  }

  function linkHostname(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch (error) {
      return url;
    }
  }

  function createIconButton(action, label, icon, danger = false) {
    const button = document.createElement('button');
    button.className = `icon-button${danger ? ' danger' : ''}`;
    button.type = 'button';
    button.dataset.action = action;
    button.setAttribute('aria-label', label);
    button.innerHTML = icon;
    return button;
  }

  function renderLinkGroups() {
    if (!linkGroupsEl) return;
    linkGroupsEl.replaceChildren();
    updateLinkBulkAction();
    if (!linkGroups.length) {
      const empty = document.createElement('div');
      empty.className = 'links-empty';
      empty.innerHTML = '<strong>还没有链接</strong><span>粘贴一个网址，TO-DO Panel 会读取标题并放进合适的分组。</span>';
      linkGroupsEl.appendChild(empty);
      return;
    }

    linkGroups.forEach((group) => {
      const section = document.createElement('section');
      section.className = `link-group${group.collapsed ? ' collapsed' : ''}`;
      section.dataset.groupId = group.id;

      const header = document.createElement('header');
      header.className = 'link-group-head';
      const toggle = document.createElement('button');
      toggle.className = 'group-toggle';
      toggle.type = 'button';
      toggle.dataset.action = 'toggle-group';
      toggle.setAttribute('aria-label', group.collapsed ? '展开分组' : '折叠分组');
      toggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 10 4 4 4-4"/></svg>';
      const name = document.createElement('input');
      name.className = 'group-name-input';
      name.value = String(group.name || '未命名分组');
      name.dataset.action = 'rename-group';
      name.setAttribute('aria-label', '分组名称');
      const count = document.createElement('span');
      count.className = 'group-count';
      count.textContent = `${Array.isArray(group.links) ? group.links.length : 0}`;
      header.append(toggle, name, count);
      header.appendChild(createIconButton('add-link-to-group', `在“${group.name || '当前分组'}”中新增链接`, ADD_ICON));
      header.appendChild(createIconButton('delete-group', '删除分组及其中所有链接', DELETE_ICON, true));

      const body = document.createElement('div');
      body.className = 'link-group-body';
      if (addingLinkGroupId === group.id) {
        const addRow = document.createElement('div');
        addRow.className = 'group-link-add';
        addRow.innerHTML = `<input data-group-link-input type="text" placeholder="粘贴网址并回车，添加到此分组" aria-label="添加链接到${String(group.name || '当前分组').replace(/[<>"&]/g, '')}" autocomplete="off" spellcheck="false"><button type="button" data-action="cancel-group-link-add" aria-label="取消">×</button>`;
        body.appendChild(addRow);
      }
      const list = document.createElement('div');
      list.className = 'link-list';
      (group.links || []).forEach((link) => {
        const row = document.createElement('article');
        row.className = `link-item${linkSelection.has(link.id) ? ' multi-selected' : ''}`;
        row.dataset.linkId = link.id;
        row.dataset.groupId = group.id;
        const mark = document.createElement('span');
        mark.className = 'link-favicon';
        if (link.icon && String(link.icon).startsWith('data:image/')) {
          const image = document.createElement('img');
          image.src = link.icon;
          image.alt = '';
          mark.appendChild(image);
        } else {
          mark.textContent = (linkHostname(link.url).charAt(0) || '·').toUpperCase();
        }
        const open = document.createElement('button');
        open.className = 'link-open';
        open.type = 'button';
        open.dataset.action = 'open-link';
        const title = document.createElement('strong');
        title.textContent = link.title || linkHostname(link.url);
        const domain = document.createElement('span');
        domain.textContent = linkHostname(link.url);
        open.append(title, domain);
        const actions = document.createElement('div');
        actions.className = 'link-actions';
        actions.append(
          createIconButton('open-link', '打开链接', OPEN_ICON),
          createIconButton('edit-link', '修改名称', EDIT_ICON),
          createIconButton('delete-link', '删除链接', DELETE_ICON, true)
        );
        row.append(mark, open, actions);
        list.appendChild(row);
      });

      body.append(list);
      section.append(header, body);
      linkGroupsEl.appendChild(section);
    });
  }

  function addLink(rawValue, requestedGroupId = '') {
    const normalized = Domain.normalizeHttpUrl(rawValue);
    if (!normalized) {
      setLinksStatus('请输入有效的公开网址', 'error');
      return false;
    }
    if (allLinks().some((link) => link.url === normalized)) {
      setLinksStatus('这个链接已经收藏过了', 'error');
      return false;
    }
    const link = { id: uid('link'), url: normalized, title: '未命名', icon: '', createdAt: Date.now() };
    const preferredGroupId = requestedGroupId || Domain.preferredLinkGroupId(linkGroups, normalized);
    const preferredGroup = linkGroups.find((group) => group.id === preferredGroupId);
    if (preferredGroup) {
      linkGroups = linkGroups.map((group) => group.id === preferredGroup.id
        ? { ...group, collapsed: false, links: [...(group.links || []), link] }
        : group);
    } else {
      linkGroups = Domain.addLinkToGroups(linkGroups, link, Domain.classifyLink(normalized, ''));
    }
    persistLinks();
    renderLinkGroups();
    setLinksStatus('链接已保存');

    // 保存动作不等待网络或大模型。标题、图标和分组在后台静默补全。
    Promise.resolve(window.notchAPI?.inspectLink?.(normalized)).then((inspected) => {
      if (!inspected?.ok) return;
      let sourceGroup = null;
      let savedLink = null;
      linkGroups.some((group) => {
        const found = (group.links || []).find((item) => item.id === link.id);
        if (!found) return false;
        sourceGroup = group;
        savedLink = found;
        return true;
      });
      if (!savedLink || !sourceGroup) return;
      savedLink.url = inspected.url || savedLink.url;
      savedLink.title = inspected.title || savedLink.title || '未命名';
      savedLink.icon = inspected.icon || savedLink.icon || '';
      // 手动定向或同站点复用后锁定分组；自动分类只使用可预测的本地规则，
      // 避免模型自由命名生成多个近义分组。
      const lockedGroupId = preferredGroup?.id || Domain.preferredLinkGroupId(
        linkGroups.map((group) => ({
          ...group,
          links: (group.links || []).filter((item) => item.id !== savedLink.id),
        })),
        savedLink.url
      );
      const nextCategory = Domain.classifyLink(savedLink.url, savedLink.title);
      if (!lockedGroupId && nextCategory && nextCategory !== sourceGroup.name) {
        const target = linkGroups.find((group) => group.name === nextCategory);
        if (target) {
          linkGroups = Domain.moveLinkToGroup(linkGroups, savedLink.id, target.id);
        } else {
          sourceGroup.links = sourceGroup.links.filter((item) => item.id !== savedLink.id);
          linkGroups = Domain.addLinkToGroups(linkGroups, savedLink, nextCategory);
        }
      }
      persistLinks();
      renderLinkGroups();
    }).catch(() => {});
    return true;
  }

  if (linkInput) {
    linkInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.repeat) return;
      event.preventDefault();
      const value = linkInput.value;
      if (addLink(value)) linkInput.value = '';
      linkInput.focus();
    });
  }

  function findLink(group, linkId) {
    return group && (group.links || []).find((link) => link.id === linkId);
  }

  if (linkGroupsEl) {
    linkGroupsEl.addEventListener('change', (event) => {
      const groupSection = event.target.closest('[data-group-id]');
      if (!groupSection) return;
      if (event.target.matches('.group-name-input')) {
        linkGroups = Domain.renameGroup(linkGroups, groupSection.dataset.groupId, event.target.value);
        persistLinks();
        renderLinkGroups();
      }
      if (event.target.matches('.link-title-edit')) {
        const row = event.target.closest('[data-link-id]');
        const group = linkGroups.find((item) => item.id === groupSection.dataset.groupId);
        const link = findLink(group, row && row.dataset.linkId);
        const value = event.target.value.trim();
        if (link && value) link.title = value;
        persistLinks();
        renderLinkGroups();
      }
    });

    linkGroupsEl.addEventListener('keydown', async (event) => {
      const groupSection = event.target.closest('[data-group-id]');
      if (!groupSection) return;
      if (event.target.matches('[data-group-link-input]')) {
        if (event.key === 'Escape') {
          addingLinkGroupId = '';
          renderLinkGroups();
        } else if (event.key === 'Enter' && !event.isComposing && !event.repeat) {
          event.preventDefault();
          if (addLink(event.target.value, groupSection.dataset.groupId)) {
            addingLinkGroupId = '';
            renderLinkGroups();
          }
        }
        return;
      }
      if (event.target.matches('.group-name-input') && event.key === 'Enter') {
        event.preventDefault();
        event.target.blur();
      }
      if (event.target.matches('.link-title-edit') && event.key === 'Enter') {
        event.preventDefault();
        event.target.blur();
      }
    });

    linkGroupsEl.addEventListener('click', (event) => {
      const action = event.target.closest('[data-action]');
      const groupSection = event.target.closest('[data-group-id]');
      if (!groupSection) return;
      const groupId = groupSection.dataset.groupId;
      const group = linkGroups.find((item) => item.id === groupId);
      const row = event.target.closest('[data-link-id]');
      const link = findLink(group, row && row.dataset.linkId);
      if (event.shiftKey && link) {
        event.preventDefault();
        const result = Domain.updateRangeSelection(
          allLinks().map((item) => item.id),
          [...linkSelection],
          link.id,
          linkSelectionAnchor,
          true
        );
        linkSelection = new Set(result.selected);
        linkSelectionAnchor = result.anchor;
        renderLinkGroups();
        return;
      }
      if (link) linkSelectionAnchor = link.id;
      if (!action) return;
      if (action.dataset.action === 'add-link-to-group') {
        addingLinkGroupId = groupId;
        group.collapsed = false;
        persistLinks();
        renderLinkGroups();
        requestAnimationFrame(() => linkGroupsEl.querySelector(
          `[data-group-id="${CSS.escape(groupId)}"] [data-group-link-input]`
        )?.focus());
      }
      if (action.dataset.action === 'cancel-group-link-add') {
        addingLinkGroupId = '';
        renderLinkGroups();
      }
      if (action.dataset.action === 'toggle-group') {
        group.collapsed = !group.collapsed;
        persistLinks();
        renderLinkGroups();
      }
      if (action.dataset.action === 'delete-group') {
        const before = structuredClone(linkGroups);
        const count = (group.links || []).length;
        (group.links || []).forEach((item) => linkSelection.delete(item.id));
        linkGroups = linkGroups.filter((item) => item.id !== groupId);
        persistLinks();
        renderLinkGroups();
        offerUndo(count ? `已删除分组及其中 ${count} 个链接` : '分组已删除', () => restoreLinkGroups(before));
      }
      if (action.dataset.action === 'open-link' && link && window.notchAPI) {
        window.notchAPI.openExternal(link.url);
      }
      if (action.dataset.action === 'delete-link' && link) {
        const before = structuredClone(linkGroups);
        group.links = group.links.filter((item) => item.id !== link.id);
        linkSelection.delete(link.id);
        persistLinks();
        renderLinkGroups();
        offerUndo('链接已删除', () => restoreLinkGroups(before));
      }
      if (action.dataset.action === 'edit-link' && link && row) {
        const openButton = row.querySelector('.link-open');
        const input = document.createElement('input');
        input.className = 'link-title-edit';
        input.value = link.title;
        openButton.replaceWith(input);
        input.focus();
        input.select();
      }
    });

    // ============ 链接长按拖拽：组内排序 + 跨组搬运 ============
    // 不用 HTML5 拖拽有两个原因：一是行中间那一大块是 <button class="link-open">，
    // Chromium 里从 button 上按下不会触发祖先的 dragstart，标题区域整块拖不动；
    // 二是原生拖拽一按就走，没法和「点击打开链接」区分。改成指针事件 + 长按门槛。
    const LINK_DRAG_HOLD_MS = 340;
    const LINK_DRAG_MOVE_CANCEL = 8;
    let linkDrag = null;
    let suppressLinkClick = false;

    function clearLinkDropMarks() {
      linkGroupsEl.querySelectorAll('.drop-before, .drop-after, .drop-target').forEach((item) => {
        item.classList.remove('drop-before', 'drop-after', 'drop-target');
      });
    }

    function cancelLinkDrag() {
      if (!linkDrag) return;
      clearTimeout(linkDrag.holdTimer);
      if (linkDrag.active) {
        linkDrag.row.classList.remove('dragging');
        linkGroupsEl.classList.remove('link-dragging');
        clearLinkDropMarks();
      }
      try { linkDrag.row.releasePointerCapture(linkDrag.pointerId); } catch (error) {}
      linkDrag = null;
    }

    // 落点有两种：压在某一行上就按该行中线决定插到它前面还是后面；
    // 压在分组的空白或标题上就追加到该组末尾（index 为 null）。
    function updateLinkDropTarget(clientX, clientY) {
      clearLinkDropMarks();
      linkDrag.target = null;
      const under = document.elementFromPoint(clientX, clientY);
      if (!under || !linkGroupsEl.contains(under)) return;
      const overRow = under.closest('.link-item[data-link-id]');
      // 压在被拖那一行自己身上 = 放回原处，目标留空，松手什么都不做。
      // 少了这一步，长按后原地松手会落到「自己所在的分组」上，被当成追加到组末尾。
      if (overRow === linkDrag.row) return;
      if (overRow) {
        const rect = overRow.getBoundingClientRect();
        const after = clientY > rect.top + rect.height / 2;
        overRow.classList.add(after ? 'drop-after' : 'drop-before');
        const rows = Array.from(overRow.parentElement.children)
          .filter((item) => item.dataset && item.dataset.linkId);
        linkDrag.target = {
          groupId: overRow.dataset.groupId,
          index: rows.indexOf(overRow) + (after ? 1 : 0),
        };
        return;
      }
      const overGroup = under.closest('.link-group[data-group-id]');
      if (!overGroup) return;
      overGroup.classList.add('drop-target');
      linkDrag.target = { groupId: overGroup.dataset.groupId, index: null };
    }

    function linkOrderFingerprint() {
      return linkGroups
        .map((group) => `${group.id}:${(group.links || []).map((link) => link.id).join(',')}`)
        .join('|');
    }

    linkGroupsEl.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const row = event.target.closest('.link-item[data-link-id]');
      // 编辑 / 删除按钮和标题输入框保持原有点击语义，不参与拖拽。
      if (!row || event.target.closest('input, .link-actions')) return;
      // 上一次拖拽后若没有等到那个补发的 click（比如在列表外松手），标志会留着，
      // 否则它会把下一次正常点击吞掉，链接就打不开了。
      suppressLinkClick = false;
      cancelLinkDrag();
      linkDrag = {
        row,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        target: null,
        holdTimer: setTimeout(() => {
          if (!linkDrag) return;
          linkDrag.active = true;
          row.classList.add('dragging');
          linkGroupsEl.classList.add('link-dragging');
          try { row.setPointerCapture(linkDrag.pointerId); } catch (error) {}
          updateLinkDropTarget(linkDrag.startX, linkDrag.startY);
          setLinksStatus('拖到目标位置后松手');
        }, LINK_DRAG_HOLD_MS),
      };
    });

    // 这三个挂在 document 上（与窗口拖拽同一套写法）：长按还没满就快速划出列表时，
    // 挂在 linkGroupsEl 上收不到 move / up，计时器随后仍会启动一次拖拽。
    document.addEventListener('pointermove', (event) => {
      if (!linkDrag || event.pointerId !== linkDrag.pointerId) return;
      if (!linkDrag.active) {
        // 长按还没满就移动，说明用户在滚动或只是手抖，放弃这次拖拽。
        const moved = Math.abs(event.clientX - linkDrag.startX) > LINK_DRAG_MOVE_CANCEL
          || Math.abs(event.clientY - linkDrag.startY) > LINK_DRAG_MOVE_CANCEL;
        if (moved) cancelLinkDrag();
        return;
      }
      event.preventDefault();
      updateLinkDropTarget(event.clientX, event.clientY);
    });

    document.addEventListener('pointerup', (event) => {
      if (!linkDrag || event.pointerId !== linkDrag.pointerId) return;
      const wasActive = linkDrag.active;
      const target = linkDrag.target;
      const linkId = linkDrag.row.dataset.linkId;
      cancelLinkDrag();
      if (!wasActive) return;
      // 拖拽结束后浏览器仍会补一个 click，必须拦掉，否则松手即打开链接。
      suppressLinkClick = true;
      if (!target) {
        setLinksStatus('');
        return;
      }
      const before = linkOrderFingerprint();
      linkGroups = Domain.moveLinkToPosition(linkGroups, linkId, target.groupId, target.index);
      if (linkOrderFingerprint() === before) {
        setLinksStatus('');
        return;
      }
      persistLinks();
      renderLinkGroups();
      setLinksStatus('链接顺序已更新');
    });

    document.addEventListener('pointercancel', () => cancelLinkDrag());

    linkGroupsEl.addEventListener('click', (event) => {
      if (!suppressLinkClick) return;
      suppressLinkClick = false;
      event.stopPropagation();
      event.preventDefault();
    }, true);
  }

  linkBulkDelete?.addEventListener('click', () => {
    if (!linkSelection.size) return;
    const before = structuredClone(linkGroups);
    const count = linkSelection.size;
    linkGroups = linkGroups.map((group) => ({
      ...group,
      links: (group.links || []).filter((link) => !linkSelection.has(link.id)),
    }));
    linkSelection.clear();
    linkSelectionAnchor = null;
    persistLinks();
    renderLinkGroups();
    offerUndo(`已删除 ${count} 个链接`, () => restoreLinkGroups(before));
    setLinksStatus('已删除所选链接');
  });

  // ============ 录音与转写 ============
  const homeRecorder = document.getElementById('home-recorder');
  const recordingDot = document.getElementById('home-recording-dot');
  const recordingStateLabel = document.getElementById('home-recording-state');
  const recordingTime = document.getElementById('home-recording-time');
  const recordingStrands = document.getElementById('recording-strands');
  const liveTranscript = document.getElementById('home-live-transcript');
  const recordStart = document.getElementById('record-start');
  const recordPause = document.getElementById('record-pause');
  const recordStop = document.getElementById('record-stop');
  const recordingNew = document.getElementById('recording-new');
  const recordingConfigure = document.getElementById('recording-configure');
  const recordingList = document.getElementById('recording-list');
  const recordingDetail = document.getElementById('recording-detail');
  const recordingCount = document.getElementById('recording-count');
  const recordingBulkDelete = document.getElementById('recording-bulk-delete');
  const transcriptionSettingsBackdrop = document.getElementById('transcription-settings-backdrop');
  const transcriptionSettingsClose = document.getElementById('transcription-settings-close');
  const transcriptionSettingsCancel = document.getElementById('transcription-settings-cancel');
  const transcriptionSettingsSave = document.getElementById('transcription-settings-save');
  const asrEnabled = document.getElementById('asr-enabled');
  const llmEnabled = document.getElementById('llm-enabled');
  const transcriptionApiKey = document.getElementById('transcription-api-key');
  const transcriptionApiStatus = document.getElementById('transcription-api-status');
  const transcriptionApiHelp = document.getElementById('transcription-api-help');
  const transcriptionRegion = document.getElementById('transcription-region');
  const transcriptionWorkspace = document.getElementById('transcription-workspace');
  const llmApiKey = document.getElementById('llm-api-key');
  const llmApiStatus = document.getElementById('llm-api-status');
  const llmApiHelp = document.getElementById('llm-api-help');
  const llmBaseUrl = document.getElementById('llm-base-url');
  const llmModel = document.getElementById('llm-model');
  const transcriptionSettingsNote = document.getElementById('transcription-settings-note');
  const settingsApiConfigure = document.getElementById('settings-api-configure');
  const settingsTranscriptionStatus = document.getElementById('settings-transcription-status');
  const settingsLlmStatus = document.getElementById('settings-llm-status');
  const settingsFeatureList = document.getElementById('settings-feature-list');
  const settingsHomeModuleList = document.getElementById('settings-home-module-list');
  const settingsMirrorPreview = document.getElementById('settings-mirror-preview');
  const settingsMirrorChoose = document.getElementById('settings-mirror-choose');
  const settingsShortcutValue = document.getElementById('settings-shortcut-value');
  const settingsShortcutChange = document.getElementById('settings-shortcut-change');
  const recordingShortcutValue = document.getElementById('settings-recording-shortcut-value');
  const recordingShortcutChange = document.getElementById('settings-recording-shortcut-change');
  const settingsDefaultTab = document.getElementById('settings-default-tab');
  const settingsWorkspaceKind = document.getElementById('settings-workspace-kind');
  const settingsWorkspacePath = document.getElementById('settings-workspace-path');
  const settingsWorkspaceOpen = document.getElementById('settings-workspace-open');
  const settingsWorkspaceChoose = document.getElementById('settings-workspace-choose');
  const settingsAutoLaunch = document.getElementById('settings-auto-launch');
  const settingsInlineNote = document.getElementById('settings-inline-note');

  let recordings = loadJson(RECORDINGS_KEY, []).map(Domain.createRecording).filter(Boolean);
  let selectedRecordingId = recordings[0] && recordings[0].id;
  let recordingSelection = new Set();
  let recordingSelectionAnchor = selectedRecordingId || null;
  let mediaStream = null;
  let activeCapture = null;
  const pendingRecordingSaves = new Set();
  let speechRecognition = null;
  let speechRecognitionBlocked = false;
  let speechRecognitionError = '';
  let recordingStatus = 'idle';
  let recordingStartedAt = 0;
  let pausedAt = 0;
  let pausedTotalMs = 0;
  let recordingTranscript = '';
  let transcriptionPrefix = '';
  let interimTranscript = '';
  let recordingTimer = null;
  let recordingCaptureIssue = '';
  let recordingDraftId = '';
  let currentAudioUrl = '';
  let transcriptionConfig = {
    asrEnabled: false,
    llmEnabled: false,
    configured: false,
    asrNeedsReentry: false,
    region: 'beijing',
    workspaceId: '',
    llmConfigured: false,
    llmNeedsReentry: false,
    llmBaseUrl: 'https://api.deepseek.com',
    llmModel: 'deepseek-v4-flash',
  };
  let settingsAppSettings = null;
  let settingsWorkspace = null;
  let transcriptionStatus = 'idle';
  let transcriptionAudioGap = false;
  let transcriptionId = null;
  let transcriptionAudioContext = null;
  let transcriptionAudioSource = null;
  let transcriptionAudioProcessor = null;
  let transcriptionAudioMute = null;
  let strandsAudioContext = null;
  let strandsAudioSource = null;
  let strandsAnalyser = null;
  let strandsFrame = null;
  let strandsSamples = null;
  let strandsLevel = 0;
  const recordingStartTask = Domain.createExclusiveAsyncTask(() => updateRecordingUi());

  function isRecordingActive() {
    return ['recording', 'paused'].includes(recordingStatus);
  }

  function isRecordingBusy() {
    return recordingStartTask.isPending() || isRecordingActive();
  }

  function stopRecordingStrands() {
    if (strandsFrame) cancelAnimationFrame(strandsFrame);
    strandsFrame = null;
    try { strandsAudioSource?.disconnect(); } catch (error) {}
    if (strandsAudioContext) strandsAudioContext.close().catch(() => {});
    strandsAudioContext = null;
    strandsAudioSource = null;
    strandsAnalyser = null;
    strandsSamples = null;
    strandsLevel = 0;
    const context = recordingStrands?.getContext('2d');
    context?.clearRect(0, 0, recordingStrands.width, recordingStrands.height);
  }

  function drawRecordingStrands(now) {
    if (!recordingStrands || !strandsAnalyser || !strandsSamples) {
      strandsFrame = null;
      return;
    }
    const bounds = recordingStrands.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(bounds.width * dpr));
    const height = Math.max(1, Math.round(bounds.height * dpr));
    if (recordingStrands.width !== width || recordingStrands.height !== height) {
      recordingStrands.width = width;
      recordingStrands.height = height;
    }
    strandsAnalyser.getFloatTimeDomainData(strandsSamples);
    const measured = recordingStatus === 'recording' ? Domain.calculateAudioLevel(strandsSamples) : 0;
    strandsLevel += (measured - strandsLevel) * (measured > strandsLevel ? 0.34 : 0.08);
    const context = recordingStrands.getContext('2d');
    context.clearRect(0, 0, width, height);
    context.save();
    context.scale(dpr, dpr);
    context.globalCompositeOperation = 'lighter';
    const cssWidth = bounds.width;
    const cssHeight = bounds.height;
    const activeLevel = Math.min(1, strandsLevel * 6);
    const centerY = cssHeight * 0.55;
    const phase = now * 0.00115;
    const colors = [
      ['rgba(82, 224, 255, 0)', `rgba(82, 224, 255, ${0.2 + activeLevel * 0.44})`, 'rgba(82, 224, 255, 0)'],
      ['rgba(111, 128, 255, 0)', `rgba(111, 128, 255, ${0.22 + activeLevel * 0.5})`, 'rgba(111, 128, 255, 0)'],
      ['rgba(209, 96, 255, 0)', `rgba(209, 96, 255, ${0.19 + activeLevel * 0.46})`, 'rgba(209, 96, 255, 0)'],
      ['rgba(255, 102, 184, 0)', `rgba(255, 102, 184, ${0.17 + activeLevel * 0.4})`, 'rgba(255, 102, 184, 0)'],
      ['rgba(255, 210, 91, 0)', `rgba(255, 210, 91, ${0.14 + activeLevel * 0.34})`, 'rgba(255, 210, 91, 0)'],
    ];
    context.filter = `blur(${8 + activeLevel * 10}px)`;
    colors.forEach((palette, layer) => {
      const gradient = context.createLinearGradient(cssWidth * 0.08, 0, cssWidth * 0.92, 0);
      gradient.addColorStop(0, palette[0]);
      gradient.addColorStop(0.36 + layer * 0.025, palette[1]);
      gradient.addColorStop(0.72 - layer * 0.02, palette[1]);
      gradient.addColorStop(1, palette[2]);
      const heightScale = cssHeight * (0.06 + layer * 0.012 + activeLevel * (0.18 + layer * 0.014));
      const drift = Math.sin(phase + layer * 0.92) * cssHeight * 0.025;
      context.beginPath();
      context.moveTo(cssWidth * 0.04, centerY);
      for (let x = cssWidth * 0.04; x <= cssWidth * 0.96; x += 5) {
        const progress = (x - cssWidth * 0.04) / (cssWidth * 0.92);
        const envelope = Math.sin(Math.PI * progress) ** (1.45 + layer * 0.08);
        const ripple = Math.sin(progress * Math.PI * (2.2 + layer * 0.18) + phase + layer) * heightScale * 0.16;
        context.lineTo(x, centerY - envelope * heightScale - ripple + drift);
      }
      for (let x = cssWidth * 0.96; x >= cssWidth * 0.04; x -= 5) {
        const progress = (x - cssWidth * 0.04) / (cssWidth * 0.92);
        const envelope = Math.sin(Math.PI * progress) ** (1.45 + layer * 0.08);
        const ripple = Math.cos(progress * Math.PI * (2 + layer * 0.14) - phase - layer) * heightScale * 0.14;
        context.lineTo(x, centerY + envelope * heightScale + ripple + drift);
      }
      context.closePath();
      context.fillStyle = gradient;
      context.globalAlpha = 0.58 - layer * 0.055;
      context.fill();
    });
    context.filter = 'blur(2px)';
    const core = context.createLinearGradient(cssWidth * 0.16, 0, cssWidth * 0.84, 0);
    core.addColorStop(0, 'rgba(66, 191, 255, 0)');
    core.addColorStop(0.34, `rgba(172, 238, 255, ${0.3 + activeLevel * 0.55})`);
    core.addColorStop(0.58, `rgba(255, 209, 255, ${0.38 + activeLevel * 0.58})`);
    core.addColorStop(0.78, `rgba(255, 213, 117, ${0.24 + activeLevel * 0.5})`);
    core.addColorStop(1, 'rgba(255, 130, 196, 0)');
    context.globalAlpha = 1;
    context.fillStyle = core;
    context.fillRect(cssWidth * 0.08, centerY - 1.3 - activeLevel, cssWidth * 0.84, 2.6 + activeLevel * 2);
    context.restore();
    homeRecorder?.style.setProperty('--recording-level', strandsLevel.toFixed(3));
    strandsFrame = requestAnimationFrame(drawRecordingStrands);
  }

  function startRecordingStrands(stream) {
    stopRecordingStrands();
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext || !stream || !recordingStrands) return;
    try {
      strandsAudioContext = new AudioContext();
      strandsAudioSource = strandsAudioContext.createMediaStreamSource(stream);
      strandsAnalyser = strandsAudioContext.createAnalyser();
      strandsAnalyser.fftSize = 512;
      strandsAnalyser.smoothingTimeConstant = 0.72;
      strandsSamples = new Float32Array(strandsAnalyser.fftSize);
      strandsAudioSource.connect(strandsAnalyser);
      strandsFrame = requestAnimationFrame(drawRecordingStrands);
    } catch (error) {
      stopRecordingStrands();
    }
  }

  const connectionErrors = {
    missing_key: '请先输入 API Key',
    workspace: '请检查地域和 Workspace ID',
    missing_model: '请填写模型名称',
    url: '请填写有效的 HTTPS Base URL',
    endpoint: '服务地址不可达，请检查公网域名',
    new_origin: '服务地址已更换，请重新输入 API Key',
    auth: '密钥无效，请检查 API Key',
    denied: '无访问权限，请检查服务授权',
    quota: '余额不足或额度已耗尽',
    rate: '请求过于频繁，请稍后重试',
    model: '模型不可用，请检查模型名称或权限',
    not_found: '接口或模型不存在，请检查配置',
    timeout: '连接超时，请检查网络后重试',
    response: '已收到响应，但返回格式不符合要求',
    network: '连接失败，请检查网络或服务地址',
    busy: '正在测试，请稍后重试',
    disabled: '请先开启并保存此 API',
  };

  function bindConnectionTest(provider, fields, readInput) {
    const toggle = document.getElementById(provider + '-enabled');
    const button = document.getElementById(provider + '-test');
    const result = document.getElementById(provider + '-test-result');
    const hint = result.textContent;
    let revision = 0;
    let testing = false;
    function syncButton() {
      button.disabled = testing || !toggle.checked || transcriptionConfig[provider + 'Enabled'] === false;
    }
    function reset() {
      revision++;
      syncButton();
      result.textContent = !toggle.checked ? '' : transcriptionConfig[provider + 'Enabled'] === false
        ? '保存开启后可测试连接' : hint;
      delete result.dataset.state;
    }
    toggle.addEventListener('change', reset);
    for (const field of fields) field.addEventListener('input', reset);
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      const current = ++revision;
      testing = true;
      syncButton();
      button.textContent = '测试中…';
      result.textContent = '';
      delete result.dataset.state;
      let reply;
      try {
        reply = await window.notchAPI.testApiConnection({ provider, ...readInput() });
      } catch {
        reply = { ok: false, error: 'network' };
      } finally {
        testing = false;
        syncButton();
        button.textContent = '测试连接';
      }
      if (revision !== current) return;
      result.dataset.state = reply?.ok ? 'success' : 'error';
      result.textContent = reply?.ok ? '连接成功' : connectionErrors[reply?.error] || '测试失败，请检查配置或稍后重试';
    });
    return reset;
  }

  const resetAsrTest = bindConnectionTest('asr', [transcriptionApiKey, transcriptionRegion, transcriptionWorkspace], () => ({
    apiKey: transcriptionApiKey.value, region: transcriptionRegion.value, workspaceId: transcriptionWorkspace.value,
  }));
  const resetLlmTest = bindConnectionTest('llm', [llmApiKey, llmBaseUrl, llmModel], () => ({
    apiKey: llmApiKey.value, baseUrl: llmBaseUrl.value, model: llmModel.value,
  }));

  function updateApiSwitchLabels() {
    for (const [toggle, label] of [[asrEnabled, transcriptionApiStatus], [llmEnabled, llmApiStatus]]) {
      const status = Domain.apiSwitchStatus(toggle.checked);
      label.textContent = status.label;
      label.dataset.state = status.state;
    }
  }

  function resetApiSettingsNote() {
    transcriptionSettingsSave.textContent = '保存';
    transcriptionSettingsNote.classList.remove('success', 'error');
    transcriptionSettingsNote.textContent = transcriptionConfig.asrNeedsReentry || transcriptionConfig.llmNeedsReentry
      ? '请重新输入失效的密钥，其他密钥可留空。'
      : '密钥会加密保存在本机。';
  }

  for (const toggle of [asrEnabled, llmEnabled]) {
    toggle.addEventListener('change', () => {
      updateApiSwitchLabels();
      resetApiSettingsNote();
    });
  }

  function updateTranscriptionConfigUi() {
    asrEnabled.checked = transcriptionConfig.asrEnabled !== false;
    llmEnabled.checked = transcriptionConfig.llmEnabled !== false;
    updateApiSwitchLabels();
    resetAsrTest();
    resetLlmTest();
    const statuses = Domain.apiCredentialStatuses(transcriptionConfig);
    for (const [field, status] of [[transcriptionApiKey, statuses.transcription], [llmApiKey, statuses.llm]]) {
      field.placeholder = status.state === 'saved' ? '已配置，留空保留原密钥'
        : status.state === 'warning' ? '需重新输入 API Key' : '未配置，请输入 API Key';
    }
    if (transcriptionRegion) transcriptionRegion.value = transcriptionConfig.region || 'beijing';
    if (transcriptionWorkspace) transcriptionWorkspace.value = transcriptionConfig.workspaceId || '';
    if (llmBaseUrl) llmBaseUrl.value = transcriptionConfig.llmBaseUrl || 'https://api.deepseek.com';
    if (llmModel) llmModel.value = transcriptionConfig.llmModel || 'deepseek-v4-flash';
  }

  function setSettingsNote(message, error = false) {
    if (!settingsInlineNote) return;
    settingsInlineNote.textContent = message || '';
    settingsInlineNote.classList.toggle('error', error);
  }

  function applySettingsMirrorCover(dataUrl) {
    if (settingsMirrorPreview && typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
      settingsMirrorPreview.src = dataUrl;
    }
  }

  function renderSettingsPanel() {
    const summary = Domain.settingsSummary({
      appSettings: settingsAppSettings,
      workspace: settingsWorkspace,
      transcription: transcriptionConfig,
    });
    if (settingsTranscriptionStatus) {
      settingsTranscriptionStatus.textContent = summary.transcription.label;
      settingsTranscriptionStatus.dataset.state = summary.transcription.state;
    }
    if (settingsLlmStatus) {
      settingsLlmStatus.textContent = summary.llm.label;
      settingsLlmStatus.dataset.state = summary.llm.state;
    }
    if (settingsShortcutValue) settingsShortcutValue.textContent = summary.shortcut;
    const shortcut = settingsAppSettings?.recordingShortcut;
    const tap = window.NotchPlatform.recordingTap(shortcut);
    const label = tap ? tap.key + (tap.double ? ' 双击' : ' 单击') : shortcut;
    const action = shortcut && !settingsAppSettings.recordingShortcutActive
      ? (tap?.key === 'Fn' ? '未生效，请检查输入监控权限' : '快捷键已被占用')
      : '开始或停止并保存';
    recordingShortcutValue.textContent = `${label || '未设置'} · ${action}`;
    recordingShortcutChange.textContent = shortcut ? '重新录制' : '设置';
    if (settingsDefaultTab) {
      const visibleTabs = new Set(Domain.visiblePanelTabs(
        ['home', 'todo', 'notes', 'links', 'recordings', 'credentials', 'clip', 'settings'],
        settingsAppSettings?.features
      ));
      Array.from(settingsDefaultTab.options).forEach((option) => {
        const visible = visibleTabs.has(option.value);
        option.hidden = !visible;
        option.disabled = !visible;
      });
      settingsDefaultTab.value = visibleTabs.has(summary.defaultTab) ? summary.defaultTab : 'home';
    }
    if (settingsWorkspaceKind) settingsWorkspaceKind.textContent = summary.workspaceLabel;
    if (settingsWorkspacePath) {
      settingsWorkspacePath.textContent = summary.workspacePath || '默认数据目录';
      settingsWorkspacePath.title = summary.workspacePath || '';
    }
    if (settingsAutoLaunch) settingsAutoLaunch.checked = summary.autoLaunch;
    settingsFeatureList?.querySelectorAll('input[data-settings-feature]').forEach((input) => {
      input.checked = settingsAppSettings?.features?.[input.dataset.settingsFeature] !== false;
    });
    renderHomeModuleSettings();
  }

  function renderHomeModuleSettings() {
    const state = window.NotchHome?.getVisibility?.();
    const hidden = new Set(state?.hiddenIds || []);
    const recordingActive = window.NotchWorkspace?.isRecordingActive?.() ?? isRecordingActive();
    settingsHomeModuleList?.querySelectorAll('input[data-settings-home-module]').forEach((input) => {
      const moduleId = input.dataset.settingsHomeModule;
      const unavailable = state?.unavailableIds?.includes(moduleId) === true;
      input.closest('label').hidden = unavailable;
      input.checked = !hidden.has(moduleId);
      input.disabled = unavailable || state?.readOnly === true
        || (moduleId === 'recorder' && recordingActive && input.checked);
    });
    const recorderNote = settingsHomeModuleList?.querySelector('[data-home-module-setting-note="recorder"]');
    if (recorderNote) recorderNote.textContent = recordingActive ? '录音进行中' : '录音与转写';
    const status = document.getElementById('settings-home-module-status');
    if (status) {
      status.textContent = state?.readOnly
        ? '安全模式 · 暂不可修改'
        : state?.persisted === false
          ? '仅当前会话 · 未能保存'
          : '隐藏后自动填充 · 至少保留一个';
      status.dataset.state = state?.readOnly || state?.persisted === false ? 'warning' : 'saved';
    }
  }

  async function refreshSettingsPanel() {
    if (!window.notchAPI) return;
    const [appSettings, workspace, config, mirrorImage] = await Promise.all([
      window.notchAPI.getAppSettings?.().catch(() => null),
      window.notchAPI.getWorkspace?.().catch(() => null),
      window.notchAPI.getTranscriptionConfig?.().catch(() => null),
      window.notchAPI.getMirrorImage?.().catch(() => null),
    ]);
    if (appSettings) settingsAppSettings = appSettings;
    if (workspace) settingsWorkspace = workspace;
    if (config) {
      transcriptionConfig = config;
      updateTranscriptionConfigUi();
      updateRecordingUi();
    }
    applySettingsMirrorCover(mirrorImage);
    renderSettingsPanel();
  }

  async function loadTranscriptionConfig() {
    if (!window.notchAPI || typeof window.notchAPI.getTranscriptionConfig !== 'function') return;
    try {
      const config = await window.notchAPI.getTranscriptionConfig();
      if (config) transcriptionConfig = config;
    } catch (error) {}
    updateTranscriptionConfigUi();
    updateRecordingUi();
    renderSettingsPanel();
  }

  function openTranscriptionSettings() {
    if (!transcriptionSettingsBackdrop) return;
    transcriptionSettingsOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    transcriptionSettingsBackdrop.hidden = false;
    resetApiSettingsNote();
    if (transcriptionApiKey) transcriptionApiKey.value = '';
    if (llmApiKey) llmApiKey.value = '';
    updateTranscriptionConfigUi();
    setTimeout(() => transcriptionApiKey?.focus(), 0);
  }

  let transcriptionSettingsOpener = null;
  function closeTranscriptionSettings() {
    if (!transcriptionSettingsBackdrop || transcriptionSettingsBackdrop.hidden) return;
    transcriptionSettingsBackdrop.hidden = true;
    transcriptionApiKey.value = '';
    llmApiKey.value = '';
    resetAsrTest();
    resetLlmTest();
    // 把焦点还给打开它的控件，键盘用户不会被丢回页面开头。
    if (transcriptionSettingsOpener && transcriptionSettingsOpener.isConnected) transcriptionSettingsOpener.focus();
    transcriptionSettingsOpener = null;
  }
  document.addEventListener('notch:close-overlays', closeTranscriptionSettings);
  // 面板收起时浮层一并关闭，否则下次展开它还盖在上面。
  document.addEventListener('notch:modechange', (event) => {
    if (!(event.detail && event.detail.expanded)) closeTranscriptionSettings();
  });

  async function saveTranscriptionSettings() {
    if (!window.notchAPI || !transcriptionSettingsSave) return;
    transcriptionSettingsSave.disabled = true;
    transcriptionSettingsNote.classList.remove('error');
    transcriptionSettingsNote.textContent = '正在安全保存…';
    let result;
    try {
      result = await window.notchAPI.setTranscriptionConfig({
        asrEnabled: asrEnabled.checked,
        llmEnabled: llmEnabled.checked,
        apiKey: transcriptionApiKey.value,
        region: transcriptionRegion.value,
        workspaceId: transcriptionWorkspace.value,
        llmApiKey: llmApiKey.value,
        llmBaseUrl: llmBaseUrl.value,
        llmModel: llmModel.value,
      });
    } catch (error) {
      result = { ok: false, error: 'save_failed' };
    }
    transcriptionSettingsSave.disabled = false;
    if (!result || !result.ok) {
      transcriptionSettingsNote.classList.add('error');
      transcriptionSettingsNote.textContent = result && result.error === 'invalid_workspace'
        ? 'Workspace ID 格式不正确。'
        : result && result.error === 'invalid_llm_url'
          ? '大语言模型 Base URL 必须是有效的 HTTPS 地址。'
        : result && result.error === 'secure_storage_unavailable'
          ? '当前系统安全存储不可用，可改用 DASHSCOPE_API_KEY 环境变量。'
          : '配置保存失败，请重试。';
      return;
    }
    const wasAsrEnabled = transcriptionConfig.asrEnabled !== false;
    transcriptionConfig = result;
    if (transcriptionApiKey) transcriptionApiKey.value = '';
    if (llmApiKey) llmApiKey.value = '';
    updateTranscriptionConfigUi();
    transcriptionSettingsNote.classList.remove('error');
    transcriptionSettingsNote.classList.add('success');
    transcriptionSettingsNote.textContent = '设置已保存。';
    transcriptionSettingsSave.textContent = '已保存';
    setTimeout(() => {
      if (transcriptionSettingsSave) transcriptionSettingsSave.textContent = '保存';
    }, 1200);
    if (['recording', 'paused'].includes(recordingStatus)) {
      if (result.asrEnabled === false) {
        recordingTranscript = currentRecordingText();
        stopSpeechRecognition();
        stopTranscriptionAudioPipeline();
        transcriptionId = null;
        transcriptionStatus = 'idle';
        transcriptionAudioGap = false;
      } else if (result.configured && !transcriptionId) {
        recordingTranscript = currentRecordingText();
        stopSpeechRecognition();
        startCloudTranscription();
      } else if (!wasAsrEnabled && !result.configured) {
        startSpeechRecognition();
      }
    }
    updateRecordingUi();
    renderSettingsPanel();
  }

  function persistRecordings() {
    clearTimeout(persistRecordingsTimer);
    persistRecordingsTimer = null;
    saveJson(RECORDINGS_KEY, recordings.filter((recording) => !recording.isDraft));
  }

  // 转写文本逐键输入时用：整份录音列表的序列化合并到停手之后。
  let persistRecordingsTimer = null;
  function persistRecordingsSoon() {
    clearTimeout(persistRecordingsTimer);
    persistRecordingsTimer = setTimeout(persistRecordings, 300);
  }
  window.addEventListener('pagehide', () => {
    if (persistRecordingsTimer) persistRecordings();
  });

  function currentDuration() {
    return Domain.calculateRecordingDuration({
      startedAt: recordingStartedAt,
      status: recordingStatus,
      pausedAt,
      pausedTotalMs,
      now: Date.now(),
    });
  }

  function activeRecordingDraft() {
    return recordingDraftId && recordings.find((recording) => recording.id === recordingDraftId) || null;
  }

  function currentRecordingText() {
    return `${recordingTranscript} ${interimTranscript}`.trim();
  }

  function currentRecordingFeedback() {
    if (recordingStartTask.isPending()) return '等待确认麦克风权限…';
    if (recordingCaptureIssue) return recordingCaptureIssue;
    if (transcriptionConfig.asrEnabled === false) return recordingStatus === 'paused'
      ? '录音已暂停' : '实时转写已关闭 · 音频仍在本机录制';
    if (transcriptionConfig.asrNeedsReentry) return '转写密钥已失效 · 请重新配置 API Key';
    if (transcriptionStatus === 'browser-error') return '未配置转写 API · 音频仍在录制';
    if (transcriptionStatus === 'error') return '转写连接失败 · 音频仍在录制';
    if (transcriptionStatus === 'reconnecting') return '转写中断，正在自动重连 · 音频仍在录制';
    if (transcriptionStatus === 'connecting') return '正在连接转写服务';
    if (transcriptionAudioGap) return '断线期间部分转写可能缺失 · 完整音频仍在本机录制';
    if (recordingStatus === 'paused') return '录音已暂停';
    if (!transcriptionConfig.configured && !currentRecordingText()) return '未配置转写 API · 音频仍会保存在本机';
    return '正在录音';
  }

  function beginRecordingDraft() {
    recordingDraftId = uid('recording');
    const draft = {
      ...Domain.createRecording({
        id: recordingDraftId,
        createdAt: recordingStartedAt,
        durationMs: 0,
        transcript: '',
      }),
      isDraft: true,
    };
    recordings.unshift(draft);
    selectedRecordingId = draft.id;
    recordingSelectionAnchor = draft.id;
    renderRecordings();
  }

  function discardRecordingDraft(id) {
    if (!id) return;
    recordings = recordings.filter((recording) => recording.id !== id);
    recordingSelection.delete(id);
    const selected = selectedRecordingId === id;
    if (selected) selectedRecordingId = recordings[0]?.id || '';
    if (recordingSelectionAnchor === id) recordingSelectionAnchor = selectedRecordingId || null;
    renderRecordings(selected ? undefined : id);
  }

  function syncRecordingDraftUi() {
    const draft = activeRecordingDraft();
    if (!draft) return;
    const durationMs = currentDuration();
    const text = currentRecordingText();
    draft.durationMs = durationMs;
    draft.transcript = recordingTranscript;
    const row = recordingList?.querySelector(`.recording-item[data-id="${CSS.escape(draft.id)}"]`);
    const preview = row?.querySelector('[data-recording-preview]');
    const meta = row?.querySelector('[data-recording-meta]');
    if (preview) preview.textContent = text || currentRecordingFeedback();
    if (meta) meta.textContent = `${recordingStatus === 'paused' ? '已暂停' : '录音中'} · ${formatClock(durationMs)}`;
    if (selectedRecordingId !== draft.id) return;
    const detailState = recordingDetail?.querySelector('[data-recording-live-state]');
    const detailDot = recordingDetail?.querySelector('[data-recording-live-dot]');
    const detailTime = recordingDetail?.querySelector('[data-recording-live-time]');
    const detailTranscript = recordingDetail?.querySelector('[data-recording-live-transcript]');
    const detailFeedback = recordingDetail?.querySelector('[data-recording-live-feedback]');
    const detailConfigure = recordingDetail?.querySelector('[data-action="configure-transcription"]');
    const detailPause = recordingDetail?.querySelector('.recording-live-pause');
    if (detailState) detailState.textContent = recordingStatus === 'paused' ? '已暂停' : '正在录音';
    if (detailDot) detailDot.dataset.state = recordingStatus;
    if (detailTime) detailTime.textContent = formatClock(durationMs);
    if (detailTranscript && detailTranscript.value !== text) detailTranscript.value = text;
    if (detailFeedback) detailFeedback.textContent = currentRecordingFeedback();
    if (detailConfigure) detailConfigure.hidden = transcriptionConfig.asrEnabled !== false && transcriptionConfig.configured && !transcriptionConfig.asrNeedsReentry;
    if (detailPause) detailPause.textContent = recordingStatus === 'paused' ? '继续' : '暂停';
  }

  function stopTranscriptionAudioPipeline() {
    if (transcriptionAudioProcessor) {
      transcriptionAudioProcessor.onaudioprocess = null;
      try { transcriptionAudioProcessor.disconnect(); } catch (error) {}
    }
    if (transcriptionAudioSource) {
      try { transcriptionAudioSource.disconnect(); } catch (error) {}
    }
    if (transcriptionAudioMute) {
      try { transcriptionAudioMute.disconnect(); } catch (error) {}
    }
    if (transcriptionAudioContext) transcriptionAudioContext.close().catch(() => {});
    transcriptionAudioContext = null;
    transcriptionAudioSource = null;
    transcriptionAudioProcessor = null;
    transcriptionAudioMute = null;
  }

  function sendTranscriptionPcm(buffer) {
    if (!buffer || !buffer.byteLength || !window.notchAPI) return;
    if (['connecting', 'connected', 'reconnecting'].includes(transcriptionStatus)) {
      window.notchAPI.sendTranscriptionAudio(buffer, transcriptionId);
    }
  }

  function startTranscriptionAudioPipeline(stream, id) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext || !stream) return false;
    try {
      transcriptionAudioContext = new AudioContext({ sampleRate: 16000 });
      transcriptionAudioSource = transcriptionAudioContext.createMediaStreamSource(stream);
      transcriptionAudioProcessor = transcriptionAudioContext.createScriptProcessor(4096, 1, 1);
      transcriptionAudioMute = transcriptionAudioContext.createGain();
      transcriptionAudioMute.gain.value = 0;
      transcriptionAudioProcessor.onaudioprocess = (event) => {
        if (transcriptionId !== id || recordingStatus !== 'recording') return;
        const source = event.inputBuffer.getChannelData(0);
        const pcm = Domain.resampleFloat32ToPcm16(source, transcriptionAudioContext.sampleRate, 16000);
        sendTranscriptionPcm(pcm.buffer);
      };
      transcriptionAudioSource.connect(transcriptionAudioProcessor);
      transcriptionAudioProcessor.connect(transcriptionAudioMute);
      transcriptionAudioMute.connect(transcriptionAudioContext.destination);
      return true;
    } catch (error) {
      stopTranscriptionAudioPipeline();
      return false;
    }
  }

  async function startCloudTranscription() {
    if (transcriptionConfig.asrEnabled === false || !transcriptionConfig.configured || !window.notchAPI || !mediaStream) return { ok: false, error: 'not_configured' };
    const id = uid('asr');
    transcriptionId = id;
    transcriptionPrefix = recordingTranscript;
    transcriptionStatus = 'connecting';
    startTranscriptionAudioPipeline(mediaStream, id);
    updateRecordingUi();
    let result;
    try {
      result = await window.notchAPI.startTranscription(id);
    } catch (error) {
      result = { ok: false, error: 'connection_failed' };
    }
    if (transcriptionId !== id) return result;
    if (!result || !result.ok) {
      transcriptionStatus = 'error';
      stopTranscriptionAudioPipeline();
      updateRecordingUi();
      return result || { ok: false };
    }
    if (transcriptionStatus === 'connecting') transcriptionStatus = 'connected';
    updateRecordingUi();
    return result;
  }

  async function finishCloudTranscription() {
    const id = transcriptionId;
    const prefix = transcriptionPrefix;
    const fallback = currentRecordingText();
    if (!id) return fallback;
    transcriptionId = null;
    stopTranscriptionAudioPipeline();
    try {
      const result = await window.notchAPI.finishTranscription(id);
      if (result?.transcript) return [prefix, result.transcript].filter(Boolean).join(' ');
    } catch {}
    return fallback;
  }

  if (window.notchAPI && typeof window.notchAPI.onTranscriptionEvent === 'function') {
    window.notchAPI.onTranscriptionEvent((event) => {
      if (!transcriptionId || event?.sessionId !== transcriptionId || transcriptionConfig.asrEnabled === false) return;
      if (event.type === 'transcript') {
        recordingTranscript = [transcriptionPrefix, String(event.final || '').trim()].filter(Boolean).join(' ');
        interimTranscript = String(event.interim || '').trim();
      } else if (event.type === 'error') {
        transcriptionStatus = 'error';
      } else if (event.type === 'status' && ['connected', 'reconnecting'].includes(event.status)) {
        transcriptionStatus = event.status;
      } else if (event.type === 'warning' && event.code === 'audio_gap') {
        transcriptionAudioGap = true;
      }
      updateRecordingUi();
    });
  }

  function updateRecordingUi() {
    const recordingActive = isRecordingActive();
    const recordingBusy = isRecordingBusy();
    const visualState = recordingStartTask.isPending() ? 'requesting' : recordingStatus;
    if (homeRecorder) homeRecorder.dataset.state = visualState;
    if (recordingDot) recordingDot.dataset.state = visualState;
    if (recordingStateLabel) {
      recordingStateLabel.textContent = recordingStartTask.isPending()
        ? '等待录音权限'
        : recordingStatus === 'recording'
        ? '正在录音'
        : recordingStatus === 'paused'
          ? '已暂停'
          : '快速录音';
    }
    if (recordingTime) recordingTime.textContent = formatClock(recordingActive ? currentDuration() : 0);
    if (recordStart) recordStart.disabled = recordingBusy;
    if (recordPause) {
      recordPause.disabled = !['recording', 'paused'].includes(recordingStatus);
      recordPause.setAttribute('aria-label', recordingStatus === 'paused' ? '继续录音' : '暂停录音');
      recordPause.classList.toggle('resume', recordingStatus === 'paused');
    }
    if (recordStop) recordStop.disabled = !['recording', 'paused'].includes(recordingStatus);
    if (recordingNew) {
      recordingNew.disabled = recordingBusy;
      recordingNew.textContent = recordingBusy ? '录制' : '录音';
      recordingNew.setAttribute('aria-label', recordingStartTask.isPending()
        ? '正在请求麦克风权限'
        : recordingActive ? '录音进行中' : '开始录音');
    }
    if (liveTranscript && recordingBusy) {
      const text = currentRecordingText();
      // asrNeedsReentry = 密文还在但当前应用解不开它。safeStorage 的密钥存在钥匙串里、
      // ACL 绑代码签名，所以开发版存的 Key 装成 DMG 后就读不出来（ad-hoc 签名每次打包
      // 都会换 cdhash，也是同样的结果）。这种情况下录音正常、只有转写不工作，
      // 原来只在设置面板里提示一行，录音的人看不到，表现就是「能录但不转写」。
      const fallback = currentRecordingFeedback();
      const needsAttention = recordingCaptureIssue || transcriptionAudioGap
        || ['error', 'reconnecting', 'connecting', 'browser-error'].includes(transcriptionStatus);
      liveTranscript.textContent = needsAttention && text ? `${fallback}\n${text}` : text || fallback;
      liveTranscript.hidden = !(text || fallback);
    }
    syncRecordingDraftUi();
    renderHomeModuleSettings();
    document.dispatchEvent(new CustomEvent('notch:recording-state-changed', {
      detail: { active: recordingBusy },
    }));
  }

  function stopSpeechRecognition() {
    const recognition = speechRecognition;
    speechRecognition = null;
    if (recognition) {
      try { recognition.stop(); } catch (error) {}
    }
    interimTranscript = '';
  }

  function startSpeechRecognition() {
    if (transcriptionConfig.asrEnabled === false || transcriptionConfig.configured || speechRecognition || recordingStatus !== 'recording') return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      transcriptionStatus = 'browser-error';
      updateRecordingUi();
      return;
    }
    if (speechRecognitionBlocked) return;
    const recognition = new SpeechRecognition();
    recognition.lang = 'zh-CN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      if (recognition !== speechRecognition) return;
      interimTranscript = '';
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const text = String(event.results[index][0] && event.results[index][0].transcript || '').trim();
        if (!text) continue;
        if (event.results[index].isFinal) {
          recordingTranscript = `${recordingTranscript} ${text}`.trim();
        } else {
          interimTranscript = `${interimTranscript} ${text}`.trim();
        }
      }
      updateRecordingUi();
    };
    recognition.onerror = (event) => {
      if (recognition !== speechRecognition) return;
      interimTranscript = '';
      speechRecognitionError = String(event && event.error || 'unknown');
      if (['network', 'not-allowed', 'service-not-allowed', 'audio-capture'].includes(speechRecognitionError)) {
        speechRecognitionBlocked = true;
        transcriptionStatus = 'browser-error';
      }
      updateRecordingUi();
    };
    recognition.onend = () => {
      if (speechRecognition !== recognition) return;
      speechRecognition = null;
      if (recordingStatus === 'recording' && !speechRecognitionBlocked) setTimeout(startSpeechRecognition, 180);
    };
    speechRecognition = recognition;
    try {
      recognition.start();
    } catch (error) {
      speechRecognition = null;
    }
  }

  function setRecordingIndicator(active) {
    const app = document.getElementById('app');
    if (app.classList.contains('is-recording') === active) return;
    app.classList.toggle('is-recording', active);
    window.notchAPI?.setRecordingIndicator?.(active);
  }

  function stopMediaTracks() {
    setRecordingIndicator(false);
    stopRecordingStrands();
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }
  }

  function startAudioRecorder(stream) {
    // 指定 AAC-LC，避免把封装为 MP4 的其他编码当成 AAC。部分设备只在启动时报告编码器不可用。
    for (const mimeType of ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm']) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue;
      try {
        const recorder = new MediaRecorder(stream, { mimeType });
        recorder.start(1000);
        return recorder;
      } catch (error) {
        if (error.name !== 'NotSupportedError') throw error;
      }
    }
    const recorder = new MediaRecorder(stream);
    recorder.start(1000);
    return recorder;
  }

  async function saveRecordingAudio(audio) {
    const blob = await audio;
    if (!blob.size) return { error: 'empty_audio' };
    try {
      return await window.notchAPI?.saveRecording({
        bytes: await blob.arrayBuffer(),
        mimeType: blob.type || 'audio/webm',
      });
    } catch {
      return { error: 'write_failed' };
    }
  }

  async function finalizeRecording(draft, audio, text) {
    // 文件写入和转写收尾并行。只能更新自己的草稿，不能抢走当前选择或改动下一条录音。
    const [saved, transcript] = await Promise.all([saveRecordingAudio(audio), text]);
    const index = recordings.indexOf(draft);
    if (index < 0) return;
    const latest = index === 0 && !isRecordingBusy();
    if (!saved?.ok) {
      discardRecordingDraft(draft.id);
      const message = saved?.error === 'empty_audio'
        ? '录音为空 · 请检查麦克风输入' : '录音保存失败，请检查本机存储权限';
      if (latest && liveTranscript) {
        liveTranscript.textContent = message;
        liveTranscript.hidden = false;
      } else if (typeof showStatusToast === 'function') {
        showStatusToast(message);
      }
      return;
    }
    const recording = Domain.createRecording({
      id: draft.id, createdAt: draft.createdAt, durationMs: draft.durationMs,
      transcript, audioPath: saved.audioPath, mimeType: saved.mimeType || draft.mimeType,
    });
    recordings[index] = recording;
    persistRecordings();
    renderRecordings(recording.id);
    if (latest && liveTranscript) {
      liveTranscript.textContent = transcript || (transcriptionConfig.asrEnabled === false
        ? '录音已保存 · 实时转写已关闭'
        : transcriptionConfig.configured ? '录音已保存 · 暂无转写' : '录音已保存 · 请配置转写 API');
      liveTranscript.hidden = false;
    }
    if (transcript && transcriptionConfig.llmEnabled !== false && window.notchAPI?.organizeMaterial) {
      const originalTitle = recording.title;
      window.notchAPI.organizeMaterial({ kind: 'recording', text: transcript }).then((metadata) => {
        if (!metadata?.ok || !recordings.includes(recording) || recording.transcript !== transcript) return;
        if (recording.title === originalTitle && metadata.title) recording.title = metadata.title;
        recording.category = metadata.category || recording.category;
        persistRecordings();
        renderRecordings(recording.id);
      }).catch(() => {});
    }
  }

  function finishCapture(capture) {
    if (capture !== activeCapture) return;
    const draft = activeRecordingDraft();
    draft.durationMs = currentDuration();
    draft.transcript = currentRecordingText();
    draft.mimeType = capture.recorder.mimeType;
    const text = finishCloudTranscription();
    stopSpeechRecognition();
    clearInterval(recordingTimer);
    recordingTimer = null;
    activeCapture = null;
    recordingDraftId = '';
    recordingStatus = 'idle';
    stopMediaTracks();
    if (liveTranscript) {
      liveTranscript.textContent = '正在保存录音…';
      liveTranscript.hidden = false;
    }
    const pending = finalizeRecording(draft, capture.audio, text);
    pendingRecordingSaves.add(pending);
    pending.catch(() => showStatusToast('录音保存失败，请检查本机存储权限'))
      .finally(() => pendingRecordingSaves.delete(pending));
    renderRecordings(draft.id);
    updateRecordingUi();
  }

  async function startRecordingAttempt(background = false) {
    if (recordingStatus !== 'idle' || !navigator.mediaDevices || !window.MediaRecorder) return;
    try {
      if (window.notchAPI && !(await window.notchAPI.ensureMicrophone(background))) {
        if (liveTranscript) {
          liveTranscript.textContent = '无法访问麦克风 · 请在系统设置中授权';
          liveTranscript.hidden = false;
        }
        return;
      }
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      const audioTrack = mediaStream.getAudioTracks()[0];
      if (!audioTrack || audioTrack.readyState !== 'live') throw new Error('audio_track_unavailable');
      recordingCaptureIssue = '';
      audioTrack.addEventListener('mute', () => {
        if (mediaStream?.getAudioTracks()[0] !== audioTrack || !isRecordingActive()) return;
        recordingCaptureIssue = '麦克风无输入 · 请检查系统音源';
        updateRecordingUi();
      });
      audioTrack.addEventListener('unmute', () => {
        if (mediaStream?.getAudioTracks()[0] !== audioTrack) return;
        recordingCaptureIssue = '';
        updateRecordingUi();
      });
      startRecordingStrands(mediaStream);
      const recorder = startAudioRecorder(mediaStream);
      const capture = { recorder };
      activeCapture = capture;
      recorder.onstart = () => {
        if (activeCapture === capture && recorder.state !== 'inactive' && audioTrack.readyState === 'live') {
          setRecordingIndicator(true);
        }
      };
      recorder.onerror = () => {
        if (activeCapture !== capture) return;
        setRecordingIndicator(false);
        recordingCaptureIssue = '录音中断 · 请重新开始';
        updateRecordingUi();
      };
      // stop() 之后才会收到最后一块音频和 stop 事件，此时下一条可能已经开始。
      capture.audio = new Promise(resolve => {
        const chunks = [];
        recorder.ondataavailable = ({ data }) => {
          if (data?.size) chunks.push(data);
        };
        recorder.onstop = () => {
          if (activeCapture === capture) finishCapture(capture);
          resolve(new Blob(chunks, { type: chunks[0]?.type || recorder.mimeType || 'audio/webm' }));
        };
      });
      recordingTranscript = '';
      interimTranscript = '';
      speechRecognitionBlocked = false;
      speechRecognitionError = '';
      recordingStartedAt = Date.now();
      pausedAt = 0;
      pausedTotalMs = 0;
      recordingStatus = 'recording';
      transcriptionStatus = 'idle';
      transcriptionAudioGap = false;
      transcriptionId = null;
      beginRecordingDraft();
      if (transcriptionConfig.asrEnabled !== false && transcriptionConfig.configured) {
        startCloudTranscription();
      } else if (transcriptionConfig.asrEnabled !== false) {
        startSpeechRecognition();
      }
      clearInterval(recordingTimer);
      recordingTimer = setInterval(updateRecordingUi, 500);
      updateRecordingUi();
    } catch (error) {
      activeCapture = null;
      stopMediaTracks();
      recordingStatus = 'idle';
      recordingCaptureIssue = '';
      discardRecordingDraft(recordingDraftId);
      recordingDraftId = '';
      if (liveTranscript) {
        liveTranscript.textContent = '无法开始录音 · 请检查麦克风权限';
        liveTranscript.hidden = false;
      }
      updateRecordingUi();
    }
  }

  function startRecording() {
    return recordingStartTask.run(startRecordingAttempt);
  }

  function toggleRecordingFromShortcut() {
    if (recordingStartTask.isPending()) return;
    if (recordingStatus === 'idle') return recordingStartTask.run(() => startRecordingAttempt(true));
    stopRecording();
  }

  function togglePauseRecording() {
    const mediaRecorder = activeCapture?.recorder;
    if (!mediaRecorder) return;
    if (recordingStatus === 'recording') {
      mediaRecorder.pause();
      pausedAt = Date.now();
      recordingStatus = 'paused';
      if (!transcriptionConfig.configured) stopSpeechRecognition();
    } else if (recordingStatus === 'paused') {
      pausedTotalMs += Date.now() - pausedAt;
      pausedAt = 0;
      mediaRecorder.resume();
      recordingStatus = 'recording';
      if (!transcriptionConfig.configured) startSpeechRecognition();
    }
    updateRecordingUi();
  }

  function stopRecording() {
    const capture = activeCapture;
    if (!capture || !isRecordingActive()) return;
    try {
      if (capture.recorder.state !== 'inactive') capture.recorder.stop();
    } catch {
      // 设备断开时录制器可能先行停止，仍要释放音轨并接收最后的音频。
      if (capture.recorder.state !== 'inactive') {
        recordingCaptureIssue = '未能停止录音，请重试';
        updateRecordingUi();
        return;
      }
    }
    finishCapture(capture);
  }

  if (recordStart) recordStart.addEventListener('click', startRecording);
  if (recordPause) recordPause.addEventListener('click', togglePauseRecording);
  if (recordStop) recordStop.addEventListener('click', stopRecording);
  if (recordingNew) recordingNew.addEventListener('click', startRecording);
  if (recordingConfigure) recordingConfigure.addEventListener('click', openTranscriptionSettings);
  if (settingsApiConfigure) settingsApiConfigure.addEventListener('click', openTranscriptionSettings);
  if (transcriptionSettingsClose) transcriptionSettingsClose.addEventListener('click', closeTranscriptionSettings);
  if (transcriptionSettingsCancel) transcriptionSettingsCancel.addEventListener('click', closeTranscriptionSettings);
  if (transcriptionSettingsSave) transcriptionSettingsSave.addEventListener('click', saveTranscriptionSettings);
  if (transcriptionApiHelp) {
    transcriptionApiHelp.addEventListener('click', () => {
      window.notchAPI?.openExternal('https://bailian.console.aliyun.com/cn-beijing/?tab=app#/api-key');
    });
  }
  if (llmApiHelp) {
    llmApiHelp.addEventListener('click', () => {
      window.notchAPI?.openExternal('https://platform.deepseek.com/api_keys');
    });
  }
  if (transcriptionSettingsBackdrop) {
    transcriptionSettingsBackdrop.addEventListener('click', (event) => {
      if (event.target === transcriptionSettingsBackdrop) closeTranscriptionSettings();
    });
  }
  if (window.notchAPI && typeof window.notchAPI.onOpenApiSettings === 'function') {
    window.notchAPI.onOpenApiSettings(async () => {
      if (!document.getElementById('app')?.classList.contains('expanded')) await setMode(true);
      openTranscriptionSettings();
    });
  }
  settingsFeatureList?.addEventListener('change', async (event) => {
    const input = event.target.closest('input[data-settings-feature]');
    if (!input || !window.notchAPI?.setFeature) return;
    input.disabled = true;
    const result = await window.notchAPI.setFeature(input.dataset.settingsFeature, input.checked)
      .catch(() => ({ ok: false }));
    input.disabled = false;
    if (!result?.ok) {
      input.checked = !input.checked;
      setSettingsNote('功能显示设置保存失败，请重试。', true);
      return;
    }
    settingsAppSettings = result.settings || settingsAppSettings;
    renderSettingsPanel();
    setSettingsNote('显示功能已更新。');
  });
  settingsHomeModuleList?.addEventListener('change', async (event) => {
    const input = event.target.closest('input[data-settings-home-module]');
    if (!input || !window.NotchHome?.setModuleVisible) return;
    input.disabled = true;
    const result = await window.NotchHome.setModuleVisible(
      input.dataset.settingsHomeModule,
      input.checked
    );
    renderHomeModuleSettings();
    if (!result?.ok) {
      const message = result?.error === 'at_least_one_required'
        ? '首页至少保留一个组件'
        : result?.error === 'recording_active'
          ? '录音进行中，暂时不能隐藏快速录音'
          : result?.error === 'layout_read_only'
            ? '首页布局已进入安全模式，本次会话不能修改组件'
            : result?.error === 'layout_invalid'
              ? '新布局校验失败，原布局已保留'
              : result?.error === 'dom_apply_failed'
                ? '布局应用失败，原布局已恢复'
                : '首页组件设置未更新';
      if (typeof showStatusToast === 'function') showStatusToast(message);
      return;
    }
    if (result.changed === false) return;
    const message = result.persisted === false
      ? '布局已更新，仅当前会话生效，设置未能保存'
      : input.checked ? '首页组件已恢复' : '首页组件已隐藏';
    if (typeof showStatusToast === 'function') showStatusToast(message);
  });
  settingsMirrorChoose?.addEventListener('click', async () => {
    if (!window.notchAPI?.chooseMirrorImage) return;
    settingsMirrorChoose.disabled = true;
    const result = await window.notchAPI.chooseMirrorImage().catch(() => ({ ok: false }));
    settingsMirrorChoose.disabled = false;
    if (result?.canceled) return;
    if (!result?.ok) {
      setSettingsNote('镜子配图替换失败。', true);
      return;
    }
    applySettingsMirrorCover(result.dataUrl);
    setSettingsNote('首页镜子配图已更新。');
  });
  settingsShortcutChange?.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('notch:record-shortcut'));
  });
  recordingShortcutChange.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('notch:record-shortcut', {
      detail: { mode: 'recording', shortcut: settingsAppSettings?.recordingShortcut },
    }));
  });
  settingsDefaultTab?.addEventListener('change', async () => {
    if (!window.notchAPI?.setDefaultTab) return;
    const previous = settingsAppSettings?.defaultTab || 'home';
    settingsDefaultTab.disabled = true;
    const result = await window.notchAPI.setDefaultTab(settingsDefaultTab.value).catch(() => ({ ok: false }));
    settingsDefaultTab.disabled = false;
    if (!result?.ok) {
      settingsDefaultTab.value = previous;
      setSettingsNote('默认展开页保存失败，请重试。', true);
      return;
    }
    settingsAppSettings = result.settings || settingsAppSettings;
    renderSettingsPanel();
    setSettingsNote(`下次唤出将默认显示${settingsDefaultTab.selectedOptions[0]?.textContent || '所选页面'}。`);
  });
  settingsWorkspaceOpen?.addEventListener('click', () => {
    window.notchAPI?.openWorkspace?.().catch(() => setSettingsNote('无法打开数据文件夹。', true));
  });
  settingsWorkspaceChoose?.addEventListener('click', async () => {
    const changed = await window.notchAPI?.chooseWorkspace?.().catch(() => false);
    if (!changed) return;
    settingsWorkspace = await window.notchAPI?.getWorkspace?.().catch(() => settingsWorkspace);
    renderSettingsPanel();
    setSettingsNote('数据文件夹已更新。');
  });
  settingsAutoLaunch?.addEventListener('change', async () => {
    if (!window.notchAPI?.setAutoLaunch) return;
    settingsAutoLaunch.disabled = true;
    const result = await window.notchAPI.setAutoLaunch(settingsAutoLaunch.checked).catch(() => ({ ok: false }));
    settingsAutoLaunch.disabled = false;
    if (!result?.ok) {
      settingsAutoLaunch.checked = !settingsAutoLaunch.checked;
      setSettingsNote('开机启动设置失败。', true);
      return;
    }
    settingsAutoLaunch.checked = result.autoLaunch === true;
    if (settingsAppSettings) settingsAppSettings.autoLaunch = result.autoLaunch === true;
    setSettingsNote(result.autoLaunch ? '已开启开机自动启动。' : '已关闭开机自动启动。');
  });
  window.notchAPI?.onAppSettingsChanged?.((settings) => {
    settingsAppSettings = settings;
    renderSettingsPanel();
  });
  window.notchAPI?.onWorkspaceChanged?.(() => refreshSettingsPanel());
  window.notchAPI?.onMirrorImageChanged?.(applySettingsMirrorCover);

  async function loadRecordingAudio(recording, container) {
    const result = recording.audioPath && await window.notchAPI?.readRecording(recording.audioPath).catch(() => null);
    if (selectedRecordingId !== recording.id || !container.isConnected) return;
    if (!result) {
      container.textContent = '音频文件不可用';
      return;
    }
    if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = URL.createObjectURL(new Blob([result.bytes], { type: result.mimeType }));
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = currentAudioUrl;
    container.replaceChildren(audio);
  }

  function renderRecordingDetail() {
    if (!recordingDetail) return;
    const recording = recordings.find((item) => item.id === selectedRecordingId);
    recordingDetail.replaceChildren();
    if (!recording) {
      const empty = document.createElement('div');
      empty.className = 'recording-detail-empty';
      empty.textContent = '完成一次录音后，音频和转写文本会保存在这里。';
      recordingDetail.appendChild(empty);
      return;
    }
    if (recording.isDraft && recording.id !== recordingDraftId) {
      const saving = document.createElement('div');
      saving.className = 'recording-detail-empty';
      saving.textContent = '正在保存录音…';
      recordingDetail.append(saving);
      return;
    }
    if (recording.isDraft) {
      const liveHeader = document.createElement('header');
      liveHeader.className = 'recording-live-head';
      const liveState = document.createElement('div');
      liveState.className = 'recording-live-state';
      const liveDot = document.createElement('span');
      liveDot.className = 'recording-state-dot';
      liveDot.dataset.recordingLiveDot = '';
      liveDot.dataset.state = recordingStatus;
      const liveLabel = document.createElement('strong');
      liveLabel.dataset.recordingLiveState = '';
      const liveTime = document.createElement('time');
      liveTime.dataset.recordingLiveTime = '';
      liveState.append(liveDot, liveLabel);
      liveHeader.append(liveState, liveTime);

      const liveAudio = document.createElement('div');
      liveAudio.className = 'recording-live-audio';
      const liveAudioTitle = document.createElement('strong');
      liveAudioTitle.textContent = '音频正在本机录制';
      const liveAudioHint = document.createElement('span');
      liveAudioHint.textContent = '结束后会自动保存并出现播放器';
      const liveControls = document.createElement('div');
      liveControls.className = 'recording-live-controls';
      const pause = document.createElement('button');
      pause.type = 'button';
      pause.className = 'workspace-button compact recording-live-pause';
      pause.textContent = recordingStatus === 'paused' ? '继续' : '暂停';
      pause.addEventListener('click', togglePauseRecording);
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'workspace-button compact primary recording-live-stop';
      stop.textContent = '结束并保存';
      stop.addEventListener('click', stopRecording);
      liveControls.append(pause, stop);
      liveAudio.append(liveAudioTitle, liveAudioHint, liveControls);

      const transcriptHead = document.createElement('div');
      transcriptHead.className = 'recording-transcript-head';
      const transcriptLabel = document.createElement('span');
      transcriptLabel.className = 'tile-label';
      transcriptLabel.textContent = '实时转写';
      const configure = document.createElement('button');
      configure.type = 'button';
      configure.className = 'workspace-button compact recording-live-configure';
      configure.dataset.action = 'configure-transcription';
      configure.textContent = '配置 API';
      configure.addEventListener('click', openTranscriptionSettings);
      transcriptHead.append(transcriptLabel, configure);

      const transcript = document.createElement('textarea');
      transcript.className = 'recording-transcript-editor recording-live-transcript';
      transcript.readOnly = true;
      transcript.dataset.recordingLiveTranscript = '';
      transcript.placeholder = '开始说话后，转写内容会出现在这里。';
      transcript.setAttribute('aria-label', '实时转写文本');
      const feedback = document.createElement('p');
      feedback.className = 'recording-live-feedback';
      feedback.dataset.recordingLiveFeedback = '';
      feedback.setAttribute('aria-live', 'polite');
      recordingDetail.append(liveHeader, liveAudio, transcriptHead, transcript, feedback);
      syncRecordingDraftUi();
      return;
    }
    const header = document.createElement('header');
    header.className = 'recording-detail-head';
    const title = document.createElement('input');
    title.className = 'recording-title-input';
    title.value = recording.title;
    title.setAttribute('aria-label', '录音名称');
    const meta = document.createElement('span');
    meta.textContent = `${recording.category || '未分类'} · ${formatShortDate(recording.createdAt)} · ${formatClock(recording.durationMs)}`;
    header.append(title, meta);

    const audioWrap = document.createElement('div');
    audioWrap.className = 'recording-audio';
    audioWrap.textContent = '正在读取音频…';

    const transcriptHead = document.createElement('div');
    transcriptHead.className = 'recording-transcript-head';
    const label = document.createElement('span');
    label.className = 'tile-label';
    label.textContent = '转写文本';
    const actions = document.createElement('div');
    actions.append(
      createIconButton('copy-recording', '复制转写文本', COPY_ICON),
      createIconButton('reveal-recording', '在文件夹中显示', OPEN_ICON),
      createIconButton('delete-recording', '删除录音', DELETE_ICON, true)
    );
    transcriptHead.append(label, actions);

    const transcript = document.createElement('textarea');
    transcript.className = 'recording-transcript-editor';
    transcript.value = recording.transcript;
    transcript.placeholder = '当前环境没有生成实时转写。你仍可播放音频，或在这里补充文字。';
    transcript.setAttribute('aria-label', '录音转写文本');
    recordingDetail.append(header, audioWrap, transcriptHead, transcript);

    title.addEventListener('change', () => {
      if (title.value.trim()) recording.title = title.value.trim();
      title.value = recording.title;
      persistRecordings();
      renderRecordingList();
    });
    transcript.addEventListener('input', () => {
      recording.transcript = transcript.value;
      persistRecordingsSoon();
    });
    transcript.addEventListener('blur', () => {
      if (persistRecordingsTimer) persistRecordings();
    });
    actions.addEventListener('click', async (event) => {
      const action = event.target.closest('[data-action]');
      if (!action) return;
      if (action.dataset.action === 'copy-recording' && window.notchAPI && recording.transcript) {
        await window.notchAPI.writeClipboard({ type: 'text', text: recording.transcript });
      }
      if (action.dataset.action === 'reveal-recording' && window.notchAPI && recording.audioPath) {
        await window.notchAPI.revealRecording(recording.audioPath);
      }
      if (action.dataset.action === 'delete-recording') {
        await deleteSingleRecording(recording.id);
      }
    });
    loadRecordingAudio(recording, audioWrap);
  }

  async function deleteSingleRecording(recordingId) {
    const recording = recordings.find((item) => item.id === recordingId);
    if (!recording) return;
    const before = recordings;
    const next = Domain.removeRecordingState(
      recordings,
      recording.id,
      [...recordingSelection],
      selectedRecordingId
    );
    recordings = next.recordings;
    recordingSelection = new Set(next.selection);
    selectedRecordingId = next.selectedId;
    recordingSelectionAnchor = selectedRecordingId || null;
    persistRecordings();
    renderRecordings();
    offerRecordingUndo('录音已删除', before, [recording]);
  }

  // 录音先从列表移除，磁盘上的音频等撤销窗口过了才真正删除——音频删了就找不回来。
  function offerRecordingUndo(message, before, removed) {
    offerUndo(message, () => {
      // 只恢复删除项，不能用旧快照覆盖随后新建或已完成的录音。
      const order = new Map(before.map((item, index) => [item.id, index]));
      recordings.push(...removed);
      recordings.sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1));
      selectedRecordingId = removed[0].id;
      recordingSelectionAnchor = selectedRecordingId;
      persistRecordings();
      renderRecordings();
    }, () => {
      if (!window.notchAPI) return;
      removed.forEach((recording) => {
        if (recording.audioPath) window.notchAPI.deleteRecording(recording.audioPath).catch(() => false);
      });
    });
  }

  function renderRecordingList() {
    if (!recordingList) return;
    recordingList.replaceChildren();
    if (recordingBulkDelete) {
      recordingBulkDelete.hidden = recordingSelection.size === 0;
      recordingBulkDelete.textContent = '删除';
      recordingBulkDelete.setAttribute('aria-label', recordingSelection.size
        ? `删除 ${recordingSelection.size} 项`
        : '删除所选');
    }
    if (!recordings.length) {
      const empty = document.createElement('div');
      empty.className = 'recording-list-empty';
      empty.textContent = '还没有录音';
      recordingList.appendChild(empty);
      return;
    }
    recordings.forEach((recording) => {
      const live = recording.id === recordingDraftId;
      const row = document.createElement('div');
      row.className = `recording-item${recording.id === selectedRecordingId ? ' active' : ''}${recordingSelection.has(recording.id) ? ' multi-selected' : ''}${live ? ' is-live' : ''}`;
      row.dataset.id = recording.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recording-item-main';
      button.setAttribute('aria-label', `打开录音：${recording.title}`);
      const title = document.createElement('strong');
      title.textContent = recording.title;
      const preview = document.createElement('span');
      preview.dataset.recordingPreview = '';
      preview.textContent = live ? (currentRecordingText() || currentRecordingFeedback())
        : recording.transcript || (recording.isDraft ? '正在保存录音…' : '仅音频 · 暂无转写');
      const meta = document.createElement('time');
      meta.dataset.recordingMeta = '';
      meta.textContent = recording.isDraft
        ? `${!live ? '保存中' : recordingStatus === 'paused' ? '已暂停' : '录音中'} · ${formatClock(recording.durationMs)}`
        : `${formatShortDate(recording.createdAt)} · ${formatClock(recording.durationMs)}`;
      button.append(title, preview, meta);
      row.append(button);
      if (!recording.isDraft) {
        const remove = createIconButton('delete-recording-item', `删除录音：${recording.title}`, DELETE_ICON, true);
        remove.classList.add('recording-item-delete');
        row.append(remove);
      }
      recordingList.appendChild(row);
    });
  }

  function renderRecordings(changedId) {
    if (recordingCount) recordingCount.textContent = `${recordings.length} 条`;
    renderRecordingList();
    if (!changedId || changedId === selectedRecordingId) renderRecordingDetail();
  }

  if (recordingList) {
    recordingList.addEventListener('click', async (event) => {
      const remove = event.target.closest('[data-action="delete-recording-item"]');
      if (remove) {
        event.preventDefault();
        event.stopPropagation();
        const row = remove.closest('.recording-item[data-id]');
        if (row) await deleteSingleRecording(row.dataset.id);
        return;
      }
      const item = event.target.closest('.recording-item[data-id]');
      if (!item) return;
      const targetRecording = recordings.find((recording) => recording.id === item.dataset.id);
      if (event.shiftKey && targetRecording && !targetRecording.isDraft) {
        event.preventDefault();
        const result = Domain.updateRangeSelection(
          recordings.filter((recording) => !recording.isDraft).map((recording) => recording.id),
          [...recordingSelection],
          item.dataset.id,
          recordingSelectionAnchor,
          true
        );
        recordingSelection = new Set(result.selected);
        recordingSelectionAnchor = result.anchor;
        renderRecordingList();
        return;
      }
      selectedRecordingId = item.dataset.id;
      recordingSelectionAnchor = selectedRecordingId;
      renderRecordings();
    });
  }

  recordingBulkDelete?.addEventListener('click', async () => {
    if (!recordingSelection.size) return;
    const targets = recordings.filter((recording) => !recording.isDraft && recordingSelection.has(recording.id));
    if (!targets.length) return;
    const before = recordings;
    const targetIds = new Set(targets.map((recording) => recording.id));
    recordings = recordings.filter((recording) => !targetIds.has(recording.id));
    recordingSelection.clear();
    selectedRecordingId = recordings[0] && recordings[0].id;
    recordingSelectionAnchor = selectedRecordingId || null;
    persistRecordings();
    renderRecordings();
    offerRecordingUndo(`已删除 ${targets.length} 条录音`, before, targets);
  });

  // ============ 当前窗口 ============
  const windowsRefresh = document.getElementById('windows-refresh');
  const windowsHidden = document.getElementById('windows-hidden');
  const windowList = document.getElementById('window-list');
  let windows = [];
  let hiddenWindows = new Set(loadJson(HIDDEN_WINDOWS_KEY, []).filter((item) => typeof item === 'string'));
  let windowsLoading = false;
  let workspaceTab = document.querySelector('.tab.active')?.dataset.tab || 'home';
  let workspaceExpanded = document.getElementById('app')?.classList.contains('expanded') || false;
  let homeWindowsVisible = window.NotchHome?.isVisible?.('windows') !== false;
  let windowDrag = null;
  let suppressWindowClickUntil = 0;

  function windowHideKey(windowInfo) {
    return `${String(windowInfo.appName || '').trim()}\u0000${String(windowInfo.title || '').trim()}`;
  }

  function persistHiddenWindows() {
    saveJson(HIDDEN_WINDOWS_KEY, [...hiddenWindows]);
  }

  function clearWindowDragVisuals() {
    const drag = windowDrag;
    windowDrag = null;
    if (drag) {
      clearTimeout(drag.timer);
      try {
        if (drag.item.hasPointerCapture?.(drag.pointerId)) drag.item.releasePointerCapture(drag.pointerId);
      } catch (error) {}
      drag.item.classList.remove('dragging', 'remove-ready');
      drag.item.style.removeProperty('--window-drag-x');
      drag.item.style.removeProperty('--window-drag-y');
    }
    document.querySelectorAll('.home-windows.drag-active').forEach((card) => {
      card.classList.remove('drag-active');
    });
    return drag;
  }

  function renderWindows(error = '') {
    if (!windowList) return;
    // 轮询可能在长按过程中重建列表；先清理捕获与卡片移除态，避免红色区域残留。
    clearWindowDragVisuals();
    windowList.replaceChildren();
    if (error) {
      const empty = document.createElement('div');
      empty.className = 'window-empty permission';
      // 两种权限的现象完全一样（列表空），但要开的开关不同，必须分开说：
      // 「屏幕录制」决定能不能读到窗口标题，「辅助功能」决定能不能枚举和聚焦窗口。
      // 缺屏幕录制时系统既不报错也不弹提示，所以只能由这里告诉用户。
      const screenRecording = error === 'screen_recording_permission_required';
      const title = screenRecording ? '需要“屏幕录制”权限' : '需要“辅助功能”权限';
      const pane = screenRecording ? '屏幕录制与系统录音' : '辅助功能';
      const heading = document.createElement('strong');
      heading.textContent = title;
      const hint = document.createElement('span');
      hint.textContent = `系统设置 → 隐私与安全性 → ${pane}，允许 TO-DO Panel 后重试。`;
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'window-permission-open';
      action.textContent = '打开系统设置';
      action.addEventListener('click', () => {
        if (window.notchAPI && typeof window.notchAPI.openPrivacySettings === 'function') {
          window.notchAPI.openPrivacySettings(screenRecording ? 'screen-recording' : 'accessibility');
        }
      });
      empty.append(heading, hint, action);
      windowList.appendChild(empty);
      return;
    }
    const visibleWindows = Domain.numberWindowLabels(
      windows.filter((item) => !hiddenWindows.has(windowHideKey(item)))
    );
    if (windowsHidden) {
      windowsHidden.hidden = hiddenWindows.size === 0;
      // 这个按钮的作用是「恢复」被隐藏的窗口，此前显示的文字却是「隐藏」。
      windowsHidden.textContent = `恢复 ${hiddenWindows.size}`;
      windowsHidden.setAttribute('aria-label', `恢复已隐藏的 ${hiddenWindows.size} 个窗口`);
    }
    if (!visibleWindows.length) {
      const empty = document.createElement('div');
      empty.className = 'window-empty';
      empty.textContent = windowsLoading
        ? '正在读取当前窗口…'
        : hiddenWindows.size
          ? '窗口均已隐藏 · 点击上方恢复'
          : '没有读取到可切换窗口';
      windowList.appendChild(empty);
      return;
    }
    visibleWindows.slice(0, 15).forEach((windowInfo) => {
      const button = document.createElement('button');
      button.className = 'window-item';
      button.type = 'button';
      button.dataset.id = windowInfo.id;
      button.title = `${windowInfo.displayName}\n${windowInfo.title}\n长按后拖出卡片可隐藏`;
      const mark = document.createElement('span');
      mark.className = 'window-app-mark';
      if (windowInfo.icon) {
        const icon = document.createElement('img');
        icon.src = windowInfo.icon;
        icon.alt = '';
        icon.draggable = false;
        mark.appendChild(icon);
      } else {
        mark.textContent = (windowInfo.appName.charAt(0) || '·').toUpperCase();
      }
      const appName = document.createElement('strong');
      appName.textContent = windowInfo.displayName;
      button.append(mark, appName);
      windowList.appendChild(button);
    });
  }

  const WINDOWS_REFRESH_AFTER_OPEN_MS = 380;

  async function refreshWindows(force = false) {
    if (!window.NotchHome?.isVisible?.('windows')) return;
    if (windowsLoading || !window.notchAPI || (!force && (!workspaceExpanded || workspaceTab !== 'home'))) return;
    windowsLoading = true;
    // 只有首次（还没有任何内容）才先画占位；已有列表时不为了一次轮询把它拆掉重建。
    if (windowsSignature === null) renderWindows();
    let result;
    try {
      result = await window.notchAPI.listWindows();
    } catch (error) {
      result = { items: [], error: 'accessibility_permission_required' };
    }
    windowsLoading = false;
    const nextWindows = result && Array.isArray(result.items) ? result.items : [];
    const error = (result && result.error) || '';
    // 6 秒一次的轮询绝大多数时候什么都没变。此前无论变没变都 replaceChildren 两次，
    // 鼠标正悬停的图标被销毁重建，悬停放大随之抖一下。
    const signature = `${error}|${nextWindows.map((item) => `${item.id}:${item.displayName || item.title || ''}:${item.appPath || ''}:${item.icon ? 1 : 0}`).join('|')}`;
    windows = nextWindows;
    if (!force && signature === windowsSignature) return;
    windowsSignature = signature;
    renderWindows(error);
  }

  let windowsSignature = null;

  if (windowsRefresh) windowsRefresh.addEventListener('click', () => refreshWindows(true));
  if (windowsHidden) {
    windowsHidden.addEventListener('click', () => {
      hiddenWindows.clear();
      persistHiddenWindows();
      renderWindows();
    });
  }
  if (windowList) {
    windowList.addEventListener('click', (event) => {
      if (Date.now() < suppressWindowClickUntil) return;
      const item = event.target.closest('.window-item[data-id]');
      if (item && window.notchAPI) window.notchAPI.focusWindow(item.dataset.id);
    });
    windowList.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || windowDrag) return;
      const item = event.target.closest('.window-item[data-id]');
      if (!item) return;
      windowDrag = {
        item,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        removeReady: false,
        timer: setTimeout(() => {
          if (!windowDrag || windowDrag.item !== item) return;
          windowDrag.active = true;
          item.classList.add('dragging');
          try { item.setPointerCapture(event.pointerId); } catch (error) {}
          item.closest('.home-windows')?.classList.add('drag-active');
        }, 460),
      };
    });
    document.addEventListener('pointermove', (event) => {
      if (!windowDrag || windowDrag.pointerId !== event.pointerId) return;
      const dx = event.clientX - windowDrag.startX;
      const dy = event.clientY - windowDrag.startY;
      if (!windowDrag.active) {
        if (Math.hypot(dx, dy) > 8) {
          clearTimeout(windowDrag.timer);
          windowDrag = null;
        }
        return;
      }
      event.preventDefault();
      windowDrag.item.style.setProperty('--window-drag-x', `${dx}px`);
      windowDrag.item.style.setProperty('--window-drag-y', `${dy}px`);
      const bounds = windowList.closest('.home-windows').getBoundingClientRect();
      windowDrag.removeReady = event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
      windowDrag.item.classList.toggle('remove-ready', windowDrag.removeReady);
    });
    const finishWindowDrag = (event) => {
      if (!windowDrag || (event.pointerId != null && windowDrag.pointerId !== event.pointerId)) return;
      const drag = clearWindowDragVisuals();
      if (!drag) return;
      if (!drag.active) return;
      suppressWindowClickUntil = Date.now() + 450;
      if (drag.removeReady) {
        const windowInfo = windows.find((item) => item.id === drag.item.dataset.id);
        if (windowInfo) {
          hiddenWindows.add(windowHideKey(windowInfo));
          persistHiddenWindows();
          renderWindows();
        }
      }
    };
    document.addEventListener('pointerup', finishWindowDrag);
    document.addEventListener('pointercancel', finishWindowDrag);
    windowList.addEventListener('lostpointercapture', () => clearWindowDragVisuals(), true);
    window.addEventListener('blur', clearWindowDragVisuals);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearWindowDragVisuals();
    });
  }

  document.addEventListener('notch:tabchange', (event) => {
    clearWindowDragVisuals();
    workspaceTab = event.detail && event.detail.tab || 'home';
    if (workspaceTab === 'home') refreshWindows();
    if (workspaceTab === 'settings') refreshSettingsPanel();
  });
  document.addEventListener('notch:modechange', (event) => {
    clearWindowDragVisuals();
    workspaceExpanded = !!(event.detail && event.detail.expanded);
    // 展开事件与入场动画在同一帧触发；窗口枚举要起 osascript 并重建列表，
    // 放到入场播完之后，别和动画抢主线程。
    if (workspaceExpanded && workspaceTab === 'home') {
      setTimeout(() => { if (workspaceExpanded) refreshWindows(); }, WINDOWS_REFRESH_AFTER_OPEN_MS);
    }
  });
  document.addEventListener('notch:home-modules-changed', (event) => {
    const nextVisible = Array.isArray(event.detail?.visibleIds)
      ? event.detail.visibleIds.includes('windows')
      : window.NotchHome?.isVisible?.('windows') !== false;
    const restored = !homeWindowsVisible && nextVisible;
    homeWindowsVisible = nextVisible;
    renderHomeModuleSettings();
    if (restored && workspaceExpanded && workspaceTab === 'home') refreshWindows(true);
  });
  document.addEventListener('notch:recording-state-changed', renderHomeModuleSettings);

  // ============ 本地音乐播放器 ============
  // 用哪个播放器由主进程识别（见 main/music-players.js），这里只按返回的状态渲染。
  const homeMusic = document.getElementById('home-music');
  const musicArtwork = document.getElementById('music-artwork');
  const musicTitle = document.getElementById('music-title');
  const musicStatus = document.getElementById('music-status');
  const musicSwitch = document.getElementById('music-switch');
  const musicPlayToggle = document.getElementById('music-play-toggle');
  let musicPlaying = false;
  let musicPlayerName = '';

  function renderMusicPlaybackState() {
    if (!homeMusic || !musicPlayToggle) return;
    homeMusic.classList.toggle('music-playing', musicPlaying);
    musicPlayToggle.dataset.musicAction = musicPlaying ? 'pause' : 'play';
    musicPlayToggle.setAttribute('aria-label', musicPlaying ? '暂停' : '播放');
    musicPlayToggle.innerHTML = musicPlaying
      ? '<svg viewBox="0 0 24 24"><path d="M8 7h3v10H8zM14 7h3v10h-3z" /></svg>'
      : '<svg viewBox="0 0 24 24"><path d="m9 7 8 5-8 5z" /></svg>';
  }

  function applyMusicStatus(status) {
    if (!homeMusic) return;
    const installed = Boolean(status && status.installed);
    musicPlayerName = installed ? status.name : '';
    homeMusic.classList.toggle('music-running', Boolean(status && status.running));
    homeMusic.setAttribute('aria-label', installed ? `音乐播放器：${status.name}` : '音乐播放器');
    if (status && typeof status.playing === 'boolean') {
      musicPlaying = status.playing;
      renderMusicPlaybackState();
    }
    if (status && status.icon && musicArtwork) {
      musicArtwork.replaceChildren();
      const image = document.createElement('img');
      image.src = status.icon;
      image.alt = '';
      musicArtwork.appendChild(image);
    }
    // 能读到曲名（Apple Music / Spotify）就显示曲名，否则显示播放器名。
    const song = installed && status.title ? (status.artist ? `${status.title} · ${status.artist}` : status.title) : '';
    if (musicTitle) {
      musicTitle.textContent = song || (installed ? status.name : '未找到音乐播放器');
      musicTitle.title = song ? `${song}（${status.name}）` : '';
    }
    if (musicSwitch) {
      const choices = status && Array.isArray(status.choices) ? status.choices : [];
      // 只装了一个播放器时没什么可切的，不显示成可点的样子。
      const switchable = choices.length > 1;
      musicSwitch.dataset.switchable = String(switchable);
      musicSwitch.disabled = !switchable;
      musicSwitch.setAttribute(
        'aria-label',
        switchable ? `切换音乐播放器，当前：${status.name}` : installed ? status.name : '未找到音乐播放器'
      );
    }
    if (musicStatus) musicStatus.textContent = status && status.running ? (musicPlaying ? '正在播放' : '已连接') : installed ? '轻触即播' : '需要本地客户端';
  }

  async function refreshMusicStatus() {
    if (!homeMusic || !window.notchAPI || typeof window.notchAPI.getMusicStatus !== 'function') return;
    let status;
    try { status = await window.notchAPI.getMusicStatus(); } catch (error) { status = null; }
    applyMusicStatus(status);
  }

  function musicErrorMessage(error) {
    const name = musicPlayerName || '音乐播放器';
    if (error === 'not_installed') return '未找到音乐播放器';
    if (error === 'accessibility_permission_required') return '需要“辅助功能”权限，已为你打开权限设置';
    if (error === 'automation_permission_required') return `请在 系统设置 → 隐私与安全性 → 自动化 中允许控制 ${name}`;
    if (error === 'no_active_session' || error === 'soda_session_inactive') return `${name} 还没打开，请先点播放`;
    if (error === 'launch_failed') return `打不开 ${name}`;
    return `${name} 暂时无法控制`;
  }

  musicSwitch?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (musicSwitch.dataset.switchable === 'true') window.notchAPI?.chooseMusicPlayer?.();
  });

  homeMusic?.addEventListener('click', async (event) => {
    if (event.target.closest('[data-widget-size-cycle]') || event.target.closest('#music-switch') || !window.notchAPI) return;
    const control = event.target.closest('[data-music-action]') || musicPlayToggle;
    if (!control || control.disabled) return;
    event.stopPropagation();
    control.disabled = true;
    const action = control.dataset.musicAction;
    let result;
    try { result = await window.notchAPI.controlMusic(action); } catch (error) { result = { ok: false }; }
    control.disabled = false;
    if (result && result.status) applyMusicStatus(result.status);
    if (!result || !result.ok) {
      if (typeof showStatusToast === 'function') showStatusToast(musicErrorMessage(result && result.error), { duration: 3200 });
      return;
    }
    if (!result.status) {
      if (typeof result.playing === 'boolean') musicPlaying = result.playing;
      renderMusicPlaybackState();
    }
  });

  window.notchAPI?.onMusicChanged?.(() => refreshMusicStatus());
  // 面板收起期间用户可能开了 / 关了播放器，每次展开重新识别一次（放在入场动画之后）。
  document.addEventListener('notch:modechange', (event) => {
    if (event.detail && event.detail.expanded) setTimeout(refreshMusicStatus, WINDOWS_REFRESH_AFTER_OPEN_MS);
  });

  renderMusicPlaybackState();

  // ============ 本机加密密钥库 ============
  const credentialService = document.getElementById('credential-service');
  const credentialAccount = document.getElementById('credential-account');
  const credentialPassword = document.getElementById('credential-password');
  const credentialSave = document.getElementById('credential-save');
  const credentialList = document.getElementById('credential-list');
  const credentialCount = document.getElementById('credential-count');
  const credentialSearch = document.getElementById('credential-search');
  const credentialBulkDelete = document.getElementById('credential-bulk-delete');
  const credentialsNote = document.getElementById('credentials-note');
  let credentials = [];
  let credentialSelection = new Set();
  let credentialAnchor = null;
  let editingCredentialId = '';
  let editingCredential = null;

  function updateCredentialBulkAction() {
    if (!credentialBulkDelete) return;
    credentialBulkDelete.hidden = credentialSelection.size === 0;
    credentialBulkDelete.textContent = '删除';
    credentialBulkDelete.setAttribute('aria-label', credentialSelection.size
      ? `删除 ${credentialSelection.size} 项`
      : '删除所选');
  }

  function animateCredentialExpansion(originRect) {
    const row = credentialList?.querySelector(`.credential-item.editing[data-id="${CSS.escape(editingCredentialId)}"]`);
    if (!row || !originRect || typeof row.animate !== 'function') return;
    requestAnimationFrame(() => {
      const targetRect = row.getBoundingClientRect();
      const scaleX = Math.max(0.2, originRect.width / Math.max(1, targetRect.width));
      const scaleY = Math.max(0.2, originRect.height / Math.max(1, targetRect.height));
      row.animate([
        {
          opacity: .72,
          transform: `translate(${originRect.left - targetRect.left}px, ${originRect.top - targetRect.top}px) scale(${scaleX}, ${scaleY})`,
          transformOrigin: 'top left',
        },
        { opacity: 1, transform: 'translate(0, 0) scale(1)', transformOrigin: 'top left' },
      ], { duration: 360, easing: 'cubic-bezier(.2,.9,.2,1)', fill: 'both' });
    });
  }

  function renderCredentials() {
    const visibleCredentials = Domain.filterCredentials(credentials, credentialSearch?.value || '');
    if (credentialCount) credentialCount.textContent = credentialSearch?.value.trim()
      ? `${visibleCredentials.length} / ${credentials.length} 项`
      : `${credentials.length} 项`;
    if (!credentialList) return;
    credentialList.replaceChildren();
    if (!visibleCredentials.length) {
      const empty = document.createElement('div');
      empty.className = 'credential-empty';
      empty.innerHTML = credentials.length
        ? '<strong>没有匹配的密钥</strong><span>可按名称或账号继续检索</span>'
        : '<strong>还没有保存密钥</strong><span>账号与密码会加密保存在本机</span>';
      credentialList.appendChild(empty);
      updateCredentialBulkAction();
      return;
    }
    visibleCredentials.forEach((credential) => {
      if (editingCredentialId === credential.id && editingCredential) {
        const form = document.createElement('form');
        form.className = 'credential-item editing';
        form.dataset.id = credential.id;
        form.innerHTML = `
          <div class="credential-edit-head"><strong>修改密钥</strong><span>回车保存</span></div>
          <label><span>服务</span><input name="service" maxlength="80" autocomplete="off" /></label>
          <label><span>账号</span><input name="account" maxlength="320" autocomplete="off" /></label>
          <label><span>密码</span><input name="password" type="text" maxlength="4096" autocomplete="off" spellcheck="false" /></label>
          <div class="credential-edit-actions"><button type="button" data-credential-cancel>取消</button><button type="submit">保存</button></div>
        `;
        form.elements.service.value = editingCredential.service || '';
        form.elements.account.value = editingCredential.account || '';
        form.elements.password.value = editingCredential.password || '';
        credentialList.appendChild(form);
        return;
      }
      const row = document.createElement('article');
      row.className = `credential-item${credentialSelection.has(credential.id) ? ' multi-selected' : ''}`;
      row.dataset.id = credential.id;
      row.tabIndex = 0;
      const copy = document.createElement('div');
      copy.className = 'credential-copy';
      const service = document.createElement('strong');
      service.textContent = credential.service;
      const account = document.createElement('span');
      account.textContent = credential.account;
      const password = document.createElement('code');
      password.textContent = credential.passwordMask || '**********';
      copy.append(service, account, password);
      const actions = document.createElement('div');
      actions.className = 'credential-actions';
      const accountCopy = document.createElement('button');
      accountCopy.type = 'button';
      accountCopy.dataset.credentialCopy = 'account';
      accountCopy.textContent = '账号';
      accountCopy.setAttribute('aria-label', '复制账号');
      const passwordCopy = document.createElement('button');
      passwordCopy.type = 'button';
      passwordCopy.dataset.credentialCopy = 'password';
      passwordCopy.textContent = '密码';
      passwordCopy.setAttribute('aria-label', '复制密码');
      const deleteAction = Domain.credentialRowAction({ requestedAction: 'delete' });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.credentialDelete = 'true';
      remove.textContent = deleteAction.label;
      remove.setAttribute('aria-label', deleteAction.ariaLabel);
      actions.append(accountCopy, passwordCopy, remove);
      row.append(copy, actions);
      credentialList.appendChild(row);
    });
    updateCredentialBulkAction();
  }

  // 密钥先从列表隐藏，保险库里的记录等撤销窗口过了才真正删除——密码删了无法恢复。
  const pendingCredentialDeletes = new Set();
  function queueCredentialDelete(ids) {
    ids.forEach((id) => {
      pendingCredentialDeletes.add(id);
      credentialSelection.delete(id);
    });
    if (ids.includes(editingCredentialId)) {
      editingCredentialId = '';
      editingCredential = null;
    }
    credentials = credentials.filter((item) => !pendingCredentialDeletes.has(item.id));
    renderCredentials();
    offerUndo(ids.length > 1 ? `已删除 ${ids.length} 项密钥` : '密钥已删除', () => {
      ids.forEach((id) => pendingCredentialDeletes.delete(id));
      loadCredentials();
    }, async () => {
      const result = await window.notchAPI.deleteCredentials(ids).catch(() => ({ ok: false }));
      ids.forEach((id) => pendingCredentialDeletes.delete(id));
      await loadCredentials();
      if (!result?.ok && credentialsNote) {
        credentialsNote.textContent = '删除失败，请稍后重试。';
        credentialsNote.classList.add('error');
      }
    });
  }

  async function loadCredentials() {
    if (!window.notchAPI || typeof window.notchAPI.listCredentials !== 'function') return;
    let result;
    try { result = await window.notchAPI.listCredentials(); } catch (error) { result = null; }
    credentials = (result && Array.isArray(result.items) ? result.items : [])
      .filter((item) => !pendingCredentialDeletes.has(item.id));
    if (credentialsNote && result && !result.secureStorage) {
      credentialsNote.textContent = '当前系统安全存储不可用，暂时无法保存密码。';
      credentialsNote.classList.add('error');
    }
    renderCredentials();
  }

  async function saveCredential() {
    if (!credentialSave || !window.notchAPI) return;
    const payload = {
      service: credentialService?.value || '',
      account: credentialAccount?.value || '',
      password: credentialPassword?.value || '',
    };
    if (!payload.service.trim() || !payload.account.trim() || !payload.password) {
      if (credentialsNote) {
        credentialsNote.textContent = '请完整填写软件、账号和密码。';
        credentialsNote.classList.add('error');
      }
      return;
    }
    credentialSave.disabled = true;
    const result = await window.notchAPI.saveCredential(payload).catch(() => ({ ok: false }));
    credentialSave.disabled = false;
    if (!result || !result.ok) {
      if (credentialsNote) {
        credentialsNote.textContent = '加密保存失败，请确认系统钥匙串可用。';
        credentialsNote.classList.add('error');
      }
      return;
    }
    if (credentialService) credentialService.value = '';
    if (credentialAccount) credentialAccount.value = '';
    if (credentialPassword) {
      credentialPassword.value = '';
      credentialPassword.placeholder = '保存后才会加密';
    }
    if (credentialsNote) {
      credentialsNote.textContent = '已使用系统安全存储加密保存。';
      credentialsNote.classList.remove('error');
    }
    await loadCredentials();
    credentialService?.focus();
  }

  credentialSave?.addEventListener('click', saveCredential);
  credentialSearch?.addEventListener('input', renderCredentials);
  [credentialService, credentialAccount, credentialPassword].forEach((input) => {
    input?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        saveCredential();
      }
    });
  });
  // 卡片能被 Tab 聚焦，就必须能用键盘触发；此前只响应鼠标点击。
  credentialList?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!event.target.matches('.credential-item[data-id]')) return;
    event.preventDefault();
    event.target.querySelector('.credential-copy')?.click();
  });
  credentialList?.addEventListener('click', async (event) => {
    const row = event.target.closest('.credential-item[data-id]');
    if (!row) return;
    if (event.target.closest('[data-credential-cancel]')) {
      editingCredentialId = '';
      editingCredential = null;
      renderCredentials();
      return;
    }
    if (row.classList.contains('editing')) return;
    const copyField = event.target.closest('[data-credential-copy]')?.dataset.credentialCopy;
    const action = Domain.credentialRowAction({
      requestedAction: event.target.closest('[data-credential-delete]') ? 'delete' : '',
      copyField,
      rowBody: Boolean(event.target.closest('.credential-copy')),
      shiftKey: event.shiftKey,
      selected: credentialSelection.has(row.dataset.id),
    });
    if (action.type === 'delete') {
      queueCredentialDelete([row.dataset.id]);
      return;
    }
    if (action.type === 'copy') {
      const copied = await window.notchAPI.copyCredential(row.dataset.id, action.field).catch(() => false);
      if (credentialsNote) credentialsNote.textContent = copied ? `${copyField === 'password' ? '密码' : '账号'}已复制` : '复制失败';
      return;
    }
    if (action.type === 'edit') {
      const originRect = row.getBoundingClientRect();
      const result = await window.notchAPI.getCredential(row.dataset.id).catch(() => ({ ok: false }));
      if (!result || !result.ok || !result.item) return;
      editingCredentialId = result.item.id;
      editingCredential = result.item;
      renderCredentials();
      animateCredentialExpansion(originRect);
      if (credentialsNote) {
        credentialsNote.textContent = '已展开当前密钥，回车即可保存。';
        credentialsNote.classList.remove('error');
      }
      credentialList.querySelector('.credential-item.editing input[name="service"]')?.focus();
      return;
    }
    const result = window.NotchDomain.updateRangeSelection(
      Domain.filterCredentials(credentials, credentialSearch?.value || '').map((item) => item.id),
      [...credentialSelection],
      row.dataset.id,
      credentialAnchor,
      event.shiftKey,
      true
    );
    credentialSelection = new Set(result.selected);
    credentialAnchor = result.anchor;
    renderCredentials();
  });
  credentialList?.addEventListener('submit', async (event) => {
    const form = event.target.closest('.credential-item.editing[data-id]');
    if (!form) return;
    event.preventDefault();
    if (!editingCredentialId || !window.notchAPI) return;
    const payload = {
      id: editingCredentialId,
      service: form.elements.service?.value || '',
      account: form.elements.account?.value || '',
      password: form.elements.password?.value || '',
    };
    if (!payload.service.trim() || !payload.account.trim()) return;
    const saveButton = form.querySelector('button[type="submit"]');
    if (saveButton) saveButton.disabled = true;
    const result = await window.notchAPI.saveCredential(payload).catch(() => ({ ok: false }));
    if (saveButton) saveButton.disabled = false;
    if (!result?.ok) return;
    editingCredentialId = '';
    editingCredential = null;
    await loadCredentials();
  });
  credentialBulkDelete?.addEventListener('click', async () => {
    if (!credentialSelection.size || !window.notchAPI) return;
    credentialAnchor = null;
    queueCredentialDelete([...credentialSelection]);
  });

  document.addEventListener('notch:clear-selection', () => {
    commandSelection.clear();
    commandSelectionAnchor = null;
    linkSelection.clear();
    linkSelectionAnchor = null;
    recordingSelection.clear();
    recordingSelectionAnchor = selectedRecordingId || null;
    credentialSelection.clear();
    credentialAnchor = null;
    renderCommands();
    renderLinkGroups();
    renderRecordingList();
    renderCredentials();
  });

  setInterval(() => refreshWindows(), 6000);


  window.addEventListener('beforeunload', () => {
    stopSpeechRecognition();
    stopTranscriptionAudioPipeline();
    if (transcriptionId && window.notchAPI) window.notchAPI.finishTranscription(transcriptionId).catch(() => {});
    stopMediaTracks();
    if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
  });

  renderCommands();
  renderLinkGroups();
  renderRecordings();
  renderWindows();
  updateRecordingUi();
  loadTranscriptionConfig();
  refreshSettingsPanel();
  refreshMusicStatus();
  loadCredentials();

  window.NotchWorkspace = {
    refreshWindows,
    startRecording,
    toggleRecordingFromShortcut,
    isRecordingActive: isRecordingBusy,
    flushRecordingSaves: () => Promise.allSettled(pendingRecordingSaves),
  };
})();
