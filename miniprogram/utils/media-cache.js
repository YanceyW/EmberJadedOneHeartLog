/**
 * 本地媒体缓存：只缓存缩略图和预览图。
 * 微信限制：本地缓存文件 + 本地用户文件合计最多 200MB，所以默认 80MB，LRU 淘汰。
 */
const { planTrim } = require("./cache-policy");

const FS = typeof wx !== "undefined" && wx.getFileSystemManager ? wx.getFileSystemManager() : null;
const ROOT = FS ? `${wx.env.USER_DATA_PATH}/media-cache` : "";
const INDEX_FILE = ROOT ? `${ROOT}/index.json` : "";
const DEFAULT_LIMIT = 80 * 1024 * 1024;
const MAX_LIMIT = 180 * 1024 * 1024;

let index = null;
let saveTimer = null;

function ensureDir() {
  if (!FS) return false;
  try {
    FS.accessSync(ROOT);
  } catch (error) {
    try {
      FS.mkdirSync(ROOT, true);
    } catch (inner) {
      return false;
    }
  }
  return true;
}

function readIndex() {
  if (index) return index;
  ensureDir();
  try {
    const parsed = JSON.parse(FS.readFileSync(INDEX_FILE, "utf8"));
    index = {
      limit: Math.min(MAX_LIMIT, Math.max(0, Number(parsed.limit) || DEFAULT_LIMIT)),
      entries: parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {},
    };
  } catch (error) {
    index = { limit: DEFAULT_LIMIT, entries: {} };
  }
  return index;
}

function writeIndexSoon() {
  if (!FS) return;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      FS.writeFileSync(INDEX_FILE, JSON.stringify(index), "utf8");
    } catch (error) {
      // 写不进去不影响这次使用
    }
  }, 200);
}

function safeUnlink(path) {
  try {
    FS.unlinkSync(path);
  } catch (error) {
    // 文件可能已经被系统清掉
  }
}

function fileSize(path) {
  try {
    const stat = FS.statSync(path);
    return stat.size || 0;
  } catch (error) {
    return 0;
  }
}

function trim() {
  const data = readIndex();
  const entries = Object.keys(data.entries).map((key) => Object.assign({ key }, data.entries[key]));
  const plan = planTrim(entries, data.limit, 0.7, 2000);
  plan.remove.forEach((key) => {
    const entry = data.entries[key];
    if (entry && entry.path) safeUnlink(entry.path);
    delete data.entries[key];
  });
  if (plan.remove.length) writeIndexSoon();
  return plan;
}

function get(key) {
  if (!FS || !key) return "";
  const data = readIndex();
  const entry = data.entries[key];
  if (!entry || !entry.path) return "";
  try {
    FS.accessSync(entry.path);
  } catch (error) {
    delete data.entries[key];
    writeIndexSoon();
    return "";
  }
  entry.lastUsed = Date.now();
  writeIndexSoon();
  return entry.path;
}

function put(key, tempFilePath, size) {
  if (!FS || !key || !tempFilePath) return "";
  if (!ensureDir()) return "";
  const data = readIndex();
  const matched = /\.(png|webp|jpg|jpeg|mp4)$/i.exec(tempFilePath);
  const ext = matched ? matched[1].toLowerCase() : "jpg";
  const target = `${ROOT}/${key}.${ext}`;
  try {
    try {
      FS.unlinkSync(target);
    } catch (error) {
      // 覆盖前先删，忽略不存在
    }
    FS.copyFileSync(tempFilePath, target);
  } catch (error) {
    return "";
  }
  data.entries[key] = {
    path: target,
    size: Number(size) || fileSize(target),
    lastUsed: Date.now(),
    locked: false,
  };
  writeIndexSoon();
  trim();
  return target;
}

function lock(key) {
  const data = readIndex();
  if (data.entries[key]) {
    data.entries[key].locked = true;
    writeIndexSoon();
  }
}

function unlock(key) {
  const data = readIndex();
  if (data.entries[key]) {
    data.entries[key].locked = false;
    writeIndexSoon();
  }
}

function remove(key) {
  if (!FS || !key) return;
  const data = readIndex();
  const entry = data.entries[key];
  if (entry && entry.path) safeUnlink(entry.path);
  delete data.entries[key];
  writeIndexSoon();
}

function clear() {
  if (!FS) return;
  const data = readIndex();
  Object.keys(data.entries).forEach((key) => {
    const entry = data.entries[key];
    if (entry && entry.path) safeUnlink(entry.path);
  });
  data.entries = {};
  writeIndexSoon();
}

function stats() {
  const data = readIndex();
  const keys = Object.keys(data.entries);
  const bytes = keys.reduce((sum, key) => sum + (data.entries[key].size || 0), 0);
  return { count: keys.length, bytes, limit: data.limit };
}

function getLimit() {
  return readIndex().limit;
}

function setLimit(value) {
  const data = readIndex();
  const number = Number(value);
  data.limit = number > 0 ? Math.min(MAX_LIMIT, number) : 0;
  writeIndexSoon();
  if (data.limit === 0) {
    clear();
  } else {
    trim();
  }
  return data.limit;
}

module.exports = {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  get,
  put,
  lock,
  unlock,
  remove,
  clear,
  stats,
  getLimit,
  setLimit,
};
