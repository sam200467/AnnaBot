"use strict";
// /maip50（舞萌 DX 白金分 Top 50）单元测试、端到端指令测试与真机渲染测试。

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const {
  calcDxStar,
  calcPRatingMilli,
  formatMilli,
  computeP50,
  buildLxnsP50Data,
  buildDivingFishP50Data,
} = require("../src/maimai-p50.cjs");
const { createLxnsClient, LxnsError } = require("../src/lxns.cjs");
const { createOAuth } = require("../src/lxns-oauth.cjs");
const { createBindings } = require("../src/bindings.cjs");
const { openVault } = require("../src/vault.cjs");
const { createMaimaiCatalog } = require("../src/maimai-catalog.cjs");
const { createMaimaiAssets, ratingPlateNum, ratingStarNum } = require("../src/maimai-assets.cjs");
const { createDivingFishClient } = require("../src/diving-fish.cjs");
const { createCommands } = require("../src/commands.cjs");
const { createRenderer } = require("../src/renderer.cjs");
const { errorText, V } = require("../src/voice.cjs");
const features = require("../src/features/index.cjs");
const maip50Feature = require("../src/features/maip50.cjs");
const { createMockLxns, PNG } = require("./mock-lxns.cjs");

const ROOT = path.resolve(__dirname, "..");

