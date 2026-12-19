// ============================================================================
// PUNTO DE ENTRADA PRINCIPAL — INTERFAZ, EVENTOS Y ORQUESTACIÓN
// ============================================================================

import { formatSI, parseSpiceValue, showToast, triggerDownload, pointKey, isPointOnSegment, SCHEMATIC_SHORTCUTS, createShortcutMatcher } from './utils.js';
import { APP, PROBE_COLORS, getAmbientTempC, saveHistory } from './state.js';
import { COMPONENT_DEFS, DEFAULT_SPICE_LIBRARY, DEFAULT_RTH_JA, PACKAGE_THERMAL_PRESETS, getComponentWorldPins, computePcbTraceElectricals, computePcbViaElectricals } from './components.js';
import { parseSpiceLibraryText, applyModelToComponent, parseNetlistTextToCircuit } from './spice-parser.js';
import { runCircuitAnalysis, computeElementMetrics } from './solver.js';
import { getNodeAtWorldPoint, updateNodeListSummary, updateTopologyAndNetlist, buildCircuitElementsFromSchematic, computeRubberBandWires, computeDragWireUpdate } from './topology.js';
import { schemCanvas, screenToWorld, snapToGrid, renderSchematic, fitSchematicToView, getSchematicNoteBounds, getProbeBadgeBounds } from './schematic.js';
import { scopeCanvas, renderOscilloscope } from './scope.js';
import { evaluateMathProbes, getAvailableSignalTokens } from './math-channel.js';
import { PRESET_CIRCUITS } from './presets.js';
import { initComponentStudio } from './component-studio.js';
import { initComponentChecker, isComponentCheckable } from './component-checker.js';
import { formatSpiceCompact } from './component-studio-math.js';
import { extractProbeMetric, optimizeComponentValue } from './optimizer.js';
import { buildCsvWaveform, buildCsvIvCurve } from './csv-source.js';
import { analyzeTransientSignal, formatSignalAdvisorReport } from './signal-advisor.js';
import {
  WURTH_KINDS,
  WURTH_APPLICATIONS,
  resolveWurthCapFromProps,
  filterWurthCapacitors,
  getAvailableWurthPackages
} from './wurth-caps.js';
import {
  encodeSharePayload,
  decodeSharePayload,
  extractUsedCustomLibraryText,
  buildSharePayload,
  buildShareUrl,
  parseShareLocation,
  findCsvSourcesInComponents
} from './share-link.js';

function autoCreateInitialProbes(nodeNames) {
  const maxProbes = Math.min(4, nodeNames.length);
  for (let i = 0; i < maxProbes; i++) {
    const nName = nodeNames[i];
    const coordEntry = Object.entries(APP.nodeMap).find(([, val]) => val === nName);
    if (coordEntry) {
      const [px, py] = coordEntry[0].split(',').map(Number);
      APP.probes.push({
        id: 'probe_' + Date.now() + '_' + i,
        x: px,
        y: py,
        kind: 'V',
        unit: 'V',
        traceKey: nName,
        nodeName: nName,
        color: PROBE_COLORS[i % PROBE_COLORS.length],
        label: `V(${nName})`,
        visible: true
      });
    }
  }
}

export function runSpiceSimulation(useCustomNetlist = false) {
  try {
    let circuit;
    let simType = document.getElementById('simAnalysisType').value;

    if (useCustomNetlist) {
      const parsed = parseNetlistTextToCircuit(document.getElementById('netlistEditor').value);
      circuit = parsed.circuit;
      if (parsed.simDirective) {
        simType = parsed.simDirective.type;
        document.getElementById('simAnalysisType').value = simType;
        if (simType === 'TRAN') {
          document.getElementById('tranStep').value = parsed.simDirective.step;
          document.getElementById('tranStop').value = parsed.simDirective.stop;
        } else if (simType === 'AC') {
          document.getElementById('acPoints').value = parsed.simDirective.points;
          document.getElementById('acStart').value = parsed.simDirective.start;
          document.getElementById('acStop').value = parsed.simDirective.stop;
        } else if (simType === 'DC') {
          document.getElementById('dcSource').value = parsed.simDirective.source;
          document.getElementById('dcStart').value = parsed.simDirective.start;
          document.getElementById('dcStop').value = parsed.simDirective.stop;
          document.getElementById('dcStep').value = parsed.simDirective.step;
        }
        ['TRAN', 'AC', 'DC', 'OP'].forEach(t => {
          document.getElementById(`params-${t}`).classList.toggle('hidden', t !== simType);
        });
        document.getElementById('simTypeTag').textContent = `.${simType}`;
        document.getElementById('scopeTitle').textContent = simType === 'AC' ? 'DIAGRAMA DE BODE (dB / FASE)' : 'OSCILOSCOPIO DIGITAL';
      }
    } else {
      updateTopologyAndNetlist();
      if (!Object.values(APP.nodeMap).includes('0')) {
        showToast('Falta conectar una referencia a Tierra (GND) en el circuito', true);
        return;
      }
      const missingSubckts = APP.components
        .filter(c => c.props?.isSubckt && c.props?.model && !APP.spiceSubckts[c.props.model])
        .map(c => c.props.model);
      if (missingSubckts.length > 0) {
        const uniq = Array.from(new Set(missingSubckts)).join(', ');
        showToast(`Aviso: falta .SUBCKT (${uniq}) en Librerías; carga el .LIB para precisión completa`, true);
      }
      circuit = buildCircuitElementsFromSchematic();
    }

    if (circuit.numNodes === 0) {
      showToast('Conecta al menos un componente y referencia a Tierra (GND)', true);
      return;
    }

    const config = {
      simType,
      ambientTempC: getAmbientTempC(),
      tranStop: document.getElementById('tranStop').value,
      tranStep: document.getElementById('tranStep').value,
      tranMethod: document.getElementById('tranMethod').value,
      acStart: document.getElementById('acStart').value,
      acStop: document.getElementById('acStop').value,
      acPoints: document.getElementById('acPoints').value,
      dcSource: document.getElementById('dcSource').value,
      dcStart: document.getElementById('dcStart').value,
      dcStop: document.getElementById('dcStop').value,
      dcStep: document.getElementById('dcStep').value
    };

    const { opSol, simResult, nonConvergedCount } = runCircuitAnalysis(circuit, config);
    APP.simResult = simResult;
    evaluateMathProbes(APP.simResult, APP.probes);

    APP.lastOpVoltages = { '0': 0 };
    circuit.nodeNames.forEach((nName, idx) => {
      APP.lastOpVoltages[nName] = opSol.x[idx] || 0;
    });
    APP.lastOpMetrics = computeElementMetrics(circuit, opSol.x, true, config.ambientTempC);

    const opLines = [`=== Punto de Operación DC (.OP) [Iteraciones: ${opSol.iters}] ===`];
    circuit.nodeNames.forEach((nName, idx) => {
      opLines.push(`V(${nName}) = ${formatSI(opSol.x[idx], 'V', 4)}`);
    });
    for (const el of circuit.elements) {
      if (el.type === 'V' || el.type === 'L') {
        const cur = opSol.x[circuit.numNodes + el.branch] || 0;
        opLines.push(`I(${el.name}) = ${formatSI(cur, 'A', 4)}`);
      }
    }
    document.getElementById('opResultsText').textContent = opLines.join('\n');
    updateNodeListSummary();

    if (APP.probes.length === 0 && circuit.nodeNames.length > 0) {
      autoCreateInitialProbes(circuit.nodeNames);
    }

    const badge = document.getElementById('simStatusBadge');
    badge.classList.remove('hidden');
    badge.classList.add('flex');
    if (nonConvergedCount > 0) {
      badge.classList.remove('border-emerald-500/30', 'text-emerald-400');
      badge.classList.add('border-amber-500/40', 'text-amber-300');
      document.getElementById('simStatusText').textContent = `.${simType} (${nonConvergedCount} pasos sin conv.)`;
      showToast(`Advertencia: ${nonConvergedCount} paso(s) no alcanzaron convergencia exacta`, true);
    } else {
      badge.classList.remove('border-amber-500/40', 'text-amber-300');
      badge.classList.add('border-emerald-500/30', 'text-emerald-400');
      document.getElementById('simStatusText').textContent = `Simulación .${simType} OK`;
    }

    updateChannelChips();
    renderSchematic();
    renderOscilloscope();
  } catch (err) {
    console.error(err);
    showToast(`Error en simulación: ${err.message}`, true);
  }
}

function switchInspectorTab(target) {
  document.querySelectorAll('.tab-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === target);
    b.classList.remove('text-cyan-400');
  });
  ['props', 'libs', 'sim', 'netlist'].forEach(t => {
    document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== target);
  });
}

function deleteLibraryEntry(name, isSubckt) {
  const editor = document.getElementById('spiceLibraryEditor');
  const lines = editor.value.split(/\r?\n/);
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = [];
  if (isSubckt) {
    let skipping = false;
    const startRe = new RegExp(`^\\s*\\.SUBCKT\\s+${esc}\\b`, 'i');
    for (let i = 0; i < lines.length; i++) {
      if (!skipping && startRe.test(lines[i])) {
        if (out.length > 0 && /^\s*\*\s*@others\b/i.test(out[out.length - 1])) out.pop();
        skipping = true;
        continue;
      }
      if (skipping) {
        if (/^\s*\.ENDS\b/i.test(lines[i])) skipping = false;
        continue;
      }
      out.push(lines[i]);
    }
  } else {
    let skippingCont = false;
    const modRe = new RegExp(`^\\s*\\.MODEL\\s+${esc}\\b`, 'i');
    for (const line of lines) {
      if (modRe.test(line)) {
        skippingCont = true;
        continue;
      }
      if (skippingCont) {
        if (/^\s*\+/.test(line)) continue;
        skippingCont = false;
      }
      out.push(line);
    }
  }
  loadAndApplyLibraryText(out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), true);
  showToast(`Eliminado del catálogo: ${name}`);
}

