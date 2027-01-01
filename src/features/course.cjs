"use strict";
// /段位（别名 /段位表、/段位认定、/课题、/course）：中二节奏段位课题表与个人单曲成绩对照图。
// 主题是 themes/course/（火之巫女维斯塔，比尔施塔特《优胜美地山谷的日落》+ 大都会 1975.1.2298 裁薄赤焰鎏金波纹框）。
//
//   /段位 1 ～ /段位 5       按档位查整张段位表（也认 Ⅰ～Ⅴ、i～v、一～五）
//   /段位 无限 / /段位 sp    查 CLASS ∞（也认 ∞ / 6 / inf）、CLASS SP（也认 特 / 特殊）
//   /段位 精灵记 / WACCA     按课题组名或中文俗称查单组详情（精灵记随机段会展开全部 20 首候选曲池）
//   /段位                    未绑定发全档位目录指引；已绑定按当前段位勋章/缎带（无勋章按 Rating）自动挑一档出图
//   @某人 /段位 [参数]       带上 TA 的单曲成绩（走开发者接口，受对方在落雪的第三方开关管）
//
// 落雪目前只提供公共段位表（/chunithm/course/list），不存玩家每组段位的通关记录；
// Anna 在绑定后把玩家在各课题曲上的最好成绩、评级封印、FC/AJ 标记直接叠画上去。

const { rankOf, stamp, playerView } = require("./best.cjs");
const { rating: singleRating, truncate } = require("../score-math.cjs");
const { WORLDS_END } = require("../catalog.cjs");
const { levelOfConstant } = require("../chart-stats.cjs");
const { CLASS_EMBLEM_IDS, recommendCategory } = require("../courses.cjs");

const SCORE_BATCH = 4;
const AMBIGUOUS_SHOW = 8;
const SSS_RANKS = new Set(["sssp", "sss"]);
const AJ_COMBOS = new Set(["alljustice", "alljusticecritical"]);
const RENDER = { width: 2800, height: 1900, format: "jpeg", quality: 76, scale: 1.5, maxBytes: 5_000_000, fallbackQualities: [70, 64] };

const chartKey = (id, levelIndex) => Number(id) + ":" + Number(levelIndex);

// 成绩索引：曲目:难度 → 最好的一条（兼容完整 Score 与好友码 simpleScores 的无分数条目）
function indexScores(list) {
  const map = new Map();
  for (const score of list || []) {
    if (!score || score.id === undefined || score.level_index === undefined) continue;
    const key = chartKey(score.id, score.level_index);
    const prev = map.get(key);
    const hasNum = Number.isFinite(Number(score.score));
    const prevHasNum = prev && Number.isFinite(Number(prev.score));
    if (!prev) {
      map.set(key, score);
    } else if (hasNum && (!prevHasNum || Number(score.score) > Number(prev.score))) {
      map.set(key, score);
    }
  }
  return map;
}

function scoreView(score, constant) {
  const hasNum = score && score.score !== null && score.score !== undefined && Number.isFinite(Number(score.score));
  const value = hasNum ? Number(score.score) : null;
  const given = score?.rating === null || score?.rating === undefined ? NaN : Number(score.rating);
  const rank = score?.rank || (value !== null ? rankOf(value) : null);
  return {
    score: value,
    rank,
    clear: score?.clear || null,
    fullCombo: score?.full_combo || null,
    fullChain: score?.full_chain || null,
    rating: constant && value !== null ? (Number.isFinite(given) ? given : truncate(singleRating(constant, value))) : null,
  };
}

function isSss(score) {
  if (!score) return false;
  if (score.rank && SSS_RANKS.has(String(score.rank).toLowerCase())) return true;
  return Number.isFinite(Number(score.score)) && Number(score.score) >= 1007500;
}

function isAj(score) {
  return Boolean(score && AJ_COMBOS.has(String(score.full_combo || score.fullCombo || "").toLowerCase()));
}

