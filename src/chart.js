import { attachDrawings } from './drawing-layer.js?v=20261203fitlimits';
import { DEFAULT_AMPLITUDE_THRESHOLDS, updateCandleAmplitudes } from './candle-amplitude.js?v=20261203fitlimits';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineStyle,
  TickMarkType,
  TrackingModeExitMode,
} from '../vendor/lightweight-charts/lightweight-charts.min.js';

const PALETTES = {
  light: {
    background: '#ffffff',
    grid: '#e5ebee',
    axis: '#536477',
    border: '#d7e1e4',
    up: '#c53342',
    upBody: '#ffffff',
    down: '#128061',
    largeSwing: '#7839b7',
    drawing: '#17787f',
    crosshair: '#708597',
    crosshairLabel: '#536477',
    buy: '#b32c3a',
    sell: '#096b53',
    level: '#456b99',
    levelColors: {},
    description: '蜡烛图，红色空心为上涨，绿色实心为下跌，可缩放查看行情',
  },
  dark: {
    background: '#191919',
    grid: '#333333',
    axis: '#999999',
    border: '#333333',
    up: '#ff3d3b',
    upBody: '#ff3d3b',
    down: '#43bc7c',
    largeSwing: '#c69cff',
    drawing: '#e5443c',
    crosshair: '#888888',
    crosshairLabel: '#4d4d4d',
    buy: '#ff6461',
    sell: '#60d294',
    level: '#9caec7',
    levelColors: {
      '#a96813': '#e4b85f',
      '#00876c': '#43bc7c',
      '#c44360': '#ff6461',
      '#5d6b9b': '#aaa1d7',
      '#526f89': '#91a9c3',
    },
    description: '蜡烛图，红色实心为上涨，绿色实心为下跌，可缩放查看行情',
  },
};
function activePalette() {
  return document.documentElement.dataset.theme === 'light' ? PALETTES.light : PALETTES.dark;
}
function chartColors(colors) {
  const crosshairLine = {
    color: colors.crosshair,
    style: LineStyle.Dashed,
    labelBackgroundColor: colors.crosshairLabel,
  };
  return {
    layout: { background: { type: ColorType.Solid, color: colors.background }, textColor: colors.axis },
    grid: { vertLines: { visible: false }, horzLines: { color: colors.grid, style: LineStyle.Dotted } },
    timeScale: { borderColor: colors.border },
    crosshair: { mode: CrosshairMode.Normal, vertLine: { ...crosshairLine }, horzLine: { ...crosshairLine } },
  };
}
function candleColors(colors) {
  return {
    upColor: colors.upBody,
    downColor: colors.down,
    borderUpColor: colors.up,
    borderDownColor: colors.down,
    wickUpColor: colors.up,
    wickDownColor: colors.down,
  };
}
const isoKey = (time) =>
  typeof time === 'object' && time !== null
    ? [time.year, String(time.month).padStart(2, '0'), String(time.day).padStart(2, '0')].join('-')
    : String(time);
function timeFormatters(zone) {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return timeFormatters('UTC');
  }
  function components(time) {
    if (typeof time === 'number') {
      return Object.fromEntries(
        formatter.formatToParts(new Date(time * 1000)).map((part) => [part.type, part.value]),
      );
    }
    const [year, month, day] = isoKey(time).split('-');
    return { year, month, day };
  }
  return {
    timeFormatter(time) {
      const { year, month, day, hour, minute } = components(time);
      return year + '-' + month + '-' + day + (hour ? ' ' + hour + ':' + minute : '');
    },
    tickMarkFormatter(time, tick) {
      const { year, month, day, hour, minute } = components(time);
      if (tick === TickMarkType.Year) return year;
      if (tick === TickMarkType.Month) return Number(month) + '月';
      if (tick === TickMarkType.Time || tick === TickMarkType.TimeWithSeconds) return hour + ':' + minute;
      return month + '/' + day;
    },
  };
}

