// ============================================================================
// MOTOR DE OPTIMIZACIÓN DE COMPONENTES (GOAL-SEEK + SERIES COMERCIALES E12/E24/E96)
// ============================================================================

export const E12_BASES = [
  1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2
];

export const E24_BASES = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1
];

export const E96_BASES = [
  1.00, 1.02, 1.05, 1.07, 1.10, 1.13, 1.15, 1.18, 1.21, 1.24, 1.27, 1.30,
  1.33, 1.37, 1.40, 1.43, 1.47, 1.50, 1.54, 1.58, 1.62, 1.65, 1.69, 1.74,
  1.78, 1.82, 1.87, 1.91, 1.96, 2.00, 2.05, 2.10, 2.15, 2.21, 2.26, 2.32,
  2.37, 2.43, 2.49, 2.55, 2.61, 2.67, 2.74, 2.80, 2.87, 2.94, 3.01, 3.09,
  3.16, 3.24, 3.32, 3.40, 3.48, 3.57, 3.65, 3.74, 3.83, 3.92, 4.02, 4.12,
  4.22, 4.32, 4.42, 4.53, 4.64, 4.75, 4.87, 4.99, 5.11, 5.23, 5.36, 5.49,
  5.62, 5.76, 5.90, 6.04, 6.19, 6.34, 6.49, 6.65, 6.81, 6.98, 7.15, 7.32,
  7.50, 7.68, 7.87, 8.06, 8.25, 8.45, 8.66, 8.87, 9.09, 9.31, 9.53, 9.76
];

const SERIES_MAP = {
  E12: E12_BASES,
  E24: E24_BASES,
  E96: E96_BASES
};

/**
 * Ajusta un valor positivo al valor comercial más cercano en escala logarítmica
 * dentro de la serie normalizada E12, E24 o E96.
 */
export function snapToCommercialSeries(val, series = 'E24', minVal = -Infinity, maxVal = Infinity) {
  if (!Number.isFinite(val) || val <= 0) return null;
  const bases = SERIES_MAP[series] || E24_BASES;
  const exp = Math.floor(Math.log10(val));
  const targetLog = Math.log10(val);

  let bestInRange = null;
  let bestInRangeDist = Infinity;
  let bestUnconstrained = null;
  let bestUnconstrainedDist = Infinity;

  for (let d = exp - 1; d <= exp + 1; d++) {
    const scale = Math.pow(10, d);
    for (const b of bases) {
      const cand = Number((b * scale).toPrecision(4));
      if (!Number.isFinite(cand) || cand <= 0) continue;
      const dist = Math.abs(Math.log10(cand) - targetLog);
      if (dist < bestUnconstrainedDist) {
        bestUnconstrainedDist = dist;
        bestUnconstrained = cand;
      }
      if (cand >= minVal * (1 - 1e-12) && cand <= maxVal * (1 + 1e-12)) {
        if (dist < bestInRangeDist) {
          bestInRangeDist = dist;
          bestInRange = cand;
        }
      }
    }
  }
  return bestInRange !== null ? bestInRange : bestUnconstrained;
}

/**
 * Extrae una métrica escalar desde simResult para una sonda / traza concreta.
 * Métricas soportadas: 'op', 'final', 'max', 'min', 'vpp', 'avg', 'rms', 'ac_db', 'ac_phase'.
 */
