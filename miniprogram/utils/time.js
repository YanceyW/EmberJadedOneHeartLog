/** 时间和时辰的公共文案。24 小时制和十二时辰在这里对照，项目里只有这一份映射。 */
const ZHI = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

function pad(value) {
  return String(value).padStart(2, "0");
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(number)));
}

/** 23:00-00:59 子时，01:00-02:59 丑时，依次两小时一个时辰。 */
function shichenIndex(hour) {
  const value = ((Number(hour) || 0) % 24 + 24) % 24;
  return Math.floor(((value + 1) % 24) / 2);
}

function shichenShort(hour) {
  return ZHI[shichenIndex(hour)];
}

function shichenName(hour) {
  return `${shichenShort(hour)}时`;
}

/** 滚轮里的小时文案：14 未。 */
function hourLabel(hour) {
  return `${pad(clamp(hour, 0, 23, 0))} ${shichenShort(hour)}`;
}

function clockText(hour, minute) {
  return `${pad(clamp(hour, 0, 23, 0))}:${pad(clamp(minute, 0, 59, 0))}`;
}

function parseClock(value) {
  const matched = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
  if (!matched) {
    return null;
  }
  const hour = clamp(matched[1], 0, 23, 0);
  const minute = clamp(matched[2], 0, 59, 0);
  return { hour, minute, value: clockText(hour, minute) };
}

function shichenOfTime(value) {
  const parsed = parseClock(value);
  return parsed ? shichenName(parsed.hour) : "";
}

/** 兼容旧格式「未时 13:00-15:00」和新格式「未时 14:30」。 */
function parseBirthHour(text) {
  const value = String(text || "").trim();
  let matched = /^(子|丑|寅|卯|辰|巳|午|未|申|酉|戌|亥)时 (\d{1,2}):(\d{2})$/.exec(value);
  if (matched) {
    return { hour: clamp(matched[2], 0, 23, 0), minute: clamp(matched[3], 0, 59, 0) };
  }
  matched = /^(子|丑|寅|卯|辰|巳|午|未|申|酉|戌|亥)时 (\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(value);
  if (matched) {
    return { hour: clamp(matched[2], 0, 23, 0), minute: clamp(matched[3], 0, 59, 0) };
  }
  return null;
}

function birthHourText(hour, minute) {
  return `${shichenName(hour)} ${clockText(hour, minute)}`;
}

module.exports = {
  pad,
  clamp,
  shichenIndex,
  shichenShort,
  shichenName,
  hourLabel,
  clockText,
  parseClock,
  shichenOfTime,
  parseBirthHour,
  birthHourText,
};
