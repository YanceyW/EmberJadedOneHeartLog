// 炎都拾光唯一的云函数。小程序不直接读写数据库。
const cloud = require("wx-server-sdk");
const crypto = require("crypto");
const https = require("https");
const zlib = require("zlib");
const {
  nextOccurrenceOf,
  occursOn,
  occurrenceIndexOn,
  occurrenceInSolarYear,
  firstOccurrenceSolar,
  lunarLeapMonth,
  lunarToSolar,
  lunarYearOf,
  solarOccurrence,
} = require("./occurrence");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const $ = db.command.aggregate;
const COLLECTIONS = [
  "users",
  "periods",
  "anniversaries",
  "birthdays",
  "schedules",
  "wishes",
  "decisions",
  "capsules",
  "timetables",
  "subscriptions",
  "readings",
  "asks",
  "memories",
  "notes",
  "holidays",
  "albums",
  "photos",
  "trips",
  "footprints",
  "voices",
];
const MALE_ROLES = ["男友", "未婚夫", "丈夫"];
const FEMALE_ROLES = ["女友", "未婚妻", "妻子"];
const PARTNER_ROLES = MALE_ROLES.concat(FEMALE_ROLES);
const PROMPT_VERSION = 3;
const DEFAULT_ERROR = "操作没成功，请稍后再试";
const TECHNICAL_ERROR =
  /document\.|database|FailedOperation|Cannot create field|errCode|errno|request fail|:fail|ECONN|ETIMEDOUT|socket|Mongo|TypeError|ReferenceError|SyntaxError|cloud\.|callFunction|sdk|stack|undefined is not|null is not|openapi|subscribeMessage|gettemplate|AppSecret|集合|数据库|云存储|fileID|OPENID|appid|secret|token|环境变量|小程序后台|微信接口|模板/i;

/** 底层数据库/SDK 报错只写日志，不把英文堆栈和配置细节展示给用户。 */
function publicErrorMessage(error, fallback) {
  const text = String((error && error.message) || "").trim();
  if (!text) {
    return fallback || DEFAULT_ERROR;
  }
  if (TECHNICAL_ERROR.test(text) || !/[\u4e00-\u9fa5]/.test(text)) {
    return fallback || DEFAULT_ERROR;
  }
  return text.slice(0, 80);
}

exports.main = async (event) => {
  // 定时触发器没有用户身份，先处理掉。
  if (event && event.Type === "Timer") {
    try {
      await ensureCollections();
      const result = await remindTick();
      // 每天凌晨顺手看一眼有没有新一年的放假安排（内部还有 7 天节流）。
      if (shanghaiHour() === 4 && shanghaiMinute() === 0) {
        try {
          await syncHolidays({ force: false });
        } catch (error) {
          console.warn("节假日同步失败", error);
        }
      }
      return result;
    } catch (error) {
      console.error("定时提醒失败", error);
      return { ok: false, message: publicErrorMessage(error, "定时提醒失败") };
    }
  }
  const { OPENID } = cloud.getWXContext();
  if (!OPENID && event.action !== "inspectTemplates") {
    return { ok: false, message: "微信登录状态失效，请重新打开小程序" };
  }
  try {
    await ensureCollections();
    switch (event.action) {
      case "session":
        return await session(OPENID);
      case "saveProfile":
        return await saveProfile(OPENID, event);
      case "saveAvatar":
        return await saveAvatar(OPENID, event.fileID);
      case "savePartnerCycle":
        return await savePartnerCycle(OPENID, event);
      case "listPeople":
        return await listPeople(OPENID);
      case "choosePartner":
        return await choosePartner(OPENID, event.targetOpenid);
      case "clearPartner":
        return await clearPartner(OPENID);
      case "savePeriod":
        return await savePeriod(OPENID, event);
      case "deletePeriod":
        return await deletePeriod(OPENID, event.id);
      case "saveAnniversary":
        return await saveAnniversary(OPENID, event);
      case "deleteAnniversary":
        return await deleteAnniversary(OPENID, event.id);
      case "saveSchedule":
        return await saveSchedule(OPENID, event);
      case "deleteSchedule":
        return await deleteSchedule(OPENID, event.id);
      case "saveBirthday":
        return await saveBirthday(OPENID, event);
      case "deleteBirthday":
        return await deleteBirthday(OPENID, event.id);
      case "saveWish":
        return await saveWish(OPENID, event);
      case "deleteWish":
        return await deleteWish(OPENID, event.id);
      case "deleteRecords":
        return await deleteRecords(OPENID, event.items);
      case "saveDecision":
        return await saveDecision(OPENID, event);
      case "voteDecision":
        return await voteDecision(OPENID, event);
      case "finishDecision":
        return await finishDecision(OPENID, event);
      case "deleteDecision":
        return await deleteDecision(OPENID, event.id);
      case "saveCapsule":
        return await saveCapsule(OPENID, event);
      case "openCapsule":
        return await openCapsule(OPENID, event.id);
      case "deleteCapsule":
        return await deleteCapsule(OPENID, event.id);
      case "getTimetable":
        return await getTimetable(OPENID, event);
      case "saveTimetable":
        return await saveTimetable(OPENID, event);
      case "timetableBrief":
        return await timetableBrief(OPENID);
      case "getHolidays":
        return await getHolidays();
      case "syncHolidays":
        return await syncHolidays({ force: event.force === true });
      case "getSubscriptions":
        return await getSubscriptions(OPENID);
      case "setSubscribeEnabled":
        return await setSubscribeEnabled(OPENID, event);
      case "grantSubscribe":
        return await grantSubscribe(OPENID, event.keys);
      case "testPush":
        return await testPush(OPENID, event);
      case "inspectTemplates":
        return await inspectTemplates();
      case "clearMyData":
        return await clearMyData(OPENID);
      case "weather":
        return await weather(event);
      case "partnerNote":
        return await partnerNote(OPENID);
      case "sendNote":
        return await sendNote(OPENID, event.text);
      case "dailyReading":
        return await dailyReading(OPENID, event);
      case "listAsks":
        return await listAsks(OPENID, event);
      case "deleteAsks":
        return await deleteAsks(OPENID, event.ids);
      case "getMemory":
        return await getMemory(OPENID);
      case "saveMemory":
        return await saveMemory(OPENID, event.text);
      case "ask":
        return await ask(OPENID, event.question);
      case "memorySummary":
        return await memorySummary(OPENID);
      case "albumSummary":
        return await albumSummary(OPENID);
      case "listPhotos":
        return await listPhotos(OPENID, event);
      case "savePhoto":
        return await savePhoto(OPENID, event);
      case "photoDetail":
        return await photoDetail(OPENID, event);
      case "savePhotoMeta":
        return await savePhotoMeta(OPENID, event);
      case "deletePhotos":
        return await deletePhotos(OPENID, event);
      case "updatePhotosPlace":
        return await updatePhotosPlace(OPENID, event);
      case "listAlbums":
        return await listAlbums(OPENID);
      case "autoAlbums":
        return await autoAlbums(OPENID);
      case "addPhotosToAlbum":
        return await addPhotosToAlbum(OPENID, event);
      case "saveAlbum":
        return await saveAlbum(OPENID, event);
      case "deleteAlbum":
        return await deleteAlbum(OPENID, event);
      case "likePhoto":
        return await likePhoto(OPENID, event);
      case "commentPhoto":
        return await commentPhoto(OPENID, event);
      case "memoriesToday":
        return await memoriesToday(OPENID);
      case "searchPlace":
        return await searchPlace(event);
      case "reversePlace":
        return await reversePlace(event);
      case "footprintSummary":
        return await footprintSummary(OPENID);
      case "listTrips":
        return await listTrips(OPENID);
      case "saveTrip":
        return await saveTrip(OPENID, event);
      case "deleteTrip":
        return await deleteTrip(OPENID, event);
      case "listFootprints":
        return await listFootprints(OPENID, event);
      case "saveFootprint":
        return await saveFootprint(OPENID, event);
      case "deleteFootprint":
        return await deleteFootprint(OPENID, event);
      case "saveVoice":
        return await saveVoice(OPENID, event);
      case "deleteVoice":
        return await deleteVoice(OPENID, event);
      case "voiceDetail":
        return await voiceDetail(OPENID, event);
      case "listTimeline":
        return await listTimeline(OPENID, event);
      case "annualReview":
        return await annualReview(OPENID, event);
      case "saveReviewSettings":
        return await saveReviewSettings(OPENID, event);
      case "exportData":
        return await exportData(OPENID);
      default:
        return { ok: false, message: "操作失败了，请稍后再试" };
    }
  } catch (error) {
    console.error(event.action, error);
    return { ok: false, message: publicErrorMessage(error) };
  }
};

let collectionsReady = null;

/** 集合只需要建一次，云函数实例复用时就跳过这 15 次调用。 */
function ensureCollections() {
  if (!collectionsReady) {
    collectionsReady = Promise.all(
      COLLECTIONS.map(async (name) => {
        try {
          await db.createCollection(name);
        } catch (error) {
          // 集合已存在时会失败，可以继续。
        }
      })
    );
  }
  return collectionsReady;
}

const USER_FIELDS = [
  "nickName",
  "gender",
  "birthCalendar",
  "birthDate",
  "birthHour",
  "birthPlace",
  "chosenOpenid",
  "partnerTitle",
  "cycleLength",
  "periodLength",
  "periodRemind",
  "togetherSince",
  "avatarFileID",
];

function filled(value) {
  return value !== undefined && value !== null && value !== "" && value !== false;
}

/** 字段越全越靠前。用同一套规则挑主记录，并发合并时也会选同一条。 */
function pickUser(list) {
  return (
    list
      .slice()
      .sort((left, right) => {
        const leftScore = USER_FIELDS.filter((key) => filled(left[key])).length;
        const rightScore = USER_FIELDS.filter((key) => filled(right[key])).length;
        return (
          rightScore - leftScore ||
          (right.updatedAt || 0) - (left.updatedAt || 0) ||
          (right.createdAt || 0) - (left.createdAt || 0)
        );
      })[0] || null
  );
}

async function findUsers(openid) {
  const res = await db.collection("users").where({ openid }).limit(10).get();
  return res.data || [];
}

/** 同一个 openid 只留一条：字段补齐到主记录，多余的删掉。 */
async function settleUsers(list) {
  if (!list.length) {
    return null;
  }
  if (list.length === 1) {
    return list[0];
  }
  const keep = pickUser(list);
  const patch = { openid: keep.openid, updatedAt: Date.now() };
  list.forEach((item) => {
    USER_FIELDS.forEach((key) => {
      if (filled(item[key])) {
        patch[key] = item[key];
      }
    });
  });
  USER_FIELDS.forEach((key) => {
    if (filled(keep[key])) {
      patch[key] = keep[key];
    }
  });
  await db.collection("users").doc(keep._id).update({ data: replaceFields(patch) });
  const extras = list.filter((item) => item._id !== keep._id);
  await Promise.all(extras.map((item) => db.collection("users").doc(item._id).remove().catch(() => {})));
  return { ...keep, ...patch };
}

/** 读一个人。遇到重复时给最完整的那条，不写库。 */
async function findUser(openid) {
  const list = await findUsers(openid);
  if (list.length > 1) {
    return pickUser(list);
  }
  return list[0] || null;
}

async function ensureUser(openid) {
  const list = await findUsers(openid);
  if (list.length) {
    return await settleUsers(list);
  }
  const now = Date.now();
  try {
    await db.collection("users").add({
      data: {
        openid,
        nickName: "",
        gender: "",
        cycleLength: 28,
        periodLength: 5,
        chosenOpenid: "",
        createdAt: now,
        updatedAt: now,
      },
    });
  } catch (error) {
    // 并发时另一个请求可能已经建好了
  }
  const after = await findUsers(openid);
  if (!after.length) {
    throw new Error("创建用户资料失败，请再试一次");
  }
  return await settleUsers(after);
}

/** 读之前先把重复资料合并掉，不创建新用户。 */
async function settleUser(openid) {
  const list = await findUsers(openid);
  return await settleUsers(list);
}

/**
 * update 传普通对象时云端只会合并子字段：旧值是布尔或空值时会报
 * “Cannot create field”，数组和对象想整体覆盖也不可靠。统一用 set 替换。
 */
function replaceFields(data) {
  const next = {};
  Object.keys(data || {}).forEach((key) => {
    const value = data[key];
    const replace = Array.isArray(value) || (value && typeof value === "object" && value.constructor === Object);
    next[key] = replace ? _.set(value) : value;
  });
  return next;
}

/** 写自己资料。万一写的那一刻主记录刚被合并掉，就重取一次再写。 */
async function updateUser(openid, user, data) {
  const res = await db.collection("users").doc(user._id).update({ data: replaceFields(data) });
  if (res && res.stats && !res.stats.updated) {
    const fresh = await ensureUser(openid);
    await db.collection("users").doc(fresh._id).update({ data: replaceFields(data) });
  }
}

function publicUser(user) {
  if (!user) {
    return null;
  }
  return {
    openid: user.openid,
    nickName: user.nickName || "",
    gender: user.gender || "",
    cycleLength: user.cycleLength || 28,
    periodLength: user.periodLength || 5,
    chosenOpenid: user.chosenOpenid || "",
    partnerTitle: user.partnerTitle || "",
    periodRemind: readRemind(user.periodRemind),
    birthCalendar: user.birthCalendar || "",
    birthDate: user.birthDate || "",
    birthHour: user.birthHour || "",
    birthPlace: user.birthPlace || "",
    togetherSince: user.togetherSince || "",
    avatarFileID: user.avatarFileID || "",
    reviewAI: user.reviewAI !== false,
    reviewIncludeChat: user.reviewIncludeChat === true,
    reviewIncludePeriod: user.reviewIncludePeriod === true,
  };
}

function isMutual(user, partner) {
  return !!(user && partner && user.chosenOpenid === partner.openid && partner.chosenOpenid === user.openid);
}

/** 经期记在女性名下。男方只有在互为对象后才能看和改她的记录。 */
function periodAccess(user, partner) {
  const mutual = isMutual(user, partner);
  if (user.gender === "female") {
    return { ownerOpenid: user.openid, canEdit: true, visible: true };
  }
  if (mutual && partner && partner.gender === "female") {
    return { ownerOpenid: partner.openid, canEdit: true, visible: true };
  }
  return { ownerOpenid: "", canEdit: false, visible: false };
}

async function session(openid) {
  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await settleUser(user.chosenOpenid) : null;
  const mutual = isMutual(user, partner);
  const access = periodAccess(user, partner);
  const [periods, anniversaries, birthdays, schedules, wishes, decisions, capsules] = await Promise.all([
    access.visible ? listByOwner("periods", access.ownerOpenid) : [],
    visibleItems("anniversaries", openid, partner, mutual),
    visibleItems("birthdays", openid, partner, mutual),
    visibleItems("schedules", openid, partner, mutual),
    visibleItems("wishes", openid, partner, mutual),
    visibleItems("decisions", openid, partner, mutual),
    visibleCapsules(openid, partner, mutual),
  ]);
  return {
    ok: true,
    user: publicUser(user),
    partner: partner
      ? Object.assign(publicUser(partner), { birthCalendar: "", birthDate: "", birthHour: "", birthPlace: "" })
      : null,
    mutual,
    canEditPeriod: access.canEdit,
    periodOwnerOpenid: access.ownerOpenid,
    periods,
    anniversaries,
    birthdays,
    schedules,
    wishes,
    decisions,
    capsules,
  };
}

async function listByOwner(collection, ownerOpenid) {
  if (!ownerOpenid) {
    return [];
  }
  const res = await db.collection(collection).where({ ownerOpenid }).limit(100).get();
  return res.data;
}

/** 按 creatorOpenid 拉自己的记录；导出和统计用，最多 500 条。 */
async function listByCreator(collection, openid, limit = 500) {
  const res = await db.collection(collection).where({ creatorOpenid: openid }).limit(clampNumber(limit, 1, 500, 500)).get();
  return res.data;
}

async function visibleItems(collection, openid, partner, mutual) {
  const mine = await db.collection(collection).where({ creatorOpenid: openid }).limit(100).get();
  let shared = [];
  if (mutual && partner) {
    const partnerItems = await db
      .collection(collection)
      .where({ creatorOpenid: partner.openid, visibility: "both" })
      .limit(100)
      .get();
    shared = partnerItems.data;
  }
  return mine.data.concat(shared);
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(number)));
}

const REMIND_SPAN = 30;

/** 提醒时机统一成 { enabled, leadDays, hour, minute }；读不出这个结构就当没开。 */
function readRemind(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { enabled: false, leadDays: 1, hour: 9, minute: 0 };
  }
  const minute = Number.isFinite(Number(value.minute))
    ? clampNumber(value.minute, 0, 59, 0)
    : 0;
  return {
    enabled: value.enabled !== false,
    leadDays: clampNumber(value.leadDays, 0, REMIND_SPAN, 1),
    hour: clampNumber(value.hour, 0, 23, 9),
    minute,
  };
}

function cleanBirthDate(calendar, value) {
  const text = String(value || "");
  if (calendar === "lunar") {
    return /^\d{4}-L?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|30)$/.test(text) ? text : "";
  }
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(text) ? text : "";
}

/** 出生时间统一成「未时 14:30」；旧数据「未时 13:00-15:00」取开始时间。 */
function cleanBirthHour(value) {
  const text = String(value || "").trim();
  const exact = /^(子|丑|寅|卯|辰|巳|午|未|申|酉|戌|亥)时 ([01]\d|2[0-3]):[0-5]\d$/.exec(text);
  if (exact) {
    return text;
  }
  const range = /^(子|丑|寅|卯|辰|巳|午|未|申|酉|戌|亥)时 ([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-4]):([0-5]\d)$/.exec(text);
  return range ? `${range[1]}时 ${range[2]}:${range[3]}` : "";
}

function formatLunarText(code) {
  const months = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
  const days = ["初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十", "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十", "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"];
  const matched = /^(\d{4})-(L)?(\d{2})-(\d{2})$/.exec(code || "");
  if (!matched) {
    return "未知";
  }
  const month = Number(matched[3]);
  const day = Number(matched[4]);
  return `${matched[1]}年${matched[2] ? "闰" : ""}${months[month - 1]}月${days[day - 1]}`;
}

function describeBirth(user) {
  const time = user.birthHour || "未知";
  const place = user.birthPlace || "未知";
  const date = user.birthCalendar === "lunar" ? `农历${formatLunarText(user.birthDate)}` : `阳历${user.birthDate}`;
  return `${date}，出生时间${time}，出生地${place}`;
}

async function saveProfile(openid, event) {
  const user = await ensureUser(openid);
  const gender = event.gender === "female" || event.gender === "male" ? event.gender : "";
  const nickName = String(event.nickName || "").trim().slice(0, 20);
  const data = {
    nickName,
    gender,
    updatedAt: Date.now(),
  };
  if (gender === "female") {
    data.cycleLength = clampNumber(event.cycleLength, 15, 60, user.cycleLength || 28);
    data.periodLength = clampNumber(event.periodLength, 1, 15, user.periodLength || 5);
  }
  data.birthCalendar = event.birthCalendar === "lunar" ? "lunar" : "solar";
  data.birthDate = cleanBirthDate(data.birthCalendar, event.birthDate);
  data.birthHour = cleanBirthHour(event.birthHour);
  data.birthPlace = String(event.birthPlace || "").trim().slice(0, 80);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  const mutual = isMutual({ ...user, gender }, partner);
  data.periodRemind = readRemind(event.periodRemind);
  if (gender === "male" && data.periodRemind.enabled && !mutual) {
    data.periodRemind = { ...data.periodRemind, enabled: false };
  }
  data.partnerTitle = user.chosenOpenid ? cleanPartnerTitle(event.partnerTitle, partner) : "";
  const since = String(event.togetherSince || "").trim();
  if (since) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) {
      throw new Error("在一起的日子格式不对");
    }
    if (since > todayShanghai()) {
      throw new Error("在一起的日子不能是未来");
    }
    data.togetherSince = since;
  } else if (user.togetherSince) {
    data.togetherSince = user.togetherSince;
  }
  if (event.avatarFileID !== undefined) {
    data.avatarFileID = String(event.avatarFileID || "").slice(0, 300);
  }
  await updateUser(openid, user, data);
  // 在一起的日子是两个人共用的，设置后同步给对方，免得两边「我的」页不一致。
  if (since && mutual && partner && partner.togetherSince !== data.togetherSince) {
    await db
      .collection("users")
      .doc(partner._id)
      .update({ data: { togetherSince: data.togetherSince, updatedAt: Date.now() } })
      .catch(() => {});
  }
  return session(openid);
}

async function saveAvatar(openid, fileID) {
  const user = await ensureUser(openid);
  await updateUser(openid, user, { avatarFileID: String(fileID || "").slice(0, 300), updatedAt: Date.now() });
  return session(openid);
}

async function savePartnerCycle(openid, event) {  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  if (!(isMutual(user, partner) && user.gender === "male" && partner.gender === "female")) {
    throw new Error("现在不能修改对象的周期设置");
  }
  await db.collection("users").doc(partner._id).update({
    data: {
      cycleLength: clampNumber(event.cycleLength, 15, 60, partner.cycleLength || 28),
      periodLength: clampNumber(event.periodLength, 1, 15, partner.periodLength || 5),
      updatedAt: Date.now(),
    },
  });
  return session(openid);
}

async function listPeople(openid) {
  await ensureUser(openid);
  const res = await db.collection("users").limit(100).get();
  const byOpenid = new Map();
  res.data.forEach((item) => {
    if (!item.openid || item.openid === openid) {
      return;
    }
    const current = byOpenid.get(item.openid);
    byOpenid.set(item.openid, current ? pickUser([current, item]) : item);
  });
  return {
    ok: true,
    people: Array.from(byOpenid.values()).map((item) => ({
      openid: item.openid,
      nickName: item.nickName || "",
      gender: item.gender || "",
      chosenMe: item.chosenOpenid === openid,
    })),
  };
}

async function choosePartner(openid, targetOpenid) {
  if (!targetOpenid || targetOpenid === openid) {
    throw new Error("不能选择自己");
  }
  const target = await findUser(targetOpenid);
  if (!target) {
    throw new Error("找不到这个人，请让对方先打开一次小程序");
  }
  const user = await ensureUser(openid);
  await updateUser(openid, user, { chosenOpenid: targetOpenid, updatedAt: Date.now() });
  // 双方都选了对方的那一刻，如果还没记过在一起的日子，就补上今天。
  if (target.chosenOpenid === openid) {
    const today = todayShanghai();
    if (!user.togetherSince) {
      await updateUser(openid, user, { togetherSince: today, updatedAt: Date.now() });
    }
    if (!target.togetherSince) {
      await db.collection("users").doc(target._id).update({ data: { togetherSince: today, updatedAt: Date.now() } });
    }
  }
  return session(openid);
}

async function clearPartner(openid) {
  const user = await ensureUser(openid);
  await updateUser(openid, user, { chosenOpenid: "", partnerTitle: "", updatedAt: Date.now() });
  return session(openid);
}

function parseDate(text) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || "");
  if (!matched) {
    throw new Error("日期格式不正确");
  }
  return text;
}

function addDays(text, count) {
  const [year, month, day] = text.split("-").map((item) => Number(item));
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + count);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function assertPeriodEditor(openid, ownerOpenid) {
  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  const access = periodAccess(user, partner);
  if (!access.canEdit || access.ownerOpenid !== ownerOpenid) {
    throw new Error("不能修改这份经期");
  }
  const owner = ownerOpenid === openid ? user : partner;
  if (!owner || owner.gender !== "female") {
    throw new Error("经期只记在女性名下");
  }
  return owner;
}

async function savePeriod(openid, event) {
  const ownerOpenid = event.ownerOpenid || openid;
  await assertPeriodEditor(openid, ownerOpenid);
  const startDate = parseDate(event.startDate);
  const endDate = parseDate(event.endDate);
  if (endDate < startDate) {
    throw new Error("结束日不能早于开始日");
  }
  if (diffDays(startDate, endDate) > 20) {
    throw new Error("一段经期最长记 20 天");
  }
  const notes = Array.isArray(event.notes)
    ? event.notes
        .filter((item) => item.date >= startDate && item.date <= endDate)
        .map((item) => ({
          date: item.date,
          flow: ["light", "medium", "heavy"].includes(item.flow) ? item.flow : "",
          pain: ["none", "mild", "strong"].includes(item.pain) ? item.pain : "",
        }))
    : [];
  await trimOverlaps(ownerOpenid, startDate, endDate, event.id);
  const data = {
    ownerOpenid,
    startDate,
    endDate,
    notes,
    updatedAt: Date.now(),
  };
  if (event.id) {
    const current = await db.collection("periods").doc(event.id).get();
    if (!current.data || current.data.ownerOpenid !== ownerOpenid) {
      throw new Error("找不到这段经期");
    }
    await db.collection("periods").doc(event.id).update({ data });
  } else {
    await db.collection("periods").add({ data: { ...data, createdAt: Date.now() } });
  }
  return session(openid);
}

function diffDays(start, end) {
  const toTime = (text) => {
    const [year, month, day] = text.split("-").map((item) => Number(item));
    return new Date(year, month - 1, day).getTime();
  };
  return Math.round((toTime(end) - toTime(start)) / 86400000);
}

