const USER_CACHE_KEY = 'douban_together_user_cache';

const EMPTY_CACHE = {
  users: {},
  lists: {},
  listsMeta: {}
};

function nowString() {
  const date = new Date();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${d} ${h}:${min}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeCache(raw) {
  return {
    users: raw?.users || {},
    lists: raw?.lists || {},
    listsMeta: raw?.listsMeta || {}
  };
}

function compareByAddedAtDesc(a, b) {
  if (!a.addedAt && !b.addedAt) return 0;
  if (!a.addedAt) return 1;
  if (!b.addedAt) return -1;
  return b.addedAt.localeCompare(a.addedAt);
}

function mergeMovies(oldList = [], newMovies = []) {
  const map = new Map();
  oldList.forEach(movie => {
    map.set(movie.id, movie);
  });
  newMovies.forEach(movie => {
    map.set(movie.id, movie);
  });
  return [...map.values()].sort(compareByAddedAtDesc);
}

function getDateBounds(movies = []) {
  const dates = movies
    .map(movie => movie.addedAt)
    .filter(Boolean)
    .sort();

  return {
    oldestMarkedAt: dates[0] || null,
    newestMarkedAt: dates[dates.length - 1] || null
  };
}

function synthesizeMeta(list) {
  if (!Array.isArray(list)) return null;
  const { newestMarkedAt, oldestMarkedAt } = getDateBounds(list);
  return {
    fetchedAt: null,
    newestMarkedAt,
    oldestMarkedAt,
    lastFetchedPage: null,
    lastFailedPage: null,
    totalPages: Math.ceil(list.length / 15),
    lastCompleteTotalPages: Math.ceil(list.length / 15),
    isComplete: true
  };
}

export async function loadUserCache() {
  const raw = await chrome.storage.local.get(USER_CACHE_KEY);
  return normalizeCache(raw[USER_CACHE_KEY] || EMPTY_CACHE);
}

export async function loadCachedUser(userId) {
  const cache = await loadUserCache();
  const user = cache.users[userId] || null;
  const lists = cache.lists[userId] || {};
  const rawMeta = cache.listsMeta[userId] || {};
  const meta = {};

  ['wish', 'do', 'collect'].forEach(listType => {
    meta[listType] = rawMeta[listType] || synthesizeMeta(lists[listType]);
  });

  return {
    user,
    lists,
    meta,
    isComplete: Boolean(
      user &&
      Array.isArray(lists.wish) &&
      Array.isArray(lists.do) &&
      Array.isArray(lists.collect) &&
      meta.wish?.isComplete &&
      meta.do?.isComplete &&
      meta.collect?.isComplete
    )
  };
}

export async function saveUserListPage({
  userId,
  userName,
  listType,
  page,
  movies,
  totalPages,
  isComplete,
  lastCompleteTotalPages,
  lastFailedPage = null,
  replace = false
}) {
  const cache = await loadUserCache();
  const fetchedAt = nowString();
  const previousUser = cache.users[userId] || {};
  const previousLists = cache.lists[userId] || {};
  const previousMeta = cache.listsMeta[userId]?.[listType] || {};
  const mergedList = replace ? clone(movies) : mergeMovies(previousLists[listType], movies);
  const { newestMarkedAt, oldestMarkedAt } = getDateBounds(mergedList);

  cache.users[userId] = {
    userId,
    userName: userName || previousUser.userName || userId,
    fetchedAt
  };

  cache.lists[userId] = {
    ...previousLists,
    [listType]: clone(mergedList)
  };

  cache.listsMeta[userId] = {
    ...(cache.listsMeta[userId] || {}),
    [listType]: {
      fetchedAt,
      newestMarkedAt,
      oldestMarkedAt,
      lastFetchedPage: page,
      lastFailedPage,
      totalPages,
      lastCompleteTotalPages: lastCompleteTotalPages ?? previousMeta.lastCompleteTotalPages ?? null,
      isComplete: typeof isComplete === 'boolean' ? isComplete : Boolean(previousMeta.isComplete)
    }
  };

  await chrome.storage.local.set({ [USER_CACHE_KEY]: cache });
  return {
    list: mergedList,
    meta: cache.listsMeta[userId][listType]
  };
}

export async function saveEmptyCompleteList(userId, userName, listType) {
  return saveUserListPage({
    userId,
    userName,
    listType,
    page: 0,
    movies: [],
    totalPages: 0,
    isComplete: true,
    lastCompleteTotalPages: 0,
    lastFailedPage: null,
    replace: true
  });
}

export async function recordListFailure(userId, listType, page, totalPages, keepComplete = false) {
  const cache = await loadUserCache();
  const previousUser = cache.users[userId] || { userId, userName: userId, fetchedAt: null };
  const previousMeta = cache.listsMeta[userId]?.[listType] || {};

  cache.users[userId] = previousUser;
  cache.listsMeta[userId] = {
    ...(cache.listsMeta[userId] || {}),
    [listType]: {
      ...previousMeta,
      lastFailedPage: page,
      totalPages,
      isComplete: keepComplete ? Boolean(previousMeta.isComplete) : false
    }
  };

  await chrome.storage.local.set({ [USER_CACHE_KEY]: cache });
}