function songTrackView(entry, trackNo, { catalog, scores, detailed = false }) {
  const song = catalog?.getSong(entry.id) || null;
  const levelIndex = Number(entry.difficulty);
  const chart = song ? catalog.chart(song, levelIndex) : null;
  const worldsEnd = levelIndex === WORLDS_END;
  const constant = !worldsEnd && Number(chart?.level_value) > 0 ? Number(chart.level_value) : null;
  const best = scores ? scores.get(chartKey(entry.id, levelIndex)) : null;
  return {
    kind: "song",
    trackNo,
    id: Number(entry.id),
    title: entry.title || song?.title || ("曲目 " + entry.id),
    artist: song?.artist || "",
    levelIndex,
    level: chart?.level || (constant ? levelOfConstant(constant) : ""),
    constant,
    ...(worldsEnd ? { kanji: chart?.kanji || "", star: Number(chart?.star) || 0 } : {}),
    ...(detailed ? {
      notesTotal: Number(chart?.notes?.total) || null,
      noteDesigner: chart?.note_designer || "",
    } : {}),
    jacketId: song ? catalog.jacketId(song) : Number(entry.id),
    jacket: null,
    score: best ? scoreView(best, constant) : null,
  };
}

// 统计曲库中落在 [min, max] 定数区间内的谱面（常规随机段抽 MASTER/ULTIMA/EXPERT 等正式有定数谱面；排除 disabled 和 WE）
function rangeStats(min, max, { catalog, scores, hasFullScores }) {
  const min10 = Math.round(Number(min) * 10);
  const max10 = Math.round(Number(max) * 10);
  let total = 0;
  let played = 0;
  let sss = 0;
  let aj = 0;
  const songList = catalog?.loaded ? catalog.songs : [];
  for (const song of songList) {
    if (song.disabled) continue;
    for (const d of song.difficulties || []) {
      if (d.difficulty === WORLDS_END || !(Number(d.level_value) > 0)) continue;
      const c10 = Math.round(Number(d.level_value) * 10);
      if (c10 < min10 || c10 > max10) continue;
      total++;
      if (hasFullScores && scores) {
        const hit = scores.get(chartKey(song.id, d.difficulty));
        if (hit) {
          played++;
          if (isSss(hit)) sss++;
          if (isAj(hit)) aj++;
        }
      }
    }
  }
  return {
    total,
    ...(hasFullScores && scores ? { played, sss, aj } : { played: null, sss: null, aj: null }),
  };
}

function rangeLabel(min, max) {
  const a = Number(min).toFixed(1);
  const b = Number(max).toFixed(1);
  return a === b ? a : (a + " ～ " + b);
}

function rangeLevelHint(min, max) {
  const la = levelOfConstant(min);
  const lb = levelOfConstant(max);
  if (!la && !lb) return "随机谱面";
  return la === lb ? ("Lv." + la + " 随机") : ("Lv." + la + "～" + lb + " 随机");
}

function poolSummaryTrack(pool, trackNo, { catalog, scores }) {
  const cards = pool.map((entry, idx) => songTrackView(entry, idx + 1, { catalog, scores }));
  const constants = cards.map((c) => c.constant).filter((v) => Number.isFinite(v));
  const minConstant = constants.length ? Math.min(...constants) : null;
  const maxConstant = constants.length ? Math.max(...constants) : null;
  const diffs = [...new Set(cards.map((c) => c.levelIndex))];
  const sampleJacketIds = [...new Set(cards.map((c) => c.jacketId))].slice(0, 3);
  const scored = Boolean(scores);
  return {
    kind: "pool",
    trackNo,
    count: cards.length,
    minConstant,
    maxConstant,
    constantText: minConstant !== null ? rangeLabel(minConstant, maxConstant) : "",
    levelIndex: diffs.length === 1 ? diffs[0] : 3,
    sampleJacketIds,
    sampleJackets: [],
    sampleTitles: cards.slice(0, 2).map((c) => c.title),
    played: scored ? cards.filter((c) => c.score).length : null,
    sss: scored ? cards.filter((c) => isSss(c.score)).length : null,
    aj: scored ? cards.filter((c) => isAj(c.score)).length : null,
  };
}

function hintCommandOf(course) {
  if (/シビュラ|精霊記/.test(course.name)) return "/段位 精灵记";
  return "/段位 " + course.name.replace(/\s+Set$/i, "");
}

