/**
 * 页面参数取值。
 *
 * 微信不会自动解码 query：`navigateTo('...?city=' + encodeURIComponent('唐山'))`
 * 在 onLoad 里拿到的 options.city 就是 `%E5%94%90%E5%B1%B1`。
 * 之前 album/detail 忘了解，标题显示成一串 %E5，按城市查照片也会查出 0 张。
 * 统一在 utils 里解，页码、日期这类纯数字参数解了也不变。
 */

/** 取字符串参数并解码；解不开（比如参数里本来就有 %）就原样返回。 */
function text(options, key, fallback) {
  const raw = options && options[key];
  if (raw === undefined || raw === null || raw === "") {
    return fallback === undefined ? "" : fallback;
  }
  const value = String(raw);
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
}

/** 取布尔参数：?a=1 / ?a=true 都算真。 */
function flag(options, key) {
  const value = String((options && options[key]) || "").toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

/** 取逗号分隔的列表参数（先解码再切）。 */
function list(options, key, max) {
  const raw = text(options, key);
  if (!raw) {
    return [];
  }
  const items = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return typeof max === "number" ? items.slice(0, max) : items;
}

module.exports = { text, flag, list };
