/**
 * overlay.js 的自测：弹层 key 的增删、订阅立即回调、同一个 key 重复 open 不叠加。
 *   node tests/overlay-selfcheck.js
 * 这个文件不进小程序包（不在 miniprogram/ 里）。
 */
const { setOverlay, isOverlayOpen, watchOverlay } = require("../miniprogram/utils/overlay.js");

function assert(ok, message) {
  if (!ok) {
    throw new Error(message);
  }
}

const calls = [];
const unwatch = watchOverlay((open) => calls.push(open));
assert(calls.length === 1 && calls[0] === false, "watch 订阅时应立刻回调 false");

setOverlay("a", true);
assert(isOverlayOpen() && calls[calls.length - 1] === true, "打开 a 后应为 true");

setOverlay("a", true);
setOverlay("a", false);
assert(!isOverlayOpen(), "同一个 key 重复 open 不应叠加");

setOverlay("a", true);
setOverlay("b", true);
setOverlay("a", false);
assert(isOverlayOpen(), "还有别的 key 打开时应保持 true");

setOverlay("b", false);
assert(!isOverlayOpen(), "全部关闭后应为 false");

setOverlay("", true);
assert(!isOverlayOpen(), "空 key 应被忽略");

unwatch();
setOverlay("a", true);
assert(calls[calls.length - 1] === false, "取消订阅后不应再收到回调");
setOverlay("a", false);

console.log("overlay self-check ok");