export function extractProbeMetric(simResult, traceKey, metric = 'final', acFreqHz = 1000) {
  if (!simResult || !simResult.traces) {
    throw new Error('Resultado de simulación inválido o vacío.');
  }

  let arr = simResult.traces[traceKey];
  if (!arr) {
    const altKey = Object.keys(simResult.traces).find(
      k => k.toLowerCase() === String(traceKey).toLowerCase()
    );
    if (altKey) arr = simResult.traces[altKey];
  }

  if (!arr || arr.length === 0) {
    throw new Error(
      `La traza "${traceKey}" no está disponible en el análisis .${simResult.type || '?'}.`
    );
  }

  if (metric === 'ac_db' || metric === 'ac_phase' || simResult.type === 'AC') {
    const freqs = simResult.xAxis || [];
    if (freqs.length === 0) {
      throw new Error('Eje de frecuencias .AC vacío.');
    }
    let sourceArr = arr;
    if (metric === 'ac_phase') {
      const phaseMap = simResult.phases || {};
      sourceArr = phaseMap[traceKey] ||
        phaseMap[Object.keys(phaseMap).find(k => k.toLowerCase() === String(traceKey).toLowerCase())];
      if (!sourceArr || sourceArr.length === 0) {
        throw new Error(`Fase no disponible para "${traceKey}".`);
      }
    }
    const fTarget = Number(acFreqHz);
    if (!Number.isFinite(fTarget) || fTarget <= 0) {
      throw new Error('La frecuencia objetivo para .AC debe ser mayor que 0 Hz.');
    }
    if (fTarget <= freqs[0]) return sourceArr[0];
    if (fTarget >= freqs[freqs.length - 1]) return sourceArr[sourceArr.length - 1];
    const logTarget = Math.log10(fTarget);
    for (let i = 0; i < freqs.length - 1; i++) {
      const f0 = freqs[i];
      const f1 = freqs[i + 1];
      if (fTarget >= f0 && fTarget <= f1) {
        const l0 = Math.log10(Math.max(1e-12, f0));
        const l1 = Math.log10(Math.max(1e-12, f1));
        const frac = l1 > l0 ? (logTarget - l0) / (l1 - l0) : 0;
        return sourceArr[i] + frac * (sourceArr[i + 1] - sourceArr[i]);
      }
    }
    return sourceArr[sourceArr.length - 1];
  }

  if (metric === 'op' || metric === 'final') {
    return arr[arr.length - 1];
  }

  let minV = Infinity;
  let maxV = -Infinity;
  let count = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) continue;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    count++;
  }
  if (count === 0) {
    throw new Error(`La traza "${traceKey}" no contiene valores finitos.`);
  }

  if (metric === 'max') return maxV;
  if (metric === 'min') return minV;
  if (metric === 'vpp') return maxV - minV;

  const xAxis = simResult.xAxis || [];
  const hasTimeAxis = xAxis.length === arr.length && xAxis.length > 1 && xAxis[xAxis.length - 1] > xAxis[0];

  if (metric === 'avg') {
    if (hasTimeAxis) {
      let area = 0;
      let totalT = 0;
      for (let i = 1; i < arr.length; i++) {
        const dt = xAxis[i] - xAxis[i - 1];
        if (dt > 0 && Number.isFinite(arr[i]) && Number.isFinite(arr[i - 1])) {
          area += 0.5 * (arr[i - 1] + arr[i]) * dt;
          totalT += dt;
        }
      }
      if (totalT > 0) return area / totalT;
    }
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      if (Number.isFinite(arr[i])) sum += arr[i];
    }
    return sum / count;
  }

  if (metric === 'rms') {
    if (hasTimeAxis) {
      let areaSq = 0;
      let totalT = 0;
      for (let i = 1; i < arr.length; i++) {
        const dt = xAxis[i] - xAxis[i - 1];
        if (dt > 0 && Number.isFinite(arr[i]) && Number.isFinite(arr[i - 1])) {
          areaSq += 0.5 * (arr[i - 1] * arr[i - 1] + arr[i] * arr[i]) * dt;
          totalT += dt;
        }
      }
      if (totalT > 0) return Math.sqrt(Math.max(0, areaSq / totalT));
    }
    let sumSq = 0;
    for (let i = 0; i < arr.length; i++) {
      if (Number.isFinite(arr[i])) sumSq += arr[i] * arr[i];
    }
    return Math.sqrt(sumSq / count);
  }

  return arr[arr.length - 1];
}

/**
 * Optimiza el valor numérico de un componente para acercar una sonda a targetValue.
 * Combina barrido logarítmico grueso + secante/bisección salvaguardada (o búsqueda áurea
 * si no hay cambio de signo) y evalúa los equivalentes comerciales E12, E24 y E96.
 */
