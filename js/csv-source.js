// ============================================================================
// PARSER Y TRANSFORMACIÓN DE SEÑALES CSV DE OSCILOSCOPIO (VCSV / ICSV)
// ============================================================================

import { parseSpiceValue } from './utils.js';

const PARSE_CACHE_MAX = 16;
const parseCache = new Map();

const TIME_UNIT_MAP = {
  ns: { mult: 1e-9, unit: 'ns' },
  us: { mult: 1e-6, unit: 'µs' },
  'µs': { mult: 1e-6, unit: 'µs' },
  'μs': { mult: 1e-6, unit: 'µs' },
  ms: { mult: 1e-3, unit: 'ms' },
  s: { mult: 1, unit: 's' },
  sec: { mult: 1, unit: 's' }
};

const VALUE_UNIT_MAP = {
  kv: { mult: 1e3, unit: 'kV', quantity: 'V' },
  mv: { mult: 1e-3, unit: 'mV', quantity: 'V' },
  uv: { mult: 1e-6, unit: 'µV', quantity: 'V' },
  'µv': { mult: 1e-6, unit: 'µV', quantity: 'V' },
  'μv': { mult: 1e-6, unit: 'µV', quantity: 'V' },
  nv: { mult: 1e-9, unit: 'nV', quantity: 'V' },
  v: { mult: 1, unit: 'V', quantity: 'V' },
  volt: { mult: 1, unit: 'V', quantity: 'V' },
  volts: { mult: 1, unit: 'V', quantity: 'V' },
  ka: { mult: 1e3, unit: 'kA', quantity: 'A' },
  ma: { mult: 1e-3, unit: 'mA', quantity: 'A' },
  ua: { mult: 1e-6, unit: 'µA', quantity: 'A' },
  'µa': { mult: 1e-6, unit: 'µA', quantity: 'A' },
  'μa': { mult: 1e-6, unit: 'µA', quantity: 'A' },
  na: { mult: 1e-9, unit: 'nA', quantity: 'A' },
  a: { mult: 1, unit: 'A', quantity: 'A' },
  amp: { mult: 1, unit: 'A', quantity: 'A' },
  amps: { mult: 1, unit: 'A', quantity: 'A' },
  kw: { mult: 1e3, unit: 'kW', quantity: 'W' },
  w: { mult: 1, unit: 'W', quantity: 'W' },
  watt: { mult: 1, unit: 'W', quantity: 'W' },
  watts: { mult: 1, unit: 'W', quantity: 'W' },
  mw: { mult: 1e-3, unit: 'mW', quantity: 'W' },
  uw: { mult: 1e-6, unit: 'µW', quantity: 'W' },
  'µw': { mult: 1e-6, unit: 'µW', quantity: 'W' },
  'μw': { mult: 1e-6, unit: 'µW', quantity: 'W' },
  mohm: { mult: 1e-3, unit: 'mΩ', quantity: 'Ω' },
  'mω': { mult: 1e-3, unit: 'mΩ', quantity: 'Ω' },
  ohm: { mult: 1, unit: 'Ω', quantity: 'Ω' },
  ohms: { mult: 1, unit: 'Ω', quantity: 'Ω' },
  'ω': { mult: 1, unit: 'Ω', quantity: 'Ω' },
  kohm: { mult: 1e3, unit: 'kΩ', quantity: 'Ω' },
  'kω': { mult: 1e3, unit: 'kΩ', quantity: 'Ω' },
  megohm: { mult: 1e6, unit: 'MΩ', quantity: 'Ω' }
};

/**
 * Detecta la unidad y el multiplicador SI en una cabecera de columna CSV.
 * Soporta formatos como "in s", "Time (ms)", "t [us]", "CH1 in V", "I_load (mA)", etc.
 */