/** 同一天只属于一段经期。新记录覆盖到的部分从旧记录里截掉，旧记录两侧都有剩余时保留后半段。 */
async function trimOverlaps(ownerOpenid, startDate, endDate, keepId) {
  const res = await db.collection("periods").where({ ownerOpenid }).limit(100).get();
  await Promise.all(
    res.data
      .filter((item) => item._id !== keepId && item.startDate <= endDate && item.endDate >= startDate)
      .map(async (item) => {
        const leftEnd = addDays(startDate, -1);
        const rightStart = addDays(endDate, 1);
        const keepLeft = item.startDate <= leftEnd;
        const keepRight = item.endDate >= rightStart;
        if (keepLeft && keepRight) {
          await db.collection("periods").doc(item._id).update({
            data: { endDate: leftEnd, notes: notesBetween(item.notes, item.startDate, leftEnd), updatedAt: Date.now() },
          });
          await db.collection("periods").add({
            data: {
              ownerOpenid,
              startDate: rightStart,
              endDate: item.endDate,
              notes: notesBetween(item.notes, rightStart, item.endDate),
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          });
          return;
        }
        if (keepLeft) {
          await db.collection("periods").doc(item._id).update({
            data: { endDate: leftEnd, notes: notesBetween(item.notes, item.startDate, leftEnd), updatedAt: Date.now() },
          });
          return;
        }
        if (keepRight) {
          await db.collection("periods").doc(item._id).update({
            data: { startDate: rightStart, notes: notesBetween(item.notes, rightStart, item.endDate), updatedAt: Date.now() },
          });
          return;
        }
        await db.collection("periods").doc(item._id).remove();
      })
  );
}

function notesBetween(notes, start, end) {
  return (notes || []).filter((item) => item.date >= start && item.date <= end);
}

async function deletePeriod(openid, id) {
  if (!id) {
    throw new Error("缺少经期记录");
  }
  const current = await db.collection("periods").doc(id).get();
  if (!current.data) {
    throw new Error("找不到这段经期");
  }
  await assertPeriodEditor(openid, current.data.ownerOpenid);
  await db.collection("periods").doc(id).remove();
  return session(openid);
}

async function saveAnniversary(openid, event) {
  await ensureUser(openid);
  const calendar = event.calendar === "lunar" ? "lunar" : "solar";
  const month = clampNumber(event.month, 1, 12, 0);
  const day = clampNumber(event.day, 1, calendar === "lunar" ? 30 : 31, 0);
  const year = clampNumber(event.year, 1900, 2100, 0);
  if (!month || !day) {
    throw new Error("请填写月和日");
  }
  const title = String(event.title || "").trim().slice(0, 30);
  if (!title) {
    throw new Error("请填写纪念日名称");
  }
  const leap = calendar === "lunar" && event.leap === true && lunarLeapMonth(year) === month;
  const solarDate = year
    ? calendar === "lunar"
      ? lunarToSolar(year, month, day, leap)
      : solarOccurrence(year, month, day)
    : "";
  if (calendar === "lunar" && year && !solarDate) {
    throw new Error("这个农历日期不存在");
  }
  const data = {
    creatorOpenid: openid,
    title,
    calendar,
    month,
    day,
    year: year || 0,
    leap,
    solarDate,
    yearly: event.yearly !== false,
    visibility: readVisibility(event.visibility),
    remind: readRemind(event.remind),
    updatedAt: Date.now(),
  };
  if (event.id) {
    await assertOwner("anniversaries", event.id, openid);
    await db.collection("anniversaries").doc(event.id).update({ data: replaceFields(data) });
  } else {
    await db.collection("anniversaries").add({ data: { ...data, createdAt: Date.now() } });
  }
  return session(openid);
}

async function deleteAnniversary(openid, id) {
  await assertOwner("anniversaries", id, openid);
  await db.collection("anniversaries").doc(id).remove();
  return session(openid);
}

async function saveSchedule(openid, event) {
  await ensureUser(openid);
  const title = String(event.title || "").trim().slice(0, 30);
  if (!title) {
    throw new Error("请填写日程");
  }
  const data = {
    creatorOpenid: openid,
    title,
    date: parseDate(event.date),
    note: String(event.note || "").trim().slice(0, 100),
    visibility: readVisibility(event.visibility),
    remind: readRemind(event.remind),
    updatedAt: Date.now(),
  };
  if (event.id) {
    await assertOwner("schedules", event.id, openid);
    await db.collection("schedules").doc(event.id).update({ data: replaceFields(data) });
  } else {
    await db.collection("schedules").add({ data: { ...data, createdAt: Date.now() } });
  }
  return session(openid);
}

async function deleteSchedule(openid, id) {
  await assertOwner("schedules", id, openid);
  await db.collection("schedules").doc(id).remove();
  return session(openid);
}

function cleanPartnerTitle(title, partner) {
  const value = String(title || "");
  if (!PARTNER_ROLES.includes(value)) {
    return "";
  }
  if (partner && partner.gender === "male" && !MALE_ROLES.includes(value)) {
    return "";
  }
  if (partner && partner.gender === "female" && !FEMALE_ROLES.includes(value)) {
    return "";
  }
  return value;
}

async function saveBirthday(openid, event) {
  await ensureUser(openid);
  const calendar = event.calendar === "lunar" ? "lunar" : "solar";
  const month = clampNumber(event.month, 1, 12, 0);
  const day = clampNumber(event.day, 1, calendar === "lunar" ? 30 : 31, 0);
  const year = clampNumber(event.year, 1900, 2100, 0);
  if (!year || !month || !day) {
    throw new Error("请填写出生年份和日期");
  }
  const title = String(event.title || "").trim().slice(0, 30);
  if (!title) {
    throw new Error("请填写是谁的生日");
  }
  const leap = calendar === "lunar" && event.leap === true && lunarLeapMonth(year) === month;
  const solarDate = calendar === "lunar" ? lunarToSolar(year, month, day, leap) : solarOccurrence(year, month, day);
  if (!solarDate) {
    throw new Error("这个农历日期不存在");
  }
  const data = {
    creatorOpenid: openid,
    title,
    calendar,
    year,
    month,
    day,
    leap,
    solarDate,
    visibility: readVisibility(event.visibility),
    remind: readRemind(event.remind),
    updatedAt: Date.now(),
  };
  if (event.id) {
    await assertOwner("birthdays", event.id, openid);
    await db.collection("birthdays").doc(event.id).update({ data: replaceFields(data) });
  } else {
    await db.collection("birthdays").add({ data: { ...data, createdAt: Date.now() } });
  }
  return session(openid);
}

async function deleteBirthday(openid, id) {
  await assertOwner("birthdays", id, openid);
  await db.collection("birthdays").doc(id).remove();
  return session(openid);
}

async function saveWish(openid, event) {
  await ensureUser(openid);
  const title = String(event.title || "").trim().slice(0, 40);
  if (!title) {
    throw new Error("先写想要什么");
  }
  const targetDate = event.targetDate && /^\d{4}-\d{2}-\d{2}$/.test(event.targetDate) ? event.targetDate : "";
  const status = event.status === "done" ? "done" : event.status === "doing" ? "doing" : "idea";
  const data = {
    creatorOpenid: openid,
    title,
    targetDate,
    status,
    completedAt: status === "done" ? String(event.completedAt || todayShanghai()) : "",
    completionPhotoId: status === "done" ? String(event.completionPhotoId || "") : "",
    place: status === "done" ? String(event.place || "").trim().slice(0, 40) : "",
    visibility: readVisibility(event.visibility),
    updatedAt: Date.now(),
  };
  if (event.id) {
    await assertOwner("wishes", event.id, openid);
    await db.collection("wishes").doc(event.id).update({ data });
  } else {
    await db.collection("wishes").add({ data: { ...data, createdAt: Date.now() } });
  }
  return session(openid);
}

async function deleteWish(openid, id) {
  await assertOwner("wishes", id, openid);
  await db.collection("wishes").doc(id).remove();
  return session(openid);
}

const RECORD_COLLECTIONS = {
  anniversary: "anniversaries",
  birthday: "birthdays",
  schedule: "schedules",
  wish: "wishes",
};

/** 管理模式下批量删除。只能删自己创建的；对方的记录跳过并回报数量。 */
async function deleteRecords(openid, items) {
  const list = Array.isArray(items) ? items.slice(0, 100) : [];
  let deleted = 0;
  let skipped = 0;
  for (const item of list) {
    const kind = String((item && item.kind) || "");
    const id = String((item && item.id) || "");
    if (!id) {
      continue;
    }
    try {
      if (kind === "period") {
        const current = await db.collection("periods").doc(id).get();
        if (!current.data) {
          skipped += 1;
          continue;
        }
        await assertPeriodEditor(openid, current.data.ownerOpenid);
        await db.collection("periods").doc(id).remove();
      } else {
        const collection = RECORD_COLLECTIONS[kind];
        if (!collection) {
          skipped += 1;
          continue;
        }
        await assertOwner(collection, id, openid);
        await db.collection(collection).doc(id).remove();
      }
      deleted += 1;
    } catch (error) {
      skipped += 1;
    }
  }
  const result = await session(openid);
  return { ...result, deleted, skipped };
}

const DECISION_CATEGORIES = {
  eat: "吃什么",
  go: "去哪",
  do: "做什么",
  other: "一起决定",
};

function readDecisionOptions(value) {
  const list = Array.isArray(value) ? value : [];
  return list
    .map((item) => String(item || "").trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, 6)
    .map((text, index) => ({ id: `o${index + 1}`, text }));
}

async function saveDecision(openid, event) {
  await ensureUser(openid);
  const title = String(event.title || "").trim().slice(0, 30);
  if (!title) {
    throw new Error("先写要决定什么");
  }
  const options = readDecisionOptions(event.options);
  if (options.length < 2) {
    throw new Error("至少写两个选项");
  }
  const data = {
    creatorOpenid: openid,
    title,
    category: DECISION_CATEGORIES[event.category] ? event.category : "other",
    options,
    votes: {},
    result: null,
    state: "open",
    visibility: readVisibility(event.visibility),
    updatedAt: Date.now(),
  };
  if (event.id) {
    await assertOwner("decisions", event.id, openid);
    await db.collection("decisions").doc(event.id).update({ data: replaceFields(data) });
  } else {
    await db.collection("decisions").add({ data: { ...data, createdAt: Date.now() } });
  }
  return session(openid);
}

/** 创建者本人，或双方互为对象且这条决定对双方可见。 */
async function assertDecisionViewer(openid, doc) {
  if (doc.creatorOpenid === openid) {
    return;
  }
  const viewer = await ensureUser(openid);
  const creator = await findUser(doc.creatorOpenid);
  const shared = doc.visibility !== "self";
  if (!creator || !shared || !isMutual(viewer, creator)) {
    throw new Error("这个决定现在不开放");
  }
}

async function voteDecision(openid, event) {
  const id = String(event.id || "");
  const optionId = String(event.optionId || "");
  if (!id || !optionId) {
    throw new Error("缺少选项");
  }
  const current = await db.collection("decisions").doc(id).get();
  const doc = current.data;
  if (!doc) {
    throw new Error("找不到这个决定");
  }
  await assertDecisionViewer(openid, doc);
  if (doc.state === "done") {
    throw new Error("已经定下来了");
  }
  if (!(doc.options || []).some((item) => item.id === optionId)) {
    throw new Error("选项不存在");
  }
  const votes = Object.assign({}, doc.votes || {});
  votes[openid] = optionId;
  await db.collection("decisions").doc(id).update({ data: replaceFields({ votes, updatedAt: Date.now() }) });
  return session(openid);
}

async function finishDecision(openid, event) {
  const id = String(event.id || "");
  const mode = event.mode === "random" ? "random" : "vote";
  const current = await db.collection("decisions").doc(id).get();
  const doc = current.data;
  if (!doc) {
    throw new Error("找不到这个决定");
  }
  await assertDecisionViewer(openid, doc);
  if (doc.state === "done") {
    throw new Error("已经定下来了");
  }
  const options = doc.options || [];
  if (!options.length) {
    throw new Error("没有选项");
  }
  let picked = null;
  if (mode === "random") {
    picked = options[Math.floor(Math.random() * options.length)];
  } else {
    const votes = doc.votes || {};
    const counts = options.map((option) => ({
      option,
      count: Object.values(votes).filter((value) => value === option.id).length,
    }));
    const max = Math.max.apply(null, counts.map((item) => item.count));
    if (!max) {
      throw new Error("还没有人投票");
    }
    const top = counts.filter((item) => item.count === max).map((item) => item.option);
    picked = top[Math.floor(Math.random() * top.length)];
  }
  await db.collection("decisions").doc(id).update({
    data: replaceFields({
      state: "done",
      result: { optionId: picked.id, text: picked.text, mode },
      updatedAt: Date.now(),
    }),
  });
  const targets = await remindTargets(doc.creatorOpenid, doc.visibility);
  await pushTo(targets, "decision", { title: doc.title, result: picked.text, clock: shanghaiClock().slice(-5) });
  return session(openid);
}

async function deleteDecision(openid, id) {
  await assertOwner("decisions", id, openid);
  await db.collection("decisions").doc(id).remove();
  return session(openid);
}

/** 未到期只给标题和天数，正文连接口都不返回。 */
function capsuleView(item, openid) {
  const today = todayShanghai();
  const due = (item.openAt || "") <= today;
  return {
    id: item._id,
    title: item.title || "",
    openAt: item.openAt || "",
    visibility: item.visibility === "self" ? "self" : "both",
    mine: item.creatorOpenid === openid,
    due,
    opened: !!item.openedAt,
    daysLeft: due ? 0 : diffDays(today, item.openAt || today),
    content: due ? item.content || "" : "",
    remind: readRemind(item.remind),
  };
}

async function visibleCapsules(openid, partner, mutual) {
  const mine = await db.collection("capsules").where({ creatorOpenid: openid }).limit(100).get();
  let shared = [];
  if (mutual && partner) {
    const res = await db.collection("capsules").where({ creatorOpenid: partner.openid, visibility: "both" }).limit(100).get();
    shared = res.data;
  }
  return mine.data
    .concat(shared)
    .sort((left, right) => (left.openAt < right.openAt ? -1 : left.openAt > right.openAt ? 1 : 0))
    .map((item) => capsuleView(item, openid));
}

async function saveCapsule(openid, event) {
  await ensureUser(openid);
  const title = String(event.title || "").trim().slice(0, 30);
  if (!title) {
    throw new Error("先写个标题");
  }
  const content = String(event.content || "").trim().slice(0, 1000);
  const voiceFileID = String(event.voiceFileID || "").slice(0, 300);
  if (!content && !voiceFileID) {
    throw new Error("先写点内容或录一段语音再封存");
  }
  const openAt = parseDate(event.openAt);
  if (openAt < todayShanghai()) {
    throw new Error("开启日期不能是过去");
  }
  const data = {
    creatorOpenid: openid,
    title,
    content,
    openAt,
    voiceFileID,
    voiceDuration: clampNumber(event.voiceDuration, 0, 600, 0),
    visibility: readVisibility(event.visibility),
    remind: readRemind(event.remind),
    updatedAt: Date.now(),
  };
  if (event.id) {
    // 封好的胶囊不允许改标题、正文、开启日，连创建者也不行。
    throw new Error("封好的胶囊不能修改");
  }
  await db.collection("capsules").add({ data: { ...data, openedAt: 0, createdAt: Date.now() } });
  return session(openid);
}

async function openCapsule(openid, id) {
  if (!id) {
    throw new Error("缺少胶囊");
  }
  const current = await db.collection("capsules").doc(id).get();
  const doc = current.data;
  if (!doc) {
    throw new Error("找不到这个胶囊");
  }
  const mine = doc.creatorOpenid === openid;
  if (!mine) {
    const viewer = await ensureUser(openid);
    const creator = await findUser(doc.creatorOpenid);
    if (doc.visibility !== "both" || !isMutual(viewer, creator)) {
      throw new Error("这个胶囊现在打不开");
    }
  }
  if ((doc.openAt || "") > todayShanghai()) {
    throw new Error("还没到期");
  }
  if (!doc.openedAt) {
    await db.collection("capsules").doc(id).update({ data: { openedAt: Date.now() } });
  }
  let voiceUrl = "";
  if (doc.voiceFileID) {
    try {
      const urls = await cloud.getTempFileURL({ fileList: [doc.voiceFileID] });
      voiceUrl = (urls.fileList && urls.fileList[0] && urls.fileList[0].tempFileURL) || "";
    } catch (error) {
      voiceUrl = "";
    }
  }
  return { ok: true, content: doc.content || "", voiceFileID: doc.voiceFileID || "", voiceDuration: doc.voiceDuration || 0, voiceUrl };
}

async function deleteCapsule(openid, id) {
  if (!id) {
    throw new Error("缺少胶囊");
  }
  const current = await db.collection("capsules").doc(id).get();
  const doc = current.data;
  if (!doc) {
    throw new Error("找不到这个胶囊");
  }
  if (doc.creatorOpenid !== openid) {
    throw new Error("只能销毁自己封的胶囊");
  }
  if ((doc.openAt || "") > todayShanghai()) {
    throw new Error("还没到期，不能销毁");
  }
  await db.collection("capsules").doc(id).remove();
  if (doc.voiceFileID) {
    await removeCloudFiles([doc.voiceFileID]);
  }
  return session(openid);
}

const PERIOD_GROUPS = ["morning", "am", "pm", "evening"];
const GROUP_LIMIT = 8;
const GROUP_NAME_LIMIT = 6;
const GROUP_KEY_RE = /^[a-z][a-z0-9]{0,11}$/;
const PERIOD_LIMIT = 16;
const LESSON_LIMIT = 200;
const TONE_COUNT = 12;
const COLOR_LIMIT = 60;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 06:40 / 6:40 / 6：40 / 640 / 0640 都认，归一成 06:40；认不出返回空串。 */
function parseClock(text) {
  const raw = String(text || "")
    .trim()
    .replace(/[：.．]/g, ":");
  if (!raw) {
    return "";
  }
  if (TIME_RE.test(raw)) {
    return raw;
  }
  let hour;
  let minute;
  const colon = raw.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colon) {
    hour = Number(colon[1]);
    minute = Number(colon[2]);
  } else {
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 3 || digits.length > 4) {
      return "";
    }
    const padded = digits.padStart(4, "0");
    hour = Number(padded.slice(0, 2));
    minute = Number(padded.slice(2));
  }
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) {
    return "";
  }
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(hour)}:${pad(minute)}`;
}

/** 该日期所在周的周一。 */
function mondayOf(text) {
  const [year, month, day] = String(text || "").split("-").map(Number);
  if (!year || !month || !day) {
    return mondayOf(todayShanghai());
  }
  const date = new Date(year, month - 1, day);
  const shift = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - shift);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 1 = 周一 … 7 = 周日。 */
function weekdayOf(text) {
  const [year, month, day] = String(text || "").split("-").map(Number);
  const date = new Date(year, month - 1, day);
  const week = date.getDay();
  return week === 0 ? 7 : week;
}

/** 分组表：顺序就是课表页分组标题的顺序。内置四个 key 保持原样，老数据不用迁移。 */
function defaultGroups() {
  return [
    { key: "morning", name: "早自习" },
    { key: "am", name: "上午" },
    { key: "pm", name: "下午" },
    { key: "evening", name: "晚自习" },
  ];
}

/**
 * 归一分组表，并且保证「节次里用到的 key」一定在里面——否则那个分组在界面上会凭空消失。
 * 没被任何节次引用的分组也留着，用户可能刚建还没来得及用。
 */
function readGroups(value, periodSets) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  const seen = new Set();
  list.forEach((item) => {
    if (out.length >= GROUP_LIMIT) {
      return;
    }
    const key = String((item && item.key) || "").trim();
    const name = String((item && item.name) || "").trim().slice(0, GROUP_NAME_LIMIT);
    if (!GROUP_KEY_RE.test(key) || !name || seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push({ key, name });
  });
  const groups = out.length ? out : defaultGroups();
  groups.forEach((item) => seen.add(item.key));
  const fallback = new Map(defaultGroups().map((item) => [item.key, item.name]));
  (periodSets || []).forEach((set) => {
    (Array.isArray(set) ? set : []).forEach((item) => {
      const key = String((item && item.group) || "").trim();
      if (!GROUP_KEY_RE.test(key) || seen.has(key) || groups.length >= GROUP_LIMIT) {
        return;
      }
      seen.add(key);
      groups.push({ key, name: fallback.get(key) || `分组${groups.length + 1}` });
    });
  });
  return groups;
}

function readPeriods(value, groupKeys) {
  const list = Array.isArray(value) ? value.slice(0, PERIOD_LIMIT) : [];
  const allowed = groupKeys instanceof Set ? groupKeys : new Set(PERIOD_GROUPS);
  return list.map((item, index) => {
    const name = String((item && item.name) || "").trim().slice(0, 10);
    const group = String((item && item.group) || "").trim();
    return {
      name: name || `第${index + 1}节`,
      start: parseClock(item && item.start) || "08:00",
      end: parseClock(item && item.end) || "08:40",
      group: allowed.has(group) ? group : "am",
    };
  });
}

/** 周六日单独排的那一套。空数组表示跟随工作日。 */
function readWeekendPeriods(value, groupKeys) {
  return Array.isArray(value) && value.length ? readPeriods(value, groupKeys) : [];
}

/** 某一天用哪一套节次：周六日单独排过就用周末那套，否则和工作日一样。 */
function periodsForDay(timetable, day) {
  const weekend = (timetable && timetable.weekendPeriods) || [];
  return day >= 6 && weekend.length ? weekend : (timetable && timetable.periods) || [];
}

function readLessons(value, weekdayCount, weekendCount) {
  const list = Array.isArray(value) ? value.slice(0, LESSON_LIMIT) : [];
  const seen = new Set();
  const out = [];
  list.forEach((item) => {
    const day = Number(item && item.day);
    const period = Number(item && item.period);
    // 一个格子就一段文字：学生写科目、老师写班级，随用户。
    const text = String((item && item.text) || "")
      .trim()
      .slice(0, 20);
    if (!Number.isInteger(day) || day < 1 || day > 7) {
      return;
    }
    const limit = day >= 6 && weekendCount ? weekendCount : weekdayCount;
    if (!Number.isInteger(period) || period < 0 || period >= limit) {
      return;
    }
    if (!text) {
      return;
    }
    const slot = `${day}-${period}`;
    if (seen.has(slot)) {
      return;
    }
    seen.add(slot);
    // tone 是这一格单独指定的颜色序号；不填就跟着同文字的默认色走。
    const tone = Number(item && item.tone);
    if (Number.isInteger(tone) && tone >= 0 && tone < TONE_COUNT) {
      out.push({ day, period, text, tone });
    } else {
      out.push({ day, period, text });
    }
  });
  return out;
}

/** 文字 → 颜色序号。只留还在课表里的文字，删光那门课的映射就不留了。 */
function readColors(value, lessons) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const alive = new Set((lessons || []).map((item) => item.text));
  const out = {};
  Object.keys(raw)
    .slice(0, COLOR_LIMIT)
    .forEach((key) => {
      const text = String(key || "").trim().slice(0, 20);
      const tone = Number(raw[key]);
      if (!text || !alive.has(text)) {
        return;
      }
      if (Number.isInteger(tone) && tone >= 0 && tone < TONE_COUNT) {
        out[text] = tone;
      }
    });
  return out;
}

function readHomeCycle(value) {
  const raw = value && typeof value === "object" ? value : {};
  const everyWeeks = clampNumber(raw.everyWeeks, 2, 8, 2);
  return {
    enabled: raw.enabled === true,
    everyWeeks,
    homeIndex: clampNumber(raw.homeIndex, 1, everyWeeks, everyWeeks),
    anchor: mondayOf(raw.anchor || todayShanghai()),
  };
}

function readWeekStates(value) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  Object.keys(raw)
    .slice(0, 60)
    .forEach((key) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
        return;
      }
      const state = raw[key] === "home" ? "home" : raw[key] === "class" ? "class" : "";
      if (state) {
        out[mondayOf(key)] = state;
      }
    });
  return out;
}

/** 某一周是上课还是回家：手动覆盖 > 轮换推导 > 默认上课。 */
function weekStateOf(timetable, monday) {
  if (!timetable) {
    return "class";
  }
  const override = (timetable.weekStates || {})[monday];
  if (override) {
    return override;
  }
  const cycle = timetable.homeCycle || {};
  if (!cycle.enabled) {
    return "class";
  }
  const span = clampNumber(cycle.everyWeeks, 2, 8, 2);
  const passed = Math.round(diffDays(cycle.anchor || monday, monday) / 7);
  const index = (((passed % span) + span) % span) + 1;
  return index === clampNumber(cycle.homeIndex, 1, span, span) ? "home" : "class";
}

/** 谁能看：self 只有自己，both 双方互相可见（默认）。 */
function readVisibility(value) {
  return value === "self" ? "self" : "both";
}

function publicTimetable(doc) {
  const lessons = (doc.lessons || []).map((item) => {
    const lesson = { day: item.day, period: item.period, text: item.text || "" };
    if (Number.isInteger(item.tone) && item.tone >= 0 && item.tone < TONE_COUNT) {
      lesson.tone = item.tone;
    }
    return lesson;
  });
  return {
    ownerOpenid: doc.ownerOpenid,
    visibility: readVisibility(doc.visibility),
    groups: readGroups(doc.groups, [doc.periods, doc.weekendPeriods]),
    periods: doc.periods || [],
    weekendPeriods: doc.weekendPeriods || [],
    lessons,
    colors: readColors(doc.colors, lessons),
    homeCycle: readHomeCycle(doc.homeCycle),
    weekStates: readWeekStates(doc.weekStates),
    updatedAt: doc.updatedAt || 0,
  };
}

/**
 * 自己能读能改的那些课表：永远有自己的，再加上「设成双方可见」的对象的。
 * 对方设成「仅自己」时不会出现在这里，所以看也看不到、改也改不到。
 */
async function timetableOwners(openid) {
  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  const owners = [user.openid];
  if (isMutual(user, partner)) {
    const theirs = await findTimetable(partner.openid);
    if (theirs && readVisibility(theirs.visibility) === "both") {
      owners.push(partner.openid);
    }
  }
  return { owners, mutual: owners.length > 1 };
}

async function findTimetable(ownerOpenid) {
  if (!ownerOpenid) {
    return null;
  }
  const res = await db.collection("timetables").where({ ownerOpenid }).limit(1).get();
  return res.data[0] || null;
}

async function getTimetable(openid, event) {
  const { owners } = await timetableOwners(openid);
  let doc = null;
  if (event && event.ownerOpenid && owners.includes(event.ownerOpenid)) {
    doc = await findTimetable(event.ownerOpenid);
  }
  for (const owner of owners) {
    if (doc) {
      break;
    }
    doc = await findTimetable(owner);
  }
  const monday = mondayOf(todayShanghai());
  if (!doc) {
    return { ok: true, timetable: null, weekMonday: monday, state: "class", mine: true };
  }
  const timetable = publicTimetable(doc);
  return {
    ok: true,
    timetable,
    weekMonday: monday,
    state: weekStateOf(timetable, monday),
    mine: doc.ownerOpenid === openid,
  };
}

async function saveTimetable(openid, event) {
  const { owners } = await timetableOwners(openid);
  const ownerOpenid = owners.includes(event.ownerOpenid) ? event.ownerOpenid : openid;
  const groups = readGroups(event.groups, [event.periods, event.weekendPeriods]);
  const groupKeys = new Set(groups.map((item) => item.key));
  const periods = readPeriods(event.periods, groupKeys);
  if (!periods.length) {
    throw new Error("先加一节");
  }
  const weekendPeriods = readWeekendPeriods(event.weekendPeriods, groupKeys);
  const lessons = readLessons(event.lessons, periods.length, weekendPeriods.length);
  const data = {
    ownerOpenid,
    visibility: readVisibility(event.visibility),
    groups,
    periods,
    weekendPeriods,
    lessons,
    colors: readColors(event.colors, lessons),
    homeCycle: readHomeCycle(event.homeCycle),
    weekStates: readWeekStates(event.weekStates),
    updatedAt: Date.now(),
  };
  const current = await findTimetable(ownerOpenid);
  if (current) {
    await db.collection("timetables").doc(current._id).update({ data: replaceFields(data) });
  } else {
    await db.collection("timetables").add({ data: { ...data, createdAt: Date.now() } });
  }
  return getTimetable(openid, { ownerOpenid });
}

/** 某天的课，按那一天的节次顺序展开，空节不返回。周六日可能和工作日不是同一套节次。 */
function dayLessons(timetable, day) {
  const lessons = [];
  periodsForDay(timetable, day).forEach((period, index) => {
    const found = timetable.lessons.find((item) => item.day === day && item.period === index);
    if (!found) {
      return;
    }
    lessons.push({
      period: index,
      name: period.name,
      start: period.start,
      end: period.end,
      group: period.group,
      text: found.text || "",
    });
  });
  return lessons;
}

/** 首页卡片用：现在是哪一节、还剩几节、明天第一节。 */
async function timetableBrief(openid) {
  const { owners } = await timetableOwners(openid);
  let doc = null;
  for (const owner of owners) {
    if (doc) {
      break;
    }
    doc = await findTimetable(owner);
  }
  if (!doc) {
    return { ok: true, built: false };
  }
  const timetable = publicTimetable(doc);
  const stamp = shanghaiClock();
  const today = stamp.slice(0, 10);
  const clock = stamp.slice(-5);
  const monday = mondayOf(today);
  const state = weekStateOf(timetable, monday);
  const homeWeek = state === "home";
  const base = { ok: true, built: true, ownerOpenid: doc.ownerOpenid, state, homeWeek, today, clock };
  const weekday = weekdayOf(today);
  // 回家周只停周六日：周一到周五照常上课，所以这里不再整周跳过
  if (homeWeek && weekday >= 6) {
    return { ...base, weekendHome: true, count: 0, remain: 0, preview: [] };
  }
  const todayLessons = dayLessons(timetable, weekday);
  const current = todayLessons.find((item) => item.start <= clock && item.end >= clock) || null;
  const next = todayLessons.find((item) => item.start > clock) || null;
  const remain = todayLessons.filter((item) => item.end >= clock).length;
  const after = current ? current.start : clock;
  const preview = todayLessons
    .filter((item) => item.start > after)
    .slice(0, 2)
    .map((item) => ({ start: item.start, text: item.text }));

  let tomorrowFirst = null;
  const tomorrow = addDays(today, 1);
  const tomorrowWeekday = weekdayOf(tomorrow);
  const tomorrowHome = weekStateOf(timetable, mondayOf(tomorrow)) === "home";
  // 明天是周末且这周回家，或者明天本来就放假，都不算「明天第一节」
  if (!(tomorrowHome && tomorrowWeekday >= 6)) {
    const list = dayLessons(timetable, tomorrowWeekday);
    if (list.length) {
      tomorrowFirst = { start: list[0].start, text: list[0].text };
    }
  }
  return { ...base, current, next, remain, preview, tomorrowFirst, count: todayLessons.length };
}

/* ---------------- 法定节假日 ----------------
 * 节假日是项目里唯一会过期、又没有官方接口的数据：国务院每年 11 月才公布下一年安排。
 * 所以云端每周按顺序试三个源，抓到就写 holidays 集合；抓不到就静默跳过，
 * 前端还有一份内置表兜底，绝不会变成没数据。
 */

const HOLIDAY_SOURCES = [
  (year) => `https://timor.tech/api/holiday/year/${year}`,
  (year) => `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
  (year) => `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`,
];
const HOLIDAY_SYNC_DAYS = 7;
const DATE_TEXT_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 带超时的纯文本 GET，失败返回 null。 */
function fetchText(url, timeout = 5000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (!done) {
        done = true;
        resolve(value);
      }
    };
    try {
      const req = https.request(
        url,
        { method: "GET", timeout, headers: { "User-Agent": "ydsglog/1.0" } },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            finish(null);
            return;
          }
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            body += chunk;
            if (body.length > 1024 * 1024) {
              req.destroy();
              finish(null);
            }
          });
          res.on("end", () => finish(body));
        },
      );
      req.on("timeout", () => {
        req.destroy();
        finish(null);
      });
      req.on("error", () => finish(null));
      req.end();
    } catch (error) {
      finish(null);
    }
  });
}

async function fetchJson(url) {
  const text = await fetchText(url);
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

/** 春节那几天的 name 是「除夕 / 初一 / 初二…」，统一归到春节。 */
function normalizeHolidayName(name, isOffDay, target) {
  if (!isOffDay) {
    const base = String(target || name || "").replace(/[前后]补班$/, "").trim();
    return (base || "调休").slice(0, 10);
  }
  const text = String(name || "").trim();
  if (/^(除夕|小年|大年三十|初[一二三四五六七八九十]+)$/.test(text)) {
    return "春节";
  }
  return text.slice(0, 10);
}

/** timor.tech：{ code: 0, holiday: { "01-01": { holiday, name, date, target } } } */
function normalizeTimor(payload, year) {
  if (!payload || payload.code !== 0) {
    return null;
  }
  const table = payload.holiday;
  if (!table || typeof table !== "object" || Array.isArray(table)) {
    return null;
  }
  const days = [];
  Object.keys(table).forEach((key) => {
    const item = table[key];
    if (!item || typeof item !== "object") {
      return;
    }
    const date = String(item.date || "");
    if (!DATE_TEXT_RE.test(date) || date.slice(0, 4) !== String(year)) {
      return;
    }
    if (typeof item.holiday !== "boolean") {
      return;
    }
    const isOffDay = item.holiday === true;
    days.push({
      date,
      name: normalizeHolidayName(item.name, isOffDay, item.target),
      isOffDay,
    });
  });
  return days.length ? days : null;
}

/** holiday-cn：{ year, papers, days: [{ date, name, isOffDay }] } */
function normalizeHolidayCn(payload, year) {
  if (!payload || Number(payload.year) !== Number(year) || !Array.isArray(payload.days)) {
    return null;
  }
  const days = [];
  payload.days.forEach((item) => {
    if (!item || typeof item !== "object") {
      return;
    }
    const date = String(item.date || "");
    if (!DATE_TEXT_RE.test(date) || date.slice(0, 4) !== String(year)) {
      return;
    }
    if (typeof item.isOffDay !== "boolean") {
      return;
    }
    const name = normalizeHolidayName(item.name, item.isOffDay);
    if (!name) {
      return;
    }
    days.push({ date, name, isOffDay: item.isOffDay });
  });
  return days.length ? days : null;
}

/** 校验并去重排序。任何一条关键字段不对就整年丢弃，宁可用内置也不用半份坏数据。 */
function validateDays(days, year) {
  if (!Array.isArray(days) || !days.length) {
    return null;
  }
  const seen = new Set();
  const out = [];
  for (let index = 0; index < days.length; index += 1) {
    const item = days[index];
    if (!item || !DATE_TEXT_RE.test(item.date) || item.date.slice(0, 4) !== String(year)) {
      return null;
    }
    if (typeof item.isOffDay !== "boolean") {
      return null;
    }
    const name = String(item.name || "").trim();
    if (!name || name.length > 10) {
      return null;
    }
    if (!seen.has(item.date)) {
      seen.add(item.date);
      out.push({ date: item.date, name, isOffDay: item.isOffDay });
    }
  }
  out.sort((left, right) => (left.date < right.date ? -1 : 1));
  return out;
}

async function readHolidayMeta() {
  const res = await db.collection("holidays").where({ kind: "meta" }).limit(1).get();
  return res.data[0] || null;
}

async function findHolidayYear(year) {
  const res = await db.collection("holidays").where({ kind: "year", year: Number(year) }).limit(1).get();
  return res.data[0] || null;
}

async function saveHolidayMeta(patch) {
  const current = await readHolidayMeta();
  const data = { kind: "meta", ...patch, updatedAt: Date.now() };
  if (current) {
    await db.collection("holidays").doc(current._id).update({ data });
  } else {
    await db.collection("holidays").add({ data });
  }
}

/** 抓一年：三个源按顺序试，成功即止。 */
async function fetchHolidayYear(year) {
  for (let index = 0; index < HOLIDAY_SOURCES.length; index += 1) {
    const url = HOLIDAY_SOURCES[index](year);
    const payload = await fetchJson(url);
    if (!payload) {
      continue;
    }
    const parsed = normalizeTimor(payload, year) || normalizeHolidayCn(payload, year);
    const days = validateDays(parsed, year);
    if (days && days.length) {
      return { days, source: url };
    }
  }
  return null;
}

/**
 * 同步今年和明年的放假安排。
 * 不带 force 时 7 天内只跑一次；库里已经有该年数据就跳过（不重复抓、不覆盖）。
 */
async function syncHolidays(options) {
  const force = !!(options && options.force);
  const meta = await readHolidayMeta();
  const now = Date.now();
  if (!force && meta && meta.lastAttemptAt && now - meta.lastAttemptAt < HOLIDAY_SYNC_DAYS * 86400000) {
    return { ok: true, skipped: true, years: meta.syncedYears || [], meta };
  }
  const thisYear = new Date().getFullYear();
  const wanted = [thisYear, thisYear + 1];
  const synced = [];
  const errors = [];
  for (let index = 0; index < wanted.length; index += 1) {
    const year = wanted[index];
    const existing = await findHolidayYear(year);
    if (existing && Array.isArray(existing.days) && existing.days.length) {
      synced.push(year);
      continue;
    }
    const fetched = await fetchHolidayYear(year);
    if (!fetched) {
      errors.push(`${year} 抓不到`);
      continue;
    }
    await db.collection("holidays").add({
      data: {
        kind: "year",
        year,
        days: fetched.days,
        source: fetched.source,
        fetchedAt: now,
      },
    });
    synced.push(year);
  }
  const patch = {
    lastAttemptAt: now,
    syncedYears: synced,
    lastError: errors.join("；"),
  };
  if (synced.length) {
    patch.lastSuccessAt = now;
  }
  await saveHolidayMeta(patch);
  return { ok: true, skipped: false, years: synced, errors, meta: patch };
}

/** 前端取云端那份。读不到就返回空，前端继续用内置表。 */
async function getHolidays() {
  try {
    const res = await db.collection("holidays").where({ kind: "year" }).limit(20).get();
    const years = {};
    (res.data || []).forEach((doc) => {
      if (doc && doc.year && Array.isArray(doc.days) && doc.days.length) {
        years[String(doc.year)] = { days: doc.days, source: doc.source || "" };
      }
    });
    const meta = await readHolidayMeta();
    return {
      ok: true,
      years,
      meta: meta
        ? { lastAttemptAt: meta.lastAttemptAt || 0, lastSuccessAt: meta.lastSuccessAt || 0, lastError: meta.lastError || "" }
        : null,
    };
  } catch (error) {
    console.warn("读取节假日失败", error);
    return { ok: true, years: {}, meta: null };
  }
}

/** 分批删除，避免一次查太多。 */
async function removeWhere(collection, where, max = 1000) {
  let removed = 0;
  while (removed < max) {
    const found = await db.collection(collection).where(where).limit(100).get();
    if (!found.data.length) {
      break;
    }
    await Promise.all(found.data.map((item) => db.collection(collection).doc(item._id).remove().catch(() => {})));
    removed += found.data.length;
    if (found.data.length < 100) {
      break;
    }
  }
  return removed;
}

/** 云存储单次最多删 50 个，超出的分批。 */
async function removeCloudFiles(fileIDs) {
  const list = Array.from(new Set((fileIDs || []).filter(Boolean)));
  for (let index = 0; index < list.length; index += 50) {
    try {
      await cloud.deleteFile({ fileList: list.slice(index, index + 50) });
    } catch (error) {
      console.warn("删除云文件失败", error);
    }
  }
  return list.length;
}

function photoFileIDs(doc) {
  const versions = (doc && doc.versions) || {};
  return ["thumb", "preview", "main", "playback", "original", "cover"]
    .map((key) => versions[key] && versions[key].fileID)
    .filter(Boolean);
}

/** 删自己的媒体前先收好云文件，再删记录。 */
async function removeOwnedMedia(collection, where, pickFiles, max = 1000) {
  let removed = 0;
  while (removed < max) {
    const found = await db.collection(collection).where(where).limit(50).get();
    if (!found.data.length) {
      break;
    }
    const files = [];
    found.data.forEach((doc) => pickFiles(doc, files));
    await removeCloudFiles(files);
    await Promise.all(found.data.map((item) => db.collection(collection).doc(item._id).remove().catch(() => {})));
    removed += found.data.length;
    if (found.data.length < 50) {
      break;
    }
  }
  return removed;
}

/** 清空自己的记录和留言。对象关系、昵称和经期设置保留。 */
async function clearMyData(openid) {
  await ensureUser(openid);
  await removeOwnedMedia("photos", { creatorOpenid: openid }, (doc, files) => {
    photoFileIDs(doc).forEach((id) => files.push(id));
  });
  await removeWhere("albums", { creatorOpenid: openid });
  await removeOwnedMedia("trips", { creatorOpenid: openid }, (doc, files) => {
    if (doc.coverFileID) files.push(doc.coverFileID);
  });
  await removeOwnedMedia("footprints", { creatorOpenid: openid }, (doc, files) => {
    if (doc.coverFileID) files.push(doc.coverFileID);
    if (doc.voiceFileID) files.push(doc.voiceFileID);
  });
  await removeOwnedMedia("voices", { creatorOpenid: openid }, (doc, files) => {
    if (doc.fileID) files.push(doc.fileID);
  });
  await removeOwnedMedia("capsules", { creatorOpenid: openid }, (doc, files) => {
    if (doc.voiceFileID) files.push(doc.voiceFileID);
  });
  await removeWhere("periods", { ownerOpenid: openid });
  await removeWhere("anniversaries", { creatorOpenid: openid });
  await removeWhere("birthdays", { creatorOpenid: openid });
  await removeWhere("schedules", { creatorOpenid: openid });
  await removeWhere("wishes", { creatorOpenid: openid });
  await removeWhere("decisions", { creatorOpenid: openid });
  await removeWhere("timetables", { ownerOpenid: openid });
  await removeWhere("notes", { fromOpenid: openid });
  await removeWhere("readings", { openid });
  await removeWhere("asks", { openid });
  await removeWhere("memories", { openid });
  return session(openid);
}

async function assertOwner(collection, id, openid) {
  if (!id) {
    throw new Error("缺少记录");
  }
  const current = await db.collection(collection).doc(id).get();
  if (!current.data || current.data.creatorOpenid !== openid) {
    throw new Error("只能修改自己创建的记录");
  }
}

function decodeBody(buffer, encoding) {
  const kind = String(encoding || "");
  if (kind.includes("gzip") || (buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b)) {
    return zlib.gunzipSync(buffer);
  }
  if (kind.includes("deflate")) {
    return zlib.inflateSync(buffer);
  }
  return buffer;
}

function httpGet(url, headers) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      headers: Object.assign({ "Accept-Encoding": "identity" }, headers || {}),
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        if (res.statusCode === 401) {
          reject(new Error("天气服务暂时不可用"));
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error("天气服务暂时不可用"));
          return;
        }
        try {
          const text = decodeBody(Buffer.concat(chunks), res.headers["content-encoding"]).toString("utf8");
          resolve(JSON.parse(text));
        } catch (error) {
          reject(new Error("天气服务暂时不可用"));
        }
      });
    });
    request.setTimeout(8000, () => {
      request.destroy();
      reject(new Error("天气服务暂时不可用"));
    });
    request.on("error", () => reject(new Error("天气服务暂时不可用")));
  });
}

let weatherToken = { value: "", exp: 0 };

function qweatherConfig() {
  let secret = {};
  try {
    secret = require("./secret");
  } catch (error) {
    secret = {};
  }
  const host = String(process.env.QWEATHER_API_HOST || secret.QWEATHER_API_HOST || "")
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  return {
    host,
    kid: process.env.QWEATHER_KID || secret.QWEATHER_KID || "",
    sub: process.env.QWEATHER_SUB || secret.QWEATHER_SUB || "",
    iss: process.env.QWEATHER_ISS || secret.QWEATHER_ISS || "",
    privateKey: process.env.QWEATHER_PRIVATE_KEY || secret.QWEATHER_PRIVATE_KEY || "",
  };
}

function base64url(value) {
  return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function signWeatherToken(config) {
  const now = Math.floor(Date.now() / 1000);
  if (weatherToken.value && weatherToken.exp - 60 > now) {
    return weatherToken.value;
  }
  const header = base64url(JSON.stringify({ alg: "EdDSA", kid: config.kid }));
  const iat = now - 30;
  const exp = iat + 3600;
  const payload = base64url(JSON.stringify({ iss: config.iss, sub: config.sub, iat, exp }));
  const unsigned = `${header}.${payload}`;
  const key = crypto.createPrivateKey(config.privateKey);
  const signature = crypto.sign(null, Buffer.from(unsigned), key);
  weatherToken = { value: `${unsigned}.${base64url(signature)}`, exp };
  return weatherToken.value;
}

function weatherKindFromIcon(icon) {
  const code = Number(icon);
  if (code === 302 || code === 303 || code === 304) return "storm";
  if (code === 100 || code === 150) return "sun";
  if (code >= 101 && code <= 104) return "cloud";
  if (code >= 400 && code <= 499) return "snow";
  if (code >= 500 && code <= 515) return "fog";
  if (code >= 300 && code <= 399) return "rain";
  return "cloud";
}

function clothing(temp) {
  if (temp >= 28) return "适合短袖";
  if (temp >= 22) return "可以穿薄外套";
  if (temp >= 15) return "建议穿外套";
  if (temp >= 8) return "建议穿厚外套";
  return "注意保暖";
}

async function qweatherGet(config, path, query) {
  const pairs = Object.keys(query).map((name) => `${name}=${encodeURIComponent(query[name])}`);
  const token = signWeatherToken(config);
  const data = await httpGet(`https://${config.host}${path}?${pairs.join("&")}`, {
    Authorization: `Bearer ${token}`,
  });
  if (!data || String(data.code) !== "200") {
    throw new Error("天气服务暂时不可用");
  }
  return data;
}