function courseRowView(course, options) {
  const base = {
    id: course.id,
    name: course.name,
    category: course.category,
    life: course.life,
    recover: course.recover,
    damage: course.damage,
    mode: course.mode,
  };
  if (course.mode === "ranges") {
    const tracks = course.levelRanges.map((r, i) => ({
      kind: "range",
      trackNo: i + 1,
      min: r.min,
      max: r.max,
      label: rangeLabel(r.min, r.max),
      levelHint: rangeLevelHint(r.min, r.max),
      stats: rangeStats(r.min, r.max, options),
    }));
    return { ...base, tracks, played: null };
  }
  if (course.mode === "pools") {
    const tracks = course.pools.map((pool, i) => poolSummaryTrack(pool, i + 1, options));
    const totalPoolSongs = course.pools.reduce((sum, p) => sum + p.length, 0);
    return { ...base, tracks, totalPoolSongs, hintCommand: hintCommandOf(course), played: null };
  }
  const tracks = course.songs.map((entry, i) => songTrackView(entry, i + 1, options));
  return {
    ...base,
    tracks,
    played: options.scores ? tracks.filter((t) => t.score).length : null,
  };
}

// 整档出图数据（view: "category"）
function buildCategoryData({
  category,
  courses,
  catalog,
  scores = null,
  hasFullScores = false,
  player = null,
  isSelf = true,
  now = new Date(),
}) {
  const options = { catalog, scores, hasFullScores };
  const rows = (courses || []).map((c) => courseRowView(c, options));
  const emblemId = CLASS_EMBLEM_IDS[category] || null;
  return {
    view: "category",
    category,
    emblemId,
    courseCount: rows.length,
    courses: rows,
    scored: Boolean(scores),
    hasFullScores: Boolean(hasFullScores),
    isSelf,
    player,
    time: stamp(now),
  };
}

// 单组详情出图数据（view: "detail"，如 /段位 精灵记 展开 20 首候选曲池，或单组 3 首详卡）
function buildDetailData({
  course,
  catalog,
  scores = null,
  hasFullScores = false,
  player = null,
  isSelf = true,
  now = new Date(),
}) {
  const options = { catalog, scores, hasFullScores, detailed: true };
  const emblemId = CLASS_EMBLEM_IDS[course.category] || null;
  let sections = [];
  if (course.mode === "pools") {
    sections = course.pools.map((pool, idx) => {
      const cards = pool.map((entry, j) => songTrackView(entry, j + 1, options));
      const constants = cards.map((c) => c.constant).filter((v) => Number.isFinite(v));
      const range = constants.length ? rangeLabel(Math.min(...constants), Math.max(...constants)) : "";
      return {
        kind: "pool",
        trackNo: idx + 1,
        title: "TRACK " + (idx + 1) + " 候选曲池",
        subtitle: cards.length + " 首随机抽 1" + (range ? " · 定数 " + range : ""),
        cards,
        played: scores ? cards.filter((c) => c.score).length : null,
        sss: scores ? cards.filter((c) => isSss(c.score)).length : null,
        aj: scores ? cards.filter((c) => isAj(c.score)).length : null,
      };
    });
  } else if (course.mode === "ranges") {
    const cards = course.levelRanges.map((r, i) => ({
      kind: "range",
      trackNo: i + 1,
      min: r.min,
      max: r.max,
      label: rangeLabel(r.min, r.max),
      levelHint: rangeLevelHint(r.min, r.max),
      stats: rangeStats(r.min, r.max, options),
    }));
    sections = [{
      kind: "ranges",
      title: "随机抽选课题 · 3 首连打",
      subtitle: "每首从对应定数区间的全曲谱面中随机抽选",
      cards,
    }];
  } else {
    const cards = course.songs.map((entry, i) => songTrackView(entry, i + 1, options));
    sections = [{
      kind: "songs",
      title: "固定课题曲 · 3 首连打",
      subtitle: course.category + " 课题组",
      cards,
      played: scores ? cards.filter((c) => c.score).length : null,
      sss: scores ? cards.filter((c) => isSss(c.score)).length : null,
      aj: scores ? cards.filter((c) => isAj(c.score)).length : null,
    }];
  }

  return {
    view: "detail",
    category: course.category,
    emblemId,
    course: {
      id: course.id,
      name: course.name,
      category: course.category,
      life: course.life,
      recover: course.recover,
      damage: course.damage,
      mode: course.mode,
    },
    sections,
    scored: Boolean(scores),
    hasFullScores: Boolean(hasFullScores),
    isSelf,
    player,
    time: stamp(now),
  };
}

