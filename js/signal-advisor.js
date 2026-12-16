// ============================================================================
// ASISTENTE DE ANÁLISIS DE SEÑAL, RUIDO/PICOS Y DISEÑO DE FILTROS (.TRAN)
// ============================================================================

import { formatSI } from './utils.js';

const E12_MANTISSAS = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];

/**
 * Redondea un valor positivo al valor comercial E12 más cercano en escala logarítmica.
 */
export function snapToE12(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const exp = Math.floor(Math.log10(value));
  const base = Math.pow(10, exp);
  let bestVal = value;
  let bestErr = Infinity;
  for (let dExp = -1; dExp <= 1; dExp++) {
    const scale = base * Math.pow(10, dExp);
    for (const m of E12_MANTISSAS) {
      const cand = m * scale;
      const err = Math.abs(Math.log10(cand / value));
      if (err < bestErr) {
        bestErr = err;
        bestVal = cand;
      }
    }
  }
  return bestVal;
}

function medianOfArray(arr) {
  const n = arr.length;
  if (n === 0) return 0;
  const sorted = Float64Array.from(arr).sort();
  const mid = n >> 1;
  return (n & 1) ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function percentileSorted(sorted, p) {
  const n = sorted.length;
  if (n === 0) return 0;
  const idx = Math.max(0, Math.min(n - 1, p * (n - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Filtro de mediana móvil de ventana impar pequeña (preserva flancos/rampas y elimina picos).
 */
function slidingMedian(values, win = 7) {
  const n = values.length;
  const half = Math.floor(win / 2);
  const out = new Float64Array(n);
  const buf = new Float64Array(win);
  for (let i = 0; i < n; i++) {
    let k = 0;
    const start = Math.max(0, i - half);
    const end = Math.min(n - 1, i + half);
    for (let j = start; j <= end; j++) {
      buf[k++] = values[j];
    }
    // Insertion sort sobre ventana diminuta (<= 9 elementos) -> muy rápido y sin GC
    for (let a = 1; a < k; a++) {
      const v = buf[a];
      let b = a - 1;
      while (b >= 0 && buf[b] > v) {
        buf[b + 1] = buf[b];
        b--;
      }
      buf[b + 1] = v;
    }
    const mid = k >> 1;
    out[i] = (k & 1) ? buf[mid] : 0.5 * (buf[mid - 1] + buf[mid]);
  }
  return out;
}

/**
 * Calcula estadísticas de ruido en índices de meseta, eliminando derivas lentas o pre-escalones DC
 * mediante una media móvil lenta (suma de prefijos O(N)) cuando el segmento es suficientemente largo.
 */
function statsForIndices(values, indices, detrend = false) {
  const count = indices.length;
  if (count === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let k = 0; k < count; k++) {
    const v = values[indices[k]];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const avg = sum / count;

  if (!detrend || count < 40) {
    let sumSq = 0;
    for (let k = 0; k < count; k++) {
      const d = values[indices[k]] - avg;
      sumSq += d * d;
    }
    return {
      count,
      min,
      max,
      vpp: max - min,
      avg,
      rmsNoise: Math.sqrt(sumSq / count)
    };
  }

  // Detrend por segmentos contiguos usando ventana lenta (~8% del segmento, acotada)
  let dMin = Infinity;
  let dMax = -Infinity;
  let dSumSq = 0;
  let dCount = 0;
  let segStart = 0;

  for (let k = 0; k < count; k++) {
    const isEnd = k === count - 1 || indices[k + 1] !== indices[k] + 1;
    if (!isEnd) continue;
    const segLen = k - segStart + 1;
    if (segLen < 20) {
      let sAvg = 0;
      for (let m = segStart; m <= k; m++) sAvg += values[indices[m]];
      sAvg /= segLen;
      for (let m = segStart; m <= k; m++) {
        const d = values[indices[m]] - sAvg;
        if (d < dMin) dMin = d;
        if (d > dMax) dMax = d;
        dSumSq += d * d;
        dCount++;
      }
    } else {
      const halfWin = Math.max(8, Math.min(Math.floor(segLen * 0.04), 400));
      const pref = new Float64Array(segLen + 1);
      for (let m = 0; m < segLen; m++) {
        pref[m + 1] = pref[m] + values[indices[segStart + m]];
      }
      for (let m = 0; m < segLen; m++) {
        const lo = Math.max(0, m - halfWin);
        const hi = Math.min(segLen - 1, m + halfWin);
        const localMean = (pref[hi + 1] - pref[lo]) / (hi - lo + 1);
        const d = values[indices[segStart + m]] - localMean;
        if (d < dMin) dMin = d;
        if (d > dMax) dMax = d;
        dSumSq += d * d;
        dCount++;
      }
    }
    segStart = k + 1;
  }

  return {
    count,
    min,
    max,
    vpp: dCount > 0 ? (dMax - dMin) : (max - min),
    avg,
    rmsNoise: dCount > 0 ? Math.sqrt(dSumSq / dCount) : 0
  };
}

/**
 * Encuentra tiempos de subida (10% -> 90%) y bajada (90% -> 10%) usando interpolación lineal.
 */
function measureEdgeTimes(times, cleanValues, vLow, vHigh) {
  const n = times.length;
  const swing = vHigh - vLow;
  if (n < 5 || swing <= 1e-12) {
    return { riseTime: null, fallTime: null, riseCount: 0, fallCount: 0, period: null };
  }

  const y10 = vLow + 0.10 * swing;
  const y50 = vLow + 0.50 * swing;
  const y90 = vLow + 0.90 * swing;

  const rises = [];
  const falls = [];

  let tCross10 = null;
  let tCross90 = null;
  let stateRise = 0; // 0: esperando <= y10, 1: cruzado y10 hacia arriba
  let stateFall = 0; // 0: esperando >= y90, 1: cruzado y90 hacia abajo

  const interpT = (i, yTarget) => {
    const y0 = cleanValues[i - 1];
    const y1 = cleanValues[i];
    const dy = y1 - y0;
    const frac = Math.abs(dy) > 1e-18 ? Math.max(0, Math.min(1, (yTarget - y0) / dy)) : 0.5;
    return times[i - 1] + frac * (times[i] - times[i - 1]);
  };

  for (let i = 1; i < n; i++) {
    const yPrev = cleanValues[i - 1];
    const yCur = cleanValues[i];

    // Subida 10% -> 90%
    if (yCur <= y10) {
      stateRise = 0;
      tCross10 = null;
    } else if (yPrev <= y10 && yCur > y10) {
      stateRise = 1;
      tCross10 = interpT(i, y10);
    } else if (stateRise === 1 && yPrev < y90 && yCur >= y90) {
      const tEnd = interpT(i, y90);
      if (tCross10 !== null && tEnd > tCross10) {
        rises.push(tEnd - tCross10);
      }
      stateRise = 0;
      tCross10 = null;
    }

    // Bajada 90% -> 10%
    if (yCur >= y90) {
      stateFall = 0;
      tCross90 = null;
    } else if (yPrev >= y90 && yCur < y90) {
      stateFall = 1;
      tCross90 = interpT(i, y90);
    } else if (stateFall === 1 && yPrev > y10 && yCur <= y10) {
      const tEnd = interpT(i, y10);
      if (tCross90 !== null && tEnd > tCross90) {
        falls.push(tEnd - tCross90);
      }
      stateFall = 0;
      tCross90 = null;
    }
  }

  // Cruces por 50% con histéresis para estimar periodo en señales periódicas
  const hysLo = vLow + 0.35 * swing;
  const hysHi = vLow + 0.65 * swing;
  let armed = cleanValues[0] <= hysLo;
  const risingMidTimes = [];
  for (let i = 1; i < n; i++) {
    if (cleanValues[i] <= hysLo) {
      armed = true;
    } else if (armed && cleanValues[i - 1] < y50 && cleanValues[i] >= y50) {
      risingMidTimes.push(interpT(i, y50));
      if (cleanValues[i] >= hysHi) armed = false;
    } else if (cleanValues[i] >= hysHi) {
      armed = false;
    }
  }

  let period = null;
  if (risingMidTimes.length >= 2) {
    const diffs = [];
    for (let i = 1; i < risingMidTimes.length; i++) {
      const d = risingMidTimes[i] - risingMidTimes[i - 1];
      if (d > 0) diffs.push(d);
    }
    if (diffs.length >= 1) {
      period = medianOfArray(diffs);
    }
  }

  return {
    riseTime: rises.length > 0 ? medianOfArray(rises) : null,
    fallTime: falls.length > 0 ? medianOfArray(falls) : null,
    riseCount: rises.length,
    fallCount: falls.length,
    period
  };
}

/**
 * Simula un filtro pasa bajos RC de 1.º orden (R en serie, C a GND) sobre (times, values)
 * mediante integración trapezoidal (incondicionalmente estable y precisa).
 */
export function simulateFirstOrderRC(times, values, rOhm, cFarad) {
  const n = times.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const tau = rOhm * cFarad;
  out[0] = values[0];
  if (tau <= 0) {
    for (let i = 1; i < n; i++) out[i] = values[i];
    return out;
  }
  for (let i = 1; i < n; i++) {
    const dt = times[i] - times[i - 1];
    if (dt <= 0) {
      out[i] = out[i - 1];
      continue;
    }
    const alpha = dt / (2 * tau);
    out[i] = ((1 - alpha) * out[i - 1] + alpha * (values[i] + values[i - 1])) / (1 + alpha);
  }
  return out;
}

/**
 * Simula un filtro pasivo RC-RC de 2.º orden en cascada (R1-C1-R2-C2) con acoplamiento
 * exacto de carga entre etapas (Backward Euler / trapezoidal acoplado).
 */
export function simulateSecondOrderRCRC(times, values, rOhm, cFarad) {
  const n = times.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const tau = rOhm * cFarad;
  let v1 = values[0];
  let v2 = values[0];
  out[0] = v2;
  if (tau <= 0) {
    for (let i = 1; i < n; i++) out[i] = values[i];
    return out;
  }

  // Sistema lineal 2x2 acoplado por Backward Euler en cada paso:
  // (1 + 2*h) * v1_n - h * v2_n = v1_prev + h * vin_n
  // -h * v1_n + (1 + h) * v2_n  = v2_prev
  // donde h = dt / tau
  for (let i = 1; i < n; i++) {
    const dt = times[i] - times[i - 1];
    if (dt <= 0) {
      out[i] = v2;
      continue;
    }
    const h = dt / tau;
    const a11 = 1 + 2 * h;
    const a12 = -h;
    const a21 = -h;
    const a22 = 1 + h;
    const det = a11 * a22 - a12 * a21;
    const b1 = v1 + h * values[i];
    const b2 = v2;
    v1 = (a22 * b1 - a12 * b2) / det;
    v2 = (-a21 * b1 + a11 * b2) / det;
    out[i] = v2;
  }
  return out;
}

function trimIndicesForSettling(times, indices, settleLeft, settleRight = 0) {
  if (!indices.length || (settleLeft <= 0 && settleRight <= 0)) return indices;
  const nTotal = times.length;
  const out = [];
  let segStart = 0;
  for (let k = 0; k < indices.length; k++) {
    const isEnd = k === indices.length - 1 || indices[k + 1] !== indices[k] + 1;
    if (isEnd) {
      const tFirst = times[indices[segStart]];
      const tLast = times[indices[k]];
      const trimLeft = indices[segStart] > 0 ? settleLeft : 0;
      const trimRight = indices[k] < nTotal - 1 ? settleRight : 0;
      for (let m = segStart; m <= k; m++) {
        const tm = times[indices[m]];
        if (tm >= tFirst + trimLeft && tm <= tLast - trimRight) {
          out.push(indices[m]);
        }
      }
      segStart = k + 1;
    }
  }
  return out.length >= 5 ? out : indices;
}

function evaluateFilteredMetrics(times, filtered, lowIdx, highIdx, vLow, vHigh, origNoiseVpp, settleTime = 0) {
  const lowSettled = trimIndicesForSettling(times, lowIdx, settleTime, settleTime * 0.5);
  const highSettled = trimIndicesForSettling(times, highIdx, settleTime, settleTime * 0.5);
  const lowSt = statsForIndices(filtered, lowSettled, true);
  const highSt = statsForIndices(filtered, highSettled, true);
  let residualVpp = 0;
  if (lowSt && highSt) residualVpp = Math.max(lowSt.vpp, highSt.vpp);
  else if (lowSt) residualVpp = lowSt.vpp;
  else if (highSt) residualVpp = highSt.vpp;
  else {
    // Fallback para señales sin mesetas planas: residuo contra mediana móvil
    const med = slidingMedian(filtered, 7);
    let rMin = Infinity;
    let rMax = -Infinity;
    for (let i = 0; i < filtered.length; i++) {
      const r = filtered[i] - med[i];
      if (r < rMin) rMin = r;
      if (r > rMax) rMax = r;
    }
    residualVpp = Math.max(0, rMax - rMin);
  }

  const edges = measureEdgeTimes(times, filtered, vLow, vHigh);
  const reductionFactor = (residualVpp > 1e-12 && origNoiseVpp > 0)
    ? origNoiseVpp / residualVpp
    : (origNoiseVpp > 0 ? Infinity : 1);

  return {
    residualVpp,
    lowVpp: lowSt?.vpp ?? null,
    highVpp: highSt?.vpp ?? null,
    reductionFactor,
    riseTime: edges.riseTime,
    fallTime: edges.fallTime
  };
}

/**
 * Analiza una traza transitoria (.TRAN) para caracterizar la señal útil, cuantificar
 * ruido/picos y recomendar filtros pasa bajos RC (1.º y 2.º orden) con simulación predictiva.
 */
export function analyzeTransientSignal(times, values, options = {}) {
  const baseR = Math.max(1, Number(options.baseR) || 1000);
  const unit = options.unit !== undefined ? options.unit : 'V';
  const csvMinDt = Number.isFinite(options.csvMinDt) ? options.csvMinDt : null;

  const n = Math.min(times?.length || 0, values?.length || 0);
  if (n < 10) {
    return {
      ok: false,
      error: 'Se necesitan al menos 10 muestras en la traza .TRAN para analizar la señal.'
    };
  }

  const tArr = Float64Array.from(times.slice(0, n));
  const yArr = Float64Array.from(values.slice(0, n));

  const duration = Math.max(0, tArr[n - 1] - tArr[0]);
  if (duration <= 0) {
    return { ok: false, error: 'La ventana temporal tiene duración nula.' };
  }

  // Paso temporal medio y mínimo
  const dts = [];
  for (let i = 1; i < n; i++) {
    const d = tArr[i] - tArr[i - 1];
    if (d > 0) dts.push(d);
  }
  const dt = dts.length > 0 ? medianOfArray(dts) : duration / Math.max(1, n - 1);
  const fs = dt > 0 ? 1 / dt : 0;

  // Estadísticas globales
  let yMin = Infinity;
  let yMax = -Infinity;
  let ySum = 0;
  for (let i = 0; i < n; i++) {
    const v = yArr[i];
    if (v < yMin) yMin = v;
    if (v > yMax) yMax = v;
    ySum += v;
  }
  const yAvg = ySum / n;
  const totalVpp = yMax - yMin;

  // Separación señal limpia vs picos rápidos mediante mediana móvil
  const medWin = n >= 100 ? 9 : 5;
  const yClean = slidingMedian(yArr, medWin);

  let cMin = Infinity;
  let cMax = -Infinity;
  const residuals = new Float64Array(n);
  const absResiduals = new Float64Array(n);
  let maxStep = 0;
  for (let i = 0; i < n; i++) {
    const c = yClean[i];
    if (c < cMin) cMin = c;
    if (c > cMax) cMax = c;
    const r = yArr[i] - c;
    residuals[i] = r;
    absResiduals[i] = Math.abs(r);
    if (i > 0) {
      const step = Math.abs(yArr[i] - yArr[i - 1]);
      if (step > maxStep) maxStep = step;
    }
  }
  const cleanSorted = Float64Array.from(yClean).sort();
  const p05 = percentileSorted(cleanSorted, 0.05);
  const p95 = percentileSorted(cleanSorted, 0.95);
  const cleanRange = cMax - cMin;

  // Estimador robusto de ruido HF vía segunda diferencia
  const d2Abs = new Float64Array(Math.max(1, n - 2));
  for (let i = 1; i < n - 1; i++) {
    d2Abs[i - 1] = Math.abs(yArr[i + 1] - 2 * yArr[i] + yArr[i - 1]);
  }
  const sigmaHf = medianOfArray(d2Abs) / (0.6745 * Math.sqrt(6));

  // Identificación de mesetas baja y alta (excluyendo pies/rodillas de transición)
  const lowIdx = [];
  const highIdx = [];
  const lowCut = p05 + 0.04 * cleanRange;
  const highCut = p95 - 0.04 * cleanRange;
  const guard = Math.max(2, Math.floor(n * 0.015));

  if (cleanRange > Math.max(1e-9, sigmaHf * 4)) {
    for (let i = guard; i < n - guard; i++) {
      // Asegurar que la vecindad también está en la meseta (sin flanco cercano)
      if (yClean[i] <= lowCut && yClean[Math.max(0, i - guard)] <= lowCut && yClean[Math.min(n - 1, i + guard)] <= lowCut) {
        lowIdx.push(i);
      } else if (yClean[i] >= highCut && yClean[Math.max(0, i - guard)] >= highCut && yClean[Math.min(n - 1, i + guard)] >= highCut) {
        highIdx.push(i);
      }
    }
  } else {
    // Señal prácticamente DC: toda la traza es una única meseta
    for (let i = guard; i < n - guard; i++) lowIdx.push(i);
  }

  const lowStats = lowIdx.length >= Math.max(5, Math.floor(n * 0.03)) ? statsForIndices(yArr, lowIdx, true) : null;
  const highStats = highIdx.length >= Math.max(5, Math.floor(n * 0.03)) ? statsForIndices(yArr, highIdx, true) : null;

  const vLow = lowStats ? lowStats.avg : p05;
  const vHigh = highStats ? highStats.avg : p95;
  const swing = Math.max(0, vHigh - vLow);

  // Medición de tiempos de subida/bajada y periodicidad sobre señal libre de picos
  const edges = measureEdgeTimes(tArr, yClean, vLow, vHigh);

  // Ruido de pico a pico en mesetas y residuos de glitches
  let resMin = Infinity;
  let resMax = -Infinity;
  let resSq = 0;
  for (let i = 0; i < n; i++) {
    const r = residuals[i];
    if (r < resMin) resMin = r;
    if (r > resMax) resMax = r;
    resSq += r * r;
  }
  const residualVpp = resMax - resMin;
  const residualRms = Math.sqrt(resSq / n);

  const noiseVppLow = lowStats ? lowStats.vpp : null;
  const noiseVppHigh = highStats ? highStats.vpp : null;
  const noiseVppWorst = Math.max(
    noiseVppLow ?? 0,
    noiseVppHigh ?? 0,
    residualVpp
  );
  const noiseRms = Math.max(
    lowStats?.rmsNoise ?? 0,
    highStats?.rmsNoise ?? 0,
    residualRms,
    sigmaHf
  );

  // Conteo y duración típica de picos/glitches rápidos
  const madRes = medianOfArray(absResiduals);
  const spikeThreshold = Math.max(
    4 * (madRes / 0.6745),
    3 * sigmaHf,
    0.015 * Math.max(swing, totalVpp),
    1e-6
  );

  let spikeCount = 0;
  let inSpike = false;
  let spikeStart = 0;
  let maxSpikeAmp = 0;
  const spikeWidths = [];
  for (let i = 0; i < n; i++) {
    const a = absResiduals[i];
    if (a > maxSpikeAmp) maxSpikeAmp = a;
    if (a >= spikeThreshold) {
      if (!inSpike) {
        inSpike = true;
        spikeStart = i;
        spikeCount++;
      }
    } else if (inSpike) {
      inSpike = false;
      const wSec = Math.max(dt, tArr[i] - tArr[spikeStart]);
      spikeWidths.push(wSec);
    }
  }
  if (inSpike) {
    spikeWidths.push(Math.max(dt, tArr[n - 1] - tArr[spikeStart]));
  }
  const typicalSpikeWidth = spikeWidths.length > 0 ? medianOfArray(spikeWidths) : dt;
  const spikeFreqEst = typicalSpikeWidth > 0 ? 0.5 / typicalSpikeWidth : 0;

  // Clasificación de la señal y ancho de banda útil f_sig
  let signalKind = 'dc';
  let dominantEdge = null;
  let fSig = 0;
  let fFundamental = edges.period && edges.period > 0 ? 1 / edges.period : null;

  const hasClearSwing = swing > Math.max(noiseVppWorst * 1.5, 1e-6);
  if (hasClearSwing && (edges.riseTime || edges.fallTime)) {
    const candidates = [edges.riseTime, edges.fallTime].filter(v => v !== null && v > 0);
    dominantEdge = Math.min(...candidates);
    const fFromEdge = 0.35 / dominantEdge;
    if (fFundamental && (edges.riseCount >= 2 || edges.fallCount >= 2)) {
      signalKind = 'periodic';
      fSig = Math.max(fFromEdge, fFundamental);
    } else {
      signalKind = 'transition';
      fSig = fFromEdge;
    }
  } else if (hasClearSwing && fFundamental) {
    signalKind = 'periodic';
    fSig = fFundamental;
  } else {
    signalKind = 'dc';
    fSig = 0;
  }

  const snrDb = (swing > 0 && noiseRms > 1e-12) ? 20 * Math.log10(swing / noiseRms) : null;
  const noiseRatioPct = swing > 1e-12 ? (noiseVppWorst / swing) * 100 : (totalVpp > 0 ? 100 : 0);
  const isAlreadyClean = noiseRatioPct < 1.0 && spikeCount === 0;

  // Recomendación de 3 filtros con condensadores comerciales E12
  const maxUsefulFc = fs > 0 ? fs * 0.25 : 1e6;
  const minUsefulFc = duration > 0 ? 0.5 / duration : 1;

  let targetSoftFc;
  let targetRecFc;
  let target2ndFc;

  if (signalKind === 'dc') {
    const refNoiseF = spikeFreqEst > 0 ? spikeFreqEst : Math.max(100, fs * 0.05);
    targetSoftFc = Math.max(minUsefulFc, Math.min(maxUsefulFc, refNoiseF / 10));
    targetRecFc = Math.max(minUsefulFc, Math.min(maxUsefulFc, refNoiseF / 30));
    target2ndFc = Math.max(minUsefulFc, Math.min(maxUsefulFc, refNoiseF / 15));
  } else {
    targetSoftFc = Math.max(fSig * 2, Math.min(maxUsefulFc, fSig * 15));
    targetRecFc = Math.max(fSig * 1.5, Math.min(maxUsefulFc, fSig * 5.5));
    target2ndFc = Math.max(fSig * 3, Math.min(maxUsefulFc, fSig * 12));
  }

  const buildFilterOption = (id, label, order, targetFc) => {
    const cExact = 1 / (2 * Math.PI * baseR * targetFc);
    const cComm = snapToE12(cExact);
    const fcStage = 1 / (2 * Math.PI * baseR * cComm);
    // Para 2 etapas RC idénticas acopladas pasivas, el polo -3dB efectivo es ~0.374 * fcStage
    const fcEffective = order === 2 ? fcStage * 0.374 : fcStage;
    const filtered = order === 2
      ? simulateSecondOrderRCRC(tArr, yArr, baseR, cComm)
      : simulateFirstOrderRC(tArr, yArr, baseR, cComm);
    const tauEff = 1 / (2 * Math.PI * fcEffective);
    const settleTime = (order === 2 ? 6 : 5) * tauEff;
    const simMetrics = evaluateFilteredMetrics(tArr, filtered, lowIdx, highIdx, vLow, vHigh, noiseVppWorst, settleTime);

    return {
      id,
      label,
      order,
      rOhm: baseR,
      cFarad: cComm,
      fcStage,
      fcHz: fcEffective,
      topology: order === 2
        ? `2× (${formatSI(baseR, 'Ω', 2)} + ${formatSI(cComm, 'F', 2)}) en cascada`
        : `${formatSI(baseR, 'Ω', 2)} en serie + ${formatSI(cComm, 'F', 2)} a GND`,
      ...simMetrics
    };
  };

  const recommendations = [
    buildFilterOption('soft', 'Suave (mínima distorsión)', 1, targetSoftFc),
    buildFilterOption('recommended', 'Recomendado (RC equilibrado)', 1, targetRecFc),
    buildFilterOption('order2', '2.º Orden (RC-RC, -40 dB/déc)', 2, target2ndFc)
  ];

  // Resumen diagnóstico claro en español
  let summary = '';
  if (isAlreadyClean) {
    summary = `La señal analizada ya presenta un ruido muy bajo (${formatSI(noiseVppWorst, unit, 2)}pp, ${noiseRatioPct.toFixed(2)}% del rango). Un filtro adicional es opcional.`;
  } else if (signalKind === 'dc') {
    summary = `Señal predominantemente continua (${formatSI(yAvg, unit, 3)}) con ruido/rizado de ${formatSI(noiseVppWorst, unit, 2)}pp. Un filtro pasa bajos RC reduce drásticamente el rizado sin afectar el nivel DC.`;
  } else if (spikeFreqEst > fSig * 5) {
    summary = `La señal útil es relativamente lenta (f_sig ≈ ${formatSI(fSig, 'Hz', 2)}) frente a picos/ruido rápidos (ancho típico ~${formatSI(typicalSpikeWidth, 's', 2)}). Un filtro pasa bajos RC elimina los picos sin deformar la rampa.`;
  } else {
    summary = `Señal con ancho de banda útil f_sig ≈ ${formatSI(fSig, 'Hz', 2)} y ruido de ${formatSI(noiseVppWorst, unit, 2)}pp. Elige la opción que mejor equilibre atenuación de ruido y preservación del flanco (o usa un filtro de 2.º orden).`;
  }

  // Aviso si Tstep de simulación es mucho más grueso que el muestreo nativo de una fuente CSV
  let stepHint = null;
  if (csvMinDt && dt > csvMinDt * 5) {
    const suggestedStep = snapToE12(Math.max(csvMinDt * 4, duration / 4000));
    stepHint = `Tu fuente CSV está muestreada a ${formatSI(csvMinDt, 's', 2)}, mientras la simulación actual usa Δt ≈ ${formatSI(dt, 's', 2)}. Si quieres ver también los picos más estrechos del CSV, prueba bajar Tstep a ~${formatSI(suggestedStep, 's', 2)}.`;
  }

  return {
    ok: true,
    unit,
    sampleCount: n,
    duration,
    dt,
    fs,
    signalKind,
    isAlreadyClean,
    levels: {
      min: yMin,
      max: yMax,
      avg: yAvg,
      totalVpp,
      vLow,
      vHigh,
      swing
    },
    timing: {
      riseTime: edges.riseTime,
      fallTime: edges.fallTime,
      dominantEdge,
      riseCount: edges.riseCount,
      fallCount: edges.fallCount,
      period: edges.period,
      fFundamental,
      fSig
    },
    noise: {
      vppLow: noiseVppLow,
      vppHigh: noiseVppHigh,
      vppWorst: noiseVppWorst,
      rms: noiseRms,
      maxStep,
      spikeCount,
      maxSpikeAmp,
      typicalSpikeWidth,
      spikeFreqEst,
      noiseRatioPct,
      snrDb
    },
    baseR,
    recommendations,
    summary,
    stepHint
  };
}

/**
 * Formatea un informe textual legible para copiar al portapapeles o documentación.
 */
export function formatSignalAdvisorReport(probeLabel, analysis) {
  if (!analysis?.ok) return analysis?.error || 'Sin datos de análisis.';
  const u = analysis.unit;
  const lines = [
    `=== Análisis de Señal y Filtro: ${probeLabel} ===`,
    `Muestras: ${analysis.sampleCount} · Ventana: ${formatSI(analysis.duration, 's', 3)} · Δt ≈ ${formatSI(analysis.dt, 's', 2)}`
  ];

  if (analysis.timing.riseTime) {
    lines.push(`• Subida (10%→90%): tr = ${formatSI(analysis.timing.riseTime, 's', 3)}`);
  }
  if (analysis.timing.fallTime) {
    lines.push(`• Bajada (90%→10%): tf = ${formatSI(analysis.timing.fallTime, 's', 3)}`);
  }
  if (analysis.timing.fSig > 0) {
    lines.push(`• Ancho de banda útil estimado: f_sig ≈ ${formatSI(analysis.timing.fSig, 'Hz', 2)}`);
  }

  const noiseParts = [];
  if (analysis.noise.vppLow !== null) noiseParts.push(`zona baja (${formatSI(analysis.levels.vLow, u, 2)}): ${formatSI(analysis.noise.vppLow, u, 2)}pp`);
  if (analysis.noise.vppHigh !== null) noiseParts.push(`zona alta (${formatSI(analysis.levels.vHigh, u, 2)}): ${formatSI(analysis.noise.vppHigh, u, 2)}pp`);
  lines.push(`• Ruido / picos: ${noiseParts.length ? noiseParts.join(' · ') : `${formatSI(analysis.noise.vppWorst, u, 2)}pp`} (${analysis.noise.spikeCount} picos, ancho típico ~${formatSI(analysis.noise.typicalSpikeWidth, 's', 2)})`);
  lines.push(`• Diagnóstico: ${analysis.summary}`);
  lines.push('');
  lines.push(`Filtros sugeridos (R base = ${formatSI(analysis.baseR, 'Ω', 2)}):`);
  for (const r of analysis.recommendations) {
    const trTxt = r.riseTime ? ` · tr → ${formatSI(r.riseTime, 's', 3)}` : '';
    const redTxt = Number.isFinite(r.reductionFactor) ? ` (${r.reductionFactor.toFixed(1)}× menos)` : '';
    lines.push(`  - ${r.label}: ${r.topology} | fc = ${formatSI(r.fcHz, 'Hz', 2)} | ruido → ${formatSI(r.residualVpp, u, 2)}pp${redTxt}${trTxt}`);
  }
  if (analysis.stepHint) {
    lines.push('');
    lines.push(`Nota Tstep: ${analysis.stepHint}`);
  }
  return lines.join('\n');
}
