// ============================================================================
// EXTRACTOR TOPOLÓGICO (UNION-FIND), GENERADOR DE NETLIST Y ELEMENTOS MNA
// ============================================================================

import { DisjointSet, pointKey, isPointOnSegment, parseSpiceValue, formatSI } from './utils.js';
import { APP, getAmbientTempC } from './state.js';
import { getComponentWorldPins, buildThermalPassiveElement, computePcbTraceElectricals, computePcbViaElectricals } from './components.js';
import { createPrimitiveExpander, collectSubcktDependencies } from './spice-parser.js';
import { buildCsvWaveform, buildCsvIvCurve, sampleWaveformForNetlist } from './csv-source.js';
import { resolveWurthCapFromProps } from './wurth-caps.js';

export function getNodeAtWorldPoint(wx, wy) {
  const k = pointKey(wx, wy);
  if (APP.nodeMap[k]) return APP.nodeMap[k];
  for (const w of APP.wires) {
    if (isPointOnSegment(wx, wy, w.x1, w.y1, w.x2, w.y2)) {
      return APP.nodeMap[pointKey(w.x1, w.y1)] || null;
    }
  }
  return null;
}

export function computeRubberBandWires({ compId, startPins = [], startWires = [], components = [], probes = [], dx = 0, dy = 0 }) {
  if (dx === 0 && dy === 0) return startWires.map(w => ({ ...w }));

  const otherPinKeys = new Set();
  for (const c of components) {
    if (c.id === compId) continue;
    for (const p of getComponentWorldPins(c)) {
      otherPinKeys.add(pointKey(p.x, p.y));
    }
  }
  const startPinKeys = new Set(startPins.map(p => pointKey(p.x, p.y)));
  const probePoints = probes.filter(p => !p.kind || p.kind === 'V').map(p => ({ x: p.x, y: p.y }));

  const isStrictlyOnSegment = (px, py, w) => {
    if ((px === w.x1 && py === w.y1) || (px === w.x2 && py === w.y2)) return false;
    return isPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2, 0.5);
  };

  const hasInteriorAnchor = (w) => {
    for (const pk of otherPinKeys) {
      const [px, py] = pk.split(',').map(Number);
      if (isStrictlyOnSegment(px, py, w)) return true;
    }
    for (const pk of startPinKeys) {
      const [px, py] = pk.split(',').map(Number);
      if (isStrictlyOnSegment(px, py, w)) return true;
    }
    for (const wOther of startWires) {
      if (wOther === w) continue;
      if (isStrictlyOnSegment(wOther.x1, wOther.y1, w) || isStrictlyOnSegment(wOther.x2, wOther.y2, w)) return true;
    }
    for (const pt of probePoints) {
      if (isStrictlyOnSegment(pt.x, pt.y, w)) return true;
    }
    return false;
  };

  const wires = startWires.map(w => ({ ...w }));
  const removed = new Set();
  const shiftedBoth = new Set();
  const extraWires = [];
  let seq = 0;

  const addOrthogonalLink = (x1, y1, x2, y2, horizFirst = true) => {
    if (x1 === x2 && y1 === y2) return;
    if (x1 === x2 || y1 === y2) {
      extraWires.push({ id: `w_rb_${Date.now()}_${seq++}`, x1, y1, x2, y2 });
      return;
    }
    if (horizFirst) {
      extraWires.push({ id: `w_rb_${Date.now()}_${seq++}`, x1, y1, x2, y2: y1 });
      extraWires.push({ id: `w_rb_${Date.now()}_${seq++}`, x1: x2, y1, x2, y2 });
    } else {
      extraWires.push({ id: `w_rb_${Date.now()}_${seq++}`, x1, y1, x2: x1, y2 });
      extraWires.push({ id: `w_rb_${Date.now()}_${seq++}`, x1, y1: y2, x2, y2 });
    }
  };

  for (const sp of startPins) {
    const px = sp.x;
    const py = sp.y;
    const nx = px + dx;
    const ny = py + dy;

    const endMatches = [];
    for (let wi = 0; wi < startWires.length; wi++) {
      const w0 = startWires[wi];
      if (w0.x1 === px && w0.y1 === py) {
        endMatches.push({ wi, end: 1, otherX: w0.x2, otherY: w0.y2 });
      } else if (w0.x2 === px && w0.y2 === py) {
        endMatches.push({ wi, end: 2, otherX: w0.x1, otherY: w0.y1 });
      }
    }

    const teeMatches = startWires.some(w0 => isStrictlyOnSegment(px, py, w0));
    const pinAbut = otherPinKeys.has(pointKey(px, py));

    if (endMatches.length === 1 && !teeMatches && !pinAbut) {
      const m = endMatches[0];
      const w0 = startWires[m.wi];
      if (startPinKeys.has(pointKey(m.otherX, m.otherY))) {
        if (!shiftedBoth.has(m.wi)) {
          wires[m.wi].x1 += dx; wires[m.wi].y1 += dy;
          wires[m.wi].x2 += dx; wires[m.wi].y2 += dy;
          shiftedBoth.add(m.wi);
        }
        continue;
      }
      const isHoriz = w0.y1 === w0.y2;
      const isVert = w0.x1 === w0.x2;
      if ((isHoriz || isVert) && !hasInteriorAnchor(w0)) {
        if (isHoriz) {
          if (nx === m.otherX) {
            removed.add(m.wi);
          } else {
            if (m.end === 1) wires[m.wi].x1 = nx;
            else wires[m.wi].x2 = nx;
          }
          if (ny !== py) addOrthogonalLink(nx, py, nx, ny, false);
        } else {
          if (ny === m.otherY) {
            removed.add(m.wi);
          } else {
            if (m.end === 1) wires[m.wi].y1 = ny;
            else wires[m.wi].y2 = ny;
          }
          if (nx !== px) addOrthogonalLink(px, ny, nx, ny, true);
        }
      } else {
        addOrthogonalLink(px, py, nx, ny, isHoriz || !isVert);
      }
    } else if (endMatches.length > 0 || teeMatches || pinAbut) {
      addOrthogonalLink(px, py, nx, ny, true);
    }
  }

  const seen = new Set();
  const out = [];
  for (let wi = 0; wi < wires.length; wi++) {
    if (removed.has(wi)) continue;
    const w = wires[wi];
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    const kA = `${w.x1},${w.y1}|${w.x2},${w.y2}`;
    const kB = `${w.x2},${w.y2}|${w.x1},${w.y1}`;
    if (seen.has(kA) || seen.has(kB)) continue;
    seen.add(kA);
    out.push(w);
  }
  for (const w of extraWires) {
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    const kA = `${w.x1},${w.y1}|${w.x2},${w.y2}`;
    const kB = `${w.x2},${w.y2}|${w.x1},${w.y1}`;
    if (seen.has(kA) || seen.has(kB)) continue;
    seen.add(kA);
    out.push(w);
  }
  return out;
}

