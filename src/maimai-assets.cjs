"use strict";
// 舞萌 DX 静态素材与图片解析（Yuri-YuzuChaN/maimaiDX circle 主题素材 + 落雪舞萌素材缓存）。
//
// 查找顺序：
//   1. 本地静态资源目录（默认 data/maimai-resources，自动兼容直接含 mai/ 或外层带 static/ 的解压结构）
//   2. 曲绘、头像、姓名框若本地缺失，按需从落雪素材服务器（https://assets2.lxns.net/maimai/{jacket,icon,plate}/{id}.png）
//      下载并缓存在 data/cache/maimai-assets/ 下，复用与 assets.cjs 一致的限并发、防重下、404 缓存策略。

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createAssets } = require("./assets.cjs");

const DEFAULT_MAIMAI_ASSETS_BASE = "https://assets2.lxns.net/maimai";

const RANK_FILE_MAP = {
  d: "D", c: "C", b: "B", bb: "BB", bbb: "BBB",
  a: "A", aa: "AA", aaa: "AAA",
  s: "S", sp: "Sp", ss: "SS", ssp: "SSp", sss: "SSS", sssp: "SSSp",
};

const COMBO_FILE_MAP = {
  fc: "FC", fcp: "FCp", ap: "AP", app: "APp",
};

const SYNC_FILE_MAP = {
  sync: "Sync", fs: "FS", fsp: "FSp", fsd: "FSD", fsdp: "FSDp",
};

const DIFF_BG_FILES = [
  "b50_score_basic.png",
  "b50_score_advanced.png",
  "b50_score_expert.png",
  "b50_score_master.png",
  "b50_score_remaster.png",
];

const PLATE_CN_MAP = { "晓": "暁", "樱": "櫻", "堇": "菫", "辉": "輝", "华": "華", "镜": "鏡", "极": "極", "霸": "覇" };

function pad(n, width) {
  return String(Math.max(0, Math.floor(Number(n) || 0))).padStart(width, "0");
}

function fileUrlIfExists(filePath) {
  return filePath && fs.existsSync(filePath) ? pathToFileURL(filePath).href : null;
}

// 对应 Yuri-YuzuChaN/maimaiDX core/image/best50.py 的 circle Rating 框规则
function ratingPlateNum(rating) {
  const r = Math.max(0, Math.floor(Number(rating) || 0));
  const thresholds = [
    [1000, "01"], [2000, "02"], [4000, "03"], [7000, "04"], [10000, "05"],
    [12000, "06"], [13000, "07"], [14000, "08"], [14500, "09"], [15000, "10"],
  ];
  for (const [limit, num] of thresholds) {
    if (r < limit) return num;
  }
  if (r < 16000) return "11";
  if (r < 17000) return "12";
  return "11";
}

function ratingStarNum(rating) {
  const r = Math.max(0, Math.floor(Number(rating) || 0));
  if (r < 14000) return null;
  const thresholds = [14000, 14250, 14500, 14750, 15000, 15250, 15500, 15750, 16000, 16250, 16500, 16750];
  const numMap = [1, 2, 1, 2, 1, 2, 3, 4, 1, 2, 3, 4];
  let idx = 0;
  for (let i = 0; i < thresholds.length; i++) {
    if (r >= thresholds[i]) idx = i;
  }
  return "0" + numMap[idx];
}

// 自动定位 static 根目录（兼容 data/maimai-resources/static/... 和 data/maimai-resources/mai/... 及回退目录）
function detectStaticRoot(resourcesDir, fallbackResourcesDir) {
  const candidates = [];
  if (resourcesDir) {
    candidates.push(
      path.join(resourcesDir, "static"),
      resourcesDir,
      path.join(resourcesDir, "Resource CN1.55", "static"),
    );
  }
  if (fallbackResourcesDir) {
    candidates.push(path.join(fallbackResourcesDir, "static"), fallbackResourcesDir);
  }
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "mai", "pic"))) return dir;
  }
  return candidates[0] || "";
}

