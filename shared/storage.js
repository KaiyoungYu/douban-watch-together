const HISTORY_KEY = 'douban_together_history';
const MAX_HISTORY = 10;

function formatDateTime(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${d} ${h}:${min}`;
}

function serializeResult(result) {
  if (!result) return null;
  return JSON.parse(JSON.stringify(result));
}

/**
 * 保存对比历史
 * @param {string} me - 我的原始输入
 * @param {string} friend - 朋友的原始输入
 * @param {string} meId - 我的提取 ID
 * @param {string} friendId - 朋友的提取 ID
 * @param {string|null} myName - 我的用户名
 * @param {string|null} friendName - 朋友的用户名
 * @param {Object} result - 本次对比结果快照
 */
export async function saveHistory(me, friend, meId, friendId, myName, friendName, result) {
  const raw = await chrome.storage.local.get(HISTORY_KEY);
  let items = raw[HISTORY_KEY] || [];

  items = items.filter(i => !(
    (i.meId === meId && i.friendId === friendId) ||
    (i.meId === friendId && i.friendId === meId)
  ));

  const now = new Date();
  const timeStr = formatDateTime(now);

  items.push({
    me,
    friend,
    meId,
    friendId,
    time: timeStr,
    myName,
    friendName,
    result: serializeResult(result)
  });

  if (items.length > MAX_HISTORY) {
    items = items.slice(items.length - MAX_HISTORY);
  }

  await chrome.storage.local.set({ [HISTORY_KEY]: items });
}

/**
 * 读取对比历史（最新的在前）
 * @returns {Promise<Array>}
 */
export async function loadHistory() {
  const raw = await chrome.storage.local.get(HISTORY_KEY);
  const items = raw[HISTORY_KEY] || [];
  return [...items].reverse();
}

/**
 * 清除所有对比历史
 */
export async function clearHistory() {
  await chrome.storage.local.remove(HISTORY_KEY);
}
