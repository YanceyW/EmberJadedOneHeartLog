/** 相册归属的归一化：新数据用 albumIds，旧数据只有 albumId。 */
function normalize(value, legacy) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  list.concat(legacy ? [legacy] : []).forEach((id) => {
    const text = String(id || "").trim();
    if (text && out.indexOf(text) < 0) {
      out.push(text);
    }
  });
  return out.slice(0, 10);
}

module.exports = { normalize };