function renderParsedModelsCatalog() {
  const container = document.getElementById('parsedModelsList');
  if (!container) return;
  container.innerHTML = '';

  const filterType = APP.libFilterType;
  if (filterType) {
    const bar = document.createElement('div');
    bar.className = 'flex items-center justify-between bg-cyan-500/10 border border-cyan-500/30 rounded-lg px-2 py-1 text-[10px] mb-1';
    bar.innerHTML = `
      <span class="text-cyan-300 font-semibold">Filtrado por: ${filterType}</span>
      <button id="btnClearLibFilter" class="text-slate-300 hover:text-white underline">Ver todos</button>
    `;
    container.appendChild(bar);
    bar.querySelector('#btnClearLibFilter').addEventListener('click', () => {
      APP.libFilterType = null;
      renderParsedModelsCatalog();
    });
  }

  const subCompat = ['D', 'DZ', 'DS', 'TVS', 'NPN', 'PNP', 'NMOS', 'PMOS', 'SUBCKT'];
  const q = (APP.libSearchQuery || '').trim().toLowerCase();
  const subList = Object.values(APP.spiceSubckts).filter(s => {
    if (filterType === 'SUBCKT') {
      if (!s.isOthers && s.compatType !== 'SUBCKT') return false;
    } else if (filterType && !(subCompat.includes(filterType) && s.compatType === filterType)) {
      return false;
    }
    if (!q && s.isHelperSubckt) return false;
    if (!q) return true;
    return s.name.toLowerCase().includes(q) || (s.compatType || '').toLowerCase().includes(q) || s.pins.join(' ').toLowerCase().includes(q);
  });
  const modList = Object.values(APP.spiceModels).filter(m => {
    if (filterType && m.type !== filterType) return false;
    if (!q) return true;
    const paramStr = Object.entries(m.params).map(([k, v]) => `${k}=${v}`).join(' ').toLowerCase();
    return m.name.toLowerCase().includes(q) || m.type.toLowerCase().includes(q) || paramStr.includes(q);
  });

  if (subList.length === 0 && modList.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'text-slate-500 italic text-[11px]';
    empty.textContent = (filterType || q)
      ? `No hay modelos compatibles${filterType ? ' con ' + filterType : ''}${q ? ' para "' + APP.libSearchQuery.trim() + '"' : ''}.`
      : 'No hay modelos .MODEL o .SUBCKT válidos cargados.';
    container.appendChild(empty);
    return;
  }

  const onSelectCatalogItem = (modelName, modelType) => {
    const targetType = COMPONENT_DEFS[modelType] ? modelType : APP.placeType;
    if (targetType && COMPONENT_DEFS[targetType]) {
      APP.tool = 'place';
      APP.placeType = targetType;
      document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
      const leftBtn = document.querySelector(`.tool-btn[data-comp="${targetType}"]`);
      if (leftBtn) leftBtn.classList.add('active');
      document.getElementById('hudMode').textContent = `COLOCAR: ${COMPONENT_DEFS[targetType].short} (${modelName})`;
    }
    APP.placeModel = modelName;
    if (APP.selectedType === 'comp' && APP.selectedId) {
      const comp = APP.components.find(c => c.id === APP.selectedId);
      if (comp && (!targetType || comp.type === targetType)) {
        saveHistory();
        applyModelToComponent(comp, modelName);
        updateTopologyAndNetlist();
        renderPropertyInspector();
      }
    }
    renderSchematic();
    renderParsedModelsCatalog();
    showToast(`Seleccionado para colocar: ${modelName}`);
  };

  const escapeHtml = (str) => String(str || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  subList.forEach(s => {
    const isActive = APP.placeModel === s.name;
    const card = document.createElement('div');
    const borderCls = s.pinStatus === 'mismatch'
      ? (isActive ? 'border-amber-400 ring-1 ring-amber-400/50' : 'border-amber-500/60 hover:border-amber-400')
      : (isActive ? 'border-cyan-400 ring-1 ring-cyan-400/50' : 'border-purple-500/40 hover:border-purple-400');
    card.className = `bg-lab-surface/80 border ${borderCls} rounded-lg p-2 space-y-0.5 cursor-pointer transition`;
    const pinSummaryText = s.pinSummary || s.pins.join(', ');
    const pinBadgeColor = s.pinStatus === 'ok' ? 'text-emerald-300' : (s.pinStatus === 'mismatch' ? 'text-amber-300' : 'text-slate-400');
    const warnHtml = s.pinWarning
      ? `<div class="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-1.5 py-0.5 mt-1 leading-tight">⚠ ${escapeHtml(s.pinWarning)}</div>`
      : '';
    const canCheckSub = !s.isHelperSubckt && ['D', 'DS', 'DZ', 'TVS', 'NPN', 'PNP', 'NMOS', 'PMOS'].includes(s.compatType);
    const checkSubBtn = canCheckSub
      ? `<button class="btn-check-lib px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/40 text-amber-300 text-[10px] leading-none transition" title="Comprobar curva característica en el solver">⚡</button>`
      : '';
    card.innerHTML = `
      <div class="flex items-center justify-between gap-1">
        <span class="font-bold text-purple-300 truncate">${escapeHtml(s.name)}</span>
        <div class="flex items-center gap-1 shrink-0">
          ${checkSubBtn}
          <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-purple-300 border border-purple-500/40">${s.isHelperSubckt ? 'Auxiliar' : (s.isOthers ? 'Others' : (s.compatType === 'SUBCKT' ? `IC ${s.pins.length}P` : '.SUBCKT ' + (s.compatType || s.pins.length + 'P')))}</span>
          <button class="btn-del-lib px-1 text-slate-400 hover:text-red-400 font-bold leading-none" title="Eliminar del catálogo">&times;</button>
        </div>
      </div>
      <div class="text-[10px] text-slate-400 truncate">${s.lines.length} elem. · <span class="${pinBadgeColor} font-mono">Pines: ${escapeHtml(pinSummaryText)}</span></div>
      ${warnHtml}
    `;
    const subCheckEl = card.querySelector('.btn-check-lib');
    if (subCheckEl) {
      subCheckEl.addEventListener('click', e => {
        e.stopPropagation();
        componentChecker.openForSubckt(s);
      });
    }
    card.querySelector('.btn-del-lib').addEventListener('click', e => {
      e.stopPropagation();
      deleteLibraryEntry(s.name, true);
    });
    card.addEventListener('click', () => onSelectCatalogItem(s.name, s.isOthers ? 'SUBCKT' : (s.compatType || 'SUBCKT')));
    container.appendChild(card);
  });

  modList.forEach(m => {
    const isActive = APP.placeModel === m.name;
    const paramSummary = Object.entries(m.params).map(([k, v]) => `${k}=${v}`).join(' ');
    const card = document.createElement('div');
    card.className = `bg-lab-surface/80 border ${isActive ? 'border-cyan-400 ring-1 ring-cyan-400/50' : 'border-lab-border hover:border-cyan-500/50'} rounded-lg p-2 space-y-0.5 cursor-pointer transition`;
    const checkModBtn = isComponentCheckable(m.type)
      ? `<button class="btn-check-lib px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/40 text-amber-300 text-[10px] leading-none transition" title="Comprobar curva característica en el solver">⚡</button>`
      : '';
    card.innerHTML = `
      <div class="flex items-center justify-between gap-1">
        <span class="font-bold text-cyan-300 truncate">${m.name}</span>
        <div class="flex items-center gap-1 shrink-0">
          ${checkModBtn}
          <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700">${m.type}</span>
          <button class="btn-del-lib px-1 text-slate-400 hover:text-red-400 font-bold leading-none" title="Eliminar del catálogo">&times;</button>
        </div>
      </div>
      <div class="text-[10px] text-slate-400 truncate" title="${paramSummary}">${paramSummary}</div>
    `;
    const modCheckEl = card.querySelector('.btn-check-lib');
    if (modCheckEl) {
      modCheckEl.addEventListener('click', e => {
        e.stopPropagation();
        componentChecker.openForModel(m);
      });
    }
    card.querySelector('.btn-del-lib').addEventListener('click', e => {
      e.stopPropagation();
      deleteLibraryEntry(m.name, false);
    });
    card.addEventListener('click', () => onSelectCatalogItem(m.name, m.type));
    container.appendChild(card);
  });
}

function undoHistory() {
  if (APP.history.length === 0) return;
  const prev = JSON.parse(APP.history.pop());
  APP.components = prev.components;
  APP.wires = prev.wires;
  APP.probes = prev.probes;
  APP.notes = prev.notes || [];
  APP.scopeNotes = prev.scopeNotes || [];
  selectEntity(null, null);
  updateTopologyAndNetlist();
  updateChannelChips();
  renderSchematic();
  renderOscilloscope();
  showToast('Acción deshecha');
}

function setTool(toolName, compType = null) {
  APP.tool = toolName;
  APP.placeType = compType;
  APP.placeModel = null;
  APP.placeRotation = 0;
  APP.placeFlipX = false;
  APP.placeFlipY = false;
  APP.wireStart = null;
  APP.wirePreviewEnd = null;

  document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
  if (toolName === 'place' && compType) {
    const btn = document.querySelector(`.tool-btn[data-comp="${compType}"]`);
    if (btn) btn.classList.add('active');
    document.getElementById('hudMode').textContent = `COLOCAR: ${COMPONENT_DEFS[compType].short}`;
    APP.libFilterType = compType;
    switchInspectorTab('libs');
    renderParsedModelsCatalog();
  } else {
    const btn = document.querySelector(`.tool-btn[data-tool="${toolName}"]`);
    if (btn) btn.classList.add('active');
    const labels = { select: 'SELECCIÓN', wire: 'CABLEADO [W]', probe: `SONDA ${APP.probeMode} [P]` };
    document.getElementById('hudMode').textContent = `MODO: ${labels[toolName] || toolName.toUpperCase()}`;
  }
  renderSchematic();
}

function generateNextDesignator(type) {
  const def = COMPONENT_DEFS[type];
  if (type === 'GND') return 'GND';
  const prefix = def.prefix;
  let idx = 1;
  const existing = new Set(APP.components.map(c => c.name));
  while (existing.has(`${prefix}${idx}`)) idx++;
  return `${prefix}${idx}`;
}

function selectEntity(type, id) {
  APP.selectedType = type;
  APP.selectedId = id;
  if (['comp', 'probe', 'note', 'scopeNote'].includes(type) && id && (APP.tool === 'select' || type === 'note' || type === 'scopeNote')) {
    switchInspectorTab('props');
  }
  renderPropertyInspector();
  renderSchematic();
}

function rotateSelectedOrGhost() {
  if (APP.tool === 'place') {
    APP.placeRotation = (APP.placeRotation + 90) % 360;
    renderSchematic();
    return;
  }
  if (APP.selectedType === 'comp' && APP.selectedId) {
    const comp = APP.components.find(c => c.id === APP.selectedId);
    if (comp) {
      saveHistory();
      comp.rotation = ((comp.rotation || 0) + 90) % 360;
      updateTopologyAndNetlist();
      renderPropertyInspector();
      renderSchematic();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
    }
  }
}

function mirrorSelectedOrGhost(axis) {
  const key = axis === 'x' ? 'flipX' : 'flipY';
  if (APP.tool === 'place') {
    if (axis === 'x') APP.placeFlipX = !APP.placeFlipX;
    else APP.placeFlipY = !APP.placeFlipY;
    renderSchematic();
    return;
  }
  if (APP.selectedType === 'comp' && APP.selectedId) {
    const comp = APP.components.find(c => c.id === APP.selectedId);
    if (comp) {
      saveHistory();
      comp[key] = !comp[key];
      updateTopologyAndNetlist();
      renderPropertyInspector();
      renderSchematic();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
    }
  }
}

function deleteSelected() {
  if (!APP.selectedId) return;
  saveHistory();
  if (APP.selectedType === 'comp') {
    APP.components = APP.components.filter(c => c.id !== APP.selectedId);
  } else if (APP.selectedType === 'wire') {
    APP.wires = APP.wires.filter(w => w.id !== APP.selectedId);
  } else if (APP.selectedType === 'probe') {
    APP.probes = APP.probes.filter(p => p.id !== APP.selectedId);
    updateChannelChips();
  } else if (APP.selectedType === 'note') {
    APP.notes = APP.notes.filter(n => n.id !== APP.selectedId);
  } else if (APP.selectedType === 'scopeNote') {
    APP.scopeNotes = APP.scopeNotes.filter(n => n.id !== APP.selectedId);
  }
  selectEntity(null, null);
  updateTopologyAndNetlist();
  renderSchematic();
  renderOscilloscope();
}

function buildComponentPalette() {
  const list = document.getElementById('componentPaletteList');
  list.innerHTML = '';
  Object.entries(COMPONENT_DEFS).forEach(([type, def]) => {
    if (def.hiddenFromMainPalette) return;
    const btn = document.createElement('button');
    btn.dataset.comp = type;
    btn.title = `${def.label} (${def.category})${def.shortcut ? ` [${def.shortcut}]` : ''}`;
    btn.className = 'tool-btn w-full p-2 rounded-lg border border-transparent hover:bg-lab-surface flex items-center gap-2.5 text-left transition';
    btn.innerHTML = `
      <span class="w-9 h-6 px-1 rounded flex items-center justify-center font-mono text-[9.5px] leading-none font-bold shrink-0 border" style="color:${def.color}; border-color:${def.color}55; background:${def.color}15">
        ${def.short.slice(0, 4)}
      </span>
      <div class="hidden sm:block overflow-hidden flex-1 min-w-0">
        <div class="flex items-center justify-between gap-1.5">
          <span class="text-xs font-medium truncate text-slate-200">${def.label}</span>
          ${def.shortcut ? `<span class="text-[10px] font-mono text-slate-500 shrink-0">${def.shortcut}</span>` : ''}
        </div>
        <div class="text-[10px] text-slate-500">${def.category}</div>
      </div>
    `;
    btn.addEventListener('click', () => setTool('place', type));
    list.appendChild(btn);
  });

  const othersList = Object.values(APP.spiceSubckts).filter(s => (s.isOthers || s.compatType === 'SUBCKT') && !s.isHelperSubckt);
  if (othersList.length > 0) {
    const hdr = document.createElement('div');
    hdr.className = 'pt-2 pb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-purple-400 border-t border-lab-border mt-2 hidden sm:block';
    hdr.textContent = 'Subcircuitos / ICs';
    list.appendChild(hdr);

    othersList.forEach(s => {
      const btn = document.createElement('button');
      btn.dataset.comp = 'SUBCKT';
      btn.dataset.subckt = s.name;
      btn.title = `${s.name} (.SUBCKT · ${s.pins.length} pines)`;
      btn.className = 'tool-btn w-full p-2 rounded-lg border border-transparent hover:bg-lab-surface flex items-center gap-2.5 text-left transition';
      btn.innerHTML = `
        <span class="w-9 h-6 px-1 rounded flex items-center justify-center font-mono text-[9.5px] leading-none font-bold shrink-0 border" style="color:#a855f7; border-color:#a855f755; background:#a855f715">
          IC
        </span>
        <div class="hidden sm:block overflow-hidden">
          <div class="text-xs font-medium truncate text-purple-200">${s.name}</div>
          <div class="text-[10px] text-slate-500">.SUBCKT (${s.pins.length}P)</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        setTool('place', 'SUBCKT');
        APP.placeModel = s.name;
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('hudMode').textContent = `COLOCAR: ${s.name}`;
        renderParsedModelsCatalog();
        renderSchematic();
      });
      list.appendChild(btn);
    });
  }
}

const NOTE_COLORS = ['#fde047', '#00e5ff', '#34d399', '#f472b6', '#fb923c', '#c084fc'];

function syncNoteVisibilityToggles() {
  const chkSchem = document.getElementById('chkShowSchemNotes');
  const chkScope = document.getElementById('chkShowScopeNotes');
  if (chkSchem) chkSchem.checked = APP.showNotes !== false;
  if (chkScope) chkScope.checked = APP.showScopeNotes !== false;
}

function renderProjectNotesList() {
  const box = document.getElementById('projectNotesList');
  if (!box) return;
  const total = (APP.notes?.length || 0) + (APP.scopeNotes?.length || 0);
  if (total === 0) {
    box.innerHTML = '';
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = `<div class="text-[10px] uppercase tracking-wider font-semibold text-yellow-300">Notas del Proyecto (${total}) · solo en .JSON</div>`;

  const addItem = (item, kind) => {
    const row = document.createElement('div');
    row.className = 'flex items-center gap-1.5 bg-lab-surface/80 border border-lab-border rounded px-2 py-1 text-[11px]';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = item.visible !== false;
    chk.className = 'accent-yellow-400 rounded shrink-0 cursor-pointer';
    chk.title = 'Activar/desactivar esta nota';
    chk.addEventListener('change', e => {
      saveHistory();
      item.visible = e.target.checked;
      renderSchematic();
      renderOscilloscope();
    });
    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'flex-1 text-left truncate text-slate-200 hover:text-yellow-200';
    const tag = kind === 'scopeNote' ? `[${item.traceKey || 'Traza'}]` : '[Esquema]';
    btnEdit.textContent = `${tag} ${String(item.text || 'Nota').replace(/\s+/g, ' ')}`;
    btnEdit.addEventListener('click', () => selectEntity(kind, item.id));
    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'text-slate-500 hover:text-red-400 px-1 font-bold leading-none';
    btnDel.innerHTML = '&times;';
    btnDel.title = 'Eliminar nota';
    btnDel.addEventListener('click', () => {
      saveHistory();
      if (kind === 'note') APP.notes = APP.notes.filter(n => n.id !== item.id);
      else APP.scopeNotes = APP.scopeNotes.filter(n => n.id !== item.id);
      renderProjectNotesList();
      renderSchematic();
      renderOscilloscope();
    });
    row.appendChild(chk);
    row.appendChild(btnEdit);
    row.appendChild(btnDel);
    box.appendChild(row);
  };

  (APP.notes || []).forEach(n => addItem(n, 'note'));
  (APP.scopeNotes || []).forEach(n => addItem(n, 'scopeNote'));
}

function renderPropertyInspector() {
  const noSel = document.getElementById('noSelectionMsg');
  const editor = document.getElementById('componentEditor');
  const fieldsBox = document.getElementById('propFieldsContainer');

  if (!APP.selectedId || !['comp', 'probe', 'note', 'scopeNote'].includes(APP.selectedType)) {
    noSel.classList.remove('hidden');
    editor.classList.add('hidden');
    renderProjectNotesList();
    return;
  }

  const rotateBtn = document.getElementById('btnPropRotate');
  if (APP.selectedType === 'note' || APP.selectedType === 'scopeNote') {
    const isScope = APP.selectedType === 'scopeNote';
    const note = isScope
      ? APP.scopeNotes.find(n => n.id === APP.selectedId)
      : APP.notes.find(n => n.id === APP.selectedId);
    if (!note) {
      noSel.classList.remove('hidden');
      editor.classList.add('hidden');
      renderProjectNotesList();
      return;
    }
    noSel.classList.add('hidden');
    editor.classList.remove('hidden');
    if (rotateBtn) rotateBtn.classList.add('hidden');

    document.getElementById('propCompTitle').textContent = isScope ? 'Nota en Traza Osciloscopio' : 'Nota en Esquema';
    document.getElementById('propCompNodes').textContent = isScope
      ? `Anclada a ${note.traceKey || 'Traza'} · X = ${formatSI(Number(note.xVal) || 0, APP.simResult?.xUnit || '', 3)}`
      : `Posición (${note.x}, ${note.y}) · se guarda en .JSON`;
    fieldsBox.innerHTML = '';

    if (isScope) {
      const prWrap = document.createElement('div');
      prWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Traza / Sonda anclada</label>`;
      const prSel = document.createElement('select');
      prSel.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs text-white focus:border-yellow-400 focus:outline-none';
      APP.probes.forEach(pr => {
        const tk = pr.traceKey || pr.nodeName;
        const opt = document.createElement('option');
        opt.value = pr.id;
        opt.textContent = `${pr.label || tk}`;
        if (note.probeId === pr.id || (!note.probeId && note.traceKey === tk)) opt.selected = true;
        prSel.appendChild(opt);
      });
      prSel.addEventListener('change', () => {
        const pr = APP.probes.find(p => p.id === prSel.value);
        if (!pr) return;
        saveHistory();
        note.probeId = pr.id;
        note.traceKey = pr.traceKey || pr.nodeName;
        renderPropertyInspector();
        renderOscilloscope();
      });
      prWrap.appendChild(prSel);
      fieldsBox.appendChild(prWrap);

      const xWrap = document.createElement('div');
      xWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Posición X (${APP.simResult?.xUnit || 's / Hz / V'})</label>`;
      const xInp = document.createElement('input');
      xInp.type = 'text';
      xInp.value = formatSpiceCompact(Number(note.xVal) || 0);
      xInp.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs font-mono text-white focus:border-yellow-400 focus:outline-none';
      xInp.addEventListener('change', () => {
        const v = parseSpiceValue(xInp.value);
        if (!Number.isFinite(v)) return;
        saveHistory();
        note.xVal = v;
        renderPropertyInspector();
        renderOscilloscope();
      });
      xWrap.appendChild(xInp);
      fieldsBox.appendChild(xWrap);
    }

    const txtWrap = document.createElement('div');
    txtWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Texto de la nota</label>`;
    const ta = document.createElement('textarea');
    ta.rows = 3;
    ta.value = note.text || '';
    ta.placeholder = 'Escribe tu anotación técnica...';
    ta.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs text-white focus:border-yellow-400 focus:outline-none resize-y';
    ta.addEventListener('input', () => {
      note.text = ta.value;
      if (isScope) renderOscilloscope();
      else renderSchematic();
    });
    ta.addEventListener('change', () => {
      saveHistory();
      note.text = ta.value;
      if (isScope) renderOscilloscope();
      else renderSchematic();
    });
    txtWrap.appendChild(ta);
    fieldsBox.appendChild(txtWrap);

    const visWrap = document.createElement('div');
    visWrap.className = 'pt-1';
    visWrap.innerHTML = `
      <label class="flex items-center gap-2 text-xs text-slate-200 cursor-pointer bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 hover:border-yellow-400/50 transition">
        <input type="checkbox" ${note.visible !== false ? 'checked' : ''} class="accent-yellow-400 rounded">
        <span>Nota activa / visible</span>
      </label>
    `;
    visWrap.querySelector('input').addEventListener('change', e => {
      saveHistory();
      note.visible = e.target.checked;
      if (isScope) renderOscilloscope();
      else renderSchematic();
    });
    fieldsBox.appendChild(visWrap);

    const colWrap = document.createElement('div');
    colWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Color de nota</label>`;
    const swatches = document.createElement('div');
    swatches.className = 'flex flex-wrap gap-1.5';
    NOTE_COLORS.forEach(cHex => {
      const b = document.createElement('button');
      b.type = 'button';
      const active = (note.color || '#fde047').toLowerCase() === cHex.toLowerCase();
      b.className = `w-6 h-6 rounded-full border-2 transition ${active ? 'border-white scale-110' : 'border-transparent opacity-80 hover:opacity-100'}`;
      b.style.backgroundColor = cHex;
      b.addEventListener('click', () => {
        saveHistory();
        note.color = cHex;
        renderPropertyInspector();
        if (isScope) renderOscilloscope();
        else renderSchematic();
      });
      swatches.appendChild(b);
    });
    colWrap.appendChild(swatches);
    fieldsBox.appendChild(colWrap);
    return;
  }
  if (APP.selectedType === 'probe') {
    const probe = APP.probes.find(p => p.id === APP.selectedId);
    if (!probe) {
      noSel.classList.remove('hidden');
      editor.classList.add('hidden');
      return;
    }
    noSel.classList.add('hidden');
    editor.classList.remove('hidden');
    if (rotateBtn) rotateBtn.classList.add('hidden');

    const isMath = probe.kind === 'M';
    const kindMap = { V: 'Tensión (V)', I: 'Corriente (I)', P: 'Potencia (P)', T: 'Temperatura (T)', M: 'Matemático (fx)' };
    const kindName = kindMap[probe.kind || 'V'] || 'Sonda';
    const baseTrace = probe.traceKey || probe.nodeName || '';
    document.getElementById('propCompTitle').textContent = isMath ? 'Canal Matemático (Math)' : `Sonda de ${kindName}`;
    document.getElementById('propCompNodes').textContent = isMath
      ? (probe._mathError ? `Error: ${probe._mathError}` : `Expresión: ${probe.expr || '—'}`)
      : `Traza SPICE: ${probe.kind === 'I' || probe.kind === 'P' || probe.kind === 'T' ? baseTrace : `V(${baseTrace})`}`;
    fieldsBox.innerHTML = '';

    const nameWrap = document.createElement('div');
    nameWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Nombre / Etiqueta en Osciloscopio</label>`;
    const nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.value = probe.label || baseTrace;
    nameInp.placeholder = baseTrace;
    nameInp.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none';
    const commitProbeLabel = () => {
      const next = nameInp.value.trim() || (isMath ? 'Math' : (probe.kind && probe.kind !== 'V' ? baseTrace : `V(${baseTrace})`));
      if (next === probe.label) return;
      saveHistory();
      probe.label = next;
      if (isMath && APP.simResult) evaluateMathProbes(APP.simResult, APP.probes);
      updateChannelChips();
      renderSchematic();
      renderOscilloscope();
      showToast(`${isMath ? 'Canal' : 'Sonda'} renombrado a "${next}"`);
    };
    nameInp.addEventListener('change', commitProbeLabel);
    nameInp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        nameInp.blur();
      }
    });
    nameWrap.appendChild(nameInp);
    fieldsBox.appendChild(nameWrap);

    if (isMath) {
      const exprWrap = document.createElement('div');
      exprWrap.className = 'space-y-1.5';
      exprWrap.innerHTML = `<label class="block text-[11px] text-fuchsia-300 font-semibold">Fórmula Matemática</label>`;
      const exprTa = document.createElement('textarea');
      exprTa.rows = 2;
      exprTa.spellcheck = false;
      exprTa.value = probe.expr || '';
      exprTa.placeholder = 'Ej: V(N001) - V(N002)   o   integ(V(out) * I(RL))';
      exprTa.className = 'w-full bg-[#070a10] border border-fuchsia-500/40 rounded px-2.5 py-1.5 text-xs font-mono text-fuchsia-200 focus:border-fuchsia-400 focus:outline-none resize-y';

      const errBox = document.createElement('div');
      errBox.className = `text-[10px] font-mono px-2 py-1 rounded ${probe._mathError ? 'bg-red-950/50 border border-red-500/40 text-red-300' : 'hidden'}`;
      errBox.textContent = probe._mathError || '';

      const applyMathExpr = (withHistory = false) => {
        const nextExpr = exprTa.value;
        if (withHistory && nextExpr !== probe.expr) saveHistory();
        probe.expr = nextExpr;
        if (APP.simResult) evaluateMathProbes(APP.simResult, APP.probes);
        else probe._mathError = null;
        if (probe._mathError) {
          errBox.textContent = probe._mathError;
          errBox.classList.remove('hidden');
          document.getElementById('propCompNodes').textContent = `Error: ${probe._mathError}`;
        } else {
          errBox.textContent = '';
          errBox.classList.add('hidden');
          document.getElementById('propCompNodes').textContent = `Expresión: ${probe.expr || '—'}`;
        }
        updateChannelChips();
        renderOscilloscope();
      };

      exprTa.addEventListener('input', () => applyMathExpr(false));
      exprTa.addEventListener('change', () => applyMathExpr(true));

      const insertIntoExpr = (snippet) => {
        const start = exprTa.selectionStart ?? exprTa.value.length;
        const end = exprTa.selectionEnd ?? exprTa.value.length;
        const before = exprTa.value.slice(0, start);
        const after = exprTa.value.slice(end);
        exprTa.value = before + snippet + after;
        const caret = start + snippet.length;
        exprTa.focus();
        exprTa.setSelectionRange(caret, caret);
        applyMathExpr(true);
      };

      exprWrap.appendChild(exprTa);
      exprWrap.appendChild(errBox);

      const hint = document.createElement('div');
      hint.className = 'text-[10px] text-slate-400';
      hint.textContent = 'Operadores: + - * / ^ · Funciones: abs(), sqrt(), ddt(), integ(), avg()';
      exprWrap.appendChild(hint);

      // Plantillas rápidas
      const tplRow = document.createElement('div');
      tplRow.className = 'flex flex-wrap gap-1 pt-0.5';
      const sigs = getAvailableSignalTokens(APP.nodeMap, APP.probes, APP.simResult);
      const sA = sigs[0] || 'V(N001)';
      const sB = sigs[1] || 'V(N002)';
      const sI = sigs.find(s => /^I\(/i.test(s)) || 'I(R1)';
      const templates = [
        { label: 'A - B', val: `${sA} - ${sB}`, unit: 'V' },
        { label: 'V * I', val: `${sA} * ${sI}`, unit: 'W' },
        { label: 'abs()', fn: 'abs' },
        { label: 'sqrt()', fn: 'sqrt' },
        { label: 'ddt()', fn: 'ddt' },
        { label: 'integ()', fn: 'integ' },
        { label: 'avg()', fn: 'avg' }
      ];
      templates.forEach(t => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'px-1.5 py-0.5 rounded bg-lab-panel hover:bg-slate-800 border border-fuchsia-500/30 text-[10px] font-mono text-fuchsia-200 transition';
        btn.textContent = t.label;
        btn.addEventListener('click', () => {
          saveHistory();
          if (t.fn) {
            const inner = exprTa.value.trim() || sA;
            exprTa.value = `${t.fn}(${inner})`;
          } else {
            exprTa.value = t.val;
            if (t.unit) probe.unit = t.unit;
          }
          applyMathExpr(false);
          renderPropertyInspector();
        });
        tplRow.appendChild(btn);
      });
      exprWrap.appendChild(tplRow);

      // Botones para insertar señales disponibles
      if (sigs.length > 0) {
        const sigBox = document.createElement('div');
        sigBox.className = 'space-y-1 pt-1';
        sigBox.innerHTML = `<div class="text-[10px] text-slate-400">Señales disponibles (clic para insertar):</div>`;
        const sigList = document.createElement('div');
        sigList.className = 'flex flex-wrap gap-1 max-h-24 overflow-y-auto';
        sigs.forEach(tok => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'px-1.5 py-0.5 rounded bg-lab-surface hover:bg-slate-800 border border-lab-border text-[10px] font-mono text-cyan-300 transition';
          b.textContent = tok;
          b.addEventListener('click', () => insertIntoExpr(tok));
          sigList.appendChild(b);
        });
        sigBox.appendChild(sigList);
        exprWrap.appendChild(sigBox);
      }
      fieldsBox.appendChild(exprWrap);

      // Unidad de salida
      const unitWrap = document.createElement('div');
      unitWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Unidad de salida</label>`;
      const unitSel = document.createElement('select');
      unitSel.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none';
      const units = [
        { v: 'V', l: 'V (Voltios)' },
        { v: 'A', l: 'A (Amperios)' },
        { v: 'W', l: 'W (Vatios)' },
        { v: 'J', l: 'J (Julios / Energía)' },
        { v: 'C', l: 'C (Culombios / Carga)' },
        { v: '%', l: '% (Porcentaje)' },
        { v: 'V/s', l: 'V/s (Slew / Derivada)' },
        { v: 'A/s', l: 'A/s (di/dt)' },
        { v: '°C', l: '°C (Temperatura)' },
        { v: 'dB', l: 'dB (Decibelios)' },
        { v: '', l: 'Sin unidad (adimensional)' }
      ];
      const curUnit = probe.unit !== undefined ? probe.unit : 'V';
      units.forEach(u => {
        const opt = document.createElement('option');
        opt.value = u.v;
        opt.textContent = u.l;
        if (u.v === curUnit) opt.selected = true;
        unitSel.appendChild(opt);
      });
      unitSel.addEventListener('change', () => {
        saveHistory();
        probe.unit = unitSel.value;
        renderOscilloscope();
      });
      unitWrap.appendChild(unitSel);
      fieldsBox.appendChild(unitWrap);
    }

    const visWrap = document.createElement('div');
    visWrap.className = 'pt-1';
    visWrap.innerHTML = `
      <label class="flex items-center gap-2 text-xs text-slate-200 cursor-pointer bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 hover:border-cyan-400/50 transition">
        <input type="checkbox" ${probe.visible ? 'checked' : ''} class="accent-cyan-400 rounded">
        <span>Visible en Osciloscopio</span>
      </label>
    `;
    visWrap.querySelector('input').addEventListener('change', e => {
      saveHistory();
      probe.visible = e.target.checked;
      updateChannelChips();
      renderSchematic();
      renderOscilloscope();
    });
    fieldsBox.appendChild(visWrap);

    const colorWrap = document.createElement('div');
    colorWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Color de traza</label>`;
    const swatches = document.createElement('div');
    swatches.className = 'flex flex-wrap gap-1.5';
    PROBE_COLORS.forEach(cHex => {
      const b = document.createElement('button');
      b.type = 'button';
      const active = (probe.color || '').toLowerCase() === cHex.toLowerCase();
      b.className = `w-6 h-6 rounded-full border-2 transition ${active ? 'border-white scale-110' : 'border-transparent opacity-80 hover:opacity-100'}`;
      b.style.backgroundColor = cHex;
      b.addEventListener('click', () => {
        saveHistory();
        probe.color = cHex;
        updateChannelChips();
        renderPropertyInspector();
        renderSchematic();
        renderOscilloscope();
      });
      swatches.appendChild(b);
    });
    colorWrap.appendChild(swatches);
    fieldsBox.appendChild(colorWrap);

    if (isMath) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'w-full py-1.5 rounded-lg bg-red-950/40 hover:bg-red-900/50 border border-red-500/40 text-xs text-red-300 font-medium transition';
      delBtn.textContent = 'Eliminar Canal Matemático';
      delBtn.addEventListener('click', () => {
        saveHistory();
        APP.probes = APP.probes.filter(p => p.id !== probe.id);
        selectEntity(null, null);
        updateChannelChips();
        renderOscilloscope();
        showToast('Canal matemático eliminado');
      });
      fieldsBox.appendChild(delBtn);
    }
    return;
  }

  if (rotateBtn) rotateBtn.classList.remove('hidden');

  const comp = APP.components.find(c => c.id === APP.selectedId);
  if (!comp) {
    noSel.classList.remove('hidden');
    editor.classList.add('hidden');
    return;
  }

  noSel.classList.add('hidden');
  editor.classList.remove('hidden');

  const def = COMPONENT_DEFS[comp.type];
  const pins = getComponentWorldPins(comp);
  const nodeLabels = pins.map(p => `${p.name}:${APP.nodeMap[pointKey(p.x, p.y)] || '?'}`).join(', ');
  document.getElementById('propCompTitle').textContent = `${def.label} (${comp.name})`;
  document.getElementById('propCompNodes').textContent = `Nodos: ${nodeLabels}`;

  fieldsBox.innerHTML = '';

  if (isComponentCheckable(comp.type)) {
    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'w-full py-1.5 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/45 text-amber-200 font-semibold text-xs flex items-center justify-center gap-1.5 transition';
    checkBtn.innerHTML = '<span>⚡</span><span>Comprobar / Curva</span>';
    checkBtn.title = 'Abrir trazador de curvas aislado con el solver real sin alterar tu esquema';
    checkBtn.addEventListener('click', () => componentChecker.openForComponent(comp));
    fieldsBox.appendChild(checkBtn);
  }

  const addField = (label, key, type = 'text', options = []) => {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">${label}</label>`;
    if (type === 'select') {
      const sel = document.createElement('select');
      sel.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none';
      options.forEach(o => {
        const opt = document.createElement('option');
        opt.value = o.val;
        opt.textContent = o.label;
        if (comp.props[key] === o.val) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', () => {
        saveHistory();
        comp.props[key] = sel.value;
        updateTopologyAndNetlist();
        renderPropertyInspector();
        renderSchematic();
        if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
      });
      wrap.appendChild(sel);
    } else {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.value = key === '__name' ? comp.name : (comp.props[key] ?? '');
      inp.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none';
      inp.addEventListener('change', () => {
        saveHistory();
        if (key === '__name') {
          comp.name = inp.value.trim() || comp.name;
        } else {
          comp.props[key] = inp.value.trim();
        }
        updateTopologyAndNetlist();
        renderPropertyInspector();
        renderSchematic();
        if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
      });
      wrap.appendChild(inp);
    }
    fieldsBox.appendChild(wrap);
  };

  if (comp.type !== 'GND') {
    addField('Designador (Nombre SPICE)', '__name');
  }

  const addModelSelector = (filterTypes) => {
    const matchingSubs = Object.values(APP.spiceSubckts).filter(s => {
      if (filterTypes.includes('SUBCKT')) return s.compatType === 'SUBCKT' || s.isOthers;
      return filterTypes.includes(s.compatType);
    });
    const matchingModels = Object.values(APP.spiceModels).filter(m => filterTypes.includes(m.type));
    const options = [
      ...matchingSubs.map(s => ({ val: s.name, label: `${s.name} (.SUBCKT ${s.compatType || s.pins.length + 'P'})` })),
      ...matchingModels.map(m => ({ val: m.name, label: `${m.name} (.MODEL ${m.type})` }))
    ];
    if (comp.props.model && !options.some(o => o.val === comp.props.model)) {
      options.unshift({ val: comp.props.model, label: `${comp.props.model} (Personalizado)` });
    }
    const wrap = document.createElement('div');
    wrap.innerHTML = `<label class="block text-[11px] text-cyan-300 font-semibold mb-1">Asignar Librería (.MODEL)</label>`;
    const sel = document.createElement('select');
    sel.className = 'w-full bg-lab-surface border border-cyan-500/40 rounded px-2.5 py-1.5 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none';
    options.forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.val;
      opt.textContent = o.label;
      if (comp.props.model === o.val) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => {
      saveHistory();
      applyModelToComponent(comp, sel.value);
      updateTopologyAndNetlist();
      renderPropertyInspector();
      renderSchematic();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
      showToast(`Modelo ${sel.value} asignado a ${comp.name}`);
    });
    wrap.appendChild(sel);
    const activeSub = APP.spiceSubckts[comp.props.model];
    if (activeSub) {
      const nList = pins.map(p => APP.nodeMap[pointKey(p.x, p.y)] || '?');
      const subOrderNodes = (['NPN', 'PNP', 'NMOS', 'PMOS'].includes(comp.type))
        ? [nList[1], nList[0], nList[2]]
        : nList;
      const pinPairs = activeSub.pins.map((pName, idx) => {
        const info = activeSub.pinInfo?.[idx];
        const roleTag = info?.role && info.role.toUpperCase() !== pName.toUpperCase() ? `→${info.role}` : '';
        const nodeTag = subOrderNodes[idx] !== undefined ? subOrderNodes[idx] : '0';
        return `${pName}${roleTag} (${nodeTag})`;
      }).join(' · ');
      const pinBox = document.createElement('div');
      pinBox.className = `mt-1.5 rounded px-2 py-1 text-[10px] font-mono border ${activeSub.pinStatus === 'mismatch' ? 'bg-amber-500/10 border-amber-500/40 text-amber-200' : 'bg-[#070a10] border-emerald-500/30 text-emerald-300'}`;
      pinBox.textContent = `Pines .SUBCKT: ${pinPairs}`;
      wrap.appendChild(pinBox);
      if (activeSub.pinWarning) {
        const warnBox = document.createElement('div');
        warnBox.className = 'mt-1 rounded px-2 py-1 text-[10px] bg-amber-500/15 border border-amber-500/40 text-amber-300 leading-tight';
        warnBox.textContent = `⚠ ${activeSub.pinWarning}`;
        wrap.appendChild(warnBox);
      }
    }
    fieldsBox.appendChild(wrap);
  };

  if (comp.type === 'R') {
    addField('Resistencia (Ω)', 'value');
  } else if (comp.type === 'C') {
    addModelSelector(['C']);
    addField('Capacitancia (F)', 'value');
    const esrWrap = document.createElement('div');
    esrWrap.innerHTML = `
      <div class="flex items-center justify-between mb-1">
        <label class="text-[11px] text-slate-400">ESR (Ω)</label>
        <button type="button" id="btnToggleTanCalc" class="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-medium transition">Calc. tan(δ)</button>
      </div>
    `;
    const esrInp = document.createElement('input');
    esrInp.type = 'text';
    esrInp.value = comp.props.esr ?? '0';
    esrInp.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none';
    esrInp.addEventListener('change', () => {
      saveHistory();
      comp.props.esr = esrInp.value.trim();
      updateTopologyAndNetlist();
      renderPropertyInspector();
      renderSchematic();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
    });
    esrWrap.appendChild(esrInp);

    const calcBox = document.createElement('div');
    calcBox.className = 'hidden mt-2 p-2 rounded-lg bg-[#070a10] border border-cyan-500/30 space-y-1.5';
    calcBox.innerHTML = `
      <div class="grid grid-cols-2 gap-1.5">
        <div>
          <label class="block text-[10px] text-slate-400 mb-0.5">tan(δ)</label>
          <input type="text" id="tanDeltaInp" value="${comp.props.tanDelta || '0.12'}" class="w-full bg-lab-panel border border-lab-border rounded px-2 py-1 text-[11px] font-mono text-white focus:border-cyan-400 focus:outline-none">
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-0.5">Frec. (Hz)</label>
          <input type="text" id="tanFreqInp" value="${comp.props.fTan || '120'}" class="w-full bg-lab-panel border border-lab-border rounded px-2 py-1 text-[11px] font-mono text-white focus:border-cyan-400 focus:outline-none">
        </div>
      </div>
      <div class="flex items-center justify-between gap-2">
        <span id="tanPreviewSpan" class="text-[10px] font-mono text-emerald-300"></span>
        <button type="button" id="btnApplyTanEsr" class="px-2 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[10px]">Aplicar ESR</button>
      </div>
    `;
    esrWrap.appendChild(calcBox);
    fieldsBox.appendChild(esrWrap);

    const computeInlineEsr = () => {
      const cVal = parseSpiceValue(comp.props.value || '100n');
      const td = parseFloat(String(calcBox.querySelector('#tanDeltaInp').value).replace(',', '.'));
      const freq = parseSpiceValue(calcBox.querySelector('#tanFreqInp').value || '120');
      if (!Number.isFinite(cVal) || cVal <= 0 || !Number.isFinite(td) || td < 0 || !Number.isFinite(freq) || freq <= 0) {
        return null;
      }
      return td / (2 * Math.PI * freq * cVal);
    };
    const updatePreviewSpan = () => {
      const esrVal = computeInlineEsr();
      calcBox.querySelector('#tanPreviewSpan').textContent = esrVal !== null ? `ESR = ${formatSpiceCompact(esrVal)} Ω` : 'Valores inválidos';
    };
    esrWrap.querySelector('#btnToggleTanCalc').addEventListener('click', () => {
      calcBox.classList.toggle('hidden');
      if (!calcBox.classList.contains('hidden')) updatePreviewSpan();
    });
    calcBox.querySelector('#tanDeltaInp').addEventListener('input', updatePreviewSpan);
    calcBox.querySelector('#tanFreqInp').addEventListener('input', updatePreviewSpan);
    calcBox.querySelector('#btnApplyTanEsr').addEventListener('click', () => {
      const esrVal = computeInlineEsr();
      if (esrVal === null) {
        showToast('Revisa C, tan(δ) y frecuencia', true);
        return;
      }
      saveHistory();
      comp.props.tanDelta = calcBox.querySelector('#tanDeltaInp').value.trim();
      comp.props.fTan = calcBox.querySelector('#tanFreqInp').value.trim();
      comp.props.esr = formatSpiceCompact(esrVal);
      updateTopologyAndNetlist();
      renderPropertyInspector();
      renderSchematic();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
      showToast(`ESR calculada: ${comp.props.esr} Ω`);
    });
    addField('ESL Parásita (H, 0=ideal)', 'esl');
  } else if (comp.type === 'CWURTH') {
    const activeCap = resolveWurthCapFromProps(comp.props);
    const kindInfo = WURTH_KINDS.find(k => k.id === activeCap.kind);
    const appLabels = (activeCap.apps || [])
      .map(aId => WURTH_APPLICATIONS.find(a => a.id === aId)?.label)
      .filter(Boolean)
      .join(' · ');

    // 1) Ficha destacada del condensador Würth actualmente simulado (MPN bien visible)
    const specCard = document.createElement('div');
    specCard.className = 'rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 space-y-1.5';
    specCard.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div>
          <div class="text-[9.5px] uppercase tracking-wider text-rose-300 font-semibold">MPN Würth Elektronik</div>
          <div class="font-mono text-sm font-bold text-white select-all">${activeCap.mpn}</div>
        </div>
        <button type="button" id="btnCopyWurthMpn" class="px-2 py-1 rounded bg-lab-panel hover:bg-slate-800 border border-rose-400/40 text-rose-200 text-[10px] font-medium shrink-0 transition" title="Copiar referencia MPN">
          Copiar MPN
        </button>
      </div>
      <div class="text-[10.5px] text-slate-200 leading-tight">
        <span class="font-mono font-semibold text-rose-200">${activeCap.series}</span> · ${activeCap.pkg} ·
        <span class="${activeCap.polarized ? 'text-amber-300' : 'text-cyan-300'}">${activeCap.polarized ? 'Polarizado (+)' : 'No polarizado'}</span>
      </div>
      <div class="text-[10px] text-slate-400 leading-tight">${kindInfo?.label || activeCap.kind} — ${activeCap.desc}</div>
      ${appLabels ? `<div class="text-[9.5px] text-emerald-300/90 leading-tight">Uso: ${appLabels}</div>` : ''}
      <div class="grid grid-cols-2 gap-1.5 pt-1 border-t border-rose-500/25 font-mono text-[10.5px]">
        <div class="bg-[#070a10] rounded px-2 py-1"><span class="text-slate-400">C:</span> <span class="text-white font-semibold">${activeCap.cLabel}</span></div>
        <div class="bg-[#070a10] rounded px-2 py-1"><span class="text-slate-400">ESR:</span> <span class="text-amber-300 font-semibold">${formatSI(activeCap.esr, 'Ω', 2)}</span></div>
        <div class="bg-[#070a10] rounded px-2 py-1"><span class="text-slate-400">ESL:</span> <span class="text-cyan-300 font-semibold">${formatSI(activeCap.esl, 'H', 2)}</span></div>
        <div class="bg-[#070a10] rounded px-2 py-1"><span class="text-slate-400">SRF:</span> <span class="text-emerald-300 font-semibold">${activeCap.srfHz ? formatSI(activeCap.srfHz, 'Hz', 2) : '—'}</span></div>
      </div>
      <div class="text-[9.5px] font-mono text-slate-400">Rpar (aislamiento): ${formatSI(activeCap.rpar, 'Ω', 2)}</div>
    `;
    specCard.querySelector('#btnCopyWurthMpn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(activeCap.mpn);
        showToast(`MPN copiado: ${activeCap.mpn}`);
      } catch {
        showToast(`MPN: ${activeCap.mpn}`);
      }
    });
    fieldsBox.appendChild(specCard);

    // 2) Filtros combinables (Familia / Aplicación / Encapsulado / Búsqueda)
    const filterBox = document.createElement('div');
    filterBox.className = 'rounded-lg border border-lab-border bg-[#070a10] p-2.5 space-y-2';
    filterBox.innerHTML = `<div class="text-[10px] uppercase tracking-wider font-semibold text-cyan-400">Filtrar Catálogo Würth</div>`;

    const curKind = comp.props.filterKind || 'ALL';
    const curApp = comp.props.filterApp || 'ALL';
    const availPkgs = getAvailableWurthPackages({ kind: curKind, app: curApp });
    let curPkg = comp.props.filterPkg || 'ALL';
    if (curPkg !== 'ALL' && !availPkgs.includes(curPkg)) {
      curPkg = 'ALL';
      comp.props.filterPkg = 'ALL';
    }
    const curQuery = comp.props.filterQuery || '';

    const makeFilterSelect = (labelText, options, currentVal, onChange) => {
      const w = document.createElement('div');
      w.innerHTML = `<label class="block text-[10.5px] text-slate-400 mb-0.5">${labelText}</label>`;
      const s = document.createElement('select');
      s.className = 'w-full bg-lab-panel border border-lab-border rounded px-2 py-1 text-[11px] text-white focus:border-cyan-400 focus:outline-none';
      options.forEach(o => {
        const opt = document.createElement('option');
        opt.value = o.id;
        opt.textContent = o.label;
        if (o.id === currentVal) opt.selected = true;
        s.appendChild(opt);
      });
      s.addEventListener('change', () => onChange(s.value));
      w.appendChild(s);
      filterBox.appendChild(w);
    };

    makeFilterSelect('Familia (Kinds)', WURTH_KINDS, curKind, val => {
      comp.props.filterKind = val;
      comp.props.filterPkg = 'ALL';
      renderPropertyInspector();
    });

    makeFilterSelect('Aplicación recomendada', WURTH_APPLICATIONS, curApp, val => {
      comp.props.filterApp = val;
      comp.props.filterPkg = 'ALL';
      renderPropertyInspector();
    });

    const pkgOptions = [
      { id: 'ALL', label: `Todos los encapsulados (${availPkgs.length})` },
      ...availPkgs.map(pk => ({ id: pk, label: pk }))
    ];
    makeFilterSelect('Encapsulado / Montaje', pkgOptions, curPkg, val => {
      comp.props.filterPkg = val;
      renderPropertyInspector();
    });

    // Búsqueda libre (capacidad p. ej. 10u, 100n, serie PTHR o MPN)
    const searchWrap = document.createElement('div');
    searchWrap.innerHTML = `<label class="block text-[10.5px] text-slate-400 mb-0.5">Buscar capacidad, serie o MPN</label>`;
    const searchInp = document.createElement('input');
    searchInp.type = 'text';
    searchInp.value = curQuery;
    searchInp.placeholder = 'Ej: 10u, 100n, PTHR, 885012...';
    searchInp.className = 'w-full bg-lab-panel border border-lab-border rounded px-2 py-1 text-[11px] font-mono text-white focus:border-cyan-400 focus:outline-none';
    searchWrap.appendChild(searchInp);
    filterBox.appendChild(searchWrap);

    // 3) Selector de referencia Würth (MPN)
    const selWrap = document.createElement('div');
    const countLabel = document.createElement('div');
    countLabel.className = 'flex items-center justify-between text-[10px] text-slate-400 mb-0.5';
    const partSelect = document.createElement('select');
    partSelect.className = 'w-full bg-lab-surface border border-rose-500/40 rounded px-2 py-1.5 text-[11px] font-mono text-white focus:border-rose-400 focus:outline-none';

    const MAX_SHOWN = 300;
    const populateWurthSelect = (qStr) => {
      const matches = filterWurthCapacitors({ kind: curKind, app: curApp, pkg: curPkg, query: qStr });
      const shown = matches.slice(0, MAX_SHOWN);
      const truncated = matches.length > MAX_SHOWN;
      countLabel.innerHTML = `<span>Modelo Würth (ordenado por C)</span><span class="font-mono ${matches.length ? 'text-cyan-300' : 'text-amber-300'}">${truncated ? `${MAX_SHOWN}/${matches.length}` : matches.length} refs</span>`;

      partSelect.innerHTML = '';
      const activeInShown = shown.some(it => it.mpn === activeCap.mpn);
      if (!activeInShown) {
        const curOpt = document.createElement('option');
        curOpt.value = activeCap.mpn;
        curOpt.textContent = `★ ${activeCap.cLabel.replace(/\s+/g, '')} · ${activeCap.mpn} · ${activeCap.series.replace(/^WCAP-/, '')} (actual)`;
        curOpt.selected = true;
        partSelect.appendChild(curOpt);
      }
      if (shown.length === 0) {
        const emptyOpt = document.createElement('option');
        emptyOpt.disabled = true;
        emptyOpt.textContent = '— Sin coincidencias con los filtros actuales —';
        partSelect.appendChild(emptyOpt);
      } else {
        shown.forEach(it => {
          const opt = document.createElement('option');
          opt.value = it.mpn;
          const serShort = it.series.replace(/^WCAP-/, '');
          opt.textContent = `${it.cLabel.replace(/\s+/g, '')} · ${it.mpn} · ${serShort} (${it.pkg}, ESR ${formatSI(it.esr, 'Ω', 1)})`;
          if (it.mpn === activeCap.mpn) opt.selected = true;
          partSelect.appendChild(opt);
        });
      }
    };

    populateWurthSelect(curQuery);

    searchInp.addEventListener('input', () => {
      comp.props.filterQuery = searchInp.value;
      populateWurthSelect(searchInp.value);
    });

    partSelect.addEventListener('change', () => {
      const chosenMpn = partSelect.value;
      if (!chosenMpn || chosenMpn === comp.props.mpn) return;
      saveHistory();
      comp.props.mpn = chosenMpn;
      const chosen = resolveWurthCapFromProps(comp.props);
      updateTopologyAndNetlist();
      renderPropertyInspector();
      renderSchematic();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
      showToast(`Condensador Würth ${chosen.mpn} (${chosen.cLabel.replace(/\s+/g, '')} ${chosen.series})`);
    });

    selWrap.appendChild(countLabel);
    selWrap.appendChild(partSelect);
    filterBox.appendChild(selWrap);
    fieldsBox.appendChild(filterBox);
  } else if (comp.type === 'L') {
    addModelSelector(['L']);
    addField('Inductancia L (H)', 'value');
    addField('Resistencia Serie Devanado ESR (Ω)', 'esr');
    addField('Corriente Saturación Núcleo ISAT (A)', 'isat');
  } else if (comp.type === 'XFMR') {
    addModelSelector(['XFMR']);
    addField('Inductancia Primario LP (H)', 'lp');
    addField('Inductancia Secundario LS (H)', 'ls');
    addField('Factor Acoplamiento K (0..1)', 'k');
    addField('Resistencia Primario RP (Ω)', 'rp');
    addField('Resistencia Secundario RS (Ω)', 'rs');
  } else if (comp.type === 'I') {
    addField('Corriente DC (A)', 'dc');
    addField('Magnitud AC (A)', 'acMag');
  } else if (comp.type === 'VCSV' || comp.type === 'ICSV') {
    const isVoltage = comp.type === 'VCSV';
    const unitSym = isVoltage ? 'V' : 'A';
    const wf = buildCsvWaveform(comp.props);

    const csvBox = document.createElement('div');
    csvBox.className = 'rounded-lg border border-lab-border bg-[#070a10] p-2.5 space-y-2';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.csv,.txt,text/csv';
    fileInput.className = 'hidden';

    const loadCsvFileObj = (file) => {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        const text = String(ev.target?.result || '');
        const testWf = buildCsvWaveform({ ...comp.props, csvRaw: text, csvChannel: '' });
        if (!testWf.hasData) {
          showToast(testWf.error || 'No se pudo leer el archivo CSV', true);
          return;
        }
        saveHistory();
        comp.props.csvFile = file.name;
        comp.props.csvRaw = text;
        comp.props.csvChannel = testWf.selectedChannel || '';
        delete comp.props.csvOmittedInShare;
        updateTopologyAndNetlist();
        renderPropertyInspector();
        renderSchematic();
        refreshSharedCsvBanner();
        if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
        showToast(`CSV cargado (${file.name}): ${testWf.meta.pointCount.toLocaleString()} pts`);
      };
      reader.readAsText(file);
    };

    fileInput.addEventListener('change', e => {
      loadCsvFileObj(e.target.files?.[0]);
      fileInput.value = '';
    });

    const btnRow = document.createElement('div');
    btnRow.className = 'flex items-center gap-1.5';
    const btnLoad = document.createElement('button');
    btnLoad.type = 'button';
    btnLoad.className = 'flex-1 px-2.5 py-1.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 text-cyan-200 text-[11px] font-semibold transition';
    btnLoad.textContent = wf.hasData ? 'Cambiar archivo .CSV' : 'Cargar archivo .CSV';
    btnLoad.addEventListener('click', () => fileInput.click());
    btnRow.appendChild(btnLoad);

    if (wf.hasData) {
      const btnClear = document.createElement('button');
      btnClear.type = 'button';
      btnClear.title = 'Quitar CSV cargado';
      btnClear.className = 'px-2 py-1.5 rounded bg-slate-800 hover:bg-red-500/20 border border-lab-border hover:border-red-400/50 text-slate-300 hover:text-red-300 text-[11px] transition';
      btnClear.textContent = '×';
      btnClear.addEventListener('click', () => {
        saveHistory();
        comp.props.csvRaw = '';
        comp.props.csvFile = '';
        comp.props.csvChannel = '';
        delete comp.props.csvOmittedInShare;
        updateTopologyAndNetlist();
        renderPropertyInspector();
        renderSchematic();
        refreshSharedCsvBanner();
        if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
        showToast('Señal CSV eliminada');
      });
      btnRow.appendChild(btnClear);
    }

    csvBox.appendChild(fileInput);
    csvBox.appendChild(btnRow);

    csvBox.addEventListener('dragover', e => {
      e.preventDefault();
      csvBox.classList.add('border-cyan-400');
    });
    csvBox.addEventListener('dragleave', () => csvBox.classList.remove('border-cyan-400'));
    csvBox.addEventListener('drop', e => {
      e.preventDefault();
      csvBox.classList.remove('border-cyan-400');
      const dropped = e.dataTransfer?.files?.[0];
      if (dropped) loadCsvFileObj(dropped);
    });

    if (wf.hasData) {
      const m = wf.meta;
      const detectedUnits = [
        m.timeUnitDetected ? `t:${m.timeUnit}` : null,
        m.valueUnitDetected ? `y:${m.valueUnit}` : null
      ].filter(Boolean).join(' · ');

      const info = document.createElement('div');
      info.className = 'text-[10px] font-mono text-slate-300 space-y-0.5 leading-tight';
      info.innerHTML = `
        <div class="text-cyan-300 font-semibold truncate" title="${comp.props.csvFile || ''}">${comp.props.csvFile || 'CSV cargado'}</div>
        <div class="text-slate-400">${m.pointCount.toLocaleString()} pts · Δt=${formatSI(m.dt, 's', 2)} · T=${formatSI(m.duration, 's', 3)}</div>
        <div class="text-slate-400">Rango: ${formatSI(m.minVal, unitSym, 3)} … ${formatSI(m.maxVal, unitSym, 3)}</div>
        ${detectedUnits ? `<div class="text-emerald-300/90">Unidades cabecera: ${detectedUnits}</div>` : ''}
      `;
      csvBox.appendChild(info);

      // Mini vista previa de la señal
      const prevCanvas = document.createElement('canvas');
      prevCanvas.width = 230;
      prevCanvas.height = 64;
      prevCanvas.className = 'w-full h-16 rounded border border-lab-border/70 bg-[#05070c] block';
      const pctx = prevCanvas.getContext('2d');
      if (pctx && wf.times.length > 1) {
        const W = prevCanvas.width;
        const H = prevCanvas.height;
        const padX = 4;
        const padY = 6;
        const plotW = W - padX * 2;
        const plotH = H - padY * 2;
        const t0 = m.tStart;
        const spanT = Math.max(1e-18, m.tEnd - m.tStart);
        let yMin = m.minVal;
        let yMax = m.maxVal;
        if (Math.abs(yMax - yMin) < 1e-12) { yMin -= 1; yMax += 1; }
        const spanY = yMax - yMin;

        // Línea cero si está dentro del rango
        if (yMin < 0 && yMax > 0) {
          const yZero = padY + plotH * (1 - (0 - yMin) / spanY);
          pctx.strokeStyle = 'rgba(148,163,184,0.25)';
          pctx.lineWidth = 1;
          pctx.beginPath();
          pctx.moveTo(padX, yZero);
          pctx.lineTo(W - padX, yZero);
          pctx.stroke();
        }

        // Envolvente min/max por columna de píxel para no perder flancos en 60k muestras
        const binsMin = new Float64Array(plotW).fill(Infinity);
        const binsMax = new Float64Array(plotW).fill(-Infinity);
        const nPts = wf.times.length;
        for (let i = 0; i < nPts; i++) {
          const bx = Math.min(plotW - 1, Math.max(0, Math.floor(((wf.times[i] - t0) / spanT) * (plotW - 1))));
          const val = wf.values[i];
          if (val < binsMin[bx]) binsMin[bx] = val;
          if (val > binsMax[bx]) binsMax[bx] = val;
        }
        pctx.strokeStyle = isVoltage ? '#22d3ee' : '#60a5fa';
        pctx.lineWidth = 1.25;
        pctx.beginPath();
        let started = false;
        for (let bx = 0; bx < plotW; bx++) {
          if (binsMin[bx] === Infinity) continue;
          const x = padX + bx;
          const yHi = padY + plotH * (1 - (binsMax[bx] - yMin) / spanY);
          const yLo = padY + plotH * (1 - (binsMin[bx] - yMin) / spanY);
          if (!started) {
            pctx.moveTo(x, yLo);
            started = true;
          } else {
            pctx.lineTo(x, yLo);
          }
          if (Math.abs(yHi - yLo) > 0.5) pctx.lineTo(x, yHi);
        }
        pctx.stroke();
      }
      csvBox.appendChild(prevCanvas);

      // Botón rápido para ajustar el tiempo de simulación transitoria a la duración del CSV
      if (m.duration > 0) {
        const btnFitSim = document.createElement('button');
        btnFitSim.type = 'button';
        btnFitSim.className = 'w-full px-2 py-1 rounded bg-slate-800/90 hover:bg-slate-700 border border-lab-border text-slate-200 text-[10.5px] transition';
        const targetStop = Math.max(m.tEnd, m.duration);
        btnFitSim.textContent = `Ajustar tStop (.TRAN) a ${formatSI(targetStop, 's', 3)}`;
        btnFitSim.addEventListener('click', () => {
          document.getElementById('simAnalysisType').value = 'TRAN';
          document.getElementById('tranStop').value = formatSpiceCompact(targetStop);
          updateSimParamVisibility();
          updateTopologyAndNetlist();
          if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
          showToast(`Duración .TRAN ajustada a ${document.getElementById('tranStop').value}s`);
        });
        csvBox.appendChild(btnFitSim);
      }
    } else {
      const emptyWarn = document.createElement('div');
      emptyWarn.className = 'rounded bg-amber-500/15 border border-amber-500/40 px-2 py-1.5 text-[10.5px] text-amber-200 leading-snug';
      if (comp.props.csvOmittedInShare) {
        emptyWarn.textContent = comp.props.csvFile
          ? `Este enlace no incluye el CSV original (${comp.props.csvFile}). Cárgalo aquí o arrastra el archivo.`
          : 'Este enlace no incluye los datos CSV. Carga el archivo .csv aquí o arrástralo.';
      } else {
        emptyWarn.textContent = 'Sin archivo CSV cargado. Pulsa el botón o arrastra un .csv aquí (mientras tanto genera el valor de Offset).';
      }
      csvBox.appendChild(emptyWarn);
    }

    fieldsBox.appendChild(csvBox);

    if (wf.hasData && wf.channels.length > 1) {
      addField('Columna / Canal CSV', 'csvChannel', 'select', wf.channels.map(c => ({
        val: c.name,
        label: c.unit ? `${c.name} [${c.unit}]` : c.name
      })));
    }

    addField('Modo temporal', 'csvTimeMode', 'select', [
      { val: 'shift_zero', label: 'Desplazar inicio a t = 0' },
      { val: 'from_trigger', label: 'Desde trigger (t ≥ 0)' },
      { val: 'original', label: 'Tiempo original del CSV' }
    ]);
    addField(isVoltage ? 'Escala / Multiplicador (V/V)' : 'Escala (A/V o multiplicador)', 'csvScale');
    addField(`Offset (${unitSym})`, 'csvOffset');
    addField('Retardo td (s)', 'csvDelay');
    addField('Al finalizar la señal', 'csvEndMode', 'select', [
      { val: 'hold', label: 'Mantener último valor' },
      { val: 'zero', label: 'Volver a 0' },
      { val: 'repeat', label: 'Repetir en bucle' }
    ]);
    addField(`Magnitud AC Bode (${unitSym})`, 'acMag');
  } else if (comp.type === 'SW') {
    addField('Estado del Interruptor', 'state', 'select', [
      { val: 'CLOSED', label: 'Cerrado (ON)' },
      { val: 'OPEN', label: 'Abierto (OFF)' }
    ]);
    addField('Resistencia ON (Ω)', 'rOn');
    addField('Resistencia OFF (Ω)', 'rOff');
  } else if (['V', 'VAC', 'VPULSE', 'V1P'].includes(comp.type)) {
    addField('Tipo de Onda', 'wave', 'select', [
      { val: 'DC', label: 'Continua (DC)' },
      { val: 'SIN', label: 'Senoidal (SIN)' },
      { val: 'PULSE', label: 'Pulso / Cuadrada (PULSE)' }
    ]);
    addField('Voltaje DC / Offset (V)', 'dc');
    addField('Magnitud AC Análisis Bode (V)', 'acMag');
    if (comp.props.wave === 'SIN') {
      addField('Offset Senoidal (V)', 'sinOffset');
      addField('Amplitud Pico (V)', 'sinAmp');
      addField('Frecuencia (Hz)', 'sinFreq');
    } else if (comp.props.wave === 'PULSE') {
      addField('Nivel Bajo V1 (V)', 'pulseV1');
      addField('Nivel Alto V2 (V)', 'pulseV2');
      addField('Frecuencia (Hz)', 'pulseFreq');
      addField('Ciclo de Trabajo (%)', 'pulseDuty');
    }
  } else if (comp.type === 'ELOAD') {
    addField('Modo / Curva de Carga', 'mode', 'select', [
      { val: 'CC', label: 'Fija: Corriente Constante (CC)' },
      { val: 'CR', label: 'Fija: Resistencia Constante (CR)' },
      { val: 'CP', label: 'Fija: Potencia Constante (CP)' },
      { val: 'EXP', label: 'Curva Exponencial: I0·(e^(V/Vs)-1)' },
      { val: 'LOG', label: 'Curva Logarítmica: I0·ln(1+V/Vs)' },
      { val: 'POLY', label: 'Curva Polinómica: I0 + k1·V + k2·V²' }
    ]);
    const m = comp.props.mode || 'CC';
    if (m === 'CC') addField('Corriente Fija Iset (A)', 'iSet');
    else if (m === 'CR') addField('Resistencia Fija Rset (Ω)', 'rSet');
    else if (m === 'CP') addField('Potencia Fija Pset (W)', 'pSet');
    else if (m === 'EXP' || m === 'LOG') {
      addField('Corriente Escala I0 (A)', 'i0');
      addField('Voltaje Escala Vscale (V)', 'vScale');
    } else if (m === 'POLY') {
      addField('Corriente Base I0 (A)', 'i0');
      addField('Pendiente Lineal k1 (A/V)', 'k1');
      addField('Término Cuadrático k2 (A/V²)', 'k2');
    }
  } else if (comp.type === 'ELOAD_CSV') {
    addField('Modo de Carga CSV', 'mode', 'select', [
      { val: 'CSV_CC', label: 'Perfil Corriente dinámica: t → I(t)' },
      { val: 'CSV_CP', label: 'Perfil Potencia dinámica: t → P(t)' },
      { val: 'CSV_CR', label: 'Perfil Resistencia variable: t → R(t)' },
      { val: 'CSV_IV', label: 'Curva Estática: V → I(V)' }
    ]);

    const mode = comp.props.mode || 'CSV_CC';
    const isIv = mode === 'CSV_IV';
    const unitSym = mode === 'CSV_CP' ? 'W' : (mode === 'CSV_CR' ? 'Ω' : 'A');
    const dataObj = isIv ? buildCsvIvCurve(comp.props) : buildCsvWaveform(comp.props);

    const csvBox = document.createElement('div');
    csvBox.className = 'rounded-lg border border-lab-border bg-[#070a10] p-2.5 space-y-2';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.csv,.txt,text/csv';
    fileInput.className = 'hidden';

    const loadCsvFileObj = (file) => {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        const text = String(ev.target?.result || '');
        const testParsed = isIv
          ? buildCsvIvCurve({ ...comp.props, csvRaw: text, csvChannel: '' })
          : buildCsvWaveform({ ...comp.props, csvRaw: text, csvChannel: '' });
        if (!testParsed.hasData) {
          showToast(testParsed.error || 'No se pudo leer el archivo CSV', true);
          return;
        }
        saveHistory();
        comp.props.csvFile = file.name;
        comp.props.csvRaw = text;
        comp.props.csvChannel = testParsed.selectedChannel || '';
        delete comp.props.csvOmittedInShare;
        updateTopologyAndNetlist();
        renderPropertyInspector();
        renderSchematic();
        refreshSharedCsvBanner();
        if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
        showToast(`CSV cargado en ${comp.name} (${file.name}): ${testParsed.meta.pointCount.toLocaleString()} pts`);
      };
      reader.readAsText(file);
    };

    fileInput.addEventListener('change', e => {
      loadCsvFileObj(e.target.files?.[0]);
      fileInput.value = '';
    });

    const btnRow = document.createElement('div');
    btnRow.className = 'flex items-center gap-1.5';
    const btnLoad = document.createElement('button');
    btnLoad.type = 'button';
    btnLoad.className = 'flex-1 px-2.5 py-1.5 rounded bg-orange-500/20 hover:bg-orange-500/30 border border-orange-400/50 text-orange-200 text-[11px] font-semibold transition';
    btnLoad.textContent = dataObj.hasData ? 'Cambiar archivo .CSV' : 'Cargar archivo .CSV';
    btnLoad.addEventListener('click', () => fileInput.click());
    btnRow.appendChild(btnLoad);

    if (dataObj.hasData) {
      const btnClear = document.createElement('button');
      btnClear.type = 'button';
      btnClear.title = 'Quitar CSV cargado';
      btnClear.className = 'px-2 py-1.5 rounded bg-slate-800 hover:bg-red-500/20 border border-lab-border hover:border-red-400/50 text-slate-300 hover:text-red-300 text-[11px] transition';
      btnClear.textContent = '×';
      btnClear.addEventListener('click', () => {
        saveHistory();
        comp.props.csvRaw = '';
        comp.props.csvFile = '';
        comp.props.csvChannel = '';
        delete comp.props.csvOmittedInShare;
        updateTopologyAndNetlist();
        renderPropertyInspector();
        renderSchematic();
        refreshSharedCsvBanner();
        if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
        showToast('CSV eliminado de la carga electrónica');
      });
      btnRow.appendChild(btnClear);
    }

    csvBox.appendChild(fileInput);
    csvBox.appendChild(btnRow);

    csvBox.addEventListener('dragover', e => {
      e.preventDefault();
      csvBox.classList.add('border-orange-400');
    });
    csvBox.addEventListener('dragleave', () => csvBox.classList.remove('border-orange-400'));
    csvBox.addEventListener('drop', e => {
      e.preventDefault();
      csvBox.classList.remove('border-orange-400');
      const dropped = e.dataTransfer?.files?.[0];
      if (dropped) loadCsvFileObj(dropped);
    });

    if (dataObj.hasData) {
      const m = dataObj.meta;
      const info = document.createElement('div');
      info.className = 'text-[10px] font-mono text-slate-300 space-y-0.5 leading-tight';
      if (isIv) {
        const det = [
          m.xUnitDetected ? `V:${m.xUnit}` : null,
          m.yUnitDetected ? `I:${m.yUnit}` : null
        ].filter(Boolean).join(' · ');
        info.innerHTML = `
          <div class="text-orange-300 font-semibold truncate" title="${comp.props.csvFile || ''}">${comp.props.csvFile || 'CSV I(V) cargado'}</div>
          <div class="text-slate-400">${m.pointCount.toLocaleString()} pts · V: ${formatSI(m.vMin, 'V', 3)} … ${formatSI(m.vMax, 'V', 3)}</div>
          <div class="text-slate-400">I: ${formatSI(m.iMin, 'A', 3)} … ${formatSI(m.iMax, 'A', 3)}</div>
          ${det ? `<div class="text-emerald-300/90">Unidades cabecera: ${det}</div>` : ''}
        `;
      } else {
        const det = [
          m.timeUnitDetected ? `t:${m.timeUnit}` : null,
          m.valueUnitDetected ? `y:${m.valueUnit}` : null
        ].filter(Boolean).join(' · ');
        info.innerHTML = `
          <div class="text-orange-300 font-semibold truncate" title="${comp.props.csvFile || ''}">${comp.props.csvFile || 'CSV cargado'}</div>
          <div class="text-slate-400">${m.pointCount.toLocaleString()} pts · Δt=${formatSI(m.dt, 's', 2)} · T=${formatSI(m.duration, 's', 3)}</div>
          <div class="text-slate-400">Rango: ${formatSI(m.minVal, unitSym, 3)} … ${formatSI(m.maxVal, unitSym, 3)}</div>
          ${det ? `<div class="text-emerald-300/90">Unidades cabecera: ${det}</div>` : ''}
        `;
      }
      csvBox.appendChild(info);

      // Mini vista previa del perfil temporal o curva I(V)
      const xArr = isIv ? dataObj.volts : dataObj.times;
      const yArr = isIv ? dataObj.currents : dataObj.values;
      const prevCanvas = document.createElement('canvas');
      prevCanvas.width = 230;
      prevCanvas.height = 64;
      prevCanvas.className = 'w-full h-16 rounded border border-lab-border/70 bg-[#05070c] block';
      const pctx = prevCanvas.getContext('2d');
      if (pctx && xArr.length > 1) {
        const W = prevCanvas.width;
        const H = prevCanvas.height;
        const padX = 4;
        const padY = 6;
        const plotW = W - padX * 2;
        const plotH = H - padY * 2;
        const x0 = xArr[0];
        const spanX = Math.max(1e-18, xArr[xArr.length - 1] - x0);
        let yMin = isIv ? m.iMin : m.minVal;
        let yMax = isIv ? m.iMax : m.maxVal;
        if (Math.abs(yMax - yMin) < 1e-12) { yMin -= 1; yMax += 1; }
        const spanY = yMax - yMin;

        const binsMin = new Float64Array(plotW).fill(Infinity);
        const binsMax = new Float64Array(plotW).fill(-Infinity);
        for (let i = 0; i < xArr.length; i++) {
          const bx = Math.min(plotW - 1, Math.max(0, Math.floor(((xArr[i] - x0) / spanX) * (plotW - 1))));
          const val = yArr[i];
          if (val < binsMin[bx]) binsMin[bx] = val;
          if (val > binsMax[bx]) binsMax[bx] = val;
        }
        pctx.strokeStyle = '#fb923c';
        pctx.lineWidth = 1.25;
        pctx.beginPath();
        let started = false;
        for (let bx = 0; bx < plotW; bx++) {
          if (binsMin[bx] === Infinity) continue;
          const x = padX + bx;
          const yHi = padY + plotH * (1 - (binsMax[bx] - yMin) / spanY);
          const yLo = padY + plotH * (1 - (binsMin[bx] - yMin) / spanY);
          if (!started) { pctx.moveTo(x, yLo); started = true; }
          else pctx.lineTo(x, yLo);
          if (Math.abs(yHi - yLo) > 0.5) pctx.lineTo(x, yHi);
        }
        pctx.stroke();
      }
      csvBox.appendChild(prevCanvas);

      if (!isIv && m.duration > 0) {
        const btnFitSim = document.createElement('button');
        btnFitSim.type = 'button';
        btnFitSim.className = 'w-full px-2 py-1 rounded bg-slate-800/90 hover:bg-slate-700 border border-lab-border text-slate-200 text-[10.5px] transition';
        const targetStop = Math.max(m.tEnd, m.duration);
        btnFitSim.textContent = `Ajustar tStop (.TRAN) a ${formatSI(targetStop, 's', 3)}`;
        btnFitSim.addEventListener('click', () => {
          document.getElementById('simAnalysisType').value = 'TRAN';
          document.getElementById('tranStop').value = formatSpiceCompact(targetStop);
          updateSimParamVisibility();
          updateTopologyAndNetlist();
          if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
          showToast(`Duración .TRAN ajustada a ${document.getElementById('tranStop').value}s`);
        });
        csvBox.appendChild(btnFitSim);
      }
    } else {
      const emptyWarn = document.createElement('div');
      emptyWarn.className = 'rounded bg-amber-500/15 border border-amber-500/40 px-2 py-1.5 text-[10.5px] text-amber-200 leading-snug';
      if (comp.props.csvOmittedInShare) {
        emptyWarn.textContent = comp.props.csvFile
          ? `Este enlace no incluye el CSV original (${comp.props.csvFile}). Cárgalo aquí o arrastra el archivo.`
          : 'Este enlace no incluye los datos CSV. Carga el archivo .csv aquí o arrástralo.';
      } else {
        emptyWarn.textContent = isIv
          ? 'Carga un CSV con 2 columnas (Tensión V, Corriente I) o arrástralo aquí.'
          : 'Sin archivo CSV cargado. Pulsa el botón o arrastra un .csv aquí (carga pasiva a 0 mientras no haya CSV).';
      }
      csvBox.appendChild(emptyWarn);
    }

    fieldsBox.appendChild(csvBox);

    if (dataObj.hasData && dataObj.channels.length > 1) {
      addField('Columna / Canal CSV', 'csvChannel', 'select', dataObj.channels.map(c => ({
        val: c.name,
        label: c.unit ? `${c.name} [${c.unit}]` : c.name
      })));
    }

    if (!isIv) {
      addField('Modo temporal', 'csvTimeMode', 'select', [
        { val: 'shift_zero', label: 'Desplazar inicio a t = 0' },
        { val: 'from_trigger', label: 'Desde trigger (t ≥ 0)' },
        { val: 'original', label: 'Tiempo original del CSV' }
      ]);
    }
    const scaleLabel = mode === 'CSV_CC'
      ? 'Escala (A/V o multiplicador)'
      : mode === 'CSV_CP'
        ? 'Escala (W/V o multiplicador)'
        : mode === 'CSV_CR'
          ? 'Escala (Ω/V o multiplicador)'
          : 'Escala corriente (×)';
    addField(scaleLabel, 'csvScale');
    addField(`Offset (${unitSym})`, 'csvOffset');
    if (!isIv) {
      addField('Retardo td (s)', 'csvDelay');
      addField('Al finalizar la señal', 'csvEndMode', 'select', [
        { val: 'hold', label: 'Mantener último valor' },
        { val: 'zero', label: 'Volver a 0' },
        { val: 'repeat', label: 'Repetir en bucle' }
      ]);
    }
  } else if (['D', 'DZ', 'DS', 'TVS'].includes(comp.type)) {
    addModelSelector([comp.type]);
    if (comp.type === 'TVS') {
      addField('Polaridad Supresión', 'dir', 'select', [
        { val: 'BI', label: 'Bidireccional (±BV)' },
        { val: 'UNI', label: 'Unidireccional (+0.7V / -BV)' }
      ]);
      addField('Tensión Sujeción / Ruptura BV (V)', 'bv');
      addField('Corriente Prueba Ruptura IBV (A)', 'ibv');
      addField('Resistencia Dinámica Rs (Ω)', 'rs');
    } else if (comp.type === 'DZ') {
      addField('Tensión Zener Nominal BV (V)', 'bv');
      addField('Corriente Prueba Zener IBV (A)', 'ibv');
      addField('Impedancia Dinámica Zz / Rs (Ω)', 'rs');
      addField('Corriente Saturación Is (A)', 'is');
    } else {
      addField('Corriente Saturación Is (A)', 'is');
      addField('Coeficiente Emisión N', 'n');
      addField('Tensión Ruptura Inversa BV (V)', 'bv');
      addField('Resistencia Serie Rs (Ω)', 'rs');
      addField('Energía Banda EG (eV)', 'eg');
    }
  } else if (comp.type === 'NPN' || comp.type === 'PNP') {
    addModelSelector([comp.type]);
    addField('Ganancia Corriente Beta (Bf)', 'bf');
    addField('Corriente Saturación Is (A)', 'is');
    addField('Factor Idealidad Emisor (NF)', 'nf');
    addField('Tensión Early VAF (V)', 'vaf');
  } else if (comp.type === 'NMOS' || comp.type === 'PMOS') {
    addModelSelector([comp.type]);
    addField('Voltaje Umbral VTO (V)', 'vto');
    addField('Transconductancia KP (A/V²)', 'kp');
    addField('Modulación Canal LAMBDA (1/V)', 'lambda');
    addField('Ancho Canal W', 'w');
    addField('Largo Canal L', 'l');
  } else if (comp.type === 'OPAMP') {
    addModelSelector(['OPAMP']);
    addField('Ganancia Lazo Abierto (Aol)', 'gain');
    addField('Tensión Saturación ±Vsat (V)', 'vSat');
  } else if (comp.type === 'OPAMP5') {
    addModelSelector(['OPAMP5']);
    addField('Ganancia DC (Aol)', 'gain');
    addField('Ancho Banda Ganancia Unit. GBW (Hz)', 'gbw');
    addField('Slew Rate SR (V/s, ej. 0.3Meg)', 'sr');
    addField('Offset Entrada Vos (V, ej. 2m)', 'vos');
    addField('Corriente Polariz. Entrada Ibias (A)', 'ibias');
    addField('Caída Salida Alta V+ − VOH (V)', 'vohDrop');
    addField('Saturación Baja VOL − V- (V)', 'volDrop');
    addField('Límite Modo Común Sup. V+ − Vcm (V)', 'vcmMaxDrop');
    addField('Límite Modo Común Inf. Vcm − V- (V)', 'vcmMinDrop');
    addField('Impedancia Salida Rout (Ω)', 'rout');
  } else if (comp.type === 'VREG') {
    addModelSelector(['VREG']);
    addField('Tensión Salida Nominal Vout (V)', 'vOut');
    addField('Caída Mínima Dropout (V)', 'vDrop');
    addField('Resistencia Salida Rout (Ω)', 'rOut');
    addField('Corriente Reposo Iq (A)', 'iq');
    addField('Rechazo Rizado PSRR (dB @ 120Hz)', 'psrrDb');
    addField('Frecuencia Polo PSRR (Hz)', 'fPsrr');
    addField('Corriente Pico Máxima Ipeak (A)', 'iPeak');
    addField('Corriente Cortocircuito SOA Isc (A)', 'iSc');
    addField('Deriva Térmica TCVo (V/°C)', 'tcVo');

    const tsWrap = document.createElement('div');
    tsWrap.className = 'pt-1';
    const isChecked = comp.props.thermalShutdown !== false;
    tsWrap.innerHTML = `
      <label class="flex items-center gap-2 text-xs text-slate-200 cursor-pointer bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 hover:border-amber-400/50 transition">
        <input type="checkbox" ${isChecked ? 'checked' : ''} class="accent-amber-400 rounded">
        <span>Apagado térmico automático (TJ &gt; TJmax)</span>
      </label>
    `;
    tsWrap.querySelector('input').addEventListener('change', e => {
      saveHistory();
      comp.props.thermalShutdown = e.target.checked;
      updateTopologyAndNetlist();
      renderPropertyInspector();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
    });
    fieldsBox.appendChild(tsWrap);
    addField('Temp. Máxima Unión TJmax (°C)', 'tjMax');
  } else if (comp.type === 'NTC') {
    addModelSelector(['NTC']);
    addField('Resistencia Nominal R25 (Ω @ 25°C)', 'r25');
    addField('Coeficiente Térmico Beta B25/85 (K)', 'beta');
  } else if (comp.type === 'PTC') {
    addModelSelector(['PTC']);
    addField('Resistencia Fría R25 (Ω @ 25°C)', 'r25');
    addField('Temp. Conmutación / Curie Ts (°C)', 'ts');
    addField('Pendiente Transición ks (1/°C)', 'ks');
    addField('Resistencia Máxima Caliente Rmax (Ω)', 'rMax');
  } else if (comp.type === 'PPTC') {
    addModelSelector(['PPTC']);
    addField('Tolerancia Resistencia en Frío', 'rMode', 'select', [
      { val: 'NOM', label: 'Nominal: (Rmin + R1max) / 2' },
      { val: 'RMIN', label: 'Mínima inicial (Rmin @ 23°C)' },
      { val: 'R1MAX', label: 'Peor caso post-disparo (R1max @ 23°C)' }
    ]);
    addField('Corriente Mantenimiento IH (A @ 23°C)', 'ih');
    addField('Corriente Disparo IT (A @ 23°C)', 'it');
    addField('Tensión Máxima Vmax (V)', 'vMax');
    addField('Potencia Disparado Pd (W)', 'pd');
    addField('Resistencia Mínima Rmin (Ω)', 'rMin');
    addField('Resistencia Máxima Post-Disparo R1max (Ω)', 'r1Max');
    addField('Corriente Prueba Disparo Itest (A)', 'iTest');
    addField('Tiempo Máx. Disparo t_trip (s)', 'tTripTest');
    addField('Exponente Curva Tiempo-Corriente p', 'pExp');
    addField('Derating Térmico a 85°C (fracción IH)', 'derate85');
    addField('Temp. Disparo Polímero T_trip (°C)', 'tTrip');
  } else if (comp.type === 'TRACE') {
    addField('Longitud Pista L (mm)', 'lengthMm');
    addField('Ancho Pista W (mm)', 'widthMm');
    addField('Espesor Cobre (µm)', 'copperUm');
    const cuPresets = document.createElement('div');
    cuPresets.className = 'flex items-center gap-1.5';
    cuPresets.innerHTML = `<span class="text-[10px] text-slate-400 mr-1">Cobre:</span>`;
    [
      { label: '0.5 oz (17.5µm)', val: '17.5' },
      { label: '1 oz (35µm)', val: '35' },
      { label: '2 oz (70µm)', val: '70' }
    ].forEach(preset => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = String(comp.props.copperUm || '35') === preset.val;
      btn.className = `px-1.5 py-0.5 rounded text-[10px] font-mono border transition ${active ? 'bg-amber-500/20 border-amber-400/60 text-amber-200' : 'bg-lab-panel border-lab-border text-slate-400 hover:text-white'}`;
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        saveHistory();
        comp.props.copperUm = preset.val;
        updateTopologyAndNetlist();
        renderPropertyInspector();
        renderSchematic();
        if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
      });
      cuPresets.appendChild(btn);
    });
    fieldsBox.appendChild(cuPresets);
    addField('Altura Plano Ref. h (mm, 0=aire)', 'planeHeightMm');

    const tAmb = getAmbientTempC();
    const e = computePcbTraceElectricals(comp.props, tAmb);
    const infoBox = document.createElement('div');
    infoBox.className = 'rounded-lg p-2.5 bg-[#070a10] border border-amber-500/30 space-y-1 text-[11px] font-mono';
    infoBox.innerHTML = `
      <div class="text-[10px] uppercase tracking-wider font-sans font-semibold text-amber-300 mb-1">Parámetros Eléctricos Calculados (R(T)+L)</div>
      <div class="flex justify-between"><span class="text-slate-400">R @ ${tAmb.toFixed(0)}°C:</span><span class="text-emerald-300 font-semibold">${formatSI(e.rTemp, 'Ω', 3)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">R @ 20°C:</span><span class="text-slate-300">${formatSI(e.r20, 'Ω', 3)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">Inductancia L:</span><span class="text-cyan-300 font-semibold">${formatSI(e.lH, 'H', 3)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">Frec. Codo f_c:</span><span class="text-slate-300">${formatSI(e.fcHz, 'Hz', 2)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">|Z| @ 100 MHz:</span><span class="text-purple-300">${formatSI(e.z100MHz, 'Ω', 2)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">Microstrip Z₀:</span><span class="text-slate-300">${e.z0Ohm ? `${e.z0Ohm.toFixed(1)} Ω` : '— (sin plano h)'}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">I_máx (ΔT=10°C):</span><span class="text-amber-200">${e.iMax10C.toFixed(2)} A</span></div>
    `;
    fieldsBox.appendChild(infoBox);
  } else if (comp.type === 'VIA') {
    addField('Diámetro Taladro D (mm)', 'drillMm');
    addField('Espesor PCB H (mm)', 'pcbThicknessMm');
    addField('Espesor Metalizado (µm)', 'platingUm');
    addField('Nº Vías en Paralelo', 'count');

    const tAmb = getAmbientTempC();
    const e = computePcbViaElectricals(comp.props, tAmb);
    const infoBox = document.createElement('div');
    infoBox.className = 'rounded-lg p-2.5 bg-[#070a10] border border-orange-500/30 space-y-1 text-[11px] font-mono';
    infoBox.innerHTML = `
      <div class="text-[10px] uppercase tracking-wider font-sans font-semibold text-orange-300 mb-1">Parámetros Eléctricos Vía (×${e.count})</div>
      <div class="flex justify-between"><span class="text-slate-400">R @ ${tAmb.toFixed(0)}°C:</span><span class="text-emerald-300 font-semibold">${formatSI(e.rTemp, 'Ω', 3)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">R @ 20°C:</span><span class="text-slate-300">${formatSI(e.r20, 'Ω', 3)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">Inductancia L_eq:</span><span class="text-cyan-300 font-semibold">${formatSI(e.lH, 'H', 3)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">Frec. Codo f_c:</span><span class="text-slate-300">${formatSI(e.fcHz, 'Hz', 2)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">|Z| @ 100 MHz:</span><span class="text-purple-300">${formatSI(e.z100MHz, 'Ω', 2)}</span></div>
      <div class="flex justify-between"><span class="text-slate-400">I_máx total (ΔT=10°C):</span><span class="text-amber-200">${e.iMax10C.toFixed(2)} A</span></div>
    `;
    fieldsBox.appendChild(infoBox);
  } else if (comp.type === 'SUBCKT') {
    const subOptions = Object.values(APP.spiceSubckts)
      .filter(s => !s.isHelperSubckt || s.name === comp.props.model)
      .map(s => ({ val: s.name, label: `${s.name} (${s.pins.length} pines)` }));
    if (subOptions.length > 0) addField('Subcircuito (.SUBCKT)', 'model', 'select', subOptions);
    const activeSub = APP.spiceSubckts[comp.props.model];
    if (activeSub) {
      const pinPairs = activeSub.pins.map((pName, idx) => {
        const info = activeSub.pinInfo?.[idx];
        const roleTag = info?.role && info.role.toUpperCase() !== pName.toUpperCase() ? `→${info.role}` : '';
        const nodeTag = pins[idx] ? (APP.nodeMap[pointKey(pins[idx].x, pins[idx].y)] || '0') : '0';
        return `${pName}${roleTag} (${nodeTag})`;
      }).join(' · ');
      const pinBox = document.createElement('div');
      pinBox.className = 'rounded px-2 py-1 text-[10px] font-mono border bg-[#070a10] border-purple-500/40 text-purple-200';
      pinBox.textContent = `Pines .SUBCKT: ${pinPairs}`;
      fieldsBox.appendChild(pinBox);

      const paramEntries = Object.entries({ ...(activeSub.params || {}), ...(comp.props.subcktParams || {}) });
      if (paramEntries.length > 0) {
        const pHdr = document.createElement('div');
        pHdr.className = 'pt-1 text-[10px] uppercase tracking-wider font-semibold text-purple-300';
        pHdr.textContent = 'Parámetros .SUBCKT (PARAMS:)';
        fieldsBox.appendChild(pHdr);
        paramEntries.forEach(([pKey, pVal]) => {
          const pw = document.createElement('div');
          pw.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">${pKey}</label>`;
          const pInp = document.createElement('input');
          pInp.type = 'text';
          pInp.value = pVal;
          pInp.className = 'w-full bg-lab-panel border border-lab-border rounded px-2.5 py-1.5 text-xs font-mono text-white focus:border-purple-400 focus:outline-none';
          pInp.addEventListener('change', () => {
            saveHistory();
            if (!comp.props.subcktParams) comp.props.subcktParams = { ...(activeSub.params || {}) };
            comp.props.subcktParams[pKey] = pInp.value.trim() || String(activeSub.params?.[pKey] ?? '0');
            updateTopologyAndNetlist();
            renderSchematic();
            if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
          });
          pw.appendChild(pInp);
          fieldsBox.appendChild(pw);
        });
      }
    }
  }

  const nonThermal = ['GND', 'PORT', 'V', 'VAC', 'VPULSE', 'V1P', 'VCSV', 'I', 'ICSV'];
  if (!nonThermal.includes(comp.type)) {
    const thermHeader = document.createElement('div');
    thermHeader.className = 'pt-2 mt-2 border-t border-lab-border/80 text-[10px] uppercase tracking-wider font-semibold text-amber-400';
    thermHeader.textContent = 'Modelo Térmico (Sonda T°)';
    fieldsBox.appendChild(thermHeader);

    const pkgOpts = Object.entries(PACKAGE_THERMAL_PRESETS).map(([val, cfg]) => ({ val, label: cfg.label }));
    const pkgWrap = document.createElement('div');
    pkgWrap.innerHTML = `<label class="block text-[11px] text-slate-400 mb-1">Encapsulado</label>`;
    const pkgSel = document.createElement('select');
    pkgSel.className = 'w-full bg-[#070a10] border border-lab-border rounded px-2.5 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none';
    const curPkg = comp.props.pkg || (comp.props.rthJa ? 'CUSTOM' : 'AUTO');
    pkgOpts.forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.val;
      opt.textContent = o.label;
      if (curPkg === o.val) opt.selected = true;
      pkgSel.appendChild(opt);
    });
    pkgSel.addEventListener('change', () => {
      saveHistory();
      comp.props.pkg = pkgSel.value;
      const preset = PACKAGE_THERMAL_PRESETS[pkgSel.value];
      if (preset && preset.rthJa !== null) {
        comp.props.rthJa = String(preset.rthJa);
      } else if (pkgSel.value === 'AUTO') {
        delete comp.props.rthJa;
      }
      renderPropertyInspector();
      if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
    });
    pkgWrap.appendChild(pkgSel);
    fieldsBox.appendChild(pkgWrap);

    if (comp.props.rthJa === undefined) {
      comp.props.rthJa = String(DEFAULT_RTH_JA[comp.type] ?? 55);
    }
    if (comp.props.tauTh === undefined) {
      comp.props.tauTh = '0';
    }
    addField('Resistencia Térmica RthJA (°C/W)', 'rthJa');
    addField('Inercia Térmica τ_th (s, 0=estac.)', 'tauTh');
  }
}