export function detectHeaderUnit(headerText, kind = 'value') {
  const raw = String(headerText || '').trim();
  if (!raw) {
    return kind === 'time'
      ? { mult: 1, unit: 's', detected: false }
      : { mult: 1, unit: '', quantity: null, detected: false };
  }

  if (kind === 'time') {
    const patterns = [
      /\bin\s+(ns|us|µs|μs|ms|sec|s)\b/i,
      /[\(\[]\s*(ns|us|µs|μs|ms|sec|s)\s*[\)\]]/i,
      /(?:^|[\s_,/:-])(ns|us|µs|μs|ms|sec|s)\s*$/i
    ];
    for (const rx of patterns) {
      const m = raw.match(rx);
      if (m) {
        const key = m[1].toLowerCase();
        if (TIME_UNIT_MAP[key]) return { ...TIME_UNIT_MAP[key], detected: true };
      }
    }
    return { mult: 1, unit: 's', detected: false };
  }

  const patterns = [
    /\bin\s+(kV|mV|uV|µV|μV|nV|volts?|V|kA|mA|uA|µA|μA|nA|amps?|A|kW|mW|uW|µW|μW|watts?|W|MOhm|MegOhm|kOhm|mOhm|ohms?|MΩ|kΩ|mΩ|Ω)\b/i,
    /[\(\[]\s*(kV|mV|uV|µV|μV|nV|volts?|V|kA|mA|uA|µA|μA|nA|amps?|A|kW|mW|uW|µW|μW|watts?|W|MOhm|MegOhm|kOhm|mOhm|ohms?|MΩ|kΩ|mΩ|Ω)\s*[\)\]]/i,
    /(?:^|[\s_,/:-])(kV|mV|uV|µV|μV|nV|volts?|V|kA|mA|uA|µA|μA|nA|amps?|A|kW|mW|uW|µW|μW|watts?|W|MOhm|MegOhm|kOhm|mOhm|ohms?|MΩ|kΩ|mΩ|Ω)\s*$/i
  ];
  for (const rx of patterns) {
    const m = raw.match(rx);
    if (m) {
      const token = m[1];
      if (token === 'MV') return { mult: 1e6, unit: 'MV', quantity: 'V', detected: true };
      if (token === 'MA') return { mult: 1e6, unit: 'MA', quantity: 'A', detected: true };
      if (token === 'MW') return { mult: 1e6, unit: 'MW', quantity: 'W', detected: true };
      if (token === 'MΩ' || token === 'MOhm') return { mult: 1e6, unit: 'MΩ', quantity: 'Ω', detected: true };
      const key = token.toLowerCase();
      if (VALUE_UNIT_MAP[key]) return { ...VALUE_UNIT_MAP[key], detected: true };
    }
  }
  return { mult: 1, unit: '', quantity: null, detected: false };
}

function parseNumericToken(token, decimalComma = false) {
  let s = String(token || '').trim().replace(/^"(.*)"$/, '$1').trim();
  if (!s) return NaN;
  if (decimalComma && s.includes(',') && !s.includes('.')) {
    s = s.replace(',', '.');
  }
  const v = Number(s);
  return Number.isFinite(v) ? v : NaN;
}

function detectDelimiter(sampleLines) {
  const candidates = [',', ';', '\t'];
  let bestDelim = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    let numericRows = 0;
    let colSum = 0;
    const decComma = delim !== ',';
    for (const line of sampleLines) {
      const parts = line.split(delim);
      if (parts.length < 2) continue;
      const t = parseNumericToken(parts[0], decComma);
      const y = parseNumericToken(parts[1], decComma);
      if (Number.isFinite(t) && Number.isFinite(y)) {
        numericRows++;
        colSum += parts.length;
      }
    }
    const score = numericRows * 100 + colSum;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }
  return bestDelim;
}

function splitCsvRow(line, delim) {
  return line.split(delim).map(s => s.trim().replace(/^"(.*)"$/, '$1').trim());
}

