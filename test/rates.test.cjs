"use strict";
// 日服达成率统计（src/chart-stats.cjs）与 /达成率（/鸟率、/鸟加率、/aj率，src/features/rates.cjs）测试：不连外网。
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createMockOfficial } = require("./mock-official.cjs");
const { createMockLxns, PNG } = require("./mock-lxns.cjs");
const { createLxnsClient } = require("../src/lxns.cjs");
const { createOAuth } = require("../src/lxns-oauth.cjs");
const { openVault } = require("../src/vault.cjs");
const { createBindings } = require("../src/bindings.cjs");
const { createCatalog } = require("../src/catalog.cjs");
const { createAssets } = require("../src/assets.cjs");
const { createAnnaBot } = require("../src/bot.cjs");
const { createRenderer, findBrowser } = require("../src/renderer.cjs");
const { createChartStats, levelOfConstant, levelRangeText } = require("../src/chart-stats.cjs");
const ratesFeature = require("../src/features/rates.cjs");
const { parseQuery, formatRanking, RENDER } = ratesFeature;

function entry(songId, title, constant, { n = 1000, max = 0, sssp = 0, sss = 0, ajc = 0, aj = 0 } = {}) {
  return {
    song_id: songId,
    title,
    const: constant,
    is_const_unknown: false,
    player_count: n,
    rank: { max, sssp, sss, ssp: 0, ss: 0, sp: 0, s: 0, aaal: Math.max(0, n - max - sssp - sss) },
    clear: { failed: 0, clear: n, hard: 0, brave: 0, absolute: 0, catastrophy: 0 },
    combo: { none: Math.max(0, n - ajc - aj), fc: 0, aj, ajc },
  };
}

function createMockChuniSupport(fixtures) {
  let hits = 0;
  let fail = false;
  const server = http.createServer((req, res) => {
    hits++;
    if (fail) {
      res.writeHead(503);
      res.end("down");
      return;
    }
    const body = fixtures[req.url];
    if (!body) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  });
  let baseUrl = "";
  return {
    async start() {
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
    },
    get baseUrl() { return baseUrl; },
    get hits() { return hits; },
    setFail(next) { fail = next; },
  };
}

function sampleFixtures() {
  const generated = "2026-12-10T06:01:05+09:00";
  return {
    "/v1/songs.json": {
      songs: [
        { id: "s1", title: "Alma", official_idx: "101" },
        { id: "s2", title: "怒槌", official_idx: "102" },
        { id: "s3", title: "Easy140", official_idx: "103" },
        { id: "s4", title: "Mid141", official_idx: "104" },
        { id: "s5", title: "Hard145", official_idx: "105" },
        { id: "s6", title: "Ult141", official_idx: "106" },
      ],
    },
    "/v1/chart-stats/BASIC.json": { generated_at: generated, difficulty: "BASIC", rating_band: "ALL", charts: [] },
    "/v1/chart-stats/ADVANCED.json": { generated_at: generated, difficulty: "ADVANCED", rating_band: "ALL", charts: [] },
    "/v1/chart-stats/EXPERT.json": {
      generated_at: generated,
      difficulty: "EXPERT",
      rating_band: "ALL",
      charts: [
        entry("s2", "怒槌", 14.0, { n: 1000, max: 20, sssp: 180, sss: 262, ajc: 20, aj: 130 }), // sss=46.2%, sssp=20.0%, aj=15.0%
      ],
    },
    "/v1/chart-stats/MASTER.json": {
      generated_at: generated,
      difficulty: "MASTER",
      rating_band: "ALL",
      charts: [
        entry("s1", "Alma", 14.0, { n: 1000, max: 10, sssp: 90, sss: 259, ajc: 10, aj: 70 }),     // sss=35.9%, sssp=10.0%, aj=8.0%
        entry("s3", "Easy140", 14.0, { n: 1000, max: 100, sssp: 400, sss: 350, ajc: 100, aj: 400 }), // sss=85.0%, sssp=50.0%, aj=50.0%
        entry("s4", "Mid141", 14.1, { n: 1000, max: 50, sssp: 250, sss: 300, ajc: 50, aj: 250 }),  // sss=60.0%, sssp=30.0%, aj=30.0%
        entry("s5", "Hard145", 14.5, { n: 1000, max: 5, sssp: 45, sss: 150, ajc: 5, aj: 35 }),     // sss=20.0%, sssp=5.0%, aj=4.0%
        entry("s_only_title", "仅曲名曲", 14.1, { n: 500, max: 50, sssp: 150, sss: 150, ajc: 50, aj: 150 }), // sss=70.0%, sssp=40.0%, aj=40.0%
      ],
    },
    "/v1/chart-stats/ULTIMA.json": {
      generated_at: generated,
      difficulty: "ULTIMA",
      rating_band: "ALL",
      charts: [
        entry("s6", "Ult141", 14.1, { n: 2000, max: 200, sssp: 800, sss: 600, ajc: 200, aj: 900 }), // sss=80.0%, sssp=50.0%, aj=55.0%
      ],
    },
  };
}

