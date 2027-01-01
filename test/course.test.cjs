"use strict";
// /段位：段位缓存与解析（src/courses.cjs）、视图数据整理（固定曲 / 区间随机 / 曲池随机 / 正负扣血 / WE）、
// 授权与好友码成绩读取、端到端指令交互（无参目录与自动挑档、按档位、按课题名、模糊多选、@别人），以及真无头浏览器出图。
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMockOfficial } = require("./mock-official.cjs");
const { createMockLxns, PNG } = require("./mock-lxns.cjs");
const { createLxnsClient } = require("../src/lxns.cjs");
const { createOAuth } = require("../src/lxns-oauth.cjs");
const { openVault } = require("../src/vault.cjs");
const { createBindings } = require("../src/bindings.cjs");
const { createCatalog } = require("../src/catalog.cjs");
const { createCourses, recommendCategory } = require("../src/courses.cjs");
const { createAssets } = require("../src/assets.cjs");
const { createRenderer } = require("../src/renderer.cjs");
const { createAnnaBot } = require("../src/bot.cjs");
const courseFeature = require("../src/features/course.cjs");
const { readExampleData } = require("../tools/theme-data.cjs");

const ROOT = path.resolve(__dirname, "..");
const FC1 = "123456789012345";
const FC2 = "102000000000002";

function sampleCoursesPayload() {
  return {
    courses: [
      {
        id: 40000, name: "First Step", category: "CLASS Ⅰ", life: 50, recover: 10,
        damage: { justice_critical: 0, justice: 0, attack: 0, miss: 1 },
        songs: [{ id: 3, title: "B.B.K.K.B.K.K.", difficulty: 3 }, { id: 407, title: "混沌を越えし我らが神聖なる調律主を讃えよ", difficulty: 3 }, { id: 3, title: "B.B.K.K.B.K.K.", difficulty: 3 }],
      },
      {
        id: 40004, name: "CLASS认定 - I - Random", category: "CLASS Ⅰ", life: 50, recover: 10,
        damage: { justice_critical: 0, justice: 0, attack: 0, miss: 1 },
        level_ranges: [{ min_level: 12.0, max_level: 12.9 }, { min_level: 15.0, max_level: 15.9 }, { min_level: 15.0, max_level: 15.9 }],
      },
      {
        id: 40022, name: "WACCA BOSS Re:MIX", category: "CLASS Ⅴ", life: 300, recover: 0,
        damage: { justice_critical: 0, justice: 1, attack: 1, miss: 1 },
        songs: [{ id: 407, title: "混沌を越えし我らが神聖なる調律主を讃えよ", difficulty: 3 }, { id: 3, title: "B.B.K.K.B.K.K.", difficulty: 3 }, { id: 407, title: "混沌を越えし我らが神聖なる調律主を讃えよ", difficulty: 3 }],
      },
      {
        id: 43007, name: "シビュラ精霊記 Random Set", category: "CLASS Ⅳ", life: 100, recover: 0,
        damage: { justice_critical: 0, justice: 0, attack: 1, miss: 1 },
        pools: [
          [{ id: 3, title: "B.B.K.K.B.K.K.", difficulty: 3 }, { id: 407, title: "混沌を越えし我らが神聖なる調律主を讃えよ", difficulty: 3 }],
          [{ id: 407, title: "混沌を越えし我らが神聖なる調律主を讃えよ", difficulty: 3 }],
          [{ id: 3, title: "B.B.K.K.B.K.K.", difficulty: 3 }],
        ],
      },
      {
        id: 40032, name: "Decade Set", category: "CLASS SP", life: 1000, recover: 0,
        damage: { justice_critical: -1, justice: 0, attack: 0, miss: 180 },
        songs: [{ id: 8020, title: "B.B.K.K.B.K.K.", difficulty: 5 }, { id: 3, title: "B.B.K.K.B.K.K.", difficulty: 3 }, { id: 407, title: "混沌を越えし我らが神聖なる調律主を讃えよ", difficulty: 3 }],
      },
    ],
  };
}