function scaleOf(value) {
  const nums = String(value || "").match(/\d+/g);
  if (!nums || !nums.length) return 0;
  return Math.max.apply(null, nums.map((item) => Number(item)));
}

function shanghaiHour(value) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(value === undefined ? Date.now() : value));
  const hour = parts.find((item) => item.type === "hour");
  return Number(hour && hour.value);
}

function shanghaiMinute(value) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    minute: "numeric",
  }).formatToParts(new Date(value === undefined ? Date.now() : value));
  const minute = parts.find((item) => item.type === "minute");
  return Number(minute && minute.value);
}

function hourWords(hour) {
  const name = ["十二", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十", "十一"][hour % 12];
  if (hour === 0) return { short: "凌晨", around: "凌晨前后" };
  if (hour === 12) return { short: "中午", around: "中午前后" };
  if (hour < 5) return { short: `凌晨${name}点`, around: `凌晨${name}点前后` };
  if (hour < 11) return { short: `上午${name}点`, around: `上午${name}点前后` };
  if (hour < 18) return { short: `下午${name}点`, around: `下午${name}点前后` };
  return { short: `晚上${name}点`, around: `晚上${name}点前后` };
}

function isRainy(item) {
  return /雨|雪/.test(String(item.text || "")) || Number(item.precip) >= 0.1;
}

function buildOutlook(hourly, now) {
  const currentHour = shanghaiHour(Date.now());
  const nowScale = scaleOf(now.windScale);
  const nowTemp = Math.round(Number(now.temp));
  const nowRain = /雨|雪/.test(String(now.text || ""));
  const rows = (hourly || []).map((item) => ({
    hour: shanghaiHour(item.fxTime),
    time: new Date(item.fxTime).getTime(),
    temp: Math.round(Number(item.temp)),
    text: item.text || "",
    kind: weatherKindFromIcon(item.icon),
    scale: scaleOf(item.windScale),
    rainy: isRainy(item),
  })).filter((item) => Number.isFinite(item.temp) && Number.isFinite(item.hour) && item.time >= Date.now() - 60 * 60 * 1000);

  const today = [];
  rows.forEach((item) => {
    if (today.length >= 8) return;
    if (item.time > Date.now() + 16 * 60 * 60 * 1000) return;
    today.push(item);
  });

  let rain = null;
  let wind = null;
  let cool = null;
  let hot = null;
  today.forEach((item) => {
    if (item.time <= Date.now()) return;
    if (!rain && item.rainy && !nowRain) rain = item;
    if (!wind && item.scale >= nowScale + 2 && item.scale >= 4) wind = item;
    if (!cool && item.temp <= nowTemp - 4) cool = item;
    if (!hot && item.temp >= nowTemp + 4) hot = item;
  });

  const hints = [];
  if (rain && wind && Math.abs(rain.time - wind.time) <= 2 * 60 * 60 * 1000) {
    hints.push(`${hourWords(rain.hour).around}又下雨又起风，伞和外套都带上`);
  } else {
    if (rain) hints.push(`${hourWords(rain.hour).around}会落雨，出门把伞带上`);
    if (wind && hints.length < 2) hints.push(`${hourWords(wind.hour).around}风会大一档，围巾戴上`);
  }
  if (hints.length < 2 && cool) hints.push(`${hourWords(cool.hour).around}会凉下来，外套多备一件`);
  if (hints.length < 2 && hot && !cool) hints.push(`${hourWords(hot.hour).around}会热一些，记得喝水`);

  const hours = today.map((item) => ({
    label: item.hour === currentHour ? "现在" : hourWords(item.hour).short,
    hour: item.hour,
    temp: item.temp,
    kind: item.kind,
    mark: item.rainy || (item.scale >= nowScale + 2 && item.scale >= 4),
  }));
  return { hints: hints.slice(0, 2), hours };
}

function point(lng, lat) {
  return `${Number(lng).toFixed(2)},${Number(lat).toFixed(2)}`;
}

async function fetchSky(config, lng, lat) {
  const location = point(lng, lat);
  const [nowRes, dailyRes, hourRes] = await Promise.all([
    qweatherGet(config, "/v7/weather/now", { location }),
    qweatherGet(config, "/v7/weather/3d", { location }),
    qweatherGet(config, "/v7/weather/24h", { location }).catch(() => ({ hourly: [] })),
  ]);
  const now = nowRes.now || {};
  const daily = (dailyRes.daily && dailyRes.daily[0]) || {};
  const temp = Math.round(Number(now.temp));
  if (!Number.isFinite(temp)) {
    throw new Error("天气服务暂时不可用");
  }
  const tempMax = Math.round(Number(daily.tempMax));
  const tempMin = Math.round(Number(daily.tempMin));
  const feelsLike = Math.round(Number(now.feelsLike));
  const humidity = Math.round(Number(now.humidity));
  const wind = Number(now.windSpeed);
  const text = String(now.text || "天气变化");
  const outlook = buildOutlook(hourRes.hourly, now);
  const windText = [now.windDir, now.windScale ? `${now.windScale}级` : ""].filter(Boolean).join(" ");
  return {
    temp,
    tempMax: Number.isFinite(tempMax) ? tempMax : temp,
    tempMin: Number.isFinite(tempMin) ? tempMin : temp,
    feelsLike: Number.isFinite(feelsLike) ? feelsLike : "",
    humidity: Number.isFinite(humidity) ? humidity : "",
    windText,
    text,
    kind: weatherKindFromIcon(now.icon),
    windy: Number.isFinite(wind) && wind >= 29,
    heavy: /大雨|暴雨/.test(text),
    hints: outlook.hints,
    hours: outlook.hours,
    sunrise: daily.sunrise || "",
    sunset: daily.sunset || "",
    moonPhase: daily.moonPhase || "",
    moonrise: daily.moonrise || "",
    moonset: daily.moonset || "",
  };
}

async function cityFromCoords(config, lng, lat) {
  try {
    const data = await qweatherGet(config, "/geo/v2/city/lookup", { location: point(lng, lat), number: "1" });
    const item = data.location && data.location[0];
    return (item && (item.name || item.adm2)) || "当前位置";
  } catch (error) {
    return "当前位置";
  }
}

async function locatePlace(config, place) {
  const parts = String(place || "").split(/\s+/).filter(Boolean);
  const raw = parts[parts.length - 1] || place;
  const name = raw.replace(/(特别行政区|自治区|省|市|区|县)$/, "") || raw;
  const adm = parts.length >= 2 ? parts[parts.length - 2].replace(/(市|省|自治区|特别行政区)$/, "") : "";
  const query = { location: name, number: "1" };
  if (adm) query.adm = adm;
  const data = await qweatherGet(config, "/geo/v2/city/lookup", query);
  const item = data.location && data.location[0];
  if (!item) {
    throw new Error("没有找到这个城市");
  }
  return {
    lat: Number(item.lat),
    lng: Number(item.lon),
    place: item.name || name,
  };
}

/** 小程序不直接访问外网。坐标只用来查天气，不写入数据库。先拿气温，城市名失败不影响气温。 */
async function weather(event) {
  const config = qweatherConfig();
  if (!config.host || !config.kid || !config.sub || !config.iss) {
    throw new Error("天气服务暂时不可用");
  }
  if (!String(config.privateKey || "").includes("BEGIN PRIVATE KEY")) {
    throw new Error("天气服务暂时不可用");
  }
  let lat = Number(event.latitude);
  let lng = Number(event.longitude);
  let place = String(event.place || "").trim();
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    if (!place) {
      throw new Error("没有拿到位置");
    }
    const found = await locatePlace(config, place);
    lat = found.lat;
    lng = found.lng;
    place = found.place;
    const sky = await fetchSky(config, lng, lat);
    return { ok: true, ...sky, place, clothing: clothing(sky.temp) };
  }
  const [sky, city] = await Promise.all([
    fetchSky(config, lng, lat),
    cityFromCoords(config, lng, lat),
  ]);
  return { ok: true, ...sky, place: city || "当前位置", clothing: clothing(sky.temp) };
}

async function mutualPair(openid) {
  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  if (!isMutual(user, partner)) {
    return null;
  }
  return { user, partner };
}

/** 留言在首页展示的时长。过了这个时间只留写留言入口，不再显示内容。 */
const NOTE_TTL = 24 * 60 * 60 * 1000;

/**
 * 我和对方之间最近的那条留言。
 * 正常走数据库排序；万一某个环境拒绝带 orderBy 的复合查询，就退回逐条取再排序。
 */
async function latestNoteBetween(toOpenid, fromOpenid) {
  const base = () => db.collection("notes").where({ toOpenid, fromOpenid });
  try {
    const found = await base().orderBy("createdAt", "desc").limit(1).get();
    return found.data[0] || null;
  } catch (error) {
    console.warn("留言排序查询退回内存排序", error);
    const found = await base().limit(50).get();
    return (found.data || []).slice().sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0))[0] || null;
  }
}

/**
 * 对方留给我的最新一条留言。
 * 留言按条追加，不覆盖历史；首页只看最新一条，且只展示 24 小时以内的话。
 * @param {string} openid 当前用户
 * @returns {Promise<object>} visible 是否展示内容、hasNote 是否有过留言、expiresInMs 距收起还有多久
 */