function tempDir(t, prefix = "anna-maip50-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

test("DX 星级阈值：严格沿用 85 / 90 / 93 / 95 / 97%，无浮点边界误差", () => {
  assert.equal(calcDxStar(0, 1000), 0);
  assert.equal(calcDxStar(849, 1000), 0);
  assert.equal(calcDxStar(850, 1000), 1);
  assert.equal(calcDxStar(899, 1000), 1);
  assert.equal(calcDxStar(900, 1000), 2);
  assert.equal(calcDxStar(929, 1000), 2);
  assert.equal(calcDxStar(930, 1000), 3);
  assert.equal(calcDxStar(949, 1000), 3);
  assert.equal(calcDxStar(950, 1000), 4);
  assert.equal(calcDxStar(969, 1000), 4);
  assert.equal(calcDxStar(970, 1000), 5);
  assert.equal(calcDxStar(1000, 1000), 5);
  // 整数精确判定：8700 * 97% = 8439（避免浮点 8439/8700 舍入误差）
  assert.equal(calcDxStar(8438, 8700), 4);
  assert.equal(calcDxStar(8439, 8700), 5);
  // 非法输入
  assert.equal(calcDxStar(100, 0), 0);
  assert.equal(calcDxStar(-10, 1000), 0);
});

test("单曲 P-Rating 公式：Math.floor(star * tenths * tenths / 100) 与示例完全一致", () => {
  assert.equal(calcPRatingMilli(14.9, 5), 1110);
  assert.equal(formatMilli(1110), "1.110");
  assert.equal(calcPRatingMilli(15.0, 5), 1125);
  assert.equal(formatMilli(1125), "1.125");
  assert.equal(calcPRatingMilli(14.0, 4), 784);
  assert.equal(formatMilli(784), "0.784");
  assert.equal(calcPRatingMilli(13.3, 3), Math.floor(3 * 133 * 133 / 100));
  assert.equal(calcPRatingMilli(14.9, 0), 0);
  assert.equal(calcPRatingMilli(0, 5), 0);
});

test("computeP50：全曲统一排前 50（不拆 B35/B15）、六级排序键、过滤 0★/宴会场、同谱去重、总 P50 除以 50 向下取整", () => {
  // 构造 55 张 1★ 以上 + 2 张 0★ + 1 张 utage + 1 张同谱重复
  const entries = [];
  for (let i = 1; i <= 55; i++) {
    const ds = 13.0 + (i % 20) * 0.1;
    entries.push({
      songId: 100 + i,
      songName: "Song " + i,
      type: i % 2 === 0 ? "dx" : "standard",
      levelIndex: 3,
      level: "14",
      ds,
      achievements: 100.5,
      dxScore: 2910,
      maxDxScore: 3000, // 97% -> 5★
    });
  }
  // 0★ 与 utage 应被排除
  entries.push({ songId: 901, songName: "ZeroStar", type: "dx", levelIndex: 3, ds: 15.0, achievements: 100.5, dxScore: 2500, maxDxScore: 3000 });
  entries.push({ songId: 100018, songName: "Utage", type: "utage", levelIndex: 0, ds: 15.0, achievements: 100.5, dxScore: 3000, maxDxScore: 3000 });
  // 同谱重复：songId 101 standard level 3 给一条更高 DX 分的记录，应去重保留更好那条
  entries.push({ songId: 101, songName: "Song 1 Better", type: "standard", levelIndex: 3, ds: 13.1, achievements: 100.9, dxScore: 2999, maxDxScore: 3000 });

  const res = computeP50(entries);
  assert.equal(res.items.length, 50);
  assert.equal(res.items[0].rank, 1);
  assert.equal(res.items[49].rank, 50);
  assert.ok(res.items.every((item) => item.star >= 1 && item.type !== "utage"));
  // 总 P50 Rating = Math.floor(sum / 50)
  const expectedSum = res.items.reduce((acc, x) => acc + x.pRatingMilli, 0);
  assert.equal(res.sumMilli, expectedSum);
  assert.equal(res.p50Milli, Math.floor(expectedSum / 50));
  assert.equal(res.p50Text, formatMilli(Math.floor(expectedSum / 50)));

  // 专门验证六级排序键 tie-breaker：
  // 1) pRatingMilli 相同（10.0×4★ = 400 vs 14.1×2★ = Math.floor(2*141*141/100)=397; 改用 10.0×4★=400 vs 20.0×1★=400）：
  //    star 高的排前面
  const tieStar = computeP50([
    { songId: 1, songName: "S1", type: "dx", levelIndex: 3, ds: 20.0, achievements: 100.5, dxScore: 2600, maxDxScore: 3000 }, // 1★, p=400
    { songId: 2, songName: "S2", type: "dx", levelIndex: 3, ds: 10.0, achievements: 99.0, dxScore: 2850, maxDxScore: 3000 },  // 4★, p=400
  ]);
  assert.deepEqual(tieStar.items.map((x) => x.songId), [2, 1]);

  // 2) pRatingMilli、star 相同：dxRatio 高的排前 → 再 dxScore 高的排前 → 再 achievements 高的排前
  const tieDetail = computeP50([
    { songId: 10, songName: "LowAch", type: "dx", levelIndex: 3, ds: 14.0, achievements: 100.1, dxScore: 2910, maxDxScore: 3000 }, // 97.00%, 2910
    { songId: 11, songName: "HighAch", type: "dx", levelIndex: 3, ds: 14.0, achievements: 100.8, dxScore: 2910, maxDxScore: 3000 }, // 97.00%, 2910
    { songId: 12, songName: "HigherDxScore", type: "dx", levelIndex: 3, ds: 14.0, achievements: 99.0, dxScore: 3880, maxDxScore: 4000 }, // 97.00%, 3880
    { songId: 13, songName: "HigherRatio", type: "dx", levelIndex: 3, ds: 14.0, achievements: 98.0, dxScore: 2940, maxDxScore: 3000 }, // 98.00%, 2940
  ]);
  assert.deepEqual(tieDetail.items.map((x) => x.songId), [13, 12, 11, 10]);

  // 3) 不足 50 首时，总 P50 分母仍为 50
  const few = computeP50([
    { songId: 20, songName: "OnlyOne", type: "dx", levelIndex: 3, ds: 15.0, achievements: 100.5, dxScore: 2910, maxDxScore: 3000 }, // 1125
  ]);
  assert.equal(few.items.length, 1);
  assert.equal(few.sumMilli, 1125);
  assert.equal(few.p50Milli, Math.floor(1125 / 50)); // 22 -> "0.022"
  assert.equal(few.p50Text, "0.022");
});

test("circle Rating 框与星级档位映射对齐 best50.py", () => {
  assert.equal(ratingPlateNum(999), "01");
  assert.equal(ratingPlateNum(14500), "10");
  assert.equal(ratingPlateNum(15000), "11");
  assert.equal(ratingPlateNum(16200), "12");
  assert.equal(ratingStarNum(13999), null);
  assert.equal(ratingStarNum(14000), "01");
  assert.equal(ratingStarNum(14250), "02");
  assert.equal(ratingStarNum(15500), "03");
  assert.equal(ratingStarNum(15750), "04");
  assert.equal(ratingStarNum(16000), "01");
});

test("舞萌曲库缓存：首次从落雪拉取并落盘，再次读走缓存，拉失败退回旧缓存", async (t) => {
  const mock = createMockLxns();
  await mock.start();
  t.after(() => mock.stop());
  const dir = tempDir(t);
  let clock = 1_700_000_000_000;
  const lxns = createLxnsClient({ baseUrl: mock.apiBase, devToken: mock.devToken });
  const cat = createMaimaiCatalog({ lxns, cacheDir: dir, refreshMs: 60_000, now: () => clock });

  const r1 = await cat.ensureReady();
  assert.equal(r1.source, "lxns");
  assert.equal(cat.size, 3);
  const dxChart = cat.getChart(30, "dx", 3);
  assert.equal(dxChart.ds, 14.9);
  assert.equal(dxChart.totalNotes, 1000);
  assert.equal(dxChart.maxDxScore, 3000);
  const sdChart = cat.getChart(30, "standard", 3);
  assert.equal(sdChart.ds, 12.6);
  assert.equal(sdChart.maxDxScore, 1500);

  // 新建实例命中磁盘缓存
  const cat2 = createMaimaiCatalog({ lxns, cacheDir: dir, refreshMs: 60_000, now: () => clock + 1000 });
  const r2 = await cat2.ensureReady();
  assert.equal(r2.source, "cache");

  // 过期且落雪挂掉时退回旧缓存
  mock.failNext(500, { success: false, code: 500, message: "boom" }, 3);
  const cat3 = createMaimaiCatalog({ lxns, cacheDir: dir, refreshMs: 60_000, now: () => clock + 120_000 });
  const r3 = await cat3.ensureReady();
  assert.equal(r3.source, "stale-cache");
  assert.equal(cat3.getChart(834, "standard", 4).maxDxScore, 3600);
});

test("voice.errorText：落雪舞萌 player_not_found 返回舞萌专属文案", () => {
  const err = new LxnsError("player not found", { status: 404, code: "player_not_found", path: "/user/maimai/player" });
  assert.equal(errorText(err), V.maip50PlayerNotFound);
  const chuErr = new LxnsError("player not found", { status: 404, code: "player_not_found", path: "/chunithm/player/101" });
  assert.match(errorText(chuErr), /中二数据/);
});

test("/maip50 端到端：落雪 OAuth 查全曲 P50、未绑定/好友码拦截、无舞萌数据提示、水鱼免绑定兜底标注 B50 曲池", async (t) => {
  const mock = createMockLxns();
  await mock.start();
  t.after(() => mock.stop());

  // 假水鱼服务器
  const dfServer = http.createServer((req, res) => {
    if (req.url === "/music_data") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify([
        { id: "834", title: "PANDORA PARADOXXX", type: "SD", ds: [7, 10, 13.7, 14.6, 15.0], level: ["7", "10", "13+", "14+", "15"],
          charts: [{ notes: [1, 0, 0, 0] }, { notes: [1, 0, 0, 0] }, { notes: [1, 0, 0, 0] }, { notes: [650, 80, 120, 50] }, { notes: [850, 120, 150, 80] }] },
      ]));
    }
    if (req.url === "/query/player" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const parsed = JSON.parse(body || "{}");
        if (parsed.username === "missing") {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ message: "no such user" }));
        }
        if (parsed.username === "private") {
          res.writeHead(403, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ status: "error", msg: "user has set privacy" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({
          nickname: "水鱼测试号",
          rating: 15200,
          additional_rating: 14,
          plate: "真将",
          charts: {
            sd: [{ song_id: 834, title: "PANDORA PARADOXXX", type: "SD", level_index: 4, level: "15", ds: 15.0, achievements: 100.65, dxScore: 3492, fc: "ap", fs: "fsd", rate: "sssp" }],
            dx: [],
          },
        }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => dfServer.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => dfServer.close(r)));
  const dfBase = "http://127.0.0.1:" + dfServer.address().port;

  // 准备落雪玩家：
  // 10100001：中二+舞萌都有数据
  mock.addPlayer({
    friendCode: "10100001",
    name: "测试玩家",
    maimai: {
      player: { name: "MAI_TEST", rating: 15800, friend_code: 10100001, course_rank: 15, class_rank: 12, star: 200, icon: { id: 1, name: "i" }, name_plate: { id: 1, name: "p" }, trophy: null },
      scores: [
        { id: 30, song_name: "ネコ日和。", level: "14+", level_index: 3, type: "dx", achievements: 100.8123, dx_score: 2910, dx_star: 5, fc: "app", fs: "fsdp", rate: "sssp" },
        { id: 834, song_name: "PANDORA PARADOXXX", level: "15", level_index: 4, type: "standard", achievements: 100.6, dx_score: 3492, dx_star: 5, fc: "ap", fs: "fsd", rate: "sssp" },
        { id: 100018, song_name: "[協]Love You", level: "12?", level_index: 0, type: "utage", achievements: 100.0, dx_score: 1044, dx_star: 5, fc: null, fs: null, rate: "sss" },
      ],
    },
  });
  // 10200002：只同步了中二，没有舞萌数据
  mock.addPlayer({ friendCode: "10200002", name: "仅中二玩家", maimai: null });

  const dir = tempDir(t);
  const lxns = createLxnsClient({ baseUrl: mock.apiBase, devToken: mock.devToken });
  const oauth = createOAuth({ clientId: mock.clientId, clientSecret: mock.clientSecret, siteUrl: mock.site });
  const vault = await openVault({ file: path.join(dir, "bindings.enc"), key: crypto.randomBytes(32) });
  const bindings = createBindings({ vault, lxns, oauth });
  const maimaiCatalog = createMaimaiCatalog({ lxns, cacheDir: path.join(dir, "cache") });
  const maimaiAssets = createMaimaiAssets({ resourcesDir: path.join(dir, "no-res"), cacheDir: path.join(dir, "mai-assets"), baseUrl: mock.maimaiAssetsBase });
  const divingFish = createDivingFishClient({ baseUrl: dfBase, cacheDir: path.join(dir, "cache") });

  // 假渲染器：只校验收到的 theme 名和数据结构，快速返回假 JPEG buffer
  const rendered = [];
  const fakeRenderer = {
    async render(theme, data) {
      rendered.push({ theme, data: structuredClone(data) });
      return { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), width: 2100, height: 2400 };
    },
  };

  const replies = [];
  const images = [];
  const commands = createCommands({
    features,
    services: { lxns, oauth, bindings, maimaiCatalog, maimaiAssets, divingFish, renderer: fakeRenderer },
    config: { generateCooldownMs: 0 },
    send: {
      text: async (_ev, text) => { replies.push(text); },
      image: async (_ev, buffer, caption) => { images.push({ buffer, caption }); },
    },
  });

  const exec = async (userId, text) => {
    const parsed = commands.parse(text, { direct: true });
    assert.ok(parsed, "指令解析失败：" + text);
    await commands.run({ type: "c2c", openid: userId, userId, msgId: crypto.randomUUID() }, parsed);
  };

  // 1) 未绑定 -> 提示绑定
  await exec("U_UNBOUND", "/maip50");
  assert.equal(replies.at(-1), V.needBinding);

  // 2) 好友码绑定 -> 提示 /授权（不能拿开发者接口查）
  await bindings.bindFriendCode("U_FC", "10100001");
  await exec("U_FC", "/maip50");
  assert.equal(replies.at(-1), V.needOAuth("maip50"));

  // 3) OAuth 绑定，无舞萌数据 -> 提示同步舞萌数据
  const auth2 = bindings.startOAuth("U_CHU_ONLY");
  const code2 = mock.approve("10200002", new URL(auth2.url).searchParams.get("code_challenge"));
  await bindings.finishOAuth("U_CHU_ONLY", code2);
  await exec("U_CHU_ONLY", "/maip50");
  assert.equal(replies.at(-1), V.maip50PlayerNotFound);

  // 4) OAuth 绑定，有舞萌数据 -> 成功查全曲并出图
  const auth1 = bindings.startOAuth("U_OK");
  const code1 = mock.approve("10100001", new URL(auth1.url).searchParams.get("code_challenge"));
  await bindings.finishOAuth("U_OK", code1);
  await exec("U_OK", "/maip50");
  assert.equal(rendered.length, 1);
  assert.equal(rendered[0].theme, "maip50");
  assert.equal(rendered[0].data.source, "LXNS");
  assert.equal(rendered[0].data.b50OnlyFallback, false);
  assert.equal(rendered[0].data.cards.length, 2);
  // 834 Re:Master 15.0 5★ = 1.125 排第 1；30 DX Master 14.9 5★ = 1.110 排第 2
  assert.equal(rendered[0].data.cards[0].songId, 834);
  assert.equal(rendered[0].data.cards[0].pRatingText, "1.125");
  assert.equal(rendered[0].data.cards[1].songId, 30);
  assert.equal(rendered[0].data.cards[1].pRatingText, "1.110");
  assert.equal(rendered[0].data.summary.sumMilli, 2235);
  assert.equal(rendered[0].data.summary.p50Milli, Math.floor(2235 / 50));
  // 确认确实走了 /user/maimai/player/scores，且从落雪缓存到了曲绘/头像/姓名框
  assert.ok(mock.count((r) => r.path === "/api/v0/user/maimai/player/scores" && r.auth === "bearer") >= 1);
  assert.ok(rendered[0].data.cards[0].coverUrl.startsWith("file://"));

  // 5) 水鱼免绑定兜底：用户不存在、隐私保护、正常出图并标注「仅基于 B50 曲池」
  await exec("U_UNBOUND", "/maip50 missing");
  assert.match(replies.at(-1), /找不到用户「missing」/);

  await exec("U_UNBOUND", "/maip50 private");
  assert.match(replies.at(-1), /隐私保护/);

  await exec("U_UNBOUND", "/maip50 dfplayer");
  assert.equal(rendered.length, 2);
  assert.equal(rendered[1].data.source, "Diving-Fish");
  assert.equal(rendered[1].data.b50OnlyFallback, true);
  assert.equal(rendered[1].data.fallbackNotice, "仅基于 B50 曲池");
  assert.equal(rendered[1].data.cards[0].pRatingText, "1.125");
  // 水鱼 additional_rating=14（真四段）归一化到游戏原生 15；落雪 course_rank=15 原样保持 15
  assert.equal(rendered[0].data.player.courseRank, 15);
  assert.equal(rendered[1].data.player.courseRank, 15);
  assert.match(images.at(-1).caption, /仅基于 B50 曲池/);
});