test("createCourses：缓存读写、拉取失败退回旧缓存、7 档别名与中文俗称检索", async (t) => {
  const mock = createMockLxns({ courseList: sampleCoursesPayload() });
  await mock.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anna-courses-"));
  t.after(async () => { await mock.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  const lxns = createLxnsClient({ baseUrl: mock.apiBase, retries: 0 });
  let clock = 1_000_000;
  const courses = createCourses({ lxns, cacheDir: dir, refreshMs: 60_000, now: () => clock });
  const first = await courses.ensureReady();
  assert.equal(first.source, "lxns");
  assert.equal(courses.size, 5);
  assert.ok(fs.existsSync(path.join(dir, "courses.json")));

  // 重开一个实例，未过期直接走本地缓存，不发请求
  const before = mock.state.requests.length;
  const second = createCourses({ lxns, cacheDir: dir, refreshMs: 60_000, now: () => clock + 10_000 });
  assert.equal((await second.ensureReady()).source, "cache");
  assert.equal(mock.state.requests.length, before);

  // 缓存过期但落雪抽风：自动退回旧缓存，不报错
  mock.state.failNext = { status: 502, times: 1 };
  clock += 120_000;
  assert.equal((await second.ensureReady()).source, "stale-cache");
  assert.equal(second.size, 5);

  // 档位别名与组名检索
  assert.equal(courses.resolve("1").kind, "category");
  assert.equal(courses.resolve("Ⅰ").category, "CLASS Ⅰ");
  assert.equal(courses.resolve("class iv").category, "CLASS Ⅳ");
  assert.equal(courses.resolve("sp").category, "CLASS SP");
  assert.equal(courses.resolve("精灵记").course?.id, 43007);
  assert.equal(courses.resolve("wacca").course?.id, 40022);
  assert.equal(courses.resolve("id40032").course?.id, 40032);
  assert.equal(courses.resolve("random").kind, "ambiguous");
  assert.equal(courses.resolve("不存在的段位").kind, "none");
});

test("recommendCategory：按段位勋章/缎带智能选档；拿齐缎带翻下一档；无勋章按 Rating 推荐", () => {
  assert.deepEqual(recommendCategory({ classEmblem: { base: 0, medal: 3 }, rating: 16.8 }),
    { category: "CLASS Ⅲ", reason: "emblem", currentCategory: "CLASS Ⅲ" });
  assert.deepEqual(recommendCategory({ classEmblem: { base: 4, medal: 4 }, rating: 15.2 }),
    { category: "CLASS Ⅴ", reason: "next", currentCategory: "CLASS Ⅳ" });
  assert.deepEqual(recommendCategory({ classEmblem: { base: 6, medal: 6 }, rating: 17.1 }),
    { category: "CLASS ∞", reason: "emblem", currentCategory: "CLASS ∞" });
  assert.deepEqual(recommendCategory({ classEmblem: { base: 0, medal: 0 }, rating: 16.6 }),
    { category: "CLASS ∞", reason: "rating" });
  assert.deepEqual(recommendCategory({ classEmblem: null, rating: 15.1 }),
    { category: "CLASS Ⅳ", reason: "rating" });
});

test("buildCategoryData & buildDetailData：三种形态、WE 原曲曲绘与星级、正负扣血、区间与曲池统计", async (t) => {
  const mock = createMockLxns({ courseList: sampleCoursesPayload() });
  await mock.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anna-course-view-"));
  t.after(async () => { await mock.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const lxns = createLxnsClient({ baseUrl: mock.apiBase, retries: 0 });
  const catalog = createCatalog({ lxns, cacheDir: dir });
  const courses = createCourses({ lxns, cacheDir: dir });
  await Promise.all([catalog.ready(), courses.ready()]);

  const scores = courseFeature.indexScores([
    { id: 3, level_index: 3, score: 1009200, rank: "sssp", clear: "brave", full_combo: "alljustice" },
    { id: 8020, level_index: 5, score: 999500, rank: "sp", clear: "clear", full_combo: null },
  ]);

  const cat1 = courseFeature.buildCategoryData({
    category: "CLASS Ⅰ",
    courses: courses.byCategory("CLASS Ⅰ"),
    catalog,
    scores,
    hasFullScores: true,
  });
  assert.equal(cat1.emblemId, 1);
  assert.equal(cat1.courses[0].tracks[0].score.score, 1009200);
  assert.equal(cat1.courses[0].tracks[1].score, null);
  // 区间随机：曲库里 id=3 是 12.5、id=407 是 15.5，各自对上 T1 和 T2
  assert.deepEqual(cat1.courses[1].tracks[0].stats, { total: 1, played: 1, sss: 1, aj: 1 });
  assert.deepEqual(cat1.courses[1].tracks[1].stats, { total: 1, played: 0, sss: 0, aj: 0 });

  // CLASS SP：WE 用原曲曲绘 3，保留负扣血 -1（回血）和无勋章 emblemId=null
  const catSp = courseFeature.buildCategoryData({
    category: "CLASS SP",
    courses: courses.byCategory("CLASS SP"),
    catalog,
    scores,
    hasFullScores: false,
  });
  assert.equal(catSp.emblemId, null);
  assert.equal(catSp.courses[0].damage.justiceCritical, -1);
  assert.equal(catSp.courses[0].tracks[0].jacketId, 3);
  assert.equal(catSp.courses[0].tracks[0].kanji, "戻");
  assert.equal(catSp.courses[0].tracks[0].score.rating, null);

  // 单组详情：精灵记展开 3 个候选池
  const detail = courseFeature.buildDetailData({
    course: courses.getCourse(43007),
    catalog,
    scores,
    hasFullScores: true,
  });
  assert.equal(detail.view, "detail");
  assert.equal(detail.sections.length, 3);
  assert.deepEqual(detail.sections.map((s) => [s.cards.length, s.played, s.sss, s.aj]), [
    [2, 1, 1, 1],
    [1, 0, 0, 0],
    [1, 1, 1, 1],
  ]);
});

test("/段位 端到端：未绑定无参回目录、有参免绑出图；已绑定无参按段位章自动出图、搜课题名展开详情、@别人", async (t) => {
  const lx = createMockLxns({ courseList: sampleCoursesPayload() });
  const qq = createMockOfficial();
  await Promise.all([lx.start(), qq.start()]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anna-course-e2e-"));
  t.after(async () => { await Promise.all([lx.stop(), qq.stop()]); fs.rmSync(dir, { recursive: true, force: true }); });

  lx.addPlayer({
    friendCode: FC1,
    name: "绑定玩家",
    rating: 16.2,
    class_emblem: { base: 0, medal: 4 },
    scores: [{ id: 3, song_name: "B.B.K.K.B.K.K.", level: "12+", level_index: 3, score: 1009500, rating: 14.65, rank: "sssp", clear: "brave", full_combo: "alljustice", full_chain: null }],
  });
  lx.addPlayer({
    friendCode: FC2,
    name: "群友玩家",
    rating: 15.0,
    class_emblem: { base: 1, medal: 1 },
    scores: [{ id: 407, song_name: "混沌", level: "15+", level_index: 3, score: 1008000, rating: 17.55, rank: "sss", clear: "clear", full_combo: null, full_chain: null }],
  });

  const lxns = createLxnsClient({ baseUrl: lx.apiBase, devToken: lx.devToken, retries: 0 });
  const oauth = createOAuth({ clientId: lx.clientId, clientSecret: lx.clientSecret, tokenUrl: lx.tokenUrl });
  const vault = await openVault({ file: path.join(dir, "bindings.enc"), key: crypto.randomBytes(32) });
  const bindings = createBindings({ vault, lxns, oauth });
  const catalog = createCatalog({ lxns, cacheDir: dir });
  const courses = createCourses({ lxns, cacheDir: dir });
  const assets = createAssets({ cacheDir: path.join(dir, "assets"), baseUrl: lx.assetsBase + "/chunithm", retries: 0 });
  lx.state.assets.set("jacket/3", PNG);
  lx.state.assets.set("jacket/407", PNG);
  await Promise.all([catalog.ready(), courses.ready()]);

  const rendered = [];
  const renderer = {
    async render(theme, data) {
      rendered.push({ theme, data });
      return { buffer: PNG, width: 2840, height: 1600 };
    },
  };

  let tick = 1_000_000;
  let seq = 0;
  const bot = createAnnaBot({
    allowedGroupIds: ["G1"],
    allowPrivateChat: true,
    commandPanel: false,
    receiptDelayMs: 5000,
    generateCooldownMs: 0,
    qq: { appId: "1", clientSecret: "x", tokenUrl: qq.tokenUrl, apiBase: qq.apiBase, sandboxApiBase: qq.apiBase, minSendIntervalMs: 0, jitterMs: 0, perTargetIntervalMs: 0, perTargetPerHour: 1000 },
  }, { lxns, oauth, bindings, catalog, courses, assets, renderer, now: () => (tick += 5000), log: () => {} });
  t.after(() => bot.stop());

  const group = (content, { user = "U1", mentions } = {}) => bot.handleEvent(
    mentions ? "GROUP_MESSAGE_CREATE" : "GROUP_AT_MESSAGE_CREATE",
    {
      id: "m" + (++seq),
      group_openid: "G1",
      author: { member_openid: user },
      content: mentions ? content : " " + content,
      ...(mentions ? { mentions } : {}),
    },
  );
  const last = () => qq.state.sent.at(-1).body;

  // 1. 未绑定发无参 /段位：回文字总览，不出图
  await group("/段位", { user: "U_GUEST" });
  assert.match(last().content, /当前收录 4 档共 5 组/);
  assert.equal(rendered.length, 0);

  // 2. 未绑定发 /段位 sp：免绑定出图，scored=false
  await group("/段位 sp", { user: "U_GUEST" });
  assert.equal(last().msg_type, 7);
  assert.equal(rendered.at(-1).theme, "course");
  assert.equal(rendered.at(-1).data.category, "CLASS SP");
  assert.equal(rendered.at(-1).data.scored, false);

  // 3. 绑定好友码后发无参 /段位：按 medal=4 自动出 CLASS Ⅳ，并附说明
  await bindings.bindFriendCode("U1", FC1);
  await bindings.bindFriendCode("U2", FC2);
  await group("/段位", { user: "U1" });
  assert.equal(last().msg_type, 7);
  assert.equal(rendered.at(-1).data.category, "CLASS Ⅳ");
  assert.equal(rendered.at(-1).data.scored, true);

  // 4. 搜俗称「/段位 精灵记」：展开单组详情图，好友码也拉齐候选池具体分数
  await group("/段位 精灵记", { user: "U1" });
  assert.equal(rendered.at(-1).data.view, "detail");
  assert.equal(rendered.at(-1).data.course.id, 43007);
  assert.equal(rendered.at(-1).data.sections[0].cards[0].score.score, 1009500);

  // 5. 模糊命中多组：回候选文字列表
  await group("/段位 random", { user: "U1" });
  assert.match(last().content, /不止一组段位/);

  // 6. 群里 @别人 /段位 WACCA：带上对方的成绩
  const BOT = { id: "BOT", member_openid: "BOT", is_you: true, bot: true };
  await group("<@!BOT> <@!U2> /段位 WACCA", {
    user: "U1",
    mentions: [BOT, { id: "U2", member_openid: "U2", is_you: false }],
  });
  assert.equal(rendered.at(-1).data.view, "detail");
  assert.equal(rendered.at(-1).data.player.name, "群友玩家");
  assert.equal(rendered.at(-1).data.sections[0].cards[0].score.score, 1008000);
});

test("course 主题真出图：整档模式与精灵记展开模式都能由无头浏览器渲染，临时目录清理干净", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "anna-course-render-"));
  const renderer = createRenderer({ themesDir: path.join(ROOT, "themes"), tmpDir, scale: 1.5 });
  t.after(async () => {
    await renderer.idle();
    assert.deepEqual(fs.readdirSync(tmpDir), [], "浏览器临时目录应全部删干净");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  if (!renderer.findBrowser()) {
    t.skip("本机没有 Chrome/Edge");
    return;
  }

  const stripRefs = (obj) => JSON.parse(JSON.stringify(obj), (_k, v) =>
    (typeof v === "string" && v.startsWith("lxns:") ? "" : v));

  const catData = stripRefs(readExampleData(path.join(ROOT, "themes"), "course"));
  const catImg = await renderer.render("course", catData, { format: "jpeg", quality: 76, scale: 1.5 });
  assert.equal(catImg.width, 4260);
  assert.ok(catImg.height >= 2280 && catImg.height % 2 === 0);
  assert.ok(catImg.buffer.length > 100_000 && catImg.buffer.length < 5_000_000);

  const detailData = stripRefs(readExampleData(path.join(ROOT, "themes"), "course",
    path.join(ROOT, "themes", "course", "examples", "detail-sibyl.json")));
  const detailImg = await renderer.render("course", detailData, { format: "jpeg", quality: 76, scale: 1.5 });
  assert.equal(detailImg.width, 4260);
  assert.ok(detailImg.height >= 2280 && detailImg.height % 2 === 0);
  assert.ok(detailImg.buffer.length > 100_000 && detailImg.buffer.length < 5_000_000);
});
