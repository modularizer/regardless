/** Share vertical space without changing the forecast's date columns or row count. */
export function fitWeatherSurfaces({ overflow, grid, hero, gridMin, heroMin }) {
  const gridRoom = Math.max(0, grid - gridMin);
  const heroRoom = Math.max(0, hero - heroMin);
  let cutGrid = Math.min(gridRoom, Math.ceil(Math.max(0, overflow) * 0.58));
  let cutHero = Math.min(heroRoom, Math.max(0, overflow - cutGrid));
  cutGrid += Math.min(gridRoom - cutGrid, Math.max(0, overflow - cutGrid - cutHero));
  cutHero += Math.min(heroRoom - cutHero, Math.max(0, overflow - cutGrid - cutHero));
  return { grid: Math.floor(grid - cutGrid), hero: Math.floor(hero - cutHero), left: Math.max(0, overflow - cutGrid - cutHero) };
}

/** The grid and all its landscape overlays use equal-height lead rows.
 * Even an awaiting row occupies exactly the same height as a filled row. */
export function dailyForecastGridMinimum(rows, rowFloor, contentHeight = 0) {
  return Math.ceil(rows * Math.max(rowFloor, contentHeight) + 1);
}

function dailyContentHeight(chart) {
  let minimum = 0;
  const number = (style, name) => parseFloat(style[name]) || 0;
  const verticalInsets = (style) =>
    number(style, "paddingTop") + number(style, "paddingBottom") + number(style, "borderTopWidth") + number(style, "borderBottomWidth");

  for (const cell of chart.querySelectorAll("button[data-grid-reading]")) {
    const mark = cell.querySelector(".revision-cell-mark");
    if (!mark?.getClientRects().length) continue;
    const temp = mark.querySelector(".revision-cell-temperatures");
    const footer = mark.querySelector(".revision-cell-footer");
    const footerVisible = footer?.getClientRects().length > 0;
    const style = getComputedStyle(mark);
    const icon = mark.querySelector(":scope > svg");
    const top = Math.max(temp?.scrollHeight ?? 0, icon?.getBoundingClientRect().height ?? 0);
    const footerHeight = footerVisible ? footer.scrollHeight : 0;
    const adornment = footerVisible ? number(style, "rowGap") : 0;
    const hit = cell.getBoundingClientRect();
    const surface = mark.getBoundingClientRect();
    const topEdge = Math.max(hit.top, surface.top);
    const timing = cell.querySelector(".revision-storm-timing");
    const bottomEdge = Math.min(hit.bottom, surface.bottom, timing?.getBoundingClientRect().top ?? Infinity);
    let clippedTop = 0;
    let clippedBottom = 0;
    for (const text of [temp, footerVisible ? footer : null]) {
      if (!text) continue;
      const bounds = text.getBoundingClientRect();
      clippedTop = Math.max(clippedTop, topEdge - bounds.top);
      clippedBottom = Math.max(clippedBottom, bounds.bottom - bottomEdge);
    }
    minimum = Math.max(
      minimum,
      top + footerHeight + adornment + verticalInsets(style) + verticalInsets(getComputedStyle(cell)) + 2,
      clippedTop + clippedBottom > 0.5 ? hit.height + clippedTop + clippedBottom + 2 : 0,
    );
  }
  return minimum;
}

const visible = (el) =>
  el &&
  (el.getClientRects().length > 0 ||
    (getComputedStyle(el).display === "contents" && [...el.children].some((child) => child.getClientRects().length > 0)));

