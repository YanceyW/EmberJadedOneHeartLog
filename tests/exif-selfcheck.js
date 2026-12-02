/**
 * EXIF 解析自测：日期字符串、GPS 度分秒、合成 JPEG、非法输入。
 *   node tests/exif-selfcheck.js
 */
const { toDateString, dmsToDecimal, parseBuffer } = require("../miniprogram/utils/exif.js");

function assert(ok, message) {
  if (!ok) {
    throw new Error(message);
  }
}

assert(toDateString("2026:07:14 18:32:10") === "2026-07-14", "冒号日期应转成短横线");
assert(toDateString("2026-07-14") === "2026-07-14", "已经是短横线应保持");
assert(toDateString("") === "" && toDateString("not a date") === "", "非法日期应返回空");

const north = dmsToDecimal([30, 15, 30], "N");
assert(Math.abs(north - 30.258333333333333) < 0.000001, "北纬度分秒换算不正确");
const west = dmsToDecimal([120, 30, 0], "W");
assert(west < 0, "西经应为负数");

function buildJpeg() {
  const tiff = Buffer.alloc(96);
  tiff.write("II", 0, "ascii");
  tiff.writeUInt16LE(0x2a, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0132, 10);
  tiff.writeUInt16LE(2, 12);
  tiff.writeUInt32LE(20, 14);
  tiff.writeUInt32LE(38, 18);
  tiff.writeUInt16LE(0x8769, 22);
  tiff.writeUInt16LE(4, 24);
  tiff.writeUInt32LE(1, 26);
  tiff.writeUInt32LE(58, 30);
  tiff.writeUInt32LE(0, 34);
  tiff.write("2026:07:14 18:32:10\0", 38, "ascii");
  tiff.writeUInt16LE(1, 58);
  tiff.writeUInt16LE(0x9003, 60);
  tiff.writeUInt16LE(2, 62);
  tiff.writeUInt32LE(20, 64);
  tiff.writeUInt32LE(76, 68);
  tiff.writeUInt32LE(0, 72);
  tiff.write("2026:07:14 18:32:10\0", 76, "ascii");

  const payload = Buffer.concat([Buffer.from("Exif\0\0", "binary"), tiff]);
  const app1 = Buffer.alloc(4);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, payload, Buffer.from([0xff, 0xd9])]);
}

const parsed = parseBuffer(buildJpeg());
assert(parsed && parsed.takenAt === "2026-07-14", "合成 JPEG 应解析出拍摄日期");

assert(parseBuffer(null) === null, "空输入应返回 null");
assert(parseBuffer(Buffer.from([0, 1, 2, 3])) === null, "非 JPEG 应返回 null");
assert(parseBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78])) === null, "截断的 APP1 不应崩");

console.log("exif self-check ok");