function updateChannelChips() {
  const box = document.getElementById('channelChips');
  box.innerHTML = '';
  APP.probes.forEach(pr => {
    const isMath = pr.kind === 'M';
    const chip = document.createElement('div');
    chip.title = isMath
      ? `${pr.expr || 'Canal matemático'} (clic para ocultar/mostrar, ✎ para editar fórmula)`
      : (pr.visible
        ? 'Clic para ocultar traza en el osciloscopio (se elimina desde el esquema)'
        : 'Clic para mostrar traza en el osciloscopio');
    chip.className = `flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-mono cursor-pointer transition ${pr.visible ? 'opacity-100' : 'opacity-40 line-through'}`;
    chip.style.borderColor = (isMath && pr._mathError) ? '#ef4444' : pr.color;
    chip.style.backgroundColor = pr.color + '18';
    chip.style.color = pr.color;
    chip.innerHTML = `
      <span class="w-2 h-2 rounded-full" style="background:${pr.color}; opacity:${pr.visible ? 1 : 0.4}"></span>
      ${isMath ? '<span class="text-[9px] uppercase px-1 rounded bg-fuchsia-500/20 text-fuchsia-200">fx</span>' : ''}
      <span>${pr.label || `V(${pr.nodeName})`}</span>
    `;
    chip.addEventListener('click', () => {
      pr.visible = !pr.visible;
      updateChannelChips();
      renderSchematic();
      renderOscilloscope();
    });
    if (isMath) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.title = 'Editar fórmula en Propiedades';
      editBtn.className = 'ml-0.5 text-[10px] text-slate-300 hover:text-white leading-none';
      editBtn.textContent = '✎';
      editBtn.addEventListener('click', e => {
        e.stopPropagation();
        selectEntity('probe', pr.id);
        switchInspectorTab('props');
      });
      chip.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.title = 'Eliminar canal matemático';
      delBtn.className = 'text-[11px] text-slate-400 hover:text-red-400 leading-none';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', e => {
        e.stopPropagation();
        saveHistory();
        APP.probes = APP.probes.filter(p => p.id !== pr.id);
        if (APP.selectedType === 'probe' && APP.selectedId === pr.id) selectEntity(null, null);
        updateChannelChips();
        renderOscilloscope();
      });
      chip.appendChild(delBtn);
    }
    box.appendChild(chip);
  });
}

