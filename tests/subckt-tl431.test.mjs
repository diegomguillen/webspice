import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpiceLibraryText,
  parseNetlistTextToCircuit,
  collectSubcktDependencies
} from '../js/spice-parser.js';
import { runCircuitAnalysis } from '../js/solver.js';
import { APP } from '../js/state.js';
import { DEFAULT_SPICE_LIBRARY, getComponentWorldPins } from '../js/components.js';
import { PRESET_CIRCUITS } from '../js/presets.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic, getNodeAtWorldPoint } from '../js/topology.js';

const TL431_LIB = `
*****************************************************************************
* TL431 MACROMODEL ***************3-26-92************************************
* REV N/A ****************************************************************DBB
*****************************************************************************
*              REFERENCE
*              |  ANODE
*              |  |  CATHODE
*              |  |  |
.SUBCKT  TL431 1  2  3
V1  6  7  DC  1.4V
I1  2  4  1E-3
R1  1  2  1.2E6
R2  4  2  RMOD 2.495E3
R3  5  7  .2
D1  3  6  DMOD1
D2  2  3  DMOD1
D3  2  7  DMOD2
E1  5  2  POLY(2)  (4,2)  (1,2)  0  710  -710
.MODEL RMOD RES (TC1=1.4E-5 TC2=-1E-6)
.MODEL DMOD1 D (RS=.3)
.MODEL DMOD2 D (RS=1E-6)
.ENDS
`;

const TLV431_LIB = `
.SUBCKT TLV431 A K Fdbk
V_V2         N59715 A 1.24
G_G4         K A TABLE { V(STAGE2, A) }
+ ( (-10,0)(0,0)(15m,15m)(10,16m) )
R_R1         A STAGE1  1
R_R2         A STAGE2  1
C_C2         A STAGE1  159e-6
C_C3         A STAGE2  80n
G_G1         A STAGE1 Fdbk N59715 4
X_D1          A STAGE1 DC_1mV_1A_1V_1nA
G_G3         A STAGE2 STAGE1 A 1
X_D2          STAGE1 N59689 DC_1mV_1A_1V_1nA
X_D3          A K DC_1mV_1A_1V_1nA
V_V1         N59689 A 15m
.ENDS TLV431
.subckt DC_1mV_1A_1V_1nA A C
G1 A C TABLE { V(A, C) } ( (-1,-1n)(0,0)(1m,1) (2m,10) (3m,1000) )
.ends DC_1mV_1A_1V_1nA
`;

test('TL431 y TLV431 se clasifican como SUBCKT (no D), detectan pines y dependencias anidadas', () => {
  const parsed = parseSpiceLibraryText(`${TL431_LIB}\n${TLV431_LIB}`);
  const tl = parsed.subckts.TL431;
  const tlv = parsed.subckts.TLV431;
  const helper = parsed.subckts.DC_1mV_1A_1V_1nA;

  assert.ok(tl);
  assert.equal(tl.compatType, 'SUBCKT');
  assert.deepEqual(tl.pins, ['1', '2', '3']);
  assert.deepEqual(tl.pinDisplayLabels, ['REF', 'A', 'K']);
  assert.equal(tl.isHelperSubckt, false);

  assert.ok(tlv);
  assert.equal(tlv.compatType, 'SUBCKT');
  assert.deepEqual(tlv.pins, ['A', 'K', 'Fdbk']);
  assert.deepEqual(tlv.pinDisplayLabels, ['A', 'K', 'FB']);
  assert.equal(tlv.isHelperSubckt, false);

  assert.ok(helper);
  assert.equal(helper.isHelperSubckt, true);

  const deps = collectSubcktDependencies(['TLV431'], parsed.subckts);
  assert.deepEqual(deps, ['DC_1mV_1A_1V_1nA', 'TLV431']);
});

