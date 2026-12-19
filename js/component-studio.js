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
  convertDiodeIsToTnom,
  fitReverseBreakdown,
  buildDiodeModelText,
  computeElectrolyticParams,
  computeTransformerParams,
  fitNtcCurve,
  fitPtcCurve,
  fitPptcTimeCurrentCurve,
  buildThermistorModelText,
  buildPptcModelText,
  detectSuspiciousLinearScale,
  computeMosfetKpFromRdson,
  fitMosfetTransfer,
  buildMosfetModelText,
  computeBjtIsFromPoint,
  fitBjtTransfer,
  buildBjtModelText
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
    tab: 'diode', // 'diode' | 'mosfet' | 'bjt' | 'cap' | 'xfmr' | 'therm' | 'pptc'
    image: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    isPanning: false,
    isSpaceDown: false,
    panStart: { x: 0, y: 0 },
    calibPick: null, // 'corner1' | 'corner2' | 'x1' | 'x2' | 'y1' | 'y2' | null
    calibWizard: 0,
    series: 'fwd', // 'fwd' | 'rev'
    dragPtIdx: -1,
    dragScreenStart: null,
    dragMoved: false,
    hoverImg: null, // { x, y, snappedX, snappedY, didSnap }
    simOverlay: null, // { tab, curves: [{ label, color, pts: [{x, y}] }] }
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
    bvConfirmed: true,
    diodeSeriesBuffers: { fwd: null, rev: null },
    tabBuffers: {}
  };

  const DIODE_REAL_SAMPLES = {
    mbr0530: {
      name: 'MBR0530',
      subType: 'DS',
      eg: '0.62',
      bv: '30',
      ibv: '1m',
      pkg: 'SOD_123',
      rthJa: '220',
      tempC: '25',
      fwd: {
        src: 'assets/samples/mbr0530_fwd.png',
        axisMap: 'XV_YI',
        calib: {
          xScale: 'linear', yScale: 'log',
          x1: { px: 46, val: 0 }, x2: { px: 308, val: 0.8 },
          y1: { py: 224, val: 0.01 }, y2: { py: 30, val: 1.0 }
        },
        inputs: { x1: '0', x2: '0.8', y1: '10m', y2: '1000m' }
      },
      rev: {
        src: 'assets/samples/mbr0530_rev.png',
        axisMap: 'XV_YI',
        calib: {
          xScale: 'linear', yScale: 'log',
          x1: { px: 61, val: 0 }, x2: { px: 323, val: 30 },
          y1: { py: 225, val: 1e-7 }, y2: { py: 30, val: 2e-3 }
        },
        inputs: { x1: '0', x2: '30', y1: '0.1u', y2: '2000u' }
      }
    },
    bzx85c: {
      name: 'BZX85C5V1',
      subType: 'DZ',
      eg: '1.11',
      bv: '5.1',
      ibv: '45m',
      pkg: 'DO_41',
      rthJa: '110',
      tempC: '25',
      fwd: {
        src: 'assets/samples/bzx85c_fwd.png',
        axisMap: 'XV_YI',
        calib: {
          xScale: 'linear', yScale: 'log',
          x1: { px: 57.5, val: 0 }, x2: { px: 238.5, val: 1 },
          y1: { py: 186.5, val: 1e-6 }, y2: { py: 23.5, val: 0.1 }
        },
        inputs: { x1: '0', x2: '1', y1: '1u', y2: '100m' }
      },
      rev: {
        src: 'assets/samples/bzx85c_rev.png',
        axisMap: 'XV_YI',
        calib: {
          xScale: 'linear', yScale: 'linear',
          x1: { px: 53.5, val: 0 }, x2: { px: 291.5, val: 15 },
          y1: { py: 179.5, val: 0 }, y2: { py: 29.5, val: 0.24 }
        },
        inputs: { x1: '0', x2: '15', y1: '0', y2: '240m' }
      }
    },
    '1n4148': {
      name: '1N4148_CUSTOM',
      subType: 'D',
      eg: '1.11',
      bv: '100',
      ibv: '5u',
      pkg: 'DO_35',
      rthJa: '300',
      tempC: '25',
      fwd: {
        src: 'assets/samples/1n4148_fwd.png',
        axisMap: 'XI_YV',
        calib: {
          xScale: 'log', yScale: 'linear',
          x1: { px: 48, val: 0.01 }, x2: { px: 243, val: 0.8 },
          y1: { py: 213, val: 0.6 }, y2: { py: 32, val: 1.6 }
        },
        inputs: { x1: '10m', x2: '800m', y1: '0.6', y2: '1.6' }
      },
      rev: {
        src: 'assets/samples/1n4148_rev.png',
        axisMap: 'XI_YV',
        calib: {
          xScale: 'log', yScale: 'linear',
          x1: { px: 49, val: 1e-6 }, x2: { px: 240, val: 1e-4 },
          y1: { py: 215.5, val: 110 }, y2: { py: 27, val: 160 }
        },
        inputs: { x1: '1u', x2: '100u', y1: '110', y2: '160' }
      }
    }
  };

  const DIGITIZER_TABS = ['diode', 'mosfet', 'bjt', 'therm', 'pptc'];

  const setFieldHighlight = (el, missing) => {
    if (!el) return;
    el.classList.toggle('border-amber-400', missing);
    el.classList.toggle('ring-1', missing);
    el.classList.toggle('ring-amber-400/60', missing);
    el.classList.toggle('border-lab-border', !missing);
  };

  const getDefaultBvForSubType = subType => {
    if (subType === 'DS') return 40;
    if (subType === 'DZ') return 5.1;
    if (subType === 'TVS') return 15;
    return 100;
  };

  const updateRequiredFieldStyles = () => {
    const diodeSub = document.getElementById('csDiodeSubType');
    const bvInput = document.getElementById('csParBV');
    const bvLabel = document.getElementById('csBvLabel');
    const bvBadge = document.getElementById('csBvReqBadge');
    const mosPol = document.getElementById('csMosPol');
    const bjtPol = document.getElementById('csBjtPol');
    const thermKind = document.getElementById('csThermKind');

    const dSubVal = diodeSub?.value || '';
    setFieldHighlight(diodeSub, !dSubVal);
    if (bvLabel) {
      bvLabel.textContent = (dSubVal === 'D' || dSubVal === 'DS') ? 'BV / VRRM (V)' : 'BV (V)';
    }
    const bvParsed = parseSpiceValue(bvInput?.value);
    const bvMissing = !st.bvConfirmed || !Number.isFinite(bvParsed) || bvParsed <= 0;
    setFieldHighlight(bvInput, bvMissing);
    if (bvBadge) bvBadge.classList.toggle('hidden', !bvMissing);

    setFieldHighlight(mosPol, !mosPol?.value);
    setFieldHighlight(bjtPol, !bjtPol?.value);
    setFieldHighlight(thermKind, !thermKind?.value);
  };

  const validateRequiredFields = ({ forSave = false } = {}) => {
    updateRequiredFieldStyles();
    if (st.tab === 'diode') {
      const subEl = document.getElementById('csDiodeSubType');
      const subType = subEl?.value || '';
      if (!subType) {
        return { ok: false, message: 'Campo obligatorio: selecciona primero el Subtipo WebSPICE del diodo (D, DS, DZ o TVS).', focusEl: subEl };
      }
      if (forSave) {
        const bvEl = document.getElementById('csParBV');
        const bvVal = parseSpiceValue(bvEl?.value);
        if (!st.bvConfirmed || !Number.isFinite(bvVal) || bvVal <= 0) {
          const msg = (subType === 'DZ' || subType === 'TVS')
            ? 'Campo obligatorio: captura puntos en "Ruptura Inversa" o introduce la tensión BV (V) manualmente antes de guardar.'
            : 'Campo obligatorio: introduce la tensión inversa máxima BV / VRRM (V) del datasheet antes de guardar.';
          return { ok: false, message: msg, focusEl: bvEl };
        }
      }
    } else if (st.tab === 'mosfet') {
      const el = document.getElementById('csMosPol');
      if (!el?.value) {
        return { ok: false, message: 'Campo obligatorio: selecciona el Canal del MOSFET (NMOS o PMOS).', focusEl: el };
      }
    } else if (st.tab === 'bjt') {
      const el = document.getElementById('csBjtPol');
      if (!el?.value) {
        return { ok: false, message: 'Campo obligatorio: selecciona el Tipo de BJT (NPN o PNP).', focusEl: el };
      }
    } else if (st.tab === 'therm') {
      const el = document.getElementById('csThermKind');
      if (!el?.value) {
        return { ok: false, message: 'Campo obligatorio: selecciona el Tipo de Termistor (NTC o PTC).', focusEl: el };
      }
    }
    return { ok: true };
  };

  const isModalOpen = () => !modal.classList.contains('hidden');

  const openModal = () => {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    modal.style.display = 'flex';
    if (!st.image) {
      loadDiodeRealSample('mbr0530');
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

  const isCalibObjValid = c => {
    if (!c) return false;
    const { xScale, yScale, x1, x2, y1, y2 } = c;
    if (x1.px === null || x2.px === null || x1.px === x2.px) return false;
    if (y1.py === null || y2.py === null || y1.py === y2.py) return false;
    if (!Number.isFinite(x1.val) || !Number.isFinite(x2.val) || !Number.isFinite(y1.val) || !Number.isFinite(y2.val)) return false;
    if (xScale === 'log' && (x1.val <= 0 || x2.val <= 0)) return false;
    if (yScale === 'log' && (y1.val <= 0 || y2.val <= 0)) return false;
    return true;
  };

  const isCalibrated = () => isCalibObjValid(st.calib);

  const pxToUnitsWithCalib = (px, py, c) => {
    if (!isCalibObjValid(c)) return { x: null, y: null };
    const { xScale, yScale, x1, x2, y1, y2 } = c;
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

  const pxToUnits = (px, py) => pxToUnitsWithCalib(px, py, st.calib);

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

  const mapBufferPoints = (pts, calibObj, axisMap, seriesName) => {
    if (!isCalibObjValid(calibObj) || !pts || pts.length === 0) return [];
    return pts.map((pt, idx) => {
      const u = pxToUnitsWithCalib(pt.px, pt.py, calibObj);
      const V = axisMap === 'XV_YI' ? u.x : u.y;
      const I = axisMap === 'XV_YI' ? u.y : u.x;
      return { idx, px: pt.px, py: pt.py, series: pt.series || seriesName, V, I };
    });
  };

  // Devuelve puntos de la serie activa (o combinados con el buffer de la otra serie en Diodos)
  const getNormalizedPoints = (seriesFilter = null, { includeOtherBuffer = false } = {}) => {
    const activeMap = document.getElementById('csAxisMap').value;
    const activePts = mapBufferPoints(st.points, st.calib, activeMap, st.series);
    if (!includeOtherBuffer || st.tab !== 'diode') {
      return activePts.filter(p => !seriesFilter || p.series === seriesFilter);
    }
    const otherSeries = st.series === 'fwd' ? 'rev' : 'fwd';
    const otherBuf = st.diodeSeriesBuffers[otherSeries];
    const otherPts = otherBuf
      ? mapBufferPoints(otherBuf.points, otherBuf.calib, otherBuf.axisMap || 'XV_YI', otherSeries)
      : [];
    return [...activePts, ...otherPts].filter(p => !seriesFilter || p.series === seriesFilter);
  };

  const updateSeriesButtonsUi = () => {
    document.querySelectorAll('.cs-series-btn').forEach(b => {
      const active = b.dataset.series === st.series;
      b.className = active
        ? `cs-series-btn px-2 py-0.5 rounded font-semibold ${st.series === 'rev' ? 'bg-amber-500/20 text-amber-300' : 'bg-pink-500/20 text-pink-300'}`
        : 'cs-series-btn px-2 py-0.5 rounded text-slate-400 hover:text-white';
    });
    const lblEl = document.getElementById('csDiodePtsLabel');
    if (lblEl) {
      lblEl.className = st.series === 'rev' ? 'font-semibold text-amber-300' : 'font-semibold text-pink-300';
      const countSpan = document.getElementById('csDiodePtCount');
      const countText = countSpan ? countSpan.textContent : '0';
      lblEl.innerHTML = `${st.series === 'rev' ? 'Puntos Inversa' : 'Puntos Directa'} (<span id="csDiodePtCount">${countText}</span>)`;
    }
  };

  const saveCurrentDiodeSeries = (series = st.series) => {
    if (st.tab !== 'diode') return;
    st.diodeSeriesBuffers[series] = {
      image: st.image,
      zoom: st.zoom,
      panX: st.panX,
      panY: st.panY,
      calib: JSON.parse(JSON.stringify(st.calib)),
      axisMap: document.getElementById('csAxisMap').value,
      inputs: {
        x1: document.getElementById('csInX1').value,
        x2: document.getElementById('csInX2').value,
        y1: document.getElementById('csInY1').value,
        y2: document.getElementById('csInY2').value
      },
      points: [...st.points],
      simOverlay: st.simOverlay && st.simOverlay.tab === 'diode' ? st.simOverlay : null
    };
  };

  const applyDiodeBufferToView = buf => {
    if (!buf || !buf.image) return false;
    st.calib = JSON.parse(JSON.stringify(buf.calib));
    st.points = [...(buf.points || [])];
    st.simOverlay = buf.simOverlay || null;
    document.getElementById('csAxisMap').value = buf.axisMap || 'XV_YI';
    document.getElementById('csScaleX').value = st.calib.xScale;
    document.getElementById('csScaleY').value = st.calib.yScale;
    document.getElementById('csInX1').value = buf.inputs?.x1 ?? formatSpiceCompact(st.calib.x1.val);
    document.getElementById('csInX2').value = buf.inputs?.x2 ?? formatSpiceCompact(st.calib.x2.val);
    document.getElementById('csInY1').value = buf.inputs?.y1 ?? formatSpiceCompact(st.calib.y1.val);
    document.getElementById('csInY2').value = buf.inputs?.y2 ?? formatSpiceCompact(st.calib.y2.val);
    applyNewImage(buf.image);
    if (buf.zoom !== null && Number.isFinite(buf.zoom)) {
      st.zoom = buf.zoom;
      st.panX = buf.panX;
      st.panY = buf.panY;
      updateTransform();
    } else {
      fitToScreen();
    }
    updateCalibDom();
    renderOverlay();
    return true;
  };

  const switchDiodeSeries = nextSeries => {
    if (st.tab !== 'diode' || nextSeries === st.series) return;
    cancelCalibration();
    saveCurrentDiodeSeries(st.series);
    st.series = nextSeries;
    updateSeriesButtonsUi();
    const targetBuf = st.diodeSeriesBuffers[nextSeries];
    if (targetBuf && targetBuf.image) {
      applyDiodeBufferToView(targetBuf);
    } else {
      // Si aún no hay imagen separada para esta serie, conservar imagen actual pero con tabla/puntos propios de esta serie
      st.points = targetBuf ? [...(targetBuf.points || [])] : [];
      st.simOverlay = null;
      renderOverlay();
    }
    refreshDiodeOutputs(false);
  };

  const loadImageFromUrl = url => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`No se pudo cargar ${url}`));
    img.src = url;
  });

  async function loadDiodeRealSample(sampleKey = 'mbr0530') {
    const cfg = DIODE_REAL_SAMPLES[sampleKey];
    if (!cfg) {
      loadSampleGraph('fwd');
      return;
    }
    try {
      const [fwdImg, revImg] = await Promise.all([
        loadImageFromUrl(cfg.fwd.src),
        loadImageFromUrl(cfg.rev.src)
      ]);
      st.simOverlay = null;
      st.lastFit = null;
      st.series = 'fwd';
      st.diodeSeriesBuffers = {
        fwd: {
          image: fwdImg,
          zoom: null, panX: 0, panY: 0,
          calib: JSON.parse(JSON.stringify(cfg.fwd.calib)),
          axisMap: cfg.fwd.axisMap,
          inputs: { ...cfg.fwd.inputs },
          points: [],
          simOverlay: null
        },
        rev: {
          image: revImg,
          zoom: null, panX: 0, panY: 0,
          calib: JSON.parse(JSON.stringify(cfg.rev.calib)),
          axisMap: cfg.rev.axisMap,
          inputs: { ...cfg.rev.inputs },
          points: [],
          simOverlay: null
        }
      };

      document.getElementById('csCompName').value = cfg.name;
      document.getElementById('csDiodeSubType').value = cfg.subType;
      document.getElementById('csParEG').value = cfg.eg;
      document.getElementById('csParBV').value = cfg.bv;
      document.getElementById('csParIBV').value = cfg.ibv;
      document.getElementById('csTempC').value = cfg.tempC;
      const vTempEl = document.getElementById('csVerifyTempC');
      if (vTempEl) vTempEl.value = cfg.tempC;
      if (cfg.pkg && PACKAGE_THERMAL_PRESETS[cfg.pkg]) {
        document.getElementById('csPkgSelect').value = cfg.pkg;
      }
      document.getElementById('csRthJa').value = cfg.rthJa;
      st.bvConfirmed = true;

      updateSeriesButtonsUi();
      applyDiodeBufferToView(st.diodeSeriesBuffers.fwd);
      updateRequiredFieldStyles();
      refreshDiodeOutputs(false);
      notify(`Muestra ${cfg.name} cargada (Directa + Inversa precalibradas).`);
    } catch {
      loadSampleGraph('fwd');
    }
  }

  // --- Auto-snap inteligente a píxel de curva (fondo claro u oscuro, prioriza color y cresta local) ---
  const snapToCurvePixel = (imgX, imgY) => {
    if (!st.image || !document.getElementById('csAutoSnap').checked) {
      return { x: imgX, y: imgY, didSnap: false };
    }
    const r = Math.round(Math.max(9, Math.min(28, 12 / Math.max(0.2, st.zoom))));
    const x0 = Math.max(0, Math.floor(imgX - r));
    const y0 = Math.max(0, Math.floor(imgY - r));
    const w = Math.min(mainCanvas.width - x0, r * 2 + 1);
    const h = Math.min(mainCanvas.height - y0, r * 2 + 1);
    if (w <= 3 || h <= 3) return { x: imgX, y: imgY, didSnap: false };

    const data = ctxMain.getImageData(x0, y0, w, h).data;
    const lumGrid = new Float32Array(w * h);
    const satGrid = new Float32Array(w * h);
    const borderLums = [];

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const pIdx = dy * w + dx;
        const off = pIdx * 4;
        const rr = data[off], gg = data[off + 1], bb = data[off + 2];
        const lum = 0.299 * rr + 0.587 * gg + 0.114 * bb;
        const sat = Math.max(rr, gg, bb) - Math.min(rr, gg, bb);
        lumGrid[pIdx] = lum;
        satGrid[pIdx] = sat;
        if (dy === 0 || dy === h - 1 || dx === 0 || dx === w - 1) {
          borderLums.push(lum);
        }
      }
    }

    borderLums.sort((a, b) => a - b);
    const bgLum = borderLums.length ? borderLums[Math.floor(borderLums.length * 0.55)] : 255;

    let bestScore = 0;
    let bestDx = -1;
    let bestDy = -1;
    const scores = new Float32Array(w * h);

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const pIdx = dy * w + dx;
        const contrast = Math.abs(lumGrid[pIdx] - bgLum);
        const sat = satGrid[pIdx];
        const rawScore = contrast + 0.75 * sat;
        scores[pIdx] = rawScore;
        if (rawScore > 36) {
          const dist = Math.hypot((x0 + dx) - imgX, (y0 + dy) - imgY);
          const weighted = rawScore / (1 + dist * 0.16);
          if (weighted > bestScore) {
            bestScore = weighted;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
    }

    if (bestDx < 0 || bestScore <= 18) {
      return { x: imgX, y: imgY, didSnap: false };
    }

    // Centroide subpíxel SOLO en entorno 3×3 alrededor de la cresta más fuerte (evita mezcla con cuadrícula)
    let sumW = 0, sumX = 0, sumY = 0;
    for (let ny = Math.max(0, bestDy - 1); ny <= Math.min(h - 1, bestDy + 1); ny++) {
      for (let nx = Math.max(0, bestDx - 1); nx <= Math.min(w - 1, bestDx + 1); nx++) {
        const sc = scores[ny * w + nx];
        if (sc > 28) {
          sumW += sc;
          sumX += (x0 + nx) * sc;
          sumY += (y0 + ny) * sc;
        }
      }
    }
    if (sumW > 0) {
      return { x: sumX / sumW, y: sumY / sumW, didSnap: true };
    }
    return { x: x0 + bestDx, y: y0 + bestDy, didSnap: true };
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
        st.simOverlay = null;
        st.calib.x1.px = st.calib.x2.px = st.calib.y1.py = st.calib.y2.py = null;
        if (st.tab === 'diode') {
          if (st.series === 'fwd') {
            // Nueva imagen en Curva Directa: iniciar componente nuevo y limpiar buffer inverso anterior
            st.lastFit = null;
            st.diodeSeriesBuffers = { fwd: null, rev: null };
            document.getElementById('csDiodeSubType').value = '';
            st.bvConfirmed = false;
            const bvEl = document.getElementById('csParBV');
            bvEl.value = '';
            bvEl.placeholder = 'Obligatorio (VRRM / Vz)';
            if (/^(LED_ROJO|ZENER_5V1|MBR0530|BZX85C5V1|1N4148_CUSTOM)$/i.test(document.getElementById('csCompName').value)) {
              document.getElementById('csCompName').value = 'D_CUSTOM';
              document.getElementById('csParEG').value = '1.11';
            }
          } else {
            // Nueva imagen en Ruptura Inversa: conservar la curva directa, Subtipo, IS/N/RS/EG
            st.diodeSeriesBuffers.rev = null;
          }
        } else if (st.tab === 'mosfet') {
          document.getElementById('csMosPol').value = '';
        } else if (st.tab === 'bjt') {
          document.getElementById('csBjtPol').value = '';
        } else if (st.tab === 'therm') {
          document.getElementById('csThermKind').value = '';
        }
        applyNewImage(img);
        if (st.tab === 'diode') saveCurrentDiodeSeries(st.series);
        updateRequiredFieldStyles();
        refreshAllOutputs();
        startWizard();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  // --- Muestras sintéticas integradas ---
  function loadSampleGraph(kind = 'fwd') {
    st.simOverlay = null;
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

    if (kind === 'mosfet') {
      for (let i = 1; i < 8; i++) {
        const x = ox + (gw / 8) * i;
        c.beginPath(); c.moveTo(x, oy - gh); c.lineTo(x, oy); c.stroke();
      }
      for (let i = 1; i < 5; i++) {
        const y = oy - (gh / 5) * i;
        c.beginPath(); c.moveTo(ox, y); c.lineTo(ox + gw, y); c.stroke();
      }
      c.fillStyle = '#0f172a'; c.font = '11px sans-serif'; c.textAlign = 'center';
      [0, 2, 4, 6, 8].forEach(v => c.fillText(`${v}V`, ox + (v / 8) * gw, oy + 16));
      c.fillText('Gate-Source Voltage VGS (V) — VDS = 10V', ox + gw / 2, oy + 36);
      c.textAlign = 'right';
      ['0', '2', '4', '6', '8', '10'].forEach((lbl, i) => c.fillText(`${lbl}A`, ox - 8, oy - (gh / 5) * i + 4));

      c.beginPath(); c.strokeStyle = '#7c3aed'; c.lineWidth = 3;
      const vto = 2.2, kp = 0.9, lambda = 0.01, vds = 10;
      let started = false;
      for (let px = ox; px <= ox + gw; px += 0.5) {
        const vgs = ((px - ox) / gw) * 8;
        const vov = Math.max(0, vgs - vto);
        const id = vov > 0
          ? (vds < vov ? kp * (vov * vds - 0.5 * vds * vds) * (1 + lambda * vds) : 0.5 * kp * vov * vov * (1 + lambda * vds))
          : 0;
        if (id > 10) break;
        const py = oy - (id / 10) * gh;
        if (!started) { c.moveTo(px, py); started = true; }
        else c.lineTo(px, py);
      }
      c.stroke();

      const img = new Image();
      img.onload = () => {
        applyNewImage(img);
        st.calib.xScale = 'linear'; st.calib.yScale = 'linear';
        document.getElementById('csScaleX').value = 'linear';
        document.getElementById('csScaleY').value = 'linear';
        st.calib.x1 = { px: ox, val: 0 };
        st.calib.x2 = { px: ox + gw, val: 8 };
        st.calib.y1 = { py: oy, val: 0 };
        st.calib.y2 = { py: oy - gh, val: 10 };
        document.getElementById('csInX1').value = '0';
        document.getElementById('csInX2').value = '8';
        document.getElementById('csInY1').value = '0';
        document.getElementById('csInY2').value = '10';
        document.getElementById('csMosPol').value = 'NMOS';
        document.getElementById('csMosVdsTest').value = '10';
        document.getElementById('csMosVto').value = '2.2';
        document.getElementById('csMosKp').value = '0.9';
        document.getElementById('csMosLambda').value = '0.01';
        document.getElementById('csCompName').value = 'NMOS_CUSTOM';
        st.points = [];
        updateCalibDom();
        renderOverlay();
        refreshMosfetOutputs(false);
      };
      img.src = off.toDataURL();
      return;
    }

    if (kind === 'bjt') {
      for (let i = 1; i < 5; i++) {
        const x = ox + (gw / 5) * i;
        c.beginPath(); c.moveTo(x, oy - gh); c.lineTo(x, oy); c.stroke();
      }
      for (let dec = 0; dec <= 4; dec++) {
        const y = oy - (gh / 4) * dec;
        c.beginPath(); c.moveTo(ox, y); c.lineTo(ox + gw, y); c.stroke();
      }
      c.fillStyle = '#0f172a'; c.font = '11px sans-serif'; c.textAlign = 'center';
      [0.4, 0.5, 0.6, 0.7, 0.8, 0.9].forEach((v, i) => c.fillText(`${v}V`, ox + (gw / 5) * i, oy + 16));
      c.fillText('Base-Emitter Voltage VBE (V) — VCE = 5V (Y: Log10)', ox + gw / 2, oy + 36);
      c.textAlign = 'right';
      ['10u', '100u', '1m', '10m', '100m'].forEach((lbl, dec) => c.fillText(lbl, ox - 8, oy - (gh / 4) * dec + 4));

      c.beginPath(); c.strokeStyle = '#c026d3'; c.lineWidth = 3;
      const isVal = 14.34e-15, vaf = 80, vce = 5, vt = (25 + 273.15) * 1.380649e-23 / 1.602176634e-19;
      let started = false;
      for (let px = ox; px <= ox + gw; px += 0.5) {
        const vbe = 0.4 + ((px - ox) / gw) * 0.5;
        const ic = isVal * (Math.exp(vbe / vt) - 1) * (1 + vce / vaf);
        if (ic < 1e-5 || ic > 0.1) continue;
        const logNorm = (Math.log10(ic) - (-5)) / 4;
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
        st.calib.x1 = { px: ox, val: 0.4 };
        st.calib.x2 = { px: ox + gw, val: 0.9 };
        st.calib.y1 = { py: oy, val: 1e-5 };
        st.calib.y2 = { py: oy - gh, val: 0.1 };
        document.getElementById('csInX1').value = '0.4';
        document.getElementById('csInX2').value = '0.9';
        document.getElementById('csInY1').value = '10u';
        document.getElementById('csInY2').value = '100m';
        document.getElementById('csBjtPol').value = 'NPN';
        document.getElementById('csBjtVceTest').value = '5';
        document.getElementById('csBjtIs').value = '14.34f';
        document.getElementById('csBjtNf').value = '1.0';
        document.getElementById('csBjtBf').value = '200';
        document.getElementById('csBjtVaf').value = '80';
        document.getElementById('csBjtBr').value = '4';
        document.getElementById('csCompName').value = 'NPN_CUSTOM';
        st.points = [];
        updateCalibDom();
        renderOverlay();
        refreshBjtOutputs(false);
      };
      img.src = off.toDataURL();
      return;
    }

    if (kind === 'therm') {
      const kindEl = document.getElementById('csThermKind');
      if (kindEl && !kindEl.value) kindEl.value = 'NTC';
      const thermKind = kindEl?.value || 'NTC';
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
        document.getElementById('csParBV').value = '5.1';
        st.bvConfirmed = true;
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
      document.getElementById('csParBV').value = '5';
      st.bvConfirmed = true;
      st.points = [];
      updateCalibDom();
      renderOverlay();
      refreshDiodeOutputs();
    };
    img.src = off.toDataURL();
  }

  // --- Aviso inteligente Lineal vs Log10 ---
  function updateScaleWarning(extraLogSuggest = null) {
    const bar = document.getElementById('csScaleWarnBar');
    const txt = document.getElementById('csScaleWarnText');
    const act = document.getElementById('csScaleWarnActions');
    if (!bar || !txt || !act) return;

    const warns = [];
    const xCheck = detectSuspiciousLinearScale(st.calib.x1.val, st.calib.x2.val, st.calib.xScale);
    const yCheck = detectSuspiciousLinearScale(st.calib.y1.val, st.calib.y2.val, st.calib.yScale);
    if (xCheck.suspicious) {
      warns.push({ axis: 'x', msg: `Eje X abarca ${xCheck.decades.toFixed(1)} décadas positivas en modo Lineal.` });
    }
    if (yCheck.suspicious) {
      warns.push({ axis: 'y', msg: `Eje Y abarca ${yCheck.decades.toFixed(1)} décadas positivas en modo Lineal.` });
    }
    if (extraLogSuggest && !warns.some(w => w.axis === extraLogSuggest.axis)) {
      warns.push({ axis: extraLogSuggest.axis, msg: extraLogSuggest.reason });
    }

    if (warns.length === 0) {
      bar.classList.add('hidden');
      bar.classList.remove('flex');
      return;
    }

    txt.textContent = `⚠ Posible escala logarítmica: ${warns.map(w => w.msg).join(' ')} Verifica la rejilla verde/cian superpuesta.`;
    act.innerHTML = '';
    warns.forEach(w => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-2 py-0.5 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[10px]';
      btn.textContent = `Cambiar ${w.axis.toUpperCase()} a Log10`;
      btn.addEventListener('click', () => {
        if (w.axis === 'x') {
          st.calib.xScale = 'log';
          document.getElementById('csScaleX').value = 'log';
        } else {
          st.calib.yScale = 'log';
          document.getElementById('csScaleY').value = 'log';
        }
        updateCalibDom();
        renderOverlay();
        refreshAllOutputs();
      });
      act.appendChild(btn);
    });
    bar.classList.remove('hidden');
    bar.classList.add('flex');
  }

  // --- Calibración UI (2 clics en esquinas + ajuste fino individual) ---
  const updateCalibDom = () => {
    document.getElementById('csLblPxX1').textContent = st.calib.x1.px !== null ? `${Math.round(st.calib.x1.px)}px` : '-';
    document.getElementById('csLblPxX2').textContent = st.calib.x2.px !== null ? `${Math.round(st.calib.x2.px)}px` : '-';
    document.getElementById('csLblPxY1').textContent = st.calib.y1.py !== null ? `${Math.round(st.calib.y1.py)}px` : '-';
    document.getElementById('csLblPxY2').textContent = st.calib.y2.py !== null ? `${Math.round(st.calib.y2.py)}px` : '-';

    const ringMap = {
      X1: st.calibPick === 'x1' || st.calibPick === 'corner1',
      Y1: st.calibPick === 'y1' || st.calibPick === 'corner1',
      X2: st.calibPick === 'x2' || st.calibPick === 'corner2',
      Y2: st.calibPick === 'y2' || st.calibPick === 'corner2'
    };
    ['X1', 'X2', 'Y1', 'Y2'].forEach(k => {
      const el = document.getElementById(`csRow${k}`);
      if (el) el.classList.toggle('ring-2', Boolean(ringMap[k]));
    });
    const cancelBtn = document.getElementById('btnCsCancelCalib');
    cancelBtn.classList.toggle('hidden', !st.calibPick && st.calibWizard === 0);

    const statusEl = document.getElementById('csStatusCalib');
    statusEl.textContent = isCalibrated() ? 'OK' : 'Falta';
    statusEl.className = isCalibrated() ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold';
    updateScaleWarning();
  };

  function cancelCalibration() {
    st.calibPick = null;
    st.calibWizard = 0;
    updateCalibDom();
    renderOverlay();
  }

  function startWizard() {
    st.calibWizard = 1;
    st.calibPick = 'corner1';
    updateCalibDom();
    notify('Calibración (1/2): clic en la esquina inferior izquierda (X1, Y1)');
  }

  const handlePickClick = (px, py) => {
    const t = st.calibPick;
    if (t === 'corner1') {
      st.calib.x1.px = px;
      st.calib.y1.py = py;
      const vx1 = parseCalibInput(document.getElementById('csInX1').value);
      const vy1 = parseCalibInput(document.getElementById('csInY1').value);
      if (Number.isFinite(vx1)) st.calib.x1.val = vx1;
      if (Number.isFinite(vy1)) st.calib.y1.val = vy1;
      st.calibWizard = 2;
      st.calibPick = 'corner2';
      notify('Calibración (2/2): clic en la esquina superior derecha (X2, Y2)');
    } else if (t === 'corner2') {
      st.calib.x2.px = px;
      st.calib.y2.py = py;
      const vx2 = parseCalibInput(document.getElementById('csInX2').value);
      const vy2 = parseCalibInput(document.getElementById('csInY2').value);
      if (Number.isFinite(vx2)) st.calib.x2.val = vx2;
      if (Number.isFinite(vy2)) st.calib.y2.val = vy2;
      st.calibWizard = 0;
      st.calibPick = null;
      notify('Calibración completada. Haz clic en la curva para capturar puntos.');
    } else if (t === 'x1') {
      st.calib.x1.px = px;
      const v = parseCalibInput(document.getElementById('csInX1').value);
      if (Number.isFinite(v)) st.calib.x1.val = v;
      st.calibPick = null;
    } else if (t === 'x2') {
      st.calib.x2.px = px;
      const v = parseCalibInput(document.getElementById('csInX2').value);
      if (Number.isFinite(v)) st.calib.x2.val = v;
      st.calibPick = null;
    } else if (t === 'y1') {
      st.calib.y1.py = py;
      const v = parseCalibInput(document.getElementById('csInY1').value);
      if (Number.isFinite(v)) st.calib.y1.val = v;
      st.calibPick = null;
    } else if (t === 'y2') {
      st.calib.y2.py = py;
      const v = parseCalibInput(document.getElementById('csInY2').value);
      if (Number.isFinite(v)) st.calib.y2.val = v;
      st.calibPick = null;
    }
    updateCalibDom();
    renderOverlay();
    refreshAllOutputs();
  };

  // --- Rejilla guía de calibración (Lineal vs Log10) ---
  function drawCalibrationGrid() {
    if (!isCalibrated()) return;
    const { xScale, yScale, x1, x2, y1, y2 } = st.calib;
    const left = Math.min(x1.px, x2.px);
    const right = Math.max(x1.px, x2.px);
    const top = Math.min(y1.py, y2.py);
    const bottom = Math.max(y1.py, y2.py);

    ctxOverlay.save();
    ctxOverlay.beginPath();
    ctxOverlay.rect(left, top, right - left, bottom - top);
    ctxOverlay.clip();

    const drawAxisTicks = (axis, scale, v1, v2, p1, p2, majorColor, minorColor) => {
      if (scale === 'log') {
        const lo = Math.min(v1, v2);
        const hi = Math.max(v1, v2);
        if (lo <= 0 || hi <= 0) return;
        const dMin = Math.floor(Math.log10(lo));
        const dMax = Math.ceil(Math.log10(hi));
        if (dMax - dMin > 14) return;
        const l1 = Math.log10(v1), l2 = Math.log10(v2);
        for (let d = dMin; d <= dMax; d++) {
          const base = Math.pow(10, d);
          for (let m = 1; m <= 9; m++) {
            const val = base * m;
            if (val < lo * 0.999 || val > hi * 1.001) continue;
            const t = (Math.log10(val) - l1) / (l2 - l1);
            const coord = p1 + t * (p2 - p1);
            ctxOverlay.strokeStyle = m === 1 ? majorColor : minorColor;
            ctxOverlay.lineWidth = m === 1 ? 1.1 : 0.7;
            ctxOverlay.beginPath();
            if (axis === 'x') { ctxOverlay.moveTo(coord, top); ctxOverlay.lineTo(coord, bottom); }
            else { ctxOverlay.moveTo(left, coord); ctxOverlay.lineTo(right, coord); }
            ctxOverlay.stroke();
          }
        }
      } else {
        const divs = 5;
        ctxOverlay.strokeStyle = majorColor;
        ctxOverlay.lineWidth = 0.8;
        for (let i = 1; i < divs; i++) {
          const coord = p1 + (i / divs) * (p2 - p1);
          ctxOverlay.beginPath();
          if (axis === 'x') { ctxOverlay.moveTo(coord, top); ctxOverlay.lineTo(coord, bottom); }
          else { ctxOverlay.moveTo(left, coord); ctxOverlay.lineTo(right, coord); }
          ctxOverlay.stroke();
        }
      }
    };

    drawAxisTicks('x', xScale, x1.val, x2.val, x1.px, x2.px, 'rgba(56,189,248,0.32)', 'rgba(56,189,248,0.14)');
    drawAxisTicks('y', yScale, y1.val, y2.val, y1.py, y2.py, 'rgba(52,211,153,0.32)', 'rgba(52,211,153,0.14)');
    ctxOverlay.restore();
  }

  const getCalibRect = () => {
    const { x1, x2, y1, y2 } = st.calib;
    const left = Math.min(x1.px, x2.px);
    const right = Math.max(x1.px, x2.px);
    const top = Math.min(y1.py, y2.py);
    const bottom = Math.max(y1.py, y2.py);
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  };

  const isSimOverlayActive = () => {
    const showChk = document.getElementById('csShowSimOverlay');
    if (showChk && !showChk.checked) return false;
    return Boolean(st.simOverlay && st.simOverlay.tab === st.tab && (st.simOverlay.curves || []).length > 0 && isCalibrated());
  };

  // --- Superposición de la curva real simulada por WebSPICE (roja, fina y recortada al rectángulo) ---
  function drawSimOverlay() {
    if (!isSimOverlayActive()) return;
    const curves = st.simOverlay.curves || [];
    const { left, top, width, height } = getCalibRect();
    if (width <= 0 || height <= 0) return;

    const drawnLegend = [];
    curves.forEach(curve => {
      if (!curve.pts || curve.pts.length < 2) return;
      const segs = [];
      let cur = [];
      for (const pt of curve.pts) {
        const pxPt = unitsToPx(pt.x, pt.y);
        const valid = pxPt && Number.isFinite(pxPt.px) && Number.isFinite(pxPt.py)
          && Math.abs(pxPt.px) < 15000 && Math.abs(pxPt.py) < 15000;
        if (valid) {
          cur.push(pxPt);
        } else if (cur.length > 0) {
          if (cur.length >= 2) segs.push(cur);
          cur = [];
        }
      }
      if (cur.length >= 2) segs.push(cur);
      if (segs.length === 0) return;

      const strokeColor = curve.color || '#ef4444';
      const dash = curve.dash || [];
      drawnLegend.push({ label: curve.label, color: strokeColor, dash });

      ctxOverlay.save();
      ctxOverlay.beginPath();
      ctxOverlay.rect(left, top, width, height);
      ctxOverlay.clip();

      ctxOverlay.strokeStyle = strokeColor;
      ctxOverlay.lineWidth = 1.2;
      ctxOverlay.lineJoin = 'round';
      ctxOverlay.lineCap = 'round';
      ctxOverlay.setLineDash(dash);
      segs.forEach(seg => {
        ctxOverlay.beginPath();
        seg.forEach((p, idx) => (idx === 0 ? ctxOverlay.moveTo(p.px, p.py) : ctxOverlay.lineTo(p.px, p.py)));
        ctxOverlay.stroke();
      });
      ctxOverlay.restore();
    });

    if (drawnLegend.length > 0) {
      ctxOverlay.save();
      ctxOverlay.font = 'bold 10px monospace';
      const boxW = Math.max(122, ...drawnLegend.map(l => ctxOverlay.measureText(l.label).width + 30));
      const boxH = drawnLegend.length * 15 + 10;
      const bx = Math.max(6, overlayCanvas.width - boxW - 8);
      const by = 8;
      ctxOverlay.fillStyle = 'rgba(9,13,19,0.86)';
      ctxOverlay.strokeStyle = 'rgba(239,68,68,0.45)';
      ctxOverlay.lineWidth = 1;
      ctxOverlay.fillRect(bx, by, boxW, boxH);
      ctxOverlay.strokeRect(bx, by, boxW, boxH);
      drawnLegend.forEach((item, idx) => {
        const y = by + 13 + idx * 15;
        ctxOverlay.strokeStyle = item.color;
        ctxOverlay.lineWidth = 1.5;
        ctxOverlay.setLineDash(item.dash || []);
        ctxOverlay.beginPath();
        ctxOverlay.moveTo(bx + 7, y - 3);
        ctxOverlay.lineTo(bx + 21, y - 3);
        ctxOverlay.stroke();
        ctxOverlay.setLineDash([]);
        ctxOverlay.fillStyle = '#fecaca';
        ctxOverlay.fillText(item.label, bx + 26, y);
      });
      ctxOverlay.restore();
    }
  }

  // --- Renderizado overlay & lupa ---
  function renderOverlay() {
    if (!st.image) return;
    ctxOverlay.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

    // Rejilla guía Lineal vs Log10
    drawCalibrationGrid();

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

    // Rectángulo guía en vivo durante calibración en 2 esquinas (paso 2)
    if (st.calibPick === 'corner2' && x1.px !== null && y1.py !== null && st.hoverImg) {
      ctxOverlay.save();
      ctxOverlay.strokeStyle = 'rgba(56,189,248,0.9)';
      ctxOverlay.fillStyle = 'rgba(56,189,248,0.08)';
      ctxOverlay.lineWidth = 1.5;
      ctxOverlay.setLineDash([6, 4]);
      const rx = Math.min(x1.px, st.hoverImg.x);
      const ry = Math.min(y1.py, st.hoverImg.y);
      const rw = Math.abs(st.hoverImg.x - x1.px);
      const rh = Math.abs(st.hoverImg.y - y1.py);
      ctxOverlay.fillRect(rx, ry, rw, rh);
      ctxOverlay.strokeRect(rx, ry, rw, rh);
      ctxOverlay.restore();
    }

    const simActive = isSimOverlayActive();

    if (simActive) {
      // Mientras la simulación está superpuesta, ocultar puntos capturados y ajuste discontinuo
      drawSimOverlay();
      return;
    }

    if (st.tab === 'diode' && st.series === 'fwd' && isCalibrated() && st.lastFit) {
      drawFittedDiodeCurve(st.lastFit);
    } else if (st.tab === 'mosfet' && isCalibrated()) {
      drawFittedMosfetCurve();
    } else if (st.tab === 'bjt' && isCalibrated()) {
      drawFittedBjtCurve();
    } else if (st.tab === 'therm' && isCalibrated()) {
      drawFittedThermCurve();
    } else if (st.tab === 'pptc' && isCalibrated()) {
      drawFittedPptcCurve();
    }

    // Vista previa en vivo del Auto-Snap sobre la traza
    if (st.hoverImg && st.hoverImg.didSnap && !st.calibPick && st.dragPtIdx < 0 && !st.isPanning) {
      ctxOverlay.save();
      ctxOverlay.strokeStyle = 'rgba(34,211,238,0.75)';
      ctxOverlay.lineWidth = 1;
      ctxOverlay.beginPath();
      ctxOverlay.moveTo(st.hoverImg.x, st.hoverImg.y);
      ctxOverlay.lineTo(st.hoverImg.snappedX, st.hoverImg.snappedY);
      ctxOverlay.stroke();
      ctxOverlay.strokeStyle = '#22d3ee';
      ctxOverlay.lineWidth = 1.6;
      ctxOverlay.beginPath();
      ctxOverlay.arc(st.hoverImg.snappedX, st.hoverImg.snappedY, 5.5, 0, Math.PI * 2);
      ctxOverlay.stroke();
      ctxOverlay.restore();
    }

    // Detectar qué punto está bajo el cursor (o siendo arrastrado) para mostrar su etiqueta #N solo bajo demanda
    let hoverPtIdx = st.dragPtIdx;
    if (hoverPtIdx < 0 && st.hoverImg) {
      const hitR = Math.max(8, 12 / Math.max(0.25, st.zoom));
      let bestD = hitR;
      st.points.forEach((pt, idx) => {
        const d = Math.hypot(st.hoverImg.x - pt.px, st.hoverImg.y - pt.py);
        if (d <= bestD) { bestD = d; hoverPtIdx = idx; }
      });
    }

    st.points.forEach((pt, idx) => {
      const isActive = idx === hoverPtIdx;
      ctxOverlay.save();
      ctxOverlay.fillStyle = pt.series === 'rev' ? '#fbbf24' : '#f472b6';
      ctxOverlay.strokeStyle = '#ffffff';
      ctxOverlay.lineWidth = isActive ? 1.4 : 1;
      ctxOverlay.beginPath();
      ctxOverlay.arc(pt.px, pt.py, isActive ? 3.8 : 2.8, 0, Math.PI * 2);
      ctxOverlay.fill();
      ctxOverlay.stroke();
      if (isActive) {
        ctxOverlay.font = 'bold 10px monospace';
        ctxOverlay.fillStyle = 'rgba(9,13,19,0.88)';
        const tag = `#${idx + 1}`;
        const tw = ctxOverlay.measureText(tag).width;
        ctxOverlay.fillRect(pt.px + 6, pt.py - 14, tw + 4, 12);
        ctxOverlay.fillStyle = pt.series === 'rev' ? '#fde68a' : '#fbcfe8';
        ctxOverlay.fillText(tag, pt.px + 8, pt.py - 4);
      }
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

    const { left, top, width, height } = getCalibRect();
    ctxOverlay.save();
    ctxOverlay.beginPath();
    ctxOverlay.rect(left, top, width, height);
    ctxOverlay.clip();
    ctxOverlay.strokeStyle = '#e879f9';
    ctxOverlay.lineWidth = 1.8;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const iVal = Math.max(1e-12, minI * Math.pow(maxI / Math.max(1e-12, minI), t));
      const vVal = evalShockleyV(iVal, fit.IS, fit.N, fit.RS, vt);
      const pxPt = unitsToPx(map === 'XV_YI' ? vVal : iVal, map === 'XV_YI' ? iVal : vVal);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py) || Math.abs(pxPt.px) > 15000 || Math.abs(pxPt.py) > 15000) continue;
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
    const { left, top, width, height } = getCalibRect();
    ctxOverlay.save();
    ctxOverlay.beginPath();
    ctxOverlay.rect(left, top, width, height);
    ctxOverlay.clip();
    ctxOverlay.strokeStyle = '#22d3ee';
    ctxOverlay.lineWidth = 1.8;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= 120; k++) {
      const T = tMin + (k / 120) * (tMax - tMin);
      const R = kind === 'NTC'
        ? r25 * Math.exp(Math.max(-35, Math.min(35, beta * (1 / (T + 273.15) - 1 / 298.15))))
        : Math.exp(Math.log(r25) + (1 / (1 + Math.exp(Math.max(-40, Math.min(40, -ks * (T - ts)))))) * Math.log(rMax / r25));
      const pxPt = unitsToPx(T, R);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py) || Math.abs(pxPt.px) > 15000 || Math.abs(pxPt.py) > 15000) continue;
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
    const { left, top, width, height } = getCalibRect();
    ctxOverlay.save();
    ctxOverlay.beginPath();
    ctxOverlay.rect(left, top, width, height);
    ctxOverlay.clip();
    ctxOverlay.strokeStyle = '#facc15';
    ctxOverlay.lineWidth = 1.8;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= 120; k++) {
      const iVal = iMin * Math.pow(iMax / iMin, k / 120);
      const ratio = Math.pow(iVal / iTrig, p.pExp);
      const tVal = tau * Math.log(ratio / (ratio - 1));
      const pxPt = unitsToPx(iVal, tVal);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py) || Math.abs(pxPt.px) > 15000 || Math.abs(pxPt.py) > 15000) continue;
      if (!started) { ctxOverlay.moveTo(pxPt.px, pxPt.py); started = true; }
      else ctxOverlay.lineTo(pxPt.px, pxPt.py);
    }
    ctxOverlay.stroke();
    ctxOverlay.restore();
  }

  function drawFittedMosfetCurve() {
    const m = readMosfetInputs();
    const vth = Math.abs(m.vto);
    const xLo = Math.min(st.calib.x1.val, st.calib.x2.val);
    const xHi = Math.max(st.calib.x1.val, st.calib.x2.val);
    const xNeg = xHi <= 0;
    const yNeg = Math.max(st.calib.y1.val, st.calib.y2.val) <= 0;
    const vMin = xNeg ? Math.max(0, -xHi) : Math.max(0, xLo);
    const vMax = xNeg ? Math.max(vMin + 0.5, -xLo) : Math.max(vMin + 0.5, xHi);
    const { left, top, width, height } = getCalibRect();
    ctxOverlay.save();
    ctxOverlay.beginPath();
    ctxOverlay.rect(left, top, width, height);
    ctxOverlay.clip();
    ctxOverlay.strokeStyle = '#a78bfa';
    ctxOverlay.lineWidth = 1.8;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= 120; k++) {
      const vgs = vMin + (k / 120) * (vMax - vMin);
      const vov = Math.max(0, vgs - vth);
      const id = vov > 0
        ? (m.vdsTest < vov
            ? m.kp * (vov * m.vdsTest - 0.5 * m.vdsTest * m.vdsTest) * (1 + m.lambda * m.vdsTest)
            : 0.5 * m.kp * vov * vov * (1 + m.lambda * m.vdsTest))
        : 0;
      const pxPt = unitsToPx(xNeg ? -vgs : vgs, yNeg ? -id : id);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py) || Math.abs(pxPt.px) > 15000 || Math.abs(pxPt.py) > 15000) continue;
      if (!started) { ctxOverlay.moveTo(pxPt.px, pxPt.py); started = true; }
      else ctxOverlay.lineTo(pxPt.px, pxPt.py);
    }
    ctxOverlay.stroke();
    ctxOverlay.restore();
  }

  function drawFittedBjtCurve() {
    const b = readBjtInputs();
    const tempC = parseFloat(document.getElementById('csTempC').value) || 25;
    const vt = (tempC + 273.15) * 1.380649e-23 / 1.602176634e-19;
    const xLo = Math.min(st.calib.x1.val, st.calib.x2.val);
    const xHi = Math.max(st.calib.x1.val, st.calib.x2.val);
    const xNeg = xHi <= 0;
    const yNeg = Math.max(st.calib.y1.val, st.calib.y2.val) <= 0;
    const vMin = xNeg ? Math.max(0.05, -xHi) : Math.max(0.05, xLo);
    const vMax = xNeg ? Math.max(vMin + 0.1, -xLo) : Math.max(vMin + 0.1, xHi);
    const earlyFac = b.vaf > 0 ? (1 + b.vceTest / b.vaf) : 1;
    const { left, top, width, height } = getCalibRect();
    ctxOverlay.save();
    ctxOverlay.beginPath();
    ctxOverlay.rect(left, top, width, height);
    ctxOverlay.clip();
    ctxOverlay.strokeStyle = '#e879f9';
    ctxOverlay.lineWidth = 1.8;
    ctxOverlay.setLineDash([6, 4]);
    ctxOverlay.beginPath();
    let started = false;
    for (let k = 0; k <= 120; k++) {
      const vbe = vMin + (k / 120) * (vMax - vMin);
      const ic = b.is * (Math.exp(Math.min(50, vbe / (b.nf * vt))) - 1) * earlyFac;
      const pxPt = unitsToPx(xNeg ? -vbe : vbe, yNeg ? -ic : ic);
      if (!pxPt || !Number.isFinite(pxPt.px) || !Number.isFinite(pxPt.py) || Math.abs(pxPt.px) > 15000 || Math.abs(pxPt.py) > 15000) continue;
      if (!started) { ctxOverlay.moveTo(pxPt.px, pxPt.py); started = true; }
      else ctxOverlay.lineTo(pxPt.px, pxPt.py);
    }
    ctxOverlay.stroke();
    ctxOverlay.restore();
  }

  function updateLoupe(imgX, imgY, snappedInfo = null) {
    if (!st.image) return;
    const lw = loupeCanvas.width, lh = loupeCanvas.height;
    const zoomFactor = 5;
    ctxLoupe.imageSmoothingEnabled = false;
    ctxLoupe.clearRect(0, 0, lw, lh);
    const sw = lw / zoomFactor, sh = lh / zoomFactor;
    ctxLoupe.drawImage(mainCanvas, imgX - sw / 2, imgY - sh / 2, sw, sh, 0, 0, lw, lh);
    if (snappedInfo && snappedInfo.didSnap) {
      const sx = lw / 2 + (snappedInfo.x - imgX) * zoomFactor;
      const sy = lh / 2 + (snappedInfo.y - imgY) * zoomFactor;
      ctxLoupe.save();
      ctxLoupe.strokeStyle = '#22d3ee';
      ctxLoupe.lineWidth = 1.5;
      ctxLoupe.beginPath();
      ctxLoupe.arc(sx, sy, 5, 0, Math.PI * 2);
      ctxLoupe.stroke();
      ctxLoupe.beginPath();
      ctxLoupe.moveTo(sx - 8, sy); ctxLoupe.lineTo(sx + 8, sy);
      ctxLoupe.moveTo(sx, sy - 8); ctxLoupe.lineTo(sx, sy + 8);
      ctxLoupe.stroke();
      ctxLoupe.restore();
    }
  }

  // --- Cálculos y generación de modelos ---
  function refreshDiodeOutputs(recomputeFit = true) {
    const subType = document.getElementById('csDiodeSubType').value;
    document.getElementById('csTvsDirWrap').classList.toggle('hidden', subType !== 'TVS');
    updateSeriesButtonsUi();

    const activePts = getNormalizedPoints(null, { includeOtherBuffer: false });
    const countEl = document.getElementById('csDiodePtCount');
    if (countEl) countEl.textContent = String(st.points.length);
    const tbody = document.getElementById('csPtsTableBody');
    if (st.points.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center text-slate-500 py-2">Sin puntos en ${st.series === 'rev' ? 'inversa' : 'directa'}</td></tr>`;
    } else if (!isCalibrated()) {
      tbody.innerHTML = st.points.map((pt, i) => `<tr><td class="px-2 py-0.5">#${i + 1}</td><td class="px-2 py-0.5">${pt.series === 'rev' ? 'Inv' : 'Dir'}</td><td colspan="2" class="text-amber-300 px-2">Calibra ejes</td><td><button class="cs-del-pt text-red-400 px-1" data-idx="${i}">&times;</button></td></tr>`).join('');
    } else {
      tbody.innerHTML = activePts.map(p => `<tr><td class="px-2 py-0.5">#${p.idx + 1}</td><td class="px-2 py-0.5 ${p.series === 'rev' ? 'text-amber-300' : 'text-pink-300'}">${p.series === 'rev' ? 'Inv' : 'Dir'}</td><td class="px-2 py-0.5">${formatSpiceCompact(p.V)}</td><td class="px-2 py-0.5">${p.I.toExponential(2)}</td><td><button class="cs-del-pt text-red-400 px-1" data-idx="${p.idx}">&times;</button></td></tr>`).join('');
    }

    const warnEl = document.getElementById('csDiodeWarn');
    const diodeWarns = [];
    let extraLogSuggest = null;

    if (recomputeFit) {
      const fwdPts = getNormalizedPoints('fwd', { includeOtherBuffer: true }).filter(p => p.I > 0);
      const revPts = getNormalizedPoints('rev', { includeOtherBuffer: true });
      const tempC = parseFloat(document.getElementById('csTempC').value) || 27;

      if (fwdPts.length >= 3) {
        const fit = fitShockleyWeightedLM(fwdPts, tempC);
        st.lastFit = fit;
        if (fit) {
          const egVal = parseFloat(document.getElementById('csParEG').value) || (subType === 'DS' ? 0.69 : 1.11);
          const isAtTnom = convertDiodeIsToTnom(fit.IS, tempC, fit.N, egVal, 3);
          document.getElementById('csParIS').value = isAtTnom.toExponential(3);
          document.getElementById('csParN').value = fit.N.toFixed(4);
          document.getElementById('csParRS').value = formatSpiceCompact(fit.RS);
          document.getElementById('csFitSummary').textContent = `RMSE: ${(fit.rmseV * 1000).toFixed(2)} mV | Máx err: ${fit.maxErrPct.toFixed(2)}% (@ ${tempC}°C → IS ref. 27°C)`;
          if (fit.IS <= 2e-18 || fit.N <= 0.21) {
            diodeWarns.push('⚠ El ajuste Shockley alcanzó los límites inferiores (IS o N). Comprueba que la escala Y sea Log10 si el eje es logarítmico y que las corrientes incluyan prefijo SI (m, u) en Amperios.');
          }
        }
      } else if (st.series === 'fwd') {
        st.lastFit = null;
        document.getElementById('csFitSummary').textContent = 'Captura al menos 3 puntos con I > 0 en curva directa.';
      }

      // Doble comprobación post-ajuste (solo en serie directa activa)
      if (st.series === 'fwd' && isCalibrated() && st.calib.yScale === 'linear' && st.calib.y1.val > 0 && st.calib.y2.val > 0 && fwdPts.length >= 3) {
        const fit = st.lastFit;
        if (!fit || fit.IS <= 2e-18 || fit.N <= 0.21 || fit.maxErrPct > 8) {
          const map = document.getElementById('csAxisMap').value;
          const { xScale, x1, x2, y1, y2 } = st.calib;
          const logFwdPts = st.points
            .filter(p => p.series === 'fwd')
            .map(pt => {
              const tx = (pt.px - x1.px) / (x2.px - x1.px);
              const ty = (pt.py - y1.py) / (y2.py - y1.py);
              const ux = xScale === 'log'
                ? Math.pow(10, Math.log10(x1.val) + tx * (Math.log10(x2.val) - Math.log10(x1.val)))
                : x1.val + tx * (x2.val - x1.val);
              const uy = Math.pow(10, Math.log10(y1.val) + ty * (Math.log10(y2.val) - Math.log10(y1.val)));
              return { V: map === 'XV_YI' ? ux : uy, I: map === 'XV_YI' ? uy : ux };
            })
            .filter(p => p.I > 0 && Number.isFinite(p.V));
          const logFit = fitShockleyWeightedLM(logFwdPts, tempC);
          if (logFit && logFit.N >= 0.65 && logFit.N <= 4.5 && (!fit || logFit.rmseV < fit.rmseV * 0.45)) {
            extraLogSuggest = {
              axis: 'y',
              reason: `El ajuste Shockley mejora drásticamente con Y en Log10 (RMSE ${(logFit.rmseV * 1000).toFixed(1)} mV, N=${logFit.N.toFixed(2)}).`
            };
          }
        }
      }

      if (revPts.length > 0 && (subType === 'D' || subType === 'DS')) {
        diodeWarns.push('ℹ "Ruptura Inversa" extrae la tensión de avalancha Zener/TVS (BV/IBV), NO la corriente de fuga inversa (IR) de un diodo/Schottky. En SPICE nivel 1 la fuga inversa la controla IS y EG (0.69 eV en Schottky).');
      } else if (revPts.length > 0 && (subType === 'DZ' || subType === 'TVS')) {
        const revFit = fitReverseBreakdown(revPts);
        if (revFit) {
          document.getElementById('csParBV').value = formatSpiceCompact(revFit.bv);
          document.getElementById('csParIBV').value = revFit.ibv.toExponential(2);
          st.bvConfirmed = true;
        }
      }
    }

    if (st.image) saveCurrentDiodeSeries(st.series);

    if (!subType) {
      diodeWarns.unshift('⚠ Obligatorio: selecciona primero el Subtipo WebSPICE (D, DS, DZ o TVS).');
    } else if (!st.bvConfirmed) {
      diodeWarns.push(
        (subType === 'DZ' || subType === 'TVS')
          ? '⚠ Falta ruptura inversa: captura puntos en "Ruptura Inversa" o escribe BV (V) manualmente antes de guardar.'
          : '⚠ Introduce la tensión inversa máxima BV / VRRM (V) de la tabla del datasheet antes de guardar.'
      );
    }

    if (warnEl) {
      if (diodeWarns.length > 0) {
        warnEl.innerHTML = diodeWarns.join('<br>');
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
      }
    }
    updateScaleWarning(extraLogSuggest);
    updateRequiredFieldStyles();

    updateDiodePreviewText();
    renderOverlay();
  }

  const getRthVal = () => {
    const v = parseSpiceValue(document.getElementById('csRthJa').value);
    return Number.isFinite(v) && v > 0 ? v : null;
  };

  function updateDiodePreviewText() {
    const subType = document.getElementById('csDiodeSubType').value;
    if (!subType) {
      document.getElementById('csModelPreview').value = '* Selecciona primero el Subtipo WebSPICE obligatorio (D, DS, DZ o TVS).';
      return;
    }
    const ext = document.getElementById('csPreviewExt').checked;
    const rawBv = parseSpiceValue(document.getElementById('csParBV').value);
    const bvSafe = Number.isFinite(rawBv) && rawBv > 0 ? Math.abs(rawBv) : getDefaultBvForSubType(subType);
    const text = buildDiodeModelText({
      name: document.getElementById('csCompName').value,
      subType,
      is: Math.max(1e-18, parseSpiceValue(document.getElementById('csParIS').value) || 1e-14),
      n: Math.max(0.2, parseFloat(document.getElementById('csParN').value) || 1.5),
      rs: Math.max(0, parseSpiceValue(document.getElementById('csParRS').value) || 0.05),
      bv: bvSafe,
      ibv: Math.max(1e-9, parseSpiceValue(document.getElementById('csParIBV').value) || 1e-3),
      cjo: 15e-12,
      eg: parseFloat(document.getElementById('csParEG').value) || (subType === 'DS' ? 0.69 : 1.11),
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
    const rawThermKind = document.getElementById('csThermKind')?.value || '';
    updateRequiredFieldStyles();
    if (!rawThermKind) {
      document.getElementById('csModelPreview').value = '* Selecciona primero el Tipo de Termistor obligatorio (NTC o PTC).';
    } else {
      const ext = document.getElementById('csPreviewExt').checked;
      document.getElementById('csModelPreview').value = buildThermistorModelText({
        name: document.getElementById('csCompName').value,
        ...th,
        rthJa: getRthVal() ?? (th.kind === 'NTC' ? 150 : 120),
        externalLib: ext
      });
    }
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

  function readMosfetInputs() {
    const pol = document.getElementById('csMosPol')?.value === 'PMOS' ? 'PMOS' : 'NMOS';
    const rawVto = parseSpiceValue(document.getElementById('csMosVto')?.value);
    const vtoMag = Number.isFinite(rawVto) && Math.abs(rawVto) > 0 ? Math.abs(rawVto) : 2.0;
    const vto = pol === 'PMOS' ? -vtoMag : vtoMag;
    const rawKp = parseSpiceValue(document.getElementById('csMosKp')?.value);
    const kp = Number.isFinite(rawKp) && rawKp > 0 ? rawKp : 1.0;
    const rawLam = parseSpiceValue(document.getElementById('csMosLambda')?.value);
    const lambda = Number.isFinite(rawLam) && rawLam >= 0 ? rawLam : 0.01;
    const rawVds = parseSpiceValue(document.getElementById('csMosVdsTest')?.value);
    const vdsTest = Number.isFinite(rawVds) && Math.abs(rawVds) > 0 ? Math.abs(rawVds) : 10;
    return { pol, vto, kp, lambda, vdsTest };
  }

  function updateMosfetPreviewText() {
    updateRequiredFieldStyles();
    const rawPol = document.getElementById('csMosPol')?.value || '';
    if (!rawPol) {
      document.getElementById('csModelPreview').value = '* Selecciona primero el Canal del MOSFET obligatorio (NMOS o PMOS).';
      return;
    }
    const m = readMosfetInputs();
    const ext = document.getElementById('csPreviewExt').checked;
    document.getElementById('csModelPreview').value = buildMosfetModelText({
      name: document.getElementById('csCompName').value,
      pol: m.pol,
      vto: m.vto,
      kp: m.kp,
      lambda: m.lambda,
      rthJa: getRthVal() ?? 62,
      externalLib: ext
    });
  }

  function refreshMosfetOutputs(recomputeFit = true) {
    const pts = isCalibrated()
      ? st.points.map((pt, idx) => {
          const u = pxToUnits(pt.px, pt.py);
          return { idx, vgs: Math.abs(u.x), id: Math.abs(u.y) };
        })
      : [];
    document.getElementById('csMosPtCount').textContent = String(st.points.length);
    const tbody = document.getElementById('csMosPtsBody');
    if (st.points.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-slate-500 py-2">Sin puntos capturados</td></tr>';
    } else if (!isCalibrated()) {
      tbody.innerHTML = st.points.map((_, i) => `<tr><td class="px-2 py-0.5">#${i + 1}</td><td colspan="2" class="text-amber-300 px-2">Calibra ejes</td><td><button class="cs-del-mos-pt text-red-400 px-1" data-idx="${i}">&times;</button></td></tr>`).join('');
    } else {
      tbody.innerHTML = pts.map(p => `<tr><td class="px-2 py-0.5">#${p.idx + 1}</td><td class="px-2 py-0.5 text-violet-300">${formatSpiceCompact(p.vgs)}</td><td class="px-2 py-0.5 text-emerald-300">${formatSpiceCompact(p.id)}</td><td><button class="cs-del-mos-pt text-red-400 px-1" data-idx="${p.idx}">&times;</button></td></tr>`).join('');
    }

    if (recomputeFit && isCalibrated() && pts.length >= 2) {
      const m = readMosfetInputs();
      const fit = fitMosfetTransfer(pts, { pol: m.pol, vdsTest: m.vdsTest, lambda: m.lambda });
      if (fit) {
        document.getElementById('csMosVto').value = fit.vto.toFixed(3);
        document.getElementById('csMosKp').value = formatSpiceCompact(fit.kp);
        document.getElementById('csMosFitSummary').textContent = `Ajuste ${m.pol}: VTO=${fit.vto.toFixed(2)}V | KP=${formatSpiceCompact(fit.kp)} A/V² | RMS: ${fit.rmsErrPct.toFixed(2)}%`;
      } else {
        document.getElementById('csMosFitSummary').textContent = 'Captura ≥2 puntos con |ID| > 0 en la zona de conducción.';
      }
    }

    updateMosfetPreviewText();
    renderOverlay();
  }

  function readBjtInputs() {
    const pol = document.getElementById('csBjtPol')?.value === 'PNP' ? 'PNP' : 'NPN';
    const rawIs = parseSpiceValue(document.getElementById('csBjtIs')?.value);
    const is = Number.isFinite(rawIs) && rawIs > 0 ? rawIs : 1.434e-14;
    const rawNf = parseFloat(document.getElementById('csBjtNf')?.value);
    const nf = Number.isFinite(rawNf) && rawNf >= 0.5 && rawNf <= 3.0 ? rawNf : 1.0;
    const rawBf = parseSpiceValue(document.getElementById('csBjtBf')?.value);
    const bf = Number.isFinite(rawBf) && rawBf >= 1 ? rawBf : 200;
    const rawVaf = parseSpiceValue(document.getElementById('csBjtVaf')?.value);
    const vaf = Number.isFinite(rawVaf) && rawVaf > 0 ? rawVaf : 80;
    const rawBr = parseSpiceValue(document.getElementById('csBjtBr')?.value);
    const br = Number.isFinite(rawBr) && rawBr >= 0.1 ? rawBr : 4;
    const rawVce = parseSpiceValue(document.getElementById('csBjtVceTest')?.value);
    const vceTest = Number.isFinite(rawVce) && Math.abs(rawVce) > 0 ? Math.abs(rawVce) : 5;
    return { pol, is, nf, bf, vaf, br, vceTest };
  }

  function updateBjtPreviewText() {
    updateRequiredFieldStyles();
    const rawPol = document.getElementById('csBjtPol')?.value || '';
    if (!rawPol) {
      document.getElementById('csModelPreview').value = '* Selecciona primero el Tipo de BJT obligatorio (NPN o PNP).';
      return;
    }
    const b = readBjtInputs();
    const ext = document.getElementById('csPreviewExt').checked;
    document.getElementById('csModelPreview').value = buildBjtModelText({
      name: document.getElementById('csCompName').value,
      pol: b.pol,
      is: b.is,
      nf: b.nf,
      bf: b.bf,
      vaf: b.vaf,
      br: b.br,
      rthJa: getRthVal() ?? 200,
      externalLib: ext
    });
  }

  function refreshBjtOutputs(recomputeFit = true) {
    const pts = isCalibrated()
      ? st.points.map((pt, idx) => {
          const u = pxToUnits(pt.px, pt.py);
          return { idx, vbe: Math.abs(u.x), ic: Math.abs(u.y) };
        })
      : [];
    document.getElementById('csBjtPtCount').textContent = String(st.points.length);
    const tbody = document.getElementById('csBjtPtsBody');
    if (st.points.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-slate-500 py-2">Sin puntos capturados</td></tr>';
    } else if (!isCalibrated()) {
      tbody.innerHTML = st.points.map((_, i) => `<tr><td class="px-2 py-0.5">#${i + 1}</td><td colspan="2" class="text-amber-300 px-2">Calibra ejes</td><td><button class="cs-del-bjt-pt text-red-400 px-1" data-idx="${i}">&times;</button></td></tr>`).join('');
    } else {
      tbody.innerHTML = pts.map(p => `<tr><td class="px-2 py-0.5">#${p.idx + 1}</td><td class="px-2 py-0.5 text-fuchsia-300">${formatSpiceCompact(p.vbe)}</td><td class="px-2 py-0.5 text-emerald-300">${p.ic.toExponential(2)}</td><td><button class="cs-del-bjt-pt text-red-400 px-1" data-idx="${p.idx}">&times;</button></td></tr>`).join('');
    }

    if (recomputeFit && isCalibrated() && pts.length >= 1) {
      const tempC = parseFloat(document.getElementById('csTempC').value) || 25;
      const fit = fitBjtTransfer(pts, tempC);
      if (fit) {
        document.getElementById('csBjtIs').value = fit.is.toExponential(3);
        document.getElementById('csBjtNf').value = fit.nf.toFixed(3);
        document.getElementById('csBjtFitSummary').textContent = `Ajuste Ebers-Moll: IS=${fit.is.toExponential(2)} A | NF=${fit.nf.toFixed(2)} | RMSE VBE: ${(fit.rmseV * 1000).toFixed(1)} mV (@ ${tempC}°C)`;
      } else {
        document.getElementById('csBjtFitSummary').textContent = 'Captura puntos con |VBE| > 0.1 V y |IC| > 0.';
      }
    }

    updateBjtPreviewText();
    renderOverlay();
  }

  function refreshAllOutputs() {
    if (st.tab === 'diode') refreshDiodeOutputs(true);
    else if (st.tab === 'mosfet') refreshMosfetOutputs(true);
    else if (st.tab === 'bjt') refreshBjtOutputs(true);
    else if (st.tab === 'cap') refreshCapOutputs();
    else if (st.tab === 'xfmr') refreshXfmrOutputs();
    else if (st.tab === 'therm') refreshThermOutputs(true);
    else refreshPptcOutputs(true);
  }

  // --- Banco de pruebas real con el solver de WebSPICE + Superposición sobre captura ---
  function runWebspiceVerification() {
    const statusEl = document.getElementById('csVerifyStatus');
    const canvas = document.getElementById('csVerifyCanvas');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const req = validateRequiredFields({ forSave: false });
    if (!req.ok) {
      statusEl.textContent = `⚠ ${req.message}`;
      statusEl.className = 'text-[10px] font-mono text-amber-300';
      notify(req.message);
      req.focusEl?.focus();
      return;
    }

    try {
      if (st.tab === 'diode') {
        const subType = document.getElementById('csDiodeSubType').value;
        const name = sanitizeSpiceName(document.getElementById('csCompName').value, 'D_TEST');
        const rawBv = parseSpiceValue(document.getElementById('csParBV').value);
        const bvVal = Number.isFinite(rawBv) && rawBv > 0 ? Math.abs(rawBv) : getDefaultBvForSubType(subType);
        const nativeLine = buildDiodeModelText({
          name,
          subType,
          is: Math.max(1e-18, parseSpiceValue(document.getElementById('csParIS').value) || 1e-14),
          n: Math.max(0.2, parseFloat(document.getElementById('csParN').value) || 1.5),
          rs: Math.max(0, parseSpiceValue(document.getElementById('csParRS').value) || 0.05),
          bv: bvVal,
          ibv: Math.max(1e-9, parseSpiceValue(document.getElementById('csParIBV').value) || 1e-3),
          eg: parseFloat(document.getElementById('csParEG').value) || 1.11,
          dir: document.getElementById('csTvsDir').value,
          externalLib: false
        });

        const map = document.getElementById('csAxisMap').value;
        const toPlotXY = (v, i) => (map === 'XV_YI' ? { x: v, y: i } : { x: i, y: v });
        const fwdPts = getNormalizedPoints('fwd');
        const revPts = getNormalizedPoints('rev');
        const vTempRaw = parseFloat(document.getElementById('csVerifyTempC')?.value);
        const tempC = Number.isFinite(vTempRaw) ? vTempRaw : (parseFloat(document.getElementById('csTempC').value) || 25);

        // Rango de tensión visible en la gráfica calibrada (si está calibrada)
        let vCalMin = null, vCalMax = null;
        if (isCalibrated()) {
          const v1 = map === 'XV_YI' ? st.calib.x1.val : st.calib.y1.val;
          const v2 = map === 'XV_YI' ? st.calib.x2.val : st.calib.y2.val;
          vCalMin = Math.min(v1, v2);
          vCalMax = Math.max(v1, v2);
        }

        let mode = document.getElementById('csVerifyMode')?.value || 'auto';
        if (mode === 'auto') {
          if (st.series === 'rev' && vCalMin !== null && vCalMin >= 0 && vCalMax > 0) mode = 'rev_abs';
          else if (vCalMin !== null && vCalMin < 0 && vCalMax > 0) mode = 'both';
          else if (vCalMin !== null && vCalMin >= 0 && vCalMax > 0 && revPts.length > 0 && fwdPts.length === 0) mode = 'rev_abs';
          else if (st.series === 'rev') mode = 'both';
          else mode = 'fwd';
        }

        const runDiodeDc = (vStart, vStop, nPts = 180) => {
          const step = Math.max(1e-4, Math.abs(vStop - vStart) / nPts);
          const net = `V1 vd 0 DC 0\nD1 vd 0 ${name}\n${nativeLine}\n.DC V1 ${vStart.toFixed(5)} ${vStop.toFixed(5)} ${step.toFixed(5)}\n.END`;
          const { circuit } = parseNetlistTextToCircuit(net);
          return runCircuitAnalysis(circuit, {
            simType: 'DC', dcSource: 'V1', dcStart: String(vStart), dcStop: String(vStop), dcStep: String(step), ambientTempC: tempC
          });
        };

        if (mode === 'rev_abs') {
          // Gráfica inversa en 1er cuadrante: (+VR, |IR|)
          const vrMin = vCalMin !== null ? Math.max(0, vCalMin) : 0;
          const vrMax = vCalMax !== null && vCalMax > vrMin ? vCalMax : bvVal * 1.15;
          const { simResult, nonConvergedCount } = runDiodeDc(-vrMax, -vrMin, 180);
          const xs = simResult.xAxis;
          const ys = simResult.traces['I(D1)'] || [];
          const vrArr = xs.map(v => Math.abs(v)).reverse();
          const irArr = ys.map(i => Math.abs(i)).reverse();
          st.simOverlay = {
            tab: 'diode',
            curves: [{ label: `Sim. Inv |IR| (${tempC}°C)`, color: '#ef4444', dash: [], pts: vrArr.map((v, k) => toPlotXY(v, irArr[k])) }]
          };
          const ovPts = getNormalizedPoints().map(p => ({ V: Math.abs(p.V), I: Math.abs(p.I), series: p.series }));
          plotVerificationCurve(ctx, canvas, vrArr, irArr, 'VR (V)', '|IR| (A)', ovPts);
          statusEl.textContent = `✓ Sim. .DC Inversa (1er cuad.) OK (${xs.length} pts, @${tempC}°C, no conv: ${nonConvergedCount})`;
          statusEl.className = 'text-[10px] font-mono text-emerald-300';
        } else if (mode === 'both') {
          const vMin = vCalMin !== null && vCalMin < 0 ? vCalMin : -bvVal * 1.35;
          const vMax = vCalMax !== null && vCalMax > 0 ? vCalMax : (fwdPts.length > 0 ? Math.max(...fwdPts.map(p => p.V)) * 1.15 : 1.5);
          const { simResult, nonConvergedCount } = runDiodeDc(vMin, vMax, 220);
          const xs = simResult.xAxis;
          const ys = simResult.traces['I(D1)'] || [];
          const fwdCurve = [];
          const revCurve = [];
          xs.forEach((v, k) => {
            if (v >= 0) fwdCurve.push(toPlotXY(v, ys[k]));
            if (v <= 0) revCurve.push(toPlotXY(v, ys[k]));
          });
          st.simOverlay = {
            tab: 'diode',
            curves: [
              { label: `Sim. Dir (${tempC}°C)`, color: '#ef4444', dash: [], pts: fwdCurve },
              { label: `Sim. Inv (${tempC}°C)`, color: '#ef4444', dash: [5, 3], pts: revCurve }
            ]
          };
          plotVerificationCurve(ctx, canvas, xs, ys, 'V (V)', 'I (A)', getNormalizedPoints());
          statusEl.textContent = `✓ Sim. .DC Directa+Inversa OK (${xs.length} pts, @${tempC}°C, no conv: ${nonConvergedCount})`;
          statusEl.className = 'text-[10px] font-mono text-emerald-300';
        } else {
          // Solo directa
          const vMin = vCalMin !== null ? Math.max(0, vCalMin) : 0;
          const vMax = vCalMax !== null && vCalMax > vMin
            ? vCalMax
            : (fwdPts.length > 0 ? Math.max(...fwdPts.map(p => p.V)) * 1.15 : 2.5);
          const { simResult, nonConvergedCount } = runDiodeDc(vMin, vMax, 180);
          const xs = simResult.xAxis;
          const ys = simResult.traces['I(D1)'] || [];
          st.simOverlay = {
            tab: 'diode',
            curves: [{ label: `Sim. WebSPICE (${tempC}°C)`, color: '#ef4444', dash: [], pts: xs.map((v, k) => toPlotXY(v, ys[k])) }]
          };
          plotVerificationCurve(ctx, canvas, xs, ys, 'V (V)', 'I (A)', fwdPts);
          statusEl.textContent = `✓ Sim. .DC Directa OK (${xs.length} pts, @${tempC}°C, no conv: ${nonConvergedCount})`;
          statusEl.className = 'text-[10px] font-mono text-emerald-300';
        }
      } else if (st.tab === 'mosfet') {
        const m = readMosfetInputs();
        const name = sanitizeSpiceName(document.getElementById('csCompName').value, `${m.pol}_TEST`);
        const modLine = buildMosfetModelText({ name, pol: m.pol, vto: m.vto, kp: m.kp, lambda: m.lambda, rthJa: getRthVal() ?? 62, externalLib: false });
        let xNeg = false, yNeg = false, vMin = 0, vMax = Math.max(Math.abs(m.vto) * 3, 8);
        if (isCalibrated()) {
          const xLo = Math.min(st.calib.x1.val, st.calib.x2.val);
          const xHi = Math.max(st.calib.x1.val, st.calib.x2.val);
          xNeg = xHi <= 0;
          yNeg = Math.max(st.calib.y1.val, st.calib.y2.val) <= 0;
          vMin = xNeg ? Math.max(0, -xHi) : Math.max(0, xLo);
          vMax = xNeg ? Math.max(vMin + 0.5, -xLo) : Math.max(vMin + 0.5, xHi);
        }
        const step = Math.max(0.01, (vMax - vMin) / 140);
        const vdsLine = m.pol === 'PMOS' ? `Vds 0 d DC ${m.vdsTest.toFixed(4)}` : `Vds d 0 DC ${m.vdsTest.toFixed(4)}`;
        const vgsLine = m.pol === 'PMOS' ? 'Vgs 0 g DC 0' : 'Vgs g 0 DC 0';
        const net = `${vdsLine}\n${vgsLine}\nM1 d g 0 0 ${name} W=1 L=1\n${modLine}\n.DC Vgs ${vMin.toFixed(4)} ${vMax.toFixed(4)} ${step.toFixed(4)}\n.END`;
        const { circuit } = parseNetlistTextToCircuit(net);
        const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
          simType: 'DC', dcSource: 'Vgs', dcStart: String(vMin), dcStop: String(vMax), dcStep: String(step), ambientTempC: 25
        });
        const xs = simResult.xAxis;
        const ys = (simResult.traces['I(M1)'] || []).map(Math.abs);
        st.simOverlay = {
          tab: 'mosfet',
          curves: [{ label: `Sim. ${m.pol} (VDS=${formatSpiceCompact(m.vdsTest)}V)`, color: '#ef4444', dash: [], pts: xs.map((v, k) => ({ x: xNeg ? -v : v, y: yNeg ? -ys[k] : ys[k] })) }]
        };
        const ovPts = isCalibrated()
          ? st.points.map(pt => { const u = pxToUnits(pt.px, pt.py); return { V: Math.abs(u.x), I: Math.abs(u.y), series: 'fwd' }; })
          : [];
        plotVerificationCurve(ctx, canvas, xs, ys, '|VGS| (V)', '|ID| (A)', ovPts);
        statusEl.textContent = `✓ Barrido .DC ${m.pol} @ VDS=${formatSpiceCompact(m.vdsTest)}V OK (${xs.length} pts, no conv: ${nonConvergedCount})`;
        statusEl.className = 'text-[10px] font-mono text-emerald-300';
      } else if (st.tab === 'bjt') {
        const b = readBjtInputs();
        const vTempRaw = parseFloat(document.getElementById('csVerifyTempC')?.value);
        const tempC = Number.isFinite(vTempRaw) ? vTempRaw : (parseFloat(document.getElementById('csTempC').value) || 25);
        const name = sanitizeSpiceName(document.getElementById('csCompName').value, `${b.pol}_TEST`);
        const modLine = buildBjtModelText({ name, pol: b.pol, is: b.is, nf: b.nf, bf: b.bf, vaf: b.vaf, br: b.br, rthJa: getRthVal() ?? 200, externalLib: false });
        let xNeg = false, yNeg = false, vMin = 0.4, vMax = 0.9;
        if (isCalibrated()) {
          const xLo = Math.min(st.calib.x1.val, st.calib.x2.val);
          const xHi = Math.max(st.calib.x1.val, st.calib.x2.val);
          xNeg = xHi <= 0;
          yNeg = Math.max(st.calib.y1.val, st.calib.y2.val) <= 0;
          vMin = xNeg ? Math.max(0.05, -xHi) : Math.max(0.05, xLo);
          vMax = xNeg ? Math.max(vMin + 0.1, -xLo) : Math.max(vMin + 0.1, xHi);
        }
        const step = Math.max(0.002, (vMax - vMin) / 140);
        const vceLine = b.pol === 'PNP' ? `Vce 0 c DC ${b.vceTest.toFixed(4)}` : `Vce c 0 DC ${b.vceTest.toFixed(4)}`;
        const vbeLine = b.pol === 'PNP' ? 'Vbe 0 b DC 0' : 'Vbe b 0 DC 0';
        const net = `${vceLine}\n${vbeLine}\nQ1 c b 0 ${name}\n${modLine}\n.DC Vbe ${vMin.toFixed(4)} ${vMax.toFixed(4)} ${step.toFixed(4)}\n.END`;
        const { circuit } = parseNetlistTextToCircuit(net);
        const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
          simType: 'DC', dcSource: 'Vbe', dcStart: String(vMin), dcStop: String(vMax), dcStep: String(step), ambientTempC: tempC
        });
        const xs = simResult.xAxis;
        const ys = (simResult.traces['I(Q1)'] || []).map(Math.abs);
        st.simOverlay = {
          tab: 'bjt',
          curves: [{ label: `Sim. ${b.pol} (VCE=${formatSpiceCompact(b.vceTest)}V)`, color: '#ef4444', dash: [], pts: xs.map((v, k) => ({ x: xNeg ? -v : v, y: yNeg ? -ys[k] : ys[k] })) }]
        };
        const isYLog = st.calib.yScale === 'log';
        const plotYs = isYLog ? ys.map(i => Math.log10(Math.max(1e-12, i))) : ys;
        const ovPts = isCalibrated()
          ? st.points.map(pt => { const u = pxToUnits(pt.px, pt.py); const ic = Math.abs(u.y); return { V: Math.abs(u.x), I: isYLog ? Math.log10(Math.max(1e-12, ic)) : ic, series: 'fwd' }; })
          : [];
        plotVerificationCurve(ctx, canvas, xs, plotYs, '|VBE| (V)', isYLog ? 'log10(|IC|)' : '|IC| (A)', ovPts);
        statusEl.textContent = `✓ Barrido .DC ${b.pol} @ VCE=${formatSpiceCompact(b.vceTest)}V, ${tempC}°C OK (${xs.length} pts, no conv: ${nonConvergedCount})`;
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
        const freqs = simResult.xAxis;
        const eslVal = Math.max(0, cap.esl || 0);
        const zMags = freqs.map(f => Math.hypot(cap.esr, 2 * Math.PI * f * eslVal - 1 / (2 * Math.PI * f * cap.cVal)));
        plotVerificationCurve(ctx, canvas, freqs.map(f => Math.log10(f)), zMags.map(z => Math.log10(z)), 'log10(f)', 'log10(|Z|)', []);
        const srfTxt = cap.fRes ? `, SRF=${formatSpiceCompact(cap.fRes)}Hz` : '';
        statusEl.textContent = `✓ Barrido |Z|(f): ${formatSpiceCompact(zMags[0])}Ω @1Hz → ${formatSpiceCompact(zMags.at(-1))}Ω (ESR=${formatSpiceCompact(cap.esr)}Ω${srfTxt})`;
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
        const tMin = isCalibrated() ? Math.min(st.calib.x1.val, st.calib.x2.val) : -20;
        const tMax = isCalibrated() ? Math.max(st.calib.x1.val, st.calib.x2.val) : 140;
        const nSteps = 22;
        const temps = [];
        const rVals = [];
        const logRs = [];
        for (let k = 0; k <= nSteps; k++) {
          const T = tMin + (k / nSteps) * (tMax - tMin);
          const { simResult } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: T });
          const iVal = Math.abs(simResult.traces['I(RT1)']?.[0] || 1e-6);
          const rVal = Math.max(1e-3, 1 / iVal);
          temps.push(T);
          rVals.push(rVal);
          logRs.push(Math.log10(rVal));
        }
        st.simOverlay = {
          tab: 'therm',
          curves: [{ label: `Sim. .OP ${th.kind}`, color: '#ef4444', dash: [], pts: temps.map((T, k) => ({ x: T, y: rVals[k] })) }]
        };
        const ovPts = isCalibrated()
          ? st.points.map(pt => { const u = pxToUnits(pt.px, pt.py); return { V: u.x, I: Math.log10(Math.max(1e-3, u.y)), series: 'fwd' }; })
          : [];
        plotVerificationCurve(ctx, canvas, temps, logRs, 'T (°C)', 'log10(R)', ovPts);
        const { simResult: op25 } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 25 });
        const r25Sim = 1 / Math.max(1e-9, Math.abs(op25.traces['I(RT1)']?.[0] || 1e-6));
        statusEl.textContent = `✓ Barrido .OP T=${tMin.toFixed(0)}..${tMax.toFixed(0)}°C OK (${temps.length} pts, R@25°C = ${formatSpiceCompact(r25Sim)}Ω)`;
        statusEl.className = 'text-[10px] font-mono text-emerald-300';
      } else if (st.tab === 'pptc') {
        const p = readPptcInputs();
        const vTempRaw = parseFloat(document.getElementById('csVerifyTempC')?.value);
        const pptcTempC = Number.isFinite(vTempRaw) ? vTempRaw : 23;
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
          simType: 'TRAN', tranStep: String(tStep), tranStop: String(tStop), ambientTempC: pptcTempC
        });
        const xsMs = simResult.xAxis.map(t => t * 1000);
        const is = simResult.traces['I(F1)'] || simResult.traces['I(R_F1)'] || [];
        const iMax = Math.max(...is.map(Math.abs), 0);
        const iEnd = Math.abs(is[is.length - 1] || 0);
        const tripIdx = is.findIndex(v => Math.abs(v) < iMax * 0.5);
        const tTripSim = tripIdx >= 0 ? simResult.xAxis[tripIdx] : null;
        plotVerificationCurve(ctx, canvas, xsMs, is, 't (ms)', 'I (A)', []);

        // Superposición t_trip(I) real midiendo el disparo del solver .TRAN en 8 corrientes calibradas
        if (isCalibrated()) {
          const iTrig = 0.5 * (p.ih + p.it);
          const tau = p.tauTh || computePptcTauTh(p);
          const iLo = Math.max(iTrig * 1.15, Math.min(st.calib.x1.val, st.calib.x2.val));
          const iHi = Math.max(iLo * 1.3, Math.max(st.calib.x1.val, st.calib.x2.val));
          const simPts = [];
          for (let k = 0; k < 8; k++) {
            const iProbe = iLo * Math.pow(iHi / iLo, k / 7);
            const ratio = Math.pow(iProbe / iTrig, p.pExp);
            const tEst = Math.min(120, Math.max(1e-3, tau * Math.log(ratio / Math.max(1e-6, ratio - 1))));
            const tStopP = Math.min(150, Math.max(0.005, tEst * 2.2));
            const tStepP = tStopP / 120;
            const vP = Math.max(vSupply, iProbe * (rCold + 0.05));
            const rLP = Math.max(0.02, vP / iProbe - rCold);
            const netP = `V1 in 0 DC ${vP.toFixed(3)}\nR_F1 in out ${name}\nRload out 0 ${rLP.toFixed(5)}\n${modLine}\n.TRAN ${tStepP.toExponential(2)} ${tStopP.toExponential(2)}\n.END`;
            const { circuit: cP } = parseNetlistTextToCircuit(netP);
            const { simResult: rP } = runCircuitAnalysis(cP, { simType: 'TRAN', tranStep: String(tStepP), tranStop: String(tStopP), ambientTempC: pptcTempC });
            const arr = rP.traces['I(F1)'] || rP.traces['I(R_F1)'] || [];
            const iPeakP = Math.max(...arr.map(Math.abs), 0);
            const idxP = arr.findIndex(v => Math.abs(v) < iPeakP * 0.5);
            if (idxP >= 0 && rP.xAxis[idxP] > 0) {
              simPts.push({ x: iProbe, y: rP.xAxis[idxP] });
            }
          }
          if (simPts.length >= 2) {
            st.simOverlay = { tab: 'pptc', curves: [{ label: 'Sim. .TRAN t_trip', color: '#ef4444', dash: [], pts: simPts }] };
          }
        }

        statusEl.textContent = tTripSim !== null
          ? `✓ Disparo simulado @ ${formatSpiceCompact(tTripSim)}s (I_ini=${iMax.toFixed(2)}A → I_hold=${(iEnd * 1000).toFixed(1)}mA, no conv:${nonConvergedCount})`
          : `I_ini=${iMax.toFixed(2)}A (no disparó en ${tStop.toFixed(2)}s, sube Itest o duración)`;
        statusEl.className = tTripSim !== null ? 'text-[10px] font-mono text-emerald-300' : 'text-[10px] font-mono text-amber-300';
      }
      renderOverlay();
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
      if (DIGITIZER_TABS.includes(prevTab)) {
        if (prevTab === 'diode') saveCurrentDiodeSeries(st.series);
        st.tabBuffers[prevTab] = {
          image: st.image,
          zoom: st.zoom,
          panX: st.panX,
          panY: st.panY,
          calib: JSON.parse(JSON.stringify(st.calib)),
          points: [...st.points],
          simOverlay: st.simOverlay && st.simOverlay.tab === prevTab ? st.simOverlay : null,
          diodeSeriesBuffers: prevTab === 'diode' ? { ...st.diodeSeriesBuffers } : null,
          series: prevTab === 'diode' ? st.series : 'fwd'
        };
      }
      st.tab = btn.dataset.cstype;
      document.querySelectorAll('.cs-tab-btn').forEach(b => {
        const active = b.dataset.cstype === st.tab;
        b.className = active
          ? 'cs-tab-btn px-2.5 py-1 rounded-md font-semibold bg-cyan-500/20 text-cyan-300'
          : 'cs-tab-btn px-2.5 py-1 rounded-md text-slate-400 hover:text-white';
      });
      const showDigitizer = DIGITIZER_TABS.includes(st.tab);
      digitizerPane.classList.toggle('hidden', !showDigitizer);
      configPane.classList.toggle('lg:w-[440px]', showDigitizer);
      configPane.classList.toggle('lg:w-full', !showDigitizer);
      configPane.classList.toggle('max-w-2xl', !showDigitizer);
      configPane.classList.toggle('mx-auto', !showDigitizer);

      document.getElementById('csPanelDiode').classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('csPanelMosfet').classList.toggle('hidden', st.tab !== 'mosfet');
      document.getElementById('csPanelBjt').classList.toggle('hidden', st.tab !== 'bjt');
      document.getElementById('csPanelCap').classList.toggle('hidden', st.tab !== 'cap');
      document.getElementById('csPanelXfmr').classList.toggle('hidden', st.tab !== 'xfmr');
      document.getElementById('csPanelTherm').classList.toggle('hidden', st.tab !== 'therm');
      document.getElementById('csPanelPptc').classList.toggle('hidden', st.tab !== 'pptc');
      document.getElementById('csTempWrap').classList.toggle('hidden', st.tab !== 'diode' && st.tab !== 'bjt');
      document.getElementById('csVerifyMode')?.classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('csVerifyTempWrap')?.classList.toggle('hidden', !['diode', 'bjt', 'pptc'].includes(st.tab));

      document.getElementById('csSeriesWrap').classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('btnCsSampleMbr')?.classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('btnCsSampleBzx')?.classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('btnCsSample1n4148')?.classList.toggle('hidden', st.tab !== 'diode');
      document.getElementById('btnCsSampleMosfet').classList.toggle('hidden', st.tab !== 'mosfet');
      document.getElementById('btnCsSampleBjt').classList.toggle('hidden', st.tab !== 'bjt');
      document.getElementById('btnCsSampleTherm').classList.toggle('hidden', st.tab !== 'therm');
      document.getElementById('btnCsSamplePptc').classList.toggle('hidden', st.tab !== 'pptc');

      if (showDigitizer) {
        const buf = st.tabBuffers[st.tab];
        if (buf && buf.image) {
          if (st.tab === 'diode' && buf.diodeSeriesBuffers) {
            st.diodeSeriesBuffers = { ...buf.diodeSeriesBuffers };
            st.series = buf.series || 'fwd';
            updateSeriesButtonsUi();
          }
          st.calib = JSON.parse(JSON.stringify(buf.calib));
          st.points = [...buf.points];
          st.simOverlay = buf.simOverlay || null;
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
          st.simOverlay = null;
          if (st.tab === 'diode') loadDiodeRealSample('mbr0530');
          else loadSampleGraph(st.tab);
        }
      }

      const defaultNameRe = /^(LED_|ZENER_|CAP_|XFMR_|NTC_|PTC_|0ZCF|PPTC_|NMOS_|PMOS_|NPN_|PNP_)/i;
      const curName = document.getElementById('csCompName').value;
      if (st.tab === 'cap' && defaultNameRe.test(curName)) {
        document.getElementById('csCompName').value = 'CAP_100u_EL';
        document.getElementById('csPkgSelect').value = 'EL_8X11';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.EL_8X11.rthJa);
      } else if (st.tab === 'xfmr' && defaultNameRe.test(curName)) {
        document.getElementById('csCompName').value = 'XFMR_230_12V';
        document.getElementById('csPkgSelect').value = 'XFMR_PCB';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.XFMR_PCB.rthJa);
      } else if (st.tab === 'therm' && defaultNameRe.test(curName)) {
        const k = document.getElementById('csThermKind').value || 'NTC';
        document.getElementById('csCompName').value = k === 'PTC' ? 'PTC_CUSTOM' : 'NTC_CUSTOM';
        document.getElementById('csPkgSelect').value = 'SMD_0805';
        document.getElementById('csRthJa').value = String(k === 'PTC' ? 120 : 150);
      } else if (st.tab === 'pptc' && defaultNameRe.test(curName)) {
        document.getElementById('csCompName').value = 'PPTC_0ZCF_CUSTOM';
        document.getElementById('csPkgSelect').value = 'SMD_2920';
        document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.SMD_2920.rthJa);
      } else if (st.tab === 'mosfet' && defaultNameRe.test(curName)) {
        const p = document.getElementById('csMosPol').value || 'NMOS';
        document.getElementById('csCompName').value = `${p}_CUSTOM`;
        if (PACKAGE_THERMAL_PRESETS.TO_220_AIR) {
          document.getElementById('csPkgSelect').value = 'TO_220_AIR';
          document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.TO_220_AIR.rthJa);
        }
      } else if (st.tab === 'bjt' && defaultNameRe.test(curName)) {
        const p = document.getElementById('csBjtPol').value || 'NPN';
        document.getElementById('csCompName').value = `${p}_CUSTOM`;
        if (PACKAGE_THERMAL_PRESETS.TO_92) {
          document.getElementById('csPkgSelect').value = 'TO_92';
          document.getElementById('csRthJa').value = String(PACKAGE_THERMAL_PRESETS.TO_92.rthJa);
        }
      } else if (st.tab === 'diode' && defaultNameRe.test(curName)) {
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
      switchDiodeSeries(btn.dataset.series);
    });
  });

  document.getElementById('csFileInput').addEventListener('change', e => {
    if (e.target.files?.[0]) processImageFile(e.target.files[0]);
  });
  document.getElementById('btnCsSampleMbr')?.addEventListener('click', () => loadDiodeRealSample('mbr0530'));
  document.getElementById('btnCsSampleBzx')?.addEventListener('click', () => loadDiodeRealSample('bzx85c'));
  document.getElementById('btnCsSample1n4148')?.addEventListener('click', () => loadDiodeRealSample('1n4148'));
  document.getElementById('btnCsSampleMosfet').addEventListener('click', () => loadSampleGraph('mosfet'));
  document.getElementById('btnCsSampleBjt').addEventListener('click', () => loadSampleGraph('bjt'));
  document.getElementById('btnCsSampleTherm').addEventListener('click', () => loadSampleGraph('therm'));
  document.getElementById('btnCsSamplePptc').addEventListener('click', () => loadSampleGraph('pptc'));
  document.getElementById('btnCsLoadSampleDirect').addEventListener('click', () => {
    if (st.tab === 'diode') loadDiodeRealSample('mbr0530');
    else loadSampleGraph(st.tab);
  });
  const undoLastPoint = () => {
    if (!DIGITIZER_TABS.includes(st.tab) || st.points.length === 0) return;
    st.points.pop();
    st.simOverlay = null;
    if (st.tab === 'diode' && st.series === 'fwd' && st.points.length < 3) st.lastFit = null;
    refreshAllOutputs();
    notify(`Último punto eliminado (quedan ${st.points.length})`);
  };

  document.getElementById('btnCsResetView').addEventListener('click', fitToScreen);
  document.getElementById('btnCsUndoPt')?.addEventListener('click', undoLastPoint);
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

  // Eventos del lienzo (pan, zoom, captura con auto-snap y arrastre con umbral > 4px)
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

    st.dragScreenStart = { x: e.clientX, y: e.clientY };
    st.dragMoved = false;

    const hitR = 12 / st.zoom;
    let hitIdx = -1;
    let bestD = hitR;
    st.points.forEach((p, idx) => {
      const d = Math.hypot(coords.x - p.px, coords.y - p.py);
      if (d <= bestD) { bestD = d; hitIdx = idx; }
    });
    if (hitIdx >= 0) {
      st.simOverlay = null;
      st.dragPtIdx = hitIdx;
      renderOverlay();
    } else {
      st.simOverlay = null;
      const snapped = snapToCurvePixel(coords.x, coords.y);
      st.points.push({ px: snapped.x, py: snapped.y, series: st.series });
      st.dragPtIdx = st.points.length - 1;
      refreshAllOutputs();
    }
  });

  // Clic derecho sobre un punto capturado en el lienzo para borrarlo directamente
  viewport.addEventListener('contextmenu', e => {
    if (!st.image || !DIGITIZER_TABS.includes(st.tab)) return;
    e.preventDefault();
    if (isSimOverlayActive()) return;
    const coords = screenToImageCoords(e.clientX, e.clientY);
    const hitR = 14 / st.zoom;
    let hitIdx = -1;
    let bestD = hitR;
    st.points.forEach((p, idx) => {
      const d = Math.hypot(coords.x - p.px, coords.y - p.py);
      if (d <= bestD) { bestD = d; hitIdx = idx; }
    });
    if (hitIdx >= 0) {
      st.points.splice(hitIdx, 1);
      st.simOverlay = null;
      if (st.tab === 'diode' && st.series === 'fwd' && st.points.length < 3) st.lastFit = null;
      refreshAllOutputs();
      notify(`Punto #${hitIdx + 1} eliminado`);
    }
  });

  viewport.addEventListener('mouseleave', () => {
    if (st.hoverImg) {
      st.hoverImg = null;
      renderOverlay();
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
      const shouldPreviewSnap = !st.calibPick && st.dragPtIdx < 0 && !st.isPanning && !isSimOverlayActive();
      const snapRes = shouldPreviewSnap ? snapToCurvePixel(coords.x, coords.y) : { x: coords.x, y: coords.y, didSnap: false };
      st.hoverImg = { x: coords.x, y: coords.y, snappedX: snapRes.x, snappedY: snapRes.y, didSnap: snapRes.didSnap };
      updateLoupe(coords.x, coords.y, snapRes.didSnap ? snapRes : null);
      document.getElementById('csHdrPx').textContent = `${Math.round(coords.x)},${Math.round(coords.y)}`;
      if (isCalibrated()) {
        const u = pxToUnits(coords.x, coords.y);
        document.getElementById('csHdrX').textContent = formatSpiceCompact(u.x);
        document.getElementById('csHdrY').textContent = formatSpiceCompact(u.y);
      }
      if (st.dragPtIdx >= 0) {
        const movedEnough = st.dragMoved || (st.dragScreenStart && Math.hypot(e.clientX - st.dragScreenStart.x, e.clientY - st.dragScreenStart.y) > 4);
        if (movedEnough) {
          st.dragMoved = true;
          st.points[st.dragPtIdx] = { ...st.points[st.dragPtIdx], px: coords.x, py: coords.y };
          refreshAllOutputs();
        }
      } else {
        renderOverlay();
      }
    }
  });

  window.addEventListener('mouseup', () => {
    if (st.isPanning) {
      st.isPanning = false;
      viewport.classList.remove('cursor-grabbing');
    }
    if (st.dragPtIdx >= 0 && st.dragMoved && st.points[st.dragPtIdx]) {
      const pt = st.points[st.dragPtIdx];
      const snapped = snapToCurvePixel(pt.px, pt.py);
      st.points[st.dragPtIdx] = { ...pt, px: snapped.x, py: snapped.y };
      refreshAllOutputs();
    }
    st.dragPtIdx = -1;
    st.dragScreenStart = null;
    st.dragMoved = false;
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
    if (!isModalOpen() || !DIGITIZER_TABS.includes(st.tab)) return;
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
    } else if (!inField && DIGITIZER_TABS.includes(st.tab) && ((e.ctrlKey && e.key.toLowerCase() === 'z') || e.key === 'Delete' || e.key === 'Backspace')) {
      if (st.points.length > 0) {
        e.preventDefault();
        undoLastPoint();
      }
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
      st.simOverlay = null;
      if (st.series === 'fwd' && st.points.length < 3) st.lastFit = null;
      refreshDiodeOutputs(true);
    }
  });

  document.getElementById('btnCsClearPts').addEventListener('click', () => {
    st.points = [];
    if (st.series === 'fwd') st.lastFit = null;
    st.simOverlay = null;
    refreshDiodeOutputs(true);
  });

  document.getElementById('btnCsFitDiode').addEventListener('click', () => refreshDiodeOutputs(true));
  document.getElementById('csDiodeSubType').addEventListener('change', () => {
    const subType = document.getElementById('csDiodeSubType').value;
    if (subType) {
      document.getElementById('csParEG').value = subType === 'DS' ? '0.69' : '1.11';
      const bvEl = document.getElementById('csParBV');
      if (!st.bvConfirmed && bvEl) {
        const defBv = getDefaultBvForSubType(subType);
        bvEl.placeholder = (subType === 'D' || subType === 'DS') ? `Ej. ${defBv} (VRRM)` : `Ej. ${defBv} (Vz)`;
      }
    }
    updateRequiredFieldStyles();
    refreshDiodeOutputs(true);
  });
  document.getElementById('csAxisMap').addEventListener('change', () => refreshDiodeOutputs(true));
  document.getElementById('csTvsDir').addEventListener('change', () => updateDiodePreviewText());
  document.getElementById('csTempC').addEventListener('input', () => {
    const vTempEl = document.getElementById('csVerifyTempC');
    if (vTempEl) vTempEl.value = document.getElementById('csTempC').value;
    if (st.tab === 'diode') refreshDiodeOutputs(true);
    else if (st.tab === 'bjt') refreshBjtOutputs(true);
  });
  ['csParIS', 'csParN', 'csParRS', 'csParIBV'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => updateDiodePreviewText());
  });
  document.getElementById('csParBV').addEventListener('input', () => {
    const bvVal = parseSpiceValue(document.getElementById('csParBV').value);
    st.bvConfirmed = Number.isFinite(bvVal) && bvVal > 0;
    updateRequiredFieldStyles();
    refreshDiodeOutputs(false);
  });
  document.getElementById('csParEG').addEventListener('input', () => {
    if (st.lastFit) {
      const tempC = parseFloat(document.getElementById('csTempC').value) || 27;
      const egVal = parseFloat(document.getElementById('csParEG').value);
      if (Number.isFinite(egVal) && egVal > 0) {
        const isAtTnom = convertDiodeIsToTnom(st.lastFit.IS, tempC, st.lastFit.N, egVal, 3);
        document.getElementById('csParIS').value = isAtTnom.toExponential(3);
      }
    }
    updateDiodePreviewText();
  });

  // Controles MOSFET
  document.getElementById('csMosPtsBody').addEventListener('click', e => {
    const btn = e.target.closest('.cs-del-mos-pt');
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (!Number.isNaN(idx)) { st.points.splice(idx, 1); st.simOverlay = null; refreshMosfetOutputs(true); }
  });
  document.getElementById('btnCsClearMosPts').addEventListener('click', () => { st.points = []; st.simOverlay = null; refreshMosfetOutputs(false); });
  document.getElementById('btnCsFitMos').addEventListener('click', () => refreshMosfetOutputs(true));
  document.getElementById('csMosPol').addEventListener('change', () => {
    const pol = document.getElementById('csMosPol').value;
    updateRequiredFieldStyles();
    if (!pol) { updateMosfetPreviewText(); return; }
    const vtoVal = Math.abs(parseSpiceValue(document.getElementById('csMosVto').value) || 2.2);
    document.getElementById('csMosVto').value = pol === 'PMOS' ? `-${vtoVal}` : `${vtoVal}`;
    if (/^(NMOS|PMOS)_CUSTOM$/i.test(document.getElementById('csCompName').value)) {
      document.getElementById('csCompName').value = `${pol}_CUSTOM`;
    }
    refreshMosfetOutputs(st.points.length >= 2);
  });
  ['csMosVdsTest', 'csMosVto', 'csMosKp', 'csMosLambda'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => refreshMosfetOutputs(false));
  });
  document.getElementById('btnCsMosCalcKp').addEventListener('click', () => {
    const vto = parseSpiceValue(document.getElementById('csMosVto').value);
    const rdsOn = parseSpiceValue(document.getElementById('csMosRdson').value);
    const vgsOn = parseSpiceValue(document.getElementById('csMosVgsOn').value);
    const kp = computeMosfetKpFromRdson(vto, rdsOn, vgsOn);
    if (!kp) {
      notify('Error: verifica que |VGS| > |VTO| y RDS(on) > 0.');
      return;
    }
    document.getElementById('csMosKp').value = formatSpiceCompact(kp);
    refreshMosfetOutputs(false);
    notify(`KP calculado desde RDS(on): ${formatSpiceCompact(kp)} A/V²`);
  });

  // Controles BJT
  document.getElementById('csBjtPtsBody').addEventListener('click', e => {
    const btn = e.target.closest('.cs-del-bjt-pt');
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (!Number.isNaN(idx)) { st.points.splice(idx, 1); st.simOverlay = null; refreshBjtOutputs(true); }
  });
  document.getElementById('btnCsClearBjtPts').addEventListener('click', () => { st.points = []; st.simOverlay = null; refreshBjtOutputs(false); });
  document.getElementById('btnCsFitBjt').addEventListener('click', () => refreshBjtOutputs(true));
  document.getElementById('csBjtPol').addEventListener('change', () => {
    const pol = document.getElementById('csBjtPol').value;
    updateRequiredFieldStyles();
    if (!pol) { updateBjtPreviewText(); return; }
    if (/^(NPN|PNP)_CUSTOM$/i.test(document.getElementById('csCompName').value)) {
      document.getElementById('csCompName').value = `${pol}_CUSTOM`;
    }
    refreshBjtOutputs(false);
  });
  ['csBjtVceTest', 'csBjtIs', 'csBjtNf', 'csBjtBf', 'csBjtVaf', 'csBjtBr'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => refreshBjtOutputs(false));
  });
  document.getElementById('btnCsBjtCalcIs').addEventListener('click', () => {
    const vbe = parseSpiceValue(document.getElementById('csBjtRefVbe').value);
    const ic = parseSpiceValue(document.getElementById('csBjtRefIc').value);
    const tempC = parseFloat(document.getElementById('csTempC').value) || 25;
    const nf = readBjtInputs().nf;
    const isVal = computeBjtIsFromPoint(vbe, ic, tempC, nf);
    if (!isVal) {
      notify('Error: verifica que |VBE| > 0.1 V e |IC| > 0.');
      return;
    }
    document.getElementById('csBjtIs').value = isVal.toExponential(3);
    refreshBjtOutputs(false);
    notify(`IS calculada a ${tempC}°C: ${isVal.toExponential(2)} A`);
  });

  document.getElementById('csShowSimOverlay')?.addEventListener('change', () => renderOverlay());
  document.getElementById('csVerifyMode')?.addEventListener('change', () => {
    if (st.simOverlay && st.simOverlay.tab === 'diode') runWebspiceVerification();
  });
  document.getElementById('csVerifyTempC')?.addEventListener('input', () => {
    const val = parseFloat(document.getElementById('csVerifyTempC').value);
    if (Number.isFinite(val) && st.simOverlay && st.simOverlay.tab === st.tab) {
      runWebspiceVerification();
    }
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
    else if (st.tab === 'mosfet') updateMosfetPreviewText();
    else if (st.tab === 'bjt') updateBjtPreviewText();
    else refreshAllOutputs();
  });

  document.getElementById('csThermPtsBody').addEventListener('click', e => {
    const btn = e.target.closest('.cs-del-therm-pt');
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (!Number.isNaN(idx)) { st.points.splice(idx, 1); st.simOverlay = null; refreshThermOutputs(true); }
  });
  document.getElementById('btnCsClearThermPts').addEventListener('click', () => { st.points = []; st.simOverlay = null; refreshThermOutputs(true); });
  document.getElementById('btnCsFitTherm').addEventListener('click', () => refreshThermOutputs(true));
  document.getElementById('csThermKind').addEventListener('change', () => {
    const k = document.getElementById('csThermKind').value;
    updateRequiredFieldStyles();
    if (!k) { refreshThermOutputs(false); return; }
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
    if (!Number.isNaN(idx)) { st.points.splice(idx, 1); st.simOverlay = null; refreshPptcOutputs(true); }
  });
  document.getElementById('btnCsClearPptcPts').addEventListener('click', () => { st.points = []; st.simOverlay = null; refreshPptcOutputs(true); });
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
    const req = validateRequiredFields({ forSave: true });
    if (!req.ok) {
      notify(req.message);
      req.focusEl?.focus();
      return;
    }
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
    } else if (st.tab === 'mosfet') {
      const m = readMosfetInputs();
      compatType = m.pol;
      cleanName = sanitizeSpiceName(document.getElementById('csCompName').value, `${m.pol}_CUSTOM`);
      nativeModel = buildMosfetModelText({ name: cleanName, pol: m.pol, vto: m.vto, kp: m.kp, lambda: m.lambda, rthJa: getRthVal() ?? 62, externalLib: false });
    } else if (st.tab === 'bjt') {
      const b = readBjtInputs();
      compatType = b.pol;
      cleanName = sanitizeSpiceName(document.getElementById('csCompName').value, `${b.pol}_CUSTOM`);
      nativeModel = buildBjtModelText({ name: cleanName, pol: b.pol, is: b.is, nf: b.nf, bf: b.bf, vaf: b.vaf, br: b.br, rthJa: getRthVal() ?? 200, externalLib: false });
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
    if (st.tab === 'mosfet') {
      const m = readMosfetInputs();
      return buildMosfetModelText({ name: document.getElementById('csCompName').value, pol: m.pol, vto: m.vto, kp: m.kp, lambda: m.lambda, externalLib: true });
    }
    if (st.tab === 'bjt') {
      const b = readBjtInputs();
      return buildBjtModelText({ name: document.getElementById('csCompName').value, pol: b.pol, is: b.is, nf: b.nf, bf: b.bf, vaf: b.vaf, br: b.br, externalLib: true });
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
    const req = validateRequiredFields({ forSave: true });
    if (!req.ok) {
      notify(req.message);
      req.focusEl?.focus();
      return;
    }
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
    const req = validateRequiredFields({ forSave: true });
    if (!req.ok) {
      notify(req.message);
      req.focusEl?.focus();
      return;
    }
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
