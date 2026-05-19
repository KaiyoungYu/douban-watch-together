import { parseMoviesFromHtml, parseTotalPagesFromHtml, parseUserNameFromHtml } from './parser.js';

const FETCH_TIMEOUT = 10000;
const MIN_REQUEST_DELAY = 1000;
const MAX_REQUEST_DELAY = 6000;
const MAX_RETRIES = 3;

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function randomDelayMs() {
  return Math.floor(MIN_REQUEST_DELAY + Math.random() * (MAX_REQUEST_DELAY - MIN_REQUEST_DELAY));
}

export async function waitBeforeNextRequest(onWait = () => {}) {
  const waitMs = randomDelayMs();
  onWait({ waitMs });
  await delay(waitMs);
}

function pageToStart(page) {
  return Math.max(0, (page - 1) * 15);
}

function createAntiCrawlError(userId, listType) {
  const err = new Error(`可能被豆瓣拦截了。请先手动打开该用户的豆瓣电影页面，确认能正常访问后再回来重试： https://movie.douban.com/people/${userId}/${listType}`);
  err.code = 'POSSIBLE_ANTI_CRAWL';
  return err;
}

function detectAntiCrawlPage(html, doc) {
  if (hasMovieListStructure(doc)) return false;

  const text = doc.body?.textContent || html;
  const title = doc.title || '';
  return /异常访问|检测到有异常|安全验证|验证码|forbidden|access denied/i.test(`${title} ${text}`);
}

function hasMovieListStructure(doc) {
  return Boolean(
    doc.querySelector('.grid-view .item') ||
    doc.querySelector('.interest-list .item') ||
    doc.querySelector('.article .item') ||
    doc.querySelector('.paginator')
  );
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

  try {
    console.log('[豆瓣一起看] fetch start:', url);
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    console.log('[豆瓣一起看] fetch done :', url, 'status=', response.status, 'finalUrl=', response.url);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      const timeoutError = new Error('请求超时');
      timeoutError.name = 'NetworkTimeout';
      throw timeoutError;
    }
    throw error;
  }
}

/**
 * 抓取指定用户的某个电影列表
 * @param {string} userId - 豆瓣用户 ID
 * @param {string} listType - wish / do / collect
 * @param {Function} onProgress - 进度回调
 * @returns {Promise<Array>}
 */
