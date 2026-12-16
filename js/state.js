// ============================================================================
// ESTADO GLOBAL DE LA APLICACIÓN Y PARÁMETROS TÉRMICOS
// ============================================================================

export const PROBE_COLORS = ['#00e5ff', '#f59e0b', '#10b981', '#f43f5e', '#a855f7', '#ec4899', '#38bdf8'];

export const APP = {
  components: [],
  wires: [], // { id, x1, y1, x2, y2 }
  probes: [], // { id, x, y, kind, unit, traceKey, nodeName, compName, color, label, visible }
  notes: [], // { id, x, y, text, color, visible }
  scopeNotes: [], // { id, probeId, traceKey, xVal, text, color, visible }
  showNotes: true,
  showScopeNotes: true,
  selectedId: null,
  selectedType: null, // 'comp' | 'wire' | 'probe' | 'note' | 'scopeNote'
  tool: 'select', // 'select' | 'wire' | 'probe' | 'place'
  probeMode: 'V', // 'V' | 'I' | 'P' | 'T'
  placeType: null,
  placeModel: null,
  libFilterType: null,
  libSearchQuery: '',
  placeRotation: 0,
  placeFlipX: false,
  placeFlipY: false,
  wireStart: null,
  wirePreviewEnd: null,
  dragging: false,
  dragOffset: { x: 0, y: 0 },
  dragSnapshot: null,
  dragMoved: false,
  panning: false,
  panStart: { x: 0, y: 0 },
  camera: { x: 0, y: 0, zoom: 1 },
  mouseWorld: { x: 0, y: 0 },
  hoveredNet: null,
  hoveredProbe: null,
  history: [],
  simResult: null,
  nodeMap: {}, // "x,y" -> "N001" o "0"
  lastOpVoltages: {},
  lastOpMetrics: {},
  spiceModels: {},
  spiceSubckts: {},
  ambientTemp: 27,
  scope: {
    cursor1: 0.25,
    cursor2: 0.75,
    activeCursor: null,
    xStartFrac: 0,
    xEndFrac: 1,
    hoverFrac: null,
    lastHoverFrac: null,
    hoverSy: null,
    normalizePerChannel: false,
    yScaleMult: 1.0,
    yOffset: 0
  }
};

export function getAmbientTempC() {
  if (typeof document !== 'undefined') {
    const el = document.getElementById('simAmbientTemp');
    if (el) {
      const val = parseFloat(el.value);
      if (isFinite(val)) return val;
    }
  }
  return isFinite(APP.ambientTemp) ? APP.ambientTemp : 27;
}

export function getThermalVoltage(tempC = null) {
  const t = tempC !== null ? tempC : getAmbientTempC();
  return (1.380649e-23 * (273.15 + t)) / 1.602176634e-19;
}

export function saveHistory() {
  APP.history.push(JSON.stringify({
    components: APP.components,
    wires: APP.wires,
    probes: APP.probes,
    notes: APP.notes,
    scopeNotes: APP.scopeNotes
  }));
  if (APP.history.length > 40) APP.history.shift();
}
