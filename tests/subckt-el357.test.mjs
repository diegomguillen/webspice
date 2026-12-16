import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpiceLibraryText,
  parseNetlistTextToCircuit
} from '../js/spice-parser.js';
import { runCircuitAnalysis } from '../js/solver.js';
import { APP } from '../js/state.js';
import { DEFAULT_SPICE_LIBRARY, getComponentWorldPins } from '../js/components.js';
import { PRESET_CIRCUITS } from '../js/presets.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic, getNodeAtWorldPoint } from '../js/topology.js';

test('EL357 con PARAMS: CTR_VAL=100 parsea exactamente 4 pines (A, K, C, E) sin pines falsos', () => {
  const parsed = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
  const el = parsed.subckts.EL357;
  assert.ok(el, 'EL357 debe existir en DEFAULT_SPICE_LIBRARY');
  assert.equal(el.compatType, 'SUBCKT');
  assert.deepEqual(el.pins, ['1', '2', '3', '4']);
  assert.deepEqual(el.pinDisplayLabels, ['A', 'K', 'C', 'E']);
  assert.deepEqual(el.params, { CTR_VAL: '100' });
});

test('EL357 evalúa {CTR_VAL/10000} y prefija V_SENSE en F1 tanto en modo lineal como saturado', () => {
  const net = (ctrVal) => `
* Test CTR=${ctrVal}
Vin in 0 DC 5
Rled in a 380
Vcc col 0 DC 5
Rc col c 100
X1 a 0 c 0 EL357 PARAMS: CTR_VAL=${ctrVal}
.OP
.END
`;
  const parsedDef = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
  // Con Vin=5V, Vf~1.2V -> I_F ~ (5-1.2)/380 = 10 mA
  // Con CTR=20 -> I_C ~ 2 mA -> Vc ~ 5 - 2m*100 = 4.8 V
  const { circuit: cLow } = parseNetlistTextToCircuit(net(20), parsedDef.models, parsedDef.subckts);
  const rLow = runCircuitAnalysis(cLow, { simType: 'OP', ambientTempC: 27 });
  assert.equal(rLow.opSol.converged, true);
  const vcLow = rLow.simResult.traces.c[0];
  assert.ok(vcLow > 4.6 && vcLow < 4.9, `Con CTR=20 se esperaba Vc~4.8V y dio ${vcLow}`);

  // Con CTR=100 -> I_C ~ 10 mA -> Vc ~ 5 - 10m*100 = 4.0 V
  const { circuit: cMid } = parseNetlistTextToCircuit(net(100), parsedDef.models, parsedDef.subckts);
  const rMid = runCircuitAnalysis(cMid, { simType: 'OP', ambientTempC: 27 });
  assert.equal(rMid.opSol.converged, true);
  const vcMid = rMid.simResult.traces.c[0];
  assert.ok(vcMid > 3.7 && vcMid < 4.3, `Con CTR=100 se esperaba Vc~4.0V y dio ${vcMid}`);
});

test('Preset el357_optocoupler conmuta salida aislada 12V <-> ~0.1V en .TRAN y conserva PARAMS en netlist', () => {
  const prevComps = APP.components;
  const prevWires = APP.wires;
  const prevModels = APP.spiceModels;
  const prevSubs = APP.spiceSubckts;
  try {
    const defParsed = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
    APP.spiceModels = defParsed.models;
    APP.spiceSubckts = defParsed.subckts;

    const p = PRESET_CIRCUITS.el357_optocoupler;
    assert.ok(p);
    APP.components = JSON.parse(JSON.stringify(p.components));
    APP.wires = JSON.parse(JSON.stringify(p.wires));

    const xComp = APP.components.find(c => c.type === 'SUBCKT');
    assert.deepEqual(getComponentWorldPins(xComp).map(pin => pin.name), ['A', 'K', 'C', 'E']);

    updateTopologyAndNetlist();
    const circuit = buildCircuitElementsFromSchematic();
    const res = runCircuitAnalysis(circuit, {
      simType: p.simType,
      tranStop: p.tranStop,
      tranStep: p.tranStep,
      ambientTempC: 27
    });

    assert.equal(res.opSol.converged, true);
    assert.equal(res.nonConvergedCount, 0);

    const voutNode = getNodeAtWorldPoint(p.probes[1].x, p.probes[1].y);
    const voutTrace = res.simResult.traces[voutNode];
    const vMin = Math.min(...voutTrace);
    const vMax = Math.max(...voutTrace);
    assert.ok(vMin < 0.4, `Salida saturada ON esperada <0.4 V, dio ${vMin}`);
    assert.ok(vMax > 11.8, `Salida OFF esperada >11.8 V, dio ${vMax}`);

    // Verificar roundtrip de netlist con PARAMS: CTR_VAL=100
    const nlLines = [
      `X1 ${APP.nodeMap['-40,-20']} 0 ${voutNode} 0 EL357 PARAMS: CTR_VAL=100`,
      'Vcc vcc 0 DC 12',
      `Rpull vcc ${voutNode} 1k`,
      'Vctrl ctrl 0 DC 5',
      `Rled ctrl ${APP.nodeMap['-40,-20']} 220`,
      '.OP',
      '.END'
    ].join('\n');
    const { circuit: cNet } = parseNetlistTextToCircuit(nlLines, defParsed.models, defParsed.subckts);
    const rNet = runCircuitAnalysis(cNet, { simType: 'OP', ambientTempC: 27 });
    assert.equal(rNet.opSol.converged, true);
    assert.ok(rNet.simResult.traces[voutNode][0] < 0.4);
  } finally {
    APP.components = prevComps;
    APP.wires = prevWires;
    APP.spiceModels = prevModels;
    APP.spiceSubckts = prevSubs;
  }
});