const CUSTOM_LIB_STORAGE_KEY = 'webspice_custom_library';

function loadAndApplyLibraryText(text, notify = true) {
  document.getElementById('spiceLibraryEditor').value = text;
  const parsed = parseSpiceLibraryText(text);
  APP.spiceModels = parsed.models;
  APP.spiceSubckts = parsed.subckts;
  buildComponentPalette();
  renderParsedModelsCatalog();
  for (const comp of APP.components) {
    if (comp.props?.model && (APP.spiceSubckts[comp.props.model] || APP.spiceModels[comp.props.model])) {
      applyModelToComponent(comp, comp.props.model);
    }
  }
  renderPropertyInspector();
  updateTopologyAndNetlist();
  if (notify) {
    try { localStorage.setItem(CUSTOM_LIB_STORAGE_KEY, text); } catch {}
    const total = Object.keys(APP.spiceModels).length + Object.keys(APP.spiceSubckts).length;
    showToast(`Librería aplicada (${total} modelos/subcircuitos cargados)`);
    if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
  }
}

function updateSimParamVisibility() {
  const val = document.getElementById('simAnalysisType').value;
  ['TRAN', 'AC', 'DC', 'OP'].forEach(t => {
    document.getElementById(`params-${t}`).classList.toggle('hidden', t !== val);
  });
  document.getElementById('simTypeTag').textContent = `.${val}`;
  document.getElementById('scopeTitle').textContent = val === 'AC' ? 'DIAGRAMA DE BODE (dB / FASE)' : 'OSCILOSCOPIO DIGITAL';
  updateTopologyAndNetlist();
}