// 收集需要查具体分数的曲目 ID：
//   - 整档模式：固定曲全部查具体分数；若含大随机池（如 CLASS Ⅳ 精灵记 20 首）且是好友码绑定，
//     固定曲查具体分数、随机池用一次 simpleScores 补评级与 FC/AJ 统计，避免一次发 35 个请求触发落雪限频。
//   - 单组详情模式（如 /段位 精灵记）：把该组全部曲目（含 20 首候选池）都查出具体分数。
async function loadCourseScores(api, targetCourses, { detail = false } = {}) {
  if (api.hasFullScores) {
    return { scores: indexScores(await api.scores()), hasFullScores: true };
  }
  const fixedIds = new Set();
  let hasPools = false;
  for (const c of targetCourses || []) {
    for (const s of c.songs || []) if (Number.isFinite(s.id)) fixedIds.add(s.id);
    if (c.mode === "pools") {
      hasPools = true;
      if (detail) {
        for (const pool of c.pools || []) {
          for (const s of pool) if (Number.isFinite(s.id)) fixedIds.add(s.id);
        }
      }
    }
  }
  const ids = [...fixedIds];
  const lists = [];
  for (let i = 0; i < ids.length; i += SCORE_BATCH) {
    lists.push(...await Promise.all(ids.slice(i, i + SCORE_BATCH).map((id) => api.songBests(id))));
  }
  // 整档里有随机曲池且不是展开详情时，顺带拉一次 simpleScores 给随机池统计已打/SSS/AJ 数
  if (hasPools && !detail) {
    const simple = await api.simpleScores().catch(() => []);
    return { scores: indexScores([...simple, ...lists.flat()]), hasFullScores: false };
  }
  return { scores: indexScores(lists.flat()), hasFullScores: false };
}

async function attachAssets(data, assets) {
  const items = [];
  const targets = [];

  if (data.view === "category") {
    for (const course of data.courses || []) {
      for (const track of course.tracks || []) {
        if (track.kind === "song") {
          items.push(["jacket", track.jacketId]);
          targets.push((url) => { track.jacket = url; });
        } else if (track.kind === "pool") {
          track.sampleJackets = new Array(track.sampleJacketIds.length).fill(null);
          track.sampleJacketIds.forEach((jid, idx) => {
            items.push(["jacket", jid]);
            targets.push((url) => { track.sampleJackets[idx] = url; });
          });
        }
      }
    }
  } else {
    for (const sec of data.sections || []) {
      for (const card of sec.cards || []) {
        if (card.kind === "song") {
          items.push(["jacket", card.jacketId]);
          targets.push((url) => { card.jacket = url; });
        }
      }
    }
  }

  if (data.player?.plateId != null) {
    items.push(["plate", data.player.plateId]);
    targets.push((url) => { data.player.plate = url; });
  }
  if (data.player?.characterId != null) {
    items.push(["character", data.player.characterId]);
    targets.push((url) => { data.player.character = url; });
  }
  const urls = await assets.fileUrls(items);
  urls.forEach((url, i) => targets[i](url));
  return data;
}