/**
 * Parsea un CSV de osciloscopio en tablas tipadas Float64Array.
 * Cachea el resultado en memoria (LRU) para evitar re-parsear 60k+ filas en cada render.
 */
export function parseOscilloscopeCsv(csvText) {
  const raw = typeof csvText === 'string' ? csvText : '';
  if (!raw.trim()) {
    return {
      ok: false,
      error: 'Archivo CSV vacío',
      delimiter: ',',
      timeHeader: 't',
      timeUnit: 's',
      timeMult: 1,
      timeUnitDetected: false,
      rowCount: 0,
      times: new Float64Array(0),
      channels: []
    };
  }

  if (parseCache.has(raw)) {
    const cached = parseCache.get(raw);
    parseCache.delete(raw);
    parseCache.set(raw, cached);
    return cached;
  }

  const cleaned = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const allLines = cleaned.split(/\r?\n/);

  const nonEmptyIdx = [];
  for (let i = 0; i < allLines.length; i++) {
    if (allLines[i].trim()) nonEmptyIdx.push(i);
    if (nonEmptyIdx.length >= 60) break;
  }

  const sampleLines = nonEmptyIdx.map(i => allLines[i].trim());
  const delim = detectDelimiter(sampleLines);
  const decComma = delim !== ',';

  // Encontrar la primera fila de datos numéricos válidos (mínimo 2 columnas numéricas)
  let firstDataLineIdx = -1;
  let numCols = 0;
  for (let i = 0; i < allLines.length; i++) {
    const ln = allLines[i].trim();
    if (!ln || ln.startsWith('#')) continue;
    const parts = splitCsvRow(ln, delim);
    if (parts.length < 2) continue;
    const v0 = parseNumericToken(parts[0], decComma);
    const v1 = parseNumericToken(parts[1], decComma);
    if (Number.isFinite(v0) && Number.isFinite(v1)) {
      firstDataLineIdx = i;
      numCols = parts.length;
      break;
    }
  }

  if (firstDataLineIdx < 0) {
    return {
      ok: false,
      error: 'No se encontraron filas numéricas válidas (tiempo, valor) en el CSV',
      delimiter: delim,
      timeHeader: 't',
      timeUnit: 's',
      timeMult: 1,
      timeUnitDetected: false,
      rowCount: 0,
      times: new Float64Array(0),
      channels: []
    };
  }

  // Buscar cabecera justo antes de la primera fila numérica
  let headers = null;
  for (let i = firstDataLineIdx - 1; i >= 0; i--) {
    const ln = allLines[i].trim();
    if (!ln || ln.startsWith('#')) continue;
    const parts = splitCsvRow(ln, delim);
    if (parts.length >= 2) {
      headers = parts;
      break;
    }
  }

  const timeHeader = headers?.[0] || 'Time (s)';
  const timeInfo = detectHeaderUnit(timeHeader, 'time');

  const numChannels = numCols - 1;
  const maxRows = Math.max(1, allLines.length - firstDataLineIdx);
  const tBuf = new Float64Array(maxRows);
  const chBufs = Array.from({ length: numChannels }, () => new Float64Array(maxRows));

  let rowCount = 0;
  let isSorted = true;
  let prevT = -Infinity;

  for (let i = firstDataLineIdx; i < allLines.length; i++) {
    const ln = allLines[i].trim();
    if (!ln || ln.startsWith('#')) continue;
    const parts = ln.split(delim);
    if (parts.length < 2) continue;
    const tVal = parseNumericToken(parts[0], decComma);
    if (!Number.isFinite(tVal)) continue;

    let anyValid = false;
    for (let c = 0; c < numChannels; c++) {
      const yVal = parseNumericToken(parts[c + 1], decComma);
      if (Number.isFinite(yVal)) {
        chBufs[c][rowCount] = yVal;
        anyValid = true;
      } else {
        chBufs[c][rowCount] = rowCount > 0 ? chBufs[c][rowCount - 1] : 0;
      }
    }
    if (!anyValid) continue;

    tBuf[rowCount] = tVal;
    if (tVal < prevT) isSorted = false;
    prevT = tVal;
    rowCount++;
  }

  let times = tBuf.subarray(0, rowCount);
  let channelArrays = chBufs.map(b => b.subarray(0, rowCount));

  // Ordenar por tiempo si el archivo no venía estrictamente ordenado
  if (!isSorted && rowCount > 1) {
    const order = new Int32Array(rowCount);
    for (let i = 0; i < rowCount; i++) order[i] = i;
    order.sort((a, b) => times[a] - times[b]);

    const sortedT = new Float64Array(rowCount);
    const sortedCh = Array.from({ length: numChannels }, () => new Float64Array(rowCount));
    for (let i = 0; i < rowCount; i++) {
      const srcIdx = order[i];
      sortedT[i] = times[srcIdx];
      for (let c = 0; c < numChannels; c++) {
        sortedCh[c][i] = channelArrays[c][srcIdx];
      }
    }
    times = sortedT;
    channelArrays = sortedCh;
  }

  const channels = [];
  for (let c = 0; c < numChannels; c++) {
    const rawHeader = headers?.[c + 1] || `CH${c + 1}`;
    const uInfo = detectHeaderUnit(rawHeader, 'value');
    channels.push({
      index: c,
      name: rawHeader,
      unit: uInfo.unit,
      quantity: uInfo.quantity,
      mult: uInfo.mult,
      unitDetected: uInfo.detected,
      values: channelArrays[c]
    });
  }

  const result = {
    ok: rowCount > 0 && channels.length > 0,
    error: rowCount > 0 ? null : 'El CSV no contiene muestras numéricas',
    delimiter: delim,
    timeHeader,
    timeUnit: timeInfo.unit,
    timeMult: timeInfo.mult,
    timeUnitDetected: timeInfo.detected,
    rowCount,
    times,
    channels
  };

  if (parseCache.size >= PARSE_CACHE_MAX) {
    const oldestKey = parseCache.keys().next().value;
    parseCache.delete(oldestKey);
  }
  parseCache.set(raw, result);
  return result;
}