function loadPreset(presetKey) {
  const preset = PRESET_CIRCUITS[presetKey];
  if (!preset) return;

  APP.components = JSON.parse(JSON.stringify(preset.components));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  APP.notes = Array.isArray(preset.notes) ? JSON.parse(JSON.stringify(preset.notes)) : [];
  APP.scopeNotes = Array.isArray(preset.scopeNotes) ? JSON.parse(JSON.stringify(preset.scopeNotes)) : [];
  APP.selectedId = null;
  APP.selectedType = null;
  APP.scope.hoverFrac = null;
  APP.scope.lastHoverFrac = null;

  document.getElementById('simAnalysisType').value = preset.simType || 'TRAN';
  updateSimParamVisibility();

  if (preset.tranStop) document.getElementById('tranStop').value = preset.tranStop;
  if (preset.tranStep) document.getElementById('tranStep').value = preset.tranStep;
  const tranMethodEl = document.getElementById('tranMethod');
  if (tranMethodEl) tranMethodEl.value = preset.tranMethod || 'TRAP';
  if (preset.acStart) document.getElementById('acStart').value = preset.acStart;
  if (preset.acStop) document.getElementById('acStop').value = preset.acStop;
  if (preset.dcSource) document.getElementById('dcSource').value = preset.dcSource;
  if (preset.dcStart) document.getElementById('dcStart').value = preset.dcStart;
  if (preset.dcStop) document.getElementById('dcStop').value = preset.dcStop;
  if (preset.dcStep) document.getElementById('dcStep').value = preset.dcStep;

  renderPropertyInspector();
  updateTopologyAndNetlist();
  fitSchematicToView();
  runSpiceSimulation();
}

function resizeCanvases() {
  [schemCanvas, scopeCanvas].forEach(cv => {
    const parent = cv.parentElement;
    if (!parent) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = parent.getBoundingClientRect();
    cv.width = rect.width * dpr;
    cv.height = rect.height * dpr;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  });
  renderSchematic();
  renderOscilloscope();
}

// Eventos Canvas Esquemático
schemCanvas.addEventListener('mousedown', e => {
  const rect = schemCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const world = screenToWorld(sx, sy);
  const wx = snapToGrid(world.x);
  const wy = snapToGrid(world.y);

  if (e.button === 1 || (e.button === 0 && e.altKey)) {
    APP.panning = true;
    APP.panStart = { x: e.clientX - APP.camera.x, y: e.clientY - APP.camera.y };
    return;
  }
  if (e.button !== 0) return;

  if (APP.tool === 'place' && APP.placeType) {
    saveHistory();
    const newComp = {
      id: 'comp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      type: APP.placeType,
      name: generateNextDesignator(APP.placeType),
      x: wx,
      y: wy,
      rotation: APP.placeRotation,
      flipX: APP.placeFlipX,
      flipY: APP.placeFlipY,
      props: JSON.parse(JSON.stringify(COMPONENT_DEFS[APP.placeType].defaultProps))
    };
    if (APP.placeModel) {
      applyModelToComponent(newComp, APP.placeModel);
      if (APP.placeType === 'SUBCKT' && APP.spiceSubckts[APP.placeModel]) {
        newComp.props.pins = [...APP.spiceSubckts[APP.placeModel].pins];
      }
    }
    APP.components.push(newComp);
    updateTopologyAndNetlist();
    selectEntity('comp', newComp.id);
    renderSchematic();
    return;
  }

  if (APP.tool === 'wire') {
    if (!APP.wireStart) {
      APP.wireStart = { x: wx, y: wy };
      APP.wirePreviewEnd = { x: wx, y: wy };
    } else {
      saveHistory();
      const x1 = APP.wireStart.x, y1 = APP.wireStart.y;
      const x2 = wx, y2 = wy;
      if (x1 !== x2) APP.wires.push({ id: 'w_' + Date.now() + '_a', x1, y1, x2, y2: y1 });
      if (y1 !== y2) APP.wires.push({ id: 'w_' + Date.now() + '_b', x1: x2, y1, x2, y2 });
      APP.wireStart = null;
      APP.wirePreviewEnd = null;
      updateTopologyAndNetlist();
      renderSchematic();
    }
    return;
  }

  if (APP.tool === 'note') {
    saveHistory();
    const newNote = {
      id: 'note_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      x: wx,
      y: wy,
      text: 'Nota técnica',
      color: '#fde047',
      visible: true
    };
    APP.notes.push(newNote);
    setTool('select');
    selectEntity('note', newNote.id);
    const ta = document.querySelector('#propFieldsContainer textarea');
    if (ta) { ta.focus(); ta.select(); }
    showToast('Nota añadida en esquema (edita el texto en Propiedades)');
    return;
  }

  if (APP.tool === 'probe') {
    const mode = APP.probeMode || 'V';
    if (mode === 'V') {
      const nName = getNodeAtWorldPoint(wx, wy);
      if (!nName || nName === '0') {
        showToast('Haz clic sobre un nodo o cable activo (no GND)', true);
        return;
      }
      saveHistory();
      const existing = APP.probes.find(p => (!p.kind || p.kind === 'V') && p.nodeName === nName);
      if (existing) {
        existing.visible = true;
      } else {
        const color = PROBE_COLORS[APP.probes.length % PROBE_COLORS.length];
        APP.probes.push({
          id: 'probe_' + Date.now(), x: wx, y: wy, kind: 'V', unit: 'V',
          traceKey: nName, nodeName: nName, color, label: `V(${nName})`, visible: true
        });
      }
    } else {
      let hitComp = null;
      for (let i = APP.components.length - 1; i >= 0; i--) {
        const c = APP.components[i];
        if (c.type === 'GND' || c.type === 'PORT') continue;
        if (Math.abs(world.x - c.x) <= 34 && Math.abs(world.y - c.y) <= 34) {
          hitComp = c;
          break;
        }
      }
      if (!hitComp) {
        showToast(`Haz clic sobre un componente para medir ${mode === 'I' ? 'Corriente' : mode === 'P' ? 'Potencia' : 'Temperatura'}`, true);
        return;
      }
      saveHistory();
      const tKey = `${mode}(${hitComp.name})`;
      const unit = mode === 'I' ? 'A' : mode === 'P' ? 'W' : '°C';
      const existing = APP.probes.find(p => p.traceKey === tKey);
      if (existing) {
        existing.visible = true;
      } else {
        const color = PROBE_COLORS[APP.probes.length % PROBE_COLORS.length];
        APP.probes.push({
          id: 'probe_' + Date.now(), x: hitComp.x, y: hitComp.y - 16, kind: mode, unit,
          traceKey: tKey, nodeName: hitComp.name, compName: hitComp.name, color, label: tKey, visible: true
        });
      }
    }
    updateChannelChips();
    renderSchematic();
    if (!APP.simResult) runSpiceSimulation();
    else renderOscilloscope();
    return;
  }

  let hitProbe = null;
  let hitProbeMode = null;
  const probeTol = Math.max(10, 10 / APP.camera.zoom);
  for (let i = APP.probes.length - 1; i >= 0; i--) {
    const pr = APP.probes[i];
    if (pr.kind === 'M') continue;
    const hitDot = Math.hypot(world.x - pr.x, world.y - pr.y) <= probeTol;
    const b = getProbeBadgeBounds(pr);
    const hitBadge = world.x >= b.x - 2 && world.x <= b.x + b.w + 2 && world.y >= b.y - 2 && world.y <= b.y + b.h + 2;
    if (hitDot || hitBadge) {
      hitProbe = pr;
      hitProbeMode = hitDot ? 'anchor' : 'badge';
      break;
    }
  }
  if (hitProbe) {
    APP.dragSnapshot = JSON.stringify({ components: APP.components, wires: APP.wires, probes: APP.probes, notes: APP.notes, scopeNotes: APP.scopeNotes });
    APP.dragMoved = false;
    APP.dragging = true;
    APP.dragProbeMode = hitProbeMode;
    if (hitProbeMode === 'badge') {
      const b = getProbeBadgeBounds(hitProbe);
      APP.dragOffset = { x: world.x - b.x, y: world.y - b.y };
    } else {
      APP.dragOffset = { x: world.x - hitProbe.x, y: world.y - hitProbe.y };
    }
    selectEntity('probe', hitProbe.id);
    return;
  }

  if (APP.showNotes !== false && Array.isArray(APP.notes)) {
    let hitNote = null;
    for (let i = APP.notes.length - 1; i >= 0; i--) {
      const n = APP.notes[i];
      if (n.visible === false) continue;
      const b = getSchematicNoteBounds(n);
      if (world.x >= b.x && world.x <= b.x + b.w && world.y >= b.y && world.y <= b.y + b.h) {
        hitNote = n;
        break;
      }
    }
    if (hitNote) {
      APP.dragSnapshot = JSON.stringify({ components: APP.components, wires: APP.wires, probes: APP.probes, notes: APP.notes, scopeNotes: APP.scopeNotes });
      APP.dragMoved = false;
      APP.dragging = true;
      APP.dragOffset = { x: wx - hitNote.x, y: wy - hitNote.y };
      selectEntity('note', hitNote.id);
      return;
    }
  }

  let hitComp = null;
  for (let i = APP.components.length - 1; i >= 0; i--) {
    const c = APP.components[i];
    if (Math.abs(world.x - c.x) <= 32 && Math.abs(world.y - c.y) <= 32) {
      hitComp = c;
      break;
    }
  }
  if (hitComp) {
    APP.dragSnapshot = JSON.stringify({ components: APP.components, wires: APP.wires, probes: APP.probes, notes: APP.notes, scopeNotes: APP.scopeNotes });
    APP.dragMoved = false;
    APP.dragging = true;
    APP.dragOffset = { x: wx - hitComp.x, y: wy - hitComp.y };
    APP.dragCompStart = {
      x: hitComp.x,
      y: hitComp.y,
      pins: getComponentWorldPins(hitComp),
      wires: APP.wires.map(w => ({ ...w })),
      probes: APP.probes.map(p => ({ ...p }))
    };
    selectEntity('comp', hitComp.id);
    return;
  }

  let hitWire = null;
  const wireTol = Math.max(8, 8 / APP.camera.zoom);
  for (const w of APP.wires) {
    if (isPointOnSegment(world.x, world.y, w.x1, w.y1, w.x2, w.y2, wireTol)) {
      hitWire = w;
      break;
    }
  }
  if (hitWire) {
    APP.dragSnapshot = JSON.stringify({ components: APP.components, wires: APP.wires, probes: APP.probes, notes: APP.notes, scopeNotes: APP.scopeNotes });
    APP.dragMoved = false;
    APP.dragging = true;
    APP.dragWireStart = {
      id: hitWire.id,
      x: wx,
      y: wy,
      wire: { ...hitWire },
      wires: APP.wires.map(w => ({ ...w })),
      probes: APP.probes.map(p => ({ ...p }))
    };
    selectEntity('wire', hitWire.id);
    return;
  }

  selectEntity(null, null);
});

schemCanvas.addEventListener('mousemove', e => {
  const rect = schemCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if (APP.panning) {
    APP.camera.x = e.clientX - APP.panStart.x;
    APP.camera.y = e.clientY - APP.panStart.y;
    renderSchematic();
    return;
  }

  const world = screenToWorld(sx, sy);
  const wx = snapToGrid(world.x);
  const wy = snapToGrid(world.y);
  APP.mouseWorld = { x: wx, y: wy };
  document.getElementById('hudCoords').textContent = `X: ${wx}, Y: ${wy}`;

  const prevNet = APP.hoveredNet?.nodeName || null;
  const prevProbeText = APP.hoveredProbe?.text || null;
  let foundProbe = null;
  let foundNet = null;
  if (!APP.dragging) {
    const tol = Math.max(8, 8 / APP.camera.zoom);
    for (let i = APP.probes.length - 1; i >= 0; i--) {
      const pr = APP.probes[i];
      const hitDot = Math.hypot(world.x - pr.x, world.y - pr.y) <= tol + 4;
      const b = getProbeBadgeBounds(pr);
      const hitBadge = world.x >= b.x - 2 && world.x <= b.x + b.w + 2 && world.y >= b.y - 2 && world.y <= b.y + b.h + 2;
      if (hitDot || hitBadge) {
        foundProbe = pr;
        break;
      }
    }
    for (const c of APP.components) {
      for (const p of getComponentWorldPins(c)) {
        if (Math.hypot(world.x - p.x, world.y - p.y) <= tol) {
          foundNet = APP.nodeMap[pointKey(p.x, p.y)] || null;
          if (foundNet) break;
        }
      }
      if (foundNet) break;
    }
    if (!foundNet) {
      for (const w of APP.wires) {
        if (isPointOnSegment(world.x, world.y, w.x1, w.y1, w.x2, w.y2, tol)) {
          foundNet = APP.nodeMap[pointKey(w.x1, w.y1)] || null;
          if (foundNet) break;
        }
      }
    }
  }
  const formatProbeHoverText = (pr) => {
    const unit = pr.unit || (pr.kind === 'I' ? 'A' : pr.kind === 'P' ? 'W' : pr.kind === 'T' ? '°C' : 'V');
    const lbl = pr.label || pr.traceKey || `V(${pr.nodeName})`;
    const fmtVal = (v) => unit === '°C' ? `${v.toFixed(2)} °C` : formatSI(v, unit, 3);
    const trace = APP.simResult?.traces?.[pr.traceKey];
    if (APP.simResult?.type !== 'AC' && Array.isArray(trace) && trace.length > 0) {
      const lastVal = trace[trace.length - 1];
      let minV = Infinity, maxV = -Infinity;
      for (let i = 0; i < trace.length; i++) {
        if (trace[i] < minV) minV = trace[i];
        if (trace[i] > maxV) maxV = trace[i];
      }
      const isFlat = (maxV - minV) <= 1e-6 * Math.max(1, Math.abs(maxV));
      return isFlat
        ? `${lbl}: ${fmtVal(lastVal)}`
        : `${lbl}: ${fmtVal(lastVal)} (${fmtVal(minV)}..${fmtVal(maxV)})`;
    }
    const opMetric = APP.lastOpMetrics?.[pr.traceKey];
    if (opMetric !== undefined) return `${lbl}: ${fmtVal(opMetric)} (OP)`;
    if ((!pr.kind || pr.kind === 'V') && APP.lastOpVoltages[pr.nodeName] !== undefined) {
      return `${lbl}: ${fmtVal(APP.lastOpVoltages[pr.nodeName])}`;
    }
    return `${lbl}: —`;
  };

  APP.hoveredProbe = foundProbe ? { probe: foundProbe, text: formatProbeHoverText(foundProbe), x: world.x, y: world.y, color: foundProbe.color } : null;
  APP.hoveredNet = foundNet ? { nodeName: foundNet, x: world.x, y: world.y } : null;
  const hudNet = document.getElementById('hudNet');
  if (hudNet) {
    if (APP.hoveredProbe) {
      hudNet.textContent = `| Sonda ${APP.hoveredProbe.text}`;
      hudNet.classList.remove('hidden');
    } else if (foundNet) {
      const vVal = APP.lastOpVoltages[foundNet];
      const vStr = vVal !== undefined ? ` (${formatSI(vVal, 'V', 3)})` : '';
      hudNet.textContent = `| Net: ${foundNet === '0' ? '0 (GND)' : foundNet}${vStr}`;
      hudNet.classList.remove('hidden');
    } else {
      hudNet.classList.add('hidden');
    }
  }

  if (APP.dragging && APP.selectedType === 'probe' && APP.selectedId) {
    const pr = APP.probes.find(p => p.id === APP.selectedId);
    if (pr) {
      if (APP.dragProbeMode === 'badge') {
        const dx = Math.round((world.x - APP.dragOffset.x - pr.x) / 5) * 5;
        const dy = Math.round((world.y - APP.dragOffset.y - pr.y) / 5) * 5;
        if (dx !== (pr.labelDx ?? 6) || dy !== (pr.labelDy ?? -22)) {
          APP.dragMoved = true;
          pr.labelDx = dx;
          pr.labelDy = dy;
          renderSchematic();
        }
      } else {
        const snapStep = (!pr.kind || pr.kind === 'V') ? 10 : 5;
        const nx = Math.round((world.x - APP.dragOffset.x) / snapStep) * snapStep;
        const ny = Math.round((world.y - APP.dragOffset.y) / snapStep) * snapStep;
        if (nx !== pr.x || ny !== pr.y) {
          APP.dragMoved = true;
          pr.x = nx;
          pr.y = ny;
          if (!pr.kind || pr.kind === 'V') {
            updateTopologyAndNetlist();
            updateChannelChips();
          }
          renderSchematic();
        }
      }
    }
  } else if (APP.dragging && APP.selectedType === 'note' && APP.selectedId) {
    const note = APP.notes.find(n => n.id === APP.selectedId);
    if (note) {
      const nx = wx - APP.dragOffset.x;
      const ny = wy - APP.dragOffset.y;
      if (nx !== note.x || ny !== note.y) {
        APP.dragMoved = true;
        note.x = nx;
        note.y = ny;
        renderSchematic();
      }
    }
  } else if (APP.dragging && APP.selectedType === 'comp' && APP.selectedId) {
    const comp = APP.components.find(c => c.id === APP.selectedId);
    if (comp) {
      const nx = wx - APP.dragOffset.x;
      const ny = wy - APP.dragOffset.y;
      if (nx !== comp.x || ny !== comp.y) {
        APP.dragMoved = true;
        comp.x = nx;
        comp.y = ny;
        if (APP.dragCompStart) {
          const dx = nx - APP.dragCompStart.x;
          const dy = ny - APP.dragCompStart.y;
          APP.wires = computeRubberBandWires({
            compId: comp.id,
            startPins: APP.dragCompStart.pins,
            startWires: APP.dragCompStart.wires,
            components: APP.components,
            probes: APP.dragCompStart.probes,
            dx,
            dy
          });
          const startPinKeys = new Set(APP.dragCompStart.pins.map(p => pointKey(p.x, p.y)));
          for (let pi = 0; pi < APP.probes.length; pi++) {
            const sp = APP.dragCompStart.probes[pi];
            if (!sp || APP.probes[pi].id !== sp.id) continue;
            const isCompProbe = sp.compName === comp.name && sp.kind && sp.kind !== 'V';
            const isPinVoltageProbe = (!sp.kind || sp.kind === 'V') && startPinKeys.has(pointKey(sp.x, sp.y));
            if (isCompProbe || isPinVoltageProbe) {
              APP.probes[pi].x = sp.x + dx;
              APP.probes[pi].y = sp.y + dy;
            }
          }
        }
        updateTopologyAndNetlist();
        renderSchematic();
      }
    }
  } else if (APP.dragging && APP.selectedType === 'wire' && APP.selectedId && APP.dragWireStart) {
    const dx = wx - APP.dragWireStart.x;
    const dy = wy - APP.dragWireStart.y;
    if (dx !== APP.dragWireStart.lastDx || dy !== APP.dragWireStart.lastDy) {
      APP.dragWireStart.lastDx = dx;
      APP.dragWireStart.lastDy = dy;
      const { wires: nextWires, effDx, effDy } = computeDragWireUpdate({
        wireId: APP.dragWireStart.id,
        startWires: APP.dragWireStart.wires,
        components: APP.components,
        dx,
        dy
      });
      if (effDx !== 0 || effDy !== 0) APP.dragMoved = true;
      APP.wires = nextWires;
      const w0 = APP.dragWireStart.wire;
      for (let pi = 0; pi < APP.probes.length; pi++) {
        const sp = APP.dragWireStart.probes[pi];
        if (!sp || APP.probes[pi].id !== sp.id) continue;
        if ((!sp.kind || sp.kind === 'V') && isPointOnSegment(sp.x, sp.y, w0.x1, w0.y1, w0.x2, w0.y2, 0.5)) {
          APP.probes[pi].x = sp.x + effDx;
          APP.probes[pi].y = sp.y + effDy;
        }
      }
      updateTopologyAndNetlist();
      renderSchematic();
    }
  } else if (APP.tool === 'wire' && APP.wireStart) {
    APP.wirePreviewEnd = { x: wx, y: wy };
    renderSchematic();
  } else if (APP.tool === 'place' || foundNet || prevNet || foundProbe || prevProbeText) {
    renderSchematic();
  }
});

