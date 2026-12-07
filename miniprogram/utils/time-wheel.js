/** 时间滚轮的列与索引。time-picker 和 remind-picker 共用，分钟统一到 1 分钟。 */
const { pad, clamp, hourLabel, parseClock } = require("./time");

const FALLBACK = { hour: 9, minute: 0 };

function buildTimeWheel(value) {
  const parsed = parseClock(value) || FALLBACK;
  const hour = clamp(parsed.hour, 0, 23, FALLBACK.hour);
  const minute = clamp(parsed.minute, 0, 59, FALLBACK.minute);
  const hours = [];
  for (let item = 0; item < 24; item += 1) {
    hours.push(hourLabel(item));
  }
  const minutes = [];
  for (let item = 0; item < 60; item += 1) {
    minutes.push(`${pad(item)} 分`);
  }
  return {
    range: [hours, minutes],
    index: [hour, minute],
    hour,
    minute,
    value: `${pad(hour)}:${pad(minute)}`,
  };
}

function readTimeWheel(index) {
  const hour = clamp(index && index[0], 0, 23, FALLBACK.hour);
  const minute = clamp(index && index[1], 0, 59, FALLBACK.minute);
  return {
    hour,
    minute,
    value: `${pad(hour)}:${pad(minute)}`,
  };
}

module.exports = {
  buildTimeWheel,
  readTimeWheel,
};