export function computeDragWireUpdate({ wireId, startWires = [], components = [], dx = 0, dy = 0 }) {
  const w0 = startWires.find(w => w.id === wireId);
  if (!w0 || (dx === 0 && dy === 0)) {
    return { wires: startWires.map(w => ({ ...w })), effDx: 0, effDy: 0 };
  }

  const allPins = [];
  const allPinKeys = new Set();
  for (const c of components) {
    for (const p of getComponentWorldPins(c)) {
      allPins.push(p);
      allPinKeys.add(pointKey(p.x, p.y));
    }
  }

  const isStrictlyOnSegment = (px, py, w) => {
    if ((px === w.x1 && py === w.y1) || (px === w.x2 && py === w.y2)) return false;
    return isPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2, 0.5);
  };

  let isConnected = allPins.some(p => isPointOnSegment(p.x, p.y, w0.x1, w0.y1, w0.x2, w0.y2, 0.5));
  if (!isConnected) {
    for (const wo of startWires) {
      if (wo.id === wireId) continue;
      if (
        isPointOnSegment(wo.x1, wo.y1, w0.x1, w0.y1, w0.x2, w0.y2, 0.5) ||
        isPointOnSegment(wo.x2, wo.y2, w0.x1, w0.y1, w0.x2, w0.y2, 0.5) ||
        isPointOnSegment(w0.x1, w0.y1, wo.x1, wo.y1, wo.x2, wo.y2, 0.5) ||
        isPointOnSegment(w0.x2, w0.y2, wo.x1, wo.y1, wo.x2, wo.y2, 0.5)
      ) {
        isConnected = true;
        break;
      }
    }
  }

  const isHoriz = w0.y1 === w0.y2;
  const isVert = w0.x1 === w0.x2;
  const effDx = !isConnected ? dx : (isHoriz ? 0 : dx);
  const effDy = !isConnected ? dy : (isVert && !isHoriz ? 0 : dy);

  if (effDx === 0 && effDy === 0) {
    return { wires: startWires.map(w => ({ ...w })), effDx: 0, effDy: 0 };
  }

  const wires = startWires.map(w => ({ ...w }));
  const targetIdx = wires.findIndex(w => w.id === wireId);
  wires[targetIdx].x1 += effDx;
  wires[targetIdx].y1 += effDy;
  wires[targetIdx].x2 += effDx;
  wires[targetIdx].y2 += effDy;

  if (!isConnected) {
    return { wires, effDx, effDy };
  }

  const anchorsMap = new Map();
  const addAnchor = (x, y) => {
    const k = pointKey(x, y);
    if (!anchorsMap.has(k)) anchorsMap.set(k, { x, y });
  };
  addAnchor(w0.x1, w0.y1);
  addAnchor(w0.x2, w0.y2);
  for (const p of allPins) {
    if (isPointOnSegment(p.x, p.y, w0.x1, w0.y1, w0.x2, w0.y2, 0.5)) addAnchor(p.x, p.y);
  }
  for (const wo of startWires) {
    if (wo.id === wireId) continue;
    if (isPointOnSegment(wo.x1, wo.y1, w0.x1, w0.y1, w0.x2, w0.y2, 0.5)) addAnchor(wo.x1, wo.y1);
    if (isPointOnSegment(wo.x2, wo.y2, w0.x1, w0.y1, w0.x2, w0.y2, 0.5)) addAnchor(wo.x2, wo.y2);
  }

  const hasInteriorAnchorOnWire = (wo) => {
    for (const p of allPins) {
      if (isStrictlyOnSegment(p.x, p.y, wo)) return true;
    }
    for (const wOther of startWires) {
      if (wOther.id === wo.id || wOther.id === wireId) continue;
      if (isStrictlyOnSegment(wOther.x1, wOther.y1, wo) || isStrictlyOnSegment(wOther.x2, wOther.y2, wo)) return true;
    }
    return false;
  };

  const removed = new Set();
  const extraWires = [];
  let seq = 0;

  for (const { x: ax, y: ay } of anchorsMap.values()) {
    const attached = [];
    for (let wi = 0; wi < startWires.length; wi++) {
      const wo = startWires[wi];
      if (wo.id === wireId) continue;
      if (wo.x1 === ax && wo.y1 === ay) attached.push({ wi, end: 1, wo });
      else if (wo.x2 === ax && wo.y2 === ay) attached.push({ wi, end: 2, wo });
    }
    const hasPin = allPinKeys.has(pointKey(ax, ay));
    const liesOnCross = startWires.some(wo => wo.id !== wireId && isStrictlyOnSegment(ax, ay, wo));

    let stretched = false;
    if (attached.length === 1 && !hasPin && !liesOnCross && !hasInteriorAnchorOnWire(attached[0].wo)) {
      const { wi, end, wo } = attached[0];
      if (isHoriz && effDx === 0 && wo.x1 === wo.x2) {
        const ny = ay + effDy;
        const otherY = end === 1 ? wo.y2 : wo.y1;
        if (ny === otherY) removed.add(wi);
        else if (end === 1) wires[wi].y1 = ny;
        else wires[wi].y2 = ny;
        stretched = true;
      } else if (isVert && effDy === 0 && wo.y1 === wo.y2) {
        const nx = ax + effDx;
        const otherX = end === 1 ? wo.x2 : wo.x1;
        if (nx === otherX) removed.add(wi);
        else if (end === 1) wires[wi].x1 = nx;
        else wires[wi].x2 = nx;
        stretched = true;
      }
    }

    if (!stretched && (attached.length > 0 || hasPin || liesOnCross)) {
      if (effDx === 0 || effDy === 0) {
        extraWires.push({ id: `w_dw_${wireId}_${seq++}`, x1: ax, y1: ay, x2: ax + effDx, y2: ay + effDy });
      } else {
        extraWires.push({ id: `w_dw_${wireId}_${seq++}`, x1: ax, y1: ay, x2: ax + effDx, y2: ay });
        extraWires.push({ id: `w_dw_${wireId}_${seq++}`, x1: ax + effDx, y1: ay, x2: ax + effDx, y2: ay + effDy });
      }
    }
  }

  const seen = new Set();
  const out = [];
  for (let wi = 0; wi < wires.length; wi++) {
    if (removed.has(wi)) continue;
    const w = wires[wi];
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    const kA = `${w.x1},${w.y1}|${w.x2},${w.y2}`;
    const kB = `${w.x2},${w.y2}|${w.x1},${w.y1}`;
    if (seen.has(kA) || seen.has(kB)) continue;
    seen.add(kA);
    out.push(w);
  }
  for (const w of extraWires) {
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    const kA = `${w.x1},${w.y1}|${w.x2},${w.y2}`;
    const kB = `${w.x2},${w.y2}|${w.x1},${w.y1}`;
    if (seen.has(kA) || seen.has(kB)) continue;
    seen.add(kA);
    out.push(w);
  }
  return { wires: out, effDx, effDy };
}

