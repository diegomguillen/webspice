import test from 'node:test';
import assert from 'node:assert/strict';

import { APP } from '../js/state.js';
import { computePcbTraceElectricals, computePcbViaElectricals } from '../js/components.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';
import { PRESET_CIRCUITS } from '../js/presets.js';

function resetAppState({ components = [], wires = [], ambientTemp = 27 } = {}) {
  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.notes = [];
  APP.scopeNotes = [];
  APP.ambientTemp = ambientTemp;
  APP.components = components;
  APP.wires = wires;
}

test('Pista PCB (TRACE): cálculos geométricos, plano de referencia Z0 y deriva térmica Cu', () => {
  // 25 mm x 0.5 mm x 35 um @ 20°C => R20 = 1.724e-8 * (25e-3 / (0.5e-3 * 35e-6)) = 24.6286 mΩ
  const tr20 = computePcbTraceElectricals({ lengthMm: '25', widthMm: '0.5', copperUm: '35', planeHeightMm: '0' }, 20);
  assert.ok(Math.abs(tr20.r20 - 0.0246286) < 1e-4);
  assert.ok(Math.abs(tr20.rTemp - tr20.r20) < 1e-7);
  assert.ok(tr20.lNh > 15 && tr20.lNh < 40);
  assert.equal(tr20.z0Ohm, null);
  assert.ok(tr20.fcHz > 50e3);
  assert.ok(tr20.iMax10C > 1);

  // Con plano de referencia a h = 0.2 mm: microstrip Z0 válido y menor inductancia de lazo
  const trPlane = computePcbTraceElectricals({ lengthMm: '25', widthMm: '0.5', copperUm: '35', planeHeightMm: '0.2' }, 20);
  assert.ok(trPlane.z0Ohm > 25 && trPlane.z0Ohm < 100);
  assert.ok(trPlane.lH < tr20.lH);

  // A 85°C: R(85) / R(20) = 1 + 0.00393 * 65 = 1.25545
  const tr85 = computePcbTraceElectricals({ lengthMm: '25', widthMm: '0.5', copperUm: '35', planeHeightMm: '0' }, 85);
  assert.ok(Math.abs((tr85.rTemp / tr20.r20) - (1 + 0.00393 * 65)) < 1e-6);
});

test('Vía PCB (VIA): resistencia cilíndrica, inductancia y escalado con N vías en paralelo', () => {
  const v1 = computePcbViaElectricals({ drillMm: '0.3', pcbThicknessMm: '1.6', platingUm: '20', count: '1' }, 20);
  const v4 = computePcbViaElectricals({ drillMm: '0.3', pcbThicknessMm: '1.6', platingUm: '20', count: '4' }, 20);

  assert.ok(v1.r20 > 0.5e-3 && v1.r20 < 5e-3);
  assert.ok(v1.lNh > 0.3 && v1.lNh < 3);
  assert.ok(Math.abs(v4.r20 - v1.r20 / 4) < 1e-7);
  assert.ok(Math.abs(v4.lH - v1.lH / 4) < 1e-13);
  assert.ok(v4.iMax10C > v1.iMax10C * 2.5 && v4.iMax10C < v1.iMax10C * 4);
});

