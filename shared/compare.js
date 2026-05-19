function intersect(arrA, arrB) {
  const setB = new Set(arrB);
  return arrA.filter(item => setB.has(item));
}

function parseDate(dateStr) {
  if (!dateStr) return new Date(0);
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? new Date(0) : d;
}

function minDate(dateA, dateB) {
  const d1 = parseDate(dateA);
  const d2 = parseDate(dateB);
  return d1 < d2 ? d1 : d2;
}

function compareDateDesc(a, b) {
  const d1 = parseDate(a);
  const d2 = parseDate(b);
  return d2.getTime() - d1.getTime();
}

/**
 * 计算双方电影列表的交集
 * @param {Object} myLists - { wish: Movie[], do: Movie[], collect: Movie[] }
 * @param {Object} friendLists - { wish: Movie[], do: Movie[], collect: Movie[] }
 * @returns {Object} { want: [], watching: [], liked: [] }
 */
export function computeIntersection(myLists, friendLists) {
  const result = { want: [], watching: [], liked: [] };

  // 1. 共同想看
  const myWishIds = myLists.wish.map(m => m.id);
  const friendWishIds = friendLists.wish.map(m => m.id);
  const wantIds = intersect(myWishIds, friendWishIds);

  result.want = wantIds.map(id => {
    const myMovie = myLists.wish.find(m => m.id === id);
    const friendMovie = friendLists.wish.find(m => m.id === id);
    const earliestAdded = minDate(myMovie.addedAt, friendMovie.addedAt);
    return { movie: myMovie, earliestAdded };
  }).sort((a, b) => compareDateDesc(a.earliestAdded, b.earliestAdded));

  // 2. 共同在看
  const myDoIds = myLists.do.map(m => m.id);
  const friendDoIds = friendLists.do.map(m => m.id);
  const watchingIds = intersect(myDoIds, friendDoIds);

  result.watching = watchingIds.map(id => {
    const myMovie = myLists.do.find(m => m.id === id);
    const friendMovie = friendLists.do.find(m => m.id === id);
    const earliestAdded = minDate(myMovie.addedAt, friendMovie.addedAt);
    return { movie: myMovie, earliestAdded };
  }).sort((a, b) => compareDateDesc(a.earliestAdded, b.earliestAdded));

  // 3. 都喜欢
  const myCollectIds = myLists.collect.map(m => m.id);
  const friendCollectIds = friendLists.collect.map(m => m.id);
  const likedIds = intersect(myCollectIds, friendCollectIds);

  result.liked = likedIds.map(id => {
    const myMovie = myLists.collect.find(m => m.id === id);
    const friendMovie = friendLists.collect.find(m => m.id === id);
    return {
      movie: myMovie,
      myRating: myMovie.rating ?? 0,
      friendRating: friendMovie.rating ?? 0
    };
  }).filter(item => item.myRating >= 4 && item.friendRating >= 4)
  .sort((a, b) => {
    if (b.friendRating !== a.friendRating) {
      return b.friendRating - a.friendRating;
    }
    return b.myRating - a.myRating;
  });

  return result;
}
