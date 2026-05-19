/**
 * 从豆瓣列表页 HTML 中解析电影数据
 * @param {Document} doc - DOMParser 解析后的 Document 对象
 * @returns {Array<Movie>} 电影列表
 */
export function parseMoviesFromHtml(doc) {
  const movies = [];

  const selectors = [
    '.grid-view .item',
    '.interest-list .item',
    '.article .item'
  ];

  let items = [];
  for (const selector of selectors) {
    items = doc.querySelectorAll(selector);
    console.log('[parser] trying selector', selector, '=> found', items.length);
    if (items.length > 0) break;
  }

  items.forEach((item, idx) => {
    const titleEl = item.querySelector('.title a');
    if (!titleEl) {
      console.log('[parser] item', idx, 'no .title a found');
      return;
    }

    const title = titleEl.textContent.trim();
    const href = titleEl.getAttribute('href') || '';
    const match = href.match(/\/subject\/(\d+)\//);
    const id = match ? match[1] : '';

    if (!id) {
      console.log('[parser] item', idx, 'title="' + title + '" no id extracted from href=', href);
      return;
    }
    console.log('[parser] item', idx, 'title="' + title + '" id=', id);

    const introEl = item.querySelector('.intro');
    let year = null;
    let genres = [];
    if (introEl) {
      const introText = introEl.textContent.trim();
      const parts = introText.split(/[·\/]/).map(p => p.trim()).filter(Boolean);
      if (parts.length > 0) {
        const yearMatch = parts[0].match(/^(\d{4})$/);
        if (yearMatch) {
          year = yearMatch[1];
          genres = parts.slice(1);
        } else {
          genres = parts;
        }
      }
    }

    const rating = parseRatingFromItem(item);

    let addedAt = null;
    const dateEl = item.querySelector('.date');
    if (dateEl) {
      const dateText = dateEl.textContent.trim();
      const dateMatch = dateText.match(/(\d{4}-\d{2}-\d{2})/);
      if (dateMatch) {
        addedAt = dateMatch[1];
      }
    }

    movies.push({
      id,
      title,
      year,
      genres,
      rating,
      addedAt
    });
  });

  return movies;
}

function parseRatingFromItem(item) {
  const textToStars = {
    '力荐': 5,
    '推荐': 4,
    '还行': 3,
    '较差': 2,
    '很差': 1
  };

  const ratingEl = item.querySelector('.rating');
  if (ratingEl) {
    const ratingText = ratingEl.textContent.trim();
    const numMatch = ratingText.match(/\b([1-5])\b/);
    if (numMatch) return parseInt(numMatch[1], 10);

    for (const [text, stars] of Object.entries(textToStars)) {
      if (ratingText.includes(text)) return stars;
    }
  }

  const starEls = item.querySelectorAll('[class*="allstar"], [class*="rating"], [class*="stars"], [class*="star"]');
  for (const starEl of starEls) {
    const title = (starEl.getAttribute('title') || '').trim();
    if (textToStars[title]) return textToStars[title];

    const className = starEl.className || '';
    const allStarMatch = className.match(/allstar(\d{2})/);
    if (allStarMatch) return Math.round(parseInt(allStarMatch[1], 10) / 10);

    const ratingMatch = className.match(/rating(\d)(?:-t)?/);
    if (ratingMatch) return parseInt(ratingMatch[1], 10);

    const starMatch = className.match(/(?:stars|star)(\d)/);
    if (starMatch) return parseInt(starMatch[1], 10);
  }

  return null;
}

/**
 * 判断是否存在下一页
 * @param {Document} doc
 * @returns {boolean}
 */
export function hasNextPage(doc) {
  // 方法1: 传统的 .paginator .next 链接
  const nextEl = doc.querySelector('.paginator .next');
  if (nextEl) {
    if (nextEl.classList.contains('disabled')) return false;
    const href = nextEl.getAttribute('href');
    if (href && href !== '#') return true;
  }

  // 方法2: <link rel="next">（豆瓣有时用这个）
  const linkNext = doc.querySelector('link[rel="next"]');
  if (linkNext) {
    const href = linkNext.getAttribute('href');
    if (href) return true;
  }

  // 方法3: 分页器中存在指向更大 start 参数的页码链接
  const paginator = doc.querySelector('.paginator');
  if (paginator) {
    const links = paginator.querySelectorAll('a');
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      if (href.includes('start=')) return true;
    }
  }

  return false;
}

export function parseTotalPagesFromHtml(doc, pageSize = 15) {
  const starts = [];
  const links = doc.querySelectorAll('.paginator a[href*="start="], link[rel="next"][href*="start="]');

  links.forEach(link => {
    const href = link.getAttribute('href') || '';
    const match = href.match(/[?&]start=(\d+)/);
    if (match) {
      starts.push(parseInt(match[1], 10));
    }
  });

  if (starts.length === 0) {
    return null;
  }

  const maxStart = Math.max(...starts);
  return Math.floor(maxStart / pageSize) + 1;
}

/**
 * 从豆瓣用户主页 HTML 中解析用户名
 * @param {Document} doc
 * @returns {string|null}
 */
export function parseUserNameFromHtml(doc) {
  const selectors = [
    '.user-info h1',
    '#db-usr-profile .info h1',
    '#profile .bd h1',
    '.profile h1',
    'h1'
  ];

  for (const selector of selectors) {
    const el = doc.querySelector(selector);
    if (el) {
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.signature, .intro, .user-intro, .user-signature').forEach(node => node.remove());
      const text = normalizeUserName(clone.textContent);
      if (text) return text;
    }
  }

  return null;
}

function normalizeUserName(rawText) {
  if (!rawText) return null;

  const firstLine = rawText
    .split(/\r?\n/)
    .map(part => part.trim())
    .find(Boolean);

  if (!firstLine) return null;

  return firstLine
    .replace(/\s+/g, ' ')
    .replace(/的豆瓣(?:主页)?$/, '')
    .replace(/的(?:豆瓣)?(?:主页|广播)$/, '')
    .trim();
}
