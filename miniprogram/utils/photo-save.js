/**
 * 保存照片 / 视频到手机相册。
 *
 * 两条约定：
 * 1. 一律要最高画质 —— 图片要 original，云端没有原图时自己退到 main（2048），
 *    不会退到 1440 的预览图。
 * 2. 不弹二次确认，调用方直接调 saveMany，靠 onProgress 显示进度。
 */
const app = getApp();
const privacy = require("./privacy");

/** 字节数转成人看的大小，保留一位小数。 */
function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size <= 0) {
    return "";
  }
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  }
  if (size < 1024 * 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** 时长（秒）转成 0:12 / 12:34 这种。 */
function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** 时间戳转成 2026-06-18 14:23。 */
function formatTime(stamp) {
  const at = Number(stamp) || 0;
  if (!at) {
    return "";
  }
  const date = new Date(at);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 下载一个远程地址到临时文件。 */
function download(url) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url,
      success: (res) => {
        if (res.statusCode === 200 && res.tempFilePath) {
          resolve(res.tempFilePath);
        } else {
          reject(new Error("下载失败，请检查网络"));
        }
      },
      fail: (error) => {
        const detail = String((error && (error.errMsg || error.message)) || "");
        reject(new Error(/timeout/i.test(detail) ? "下载超时，请再试一次" : "下载失败，请检查网络"));
      },
    });
  });
}

/**
 * 取这一张最高画质的临时地址。
 * 图片要 original（云端兜底到 2048 压缩版）；
 * 视频要播放版，因为视频没有「压缩版」这一档，退到 original 拿不到就用原视频。
 */
async function bestUrl(item) {
  // 视频要原视频，没有才退播放版（播放版是压缩后的）；图片要原图，云端会退到 2048 压缩版。
  const tiers = item.kind === "video" ? ["original", "playback"] : ["original"];
  for (const tier of tiers) {
    const detail = await app.call("photoDetail", { id: item.id, tier });
    if (detail.ok && detail.url) {
      return detail.url;
    }
  }
  throw new Error("文件还没准备好，稍后再试");
}

/** 存一张到手机相册。 */
async function saveOne(item) {
  if (!item || !item.id) {
    throw new Error("这张照片不见了");
  }
  const url = await bestUrl(item);
  const path = await download(url);
  const save = item.kind === "video" ? wx.saveVideoToPhotosAlbum : wx.saveImageToPhotosAlbum;
  if (!save) {
    throw new Error("当前微信版本不支持保存到相册");
  }
  return new Promise((resolve, reject) => {
    save({
      filePath: path,
      success: resolve,
      fail: (error) => {
        const detail = String((error && (error.errMsg || error.message)) || "");
        if (/cancel/i.test(detail)) {
          reject(new Error("已取消"));
          return;
        }
        if (/auth|permission|deny/i.test(detail)) {
          reject(new Error("没有保存相册的权限"));
          return;
        }
        reject(new Error("保存失败，请稍后再试"));
      },
    });
  });
}

/**
 * 逐张保存。不弹确认、不占用 showLoading。
 * @param {Array} items 要保存的条目
 * @param {function} onProgress (done, total, item)
 * @returns {Promise<{done:number, total:number, failed:Array}>} failed 里是 { item, reason }
 */
async function saveMany(items, onProgress) {
  const list = (items || []).filter(Boolean);
  const failed = [];
  let done = 0;
  const allowed = await privacy.ensurePrivacy();
  if (!allowed) {
    return { done: 0, total: list.length, failed: list.map((item) => ({ item, reason: "需要先同意隐私协议" })) };
  }
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    try {
      await saveOne(item);
      done += 1;
    } catch (error) {
      failed.push({ item, reason: String((error && error.message) || "保存失败") });
    }
    if (onProgress) {
      onProgress(index + 1, list.length, item, done);
    }
  }
  return { done, total: list.length, failed };
}

module.exports = { formatBytes, formatDuration, formatTime, saveOne, saveMany };