test('Simulación MNA y netlist SPICE (.OP, .AC y .TRAN) para Pista PCB y Vía PCB', () => {
  // Circuito: I1 (1 A DC) alimenta en serie TR1 (50 mm x 0.25 mm x 35 um) + VIA1 + GND
  const i1 = { id: 'i1', type: 'I', name: 'I1', x: -120, y: 0, rotation: 0, props: { dc: '1', acMag: '1' } };
  const tr1 = {
    id: 'tr1', type: 'TRACE', name: 'TR1', x: 0, y: -40, rotation: 0,
    props: { lengthMm: '50', widthMm: '0.25', copperUm: '35', planeHeightMm: '0' }
  };
  const via1 = {
    id: 'via1', type: 'VIA', name: 'VIA1', x: 120, y: 0, rotation: 90,
    props: { drillMm: '0.3', pcbThicknessMm: '1.6', platingUm: '20', count: '1' }
  };
  const g1 = { id: 'g1', type: 'GND', name: 'GND1', x: -120, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'g2', type: 'GND', name: 'GND2', x: 120, y: 60, rotation: 0, props: {} };

  // I1 pins: pin[0] = (-120, -40) positivo, pin[1] = (-120, 40)
  // TR1 pins: (-40, -40), (40, -40)
  // VIA1 (rot=90): (120, -40), (120, 40)
  const wires = [
    { id: 'w1', x1: -120, y1: -40, x2: -40, y2: -40 },
    { id: 'w2', x1: 40, y1: -40, x2: 120, y2: -40 },
    { id: 'w3', x1: -120, y1: 40, x2: -120, y2: 60 },
    { id: 'w4', x1: 120, y1: 40, x2: 120, y2: 60 }
  ];

  resetAppState({ components: [i1, tr1, via1, g1, g2], wires, ambientTemp: 20 });
  const netlist = updateTopologyAndNetlist();

  // Exportación directa .CIR como L ... ; ESR=...
  assert.match(netlist, /L_TR1\s+N\d+\s+N\d+\s+\S+H\s*;\s*ESR=.*PCB_TRACE/);
  assert.match(netlist, /L_VIA1\s+N\d+\s+0\s+\S+H\s*;\s*ESR=.*PCB_VIA/);

  const topNode = APP.nodeMap['-40,-40'];
  assert.ok(topNode && topNode !== '0');

  const eTr20 = computePcbTraceElectricals(tr1.props, 20);
  const eVia20 = computePcbViaElectricals(via1.props, 20);

  const ckt20 = buildCircuitElementsFromSchematic();
  // I1 en solver entrega corriente de n1 -> n2, así que invertimos signo o comprobamos |V|
  const op20 = runCircuitAnalysis(ckt20, { simType: 'OP', ambientTempC: 20 });
  const vDrop20 = Math.abs(op20.simResult.traces[topNode][0]);
  assert.ok(Math.abs(vDrop20 - (eTr20.r20 + eVia20.r20)) < 1e-4);

  // A 100°C la caída DC en el cobre debe aumentar en la proporción 1 + 0.00393*(100-20)
  APP.ambientTemp = 100;
  const ckt100 = buildCircuitElementsFromSchematic();
  const op100 = runCircuitAnalysis(ckt100, { simType: 'OP', ambientTempC: 100 });
  const vDrop100 = Math.abs(op100.simResult.traces[topNode][0]);
  const eTr100 = computePcbTraceElectricals(tr1.props, 100);
  const eVia100 = computePcbViaElectricals(via1.props, 100);
  assert.ok(Math.abs(vDrop100 - (eTr100.rTemp + eVia100.rTemp)) < 1e-4);
  assert.ok(vDrop100 > vDrop20 * 1.25);

  // AC sweep: a 100 MHz la impedancia inductiva jωL domina sobre la resistencia DC (traces guarda dBV = 20*log10(|V|))
  const cktAc = buildCircuitElementsFromSchematic();
  const ac = runCircuitAnalysis(cktAc, { simType: 'AC', acStart: '1Meg', acStop: '100Meg', acPoints: 10, ambientTempC: 20 });
  const zDbTrace = ac.simResult.traces[topNode];
  assert.ok(zDbTrace.length >= 2);
  const zLow = Math.pow(10, zDbTrace[0] / 20);
  const zHigh = Math.pow(10, zDbTrace[zDbTrace.length - 1] / 20);
  const zExpectedHigh = Math.hypot(eTr20.r20 + eVia20.r20, 2 * Math.PI * 100e6 * (eTr20.lH + eVia20.lH));
  assert.ok(zHigh > zLow * 20);
  assert.ok(Math.abs(zHigh - zExpectedHigh) / zExpectedHigh < 0.02);

  // TRAN: escalón rápido de tensión con VPULSE sobre pista + vía en serie y carga R1=10Ω genera pico inductivo observable
  const vp = {
    id: 'vp', type: 'VPULSE', name: 'V1', x: -120, y: 0, rotation: 0,
    props: { wave: 'PULSE', pulseV1: '0', pulseV2: '5', pulseFreq: '100k', pulseDuty: '50' }
  };
  const rLoad = { id: 'r1', type: 'R', name: 'R1', x: 120, y: 80, rotation: 90, props: { value: '10' } };
  const viaTran = { ...via1, y: 0 };
  const gTran2 = { id: 'gt2', type: 'GND', name: 'GND2', x: 120, y: 140, rotation: 0, props: {} };
  const wiresTran = [
    { id: 'wt1', x1: -120, y1: -40, x2: -40, y2: -40 },
    { id: 'wt2', x1: 40, y1: -40, x2: 120, y2: -40 },
    { id: 'wt3', x1: -120, y1: 40, x2: -120, y2: 60 },
    { id: 'wt4', x1: 120, y1: 120, x2: 120, y2: 140 }
  ];
  resetAppState({ components: [vp, tr1, viaTran, rLoad, g1, gTran2], wires: wiresTran, ambientTemp: 27 });
  updateTopologyAndNetlist();
  const cktTran = buildCircuitElementsFromSchematic();
  const tran = runCircuitAnalysis(cktTran, { simType: 'TRAN', tranStep: '100n', tranStop: '10u', ambientTempC: 27 });
  const vMidNode = APP.nodeMap['40,-40'];
  const vDrop = tran.simResult.traces[topNode].map((v, idx) => Math.abs(v - tran.simResult.traces[vMidNode][idx]));
  assert.ok(Math.max(...vDrop) > 0.01);
});