test("真机无头浏览器渲染 maip50 主题：1.5 倍出 JPEG（2100×2400、<5 MB）且临时目录清理干净", async (t) => {
  const tmpDir = tempDir(t, "anna-render-test-");
  const renderer = createRenderer({ themesDir: path.join(ROOT, "themes"), tmpDir });
  if (!renderer.findBrowser()) {
    t.skip("本机没有找到 Chrome / Edge");
    return;
  }

  const example = JSON.parse(fs.readFileSync(path.join(ROOT, "themes", "maip50", "examples", "preview-data.json"), "utf8"));
  // 如果本机已下载 circle 静态资源则挂上真实素材，否则测试无素材降级模式
  const maiAssets = createMaimaiAssets({
    resourcesDir: path.join(ROOT, "data", "maimai-resources"),
    cacheDir: path.join(tmpDir, "mai-assets"),
  });
  await maiAssets.attachAssets(example);

  const image = await maip50Feature.renderMaiP50(renderer, example);
  await renderer.idle();

  assert.equal(image.buffer[0], 0xff);
  assert.equal(image.buffer[1], 0xd8);
  assert.equal(image.width, 2100);
  assert.equal(image.height, 2400);
  assert.ok(image.buffer.length < 5 * 1024 * 1024, "JPEG 体积超过 5 MB：" + image.buffer.length);
  const leftovers = fs.readdirSync(tmpDir).filter((name) => name.startsWith("anna-render-"));
  assert.deepEqual(leftovers, [], "浏览器临时目录没有删干净：" + leftovers.join(", "));
});
