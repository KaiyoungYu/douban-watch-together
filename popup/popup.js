import { fetchUserListPage, fetchUserName, waitBeforeNextRequest } from '../shared/fetcher.js';
import { computeIntersection } from '../shared/compare.js';
import { saveHistory, loadHistory, clearHistory } from '../shared/storage.js';
import {
  loadUserCache,
  loadCachedUser,
  recordListFailure,
  saveEmptyCompleteList,
  saveUserListPage
} from '../shared/userCache.js';

// DOM 元素引用
const setup = document.getElementById('setup');
const results = document.getElementById('results');
const compareBtn = document.getElementById('compareBtn');
const backBtn = document.getElementById('backBtn');
const downloadBtn = document.getElementById('downloadBtn');
const spinner = document.getElementById('spinner');
const btnText = document.getElementById('btnText');
const statusEl = document.getElementById('status');
const alertBox = document.getElementById('alertBox');
const alertText = document.getElementById('alertText');
const historyList = document.getElementById('historyList');
const historyContent = document.getElementById('historyContent');
const historyToggleBtn = document.getElementById('historyToggleBtn');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const downloadRawDataBtn = document.getElementById('downloadRawDataBtn');
const cachePanel = document.getElementById('cachePanel');
const meInput = document.getElementById('me');
const friendInput = document.getElementById('friend');
const clearMeBtn = document.getElementById('clearMeBtn');
const clearFriendBtn = document.getElementById('clearFriendBtn');

const tabs = document.querySelectorAll('.tab');
const lists = document.querySelectorAll('.list');

const LIST_TYPE_NAMES = {
  wish: '想看',
  do: '在看',
  collect: '看过'
};

const CACHE_LIST_LABELS = {
  wish: '想看的电影',
  do: '在看的电影',
  collect: '看过的电影'
};

const LIST_TYPES = ['wish', 'do', 'collect'];

// 状态
let isComparing = false;
let currentResult = null;
let currentMyName = '';
let currentFriendName = '';
let pendingCachePlan = null;

// 初始化
function init() {
  compareBtn.addEventListener('click', handleCompareClick);
  backBtn.addEventListener('click', handleBackClick);
  downloadBtn.addEventListener('click', handleDownloadClick);
  historyToggleBtn.addEventListener('click', handleHistoryToggleClick);
  clearHistoryBtn.addEventListener('click', handleClearHistoryClick);
  downloadRawDataBtn.addEventListener('click', handleDownloadRawDataClick);
  clearMeBtn.addEventListener('click', () => clearInput(meInput));
  clearFriendBtn.addEventListener('click', () => clearInput(friendInput));
  meInput.addEventListener('input', handleAccountInputChange);
  friendInput.addEventListener('input', handleAccountInputChange);
  cachePanel.addEventListener('change', handleCacheSelectionChange);

  tabs.forEach(tab => {
    tab.addEventListener('click', () => switchTab(tab.dataset.list));
  });

  loadAndRenderHistory();
  updateInputClearButtons();
}

// ========== 事件处理 ==========

async function handleCompareClick() {
  const me = meInput.value.trim();
  const friend = friendInput.value.trim();

  if (!me || !friend) {
    showAlert('请填写两个豆瓣账号');
    return;
  }

  const meId = extractId(me);
  const friendId = extractId(friend);

  if (!pendingCachePlan || pendingCachePlan.me.id !== meId || pendingCachePlan.friend.id !== friendId) {
    await prepareCachePlan(me, friend, meId, friendId);
    return;
  }

  await runCompareWithPlan(pendingCachePlan);
}

function handleBackClick() {
  results.style.display = 'none';
  setup.style.display = 'block';
  statusEl.textContent = '';
}

function handleDownloadClick() {
  if (!currentResult) {
    showAlert('暂无可下载的对比结果');
    return;
  }

  const html = buildDownloadHtml(currentResult, currentMyName, currentFriendName);
  downloadTextFile(html, buildDownloadFileName(currentMyName, currentFriendName), 'text/html;charset=utf-8');
}