test("定数到等级的归档规则：14 是 14.0~14.4，14+ 是 14.5~14.9，6 及以下不分 +", () => {
  assert.equal(levelOfConstant(14.0), "14");
  assert.equal(levelOfConstant(14.4), "14");
  assert.equal(levelOfConstant(14.5), "14+");
  assert.equal(levelOfConstant(14.9), "14+");
  assert.equal(levelOfConstant(15.0), "15");
  assert.equal(levelOfConstant(15.5), "15+");
  assert.equal(levelOfConstant(16.0), "16");
  assert.equal(levelOfConstant(7.4), "7");
  assert.equal(levelOfConstant(7.5), "7+");
  assert.equal(levelOfConstant(6.0), "6");
  assert.equal(levelRangeText("14"), "14.0~14.4");
  assert.equal(levelRangeText("14+"), "14.5~14.9");
  assert.equal(levelRangeText("6"), "");
});

test("parseQuery：正序=从高到低(desc)、逆序=从低到高(asc)，未写排序为 null；sss/SSS/SSS+/鸟/鸟+/AJ/aj 全识别", () => {
  // 不写正序/逆序时 order 为 null（由 run 直接报错提示）
  assert.deepEqual(parseQuery("鸟率", "14.1"), {
    filter: { kind: "constant", value: 14.1, const10: 141 }, metric: "sss", order: null, unknown: [],
  });
  // 正序 / 顺序 -> desc（从高到低前 20）；逆序 / 倒序 -> asc（从低到高倒数 20）
  assert.deepEqual(parseQuery("达成率", "15.1 sss 顺序"), {
    filter: { kind: "constant", value: 15.1, const10: 151 }, metric: "sss", order: "desc", unknown: [],
  });
  assert.deepEqual(parseQuery("达成率", "15.1 SSS 正序"), {
    filter: { kind: "constant", value: 15.1, const10: 151 }, metric: "sss", order: "desc", unknown: [],
  });
  assert.deepEqual(parseQuery("鸟率", "14.1 逆序"), {
    filter: { kind: "constant", value: 14.1, const10: 141 }, metric: "sss", order: "asc", unknown: [],
  });
  assert.deepEqual(parseQuery("鸟率", "14.1 倒序"), {
    filter: { kind: "constant", value: 14.1, const10: 141 }, metric: "sss", order: "asc", unknown: [],
  });
  // 全部指标词大小写及无空格连写：sss、sss+、SSS、SSS+、鸟、鸟+、AJ、aj
  for (const [token, expected] of [
    ["sss", "sss"], ["SSS", "sss"], ["鸟", "sss"],
    ["sss+", "sssp"], ["SSS+", "sssp"], ["鸟+", "sssp"], ["鸟加", "sssp"],
    ["AJ", "aj"], ["aj", "aj"],
  ]) {
    assert.equal(parseQuery("达成率", `15.1 ${token} 正序`).metric, expected, token);
    assert.equal(parseQuery("达成率", `14+${token}逆序`).metric, expected, "连写 " + token);
    assert.equal(parseQuery("达成率", `14+${token}逆序`).filter.value, "14+", "连写等级 " + token);
    assert.equal(parseQuery("达成率", `14+${token}逆序`).order, "asc", "连写逆序 " + token);
  }
  assert.deepEqual(parseQuery("鸟加率", "14 正序"), {
    filter: { kind: "level", value: "14" }, metric: "sssp", order: "desc", unknown: [],
  });
  assert.deepEqual(parseQuery("aj率", "最高 14+"), {
    filter: { kind: "level", value: "14+" }, metric: "aj", order: "desc", unknown: [],
  });
  assert.deepEqual(parseQuery("达成率", "定数14 AJ 逆序"), {
    filter: { kind: "constant", value: 14.0, const10: 140 }, metric: "aj", order: "asc", unknown: [],
  });
  assert.equal(parseQuery("鸟率", "").filter, null);
  assert.deepEqual(parseQuery("鸟率", "14.1 正序 瞎写").unknown, ["瞎写"]);
  assert.deepEqual(parseQuery("鸟率", "14.1 14.2 正序").unknown, ["14.2"]);
});

