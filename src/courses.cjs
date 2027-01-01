"use strict";
// 段位表（CHUNITHM CLASS 认定 / 课题）：从落雪公共接口 GET /chunithm/course/list 拉取当前版本的全部段位，
// 缓存在 cacheDir/courses.json（默认每 6 小时随曲库周期自动刷新，拉取失败时退回本地旧缓存）。
//
// 为什么做动态缓存而不是写死在代码里（2026-12 实测 40 组）：
//   - 大版本换代时整套段位（CLASS Ⅰ～∞、CLASS SP）会全面替换；
//   - 版本运营中途还会陆续追加新课题（比如 43001～43012 的精灵记随机、ALL JUSTICE CHALLENGE、千夏、DISTORTED JUSTICE）。
//   自动按接口返回的 category 分组并缓存在本地，落雪更新段位表后无需改代码或重新部署。

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_REFRESH_MS = 6 * 60 * 60 * 1000;

// 落雪前端 Courses.tsx 的勋章/缎带映射：CLASS Ⅰ～Ⅴ、∞ 对应 class_emblem 的 1～6，CLASS SP 无勋章与缎带
const CLASS_EMBLEM_IDS = Object.freeze({
  "CLASS Ⅰ": 1,
  "CLASS Ⅱ": 2,
  "CLASS Ⅲ": 3,
  "CLASS Ⅳ": 4,
  "CLASS Ⅴ": 5,
  "CLASS ∞": 6,
});

const CATEGORY_ORDER = ["CLASS Ⅰ", "CLASS Ⅱ", "CLASS Ⅲ", "CLASS Ⅳ", "CLASS Ⅴ", "CLASS ∞", "CLASS SP"];

const CATEGORY_ALIASES = new Map([
  ...["1", "i", "ⅰ", "一", "一段", "一档", "1段", "class1", "classi", "classⅰ"].map((k) => [k, "CLASS Ⅰ"]),
  ...["2", "ii", "ⅱ", "二", "二段", "二档", "2段", "class2", "classii", "classⅱ"].map((k) => [k, "CLASS Ⅱ"]),
  ...["3", "iii", "ⅲ", "三", "三段", "三档", "3段", "class3", "classiii", "classⅲ"].map((k) => [k, "CLASS Ⅲ"]),
  ...["4", "iv", "ⅳ", "四", "四段", "四档", "4段", "class4", "classiv", "classⅳ"].map((k) => [k, "CLASS Ⅳ"]),
  ...["5", "v", "ⅴ", "五", "五段", "五档", "5段", "class5", "classv", "classⅴ"].map((k) => [k, "CLASS Ⅴ"]),
  ...["6", "∞", "inf", "infinity", "无限", "無限", "六", "六段", "六档", "无限段", "無限段", "class6", "class∞", "classinf", "classinfinity", "class无限", "class無限"].map((k) => [k, "CLASS ∞"]),
  ...["sp", "special", "特", "特殊", "特别", "特別", "特殊段位", "特别段位", "classsp", "classspecial"].map((k) => [k, "CLASS SP"]),
]);

// 常见中文俗称 → 段位名关键词（方便玩家直接搜「/段位 精灵记」「/段位 东方」「/段位 彩绿」等，不用打日文原名）
const COURSE_NICKNAMES = [
  { words: ["精灵记", "精霊記", "西比拉", "シビュラ", "巫女"], match: "シビュラ精霊記" },
  { words: ["东方", "東方"], match: "東方" },
  { words: ["彩绿", "彩綠", "irodorimidori"], match: "イロドリミドリ" },
  { words: ["三国", "三國", "三国志", "三國志"], match: "三国志" },
  { words: ["千夏"], match: "千夏" },
  { words: ["油库里", "馒头", "饅頭", "yukkuri"], match: "ゆっくり" },
  { words: ["毛豆", "俊达萌", "ずんだ", "zundamon"], match: "ずんだもん" },
  { words: ["钢琴", "鋼琴"], match: "pianist" },
  { words: ["寿喜烧", "壽喜燒", "sukiyaki"], match: "sukiyaki" },
  { words: ["伊代娃", "iyowa"], match: "いよわ" },
  { words: ["互联网", "互聯網", "网络", "網路"], match: "インターネット" },
  { words: ["撞墙", "墙", "wall"], match: "wallpanic" },
  { words: ["十年", "十周年"], match: "decadeset" },
  { words: ["扭曲", "distorted"], match: "distortedjustice" },
];

