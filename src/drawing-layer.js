import { anchorCounts, drawingColor, drawingShape, nearestOnSegment, trendPercentChange } from './drawing-geometry.js?v=20261202hand';

const patterns = { solid: [], dashed: [7, 5], dotted: [1, 4] };
const textFont = '12px system-ui, sans-serif';
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function attachDrawings({ root, chart, priceSeries, callbacks, data, row, precision, palette, ready, inPane, startPan, useDrawingMean }) {
  const timeAxis = chart.timeScale();
  const metrics = document.createElement('canvas').getContext('2d');
  metrics.font = textFont;
  let items = [], lastSaved = null, tool = 'trend', selected = -1, anchorHit = null;
  let draft = null, hover = null, press = null, edit = null, lastAnchor = null;
  let requestRedraw = () => {};
  const touches = new Map();
  const marquee = document.createElement('div');
  marquee.className = 'delete-marquee';
  marquee.hidden = true;
  marquee.setAttribute('aria-hidden', 'true');
  root.append(marquee);
  let eraseDrag = null;
  let pinch = null;
  const measureText = (text) => metrics.measureText(text).width;
  const getDrawings = () => structuredClone(items);
  function save() {
    lastSaved = getDrawings();
    callbacks.onDrawingChange?.(lastSaved);
  }

  function style(line, shape) {
    return {
      color: drawingColor(line, palette(), shape),
      width: Number.isInteger(line.width) && line.width >= 1 && line.width <= 5 ? line.width : 2,
      pattern: Object.hasOwn(patterns, line.pattern) ? line.pattern : (line.type === 'horizontal' ? 'dashed' : 'solid'),
    };
  }
  function pointIndex(point) {
    const index = row(point.time);
    return index == null ? null : index + (Number.isFinite(point.offsetBars) ? point.offsetBars : 0);
  }
  function lineChange(line) {
    if (line.type !== 'trend' || line.points?.length !== 2) return null;
    const [a, b] = line.points;
    if (!a || !b) return null;
    let first = pointIndex(a), second = pointIndex(b);
    if (first == null || second == null) {
      // Live history can roll past a saved anchor. The timestamp still orders its candle.
      const stamp = (time) => typeof time === 'number' ? time : Date.parse(time) / 1000;
      first = stamp(a.time);
      second = stamp(b.time);
      if (first === second) {
        first = a.offsetBars ?? 0;
        second = b.offsetBars ?? 0;
      }
    }
    return trendPercentChange(first, a.price, second, b.price);
  }
  // Lightweight Charts converts coordinates to whole logical indices. Interpolate
  // between candle centers so a slow drag follows each pixel, even when zoomed in.
  function xAt(index) {
    const whole = Math.round(index);
    const x = timeAxis.logicalToCoordinate(whole);
    return x == null ? null : x + (index - whole) * timeAxis.options().barSpacing;
  }
  function pointAt(index, price) {
    const bars = data();
    if (!bars.length || !Number.isFinite(index) || !Number.isFinite(price)) return null;
    const base = clamp(Math.round(index), 0, bars.length - 1);
    const point = { time: bars[base].time, price: Number(price.toFixed(precision() + 3)) };
    // Attach the fractional position to a real candle. Prepended history and new
    // live candles then leave both in-range and future-margin anchors in place.
    const offset = Number((index - base).toFixed(6));
    if (offset) point.offsetBars = offset;
    return point;
  }
  function chartPoint(x, y) {
    const index = timeAxis.coordinateToLogical(x);
    const center = index == null ? null : timeAxis.logicalToCoordinate(index);
    if (center == null) return null;
    return pointAt(index + (x - center) / timeAxis.options().barSpacing, priceSeries.coordinateToPrice(y));
  }
  function linePoints(line) {
    if (Array.isArray(line.points)) return line.points;
    // Original horizontal drawings stored time and price directly on the drawing.
    if (line.type === 'horizontal' && Number.isFinite(line.price) && data().length)
      return [{ time: line.time ?? data()[0].time, price: line.price }];
    return [];
  }
  function geometry(line, pane) {
    const points = linePoints(line);
    if (!points.length || !Object.hasOwn(anchorCounts, line.type)) return null;
    const projected = [];
    for (const point of points) {
      if (!point || !Number.isFinite(point.price)) return null;
      const index = pointIndex(point);
      if (index == null) return null;
      const x = xAt(index), y = priceSeries.priceToCoordinate(point.price);
      if (x == null || y == null) return null;
      projected.push({ x, y, index, price: point.price });
    }
    return drawingShape(line, projected, pane, precision(), data(), measureText);
  }
  function publishAnchor(point) {
    if (point?.x === lastAnchor?.x && point?.y === lastAnchor?.y &&
        point?.width === lastAnchor?.width && point?.height === lastAnchor?.height) return;
    lastAnchor = point;
    callbacks.onDrawingAnchor?.(point);
  }
  function select(index, hit = null) {
    selected = index;
    anchorHit = hit ? chartPoint(hit.x, hit.y) : null;
    if (index < 0) publishAnchor(null);
    requestRedraw();
  }
  function labelBox(label) {
    return { x: label.x - 2, y: label.y - 12, width: metrics.measureText(label.text).width + 5, height: 16 };
  }
  function trendTargetDistance(shape, x, y, radius) {
    if (!shape.labels.length) return Infinity;
    const [a, b] = shape.handles;
    // Reserve the tip of each arrow for starting the next line, even at a small zoom.
    const endClearance = Math.min(radius, Math.hypot(a.x - b.x, a.y - b.y) / 4);
    if (Math.min(Math.hypot(x - a.x, y - a.y), Math.hypot(x - b.x, y - b.y)) <= endClearance) return Infinity;
    const box = labelBox(shape.labels[0]);
    const labelDistance = Math.hypot(x - clamp(x, box.x, box.x + box.width), y - clamp(y, box.y, box.y + box.height));
    const center = shape.trendCenter;
    const centerDistance = center ? Math.hypot(x - center.x, y - center.y) : Infinity;
    return Math.min(labelDistance <= radius ? labelDistance : Infinity,
      centerDistance <= radius * 2 ? centerDistance : Infinity);
  }
  function hitAt(x, y, radius = 7) {
    const pane = chart.paneSize(0);
    let best = null;
    // Selected handles take priority even when another annotation overlaps them.
    if (selected >= 0 && items[selected]) {
      const shape = geometry(items[selected], pane);
      const handle = shape?.handles.reduce((nearest, h) =>
        !nearest || Math.hypot(x - h.x, y - h.y) < Math.hypot(x - nearest.x, y - nearest.y) ? h : nearest, null);
      if (handle && Math.hypot(x - handle.x, y - handle.y) <= radius + 4)
        return { index: selected, handle, x, y, distance: 0 };
    }
    for (let index = items.length - 1; index >= 0; index--) {
      const line = items[index];
      if (line.type !== 'trend' && line.type !== 'rectangle') continue;
      const shape = geometry(line, pane);
      if (!shape) continue;
      if (line.type === 'trend') {
        const distance = trendTargetDistance(shape, x, y, radius);
        if (Number.isFinite(distance)) {
          if (!best || distance < best.distance) best = { index, midpoint: true, x, y, distance };
          continue;
        }
        if (index !== selected) continue;
      }
      const handle = shape.handles.find((h) => Math.hypot(x - h.x, y - h.y) <= radius + 1);
      if (handle) {
        const hit = { index, handle, x, y, distance: 0 };
        if (index === selected) return hit;
        if (!best || best.distance > 0) best = hit;
      }
      for (const label of line.type === 'rectangle' ? shape.labels : []) {
        const box = labelBox(label);
        if (x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height)
          return { index, x, y, distance: 0 };
      }
      for (const path of shape.paths) {
        const { distance } = nearestOnSegment(x, y, path);
        if (distance <= radius + style(items[index]).width / 2 && (!best || distance < best.distance))
          best = { index, x, y, distance };
      }
    }
    return best;
  }
  function editorAnchor(shape, pane) {
    if (items[selected]?.type === 'trend' && shape.handles.length >= 2) {
      const label = shape.labels[0];
      if (!label) return null;
      const p = shape.trendCenter || { x: label.x + measureText(label.text) / 2, y: label.y };
      return { x: Math.round(p.x), y: Math.round(p.y), width: pane.width, height: pane.height };
    }
    const index = anchorHit && pointIndex(anchorHit);
    const x = index == null ? null : xAt(index);
    const y = anchorHit && priceSeries.priceToCoordinate(anchorHit.price);
    const near = x != null && y != null ? { x, y } : shape.handles[0];
    let nearest = null;
    for (const path of shape.paths) {
      const hit = nearestOnSegment(near.x, near.y, path);
      if (!nearest || hit.distance < nearest.distance) nearest = hit;
    }
    const p = nearest?.point || shape.labels[0] || shape.handles[0];
    if (p.x < 0 || p.y < 0 || p.x > pane.width || p.y > pane.height) return null;
    return { x: Math.round(p.x), y: Math.round(p.y), width: pane.width, height: pane.height };
  }
  function paint(ctx, line, shape, showHandles, preview, change, mean) {
    const { color: normalColor, width, pattern } = style(line, shape);
    const threshold = 2 * mean;
    // Allow floating-point roundoff at the inclusive threshold, before formatting percentages.
    const largeSwing = change !== null && threshold > 0 &&
      Math.abs(change) >= threshold * (1 - 4 * Number.EPSILON);
    const color = largeSwing ? palette().largeSwing : normalColor;
    ctx.save();
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.globalAlpha = preview ? 0.75 : 1;
    for (const { vertices, solid } of shape.fills) {
      ctx.save();
      if (!solid) ctx.globalAlpha *= 0.12;
      ctx.beginPath();
      vertices.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.setLineDash(patterns[pattern]);
    ctx.beginPath();
    for (const [a, b] of shape.paths) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.stroke();
    ctx.setLineDash([]);
    if (shape.trendCenter && !preview) {
      ctx.beginPath();
      ctx.arc(shape.trendCenter.x, shape.trendCenter.y, showHandles ? 4.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = palette().background;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.font = textFont;
    for (const label of shape.labels) {
      const box = labelBox(label);
      ctx.fillStyle = palette().background;
      ctx.fillRect(box.x, box.y, box.width, box.height);
      ctx.fillStyle = color;
      ctx.fillText(label.text, label.x, label.y);
    }
    if (showHandles) {
      ctx.fillStyle = palette().background;
      ctx.lineWidth = 2;
      for (const h of shape.handles) {
        ctx.beginPath();
        ctx.arc(h.x, h.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  const renderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        let anchor = null, count = 0, total = 0;
        const compareLines = useDrawingMean();
        const changes = compareLines ? items.map(lineChange) : [];
        for (const change of changes) {
          if (change === null) continue;
          total += Math.abs(change);
          count++;
        }
        const mean = count ? total / count : null;
        items.forEach((line, i) => {
          const shape = geometry(line, mediaSize);
          if (!shape) return;
          paint(context, line, shape, selected === i, false, changes[i], mean);
          if (i === selected) anchor = editorAnchor(shape, mediaSize);
        });
        const start = draft || press?.startPoint;
        if (start) {
          const points = hover ? [start, hover] : [start];
          const preview = { type: tool, points };
          const shape = geometry(preview, mediaSize);
          if (shape) {
            const change = compareLines ? lineChange(preview) : null;
            const projectedMean = change === null ? mean : (total + Math.abs(change)) / (count + 1);
            paint(context, preview, shape, !hover, true, change, projectedMean);
          }
        }
        publishAnchor(anchor);
        if (compareLines) callbacks.onAverage?.(mean, mediaSize.width);
      });
    },
  };
  const paneViews = [{ zOrder: () => 'top', renderer: () => renderer }];
  priceSeries.attachPrimitive({
    attached({ requestUpdate }) { requestRedraw = requestUpdate; },
    paneViews: () => paneViews,
    priceAxisViews() {
      return items.filter((line) => ['horizontal', 'priceLine'].includes(line.type)).flatMap((line) => {
        const p = linePoints(line)[0];
        if (!p || pointIndex(p) == null || !Number.isFinite(p.price)) return [];
        return [{ coordinate: () => priceSeries.priceToCoordinate(p.price) ?? -10000,
          text: () => p.price.toFixed(precision()), textColor: () => '#ffffff', backColor: () => style(line).color }];
      });
    },
    hitTest(x, y) {
      const hit = tool !== 'pan' && !eraseDrag && !draft && !press && !edit && !touches.size && hitAt(x, y);
      return hit ? { externalId: 'drawing-' + hit.index, zOrder: 'top', distance: hit.distance,
        cursorStyle: hit.midpoint ? 'pointer' : hit.handle ? 'crosshair' : 'move' } : null;
    },
  });

  function release(id) {
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
  }
  function finishPress() {
    if (!press) return;
    const { id } = press;
    press = null;
    root.removeAttribute('data-panning');
    if (!touches.has(id)) release(id);
    hover = null;
    requestRedraw();
  }
  function finishEdit(commit) {
    if (!edit) return;
    const { id, index, original, moved } = edit;
    edit = null;
    if (!touches.has(id)) release(id);
    if (moved) {
      if (commit) save();
      else items[index] = original;
    }
    requestRedraw();
  }
  function cancelGesture() {
    finishPress();
    finishEdit(false);
    if (eraseDrag) {
      const { id } = eraseDrag;
      eraseDrag = null;
      marquee.hidden = true;
      release(id);
    }
    for (const id of touches.keys()) release(id);
    touches.clear();
    pinch = null;
    hover = null;
  }
  function cancelDrawing() {
    cancelGesture();
    draft = null;
    select(-1);
  }
  function setTool(next) {
    cancelDrawing();
    tool = next === 'rectangle' || next === 'pan' ? next : 'trend';
    root.dataset.drawingTool = tool;
    callbacks.onToolChange?.(tool);
  }
  function deleteSelectedTrend() {
    if (selected < 0) return false;
    finishEdit(false);
    items.splice(selected, 1);
    select(-1);
    save();
    return true;
  }
  function clearDrawings() {
    cancelDrawing();
    items = [];
    save();
  }
  function update(next, changedMarket) {
    if (changedMarket) {
      cancelDrawing();
      items = [];
      lastSaved = null;
    }
    if (next !== lastSaved && !edit && Array.isArray(next)) {
      items = structuredClone(next);
      lastSaved = next;
    }
    const points = selected >= 0 && items[selected] && linePoints(items[selected]);
    if (selected >= 0 && (!points?.length || points.some((p) => !p || pointIndex(p) == null))) select(-1);
    requestRedraw();
  }

  function position(event, withinPane = false) {
    const bounds = root.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    if (!withinPane) return { x, y };
    const { width, height } = chart.paneSize(0);
    return { x: clamp(x, 0, width - 1), y: clamp(y, 0, height - 1) };
  }
  function twoFingers() {
    const [a, b] = touches.values();
    return { x: (a.x + b.x) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  function startPinch() {
    finishPress();
    finishEdit(false);
    const range = timeAxis.getVisibleLogicalRange();
    pinch = range && { ...twoFingers(), range, spacing: timeAxis.options().barSpacing };
  }
  function movePinch() {
    const now = twoFingers();
    const ratio = pinch.distance / now.distance;
    const from = pinch.range.from + (pinch.x - now.x * ratio) / pinch.spacing;
    timeAxis.setVisibleLogicalRange({ from, to: from + (pinch.range.to - pinch.range.from) * ratio });
  }
  function eraseEnclosed(left, top, right, bottom) {
    const pane = chart.paneSize(0);
    const inside = (p) => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom;
    const remaining = items.filter(line => {
      const shape = geometry(line, pane);
      if (!shape || !shape.handles.every(inside)) return true;
      if (line.type === 'trend' || line.type === 'rectangle') return false;
      if (line.type === 'text') {
        const box = labelBox(shape.labels[0]);
        return !(inside(box) && inside({ x: box.x + box.width, y: box.y + box.height }));
      }
      return !shape.paths.every(([a, b]) => inside(a) && inside(b)) ||
        !shape.fills.every(fill => fill.vertices.every(inside));
    });
    const removed = items.length - remaining.length;
    if (removed) {
      items = remaining;
      save();
      requestRedraw();
      callbacks.onDrawingsErased?.(removed);
    }
  }
  // Pointer Events deliver intermediate mouse-button presses/releases as pointermove.
  // Consume the whole chord, including the remaining pressed button after the first release.
  function handleEraseDrag(event) {
    if (event.pointerType !== 'mouse') return false;
    const both = (event.buttons & 3) === 3;
    if (!eraseDrag) {
      if (!both || !(press || edit || event.type === 'pointerdown') || !inPane(event)) return false;
      cancelDrawing();
      root.setPointerCapture(event.pointerId);
      eraseDrag = { id: event.pointerId, origin: position(event, true), active: true };
    }
    if (eraseDrag.id !== event.pointerId) return false;
    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
      cancelDrawing();
      return true;
    }
    if (eraseDrag.active) {
      const a = eraseDrag.origin, b = position(event, true);
      const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
      const width = Math.abs(b.x - a.x), height = Math.abs(b.y - a.y);
      if (both) {
        Object.assign(marquee.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
        marquee.hidden = false;
      } else {
        eraseDrag.active = false;
        marquee.hidden = true;
        if (width >= 3 && height >= 3) eraseEnclosed(left, top, left + width, top + height);
      }
    }
    if (!event.buttons) {
      eraseDrag = null;
      release(event.pointerId);
    }
    event.preventDefault();
    return true;
  }
  function pointerDown(event) {
    if (!ready() || !inPane(event) || !data().length) return;
    if (handleEraseDrag(event)) return;
    const touch = event.pointerType === 'touch';
    const panShortcut = !touch && (event.button === 2 || event.button === 1 || event.shiftKey);
    if (!panShortcut && event.button !== 0) return;
    const pos = position(event);
    if (touch) {
      if (press && !press.touch || edit && !touches.size) return;
      touches.set(event.pointerId, pos);
      root.setPointerCapture(event.pointerId);
      if (touches.size > 1) {
        if (touches.size === 2) startPinch();
        event.preventDefault();
        return;
      }
    }
    if (press || edit) return;
    root.focus({ preventScroll: true });
    root.setPointerCapture(event.pointerId);
    event.preventDefault();
    const hit = !panShortcut && !draft && hitAt(pos.x, pos.y, touch ? 12 : 6);
    const editingHandle = hit && hit.index === selected && hit.handle;
    const pan = panShortcut || (tool === 'pan' && !editingHandle);
    const slop = hit?.midpoint ? (touch ? 10 : 6) : (touch ? 4 : 2);
    if (!pan && hit && !hit.midpoint) {
      select(hit.index, hit);
      edit = { ...hit, id: event.pointerId, original: structuredClone(items[hit.index]), moved: false, slop };
    } else {
      if (pan) root.setAttribute('data-panning', '');
      else select(-1);
      press = { ...pos, id: event.pointerId, touch, slop, moved: false, pan,
        tapIndex: hit && (hit.midpoint || items[hit.index].type === 'rectangle') ? hit.index : null,
        navigate: pan ? startPan() : null, startPoint: pan ? null : chartPoint(pos.x, pos.y) };
      hover = draft && !pan ? press.startPoint : null;
      requestRedraw();
    }
  }
  function dragEdit(pos) {
    if (!edit.moved && Math.hypot(pos.x - edit.x, pos.y - edit.y) < edit.slop) return;
    const source = linePoints(edit.original);
    const fromPrice = priceSeries.coordinateToPrice(edit.y), toPrice = priceSeries.coordinateToPrice(pos.y);
    if (fromPrice == null || toPrice == null || source.some(p => pointIndex(p) == null)) return;
    const shift = (pos.x - edit.x) / timeAxis.options().barSpacing;
    const points = source.map((point, i) => {
      const moveTime = !edit.handle || edit.handle.timeIndex === i;
      const movePrice = !edit.handle || edit.handle.priceIndex === i;
      return pointAt(pointIndex(point) + (moveTime ? shift : 0), point.price + (movePrice ? toPrice - fromPrice : 0));
    });
    items[edit.index] = { ...edit.original, points };
    edit.moved = true;
    anchorHit = chartPoint(pos.x, pos.y);
    requestRedraw();
  }
  function pointerMove(event) {
    if (handleEraseDrag(event)) return;
    if (touches.has(event.pointerId)) {
      touches.set(event.pointerId, position(event));
      if (pinch && touches.size >= 2) return movePinch();
    }
    if (edit?.id === event.pointerId) return dragEdit(position(event, true));
    if (press?.id === event.pointerId) {
      const pos = position(event, !press.pan);
      const dx = pos.x - press.x, dy = pos.y - press.y;
      if (!press.moved && Math.hypot(dx, dy) < press.slop) return;
      press.moved = true;
      if (press.pan) {
        root.setAttribute('data-panning', '');
        press.navigate?.(dx, dy);
        return;
      }
      hover = chartPoint(pos.x, pos.y);
    } else {
      if (!draft || !ready() || event.pointerType === 'touch') return;
      const pos = position(event);
      hover = inPane(event) ? chartPoint(pos.x, pos.y) : null;
    }
    requestRedraw();
  }
  function pointerUp(event) {
    if (event.type === 'lostpointercapture' && event.target !== root) return;
    if (handleEraseDrag(event)) return;
    if (touches.delete(event.pointerId) && pinch) {
      if (touches.size >= 2) startPinch();
      else if (!touches.size) pinch = null;
    }
    const commit = event.type === 'pointerup';
    if (edit?.id === event.pointerId) {
      if (commit) dragEdit(position(event, true));
      finishEdit(commit);
      return;
    }
    if (press?.id !== event.pointerId) return;
    const start = press;
    const pos = position(event, true);
    finishPress();
    if (!commit) return;
    const moved = start.moved || Math.hypot(pos.x - start.x, pos.y - start.y) >= start.slop;
    if (start.pan) {
      if (!moved && tool === 'pan' && event.button === 0) {
        select(start.tapIndex ?? -1, start);
      } else if (!moved && event.button === 2 && !draft) {
        const hit = hitAt(pos.x, pos.y);
        if (hit && (hit.midpoint || items[hit.index].type === 'rectangle')) select(hit.index, hit);
        else select(-1);
      }
      return;
    }
    const first = draft || start.startPoint;
    if (!first) return;
    if (!draft && !moved) {
      if (start.tapIndex != null) {
        select(start.tapIndex, start);
        return;
      }
      draft = first;
    } else {
      const end = chartPoint(pos.x, pos.y);
      if (!end || pointIndex(first) === pointIndex(end) && first.price === end.price) return;
      items.push({ type: tool, points: [first, end] });
      draft = null;
      save();
    }
    requestRedraw();
  }
  root.style.touchAction = 'none';
  root.addEventListener('pointerdown', pointerDown, true);
  root.addEventListener('pointermove', pointerMove);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(type, pointerUp);
  root.addEventListener('pointerleave', () => {
    if (!press && !edit && hover) { hover = null; requestRedraw(); }
  });
  root.addEventListener('contextmenu', event => {
    if (inPane(event)) event.preventDefault();
  });
  // The chart also listens to TouchEvents. A gesture handled by our pointer
  // listeners must never reach its native scroll, pinch or long-press tracker.
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    root.addEventListener(type, event => {
      if (![...event.changedTouches].some(touch => inPane({
        clientX: touch.clientX, clientY: touch.clientY, target: touch.target,
      })) && !touches.size) return;
      event.stopPropagation();
    }, { capture: true, passive: true });
  }
  window.addEventListener('blur', cancelDrawing);
  function destroy() {
    cancelDrawing();
    window.removeEventListener('blur', cancelDrawing);
  }
  setTool('trend');
  return { update, setTool, cancelDrawing, getDrawings, clearDrawings, deleteSelectedTrend, cancelGesture,
    interacting: () => !!(press || edit || eraseDrag || draft || touches.size), themeChanged: () => requestRedraw(), destroy };
}