export function fitHomeWeatherCard(card, scroll) {
  if (!card || !scroll) return;
  const summary = card.querySelector("#home-now");
  let scheduled = false,
    overflowDetails = null;

  function layout() {
    scheduled = false;
    if (overflowDetails?.element.matches(":popover-open")) return;
    if (overflowDetails) {
      overflowDetails.element.removeAttribute("popover");
      overflowDetails.element.classList.remove("home-card-fit-extra");
      overflowDetails.button.hidden = true;
    }
    delete card.dataset.fitRows;
    card.classList.remove("home-card-compact");
    card.style.removeProperty("--fit-history-height");
    card.style.removeProperty("--fit-hero-height");
    card.style.removeProperty("--fit-card-room");
    if (!visible(card) || card.dataset.homeMode === "knots" || document.body.classList.contains("home-knots-open")) return;

    const activeScroll = card.closest("[data-ask-messages]") ?? scroll;
    const viewport = activeScroll.getBoundingClientRect();
    const visual = window.visualViewport;
    // The scroll area excludes the masthead and the live mobile composer.
    const bottom = Math.min(viewport.bottom, visual ? visual.offsetTop + visual.height : window.innerHeight);
    const top = card.getBoundingClientRect().top + activeScroll.scrollTop;
    const room = Math.max(1, Math.floor(bottom - top - 8));
    card.style.setProperty("--fit-card-room", room + "px");
    const answer = card.querySelector("#home-ask-result:not([hidden]),#home-weather-search:not([hidden])");
    const hero = answer?.querySelector(".weather-ask-sky-hero");
    const plot = answer?.matches("[data-chart-only]") && answer.querySelector(".weather-ask-chart:only-child .weather-ask-chart-plot");
    if (visible(plot)) {
      const bounds = plot.getBoundingClientRect();
      const before = bounds.top - card.getBoundingClientRect().top;
      const after = answer.getBoundingClientRect().bottom - bounds.bottom;
      const bottomPadding = parseFloat(getComputedStyle(card).paddingBottom) || 0;
      const plotRoom = Math.max(80, Math.floor(room - before - after - bottomPadding - 12));
      card.style.setProperty("--fit-plot-room", plotRoom + "px");
    } else card.style.removeProperty("--fit-plot-room");
    const track = () => [card.querySelector("#home-period-chart"), card.querySelector("#home-forecast-history")].find(visible);
    function gridGeometry(floor) {
      const chart = track();
      const grid = chart?.getBoundingClientRect().height ?? 0;
      const frame = chart?.closest("#home-period-view, #home-week");
      const rows = Number(frame && getComputedStyle(frame).getPropertyValue("--history-rows")) || 1;
      const daily = frame?.dataset.historyScale === "day" && !frame.hasAttribute("data-annual-comparison");
      const rowFloor = daily ? parseFloat(getComputedStyle(frame).getPropertyValue("--daily-row-floor")) || 29 : floor;
      const minimum = daily ? dailyForecastGridMinimum(rows, rowFloor, dailyContentHeight(chart)) : rows * floor;
      return { grid, rows, minimum, daily };
    }
    // Content can overflow even when the overall card fits its viewport.
    // Enlarge equal-height rows before the fitting pass rather than clip
    // individual cells or pretend that loading rows are shorter.
    const initialGrid = gridGeometry(0);
    if (initialGrid.daily && initialGrid.grid < initialGrid.minimum) {
      card.style.setProperty("--fit-history-height", initialGrid.minimum + "px");
    }
    if (card.getBoundingClientRect().height <= room + 1) return;
    card.classList.add("home-card-compact");
    const extra = answer?.querySelector(".weather-research-detail,.weather-web-sources,.weather-search-matches");
    if (
      extra &&
      extra.getBoundingClientRect().height > 95 &&
      typeof extra.showPopover === "function" &&
      card.getBoundingClientRect().height > room + 1
    ) {
      // Keep supplemental lists outside the main screen budget instead of
      // chopping a long result list in half. They open only when requested.
      if (overflowDetails?.element !== extra) {
        const control = document.createElement("button");
        control.type = "button";
        control.className = "home-card-fit-more";
        control.textContent = extra.matches(".weather-search-matches")
          ? "Browse matches"
          : extra.matches(".weather-web-sources")
            ? "Browse sources"
            : "Read details";
        const id = "home-fitted-extra";
        extra.id = id;
        control.setAttribute("popovertarget", id);
        extra.before(control);
        extra.addEventListener("toggle", (event) => {
          if (event.newState === "closed") schedule();
        });
        overflowDetails = { element: extra, button: control };
      }
      extra.setAttribute("popover", "auto");
      extra.classList.add("home-card-fit-extra");
      overflowDetails.button.hidden = false;
    }

    function allocate(floor) {
      const { grid, rows, minimum, daily } = gridGeometry(floor);
      const heroHeight = visible(hero) ? hero.getBoundingClientRect().height : 0;
      const overflow = Math.ceil(card.getBoundingClientRect().height - room);
      const base = daily ? Math.max(grid, minimum) : grid;
      const result = fitWeatherSurfaces({
        overflow: overflow + Math.max(0, base - grid),
        grid: base,
        hero: heroHeight,
        gridMin: daily ? minimum : Math.min(grid, minimum),
        heroMin: Math.min(heroHeight, 104),
      });
      if (grid && result.grid !== grid) card.style.setProperty("--fit-history-height", result.grid + "px");
      if (heroHeight && result.hero < heroHeight) card.style.setProperty("--fit-hero-height", result.hero + "px");
      if (!daily && grid && result.grid / rows < 35) card.dataset.fitRows = result.grid / rows < 25 ? "mini" : "tight";
    }
    const overview = visible(summary?.querySelector(".home-hourly-overview"));
    // Keep the summary and forecast on the same surface. If the readable
    // row floors cannot fit, the existing vertical scroll area takes over.
    allocate(overview && !visible(answer) ? 21 : 24);
    // The compact card may change line wrapping after the first
    // measurement. Recheck the finished layout before leaving it.
    const finalGrid = gridGeometry(0);
    if (finalGrid.daily && finalGrid.grid < finalGrid.minimum) {
      card.style.setProperty("--fit-history-height", finalGrid.minimum + "px");
    }
  }

  function schedule() {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(layout);
    }
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(card);
  observer.observe(scroll);
  // Changes to visible content can precede a change in the outer box.
  const state = new MutationObserver((records) => {
    if (records.some((record) => !record.target.closest?.(".home-card-fit-more"))) schedule();
  });
  state.observe(card, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      "hidden",
      "open",
      "data-ask-face",
      "data-home-mode",
      "data-history-scale",
      "data-history-depth",
      "data-history-view",
      "data-grid-zoom",
    ],
  });
  window.visualViewport?.addEventListener("resize", schedule);
  document.fonts?.ready.then(schedule);
  schedule();
}