schemCanvas.addEventListener('mouseleave', () => {
  if (APP.hoveredNet || APP.hoveredProbe) {
    APP.hoveredNet = null;
    APP.hoveredProbe = null;
    const hudNet = document.getElementById('hudNet');
    if (hudNet) hudNet.classList.add('hidden');
    renderSchematic();
  }
});

window.addEventListener('mouseup', () => {
  if (APP.dragging) {
    const movedProbe = APP.dragMoved && APP.selectedType === 'probe';
    APP.dragging = false;
    if (APP.dragMoved && APP.dragSnapshot) {
      APP.history.push(APP.dragSnapshot);
      if (APP.history.length > 40) APP.history.shift();
    }
    APP.dragSnapshot = null;
    APP.dragCompStart = null;
    APP.dragWireStart = null;
    APP.dragProbeMode = null;
    APP.dragMoved = false;
    renderPropertyInspector();
    if (movedProbe) renderOscilloscope();
  }
  APP.panning = false;
});

schemCanvas.addEventListener('dblclick', e => {
  const rect = schemCanvas.getBoundingClientRect();
  const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
  const hit = APP.components.find(c => Math.abs(world.x - c.x) <= 32 && Math.abs(world.y - c.y) <= 32);
  if (hit && hit.type === 'SW') {
    saveHistory();
    hit.props.state = hit.props.state === 'CLOSED' ? 'OPEN' : 'CLOSED';
    updateTopologyAndNetlist();
    renderPropertyInspector();
    renderSchematic();
    if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
    showToast(`Interruptor ${hit.name}: ${hit.props.state === 'CLOSED' ? 'CERRADO' : 'ABIERTO'}`);
  }
});

schemCanvas.addEventListener('wheel', e => {
  e.preventDefault();
  const rect = schemCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const factor = e.deltaY < 0 ? 1.12 : 0.89;
  const newZoom = Math.max(0.35, Math.min(2.8, APP.camera.zoom * factor));
  APP.camera.x = sx - ((sx - APP.camera.x) * newZoom) / APP.camera.zoom;
  APP.camera.y = sy - ((sy - APP.camera.y) * newZoom) / APP.camera.zoom;
  APP.camera.zoom = newZoom;
  document.getElementById('hudZoom').textContent = `Zoom: ${Math.round(newZoom * 100)}%`;
  renderSchematic();
}, { passive: false });

scopeCanvas.addEventListener('wheel', e => {
  if (!APP.simResult || APP.simResult.xAxis.length <= 1) return;
  e.preventDefault();
  const rect = scopeCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const padL = 52, padR = 18;
  const plotW = Math.max(40, rect.width - padL - padR);
  const mxFrac = Math.max(0, Math.min(1, (sx - padL) / plotW));

  const curStart = APP.scope.xStartFrac ?? 0;
  const curEnd = APP.scope.xEndFrac ?? 1;
  const curSpan = curEnd - curStart;
  const anchor = curStart + mxFrac * curSpan;

  const factor = e.deltaY < 0 ? 0.85 : 1.18;
  const newSpan = Math.max(0.01, Math.min(1, curSpan * factor));
  let newStart = anchor - mxFrac * newSpan;
  let newEnd = newStart + newSpan;
  if (newStart < 0) { newStart = 0; newEnd = newSpan; }
  if (newEnd > 1) { newEnd = 1; newStart = Math.max(0, 1 - newSpan); }

  APP.scope.xStartFrac = newStart;
  APP.scope.xEndFrac = newEnd;
  renderOscilloscope();
}, { passive: false });

scopeCanvas.addEventListener('mousemove', e => {
  if (!APP.simResult || APP.simResult.xAxis.length === 0) return;
  const rect = scopeCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const padL = 52, padR = 18, padT = 16, padB = 26;
  const plotW = Math.max(40, rect.width - padL - padR);
  const plotH = Math.max(40, rect.height - padT - padB);
  if (sx >= padL && sx <= padL + plotW && sy >= padT && sy <= padT + plotH) {
    APP.scope.hoverFrac = (sx - padL) / plotW;
    APP.scope.lastHoverFrac = APP.scope.hoverFrac;
    APP.scope.hoverSy = sy;
  } else {
    APP.scope.hoverFrac = null;
    APP.scope.hoverSy = null;
  }
  renderOscilloscope();
});

scopeCanvas.addEventListener('mouseleave', () => {
  if (APP.scope.hoverFrac !== null) {
    APP.scope.hoverFrac = null;
    APP.scope.hoverSy = null;
    renderOscilloscope();
  }
});

function createScopeNoteAt(probe, xVal, focusText = true) {
  if (!probe) {
    showToast('Necesitas al menos una sonda activa para anclar una nota de traza', true);
    return;
  }
  saveHistory();
  const tk = probe.traceKey || probe.nodeName;
  const note = {
    id: 'snote_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
    probeId: probe.id,
    traceKey: tk,
    xVal,
    text: `Nota en ${probe.label || tk}`,
    color: probe.color || '#fde047',
    visible: true
  };
  APP.scopeNotes.push(note);
  APP.showScopeNotes = true;
  syncNoteVisibilityToggles();
  selectEntity('scopeNote', note.id);
  renderOscilloscope();
  if (focusText) {
    const ta = document.querySelector('#propFieldsContainer textarea');
    if (ta) { ta.focus(); ta.select(); }
  }
  showToast(`Nota anclada a ${probe.label || tk}`);
}

scopeCanvas.addEventListener('mousedown', e => {
  if (!APP.simResult) return;
  const rect = scopeCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if (APP.showScopeNotes !== false && Array.isArray(APP.scope._noteHitRects)) {
    for (let i = APP.scope._noteHitRects.length - 1; i >= 0; i--) {
      const r = APP.scope._noteHitRects[i];
      const hitBox = sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h;
      const hitAnchor = Math.hypot(sx - r.anchorX, sy - r.anchorY) <= 8;
      if (hitBox || hitAnchor) {
        selectEntity('scopeNote', r.id);
        renderOscilloscope();
        return;
      }
    }
  }

  if (!document.getElementById('chkCursors').checked) return;
  const padL = 52, padR = 18;
  const plotW = Math.max(40, rect.width - padL - padR);
  const frac = Math.max(0, Math.min(1, (sx - padL) / plotW));
  if (Math.abs(frac - APP.scope.cursor1) < Math.abs(frac - APP.scope.cursor2)) {
    APP.scope.activeCursor = 1;
    APP.scope.cursor1 = frac;
  } else {
    APP.scope.activeCursor = 2;
    APP.scope.cursor2 = frac;
  }
  renderOscilloscope();
});

scopeCanvas.addEventListener('dblclick', e => {
  if (!APP.simResult || !APP.simResult.xAxis?.length) return;
  const activeProbes = APP.probes.filter(p => p.visible);
  if (activeProbes.length === 0) return;
  const rect = scopeCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const padL = 52, padR = 18, padT = 16, padB = 26;
  const plotW = Math.max(40, rect.width - padL - padR);
  const plotH = Math.max(40, rect.height - padT - padB);
  if (sx < padL || sx > padL + plotW || sy < padT || sy > padT + plotH) return;

  const xArr = APP.simResult.xAxis;
  const xStartFrac = Math.max(0, Math.min(0.99, APP.scope.xStartFrac ?? 0));
  const xEndFrac = Math.max(xStartFrac + 0.01, Math.min(1, APP.scope.xEndFrac ?? 1));
  const iStart = xArr.length > 1 ? Math.floor(xStartFrac * (xArr.length - 1)) : 0;
  const iEnd = xArr.length > 1 ? Math.max(iStart + 1, Math.ceil(xEndFrac * (xArr.length - 1))) : 0;
  const frac = (sx - padL) / plotW;
  let hIdx = iStart;
  if (xArr.length > 1) {
    if (APP.simResult.type === 'AC') {
      const lMin = Math.log10(xArr[iStart]);
      const lMax = Math.log10(xArr[iEnd]);
      const targetLog = lMin + frac * (lMax - lMin);
      let bestD = Infinity;
      for (let i = iStart; i <= iEnd; i++) {
        const d = Math.abs(Math.log10(xArr[i]) - targetLog);
        if (d < bestD) { bestD = d; hIdx = i; }
      }
    } else {
      hIdx = Math.max(iStart, Math.min(iEnd, Math.round(iStart + frac * (iEnd - iStart))));
    }
  }

  let yMin = Infinity, yMax = -Infinity;
  for (const pr of activeProbes) {
    const arr = APP.simResult.traces[pr.traceKey || pr.nodeName];
    if (!arr) continue;
    for (let i = iStart; i <= iEnd && i < arr.length; i++) {
      if (isFinite(arr[i])) {
        if (arr[i] < yMin) yMin = arr[i];
        if (arr[i] > yMax) yMax = arr[i];
      }
    }
  }
  if (!isFinite(yMin) || !isFinite(yMax)) { yMin = -1; yMax = 1; }
  if (Math.abs(yMax - yMin) < 1e-9) { yMin -= 1; yMax += 1; }
  else { const margin = (yMax - yMin) * 0.12; yMin -= margin; yMax += margin; }

  let bestProbe = activeProbes[0];
  let bestDist = Infinity;
  for (const pr of activeProbes) {
    const arr = APP.simResult.traces[pr.traceKey || pr.nodeName];
    if (!arr || arr[hIdx] === undefined) continue;
    const py = padT + plotH - ((arr[hIdx] - yMin) / (yMax - yMin)) * plotH;
    const d = Math.abs(py - sy);
    if (d < bestDist) { bestDist = d; bestProbe = pr; }
  }
  createScopeNoteAt(bestProbe, xArr[hIdx], true);
});

window.addEventListener('mousemove', e => {
  if (!APP.scope.activeCursor) return;
  const rect = scopeCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const padL = 52, padR = 18;
  const plotW = Math.max(40, rect.width - padL - padR);
  const frac = Math.max(0, Math.min(1, (sx - padL) / plotW));
  if (APP.scope.activeCursor === 1) APP.scope.cursor1 = frac;
  else APP.scope.cursor2 = frac;
  renderOscilloscope();
});

window.addEventListener('mouseup', () => { APP.scope.activeCursor = null; });

const schematicShortcutMatcher = createShortcutMatcher(SCHEMATIC_SHORTCUTS, {
  onMatch: (binding) => {
    if (binding.kind === 'tool') setTool(binding.target);
    else if (binding.kind === 'place') setTool('place', binding.target);
  },
  onBufferChange: (buf) => {
    const hud = document.getElementById('hudMode');
    if (!hud) return;
    if (buf) {
      hud.textContent = `ATAJO: ${buf}…`;
    } else if (APP.tool === 'place' && APP.placeType) {
      hud.textContent = `COLOCAR: ${APP.placeType}`;
    } else {
      const labels = { select: 'SELECCIÓN', wire: 'CABLEADO [W]', probe: `SONDA ${APP.probeMode} [P]`, note: 'NOTA [N]' };
      hud.textContent = `MODO: ${labels[APP.tool] || 'SELECCIÓN'}`;
    }
  }
});

window.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const modalOpen = ['componentStudioModal', 'ioModal', 'shareModal', 'optimizerModal'].some(id => {
    const el = document.getElementById(id);
    return el && !el.classList.contains('hidden');
  });
  if (modalOpen) return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    schematicShortcutMatcher.clear();
    undoHistory();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const schemVisible = !document.getElementById('schematicContainer')?.classList.contains('hidden');
  if (!schemVisible) return;

  if (e.key === 'Escape') {
    schematicShortcutMatcher.clear();
    setTool('select');
  } else if (e.code === 'Space' || e.key === ' ') {
    e.preventDefault();
    schematicShortcutMatcher.clear();
    rotateSelectedOrGhost();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    schematicShortcutMatcher.clear();
    deleteSelected();
  } else if (schematicShortcutMatcher.feed(e.key)) {
    // Atajo gestionado (1, 2 o 3 letras, mayúscula o minúscula)
  } else if (e.key.toLowerCase() === 'x') {
    mirrorSelectedOrGhost('x');
  } else if (e.key.toLowerCase() === 'y') {
    mirrorSelectedOrGhost('y');
  }
});

// Controles UI
document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

document.querySelectorAll('.probe-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    APP.probeMode = btn.dataset.probeMode;
    document.querySelectorAll('.probe-mode-btn').forEach(b => {
      const active = b.dataset.probeMode === APP.probeMode;
      b.className = `probe-mode-btn py-1 rounded text-[10px] font-mono font-bold border ${active ? 'border-amber-400 bg-amber-400/20 text-amber-300' : 'border-lab-border bg-lab-surface text-slate-400 hover:text-white'}`;
    });
    setTool('probe');
  });
});

document.getElementById('simAmbientTemp').addEventListener('change', () => {
  APP.ambientTemp = getAmbientTempC();
  if (Object.values(APP.nodeMap).includes('0')) runSpiceSimulation();
});

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => switchInspectorTab(btn.dataset.tab));
});

document.getElementById('btnParseLibs').addEventListener('click', () => {
  loadAndApplyLibraryText(document.getElementById('spiceLibraryEditor').value, true);
});

document.getElementById('libSearchInput').addEventListener('input', e => {
  APP.libSearchQuery = e.target.value;
  renderParsedModelsCatalog();
});

document.getElementById('btnResetLibs').addEventListener('click', () => {
  try { localStorage.removeItem(CUSTOM_LIB_STORAGE_KEY); } catch {}
  loadAndApplyLibraryText(DEFAULT_SPICE_LIBRARY, true);
});

document.getElementById('fileLibInput').addEventListener('change', e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    const current = document.getElementById('spiceLibraryEditor').value.trim();
    const combined = `${current}\n\n* Importado desde ${file.name}\n${ev.target.result}`;
    loadAndApplyLibraryText(combined, true);
  };
  reader.readAsText(file);
  e.target.value = '';
});

document.getElementById('btnExportLibJSON').addEventListener('click', () => {
  const payload = JSON.stringify({
    app: 'WebSPICE Lab Library',
    version: 1,
    exportedAt: new Date().toISOString(),
    rawText: document.getElementById('spiceLibraryEditor').value,
    models: APP.spiceModels,
    subckts: APP.spiceSubckts
  }, null, 2);
  triggerDownload('webspice_libreria.json', payload, 'application/json');
  showToast('Copia de seguridad .JSON descargada');
});

document.getElementById('btnExportLibLIB').addEventListener('click', () => {
  triggerDownload('webspice_libreria.lib', document.getElementById('spiceLibraryEditor').value, 'text/plain');
  showToast('Copia de seguridad .LIB descargada');
});

document.getElementById('fileRestoreLibInput').addEventListener('change', e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const content = String(ev.target.result || '');
      if (file.name.toLowerCase().endsWith('.json')) {
        const data = JSON.parse(content);
        let restoredText = data.rawText;
        if (!restoredText && (data.models || data.subckts)) {
          const parts = ['* Librería Restaurada desde JSON'];
          Object.values(data.models || {}).forEach(m => { if (m.raw) parts.push(m.raw); });
          Object.values(data.subckts || {}).forEach(s => { if (s.raw) parts.push(s.raw); });
          restoredText = parts.join('\n\n');
        }
        if (!restoredText) throw new Error('JSON sin datos de librería');
        loadAndApplyLibraryText(restoredText, true);
      } else {
        loadAndApplyLibraryText(content, true);
      }
      showToast(`Librería restaurada desde ${file.name}`);
    } catch (err) {
      showToast(`Error al restaurar librería: ${err.message}`, true);
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

document.getElementById('simAnalysisType').addEventListener('change', () => {
  updateSimParamVisibility();
  runSpiceSimulation();
});

document.getElementById('presetSelect').addEventListener('change', e => loadPreset(e.target.value));
document.getElementById('btnRunSim').addEventListener('click', () => runSpiceSimulation(false));
document.getElementById('btnRunSimTab').addEventListener('click', () => runSpiceSimulation(false));
document.getElementById('btnUndo').addEventListener('click', undoHistory);
document.getElementById('btnRotate').addEventListener('click', rotateSelectedOrGhost);
document.getElementById('btnPropRotate').addEventListener('click', rotateSelectedOrGhost);
document.getElementById('btnDelete').addEventListener('click', deleteSelected);
document.getElementById('btnFitView').addEventListener('click', fitSchematicToView);

document.getElementById('btnClear').addEventListener('click', () => {
  saveHistory();
  APP.components = [];
  APP.wires = [];
  APP.probes = [];
  APP.notes = Array.isArray(preset.notes) ? JSON.parse(JSON.stringify(preset.notes)) : [];
  APP.scopeNotes = Array.isArray(preset.scopeNotes) ? JSON.parse(JSON.stringify(preset.scopeNotes)) : [];
  APP.simResult = null;
  APP.lastOpVoltages = {};
  APP.scope.hoverFrac = null;
  APP.scope.lastHoverFrac = null;
  document.getElementById('simStatusBadge').classList.add('hidden');
  document.getElementById('simStatusBadge').classList.remove('flex');
  selectEntity(null, null);
  updateChannelChips();
  updateTopologyAndNetlist();
  renderSchematic();
  renderOscilloscope();
  showToast('Esquema limpiado');
});

document.getElementById('btnZoomIn').addEventListener('click', () => {
  APP.camera.zoom = Math.min(2.8, APP.camera.zoom * 1.2);
  document.getElementById('hudZoom').textContent = `Zoom: ${Math.round(APP.camera.zoom * 100)}%`;
  renderSchematic();
});

document.getElementById('btnZoomOut').addEventListener('click', () => {
  APP.camera.zoom = Math.max(0.35, APP.camera.zoom / 1.2);
  document.getElementById('hudZoom').textContent = `Zoom: ${Math.round(APP.camera.zoom * 100)}%`;
  renderSchematic();
});

function setViewMode(mode) {
  const schem = document.getElementById('schematicContainer');
  const scope = document.getElementById('scopePanel');
  if (mode === 'schematic') {
    schem.classList.remove('hidden');
    scope.classList.add('hidden');
    scope.classList.remove('flex-1');
    scope.classList.add('h-[42%]', 'min-h-[220px]', 'shrink-0');
  } else if (mode === 'scope') {
    schem.classList.add('hidden');
    scope.classList.remove('hidden', 'h-[42%]', 'min-h-[220px]', 'shrink-0');
    scope.classList.add('flex-1');
  } else {
    mode = 'both';
    schem.classList.remove('hidden');
    scope.classList.remove('hidden', 'flex-1');
    scope.classList.add('h-[42%]', 'min-h-[220px]', 'shrink-0');
  }
  document.querySelectorAll('.view-mode-btn').forEach(b => {
    const active = b.dataset.view === mode;
    b.className = active
      ? 'view-mode-btn px-2 py-1 rounded-md text-[11px] font-medium bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 transition'
      : 'view-mode-btn px-2 py-1 rounded-md text-[11px] font-medium text-slate-300 hover:text-white transition';
  });
  resizeCanvases();
}

document.querySelectorAll('.view-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => setViewMode(btn.dataset.view));
});

document.getElementById('btnToggleScope').addEventListener('click', () => {
  const scopeHidden = document.getElementById('scopePanel').classList.contains('hidden');
  setViewMode(scopeHidden ? 'both' : 'schematic');
});

document.getElementById('btnCollapseScope').addEventListener('click', () => {
  setViewMode('schematic');
});

document.getElementById('btnToggleInspector').addEventListener('click', () => {
  document.getElementById('rightInspector').classList.toggle('translate-x-full');
});

document.getElementById('chkShowSchemNotes')?.addEventListener('change', e => {
  APP.showNotes = e.target.checked;
  renderSchematic();
});

document.getElementById('chkShowScopeNotes')?.addEventListener('change', e => {
  APP.showScopeNotes = e.target.checked;
  renderOscilloscope();
});

document.getElementById('btnAddScopeNote')?.addEventListener('click', () => {
  if (!APP.simResult || !APP.simResult.xAxis?.length) {
    showToast('Ejecuta primero una simulación para anclar una nota a una traza', true);
    return;
  }
  const activeProbes = APP.probes.filter(p => p.visible);
  const xArr = APP.simResult.xAxis;
  const xStartFrac = Math.max(0, Math.min(0.99, APP.scope.xStartFrac ?? 0));
  const xEndFrac = Math.max(xStartFrac + 0.01, Math.min(1, APP.scope.xEndFrac ?? 1));
  const iStart = xArr.length > 1 ? Math.floor(xStartFrac * (xArr.length - 1)) : 0;
  const iEnd = xArr.length > 1 ? Math.max(iStart + 1, Math.ceil(xEndFrac * (xArr.length - 1))) : 0;
  const idx = Math.max(0, Math.min(xArr.length - 1, Math.round(iStart + (APP.scope.cursor1 ?? 0.25) * (iEnd - iStart))));
  createScopeNoteAt(activeProbes[0], xArr[idx], true);
});

document.getElementById('chkCursors').addEventListener('change', renderOscilloscope);
document.getElementById('chkNormalizeScope')?.addEventListener('change', e => {
  APP.scope.normalizePerChannel = Boolean(e.target.checked);
  renderOscilloscope();
});
document.getElementById('btnAddMathProbe')?.addEventListener('click', () => {
  saveHistory();
  const mathCount = APP.probes.filter(p => p.kind === 'M').length + 1;
  const sigs = getAvailableSignalTokens(APP.nodeMap, APP.probes, APP.simResult);
  let defaultExpr = 'V(N001)';
  if (sigs.length >= 2) defaultExpr = `${sigs[0]} - ${sigs[1]}`;
  else if (sigs.length === 1) defaultExpr = sigs[0];
  const id = 'math_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);
  const mathProbe = {
    id,
    kind: 'M',
    traceKey: 'MATH_' + id,
    label: `Math${mathCount}`,
    expr: defaultExpr,
    unit: 'V',
    color: PROBE_COLORS[APP.probes.length % PROBE_COLORS.length],
    visible: true
  };
  APP.probes.push(mathProbe);
  if (APP.simResult) evaluateMathProbes(APP.simResult, APP.probes);
  updateChannelChips();
  selectEntity('probe', mathProbe.id);
  switchInspectorTab('props');
  renderOscilloscope();
  showToast(`Canal matemático "${mathProbe.label}" creado`);
});

document.getElementById('btnScopeAuto').addEventListener('click', () => {
  APP.scope.cursor1 = 0.25;
  APP.scope.cursor2 = 0.75;
  APP.scope.xStartFrac = 0;
  APP.scope.xEndFrac = 1;
  APP.scope.hoverFrac = null;
  APP.scope.lastHoverFrac = null;
  renderOscilloscope();
  showToast('Escala y cursores restablecidos');
});

document.getElementById('btnAddAllProbes').addEventListener('click', () => {
  const nodes = Array.from(new Set(Object.values(APP.nodeMap))).filter(n => n !== '0');
  const mathProbes = APP.probes.filter(p => p.kind === 'M');
  APP.probes = [];
  autoCreateInitialProbes(nodes);
  APP.probes.push(...mathProbes);
  updateChannelChips();
  updateNodeListSummary();
  renderSchematic();
  renderOscilloscope();
});

document.getElementById('btnCopyNetlist').addEventListener('click', () => {
  const ta = document.getElementById('netlistEditor');
  ta.select();
  document.execCommand('copy');
  showToast('Netlist SPICE copiado al portapapeles');
});

document.getElementById('btnCopyScopeTraces')?.addEventListener('click', async () => {
  const activeCount = APP.probes.filter(p => p.visible).length;
  const text = document.getElementById('scopeTracesText')?.textContent || '';
  if (!APP.simResult || activeCount === 0 || !text.trim()) {
    showToast('No hay valores de trazas activos para copiar', true);
    return;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error('Clipboard API unavailable');
    }
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = text;
    tmp.setAttribute('readonly', '');
    tmp.style.position = 'fixed';
    tmp.style.opacity = '0';
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand('copy');
    document.body.removeChild(tmp);
  }
  showToast('Descripción de trazas copiada al portapapeles');
});

document.getElementById('btnRunCustomNetlist').addEventListener('click', () => runSpiceSimulation(true));

const ioModal = document.getElementById('ioModal');
document.getElementById('btnExportModal').addEventListener('click', () => {
  ioModal.classList.remove('hidden');
  ioModal.classList.add('flex');
});
document.getElementById('btnCloseModal').addEventListener('click', () => {
  ioModal.classList.add('hidden');
  ioModal.classList.remove('flex');
});