function createMaimaiAssets({
  resourcesDir,
  fallbackResourcesDir,
  cacheDir,
  baseUrl = DEFAULT_MAIMAI_ASSETS_BASE,
  fetchImpl = fetch,
  log = () => {},
} = {}) {
  const remote = cacheDir
    ? createAssets({ cacheDir, baseUrl, fetchImpl, log })
    : null;

  function dirs() {
    const staticRoot = detectStaticRoot(resourcesDir, fallbackResourcesDir);
    const maiDir = path.join(staticRoot, "mai");
    return {
      staticRoot,
      fontDir: path.join(staticRoot, "font"),
      picDir: path.join(maiDir, "pic"),
      circleDir: path.join(maiDir, "pic", "circle"),
      coverDir: path.join(maiDir, "cover"),
      iconDir: path.join(maiDir, "icon"),
      plateDir: path.join(maiDir, "plate"),
      plateVersionDir: path.join(maiDir, "plate_version"),
      shougouDir: path.join(maiDir, "shougou"),
    };
  }

  function hasCircleResources() {
    const d = dirs();
    return fs.existsSync(path.join(d.circleDir, "b50.png")) && fs.existsSync(path.join(d.picDir, "b50_score_master.png"));
  }

  // 解析单张静态图片 URL（不存在则返回 null，主题会自动回退到 CSS 样式）
  function staticUrl(subDirKey, fileName) {
    const d = dirs();
    return fileUrlIfExists(path.join(d[subDirKey], fileName));
  }

  function resolveUiBundle(rating, courseRank, classRank, trophyColor) {
    const d = dirs();
    const r = Math.max(0, Math.floor(Number(rating) || 0));
    const raNum = ratingPlateNum(r);
    const starNum = ratingStarNum(r);

    // 段位号已统一归一化为游戏原生 0..23（00 无段位，01..10 初~十段，11 皆传，12..21 真初~真十段，22 真皆传，23 里皆传）
    const cr = Math.max(0, Math.floor(Number(courseRank) || 0));
    const crNum = pad(cr, 2);
    const classNum = pad(Math.max(0, Math.floor(Number(classRank) || 0)), 2);

    const digits = {};
    for (let i = 0; i <= 9; i++) {
      digits[String(i)] = fileUrlIfExists(path.join(d.picDir, `UI_NUM_Drating_${i}.png`));
    }

    const diffBgs = DIFF_BG_FILES.map((name) => fileUrlIfExists(path.join(d.picDir, name)));
    const dxStars = [1, 2, 3, 4, 5].map((n) => fileUrlIfExists(path.join(d.picDir, `UI_GAM_Gauge_DXScoreIcon_0${n}.png`)));
    const ranks = {};
    for (const [key, suffix] of Object.entries(RANK_FILE_MAP)) {
      ranks[key] = fileUrlIfExists(path.join(d.circleDir, `UI_TTR_Rank_${suffix}.png`));
    }
    const combos = {};
    for (const [key, suffix] of Object.entries(COMBO_FILE_MAP)) {
      combos[key] = fileUrlIfExists(path.join(d.picDir, `UI_MSS_MBase_Icon_${suffix}.png`));
    }
    const syncs = {};
    for (const [key, suffix] of Object.entries(SYNC_FILE_MAP)) {
      syncs[key] = fileUrlIfExists(path.join(d.picDir, `UI_MSS_MBase_Icon_${suffix}.png`));
    }

    const colorName = ["Normal", "Bronze", "Silver", "Gold", "Rainbow"].includes(trophyColor) ? trophyColor : "Rainbow";

    return {
      hasResources: hasCircleResources(),
      fonts: {
        siyuan: fileUrlIfExists(path.join(d.fontDir, "ResourceHanRoundedCN-Bold.ttf")),
        torus: fileUrlIfExists(path.join(d.fontDir, "Torus SemiBold.otf")),
        rodin: fileUrlIfExists(path.join(d.fontDir, "FOT-NewRodin Pro EB.otf")),
      },
      background: fileUrlIfExists(path.join(d.circleDir, "b50.png")),
      logo: fileUrlIfExists(path.join(d.circleDir, "logo.png")),
      nameBg: fileUrlIfExists(path.join(d.picDir, "Name.png")),
      dxRatingBg: fileUrlIfExists(path.join(d.circleDir, `UI_CMN_DXRating_${raNum}.png`)),
      dxRatingStar: starNum ? fileUrlIfExists(path.join(d.circleDir, `UI_CMN_DXRating_Star_${starNum}.png`)) : null,
      coursePlate: fileUrlIfExists(path.join(d.picDir, `UI_DNM_DaniPlate_${crNum}.png`))
        || fileUrlIfExists(path.join(d.picDir, "UI_DNM_DaniPlate_00.png")),
      classPlate: fileUrlIfExists(path.join(d.picDir, `UI_FBR_Class_${classNum}.png`))
        || fileUrlIfExists(path.join(d.picDir, "UI_FBR_Class_00.png")),
      shougouRainbow: fileUrlIfExists(path.join(d.shougouDir, "UI_CMN_Shougou_Rainbow.png")),
      shougouTrophy: fileUrlIfExists(path.join(d.shougouDir, `UI_CMN_Shougou_${colorName}.png`)),
      types: {
        SD: fileUrlIfExists(path.join(d.picDir, "SD.png")),
        DX: fileUrlIfExists(path.join(d.picDir, "DX.png")),
      },
      digits,
      diffBgs,
      dxStars,
      ranks,
      combos,
      syncs,
      defaultPlate: fileUrlIfExists(path.join(d.picDir, "UI_Plate_550101.png")),
      defaultIcon: fileUrlIfExists(path.join(d.picDir, "UI_Icon_509506.png")),
      defaultCover: fileUrlIfExists(path.join(d.coverDir, "0.png")),
    };
  }

  async function resolveCoverUrl(songId) {
    const d = dirs();
    const numeric = Math.max(0, Math.floor(Number(songId) || 0));
    const modId = numeric % 10000;
    const localMod = fileUrlIfExists(path.join(d.coverDir, `${modId}.png`));
    if (localMod) return localMod;
    if (numeric !== modId) {
      const localRaw = fileUrlIfExists(path.join(d.coverDir, `${numeric}.png`));
      if (localRaw) return localRaw;
    }
    if (remote && modId > 0) {
      try {
        const fetched = await remote.fileUrl("jacket", modId);
        if (fetched) return fetched;
      } catch (error) {
        log("舞萌曲绘下载失败（" + modId + "）：" + error.message);
      }
    }
    return fileUrlIfExists(path.join(d.coverDir, "0.png"));
  }

  async function resolveIconUrl(icon) {
    const d = dirs();
    const id = typeof icon === "object" && icon !== null ? Number(icon.id) : Number(icon);
    if (Number.isInteger(id) && id > 0) {
      const local = fileUrlIfExists(path.join(d.iconDir, `UI_Icon_${pad(id, 6)}.png`));
      if (local) return local;
      if (remote) {
        try {
          const fetched = await remote.fileUrl("icon", id);
          if (fetched) return fetched;
        } catch (error) {
          log("舞萌头像下载失败（" + id + "）：" + error.message);
        }
      }
    }
    return fileUrlIfExists(path.join(d.picDir, "UI_Icon_509506.png"));
  }

  async function resolvePlateUrl(namePlate) {
    const d = dirs();
    if (namePlate && typeof namePlate === "object" && Number.isInteger(Number(namePlate.id)) && Number(namePlate.id) > 0) {
      const id = Number(namePlate.id);
      const local = fileUrlIfExists(path.join(d.plateDir, `UI_Plate_${pad(id, 6)}.png`));
      if (local) return local;
      if (remote) {
        try {
          const fetched = await remote.fileUrl("plate", id);
          if (fetched) return fetched;
        } catch (error) {
          log("舞萌姓名框下载失败（" + id + "）：" + error.message);
        }
      }
    } else if (typeof namePlate === "string" && namePlate.trim()) {
      const raw = namePlate.trim();
      const traditional = raw.replace(/./g, (ch) => PLATE_CN_MAP[ch] || ch);
      const candidates = [raw, traditional];
      for (const name of candidates) {
        const local = fileUrlIfExists(path.join(d.plateVersionDir, `${name}.png`));
        if (local) return local;
      }
    }
    return fileUrlIfExists(path.join(d.picDir, "UI_Plate_550101.png"));
  }

  // 给整理好的 P50 数据补上所有本地 file:// 素材地址（在出图队列里跑，限并发下载缺失的落雪曲绘）
  async function attachAssets(data, { concurrency = 4 } = {}) {
    const ui = resolveUiBundle(
      data.player?.rating,
      data.player?.courseRank,
      data.player?.classRank,
      data.player?.trophy?.color,
    );
    const [plateUrl, iconUrl] = await Promise.all([
      resolvePlateUrl(data.player?.namePlate),
      resolveIconUrl(data.player?.icon),
    ]);
    data.ui = ui;
    data.player.plateUrl = plateUrl || ui.defaultPlate;
    data.player.iconUrl = iconUrl || ui.defaultIcon;

    const cards = Array.isArray(data.cards) ? data.cards : [];
    const seen = new Map();
    const uniqueIds = [];
    for (const card of cards) {
      const id = Number(card.coverId ?? (Number(card.songId) % 10000));
      if (!seen.has(id)) {
        seen.set(id, null);
        uniqueIds.push(id);
      }
    }
    let next = 0;
    async function worker() {
      while (next < uniqueIds.length) {
        const id = uniqueIds[next++];
        seen.set(id, await resolveCoverUrl(id));
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, uniqueIds.length) }, worker));
    for (const card of cards) {
      const id = Number(card.coverId ?? (Number(card.songId) % 10000));
      card.coverUrl = seen.get(id) || ui.defaultCover;
    }
    return data;
  }

  return {
    hasCircleResources,
    staticUrl,
    resolveUiBundle,
    resolveCoverUrl,
    resolveIconUrl,
    resolvePlateUrl,
    attachAssets,
  };
}

module.exports = {
  createMaimaiAssets,
  ratingPlateNum,
  ratingStarNum,
  detectStaticRoot,
  DEFAULT_MAIMAI_ASSETS_BASE,
};