/**
 * Evaluación rápida O(log N) por búsqueda binaria sobre tablas PWL tipadas.
 */
export function evalPwlTypedAtTime(times, values, t, endMode = 'hold') {
  const n = times?.length || 0;
  if (n === 0) return 0;
  if (n === 1) {
    if (endMode === 'zero' && t !== times[0]) return 0;
    return values[0];
  }

  const t0 = times[0];
  const tLast = times[n - 1];
  let tEff = t;

  if (tEff < t0) {
    return endMode === 'zero' ? 0 : values[0];
  }
  if (tEff > tLast) {
    if (endMode === 'zero') return 0;
    if (endMode === 'repeat') {
      const span = tLast - t0;
      if (span > 0) {
        tEff = t0 + ((tEff - t0) % span);
      } else {
        return values[n - 1];
      }
    } else {
      return values[n - 1];
    }
  }

  if (tEff <= t0) return values[0];
  if (tEff >= tLast) return values[n - 1];

  // Búsqueda binaria: encontrar el menor índice hi tal que times[hi] >= tEff
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < tEff) lo = mid;
    else hi = mid;
  }

  const tA = times[lo];
  const tB = times[hi];
  const dt = tB - tA;
  if (dt <= 0) return values[hi];
  return values[lo] + (values[hi] - values[lo]) * ((tEff - tA) / dt);
}

/**
 * Construye la forma de onda lista para simulación a partir de las propiedades de VCSV / ICSV.
 */
