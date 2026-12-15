// ============================================================================
// SUITE DE CREACIÓN DE COMPONENTES (DIGITALIZADOR + FICHAS TÉCNICAS + TESTBENCH)
// ============================================================================

import { parseSpiceValue } from './utils.js';
import { PACKAGE_THERMAL_PRESETS } from './components.js';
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
  computeTransformerParams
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
    tab: 'diode', // 'diode' | 'cap' | 'xfmr'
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
    lastXfmr: null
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

  function refreshAllOutputs() {
    if (st.tab === 'diode') refreshDiodeOutputs(true);
    else if (st.tab === 'cap') refreshCapOutputs();
    else refreshXfmrOutputs();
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
      } else {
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
      st.tab = btn.dataset.cstype;
      document.querySelectorAll('.cs-tab-btn').forEach(b => {
        const active = b.dataset.cstype === st.tab;
        b.className = active
          ? 'cs-tab-btn px-2.5 py-1 rounded-md font-semibold bg-cyan-500/20 text-cyan-300'
          : 'cs-tab-btn px-2.5 py-1 rounded-md text-slate-400 hover:text-white';
      });
      const showDigitizer = st.tab === 'diode';
      digitizerPane.classList.toggle('hidden', !showDigitizer);
      configPane.classList.toggle('lg:w-[440px]', showDigitizer);
      configPane.classList.toggle('lg:w-full', !showDigitizer);
      configPane.classList.toggle('max-w-2xl', !showDigitizer);
      configPane.classList.toggle('mx-auto', !showDigitizer);

      document.getElementById('csPanelDiode').classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('csPanelCap').classList.toggle('hidden', st.tab !== 'cap');
      document.getElementById('csPanelXfmr').classList.toggle('hidden', st.tab !== 'xfmr');
      document.getElementById('csTempWrap').classList.toggle('hidden', st.tab !== 'diode');

      if (st.tab === 'cap' && /^LED_|ZENER_|XFMR_/i.test(document.getElementById('csCompName').value)) {
        document.getElementById('csCompName').value = 'CAP_100u_EL';
        document.getElementById('csPkgSelect').value = 'EL_8X11';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.EL_8X11.rthJa);
      } else if (st.tab === 'xfmr' && /^LED_|ZENER_|CAP_/i.test(document.getElementById('csCompName').value)) {
        document.getElementById('csCompName').value = 'XFMR_230_12V';
        document.getElementById('csPkgSelect').value = 'XFMR_PCB';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.XFMR_PCB.rthJa);
      } else if (st.tab === 'diode' && /^CAP_|XFMR_/i.test(document.getElementById('csCompName').value)) {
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
  document.getElementById('btnCsLoadSampleDirect').addEventListener('click', () => loadSampleGraph('fwd'));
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
      refreshDiodeOutputs(true);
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
        refreshDiodeOutputs(true);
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
    if (!isModalOpen() || st.tab !== 'diode') return;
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
    else if (st.tab === 'cap') refreshCapOutputs();
    else refreshXfmrOutputs();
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
    } else {
      refreshXfmrOutputs();
      compatType = 'XFMR';
      cleanName = st.lastXfmr.name;
      nativeModel = st.lastXfmr.nativeModel;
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
    refreshXfmrOutputs();
    return st.lastXfmr.externalLibText;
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
