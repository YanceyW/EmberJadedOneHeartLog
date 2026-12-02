/**
 * 本地缓存淘汰策略（纯函数，方便 node 自测）。
 * entries: [{ key, size, lastUsed, locked }]
 */

function planTrim(entries, limit, targetRatio, maxEntries) {
  const ratio = typeof targetRatio === "number" ? targetRatio : 0.7;
  const cap = typeof maxEntries === "number" ? maxEntries : 2000;
  const list = (entries || []).slice().sort((left, right) => (left.lastUsed || 0) - (right.lastUsed || 0));
  const total = list.reduce((sum, item) => sum + (item.size || 0), 0);
  const targetBytes = Math.max(0, Math.floor((limit || 0) * ratio));
  const remove = [];
  let bytes = total;
  let count = list.length;
  list.forEach((item) => {
    if (bytes <= targetBytes && count <= cap) {
      return;
    }
    if (item.locked) {
      return;
    }
    remove.push(item.key);
    bytes -= item.size || 0;
    count -= 1;
  });
  return { remove, bytes, count, total };
}

module.exports = { planTrim };
