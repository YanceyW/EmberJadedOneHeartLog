/**
 * 相册排序。和 filter / home-cards 一样只存本机，按微信账号分开。
 *
 * 四种模式：
 *   recent  最近更新（默认）
 *   count   照片最多
 *   name    名称
 *   manual  我自己拖出来的顺序（只作用于「我的相册」）
 */
const MODES = [
  { key: "recent", name: "最近更新" },
  { key: "count", name: "照片最多" },
  { key: "name", name: "名称" },
  { key: "manual", name: "我的顺序" },
];

const DEFAULT_STATE = { mode: "recent", order: [] };

function storageKey(openid) {
  return `album-sort:${openid || "local"}`;
}

function normalize(value) {
  const raw = value && typeof value === "object" ? value : {};
  const mode = MODES.some((item) => item.key === raw.mode) ? raw.mode : "recent";
  const order = Array.isArray(raw.order) ? raw.order.map(String).filter(Boolean) : [];
  return { mode, order };
}

function load(openid) {
  try {
    return normalize(wx.getStorageSync(storageKey(openid)));
  } catch (error) {
    console.error("读取相册排序失败", error);
    return normalize(null);
  }
}

function save(openid, value) {
  const next = normalize(value);
  try {
    wx.setStorageSync(storageKey(openid), next);
  } catch (error) {
    console.error("保存相册排序失败", error);
  }
  return next;
}

/** 手动排序时把 from 挪到 to，其余模式忽略。 */
function move(openid, state, list, from, to) {
  const next = normalize(state);
  const ids = list.map((item) => String(item.id));
  const ordered = ids
    .slice()
    .sort((left, right) => {
      const leftAt = next.order.indexOf(left);
      const rightAt = next.order.indexOf(right);
      if (leftAt < 0 && rightAt < 0) return ids.indexOf(left) - ids.indexOf(right);
      if (leftAt < 0) return 1;
      if (rightAt < 0) return -1;
      return leftAt - rightAt;
    });
  if (from < 0 || from >= ordered.length || to < 0 || to >= ordered.length || from === to) {
    return next;
  }
  const [moved] = ordered.splice(from, 1);
  ordered.splice(to, 0, moved);
  // 顺手把新出现的相册也写进 order，下次进来位置不会跳。
  ids.forEach((id) => {
    if (ordered.indexOf(id) < 0) {
      ordered.push(id);
    }
  });
  return save(openid, { mode: next.mode, order: ordered });
}

/**
 * 排序。manual 用 order 排，不在 order 里的按最近更新补到后面。
 * @param {Array} list 相册列表，要有 id / title / count / updatedAt
 * @param {object} state { mode, order }
 */
function sortAlbums(list, state) {
  const items = (list || []).slice();
  const next = normalize(state);
  const byRecent = (left, right) => (right.updatedAt || 0) - (left.updatedAt || 0);
  if (next.mode === "count") {
    return items.sort((left, right) => (right.count || 0) - (left.count || 0) || byRecent(left, right));
  }
  if (next.mode === "name") {
    return items.sort((left, right) => String(left.title || "").localeCompare(String(right.title || ""), "zh-Hans-CN"));
  }
  if (next.mode === "manual") {
    return items.sort((left, right) => {
      const leftAt = next.order.indexOf(String(left.id));
      const rightAt = next.order.indexOf(String(right.id));
      if (leftAt < 0 && rightAt < 0) return byRecent(left, right);
      if (leftAt < 0) return 1;
      if (rightAt < 0) return -1;
      return leftAt - rightAt;
    });
  }
  return items.sort(byRecent);
}

function modeName(mode) {
  const found = MODES.find((item) => item.key === mode);
  return found ? found.name : MODES[0].name;
}

module.exports = { MODES, DEFAULT_STATE, normalize, load, save, move, sortAlbums, modeName };