async function partnerNote(openid) {
  const pair = await mutualPair(openid);
  if (!pair) {
    return { ok: true, visible: false, hasNote: false, text: "", fromName: "TA", createdAt: 0, expiresInMs: 0 };
  }
  const fromName = pair.partner.nickName || "TA";
  const note = await latestNoteBetween(openid, pair.partner.openid);
  const createdAt = (note && (note.createdAt || note.updatedAt)) || 0;
  // 用剩余时长而不是绝对时间比较，手机时钟不准也不会提前收起
  const left = createdAt ? createdAt + NOTE_TTL - Date.now() : 0;
  const fresh = !!(note && note.text && left > 0);
  return {
    ok: true,
    visible: fresh,
    hasNote: !!note,
    text: fresh ? String(note.text) : "",
    fromName,
    createdAt,
    expiresInMs: fresh ? left : 0,
  };
}

/**
 * 订阅消息模板。7 个场景各自独立，一个模板只讲一件事。
 *
 * 模板 ID 与关键词有两种来源，自动优先：
 * 1) 自动（推荐）：云函数通过云调用直接读「我的模板」（subscribeMessage.getTemplateList），
 *    连同关键词真实的 key（thing1 / time6 / time9 …）一起拿到，不用手抄，也不用配 AppSecret，
 *    后台换了模板也能自己跟上。
 * 2) 手动：SUBSCRIBE_TEMPLATES={"schedule":{"id":"模板ID","fields":["thing1","time6"]}}
 *    只写 id 时关键词会按后台真实模板自动补；写了 fields 就必须和模板里关键词的顺序一致。
 *    微信要求模板里每个关键词都传值，少一个就是 47003。
 *
 * 下面 TEMPLATES 里的 fields 只是手动配置且拿不到真实模板时的兜底。
 */
const TEMPLATES = [
  { key: "schedule", name: "日程提醒", fields: ["thing1", "thing2", "date3", "thing4"] },
  { key: "note", name: "留言提醒", fields: ["thing1", "thing2", "time3"] },
  { key: "period", name: "经期提醒", fields: ["date1", "number2", "thing3", "date4"] },
  { key: "birthday", name: "生日提醒", fields: ["thing1", "date2", "number3", "thing4"] },
  { key: "anniversary", name: "纪念日提醒", fields: ["thing1", "date2", "number3"] },
  { key: "decision", name: "决定结果", fields: ["thing1", "thing2", "time3"] },
  { key: "capsule", name: "胶囊到期", fields: ["thing1", "number2", "date3", "thing4"] },
];

/** 每个场景能提供的值。slot 名要和 tick 里传的对象键一致。 */
const DEFAULT_SLOTS = {
  schedule: ["who", "title", "date", "place", "note"],
  note: ["from", "text", "dateTime", "clock"],
  period: ["date", "countdown", "tip", "last"],
  birthday: ["name", "date", "countdown", "tip"],
  anniversary: ["name", "date", "tip", "days"],
  decision: ["title", "result", "clock"],
  capsule: ["title", "days", "buried", "openAt", "tag"],
};

/**
 * 模板里关键词的**名字** → 我们哪个值。
 * 名字就是详情页上「胶囊标题 / 埋藏天数 / 胶囊埋下日期」这些字，按关键词名对号入座，
 * 所以同一个场景换个模板、关键词顺序变了也能自动对上。
 */
const SLOT_RULES = {
  schedule: [
    [/提醒人|发起人|创建人|谁/, "who"],
    [/地点|地址/, "place"],
    [/备注|说明/, "note"],
    [/事项|标题|主题|内容|日程/, "title"],
    [/日期|时间|哪天/, "date"],
  ],
  note: [
    [/用户|留言人|发送人|谁/, "from"],
    [/内容|留言|文字/, "text"],
    [/时间/, "dateTime"],
  ],
  period: [
    [/上次|上月|最近|周期/, "last"],
    [/倒计时|天数|还剩/, "countdown"],
    [/日期|预计|哪天/, "date"],
    [/提示|提醒|温馨|建议|关心/, "tip"],
  ],
  birthday: [
    [/姓名|名字|寿星|是谁/, "name"],
    [/倒计时|天数|还剩/, "countdown"],
    [/日期|哪天/, "date"],
    [/提醒|温馨|祝福|建议/, "tip"],
  ],
  anniversary: [
    [/温馨|提示|祝福|临近|倒计时|还有/, "tip"],
    [/名称|标题|纪念/, "name"],
    [/日期|哪天/, "date"],
    [/天数|相伴|多少/, "days"],
  ],
  decision: [
    [/主题|标题|事项|决定/, "title"],
    [/结果|选项|答案|定下/, "result"],
    [/时间/, "clock"],
  ],
  capsule: [
    [/天数|倒计时|多久/, "days"],
    [/埋下|埋藏|创建|封存/, "buried"],
    [/开启|到期|打开/, "openAt"],
    [/关键词|标签|分类/, "tag"],
    [/标题|名称|内容/, "title"],
  ],
};

/** 按模板标题认出这是哪个场景。 */
const TITLE_RULES = [
  { key: "period", test: /经期|月经|生理期|排卵/ },
  { key: "birthday", test: /生日|寿辰/ },
  { key: "capsule", test: /胶囊/ },
  { key: "note", test: /留言|悄悄话|寄语/ },
  { key: "anniversary", test: /纪念|周年|相恋|恋爱/ },
  { key: "decision", test: /决定|投票|结果|选择/ },
  { key: "schedule", test: /日程|事项|待办|安排/ },
];

const SAMPLE_VALUES = {
  schedule: { who: "我", title: "一起看电影", date: "2026-11-28", place: "万达影城", note: "记得带伞" },
  note: { from: "嘟嘟", text: "今天也要好好照顾自己", dateTime: "2026-12-07 20:15" },
  period: { date: "2026-12-02", countdown: 2, tip: "多喝热水", last: "2026-10-05" },
  birthday: { name: "嘟嘟", date: "2026-12-08", countdown: 3, tip: "记得说生日快乐" },
  anniversary: { name: "在一起", date: "2026-12-20", tip: "还有 13 天，一起走过 2145 天", days: 2145 },
  decision: { title: "周末吃什么", result: "火锅", clock: "21:30" },
  capsule: { title: "给一年后的我们", days: 365, buried: "2026-11-25", openAt: "2027-11-25", tag: "时光胶囊" },
};

const SEND_ERRORS = {
  40003: "发送失败：用户身份没对上，重新进入小程序再试",
  40037: "发送失败：这条提醒的编号不对，重新选一次提醒类型",
  41030: "发送失败：点开消息后的页面不对",
  43101: "你还没有接收这条提醒的额度，先点「+1」攒一条再来试",
  45009: "今天发送太频繁了，明天再试",
  47003: "发送失败：提醒内容格式不对",
};

function describeSendError(code) {
  return SEND_ERRORS[code] || "提醒发送失败，请稍后再试";
}

let duplicateWarned = false;

function templateIds() {
  let parsed = {};
  try {
    parsed = JSON.parse(process.env.SUBSCRIBE_TEMPLATES || "{}");
  } catch (error) {
    console.error("SUBSCRIBE_TEMPLATES 不是合法 JSON");
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  if (!duplicateWarned) {
    const seen = new Map();
    Object.keys(parsed).forEach((key) => {
      const entry = parsed[key];
      const id = typeof entry === "string" ? entry : (entry && entry.id) || "";
      if (!id) {
        return;
      }
      if (seen.has(id)) {
        console.warn(`SUBSCRIBE_TEMPLATES 里 ${seen.get(id)} 和 ${key} 用了同一个模板 ID，确认是共用一个公共模板`);
      } else {
        seen.set(id, key);
      }
    });
    duplicateWarned = true;
  }
  return parsed;
}

function templateMeta(key) {
  return TEMPLATES.find((item) => item.key === key) || null;
}

/** 把模板详情里的 content（"胶囊标题{{thing1.DATA}}"）拆成关键词名和 key。 */
function parseKeywords(content) {
  const text = String(content || "");
  const list = [];
  const re = /([^{}]*?)\{\{\s*([A-Za-z_]+?\d+)\.DATA\s*\}\}/g;
  let matched = re.exec(text);
  while (matched) {
    const key = matched[2];
    list.push({
      name: matched[1].replace(/\s+/g, " ").trim(),
      key,
      type: key.replace(/\d+$/, ""),
    });
    matched = re.exec(text);
  }
  return list;
}

/** 拉「我的模板」。云调用直接走小程序上下文，不用 AppSecret，也不会把时间耗在换 token 上。
 * 十分钟缓存；失败一分钟内不重试。
 */
let discovered = { at: 0, map: {}, list: [], error: "", failedAt: 0 };
let templateWarn = "";

async function discoverTemplates(force) {
  const now = Date.now();
  if (!force && discovered.at && now - discovered.at < 10 * 60 * 1000) {
    return discovered;
  }
  if (!force && discovered.failedAt && now - discovered.failedAt < 60 * 1000) {
    return discovered;
  }
  try {
    const data = await cloud.openapi.subscribeMessage.getTemplateList({});
    if (data && data.errCode) {
      throw new Error(`getTemplateList 返回 ${data.errCode} ${data.errMsg || ""}`.trim());
    }
    const list = ((data && data.data) || []).map((item) => ({
      id: item.priTmplId,
      title: item.title || "",
      keywords: parseKeywords(item.content),
    }));
    const map = {};
    list.forEach((item) => {
      const rule = TITLE_RULES.find((entry) => entry.test.test(item.title));
      if (rule && !map[rule.key]) {
        map[rule.key] = item;
      }
    });
    discovered = { at: now, map, list, error: "", failedAt: 0 };
  } catch (error) {
    // 记下原因：云调用权限没开、账号类型不支持都会走到这里
    discovered = {
      at: 0,
      map: {},
      list: [],
      error: String((error && (error.errMsg || error.message)) || error),
      failedAt: now,
    };
    if (templateWarn !== discovered.error) {
      console.warn("自动取订阅模板失败：", discovered.error);
      templateWarn = discovered.error;
    }
  }
  return discovered;
}

/** 关键词名字对上号：第 i 个关键词用哪个值。 */
function slotsFor(key, keywords) {
  const rules = SLOT_RULES[key] || [];
  const fallback = DEFAULT_SLOTS[key] || [];
  const used = new Set();
  return keywords.map((keyword) => {
    const hit = rules.find((rule) => !used.has(rule[1]) && rule[0].test(keyword.name));
    if (hit) {
      used.add(hit[1]);
      return hit[1];
    }
    const spare = fallback.find((slot) => !used.has(slot));
    if (spare) {
      used.add(spare);
      return spare;
    }
    return "";
  });
}

function manualConfig(meta, entry) {
  const id = typeof entry === "string" ? entry : (entry && entry.id) || "";
  if (!id) {
    return null;
  }
  const fields =
    entry && Array.isArray(entry.fields) && entry.fields.length ? entry.fields.map(String) : (meta.fields || []).slice();
  const keywords = fields.map((field) => ({ name: "", key: field, type: field.replace(/\d+$/, "") }));
  const slots =
    entry && Array.isArray(entry.values) && entry.values.length
      ? entry.values.map(String)
      : (DEFAULT_SLOTS[meta.key] || []).slice(0, keywords.length);
  return { id: String(id), title: meta.name, keywords, slots, source: "env" };
}

/** 自动拉到的模板和真实关键词优先；环境变量只负责选模板，拿不到真实模板时才用手写的 fields。 */
let resolvedConfig = {};

function explicitId(entry) {
  return entry ? String(typeof entry === "string" ? entry : entry.id || "") : "";
}

async function ensureTemplates() {
  const explicit = templateIds();
  await discoverTemplates(false);
  const merged = {};
  TEMPLATES.forEach((meta) => {
    const entry = explicit[meta.key];
    const id = explicitId(entry);
    const found =
      (id && discovered.list.find((item) => item.id === id && item.keywords.length)) || discovered.map[meta.key];
    if (found && found.keywords.length) {
      const values = entry && Array.isArray(entry.values) && entry.values.length ? entry.values.map(String) : null;
      merged[meta.key] = {
        id: found.id,
        title: found.title,
        keywords: found.keywords,
        slots: values ? values.slice(0, found.keywords.length) : slotsFor(meta.key, found.keywords),
        source: entry ? "env" : "wechat",
      };
      return;
    }
    if (entry) {
      const config = manualConfig(meta, entry);
      if (config) {
        merged[meta.key] = config;
      }
    }
  });
  resolvedConfig = merged;
  return merged;
}

function templateConfig(key) {
  return resolvedConfig[key] || null;
}

/** 没有记录也算开着，用户没关过就默认接收。 */
async function listSubscriptions(openid) {
  const res = await db.collection("subscriptions").where({ openid }).limit(20).get();
  const byKey = new Map();
  res.data.forEach((item) => byKey.set(item.templateKey, item));
  return TEMPLATES.map((meta) => {
    const row = byKey.get(meta.key);
    const config = templateConfig(meta.key);
    return {
      key: meta.key,
      name: meta.name,
      enabled: !row || row.enabled !== false,
      remain: row && row.remain > 0 ? row.remain : 0,
      templateId: (config && config.id) || "",
    };
  });
}

async function findSubscription(openid, templateKey) {
  const res = await db.collection("subscriptions").where({ openid, templateKey }).limit(1).get();
  return res.data[0] || null;
}

async function saveSubscription(openid, templateKey, patch) {
  const current = await findSubscription(openid, templateKey);
  const now = Date.now();
  if (current) {
    const data = { ...patch, updatedAt: now };
    await db.collection("subscriptions").doc(current._id).update({ data });
    return { ...current, ...data };
  }
  const data = { openid, templateKey, remain: 0, enabled: true, ...patch, createdAt: now, updatedAt: now };
  const added = await db.collection("subscriptions").add({ data });
  return { _id: added._id, ...data };
}

async function getSubscriptions(openid) {
  await ensureUser(openid);
  await ensureTemplates();
  return { ok: true, templates: await listSubscriptions(openid) };
}

async function setSubscribeEnabled(openid, event) {
  const meta = templateMeta(String(event.key || ""));
  if (!meta) {
    throw new Error("这个提醒暂时不可用");
  }
  await saveSubscription(openid, meta.key, { enabled: event.enabled !== false });
  return getSubscriptions(openid);
}

/** 前端拿到 accept 后回报，每接受一次加一条额度。 */
async function grantSubscribe(openid, keys) {
  const list = Array.isArray(keys) ? Array.from(new Set(keys)) : [];
  for (const key of list) {
    const meta = templateMeta(String(key));
    if (!meta) {
      continue;
    }
    const row = await findSubscription(openid, meta.key);
    await saveSubscription(openid, meta.key, { remain: ((row && row.remain) || 0) + 1 });
  }
  return getSubscriptions(openid);
}

/** 一次下发：开关 + 额度都满足才发，扣一条，两人互不影响。 */
async function pushTo(openids, key, values) {
  await ensureTemplates();
  const config = templateConfig(key);
  if (!config || !config.id) {
    return { sent: 0, reason: "这个提醒还没配好模板" };
  }
  const targets = Array.from(new Set((openids || []).filter(Boolean)));
  const data = buildPushData(key, values);
  const results = [];
  for (const openid of targets) {
    results.push(await pushOne(openid, key, config.id, data));
  }
  return { sent: results.filter((item) => item.ok).length, results };
}

/** 按 types 和关键词名把值填进去。微信要求模板里每个关键词都有值，所以都给兜底。 */
function formatValue(type, raw) {
  const text = raw === undefined || raw === null ? "" : String(raw);
  if (type === "number") {
    const digits = text.replace(/[^\d]/g, "");
    return digits || "0";
  }
  if (type === "date") {
    return chineseDateTime(text) || chineseDate(todayShanghai());
  }
  if (type === "time") {
    if (/^\d{2}:\d{2}$/.test(text)) {
      return text;
    }
    const date = chineseDate(text);
    return date ? `${date} ${clockNow()}` : clockNow();
  }
  if (type === "character_string") {
    return text.replace(/[^\w:-]/g, "").slice(0, 32) || "-";
  }
  if (type === "phrase") {
    return (text || "提醒").slice(0, 5);
  }
  if (type === "name") {
    return (text || "好友").slice(0, 10);
  }
  return (text || "-").slice(0, 20);
}

function chineseDate(text) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ""));
  if (!matched) {
    return "";
  }
  return `${Number(matched[1])}年${Number(matched[2])}月${Number(matched[3])}日`;
}

/** 「2026-12-07 20:15」→「2026年12月7日 20:15」；只有日期时退化成中文日期。 */
function chineseDateTime(text) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(text || ""));
  if (!matched) {
    return chineseDate(text);
  }
  return `${Number(matched[1])}年${Number(matched[2])}月${Number(matched[3])}日 ${matched[4]}:${matched[5]}`;
}

function clockNow() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

function buildPushData(key, values) {
  const config = templateConfig(key);
  if (!config) {
    return {};
  }
  const data = {};
  config.keywords.forEach((keyword, index) => {
    const slot = config.slots[index];
    data[keyword.key] = { value: formatValue(keyword.type, slot ? values[slot] : "") };
  });
  return data;
}

async function pushOne(openid, key, templateId, data) {
  const row = await findSubscription(openid, key);
  if (row && row.enabled === false) {
    return { ok: false, reason: "已关闭" };
  }
  if (!row || !(row.remain > 0)) {
    return { ok: false, reason: "没有额度" };
  }
  try {
    await cloud.openapi.subscribeMessage.send({
      touser: openid,
      templateId,
      page: "pages/main/index",
      miniprogramState: process.env.SUBSCRIBE_STATE || "trial",
      lang: "zh_CN",
      data,
    });
  } catch (error) {
    const code = Number((error && (error.errCode || error.code)) || 0);
    if (code === 43101) {
      // 用户拒收或已无额度，清零避免一直重试
      await saveSubscription(openid, key, { remain: 0 });
      return { ok: false, reason: "用户未订阅" };
    }
    console.error("订阅消息发送失败", key, code, describeSendError(code), error);
    return { ok: false, reason: describeSendError(code) };
  }
  await saveSubscription(openid, key, { remain: Math.max(0, (row.remain || 0) - 1) });
  return { ok: true };
}

function shanghaiClock() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(new Date())
    .replace(",", "");
}

/** 在自己手机上试发一条，用来核对模板 ID 和关键词对不对得上。 */
async function testPush(openid, event) {
  const key = String(event.key || "");
  const meta = templateMeta(key);
  if (!meta) {
    throw new Error("这个提醒暂时不可用");
  }
  await ensureTemplates();
  let config = templateConfig(key);
  if (!config) {
    // 可能是刚部署或刚加了模板，强制重拉一次再判断
    await discoverTemplates(true);
    await ensureTemplates();
    config = templateConfig(key);
  }
  if (!config || !config.id) {
    console.warn("订阅模板缺失", meta.name, discovered.error);
    return {
      ok: false,
      code: 0,
      message: "这个提醒还没配好",
      errMsg: discovered.error ? `自动取模板失败：${discovered.error}` : "没有找到对应模板",
    };
  }
  const row = await findSubscription(openid, key);
  if (!row || !(row.remain > 0)) {
    throw new Error("先在这一项点「+1」攒一条额度再来试");
  }
  const values = event.values && typeof event.values === "object" ? event.values : SAMPLE_VALUES[key] || {};
  const data = buildPushData(key, values);
  const detail = {
    title: config.title,
    source: config.source || "",
    keywords: config.keywords.map((item, index) => `${item.name || "?"}=${item.key}→${config.slots[index] || "空"}`),
    data,
  };
  try {
    await cloud.openapi.subscribeMessage.send({
      touser: openid,
      templateId: config.id,
      page: "pages/main/index",
      miniprogramState: process.env.SUBSCRIBE_STATE || "trial",
      lang: "zh_CN",
      data,
    });
  } catch (error) {
    const code = Number((error && (error.errCode || error.code)) || 0);
    const errMsg = String((error && (error.errMsg || error.message)) || "");
    console.error("试发订阅消息失败", key, code, errMsg, error);
    if (code === 43101) {
      // 用户没订阅或额度已用掉，清零后让页面重新 +1
      await saveSubscription(openid, key, { remain: 0 });
    }
    return { ok: false, code, message: describeSendError(code), errMsg, ...detail };
  }
  await saveSubscription(openid, key, { remain: Math.max(0, (row.remain || 0) - 1) });
  return { ok: true, name: meta.name, ...detail };
}

/** 在云开发控制台调用，检查每个场景最终对上了哪个模板、关键词怎么填。 */
async function inspectTemplates() {
  await ensureTemplates();
  return {
    ok: true,
    error: discovered.error || "",
    templates: TEMPLATES.map((meta) => {
      const config = templateConfig(meta.key);
      return {
        key: meta.key,
        name: meta.name,
        templateId: (config && config.id) || "",
        title: (config && config.title) || "",
        source: (config && config.source) || "",
        keywords: config
          ? config.keywords.map((item, index) => `${item.name || "?"}=${item.key}→${config.slots[index] || "空"}`)
          : [],
        sample: config ? buildPushData(meta.key, SAMPLE_VALUES[meta.key] || {}) : {},
      };
    }),
  };
}

/**
 * 发一句留言给对方。
 * 每句话单独存一条，不覆盖历史：首页只显示最新一条，历史留在时间轴和年度回顾里。
 * 推送只是提醒，不是送达的前提——对方没攒额度就跳过，写库成功就算送到了。
 */
async function sendNote(openid, text) {
  const pair = await mutualPair(openid);
  if (!pair) {
    throw new Error("双方确认对象后才能留话");
  }
  const clean = String(text || "").trim().slice(0, 80);
  if (!clean) {
    throw new Error("先写一句");
  }
  const now = Date.now();
  await db.collection("notes").add({
    data: {
      fromOpenid: openid,
      toOpenid: pair.partner.openid,
      text: clean,
      createdAt: now,
      updatedAt: now,
    },
  });
  let notified = false;
  try {
    const clock = shanghaiClock().slice(-5);
    const pushed = await pushTo([pair.partner.openid], "note", {
      from: pair.user.nickName || "TA",
      text: clean,
      clock,
      dateTime: `${todayShanghai()} ${clock}`,
    });
    notified = pushed.sent > 0;
  } catch (error) {
    // 推送出问题不影响留言本身，别让用户以为没送出去
    console.error("留言推送失败，留言已保存", error);
  }
  return { ok: true, notified };
}

function todayShanghai() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function allDocs(collection) {
  return db
    .collection(collection)
    .limit(100)
    .get()
    .then((res) => res.data || []);
}

/** 今年的这个日子，已经过了就取明年。 */
function nextOccurrence(today, month, day) {
  const year = Number(today.slice(0, 4));
  const thisYear = dateOn(year, month, day);
  return thisYear >= today ? thisYear : dateOn(year + 1, month, day);
}

/** 创建者自己；双方可见时再算上确认过关系的对象。 */
async function remindTargets(creatorOpenid, visibility) {
  const creator = await findUser(creatorOpenid);
  if (!creator) {
    return [];
  }
  const list = [creator.openid];
  if (visibility !== "self" && creator.chosenOpenid) {
    const partner = await findUser(creator.chosenOpenid);
    if (isMutual(creator, partner)) {
      list.push(partner.openid);
    }
  }
  return list;
}

async function nickOf(openid) {
  const user = openid ? await findUser(openid) : null;
  return (user && user.nickName) || "TA";
}