export function updateNodeListSummary() {
  if (typeof document === 'undefined') return;
  const box = document.getElementById('nodeListSummary');
  if (!box) return;
  box.innerHTML = '';
  const nodes = Array.from(new Set(Object.values(APP.nodeMap))).sort();
  if (nodes.length === 0) {
    box.innerHTML = `<div class="text-slate-500 text-[11px]">Sin nodos conectados.</div>`;
    return;
  }
  nodes.forEach(n => {
    const v = APP.lastOpVoltages[n];
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between bg-lab-surface/60 px-2 py-1 rounded border border-lab-border/60';
    row.innerHTML = `
      <span class="text-cyan-300 font-semibold">${n === '0' ? '0 (GND)' : n}</span>
      <span class="text-slate-200">${v !== undefined ? formatSI(v, 'V', 3) : '—'}</span>
    `;
    box.appendChild(row);
  });
}

export function updateTopologyAndNetlist() {
  const ds = new DisjointSet();
  const allPoints = new Set();

  for (const w of APP.wires) {
    const k1 = pointKey(w.x1, w.y1);
    const k2 = pointKey(w.x2, w.y2);
    allPoints.add(k1);
    allPoints.add(k2);
    ds.union(k1, k2);
  }

  for (const c of APP.components) {
    const pins = getComponentWorldPins(c);
    for (const p of pins) {
      const k = pointKey(p.x, p.y);
      allPoints.add(k);
      ds.find(k);
    }
  }

  for (const ptStr of allPoints) {
    const [px, py] = ptStr.split(',').map(Number);
    for (const w of APP.wires) {
      if (isPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2)) {
        ds.union(ptStr, pointKey(w.x1, w.y1));
      }
    }
  }

  const groundRoots = new Set();
  for (const c of APP.components) {
    if (c.type === 'GND') {
      const pins = getComponentWorldPins(c);
      if (pins[0]) groundRoots.add(ds.find(pointKey(pins[0].x, pins[0].y)));
    }
  }

  const rootToNodeName = {};
  let nodeCounter = 1;
  APP.nodeMap = {};

  for (const ptStr of allPoints) {
    const root = ds.find(ptStr);
    if (!(root in rootToNodeName)) {
      if (groundRoots.has(root)) {
        rootToNodeName[root] = '0';
      } else {
        rootToNodeName[root] = `N${String(nodeCounter++).padStart(3, '0')}`;
      }
    }
    APP.nodeMap[ptStr] = rootToNodeName[root];
  }

  for (const pr of APP.probes) {
    if (pr.kind && pr.kind !== 'V') continue;
    const resolved = getNodeAtWorldPoint(pr.x, pr.y);
    if (resolved) {
      pr.nodeName = resolved;
      pr.traceKey = resolved;
      if (/^V\(N\d+\)$/.test(pr.label || '')) {
        pr.label = `V(${resolved})`;
      }
    }
  }

  const spiceCardName = (prefix, rawName) => {
    const clean = String(rawName || prefix).trim().replace(/\s+/g, '_');
    return clean.toUpperCase().startsWith(prefix) ? clean : `${prefix}_${clean}`;
  };
  const spiceSubcktName = (rawName) => {
    const clean = String(rawName || 'U').trim().replace(/\s+/g, '_');
    return `X${clean}`;
  };
  const mappedDcSourceName = (rawName) => {
    const target = APP.components.find(c => c.name === rawName);
    if (!target) return rawName;
    if (['V', 'VAC', 'VPULSE', 'V1P', 'VCSV'].includes(target.type)) return spiceCardName('V', rawName);
    if (['I', 'ICSV'].includes(target.type)) return spiceCardName('I', rawName);
    return rawName;
  };

  const lines = ['* WebSPICE Lab — Netlist Generado Automáticamente'];
  for (const c of APP.components) {
    if (c.type === 'GND' || c.type === 'PORT') continue;
    const pins = getComponentWorldPins(c);
    const n = pins.map(p => APP.nodeMap[pointKey(p.x, p.y)] || '0');
    const p = c.props || {};

    if (c.type === 'R') {
      lines.push(`${spiceCardName('R', c.name)} ${n[0]} ${n[1]} ${p.value || '1k'}`);
    } else if (c.type === 'C') {
      const notes = [];
      if (p.esr && parseSpiceValue(p.esr) > 0) notes.push(`ESR=${p.esr}`);
      if (p.esl && parseSpiceValue(p.esl) > 0) notes.push(`ESL=${p.esl}`);
      const cNote = notes.length > 0 ? ` ; ${notes.join(' ')}` : '';
      lines.push(`${spiceCardName('C', c.name)} ${n[0]} ${n[1]} ${p.value || '100n'}${cNote}`);
    } else if (c.type === 'CWURTH') {
      const cap = resolveWurthCapFromProps(p);
      lines.push(`${spiceSubcktName(c.name)} ${n[0]} ${n[1]} WCAP_${cap.mpn} ; ${cap.series} ${cap.pkg} C=${cap.cLabel.replace(/\s+/g, '')} ESR=${cap.esr} ESL=${cap.esl}`);
    } else if (c.type === 'L') {
      lines.push(`${spiceCardName('L', c.name)} ${n[0]} ${n[1]} ${p.value || '100u'} ; ESR=${p.esr || '0.1'} ISAT=${p.isat || '2.0'} MODEL=${p.model || 'IND_100uH_STD'}`);
    } else if (c.type === 'TRACE') {
      const e = computePcbTraceElectricals(p, getAmbientTempC());
      const lStr = formatSI(e.lH, 'H', 3).replace(/\s+/g, '');
      lines.push(`${spiceCardName('L', c.name)} ${n[0]} ${n[1]} ${lStr} ; ESR=${e.rTemp.toPrecision(4)} R20=${e.r20.toPrecision(4)} PCB_TRACE L=${e.lengthMm}mm W=${e.widthMm}mm Cu=${e.copperUm}um`);
    } else if (c.type === 'VIA') {
      const e = computePcbViaElectricals(p, getAmbientTempC());
      const lStr = formatSI(e.lH, 'H', 3).replace(/\s+/g, '');
      lines.push(`${spiceCardName('L', c.name)} ${n[0]} ${n[1]} ${lStr} ; ESR=${e.rTemp.toPrecision(4)} R20=${e.r20.toPrecision(4)} PCB_VIA D=${e.drillMm}mm H=${e.pcbThicknessMm}mm N=${e.count}`);
    } else if (c.type === 'XFMR') {
      lines.push(`LP_${c.name} ${n[0]} ${n[1]} ${p.lp || '10m'} ; RP=${p.rp || '0.5'}`);
      lines.push(`LS_${c.name} ${n[2]} ${n[3]} ${p.ls || '10m'} ; RS=${p.rs || '0.5'}`);
      lines.push(`K_${c.name} LP_${c.name} LS_${c.name} ${p.k || '0.995'}`);
    } else if (c.type === 'V' || c.type === 'VAC' || c.type === 'VPULSE' || c.type === 'V1P') {
      const nNeg = c.type === 'V1P' ? '0' : n[1];
      const vName = spiceCardName('V', c.name);
      if (p.wave === 'SIN') {
        lines.push(`${vName} ${n[0]} ${nNeg} SIN(${p.sinOffset ?? 0} ${p.sinAmp ?? 5} ${p.sinFreq || '1k'}) AC ${p.acMag ?? 1}`);
      } else if (p.wave === 'PULSE') {
        const freq = parseSpiceValue(p.pulseFreq || '1k') || 1000;
        const per = 1 / freq;
        const duty = Math.max(1, Math.min(99, parseFloat(p.pulseDuty) || 50)) / 100;
        const pw = per * duty;
        const tr = per * 0.01;
        lines.push(`${vName} ${n[0]} ${nNeg} PULSE(${p.pulseV1 ?? 0} ${p.pulseV2 ?? 5} 0 ${tr.toExponential(2)} ${tr.toExponential(2)} ${pw.toExponential(2)} ${per.toExponential(2)})`);
      } else {
        const dcVal = (p.dc !== undefined && p.dc !== '') ? p.dc : 5;
        lines.push(`${vName} ${n[0]} ${nNeg} DC ${dcVal} AC ${p.acMag ?? 0}`);
      }
    } else if (c.type === 'ELOAD') {
      lines.push(`* ELOAD ${c.name} ${n[0]} ${n[1]} MODE=${p.mode || 'CC'} ISET=${p.iSet || '100m'} RSET=${p.rSet || '100'} PSET=${p.pSet || '1'}`);
    } else if (c.type === 'ELOAD_CSV') {
      const mode = p.mode || 'CSV_CC';
      const fileTag = p.csvFile ? ` FILE=${p.csvFile}` : ' SIN_CARGAR';
      if (mode === 'CSV_IV') {
        const iv = buildCsvIvCurve(p);
        const ptsInfo = iv.hasData ? ` PTS=${iv.meta.pointCount}` : '';
        lines.push(`* ELOAD_CSV ${c.name} ${n[0]} ${n[1]} MODE=CSV_IV${fileTag}${ptsInfo} SCALE=${p.csvScale ?? '1'} OFFSET=${p.csvOffset ?? '0'}`);
      } else {
        const wf = buildCsvWaveform(p);
        const ptsInfo = wf.hasData ? ` PTS=${wf.meta.pointCount} DUR=${wf.meta.duration.toExponential(3)}s` : '';
        lines.push(`* ELOAD_CSV ${c.name} ${n[0]} ${n[1]} MODE=${mode}${fileTag}${ptsInfo} TMODE=${p.csvTimeMode || 'shift_zero'} SCALE=${p.csvScale ?? '1'} OFFSET=${p.csvOffset ?? '0'}`);
      }
    } else if (c.type === 'I') {
      lines.push(`${spiceCardName('I', c.name)} ${n[0]} ${n[1]} DC ${p.dc ?? 0} AC ${p.acMag ?? 0}`);
    } else if (c.type === 'VCSV' || c.type === 'ICSV') {
      const prefix = c.type === 'VCSV' ? 'V' : 'I';
      const srcName = spiceCardName(prefix, c.name);
      const wf = buildCsvWaveform(p);
      if (wf.hasData) {
        const previewPts = sampleWaveformForNetlist(wf, 8)
          .map(pt => `${pt.t.toExponential(3)} ${pt.v.toPrecision(4)}`)
          .join(' ');
        const fileTag = p.csvFile ? ` FILE=${p.csvFile}` : '';
        const truncNote = wf.meta.pointCount > 8 ? ` (resumen 8/${wf.meta.pointCount} pts)` : '';
        lines.push(`${srcName} ${n[0]} ${n[1]} PWL(${previewPts}) ; CSV${fileTag} MODE=${p.csvTimeMode || 'shift_zero'} SCALE=${p.csvScale ?? '1'} OFFSET=${p.csvOffset ?? '0'}${truncNote}`);
      } else {
        const offsetVal = p.csvOffset || '0';
        lines.push(`${srcName} ${n[0]} ${n[1]} DC ${offsetVal} ; CSV SIN CARGAR${p.csvFile ? ` (${p.csvFile})` : ''}`);
      }
    } else if (['D', 'DZ', 'DS', 'TVS'].includes(c.type)) {
      lines.push(APP.spiceSubckts[p.model] ? `${spiceSubcktName(c.name)} ${n[0]} ${n[1]} ${p.model}` : `${spiceCardName('D', c.name)} ${n[0]} ${n[1]} ${p.model || '1N4007'}`);
    } else if (c.type === 'NPN' || c.type === 'PNP') {
      lines.push(APP.spiceSubckts[p.model] ? `${spiceSubcktName(c.name)} ${n[1]} ${n[0]} ${n[2]} ${p.model}` : `${spiceCardName('Q', c.name)} ${n[1]} ${n[0]} ${n[2]} ${p.model || c.type}`);
    } else if (c.type === 'NMOS' || c.type === 'PMOS') {
      lines.push(APP.spiceSubckts[p.model] ? `${spiceSubcktName(c.name)} ${n[1]} ${n[0]} ${n[2]} ${p.model}` : `${spiceCardName('M', c.name)} ${n[1]} ${n[0]} ${n[2]} ${n[2]} ${p.model || c.type} W=${p.w || 1} L=${p.l || 1}`);
    } else if (c.type === 'OPAMP') {
      lines.push(`${spiceCardName('U', c.name)} ${n[0]} ${n[1]} ${n[2]} ${p.model || 'TL072'}`);
    } else if (c.type === 'OPAMP5') {
      lines.push(`${spiceCardName('U', c.name)} ${n[0]} ${n[1]} ${n[2]} ${n[3]} ${n[4]} ${p.model || 'LM358'}`);
    } else if (c.type === 'VREG') {
      lines.push(`${spiceCardName('U', c.name)} ${n[0]} ${n[1]} ${n[2]} ${p.model || 'MC7805C'}`);
    } else if (c.type === 'SW') {
      const rVal = p.state === 'CLOSED' ? (p.rOn || '0.01') : (p.rOff || '100Meg');
      lines.push(`R_${c.name} ${n[0]} ${n[1]} ${rVal} ; Switch ${p.state}`);
    } else if (c.type === 'NTC' || c.type === 'PTC') {
      lines.push(`${spiceCardName('R', c.name)} ${n[0]} ${n[1]} ${p.model || (c.type === 'NTC' ? 'NTC_10K_3950' : 'PTC_1K_80C')}`);
    } else if (c.type === 'PPTC') {
      const rm = p.rMode && p.rMode !== 'NOM' ? ` RMODE=${p.rMode}` : '';
      lines.push(`${spiceCardName('R', c.name)} ${n[0]} ${n[1]} ${p.model || '0ZCF0075FF2C'}${rm}`);
    } else if (c.type === 'SUBCKT' && p.model) {
      const subObj = APP.spiceSubckts[p.model];
      const paramEntries = Object.entries({ ...(subObj?.params || {}), ...(p.subcktParams || {}) });
      const paramSuffix = paramEntries.length > 0
        ? ` PARAMS: ${paramEntries.map(([k, v]) => `${k}=${v}`).join(' ')}`
        : '';
      lines.push(`${spiceSubcktName(c.name)} ${n.join(' ')} ${p.model}${paramSuffix}`);
    }
  }

  const usedModels = new Set();
  for (const c of APP.components) {
    if (['D', 'DZ', 'DS', 'TVS', 'NPN', 'PNP', 'NMOS', 'PMOS', 'OPAMP', 'OPAMP5', 'VREG', 'NTC', 'PTC', 'PPTC', 'SUBCKT'].includes(c.type) && c.props?.model) {
      usedModels.add(c.props.model);
    }
  }
  if (usedModels.size > 0) {
    lines.push('');
    lines.push('* Modelos de Librería Asignados (.MODEL)');
    const expandedNames = collectSubcktDependencies(Array.from(usedModels), APP.spiceSubckts);
    const emittedSubs = new Set();
    expandedNames.forEach(subName => {
      const subObj = APP.spiceSubckts[subName];
      if (subObj) {
        lines.push(subObj.raw);
        emittedSubs.add(subName);
      }
    });
    usedModels.forEach(mName => {
      if (emittedSubs.has(mName) || APP.spiceSubckts[mName]) return;
      const mObj = APP.spiceModels[mName];
      if (mObj) {
        const spiceBaseType = ['DZ', 'DS', 'TVS'].includes(mObj.type) ? 'D' : mObj.type;
        const rawConverted = mObj.raw.replace(new RegExp(`(\\.MODEL\\s+${mName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+)${mObj.type}`, 'i'), `$1${spiceBaseType}`);
        lines.push(rawConverted);
      } else {
        const compSample = APP.components.find(c => c.props?.model === mName);
        if (['D', 'DZ', 'DS', 'TVS'].includes(compSample?.type)) {
          const egPart = compSample.props.eg ? ` EG=${compSample.props.eg}` : '';
          lines.push(`.MODEL ${mName} D(IS=${compSample.props.is || '2.52n'} N=${compSample.props.n || '1.752'} BV=${compSample.props.bv || '100'} RS=${compSample.props.rs || '0.1'}${egPart})`);
        } else if (compSample?.type === 'NPN' || compSample?.type === 'PNP') {
          const nfPart = compSample.props.nf ? ` NF=${compSample.props.nf}` : '';
          const brPart = compSample.props.br ? ` BR=${compSample.props.br}` : '';
          lines.push(`.MODEL ${mName} ${compSample.type}(IS=${compSample.props.is || '1e-14'} BF=${compSample.props.bf || '150'} VAF=${compSample.props.vaf || '100'}${nfPart}${brPart})`);
        } else if (compSample?.type === 'NMOS' || compSample?.type === 'PMOS') {
          lines.push(`.MODEL ${mName} ${compSample.type}(VTO=${compSample.props.vto || (compSample.type === 'NMOS' ? '2.0' : '-2.0')} KP=${compSample.props.kp || '0.5'} LAMBDA=${compSample.props.lambda || '0.01'})`);
        } else if (compSample?.type === 'OPAMP') {
          lines.push(`.MODEL ${mName} OPAMP(GAIN=${compSample.props.gain || '100k'} VSAT=${compSample.props.vSat || '15'})`);
        } else if (compSample?.type === 'OPAMP5') {
          lines.push(`.MODEL ${mName} OPAMP5(GAIN=${compSample.props.gain || '100k'} GBW=${compSample.props.gbw || '1Meg'} SR=${compSample.props.sr || '0.3Meg'} VOS=${compSample.props.vos || '2m'} IBIAS=${compSample.props.ibias || '45n'} VOHDROP=${compSample.props.vohDrop ?? '1.5'} VOLDROP=${compSample.props.volDrop ?? '0.02'} VCMMAXDROP=${compSample.props.vcmMaxDrop ?? '1.5'} VCMMINDROP=${compSample.props.vcmMinDrop ?? '0'} ROUT=${compSample.props.rout || '50'})`);
        } else if (compSample?.type === 'VREG') {
          const cp = compSample.props;
          lines.push(`.MODEL ${mName} VREG(VOUT=${cp.vOut || '5.0'} VDROP=${cp.vDrop || '2.0'} ROUT=${cp.rOut || '5m'} IQ=${cp.iq || '3.2m'} PSRR=${cp.psrrDb || '83'} FPSRR=${cp.fPsrr || '1k'} IPEAK=${cp.iPeak || '2.2'} ISC=${cp.iSc || '0.6'} TCVO=${cp.tcVo || '-0.3m'} TJMAX=${cp.tjMax || '150'} TSHUTDOWN=${cp.thermalShutdown !== false ? 1 : 0})`);
        } else if (compSample?.type === 'NTC') {
          const cp = compSample.props;
          lines.push(`.MODEL ${mName} NTC(R25=${cp.r25 || '10k'} BETA=${cp.beta || '3950'} RTHJA=${cp.rthJa || '150'} TAUTH=${cp.tauTh || '1.5'})`);
        } else if (compSample?.type === 'PTC') {
          const cp = compSample.props;
          lines.push(`.MODEL ${mName} PTC(R25=${cp.r25 || '1k'} TS=${cp.ts || '80'} KS=${cp.ks || '0.18'} RMAX=${cp.rMax || '1Meg'} RTHJA=${cp.rthJa || '120'} TAUTH=${cp.tauTh || '1.5'})`);
        } else if (compSample?.type === 'PPTC') {
          const cp = compSample.props;
          lines.push(`.MODEL ${mName} PPTC(IH=${cp.ih || '0.75'} IT=${cp.it || '1.5'} VMAX=${cp.vMax || '33'} PD=${cp.pd || '1.5'} RMIN=${cp.rMin || '0.18'} R1MAX=${cp.r1Max || '1.0'} ITEST=${cp.iTest || '8.0'} TTRIPTEST=${cp.tTripTest || '0.3'} PEXP=${cp.pExp || '2.0'} TTRIP=${cp.tTrip || '125'} DERATE85=${cp.derate85 || '0.43'} RTHJA=${cp.rthJa || '68'})`);
        }
      }
    });
  }

  const usedWurthCaps = new Map();
  for (const c of APP.components) {
    if (c.type === 'CWURTH') {
      const cap = resolveWurthCapFromProps(c.props);
      if (!usedWurthCaps.has(cap.mpn)) usedWurthCaps.set(cap.mpn, cap);
    }
  }
  if (usedWurthCaps.size > 0) {
    lines.push('');
    lines.push('* Subcircuitos Würth Elektronik (WCAP)');
    usedWurthCaps.forEach(cap => {
      lines.push(`.SUBCKT WCAP_${cap.mpn} 1 2 ; ${cap.series} (${cap.pkg})`);
      lines.push(`Rser 1 3 ${cap.esr}`);
      lines.push(`Lser 2 4 ${cap.esl}`);
      lines.push(`C1 3 4 ${cap.c}`);
      lines.push(`Rpar 3 4 ${cap.rpar}`);
      lines.push(`.ENDS WCAP_${cap.mpn}`);
    });
  }

  if (typeof document !== 'undefined') {
    const simType = document.getElementById('simAnalysisType').value;
    lines.push('');
    if (simType === 'TRAN') {
      lines.push(`.TRAN ${document.getElementById('tranStep').value} ${document.getElementById('tranStop').value}`);
    } else if (simType === 'AC') {
      lines.push(`.AC DEC ${document.getElementById('acPoints').value} ${document.getElementById('acStart').value} ${document.getElementById('acStop').value}`);
    } else if (simType === 'DC') {
      lines.push(`.DC ${mappedDcSourceName(document.getElementById('dcSource').value)} ${document.getElementById('dcStart').value} ${document.getElementById('dcStop').value} ${document.getElementById('dcStep').value}`);
    } else {
      lines.push('.OP');
    }
    lines.push('.END');
    document.getElementById('netlistEditor').value = lines.join('\n');
    updateNodeListSummary();
  }
  return lines.join('\n');
}