test('Preset pcb_bypass_decoupling: C_bypass estabiliza VCC_IC frente a transitorios por pista y vía', () => {
  const preset = PRESET_CIRCUITS.pcb_bypass_decoupling;
  assert.ok(preset);

  const runWithBypass = (closed) => {
    const comps = JSON.parse(JSON.stringify(preset.components));
    const sw = comps.find(c => c.name === 'S_Bypass');
    sw.props.state = closed ? 'CLOSED' : 'OPEN';
    resetAppState({ components: comps, wires: JSON.parse(JSON.stringify(preset.wires)), ambientTemp: 27 });
    updateTopologyAndNetlist();
    const icNode = APP.nodeMap['200,-40'];
    assert.ok(icNode && icNode !== '0');
    const ckt = buildCircuitElementsFromSchematic();
    const res = runCircuitAnalysis(ckt, {
      simType: 'TRAN',
      tranStep: preset.tranStep,
      tranStop: preset.tranStop,
      tranMethod: preset.tranMethod || 'TRAP',
      ambientTempC: 27
    });
    const vTrace = res.simResult.traces[icNode];
    const vMax = Math.max(...vTrace);
    const vMin = Math.min(...vTrace);
    const iBypassMax = Math.max(...res.simResult.traces['I(C_bypass)'].map(Math.abs));
    // Comprobar zona plana OFF (ej. 350ns..480ns en el primer periodo de 500ns, dt=2ns => índices 175..240)
    const offWindow = vTrace.slice(175, 240);
    const offSpan = Math.max(...offWindow) - Math.min(...offWindow);
    return { vpp: vMax - vMin, vMin, vMax, iBypassMax, offSpan };
  };

  const withBypass = runWithBypass(true);
  const withoutBypass = runWithBypass(false);

  // Con bypass (470nF): rizado contenido (< 0.5 Vpp) y corriente transitoria suministrada por C_bypass
  assert.ok(withBypass.vpp < 0.5, `Esperado Vpp < 0.5V con bypass, obtenido ${withBypass.vpp}`);
  assert.ok(withBypass.iBypassMax > 0.2, `Esperado I(C_bypass) > 0.2A, obtenido ${withBypass.iBypassMax}`);

  // Sin bypass (OPEN): caída/rebote inductivo severo en flancos (> 3 Vpp), pero sin ringing trapezoidal sostenido en OFF
  assert.ok(withoutBypass.vpp > 3.0, `Esperado Vpp > 3.0V sin bypass, obtenido ${withoutBypass.vpp}`);
  assert.ok(withoutBypass.offSpan < 0.05, `Esperado estado OFF estable (<0.05V), obtenido ${withoutBypass.offSpan}`);
  assert.ok(withoutBypass.vpp > withBypass.vpp * 6);
  assert.ok(withoutBypass.iBypassMax < 1e-4);
});