export function createTradingChart(container, callbacks = {}) {
  const root = document.createElement('div');
  Object.assign(root.style, { position: 'relative', width: '100%', height: '100%', overflow: 'hidden' });
  root.setAttribute('role', 'img');
  root.tabIndex = 0;
  root.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown Delete Backspace');
  let colors = activePalette();
  const initial = chartColors(colors);
  root.setAttribute('aria-label', colors.description);
  container.append(root);
  const chart = createChart(root, {
    ...initial,
    autoSize: true,
    layout: {
      ...initial.layout,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", sans-serif',
      fontSize: 10,
      attributionLogo: true,
    },
    rightPriceScale: { borderVisible: false, minimumWidth: 65 },
    leftPriceScale: { visible: false },
    timeScale: {
      borderVisible: true,
      ...initial.timeScale,
      secondsVisible: false,
      rightOffset: 0,
      barSpacing: 5.5,
      minBarSpacing: 1.5,
      fixLeftEdge: true,
      fixRightEdge: true,
      lockVisibleTimeRangeOnResize: true,
      rightBarStaysOnScroll: false,
      tickMarkMaxCharacterLength: 7,
    },
    localization: { locale: 'zh-CN' },
    trackingMode: { exitMode: TrackingModeExitMode.OnTouchEnd },
    handleScale: { mouseWheel: true },
    handleScroll: { mouseWheel: true, pressedMouseMove: false, horzTouchDrag: true, vertTouchDrag: false },
  });

  const priceSeries = chart.addSeries(CandlestickSeries, {
    ...candleColors(colors),
    borderVisible: true,
    priceLineVisible: true,
    priceLineWidth: 1,
    priceLineStyle: LineStyle.Dotted,
    priceLineColor: colors.up,
    lastValueVisible: true,
  });
  chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.09, bottom: 0.08 } });
  const markerPlugin = createSeriesMarkers(priceSeries, [], { autoScale: false });
  let bars = [],
    rowIndex = new Map(),
    options = {};
  let amplitudes = [], tierColors = readTierColors();
  function readTierColors() {
    const style = getComputedStyle(container);
    return ['', ...['blue', 'orange', 'purple'].map(tier => style.getPropertyValue('--amplitude-' + tier).trim())];
  }
  function priceBar({time, open, high, low, close}, index) {
    const bar = {time, open, high, low, close};
    const color = tierColors[amplitudes[index]?.tier];
    return color ? {...bar, color, borderColor: color, wickColor: color} : bar;
  }
  function updateDescription() {
    root.setAttribute('aria-label', colors.description +
      (options.liveSeries ? '。振幅超出前100根均值至少' +
        options.amplitudeThresholds.join('%、') + '%时分别标蓝、橙、紫。' : ''));
  }
  let activeMarket, displayKey, levelsKey, lastPriceColor, lastSource, lastTime;
  let lastCount = 0;
  let ready = false, destroyed = false;
  let priceLevels = [];
  const timeAxis = chart.timeScale();
  const priceAxis = priceSeries.priceScale();

  function fitVisiblePrices() {
    if (!priceAxis.options().autoScale) priceAxis.setAutoScale(true);
  }
  function navigateTime(range) {
    fitVisiblePrices();
    timeAxis.setVisibleLogicalRange(range);
  }
  function inPane(event) {
    const bounds = root.getBoundingClientRect();
    const { width, height } = chart.paneSize(0);
    const x = event.clientX - bounds.left,
      y = event.clientY - bounds.top;
    return x >= 0 && x < width && y >= 0 && y < height && !event.target.closest('a');
  }
  function startPan() {
    const range = timeAxis.getVisibleLogicalRange(), prices = priceAxis.getVisibleRange();
    const top = priceSeries.coordinateToPrice(0), next = priceSeries.coordinateToPrice(1);
    if (!range || !prices || top == null || next == null) return null;
    const spacing = timeAxis.options().barSpacing, firstTime = bars[0].time;
    return (dx, dy) => {
      const firstIndex = rowIndex.get(isoKey(firstTime)) ?? 0;
      const shift = firstIndex - dx / spacing;
      const movedRange = { from: range.from + shift, to: range.to + shift };
      // A predominantly vertical drag moves the price axis. Browsing along
      // the time axis fits the highs and lows of the newly visible candles.
      if (Math.abs(dy) >= 8 && Math.abs(dy) > Math.abs(dx)) {
        if (dx) timeAxis.setVisibleLogicalRange(movedRange);
        const priceShift = dy * (top - next);
        priceAxis.setVisibleRange({ from: prices.from + priceShift, to: prices.to + priceShift });
      } else if (dx) navigateTime(movedRange);
    };
  }
  const drawing = attachDrawings({
    root, chart, priceSeries, callbacks, inPane, startPan, navigateTime,
    useDrawingMean: () => !options.liveSeries,
    data: () => bars, row: (time) => rowIndex.get(isoKey(time)),
    precision: () => options.precision ?? 2, palette: () => colors, ready: () => ready,
  });
  root.addEventListener('wheel', fitVisiblePrices, { capture: true, passive: true });
  root.addEventListener('pointerdown', (event) => {
    const bounds = root.getBoundingClientRect();
    const pane = chart.paneSize(0);
    if (event.clientY - bounds.top >= pane.height && event.clientX - bounds.left < pane.width) fitVisiblePrices();
  }, true);
  root.addEventListener('keydown', (event) => {
    if (event.target !== root || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (drawing.deleteSelectedTrend()) event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    zoom(event.key === 'ArrowUp' ? 1.2 : 1 / 1.2);
  });

  function displayLevels(levels) {
    const key = JSON.stringify(levels);
    if (key === levelsKey) return;
    levelsKey = key;
    for (const level of priceLevels) priceSeries.removePriceLine(level);
    priceLevels = (levels || [])
      .filter((level) => Number.isFinite(level.price))
      .map((level) =>
        priceSeries.createPriceLine({
          price: level.price,
          title: level.title || '',
          color: colors.levelColors[level.color] || level.color || colors.level,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
        }),
      );
  }
  function renderMarkers() {
    const markers = (options.markers || [])
      .filter((m) => rowIndex.has(isoKey(m.time)))
      .map((m) => {
        const isBuy = String(m.side).toLowerCase() === 'buy';
        return {
          time: m.time,
          position: isBuy ? 'belowBar' : 'aboveBar',
          shape: isBuy ? 'arrowUp' : 'arrowDown',
          color: isBuy ? colors.buy : colors.sell,
          text: isBuy ? '买' : '卖',
          size: 1,
        };
      });
    markers.sort((a, b) => rowIndex.get(isoKey(a.time)) - rowIndex.get(isoKey(b.time)));
    markerPlugin.setMarkers(markers);
  }
  function applyTheme() {
    const next = activePalette();
    if (next === colors) return;
    colors = next;
    tierColors = readTierColors();
    updateDescription();
    chart.applyOptions(chartColors(colors));
    const last = bars.at(-1);
    lastPriceColor = last && last.close < last.open ? colors.down : colors.up;
    priceSeries.applyOptions({ ...candleColors(colors), priceLineColor: lastPriceColor });
    if (options.liveSeries) priceSeries.setData(bars.map(priceBar));
    drawing.themeChanged();
    levelsKey = undefined;
    displayLevels(options.levels);
    renderMarkers();
  }
  document.addEventListener('wavelab-theme', applyTheme);

  function defaultBarCount() {
    const mobile = root.clientWidth < 550;
    return Math.max(
      25,
      Math.min(230, Math.floor((root.clientWidth - (mobile ? 55 : 74)) / (mobile ? 4.4 : 5.5))),
    );
  }
  function fitLatest() {
    if (bars.length) navigateTime({from: Math.max(0, bars.length - defaultBarCount()), to: bars.length - 1});
  }
  function resetView() {
    drawing.cancelGesture();
    fitLatest();
  }
  function showRange(firstIndex) {
    if (!bars.length) return;
    navigateTime({from: Math.max(0, Math.min(bars.length - 1, firstIndex)), to: bars.length - 1});
  }
  function updateSingleBarSpacing() {
    // The library normally caps a slot at half the pane. A single candle
    // needs one full slot to be centred between the two fixed time edges.
    const maxBarSpacing = bars.length === 1 ? Math.max(1, root.clientWidth) : 0;
    if (timeAxis.options().maxBarSpacing !== maxBarSpacing) timeAxis.applyOptions({maxBarSpacing});
  }
  function update(visibleBars, next = {}) {
    if (destroyed) return;
    const thresholdsChanged = next.amplitudeThresholds && next.amplitudeThresholds !== options.amplitudeThresholds;
    options = { precision: 2, amplitudeThresholds: DEFAULT_AMPLITUDE_THRESHOLDS, ...options, ...next };
    options.precision = Math.max(0, Math.min(8, Math.trunc(options.precision) || 0));
    const marketKey = [options.marketId, options.timeframe].join('|');
    const oldTime = lastTime, oldCount = lastCount;
    // Live price events only change the last candle or append to the same backing series.
    // A historical refresh replaces the backing array and must update the entire chart.
    const incremental = !thresholdsChanged && next.liveSeries && next.liveSeries === lastSource && oldCount > 0 && marketKey === activeMarket
      && (visibleBars.length === oldCount || visibleBars.length === oldCount + 1)
      && visibleBars[oldCount - 1]?.time === oldTime;
    lastSource = next.liveSeries;
    const prevRange = chart.timeScale().getVisibleLogicalRange();
    const distanceFromEdge = prevRange ? oldCount - 1 - prevRange.to : 0;
    const changedMarket = activeMarket !== marketKey;
    if (changedMarket) {
      levelsKey = undefined;
      activeMarket = marketKey;
    }
    if (changedMarket || thresholdsChanged) updateDescription();
    ready = false;
    bars = visibleBars;
    if (bars.length === 1 || oldCount === 1) updateSingleBarSpacing();
    if (incremental) {
      if (bars.length > oldCount) rowIndex.set(isoKey(bars.at(-1).time), bars.length - 1);
    } else rowIndex = new Map(bars.map((bar, i) => [isoKey(bar.time), i]));
    const key = [options.precision, options.timeZone, typeof bars[0]?.time].join('|');
    if (displayKey !== key) {
      displayKey = key;
      const { timeFormatter, tickMarkFormatter } = timeFormatters(options.timeZone || 'UTC');
      chart.applyOptions({
        timeScale: { timeVisible: typeof bars[0]?.time === 'number', tickMarkFormatter },
        localization: { timeFormatter },
      });
      priceSeries.applyOptions({
        priceFormat: { type: 'price', precision: options.precision, minMove: 10 ** -options.precision },
      });
    }
    const latest = bars.at(-1);
    lastTime = latest?.time;
    lastCount = bars.length;
    const priceColor = latest && latest.close < latest.open ? colors.down : colors.up;
    if (lastPriceColor !== priceColor) {
      // Set explicitly so a hollow candle never gives the last-price label a white fill.
      priceSeries.applyOptions({ priceLineColor: priceColor });
      lastPriceColor = priceColor;
    }
    amplitudes = next.liveSeries ? updateCandleAmplitudes(bars, amplitudes, incremental ? oldCount - 1 : 0, options.amplitudeThresholds) : [];
    if (incremental) {
      priceSeries.update(priceBar(bars[oldCount - 1], oldCount - 1));
      if (bars.length > oldCount) priceSeries.update(priceBar(latest, bars.length - 1));
    } else priceSeries.setData(bars.map(priceBar));
    renderMarkers();
    displayLevels(options.levels);
    drawing.update(next.drawings, changedMarket);
    if (changedMarket || !prevRange || !oldCount) resetView();
    else if (bars.length && (!incremental || oldCount !== bars.length)) {
      const lastIndex = rowIndex.get(isoKey(oldTime));
      const fullShortView = oldCount < defaultBarCount() && prevRange.from <= 0.01 && Math.abs(distanceFromEdge) < 0.01;
      if (lastIndex === undefined || (fullShortView && oldCount !== bars.length && !drawing.interacting())) {
        fitLatest();
      } else {
        const advanced = bars.length - 1 - lastIndex;
        const prepended = lastIndex - (oldCount - 1);
        const shift = prepended + (advanced > 0 && distanceFromEdge < 2 && !drawing.interacting() ? advanced : 0);
        timeAxis.setVisibleLogicalRange({ from: prevRange.from + shift, to: prevRange.to + shift });
      }
    }
    ready = true;
    showLiveMean();
    return amplitudes.at(-1);
  }

  function showLiveMean() {
    if (options.liveSeries) callbacks.onAverage?.(amplitudes.at(-1)?.mean ?? null, chart.paneSize(0).width);
  }
  chart.subscribeCrosshairMove((event) => {
    if (!ready) return;
    const idx = event.point ? rowIndex.get(isoKey(event.time)) : undefined;
    callbacks.onHover?.(idx === undefined ? null : bars[idx], idx > 0 ? bars[idx - 1] : null,
      idx === undefined ? amplitudes.at(-1) : amplitudes[idx]);
  });
  const observer = new ResizeObserver(() => {
    if (bars.length === 1 && root.clientWidth) {
      updateSingleBarSpacing();
      timeAxis.setVisibleLogicalRange({from: 0, to: 0});
    }
    showLiveMean();
  });
  observer.observe(root);

  function zoom(factor) {
    const current = chart.timeScale().getVisibleLogicalRange();
    if (!bars.length || !current || !Number.isFinite(factor) || factor <= 0) return;
    const count = Math.min(bars.length, Math.max(2, (current.to - current.from + 1) / factor));
    const center = (current.from + current.to) / 2;
    navigateTime({ from: center - (count - 1) / 2, to: center + (count - 1) / 2 });
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    ready = false;
    drawing.destroy();
    document.removeEventListener('wavelab-theme', applyTheme);
    observer.disconnect();
    chart.remove();
    root.remove();
  }
  return {
    update,
    resetView,
    showRange,
    zoom,
    setTool: drawing.setTool,
    cancelDrawing: drawing.cancelDrawing,
    clearDrawings: drawing.clearDrawings,
    getDrawings: drawing.getDrawings,
    deleteSelectedTrend: drawing.deleteSelectedTrend,
    destroy,
  };
}
