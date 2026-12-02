/**
 * 底部弹层的打开状态。tab bar 订阅它，任何弹层打开时先让位。
 * 用 key 记录而不是计数：同一个面板重复 open 不会把状态弄乱，组件卸载时按自己的 key 清掉。
 */
const openKeys = new Set();
const watchers = [];

function notify() {
  const open = openKeys.size > 0;
  watchers.slice().forEach((fn) => {
    try {
      fn(open);
    } catch (error) {
      console.error("更新弹层状态失败", error);
    }
  });
}

function setOverlay(key, open) {
  const name = String(key || "");
  if (!name) {
    return;
  }
  if (open) {
    openKeys.add(name);
  } else {
    openKeys.delete(name);
  }
  notify();
}

function isOverlayOpen() {
  return openKeys.size > 0;
}

/** 返回取消订阅函数；订阅时会立刻回调一次当前状态。 */
function watchOverlay(fn) {
  if (typeof fn !== "function") {
    return () => {};
  }
  watchers.push(fn);
  fn(openKeys.size > 0);
  return () => {
    const index = watchers.indexOf(fn);
    if (index >= 0) {
      watchers.splice(index, 1);
    }
  };
}

module.exports = {
  setOverlay,
  isOverlayOpen,
  watchOverlay,
};