export async function fetchUserList(userId, listType, onProgress = () => {}) {
  const movies = [];
  let start = 0;
  let hasMore = true;
  let retryCount = 0;

  while (hasMore) {
    const url = `https://movie.douban.com/people/${userId}/${listType}?start=${start}&sort=time`;
    let shouldAdvancePage = false;

    try {
      const response = await fetchWithTimeout(url, {
        headers: { 'Accept': 'text/html' }
      });

      if (response.status === 404) {
        const err = new Error('用户不存在，请检查账号是否正确');
        err.code = 'USER_NOT_FOUND';
        throw err;
      }

      if (response.status === 403) {
        throw createAntiCrawlError(userId, listType);
      }

      if (response.status === 429) {
        throw createAntiCrawlError(userId, listType);
      }

      if (response.status >= 500) {
        if (retryCount < MAX_RETRIES - 1) {
          retryCount++;
          await waitBeforeNextRequest((wait) => onProgress({
            fetchedCount: movies.length,
            waitMs: wait.waitMs,
            retryCount
          }));
          continue;
        }
        const err = new Error('豆瓣服务暂时不可用，请稍后重试');
        err.code = 'SERVER_ERROR';
        throw err;
      }

      if (!response.ok) {
        const err = new Error(`请求失败 (${response.status})`);
        err.code = `HTTP_${response.status}`;
        throw err;
      }

      const html = await response.text();
      console.log('[豆瓣一起看] html length=', html.length, 'snippet=', html.slice(0, 200).replace(/\s+/g, ' '));
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (detectAntiCrawlPage(html, doc)) {
        throw createAntiCrawlError(userId, listType);
      }
      const pageMovies = parseMoviesFromHtml(doc);
      console.log('[豆瓣一起看] parsed movies count=', pageMovies.length);

      if (pageMovies.length === 0) {
        hasMore = false;
      } else if (pageMovies.length < 15) {
        hasMore = false;
      } else {
        // 满页时默认继续翻页；若已到末页，下次会得到 0 条并退出
        hasMore = true;
      }

      movies.push(...pageMovies);
      start += 15;
      retryCount = 0;
      shouldAdvancePage = true;

      onProgress({ fetchedCount: movies.length });

      if (hasMore) {
        await waitBeforeNextRequest((wait) => onProgress({
          fetchedCount: movies.length,
          waitMs: wait.waitMs
        }));
      }

    } catch (error) {
      if (error.name === 'NetworkTimeout') {
        if (retryCount < MAX_RETRIES - 1) {
          retryCount++;
          await waitBeforeNextRequest((wait) => onProgress({
            fetchedCount: movies.length,
            waitMs: wait.waitMs,
            retryCount
          }));
          continue;
        }
        const err = new Error('请求超时，请检查网络后重试');
        err.code = 'TIMEOUT';
        throw err;
      }
      if (!shouldAdvancePage && retryCount < MAX_RETRIES - 1 && error.code !== 'USER_NOT_FOUND') {
        retryCount++;
        await waitBeforeNextRequest((wait) => onProgress({
          fetchedCount: movies.length,
          waitMs: wait.waitMs,
          retryCount
        }));
        continue;
      }
      throw error;
    }
  }

  return movies;
}

export async function fetchUserListPage(userId, listType, page, onProgress = () => {}) {
  const start = pageToStart(page);
  const url = `https://movie.douban.com/people/${userId}/${listType}?start=${start}&sort=time`;
  let retryCount = 0;

  while (true) {
    try {
      const response = await fetchWithTimeout(url, {
        headers: { 'Accept': 'text/html' }
      });

      if (response.status === 404) {
        const err = new Error('用户不存在，请检查账号是否正确');
        err.code = 'USER_NOT_FOUND';
        throw err;
      }

      if (response.status === 403 || response.status === 429) {
        throw createAntiCrawlError(userId, listType);
      }

      if (response.status >= 500) {
        const err = new Error('豆瓣服务暂时不可用，请稍后重试');
        err.code = 'SERVER_ERROR';
        throw err;
      }

      if (!response.ok) {
        const err = new Error(`请求失败 (${response.status})`);
        err.code = `HTTP_${response.status}`;
        throw err;
      }

      const html = await response.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (detectAntiCrawlPage(html, doc)) {
        throw createAntiCrawlError(userId, listType);
      }

      const movies = parseMoviesFromHtml(doc);
      const parsedTotalPages = parseTotalPagesFromHtml(doc);
      const totalPages = parsedTotalPages ?? (movies.length > 0 ? page : 0);

      return { movies, page, totalPages, hasParsedTotalPages: parsedTotalPages != null };
    } catch (error) {
      if (error.code === 'USER_NOT_FOUND' || retryCount >= MAX_RETRIES - 1) {
        throw error;
      }

      retryCount++;
      await waitBeforeNextRequest((wait) => onProgress({
        waitMs: wait.waitMs,
        retryCount,
        page
      }));
    }
  }
}

/**
 * 抓取用户名
 * @param {string} userId
 * @returns {Promise<{name:string|null}>}
 */
export async function fetchUserName(userId) {
  try {
    const url = `https://www.douban.com/people/${userId}/`;
    const response = await fetchWithTimeout(url, {
      headers: { 'Accept': 'text/html' }
    });

    if (!response.ok) return { name: null };

    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return {
      name: parseUserNameFromHtml(doc)
    };
  } catch {
    return { name: null };
  }
}