test('TL431 macromodel con POLY(2) y RMOD regula en ~2.495 V (unidad y divisor 5.0 V) en .OP', () => {
  // Configuración referencia unitaria (K unido a REF): Vka ≈ 2.495 V
  const netUnity = `
* TL431 referencia 2.5V
V1 vcc 0 DC 12
Rs vcc k 1k
X1 k 0 k TL431
${TL431_LIB}
.OP
.END
`;
  const { circuit: c1 } = parseNetlistTextToCircuit(netUnity);
  const res1 = runCircuitAnalysis(c1, { simType: 'OP', ambientTempC: 27 });
  assert.equal(res1.opSol.converged, true);
  const vk1 = res1.simResult.traces.k[0];
  assert.ok(Math.abs(vk1 - 2.495) < 0.05, `Se esperaba ~2.495 V y dio ${vk1}`);

  // Divisor R_top = 10k, R_bot = 10k -> Vka ≈ 2.495 * (1 + 10k/10k) ≈ 4.99 V
  const netDiv = `
* TL431 regulador 5V
V1 vcc 0 DC 12
Rs vcc k 1k
Rtop k ref 10k
Rbot ref 0 10k
X1 ref 0 k TL431
${TL431_LIB}
.OP
.END
`;
  const { circuit: c2 } = parseNetlistTextToCircuit(netDiv);
  const res2 = runCircuitAnalysis(c2, { simType: 'OP', ambientTempC: 27 });
  assert.equal(res2.opSol.converged, true);
  const vk2 = res2.simResult.traces.k[0];
  assert.ok(Math.abs(vk2 - 4.99) < 0.1, `Se esperaba ~4.99 V y dio ${vk2}`);
});

test('TLV431 macromodel con TABLE y X anidados regula en ~1.24 V y ~2.48 V en .OP', () => {
  // Referencia unitaria (Fdbk unido a K), I_K ≈ (5 - 1.24) / 1k = 3.76 mA (dentro del rango 16 mA)
  const netUnity = `
* TLV431 referencia 1.24V
V1 vcc 0 DC 5
Rs vcc k 1k
X1 0 k k TLV431
${TLV431_LIB}
.OP
.END
`;
  const { circuit: c1 } = parseNetlistTextToCircuit(netUnity);
  const res1 = runCircuitAnalysis(c1, { simType: 'OP', ambientTempC: 27 });
  assert.equal(res1.opSol.converged, true);
  const vk1 = res1.simResult.traces.k[0];
  assert.ok(Math.abs(vk1 - 1.24) < 0.05, `Se esperaba ~1.24 V y dio ${vk1}`);

  // Divisor Rtop = 10k, Rbot = 10k -> Vka ≈ 2.48 V
  const netDiv = `
* TLV431 regulador 2.48V
V1 vcc 0 DC 5
Rs vcc k 470
Rtop k fb 10k
Rbot fb 0 10k
X1 0 k fb TLV431
${TLV431_LIB}
.OP
.END
`;
  const { circuit: c2 } = parseNetlistTextToCircuit(netDiv);
  const res2 = runCircuitAnalysis(c2, { simType: 'OP', ambientTempC: 27 });
  assert.equal(res2.opSol.converged, true);
  const vk2 = res2.simResult.traces.k[0];
  assert.ok(Math.abs(vk2 - 2.48) < 0.08, `Se esperaba ~2.48 V y dio ${vk2}`);
});

