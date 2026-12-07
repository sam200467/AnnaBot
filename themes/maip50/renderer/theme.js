(function () {
  "use strict";

  const data = ThemeKit.data();
  const ui = data.ui || {};
  const player = data.player || {};
  const summary = data.summary || {};
  const cards = Array.isArray(data.cards) ? data.cards : [];

  function injectFonts(fonts) {
    if (!fonts) return;
    const rules = [];
    if (fonts.siyuan) {
      rules.push(`@font-face { font-family: "Mai Siyuan"; src: url("${fonts.siyuan}") format("truetype"); font-weight: 400 900; font-display: block; }`);
    }
    if (fonts.torus) {
      rules.push(`@font-face { font-family: "Mai Torus"; src: url("${fonts.torus}") format("opentype"); font-weight: 400 900; font-display: block; }`);
    }
    if (fonts.rodin) {
      rules.push(`@font-face { font-family: "Mai Rodin"; src: url("${fonts.rodin}") format("opentype"); font-weight: 400 900; font-display: block; }`);
    }
    if (!rules.length) return;
    const style = document.createElement("style");
    style.textContent = rules.join("\n");
    document.head.appendChild(style);
  }

  function setImg(id, url) {
    const el = document.getElementById(id);
    if (!el) return;
    if (url) el.src = url;
    else el.removeAttribute("src");
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fitInlineWidth(node, maxWidth) {
    if (!node) return;
    const actual = node.scrollWidth;
    if (actual > maxWidth && maxWidth > 0) {
      const ratio = maxWidth / actual;
      node.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
  }

  function renderHeader() {
    setImg("bg", ui.background);
    setImg("logo", ui.logo);

    const plateWrap = document.querySelector(".plate-wrap");
    if (player.plateUrl) setImg("plate", player.plateUrl);
    else plateWrap.classList.add("no-plate");

    setImg("icon", player.iconUrl);

    const rating = Math.max(0, Math.floor(Number(player.rating) || 0));
    const ratingWrap = document.getElementById("dx-rating-wrap");
    const digitsBox = document.getElementById("dx-rating-digits");
    const hasStar = Boolean(rating >= 14000 && ui.dxRatingStar);
    if (hasStar) ratingWrap.classList.add("has-star");

    if (ui.dxRatingBg) {
      setImg("dx-rating-bg", ui.dxRatingBg);
      if (hasStar) setImg("dx-rating-star", ui.dxRatingStar);
      const str = String(rating).padStart(5, "0");
      for (const ch of str) {
        const digitUrl = ui.digits && ui.digits[ch];
        if (digitUrl) {
          const img = el("img", "dx-rating-digit");
          img.src = digitUrl;
          img.alt = ch;
          digitsBox.appendChild(img);
        }
      }
    } else {
      digitsBox.style.left = "0";
      digitsBox.style.top = "0";
      digitsBox.appendChild(el("span", "dx-rating-fallback", "DX " + rating));
    }

    setImg("class-plate", ui.classPlate);
    setImg("course-plate", ui.coursePlate);

    const nameBar = document.querySelector(".name-bar");
    if (ui.nameBg) setImg("name-bg", ui.nameBg);
    else nameBar.classList.add("no-bg");
    document.getElementById("player-name").textContent = player.name || "PLAYER";

    const shougouWrap = document.querySelector(".shougou-wrap");
    const shougouUrl = ui.shougouRainbow || ui.shougouTrophy;
    if (shougouUrl) setImg("shougou-bg", shougouUrl);
    else shougouWrap.classList.add("no-bg");
    const shougouText = document.getElementById("shougou-text");
    shougouText.textContent = `P50 Rating: ${summary.p50Text || "0.000"}`;

    document.getElementById("p50-value").textContent = summary.p50Text || "0.000";

    const fallbackPill = document.getElementById("fallback-pill");
    if (data.b50OnlyFallback && data.fallbackNotice) {
      fallbackPill.hidden = false;
      fallbackPill.textContent = data.fallbackNotice;
    }

    const starsBox = document.getElementById("p50-stars");
    const topStarCounts = [0, 0, 0, 0, 0, 0];
    for (const card of cards) {
      const s = Math.max(0, Math.min(5, Math.floor(Number(card.star) || 0)));
      topStarCounts[s]++;
    }
    const labels = [
      [5, "5★", "s5"],
      [4, "4★", "s4"],
      [3, "3★", "s3"],
      [2, "2★", "s2"],
      [1, "1★", "s1"],
    ];
    let chipCount = 0;
    for (const [star, label, cls] of labels) {
      if (star >= 3 || topStarCounts[star] > 0) {
        starsBox.appendChild(el("span", "p50-star-chip " + cls, `${label}×${topStarCounts[star]}`));
        chipCount++;
      }
    }
    if (chipCount > 3) starsBox.classList.add("many");
  }

  function renderCard(card) {
    const levelIndex = Math.max(0, Math.min(4, Math.floor(Number(card.levelIndex) || 0)));
    const root = el("article", `score-card diff-${levelIndex}`);
    const diffBg = ui.diffBgs && ui.diffBgs[levelIndex];
    if (diffBg) {
      const bg = el("img", "card-bg");
      bg.src = diffBg;
      bg.alt = "";
      root.appendChild(bg);
    } else {
      root.classList.add("fallback-card");
    }

    const cover = el("img", "card-cover");
    if (card.coverUrl) cover.src = card.coverUrl;
    cover.alt = "";
    root.appendChild(cover);

    if (card.rank) {
      root.appendChild(el("span", "card-rank-tag", "#" + card.rank));
    }

    root.appendChild(el("span", "card-id", String(card.songId ?? "")));

    const typeKey = card.typeLabel === "DX" ? "DX" : "SD";
    const typeUrl = ui.types && ui.types[typeKey];
    if (typeUrl) {
      const typeImg = el("img", "card-type");
      typeImg.src = typeUrl;
      typeImg.alt = typeKey;
      root.appendChild(typeImg);
    } else {
      root.appendChild(el("span", "card-type-fallback " + typeKey.toLowerCase(), typeKey));
    }

    root.appendChild(el("div", "card-title", card.songName || ""));
    root.appendChild(el("div", "card-ach", card.achievementsText || `${(Number(card.achievements) || 0).toFixed(4)}%`));

    const metaRow = el("div", "card-meta-row");
    const dsText = card.dsText || (Number(card.ds) || 0).toFixed(1);
    const pText = card.pRatingText || "0.000";
    metaRow.appendChild(el("span", "card-prating", `${dsText} -> ${pText}`));
    metaRow.appendChild(el("span", "card-dxscore", `${card.dxScore}/${card.maxDxScore}`));
    root.appendChild(metaRow);

    const rateKey = String(card.rate || "").toLowerCase();
    const rateUrl = ui.ranks && ui.ranks[rateKey];
    if (rateUrl) {
      const rateImg = el("img", "card-rate");
      rateImg.src = rateUrl;
      rateImg.alt = rateKey.toUpperCase();
      root.appendChild(rateImg);
    } else if (rateKey) {
      root.appendChild(el("span", "card-rate-fallback", rateKey.toUpperCase().replace("P", "+")));
    }

    if (card.fc && ui.combos && ui.combos[card.fc]) {
      const fcImg = el("img", "card-fc");
      fcImg.src = ui.combos[card.fc];
      fcImg.alt = card.fc;
      root.appendChild(fcImg);
    }

    if (card.fs && ui.syncs && ui.syncs[card.fs]) {
      const fsImg = el("img", "card-fs");
      fsImg.src = ui.syncs[card.fs];
      fsImg.alt = card.fs;
      root.appendChild(fsImg);
    }

    const star = Math.max(0, Math.min(5, Math.floor(Number(card.star) || 0)));
    if (star >= 1) {
      const starUrl = ui.dxStars && ui.dxStars[star - 1];
      if (starUrl) {
        const starImg = el("img", "card-dxstar");
        starImg.src = starUrl;
        starImg.alt = star + "★";
        root.appendChild(starImg);
      } else {
        root.appendChild(el("span", "card-dxstar-fallback", star + "★"));
      }
    }

    return root;
  }

  function renderFooter() {
    const sourceLabel = data.sourceLabel || "LXNS";
    const suffix = data.b50OnlyFallback && data.fallbackNotice ? ` · ${data.fallbackNotice}` : "";
    const footer = document.getElementById("footer");
    footer.textContent =
      `UI Designed by Yuri-YuzuChaN & BlueDeer233 (referenced from Yuri-YuzuChaN/maimaiDX) · Data from ${sourceLabel}${suffix} · Generated by AnnaBot`;
  }

  injectFonts(ui.fonts);
  renderHeader();
  const grid = document.getElementById("grid");
  for (const card of cards.slice(0, 50)) {
    grid.appendChild(renderCard(card));
  }
  renderFooter();

  (async () => {
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      fitInlineWidth(document.getElementById("shougou-text"), 250);
      fitInlineWidth(document.getElementById("footer"), 1352);
      await ThemeKit.done({ size: { width: 1400, height: 1600 } });
    } catch (error) {
      ThemeKit.fail(error);
    }
  })();
})();
