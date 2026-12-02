/**
 * 只解析 JPEG 的 EXIF：拍摄日期 + GPS。
 * 纯函数部分可以在 node 里直接测；读文件的部分只在有 wx 时用。
 */
function toBytes(input) {
  if (!input) return null;
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof Buffer !== "undefined" && Buffer.isBuffer && Buffer.isBuffer(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return null;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function toDateString(text) {
  const matched = /^(\d{4})[:\-/.年](\d{1,2})[:\-/.月](\d{1,2})/.exec(String(text || "").trim());
  if (!matched) return "";
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return "";
  }
  return `${year}-${pad(month)}-${pad(day)}`;
}

function dmsToDecimal(dms, ref) {
  if (!Array.isArray(dms) || dms.length < 3) return null;
  const value = Number(dms[0]) + Number(dms[1]) / 60 + Number(dms[2]) / 3600;
  if (!Number.isFinite(value)) return null;
  const flag = String(ref || "").toUpperCase();
  return flag === "S" || flag === "W" ? -value : value;
}

function readTiff(bytes, start) {
  const little = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
  const big = bytes[start] === 0x4d && bytes[start + 1] === 0x4d;
  if (!little && !big) return null;
  const u16 = (offset) => {
    const base = start + offset;
    if (base + 2 > bytes.length) throw new Error("out of range");
    return little ? bytes[base] | (bytes[base + 1] << 8) : (bytes[base] << 8) | bytes[base + 1];
  };
  const u32 = (offset) => {
    const base = start + offset;
    if (base + 4 > bytes.length) throw new Error("out of range");
    return little
      ? (bytes[base] | (bytes[base + 1] << 8) | (bytes[base + 2] << 16) | (bytes[base + 3] << 24)) >>> 0
      : ((bytes[base] << 24) | (bytes[base + 1] << 16) | (bytes[base + 2] << 8) | bytes[base + 3]) >>> 0;
  };
  const ascii = (entry) => {
    const count = entry.count;
    const offset = count > 4 ? u32(entry.valueOffset) : entry.valueOffset;
    if (offset + count > bytes.length) return "";
    let text = "";
    for (let index = 0; index < count; index += 1) {
      const code = bytes[start + offset + index];
      if (!code) break;
      text += String.fromCharCode(code);
    }
    return text;
  };
  const rationals = (entry, amount) => {
    const offset = u32(entry.valueOffset);
    const list = [];
    for (let index = 0; index < amount; index += 1) {
      const numerator = u32(offset + index * 8);
      const denominator = u32(offset + index * 8 + 4) || 1;
      list.push(numerator / denominator);
    }
    return list;
  };
  const readIfd = (offset) => {
    const count = u16(offset);
    const map = {};
    for (let index = 0; index < count; index += 1) {
      const entry = offset + 2 + index * 12;
      const tag = u16(entry);
      const type = u16(entry + 2);
      const amount = u32(entry + 4);
      const valueOffset = entry + 8;
      map[tag] = { tag, type, count: amount, valueOffset };
    }
    return map;
  };

  if (u16(2) !== 0x2a) return null;
  const ifd0 = readIfd(u32(4));
  let dateText = ifd0[0x0132] ? ascii(ifd0[0x0132]) : "";
  if (ifd0[0x8769]) {
    const exifIfd = readIfd(u32(ifd0[0x8769].valueOffset));
    dateText = (exifIfd[0x9003] && ascii(exifIfd[0x9003])) || (exifIfd[0x9004] && ascii(exifIfd[0x9004])) || dateText;
  }
  let latitude = null;
  let longitude = null;
  if (ifd0[0x8825]) {
    const gps = readIfd(u32(ifd0[0x8825].valueOffset));
    if (gps[0x0002] && gps[0x0004]) {
      const latRef = gps[0x0001] ? ascii(gps[0x0001]) : "N";
      const lonRef = gps[0x0003] ? ascii(gps[0x0003]) : "E";
      latitude = dmsToDecimal(rationals(gps[0x0002], 3), latRef);
      longitude = dmsToDecimal(rationals(gps[0x0004], 3), lonRef);
    }
  }
  return { takenAt: toDateString(dateText), latitude, longitude };
}

function parseBuffer(input) {
  const bytes = toBytes(input);
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  try {
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) {
        pos += 1;
        continue;
      }
      const marker = bytes[pos + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        pos += 2;
        continue;
      }
      if (marker === 0xda || marker === 0xd9) break;
      const length = (bytes[pos + 2] << 8) | bytes[pos + 3];
      if (length < 2) break;
      const dataStart = pos + 4;
      if (marker === 0xe1 && length >= 8) {
        const isExif =
          bytes[dataStart] === 0x45 &&
          bytes[dataStart + 1] === 0x78 &&
          bytes[dataStart + 2] === 0x69 &&
          bytes[dataStart + 3] === 0x66;
        if (isExif) {
          return readTiff(bytes, dataStart + 6);
        }
      }
      pos = dataStart + length - 2;
    }
  } catch (error) {
    return null;
  }
  return null;
}

function readHeader(filePath) {
  return new Promise((resolve) => {
    if (typeof wx === "undefined" || !wx.getFileSystemManager) {
      resolve(null);
      return;
    }
    const fs = wx.getFileSystemManager();
    fs.stat({
      path: filePath,
      success: (res) => {
        const size = (res.stats && res.stats.size) || 0;
        const length = Math.max(1, Math.min(size || 262144, 262144));
        fs.readFile({
          filePath,
          position: 0,
          length,
          success: (read) => resolve(read.data),
          fail: () => resolve(null),
        });
      },
      fail: () => resolve(null),
    });
  });
}

async function parseFile(filePath) {
  const data = await readHeader(filePath);
  return data ? parseBuffer(data) : null;
}

module.exports = { toDateString, dmsToDecimal, parseBuffer, parseFile };