export function buildCsvWaveform(props = {}) {
  const scaleRaw = parseSpiceValue(props.csvScale ?? '1');
  const scale = Number.isFinite(scaleRaw) ? scaleRaw : 1;
  const offsetRaw = parseSpiceValue(props.csvOffset ?? '0');
  const offset = Number.isFinite(offsetRaw) ? offsetRaw : 0;
  const delayRaw = parseSpiceValue(props.csvDelay ?? '0');
  const delay = Number.isFinite(delayRaw) ? delayRaw : 0;
  const timeMode = props.csvTimeMode || 'shift_zero';
  const endMode = props.csvEndMode || 'hold';

  if (!props.csvRaw || !String(props.csvRaw).trim()) {
    return {
      hasData: false,
      error: null,
      times: new Float64Array(0),
      values: new Float64Array(0),
      endMode,
      dcAtZero: offset,
      channels: [],
      selectedChannel: null,
      meta: {
        pointCount: 0,
        tStart: 0,
        tEnd: 0,
        duration: 0,
        dt: 0,
        minVal: offset,
        maxVal: offset,
        timeUnit: 's',
        valueUnit: '',
        valueQuantity: null
      }
    };
  }

  const parsed = parseOscilloscopeCsv(props.csvRaw);
  if (!parsed.ok) {
    return {
      hasData: false,
      error: parsed.error || 'CSV inválido',
      times: new Float64Array(0),
      values: new Float64Array(0),
      endMode,
      dcAtZero: offset,
      channels: [],
      selectedChannel: null,
      meta: {
        pointCount: 0,
        tStart: 0,
        tEnd: 0,
        duration: 0,
        dt: 0,
        minVal: offset,
        maxVal: offset,
        timeUnit: parsed.timeUnit || 's',
        valueUnit: '',
        valueQuantity: null
      }
    };
  }

  let ch = parsed.channels[0];
  if (props.csvChannel) {
    const byName = parsed.channels.find(c => c.name === props.csvChannel);
    if (byName) ch = byName;
  }

  const rawT = parsed.times;
  const rawY = ch.values;
  const nRaw = rawT.length;
  const tMult = parsed.timeMult || 1;
  const yMult = ch.mult || 1;

  // 1) Seleccionar rango temporal según timeMode
  let startIdx = 0;
  let prependZeroPoint = null;
  let timeShift = 0;

  if (timeMode === 'shift_zero') {
    timeShift = -(rawT[0] * tMult);
  } else if (timeMode === 'from_trigger') {
    // Buscar primera muestra con t >= 0
    let lo = 0;
    let hi = nRaw;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rawT[mid] * tMult < 0) lo = mid + 1;
      else hi = mid;
    }
    if (lo >= nRaw) {
      // Todos los tiempos eran negativos: hacer fallback a shift_zero para no dejar la señal vacía
      startIdx = 0;
      timeShift = -(rawT[0] * tMult);
    } else {
      startIdx = lo;
      if (lo > 0 && rawT[lo] * tMult > 0) {
        // Interpolar muestra exacta en t = 0
        const tPrev = rawT[lo - 1] * tMult;
        const tCur = rawT[lo] * tMult;
        const frac = (0 - tPrev) / (tCur - tPrev);
        const y0 = rawY[lo - 1] + (rawY[lo] - rawY[lo - 1]) * frac;
        prependZeroPoint = { t: 0, y: y0 };
      }
    }
  } else {
    // 'original': conservar tiempos tal cual
    timeShift = 0;
  }

  const outLen = (nRaw - startIdx) + (prependZeroPoint ? 1 : 0);
  const outT = new Float64Array(outLen);
  const outY = new Float64Array(outLen);

  let minVal = Infinity;
  let maxVal = -Infinity;
  let k = 0;

  if (prependZeroPoint) {
    const yScaled = prependZeroPoint.y * yMult * scale + offset;
    outT[k] = delay;
    outY[k] = yScaled;
    if (yScaled < minVal) minVal = yScaled;
    if (yScaled > maxVal) maxVal = yScaled;
    k++;
  }

  for (let i = startIdx; i < nRaw; i++) {
    const tSec = rawT[i] * tMult + timeShift + delay;
    const yScaled = rawY[i] * yMult * scale + offset;
    outT[k] = tSec;
    outY[k] = yScaled;
    if (yScaled < minVal) minVal = yScaled;
    if (yScaled > maxVal) maxVal = yScaled;
    k++;
  }

  const tStart = outT[0];
  const tEnd = outT[outLen - 1];
  const duration = Math.max(0, tEnd - tStart);
  const dt = outLen > 1 ? duration / (outLen - 1) : 0;
  const dcAtZero = evalPwlTypedAtTime(outT, outY, 0, endMode);

  return {
    hasData: true,
    error: null,
    times: outT,
    values: outY,
    endMode,
    dcAtZero,
    channels: parsed.channels.map(c => ({
      index: c.index,
      name: c.name,
      unit: c.unit,
      quantity: c.quantity,
      mult: c.mult,
      unitDetected: c.unitDetected
    })),
    selectedChannel: ch.name,
    meta: {
      pointCount: outLen,
      rawPointCount: nRaw,
      tStart,
      tEnd,
      duration,
      dt,
      minVal,
      maxVal,
      timeHeader: parsed.timeHeader,
      timeUnit: parsed.timeUnit,
      timeUnitDetected: parsed.timeUnitDetected,
      valueHeader: ch.name,
      valueUnit: ch.unit,
      valueQuantity: ch.quantity,
      valueUnitDetected: ch.unitDetected
    }
  };
}