export function optimizeComponentValue({
  evaluateVal,
  targetValue,
  minVal,
  maxVal,
  maxEvals = 42,
  relTol = 1e-4,
  absTol = 1e-5,
  useCommercialSeries = true
}) {
  if (typeof evaluateVal !== 'function') {
    throw new Error('Se requiere una función evaluateVal(val).');
  }
  if (!Number.isFinite(targetValue)) {
    throw new Error('El valor objetivo debe ser un número finito.');
  }
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || minVal >= maxVal) {
    throw new Error('El rango de búsqueda [min, max] es inválido.');
  }

  const useLog = minVal > 0 && maxVal / minVal >= 1.5;
  const uMin = useLog ? Math.log10(minVal) : minVal;
  const uMax = useLog ? Math.log10(maxVal) : maxVal;
  const toVal = u => {
    const raw = useLog ? Math.pow(10, u) : u;
    return Math.min(maxVal, Math.max(minVal, raw));
  };

  const cache = new Map();
  let evalCount = 0;
  let lastError = null;

  const evalSafe = val => {
    const key = Number(val.toPrecision(10));
    if (cache.has(key)) return cache.get(key);
    evalCount++;
    try {
      const y = evaluateVal(val);
      if (!Number.isFinite(y)) {
        const res = { ok: false, val, y: NaN, err: Infinity, absErr: Infinity };
        cache.set(key, res);
        return res;
      }
      const err = y - targetValue;
      const res = { ok: true, val, y, err, absErr: Math.abs(err) };
      cache.set(key, res);
      return res;
    } catch (e) {
      lastError = e;
      const res = { ok: false, val, y: NaN, err: Infinity, absErr: Infinity };
      cache.set(key, res);
      return res;
    }
  };

  const evalAtU = u => ({ u, ...evalSafe(toVal(u)) });

  const convTol = Math.max(absTol, relTol * Math.max(1e-3, Math.abs(targetValue)));
  const reachTol = targetValue === 0
    ? 1e-4
    : Math.max(1e-6, 0.01 * Math.abs(targetValue));

  // 1. Barrido inicial de 13 puntos en coordenada u
  const nCoarse = Math.min(13, Math.max(5, Math.floor(maxEvals / 3)));
  const coarse = [];
  for (let i = 0; i < nCoarse; i++) {
    const frac = i / (nCoarse - 1);
    const u = uMin + frac * (uMax - uMin);
    coarse.push(evalAtU(u));
  }

  const validCoarse = coarse.filter(pt => pt.ok);
  if (validCoarse.length === 0) {
    throw new Error(lastError?.message || 'Todas las evaluaciones de simulación fallaron en el rango.');
  }

  let bestPt = validCoarse[0];
  for (const pt of validCoarse) {
    if (pt.absErr < bestPt.absErr) bestPt = pt;
  }

  // Buscar todos los intervalos con cambio de signo en la malla gruesa
  const brackets = [];
  for (let i = 0; i < coarse.length - 1; i++) {
    const a = coarse[i];
    const b = coarse[i + 1];
    if (!a.ok || !b.ok) continue;
    if (a.err === 0 || b.err === 0 || (a.err < 0 && b.err > 0) || (a.err > 0 && b.err < 0)) {
      const score = Math.min(a.absErr, b.absErr);
      brackets.push({ a, b, score });
    }
  }

  let bracketed = brackets.length > 0;

  if (bestPt.absErr > convTol && evalCount < maxEvals) {
    if (bracketed) {
      // Elegir el bracket más prometedor
      brackets.sort((p, q) => p.score - q.score);
      let lo = brackets[0].a;
      let hi = brackets[0].b;

      let stepIdx = 0;
      while (evalCount < maxEvals && bestPt.absErr > convTol) {
        const span = Math.abs(hi.u - lo.u);
        if (span <= 1e-6 * (1 + Math.abs(lo.u))) break;

        let uNext = 0.5 * (lo.u + hi.u);
        // Usar interpolación secante salvaguardada en iteraciones pares cuando sea seguro
        const denom = hi.err - lo.err;
        if (stepIdx % 2 === 1 && Math.abs(denom) > 1e-14) {
          const uSec = lo.u - (lo.err * (hi.u - lo.u)) / denom;
          const margin = 0.1 * span;
          if (uSec > Math.min(lo.u, hi.u) + margin && uSec < Math.max(lo.u, hi.u) - margin) {
            uNext = uSec;
          }
        }

        const mid = evalAtU(uNext);
        stepIdx++;
        if (!mid.ok) {
          // Si falla el punto medio, caer a bisección pura o salir
          if (uNext !== 0.5 * (lo.u + hi.u) && evalCount < maxEvals) {
            const fallback = evalAtU(0.5 * (lo.u + hi.u));
            if (!fallback.ok) break;
            if (fallback.absErr < bestPt.absErr) bestPt = fallback;
            if ((lo.err <= 0 && fallback.err >= 0) || (lo.err >= 0 && fallback.err <= 0)) {
              hi = fallback;
            } else {
              lo = fallback;
            }
            continue;
          }
          break;
        }

        if (mid.absErr < bestPt.absErr) bestPt = mid;
        if (mid.err === 0) break;

        if ((lo.err <= 0 && mid.err >= 0) || (lo.err >= 0 && mid.err <= 0)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
    } else {
      // Sin cambio de signo: búsqueda áurea alrededor del mejor punto grueso
      const bestCoarseIdx = coarse.indexOf(bestPt);
      const idxLeft = Math.max(0, bestCoarseIdx - 1);
      const idxRight = Math.min(coarse.length - 1, bestCoarseIdx + 1);
      let uA = coarse[idxLeft].u;
      let uB = coarse[idxRight].u;
      if (uB > uA) {
        const invPhi = (Math.sqrt(5) - 1) / 2;
        let cU = uB - invPhi * (uB - uA);
        let dU = uA + invPhi * (uB - uA);
        let cPt = evalAtU(cU);
        let dPt = evalAtU(dU);
        if (cPt.ok && cPt.absErr < bestPt.absErr) bestPt = cPt;
        if (dPt.ok && dPt.absErr < bestPt.absErr) bestPt = dPt;

        while (evalCount < maxEvals && Math.abs(uB - uA) > 1e-5 * (1 + Math.abs(uA))) {
          if (!cPt.ok && !dPt.ok) break;
          const cScore = cPt.ok ? cPt.absErr : Infinity;
          const dScore = dPt.ok ? dPt.absErr : Infinity;
          if (cScore < dScore) {
            uB = dU;
            dU = cU;
            dPt = cPt;
            cU = uB - invPhi * (uB - uA);
            cPt = evalAtU(cU);
            if (cPt.ok && cPt.absErr < bestPt.absErr) bestPt = cPt;
          } else {
            uA = cU;
            cU = dU;
            cPt = dPt;
            dU = uA + invPhi * (uB - uA);
            dPt = evalAtU(dU);
            if (dPt.ok && dPt.absErr < bestPt.absErr) bestPt = dPt;
          }
        }
      }
    }
  }

  const reachable = bestPt.absErr <= reachTol;
  const denomTarget = Math.abs(targetValue) > 1e-12 ? Math.abs(targetValue) : 1;
  const relError = bestPt.absErr / denomTarget;

  let commercial = null;
  if (useCommercialSeries && bestPt.val > 0) {
    commercial = {};
    for (const series of ['E12', 'E24', 'E96']) {
      const snapped = snapToCommercialSeries(bestPt.val, series, minVal, maxVal);
      if (snapped !== null) {
        const ev = evalSafe(snapped);
        commercial[series] = {
          series,
          value: snapped,
          probeVal: ev.ok ? ev.y : NaN,
          absError: ev.ok ? ev.absErr : Infinity,
          relErrorPct: ev.ok ? (ev.absErr / denomTarget) * 100 : Infinity
        };
      } else {
        commercial[series] = null;
      }
    }
  }

  let statusMessage;
  if (reachable) {
    statusMessage = `Objetivo alcanzado en ${evalCount} simulaciones (error ${bestPt.absErr.toExponential(2)}).`;
  } else if (bracketed) {
    statusMessage = `Convergencia parcial en ${evalCount} simulaciones; mejor valor aproximado encontrado.`;
  } else {
    statusMessage = `Objetivo fuera de rango o saturado dentro de [${minVal}, ${maxVal}]. Se devuelve el valor más cercano alcanzable.`;
  }

  return {
    exactVal: bestPt.val,
    probeVal: bestPt.y,
    absError: bestPt.absErr,
    relError,
    relErrorPct: relError * 100,
    reachable,
    bracketed,
    evalCount,
    statusMessage,
    commercial
  };
}