test('Bloque SUBCKT en esquemático expande TLV431 y emite dependencias en netlist', () => {
  const prevComps = APP.components;
  const prevWires = APP.wires;
  const prevModels = APP.spiceModels;
  const prevSubs = APP.spiceSubckts;
  try {
    const parsed = parseSpiceLibraryText(TLV431_LIB);
    APP.spiceModels = parsed.models;
    APP.spiceSubckts = parsed.subckts;

    const ic = { id: 'x1', type: 'SUBCKT', name: 'U1', x: 200, y: 100, rotation: 0, props: { model: 'TLV431', pins: ['A', 'K', 'Fdbk'] } };
    const icPins = getComponentWorldPins(ic); // 0: A, 1: K, 2: Fdbk
    assert.deepEqual(icPins.map(p => p.name), ['A', 'K', 'FB']);

    const v1 = { id: 'v1', type: 'V', name: 'V1', x: 0, y: 100, rotation: 0, props: { wave: 'DC', dc: '5' } };
    const vPins = getComponentWorldPins(v1);
    const rs = { id: 'r1', type: 'R', name: 'R1', x: 80, y: 60, rotation: 0, props: { value: '1k' } };
    const rPins = getComponentWorldPins(rs);
    const gnd = { id: 'g1', type: 'GND', name: 'GND1', x: 0, y: 200, rotation: 0, props: {} };
    const gPin = getComponentWorldPins(gnd)[0];

    APP.components = [v1, rs, ic, gnd];
    APP.wires = [
      { id: 'w1', x1: vPins[0].x, y1: vPins[0].y, x2: rPins[0].x, y2: rPins[0].y },
      { id: 'w2', x1: rPins[1].x, y1: rPins[1].y, x2: icPins[1].x, y2: icPins[1].y }, // R1 -> K
      { id: 'w3', x1: icPins[1].x, y1: icPins[1].y, x2: icPins[2].x, y2: icPins[2].y }, // K -> Fdbk
      { id: 'w4', x1: vPins[1].x, y1: vPins[1].y, x2: gPin.x, y2: gPin.y },
      { id: 'w5', x1: icPins[0].x, y1: icPins[0].y, x2: gPin.x, y2: gPin.y } // A -> GND
    ];

    updateTopologyAndNetlist();
    const circuit = buildCircuitElementsFromSchematic();
    const res = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 27 });
    assert.equal(res.opSol.converged, true);

    const kNode = APP.nodeMap[`${icPins[1].x},${icPins[1].y}`];
    const vk = res.simResult.traces[kNode][0];
    assert.ok(Math.abs(vk - 1.24) < 0.05, `Esquemático TLV431 dio ${vk} V`);
  } finally {
    APP.components = prevComps;
    APP.wires = prevWires;
    APP.spiceModels = prevModels;
    APP.spiceSubckts = prevSubs;
  }
});

test('Preset tl431_shunt_regulator regula a ~4.99 V ante entrada con rizado 8..12 V en .TRAN', () => {
  const prevComps = APP.components;
  const prevWires = APP.wires;
  const prevModels = APP.spiceModels;
  const prevSubs = APP.spiceSubckts;
  try {
    const defParsed = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
    assert.ok(defParsed.subckts.TL431, 'TL431 debe estar disponible en DEFAULT_SPICE_LIBRARY');
    APP.spiceModels = defParsed.models;
    APP.spiceSubckts = defParsed.subckts;

    const p = PRESET_CIRCUITS.tl431_shunt_regulator;
    assert.ok(p);
    APP.components = JSON.parse(JSON.stringify(p.components));
    APP.wires = JSON.parse(JSON.stringify(p.wires));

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

    const vinNode = getNodeAtWorldPoint(p.probes[0].x, p.probes[0].y);
    const voutNode = getNodeAtWorldPoint(p.probes[1].x, p.probes[1].y);
    const vrefNode = getNodeAtWorldPoint(p.probes[2].x, p.probes[2].y);
    assert.ok(vinNode && vinNode !== '0');
    assert.ok(voutNode && voutNode !== '0');
    assert.ok(vrefNode && vrefNode !== '0');

    const vinTrace = res.simResult.traces[vinNode];
    const voutTrace = res.simResult.traces[voutNode];
    const vrefTrace = res.simResult.traces[vrefNode];
    assert.ok(Math.min(...vinTrace) < 8.1 && Math.max(...vinTrace) > 11.9);
    const vMin = Math.min(...voutTrace);
    const vMax = Math.max(...voutTrace);
    assert.ok(vMin > 4.90 && vMax < 5.10, `Vout_5V fuera de rango esperado: [${vMin}, ${vMax}]`);
    const vrefEnd = vrefTrace[vrefTrace.length - 1];
    assert.ok(Math.abs(vrefEnd - 2.495) < 0.05, `Vref esperada ~2.495 V y dio ${vrefEnd}`);
  } finally {
    APP.components = prevComps;
    APP.wires = prevWires;
    APP.spiceModels = prevModels;
    APP.spiceSubckts = prevSubs;
  }
});