function downloadTextFile(content, fileName, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function handleHistoryToggleClick() {
  const isExpanded = historyToggleBtn.getAttribute('aria-expanded') === 'true';
  historyToggleBtn.setAttribute('aria-expanded', String(!isExpanded));
  historyContent.hidden = isExpanded;
}

async function handleClearHistoryClick() {
  if (!confirm('确定要清空所有对比历史吗？')) return;
  try {
    await clearHistory();
    await loadAndRenderHistory();
  } catch (e) {
    console.error('清除历史失败', e);
  }
}

async function handleDownloadRawDataClick() {
  try {
    const cache = await loadUserCache();
    const payload = {
      exportedAt: new Date().toISOString(),
      cache
    };
    downloadTextFile(
      JSON.stringify(payload, null, 2),
      buildRawDataFileName(),
      'application/json;charset=utf-8'
    );
  } catch (err) {
    console.error('下载原始数据失败', err);
    showAlert('下载原始数据失败，请稍后重试');
  }
}

function handleAccountInputChange() {
  updateInputClearButtons();
  clearCachePlan();
}

function handleCacheSelectionChange(event) {
  if (!event.target.matches('.cache-checkbox')) return;
  updateCompareButtonTextFromPlan();
}

// ========== 核心流程 ==========

function extractId(rawInput) {
  const trimmed = rawInput.trim();
  const match = trimmed.match(/people\/([^\/\?#]+)/);
  if (match) return match[1];
  return trimmed;
}

async function prepareCachePlan(meRaw, friendRaw, meId, friendId) {
  if (isComparing) return;

  hideAlert();
  setLoading(true);
  setLoadingMessage('检查缓存…');

  try {
    const [meCache, friendCache] = await Promise.all([
      loadCachedUser(meId),
      loadCachedUser(friendId)
    ]);

    pendingCachePlan = {
      me: createUserPlan('me', meRaw, meId, meCache),
      friend: createUserPlan('friend', friendRaw, friendId, friendCache)
    };

    renderCachePanel(pendingCachePlan);
    updateCompareButtonTextFromPlan();
  } catch (err) {
    console.error('检查缓存失败', err);
    showAlert(err.message || '检查缓存失败，请稍后重试');
    clearCachePlan();
  } finally {
    setLoading(false);
    updateCompareButtonTextFromPlan();
  }
}

async function runCompareWithPlan(plan) {
  if (isComparing) return;

  syncPlanFromCachePanel();
  hideAlert();
  setLoading(true);
  setLoadingMessage('准备对比…');

  try {
    const myData = await resolveUserLists(plan.me, '我');
    if (getSelectedListTypes(plan.me).length > 0 && getSelectedListTypes(plan.friend).length > 0) {
      await waitBeforeNextRequest(({ waitMs }) => {
        setLoadingMessage(`稍等 ${Math.round(waitMs / 100) / 10}s…`);
      });
    }
    const friendData = await resolveUserLists(plan.friend, '朋友');
    setLoadingMessage('正在计算交集…');

    const compareResult = computeIntersection(myData.lists, friendData.lists);

    // 保存历史
    await saveHistory(plan.me.raw, plan.friend.raw, plan.me.id, plan.friend.id, myData.name, friendData.name, compareResult);
    await loadAndRenderHistory();

    // 渲染结果
    renderResults(compareResult, myData.name, friendData.name);

    // 切换页面
    setup.style.display = 'none';
    results.style.display = 'block';
    statusEl.textContent = '';
    clearCachePlan({ resetButton: false });

  } catch (err) {
    console.error('对比失败', err);
    showAlert(err.message || '对比失败，请稍后重试');
    statusEl.textContent = '';
  } finally {
    setLoading(false);
  }
}

function createUserPlan(role, raw, id, cache) {
  const listState = {};
  LIST_TYPES.forEach(listType => {
    const hasList = Array.isArray(cache.lists?.[listType]);
    const meta = cache.meta?.[listType] || null;
    const isComplete = Boolean(hasList && meta?.isComplete);
    listState[listType] = {
      hasList,
      isComplete,
      meta
    };
  });

  return {
    role,
    raw,
    id,
    hasCache: cache.isComplete,
    user: cache.user,
    lists: cache.lists,
    meta: cache.meta,
    listState,
    selected: {
      wish: !listState.wish.isComplete,
      do: !listState.do.isComplete,
      collect: !listState.collect.isComplete
    },
    locked: {
      wish: !listState.wish.isComplete,
      do: !listState.do.isComplete,
      collect: !listState.collect.isComplete
    }
  };
}

async function resolveUserLists(userPlan, roleLabel) {
  const lists = {
    wish: userPlan.hasCache ? [...userPlan.lists.wish] : [],
    do: userPlan.hasCache ? [...userPlan.lists.do] : [],
    collect: userPlan.hasCache ? [...userPlan.lists.collect] : []
  };
  const selectedTypes = getSelectedListTypes(userPlan);
  let name = userPlan.user?.userName || userPlan.id;

  if (selectedTypes.length > 0) {
    const profile = await fetchUserName(userPlan.id);
    name = profile.name || name;
    await waitBeforeNextRequest(({ waitMs }) => {
      setLoadingMessage(`稍等 ${Math.round(waitMs / 100) / 10}s…`);
    });
  }

  for (let index = 0; index < selectedTypes.length; index++) {
    const listType = selectedTypes[index];
    const state = userPlan.listState[listType];
    const result = state.isComplete
      ? await incrementalUpdateList(userPlan, roleLabel, listType, name)
      : await fullBackfillList(userPlan, roleLabel, listType, name);

    lists[listType] = result.list;

    if (index < selectedTypes.length - 1) {
      await waitBeforeNextRequest(({ waitMs }) => {
        setLoadingMessage(`稍等 ${Math.round(waitMs / 100) / 10}s…`);
      });
    }
  }

  return { name, lists };
}

async function fullBackfillList(userPlan, roleLabel, listType, userName) {
  const probe = await fetchListPageWithStatus(userPlan.id, listType, 1, roleLabel);
  const totalPages = probe.totalPages;

  if (!probe.hasParsedTotalPages && probe.movies.length >= 15) {
    return fallbackForwardFetchList(userPlan, roleLabel, listType, userName, probe, false);
  }

  if (totalPages === 0) {
    await saveEmptyCompleteList(userPlan.id, userName, listType);
    return { list: [] };
  }

  const meta = userPlan.listState[listType].meta || {};
  let startPage = totalPages;
  if (meta.lastFailedPage) {
    startPage = meta.lastFailedPage;
  } else if (meta.lastFetchedPage && meta.lastFetchedPage > 1) {
    startPage = meta.lastFetchedPage - 1;
  }
  startPage = Math.min(startPage, totalPages);

  let latestList = userPlan.lists?.[listType] || [];

  for (let page = startPage; page >= 1; page--) {
    try {
      const pageResult = page === 1 ? probe : await fetchListPageWithStatus(userPlan.id, listType, page, roleLabel);
      const saveResult = await saveUserListPage({
        userId: userPlan.id,
        userName,
        listType,
        page,
        movies: pageResult.movies,
        totalPages,
        isComplete: page === 1,
        lastCompleteTotalPages: page === 1 ? totalPages : undefined,
        lastFailedPage: null
      });
      latestList = saveResult.list;
      setLoadingMessage(`${roleLabel}${LIST_TYPE_NAMES[listType]} 第 ${page}/${totalPages} 页`);
    } catch (error) {
      await recordListFailure(userPlan.id, listType, page, totalPages, false);
      throw error;
    }

    if (page > 1) {
      await waitBeforeNextRequest(({ waitMs }) => {
        setLoadingMessage(`稍等 ${Math.round(waitMs / 100) / 10}s…`);
      });
    }
  }

  return { list: latestList };
}

async function incrementalUpdateList(userPlan, roleLabel, listType, userName) {
  const probe = await fetchListPageWithStatus(userPlan.id, listType, 1, roleLabel);
  const currentTotalPages = probe.totalPages;
  if (!probe.hasParsedTotalPages && probe.movies.length >= 15) {
    return fallbackForwardFetchList(userPlan, roleLabel, listType, userName, probe, true);
  }

  if (currentTotalPages === 0) {
    await saveEmptyCompleteList(userPlan.id, userName, listType);
    return { list: [] };
  }

  const meta = userPlan.listState[listType].meta || {};
  const lastCompleteTotalPages = meta.lastCompleteTotalPages ?? meta.totalPages ?? 0;
  const delta = currentTotalPages - lastCompleteTotalPages;
  const startPage = Math.max(1, delta + 1);
  let latestList = userPlan.lists?.[listType] || [];

  for (let page = startPage; page >= 1; page--) {
    try {
      const pageResult = page === 1 ? probe : await fetchListPageWithStatus(userPlan.id, listType, page, roleLabel);
      const saveResult = await saveUserListPage({
        userId: userPlan.id,
        userName,
        listType,
        page,
        movies: pageResult.movies,
        totalPages: currentTotalPages,
        isComplete: true,
        lastCompleteTotalPages: page === 1 ? currentTotalPages : undefined,
        lastFailedPage: null
      });
      latestList = saveResult.list;
      setLoadingMessage(`${roleLabel}${LIST_TYPE_NAMES[listType]} 第 ${page}/${currentTotalPages} 页`);
    } catch (error) {
      await recordListFailure(userPlan.id, listType, page, currentTotalPages, true);
      showAlert('本次更新失败，已保留之前完整缓存，可继续使用缓存对比。你也可以稍后再试。');
      return { list: latestList };
    }

    if (page > 1) {
      await waitBeforeNextRequest(({ waitMs }) => {
        setLoadingMessage(`稍等 ${Math.round(waitMs / 100) / 10}s…`);
      });
    }
  }

  return { list: latestList };
}

async function fallbackForwardFetchList(userPlan, roleLabel, listType, userName, firstPageResult, keepCompleteOnFailure) {
  let page = 1;
  let latestList = userPlan.lists?.[listType] || [];
  let pageResult = firstPageResult;

  while (true) {
    try {
      const isLastPage = pageResult.movies.length < 15;
      const saveResult = await saveUserListPage({
        userId: userPlan.id,
        userName,
        listType,
        page,
        movies: pageResult.movies,
        totalPages: page,
        isComplete: keepCompleteOnFailure ? true : isLastPage,
        lastCompleteTotalPages: isLastPage ? page : undefined,
        lastFailedPage: null
      });
      latestList = saveResult.list;
      setLoadingMessage(`${roleLabel}${LIST_TYPE_NAMES[listType]} 第 ${page} 页`);

      if (isLastPage) {
        return { list: latestList };
      }
    } catch (error) {
      await recordListFailure(userPlan.id, listType, page, page, keepCompleteOnFailure);
      if (keepCompleteOnFailure) {
        showAlert('本次更新失败，已保留之前完整缓存，可继续使用缓存对比。你也可以稍后再试。');
        return { list: latestList };
      }
      throw error;
    }

    await waitBeforeNextRequest(({ waitMs }) => {
      setLoadingMessage(`稍等 ${Math.round(waitMs / 100) / 10}s…`);
    });

    page += 1;
    pageResult = await fetchListPageWithStatus(userPlan.id, listType, page, roleLabel);
    if (pageResult.movies.length === 0) {
      await saveUserListPage({
        userId: userPlan.id,
        userName,
        listType,
        page: page - 1,
        movies: [],
        totalPages: page - 1,
        isComplete: true,
        lastCompleteTotalPages: page - 1,
        lastFailedPage: null
      });
      return { list: latestList };
    }
  }
}

async function fetchListPageWithStatus(userId, listType, page, roleLabel) {
  setLoadingMessage(`抓取${roleLabel}${LIST_TYPE_NAMES[listType]} 第 ${page} 页…`);
  return fetchUserListPage(userId, listType, page, (progress) => {
    if (progress.waitMs) {
      const retryText = progress.retryCount ? `重试 ${progress.retryCount + 1}/3，` : '';
      setLoadingMessage(`${retryText}稍等 ${Math.round(progress.waitMs / 100) / 10}s…`);
    }
  });
}

// ========== 渲染 ==========

function renderResults(result, myName, friendName) {
  currentResult = result;
  currentMyName = myName;
  currentFriendName = friendName;

  // 渲染用户对比头部
  const headerEl = document.getElementById('resultHeader');
  headerEl.innerHTML = renderUserVsUser(myName, friendName);

  // 更新计数
  document.getElementById('c-want').textContent = String(result.want.length);
  document.getElementById('c-watching').textContent = String(result.watching.length);
  document.getElementById('c-liked').textContent = String(result.liked.length);

  // 渲染列表
  renderMovieList('list-want', result.want, 'want');
  renderMovieList('list-watching', result.watching, 'watching');
  renderMovieList('list-liked', result.liked, 'liked');

  // 重置到第一个标签
  switchTab('want');
}

function renderUserVsUser(myName, friendName) {
  return `
    <div class="user-block">
      <span class="identity">我</span>
      <span class="name">${escapeHtml(myName)}</span>
    </div>
    <span class="vs-text">和</span>
    <div class="user-block">
      <span class="identity">友</span>
      <span class="name">${escapeHtml(friendName)}</span>
    </div>
  `;
}

function renderMovieList(containerId, items, type) {
  const container = document.getElementById(containerId);
  if (!container) return;

  if (items.length === 0) {
    container.innerHTML = `<div class="empty">暂无共同${type === 'want' ? '想看' : type === 'watching' ? '在看' : '喜欢'}的电影</div>`;
    return;
  }

  container.innerHTML = items.map(item => {
    const movie = item.movie;
    const title = escapeHtml(movie.title);
    const year = movie.year ? escapeHtml(movie.year) : '';
    const genres = movie.genres ? movie.genres.map(g => escapeHtml(g)).join(' / ') : '';
    const metaParts = [year, genres].filter(Boolean).join(' · ');

    const posterHtml = renderPoster(title);

    let ratingHtml = '';
    if (type === 'liked') {
      const myStars = renderStars(item.myRating);
      const friendStars = renderStars(item.friendRating);
      ratingHtml = `
        <div class="rating-row">
          <span class="rating-person">我</span><span class="stars">${myStars}</span>
          <span class="rating-person">友</span><span class="stars">${friendStars}</span>
        </div>
      `;
    }

    const tag = type === 'want' ? '想看' : type === 'watching' ? '在看' : '';
    const tagHtml = tag ? `<span class="tag">${tag}</span>` : '';

    return `
      <div class="movie">
        ${posterHtml}
        <div class="info">
          <div class="title">${title}</div>
          <div class="meta">${metaParts} ${tagHtml}</div>
          ${ratingHtml}
        </div>
      </div>
    `;
  }).join('');

}

function renderPoster(title) {
  const fallbackText = title ? title.charAt(0) : '?';
  return `<div class="poster fallback"><span class="fallback-text">${escapeHtml(fallbackText)}</span></div>`;
}

function renderStars(rating) {
  const value = Number(rating) || 0;
  const full = '&#9733;';
  const empty = '&#9734;';
  let html = '';
  for (let i = 1; i <= 5; i++) {
    html += i <= value ? full : empty;
  }
  return html;
}

function switchTab(key) {
  tabs.forEach(t => t.classList.toggle('active', t.dataset.list === key));
  lists.forEach(l => l.classList.toggle('active', l.id === 'list-' + key));
}

// ========== 用户缓存 ==========

function renderCachePanel(plan) {
  cachePanel.hidden = false;
  cachePanel.innerHTML = `
    <div class="cache-title">选择需要重新获取的列表</div>
    ${renderCacheCard(plan.me, '我')}
    ${renderCacheCard(plan.friend, '友')}
  `;
}

function renderCacheCard(userPlan, label) {
  const hasAnyList = LIST_TYPES.some(listType => userPlan.listState[listType].hasList);
  const statusText = hasAnyList
    ? `找到用户 <strong>${escapeHtml(userPlan.id)}</strong> 的历史数据（${escapeHtml(userPlan.user?.fetchedAt || '未知时间')} 更新），是否需要重新获取 TA 的列表？`
    : `用户 <strong>${escapeHtml(userPlan.id)}</strong> 暂无历史数据，需要获取 TA 的列表。`;

  const optionsHtml = LIST_TYPES.map(listType => {
    const inputId = `cache-${userPlan.role}-${listType}`;
    const checked = userPlan.selected[listType] ? 'checked' : '';
    const disabled = userPlan.locked[listType] ? 'disabled' : '';
    const disabledClass = userPlan.locked[listType] ? ' is-disabled' : '';
    const incompleteText = userPlan.listState[listType].hasList && !userPlan.listState[listType].isComplete ? '（未完整）' : '';
    return `
      <label class="cache-option${disabledClass}" for="${inputId}">
        <input
          class="cache-checkbox"
          id="${inputId}"
          type="checkbox"
          data-role="${userPlan.role}"
          data-list="${listType}"
          ${checked}
          ${disabled}
        >
        <span>${CACHE_LIST_LABELS[listType]}${incompleteText}</span>
      </label>
    `;
  }).join('');

  return `
    <div class="cache-card">
      <p><span class="identity">${label}</span> ${statusText}</p>
      <div class="cache-options">${optionsHtml}</div>
    </div>
  `;
}

function getSelectedListTypes(userPlan) {
  return LIST_TYPES.filter(listType => userPlan.selected[listType]);
}

function syncPlanFromCachePanel() {
  if (!pendingCachePlan) return;
  cachePanel.querySelectorAll('.cache-checkbox').forEach(input => {
    const userPlan = pendingCachePlan[input.dataset.role];
    if (!userPlan || userPlan.locked[input.dataset.list]) return;
    userPlan.selected[input.dataset.list] = input.checked;
  });
}

function hasSelectedCacheUpdates() {
  if (!pendingCachePlan) return false;
  return getSelectedListTypes(pendingCachePlan.me).length > 0 ||
    getSelectedListTypes(pendingCachePlan.friend).length > 0;
}

function updateCompareButtonTextFromPlan() {
  if (isComparing || !pendingCachePlan) return;
  syncPlanFromCachePanel();
  if (hasSelectedCacheUpdates()) {
    btnText.textContent = '更新并对比';
    return;
  }
  btnText.textContent = '使用缓存对比';
}

function clearCachePlan({ resetButton = true } = {}) {
  pendingCachePlan = null;
  cachePanel.hidden = true;
  cachePanel.innerHTML = '';
  if (resetButton && !isComparing) {
    btnText.textContent = '开始对比';
  }
}

// ========== 历史记录 ==========

async function loadAndRenderHistory() {
  try {
    const items = await loadHistory();
    renderHistory(items);
  } catch (e) {
    console.error('加载历史失败', e);
    renderHistory([]);
  }
}

function renderHistory(items) {
  if (items.length === 0) {
    historyList.innerHTML = '<div class="history-empty">无对比历史</div>';
    return;
  }

  historyList.innerHTML = items.map((item, index) => {
    const myName = item.myName || item.meId;
    const friendName = item.friendName || item.friendId;

    return `
      <div class="history-item" data-index="${index}">
        <div class="history-pair">
          <span class="identity">我</span>
          <span class="id">${escapeHtml(myName)}</span>
          <span class="vs">和</span>
          <span class="identity">友</span>
          <span class="id">${escapeHtml(friendName)}</span>
        </div>
        <div class="time">${escapeHtml(item.time)}</div>
      </div>
    `;
  }).join('');

  // 绑定点击事件
  historyList.querySelectorAll('.history-item').forEach(el => {
    el.addEventListener('click', () => {
      const item = items[Number(el.dataset.index)];
      openHistoryItem(item);
    });
  });
}

function openHistoryItem(item) {
  if (!item.result) {
    showAlert('这条旧历史没有保存对比结果，无法直接回看。请重新对比一次后再从历史中打开。');
    return;
  }

  meInput.value = item.me || item.meId || '';
  friendInput.value = item.friend || item.friendId || '';
  updateInputClearButtons();
  hideAlert();
  renderResults(item.result, item.myName || item.meId, item.friendName || item.friendId);
  setup.style.display = 'none';
  results.style.display = 'block';
  statusEl.textContent = '';
}

// ========== UI 辅助 ==========

function clearInput(input) {
  input.value = '';
  input.focus();
  hideAlert();
  updateInputClearButtons();
  clearCachePlan();
}

function updateInputClearButtons() {
  clearMeBtn.hidden = meInput.value.trim().length === 0;
  clearFriendBtn.hidden = friendInput.value.trim().length === 0;
}

function showAlert(msg) {
  alertText.textContent = msg;
  alertBox.style.display = 'flex';
}

function hideAlert() {
  alertBox.style.display = 'none';
}

function setLoading(loading) {
  isComparing = loading;
  compareBtn.disabled = loading;
  compareBtn.classList.toggle('is-loading', loading);
  spinner.style.display = loading ? 'inline-block' : 'none';
  btnText.textContent = loading ? '查询中…' : '开始对比';
}

function setLoadingMessage(message) {
  btnText.textContent = message;
}

function escapeHtml(text) {
  if (text == null) return '';
  const div = document.createElement('div');
  div.textContent = String(text);
  return div.innerHTML;
}

function buildDownloadFileName(myName, friendName) {
  const safeName = `${myName}-和-${friendName}-豆瓣一起看`
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return `${safeName || '豆瓣一起看结果'}.html`;
}

function buildRawDataFileName() {
  const stamp = new Date().toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .replace('Z', '');
  return `豆瓣一起看-原始数据-${stamp}.json`;
}

function buildDownloadHtml(result, myName, friendName) {
  const data = [
    { key: 'want', label: '共同想看', items: result.want },
    { key: 'watching', label: '共同在看', items: result.watching },
    { key: 'liked', label: '都喜欢', items: result.liked }
  ];

  const tabsHtml = data.map((tab, index) => `
    <button class="tab ${index === 0 ? 'active' : ''}" data-list="${tab.key}">
      ${escapeHtml(tab.label)} <span>${tab.items.length}</span>
    </button>
  `).join('');

  const listsHtml = data.map((tab, index) => `
    <section class="list ${index === 0 ? 'active' : ''}" id="list-${tab.key}">
      ${renderDownloadMovieList(tab.items, tab.key)}
    </section>
  `).join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>豆瓣一起看 - ${escapeHtml(myName)} 和 ${escapeHtml(friendName)}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; background: #f7faf8; color: #26302a; }
  main { max-width: 760px; margin: 0 auto; padding: 28px 20px 40px; }
  header { border-bottom: 1px solid #dde7df; background: #fff; }
  .header-inner { max-width: 760px; margin: 0 auto; padding: 18px 20px; display: flex; align-items: center; gap: 10px; }
  .logo { width: 28px; height: 28px; border-radius: 6px; object-fit: cover; }
  h1 { margin: 0; font-size: 18px; }
  .result-header { display: flex; align-items: center; justify-content: center; gap: 12px; margin: 8px 0 18px; }
  .user-block { display: flex; align-items: center; justify-content: center; gap: 6px; min-width: 0; }
  .identity { font-size: 12px; font-weight: 700; color: #168044; border: 1px solid #91d4aa; border-radius: 999px; padding: 1px 7px; line-height: 1.5; }
  .name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .vs-text { color: #738076; font-size: 12px; font-weight: 700; }
  .tabs { display: flex; gap: 8px; padding: 12px 0; border-top: 1px solid #dde7df; border-bottom: 1px solid #dde7df; margin-bottom: 8px; }
  .tab { border: 1px solid #d5e2d9; background: transparent; color: #647268; border-radius: 999px; padding: 7px 12px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .tab.active { background: #22a05a; border-color: #22a05a; color: #fff; }
  .list { display: none; }
  .list.active { display: block; }
  .movie { display: flex; gap: 12px; padding: 13px 0; border-bottom: 1px solid #dde7df; }
  .poster { width: 48px; height: 68px; border-radius: 6px; background: #eef5f0; border: 1px solid #d5e2d9; display: grid; place-items: center; color: #647268; font-weight: 700; flex-shrink: 0; }
  .info { min-width: 0; }
  .title { font-size: 15px; font-weight: 700; margin-bottom: 3px; }
  .meta { color: #647268; font-size: 12px; line-height: 1.5; }
  .rating-row { display: flex; align-items: center; gap: 6px; margin-top: 6px; color: #647268; font-size: 12px; }
  .rating-person { color: #26302a; font-weight: 700; }
  .stars { color: #22a05a; letter-spacing: 1px; }
  .empty { text-align: center; color: #647268; padding: 42px 12px; font-size: 13px; }
</style>
</head>
<body>
<header><div class="header-inner"><img class="logo" src="data:image/png;base64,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" alt="logo"><h1>豆瓣一起看</h1></div></header>
<main>
  <div class="result-header">${renderUserVsUser(myName, friendName)}</div>
  <div class="tabs">${tabsHtml}</div>
  ${listsHtml}
</main>
<script>
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(item => item.classList.toggle('active', item === tab));
      document.querySelectorAll('.list').forEach(list => list.classList.toggle('active', list.id === 'list-' + tab.dataset.list));
    });
  });
</script>
</body>
</html>`;
}

function renderDownloadMovieList(items, type) {
  if (!items.length) {
    const text = type === 'want' ? '共同想看' : type === 'watching' ? '共同在看' : '都喜欢';
    return `<div class="empty">暂无${escapeHtml(text)}的电影</div>`;
  }

  return items.map(item => {
    const movie = item.movie;
    const title = escapeHtml(movie.title);
    const year = movie.year ? escapeHtml(movie.year) : '';
    const genres = movie.genres ? movie.genres.map(g => escapeHtml(g)).join(' / ') : '';
    const metaParts = [year, genres].filter(Boolean).join(' · ');
    const ratingHtml = type === 'liked'
      ? `<div class="rating-row"><span class="rating-person">我</span><span class="stars">${renderStars(item.myRating)}</span><span class="rating-person">友</span><span class="stars">${renderStars(item.friendRating)}</span></div>`
      : '';

    return `
      <article class="movie">
        ${renderPoster(title)}
        <div class="info">
          <div class="title">${title}</div>
          <div class="meta">${metaParts}</div>
          ${ratingHtml}
        </div>
      </article>
    `;
  }).join('');
}

// 启动
init();
