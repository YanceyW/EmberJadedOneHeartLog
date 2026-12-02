/** 缩略图 / 预览图：先读本地缓存，没有再下载。原图和视频不走这里。 */
const cache = require("./media-cache");

function download(url) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url,
      success: (res) => {
        if (res.statusCode === 200 && res.tempFilePath) {
          resolve(res.tempFilePath);
        } else {
          reject(new Error("下载失败"));
        }
      },
      fail: () => reject(new Error("下载失败")),
    });
  });
}

function keyOf(digest, tier) {
  return `${digest || "unknown"}_${tier || "thumb"}`;
}

async function resolve(digest, tier, remoteUrl, options) {
  const key = keyOf(digest, tier);
  const local = cache.get(key);
  if (local) {
    return local;
  }
  if (!remoteUrl) {
    return "";
  }
  try {
    const temp = await download(remoteUrl);
    const saved = cache.put(key, temp, 0);
    return saved || remoteUrl;
  } catch (error) {
    return remoteUrl;
  }
}

function lock(digest, tier) {
  cache.lock(keyOf(digest, tier));
}

function unlock(digest, tier) {
  cache.unlock(keyOf(digest, tier));
}

module.exports = { resolve, lock, unlock, keyOf };