/** 毫秒时间戳换成东八区日期，给「埋下日期」这类字段用。 */
function msDate(ms) {
  if (!ms) {
    return todayShanghai();
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

async function tickSchedules(today, hour, minute, stat) {
  const docs = await allDocs("schedules");
  for (const doc of docs) {
    const remind = readRemind(doc.remind);
    if (!remind.enabled || remind.hour !== hour || remind.minute !== minute) {
      continue;
    }
    const due = addDays(doc.date, -remind.leadDays);
    if (due !== today || doc.remindSentFor === due) {
      continue;
    }
    const targets = await remindTargets(doc.creatorOpenid, doc.visibility);
    const who = await nickOf(doc.creatorOpenid);
    const pushed = await pushTo(targets, "schedule", {
      who,
      title: doc.title,
      date: doc.date,
      place: doc.note || "无",
      note: doc.note || "无",
    });
    // 没发出去就别落标记，下一次触发还能重试当天剩余的分钟
    if (pushed.sent > 0) {
      await db.collection("schedules").doc(doc._id).update({ data: { remindSentFor: due } });
    }
    stat.sent += pushed.sent;
  }
}

async function tickBirthdays(today, hour, minute, stat) {
  const docs = await allDocs("birthdays");
  for (const doc of docs) {
    const remind = readRemind(doc.remind);
    if (!remind.enabled || remind.hour !== hour || remind.minute !== minute) {
      continue;
    }
    // 农历生日按农历算下一次，再换成阳历日期推送。
    const occurrence = nextOccurrenceOf({ ...doc, yearly: true }, today);
    if (!occurrence) {
      continue;
    }
    const due = addDays(occurrence, -remind.leadDays);
    const mark = `${today.slice(0, 4)}-${due}`;
    if (due !== today || doc.remindSentFor === mark) {
      continue;
    }
    const targets = await remindTargets(doc.creatorOpenid, doc.visibility);
    const countdown = diffDays(today, occurrence);
    const pushed = await pushTo(targets, "birthday", {
      name: doc.title,
      date: occurrence,
      countdown,
      tip: countdown > 0 ? `还有 ${countdown} 天` : "就是今天，记得说生日快乐",
    });
    if (pushed.sent > 0) {
      await db.collection("birthdays").doc(doc._id).update({ data: { remindSentFor: mark } });
    }
    stat.sent += pushed.sent;
  }
}

async function tickAnniversaries(today, hour, minute, stat) {
  const docs = await allDocs("anniversaries");
  for (const doc of docs) {
    const remind = readRemind(doc.remind);
    if (!remind.enabled || remind.hour !== hour || remind.minute !== minute) {
      continue;
    }
    const occurrence = nextOccurrenceOf(doc, today);
    if (!occurrence) {
      continue;
    }
    const due = addDays(occurrence, -remind.leadDays);
    if (due !== today || doc.remindSentFor === due) {
      continue;
    }
    const first = firstOccurrenceSolar(doc);
    const days = doc.year && first ? diffDays(first, occurrence) : 0;
    const countdown = diffDays(today, occurrence);
    const targets = await remindTargets(doc.creatorOpenid, doc.visibility);
    const pushed = await pushTo(targets, "anniversary", {
      name: doc.title,
      date: occurrence,
      tip: days > 0 ? `还有 ${countdown} 天，一起走过 ${days} 天` : `还有 ${countdown} 天`,
      days,
    });
    if (pushed.sent > 0) {
      await db.collection("anniversaries").doc(doc._id).update({ data: { remindSentFor: due } });
    }
    stat.sent += pushed.sent;
  }
}

async function tickCapsules(today, hour, minute, stat) {
  const docs = await allDocs("capsules");
  for (const doc of docs) {
    const remind = readRemind(doc.remind);
    if (!remind.enabled || remind.hour !== hour || remind.minute !== minute) {
      continue;
    }
    const due = addDays(doc.openAt, -remind.leadDays);
    if (due !== today || doc.remindSentFor === due) {
      continue;
    }
    const targets = await remindTargets(doc.creatorOpenid, doc.visibility);
    const buried = msDate(doc.createdAt);
    const buriedDays = doc.createdAt ? diffDays(buried, today) : 0;
    const pushed = await pushTo(targets, "capsule", {
      title: doc.title,
      days: buriedDays,
      buried,
      openAt: doc.openAt,
      tag: "时光胶囊",
    });
    if (pushed.sent > 0) {
      await db.collection("capsules").doc(doc._id).update({ data: { remindSentFor: due } });
    }
    stat.sent += pushed.sent;
  }
}

/** 经期提醒：女推自己，男推对象那本记录，只推给开了开关的那个人。 */
async function tickPeriods(today, hour, minute, stat) {
  const docs = await allDocs("users");
  const byOpenid = new Map();
  docs.forEach((item) => {
    if (!item.openid) {
      return;
    }
    const current = byOpenid.get(item.openid);
    byOpenid.set(item.openid, current ? pickUser([current, item]) : item);
  });
  for (const user of byOpenid.values()) {
    const remind = readRemind(user.periodRemind);
    if (!remind.enabled || remind.hour !== hour || remind.minute !== minute) {
      continue;
    }
    let owner = null;
    if (user.gender === "female") {
      owner = user;
    } else if (user.chosenOpenid) {
      const partner = byOpenid.get(user.chosenOpenid);
      if (partner && partner.gender === "female" && isMutual(user, partner)) {
        owner = partner;
      }
    }
    if (!owner) {
      continue;
    }
    const periods = await listByOwner("periods", owner.openid);
    const starts = periods.map((item) => item.startDate).filter(Boolean).sort();
    if (!starts.length) {
      continue;
    }
    const predicted = addDays(starts[starts.length - 1], clampNumber(owner.cycleLength, 15, 60, 28));
    const due = addDays(predicted, -remind.leadDays);
    if (due !== today || user.periodRemindSentFor === predicted) {
      continue;
    }
    const countdown = diffDays(today, predicted);
    // 男方收到的是对象那本记录，文案里带上她的昵称，读起来才知道在说谁
    const ownerName = owner.openid !== user.openid ? owner.nickName || "TA" : "";
    const tip = ownerName
      ? countdown > 0
        ? `${ownerName}的经期还有 ${countdown} 天，多喝热水`
        : `${ownerName}的经期就是今天，多喝热水`
      : countdown > 0
        ? `还有 ${countdown} 天，多喝热水，别着凉`
        : "就是今天，多喝热水，别着凉";
    const pushed = await pushTo([user.openid], "period", {
      date: predicted,
      countdown,
      tip,
      last: starts[starts.length - 1],
    });
    if (pushed.sent > 0) {
      await db.collection("users").doc(user._id).update({ data: { periodRemindSentFor: predicted } });
    }
    stat.sent += pushed.sent;
  }
}

/** 定时触发器每分钟跑一次，按东八区小时 + 分钟判定。 */
async function remindTick() {
  await ensureTemplates();
  const today = todayShanghai();
  const hour = shanghaiHour(Date.now());
  const minute = shanghaiMinute(Date.now());
  const stat = { today, hour, minute, sent: 0 };
  await tickSchedules(today, hour, minute, stat);
  await tickBirthdays(today, hour, minute, stat);
  await tickAnniversaries(today, hour, minute, stat);
  await tickCapsules(today, hour, minute, stat);
  await tickPeriods(today, hour, minute, stat);
  console.log("定时提醒", stat);
  return { ok: true, ...stat };
}

function periodBrief(periods, cycleLength, periodLength) {
  if (!periods || !periods.length) {
    return "没有经期记录";
  }
  const starts = periods.map((item) => item.startDate).filter(Boolean).sort();
  return `最近一次经期开始于 ${starts[starts.length - 1]}，周期约 ${cycleLength} 天，经期约 ${periodLength} 天。近期开始日：${starts.slice(-6).join("、")}`;
}

function postJson(url, headers, body) {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method: "POST",
        headers: Object.assign({ "Content-Length": Buffer.byteLength(data) }, headers),
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(raw));
          } catch (error) {
            reject(new Error("AI 服务暂时不可用，请稍后再试"));
          }
        });
      }
    );
    request.setTimeout(20000, () => {
      request.destroy();
      reject(new Error("AI 服务暂时不可用，请稍后再试"));
    });
    request.on("error", () => reject(new Error("AI 服务暂时不可用")));
    request.write(data);
    request.end();
  });
}

function parseAiJson(text) {
  const cleaned = String(text || "").replace(/```json|```/g, "").trim();
  const parsed = JSON.parse(cleaned);
  const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0)));
  const lines = Array.isArray(parsed.lines) ? parsed.lines.map((item) => String(item).trim()).filter(Boolean).slice(0, 6) : [];
  if (!lines.length) {
    throw new Error("今天没整理出内容，请稍后再试");
  }
  return { score, lines };
}

function deepSeekKey() {
  if (process.env.DEEPSEEK_API_KEY) {
    return process.env.DEEPSEEK_API_KEY;
  }
  try {
    return require("./secret").DEEPSEEK_API_KEY || "";
  } catch (error) {
    return "";
  }
}

async function callDeepSeek(prompt) {
  const key = deepSeekKey();
  if (!key) {
    throw new Error("AI 服务暂时不可用，请稍后再试");
  }
  const result = await postJson(
    "https://api.deepseek.com/chat/completions",
    {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    {
      model: "deepseek-chat",
      temperature: 0.7,
      messages: [
        {
          role: "system",
          content: "你是炎都拾光里的生活助手。综合五行、星座、八字和紫微斗数，用温和的中文说话。不要写成医疗建议或命运定论。不要在正文里写出出生年月日、时辰或出生地。只输出 JSON，不要加别的文字。",
        },
        { role: "user", content: prompt },
      ],
    }
  );
  const text = result.choices && result.choices[0] && result.choices[0].message && result.choices[0].message.content;
  return parseAiJson(text);
}

async function readingContext(openid) {
  const user = await ensureUser(openid);
  if (!user.birthDate) {
    return null;
  }
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  const mutual = isMutual(user, partner);
  const access = periodAccess(user, partner);
  const periods = access.visible ? await listByOwner("periods", access.ownerOpenid) : [];
  const owner = access.ownerOpenid === user.openid ? user : partner;
  return { user, partner, mutual, periods, owner };
}

const READING_FRESH_MS = 60 * 60 * 1000;

async function findLatestReading(openid) {
  const found = await db.collection("readings")
    .where({ openid })
    .orderBy("createdAt", "desc")
    .limit(1)
    .get();
  return found.data[0] || null;
}

/** 旧版本按天累积的记录，生成新建议时顺手收掉。 */
async function dropOldReadings(openid, keepId) {
  for (let round = 0; round < 3; round += 1) {
    const found = await db.collection("readings").where({ openid }).limit(100).get();
    const extras = found.data.filter((item) => item._id !== keepId);
    if (!extras.length) {
      return;
    }
    await Promise.all(extras.map((item) => db.collection("readings").doc(item._id).remove().catch(() => {})));
    if (found.data.length < 100) {
      return;
    }
  }
}

async function dailyReading(openid, event) {
  const context = await readingContext(openid);
  if (!context) {
    return { ok: true, skipped: true };
  }
  const date = todayShanghai();
  const weatherSource = String((event && event.weatherSource) || "").trim().slice(0, 40);
  const weatherLine = String((event && event.weather) || "").trim().slice(0, 80);
  const latest = await findLatestReading(openid);
  const fresh = latest
    && latest.date === date
    && latest.promptVersion === PROMPT_VERSION
    && Date.now() - (latest.createdAt || 0) < READING_FRESH_MS;
  if (fresh) {
    return {
      ok: true,
      score: latest.score,
      lines: latest.lines,
      date,
    };
  }
  const { user, partner, mutual, periods, owner } = context;
  let periodText = "这次不涉及经期。";
  if (owner && owner.gender === "female") {
    periodText = periodBrief(periods, owner.cycleLength || 28, owner.periodLength || 5);
  }
  const partnerText = mutual && partner && partner.birthDate
    ? `对象：${describeBirth(partner)}。`
    : "没有对象的生日资料。";
  const parsed = await callDeepSeek(
    `请为今天（${date}）写一段综合建议。综合五行、星座、八字和紫微斗数，再参考天气和经期。请用昵称「${user.nickName || "你"}」称呼对方。不要在正文写出出生年月日、时辰或出生地。本人：${describeBirth(user)}，性别${user.gender === "female" ? "女" : user.gender === "male" ? "男" : "未填"}。天气：${weatherLine || "未知"}。${partnerText}经期资料：${periodText}。输出 JSON：{"score":0到100的整数,"lines":["问候","今日提示","照顾建议","另一条建议"]}。lines 一共 3 到 4 句。如果有经期资料，照顾建议要具体一点，但不要写成诊断。`
  );
  const data = {
    date,
    promptVersion: PROMPT_VERSION,
    weatherSource,
    score: parsed.score,
    lines: parsed.lines,
    createdAt: Date.now(),
  };
  let keepId = latest && latest._id;
  if (latest) {
    // 旧记录里可能还留着 brief 字段，一并删掉。
    await db.collection("readings").doc(latest._id).update({ data: { ...data, brief: db.command.remove() } });
  } else {
    const added = await db.collection("readings").add({ data: { openid, ...data } });
    keepId = added._id;
  }
  try {
    await dropOldReadings(openid, keepId);
  } catch (error) {
    console.warn("清理旧建议失败", error);
  }
  return { ok: true, score: parsed.score, lines: parsed.lines, date };
}

async function listAsks(openid, event) {
  const before = Number(event && event.before) || 0;
  const _ = db.command;
  const where = before ? { openid, createdAt: _.lt(before) } : { openid };
  const all = [];
  let skip = 0;
  while (skip < 2000) {
    const found = await db.collection("asks").where(where).skip(skip).limit(100).get();
    all.push(...found.data);
    if (found.data.length < 100) {
      break;
    }
    skip += found.data.length;
  }
  all.sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0));
  const picked = [];
  let size = 0;
  for (let index = 0; index < all.length; index += 1) {
    const item = all[index];
    const weight = String(item.question || "").length + String(item.answer || "").length;
    if (picked.length && size + weight > 6000) {
      break;
    }
    picked.push(item);
    size += weight;
  }
  picked.sort((left, right) => (left.createdAt || 0) - (right.createdAt || 0));
  return {
    ok: true,
    hasMore: picked.length < all.length,
    items: picked.map((item) => ({
      id: item._id,
      date: item.date || "",
      createdAt: item.createdAt || 0,
      question: item.question,
      answer: item.answer,
    })),
  };
}

async function deleteAsks(openid, ids) {
  const list = Array.isArray(ids) ? ids.filter(Boolean).slice(0, 50) : [];
  await Promise.all(list.map(async (id) => {
    try {
      const current = await db.collection("asks").doc(id).get();
      if (current.data && current.data.openid === openid) {
        await db.collection("asks").doc(id).remove();
      }
    } catch (error) {
      console.error("删除聊天记录失败", id, error);
    }
  }));
  return { ok: true };
}

async function readMemory(openid) {
  const found = await db.collection("memories").where({ openid }).limit(1).get();
  return found.data[0] || null;
}

async function writeMemory(openid, text) {
  const clean = String(text || "").trim().slice(0, 400);
  const existing = await readMemory(openid);
  if (!clean) {
    if (existing) {
      await db.collection("memories").doc(existing._id).remove();
    }
    return "";
  }
  if (existing) {
    await db.collection("memories").doc(existing._id).update({
      data: { text: clean, updatedAt: Date.now() },
    });
  } else {
    await db.collection("memories").add({
      data: { openid, text: clean, createdAt: Date.now(), updatedAt: Date.now() },
    });
  }
  return clean;
}

async function getMemory(openid) {
  const existing = await readMemory(openid);
  return { ok: true, text: existing ? existing.text || "" : "" };
}

async function saveMemory(openid, text) {
  const saved = await writeMemory(openid, text);
  return { ok: true, text: saved };
}

function wantsRemember(text) {
  return /记住|记一下|帮我记住|别忘了/.test(text);
}

async function rewriteMemory(openid, sentence) {
  const key = deepSeekKey();
  if (!key) {
    return;
  }
  const existing = await readMemory(openid);
  const result = await postJson(
    "https://api.deepseek.com/chat/completions",
    { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    {
      model: "deepseek-chat",
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content: "你负责维护一段个人记忆。把新事实补进已有记忆。同一件事以新的为准，删掉被替代的旧说法。只输出记忆正文，不超过400字，不要解释。",
        },
        {
          role: "user",
          content: `已有记忆：\n${existing && existing.text ? existing.text : "无"}\n\n新的要求：\n${sentence}`,
        },
      ],
    }
  );
  const text = result.choices && result.choices[0] && result.choices[0].message && result.choices[0].message.content;
  await writeMemory(openid, text);
}