export function buildCircuitElementsFromSchematic() {
  const nodeNamesSet = new Set(Object.values(APP.nodeMap));
  nodeNamesSet.delete('0');
  const nodeNames = Array.from(nodeNamesSet).sort();
  const nodeIdx = { '0': -1 };
  nodeNames.forEach((name, idx) => { nodeIdx[name] = idx; });

  const ensureInternalNode = (name) => {
    if (name === '0' || name.toUpperCase() === 'GND') return -1;
    if (nodeIdx[name] === undefined) {
      nodeIdx[name] = nodeNames.length;
      nodeNames.push(name);
    }
    return nodeIdx[name];
  };

  const elements = [];
  const rawCouplings = [];
  let branchCount = 0;

  const { expandSubckt } = createPrimitiveExpander({
    ensureNode: ensureInternalNode,
    elements,
    rawCouplings,
    nextBranch: () => branchCount++,
    allModels: APP.spiceModels,
    allSubckts: APP.spiceSubckts
  });

  const expandSubcktElement = (compName, extNodes, sub, instParams = {}) => {
    expandSubckt(compName, extNodes, sub, 0, instParams);
  };

  for (const c of APP.components) {
    if (c.type === 'GND' || c.type === 'PORT') continue;
    const prevLen = elements.length;
    const pins = getComponentWorldPins(c);
    const nodes = pins.map(p => {
      const nName = APP.nodeMap[pointKey(p.x, p.y)] || '0';
      return nodeIdx[nName] !== undefined ? nodeIdx[nName] : -1;
    });
    const p = c.props || {};

    if (c.type === 'R') {
      elements.push({ type: 'R', name: c.name, n1: nodes[0], n2: nodes[1], val: Math.max(1e-6, parseSpiceValue(p.value || '1k')) });
    } else if (c.type === 'SW') {
      const rVal = p.state === 'CLOSED'
        ? Math.max(1e-5, parseSpiceValue(p.rOn || '0.01'))
        : Math.max(1, parseSpiceValue(p.rOff || '100Meg'));
      elements.push({ type: 'R', name: c.name, n1: nodes[0], n2: nodes[1], val: rVal });
    } else if (c.type === 'SUBCKT') {
      const sub = APP.spiceSubckts[p.model];
      if (sub) expandSubcktElement(c.name, nodes, sub, p.subcktParams || {});
    } else if (c.type === 'C') {
      const modP = APP.spiceModels[p.model]?.params || {};
      const cVal = Math.max(1e-15, parseSpiceValue(p.value || '100n'));
      const esrVal = Math.max(0, parseSpiceValue(p.esr || '0'));
      const eslVal = Math.max(0, parseSpiceValue(p.esl ?? modP.ESL ?? '0'));
      if (eslVal > 0) {
        const nEsl = ensureInternalNode(`${c.name}__esl`);
        elements.push({ type: 'C', name: `${c.name}_C1`, subcktOwner: c.name, n1: nodes[0], n2: nEsl, val: cVal, esr: esrVal, vPrev: 0, iPrev: 0 });
        elements.push({ type: 'L', name: `${c.name}_Lser`, subcktOwner: c.name, n1: nEsl, n2: nodes[1], val: eslVal, esr: 0, isat: 1e9, branch: branchCount++, iPrev: 0, vPrev: 0 });
      } else {
        elements.push({ type: 'C', name: c.name, n1: nodes[0], n2: nodes[1], val: cVal, esr: esrVal, vPrev: 0, iPrev: 0 });
      }
    } else if (c.type === 'CWURTH') {
      const cap = resolveWurthCapFromProps(p);
      const nA = ensureInternalNode(`${c.name}__wcap_a`);
      const nB = ensureInternalNode(`${c.name}__wcap_b`);
      elements.push({ type: 'R', name: `${c.name}_Rser`, subcktOwner: c.name, n1: nodes[0], n2: nA, val: Math.max(1e-5, cap.esr) });
      elements.push({ type: 'C', name: `${c.name}_C1`, subcktOwner: c.name, n1: nA, n2: nB, val: Math.max(1e-15, cap.c), esr: 0, vPrev: 0, iPrev: 0 });
      elements.push({ type: 'R', name: `${c.name}_Rpar`, subcktOwner: c.name, n1: nA, n2: nB, val: Math.max(1e3, cap.rpar) });
      elements.push({
        type: 'L', name: `${c.name}_Lser`, subcktOwner: c.name, n1: nB, n2: nodes[1],
        val: Math.max(1e-12, cap.esl), esr: 0, isat: 1e9, branch: branchCount++, iPrev: 0, vPrev: 0
      });
    } else if (c.type === 'L') {
      elements.push({
        type: 'L', name: c.name, n1: nodes[0], n2: nodes[1],
        val: Math.max(1e-12, parseSpiceValue(p.value || '100u')),
        esr: Math.max(0, parseSpiceValue(p.esr || '0.1')),
        isat: Math.max(1e-3, parseSpiceValue(p.isat || '2.0')),
        branch: branchCount++, iPrev: 0, vPrev: 0
      });
    } else if (c.type === 'TRACE') {
      const e = computePcbTraceElectricals(p, 20);
      elements.push({
        type: 'L', name: c.name, n1: nodes[0], n2: nodes[1],
        val: Math.max(1e-12, e.lH),
        esr: Math.max(1e-6, e.r20),
        tc1: e.alphaCu,
        tRef: 20,
        isat: 1e9,
        branch: branchCount++, iPrev: 0, vPrev: 0
      });
    } else if (c.type === 'VIA') {
      const e = computePcbViaElectricals(p, 20);
      elements.push({
        type: 'L', name: c.name, n1: nodes[0], n2: nodes[1],
        val: Math.max(1e-12, e.lH),
        esr: Math.max(1e-6, e.r20),
        tc1: e.alphaCu,
        tRef: 20,
        isat: 1e9,
        branch: branchCount++, iPrev: 0, vPrev: 0
      });
    } else if (c.type === 'XFMR') {
      const lp = Math.max(1e-9, parseSpiceValue(p.lp || '10m'));
      const ls = Math.max(1e-9, parseSpiceValue(p.ls || '10m'));
      const k = Math.max(0.01, Math.min(0.9999, parseFloat(p.k) || 0.995));
      elements.push({
        type: 'XFMR', name: c.name,
        nP1: nodes[0], nP2: nodes[1], nS1: nodes[2], nS2: nodes[3],
        lp, ls, k, m: k * Math.sqrt(lp * ls),
        rp: Math.max(1e-4, parseSpiceValue(p.rp || '0.5')),
        rs: Math.max(1e-4, parseSpiceValue(p.rs || '0.5')),
        bP: branchCount++, bS: branchCount++,
        ipPrev: 0, isPrev: 0, vpPrev: 0, vsPrev: 0
      });
    } else if (c.type === 'V' || c.type === 'VAC' || c.type === 'VPULSE' || c.type === 'V1P') {
      elements.push({
        type: 'V', name: c.name, n1: nodes[0], n2: c.type === 'V1P' ? -1 : nodes[1],
        branch: branchCount++,
        wave: p.wave || 'DC',
        dc: parseSpiceValue(p.dc || 0),
        acMag: parseSpiceValue(p.acMag || 0),
        acPhase: parseFloat(p.acPhase || 0) * Math.PI / 180,
        sinOffset: parseSpiceValue(p.sinOffset || 0),
        sinAmp: parseSpiceValue(p.sinAmp || 5),
        sinFreq: parseSpiceValue(p.sinFreq || '1k'),
        pulseV1: parseSpiceValue(p.pulseV1 || 0),
        pulseV2: parseSpiceValue(p.pulseV2 || 5),
        pulseFreq: parseSpiceValue(p.pulseFreq || '1k'),
        pulseDuty: Math.max(1, Math.min(99, parseFloat(p.pulseDuty) || 50)) / 100
      });
    } else if (c.type === 'ELOAD') {
      elements.push({
        type: 'ELOAD', name: c.name, n1: nodes[0], n2: nodes[1],
        mode: p.mode || 'CC',
        iSet: Math.max(0, parseSpiceValue(p.iSet || '100m')),
        rSet: Math.max(1e-3, parseSpiceValue(p.rSet || '100')),
        pSet: Math.max(0, parseSpiceValue(p.pSet || '1')),
        i0: Math.max(0, parseSpiceValue(p.i0 || '1m')),
        vScale: Math.max(1e-3, parseSpiceValue(p.vScale || '1')),
        k1: parseSpiceValue(p.k1 || '10m'),
        k2: parseSpiceValue(p.k2 || '5m')
      });
    } else if (c.type === 'ELOAD_CSV') {
      const mode = p.mode || 'CSV_CC';
      if (mode === 'CSV_IV') {
        const iv = buildCsvIvCurve(p);
        elements.push({
          type: 'ELOAD',
          name: c.name,
          n1: nodes[0],
          n2: nodes[1],
          mode: 'CSV_IV',
          dc: Math.max(0, parseSpiceValue(p.csvOffset || 0)),
          ivVolts: iv.hasData ? iv.volts : null,
          ivCurrents: iv.hasData ? iv.currents : null
        });
      } else {
        const wf = buildCsvWaveform(p);
        elements.push({
          type: 'ELOAD',
          name: c.name,
          n1: nodes[0],
          n2: nodes[1],
          mode,
          dc: wf.hasData ? wf.dcAtZero : (mode === 'CSV_CR' ? Math.max(1e-3, parseSpiceValue(p.csvOffset || '1Meg') || 1e6) : Math.max(0, parseSpiceValue(p.csvOffset || 0))),
          pwlTimes: wf.hasData ? wf.times : null,
          pwlValues: wf.hasData ? wf.values : null,
          pwlEndMode: wf.endMode || 'hold'
        });
      }
    } else if (c.type === 'I') {
      elements.push({
        type: 'I', name: c.name, n1: nodes[0], n2: nodes[1],
        wave: 'DC',
        dc: parseSpiceValue(p.dc || 0),
        acMag: parseSpiceValue(p.acMag || 0),
        acPhase: parseFloat(p.acPhase || 0) * Math.PI / 180
      });
    } else if (c.type === 'VCSV' || c.type === 'ICSV') {
      const wf = buildCsvWaveform(p);
      const baseEl = {
        type: c.type === 'VCSV' ? 'V' : 'I',
        name: c.name,
        n1: nodes[0],
        n2: nodes[1],
        wave: wf.hasData ? 'PWL' : 'DC',
        dc: wf.dcAtZero,
        acMag: parseSpiceValue(p.acMag || 0),
        acPhase: parseFloat(p.acPhase || 0) * Math.PI / 180,
        pwlTimes: wf.hasData ? wf.times : null,
        pwlValues: wf.hasData ? wf.values : null,
        pwlEndMode: wf.endMode || 'hold'
      };
      if (c.type === 'VCSV') {
        baseEl.branch = branchCount++;
      }
      elements.push(baseEl);
    } else if (['D', 'DZ', 'DS', 'TVS'].includes(c.type)) {
      if (APP.spiceSubckts[p.model]) {
        expandSubcktElement(c.name, [nodes[0], nodes[1]], APP.spiceSubckts[p.model]);
      } else {
        const modP = APP.spiceModels[p.model]?.params || {};
        const egRaw = parseFloat(p.eg ?? modP.EG);
        const xtiRaw = parseFloat(p.xti ?? modP.XTI);
        elements.push({
          type: 'D', subType: c.type, name: c.name, n1: nodes[0], n2: nodes[1],
          is: parseSpiceValue(p.is || '2.52n'),
          n: parseFloat(p.n) || 1.752,
          eg: Number.isFinite(egRaw) ? egRaw : (c.type === 'DS' ? 0.69 : 1.11),
          xti: Number.isFinite(xtiRaw) ? xtiRaw : 3,
          bv: Math.abs(parseSpiceValue(p.bv || '100')),
          ibv: parseSpiceValue(p.ibv || '1m'),
          rs: Math.max(0, parseSpiceValue(p.rs || '0.05')),
          dir: p.dir || (c.type === 'TVS' ? 'BI' : 'UNI')
        });
      }
    } else if (c.type === 'NPN' || c.type === 'PNP') {
      if (APP.spiceSubckts[p.model]) {
        expandSubcktElement(c.name, [nodes[1], nodes[0], nodes[2]], APP.spiceSubckts[p.model]);
      } else {
        const modP = APP.spiceModels[p.model]?.params || {};
        const nfRaw = parseFloat(p.nf ?? modP.NF);
        const brRaw = parseFloat(p.br ?? modP.BR);
        elements.push({
          type: c.type, name: c.name, nB: nodes[0], nC: nodes[1], nE: nodes[2],
          bf: parseFloat(p.bf) || 150,
          br: Number.isFinite(brRaw) && brRaw > 0 ? brRaw : 1,
          nf: Number.isFinite(nfRaw) && nfRaw > 0 ? nfRaw : 1,
          nr: 1,
          is: parseSpiceValue(p.is || '1e-14'),
          vaf: parseSpiceValue(p.vaf || '100')
        });
      }
    } else if (c.type === 'NMOS' || c.type === 'PMOS') {
      if (APP.spiceSubckts[p.model]) {
        expandSubcktElement(c.name, [nodes[1], nodes[0], nodes[2]], APP.spiceSubckts[p.model]);
      } else {
        const wVal = Math.max(1e-6, parseSpiceValue(p.w || '1'));
        const lVal = Math.max(1e-6, parseSpiceValue(p.l || '1'));
        elements.push({
          type: c.type, name: c.name, nG: nodes[0], nD: nodes[1], nS: nodes[2],
          vto: parseSpiceValue(p.vto || (c.type === 'NMOS' ? '2.0' : '-2.0')),
          kp: Math.max(1e-6, parseSpiceValue(p.kp || '0.5')),
          lambda: Math.max(0, parseSpiceValue(p.lambda || '0.01')),
          beta: Math.max(1e-6, parseSpiceValue(p.kp || '0.5')) * (wVal / lVal)
        });
      }
    } else if (c.type === 'OPAMP') {
      elements.push({
        type: 'OPAMP', name: c.name, nP: nodes[0], nM: nodes[1], nOut: nodes[2],
        branch: branchCount++,
        gain: parseSpiceValue(p.gain || '100k'),
        vSat: parseSpiceValue(p.vSat || '13.5')
      });
    } else if (c.type === 'OPAMP5') {
      const parseNum = (v, fb) => { const x = parseSpiceValue(v); return Number.isFinite(x) ? x : fb; };
      elements.push({
        type: 'OPAMP5', name: c.name,
        nP: nodes[0], nM: nodes[1], nVp: nodes[2], nVm: nodes[3], nOut: nodes[4],
        branch: branchCount++,
        gain: Math.max(10, parseNum(p.gain ?? '100k', 100000)),
        gbw: Math.max(100, parseNum(p.gbw ?? '1Meg', 1e6)),
        sr: Math.max(0, parseNum(p.sr ?? '0.3Meg', 0.3e6)),
        vos: parseNum(p.vos ?? '2m', 2e-3),
        ibias: Math.max(0, parseNum(p.ibias ?? '45n', 45e-9)),
        vohDrop: parseNum(p.vohDrop ?? '1.5', 1.5),
        volDrop: parseNum(p.volDrop ?? '0.02', 0.02),
        vcmMaxDrop: parseNum(p.vcmMaxDrop ?? '1.5', 1.5),
        vcmMinDrop: parseNum(p.vcmMinDrop ?? '0', 0),
        rout: Math.max(0.1, parseNum(p.rout ?? '50', 50)),
        iq: 5e-4,
        vPrev: 0
      });
    } else if (c.type === 'NTC' || c.type === 'PTC' || c.type === 'PPTC') {
      elements.push(buildThermalPassiveElement(c.type, c.name, nodes[0], nodes[1], p, parseSpiceValue));
    } else if (c.type === 'VREG') {
      const parseNum = (v, fb) => { const x = parseSpiceValue(v); return Number.isFinite(x) ? x : fb; };
      elements.push({
        type: 'VREG', name: c.name,
        nIn: nodes[0], nGnd: nodes[1], nOut: nodes[2],
        branch: branchCount++,
        vOut: Math.max(0.1, parseNum(p.vOut ?? '5.0', 5.0)),
        vDrop: Math.max(0.01, parseNum(p.vDrop ?? '2.0', 2.0)),
        rOut: Math.max(1e-4, parseNum(p.rOut ?? '5m', 0.005)),
        iq: Math.max(0, parseNum(p.iq ?? '3.2m', 0.0032)),
        psrrDb: Math.max(0, parseNum(p.psrrDb ?? '83', 83)),
        fPsrr: Math.max(1, parseNum(p.fPsrr ?? '1k', 1000)),
        iPeak: Math.max(0.01, parseNum(p.iPeak ?? '2.2', 2.2)),
        iSc: Math.max(0.005, parseNum(p.iSc ?? '0.6', 0.6)),
        tcVo: parseNum(p.tcVo ?? '-0.3m', -3e-4),
        tjMax: parseNum(p.tjMax ?? '150', 150),
        thermalShutdown: p.thermalShutdown !== false,
        tJunction: 27
      });
    }

    const rthParsed = p.rthJa !== undefined && p.rthJa !== '' ? parseSpiceValue(p.rthJa) : NaN;
    const tauParsed = p.tauTh !== undefined && p.tauTh !== '' ? parseSpiceValue(p.tauTh) : NaN;
    if (Number.isFinite(rthParsed) || Number.isFinite(tauParsed)) {
      for (let ei = prevLen; ei < elements.length; ei++) {
        if (Number.isFinite(rthParsed) && rthParsed >= 0) elements[ei].rthJa = rthParsed;
        if (Number.isFinite(tauParsed) && tauParsed >= 0) elements[ei].tauTh = tauParsed;
      }
    }
  }

  const couplings = rawCouplings.map(c => {
    const el1 = elements.find(e => e.type === 'L' && e.name.toLowerCase() === c.l1.toLowerCase());
    const el2 = elements.find(e => e.type === 'L' && e.name.toLowerCase() === c.l2.toLowerCase());
    if (!el1 || !el2) return null;
    return { el1, el2, k: c.k, m: c.k * Math.sqrt(el1.val * el2.val) };
  }).filter(Boolean);

  return { nodeNames, nodeIdx, elements, couplings, numNodes: nodeNames.length, numBranches: branchCount };
}