function compactKey(text) {
  return String(text ?? "").normalize("NFKC").toLowerCase()
    .replace(/[\s　・·\-_~〜～!！?？.,，。、:：;；'"“”‘’`()（）[\]【】「」『』<>《》]/g, "");
}

// 统一一条段位的形态：songs（固定 3 首）/ level_ranges（定数区间随机）/ pools（指定曲池随机）
function normalizeCourse(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = Number(raw.id);
  const name = String(raw.name || "").trim();
  const category = String(raw.category || "").trim();
  if (!Number.isFinite(id) || !name || !category) return null;
  const damage = raw.damage || {};
  let mode = "songs";
  let songs = [];
  let levelRanges = [];
  let pools = [];
  if (Array.isArray(raw.pools) && raw.pools.length) {
    mode = "pools";
    pools = raw.pools.map((pool) => (Array.isArray(pool) ? pool : []).map((s) => ({
      id: Number(s.id),
      title: String(s.title || ""),
      difficulty: Number(s.difficulty),
    })));
  } else if (Array.isArray(raw.level_ranges) && raw.level_ranges.length) {
    mode = "ranges";
    levelRanges = raw.level_ranges.map((r) => ({
      min: Number(r.min_level),
      max: Number(r.max_level),
    }));
  } else {
    mode = "songs";
    songs = (Array.isArray(raw.songs) ? raw.songs : []).map((s) => ({
      id: Number(s.id),
      title: String(s.title || ""),
      difficulty: Number(s.difficulty),
    }));
  }
  return {
    id,
    name,
    category,
    life: Number(raw.life) || 0,
    recover: Number(raw.recover) || 0,
    damage: {
      justiceCritical: Number(damage.justice_critical) || 0,
      justice: Number(damage.justice) || 0,
      attack: Number(damage.attack) || 0,
      miss: Number(damage.miss) || 0,
    },
    mode,
    songs,
    levelRanges,
    pools,
  };
}

function normalizeCourseList(payload) {
  const list = Array.isArray(payload?.courses) ? payload.courses : (Array.isArray(payload) ? payload : []);
  const courses = list.map(normalizeCourse).filter(Boolean);
  return courses;
}

// 按玩家当前段位徽章或 Rating 推荐无参「/段位」默认展示的档位
function recommendCategory({ classEmblem, rating, availableCategories = CATEGORY_ORDER } = {}) {
  const available = new Set(availableCategories);
  const byMedal = Object.entries(CLASS_EMBLEM_IDS);
  const emblemName = (n) => byMedal.find(([, id]) => id === n)?.[0] || null;

  const medal = Number(classEmblem?.medal) || 0;
  const base = Number(classEmblem?.base) || 0;
  const highest = Math.max(medal, base);
  if (highest >= 1 && highest <= 6) {
    // 当前档位连缎带都拿齐了（base >= medal > 0），且还有下一档可打，就帮玩家翻到下一档
    if (medal > 0 && base >= medal && medal < 6) {
      const nextCat = emblemName(medal + 1);
      if (nextCat && available.has(nextCat)) return { category: nextCat, reason: "next", currentCategory: emblemName(medal) };
    }
    const curCat = emblemName(highest);
    if (curCat && available.has(curCat)) return { category: curCat, reason: "emblem", currentCategory: curCat };
  }

  const r = Number(rating) || 0;
  let target = "CLASS Ⅰ";
  if (r >= 16.5) target = "CLASS ∞";
  else if (r >= 15.75) target = "CLASS Ⅴ";
  else if (r >= 14.75) target = "CLASS Ⅳ";
  else if (r >= 13.75) target = "CLASS Ⅲ";
  else if (r >= 12.5) target = "CLASS Ⅱ";
  if (available.has(target)) return { category: target, reason: "rating" };
  return { category: availableCategories[0] || "CLASS Ⅰ", reason: "fallback" };
}

function createCourses({
  lxns,
  cacheDir,
  refreshMs = DEFAULT_REFRESH_MS,
  now = Date.now,
  log = () => {},
} = {}) {
  const cacheFile = cacheDir ? path.join(cacheDir, "courses.json") : null;
  let courses = null;           // Course[]
  let byCategory = new Map();   // category -> Course[]
  let byId = new Map();         // id -> Course
  let categoryNames = [];       // string[]
  let fetchedAt = 0;
  let inflight = null;
  let timer = null;

  function buildIndex(list, at) {
    courses = list;
    fetchedAt = at;
    byId = new Map();
    const grouped = new Map();
    for (const c of list) {
      byId.set(c.id, c);
      const arr = grouped.get(c.category);
      if (arr) arr.push(c);
      else grouped.set(c.category, [c]);
    }
    // 已知的 7 档按固定顺序排，未来落雪若新增未知档位追加在后面
    const ordered = [];
    for (const cat of CATEGORY_ORDER) {
      if (grouped.has(cat)) ordered.push(cat);
    }
    for (const cat of grouped.keys()) {
      if (!ordered.includes(cat)) ordered.push(cat);
    }
    categoryNames = ordered;
    byCategory = new Map(ordered.map((cat) => [cat, grouped.get(cat)]));
  }

  function readCache() {
    if (!cacheFile) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      const list = normalizeCourseList(raw?.data);
      if (!list.length) return null;
      return { list, at: Number(raw.fetchedAt) || 0 };
    } catch {
      return null;
    }
  }

  function writeCache(payload, at) {
    if (!cacheFile) return;
    fs.mkdirSync(cacheDir, { recursive: true });
    const tmp = cacheFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ fetchedAt: at, data: payload }));
    fs.renameSync(tmp, cacheFile);
  }

  async function refresh() {
    if (inflight) return inflight;
    inflight = (async () => {
      const payload = await lxns.courseList();
      const list = normalizeCourseList(payload);
      if (!list.length) throw new Error("落雪返回的段位列表是空的");
      const at = now();
      buildIndex(list, at);
      try {
        writeCache(payload, at);
      } catch (error) {
        log("⚠ 段位列表缓存写不进去：" + error.message);
      }
      return { courses: list.length, categories: categoryNames.length };
    })();
    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  }

  async function ensureReady() {
    if (courses && now() - fetchedAt < refreshMs) return { source: "memory" };
    const cached = courses ? { list: courses, at: fetchedAt } : readCache();
    if (cached && now() - cached.at < refreshMs) {
      if (!courses) buildIndex(cached.list, cached.at);
      return { source: "cache" };
    }
    try {
      await refresh();
      return { source: "lxns" };
    } catch (error) {
      if (cached) {
        if (!courses) buildIndex(cached.list, cached.at);
        log("⚠ 拉落雪段位列表失败，先用旧缓存：" + error.message);
        return { source: "stale-cache" };
      }
      throw error;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      refresh()
        .then((r) => log("段位列表已刷新：" + r.categories + " 档共 " + r.courses + " 组"))
        .catch((error) => log("⚠ 段位列表刷新失败（继续用旧的）：" + error.message));
    }, refreshMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function resolveCategory(input) {
    const key = compactKey(input);
    if (!key) return null;
    const mapped = CATEGORY_ALIASES.get(key);
    if (mapped && byCategory.has(mapped)) return mapped;
    for (const cat of categoryNames) {
      if (compactKey(cat) === key) return cat;
    }
    return mapped || null;
  }

  // 解析用户输入的参数：优先匹配档位（如 1~5、无限、sp），再匹配段位 ID 或组名/俗称
  function resolve(input) {
    const raw = String(input ?? "").trim();
    if (!raw) return { kind: "empty" };
    if (!courses) return { kind: "not-ready" };

    const cat = resolveCategory(raw);
    if (cat) {
      const list = byCategory.get(cat) || [];
      return list.length ? { kind: "category", category: cat, courses: list } : { kind: "empty-category", category: cat };
    }

    const idMatch = raw.normalize("NFKC").trim().match(/^(?:id)?(\d{4,7})$/i);
    if (idMatch) {
      const hit = byId.get(Number(idMatch[1]));
      if (hit) return { kind: "course", course: hit };
    }

    const key = compactKey(raw);
    if (!key) return { kind: "empty" };

    // 1. 精确组名命中
    const exact = courses.filter((c) => compactKey(c.name) === key);
    if (exact.length === 1) return { kind: "course", course: exact[0] };

    // 2. 中文俗称映射 + 子串匹配（去掉末尾泛词 "set" 后也能精准对上）
    const extraKeys = [];
    for (const item of COURSE_NICKNAMES) {
      if (item.words.some((w) => key.includes(compactKey(w)) || compactKey(w) === key)) {
        extraKeys.push(compactKey(item.match));
      }
    }

    const matched = courses.filter((c) => {
      const cKey = compactKey(c.name);
      const stripped = cKey.replace(/set$/, "");
      if (cKey.includes(key) || (stripped && stripped === key)) return true;
      return extraKeys.some((ek) => cKey.includes(ek));
    });

    if (matched.length === 1) return { kind: "course", course: matched[0] };
    if (matched.length > 1) return { kind: "ambiguous", courses: matched };
    return { kind: "none" };
  }

  return {
    ready: ensureReady,
    ensureReady,
    refresh,
    start,
    stop,
    resolve,
    resolveCategory,
    categories: () => categoryNames.map((name) => ({
      name,
      emblemId: CLASS_EMBLEM_IDS[name] || null,
      courses: (byCategory.get(name) || []).slice(),
    })),
    byCategory: (name) => (byCategory.get(name) || []).slice(),
    getCourse: (id) => byId.get(Number(id)) || null,
    get size() { return courses?.length || 0; },
    get fetchedAt() { return fetchedAt; },
  };
}

module.exports = {
  createCourses,
  normalizeCourse,
  normalizeCourseList,
  recommendCategory,
  CLASS_EMBLEM_IDS,
  CATEGORY_ORDER,
  DEFAULT_REFRESH_MS,
};
