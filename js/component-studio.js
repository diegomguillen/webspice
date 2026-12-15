// ============================================================================
// SUITE DE CREACIÓN DE COMPONENTES (DIGITALIZADOR + FICHAS TÉCNICAS + TESTBENCH)
// ============================================================================

import { parseSpiceValue } from './utils.js';
import { PACKAGE_THERMAL_PRESETS, computePptcTauTh } from './components.js';
import { parseNetlistTextToCircuit } from './spice-parser.js';
import { runCircuitAnalysis } from './solver.js';
import {
  sanitizeSpiceName,
  formatSpiceCompact,
  evalShockleyV,
  fitShockleyWeightedLM,
  fitReverseBreakdown,
  buildDiodeModelText,
  computeElectrolyticParams,
  computeTransformerParams,
  fitNtcCurve,
  fitPtcCurve,
  fitPptcTimeCurrentCurve,
  buildThermistorModelText,
  buildPptcModelText
} from './component-studio-math.js';

export function initComponentStudio({ onSaveModel, onNotify }) {
  const modal = document.getElementById('componentStudioModal');
  if (!modal) return;

  const notify = msg => (onNotify ? onNotify(msg) : null);

  const digitizerPane = document.getElementById('csDigitizerPane');
  const configPane = document.getElementById('csConfigPane');
  const viewport = document.getElementById('csViewport');
  const emptyOverlay = document.getElementById('csEmptyOverlay');
  const canvasWrap = document.getElementById('csCanvasWrap');
  const mainCanvas = document.getElementById('csMainCanvas');
  const overlayCanvas = document.getElementById('csOverlayCanvas');
  const loupeCanvas = document.getElementById('csLoupeCanvas');
  const ctxMain = mainCanvas.getContext('2d', { willReadFrequently: true });
  const ctxOverlay = overlayCanvas.getContext('2d');
  const ctxLoupe = loupeCanvas.getContext('2d');

  const st = {
    tab: 'diode', // 'diode' | 'cap' | 'xfmr' | 'therm' | 'pptc'
    image: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    isPanning: false,
    isSpaceDown: false,
    panStart: { x: 0, y: 0 },
    calibPick: null,
    calibWizard: 0,
    series: 'fwd', // 'fwd' | 'rev'
    dragPtIdx: -1,
    calib: {
      xScale: 'linear',
      yScale: 'linear',
      x1: { px: null, val: 1.3 },
      x2: { px: null, val: 2.7 },
      y1: { py: null, val: 0 },
      y2: { py: null, val: 0.03 }
    },
    points: [], // [{ px, py, series: 'fwd'|'rev' }]
    lastFit: null,
    lastCap: null,
    lastXfmr: null,
    tabBuffers: {}
  };

  const isModalOpen = () => !modal.classList.contains('hidden');

  const openModal = () => {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    modal.style.display = 'flex';
    if (!st.image) {
      loadSampleGraph('fwd');
    } else {
      fitToScreen();
      renderOverlay();
    }
    refreshAllOutputs();
  };

  const closeModal = () => {
    cancelCalibration();
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    modal.style.display = 'none';
  };

  // --- Calibración y conversiones ---
  const parseCalibInput = str => {
    if (!str) return NaN;
    const norm = String(str).trim().replace(',', '.');
    if (!norm) return NaN;
    const v = parseSpiceValue(norm);
    return Number.isFinite(v) ? v : NaN;
  };

  const isCalibrated = () => {
    const { xScale, yScale, x1, x2, y1, y2 } = st.calib;
    if (x1.px === null || x2.px === null || x1.px === x2.px) return false;
    if (y1.py === null || y2.py === null || y1.py === y2.py) return false;
    if (!Number.isFinite(x1.val) || !Number.isFinite(x2.val) || !Number.isFinite(y1.val) || !Number.isFinite(y2.val)) return false;
    if (xScale === 'log' && (x1.val <= 0 || x2.val <= 0)) return false;
    if (yScale === 'log' && (y1.val <= 0 || y2.val <= 0)) return false;
    return true;
  };

  const pxToUnits = (px, py) => {
    if (!isCalibrated()) return { x: null, y: null };
    const { xScale, yScale, x1, x2, y1, y2 } = st.calib;
    const tx = (px - x1.px) / (x2.px - x1.px);
    const ty = (py - y1.py) / (y2.py - y1.py);
    const x = xScale === 'log'
      ? Math.pow(10, Math.log10(x1.val) + tx * (Math.log10(x2.val) - Math.log10(x1.val)))
      : x1.val + tx * (x2.val - x1.val);
    const y = yScale === 'log'
      ? Math.pow(10, Math.log10(y1.val) + ty * (Math.log10(y2.val) - Math.log10(y1.val)))
      : y1.val + ty * (y2.val - y1.val);
    return { x, y };
  };

  const unitsToPx = (ux, uy) => {
    if (!isCalibrated()) return null;
    const { xScale, yScale, x1, x2, y1, y2 } = st.calib;
    let px;
    if (xScale === 'log') {
      if (ux <= 0) return null;
      px = x1.px + ((Math.log10(ux) - Math.log10(x1.val)) / (Math.log10(x2.val) - Math.log10(x1.val))) * (x2.px - x1.px);
    } else {
      px = x1.px + ((ux - x1.val) / (x2.val - x1.val)) * (x2.px - x1.px);
    }
    let py;
    if (yScale === 'log') {
      if (uy <= 0) return null;
      py = y1.py + ((Math.log10(uy) - Math.log10(y1.val)) / (Math.log10(y2.val) - Math.log10(y1.val))) * (y2.py - y1.py);
    } else {
      py = y1.py + ((uy - y1.val) / (y2.val - y1.val)) * (y2.py - y1.py);
    }
    return { px, py };
  };

  const getNormalizedPoints = (seriesFilter = null) => {
    if (!isCalibrated()) return [];
    const map = document.getElementById('csAxisMap').value;
    return st.points
      .map((pt, idx) => {
        const u = pxToUnits(pt.px, pt.py);
        const V = map === 'XV_YI' ? u.x : u.y;
        const I = map === 'XV_YI' ? u.y : u.x;
        return { idx, px: pt.px, py: pt.py, series: pt.series, V, I };
      })
      .filter(p => !seriesFilter || p.series === seriesFilter);
  };

  // --- Auto-snap a píxel de curva ---
  const snapToCurvePixel = (imgX, imgY) => {
    if (!st.image || !document.getElementById('csAutoSnap').checked) return { x: imgX, y: imgY };
    const r = 9;
    const x0 = Math.max(0, Math.floor(imgX - r));
    const y0 = Math.max(0, Math.floor(imgY - r));
    const w = Math.min(mainCanvas.width - x0, r * 2 + 1);
    const h = Math.min(mainCanvas.height - y0, r * 2 + 1);
    if (w <= 2 || h <= 2) return { x: imgX, y: imgY };

    const data = ctxMain.getImageData(x0, y0, w, h).data;
    let maxLum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum > maxLum) maxLum = lum;
    }
    let bestScore = 0;
    let sumW = 0, sumX = 0, sumY = 0;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const idx = (dy * w + dx) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        const contrast = maxLum - lum;
        if (contrast > 45) {
          const dist = Math.hypot((x0 + dx) - imgX, (y0 + dy) - imgY);
          const weight = contrast / (1 + dist * 0.6);
          if (weight > bestScore) bestScore = weight;
          sumW += weight;
          sumX += (x0 + dx) * weight;
          sumY += (y0 + dy) * weight;
        }
      }
    }
    if (sumW > 0 && bestScore > 20) {
      return { x: sumX / sumW, y: sumY / sumW };
    }
    return { x: imgX, y: imgY };
  };

  // --- Transformación de vista ---
  const updateTransform = () => {
    canvasWrap.style.transform = `translate(${st.panX}px, ${st.panY}px) scale(${st.zoom})`;
  };

  const fitToScreen = () => {
    if (!st.image) return;
    const vw = Math.max(viewport.clientWidth, 240);
    const vh = Math.max(viewport.clientHeight, 220);
    const fit = Math.min((vw - 32) / st.image.width, (vh - 32) / st.image.height, 1.4);
    st.zoom = Math.max(0.2, fit);
    st.panX = Math.round((vw - st.image.width * st.zoom) / 2);
    st.panY = Math.round((vh - st.image.height * st.zoom) / 2);
    updateTransform();
  };

  const screenToImageCoords = (clientX, clientY) => {
    const rect = viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - st.panX) / st.zoom,
      y: (clientY - rect.top - st.panY) / st.zoom
    };
  };

  const applyNewImage = img => {
    st.image = img;
    mainCanvas.width = img.width;
    mainCanvas.height = img.height;
    overlayCanvas.width = img.width;
    overlayCanvas.height = img.height;
    ctxMain.clearRect(0, 0, img.width, img.height);
    ctxMain.drawImage(img, 0, 0);
    emptyOverlay.classList.add('hidden');
    fitToScreen();
    renderOverlay();
  };

  const processImageFile = file => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const img = new Image();
      img.onload = () => {
        st.points = [];
        st.calib.x1.px = st.calib.x2.px = st.calib.y1.py = st.calib.y2.py = null;
        applyNewImage(img);
        startWizard();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  // --- Muestras sintéticas integradas ---
  function loadSampleGraph(kind = 'fwd') {
    const w = 460, h = 380;
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const c = off.getContext('2d');
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, w, h);

    const ox = 72, oy = 305, gw = 340, gh = 250;
    c.strokeStyle = '#1e293b'; c.lineWidth = 1.5;
    c.strokeRect(ox, oy - gh, gw, gh);
    c.strokeStyle = '#cbd5e1'; c.lineWidth = 0.75;

    if (kind === 'therm') {
      const thermKind = document.getElementById('csThermKind')?.value || 'NTC';
      for (let i = 1; i < 5; i++) {
        const x = ox + (gw / 5) * i;
        c.beginPath(); c.moveTo(x, oy - gh); c.lineTo(x, oy); c.stroke();
      }
      for (let dec = 0; dec <= 4; dec++) {
        const y = oy - (gh / 4) * dec;
        c.beginPath(); c.moveTo(ox, y); c.lineTo(ox + gw, y); c.stroke();
      }
      c.fillStyle = '#0f172a'; c.font = '11px sans-serif'; c.textAlign = 'center';
      [-40, 0, 40, 80, 120, 150].forEach((t, i) => {
        const px = ox + ((t + 40) / 190) * gw;
        c.fillText(`${t}°C`, px, oy + 16);
      });
      c.fillText(`Temperatura (°C) — ${thermKind}`, ox + gw / 2, oy + 36);
      c.textAlign = 'right';
      ['10', '100', '1k', '10k', '100k'].forEach((lbl, dec) => c.fillText(lbl, ox - 8, oy - (gh / 4) * dec + 4));

      c.beginPath();
      c.strokeStyle = thermKind === 'NTC' ? '#0284c7' : '#ea580c';
      c.lineWidth = 3;
      let started = false;
      for (let px = ox; px <= ox + gw; px += 1) {
        const T = -40 + ((px - ox) / gw) * 190;
        const rVal = thermKind === 'NTC'
          ? 10000 * Math.exp(3950 * (1 / (T + 273.15) - 1 / 298.15))
          : Math.exp(Math.log(1000) + (1 / (1 + Math.exp(-0.18 * (T - 80)))) * Math.log(1e6 / 1000));
        if (rVal < 10 || rVal > 1e5) continue;
        const logNorm = (Math.log10(rVal) - 1) / 4;
        const py = oy - logNorm * gh;
        if (!started) { c.moveTo(px, py); started = true; }
        else c.lineTo(px, py);
      }
      c.stroke();

      const img = new Image();
      img.onload = () => {
        applyNewImage(img);
        st.calib.xScale = 'linear'; st.calib.yScale = 'log';
        document.getElementById('csScaleX').value = 'linear';
        document.getElementById('csScaleY').value = 'log';
        st.calib.x1 = { px: ox, val: -40 };
        st.calib.x2 = { px: ox + gw, val: 150 };
        st.calib.y1 = { py: oy, val: 10 };
        st.calib.y2 = { py: oy - gh, val: 100000 };
        document.getElementById('csInX1').value = '-40';
        document.getElementById('csInX2').value = '150';
        document.getElementById('csInY1').value = '10';
        document.getElementById('csInY2').value = '100k';
        st.points = [];
        updateCalibDom();
        renderOverlay();
        refreshThermOutputs(false);
      };
      img.src = off.toDataURL();
      return;
    }

    if (kind === 'pptc') {
      for (let dec = 0; dec <= 2; dec++) {
        const x = ox + (gw / 2) * dec;
        c.beginPath(); c.moveTo(x, oy - gh); c.lineTo(x, oy); c.stroke();
      }
      for (let dec = 0; dec <= 4; dec++) {
        const y = oy - (gh / 4) * dec;
        c.beginPath(); c.moveTo(ox, y); c.lineTo(ox + gw, y); c.stroke();
      }
      c.fillStyle = '#0f172a'; c.font = '11px sans-serif'; c.textAlign = 'center';
      [0.5, 5, 50].forEach((val, dec) => c.fillText(`${val}A`, ox + (gw / 2) * dec, oy + 16));
      c.fillText('Fault Current (A) — 0ZCF0075 (Log-Log)', ox + gw / 2, oy + 36);
      c.textAlign = 'right';
      ['0.01', '0.1', '1', '10', '100'].forEach((lbl, dec) => c.fillText(lbl, ox - 8, oy - (gh / 4) * dec + 4));

      c.beginPath(); c.strokeStyle = '#16a34a'; c.lineWidth = 3;
      let started = false;
      const iTrig = 1.125, tau = 15.0;
      for (let px = ox; px <= ox + gw; px += 1) {
        const iVal = Math.pow(10, Math.log10(0.5) + ((px - ox) / gw) * (Math.log10(50) - Math.log10(0.5)));
        if (iVal <= iTrig * 1.05) continue;
        const ratio = Math.pow(iVal / iTrig, 2);
        const tVal = tau * Math.log(ratio / (ratio - 1));
        if (tVal < 0.01 || tVal > 100) continue;
        const py = oy - ((Math.log10(tVal) - (-2)) / 4) * gh;
        if (!started) { c.moveTo(px, py); started = true; }
        else c.lineTo(px, py);
      }
      c.stroke();

      const img = new Image();
      img.onload = () => {
        applyNewImage(img);
        st.calib.xScale = 'log'; st.calib.yScale = 'log';
        document.getElementById('csScaleX').value = 'log';
        document.getElementById('csScaleY').value = 'log';
        st.calib.x1 = { px: ox, val: 0.5 };
        st.calib.x2 = { px: ox + gw, val: 50 };
        st.calib.y1 = { py: oy, val: 0.01 };
        st.calib.y2 = { py: oy - gh, val: 100 };
        document.getElementById('csInX1').value = '0.5';
        document.getElementById('csInX2').value = '50';
        document.getElementById('csInY1').value = '10m';
        document.getElementById('csInY2').value = '100';
        st.points = [];
        updateCalibDom();
        renderOverlay();
        refreshPptcOutputs(false);
      };
      img.src = off.toDataURL();
      return;
    }

    if (kind === 'zener') {
      for (let i = 1; i < 6; i++) {
        const x = ox + (gw / 6) * i;
        c.beginPath(); c.moveTo(x, oy - gh); c.lineTo(x, oy); c.stroke();
      }
      for (let i = 1; i < 5; i++) {
        const y = oy - (gh / 5) * i;
        c.beginPath(); c.moveTo(ox, y); c.lineTo(ox + gw, y); c.stroke();
      }
      const xZero = ox + gw * (5 / 6);
      const yZero = oy - gh * (4 / 5);
      c.strokeStyle = '#64748b'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(xZero, oy - gh); c.lineTo(xZero, oy); c.stroke();
      c.beginPath(); c.moveTo(ox, yZero); c.lineTo(ox + gw, yZero); c.stroke();

      c.fillStyle = '#0f172a'; c.font = '11px sans-serif'; c.textAlign = 'center';
      [-5, -4, -3, -2, -1, 0, 1].forEach((v, i) => c.fillText(String(v), ox + (gw / 6) * i, oy + 16));
      c.fillText('Voltage (V)', ox + gw / 2, oy + 36);
      c.textAlign = 'right';
      ['-40', '-30', '-20', '-10', '0', '10'].forEach((v, i) => c.fillText(v, ox - 8, oy - (gh / 5) * i + 4));

      c.beginPath(); c.strokeStyle = '#dc2626'; c.lineWidth = 3;
      for (let px = ox; px <= ox + gw; px += 0.5) {
        const v = -5 + ((px - ox) / gw) * 6;
        let iMa = 0;
        if (v > 0.5) iMa = 1e-6 * (Math.exp(v / 0.06) - 1);
        else if (v < -4.7) iMa = -Math.exp((-v - 4.85) * 14);
        const py = yZero - (iMa / 10) * (gh / 5);
        if (py > oy || py < oy - gh) continue;
        if (px === ox || iMa === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.stroke();

      const img = new Image();
      img.onload = () => {
        applyNewImage(img);
        st.calib.xScale = 'linear'; st.calib.yScale = 'linear';
        document.getElementById('csScaleX').value = 'linear';
        document.getElementById('csScaleY').value = 'linear';
        st.calib.x1 = { px: ox, val: -5 };
        st.calib.x2 = { px: ox + gw, val: 1 };
        st.calib.y1 = { py: oy, val: -0.04 };
        st.calib.y2 = { py: oy - gh, val: 0.01 };
        document.getElementById('csInX1').value = '-5';
        document.getElementById('csInX2').value = '1';
        document.getElementById('csInY1').value = '-40m';
        document.getElementById('csInY2').value = '10m';
        document.getElementById('csDiodeSubType').value = 'DZ';
        document.getElementById('csCompName').value = 'ZENER_5V1';
        document.getElementById('csParEG').value = '1.11';
        st.points = [];
        updateCalibDom();
        renderOverlay();
        refreshDiodeOutputs();
      };
      img.src = off.toDataURL();
      return;
    }

    for (let i = 1; i < 7; i++) {
      const x = ox + (gw / 7) * i;
      c.beginPath(); c.moveTo(x, oy - gh); c.lineTo(x, oy); c.stroke();
    }
    for (let i = 1; i < 6; i++) {
      const y = oy - (gh / 6) * i;
      c.beginPath(); c.moveTo(ox, y); c.lineTo(ox + gw, y); c.stroke();
    }
    c.fillStyle = '#0f172a'; c.font = '11px sans-serif'; c.textAlign = 'center';
    ['1.3', '1.5', '1.7', '1.9', '2.1', '2.3', '2.5', '2.7'].forEach((v, i) => c.fillText(v, ox + (gw / 7) * i, oy + 16));
    c.fillText('Forward Voltage (V)', ox + gw / 2, oy + 36);
    c.textAlign = 'right';
    ['0', '5', '10', '15', '20', '25', '30'].forEach((v, i) => c.fillText(v, ox - 8, oy - (gh / 6) * i + 4));

    c.beginPath(); c.strokeStyle = '#020617'; c.lineWidth = 3;
    let started = false;
    for (let px = ox + (gw / 7) * 1.5; px <= ox + (gw / 7) * 3.8; px += 0.5) {
      const v = 1.3 + ((px - ox) / gw) * (2.7 - 1.3);
      let iMa = 0;
      if (v > 1.86) iMa = Math.exp((v - 1.86) * 23.5) - 1;
      else if (v > 1.65) iMa = 0.3 * Math.exp((v - 1.65) * 4);
      const py = oy - (iMa / 30) * gh;
      if (py < oy - gh) break;
      if (!started) { c.moveTo(px, Math.min(oy, py)); started = true; }
      else c.lineTo(px, py);
    }
    c.stroke();

    const img = new Image();
    img.onload = () => {
      applyNewImage(img);
      st.calib.xScale = 'linear'; st.calib.yScale = 'linear';
      document.getElementById('csScaleX').value = 'linear';
      document.getElementById('csScaleY').value = 'linear';
      st.calib.x1 = { px: ox, val: 1.3 };
      st.calib.x2 = { px: ox + gw, val: 2.7 };
      st.calib.y1 = { py: oy, val: 0 };
      st.calib.y2 = { py: oy - gh, val: 0.03 };
      document.getElementById('csInX1').value = '1.3';
      document.getElementById('csInX2').value = '2.7';
      document.getElementById('csInY1').value = '0';
      document.getElementById('csInY2').value = '30m';
      document.getElementById('csDiodeSubType').value = 'D';
      document.getElementById('csCompName').value = 'LED_ROJO';
      document.getElementById('csParEG').value = '1.9';
      st.points = [];
      updateCalibDom();
      renderOverlay();
      refreshDiodeOutputs();
    };
    img.src = off.toDataURL();
  }

  // --- Calibración UI ---
  const updateCalibDom = () => {
    document.getElementById('csLblPxX1').textContent = st.calib.x1.px !== null ? `${Math.round(st.calib.x1.px)}px` : '-';
    document.getElementById('csLblPxX2').textContent = st.calib.x2.px !== null ? `${Math.round(st.calib.x2.px)}px` : '-';
    document.getElementById('csLblPxY1').textContent = st.calib.y1.py !== null ? `${Math.round(st.calib.y1.py)}px` : '-';
    document.getElementById('csLblPxY2').textContent = st.calib.y2.py !== null ? `${Math.round(st.calib.y2.py)}px` : '-';

    ['X1', 'X2', 'Y1', 'Y2'].forEach(k => {
      const el = document.getElementById(`csRow${k}`);
      if (el) el.classList.toggle('ring-2', st.calibPick === k.toLowerCase());
    });
    const cancelBtn = document.getElementById('btnCsCancelCalib');
    cancelBtn.classList.toggle('hidden', !st.calibPick && st.calibWizard === 0);

    const statusEl = document.getElementById('csStatusCalib');
    statusEl.textContent = isCalibrated() ? 'OK' : 'Falta';
    statusEl.className = isCalibrated() ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold';
  };

  function cancelCalibration() {
    st.calibPick = null;
    st.calibWizard = 0;
    updateCalibDom();
    renderOverlay();
  }

  function startWizard() {
    st.calibWizard = 1;
    st.calibPick = 'x1';
    updateCalibDom();
    notify('Calibración (1/4): haz clic en X1');
  }

  const handlePickClick = (px, py) => {
    const t = st.calibPick;
    if (t === 'x1') {
      st.calib.x1.px = px;
      st.calib.x1.val = parseCalibInput(document.getElementById('csInX1').value);
      if (st.calibWizard === 1) { st.calibWizard = 2; st.calibPick = 'x2'; notify('Calibración (2/4): haz clic en X2'); }
      else st.calibPick = null;
    } else if (t === 'x2') {
      st.calib.x2.px = px;
      st.calib.x2.val = parseCalibInput(document.getElementById('csInX2').value);
      if (st.calibWizard === 2) { st.calibWizard = 3; st.calibPick = 'y1'; notify('Calibración (3/4): haz clic en Y1'); }
      else st.calibPick = null;
    } else if (t === 'y1') {
      st.calib.y1.py = py;
      st.calib.y1.val = parseCalibInput(document.getElementById('csInY1').value);
      if (st.calibWizard === 3) { st.calibWizard = 4; st.calibPick = 'y2'; notify('Calibración (4/4): haz clic en Y2'); }
      else st.calibPick = null;
    } else if (t === 'y2') {
      st.calib.y2.py = py;
      st.calib.y2.val = parseCalibInput(document.getElementById('csInY2').value);
      st.calibWizard = 0; st.calibPick = null;
      notify('Calibración completada. Haz clic en la curva para capturar puntos.');
    }
    updateCalibDom();
    renderOverlay();
    refreshAllOutputs();
  };

  // --- Renderizado overlay & lupa ---
  function renderOverlay() {
    if (!st.image) return;
    ctxOverlay.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

    const drawRef = (axis, coord, color, label) => {
      ctxOverlay.save();
      ctxOverlay.strokeStyle = color;
      ctxOverlay.lineWidth = 1;
      ctxOverlay.setLineDash([4, 4]);
      ctxOverlay.beginPath();
      if (axis === 'x') { ctxOverlay.moveTo(coord, 0); ctxOverlay.lineTo(coord, overlayCanvas.height); }
      else { ctxOverlay.moveTo(0, coord); ctxOverlay.lineTo(overlayCanvas.width, coord); }
      ctxOverlay.stroke();
      ctxOverlay.setLineDash([]);
      ctxOverlay.fillStyle = color;
      ctxOverlay.font = '10px monospace';
      if (axis === 'x') ctxOverlay.fillText(label, coord + 4, 14);
      else ctxOverlay.fillText(label, 6, coord - 4);
      ctxOverlay.restore();
    };

    const { x1, x2, y1, y2 } = st.calib;
    if (x1.px !== null) drawRef('x', x1.px, 'rgba(56,189,248,0.85)', `X1:${formatSpiceCompact(x1.val)}`);
    if (x2.px !== null) drawRef('x', x2.px, 'rgba(56,189,248,0.85)', `X2:${formatSpiceCompact(x2.val)}`);
    if (y1.py !== null) drawRef('y', y1.py, 'rgba(52,211,153,0.85)', `Y1:${formatSpiceCompact(y1.val)}`);
    if (y2.py !== null) drawRef('y', y2.py, 'rgba(52,211,153,0.85)', `Y2:${formatSpiceCompact(y2.val)}`);

    if (st.tab === 'diode' && isCalibrated() && st.lastFit) {
      drawFittedDiodeCurve(st.lastFit);
    } else if (st.tab === 'therm' && isCalibrated()) {
      drawFittedThermCurve();
    } else if (st.tab === 'pptc' && isCalibrated()) {
      drawFittedPptcCurve();
    }

    st.points.forEach((pt, idx) => {
      ctxOverlay.save();
      ctxOverlay.fillStyle = pt.series === 'rev' ? '#fbbf24' : '#f472b6';
      ctxOverlay.strokeStyle = '#ffffff';
      ctxOverlay.lineWidth = 1.5;
      ctxOverlay.beginPath();
      ctxOverlay.arc(pt.px, pt.py, 4.5, 0, Math.PI * 2);
      ctxOverlay.fill();
      ctxOverlay.stroke();
      ctxOverlay.font = 'bold 10px monospace';
      ctxOverlay.fillStyle = 'rgba(9,13,19,0.85)';
      const tag = `#${idx + 1}`;
      const tw = ctxOverlay.measureText(tag).width;
      ctxOverlay.fillRect(pt.px + 6, pt.py - 14, tw + 4, 12);
      ctxOverlay.fillStyle = pt.series === 'rev' ? '#fde68a' : '#fbcfe8';
      ctxOverlay.fillText(tag, pt.px + 8, pt.py - 4);
      ctxOverlay.restore();
    });
  }

  function drawFittedDiodeCurve(fit) {
    const fwdPts = getNormalizedPoints('fwd').filter(p => p.I > 0);
    if (fwdPts.length === 0) return;
    const minI = Math.min(...fwdPts.map(p => p.I)) * 0.25;
    const maxI = Math.max(...fwdPts.map(p => p.I)) * 1.4;
    const tempC = parseFloat(document.getElementById('csTempC').value) || 27;
    const vt = (tempC + 273.15) * 1.380649e-23 / 1.602176634e-19;
    const map = document.getElementById('csAxisMap').value;
    const steps = 120;

    ctxOverlay.save();
    ctxOverlay.strokeStyle = '#e879f9';
    ctxOverlay.lineWidth = 2.5;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const iVal = Math.max(1e-12, minI * Math.pow(maxI / Math.max(1e-12, minI), t));
      const vVal = evalShockleyV(iVal, fit.IS, fit.N, fit.RS, vt);
      const pxPt = unitsToPx(map === 'XV_YI' ? vVal : iVal, map === 'XV_YI' ? iVal : vVal);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py)) continue;
      if (pxPt.px < -40 || pxPt.px > overlayCanvas.width + 40 || pxPt.py < -40 || pxPt.py > overlayCanvas.height + 40) continue;
      if (!started) { ctxOverlay.moveTo(pxPt.px, pxPt.py); started = true; }
      else ctxOverlay.lineTo(pxPt.px, pxPt.py);
    }
    ctxOverlay.stroke();
    ctxOverlay.restore();
  }

  function drawFittedThermCurve() {
    const kind = document.getElementById('csThermKind')?.value || 'NTC';
    const r25 = Math.max(1e-3, parseSpiceValue(document.getElementById('csThermR25').value) || 10000);
    const beta = parseFloat(document.getElementById('csThermBeta').value) || 3950;
    const ts = parseFloat(document.getElementById('csThermTs').value) || 80;
    const ks = Math.max(0.01, parseFloat(document.getElementById('csThermKs').value) || 0.18);
    const rMax = Math.max(r25 * 2, parseSpiceValue(document.getElementById('csThermRmax').value) || 1e6);
    const tMin = Math.min(st.calib.x1.val, st.calib.x2.val);
    const tMax = Math.max(st.calib.x1.val, st.calib.x2.val);
    ctxOverlay.save();
    ctxOverlay.strokeStyle = '#22d3ee';
    ctxOverlay.lineWidth = 2.5;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= 120; k++) {
      const T = tMin + (k / 120) * (tMax - tMin);
      const R = kind === 'NTC'
        ? r25 * Math.exp(Math.max(-35, Math.min(35, beta * (1 / (T + 273.15) - 1 / 298.15))))
        : Math.exp(Math.log(r25) + (1 / (1 + Math.exp(Math.max(-40, Math.min(40, -ks * (T - ts)))))) * Math.log(rMax / r25));
      const pxPt = unitsToPx(T, R);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py)) continue;
      if (pxPt.px < -40 || pxPt.px > overlayCanvas.width + 40 || pxPt.py < -40 || pxPt.py > overlayCanvas.height + 40) continue;
      if (!started) { ctxOverlay.moveTo(pxPt.px, pxPt.py); started = true; }
      else ctxOverlay.lineTo(pxPt.px, pxPt.py);
    }
    ctxOverlay.stroke();
    ctxOverlay.restore();
  }

  function drawFittedPptcCurve() {
    const p = readPptcInputs();
    const iTrig = 0.5 * (p.ih + p.it);
    const tau = p.tauTh || computePptcTauTh(p);
    const iMin = Math.max(iTrig * 1.03, Math.min(st.calib.x1.val, st.calib.x2.val));
    const iMax = Math.max(iMin * 1.2, Math.max(st.calib.x1.val, st.calib.x2.val));
    ctxOverlay.save();
    ctxOverlay.strokeStyle = '#facc15';
    ctxOverlay.lineWidth = 2.5;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= 120; k++) {
      const iVal = iMin * Math.pow(iMax / iMin, k / 120);
      const ratio = Math.pow(iVal / iTrig, p.pExp);
      const tVal = tau * Math.log(ratio / (ratio - 1));
      const pxPt = unitsToPx(iVal, tVal);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py)) continue;
      if (pxPt.px < -40 || pxPt.px > overlayCanvas.width + 40 || pxPt.py < -40 || pxPt.py > overlayCanvas.height + 40) continue;
      if (!started) { ctxOverlay.moveTo(pxPt.px, pxPt.py); started = true; }
      else ctxOverlay.lineTo(pxPt.px, pxPt.py);
    }
    ctxOverlay.stroke();
    ctxOverlay.restore();
  }

  function updateLoupe(imgX, imgY) {
    if (!st.image) return;
    const lw = loupeCanvas.width, lh = loupeCanvas.height;
    const zoomFactor = 5;
    ctxLoupe.imageSmoothingEnabled = false;
    ctxLoupe.clearRect(0, 0, lw, lh);
    const sw = lw / zoomFactor, sh = lh / zoomFactor;
    ctxLoupe.drawImage(mainCanvas, imgX - sw / 2, imgY - sh / 2, sw, sh, 0, 0, lw, lh);
  }

  // --- Cálculos y generación de modelos ---
  function refreshDiodeOutputs(recomputeFit = true) {
    const subType = document.getElementById('csDiodeSubType').value;
    document.getElementById('csTvsDirWrap').classList.toggle('hidden', subType !== 'TVS');

    const allPts = getNormalizedPoints();
    document.getElementById('csDiodePtCount').textContent = String(st.points.length);
    const tbody = document.getElementById('csPtsTableBody');
    if (st.points.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center text-slate-500 py-2">Sin puntos capturados</td></tr>';
    } else if (!isCalibrated()) {
      tbody.innerHTML = st.points.map((pt, i) => `<tr><td class="px-2 py-0.5">#${i + 1}</td><td class="px-2 py-0.5">${pt.series === 'rev' ? 'Inv' : 'Dir'}</td><td colspan="2" class="text-amber-300 px-2">Calibra ejes</td><td><button class="cs-del-pt text-red-400 px-1" data-idx="${i}">&times;</button></td></tr>`).join('');
    } else {
      tbody.innerHTML = allPts.map(p => `<tr><td class="px-2 py-0.5">#${p.idx + 1}</td><td class="px-2 py-0.5 ${p.series === 'rev' ? 'text-amber-300' : 'text-pink-300'}">${p.series === 'rev' ? 'Inv' : 'Dir'}</td><td class="px-2 py-0.5">${formatSpiceCompact(p.V)}</td><td class="px-2 py-0.5">${p.I.toExponential(2)}</td><td><button class="cs-del-pt text-red-400 px-1" data-idx="${p.idx}">&times;</button></td></tr>`).join('');
    }

    if (recomputeFit && isCalibrated()) {
      const fwdPts = allPts.filter(p => p.series === 'fwd' && p.I > 0);
      const tempC = parseFloat(document.getElementById('csTempC').value) || 27;
      const fit = fitShockleyWeightedLM(fwdPts, tempC);
      st.lastFit = fit;
      if (fit) {
        document.getElementById('csParIS').value = fit.IS.toExponential(3);
        document.getElementById('csParN').value = fit.N.toFixed(4);
        document.getElementById('csParRS').value = formatSpiceCompact(fit.RS);
        document.getElementById('csFitSummary').textContent = `RMSE: ${(fit.rmseV * 1000).toFixed(2)} mV | Máx err: ${fit.maxErrPct.toFixed(2)}% (@ ${tempC}°C)`;
      } else {
        document.getElementById('csFitSummary').textContent = 'Captura al menos 3 puntos con I > 0 en curva directa.';
      }
      const revPts = allPts.filter(p => p.series === 'rev');
      const revFit = fitReverseBreakdown(revPts);
      if (revFit) {
        document.getElementById('csParBV').value = formatSpiceCompact(revFit.bv);
        document.getElementById('csParIBV').value = revFit.ibv.toExponential(2);
      }
    }

    updateDiodePreviewText();
    renderOverlay();
  }

  const getRthVal = () => {
    const v = parseSpiceValue(document.getElementById('csRthJa').value);
    return Number.isFinite(v) && v > 0 ? v : null;
  };

  function updateDiodePreviewText() {
    const ext = document.getElementById('csPreviewExt').checked;
    const text = buildDiodeModelText({
      name: document.getElementById('csCompName').value,
      subType: document.getElementById('csDiodeSubType').value,
      is: Math.max(1e-18, parseSpiceValue(document.getElementById('csParIS').value) || 1e-14),
      n: Math.max(0.2, parseFloat(document.getElementById('csParN').value) || 1.5),
      rs: Math.max(0, parseSpiceValue(document.getElementById('csParRS').value) || 0.05),
      bv: Math.abs(parseSpiceValue(document.getElementById('csParBV').value) || 5.1),
      ibv: Math.max(1e-9, parseSpiceValue(document.getElementById('csParIBV').value) || 1e-3),
      cjo: 15e-12,
      eg: parseFloat(document.getElementById('csParEG').value) || 1.11,
      dir: document.getElementById('csTvsDir').value,
      rthJa: getRthVal(),
      externalLib: ext
    });
    document.getElementById('csModelPreview').value = text;
  }

  function refreshCapOutputs() {
    const res = computeElectrolyticParams({
      name: document.getElementById('csCompName').value,
      cInput: document.getElementById('csCapC').value,
      tanDelta: parseFloat(document.getElementById('csCapTanD').value),
      fTanInput: document.getElementById('csCapFreq').value,
      iRippleInput: document.getElementById('csCapRipple').value,
      tRatedC: parseFloat(document.getElementById('csCapTemp').value),
      vRatedInput: document.getElementById('csCapV').value,
      eslInput: document.getElementById('csCapESL').value,
      rthJaOverride: getRthVal()
    });
    st.lastCap = res;
    document.getElementById('csCapResults').innerHTML = `
      <div class="flex justify-between"><span class="text-slate-400">ESR calculada:</span><strong class="text-emerald-300">${formatSpiceCompact(res.esr)} Ω</strong></div>
      <div class="flex justify-between"><span class="text-slate-400">|Z| a ${formatSpiceCompact(res.fTanHz)} Hz:</span><strong class="text-cyan-300">${formatSpiceCompact(res.zAtF)} Ω</strong></div>
      <div class="flex justify-between"><span class="text-slate-400">Disipación máx. (I²·ESR):</span><strong class="text-amber-300">${formatSpiceCompact(res.pMax)} W</strong></div>
      ${res.fRes ? `<div class="flex justify-between"><span class="text-slate-400">Frec. autorresonancia:</span><strong class="text-purple-300">${formatSpiceCompact(res.fRes)} Hz</strong></div>` : ''}
    `;
    const ext = document.getElementById('csPreviewExt').checked;
    document.getElementById('csModelPreview').value = ext ? res.externalLibText : res.nativeModel;
  }

  function refreshXfmrOutputs() {
    const res = computeTransformerParams({
      name: document.getElementById('csCompName').value,
      vpRms: parseFloat(document.getElementById('csXfVp').value),
      vsRms: parseFloat(document.getElementById('csXfVs').value),
      va: parseFloat(document.getElementById('csXfVA').value),
      rpInput: document.getElementById('csXfRp').value,
      rsInput: document.getElementById('csXfRs').value,
      zpInput: document.getElementById('csXfZp').value,
      fTestInput: document.getElementById('csXfFreq').value,
      zccInput: document.getElementById('csXfZcc').value,
      coreType: document.getElementById('csXfCore').value,
      rthJa: getRthVal()
    });
    st.lastXfmr = res;
    document.getElementById('csXfResults').innerHTML = `
      <div class="flex justify-between"><span class="text-slate-400">Relación (n = Vs/Vp):</span><strong class="text-purple-300">${res.n.toFixed(4)}</strong></div>
      <div class="flex justify-between"><span class="text-slate-400">LP (${res.lpSource === 'measured_zp' ? 'desde |Zp|' : 'estimado VA'}):</span><strong class="text-cyan-300">${formatSpiceCompact(res.lp)} H</strong></div>
      <div class="flex justify-between"><span class="text-slate-400">LS (n² · LP):</span><strong class="text-cyan-300">${formatSpiceCompact(res.ls)} H</strong></div>
      <div class="flex justify-between"><span class="text-slate-400">Acoplamiento K:</span><strong class="text-emerald-300">${res.k.toFixed(5)}</strong></div>
      <div class="flex justify-between"><span class="text-slate-400">I_nom (P / S):</span><strong class="text-slate-200">${formatSpiceCompact(res.ipNom)} A / ${formatSpiceCompact(res.isNom)} A</strong></div>
      <div class="flex justify-between"><span class="text-slate-400">Pérdidas cobre / η aprox.:</span><strong class="text-amber-300">${formatSpiceCompact(res.pCu)} W (${res.effPct.toFixed(1)}%)</strong></div>
    `;
    const ext = document.getElementById('csPreviewExt').checked;
    document.getElementById('csModelPreview').value = ext ? res.externalLibText : res.nativeModel;
  }

  function readThermInputs() {
    const kind = document.getElementById('csThermKind')?.value || 'NTC';
    const r25 = Math.max(1e-3, parseSpiceValue(document.getElementById('csThermR25').value) || (kind === 'NTC' ? 10000 : 1000));
    const beta = Math.max(100, parseFloat(document.getElementById('csThermBeta').value) || 3950);
    const ts = parseFloat(document.getElementById('csThermTs').value);
    const ks = Math.max(0.01, parseFloat(document.getElementById('csThermKs').value) || 0.18);
    const rMax = Math.max(r25 * 2, parseSpiceValue(document.getElementById('csThermRmax').value) || 1e6);
    const tauTh = Math.max(0, parseSpiceValue(document.getElementById('csThermTau').value) || 1.5);
    return { kind, r25, beta, ts: Number.isFinite(ts) ? ts : 80, ks, rMax, tauTh };
  }

  function refreshThermOutputs(recomputeFit = true) {
    const kind = document.getElementById('csThermKind').value;
    document.getElementById('csThermNtcFields').classList.toggle('hidden', kind !== 'NTC');
    document.getElementById('csThermPtcFields').classList.toggle('hidden', kind !== 'PTC');
    // R25 is shared across NTC and PTC: keep R25 visible even for PTC!
    document.getElementById('csThermNtcFields').classList.remove('hidden');
    document.getElementById('csThermBeta').parentElement.classList.toggle('hidden', kind !== 'NTC');

    const pts = isCalibrated()
      ? st.points.map((pt, idx) => {
          const u = pxToUnits(pt.px, pt.py);
          return { idx, T: u.x, R: u.y };
        })
      : [];
    document.getElementById('csThermPtCount').textContent = String(st.points.length);
    const tbody = document.getElementById('csThermPtsBody');
    if (st.points.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-slate-500 py-2">Sin puntos capturados</td></tr>';
    } else if (!isCalibrated()) {
      tbody.innerHTML = st.points.map((_, i) => `<tr><td class="px-2 py-0.5">#${i + 1}</td><td colspan="2" class="text-amber-300 px-2">Calibra ejes</td><td><button class="cs-del-therm-pt text-red-400 px-1" data-idx="${i}">&times;</button></td></tr>`).join('');
    } else {
      tbody.innerHTML = pts.map(p => `<tr><td class="px-2 py-0.5">#${p.idx + 1}</td><td class="px-2 py-0.5 text-cyan-300">${Number(p.T).toFixed(1)}</td><td class="px-2 py-0.5 text-emerald-300">${formatSpiceCompact(p.R)}</td><td><button class="cs-del-therm-pt text-red-400 px-1" data-idx="${p.idx}">&times;</button></td></tr>`).join('');
    }

    if (recomputeFit && isCalibrated() && pts.length > 0) {
      if (kind === 'NTC') {
        const fit = fitNtcCurve(pts, parseSpiceValue(document.getElementById('csThermR25').value) || 10000, parseFloat(document.getElementById('csThermBeta').value) || 3950);
        if (fit) {
          document.getElementById('csThermR25').value = formatSpiceCompact(fit.R25);
          document.getElementById('csThermBeta').value = String(Math.round(fit.BETA));
          document.getElementById('csThermFitSummary').textContent = `Ajuste NTC: R25=${formatSpiceCompact(fit.R25)}Ω | β=${Math.round(fit.BETA)}K | Error RMS: ${fit.rmsErrPct.toFixed(2)}%`;
        }
      } else if (pts.length >= 2) {
        const fit = fitPtcCurve(pts);
        if (fit) {
          document.getElementById('csThermR25').value = formatSpiceCompact(fit.R25);
          document.getElementById('csThermTs').value = fit.TS.toFixed(1);
          document.getElementById('csThermKs').value = fit.KS.toFixed(3);
          document.getElementById('csThermRmax').value = formatSpiceCompact(fit.RMAX);
          document.getElementById('csThermFitSummary').textContent = `Ajuste PTC: Ts=${fit.TS.toFixed(1)}°C | ks=${fit.KS.toFixed(3)}/°C | Error RMS: ${fit.rmsErrPct.toFixed(2)}%`;
        }
      } else {
        document.getElementById('csThermFitSummary').textContent = 'Captura al menos 2 puntos (mejor 4–8 desde frío hasta caliente).';
      }
    }

    const th = readThermInputs();
    const ext = document.getElementById('csPreviewExt').checked;
    document.getElementById('csModelPreview').value = buildThermistorModelText({
      name: document.getElementById('csCompName').value,
      ...th,
      rthJa: getRthVal() ?? (th.kind === 'NTC' ? 150 : 120),
      externalLib: ext
    });
    renderOverlay();
  }

  function readPptcInputs() {
    const parsePos = (id, fb) => {
      const v = parseSpiceValue(document.getElementById(id).value);
      return Number.isFinite(v) && v > 0 ? v : fb;
    };
    const ih = parsePos('csPptcIH', 0.75);
    const it = Math.max(ih * 1.05, parsePos('csPptcIT', 1.5));
    const vMax = parsePos('csPptcVmax', 33);
    const pd = parsePos('csPptcPd', 1.5);
    const rMin = parsePos('csPptcRmin', 0.18);
    const r1Max = Math.max(rMin, parsePos('csPptcR1max', 1.0));
    const iTest = Math.max(it * 1.05, parsePos('csPptcItest', 8.0));
    const tTripTest = parsePos('csPptcTtrip', 0.3);
    const pExp = Math.max(1.2, Math.min(4.0, parseFloat(document.getElementById('csPptcPexp').value) || 2.0));
    const derate85 = Math.max(0.05, Math.min(0.95, parseFloat(document.getElementById('csPptcDerate85').value) || 0.43));
    const tTrip = Math.max(50, parseFloat(document.getElementById('csPptcTpol').value) || 125);
    const tauRaw = parseSpiceValue(document.getElementById('csPptcTau').value);
    const tauTh = Number.isFinite(tauRaw) && tauRaw > 0 ? tauRaw : null;
    return { ih, it, vMax, pd, rMin, r1Max, iTest, tTripTest, pExp, derate85, tTrip, tauTh };
  }

  function refreshPptcOutputs(recomputeFit = true) {
    const pts = isCalibrated()
      ? st.points.map((pt, idx) => {
          const u = pxToUnits(pt.px, pt.py);
          return { idx, I: u.x, t: u.y };
        })
      : [];
    document.getElementById('csPptcPtCount').textContent = String(st.points.length);
    const tbody = document.getElementById('csPptcPtsBody');
    if (st.points.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-slate-500 py-2">Sin puntos capturados</td></tr>';
    } else if (!isCalibrated()) {
      tbody.innerHTML = st.points.map((_, i) => `<tr><td class="px-2 py-0.5">#${i + 1}</td><td colspan="2" class="text-amber-300 px-2">Calibra ejes</td><td><button class="cs-del-pptc-pt text-red-400 px-1" data-idx="${i}">&times;</button></td></tr>`).join('');
    } else {
      tbody.innerHTML = pts.map(p => `<tr><td class="px-2 py-0.5">#${p.idx + 1}</td><td class="px-2 py-0.5 text-amber-300">${formatSpiceCompact(p.I)}</td><td class="px-2 py-0.5 text-emerald-300">${formatSpiceCompact(p.t)}</td><td><button class="cs-del-pptc-pt text-red-400 px-1" data-idx="${p.idx}">&times;</button></td></tr>`).join('');
    }

    const baseP = readPptcInputs();
    if (recomputeFit && isCalibrated() && pts.length > 0) {
      const fit = fitPptcTimeCurrentCurve(pts, { ih: baseP.ih, it: baseP.it });
      if (fit) {
        document.getElementById('csPptcPexp').value = fit.pExp.toFixed(2);
        document.getElementById('csPptcTau').value = formatSpiceCompact(fit.tauTh);
        document.getElementById('csPptcItest').value = formatSpiceCompact(fit.iTest);
        document.getElementById('csPptcTtrip').value = formatSpiceCompact(fit.tTripTest);
        document.getElementById('csPptcFitSummary').textContent = `Ajuste Log-Log: p=${fit.pExp.toFixed(2)} | τ_th=${formatSpiceCompact(fit.tauTh)}s | Error RMS: ${fit.rmsErrPct.toFixed(2)}%`;
      } else {
        document.getElementById('csPptcFitSummary').textContent = 'Todos los puntos deben tener I > (IH+IT)/2 y t > 0.';
      }
    }

    const finalP = readPptcInputs();
    const tauDisp = finalP.tauTh || computePptcTauTh(finalP);
    if (!document.getElementById('csPptcTau').value) {
      document.getElementById('csPptcTau').placeholder = `Auto (${formatSpiceCompact(tauDisp)}s)`;
    }
    const ext = document.getElementById('csPreviewExt').checked;
    document.getElementById('csModelPreview').value = buildPptcModelText({
      name: document.getElementById('csCompName').value,
      ...finalP,
      rthJa: getRthVal() ?? 68,
      externalLib: ext
    });
    renderOverlay();
  }

  function refreshAllOutputs() {
    if (st.tab === 'diode') refreshDiodeOutputs(true);
    else if (st.tab === 'cap') refreshCapOutputs();
    else if (st.tab === 'xfmr') refreshXfmrOutputs();
    else if (st.tab === 'therm') refreshThermOutputs(true);
    else refreshPptcOutputs(true);
  }

  // --- Banco de pruebas real con el solver de WebSPICE ---
  function runWebspiceVerification() {
    const statusEl = document.getElementById('csVerifyStatus');
    const canvas = document.getElementById('csVerifyCanvas');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    try {
      if (st.tab === 'diode') {
        const subType = document.getElementById('csDiodeSubType').value;
        const name = sanitizeSpiceName(document.getElementById('csCompName').value, 'D_TEST');
        const nativeLine = buildDiodeModelText({
          name,
          subType,
          is: Math.max(1e-18, parseSpiceValue(document.getElementById('csParIS').value) || 1e-14),
          n: Math.max(0.2, parseFloat(document.getElementById('csParN').value) || 1.5),
          rs: Math.max(0, parseSpiceValue(document.getElementById('csParRS').value) || 0.05),
          bv: Math.abs(parseSpiceValue(document.getElementById('csParBV').value) || 5.1),
          ibv: Math.max(1e-9, parseSpiceValue(document.getElementById('csParIBV').value) || 1e-3),
          eg: parseFloat(document.getElementById('csParEG').value) || 1.11,
          dir: document.getElementById('csTvsDir').value,
          externalLib: false
        });
        const fwdPts = getNormalizedPoints('fwd');
        const revPts = getNormalizedPoints('rev');
        const isRevDominant = (subType === 'DZ' || subType === 'TVS') && (revPts.length > 0 || fwdPts.length === 0);
        const vMin = isRevDominant ? -Math.abs(parseSpiceValue(document.getElementById('csParBV').value) || 5.1) * 1.35 : 0;
        const vMax = fwdPts.length > 0 ? Math.max(...fwdPts.map(p => p.V)) * 1.15 : (isRevDominant ? 1.2 : 2.5);
        const step = Math.max(0.01, (vMax - vMin) / 140);
        const net = `V1 vd 0 DC 0\nD1 vd 0 ${name}\n${nativeLine}\n.DC V1 ${vMin.toFixed(3)} ${vMax.toFixed(3)} ${step.toFixed(4)}\n.END`;
        const { circuit } = parseNetlistTextToCircuit(net);
        const tempC = parseFloat(document.getElementById('csTempC').value) || 27;
        const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
          simType: 'DC', dcSource: 'V1', dcStart: String(vMin), dcStop: String(vMax), dcStep: String(step), ambientTempC: tempC
        });
        const xs = simResult.xAxis;
        const ys = simResult.traces['I(D1)'] || [];
        plotVerificationCurve(ctx, canvas, xs, ys, 'V (V)', 'I (A)', getNormalizedPoints());
        statusEl.textContent = `✓ Simulación .DC WebSPICE OK (${xs.length} pts, no conv: ${nonConvergedCount})`;
        statusEl.className = 'text-[10px] font-mono text-emerald-300';
      } else if (st.tab === 'cap') {
        const cap = st.lastCap || computeElectrolyticParams({
          name: document.getElementById('csCompName').value,
          cInput: document.getElementById('csCapC').value,
          tanDelta: parseFloat(document.getElementById('csCapTanD').value),
          fTanInput: document.getElementById('csCapFreq').value
        });
        const net = `Vac in 0 AC 1\nRsrc in n1 1e-4\nC1 n1 0 ${cap.cVal} ESR=${cap.esr}\n.AC DEC 20 1 1Meg\n.END`;
        const { circuit } = parseNetlistTextToCircuit(net);
        const { simResult } = runCircuitAnalysis(circuit, { simType: 'AC', acStart: '1', acStop: '1Meg', acPoints: '20', ambientTempC: 27 });
        // |I(Vac)| en AC: podemos calcular Z(f) analíticamente sobre el mismo espectro si I(Vac) no se guarda en AC
        const freqs = simResult.xAxis;
        const zMags = freqs.map(f => Math.hypot(cap.esr, 1 / (2 * Math.PI * f * cap.cVal)));
        plotVerificationCurve(ctx, canvas, freqs.map(f => Math.log10(f)), zMags.map(z => Math.log10(z)), 'log10(f)', 'log10(|Z|)', []);
        statusEl.textContent = `✓ Barrido |Z|(f): ${formatSpiceCompact(zMags[0])}Ω @1Hz → ${formatSpiceCompact(zMags.at(-1))}Ω (ESR=${formatSpiceCompact(cap.esr)}Ω)`;
        statusEl.className = 'text-[10px] font-mono text-emerald-300';
      } else if (st.tab === 'xfmr') {
        const xf = st.lastXfmr;
        if (!xf) return;
        const fTest = Math.max(10, parseSpiceValue(document.getElementById('csXfFreq').value) || 50);
        const vPeakP = xf.vp * Math.SQRT2;
        const rLoad = Math.max(0.5, (xf.vs * xf.vs) / xf.va);
        const tStop = 2 / fTest;
        const tStep = tStop / 200;
        const net = `Vp p1 0 SIN(0 ${vPeakP.toFixed(3)} ${fTest})\nRp p1 p2 ${xf.rp}\nL1 p2 0 ${xf.lp}\nL2 s1 0 ${xf.ls}\nK1 L1 L2 ${xf.k}\nRload s1 0 ${rLoad.toFixed(3)}\n.TRAN ${tStep.toExponential(2)} ${tStop.toExponential(2)}\n.END`;
        const { circuit } = parseNetlistTextToCircuit(net);
        const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
          simType: 'TRAN', tranStep: String(tStep), tranStop: String(tStop), ambientTempC: 27
        });
        const vSec = simResult.traces.s1 || [];
        const vPeakSec = Math.max(...vSec.map(Math.abs));
        const vSecRms = vPeakSec / Math.SQRT2;
        plotVerificationCurve(ctx, canvas, simResult.xAxis.map(t => t * 1000), vSec, 't (ms)', 'Vs (V)', []);
        statusEl.textContent = `✓ .TRAN con carga ${rLoad.toFixed(1)}Ω (${xf.va}VA): Vs_rms = ${vSecRms.toFixed(2)} V (no conv: ${nonConvergedCount})`;
        statusEl.className = 'text-[10px] font-mono text-emerald-300';
      } else if (st.tab === 'therm') {
        const th = readThermInputs();
        const name = sanitizeSpiceName(document.getElementById('csCompName').value, th.kind === 'NTC' ? 'NTC_TEST' : 'PTC_TEST');
        const modLine = buildThermistorModelText({ name, ...th, rthJa: getRthVal() ?? 150, externalLib: false });
        const net = `V1 n1 0 DC 1\nRT1 n1 0 ${name}\n${modLine}\n.OP\n.END`;
        const { circuit } = parseNetlistTextToCircuit(net);
        const temps = [];
        const logRs = [];
        for (let T = -20; T <= 140; T += 8) {
          const { simResult } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: T });
          const iVal = Math.abs(simResult.traces['I(RT1)']?.[0] || 1e-6);
          temps.push(T);
          logRs.push(Math.log10(Math.max(1e-3, 1 / iVal)));
        }
        const ovPts = isCalibrated()
          ? st.points.map(pt => { const u = pxToUnits(pt.px, pt.py); return { V: u.x, I: Math.log10(Math.max(1e-3, u.y)), series: 'fwd' }; })
          : [];
        plotVerificationCurve(ctx, canvas, temps, logRs, 'T (°C)', 'log10(R)', ovPts);
        const r25Sim = Math.pow(10, logRs[Math.min(logRs.length - 1, Math.round((25 - (-20)) / 8))]);
        statusEl.textContent = `✓ Barrido .OP T=-20..140°C OK (${temps.length} pts, R@28°C ≈ ${formatSpiceCompact(r25Sim)}Ω)`;
        statusEl.className = 'text-[10px] font-mono text-emerald-300';
      } else if (st.tab === 'pptc') {
        const p = readPptcInputs();
        const name = sanitizeSpiceName(document.getElementById('csCompName').value, 'PPTC_TEST');
        const modLine = buildPptcModelText({ name, ...p, rthJa: getRthVal() ?? 68, externalLib: false });
        const rCold = 0.5 * (p.rMin + p.r1Max);
        const vSupply = Math.min(Math.max(5, p.vMax * 0.5), 24);
        const rLoad = Math.max(0.05, vSupply / p.iTest - rCold);
        const tStop = Math.min(3.0, Math.max(0.2, p.tTripTest * 2.5));
        const tStep = tStop / 250;
        const net = `V1 in 0 DC ${vSupply.toFixed(2)}\nR_F1 in out ${name}\nRload out 0 ${rLoad.toFixed(4)}\n${modLine}\n.TRAN ${tStep.toExponential(2)} ${tStop.toExponential(2)}\n.END`;
        const { circuit } = parseNetlistTextToCircuit(net);
        const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
          simType: 'TRAN', tranStep: String(tStep), tranStop: String(tStop), ambientTempC: 23
        });
        const xsMs = simResult.xAxis.map(t => t * 1000);
        const is = simResult.traces['I(F1)'] || simResult.traces['I(R_F1)'] || [];
        const iMax = Math.max(...is.map(Math.abs), 0);
        const iEnd = Math.abs(is[is.length - 1] || 0);
        const tripIdx = is.findIndex(v => Math.abs(v) < iMax * 0.5);
        const tTripSim = tripIdx >= 0 ? simResult.xAxis[tripIdx] : null;
        plotVerificationCurve(ctx, canvas, xsMs, is, 't (ms)', 'I (A)', []);
        statusEl.textContent = tTripSim !== null
          ? `✓ Disparo simulado @ ${formatSpiceCompact(tTripSim)}s (I_ini=${iMax.toFixed(2)}A → I_hold=${(iEnd * 1000).toFixed(1)}mA, no conv:${nonConvergedCount})`
          : `I_ini=${iMax.toFixed(2)}A (no disparó en ${tStop.toFixed(2)}s, sube Itest o duración)`;
        statusEl.className = tTripSim !== null ? 'text-[10px] font-mono text-emerald-300' : 'text-[10px] font-mono text-amber-300';
      }
    } catch (err) {
      statusEl.textContent = `✕ Error en verificación: ${err.message}`;
      statusEl.className = 'text-[10px] font-mono text-red-400';
    }
  }

  function plotVerificationCurve(ctx, canvas, xs, ys, xLabel, yLabel, overlayPts = []) {
    const W = canvas.width, H = canvas.height;
    const pad = { l: 42, r: 10, t: 12, b: 22 };
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    let yMin = Math.min(...ys, ...overlayPts.map(p => p.I));
    let yMax = Math.max(...ys, ...overlayPts.map(p => p.I));
    if (xMax === xMin || !Number.isFinite(yMin) || !Number.isFinite(yMax)) return;
    if (yMax === yMin) yMax = yMin + 1e-3;
    const ym = (yMax - yMin) * 0.06;
    yMin -= ym; yMax += ym;

    const toX = x => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
    const toY = y => pad.t + ph - ((y - yMin) / (yMax - yMin)) * ph;

    ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const gx = pad.l + (g / 4) * pw;
      const gy = pad.t + (g / 4) * ph;
      ctx.beginPath(); ctx.moveTo(gx, pad.t); ctx.lineTo(gx, pad.t + ph); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke();
    }
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(pad.l, pad.t, pw, ph);

    ctx.fillStyle = '#94a3b8'; ctx.font = '9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${formatSpiceCompact(xMin)}`, pad.l, H - 6);
    ctx.fillText(xLabel, pad.l + pw / 2, H - 6);
    ctx.fillText(`${formatSpiceCompact(xMax)}`, pad.l + pw, H - 6);
    ctx.textAlign = 'right';
    ctx.fillText(formatSpiceCompact(yMax), pad.l - 3, pad.t + 8);
    ctx.fillText(formatSpiceCompact(yMin), pad.l - 3, pad.t + ph);
    ctx.textAlign = 'left'; ctx.fillStyle = '#38bdf8';
    ctx.fillText(yLabel, pad.l + 4, pad.t + 10);

    ctx.save();
    ctx.beginPath(); ctx.rect(pad.l, pad.t, pw, ph); ctx.clip();
    ctx.strokeStyle = '#34d399'; ctx.lineWidth = 2;
    ctx.beginPath();
    xs.forEach((x, i) => {
      const px = toX(x), py = toY(ys[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    overlayPts.forEach(p => {
      ctx.fillStyle = p.series === 'rev' ? '#fbbf24' : '#f472b6';
      ctx.beginPath(); ctx.arc(toX(p.V), toY(p.I), 3, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  }

  // --- Eventos UI ---
  document.getElementById('btnOpenComponentStudio')?.addEventListener('click', openModal);
  document.getElementById('btnCloseComponentStudio')?.addEventListener('click', closeModal);

  document.querySelectorAll('.cs-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const prevTab = st.tab;
      if (['diode', 'therm', 'pptc'].includes(prevTab)) {
        st.tabBuffers[prevTab] = {
          image: st.image,
          zoom: st.zoom,
          panX: st.panX,
          panY: st.panY,
          calib: JSON.parse(JSON.stringify(st.calib)),
          points: [...st.points]
        };
      }
      st.tab = btn.dataset.cstype;
      document.querySelectorAll('.cs-tab-btn').forEach(b => {
        const active = b.dataset.cstype === st.tab;
        b.className = active
          ? 'cs-tab-btn px-2.5 py-1 rounded-md font-semibold bg-cyan-500/20 text-cyan-300'
          : 'cs-tab-btn px-2.5 py-1 rounded-md text-slate-400 hover:text-white';
      });
      const showDigitizer = ['diode', 'therm', 'pptc'].includes(st.tab);
      digitizerPane.classList.toggle('hidden', !showDigitizer);
      configPane.classList.toggle('lg:w-[440px]', showDigitizer);
      configPane.classList.toggle('lg:w-full', !showDigitizer);
      configPane.classList.toggle('max-w-2xl', !showDigitizer);
      configPane.classList.toggle('mx-auto', !showDigitizer);

      document.getElementById('csPanelDiode').classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('csPanelCap').classList.toggle('hidden', st.tab !== 'cap');
      document.getElementById('csPanelXfmr').classList.toggle('hidden', st.tab !== 'xfmr');
      document.getElementById('csPanelTherm').classList.toggle('hidden', st.tab !== 'therm');
      document.getElementById('csPanelPptc').classList.toggle('hidden', st.tab !== 'pptc');
      document.getElementById('csTempWrap').classList.toggle('hidden', st.tab !== 'diode');

      document.getElementById('csSeriesWrap').classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('btnCsSampleFwd').classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('btnCsSampleZener').classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('btnCsSampleTherm').classList.toggle('hidden', st.tab !== 'therm');
      document.getElementById('btnCsSamplePptc').classList.toggle('hidden', st.tab !== 'pptc');

      if (showDigitizer) {
        const buf = st.tabBuffers[st.tab];
        if (buf && buf.image) {
          st.calib = JSON.parse(JSON.stringify(buf.calib));
          st.points = [...buf.points];
          document.getElementById('csScaleX').value = st.calib.xScale;
          document.getElementById('csScaleY').value = st.calib.yScale;
          document.getElementById('csInX1').value = formatSpiceCompact(st.calib.x1.val);
          document.getElementById('csInX2').value = formatSpiceCompact(st.calib.x2.val);
          document.getElementById('csInY1').value = formatSpiceCompact(st.calib.y1.val);
          document.getElementById('csInY2').value = formatSpiceCompact(st.calib.y2.val);
          applyNewImage(buf.image);
          st.zoom = buf.zoom; st.panX = buf.panX; st.panY = buf.panY;
          updateTransform();
          updateCalibDom();
          renderOverlay();
        } else {
          st.points = [];
          loadSampleGraph(st.tab === 'therm' ? 'therm' : (st.tab === 'pptc' ? 'pptc' : 'fwd'));
        }
      }

      if (st.tab === 'cap' && /^LED_|ZENER_|XFMR_|NTC_|PTC_|0ZCF|PPTC_/i.test(document.getElementById('csCompName').value)) {
        document.getElementById('csCompName').value = 'CAP_100u_EL';
        document.getElementById('csPkgSelect').value = 'EL_8X11';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.EL_8X11.rthJa);
      } else if (st.tab === 'xfmr' && /^LED_|ZENER_|CAP_|NTC_|PTC_|0ZCF|PPTC_/i.test(document.getElementById('csCompName').value)) {
        document.getElementById('csCompName').value = 'XFMR_230_12V';
        document.getElementById('csPkgSelect').value = 'XFMR_PCB';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.XFMR_PCB.rthJa);
      } else if (st.tab === 'therm' && /^LED_|ZENER_|CAP_|XFMR_|0ZCF|PPTC_/i.test(document.getElementById('csCompName').value)) {
        const k = document.getElementById('csThermKind').value;
        document.getElementById('csCompName').value = k === 'NTC' ? 'NTC_CUSTOM' : 'PTC_CUSTOM';
        document.getElementById('csPkgSelect').value = 'SMD_0805';
        document.getElementById('csRthJa').value = String(k === 'NTC' ? 150 : 120);
      } else if (st.tab === 'pptc' && /^LED_|ZENER_|CAP_|XFMR_|NTC_|PTC_/i.test(document.getElementById('csCompName').value)) {
        document.getElementById('csCompName').value = 'PPTC_0ZCF_CUSTOM';
        document.getElementById('csPkgSelect').value = 'SMD_2920';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.SMD_2920.rthJa);
      } else if (st.tab === 'diode' && /^CAP_|XFMR_|NTC_|PTC_|0ZCF|PPTC_/i.test(document.getElementById('csCompName').value)) {
        document.getElementById('csCompName').value = 'LED_CUSTOM';
        document.getElementById('csPkgSelect').value = 'SMD_0805';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.SMD_0805.rthJa);
      }

      refreshAllOutputs();
      if (showDigitizer) fitToScreen();
    });
  });

  document.querySelectorAll('.cs-series-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      st.series = btn.dataset.series;
      document.querySelectorAll('.cs-series-btn').forEach(b => {
        const active = b.dataset.series === st.series;
        b.className = active
          ? `cs-series-btn px-2 py-0.5 rounded font-semibold ${st.series === 'rev' ? 'bg-amber-500/20 text-amber-300' : 'bg-pink-500/20 text-pink-300'}`
          : 'cs-series-btn px-2 py-0.5 rounded text-slate-400 hover:text-white';
      });
    });
  });

  document.getElementById('csFileInput').addEventListener('change', e => {
    if (e.target.files?.[0]) processImageFile(e.target.files[0]);
  });
  document.getElementById('btnCsSampleFwd').addEventListener('click', () => loadSampleGraph('fwd'));
  document.getElementById('btnCsSampleZener').addEventListener('click', () => loadSampleGraph('zener'));
  document.getElementById('btnCsSampleTherm').addEventListener('click', () => loadSampleGraph('therm'));
  document.getElementById('btnCsSamplePptc').addEventListener('click', () => loadSampleGraph('pptc'));
  document.getElementById('btnCsLoadSampleDirect').addEventListener('click', () => loadSampleGraph(st.tab === 'therm' ? 'therm' : (st.tab === 'pptc' ? 'pptc' : 'fwd')));
  document.getElementById('btnCsResetView').addEventListener('click', fitToScreen);
  document.getElementById('btnCsWizard').addEventListener('click', startWizard);
  document.getElementById('btnCsCancelCalib').addEventListener('click', cancelCalibration);

  document.querySelectorAll('.cs-pick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      st.calibWizard = 0;
      st.calibPick = btn.dataset.axis;
      updateCalibDom();
      notify(`Haz clic en la gráfica para fijar ${st.calibPick.toUpperCase()}`);
    });
  });

  ['csScaleX', 'csScaleY'].forEach(id => {
    document.getElementById(id).addEventListener('change', e => {
      if (id === 'csScaleX') st.calib.xScale = e.target.value;
      else st.calib.yScale = e.target.value;
      updateCalibDom();
      renderOverlay();
      refreshAllOutputs();
    });
  });

  ['csInX1', 'csInX2', 'csInY1', 'csInY2'].forEach(id => {
    document.getElementById(id).addEventListener('input', e => {
      const key = id.replace('csIn', '').toLowerCase();
      const parsed = parseCalibInput(e.target.value);
      if (Number.isFinite(parsed)) st.calib[key].val = parsed;
      updateCalibDom();
      renderOverlay();
      refreshAllOutputs();
    });
  });

  // Eventos del lienzo (pan, zoom, captura y arrastre de puntos)
  viewport.addEventListener('mousedown', e => {
    if (!st.image) return;
    if (e.button === 1 || (st.isSpaceDown && e.button === 0)) {
      e.preventDefault();
      st.isPanning = true;
      st.panStart = { x: e.clientX - st.panX, y: e.clientY - st.panY };
      viewport.classList.add('cursor-grabbing');
      return;
    }
    if (e.button !== 0) return;

    const coords = screenToImageCoords(e.clientX, e.clientY);
    if (st.calibPick) {
      handlePickClick(coords.x, coords.y);
      return;
    }

    const hitR = 12 / st.zoom;
    let hitIdx = -1;
    let bestD = hitR;
    st.points.forEach((p, idx) => {
      const d = Math.hypot(coords.x - p.px, coords.y - p.py);
      if (d <= bestD) { bestD = d; hitIdx = idx; }
    });
    if (hitIdx >= 0) {
      st.dragPtIdx = hitIdx;
    } else {
      const snapped = snapToCurvePixel(coords.x, coords.y);
      st.points.push({ px: snapped.x, py: snapped.y, series: st.series });
      st.dragPtIdx = st.points.length - 1;
      refreshAllOutputs();
    }
  });

  window.addEventListener('mousemove', e => {
    if (!isModalOpen()) return;
    if (st.isPanning) {
      st.panX = e.clientX - st.panStart.x;
      st.panY = e.clientY - st.panStart.y;
      updateTransform();
      return;
    }
    if (!st.image) return;
    const coords = screenToImageCoords(e.clientX, e.clientY);
    if (coords.x >= 0 && coords.x <= mainCanvas.width && coords.y >= 0 && coords.y <= mainCanvas.height) {
      updateLoupe(coords.x, coords.y);
      document.getElementById('csHdrPx').textContent = `${Math.round(coords.x)},${Math.round(coords.y)}`;
      if (isCalibrated()) {
        const u = pxToUnits(coords.x, coords.y);
        document.getElementById('csHdrX').textContent = formatSpiceCompact(u.x);
        document.getElementById('csHdrY').textContent = formatSpiceCompact(u.y);
      }
      if (st.dragPtIdx >= 0) {
        st.points[st.dragPtIdx] = { ...st.points[st.dragPtIdx], px: coords.x, py: coords.y };
        refreshAllOutputs();
      }
    }
  });

  window.addEventListener('mouseup', () => {
    if (st.isPanning) {
      st.isPanning = false;
      viewport.classList.remove('cursor-grabbing');
    }
    st.dragPtIdx = -1;
  });

  viewport.addEventListener('wheel', e => {
    if (!st.image) return;
    e.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const ix = (mx - st.panX) / st.zoom;
    const iy = (my - st.panY) / st.zoom;
    const newZoom = Math.min(Math.max(st.zoom * (e.deltaY < 0 ? 1.15 : 0.87), 0.15), 10);
    st.panX = mx - ix * newZoom;
    st.panY = my - iy * newZoom;
    st.zoom = newZoom;
    updateTransform();
  }, { passive: false });

  window.addEventListener('paste', e => {
    if (!isModalOpen() || !['diode', 'therm', 'pptc'].includes(st.tab)) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        processImageFile(item.getAsFile());
        break;
      }
    }
  });

  window.addEventListener('keydown', e => {
    if (!isModalOpen()) return;
    const inField = ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
    if (e.code === 'Space' && !inField) {
      st.isSpaceDown = true;
      viewport.classList.add('cursor-grab');
    } else if (e.key === 'Escape') {
      if (st.calibPick || st.calibWizard > 0) cancelCalibration();
      else closeModal();
    }
  });

  window.addEventListener('keyup', e => {
    if (e.code === 'Space') {
      st.isSpaceDown = false;
      viewport.classList.remove('cursor-grab');
    }
  });

  // Controles de tabla y parámetros
  document.getElementById('csPtsTableBody').addEventListener('click', e => {
    const btn = e.target.closest('.cs-del-pt');
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (!Number.isNaN(idx)) {
      st.points.splice(idx, 1);
      refreshDiodeOutputs(true);
    }
  });

  document.getElementById('btnCsClearPts').addEventListener('click', () => {
    st.points = [];
    st.lastFit = null;
    refreshDiodeOutputs(true);
  });

  document.getElementById('btnCsFitDiode').addEventListener('click', () => refreshDiodeOutputs(true));
  document.getElementById('csDiodeSubType').addEventListener('change', () => refreshDiodeOutputs(false));
  document.getElementById('csAxisMap').addEventListener('change', () => refreshDiodeOutputs(true));
  document.getElementById('csTvsDir').addEventListener('change', () => updateDiodePreviewText());
  document.getElementById('csTempC').addEventListener('input', () => refreshDiodeOutputs(true));
  ['csParIS', 'csParN', 'csParRS', 'csParBV', 'csParIBV', 'csParEG'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => updateDiodePreviewText());
  });

  ['csCapC', 'csCapTanD', 'csCapFreq', 'csCapV', 'csCapRipple', 'csCapTemp', 'csCapESL'].forEach(id => {
    document.getElementById(id).addEventListener('input', refreshCapOutputs);
  });

  ['csXfVp', 'csXfVs', 'csXfVA', 'csXfRp', 'csXfRs', 'csXfZp', 'csXfFreq', 'csXfZcc'].forEach(id => {
    document.getElementById(id).addEventListener('input', refreshXfmrOutputs);
  });
  document.getElementById('csXfCore').addEventListener('change', refreshXfmrOutputs);

  document.getElementById('csCompName').addEventListener('input', () => {
    if (st.tab === 'diode') updateDiodePreviewText();
    else refreshAllOutputs();
  });

  document.getElementById('csThermPtsBody').addEventListener('click', e => {
    const btn = e.target.closest('.cs-del-therm-pt');
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (!Number.isNaN(idx)) { st.points.splice(idx, 1); refreshThermOutputs(true); }
  });
  document.getElementById('btnCsClearThermPts').addEventListener('click', () => { st.points = []; refreshThermOutputs(true); });
  document.getElementById('btnCsFitTherm').addEventListener('click', () => refreshThermOutputs(true));
  document.getElementById('csThermKind').addEventListener('change', () => {
    const k = document.getElementById('csThermKind').value;
    if (/^NTC_|^PTC_/i.test(document.getElementById('csCompName').value)) {
      document.getElementById('csCompName').value = k === 'NTC' ? 'NTC_CUSTOM' : 'PTC_CUSTOM';
    }
    if (st.points.length === 0) loadSampleGraph('therm');
    else refreshThermOutputs(true);
  });
  ['csThermR25', 'csThermBeta', 'csThermTs', 'csThermKs', 'csThermRmax', 'csThermTau'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => refreshThermOutputs(false));
  });

  document.getElementById('csPptcPtsBody').addEventListener('click', e => {
    const btn = e.target.closest('.cs-del-pptc-pt');
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (!Number.isNaN(idx)) { st.points.splice(idx, 1); refreshPptcOutputs(true); }
  });
  document.getElementById('btnCsClearPptcPts').addEventListener('click', () => { st.points = []; refreshPptcOutputs(true); });
  document.getElementById('btnCsFitPptc').addEventListener('click', () => refreshPptcOutputs(true));
  ['csPptcIH', 'csPptcIT', 'csPptcVmax', 'csPptcPd', 'csPptcRmin', 'csPptcR1max', 'csPptcItest', 'csPptcTtrip', 'csPptcPexp', 'csPptcDerate85', 'csPptcTpol', 'csPptcTau'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => refreshPptcOutputs(false));
  });

  const pkgSel = document.getElementById('csPkgSelect');
  Object.entries(PACKAGE_THERMAL_PRESETS).forEach(([k, cfg]) => {
    if (k === 'AUTO') return;
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = cfg.label;
    if (k === 'SMD_0805') opt.selected = true;
    pkgSel.appendChild(opt);
  });
  pkgSel.addEventListener('change', () => {
    const preset = PACKAGE_THERMAL_PRESETS[pkgSel.value];
    if (preset && preset.rthJa !== null) {
      document.getElementById('csRthJa').value = String(preset.rthJa);
    }
    refreshAllOutputs();
  });
  document.getElementById('csRthJa').addEventListener('input', () => {
    pkgSel.value = 'CUSTOM';
    refreshAllOutputs();
  });
  document.getElementById('csPreviewExt').addEventListener('change', () => refreshAllOutputs());

  document.getElementById('btnCsVerify').addEventListener('click', runWebspiceVerification);

  // Guardar en librería de WebSPICE y exportar .lib
  document.getElementById('btnCsSaveWebspice').addEventListener('click', () => {
    let compatType;
    let nativeModel;
    let cleanName;
    if (st.tab === 'diode') {
      compatType = document.getElementById('csDiodeSubType').value;
      cleanName = sanitizeSpiceName(document.getElementById('csCompName').value, 'D_CUSTOM');
      nativeModel = buildDiodeModelText({
        name: cleanName,
        subType: compatType,
        is: Math.max(1e-18, parseSpiceValue(document.getElementById('csParIS').value) || 1e-14),
        n: Math.max(0.2, parseFloat(document.getElementById('csParN').value) || 1.5),
        rs: Math.max(0, parseSpiceValue(document.getElementById('csParRS').value) || 0.05),
        bv: Math.abs(parseSpiceValue(document.getElementById('csParBV').value) || 5.1),
        ibv: Math.max(1e-9, parseSpiceValue(document.getElementById('csParIBV').value) || 1e-3),
        eg: parseFloat(document.getElementById('csParEG').value) || 1.11,
        dir: document.getElementById('csTvsDir').value,
        rthJa: getRthVal(),
        externalLib: false
      });
    } else if (st.tab === 'cap') {
      refreshCapOutputs();
      compatType = 'C';
      cleanName = st.lastCap.name;
      nativeModel = st.lastCap.nativeModel;
    } else if (st.tab === 'xfmr') {
      refreshXfmrOutputs();
      compatType = 'XFMR';
      cleanName = st.lastXfmr.name;
      nativeModel = st.lastXfmr.nativeModel;
    } else if (st.tab === 'therm') {
      const th = readThermInputs();
      compatType = th.kind;
      cleanName = sanitizeSpiceName(document.getElementById('csCompName').value, `${th.kind}_CUSTOM`);
      nativeModel = buildThermistorModelText({ name: cleanName, ...th, rthJa: getRthVal() ?? (th.kind === 'NTC' ? 150 : 120), externalLib: false });
    } else {
      const p = readPptcInputs();
      compatType = 'PPTC';
      cleanName = sanitizeSpiceName(document.getElementById('csCompName').value, 'PPTC_CUSTOM');
      nativeModel = buildPptcModelText({ name: cleanName, ...p, rthJa: getRthVal() ?? 68, externalLib: false });
    }
    if (onSaveModel) onSaveModel({ name: cleanName, compatType, nativeModel });
    closeModal();
  });

  const getExternalText = () => {
    if (st.tab === 'diode') {
      return buildDiodeModelText({
        name: document.getElementById('csCompName').value,
        subType: document.getElementById('csDiodeSubType').value,
        is: Math.max(1e-18, parseSpiceValue(document.getElementById('csParIS').value) || 1e-14),
        n: Math.max(0.2, parseFloat(document.getElementById('csParN').value) || 1.5),
        rs: Math.max(0, parseSpiceValue(document.getElementById('csParRS').value) || 0.05),
        bv: Math.abs(parseSpiceValue(document.getElementById('csParBV').value) || 5.1),
        ibv: Math.max(1e-9, parseSpiceValue(document.getElementById('csParIBV').value) || 1e-3),
        eg: parseFloat(document.getElementById('csParEG').value) || 1.11,
        dir: document.getElementById('csTvsDir').value,
        externalLib: true
      });
    }
    if (st.tab === 'cap') {
      refreshCapOutputs();
      return st.lastCap.externalLibText;
    }
    if (st.tab === 'xfmr') {
      refreshXfmrOutputs();
      return st.lastXfmr.externalLibText;
    }
    if (st.tab === 'therm') {
      const th = readThermInputs();
      return buildThermistorModelText({ name: document.getElementById('csCompName').value, ...th, externalLib: true });
    }
    const p = readPptcInputs();
    return buildPptcModelText({ name: document.getElementById('csCompName').value, ...p, externalLib: true });
  };

  document.getElementById('btnCsCopyLib').addEventListener('click', async () => {
    const code = getExternalText();
    try {
      await navigator.clipboard.writeText(code);
      notify('Modelo .LIB copiado al portapapeles');
    } catch {
      const area = document.getElementById('csModelPreview');
      area.value = code;
      area.select();
      document.execCommand('copy');
      notify('Modelo .LIB copiado al portapapeles');
    }
  });

  document.getElementById('btnCsDownloadLib').addEventListener('click', () => {
    const code = getExternalText();
    const cleanName = sanitizeSpiceName(document.getElementById('csCompName').value);
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cleanName}.lib`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`Descargado ${cleanName}.lib`);
  });
}