/**
 * Evalúa una curva estática I(V) definida por tabla ordenada (volts, currents) en O(log N)
 * devolviendo corriente i y conductancia incremental g = dI/dV para Newton-Raphson.
 */
export function evalPwlIvWithDerivative(volts, currents, v) {
  const n = volts?.length || 0;
  if (n === 0) return { i: v * 1e-9, g: 1e-9 };
  if (n === 1) {
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    const th = Math.tanh(v / 0.05);
    const i0 = Math.max(0, currents[0]);
    return { i: i0 * th + 1e-9 * v, g: (i0 / 0.05) * (1 - th * th) + 1e-9 };
  }

  const v0 = volts[0];
  const vLast = volts[n - 1];

  // Si la tabla empieza en V >= 0 y se aplica tensión negativa, mantener comportamiento pasivo seguro
  if (v0 >= 0 && v <= 0) {
    return { i: v * 1e-9, g: 1e-9 };
  }
  if (v <= v0) {
    if (v0 > 0) {
      // Interpolar suavemente desde (0, 0) hasta (v0, currents[0]) para evitar saltos en v=0
      const g = Math.max(1e-9, currents[0] / v0);
      return { i: v * g, g };
    }
    return { i: currents[0] + (v - v0) * 1e-9, g: 1e-9 };
  }
  if (v >= vLast) {
    // Extrapolación lineal con pendiente del último segmento (acotada para estabilidad)
    const dv = volts[n - 1] - volts[n - 2];
    const slope = dv > 1e-12 ? Math.max(1e-9, (currents[n - 1] - currents[n - 2]) / dv) : 1e-9;
    return { i: currents[n - 1] + slope * (v - vLast), g: slope };
  }

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (volts[mid] < v) lo = mid;
    else hi = mid;
  }

  const dv = volts[hi] - volts[lo];
  if (dv <= 1e-15) {
    return { i: currents[hi], g: 1e-9 };
  }
  const slope = (currents[hi] - currents[lo]) / dv;
  const iVal = currents[lo] + slope * (v - volts[lo]);
  // En regiones de pendiente negativa pequeña o plana, mantener conductancia positiva mínima para Newton-Raphson
  const gEff = Math.max(1e-9, slope);
  return { i: iVal, g: gEff };
}