test("createChartStats：拉取并落盘缓存、缓存未过期不重拉、过期重拉失败退回旧缓存；排行与单谱排名口径正确", async (t) => {
  const cs = createMockChuniSupport(sampleFixtures());
  await cs.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anna-cs-"));
  t.after(async () => {
    await cs.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let clock = 1_700_000_000_000;
  const stats = createChartStats({ cacheDir: dir, baseUrl: cs.baseUrl, refreshMs: 10_000, now: () => clock });
  assert.equal((await stats.ensureReady()).source, "remote");
  const hitsAfterFirst = cs.hits;
  assert.equal(hitsAfterFirst, 6);
  assert.equal(stats.size, 7);

  // 新实例从本地缓存读，不发网络请求
  const stats2 = createChartStats({ cacheDir: dir, baseUrl: cs.baseUrl, refreshMs: 10_000, now: () => clock + 1000 });
  assert.equal((await stats2.ensureReady()).source, "cache");
  assert.equal(cs.hits, hitsAfterFirst);

  // 14.0 鸟率最低（含 EXP 红谱）
  const r140Asc = stats2.ranking({ filter: { kind: "constant", value: 14.0, const10: 140 }, metric: "sss", order: "asc", limit: 20 });
  assert.equal(r140Asc.total, 3);
  assert.deepEqual(r140Asc.items.map((x) => [x.title, x.diffShort]), [["Alma", "MAS"], ["怒槌", "EXP"], ["Easy140", "MAS"]]);

  // 14.0 鸟率最高（逆序）
  const r140Desc = stats2.ranking({ filter: { kind: "constant", value: 14.0, const10: 140 }, metric: "sss", order: "desc", limit: 20 });
  assert.deepEqual(r140Desc.items.map((x) => x.title), ["Easy140", "怒槌", "Alma"]);

  // Lv.14 只包含 14.0~14.4（不含 14.5 Hard145），包含 EXP / MAS / ULT 全部难度
  const rLv14 = stats2.ranking({ filter: { kind: "level", value: "14" }, metric: "aj", order: "desc", limit: 20 });
  assert.equal(rLv14.total, 6);
  assert.ok(!rLv14.items.some((x) => x.title === "Hard145"));
  assert.equal(rLv14.items[0].title, "Ult141");
  assert.equal(rLv14.items[0].diffShort, "ULT");

  // Lv.14+ 只包含 14.5~14.9
  const rLv14p = stats2.ranking({ filter: { kind: "level", value: "14+" }, metric: "sss", order: "asc", limit: 20 });
  assert.deepEqual(rLv14p.items.map((x) => x.title), ["Hard145"]);

  // lookupChart：按 officialId 精确匹配；排名按达成率由高到低
  // 14.1 共 3 谱：Ult141 (80%/50%/55%), 仅曲名曲 (70%/40%/40%), Mid141 (60%/30%/30%)
  // Lv.14 共 6 谱：sss 排序 Easy140(85) > Ult141(80) > 仅曲名曲(70) > Mid141(60) > 怒槌(46.2) > Alma(35.9)
  const mid = stats2.lookupChart(104, 3);
  assert.equal(mid.constant, 14.1);
  assert.equal(mid.level, "14");
  assert.deepEqual(mid.sss, { rate: 0.6, constRank: 3, constTotal: 3, levelRank: 4, levelTotal: 6 });
  assert.deepEqual(mid.sssp, { rate: 0.3, constRank: 3, constTotal: 3, levelRank: 4, levelTotal: 6 });
  assert.deepEqual(mid.aj, { rate: 0.3, constRank: 3, constTotal: 3, levelRank: 4, levelTotal: 6 });

  // officialId 缺失时按唯一曲名兜底匹配
  const byTitle = stats2.lookupChart(99999, 3, { title: "仅曲名曲" });
  assert.equal(byTitle.sss.constRank, 2);
  assert.equal(stats2.lookupChart(104, 5), null, "WORLD'S END 返回 null");

  // 缓存过期且远端挂掉：退回旧缓存
  cs.setFail(true);
  clock += 20_000;
  const stats3 = createChartStats({ cacheDir: dir, baseUrl: cs.baseUrl, refreshMs: 10_000, now: () => clock });
  assert.equal((await stats3.ensureReady()).source, "stale-cache");
  assert.equal(stats3.size, 7);
});

test("端到端：/鸟率、/鸟加率、/aj率、/达成率 水之精灵主题出图数据与错误处理", async (t) => {
  const qq = createMockOfficial();
  await qq.start();
  const lx = createMockLxns({
    songList: {
      songs: [
        { id: 101, title: "Alma", artist: "光田 康典", genre: "原创", bpm: 156, version: 10000, difficulties: [] },
        { id: 102, title: "怒槌", artist: "光吉猛修", genre: "原创", bpm: 200, version: 10000, difficulties: [] },
      ],
      genres: [],
      versions: [],
    },
  });
  lx.state.assets.set("jacket/101", PNG);
  await lx.start();
  const cs = createMockChuniSupport(sampleFixtures());
  await cs.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anna-rates-bot-"));
  const lxns = createLxnsClient({ baseUrl: lx.apiBase, devToken: lx.devToken, retries: 0 });
  const oauth = createOAuth({ clientId: lx.clientId, clientSecret: lx.clientSecret, siteUrl: lx.site, apiBase: lx.apiBase });
  const vault = await openVault({ file: path.join(dir, "bindings.enc"), key: crypto.randomBytes(32) });
  const bindings = createBindings({ vault, lxns, oauth });
  const catalog = createCatalog({ lxns, cacheDir: path.join(dir, "cache") });
  const assets = createAssets({ cacheDir: path.join(dir, "assets"), baseUrl: lx.assetsBase });
  const chartStats = createChartStats({ cacheDir: path.join(dir, "cache"), baseUrl: cs.baseUrl });
  const renders = [];
  const renderer = {
    render: async (theme, data, options) => {
      renders.push({ theme, data, options });
      return { buffer: PNG };
    },
  };
  const bot = createAnnaBot({
    allowedGroupIds: ["G1"], allowPrivateChat: true, admins: [], receiptDelayMs: 5000, generateCooldownMs: 0,
    qq: { appId: "1", clientSecret: "x", tokenUrl: qq.tokenUrl, apiBase: qq.apiBase, sandboxApiBase: qq.apiBase, sandbox: false,
      minSendIntervalMs: 0, jitterMs: 0, perTargetIntervalMs: 0, perTargetPerHour: 1000 },
  }, { lxns, oauth, bindings, catalog, assets, renderer, chartStats, log: () => {} });

  t.after(async () => {
    bot.stop();
    await qq.stop();
    await lx.stop();
    await cs.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let seq = 0;
  const ask = async (content) => {
    await bot.handleEvent("GROUP_AT_MESSAGE_CREATE", {
      id: "m" + (++seq), group_openid: "G1", author: { member_openid: "U1" }, content: " " + content,
    });
    return qq.state.sent.at(-1).body;
  };

  // 逆序（从低到高倒数 20）出图
  const msg1 = await ask("/鸟率 14.0 逆序");
  assert.equal(msg1.msg_type, 7);
  const r1 = renders.at(-1);
  assert.equal(r1.theme, "rates");
  assert.deepEqual(r1.options, RENDER);
  assert.equal(r1.data.heading, "定数 14.0 鸟率最低排行");
  assert.equal(r1.data.stats.length, 1);
  assert.equal(r1.data.stats[0].label, "定数 14.0 中位鸟率");
  assert.equal(r1.data.stats[0].value, "46.20%");
  assert.equal(r1.data.columns.length, 1, "不足 10 项收为单栏");
  assert.deepEqual(r1.data.columns[0].rows.map((x) => [x.title, x.diffShort]), [["Alma", "MAS"], ["怒槌", "EXP"], ["Easy140", "MAS"]]);
  assert.equal(r1.data.columns[0].rows[0].artist, "光田 康典");
  assert.match(r1.data.columns[0].rows[0].jacket, /^file:\/\/.*jacket[\\/]101\.png$/);

  // 正序 / 顺序（从高到低前 20）+ Lv.14 带定数区间说明
  const msg2 = await ask("/达成率 14 AJ 正序");
  assert.equal(msg2.msg_type, 7);
  const r2 = renders.at(-1);
  assert.equal(r2.data.heading, "Lv.14 AJ率最高排行");
  assert.match(r2.data.subtitle, /定数 14\.0 ～ 14\.4 · 全难度共 6 张谱面 · ChuniSupport 2026\.12\.10 更新/);
  assert.equal(r2.data.columns[0].rows[0].title, "Ult141");
  assert.equal(r2.data.columns[0].rows[0].diffShort, "ULT");

  // 鸟+率（SSS+ 大写 + 顺序 = 最高排行）
  const msg3 = await ask("/达成率 14+ SSS+ 顺序");
  assert.equal(msg3.msg_type, 7);
  const r3 = renders.at(-1);
  assert.equal(r3.data.heading, "Lv.14+ 鸟+率最高排行");
  assert.equal(r3.data.columns[0].label, "第 1 名");
  assert.equal(r3.data.columns[0].rows[0].title, "Hard145");

  // 文本排版辅助函数仍保持兼容
  const fake25 = {
    items: Array.from({ length: 20 }, (_, i) => ({
      title: "Song" + (i + 1), diffShort: "MAS", constant: 14.0, rate: (i + 1) / 100,
    })),
    total: 25,
    updatedDate: "2026.12.10",
  };
  const formatted = formatRanking({ filter: { kind: "constant", value: 14.0, const10: 140 }, metric: "sss", order: "asc", result: fake25 });
  assert.match(formatted, /（TOP 20，共 25 谱）/);
  assert.match(formatted, /20\. Song20 \[MAS\] - 20\.000%/);

  // 缺参数、未指明正逆序、看不懂、无结果：直接回文本报错，不出图
  const countBeforeErrors = renders.length;
  assert.match((await ask("/达成率")).content, /用法：\/鸟率 14\.1 正序/);
  assert.match((await ask("/鸟率 14.1")).content, /还没告诉我排正序还是逆序/);
  assert.match((await ask("/达成率 15.1 SSS")).content, /还没告诉我排正序还是逆序/);
  assert.match((await ask("/鸟率 14.1 正序 乱写")).content, /我看不懂/);
  assert.match((await ask("/鸟率 15.9 正序")).content, /没有「定数15\.9」/);
  assert.equal(renders.length, countBeforeErrors);
});

const ROOT = path.resolve(__dirname, "..");
const skipBrowser = !findBrowser() && "没找到 Chrome / Edge";

test("rates 主题：双栏 20 项示例数据与单栏少项数据都能出图并清理浏览器临时目录", { skip: skipBrowser }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anna-rates-render-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const renderer = createRenderer({ themesDir: path.join(ROOT, "themes"), scale: 1, tmpDir: tmp });
  const raw = fs.readFileSync(path.join(ROOT, "themes", "rates", "examples", "preview-data.json"), "utf8");
  const fullData = JSON.parse(raw, (key, value) => (typeof value === "string" && value.startsWith("lxns:") ? null : value));
  const options = { ...RENDER, scale: 1, maxBytes: 0 };

  const outFull = await renderer.render("rates", fullData, options);
  assert.deepEqual([outFull.width, outFull.height], [2800, 1780]);

  const singleData = {
    ...fullData,
    columns: [{ label: "第 1 – 3 名", spanText: "35.92% – 42.50%", rows: fullData.columns[0].rows.slice(0, 3) }],
  };
  const outSingle = await renderer.render("rates", singleData, options);
  assert.deepEqual([outSingle.width, outSingle.height], [2800, 1780]);

  await renderer.idle();
  assert.deepEqual(fs.readdirSync(tmp), [], "浏览器临时目录都删掉了");
});