module.exports = Object.assign({
  name: "course",
  words: ["段位", "段位表", "段位认定", "段位認定", "课题", "課題", "course"],
  usage: "/段位 [1~5 / 无限 / sp / 课题名]",
  summary: "中二节奏段位表（CLASS Ⅰ～∞、SP）与课题详情；绑定后叠上你的单曲成绩。（@ 别人也看）",
  panel: "中二段位表与个人课题成绩",
  group: "查询",
  binding: "none",
  allowOthers: true,
  async run(ctx) {
    const { courses, bindings, catalog } = ctx.services;
    const isSelf = ctx.subject.isSelf;
    const api = bindings ? bindings.player(ctx.subject.openid, { thirdParty: !isSelf }) : null;
    if (!api && !isSelf) return ctx.reply(ctx.voice.otherNotBound);

    try {
      await courses.ensureReady();
    } catch {
      return ctx.reply(ctx.voice.courseUnavailable);
    }

    const rawArgs = String(ctx.args || "").trim();

    // 1. 无参数「/段位」：未绑定回全档位目录文字指引；已绑定（或 @ 别人）按段位勋章 / Rating 自动挑一档出图
    if (!rawArgs) {
      if (!api) {
        return ctx.reply(ctx.voice.courseOverview(courses.categories()));
      }
      const player = await api.player();
      const availableCategories = courses.categories().map((c) => c.name);
      const picked = recommendCategory({
        classEmblem: player?.class_emblem,
        rating: player?.rating,
        availableCategories,
      });
      const list = courses.byCategory(picked.category);
      if (!list.length) return ctx.reply(ctx.voice.courseOverview(courses.categories()));
      const caption = ctx.voice.courseAutoCaption({
        category: picked.category,
        reason: picked.reason,
        currentCategory: picked.currentCategory,
        isSelf,
      });

      await ctx.image({
        kind: "course",
        label: picked.category + " 段位表",
        render: async () => {
          const { assets, renderer } = ctx.services;
          const { scores, hasFullScores } = await loadCourseScores(api, list, { detail: false });
          const data = buildCategoryData({
            category: picked.category,
            courses: list,
            catalog,
            scores,
            hasFullScores,
            player: player ? playerView(player) : null,
            isSelf,
            now: ctx.now(),
          });
          await attachAssets(data, assets);
          const image = await renderer.render("course", data, RENDER);
          return { buffer: image.buffer, caption };
        },
      });
      return;
    }

    // 2. 带参数：匹配档位或单个课题组
    const resolved = courses.resolve(rawArgs);
    if (resolved.kind === "none" || resolved.kind === "empty-category") {
      return ctx.reply(ctx.voice.courseNotFound(rawArgs));
    }
    if (resolved.kind === "ambiguous") {
      const shown = resolved.courses.slice(0, AMBIGUOUS_SHOW).map((c) => "· [" + c.category + "] " + c.name);
      const more = Math.max(0, resolved.courses.length - shown.length);
      return ctx.reply(ctx.voice.courseAmbiguous(rawArgs, shown, more));
    }

    if (resolved.kind === "category") {
      await ctx.image({
        kind: "course",
        label: resolved.category + " 段位表",
        render: async () => {
          const { assets, renderer } = ctx.services;
          const [scorePack, player] = api
            ? await Promise.all([
              loadCourseScores(api, resolved.courses, { detail: false }),
              api.player().catch(() => null),
            ])
            : [{ scores: null, hasFullScores: false }, null];
          const data = buildCategoryData({
            category: resolved.category,
            courses: resolved.courses,
            catalog,
            scores: scorePack.scores,
            hasFullScores: scorePack.hasFullScores,
            player: player ? playerView(player) : null,
            isSelf,
            now: ctx.now(),
          });
          await attachAssets(data, assets);
          const image = await renderer.render("course", data, RENDER);
          return { buffer: image.buffer };
        },
      });
      return;
    }

    // resolved.kind === "course"：单组课题详情图
    const target = resolved.course;
    await ctx.image({
      kind: "course",
      label: target.name + " 段位详情图",
      render: async () => {
        const { assets, renderer } = ctx.services;
        const [scorePack, player] = api
          ? await Promise.all([
            loadCourseScores(api, [target], { detail: true }),
            api.player().catch(() => null),
          ])
          : [{ scores: null, hasFullScores: false }, null];
        const data = buildDetailData({
          course: target,
          catalog,
          scores: scorePack.scores,
          hasFullScores: scorePack.hasFullScores,
          player: player ? playerView(player) : null,
          isSelf,
          now: ctx.now(),
        });
        await attachAssets(data, assets);
        const image = await renderer.render("course", data, RENDER);
        return { buffer: image.buffer };
      },
    });
  },
}, {
  buildCategoryData,
  buildDetailData,
  loadCourseScores,
  attachAssets,
  indexScores,
  rangeStats,
  RENDER,
});