/**
 * Construye una curva característica estática V -> I(V) desde un archivo CSV (col 0 = V, col N = I).
 */
export function buildCsvIvCurve(props = {}) {
  const scaleRaw = parseSpiceValue(props.csvScale ?? '1');
  const scale = Number.isFinite(scaleRaw) ? scaleRaw : 1;
  const offsetRaw = parseSpiceValue(props.csvOffset ?? '0');
  const offset = Number.isFinite(offsetRaw) ? offsetRaw : 0;

  if (!props.csvRaw || !String(props.csvRaw).trim()) {
    return {
      hasData: false,
      error: null,
      volts: new Float64Array(0),
      currents: new Float64Array(0),
      channels: [],
      selectedChannel: null,
      meta: {
        pointCount: 0,
        vMin: 0,
        vMax: 0,
        iMin: offset,
        iMax: offset,
        xUnit: 'V',
        yUnit: 'A',
        xUnitDetected: false,
        yUnitDetected: false
      }
    };
  }

  const parsed = parseOscilloscopeCsv(props.csvRaw);
  if (!parsed.ok) {
    return {
      hasData: false,
      error: parsed.error || 'CSV inválido',
      volts: new Float64Array(0),
      currents: new Float64Array(0),
      channels: [],
      selectedChannel: null,
      meta: {
        pointCount: 0,
        vMin: 0,
        vMax: 0,
        iMin: offset,
        iMax: offset,
        xUnit: 'V',
        yUnit: 'A',
        xUnitDetected: false,
        yUnitDetected: false
      }
    };
  }

  let ch = parsed.channels[0];
  if (props.csvChannel) {
    const byName = parsed.channels.find(c => c.name === props.csvChannel);
    if (byName) ch = byName;
  }

  const vUnitInfo = detectHeaderUnit(parsed.timeHeader, 'value');
  const vMult = vUnitInfo.quantity === 'V' ? vUnitInfo.mult : 1;
  const iMult = ch.mult || 1;
  const n = parsed.times.length;
  const volts = new Float64Array(n);
  const currents = new Float64Array(n);

  let iMin = Infinity;
  let iMax = -Infinity;
  for (let i = 0; i < n; i++) {
    volts[i] = parsed.times[i] * vMult;
    const iVal = ch.values[i] * iMult * scale + offset;
    currents[i] = iVal;
    if (iVal < iMin) iMin = iVal;
    if (iVal > iMax) iMax = iVal;
  }

  return {
    hasData: true,
    error: null,
    volts,
    currents,
    channels: parsed.channels.map(c => ({
      index: c.index,
      name: c.name,
      unit: c.unit,
      quantity: c.quantity,
      mult: c.mult,
      unitDetected: c.unitDetected
    })),
    selectedChannel: ch.name,
    meta: {
      pointCount: n,
      vMin: volts[0],
      vMax: volts[n - 1],
      iMin,
      iMax,
      xHeader: parsed.timeHeader,
      xUnit: vUnitInfo.quantity === 'V' ? vUnitInfo.unit : 'V',
      xUnitDetected: vUnitInfo.quantity === 'V' && vUnitInfo.detected,
      yHeader: ch.name,
      yUnit: ch.unit || 'A',
      yUnitDetected: ch.unitDetected
    }
  };
}

/**
 * Genera una lista compacta de pares (t, v) muestreados uniformemente para vista previa de netlist SPICE.
 */
export function sampleWaveformForNetlist(wf, maxPoints = 12) {
  if (!wf?.hasData || !wf.times?.length) return [];
  const n = wf.times.length;
  if (n <= maxPoints) {
    const pts = [];
    for (let i = 0; i < n; i++) pts.push({ t: wf.times[i], v: wf.values[i] });
    return pts;
  }
  const pts = [];
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i * (n - 1)) / (maxPoints - 1));
    pts.push({ t: wf.times[idx], v: wf.values[idx] });
  }
  return pts;
}