document.getElementById('btnDownloadJSON').addEventListener('click', () => {
  const customLib = extractUsedCustomLibraryText(
    APP.components,
    APP.spiceModels,
    APP.spiceSubckts,
    DEFAULT_SPICE_LIBRARY
  );
  const jsonObj = {
    app: 'WebSPICE Lab',
    sim: captureSimSettings(),
    components: APP.components,
    wires: APP.wires,
    probes: APP.probes,
    notes: APP.notes,
    scopeNotes: APP.scopeNotes,
    showNotes: APP.showNotes !== false,
    showScopeNotes: APP.showScopeNotes !== false
  };
  if (customLib) jsonObj.lib = customLib;
  const payload = JSON.stringify(jsonObj, null, 2);
  triggerDownload('circuito_webspice.json', payload, 'application/json');
  showToast('Archivo JSON descargado');
});

function makeTinaCompatibleNetlist(text) {
  const renameMap = {};
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*\.(?:MODEL|SUBCKT)\s+([^\s(]+)/i);
    if (m) {
      const orig = m[1].trim();
      if (/^[0-9]/.test(orig) || orig.includes('.')) {
        const safe = (/^[0-9]/.test(orig) ? 'M_' : '') + orig.replace(/[^A-Za-z0-9_]/g, '_');
        renameMap[orig] = safe;
      }
    }
  }
  const entries = Object.entries(renameMap);
  let out = text;
  for (const [orig, safe] of entries) {
    const esc = orig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(^|[\\s,(])${esc}(?=$|[\\s,)])`, 'gm'), `$1${safe}`);
  }

  // Traducir modelos propietarios VREG a .SUBCKT estándar compatible con LTspice / TINA
  const vregModels = {};
  for (const c of APP.components) {
    if (c.type === 'VREG') {
      const mName = c.props?.model || 'MC7805C';
      const safeName = renameMap[mName] || mName;
      vregModels[safeName] = c.props || {};
    }
  }
  const vregKeys = Object.keys(vregModels);
  if (vregKeys.length > 0) {
    const vregSet = new Set(vregKeys.map(k => k.toLowerCase()));
    const outLines = out.split(/\r?\n/).filter(l => {
      const mm = l.match(/^\s*\.MODEL\s+([^\s(]+)\s+VREG\b/i);
      return !(mm && vregSet.has(mm[1].toLowerCase()));
    });
    const rewritten = outLines.map(l => {
      const um = l.match(/^\s*(U[^\s]+)\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)\s*$/i);
      if (um && vregSet.has(um[5].toLowerCase())) {
        return `X${um[1]} ${um[2]} ${um[3]} ${um[4]} ${um[5]}_SPICE`;
      }
      return l;
    });
    const subLines = ['', '* Subcircuitos equivalentes para compatibilidad LTspice / TINA'];
    for (const mName of vregKeys) {
      const p = vregModels[mName];
      const vOut = parseSpiceValue(p.vOut ?? '5.0') || 5.0;
      const vDrop = parseSpiceValue(p.vDrop ?? '2.0') || 2.0;
      const rOut = Math.max(1e-4, parseSpiceValue(p.rOut ?? '5m') || 0.005);
      const iq = Math.max(0, parseSpiceValue(p.iq ?? '3.2m') || 0.0032);
      const psrrDb = parseSpiceValue(p.psrrDb ?? '83') || 83;
      const psrrLin = Math.pow(10, -psrrDb / 20);
      const iPeak = parseSpiceValue(p.iPeak ?? '2.2') || 2.2;
      const tcVo = parseSpiceValue(p.tcVo ?? '-0.3m') || 0;
      subLines.push(`.SUBCKT ${mName}_SPICE IN GND OUT`);
      subLines.push(`B_IQ IN GND I=${iq}*(0.5*(1+tanh((V(IN,GND)-0.8)/0.3)))`);
      subLines.push(`B_PASS IN GND I=I(V_SENSE)`);
      subLines.push(`V_SENSE OUT_INT OUT 0`);
      subLines.push(`B_REG OUT_INT GND V=max(0, min(${vOut}+(${tcVo})*(TEMP-25)+${psrrLin.toExponential(3)}*(V(IN,GND)-${(vOut + 3).toFixed(2)}), max(0, V(IN,GND)-${vDrop})) - I(V_SENSE)*${rOut} - max(0, I(V_SENSE)-${iPeak})*60)`);
      subLines.push(`.ENDS ${mName}_SPICE`);
    }
    const endIdx = rewritten.findIndex(l => /^\s*\.END\b/i.test(l));
    if (endIdx >= 0) {
      rewritten.splice(endIdx, 0, ...subLines);
    } else {
      rewritten.push(...subLines);
    }
    out = rewritten.join('\n');
  }

  // Traducir modelos propietarios NTC / PTC / PPTC a .SUBCKT compatibles con LTspice / TINA
  const thermComps = APP.components.filter(c => ['NTC', 'PTC', 'PPTC'].includes(c.type));
  if (thermComps.length > 0) {
    const thermModels = {};
    thermComps.forEach(c => {
      const fb = c.type === 'NTC' ? 'NTC_10K_3950' : (c.type === 'PTC' ? 'PTC_1K_80C' : '0ZCF0075FF2C');
      const mName = renameMap[c.props?.model || fb] || (c.props?.model || fb);
      thermModels[`${c.type}::${mName}`] = { type: c.type, mName, props: c.props || {} };
    });
    const mNameSet = new Set(Object.values(thermModels).map(v => v.mName.toLowerCase()));
    const outLines = out.split(/\r?\n/).filter(l => {
      const mm = l.match(/^\s*\.MODEL\s+([^\s(]+)\s+(?:NTC|PTC|PPTC)\b/i);
      return !(mm && mNameSet.has(mm[1].toLowerCase()));
    });
    const rewritten = outLines.map(l => {
      const rm = l.match(/^\s*(R[^\s]+)\s+([^\s]+)\s+([^\s]+)\s+([^\s;]+)(?:\s+RMODE=[^\s]+)?/i);
      if (rm && mNameSet.has(rm[4].toLowerCase())) {
        return `X${rm[1]} ${rm[2]} ${rm[3]} ${rm[4]}_SPICE`;
      }
      return l;
    });
    const subLines = ['', '* Subcircuitos equivalentes NTC / PTC / PPTC para LTspice / TINA'];
    for (const info of Object.values(thermModels)) {
      const p = info.props;
      subLines.push(`.SUBCKT ${info.mName}_SPICE 1 2`);
      if (info.type === 'NTC') {
        const r25 = Math.max(1e-3, parseSpiceValue(p.r25 || '10k') || 10000);
        const beta = parseSpiceValue(p.beta || '3950') || 3950;
        subLines.push(`B_NTC 1 2 I=V(1,2)/(${r25}*exp(${beta}*(1/(TEMP+273.15)-1/298.15)))`);
      } else if (info.type === 'PTC') {
        const r25 = Math.max(1e-3, parseSpiceValue(p.r25 || '1k') || 1000);
        const rMax = Math.max(r25 * 2, parseSpiceValue(p.rMax || '1Meg') || 1e6);
        const ts = parseFloat(p.ts || '80') || 80;
        const ks = parseFloat(p.ks || '0.18') || 0.18;
        subLines.push(`B_PTC 1 2 I=V(1,2)/exp(ln(${r25})+ln(${rMax}/${r25})/(1+exp(-${ks}*(TEMP-${ts}))))`);
      } else {
        const rMin = Math.max(1e-4, parseSpiceValue(p.rMin || '0.18') || 0.18);
        const r1Max = Math.max(rMin, parseSpiceValue(p.r1Max || '1.0') || 1.0);
        const rMode = String(p.rMode || 'NOM').toUpperCase();
        const rCold = rMode === 'RMIN' ? rMin : (rMode === 'R1MAX' ? r1Max : 0.5 * (rMin + r1Max));
        const pd = Math.max(0.05, parseSpiceValue(p.pd || '1.5') || 1.5);
        subLines.push(`* PPTC equivalente en estado frío / potencia máxima aproximada (Pd=${pd}W)`);
        subLines.push(`R_COLD 1 2 ${rCold}`);
      }
      subLines.push(`.ENDS ${info.mName}_SPICE`);
    }
    const endIdx = rewritten.findIndex(l => /^\s*\.END\b/i.test(l));
    if (endIdx >= 0) rewritten.splice(endIdx, 0, ...subLines);
    else rewritten.push(...subLines);
    out = rewritten.join('\n');
  }

  const probeExprs = [];
  for (const pr of APP.probes) {
    if (!pr.visible) continue;
    if (!pr.kind || pr.kind === 'V') {
      if (pr.nodeName && pr.nodeName !== '0') probeExprs.push(`V(${pr.nodeName})`);
    } else if (pr.kind === 'I' && pr.compName) {
      probeExprs.push(`I(${pr.compName})`);
    }
  }
  const uniqueProbes = Array.from(new Set(probeExprs));
  if (uniqueProbes.length > 0) {
    const commentLine = `* Sondas activas WebSPICE: ${uniqueProbes.join(' ')}`;
    if (/^\s*\.END\b/im.test(out)) {
      out = out.replace(/^\s*\.END\b/im, `${commentLine}\n.END`);
    } else {
      out += `\n${commentLine}\n.END`;
    }
  }
  return out;
}

document.getElementById('btnDownloadCIR').addEventListener('click', () => {
  const tinaNetlist = makeTinaCompatibleNetlist(document.getElementById('netlistEditor').value);
  triggerDownload('circuito_webspice.cir', tinaNetlist, 'text/plain');
  showToast('Netlist .CIR compatible con TINA descargado');
});

document.getElementById('btnSaveAsSubckt').addEventListener('click', () => {
  const rawName = (document.getElementById('subcktNameInput').value || '').trim().replace(/[^A-Za-z0-9_]/g, '_');
  if (!rawName) {
    showToast('Escribe un nombre válido para el bloque .SUBCKT', true);
    return;
  }
  updateTopologyAndNetlist();
  const ports = APP.components.filter(c => c.type === 'PORT');
  const pinNames = [];
  const nodeToPin = {};
  if (ports.length > 0) {
    ports.forEach(pt => {
      const wPin = getComponentWorldPins(pt)[0];
      const nName = wPin ? APP.nodeMap[pointKey(wPin.x, wPin.y)] : null;
      if (nName && !nodeToPin[nName]) {
        const cleanPin = (pt.name || 'P').replace(/\s+/g, '_');
        pinNames.push(cleanPin);
        nodeToPin[nName] = cleanPin;
      }
    });
  } else {
    const activeNodes = Array.from(new Set(Object.values(APP.nodeMap))).filter(n => n !== '0').sort();
    activeNodes.forEach(n => {
      pinNames.push(n);
      nodeToPin[n] = n;
    });
  }
  if (pinNames.length === 0) {
    showToast('Conecta componentes o puertos PORT antes de crear el bloque', true);
    return;
  }

  const netLines = document.getElementById('netlistEditor').value.split(/\r?\n/);
  const bodyLines = [];
  for (const line of netLines) {
    const t = line.trim();
    if (!t || t.startsWith('*') || /^\.(TRAN|AC|DC|OP|END)\b/i.test(t)) continue;
    if (/^\.MODEL\b/i.test(t) || /^\.SUBCKT\b/i.test(t) || /^\.ENDS\b/i.test(t)) {
      bodyLines.push(t);
      continue;
    }
    const toks = t.split(/\s+/);
    const kind = toks[0][0].toUpperCase();
    const nPins = (kind === 'Q' || kind === 'M' || kind === 'U') ? 3 : 2;
    for (let i = 1; i <= nPins && i < toks.length; i++) {
      if (nodeToPin[toks[i]]) toks[i] = nodeToPin[toks[i]];
    }
    bodyLines.push(toks.join(' '));
  }

  const subcktBlock = `* @others\n.SUBCKT ${rawName} ${pinNames.join(' ')}\n${bodyLines.join('\n')}\n.ENDS`;
  const currentLib = document.getElementById('spiceLibraryEditor').value.trim();
  loadAndApplyLibraryText(`${currentLib}\n\n${subcktBlock}`, true);
  document.getElementById('subcktNameInput').value = '';
  ioModal.classList.add('hidden');
  ioModal.classList.remove('flex');
  showToast(`Bloque "${rawName}" añadido a la familia Others`);
});

function importCircuitFromJsonText(rawText, fileName = '') {
  try {
    const data = JSON.parse(String(rawText || '').trim());
    if (!Array.isArray(data.components)) throw new Error('Formato inválido');
    saveHistory();
    if (data.lib && String(data.lib).trim()) {
      const curLib = document.getElementById('spiceLibraryEditor').value.trim();
      const mergedLib = curLib ? `${curLib}\n${data.lib}` : String(data.lib);
      loadAndApplyLibraryText(mergedLib, false);
      try { localStorage.setItem(CUSTOM_LIB_STORAGE_KEY, mergedLib); } catch {}
    }
    APP.components = data.components;
    APP.wires = data.wires || [];
    APP.probes = data.probes || [];
    APP.notes = Array.isArray(data.notes) ? data.notes : [];
    APP.scopeNotes = Array.isArray(data.scopeNotes) ? data.scopeNotes : [];
    APP.showNotes = data.showNotes !== false;
    APP.showScopeNotes = data.showScopeNotes !== false;
    syncNoteVisibilityToggles();
    APP.selectedId = null;
    APP.selectedType = null;
    APP.simResult = null;
    APP.scope.hoverFrac = null;
    APP.scope.lastHoverFrac = null;
    if (data.sim) applySimSettings(data.sim);
    document.getElementById('importJsonArea').value = '';
    ioModal.classList.add('hidden');
    ioModal.classList.remove('flex');
    renderPropertyInspector();
    refreshSharedCsvBanner();
    updateTopologyAndNetlist();
    updateChannelChips();
    fitSchematicToView();
    runSpiceSimulation();
    showToast(fileName ? `Circuito cargado desde ${fileName}` : 'Circuito JSON importado correctamente');
  } catch (err) {
    showToast('Error al leer JSON: verifica el formato', true);
  }
}

document.getElementById('btnPickJsonFile')?.addEventListener('click', () => {
  document.getElementById('fileCircuitJsonInput').click();
});

document.getElementById('fileCircuitJsonInput')?.addEventListener('change', e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => importCircuitFromJsonText(ev.target.result, file.name);
  reader.readAsText(file);
  e.target.value = '';
});

document.getElementById('btnImportJSON').addEventListener('click', () => {
  const raw = document.getElementById('importJsonArea').value.trim();
  if (!raw) {
    document.getElementById('fileCircuitJsonInput').click();
    return;
  }
  importCircuitFromJsonText(raw);
});

const componentChecker = initComponentChecker({
  onNotify: (msg, isErr) => showToast(msg, isErr)
});

initComponentStudio({
  onSaveModel: ({ name, compatType, nativeModel }) => {
    const editor = document.getElementById('spiceLibraryEditor');
    const current = (editor.value || '').trim();
    const escName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const replaceRe = new RegExp(`^\\.MODEL\\s+${escName}\\b.*$`, 'im');
    const updated = replaceRe.test(current)
      ? current.replace(replaceRe, nativeModel)
      : (current ? `${current}\n${nativeModel}` : nativeModel);
    loadAndApplyLibraryText(updated, true);
    if (COMPONENT_DEFS[compatType]) {
      setTool('place', compatType);
      APP.placeModel = name;
      renderParsedModelsCatalog();
    }
    showToast(`Componente "${name}" guardado en librería (${compatType})`);
  },
  onNotify: msg => showToast(msg)
});

const KNOWN_FACTORY_MODELS_KEY = 'webspice_known_factory_models';

function mergeNewFactoryModels(savedLibText) {
  const factoryParsed = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
  const savedParsed = parseSpiceLibraryText(savedLibText);
  let known = new Set();
  try {
    const rawKnown = localStorage.getItem(KNOWN_FACTORY_MODELS_KEY);
    if (rawKnown) known = new Set(JSON.parse(rawKnown));
  } catch {}

  const toAppend = [];
  for (const [mName, mObj] of Object.entries(factoryParsed.models)) {
    if (!savedParsed.models[mName] && !known.has(mName)) {
      toAppend.push(mObj.raw);
    }
    known.add(mName);
  }
  for (const [sName, sObj] of Object.entries(factoryParsed.subckts)) {
    const kKey = `SUBCKT:${sName}`;
    if (!savedParsed.subckts[sName] && !known.has(kKey)) {
      toAppend.push(sObj.raw);
    }
    known.add(kKey);
  }
  try {
    localStorage.setItem(KNOWN_FACTORY_MODELS_KEY, JSON.stringify(Array.from(known)));
  } catch {}
  if (toAppend.length === 0) return { text: savedLibText, addedCount: 0 };
  const merged = `${savedLibText.trim()}\n\n* Modelos de fábrica añadidos\n${toAppend.join('\n')}`;
  return { text: merged, addedCount: toAppend.length };
}

function bootWebSpiceApp() {
  buildComponentPalette();
  let initialLib = DEFAULT_SPICE_LIBRARY;
  let shouldPersist = false;
  try {
    const savedLib = localStorage.getItem(CUSTOM_LIB_STORAGE_KEY);
    if (savedLib && savedLib.trim()) {
      const merged = mergeNewFactoryModels(savedLib);
      initialLib = merged.text;
      shouldPersist = merged.addedCount > 0;
    } else {
      const factoryParsed = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
      localStorage.setItem(KNOWN_FACTORY_MODELS_KEY, JSON.stringify([
        ...Object.keys(factoryParsed.models),
        ...Object.keys(factoryParsed.subckts).map(s => `SUBCKT:${s}`)
      ]));
    }
  } catch {}
  loadAndApplyLibraryText(initialLib, false);
  if (shouldPersist) {
    try { localStorage.setItem(CUSTOM_LIB_STORAGE_KEY, initialLib); } catch {}
  }
  resizeCanvases();
  loadFromCurrentUrlLocation().then(loaded => {
    if (!loaded) loadPreset('rc_lowpass');
  });
}

// --- Enlace URL compartible para Altium / GitHub Pages ---
const SHARE_BASE_KEY = 'webspice_share_base_url';
const getDefaultBaseUrl = () => `${window.location.origin}${window.location.pathname}`;

function captureSimSettings() {
  return {
    type: document.getElementById('simAnalysisType').value,
    tranStop: document.getElementById('tranStop').value,
    tranStep: document.getElementById('tranStep').value,
    tranMethod: document.getElementById('tranMethod').value,
    acStart: document.getElementById('acStart').value,
    acStop: document.getElementById('acStop').value,
    acPoints: document.getElementById('acPoints').value,
    dcSource: document.getElementById('dcSource').value,
    dcStart: document.getElementById('dcStart').value,
    dcStop: document.getElementById('dcStop').value,
    dcStep: document.getElementById('dcStep').value,
    ambientTemp: document.getElementById('simAmbientTemp').value
  };
}

function applySimSettings(sim = {}) {
  if (sim.type) document.getElementById('simAnalysisType').value = sim.type;
  if (sim.tranStop) document.getElementById('tranStop').value = sim.tranStop;
  if (sim.tranStep) document.getElementById('tranStep').value = sim.tranStep;
  if (sim.tranMethod) document.getElementById('tranMethod').value = sim.tranMethod;
  if (sim.acStart) document.getElementById('acStart').value = sim.acStart;
  if (sim.acStop) document.getElementById('acStop').value = sim.acStop;
  if (sim.acPoints) document.getElementById('acPoints').value = sim.acPoints;
  if (sim.dcSource) document.getElementById('dcSource').value = sim.dcSource;
  if (sim.dcStart !== undefined) document.getElementById('dcStart').value = sim.dcStart;
  if (sim.dcStop !== undefined) document.getElementById('dcStop').value = sim.dcStop;
  if (sim.dcStep !== undefined) document.getElementById('dcStep').value = sim.dcStep;
  if (sim.ambientTemp !== undefined) {
    document.getElementById('simAmbientTemp').value = sim.ambientTemp;
    APP.ambientTemp = getAmbientTempC();
  }
  updateSimParamVisibility();
}

function showSharedBanner(title) {
  const banner = document.getElementById('sharedTitleBanner');
  if (!title) {
    banner.classList.add('hidden');
    banner.classList.remove('flex');
    return;
  }
  document.getElementById('sharedTitleText').textContent = title;
  banner.classList.remove('hidden');
  banner.classList.add('flex');
}

function refreshSharedCsvBanner(forceShow = false) {
  const banner = document.getElementById('sharedCsvBanner');
  const textEl = document.getElementById('sharedCsvBannerText');
  if (!banner || !textEl) return;
  const info = findCsvSourcesInComponents(APP.components);
  const pending = info.list.filter(s => !s.hasData && (forceShow || s.omittedInShare));
  if (pending.length === 0) {
    banner.classList.add('hidden');
    banner.classList.remove('flex');
    return;
  }
  const names = pending.map(s => s.csvFile ? `${s.name} (${s.csvFile})` : s.name).join(', ');
  textEl.textContent = `Este enlace no incluye los archivos CSV. Selecciona y carga por separado: ${names}.`;
  banner.classList.remove('hidden');
  banner.classList.add('flex');
}

document.getElementById('btnCloseSharedBanner')?.addEventListener('click', () => showSharedBanner(''));
document.getElementById('btnCloseSharedCsvBanner')?.addEventListener('click', () => {
  const banner = document.getElementById('sharedCsvBanner');
  if (banner) {
    banner.classList.add('hidden');
    banner.classList.remove('flex');
  }
});

async function loadFromCurrentUrlLocation() {
  const parsedLoc = parseShareLocation({
    hash: window.location.hash,
    search: window.location.search
  });
  if (!parsedLoc) return false;

  if (parsedLoc.kind === 'preset' && PRESET_CIRCUITS[parsedLoc.preset]) {
    document.getElementById('presetSelect').value = parsedLoc.preset;
    loadPreset(parsedLoc.preset);
    if (parsedLoc.view) setViewMode(parsedLoc.view);
    if (parsedLoc.title) showSharedBanner(parsedLoc.title);
    return true;
  }

  if (parsedLoc.kind === 'circuit') {
    try {
      const payload = await decodeSharePayload(parsedLoc.token);
      if (!Array.isArray(payload.components)) throw new Error('Circuito inválido');
      if (payload.lib && payload.lib.trim()) {
        const curLib = document.getElementById('spiceLibraryEditor').value.trim();
        loadAndApplyLibraryText(curLib ? `${curLib}\n${payload.lib}` : payload.lib, false);
      }
      APP.components = payload.components;
      APP.wires = payload.wires || [];
      APP.probes = payload.probes || [];
      APP.notes = [];
      APP.scopeNotes = [];
      APP.selectedId = null;
      APP.selectedType = null;
      APP.simResult = null;
      APP.scope.hoverFrac = null;
      APP.scope.lastHoverFrac = null;
      if (payload.sim) applySimSettings(payload.sim);
      if (payload.view) setViewMode(payload.view);
      showSharedBanner(payload.title || '');
      refreshSharedCsvBanner(true);
      renderPropertyInspector();
      updateTopologyAndNetlist();
      updateChannelChips();
      fitSchematicToView();
      runSpiceSimulation();
      const csvInfo = findCsvSourcesInComponents(APP.components);
      if (csvInfo.missingData > 0) {
        showToast(`Circuito cargado. Carga manualmente el CSV en ${csvInfo.missingData} fuente(s) CSV`, true);
      } else {
        showToast(payload.title ? `Circuito cargado: ${payload.title}` : 'Circuito cargado desde enlace');
      }
      return true;
    } catch (err) {
      showToast(`No se pudo abrir el enlace: ${err.message}`, true);
      return false;
    }
  }
  return false;
}

const shareModal = document.getElementById('shareModal');
let lastGeneratedShareUrl = '';

async function refreshShareModalUrl() {
  const title = document.getElementById('shareTitleInput').value.trim();
  const view = document.getElementById('shareViewSelect').value;
  const baseInput = document.getElementById('shareBaseUrlInput');
  const baseUrl = (baseInput.value || getDefaultBaseUrl()).trim();
  const customLib = extractUsedCustomLibraryText(
    APP.components,
    APP.spiceModels,
    APP.spiceSubckts,
    DEFAULT_SPICE_LIBRARY
  );
  const payload = buildSharePayload({
    view,
    sim: captureSimSettings(),
    components: APP.components,
    wires: APP.wires,
    probes: APP.probes,
    title,
    customLib
  });

  const token = await encodeSharePayload(payload);
  lastGeneratedShareUrl = buildShareUrl(baseUrl, token);
  document.getElementById('shareUrlOutput').value = lastGeneratedShareUrl;
  const modCount = customLib ? customLib.split(/\r?\n/).filter(l => /^\.(MODEL|SUBCKT)\b/i.test(l.trim())).length : 0;
  document.getElementById('shareUrlInfo').textContent = `${lastGeneratedShareUrl.length} chars${modCount ? ` · ${modCount} modelo(s) custom` : ''}`;

  const csvWarnBox = document.getElementById('shareCsvWarning');
  if (csvWarnBox) {
    const csvInfo = findCsvSourcesInComponents(APP.components);
    if (csvInfo.total > 0) {
      const refs = csvInfo.list.map(s => s.csvFile ? `${s.name} (${s.csvFile})` : s.name).join(', ');
      csvWarnBox.textContent = `⚠ Aviso: Los datos de las fuentes CSV (${refs}) NO se incluyen en el enlace URL. Quien abra este enlace deberá cargar el archivo .csv por separado. Si quieres guardar el circuito completo con las señales CSV, usa "Descargar JSON".`;
      csvWarnBox.classList.remove('hidden');
    } else {
      csvWarnBox.classList.add('hidden');
      csvWarnBox.textContent = '';
    }
  }
}

function openShareModal() {
  ioModal.classList.add('hidden');
  ioModal.classList.remove('flex');
  const savedBase = localStorage.getItem(SHARE_BASE_KEY);
  document.getElementById('shareBaseUrlInput').value = savedBase || getDefaultBaseUrl();
  shareModal.classList.remove('hidden');
  shareModal.classList.add('flex');
  refreshShareModalUrl();
}

document.getElementById('btnShareAltium')?.addEventListener('click', openShareModal);
document.getElementById('btnIoOpenShare')?.addEventListener('click', openShareModal);
document.getElementById('btnCloseShareModal')?.addEventListener('click', () => {
  shareModal.classList.add('hidden');
  shareModal.classList.remove('flex');
});
document.getElementById('shareTitleInput')?.addEventListener('input', refreshShareModalUrl);
document.getElementById('shareViewSelect')?.addEventListener('change', refreshShareModalUrl);
document.getElementById('shareBaseUrlInput')?.addEventListener('input', e => {
  const val = e.target.value.trim();
  if (val) localStorage.setItem(SHARE_BASE_KEY, val);
  else localStorage.removeItem(SHARE_BASE_KEY);
  refreshShareModalUrl();
});
document.getElementById('btnResetShareBase')?.addEventListener('click', () => {
  localStorage.removeItem(SHARE_BASE_KEY);
  document.getElementById('shareBaseUrlInput').value = getDefaultBaseUrl();
  refreshShareModalUrl();
});
document.getElementById('btnCopyShareUrl')?.addEventListener('click', async () => {
  await refreshShareModalUrl();
  try {
    await navigator.clipboard.writeText(lastGeneratedShareUrl);
  } catch {
    const area = document.getElementById('shareUrlOutput');
    area.select();
    document.execCommand('copy');
  }
  showToast(`URL copiada (${lastGeneratedShareUrl.length} chars) lista para Altium`);
});
document.getElementById('btnOpenSharePreview')?.addEventListener('click', async () => {
  await refreshShareModalUrl();
  window.open(lastGeneratedShareUrl, '_blank');
});

// ============================================================================
// OPTIMIZADOR DE PARÁMETROS (GOAL-SEEK + SERIES COMERCIALES E12/E24/E96)
// ============================================================================
const OPTIMIZABLE_PARAM_SPECS = {
  R: [{ prop: 'value', label: 'Resistencia (Ω)', min: '1', max: '10Meg', commercial: true, unit: 'Ω' }],
  C: [
    { prop: 'value', label: 'Capacitancia (F)', min: '1p', max: '10m', commercial: true, unit: 'F' },
    { prop: 'esr', label: 'ESR (Ω)', min: '0.001', max: '100', commercial: false, unit: 'Ω' }
  ],
  L: [
    { prop: 'value', label: 'Inductancia (H)', min: '1u', max: '1', commercial: true, unit: 'H' },
    { prop: 'esr', label: 'DCR / ESR (Ω)', min: '0.001', max: '100', commercial: false, unit: 'Ω' }
  ],
  V: [{ prop: 'dc', label: 'Voltaje DC (V)', min: '0.1', max: '50', commercial: false, unit: 'V' }],
  V1P: [{ prop: 'dc', label: 'Voltaje DC (V)', min: '0.1', max: '50', commercial: false, unit: 'V' }],
  VAC: [{ prop: 'sinAmp', label: 'Amplitud AC / SIN (V)', min: '0.1', max: '50', commercial: false, unit: 'V' }],
  I: [{ prop: 'dc', label: 'Corriente DC (A)', min: '1u', max: '5', commercial: false, unit: 'A' }]
};

function setupOptimizerModal() {
  const modal = document.getElementById('optimizerModal');
  const btnOpen = document.getElementById('btnOpenOptimizer');
  const btnClose = document.getElementById('btnCloseOptimizer');
  const probeSel = document.getElementById('optProbeSelect');
  const metricSel = document.getElementById('optMetricSelect');
  const acFreqGroup = document.getElementById('optAcFreqGroup');
  const acFreqInput = document.getElementById('optAcFreqInput');
  const targetInput = document.getElementById('optTargetInput');
  const compSel = document.getElementById('optCompSelect');
  const propSel = document.getElementById('optPropSelect');
  const minInput = document.getElementById('optMinInput');
  const maxInput = document.getElementById('optMaxInput');
  const simModeInfo = document.getElementById('optSimModeInfo');
  const btnRun = document.getElementById('btnRunOptimize');
  const resultBox = document.getElementById('optResultBox');
  const statusBanner = document.getElementById('optStatusBanner');
  const exactValEl = document.getElementById('optExactVal');
  const exactProbeEl = document.getElementById('optExactProbe');
  const btnApplyExact = document.getElementById('btnApplyOptExact');
  const commSection = document.getElementById('optCommercialSection');
  const commCards = document.getElementById('optCommercialCards');

  if (!modal || !btnOpen) return;

  let lastOptimization = null;

  const getProbeUnitForMetric = (probe, metric) => {
    if (metric === 'ac_db') return 'dB';
    if (metric === 'ac_phase') return '°';
    return probe?.unit || (probe?.kind === 'I' ? 'A' : probe?.kind === 'P' ? 'W' : probe?.kind === 'T' ? '°C' : 'V');
  };

  const formatMetricReading = (val, probe, metric) => {
    if (!Number.isFinite(val)) return '—';
    if (metric === 'ac_db') return `${val.toFixed(2)} dB`;
    if (metric === 'ac_phase') return `${val.toFixed(1)}°`;
    return formatSI(val, getProbeUnitForMetric(probe, metric), 3);
  };

  const syncMetricVisibility = () => {
    const m = metricSel.value;
    acFreqGroup.classList.toggle('hidden', m !== 'ac_db' && m !== 'ac_phase');
  };

  const refreshPropOptions = () => {
    const comp = APP.components.find(c => c.id === compSel.value);
    propSel.innerHTML = '';
    if (!comp) return;
    const specs = OPTIMIZABLE_PARAM_SPECS[comp.type] || [];
    specs.forEach(sp => {
      const opt = document.createElement('option');
      opt.value = sp.prop;
      opt.textContent = sp.label;
      propSel.appendChild(opt);
    });
    const activeSpec = specs[0];
    if (activeSpec) {
      const curVal = parseSpiceValue(comp.props?.[activeSpec.prop] ?? activeSpec.min);
      let minV = parseSpiceValue(activeSpec.min);
      let maxV = parseSpiceValue(activeSpec.max);
      if (curVal > 0 && curVal < minV) minV = curVal / 10;
      if (curVal > maxV) maxV = curVal * 10;
      minInput.value = formatSpiceCompact(minV);
      maxInput.value = formatSpiceCompact(maxV);
    }
  };

  propSel?.addEventListener('change', () => {
    const comp = APP.components.find(c => c.id === compSel.value);
    const specs = OPTIMIZABLE_PARAM_SPECS[comp?.type] || [];
    const activeSpec = specs.find(s => s.prop === propSel.value) || specs[0];
    if (activeSpec) {
      minInput.value = activeSpec.min;
      maxInput.value = activeSpec.max;
    }
  });

  compSel?.addEventListener('change', refreshPropOptions);
  metricSel?.addEventListener('change', syncMetricVisibility);

  const applyOptimizedValue = (compId, propKey, numVal) => {
    const comp = APP.components.find(c => c.id === compId);
    if (!comp || !Number.isFinite(numVal)) return;
    saveHistory();
    comp.props[propKey] = formatSpiceCompact(numVal);
    updateTopologyAndNetlist();
    renderPropertyInspector();
    renderSchematic();
    runSpiceSimulation(false);
    showToast(`Optimización aplicada: ${comp.name}.${propKey} = ${comp.props[propKey]}`);
  };

  const openModal = () => {
    updateTopologyAndNetlist();
    probeSel.innerHTML = '';
    if (APP.probes.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Sin sondas activas (añade una sonda primero)';
      probeSel.appendChild(opt);
    } else {
      APP.probes.forEach((pr, idx) => {
        const key = pr.traceKey || pr.nodeName;
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = `${pr.label || key} (${pr.kind || 'V'})`;
        probeSel.appendChild(opt);
      });
    }

    compSel.innerHTML = '';
    const optComps = APP.components.filter(c => OPTIMIZABLE_PARAM_SPECS[c.type]);
    if (optComps.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Sin componentes parametrizables (R, C, L, V, I)';
      compSel.appendChild(opt);
      propSel.innerHTML = '';
    } else {
      optComps.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.id;
        const valPreview = c.props?.value ?? c.props?.dc ?? c.props?.sinAmp ?? '';
        opt.textContent = `${c.name} (${c.type}${valPreview ? ' = ' + valPreview : ''})`;
        compSel.appendChild(opt);
      });
      if (APP.selectedId && optComps.some(c => c.id === APP.selectedId)) {
        compSel.value = APP.selectedId;
      }
      refreshPropOptions();
    }

    const simType = document.getElementById('simAnalysisType').value;
    simModeInfo.textContent = `Simulación activa: .${simType}`;
    if (simType === 'AC') {
      metricSel.value = 'ac_db';
    } else if (metricSel.value === 'ac_db' || metricSel.value === 'ac_phase') {
      metricSel.value = 'final';
    }
    syncMetricVisibility();

    resultBox.classList.add('hidden');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  };

  btnOpen.addEventListener('click', openModal);
  btnClose?.addEventListener('click', () => {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  });

  btnRun?.addEventListener('click', () => {
    updateTopologyAndNetlist();
    if (!Object.values(APP.nodeMap).includes('0')) {
      showToast('Falta conectar referencia a Tierra (GND)', true);
      return;
    }
    const probeIdx = parseInt(probeSel.value, 10);
    const probe = Number.isInteger(probeIdx) ? APP.probes[probeIdx] : null;
    if (!probe) {
      showToast('Selecciona una sonda válida en el esquema', true);
      return;
    }
    const comp = APP.components.find(c => c.id === compSel.value);
    if (!comp) {
      showToast('Selecciona un componente válido para optimizar', true);
      return;
    }

    const propKey = propSel.value || 'value';
    const specs = OPTIMIZABLE_PARAM_SPECS[comp.type] || [];
    const activeSpec = specs.find(s => s.prop === propKey) || specs[0];
    const minVal = parseSpiceValue(minInput.value);
    const maxVal = parseSpiceValue(maxInput.value);
    const targetValue = parseSpiceValue(targetInput.value);
    const metric = metricSel.value || 'final';
    const acFreqHz = parseSpiceValue(acFreqInput.value || '1k');

    if (!Number.isFinite(targetValue)) {
      showToast('Introduce un valor objetivo numérico válido', true);
      return;
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || minVal >= maxVal) {
      showToast('El límite mínimo debe ser estrictamente menor que el máximo', true);
      return;
    }

    const traceKey = probe.traceKey || probe.nodeName;
    const simConfig = {
      simType: document.getElementById('simAnalysisType').value,
      ambientTempC: getAmbientTempC(),
      tranStop: document.getElementById('tranStop').value,
      tranStep: document.getElementById('tranStep').value,
      tranMethod: document.getElementById('tranMethod').value,
      acStart: document.getElementById('acStart').value,
      acStop: document.getElementById('acStop').value,
      acPoints: document.getElementById('acPoints').value,
      dcSource: document.getElementById('dcSource').value,
      dcStart: document.getElementById('dcStart').value,
      dcStop: document.getElementById('dcStop').value,
      dcStep: document.getElementById('dcStep').value
    };

    const origPropVal = comp.props[propKey];
    let result;
    try {
      result = optimizeComponentValue({
        evaluateVal: candidateVal => {
          comp.props[propKey] = formatSpiceCompact(candidateVal);
          const circuit = buildCircuitElementsFromSchematic();
          const { simResult } = runCircuitAnalysis(circuit, simConfig);
          return extractProbeMetric(simResult, traceKey, metric, acFreqHz);
        },
        targetValue,
        minVal,
        maxVal,
        maxEvals: 42,
        useCommercialSeries: Boolean(activeSpec?.commercial)
      });
    } catch (err) {
      showToast(`Error en optimización: ${err.message}`, true);
      return;
    } finally {
      comp.props[propKey] = origPropVal;
    }

    lastOptimization = { compId: comp.id, propKey, result, activeSpec, probe, metric };
    const unit = activeSpec?.unit || '';

    resultBox.classList.remove('hidden');
    statusBanner.textContent = result.statusMessage;
    statusBanner.className = result.reachable
      ? 'text-xs px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
      : 'text-xs px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200';

    exactValEl.textContent = `${comp.name}.${propKey} = ${formatSI(result.exactVal, unit, 4)}`;
    exactProbeEl.textContent = `${probe.label || traceKey}: ${formatMetricReading(result.probeVal, probe, metric)} (error ${result.relErrorPct.toFixed(2)}%)`;

    commCards.innerHTML = '';
    if (result.commercial) {
      commSection.classList.remove('hidden');
      ['E12', 'E24', 'E96'].forEach(series => {
        const entry = result.commercial[series];
        if (!entry) return;
        const card = document.createElement('div');
        card.className = 'p-2.5 rounded-lg bg-lab-bg border border-lab-border flex flex-col justify-between gap-2';
        card.innerHTML = `
          <div>
            <div class="text-[10px] font-bold text-cyan-300 uppercase">${series}</div>
            <div class="text-sm font-mono font-bold text-white mt-0.5">${formatSI(entry.value, unit, 3)}</div>
            <div class="text-[11px] font-mono text-slate-400 mt-0.5">${formatMetricReading(entry.probeVal, probe, metric)}</div>
            <div class="text-[10px] font-mono ${entry.relErrorPct <= 2 ? 'text-emerald-400' : 'text-amber-400'}">Δ ${entry.relErrorPct.toFixed(2)}%</div>
          </div>
          <button data-opt-series="${series}" class="w-full py-1 rounded bg-slate-800 hover:bg-cyan-500/20 border border-slate-700 hover:border-cyan-400/50 text-cyan-200 text-[11px] font-medium transition">
            Aplicar ${series}
          </button>
        `;
        card.querySelector('button')?.addEventListener('click', () => {
          applyOptimizedValue(comp.id, propKey, entry.value);
          modal.classList.add('hidden');
          modal.classList.remove('flex');
        });
        commCards.appendChild(card);
      });
    } else {
      commSection.classList.add('hidden');
    }
  });

  btnApplyExact?.addEventListener('click', () => {
    if (!lastOptimization) return;
    applyOptimizedValue(lastOptimization.compId, lastOptimization.propKey, lastOptimization.result.exactVal);
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  });
}

setupOptimizerModal();

function setupSignalAdvisorModal() {
  const btnOpen = document.getElementById('btnSignalAdvisor');
  const modal = document.getElementById('signalAdvisorModal');
  const btnClose = document.getElementById('btnCloseSignalAdvisor');
  const btnDone = document.getElementById('btnDoneSignalAdvisor');
  const btnCopy = document.getElementById('btnCopyAdvReport');
  const chSelect = document.getElementById('advChannelSelect');
  const rangeSelect = document.getElementById('advRangeSelect');
  const baseRInput = document.getElementById('advBaseRInput');
  const errBox = document.getElementById('advErrorBox');
  const contentBox = document.getElementById('advContent');
  const summaryBox = document.getElementById('advSummaryBox');
  const stepHintBox = document.getElementById('advStepHint');
  const sigMetricsEl = document.getElementById('advSignalMetrics');
  const noiseMetricsEl = document.getElementById('advNoiseMetrics');
  const filterCardsEl = document.getElementById('advFilterCards');

  if (!btnOpen || !modal) return;

  let lastReportText = '';

  const closeModal = () => {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  const getMinCsvDtInCircuit = () => {
    let minDt = Infinity;
    for (const c of APP.components) {
      if (c.type !== 'VCSV' && c.type !== 'ICSV' && !(c.type === 'ELOAD_CSV' && c.props?.mode !== 'CSV_IV')) continue;
      const wf = buildCsvWaveform(c.props);
      if (wf.hasData && wf.meta.dt > 0 && wf.meta.dt < minDt) {
        minDt = wf.meta.dt;
      }
    }
    return Number.isFinite(minDt) ? minDt : null;
  };

  const runAnalysisView = () => {
    errBox.classList.add('hidden');
    contentBox.classList.add('hidden');
    lastReportText = '';

    if (!APP.simResult || APP.simResult.type !== 'TRAN' || !APP.simResult.xAxis?.length) {
      errBox.textContent = 'Ejecuta primero una simulación Transitoria (.TRAN) con al menos una sonda activa.';
      errBox.classList.remove('hidden');
      return;
    }

    evaluateMathProbes(APP.simResult, APP.probes);
    const probe = APP.probes.find(p => p.id === chSelect.value) || APP.probes.find(p => p.visible !== false);
    if (!probe) {
      errBox.textContent = 'Coloca al menos una sonda en el circuito para analizar su señal.';
      errBox.classList.remove('hidden');
      return;
    }

    const tKey = probe.traceKey || probe.nodeName;
    const rawY = APP.simResult.traces?.[tKey];
    const rawT = APP.simResult.xAxis;
    if (!rawY || rawY.length < 10) {
      errBox.textContent = `La sonda "${probe.label || tKey}" no tiene suficientes muestras en la simulación actual.`;
      errBox.classList.remove('hidden');
      return;
    }

    let iStart = 0;
    let iEnd = rawT.length - 1;
    if (rangeSelect.value === 'zoom') {
      const f0 = Math.max(0, Math.min(0.99, APP.scope.xStartFrac ?? 0));
      const f1 = Math.max(f0 + 0.01, Math.min(1, APP.scope.xEndFrac ?? 1));
      iStart = Math.floor(f0 * (rawT.length - 1));
      iEnd = Math.max(iStart + 1, Math.ceil(f1 * (rawT.length - 1)));
    }

    const sliceT = rawT.slice(iStart, iEnd + 1);
    const sliceY = rawY.slice(iStart, iEnd + 1);
    const baseR = parseSpiceValue(baseRInput.value.trim() || '1k');
    const unit = probe.kind === 'M'
      ? (probe.unit || '')
      : (probe.unit || (probe.kind === 'I' ? 'A' : probe.kind === 'P' ? 'W' : probe.kind === 'T' ? '°C' : 'V'));

    const res = analyzeTransientSignal(sliceT, sliceY, {
      baseR: Number.isFinite(baseR) && baseR > 0 ? baseR : 1000,
      unit,
      csvMinDt: getMinCsvDtInCircuit()
    });

    if (!res.ok) {
      errBox.textContent = res.error || 'No se pudo analizar la señal.';
      errBox.classList.remove('hidden');
      return;
    }

    const probeLabel = probe.label || (probe.kind === 'V' ? `V(${probe.nodeName})` : tKey);
    lastReportText = formatSignalAdvisorReport(probeLabel, res);

    summaryBox.textContent = res.summary;
    if (res.stepHint) {
      stepHintBox.textContent = `💡 ${res.stepHint}`;
      stepHintBox.classList.remove('hidden');
    } else {
      stepHintBox.classList.add('hidden');
    }

    const row = (k, v, cls = 'text-white') =>
      `<div class="flex justify-between gap-2"><span class="text-slate-400">${k}</span><span class="${cls} font-semibold text-right">${v}</span></div>`;

    const sigRows = [
      row('Nivel bajo / alto:', `${formatSI(res.levels.vLow, unit, 3)} / ${formatSI(res.levels.vHigh, unit, 3)}`),
      row('Excursión útil:', formatSI(res.levels.swing, unit, 3)),
      row('Subida t_r (10→90%):', res.timing.riseTime ? formatSI(res.timing.riseTime, 's', 3) : '—', 'text-cyan-300'),
      row('Bajada t_f (90→10%):', res.timing.fallTime ? formatSI(res.timing.fallTime, 's', 3) : '—', 'text-cyan-300'),
      row('Ancho de banda f_sig:', res.timing.fSig > 0 ? `≈ ${formatSI(res.timing.fSig, 'Hz', 2)}` : 'DC / muy lenta', 'text-emerald-300')
    ];
    if (res.timing.fFundamental) {
      sigRows.push(row('Frec. fundamental:', formatSI(res.timing.fFundamental, 'Hz', 2)));
    }
    sigMetricsEl.innerHTML = sigRows.join('');

    const noiseRows = [];
    if (res.noise.vppLow !== null) {
      noiseRows.push(row('Ruido zona baja:', `${formatSI(res.noise.vppLow, unit, 2)}pp`, 'text-amber-300'));
    }
    if (res.noise.vppHigh !== null) {
      noiseRows.push(row('Ruido zona alta:', `${formatSI(res.noise.vppHigh, unit, 2)}pp`, 'text-amber-300'));
    }
    if (res.noise.vppLow === null && res.noise.vppHigh === null) {
      noiseRows.push(row('Ruido estimado:', `${formatSI(res.noise.vppWorst, unit, 2)}pp`, 'text-amber-300'));
    }
    noiseRows.push(row('Ruido RMS:', formatSI(res.noise.rms, unit, 2)));
    noiseRows.push(row('Picos detectados:', `${res.noise.spikeCount} (ancho ~${formatSI(res.noise.typicalSpikeWidth, 's', 2)})`));
    noiseRows.push(row('Salto máx. Δy:', formatSI(res.noise.maxStep, unit, 2)));
    if (res.noise.snrDb !== null) {
      noiseRows.push(row('SNR estimado:', `${res.noise.snrDb.toFixed(1)} dB`, res.noise.snrDb >= 35 ? 'text-emerald-300' : 'text-amber-300'));
    }
    noiseMetricsEl.innerHTML = noiseRows.join('');

    filterCardsEl.innerHTML = '';
    res.recommendations.forEach(rec => {
      const isRec = rec.id === 'recommended';
      const card = document.createElement('div');
      card.className = `rounded-xl p-3 border flex flex-col justify-between gap-2 ${
        isRec
          ? 'bg-emerald-500/10 border-emerald-400/60'
          : 'bg-[#070a10] border-lab-border'
      }`;
      const redTxt = Number.isFinite(rec.reductionFactor) && rec.reductionFactor > 1.05
        ? `(${rec.reductionFactor.toFixed(1)}× menos)`
        : '';
      const trDeltaTxt = (rec.riseTime && res.timing.riseTime)
        ? `${formatSI(rec.riseTime, 's', 3)} (${((rec.riseTime / res.timing.riseTime - 1) * 100 >= 0 ? '+' : '')}${((rec.riseTime / res.timing.riseTime - 1) * 100).toFixed(1)}%)`
        : (rec.riseTime ? formatSI(rec.riseTime, 's', 3) : '—');
      card.innerHTML = `
        <div class="space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider ${isRec ? 'text-emerald-300' : 'text-cyan-300'}">${rec.label}</div>
          <div class="font-mono text-xs font-bold text-white">${rec.topology}</div>
          <div class="font-mono text-[10.5px] text-slate-300">f_c ≈ <span class="text-cyan-300">${formatSI(rec.fcHz, 'Hz', 2)}</span></div>
        </div>
        <div class="border-t border-lab-border/70 pt-1.5 font-mono text-[10.5px] space-y-0.5">
          <div class="text-slate-400">Ruido residual: <span class="text-emerald-300 font-semibold">${formatSI(rec.residualVpp, unit, 2)}pp</span> <span class="text-slate-400">${redTxt}</span></div>
          ${res.timing.riseTime ? `<div class="text-slate-400">Nueva subida t_r: <span class="text-slate-200">${trDeltaTxt}</span></div>` : ''}
        </div>
      `;
      filterCardsEl.appendChild(card);
    });

    contentBox.classList.remove('hidden');
  };

  btnOpen.addEventListener('click', () => {
    chSelect.innerHTML = '';
    const probes = APP.probes.filter(p => p.visible !== false);
    const list = probes.length > 0 ? probes : APP.probes;
    list.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      const tKey = p.traceKey || p.nodeName;
      opt.textContent = p.label || (p.kind === 'V' ? `V(${p.nodeName})` : tKey);
      chSelect.appendChild(opt);
    });
    const isZoomed = (APP.scope.xStartFrac ?? 0) > 0.001 || (APP.scope.xEndFrac ?? 1) < 0.999;
    rangeSelect.value = isZoomed ? 'zoom' : 'full';
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    runAnalysisView();
  });

  btnClose?.addEventListener('click', closeModal);
  btnDone?.addEventListener('click', closeModal);
  modal.addEventListener('click', e => {
    if (e.target === modal) closeModal();
  });
  chSelect.addEventListener('change', runAnalysisView);
  rangeSelect.addEventListener('change', runAnalysisView);
  baseRInput.addEventListener('change', runAnalysisView);
  btnCopy?.addEventListener('click', async () => {
    if (!lastReportText) return;
    try {
      await navigator.clipboard.writeText(lastReportText);
      showToast('Informe de señal y filtro copiado al portapapeles');
    } catch {
      showToast('No se pudo copiar al portapapeles', true);
    }
  });
}

setupSignalAdvisorModal();

window.addEventListener('hashchange', loadFromCurrentUrlLocation);
window.addEventListener('resize', resizeCanvases);
if (document.readyState === 'complete') {
  bootWebSpiceApp();
} else {
  window.addEventListener('load', bootWebSpiceApp);
}