const AI_TOOLS = [
  {
    type: "function",
    function: {
      name: "query_upcoming",
      description: "查询未来若干天内的日程、纪念日和阳历生日。用户问最近、这周或这个月有什么安排时使用。",
      parameters: {
        type: "object",
        properties: {
          days: { type: "integer", description: "往后多少天，1 到 60" },
        },
        required: ["days"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_schedule",
      description: "用户明确说要记一件带日期的事时使用。只提出建议，由用户点确认后再保存。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "要做什么，20 字内" },
          date: { type: "string", description: "日期，格式 YYYY-MM-DD" },
          note: { type: "string", description: "可选备注" },
        },
        required: ["title", "date"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_memories",
      description: "在相册、足迹、旅程、胶囊、纪念日、愿望和日程里按关键词找回忆。用户问「我们去过哪」「去年生日怎么过的」这类回忆问题时使用。",
      parameters: {
        type: "object",
        properties: {
          keyword: { type: "string", description: "城市、地点、事件或人，尽量短" },
        },
        required: ["keyword"],
      },
    },
  },
];

function readScheduleProposal(args) {
  const title = String((args && args.title) || "").trim().slice(0, 30);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String((args && args.date) || "")) ? args.date : "";
  if (!title || !date) {
    return null;
  }
  return { title, date, note: String((args && args.note) || "").trim().slice(0, 60) };
}

/** 某年某月某日的日期字符串。2 月 29 日落到 2 月 28 日。 */
function dateOn(year, month, day) {
  const last = new Date(year, month, 0).getDate();
  const pad = (value) => String(value).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(Math.min(day, last))}`;
}

/** 未来 days 天内的日程、纪念日和生日；农历按农历算，再换成阳历日期。 */
async function upcomingFor(openid, days) {
  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  const mutual = isMutual(user, partner);
  const today = todayShanghai();
  const end = addDays(today, days);
  const items = [];
  (await visibleItems("schedules", openid, partner, mutual)).forEach((item) => {
    if (item.date >= today && item.date <= end) {
      items.push({ kind: "日程", date: item.date, title: item.title, note: item.note || "" });
    }
  });
  (await visibleItems("anniversaries", openid, partner, mutual)).forEach((item) => {
    const next = nextOccurrenceOf(item, today);
    if (next && next >= today && next <= end) {
      items.push({ kind: "纪念日", date: next, title: item.title });
    }
  });
  (await visibleItems("birthdays", openid, partner, mutual)).forEach((item) => {
    const next = nextOccurrenceOf({ ...item, yearly: true }, today);
    if (next && next >= today && next <= end) {
      items.push({ kind: "生日", date: next, title: item.title });
    }
  });
  items.sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  return items.slice(0, 30);
}

function upcomingText(items) {
  if (!items.length) {
    return "接下来这段时间还没有安排。";
  }
  return items.map((item) => `${item.date} ${item.kind}：${item.title}`).join("\n");
}

const MEMORY_SEARCH_FIELDS = {
  photos: ["caption", "place"],
  footprints: ["title", "city", "note"],
  trips: ["title", "note"],
  capsules: ["title", "content"],
  schedules: ["title", "note"],
  wishes: ["title", "note"],
  anniversaries: ["title", "note"],
};

function memoryDocText(doc, fields) {
  return fields
    .map((field) => {
      const value = doc[field];
      if (!value) return "";
      return typeof value === "string" ? value : JSON.stringify(value);
    })
    .join(" ");
}

async function searchMemories(openid, keyword) {
  const ctx = await memoryContext(openid);
  const word = String(keyword || "").trim().slice(0, 20);
  if (!word) {
    return "没有给出关键词。";
  }
  const hits = [];
  for (const name of Object.keys(MEMORY_SEARCH_FIELDS)) {
    try {
      const res = await db.collection(name).where(mineOrShared(openid, ctx)).limit(100).get();
      (res.data || []).forEach((doc) => {
        if (memoryDocText(doc, MEMORY_SEARCH_FIELDS[name]).indexOf(word) >= 0) {
          hits.push({ name, doc });
        }
      });
    } catch (error) {
      console.warn("搜索回忆失败", name, error);
    }
  }
  try {
    const notes = await db
      .collection("notes")
      .where(_.or([{ fromOpenid: openid }, { toOpenid: openid }]))
      .limit(50)
      .get();
    (notes.data || []).forEach((doc) => {
      if (String(doc.text || "").indexOf(word) >= 0) {
        hits.push({ name: "notes", doc });
      }
    });
  } catch (error) {
    console.warn("搜索留言失败", error);
  }
  if (!hits.length) {
    return `没有找到和「${word}」有关的记录。`;
  }
  return hits
    .slice(0, 12)
    .map(({ name, doc }) => {
      if (name === "photos") {
        return `${doc.takenAt || doc.monthDay || ""} 照片：${doc.caption || "没有写说明"}`;
      }
      if (name === "footprints") {
        return `${doc.startDate || ""} ${doc.city || ""}${doc.title || ""}：${doc.note || ""}`.trim();
      }
      if (name === "trips") {
        return `旅程 ${doc.title || ""}（${doc.startDate || ""} - ${doc.endDate || ""}）`;
      }
      if (name === "capsules") {
        return `胶囊「${doc.title || ""}」：${String(doc.content || "").slice(0, 40)}`;
      }
      if (name === "notes") {
        return `留言：${String(doc.text || "").slice(0, 40)}`;
      }
      return `${name}：${doc.title || ""} ${doc.note || ""}`.trim();
    })
    .join("\n");
}

async function ask(openid, question) {
  const text = String(question || "").trim().slice(0, 200);
  if (!text) {
    throw new Error("请输入问题");
  }
  const context = await readingContext(openid);
  if (!context) {
    throw new Error("先填写生日，再来问");
  }
  const date = todayShanghai();
  // 体验版先不限制每天提问次数。
  // const count = await db.collection("asks").where({ openid, date }).count();
  // if (count.total >= 10) {
  //   throw new Error("今天的提问已经用完了");
  // }
  if (wantsRemember(text)) {
    try {
      await rewriteMemory(openid, text);
    } catch (error) {
      console.error("更新记忆失败", error);
    }
  }
  const memory = await readMemory(openid);
  const latestReading = await findLatestReading(openid);
  const lines = latestReading && latestReading.date === date ? (latestReading.lines || []).join("\n") : "";
  const earlier = await db.collection("asks").where({ openid, date }).limit(20).get();
  const history = earlier.data
    .slice()
    .sort((left, right) => (left.createdAt || 0) - (right.createdAt || 0))
    .slice(-4)
    .flatMap((item) => [
      { role: "user", content: item.question },
      { role: "assistant", content: item.answer },
    ]);
  const key = deepSeekKey();
  if (!key) {
    throw new Error("AI 服务暂时不可用，请稍后再试");
  }
  const messages = [
    {
      role: "system",
      content: "你是炎都拾光里的生活助手。综合五行、星座、八字和紫微斗数，用几句温和的中文回答。不要写成医疗建议。不要写出出生年月日、时辰或出生地。用户问最近的安排时调用 query_upcoming；用户问过去去过哪、某年怎么过的、找某段回忆时调用 search_memories；用户明确说要记一件带日期的事时调用 create_schedule，只提出建议，由用户点确认后再保存，不要说已经记好了。",
    },
    { role: "user", content: `需要记住的信息：\n${memory && memory.text ? memory.text : "无"}\n\n今天的建议是：\n${lines}` },
  ].concat(history, [{ role: "user", content: text }]);

  const url = "https://api.deepseek.com/chat/completions";
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const first = await postJson(url, headers, {
    model: "deepseek-chat",
    temperature: 0.7,
    messages,
    tools: AI_TOOLS,
    tool_choice: "auto",
  });
  const message = (first.choices && first.choices[0] && first.choices[0].message) || {};
  let answer = String(message.content || "").trim();
  let proposal = null;
  const call = (message.tool_calls || [])[0];
  if (call && call.function) {
    let args = {};
    try {
      args = JSON.parse(call.function.arguments || "{}");
    } catch (error) {
      args = {};
    }
    if (call.function.name === "create_schedule") {
      proposal = readScheduleProposal(args);
      if (proposal) {
        answer = answer || `要记下「${proposal.title}」在 ${proposal.date} 吗？`;
      } else {
        answer = answer || "我还需要具体是哪一天，可以再说一次吗？";
      }
    } else if (call.function.name === "query_upcoming") {
      const days = clampNumber(args.days, 1, 60, 14);
      const items = await upcomingFor(openid, days);
      const second = await postJson(url, headers, {
        model: "deepseek-chat",
        temperature: 0.7,
        messages: messages.concat(
          { role: "assistant", content: message.content || "", tool_calls: message.tool_calls },
          { role: "tool", tool_call_id: call.id, content: upcomingText(items) }
        ),
      });
      const follow = (second.choices && second.choices[0] && second.choices[0].message) || {};
      answer = String(follow.content || "").trim() || upcomingText(items);
    } else if (call.function.name === "search_memories") {
      const found = await searchMemories(openid, args.keyword);
      const second = await postJson(url, headers, {
        model: "deepseek-chat",
        temperature: 0.7,
        messages: messages.concat(
          { role: "assistant", content: message.content || "", tool_calls: message.tool_calls },
          { role: "tool", tool_call_id: call.id, content: found }
        ),
      });
      const follow = (second.choices && second.choices[0] && second.choices[0].message) || {};
      answer = String(follow.content || "").trim() || found;
    } else {
      answer = answer || "这次没理解清楚，可以换个说法吗？";
    }
  }
  if (!answer) {
    throw new Error("没有得到回答");
  }
  await db.collection("asks").add({
    data: { openid, date, question: text, answer, createdAt: Date.now() },
  });
  return { ok: true, answer, proposal };
}

// ───────────────────── 相册 / 足迹 / 年度回顾 / 时间轴 ─────────────────────

const PHOTO_TIERS = ["thumb", "preview", "main", "playback", "original", "cover"];
// 照片地点是从哪来的：拍摄时记录的 GPS、用户点「用当前位置」取的、还是自己填的。
const PLACE_SOURCES = ["exif", "current", "manual"];
// 详情弹层里给人看的档位名字，顺序就是清晰度从低到高。
const TIER_LABEL = {
  thumb: "缩略图",
  preview: "预览图",
  main: "压缩版",
  playback: "播放版",
  original: "原文件",
};
const FOOTPRINT_CATEGORIES = ["travel", "date", "home", "pass", "other"];

async function memoryContext(openid) {
  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  return { user, partner, mutual: isMutual(user, partner) };
}

function memoryPartner(ctx) {
  return ctx && ctx.mutual && ctx.partner ? ctx.partner.openid : "";
}

/** 我能看到的范围：自己的全部 + 对方的「双方可见」。 */
function mineOrShared(openid, ctx) {
  const partner = memoryPartner(ctx);
  if (!partner) {
    return { creatorOpenid: openid };
  }
  return _.or([{ creatorOpenid: openid }, { creatorOpenid: partner, visibility: "both" }]);
}

function canViewDoc(doc, openid, ctx) {
  if (!doc) {
    return false;
  }
  if (doc.creatorOpenid === openid) {
    return true;
  }
  return doc.visibility === "both" && doc.creatorOpenid === memoryPartner(ctx);
}

async function tempUrlMap(fileIDs) {
  const list = Array.from(new Set((fileIDs || []).filter(Boolean))).slice(0, 300);
  const map = {};
  for (let start = 0; start < list.length; start += 50) {
    try {
      const res = await cloud.getTempFileURL({ fileList: list.slice(start, start + 50) });
      (res.fileList || []).forEach((item) => {
        if (item && item.fileID && item.tempFileURL) {
          map[item.fileID] = item.tempFileURL;
        }
      });
    } catch (error) {
      console.warn("取临时链接失败", error);
    }
  }
  return map;
}

function versionFileID(doc, tier) {
  if (!doc) {
    return "";
  }
  if (doc.versions && doc.versions[tier] && doc.versions[tier].fileID) {
    return doc.versions[tier].fileID;
  }
  if (tier === "main" && doc.fileID) {
    return doc.fileID;
  }
  return "";
}

function readVersions(value) {
  const raw = value && typeof value === "object" ? value : {};
  const color = String(raw.placeholderColor || "");
  const out = { placeholderColor: /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#E8C9C0" };
  PHOTO_TIERS.forEach((key) => {
    const entry = raw[key];
    if (!entry || !entry.fileID) {
      return;
    }
    out[key] = {
      fileID: String(entry.fileID).slice(0, 300),
      width: clampNumber(entry.width, 0, 100000, 0),
      height: clampNumber(entry.height, 0, 100000, 0),
      size: clampNumber(entry.size, 0, 4 * 1024 * 1024 * 1024, 0),
    };
  });
  return out;
}

function readPlace(value) {
  if (!value || typeof value !== "object") {
    return null;
  }
  const name = String(value.name || "").trim().slice(0, 40);
  const city = String(value.city || "").trim().slice(0, 40);
  if (!name && !city) {
    return null;
  }
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  return {
    name,
    city,
    province: String(value.province || "").trim().slice(0, 40),
    country: String(value.country || "").trim().slice(0, 40),
    latitude: Number.isFinite(latitude) ? latitude : 0,
    longitude: Number.isFinite(longitude) ? longitude : 0,
  };
}

function readAlbumIds(value, legacy) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  list.concat(legacy ? [legacy] : []).forEach((id) => {
    const text = String(id || "").trim().slice(0, 60);
    if (text && out.indexOf(text) < 0) {
      out.push(text);
    }
  });
  return out.slice(0, 10);
}

function photoAlbumIds(doc) {
  return readAlbumIds(doc && doc.albumIds, doc && doc.albumId);
}

function photoView(doc, openid, ctx, urls) {
  const thumb = versionFileID(doc, "thumb");
  const creator = doc.creatorOpenid === openid ? (ctx.user.nickName || "我") : (ctx.partner && ctx.partner.nickName) || "TA";
  return {
    id: doc._id,
    kind: doc.kind || "image",
    digest: doc.digest || "",
    isOriginal: !!doc.isOriginal,
    takenAt: doc.takenAt || "",
    monthDay: doc.monthDay || "",
    year: doc.year || 0,
    caption: doc.caption || "",
    place: doc.place || null,
    placeSource: doc.placeSource || "",
    city: doc.city || (doc.place && (doc.place.city || doc.place.name)) || "",
    albumIds: photoAlbumIds(doc),
    visibility: doc.visibility || "both",
    duration: doc.duration || 0,
    width: doc.width || 0,
    height: doc.height || 0,
    size: doc.size || 0,
    placeholderColor: (doc.versions && doc.versions.placeholderColor) || "#E8C9C0",
    thumbUrl: urls[thumb] || "",
    hasPreview: !!versionFileID(doc, "preview"),
    hasOriginal: !!versionFileID(doc, "original"),
    hasPlayback: !!versionFileID(doc, "playback"),
    mine: doc.creatorOpenid === openid,
    creator,
    likeCount: (doc.likes || []).length,
    liked: (doc.likes || []).indexOf(openid) >= 0,
    commentCount: (doc.comments || []).length,
    // 详情弹层要显示「什么时候传的」，列表页用不到也不占多少字节。
    createdAt: doc.createdAt || 0,
  };
}

async function memorySummary(openid) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const [photoCount, albumCount, capsuleCount, tripCount, footprintRes, latestRes, firstRes] = await Promise.all([
    db.collection("photos").where(scope).count(),
    db.collection("albums").where(scope).count(),
    db.collection("capsules").where(scope).count(),
    db.collection("trips").where(scope).count(),
    db.collection("footprints").where(scope).limit(500).get(),
    db.collection("photos").where(scope).orderBy("takenAt", "desc").limit(1).get(),
    db.collection("photos").where(scope).orderBy("takenAt", "asc").limit(1).get(),
  ]);
  const cities = new Set();
  footprintRes.data.forEach((item) => {
    if (item.cityId || item.city) {
      cities.add(item.cityId || item.city);
    }
  });
  const latest = latestRes.data[0] || null;
  const urls = latest ? await tempUrlMap([versionFileID(latest, "thumb")]) : {};
  return {
    ok: true,
    photoCount: photoCount.total || 0,
    albumCount: albumCount.total || 0,
    capsuleCount: capsuleCount.total || 0,
    tripCount: tripCount.total || 0,
    cityCount: cities.size,
    togetherSince: ctx.user.togetherSince || "",
    latestPhoto: latest ? photoView(latest, openid, ctx, urls) : null,
    firstDate: (firstRes.data[0] && firstRes.data[0].takenAt) || "",
    reviewYear: Number(todayShanghai().slice(0, 4)),
  };
}

async function albumSummary(openid) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const [photoRes, albumCount] = await Promise.all([
    db.collection("photos").where(scope).orderBy("takenAt", "desc").limit(500).get(),
    db.collection("albums").where(scope).count(),
  ]);
  const photos = photoRes.data;
  const cities = new Set();
  let bytes = 0;
  let originalBytes = 0;
  photos.forEach((item) => {
    if (item.place && (item.place.city || item.place.name)) {
      cities.add(item.place.city || item.place.name);
    }
    bytes += item.size || 0;
    if (item.versions && item.versions.original) {
      originalBytes += item.versions.original.size || 0;
    }
  });
  const ordered = photos.slice().sort((left, right) => (left.takenAt < right.takenAt ? 1 : left.takenAt > right.takenAt ? -1 : (right.createdAt || 0) - (left.createdAt || 0)));
  const firstDate = ordered.length ? ordered[ordered.length - 1].takenAt : "";
  const latest = ordered[0] || null;
  const urls = latest ? await tempUrlMap([versionFileID(latest, "thumb")]) : {};
  return {
    ok: true,
    count: photos.length,
    albumCount: albumCount.total || 0,
    cityCount: cities.size,
    firstDate,
    bytes,
    originalBytes,
    cover: latest ? photoView(latest, openid, ctx, urls) : null,
  };
}

async function listPhotos(openid, event) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const limit = clampNumber(event.limit, 1, 50, 30);
  const conditions = [scope];
  const albumId = String(event.albumId || "");
  if (albumId) {
    conditions.push(_.or([{ albumIds: albumId }, { albumId }]));
  }
  const year = clampNumber(event.year, 0, 2100, 0);
  if (year) {
    conditions.push({ year });
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(event.date || "")) ? String(event.date) : "";
  const month = /^\d{4}-\d{2}$/.test(String(event.month || "")) ? String(event.month) : "";
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(event.startDate || "")) ? String(event.startDate) : "";
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(event.endDate || "")) ? String(event.endDate) : "";
  if (date) {
    conditions.push({ takenAt: date });
  } else if (month) {
    conditions.push({ takenAt: _.gte(`${month}-01`).and(_.lte(`${month}-31`)) });
  } else if (startDate && endDate) {
    conditions.push({ takenAt: _.gte(startDate).and(_.lte(endDate)) });
  }
  const city = String(event.city || "").trim().slice(0, 40);
  if (city) {
    conditions.push(_.or([{ city }, { "place.city": city }]));
  }
  // 指定一批 id（心愿意外达成那张、批量操作回显用）。最多 50 张。
  const ids = Array.isArray(event.ids) ? event.ids.slice(0, 50).map(String).filter(Boolean) : [];
  if (ids.length) {
    conditions.push({ _id: _.in(ids) });
  }
  // 没归进任何相册的照片，「未分类」用它。
  // 只认 albumId 这个归一化字段：空数组在云端等值匹配不可靠，靠它会把结果查成 0 张。
  if (event.withoutAlbum === true) {
    conditions.push(_.or([{ albumId: "" }, { albumId: _.exists(false) }]));
  }
  const cursor = event.cursor && typeof event.cursor === "object" ? event.cursor : null;
  if (cursor && cursor.takenAt && cursor.createdAt) {
    conditions.push(
      _.or([
        { takenAt: _.lt(cursor.takenAt) },
        { takenAt: cursor.takenAt, createdAt: _.lt(Number(cursor.createdAt) || 0) },
      ])
    );
  }
  const where = conditions.length === 1 ? conditions[0] : _.and(conditions);
  const res = await db
    .collection("photos")
    .where(where)
    .orderBy("takenAt", "desc")
    .orderBy("createdAt", "desc")
    .limit(limit + 1)
    .get();
  const docs = res.data.slice(0, limit);
  const urls = await tempUrlMap(docs.map((doc) => versionFileID(doc, "thumb")));
  const items = docs.map((doc) => photoView(doc, openid, ctx, urls));
  const last = docs[docs.length - 1];
  return {
    ok: true,
    items,
    nextCursor: res.data.length > limit && last ? { takenAt: last.takenAt, createdAt: last.createdAt } : null,
  };
}

async function savePhoto(openid, event) {
  const ctx = await memoryContext(openid);
  const kind = event.kind === "video" ? "video" : "image";
  const digest = String(event.digest || "").trim().slice(0, 80);
  if (!digest) {
    throw new Error("文件还没准备好，请重试");
  }
  const versions = readVersions(event.versions);
  if (!versions.thumb && !(kind === "video" && versions.playback)) {
    throw new Error("文件还没传完，请稍后再试");
  }
  const duplicate = await db.collection("photos").where({ creatorOpenid: openid, digest }).limit(1).get();
  if (duplicate.data.length) {
    const urls = await tempUrlMap([versionFileID(duplicate.data[0], "thumb")]);
    return { ok: true, duplicate: true, item: photoView(duplicate.data[0], openid, ctx, urls) };
  }
  const takenAt = event.takenAt && /^\d{4}-\d{2}-\d{2}$/.test(event.takenAt) ? event.takenAt : todayShanghai();
  const albumIds = readAlbumIds(event.albumIds, event.albumId);
  for (const albumId of albumIds) {
    const album = await db.collection("albums").doc(albumId).get();
    if (!album.data || !canViewDoc(album.data, openid, ctx)) {
      throw new Error("这个相册现在用不了");
    }
  }
  const place = readPlace(event.place);
  // 地点来源要存下来：拍摄地（EXIF）和「上传时顺手取的当前位置」完全不是一回事，
  // 不区分的话用户会以为照片是在当前位置拍的。
  const placeSource = place ? (PLACE_SOURCES.indexOf(String(event.placeSource || "")) >= 0 ? String(event.placeSource) : "manual") : "";
  const data = {
    creatorOpenid: openid,
    albumId: albumIds[0] || "",
    albumIds,
    kind,
    digest,
    isOriginal: event.isOriginal === true,
    versions,
    width: clampNumber(event.width, 0, 100000, 0),
    height: clampNumber(event.height, 0, 100000, 0),
    duration: clampNumber(event.duration, 0, 24 * 60 * 60, 0),
    size: clampNumber(event.size, 0, 4 * 1024 * 1024 * 1024, 0),
    takenAt,
    monthDay: takenAt.slice(5),
    year: Number(takenAt.slice(0, 4)),
    caption: String(event.caption || "").trim().slice(0, 200),
    place,
    placeSource,
    city: (place && (place.city || place.name)) || "",
    visibility: readVisibility(event.visibility),
    likes: [],
    comments: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const added = await db.collection("photos").add({ data });
  const urls = await tempUrlMap([versionFileID(data, "thumb")]);
  return { ok: true, item: photoView({ ...data, _id: added._id }, openid, ctx, urls) };
}

async function photoDetail(openid, event) {
  const ctx = await memoryContext(openid);
  const id = String(event.id || "");
  if (!id) {
    throw new Error("缺少照片");
  }
  const res = await db.collection("photos").doc(id).get();
  const doc = res.data;
  if (!canViewDoc(doc, openid, ctx)) {
    throw new Error("这张照片现在看不了");
  }
  const tier = ["thumb", "preview", "main", "playback", "original"].indexOf(event.tier) >= 0 ? event.tier : "preview";
  const isVideo = doc.kind === "video";
  // 按清晰度一档档往下退：要原图但没原图时给压缩版，而不是退到预览图。
  // 视频只在视频档之间退（播放版 ↔ 原视频），绝不能退到 preview/thumb —— 那是封面图。
  const TIER_FALLBACK = isVideo
    ? {
        preview: ["preview", "thumb"],
        main: ["preview", "thumb"],
        thumb: ["thumb", "preview"],
        playback: ["playback", "original"],
        original: ["original", "playback"],
      }
    : {
        preview: ["preview", "main", "thumb"],
        main: ["main", "preview", "thumb"],
        playback: ["playback", "preview", "thumb"],
        original: ["original", "main", "preview", "thumb"],
        thumb: ["thumb", "preview", "main"],
      };
  const wanted = (TIER_FALLBACK[tier] || ["preview", "thumb"]).map((key) => versionFileID(doc, key)).find(Boolean) || "";
  const urls = await tempUrlMap([wanted]);
  const linked = { schedules: [], anniversaries: [], footprints: [], albums: [], wish: null, trip: null };
  const scope = mineOrShared(openid, ctx);
  const albumIds = photoAlbumIds(doc);
  if (albumIds.length) {
    const albumDocs = await Promise.all(
      albumIds.map((albumId) => db.collection("albums").doc(albumId).get().catch(() => null))
    );
    linked.albums = albumDocs
      .map((entry) => entry && entry.data)
      .filter((album) => album && canViewDoc(album, openid, ctx))
      .map((album) => ({ id: album._id, title: album.title || "" }));
  }
  const wishRes = await db.collection("wishes").where(_.and([scope, { completionPhotoId: id }])).limit(1).get();
  if (wishRes.data[0]) {
    linked.wish = { id: wishRes.data[0]._id, title: wishRes.data[0].title || "一个心愿" };
  }
  if (doc.takenAt) {
    const [schedules, anniversaries, footprints, trips] = await Promise.all([
      db.collection("schedules").where(_.and([scope, { date: doc.takenAt }])).limit(10).get(),
      db.collection("anniversaries").where(scope).limit(200).get(),
      db.collection("footprints").where(_.and([scope, { startDate: _.lte(doc.takenAt), endDate: _.gte(doc.takenAt) }])).limit(5).get(),
      db.collection("trips").where(_.and([scope, { startDate: _.lte(doc.takenAt), endDate: _.gte(doc.takenAt) }])).limit(1).get(),
    ]);
    linked.schedules = schedules.data.map((item) => ({ id: item._id, title: item.title }));
    linked.anniversaries = anniversaries.data
      .filter((item) => occursOn(item, doc.takenAt))
      .map((item) => ({ id: item._id, title: item.title }));
    linked.footprints = footprints.data.map((item) => ({ id: item._id, title: item.title, city: item.city }));
    if (trips.data[0]) {
      linked.trip = { id: trips.data[0]._id, title: trips.data[0].title || "一次旅程" };
    }
  }
  // 详情弹层要展示每一档清晰度到底有多大，没传过的档位不列。
  const files = PHOTO_TIERS.filter((key) => key !== "cover").reduce((list, key) => {
    const version = doc.versions && doc.versions[key];
    if (version && version.fileID) {
      list.push({
        tier: key,
        label: TIER_LABEL[key] || key,
        size: version.size || 0,
        width: version.width || 0,
        height: version.height || 0,
      });
    }
    return list;
  }, []);
  return {
    ok: true,
    item: photoView(doc, openid, ctx, urls),
    tier,
    url: urls[wanted] || "",
    comments: doc.comments || [],
    likes: (doc.likes || []).map((value) => (value === openid ? "我" : (ctx.partner && ctx.partner.nickName) || "TA")),
    linked,
    files,
  };
}

async function savePhotoMeta(openid, event) {
  const ctx = await memoryContext(openid);
  const id = String(event.id || "");
  const res = await db.collection("photos").doc(id).get();
  const doc = res.data;
  if (!doc) {
    throw new Error("找不到这张照片");
  }
  if (doc.creatorOpenid !== openid) {
    throw new Error("只能改自己上传的照片");
  }
  const patch = { updatedAt: Date.now() };
  if (event.caption !== undefined) {
    patch.caption = String(event.caption || "").trim().slice(0, 200);
  }
  if (event.visibility !== undefined) {
    patch.visibility = readVisibility(event.visibility);
  }
  if (event.place !== undefined) {
    const place = readPlace(event.place);
    patch.place = place;
    patch.city = (place && (place.city || place.name)) || "";
    patch.placeSource = place
      ? PLACE_SOURCES.indexOf(String(event.placeSource || "")) >= 0
        ? String(event.placeSource)
        : "manual"
      : "";
  }
  if (event.albumIds !== undefined || event.albumId !== undefined) {
    const albumIds = readAlbumIds(event.albumIds, event.albumId);
    for (const albumId of albumIds) {
      const album = await db.collection("albums").doc(albumId).get();
      if (!album.data || !canViewDoc(album.data, openid, ctx)) {
        throw new Error("这个相册现在用不了");
      }
    }
    patch.albumIds = albumIds;
    patch.albumId = albumIds[0] || "";
  }
  await db.collection("photos").doc(id).update({ data: replaceFields(patch) });
  return { ok: true };
}

/**
 * 批量改 / 清地点。照片地点分不清来源时最容易出错，所以批量操作也把来源记下来。
 * @param ids 最多 50 张；只处理自己上传的
 * @param place 传 null / 不传放 place 表示清空
 * @param placeSource 'exif' | 'current' | 'manual'
 */
async function updatePhotosPlace(openid, event) {
  const ids = Array.isArray(event.ids) ? event.ids.slice(0, 50).map(String).filter(Boolean) : [];
  if (!ids.length) {
    throw new Error("先选中照片");
  }
  const place = event.place === null || event.place === undefined ? null : readPlace(event.place);
  const placeSource = place
    ? PLACE_SOURCES.indexOf(String(event.placeSource || "")) >= 0
      ? String(event.placeSource)
      : "manual"
    : "";
  let updated = 0;
  let skipped = 0;
  for (const id of ids) {
    try {
      const res = await db.collection("photos").doc(id).get();
      const doc = res.data;
      if (!doc || doc.creatorOpenid !== openid) {
        skipped += 1;
        continue;
      }
      await db.collection("photos").doc(id).update({
        data: replaceFields({
          place,
          placeSource,
          city: (place && (place.city || place.name)) || "",
          updatedAt: Date.now(),
        }),
      });
      updated += 1;
    } catch (error) {
      skipped += 1;
    }
  }
  return { ok: true, updated, skipped };
}

async function deletePhotos(openid, event) {
  const ids = Array.isArray(event.ids) ? event.ids.slice(0, 50).map(String) : [];
  let deleted = 0;
  let skipped = 0;
  for (const id of ids) {
    try {
      const res = await db.collection("photos").doc(id).get();
      const doc = res.data;
      if (!doc || doc.creatorOpenid !== openid) {
        skipped += 1;
        continue;
      }
      await removeCloudFiles(photoFileIDs(doc));
      await db.collection("photos").doc(id).remove();
      deleted += 1;
    } catch (error) {
      skipped += 1;
    }
  }
  return { ok: true, deleted, skipped };
}

async function listAlbums(openid) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const [albumRes, photoRes] = await Promise.all([
    db.collection("albums").where(scope).orderBy("updatedAt", "desc").limit(50).get(),
    db.collection("photos").where(scope).limit(500).get(),
  ]);
  const counts = new Map();
  const covers = new Map();
  photoRes.data.forEach((item) => {
    photoAlbumIds(item).forEach((albumId) => {
      counts.set(albumId, (counts.get(albumId) || 0) + 1);
      if (!covers.has(albumId)) {
        covers.set(albumId, item);
      }
    });
  });
  const fileList = [];
  albumRes.data.forEach((item) => {
    if (item.coverFileID) {
      fileList.push(item.coverFileID);
      return;
    }
    const fallback = covers.get(item._id);
    if (fallback) {
      fileList.push(versionFileID(fallback, "thumb"));
    }
  });
  const urls = await tempUrlMap(fileList);
  return {
    ok: true,
    items: albumRes.data.map((item) => {
      const fallback = covers.get(item._id);
      const coverFileID = item.coverFileID || (fallback ? versionFileID(fallback, "thumb") : "");
      return {
        id: item._id,
        title: item.title || "",
        count: counts.get(item._id) || 0,
        coverUrl: urls[coverFileID] || "",
        mine: item.creatorOpenid === openid,
        visibility: item.visibility || "both",
        updatedAt: item.updatedAt || 0,
      };
    }),
  };
}

async function saveAlbum(openid, event) {
  const title = String(event.title || "").trim().slice(0, 30);
  if (!title) {
    throw new Error("先给相册起个名字");
  }
  const data = {
    creatorOpenid: openid,
    title,
    coverFileID: String(event.coverFileID || "").slice(0, 300),
    visibility: readVisibility(event.visibility),
    updatedAt: Date.now(),
  };
  if (event.coverPhotoId) {
    const ctx = await memoryContext(openid);
    const photo = await db.collection("photos").doc(String(event.coverPhotoId)).get();
    if (!photo.data || !canViewDoc(photo.data, openid, ctx)) {
      throw new Error("这张照片现在用不了");
    }
    data.coverFileID = versionFileID(photo.data, "thumb");
  }
  if (event.id) {
    const res = await db.collection("albums").doc(String(event.id)).get();
    if (!res.data || res.data.creatorOpenid !== openid) {
      throw new Error("只能改自己建的相册");
    }
    const patch = {
      ...data,
      coverFileID: event.coverPhotoId || event.coverFileID !== undefined ? data.coverFileID : (res.data.coverFileID || ""),
      visibility: event.visibility !== undefined ? data.visibility : (res.data.visibility || "both"),
    };
    await db.collection("albums").doc(String(event.id)).update({ data: patch });
    return { ok: true, id: String(event.id) };
  }
  const added = await db.collection("albums").add({ data: { ...data, createdAt: Date.now() } });
  return { ok: true, id: added._id };
}

async function deleteAlbum(openid, event) {
  const id = String(event.id || "");
  const res = await db.collection("albums").doc(id).get();
  if (!res.data || res.data.creatorOpenid !== openid) {
    throw new Error("只能删自己建的相册");
  }
  await db.collection("albums").doc(id).remove();
  const photos = await db.collection("photos").where(_.or([{ albumIds: id }, { albumId: id }])).limit(500).get();
  await Promise.all(
    photos.data.map((item) => {
      const albumIds = photoAlbumIds(item).filter((value) => value !== id);
      return db
        .collection("photos")
        .doc(item._id)
        .update({ data: { albumIds, albumId: albumIds[0] || "", updatedAt: Date.now() } })
        .catch(() => {});
    })
  );
  return { ok: true };
}

/** 自动相册一次扫多少张照片，只用来取封面和坐标；计数不靠它。 */
const AUTO_ALBUM_COVER_SCAN = 300;
/** 给前端匹配纪念日 / 节日用的日期清单最多返回多少天。 */
const AUTO_ALBUM_DAY_LIMIT = 120;

/**
 * 按聚合统计各组的张数，不受照片总数限制。
 * 聚合不可用时（老环境 / 权限问题）返回 null，调用方退回扫描。
 */
async function autoAlbumCounts(scope) {
  const $ = _.aggregate;
  try {
    const [monthAgg, cityAgg, dayAgg, uncategorizedRes] = await Promise.all([
      // takenAt 是 "YYYY-MM-DD" 字符串，截前 7 位就是年月
      db.collection("photos").aggregate().match(scope).group({ _id: $.substrCP(["$takenAt", 0, 7]), count: $.sum(1) }).end(),
      db.collection("photos").aggregate().match(scope).group({ _id: "$city", count: $.sum(1) }).end(),
      db.collection("photos").aggregate().match(scope).group({ _id: "$takenAt", count: $.sum(1) }).end(),
      db.collection("photos").where(_.and([scope, _.or([{ albumId: "" }, { albumId: _.exists(false) }])])).count(),
    ]);
    const toMap = (list) => {
      const map = new Map();
      (list || []).forEach((row) => {
        const key = row && row._id;
        if (key) {
          map.set(String(key), Number(row.count) || 0);
        }
      });
      return map;
    };
    return {
      months: toMap(monthAgg.list),
      cities: toMap(cityAgg.list),
      days: toMap(dayAgg.list),
      uncategorized: (uncategorizedRes && uncategorizedRes.total) || 0,
    };
  } catch (error) {
    console.warn("自动相册聚合统计失败，退回逐条扫描", error);
    return null;
  }
}

/**
 * 扫描最近若干张照片，只为拿封面缩略图和城市坐标。
 * 老照片的分组拿不到封面就显示渐变底，不影响张数。
 */
async function autoAlbumCovers(scope) {
  const res = await db
    .collection("photos")
    .where(scope)
    .orderBy("takenAt", "desc")
    .orderBy("createdAt", "desc")
    .limit(AUTO_ALBUM_COVER_SCAN)
    .field({ versions: true, takenAt: true, city: true, place: true })
    .get();
  return res.data || [];
}

/**
 * 自动相册：按时间（年月）、地点（城市）、主题（旅程 / 心愿 / 未分类）分组。
 * 张数用聚合统计，**不再受「只扫最近 500 张」的限制**；
 * 封面和坐标取最近 300 张里出现的第一个，够看就行。
 */
async function autoAlbums(openid) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const [tripRes, wishRes, totalRes, recent, counts] = await Promise.all([
    db.collection("trips").where(scope).orderBy("startDate", "desc").limit(60).get(),
    db.collection("wishes").where(scope).limit(200).get(),
    db.collection("photos").where(scope).count(),
    autoAlbumCovers(scope),
    autoAlbumCounts(scope),
  ]);

  // 封面 / 坐标：最近的照片先出现，所以第一次见到就是最新的那张。
  const monthCover = new Map();
  const cityCover = new Map();
  const cityPoint = new Map();
  const dayCover = new Map();
  const photoById = new Map();
  recent.forEach((doc) => {
    const cover = versionFileID(doc, "thumb");
    photoById.set(doc._id, doc);
    const month = doc.takenAt ? doc.takenAt.slice(0, 7) : "";
    if (month && !monthCover.has(month)) {
      monthCover.set(month, cover);
    }
    if (doc.takenAt && !dayCover.has(doc.takenAt)) {
      dayCover.set(doc.takenAt, cover);
    }
    const city = doc.city || (doc.place && (doc.place.city || doc.place.name)) || "";
    if (city) {
      if (!cityCover.has(city)) {
        cityCover.set(city, cover);
      }
      // 这个城市第一张带坐标的照片，地图上的点用它。
      if (!cityPoint.has(city) && doc.place && doc.place.latitude && doc.place.longitude) {
        cityPoint.set(city, { latitude: Number(doc.place.latitude), longitude: Number(doc.place.longitude) });
      }
    }
  });

  // 聚合失败时退回逐条扫描（最多 1000 张），保证功能还在。
  let monthCounts = counts && counts.months;
  let cityCounts = counts && counts.cities;
  let dayCounts = counts && counts.days;
  let uncategorizedCount = counts ? counts.uncategorized : 0;
  if (!counts) {
    const fallback = await db
      .collection("photos")
      .where(scope)
      .orderBy("takenAt", "desc")
      .orderBy("createdAt", "desc")
      .limit(1000)
      .get();
    monthCounts = new Map();
    cityCounts = new Map();
    dayCounts = new Map();
    (fallback.data || []).forEach((doc) => {
      const bump = (map, key) => {
        if (!key) return;
        map.set(key, (map.get(key) || 0) + 1);
      };
      if (doc.takenAt) {
        bump(monthCounts, doc.takenAt.slice(0, 7));
        bump(dayCounts, doc.takenAt);
      }
      bump(cityCounts, doc.city || (doc.place && (doc.place.city || doc.place.name)) || "");
      if (!photoAlbumIds(doc).length) {
        uncategorizedCount += 1;
      }
    });
  }

  // 旅程：把落在旅程区间里的每一天张数加起来，比再查一遍数据库省事。
  const themes = [];
  tripRes.data.forEach((trip) => {
    if (!trip.startDate) {
      return;
    }
    const start = trip.startDate;
    const end = trip.endDate || trip.startDate;
    let count = 0;
    dayCounts.forEach((value, date) => {
      if (date >= start && date <= end) {
        count += value;
      }
    });
    if (!count) {
      return;
    }
    const coverPhoto = recent.find((doc) => doc.takenAt && doc.takenAt >= start && doc.takenAt <= end);
    themes.push({
      key: `trip:${trip._id}`,
      kind: "trip",
      title: trip.title || "一次旅程",
      count,
      cover: versionFileID(coverPhoto, "thumb"),
      params: { startDate: start, endDate: end },
      sort: start,
    });
  });

  // 心愿：拍照留作达成凭证的那张，一张算一个相册。
  const wishPhotos = new Map();
  wishRes.data.forEach((wish) => {
    const photoId = String(wish.completionPhotoId || "");
    if (!photoId) {
      return;
    }
    const slot = wishPhotos.get(photoId) || [];
    slot.push(wish.title || "一个心愿");
    wishPhotos.set(photoId, slot);
  });
  wishPhotos.forEach((titles, photoId) => {
    // 只有出现在最近那批里的才知道封面；更早的心愿照样列出来，只是没封面。
    const doc = photoById.get(photoId) || null;
    themes.push({
      key: `wish:${photoId}`,
      kind: "wish",
      title: titles[0],
      count: 1,
      cover: versionFileID(doc, "thumb"),
      params: { ids: [photoId] },
      sort: (doc && doc.takenAt) || "",
    });
  });

  if (uncategorizedCount > 0) {
    const firstUncategorized = recent.find((doc) => !photoAlbumIds(doc).length);
    themes.push({
      key: "uncategorized",
      kind: "uncategorized",
      title: "未分类",
      count: uncategorizedCount,
      cover: versionFileID(firstUncategorized, "thumb"),
      params: { withoutAlbum: true },
      sort: (firstUncategorized && firstUncategorized.takenAt) || "",
    });
  }
  themes.sort((left, right) => (left.sort < right.sort ? 1 : left.sort > right.sort ? -1 : 0));

  // 一次把所有封面换成临时链接。
  // tempUrlMap 有 300 条上限：月份和城市最重要排前面，日期放最后，被挤掉也不影响主界面。
  const dayList = Array.from(dayCounts.entries())
    .sort((left, right) => (left[0] < right[0] ? 1 : -1))
    .slice(0, AUTO_ALBUM_DAY_LIMIT);
  const urls = await tempUrlMap(
    Array.from(monthCover.values())
      .concat(Array.from(cityCover.values()))
      .concat(themes.map((item) => item.cover))
      .concat(dayList.map(([date]) => dayCover.get(date)))
  );
  const withUrl = (value) => urls[value] || "";

  return {
    ok: true,
    total: (totalRes && totalRes.total) || 0,
    time: Array.from(monthCounts.entries())
      .sort((left, right) => (left[0] < right[0] ? 1 : -1))
      .map(([key, count]) => ({
        key,
        month: key,
        title: `${key.slice(0, 4)} 年 ${Number(key.slice(5, 7))} 月`,
        count,
        coverUrl: withUrl(monthCover.get(key)),
        params: { month: key },
      })),
    place: Array.from(cityCounts.entries())
      .sort((left, right) => right[1] - left[1])
      .map(([city, count]) => {
        const point = cityPoint.get(city) || {};
        return {
          key: city,
          city,
          count,
          coverUrl: withUrl(cityCover.get(city)),
          // 没有坐标（手写地点）给 0，前端不上地图但照样列出来。
          latitude: point.latitude || 0,
          longitude: point.longitude || 0,
          params: { city },
        };
      }),
    themes: themes.map((item) => ({
      key: item.key,
      kind: item.kind,
      title: item.title,
      count: item.count,
      coverUrl: withUrl(item.cover),
      params: item.params,
    })),
    days: dayList.map(([date, count]) => ({
      date,
      count,
      coverUrl: withUrl(dayCover.get(date)),
    })),
  };
}

/**
 * 批量把照片放进一个相册。只能动自己上传的，对方的不改。
 * @returns {{ok:boolean, added:number, already:number, skipped:number}}
 */
async function addPhotosToAlbum(openid, event) {
  const ctx = await memoryContext(openid);
  const albumId = String(event.albumId || "");
  const ids = Array.isArray(event.ids) ? event.ids.slice(0, 50).map(String).filter(Boolean) : [];
  if (!albumId) {
    throw new Error("先选一个相册");
  }
  if (!ids.length) {
    throw new Error("先选要加的照片");
  }
  const album = await db.collection("albums").doc(albumId).get().catch(() => null);
  if (!album || !album.data || !canViewDoc(album.data, openid, ctx)) {
    throw new Error("这个相册现在用不了");
  }
  let added = 0;
  let already = 0;
  let skipped = 0;
  let full = 0;
  for (const id of ids) {
    try {
      const res = await db.collection("photos").doc(id).get();
      const doc = res.data;
      if (!doc || doc.creatorOpenid !== openid) {
        skipped += 1;
        continue;
      }
      const current = photoAlbumIds(doc);
      if (current.indexOf(albumId) >= 0) {
        already += 1;
        continue;
      }
      if (current.length >= 10) {
        full += 1;
        continue;
      }
      const albumIds = current.concat(albumId);
      await db.collection("photos").doc(id).update({
        data: { albumIds, albumId: albumIds[0] || albumId, updatedAt: Date.now() },
      });
      added += 1;
    } catch (error) {
      skipped += 1;
    }
  }
  if (added) {
    await db.collection("albums").doc(albumId).update({ data: { updatedAt: Date.now() } }).catch(() => {});
  }
  return { ok: true, added, already, skipped, full };
}

async function likePhoto(openid, event) {
  const ctx = await memoryContext(openid);
  const id = String(event.id || "");
  const res = await db.collection("photos").doc(id).get();
  const doc = res.data;
  if (!canViewDoc(doc, openid, ctx)) {
    throw new Error("这张照片现在看不了");
  }
  const likes = Array.isArray(doc.likes) ? doc.likes.slice() : [];
  const index = likes.indexOf(openid);
  if (index >= 0) {
    likes.splice(index, 1);
  } else {
    likes.push(openid);
  }
  await db.collection("photos").doc(id).update({ data: { likes: likes.slice(0, 2), updatedAt: Date.now() } });
  return { ok: true, liked: index < 0, likeCount: Math.min(2, likes.length) };
}

async function commentPhoto(openid, event) {
  const ctx = await memoryContext(openid);
  const id = String(event.id || "");
  const text = String(event.text || "").trim().slice(0, 100);
  if (!text) {
    throw new Error("先写一句");
  }
  const res = await db.collection("photos").doc(id).get();
  const doc = res.data;
  if (!canViewDoc(doc, openid, ctx)) {
    throw new Error("这张照片现在看不了");
  }
  const comments = Array.isArray(doc.comments) ? doc.comments.slice(-49) : [];
  if ((doc.comments || []).length >= 50) {
    throw new Error("这张照片的评论到上限了");
  }
  const name = openid === ctx.user.openid ? (ctx.user.nickName || "我") : (ctx.partner && ctx.partner.nickName) || "TA";
  comments.push({ openid, name, text, at: Date.now() });
  await db.collection("photos").doc(id).update({ data: { comments, updatedAt: Date.now() } });
  return { ok: true, comments };
}

async function memoriesToday(openid) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const today = todayShanghai();
  const monthDay = today.slice(5);
  const year = Number(today.slice(0, 4));
  const res = await db.collection("photos")
    .where(_.and([scope, { monthDay, year: _.lt(year) }]))
    .orderBy("takenAt", "desc")
    .limit(12)
    .get();
  const urls = await tempUrlMap(res.data.map((doc) => versionFileID(doc, "thumb")));
  return { ok: true, monthDay, items: res.data.map((doc) => photoView(doc, openid, ctx, urls)) };
}

function readCoordinates(event) {
  const latitude = Number(event.latitude);
  const longitude = Number(event.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error("没有拿到位置");
  }
  return { latitude, longitude };
}

async function searchPlace(event) {
  const keyword = String(event.keyword || "").trim().slice(0, 40);
  if (!keyword) {
    throw new Error("先输入城市名");
  }
  const config = qweatherConfig();
  if (!config.host || !config.kid || !config.sub || !config.iss) {
    throw new Error("天气服务暂时不可用");
  }
  const data = await qweatherGet(config, "/geo/v2/city/lookup", { location: keyword, number: "10" });
  const items = (data.location || []).map((item) => ({
    cityId: String(item.id || ""),
    name: String(item.name || ""),
    province: String(item.adm1 || ""),
    city: String(item.adm2 || item.name || ""),
    country: String(item.country || ""),
    latitude: Number(item.lat),
    longitude: Number(item.lon),
  }));
  return { ok: true, items };
}

async function reversePlace(event) {
  const { latitude, longitude } = readCoordinates(event);
  const config = qweatherConfig();
  if (!config.host || !config.kid || !config.sub || !config.iss) {
    throw new Error("天气服务暂时不可用");
  }
  const point = `${Number(longitude).toFixed(2)},${Number(latitude).toFixed(2)}`;
  const data = await qweatherGet(config, "/geo/v2/city/lookup", { location: point, number: "1" });
  const item = (data.location || [])[0] || {};
  return {
    ok: true,
    place: {
      cityId: String(item.id || ""),
      name: String(item.name || "当前位置"),
      province: String(item.adm1 || ""),
      city: String(item.adm2 || item.name || ""),
      country: String(item.country || ""),
      latitude,
      longitude,
    },
  };
}

function dayDiff(start, end) {
  const left = new Date(`${start}T00:00:00+08:00`).getTime();
  const right = new Date(`${end}T00:00:00+08:00`).getTime();
  if (!Number.isFinite(left) || !Number.isFinite(right)) {
    return 1;
  }
  return Math.max(1, Math.round((right - left) / 86400000) + 1);
}

function footprintView(doc, openid, urls) {
  const coverFileID = doc.coverFileID || "";
  return {
    id: doc._id,
    tripId: doc.tripId || "",
    title: doc.title || "",
    city: doc.city || "",
    cityId: doc.cityId || "",
    province: doc.province || "",
    country: doc.country || "",
    latitude: doc.latitude || 0,
    longitude: doc.longitude || 0,
    address: doc.address || "",
    startDate: doc.startDate || "",
    endDate: doc.endDate || doc.startDate || "",
    days: dayDiff(doc.startDate || todayShanghai(), doc.endDate || doc.startDate || todayShanghai()),
    category: doc.category || "travel",
    note: doc.note || "",
    photoIds: Array.isArray(doc.photoIds) ? doc.photoIds : [],
    voiceFileID: doc.voiceFileID || "",
    visibility: doc.visibility || "both",
    mine: doc.creatorOpenid === openid,
    coverUrl: urls[coverFileID] || "",
  };
}

async function listFootprints(openid, event) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const conditions = [scope];
  const year = clampNumber(event.year, 0, 2100, 0);
  if (year) {
    conditions.push({ startDate: _.gte(`${year}-01-01`).and(_.lte(`${year}-12-31`)) });
  }
  const category = String(event.category || "");
  if (FOOTPRINT_CATEGORIES.indexOf(category) >= 0) {
    conditions.push({ category });
  }
  const tripId = String(event.tripId || "");
  if (tripId) {
    conditions.push({ tripId });
  }
  const limit = clampNumber(event.limit, 1, 100, 50);
  const where = conditions.length === 1 ? conditions[0] : _.and(conditions);
  const res = await db.collection("footprints").where(where).orderBy("startDate", "desc").limit(limit).get();
  const urls = await tempUrlMap(res.data.map((doc) => doc.coverFileID));
  return { ok: true, items: res.data.map((doc) => footprintView(doc, openid, urls)) };
}

async function saveFootprint(openid, event) {
  const ctx = await memoryContext(openid);
  const city = String(event.city || "").trim().slice(0, 40);
  const title = String(event.title || "").trim().slice(0, 40) || city;
  if (!title) {
    throw new Error("先写个地方名");
  }
  const startDate = event.startDate && /^\d{4}-\d{2}-\d{2}$/.test(event.startDate) ? event.startDate : todayShanghai();
  const endDate = event.endDate && /^\d{4}-\d{2}-\d{2}$/.test(event.endDate) ? event.endDate : startDate;
  if (endDate < startDate) {
    throw new Error("结束日不能早于开始日");
  }
  const tripId = String(event.tripId || "");
  if (tripId) {
    const trip = await db.collection("trips").doc(tripId).get();
    if (!trip.data || !canViewDoc(trip.data, openid, ctx)) {
      throw new Error("这次旅程现在用不了");
    }
  }
  const latitude = Number(event.latitude);
  const longitude = Number(event.longitude);
  const category = FOOTPRINT_CATEGORIES.indexOf(event.category) >= 0 ? event.category : "travel";
  const photoIds = Array.isArray(event.photoIds) ? event.photoIds.slice(0, 9).map(String) : [];
  const data = {
    creatorOpenid: openid,
    tripId,
    title,
    city,
    cityId: String(event.cityId || "").slice(0, 40),
    province: String(event.province || "").slice(0, 40),
    country: String(event.country || "").slice(0, 40),
    latitude: Number.isFinite(latitude) ? latitude : 0,
    longitude: Number.isFinite(longitude) ? longitude : 0,
    address: String(event.address || "").trim().slice(0, 120),
    startDate,
    endDate,
    category,
    note: String(event.note || "").trim().slice(0, 200),
    photoIds,
    coverFileID: String(event.coverFileID || "").slice(0, 300),
    voiceFileID: String(event.voiceFileID || "").slice(0, 300),
    visibility: readVisibility(event.visibility),
    updatedAt: Date.now(),
  };
  if (event.id) {
    const res = await db.collection("footprints").doc(String(event.id)).get();
    if (!res.data || res.data.creatorOpenid !== openid) {
      throw new Error("只能改自己记的足迹");
    }
    await db.collection("footprints").doc(String(event.id)).update({ data });
    return { ok: true, id: String(event.id) };
  }
  const added = await db.collection("footprints").add({ data: { ...data, createdAt: Date.now() } });
  return { ok: true, id: added._id };
}

async function deleteFootprint(openid, event) {
  const id = String(event.id || "");
  const res = await db.collection("footprints").doc(id).get();
  const doc = res.data;
  if (!doc || doc.creatorOpenid !== openid) {
    throw new Error("只能删自己记的足迹");
  }
  await removeCloudFiles([doc.coverFileID, doc.voiceFileID].filter(Boolean));
  await db.collection("footprints").doc(id).remove();
  return { ok: true };
}

async function footprintSummary(openid) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const [footRes, tripRes] = await Promise.all([
    db.collection("footprints").where(scope).orderBy("startDate", "desc").limit(500).get(),
    db.collection("trips").where(scope).orderBy("startDate", "desc").limit(100).get(),
  ]);
  const cities = new Map();
  const provinces = new Set();
  const years = new Set();
  let dayCount = 0;
  footRes.data.forEach((item) => {
    const key = item.cityId || item.city || item.title;
    if (key) {
      const current = cities.get(key) || { city: item.city || item.title, province: item.province || "", count: 0, firstDate: item.startDate, lastDate: item.startDate };
      current.count += 1;
      if (item.startDate < current.firstDate) current.firstDate = item.startDate;
      if (item.startDate > current.lastDate) current.lastDate = item.startDate;
      cities.set(key, current);
    }
    if (item.province) provinces.add(item.province);
    if (item.startDate) years.add(item.startDate.slice(0, 4));
    if (!item.tripId) dayCount += dayDiff(item.startDate, item.endDate);
  });
  const tripDays = tripRes.data.reduce((sum, item) => sum + dayDiff(item.startDate, item.endDate), 0);
  const coverFiles = tripRes.data.map((item) => item.coverFileID).filter(Boolean);
  footRes.data.forEach((item) => {
    if (item.tripId && item.coverFileID) coverFiles.push(item.coverFileID);
  });
  const urls = await tempUrlMap(coverFiles);
  const firstCoverByTrip = new Map();
  footRes.data.forEach((item) => {
    if (item.tripId && item.coverFileID && !firstCoverByTrip.has(item.tripId)) {
      firstCoverByTrip.set(item.tripId, item.coverFileID);
    }
  });
  return {
    ok: true,
    cityCount: cities.size,
    provinceCount: provinces.size,
    tripCount: tripRes.data.length,
    footprintCount: footRes.data.length,
    dayCount: dayCount + tripDays,
    years: Array.from(years).sort().reverse(),
    cities: Array.from(cities.values()).sort((left, right) => (left.firstDate < right.firstDate ? 1 : -1)),
    trips: tripRes.data.map((item) => ({
      id: item._id,
      title: item.title || "",
      startDate: item.startDate || "",
      endDate: item.endDate || item.startDate || "",
      days: dayDiff(item.startDate, item.endDate),
      coverUrl: urls[item.coverFileID || firstCoverByTrip.get(item._id) || ""] || "",
      mine: item.creatorOpenid === openid,
    })),
  };
}

async function listTrips(openid) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const [tripRes, footRes] = await Promise.all([
    db.collection("trips").where(scope).orderBy("startDate", "desc").limit(100).get(),
    db.collection("footprints").where(scope).limit(500).get(),
  ]);
  const stats = new Map();
  footRes.data.forEach((item) => {
    if (!item.tripId) return;
    const current = stats.get(item.tripId) || { count: 0, cities: new Set() };
    current.count += 1;
    if (item.city || item.title) current.cities.add(item.city || item.title);
    stats.set(item.tripId, current);
  });
  const urls = await tempUrlMap(tripRes.data.map((item) => item.coverFileID));
  return {
    ok: true,
    items: tripRes.data.map((item) => {
      const current = stats.get(item._id) || { count: 0, cities: new Set() };
      return {
        id: item._id,
        title: item.title || "",
        startDate: item.startDate || "",
        endDate: item.endDate || item.startDate || "",
        days: dayDiff(item.startDate, item.endDate),
        coverUrl: urls[item.coverFileID] || "",
        footprintCount: current.count,
        cityCount: current.cities.size,
        mine: item.creatorOpenid === openid,
        visibility: item.visibility || "both",
      };
    }),
  };
}

async function saveTrip(openid, event) {
  const title = String(event.title || "").trim().slice(0, 40);
  if (!title) {
    throw new Error("先给这次旅程起个名字");
  }
  const startDate = event.startDate && /^\d{4}-\d{2}-\d{2}$/.test(event.startDate) ? event.startDate : todayShanghai();
  const endDate = event.endDate && /^\d{4}-\d{2}-\d{2}$/.test(event.endDate) ? event.endDate : startDate;
  if (endDate < startDate) {
    throw new Error("结束日不能早于开始日");
  }
  const data = {
    creatorOpenid: openid,
    title,
    startDate,
    endDate,
    coverFileID: String(event.coverFileID || "").slice(0, 300),
    visibility: readVisibility(event.visibility),
    updatedAt: Date.now(),
  };
  if (event.id) {
    const res = await db.collection("trips").doc(String(event.id)).get();
    if (!res.data || res.data.creatorOpenid !== openid) {
      throw new Error("只能改自己建的旅程");
    }
    const patch = {
      ...data,
      coverFileID: event.coverFileID !== undefined ? data.coverFileID : (res.data.coverFileID || ""),
      visibility: event.visibility !== undefined ? data.visibility : (res.data.visibility || "both"),
    };
    await db.collection("trips").doc(String(event.id)).update({ data: patch });
    return { ok: true, id: String(event.id) };
  }
  const added = await db.collection("trips").add({ data: { ...data, createdAt: Date.now() } });
  return { ok: true, id: added._id };
}

async function deleteTrip(openid, event) {
  const id = String(event.id || "");
  const res = await db.collection("trips").doc(id).get();
  if (!res.data || res.data.creatorOpenid !== openid) {
    throw new Error("只能删自己建的旅程");
  }
  await db.collection("trips").doc(id).remove();
  const footRes = await db.collection("footprints").where({ creatorOpenid: openid, tripId: id }).limit(500).get();
  await Promise.all(footRes.data.map((item) => db.collection("footprints").doc(item._id).update({ data: { tripId: "" } }).catch(() => {})));
  return { ok: true };
}

async function saveVoice(openid, event) {
  const ctx = await memoryContext(openid);
  const targetType = ["capsule", "note", "photo", "footprint"].indexOf(event.targetType) >= 0 ? event.targetType : "";
  const targetId = String(event.targetId || "");
  const fileID = String(event.fileID || "").slice(0, 300);
  const duration = clampNumber(event.duration, 0, 600, 0);
  if (!targetType || !targetId || !fileID) {
    throw new Error("录音还没准备好");
  }
  const collection = targetType === "capsule" ? "capsules" : targetType === "note" ? "notes" : targetType === "photo" ? "photos" : "footprints";
  const res = await db.collection(collection).doc(targetId).get();
  const doc = res.data;
  if (!doc) {
    throw new Error("找不到要挂语音的内容");
  }
  if (targetType === "note") {
    if (doc.fromOpenid !== openid && doc.toOpenid !== openid) {
      throw new Error("不能给这条留言加语音");
    }
  } else if (doc.creatorOpenid !== openid) {
    throw new Error("只能给自己的内容加语音");
  }
  const added = await db.collection("voices").add({
    data: { creatorOpenid: openid, targetType, targetId, fileID, duration, createdAt: Date.now() },
  });
  await db.collection(collection).doc(targetId).update({ data: { voiceFileID: fileID, voiceDuration: duration, updatedAt: Date.now() } });
  return { ok: true, id: added._id, fileID, duration };
}

async function deleteVoice(openid, event) {
  const id = String(event.id || "");
  const res = await db.collection("voices").doc(id).get();
  const doc = res.data;
  if (!doc || doc.creatorOpenid !== openid) {
    throw new Error("只能删自己的语音");
  }
  await removeCloudFiles([doc.fileID]);
  await db.collection("voices").doc(id).remove();
  const collection = doc.targetType === "capsule" ? "capsules" : doc.targetType === "note" ? "notes" : doc.targetType === "photo" ? "photos" : "footprints";
  try {
    const target = await db.collection(collection).doc(doc.targetId).get();
    if (target.data && target.data.voiceFileID === doc.fileID) {
      await db.collection(collection).doc(doc.targetId).update({ data: { voiceFileID: "", voiceDuration: 0 } });
    }
  } catch (error) {
    // 目标可能已经删了，忽略
  }
  return { ok: true };
}

async function voiceDetail(openid, event) {
  const ctx = await memoryContext(openid);
  const id = String(event.id || "");
  const res = await db.collection("voices").doc(id).get();
  const doc = res.data;
  if (!doc) {
    throw new Error("找不到这段语音");
  }
  const collection = doc.targetType === "capsule" ? "capsules" : doc.targetType === "note" ? "notes" : doc.targetType === "photo" ? "photos" : "footprints";
  const target = await db.collection(collection).doc(doc.targetId).get();
  const targetDoc = target.data;
  let allowed = doc.creatorOpenid === openid;
  if (!allowed && targetDoc) {
    if (doc.targetType === "note") {
      allowed = targetDoc.fromOpenid === openid || targetDoc.toOpenid === openid;
    } else {
      allowed = canViewDoc(targetDoc, openid, ctx);
    }
  }
  if (!allowed) {
    throw new Error("这段语音现在听不了");
  }
  const urls = await tempUrlMap([doc.fileID]);
  return { ok: true, url: urls[doc.fileID] || "", duration: doc.duration || 0 };
}

function timelineDate(value) {
  return value || "";
}

function timelineName(targetOpenid, openid, ctx) {
  if (!targetOpenid) return "TA";
  if (targetOpenid === openid) return ctx.user.nickName || "我";
  if (ctx.partner && targetOpenid === ctx.partner.openid) return ctx.partner.nickName || "TA";
  return "TA";
}

async function listTimeline(openid, event) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const offset = clampNumber(event.offset, 0, 5000, 0);
  const limit = clampNumber(event.limit, 5, 50, 30);
  const [photoRes, footRes, annRes, capRes, noteRes, wishRes] = await Promise.all([
    db.collection("photos").where(scope).orderBy("takenAt", "desc").limit(60).get(),
    db.collection("footprints").where(scope).orderBy("startDate", "desc").limit(60).get(),
    db.collection("anniversaries").where(scope).limit(60).get(),
    db.collection("capsules").where(scope).limit(60).get(),
    db.collection("notes").where(_.or([{ fromOpenid: openid }, { toOpenid: openid }])).limit(200).get(),
    db.collection("wishes").where(scope).limit(60).get(),
  ]);
  const urls = await tempUrlMap(photoRes.data.map((doc) => versionFileID(doc, "thumb")).concat(footRes.data.map((doc) => doc.coverFileID)));
  const items = [];
  photoRes.data.forEach((doc) => {
    const actor = timelineName(doc.creatorOpenid, openid, ctx);
    const placeText = (doc.place && (doc.place.name || doc.place.city)) || "";
    items.push({
      key: `photo:${doc._id}`,
      type: "photo",
      id: doc._id,
      date: timelineDate(doc.takenAt),
      createdAt: doc.createdAt || 0,
      title: doc.caption || (doc.kind === "video" ? "一段视频" : "一张照片"),
      subtitle: [actor + (doc.kind === "video" ? " 拍的视频" : " 拍的"), placeText].filter(Boolean).join(" · "),
      actor,
      thumbUrl: urls[versionFileID(doc, "thumb")] || "",
      link: { page: "viewer", params: {} },
    });
  });
  footRes.data.forEach((doc) => {
    const actor = timelineName(doc.creatorOpenid, openid, ctx);
    items.push({
      key: `footprint:${doc._id}`,
      type: "footprint",
      id: doc._id,
      date: timelineDate(doc.startDate),
      createdAt: doc.createdAt || 0,
      title: doc.title || doc.city || "去过一个地方",
      subtitle: [actor + " 记下的", [doc.city, doc.province].filter(Boolean).join(" · ")].filter(Boolean).join(" · "),
      actor,
      thumbUrl: urls[doc.coverFileID] || "",
      link: { page: "/pages/footprint/city", params: { city: doc.city || doc.title || "" } },
    });
  });
  annRes.data.forEach((doc) => {
    const today = todayShanghai();
    const currentYear = Number(today.slice(0, 4));
    const date = doc.yearly === false
      ? firstOccurrenceSolar(doc)
      : occurrenceInSolarYear(doc, currentYear) || nextOccurrenceOf(doc, today);
    if (!date) {
      return;
    }
    const actor = timelineName(doc.creatorOpenid, openid, ctx);
    const calendar = doc.calendar === "lunar" ? "lunar" : "solar";
    const label = `${calendar === "lunar" ? "农历" : ""}${doc.month || 1}月${doc.day || 1}日`;
    items.push({
      key: `anniversary:${doc._id}`,
      type: "anniversary",
      id: doc._id,
      date,
      createdAt: doc.createdAt || 0,
      title: doc.title || "纪念日",
      subtitle: [actor + " 记下的", label].join(" · "),
      actor,
      thumbUrl: "",
      link: { page: "records", params: { id: doc._id } },
    });
  });
  capRes.data.forEach((doc) => {
    const created = doc.createdAt ? new Date(doc.createdAt) : null;
    const date = created ? `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}-${String(created.getDate()).padStart(2, "0")}` : doc.openAt || "";
    const actor = timelineName(doc.creatorOpenid, openid, ctx);
    items.push({
      key: `capsule:${doc._id}`,
      type: "capsule",
      id: doc._id,
      date,
      createdAt: doc.createdAt || 0,
      title: doc.title || "时光胶囊",
      subtitle: [actor + " 封的", `${doc.openAt || ""} 开启`].filter(Boolean).join(" · "),
      actor,
      thumbUrl: "",
      link: { page: "/pages/capsule/index", params: { id: doc._id } },
    });
  });
  // 留言按条追加，条数会越来越多：先在内存里挑出最近的 60 条，时间轴才不会被旧话挤满
  noteRes.data
    .slice()
    .sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0))
    .slice(0, 60)
    .forEach((doc) => {
    const created = doc.createdAt ? new Date(doc.createdAt) : null;
    const date = created ? `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}-${String(created.getDate()).padStart(2, "0")}` : "";
    const fromName = timelineName(doc.fromOpenid, openid, ctx);
    const toName = timelineName(doc.toOpenid, openid, ctx);
    const mine = doc.fromOpenid === openid;
    items.push({
      key: `note:${doc._id}`,
      type: "note",
      id: doc._id,
      date,
      createdAt: doc.createdAt || 0,
      title: doc.text || "一句留言",
      subtitle: mine ? `我给 ${toName} 的留言` : `${fromName} 给我的留言`,
      actor: fromName,
      fromName,
      toName,
      thumbUrl: "",
      link: { page: "note", params: {} },
    });
  });
  wishRes.data.forEach((doc) => {
    const created = doc.createdAt ? new Date(doc.createdAt) : null;
    const date = created ? `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}-${String(created.getDate()).padStart(2, "0")}` : "";
    const actor = timelineName(doc.creatorOpenid, openid, ctx);
    const state = doc.status === "done" ? "已实现" : doc.status === "doing" ? "在做" : "想做";
    items.push({
      key: `wish:${doc._id}`,
      type: "wish",
      id: doc._id,
      date,
      createdAt: doc.createdAt || 0,
      title: doc.title || "心愿",
      subtitle: [actor + " 记下的", state].join(" · "),
      actor,
      thumbUrl: "",
      link: { page: "records", params: { id: doc._id } },
    });
  });
  items.sort((left, right) => {
    if (left.date !== right.date) return left.date < right.date ? 1 : -1;
    return (right.createdAt || 0) - (left.createdAt || 0);
  });
  const type = String(event.type || "");
  const filtered = type ? items.filter((item) => item.type === type) : items;
  const start = Math.min(offset, filtered.length);
  const page = filtered.slice(start, start + limit);
  return { ok: true, items: page, nextOffset: start + limit < filtered.length ? start + limit : null };
}

function reviewKeywords(stats) {
  const list = [];
  if (stats.photoCount >= 200) list.push("相册富翁");
  if (stats.monthPeak >= 6 && stats.monthPeak <= 8) list.push("盛夏收藏家");
  if (stats.tripCount >= 3) list.push("在路上");
  if (stats.decisionCount >= 10) list.push("选择困难终结者");
  if (stats.capsuleCount >= 3) list.push("写给未来的人");
  if (stats.noteCount >= 20) list.push("话很多的爱人");
  if (stats.recordCount >= 100) list.push("把日子过成计划");
  if (stats.wishDone >= 3) list.push("说到做到");
  if (!list.length) list.push("慢慢来的人");
  return list.slice(0, 3);
}

function signedDays(from, to) {
  const left = new Date(`${from}T00:00:00+08:00`).getTime();
  const right = new Date(`${to}T00:00:00+08:00`).getTime();
  if (!Number.isFinite(left) || !Number.isFinite(right)) {
    return 0;
  }
  return Math.round((right - left) / 86400000);
}

function monthOfDate(value) {
  const month = Number(String(value || "").slice(5, 7));
  return month >= 1 && month <= 12 ? month : 0;
}

function reviewKeywordItems(stats, insights) {
  const items = [];
  const add = (text, reason) => items.push({ text, reason });
  if (stats.photoCount >= 200) add("相册富翁", `今年 ${stats.photoCount} 张照片`);
  if (stats.monthPeak >= 6 && stats.monthPeak <= 8) add("盛夏收藏家", `${stats.monthPeak} 月拍了 ${stats.monthPeakCount} 张`);
  if (stats.tripCount >= 3) add("在路上", `${stats.tripCount} 次旅行，${insights.totalTripDays} 天在路上`);
  if (stats.decisionCount >= 10) add("选择困难终结者", `${stats.decisionCount} 个决定`);
  if (stats.capsuleCount >= 3) add("写给未来的人", `${stats.capsuleCount} 个胶囊`);
  if (stats.noteCount >= 20) add("话很多的爱人", `${stats.noteCount} 句留言`);
  if (stats.recordCount >= 100) add("把日子过成计划", `${stats.recordCount} 条记录`);
  if (stats.wishDone >= 3) add("说到做到", `完成 ${stats.wishDone} 个心愿`);
  if (!items.length) add("慢慢来的人", "日子还长");
  return items.slice(0, 6);
}

async function annualReview(openid, event) {
  const ctx = await memoryContext(openid);
  const scope = mineOrShared(openid, ctx);
  const year = clampNumber(event.year, 2000, 2100, Number(todayShanghai().slice(0, 4)));
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const prevStart = `${year - 1}-01-01`;
  const prevEnd = `${year - 1}-12-31`;
  // 留言的时间戳是毫秒，用东八区的年初到年末圈定这一年，避免云函数按 UTC 算错边界
  const noteStart = Date.parse(`${start}T00:00:00+08:00`);
  const noteEnd = Date.parse(`${end}T23:59:59.999+08:00`);
  const [photoRes, footRes, allFootRes, tripRes, scheduleRes, annRes, birthdayRes, wishRes, decisionRes, capsuleRes, noteRes, prevPhotoRes, prevScheduleRes, prevWishRes] = await Promise.all([
    db.collection("photos").where(_.and([scope, { takenAt: _.gte(start).and(_.lte(end)) }])).orderBy("takenAt", "asc").limit(500).get(),
    db.collection("footprints").where(_.and([scope, { startDate: _.gte(start).and(_.lte(end)) }])).limit(200).get(),
    db.collection("footprints").where(scope).limit(500).get(),
    db.collection("trips").where(_.and([scope, { startDate: _.gte(start).and(_.lte(end)) }])).limit(100).get(),
    db.collection("schedules").where(_.and([scope, { date: _.gte(start).and(_.lte(end)) }])).limit(300).get(),
    db.collection("anniversaries").where(scope).limit(200).get(),
    db.collection("birthdays").where(scope).limit(100).get(),
    db.collection("wishes").where(scope).limit(200).get(),
    db.collection("decisions").where(scope).limit(200).get(),
    db.collection("capsules").where(scope).limit(100).get(),
    db.collection("notes")
      .where(_.and([_.or([{ fromOpenid: openid }, { toOpenid: openid }]), { createdAt: _.gte(noteStart).and(_.lte(noteEnd)) }]))
      .limit(500)
      .get(),
    db.collection("photos").where(_.and([scope, { takenAt: _.gte(prevStart).and(_.lte(prevEnd)) }])).count(),
    db.collection("schedules").where(_.and([scope, { date: _.gte(prevStart).and(_.lte(prevEnd)) }])).count(),
    db.collection("wishes").where(_.and([scope, { status: "done" }, { completedAt: _.gte(prevStart).and(_.lte(prevEnd)) }])).count(),
  ]);
  const months = new Array(12).fill(0);
  const monthDocs = new Array(12).fill(null);
  photoRes.data.forEach((item) => {
    const month = monthOfDate(item.takenAt);
    if (month) {
      months[month - 1] += 1;
      if (!monthDocs[month - 1]) {
        monthDocs[month - 1] = item;
      }
    }
  });
  const monthShotDocs = monthDocs.map((doc, index) => ({ month: index + 1, count: months[index], doc }));
  const monthUrls = await tempUrlMap(monthShotDocs.map((entry) => (entry.doc ? versionFileID(entry.doc, "thumb") : "")));
  const monthShots = monthShotDocs.map((entry, index) => ({
    month: entry.month,
    count: entry.count,
    delta: index === 0 ? 0 : entry.count - months[index - 1],
    id: entry.doc ? entry.doc._id : "",
    thumbUrl: entry.doc ? monthUrls[versionFileID(entry.doc, "thumb")] || "" : "",
    caption: entry.doc ? entry.doc.caption || "" : "",
  }));

  const cityMap = new Map();
  allFootRes.data.forEach((item) => {
    const name = item.city || item.title;
    if (!name) return;
    const current = cityMap.get(name) || { city: name, count: 0, firstDate: item.startDate || "", totalCount: 0 };
    current.totalCount += 1;
    if (item.startDate && (!current.firstDate || item.startDate < current.firstDate)) {
      current.firstDate = item.startDate;
    }
    cityMap.set(name, current);
  });
  footRes.data.forEach((item) => {
    const name = item.city || item.title;
    if (!name) return;
    const current = cityMap.get(name) || { city: name, count: 0, firstDate: item.startDate || "", totalCount: 0 };
    current.count += 1;
    cityMap.set(name, current);
  });
  const cityStats = Array.from(cityMap.values())
    .map((item) => ({ ...item, isNew: String(item.firstDate || "").startsWith(String(year)) }))
    .filter((item) => item.count > 0)
    .sort((left, right) => right.count - left.count || left.city.localeCompare(right.city));
  const citySet = new Set(cityStats.map((item) => item.city));
  const newCities = cityStats.filter((item) => item.isNew).map((item) => item.city).slice(0, 8);
  const mostVisitedCity = cityStats[0] || null;

  const photoCityMap = new Map();
  photoRes.data.forEach((item) => {
    const name = (item.place && (item.place.city || item.place.name)) || item.city || "";
    if (!name) return;
    photoCityMap.set(name, (photoCityMap.get(name) || 0) + 1);
  });
  const mostPhotographedCity = Array.from(photoCityMap.entries())
    .map(([city, count]) => ({ city, count }))
    .sort((left, right) => right.count - left.count)[0] || null;

  const dayMap = new Map();
  photoRes.data.forEach((item) => {
    if (!item.takenAt) return;
    dayMap.set(item.takenAt, (dayMap.get(item.takenAt) || 0) + 1);
  });
  const busiestDay = Array.from(dayMap.entries())
    .map(([date, count]) => ({ date, count }))
    .sort((left, right) => right.count - left.count || (left.date < right.date ? 1 : -1))[0] || null;

  const recordMonths = new Array(12).fill(0);
  photoRes.data.forEach((item) => {
    const month = monthOfDate(item.takenAt);
    if (month) recordMonths[month - 1] += 1;
  });
  footRes.data.forEach((item) => {
    const month = monthOfDate(item.startDate);
    if (month) recordMonths[month - 1] += 1;
  });
  scheduleRes.data.forEach((item) => {
    const month = monthOfDate(item.date);
    if (month) recordMonths[month - 1] += 1;
  });
  const busiestMonthCount = Math.max.apply(null, recordMonths.concat([0]));
  const busiestMonth = busiestMonthCount
    ? { month: recordMonths.indexOf(busiestMonthCount) + 1, count: busiestMonthCount }
    : null;

  const sortedTrips = tripRes.data.slice().sort((left, right) => (left.startDate < right.startDate ? -1 : 1));
  const firstTrip = sortedTrips[0] ? { title: sortedTrips[0].title || "旅程", startDate: sortedTrips[0].startDate, endDate: sortedTrips[0].endDate } : null;
  const lastTrip = sortedTrips.length ? { title: sortedTrips[sortedTrips.length - 1].title || "旅程", startDate: sortedTrips[sortedTrips.length - 1].startDate, endDate: sortedTrips[sortedTrips.length - 1].endDate } : null;
  let longestTrip = null;
  let totalTripDays = 0;
  tripRes.data.forEach((item) => {
    const days = item.startDate && item.endDate ? dayDiff(item.startDate, item.endDate) : 1;
    totalTripDays += days;
    if (!longestTrip || days > longestTrip.days) {
      longestTrip = { title: item.title || "旅程", days };
    }
  });

  const today = todayShanghai();
  const anniversaries = [];
  annRes.data.forEach((item) => {
    const occurrence = occurrenceInSolarYear(item, year);
    if (!occurrence) {
      return;
    }
    const calendar = item.calendar === "lunar" ? "lunar" : "solar";
    const month = item.month || 1;
    const day = item.day || 1;
    const days = signedDays(today, occurrence);
    const markYear = calendar === "lunar" ? lunarYearOf(occurrence) : Number(occurrence.slice(0, 4));
    anniversaries.push({
      title: item.title || "纪念日",
      month,
      day,
      calendar,
      times: item.yearly !== false && item.year ? Math.max(1, markYear - item.year + 1) : 1,
      daysFromToday: days,
      daysText: days >= 0 ? `还有 ${days} 天` : `已经过了 ${-days} 天`,
    });
  });
  anniversaries.splice(20);
  const birthdays = birthdayRes.data.map((item) => {
    const occurrence = occurrenceInSolarYear({ ...item, yearly: true }, year);
    const calendar = item.calendar === "lunar" ? "lunar" : "solar";
    const month = item.month || 1;
    const day = item.day || 1;
    const days = occurrence ? signedDays(today, occurrence) : null;
    const markYear = occurrence
      ? calendar === "lunar"
        ? lunarYearOf(occurrence)
        : Number(occurrence.slice(0, 4))
      : year;
    return {
      title: item.title || "生日",
      month,
      day,
      calendar,
      times: item.year ? Math.max(1, markYear - item.year + 1) : 1,
      daysFromToday: days,
      daysText: days === null ? "" : days >= 0 ? `还有 ${days} 天` : `已经过了 ${-days} 天`,
    };
  });

  // 时间戳一律按东八区判断年份：云函数默认跑在 UTC，直接 getFullYear() 会把元旦清晨算到上一年
  const inYear = (stamp) => {
    if (!stamp) return false;
    const text = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric" }).format(new Date(stamp));
    return Number(text) === year;
  };
  const yearAnniversaries = annRes.data.filter((item) => inYear(item.createdAt));
  const yearBirthdays = birthdayRes.data.filter((item) => inYear(item.createdAt));
  const yearWishes = wishRes.data.filter((item) => inYear(item.createdAt) || String(item.completedAt || "").slice(0, 4) === String(year));
  const yearDecisions = decisionRes.data.filter((item) => inYear(item.createdAt));
  const yearCapsules = capsuleRes.data.filter((item) => inYear(item.createdAt));
  const yearNotes = noteRes.data;
  const recordCount =
    scheduleRes.data.length +
    yearAnniversaries.length +
    yearBirthdays.length +
    yearWishes.length +
    yearDecisions.length +
    yearCapsules.length +
    yearNotes.length;
  const monthPeakCount = Math.max.apply(null, months);
  const wishDone = yearWishes.filter((item) => item.status === "done").length;
  const wishTotal = yearWishes.length;
  const firstPhoto = photoRes.data[0] || null;
  const lastPhoto = photoRes.data.length ? photoRes.data[photoRes.data.length - 1] : null;

  const oldestWishDoc = wishRes.data
    .filter((item) => item.status !== "done")
    .sort((left, right) => (left.createdAt || 0) - (right.createdAt || 0))[0];
  const oldestWish = oldestWishDoc
    ? { title: oldestWishDoc.title || "一个心愿", days: Math.max(0, Math.floor((Date.now() - (oldestWishDoc.createdAt || Date.now())) / 86400000)) }
    : null;
  const futureCapsules = capsuleRes.data
    .filter((item) => item.openAt && item.openAt >= today)
    .sort((left, right) => (left.openAt < right.openAt ? -1 : 1));
  const nextCapsule = futureCapsules[0]
    ? { title: futureCapsules[0].title || "时光胶囊", openAt: futureCapsules[0].openAt, daysLeft: signedDays(today, futureCapsules[0].openAt) }
    : null;
  const notes = yearNotes
    .slice()
    .sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0))
    .slice(0, 2)
    .map((item) => ({
      text: item.text || "",
      fromName: timelineName(item.fromOpenid, openid, ctx),
      toName: timelineName(item.toOpenid, openid, ctx),
      mine: item.fromOpenid === openid,
    }));
  const noteLongest = yearNotes.reduce((max, item) => Math.max(max, String(item.text || "").length), 0);

  const insights = {
    photoPerWeek: photoRes.data.length ? Math.round((photoRes.data.length / 52) * 10) / 10 : 0,
    photoDelta: photoRes.data.length - (prevPhotoRes.total || 0),
    recordPerDay: recordCount ? Math.round((recordCount / 365) * 10) / 10 : 0,
    recordDelta: null,
    totalTripDays,
    avgTripDays: tripRes.data.length ? Math.round((totalTripDays / tripRes.data.length) * 10) / 10 : 0,
    firstLastSpanDays: firstPhoto && lastPhoto ? signedDays(firstPhoto.takenAt, lastPhoto.takenAt) : 0,
    wishRate: wishTotal ? Math.round((wishDone / wishTotal) * 100) : 0,
    wishDelta: wishDone - (prevWishRes.total || 0),
    decisionsPerMonth: Math.round((yearDecisions.length / 12) * 10) / 10,
    notesPerMonth: Math.round((yearNotes.length / 12) * 10) / 10,
  };

  const stats = {
    year,
    photoCount: photoRes.data.length,
    recordCount,
    cityCount: citySet.size,
    tripCount: tripRes.data.length,
    scheduleCount: scheduleRes.data.length,
    decisionCount: yearDecisions.length,
    capsuleCount: yearCapsules.length,
    noteCount: yearNotes.length,
    wishDone,
    wishTotal,
    monthPeak: monthPeakCount ? months.indexOf(monthPeakCount) + 1 : 0,
    monthPeakCount,
    prevPhotoCount: prevPhotoRes.total || 0,
    prevRecordCount: null,
    prevWishDone: prevWishRes.total || 0,
  };
  const step = Math.max(1, Math.floor(photoRes.data.length / 12));
  const picks = [];
  for (let index = 0; index < photoRes.data.length && picks.length < 12; index += step) {
    picks.push(photoRes.data[index]);
  }
  const urls = await tempUrlMap(
    picks
      .map((doc) => versionFileID(doc, "thumb"))
      .concat([firstPhoto, lastPhoto].filter(Boolean).map((doc) => versionFileID(doc, "thumb")))
  );
  const photoWall = picks.map((doc) => ({ id: doc._id, thumbUrl: urls[versionFileID(doc, "thumb")] || "", takenAt: doc.takenAt || "", caption: doc.caption || "" }));
  const firstPhotoView = firstPhoto ? { id: firstPhoto._id, thumbUrl: urls[versionFileID(firstPhoto, "thumb")] || "", takenAt: firstPhoto.takenAt || "", caption: firstPhoto.caption || "" } : null;
  const lastPhotoView = lastPhoto ? { id: lastPhoto._id, thumbUrl: urls[versionFileID(lastPhoto, "thumb")] || "", takenAt: lastPhoto.takenAt || "", caption: lastPhoto.caption || "" } : null;
  const keywordItems = reviewKeywordItems(stats, insights);
  const keywords = keywordItems.map((item) => item.text);
  const wishItems = yearWishes.map((item) => ({ id: item._id, title: item.title || "心愿", status: item.status || "todo", completedAt: item.completedAt || "" }));
  let aiText = "";
  if (ctx.user.reviewAI !== false && deepSeekKey()) {
    try {
      const lines = [
        `年份：${year}`,
        `照片：${stats.photoCount} 张（每周约 ${insights.photoPerWeek} 张，去年 ${stats.prevPhotoCount} 张）`,
        `记录：${stats.recordCount} 条`,
        `城市：${cityStats.map((item) => `${item.city} ${item.count} 次`).slice(0, 10).join("、") || "无"}`,
        `今年新解锁城市：${newCities.join("、") || "无"}`,
        `旅程：${tripRes.data.map((item) => item.title).slice(0, 8).join("、") || "无"}；一共 ${totalTripDays} 天`,
        `最热闹的月份：${stats.monthPeak ? `${stats.monthPeak} 月，${stats.monthPeakCount} 张照片` : "无"}`,
        `照片最多的一天：${busiestDay ? `${busiestDay.date}，${busiestDay.count} 张` : "无"}`,
        `第一张照片：${firstPhoto ? firstPhoto.takenAt : "无"}；最近一张：${lastPhoto ? lastPhoto.takenAt : "无"}`,
        `一起决定：${yearDecisions.map((item) => item.title).slice(0, 10).join("、") || "无"}`,
        `留言：${yearNotes.length} 条；胶囊：${yearCapsules.map((item) => item.title).slice(0, 6).join("、") || "无"}`,
        `心愿：完成 ${wishDone}/${wishTotal}，完成率 ${insights.wishRate}%`,
        `实现的心愿：${yearWishes.filter((item) => item.status === "done").map((item) => item.title).slice(0, 8).join("、") || "无"}`,
      ];
      if (ctx.user.reviewIncludeChat) {
        const asks = await db.collection("asks").where({ openid, date: _.gte(start).and(_.lte(end)) }).limit(20).get();
        lines.push(`聊天主题：${asks.data.map((item) => item.question).slice(0, 10).join("；") || "无"}`);
      }
      if (ctx.user.reviewIncludePeriod) {
        const access = periodAccess(ctx.user, ctx.partner);
        if (access.visible) {
          const periods = await listByOwner("periods", access.ownerOpenid);
          lines.push(`经期记录：${periods.filter((item) => (item.startDate || "") >= start && (item.startDate || "") <= end).length} 次（只用作数量统计，不要展开）`);
        }
      }
      const result = await postJson(
        "https://api.deepseek.com/chat/completions",
        { Authorization: `Bearer ${deepSeekKey()}`, "Content-Type": "application/json" },
        {
          model: "deepseek-chat",
          temperature: 0.8,
          messages: [
            {
              role: "system",
              content: "你在为两个人的私密小程序写年度回顾。只根据给出的统计写 4 到 6 句温柔的中文，不超过 500 字。要引用具体事实：最热闹的月份、第一次和最近一张照片、最长的一次旅程、完成的心愿。不要编造数字，不要提隐私数据细节，不要写榜单或排名。只输出正文。",
            },
            { role: "user", content: lines.join("\n") },
          ],
        }
      );
      aiText = String((result.choices && result.choices[0] && result.choices[0].message && result.choices[0].message.content) || "").trim().slice(0, 500);
    } catch (error) {
      console.warn("年度回顾 AI 失败", error);
      aiText = "";
    }
  }
  return {
    ok: true,
    stats,
    months,
    monthShots,
    cities: cityStats.map((item) => item.city).slice(0, 30),
    cityStats: cityStats.slice(0, 12),
    mostVisitedCity,
    mostPhotographedCity,
    newCities,
    firstPhoto: firstPhotoView,
    lastPhoto: lastPhotoView,
    firstTrip,
    lastTrip,
    longestTrip,
    busiestDay,
    busiestMonth,
    anniversaries,
    birthdays,
    wishItems,
    oldestWish,
    notes,
    noteLongest,
    nextCapsule,
    insights,
    keywords,
    keywordItems,
    photoWall,
    aiText,
    togetherSince: ctx.user.togetherSince || "",
    highlights: {
      trips: tripRes.data.map((item) => item.title).filter(Boolean).slice(0, 8),
      decisions: yearDecisions.map((item) => item.title).filter(Boolean).slice(0, 8),
      capsules: yearCapsules.map((item) => item.title).filter(Boolean).slice(0, 6),
      wishes: yearWishes.filter((item) => item.status === "done").map((item) => item.title).filter(Boolean).slice(0, 6),
    },
  };
}

async function saveReviewSettings(openid, event) {
  const user = await ensureUser(openid);
  await updateUser(openid, user, {
    reviewAI: event.reviewAI !== false,
    reviewIncludeChat: event.reviewIncludeChat === true,
    reviewIncludePeriod: event.reviewIncludePeriod === true,
    updatedAt: Date.now(),
  });
  return session(openid);
}

async function exportData(openid) {
  const user = await ensureUser(openid);
  const partner = user.chosenOpenid ? await findUser(user.chosenOpenid) : null;
  const mutual = isMutual(user, partner);
  const [periods, anniversaries, birthdays, schedules, wishes, decisions, capsules, albums, photos, footprints, trips, notes, asks] = await Promise.all([
    user.gender === "female" ? listByOwner("periods", openid) : [],
    listByCreator("anniversaries", openid, 200),
    listByCreator("birthdays", openid, 200),
    listByCreator("schedules", openid, 200),
    listByCreator("wishes", openid, 200),
    listByCreator("decisions", openid, 200),
    listByCreator("capsules", openid, 200),
    listByCreator("albums", openid, 100),
    listByCreator("photos", openid, 300),
    listByCreator("footprints", openid, 300),
    listByCreator("trips", openid, 100),
    db.collection("notes").where(_.or([{ fromOpenid: openid }, { toOpenid: openid }])).limit(200).get().then((res) => res.data),
    db.collection("asks").where({ openid }).limit(100).get().then((res) => res.data),
  ]);
  return {
    ok: true,
    exportedAt: new Date().toISOString(),
    user: publicUser(user),
    partner: partner ? { openid: partner.openid, nickName: partner.nickName || "", gender: partner.gender || "" } : null,
    mutual,
    data: {
      periods: periods.map((item) => ({ startDate: item.startDate, endDate: item.endDate, notes: item.notes || [] })),
      anniversaries: anniversaries.map((item) => ({ title: item.title, calendar: item.calendar, month: item.month, day: item.day, year: item.year, leap: item.leap, solarDate: item.solarDate, yearly: item.yearly, remind: item.remind, visibility: item.visibility })),
      birthdays: birthdays.map((item) => ({ title: item.title, calendar: item.calendar, year: item.year, month: item.month, day: item.day, leap: item.leap, solarDate: item.solarDate, visibility: item.visibility })),
      schedules: schedules.map((item) => ({ title: item.title, date: item.date, note: item.note, remind: item.remind, visibility: item.visibility })),
      wishes: wishes.map((item) => ({ title: item.title, targetDate: item.targetDate, status: item.status, completedAt: item.completedAt, place: item.place, visibility: item.visibility })),
      decisions: decisions.map((item) => ({ title: item.title, options: item.options, result: item.result, createdAt: item.createdAt })),
      capsules: capsules.map((item) => ({ title: item.title, content: item.content, openAt: item.openAt, visibility: item.visibility, createdAt: item.createdAt })),
      albums: albums.map((item) => ({ title: item.title, visibility: item.visibility, createdAt: item.createdAt })),
      footprints: footprints.map((item) => ({ title: item.title, city: item.city, province: item.province, startDate: item.startDate, endDate: item.endDate, category: item.category, note: item.note, visibility: item.visibility })),
      trips: trips.map((item) => ({ title: item.title, startDate: item.startDate, endDate: item.endDate, visibility: item.visibility })),
      notes: notes.map((item) => ({ fromMe: item.fromOpenid === openid, text: item.text, createdAt: item.createdAt })),
      asks: asks.map((item) => ({ date: item.date, question: item.question, answer: item.answer })),
    },
    files: photos.slice(0, 300).map((item) => ({
      id: item._id,
      kind: item.kind || "image",
      digest: item.digest || "",
      takenAt: item.takenAt || "",
      caption: item.caption || "",
      place: item.place || null,
      versions: item.versions || null,
    })),
    excludes: ["照片和视频的二进制文件", "对方仅自己可见的内容", "对方未共享的记录"],
  };
}
