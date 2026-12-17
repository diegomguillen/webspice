// ============================================================================
// OSCILOSCOPIO DIGITAL VIRTUAL, DIAGRAMA DE BODE Y TELEMETRÍA
// ============================================================================

import { formatSI } from './utils.js';
import { APP } from './state.js';
import { evaluateMathProbes } from './math-channel.js';

export const scopeCanvas = typeof document !== 'undefined' ? document.getElementById('scopeCanvas') : null;
export const scopeCtx = scopeCanvas ? scopeCanvas.getContext('2d') : null;

function getTraceKey(pr) {
  return pr.traceKey || pr.nodeName;
}

function getProbeUnit(pr) {
  if (pr.kind === 'M') return pr.unit !== undefined ? pr.unit : '';
  return pr.unit || (pr.kind === 'I' ? 'A' : pr.kind === 'P' ? 'W' : pr.kind === 'T' ? '°C' : 'V');
}

function formatProbeValue(val, unit, isAC = false, decimals = 3) {
  if (!isFinite(val)) return '—';
  if (isAC) return `${val.toFixed(2)} dB`;
  if (unit === '°C') return `${val.toFixed(2)} °C`;
  return formatSI(val, unit, decimals);
}

export function computeTraceStats(arr, startIdx = 0, endIdx = arr.length - 1) {
  let min = Infinity, max = -Infinity, sum = 0, sumSq = 0, count = 0;
  const lo = Math.max(0, startIdx);
  const hi = Math.min(arr.length - 1, endIdx);
  for (let i = lo; i <= hi; i++) {
    const v = arr[i];
    if (!isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    sumSq += v * v;
    count++;
  }
  if (count === 0) return { min: 0, max: 0, vpp: 0, avg: 0, rms: 0 };
  return {
    min,
    max,
    vpp: max - min,
    avg: sum / count,
    rms: Math.sqrt(sumSq / count)
  };
}

export function resolveIndexAtFrac(xArr, iStart, iEnd, frac, isLogX = false) {
  if (!Array.isArray(xArr) || xArr.length <= 1) return iStart;
  const clamped = Math.max(0, Math.min(1, Number(frac) || 0));
  if (isLogX && xArr[iStart] > 0 && xArr[iEnd] > 0) {
    const lMin = Math.log10(xArr[iStart]);
    const lMax = Math.log10(xArr[iEnd]);
    const targetLog = lMin + clamped * (lMax - lMin);
    let bestD = Infinity;
    let bestIdx = iStart;
    for (let i = iStart; i <= iEnd; i++) {
      const d = Math.abs(Math.log10(xArr[i]) - targetLog);
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    return bestIdx;
  }
  return Math.max(iStart, Math.min(iEnd, Math.round(iStart + clamped * (iEnd - iStart))));
}

/**
 * Construye una descripción textual estructurada con los valores y estadísticas
 * de todas las trazas visibles en el osciloscopio, incluyendo la lectura en la
 * posición del cursor sobre la gráfica cuando esté disponible.
 */
export function formatScopeTracesSummary(simResult, probes = [], scopeState = {}, showCursors = false) {
  const activeProbes = Array.isArray(probes) ? probes.filter(p => p && p.visible !== false) : [];
  if (!simResult || !Array.isArray(simResult.xAxis) || simResult.xAxis.length === 0 || !simResult.traces) {
    return 'Ejecuta una simulación con sondas activas para ver los valores de las trazas.';
  }
  if (activeProbes.length === 0) {
    return 'Sin sondas visibles en el osciloscopio. Activa o coloca al menos una sonda.';
  }

  evaluateMathProbes(simResult, probes);

  const xArr = simResult.xAxis;
  const isAC = simResult.type === 'AC';
  const isOP = simResult.type === 'OP';
  const isLogX = isAC;
  const xStartFrac = Math.max(0, Math.min(0.99, scopeState?.xStartFrac ?? 0));
  const xEndFrac = Math.max(xStartFrac + 0.01, Math.min(1, scopeState?.xEndFrac ?? 1));
  const iStart = xArr.length > 1 ? Math.floor(xStartFrac * (xArr.length - 1)) : 0;
  const iEnd = xArr.length > 1 ? Math.max(iStart + 1, Math.ceil(xEndFrac * (xArr.length - 1))) : 0;
  const idx1 = Math.max(0, Math.min(xArr.length - 1, Math.round(iStart + (scopeState?.cursor1 ?? 0.25) * (iEnd - iStart))));
  const idx2 = Math.max(0, Math.min(xArr.length - 1, Math.round(iStart + (scopeState?.cursor2 ?? 0.75) * (iEnd - iStart))));

  const activeHoverFrac = scopeState?.hoverFrac ?? scopeState?.lastHoverFrac ?? null;
  const hasHoverPos = !isOP && activeHoverFrac !== null && activeHoverFrac !== undefined && Number.isFinite(Number(activeHoverFrac));
  const hIdx = hasHoverPos ? resolveIndexAtFrac(xArr, iStart, iEnd, Number(activeHoverFrac), isLogX) : null;

  const lines = [];
  if (hasHoverPos && hIdx !== null) {
    const xAxisAxisTag = isAC ? 'f' : (simResult.type === 'DC' ? 'V' : 't');
    lines.push(`=== Cursor en Osciloscopio (${xAxisAxisTag}: ${formatSI(xArr[hIdx] ?? 0, simResult.xUnit, 3)}) ===`);
    for (const pr of activeProbes) {
      const tKey = getTraceKey(pr);
      const arr = simResult.traces[tKey];
      if (!arr || arr[hIdx] === undefined) continue;
      const pUnit = getProbeUnit(pr);
      const defaultName = `V(${pr.nodeName})`;
      const dispName = pr.label || defaultName;
      const refTag = (pr.label && pr.label !== tKey && pr.label !== defaultName)
        ? ` [${pr.kind === 'V' ? `V(${tKey})` : tKey}]`
        : '';
      const valStr = formatProbeValue(arr[hIdx], pUnit, isAC, 3);
      const phArr = isAC ? (simResult.phases?.[tKey] || []) : null;
      const phStr = (phArr && isFinite(phArr[hIdx])) ? ` (${phArr[hIdx].toFixed(1)}°)` : '';
      lines.push(`• ${dispName}${refTag}: ${valStr}${phStr}`);
    }
    lines.push('');
  }

  lines.push(`=== Valores de Trazas (.${simResult.type})${scopeState?.normalizePerChannel ? ' [Normalizado]' : ''} ===`);
  if (!isOP) {
    const xLabel = isAC ? 'Frecuencia' : (simResult.type === 'DC' ? 'Barrido' : 'Tiempo');
    const isZoomed = iStart > 0 || iEnd < xArr.length - 1;
    lines.push(
      `${xLabel}: ${formatSI(xArr[iStart], simResult.xUnit, 3)} -> ${formatSI(xArr[iEnd], simResult.xUnit, 3)}${isZoomed ? ' (zoom)' : ''} (${xArr.length} ptos)`
    );
  }
  if (showCursors && !isOP && xArr.length > 1) {
    const x1Val = xArr[idx1] ?? 0;
    const x2Val = xArr[idx2] ?? 0;
    const dx = x2Val - x1Val;
    const freqStr = (simResult.type === 'TRAN' && Math.abs(dx) > 1e-12)
      ? ` | Freq: ${formatSI(Math.abs(1 / dx), 'Hz', 2)}`
      : '';
    lines.push(
      `Cursores: C1=${formatSI(x1Val, simResult.xUnit, 3)} | C2=${formatSI(x2Val, simResult.xUnit, 3)} | ΔX=${formatSI(dx, simResult.xUnit, 3)}${freqStr}`
    );
  }

  let hasAnyTrace = false;
  for (const pr of activeProbes) {
    const tKey = getTraceKey(pr);
    const arr = simResult.traces[tKey];
    const defaultName = `V(${pr.nodeName})`;
    const dispName = pr.label || defaultName;
    const refTag = pr.kind === 'M'
      ? (pr.expr ? ` [${pr.expr}]` : '')
      : ((pr.label && pr.label !== tKey && pr.label !== defaultName)
        ? ` [${pr.kind === 'V' ? `V(${tKey})` : tKey}]`
        : '');
    if (!arr || arr.length === 0) {
      if (pr.kind === 'M' && pr._mathError) {
        hasAnyTrace = true;
        lines.push(`• ${dispName}${refTag}: [Error: ${pr._mathError}]`);
      }
      continue;
    }
    hasAnyTrace = true;

    const pUnit = getProbeUnit(pr);
    const fmt = v => formatProbeValue(v, pUnit, isAC, 3);
    const st = isOP ? computeTraceStats(arr) : computeTraceStats(arr, iStart, iEnd);

    if (isOP) {
      lines.push(`• ${dispName}${refTag}: ${fmt(arr[0])}`);
      continue;
    }

    lines.push(`• ${dispName}${refTag}:`);
    if (isAC) {
      const phArr = simResult.phases?.[tKey] || [];
      const phIni = isFinite(phArr[iStart]) ? ` (${phArr[iStart].toFixed(1)}°)` : '';
      const phFin = isFinite(phArr[iEnd]) ? ` (${phArr[iEnd].toFixed(1)}°)` : '';
      lines.push(`  Ini: ${fmt(arr[iStart])}${phIni} | Fin: ${fmt(arr[iEnd])}${phFin}`);
      lines.push(`  Min: ${fmt(st.min)} | Max: ${fmt(st.max)} | Δpp: ${fmt(st.vpp)}`);
      if (showCursors && xArr.length > 1) {
        const ph1 = isFinite(phArr[idx1]) ? ` (${phArr[idx1].toFixed(1)}°)` : '';
        const ph2 = isFinite(phArr[idx2]) ? ` (${phArr[idx2].toFixed(1)}°)` : '';
        const dv = (arr[idx2] ?? 0) - (arr[idx1] ?? 0);
        lines.push(`  C1: ${fmt(arr[idx1] ?? 0)}${ph1} | C2: ${fmt(arr[idx2] ?? 0)}${ph2} | ΔY: ${dv.toFixed(2)} dB`);
      }
    } else {
      lines.push(`  Ini: ${fmt(arr[iStart])} | Fin: ${fmt(arr[iEnd])}`);
      lines.push(`  Min: ${fmt(st.min)} | Max: ${fmt(st.max)} | Δpp: ${fmt(st.vpp)}`);
      lines.push(`  RMS: ${fmt(st.rms)} | Avg: ${fmt(st.avg)}`);
      if (showCursors && xArr.length > 1) {
        const dv = (arr[idx2] ?? 0) - (arr[idx1] ?? 0);
        const cSt = computeTraceStats(arr, Math.min(idx1, idx2), Math.max(idx1, idx2));
        lines.push(`  C1: ${fmt(arr[idx1] ?? 0)} | C2: ${fmt(arr[idx2] ?? 0)} | ΔY: ${fmt(dv)}`);
        lines.push(`  C1–C2: RMS=${fmt(cSt.rms)} | Avg=${fmt(cSt.avg)} | Δpp=${fmt(cSt.vpp)}`);
      }
    }
  }

  return hasAnyTrace ? lines.join('\n') : 'Sin datos de traza disponibles para las sondas visibles.';
}

function updateScopeTracesSummaryDom(showCursors) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('scopeTracesText');
  if (!el) return;
  const nextText = formatScopeTracesSummary(APP.simResult, APP.probes, APP.scope, showCursors);
  if (el.textContent !== nextText) el.textContent = nextText;
}

export function sampleTraceAtX(xArr, arr, xVal, isLogX = false) {
  if (!Array.isArray(xArr) || !Array.isArray(arr) || xArr.length === 0 || arr.length === 0) return null;
  if (xArr.length === 1 || xVal <= xArr[0]) return { x: xArr[0], y: arr[0], idx: 0 };
  const last = Math.min(xArr.length, arr.length) - 1;
  if (xVal >= xArr[last]) return { x: xArr[last], y: arr[last], idx: last };
  for (let i = 0; i < last; i++) {
    const x0 = xArr[i];
    const x1 = xArr[i + 1];
    if (xVal >= x0 && xVal <= x1) {
      let f = 0;
      if (isLogX && x0 > 0 && x1 > x0 && xVal > 0) {
        f = (Math.log10(xVal) - Math.log10(x0)) / (Math.log10(x1) - Math.log10(x0));
      } else if (x1 !== x0) {
        f = (xVal - x0) / (x1 - x0);
      }
      return { x: xVal, y: arr[i] + f * (arr[i + 1] - arr[i]), idx: f < 0.5 ? i : i + 1 };
    }
  }
  return { x: xArr[last], y: arr[last], idx: last };
}

export function renderOscilloscope() {
  const rect = scopeCanvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  scopeCtx.clearRect(0, 0, w, h);
  APP.scope._noteHitRects = [];

  const overlay = document.getElementById('scopeEmptyOverlay');
  const activeProbes = APP.probes.filter(p => p.visible);

  if (!APP.simResult || activeProbes.length === 0) {
    overlay.classList.remove('hidden');
    document.getElementById('channelStatsList').innerHTML = '';
    updateScopeTracesSummaryDom(false);
    return;
  }
  overlay.classList.add('hidden');
  evaluateMathProbes(APP.simResult, APP.probes);

  const padL = 52;
  const padR = 18;
  const padT = 16;
  const padB = 26;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);

  scopeCtx.strokeStyle = 'rgba(56, 72, 105, 0.35)';
  scopeCtx.lineWidth = 1;
  scopeCtx.beginPath();
  for (let i = 0; i <= 10; i++) {
    const gx = padL + (plotW * i) / 10;
    scopeCtx.moveTo(gx, padT);
    scopeCtx.lineTo(gx, padT + plotH);
  }
  for (let j = 0; j <= 8; j++) {
    const gy = padT + (plotH * j) / 8;
    scopeCtx.moveTo(padL, gy);
    scopeCtx.lineTo(padL + plotW, gy);
  }
  scopeCtx.stroke();

  const xArr = APP.simResult.xAxis;
  const isAC = APP.simResult.type === 'AC';
  const isOP = APP.simResult.type === 'OP';
  const isLogX = isAC;
  const xStartFrac = Math.max(0, Math.min(0.99, APP.scope.xStartFrac ?? 0));
  const xEndFrac = Math.max(xStartFrac + 0.01, Math.min(1, APP.scope.xEndFrac ?? 1));
  const iStart = xArr.length > 1 ? Math.floor(xStartFrac * (xArr.length - 1)) : 0;
  const iEnd = xArr.length > 1 ? Math.max(iStart + 1, Math.ceil(xEndFrac * (xArr.length - 1))) : 0;

  const normalizePerChannel = Boolean(
    APP.scope.normalizePerChannel || document.getElementById('chkNormalizeScope')?.checked
  );

  const padRange = (minVal, maxVal) => {
    if (!isFinite(minVal) || !isFinite(maxVal)) return { min: -1, max: 1 };
    if (Math.abs(maxVal - minVal) < 1e-9) return { min: minVal - 1, max: maxVal + 1 };
    const margin = (maxVal - minVal) * 0.12;
    return { min: minVal - margin, max: maxVal + margin };
  };

  let yMin = Infinity;
  let yMax = -Infinity;
  const perTraceBounds = {};
  for (const pr of activeProbes) {
    const tKey = getTraceKey(pr);
    const arr = APP.simResult.traces[tKey];
    if (!arr) continue;
    let tMin = Infinity;
    let tMax = -Infinity;
    for (let i = iStart; i <= iEnd && i < arr.length; i++) {
      const v = arr[i];
      if (isFinite(v)) {
        if (v < tMin) tMin = v;
        if (v > tMax) tMax = v;
        if (v < yMin) yMin = v;
        if (v > yMax) yMax = v;
      }
    }
    perTraceBounds[tKey] = padRange(tMin, tMax);
  }
  ({ min: yMin, max: yMax } = padRange(yMin, yMax));

  const mapX = idx => {
    if (xArr.length <= 1) return padL;
    if (isLogX) {
      const lMin = Math.log10(xArr[iStart]);
      const lMax = Math.log10(xArr[iEnd]);
      const frac = (Math.log10(xArr[idx]) - lMin) / (lMax - lMin || 1);
      return padL + frac * plotW;
    }
    return padL + ((idx - iStart) / ((iEnd - iStart) || 1)) * plotW;
  };

  const mapYForProbe = (val, pr) => {
    const b = normalizePerChannel
      ? (perTraceBounds[getTraceKey(pr)] || { min: -1, max: 1 })
      : { min: yMin, max: yMax };
    return padT + plotH - ((val - b.min) / (b.max - b.min)) * plotH;
  };

  if (!normalizePerChannel && yMin < 0 && yMax > 0) {
    const y0 = padT + plotH - ((0 - yMin) / (yMax - yMin)) * plotH;
    scopeCtx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    scopeCtx.setLineDash([4, 4]);
    scopeCtx.beginPath();
    scopeCtx.moveTo(padL, y0);
    scopeCtx.lineTo(padL + plotW, y0);
    scopeCtx.stroke();
    scopeCtx.setLineDash([]);
  }

  scopeCtx.fillStyle = '#94a3b8';
  scopeCtx.font = '10px "JetBrains Mono", monospace';
  for (let j = 0; j <= 4; j++) {
    const frac = j / 4;
    const py = padT + frac * plotH;
    if (normalizePerChannel) {
      scopeCtx.fillText(`${Math.round((1 - frac) * 100)}%`, 6, py + 3);
    } else {
      const val = yMax - frac * (yMax - yMin);
      scopeCtx.fillText(isAC ? `${val.toFixed(1)}` : formatSI(val, '', 2), 4, py + 3);
    }
  }
  for (let i = 0; i <= 5; i++) {
    const idx = Math.round(iStart + (i / 5) * (iEnd - iStart));
    const px = mapX(idx);
    scopeCtx.fillText(formatSI(xArr[idx], APP.simResult.xUnit, 1), px - 14, padT + plotH + 15);
  }

  scopeCtx.save();
  scopeCtx.beginPath();
  scopeCtx.rect(padL, padT, plotW, plotH);
  scopeCtx.clip();
  for (const pr of activeProbes) {
    const tKey = getTraceKey(pr);
    const arr = APP.simResult.traces[tKey];
    if (!arr || arr.length === 0) continue;
    scopeCtx.strokeStyle = pr.color;
    scopeCtx.lineWidth = 2;
    scopeCtx.beginPath();
    let started = false;
    for (let i = iStart; i <= iEnd && i < arr.length; i++) {
      const v = arr[i];
      if (!isFinite(v)) {
        started = false;
        continue;
      }
      const px = mapX(i);
      const py = mapYForProbe(v, pr);
      if (!started) {
        scopeCtx.moveTo(px, py);
        started = true;
      } else {
        scopeCtx.lineTo(px, py);
      }
    }
    scopeCtx.stroke();

    if (isAC && APP.simResult.phases?.[tKey]) {
      const phArr = APP.simResult.phases[tKey];
      scopeCtx.strokeStyle = pr.color + '88';
      scopeCtx.setLineDash([3, 3]);
      scopeCtx.lineWidth = 1.3;
      scopeCtx.beginPath();
      for (let i = iStart; i <= iEnd && i < phArr.length; i++) {
        const ph = phArr[i];
        const px = mapX(i);
        const py = padT + plotH - ((ph + 180) / 360) * plotH;
        if (i === iStart || Math.abs(ph - phArr[i - 1]) > 180) scopeCtx.moveTo(px, py);
        else scopeCtx.lineTo(px, py);
      }
      scopeCtx.stroke();
      scopeCtx.setLineDash([]);
    }
  }
  scopeCtx.restore();

  if (isAC) {
    scopeCtx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    scopeCtx.font = '9px "JetBrains Mono", monospace';
    scopeCtx.fillText('+180°', padL + plotW - 30, padT + 10);
    scopeCtx.fillText('-180°', padL + plotW - 30, padT + plotH - 4);
  }

  const showCursors = document.getElementById('chkCursors').checked;
  const idx1 = Math.max(0, Math.min(xArr.length - 1, Math.round(iStart + APP.scope.cursor1 * (iEnd - iStart))));
  const idx2 = Math.max(0, Math.min(xArr.length - 1, Math.round(iStart + APP.scope.cursor2 * (iEnd - iStart))));

  if (showCursors && xArr.length > 1) {
    const cx1 = padL + APP.scope.cursor1 * plotW;
    const cx2 = padL + APP.scope.cursor2 * plotW;

    [
      { x: cx1, label: 'C1', color: '#f59e0b' },
      { x: cx2, label: 'C2', color: '#38bdf8' }
    ].forEach(c => {
      scopeCtx.strokeStyle = c.color;
      scopeCtx.lineWidth = 1.4;
      scopeCtx.setLineDash([4, 3]);
      scopeCtx.beginPath();
      scopeCtx.moveTo(c.x, padT);
      scopeCtx.lineTo(c.x, padT + plotH);
      scopeCtx.stroke();
      scopeCtx.setLineDash([]);

      scopeCtx.fillStyle = c.color;
      scopeCtx.fillRect(c.x - 10, padT, 20, 13);
      scopeCtx.fillStyle = '#06090f';
      scopeCtx.font = 'bold 9px "JetBrains Mono", monospace';
      scopeCtx.fillText(c.label, c.x - 6, padT + 10);
    });
  }

  // Notas ancladas a trazas del osciloscopio
  if (APP.showScopeNotes !== false && Array.isArray(APP.scopeNotes) && APP.scopeNotes.length > 0 && xArr.length > 0) {
    const mapXVal = xv => {
      if (xArr.length <= 1) return padL;
      if (isLogX) {
        const lMin = Math.log10(Math.max(1e-12, xArr[iStart]));
        const lMax = Math.log10(Math.max(1e-12, xArr[iEnd]));
        const frac = (Math.log10(Math.max(1e-12, xv)) - lMin) / (lMax - lMin || 1);
        return padL + frac * plotW;
      }
      const xMinV = xArr[iStart];
      const xMaxV = xArr[iEnd];
      return padL + ((xv - xMinV) / ((xMaxV - xMinV) || 1)) * plotW;
    };

    for (const sNote of APP.scopeNotes) {
      if (sNote.visible === false) continue;
      const pr = activeProbes.find(p => p.id === sNote.probeId) ||
        activeProbes.find(p => getTraceKey(p) === sNote.traceKey);
      if (!pr) continue;
      const tKey = getTraceKey(pr);
      const arr = APP.simResult.traces[tKey];
      if (!arr || arr.length === 0) continue;
      const sample = sampleTraceAtX(xArr, arr, Number(sNote.xVal), isLogX);
      if (!sample || !Number.isFinite(sample.y)) continue;
      if (sample.x < xArr[iStart] || sample.x > xArr[iEnd]) continue;

      const px = mapXVal(sample.x);
      const py = mapYForProbe(sample.y, pr);
      const col = sNote.color || pr.color || '#fde047';
      const isSel = APP.selectedType === 'scopeNote' && APP.selectedId === sNote.id;

      const lines = String(sNote.text || 'Nota').split(/\r?\n/);
      scopeCtx.save();
      scopeCtx.font = '500 10.5px "Inter", system-ui, sans-serif';
      let maxW = 54;
      for (const ln of lines) {
        const lw = scopeCtx.measureText(ln || ' ').width;
        if (lw > maxW) maxW = lw;
      }
      const boxW = Math.min(220, maxW + 16);
      const lineH = 13;
      const boxH = Math.max(22, lines.length * lineH + 10);

      let bx = px + 14;
      if (bx + boxW > padL + plotW - 4) bx = px - boxW - 14;
      bx = Math.max(padL + 2, Math.min(padL + plotW - boxW - 2, bx));
      let by = py - boxH - 12;
      if (by < padT + 2) by = py + 14;
      by = Math.max(padT + 2, Math.min(padT + plotH - boxH - 2, by));

      scopeCtx.strokeStyle = col;
      scopeCtx.lineWidth = 1.2;
      scopeCtx.setLineDash([3, 2]);
      scopeCtx.beginPath();
      scopeCtx.moveTo(px, py);
      scopeCtx.lineTo(bx + (bx > px ? 4 : boxW - 4), by + (by < py ? boxH : 0));
      scopeCtx.stroke();
      scopeCtx.setLineDash([]);

      scopeCtx.fillStyle = col;
      scopeCtx.strokeStyle = isSel ? '#ffffff' : '#06090f';
      scopeCtx.lineWidth = isSel ? 2 : 1.5;
      scopeCtx.beginPath();
      scopeCtx.arc(px, py, isSel ? 5 : 4, 0, Math.PI * 2);
      scopeCtx.fill();
      scopeCtx.stroke();

      scopeCtx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      scopeCtx.strokeStyle = isSel ? '#ffffff' : col;
      scopeCtx.lineWidth = isSel ? 1.8 : 1.1;
      scopeCtx.beginPath();
      scopeCtx.roundRect(bx, by, boxW, boxH, 5);
      scopeCtx.fill();
      scopeCtx.stroke();

      scopeCtx.fillStyle = '#f8fafc';
      lines.forEach((ln, idx) => {
        scopeCtx.fillText(ln, bx + 8, by + 14 + idx * lineH, boxW - 14);
      });
      scopeCtx.restore();

      APP.scope._noteHitRects.push({
        id: sNote.id, x: bx, y: by, w: boxW, h: boxH, anchorX: px, anchorY: py
      });
    }
  }

  // Etiqueta flotante al pasar el cursor sobre una traza del osciloscopio
  if (APP.scope.hoverFrac !== null && APP.scope.hoverFrac !== undefined && xArr.length > 0) {
    const hIdx = resolveIndexAtFrac(xArr, iStart, iEnd, APP.scope.hoverFrac, isLogX);
    const hx = mapX(hIdx);
    const xValStr = formatSI(xArr[hIdx] ?? 0, APP.simResult.xUnit, 3);

    scopeCtx.save();
    scopeCtx.strokeStyle = 'rgba(226, 232, 240, 0.28)';
    scopeCtx.lineWidth = 1;
    scopeCtx.setLineDash([2, 2]);
    scopeCtx.beginPath();
    scopeCtx.moveTo(hx, padT);
    scopeCtx.lineTo(hx, padT + plotH);
    scopeCtx.stroke();
    scopeCtx.setLineDash([]);

    const rows = [];
    let closestIdx = -1;
    let closestDist = Infinity;
    activeProbes.forEach(pr => {
      const tKey = getTraceKey(pr);
      const arr = APP.simResult.traces[tKey];
      if (!arr || arr[hIdx] === undefined || !isFinite(arr[hIdx])) return;
      const val = arr[hIdx];
      const py = mapYForProbe(val, pr);
      const pUnit = getProbeUnit(pr);
      const valStr = isAC
        ? `${val.toFixed(2)} dB`
        : (pUnit === '°C' ? `${val.toFixed(2)} °C` : formatSI(val, pUnit, 3));
      const dist = APP.scope.hoverSy !== null ? Math.abs(py - APP.scope.hoverSy) : Infinity;
      if (dist < closestDist) {
        closestDist = dist;
        closestIdx = rows.length;
      }
      rows.push({ color: pr.color, text: `${pr.label || `V(${pr.nodeName})`}: ${valStr}`, py });

      scopeCtx.fillStyle = pr.color;
      scopeCtx.strokeStyle = '#06090f';
      scopeCtx.lineWidth = 1.5;
      scopeCtx.beginPath();
      scopeCtx.arc(hx, py, 4, 0, Math.PI * 2);
      scopeCtx.fill();
      scopeCtx.stroke();
    });

    if (rows.length > 0) {
      scopeCtx.font = '10px "JetBrains Mono", monospace';
      const header = `${isAC ? 'f' : (APP.simResult.type === 'DC' ? 'V' : 't')}: ${xValStr}`;
      let maxW = scopeCtx.measureText(header).width;
      rows.forEach(r => {
        const rw = scopeCtx.measureText(r.text).width + 10;
        if (rw > maxW) maxW = rw;
      });
      const boxW = maxW + 16;
      const boxH = 20 + rows.length * 14;
      let bx = hx + 12;
      if (bx + boxW > padL + plotW) bx = hx - boxW - 12;
      let by = (APP.scope.hoverSy ?? (padT + 20)) - boxH / 2;
      by = Math.max(padT + 2, Math.min(padT + plotH - boxH - 2, by));

      scopeCtx.fillStyle = 'rgba(11, 14, 20, 0.94)';
      scopeCtx.strokeStyle = 'rgba(100, 116, 139, 0.6)';
      scopeCtx.lineWidth = 1;
      scopeCtx.beginPath();
      scopeCtx.roundRect(bx, by, boxW, boxH, 6);
      scopeCtx.fill();
      scopeCtx.stroke();

      scopeCtx.fillStyle = '#94a3b8';
      scopeCtx.fillText(header, bx + 8, by + 13);

      rows.forEach((r, idx) => {
        const ry = by + 27 + idx * 14;
        scopeCtx.fillStyle = r.color;
        scopeCtx.font = idx === closestIdx ? 'bold 10px "JetBrains Mono", monospace' : '10px "JetBrains Mono", monospace';
        scopeCtx.beginPath();
        scopeCtx.arc(bx + 11, ry - 3, 2.8, 0, Math.PI * 2);
        scopeCtx.fill();
        scopeCtx.fillText(r.text, bx + 18, ry);
      });
    }
    scopeCtx.restore();
  }

  if (showCursors && xArr.length > 1) {
    const x1Val = xArr[idx1] ?? 0;
    const x2Val = xArr[idx2] ?? 0;
    const dx = x2Val - x1Val;
    document.getElementById('readC1').textContent = formatSI(x1Val, APP.simResult.xUnit, 3);
    document.getElementById('readC2').textContent = formatSI(x2Val, APP.simResult.xUnit, 3);
    document.getElementById('readDX').textContent = formatSI(dx, APP.simResult.xUnit, 3);
    document.getElementById('readFreq').textContent = (APP.simResult.type === 'TRAN' && Math.abs(dx) > 1e-12)
      ? formatSI(Math.abs(1 / dx), 'Hz', 2)
      : '—';
  } else {
    document.getElementById('readC1').textContent = '—';
    document.getElementById('readC2').textContent = '—';
    document.getElementById('readDX').textContent = '—';
    document.getElementById('readFreq').textContent = '—';
  }

  const statsBox = document.getElementById('channelStatsList');
  statsBox.innerHTML = '';
  for (const pr of activeProbes) {
    const tKey = getTraceKey(pr);
    const pUnit = getProbeUnit(pr);
    const arr = APP.simResult.traces[tKey] || [];
    if (arr.length === 0) {
      if (pr.kind === 'M' && pr._mathError) {
        const errCard = document.createElement('div');
        errCard.className = 'bg-red-950/30 border border-red-500/40 rounded-lg p-2 space-y-0.5';
        errCard.innerHTML = `
          <div class="font-bold text-[11px]" style="color:${pr.color}">${pr.label || 'Math'}</div>
          <div class="text-[10px] text-red-300">${pr._mathError}</div>
        `;
        statsBox.appendChild(errCard);
      }
      continue;
    }
    const isZoomedStats = !isOP && (iStart > 0 || iEnd < xArr.length - 1);
    const { min: minV, max: maxV, vpp, avg: vavg, rms: vrms } = isOP
      ? computeTraceStats(arr)
      : computeTraceStats(arr, iStart, iEnd);
    const dv = (arr[idx2] ?? 0) - (arr[idx1] ?? 0);
    const fmtVal = v => pUnit === '°C' ? `${v.toFixed(2)} °C` : formatSI(v, pUnit, 2);
    const showCursorWindow = showCursors && !isAC && !isOP && xArr.length > 1;
    const cSt = showCursorWindow ? computeTraceStats(arr, Math.min(idx1, idx2), Math.max(idx1, idx2)) : null;

    const card = document.createElement('div');
    card.className = 'bg-lab-surface/70 border border-lab-border rounded-lg p-2 space-y-0.5';
    card.innerHTML = `
      <div class="flex items-center justify-between font-bold" style="color:${pr.color}">
        <span class="truncate">${pr.label || `V(${pr.nodeName})`}${isZoomedStats ? ' <span class="text-[9px] text-cyan-300 font-normal">[Zoom]</span>' : ''}</span>
        <span class="shrink-0">ΔY: ${!showCursors ? '—' : (isAC ? dv.toFixed(2) + ' dB' : fmtVal(dv))}</span>
      </div>
      <div class="grid grid-cols-2 gap-x-2 text-[10px] text-slate-300">
        <span>Δpp: ${isAC ? vpp.toFixed(1) + 'dB' : fmtVal(vpp)}</span>
        <span>${isAC ? 'Min: ' + minV.toFixed(1) + 'dB' : 'RMS: ' + fmtVal(vrms)}</span>
        <span>Max: ${isAC ? maxV.toFixed(1) + 'dB' : fmtVal(maxV)}</span>
        <span>Avg: ${isAC ? vavg.toFixed(1) + 'dB' : fmtVal(vavg)}</span>
      </div>
      ${cSt ? `<div class="grid grid-cols-2 gap-x-2 text-[10px] text-cyan-300/95 border-t border-lab-border/50 pt-0.5 mt-0.5">
        <span title="Valor eficaz (RMS) entre cursores C1 y C2">C1–C2 RMS: ${fmtVal(cSt.rms)}</span>
        <span title="Valor medio (Avg) entre cursores C1 y C2">Avg: ${fmtVal(cSt.avg)}</span>
      </div>` : ''}
    `;
    statsBox.appendChild(card);
  }
  updateScopeTracesSummaryDom(showCursors);
}
