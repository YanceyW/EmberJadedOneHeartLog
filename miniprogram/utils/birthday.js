const { diffDays, todayString } = require("./date");
const { nextOccurrenceOf, occursOn: occursOnDay, lunarYearOf } = require("./occurrence");

/** 这一天是不是这条生日。 */
function occursOn(item, date) {
  return occursOnDay({ ...item, yearly: true }, date);
}

/** 下一次生日的阳历日期，以及现年龄和下一次的岁数。 */
function nextBirthday(item, today) {
  const startYear = Number(item.year);
  if (!startYear || !item.month || !item.day) {
    return null;
  }
  const from = today || todayString();
  const date = nextOccurrenceOf({ ...item, yearly: true }, from);
  if (!date) {
    return null;
  }
  const occurrenceYear = item.calendar === "lunar" ? lunarYearOf(date) : Number(date.slice(0, 4));
  const nextAge = occurrenceYear - startYear;
  const age = date === from ? nextAge : nextAge - 1;
  return { date, age: Math.max(age, 0), nextAge: Math.max(nextAge, 0) };
}

function birthdayPhrase(item, today) {
  const from = today || todayString();
  const next = nextBirthday(item, from);
  if (!next) {
    return { date: "", days: 0, age: 0, nextAge: 0, text: "" };
  }
  const days = diffDays(from, next.date);
  let text = `现年${next.age}岁，还有${days}天满${next.nextAge}岁`;
  if (days === 0) {
    text = `今天满${next.nextAge}岁`;
  }
  return { ...next, days, text };
}

module.exports = {
  occursOn,
  nextBirthday,
  birthdayPhrase,
};
