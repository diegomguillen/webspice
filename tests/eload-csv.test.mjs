import test from 'node:test';
import assert from 'node:assert/strict';

import { APP } from '../js/state.js';
import { COMPONENT_DEFS } from '../js/components.js';
import { detectHeaderUnit, buildCsvIvCurve } from '../js/csv-source.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';
import {
  buildSharePayload,
  encodeSharePayload,
  decodeSharePayload,
  findCsvSourcesInComponents
} from '../js/share-link.js';

function resetAppState({ components = [], wires = [] } = {}) {
  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.notes = [];
  APP.scopeNotes = [];
  APP.ambientTemp = 27;
  APP.components = components;
  APP.wires = wires;
}

function buildSupplyWithEloadCsv({ supplyProps, rSer = '1', eloadProps }) {
  const v1 = {
    id: 'v1', type: 'V', name: 'V1', x: -120, y: 0, rotation: 0,
    props: { wave: 'DC', dc: '10', acMag: '0', ...supplyProps }
  };
  const r1 = { id: 'r1', type: 'R', name: 'R1', x: 0, y: -40, rotation: 0, props: { value: rSer } };
  const ld1 = {
    id: 'ld1', type: 'ELOAD_CSV', name: 'LD1', x: 100, y: 0, rotation: 0,
    props: {
      mode: 'CSV_CC',
      csvFile: 'perfil.csv',
      csvRaw: '',
      csvChannel: '',
      csvTimeMode: 'shift_zero',
      csvScale: '1',
      csvOffset: '0',
      csvDelay: '0',
      csvEndMode: 'hold',
      ...eloadProps
    }
  };
  const g1 = { id: 'g1', type: 'GND', name: 'GND1', x: -120, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'g2', type: 'GND', name: 'GND2', x: 100, y: 60, rotation: 0, props: {} };

  const wires = [
    { id: 'w1', x1: -120, y1: -40, x2: -40, y2: -40 },
    { id: 'w2', x1: 40, y1: -40, x2: 100, y2: -40 },
    { id: 'w3', x1: -120, y1: 40, x2: -120, y2: 60 },
    { id: 'w4', x1: 100, y1: 40, x2: 100, y2: 60 }
  ];

  resetAppState({ components: [v1, r1, ld1, g1, g2], wires });
  const netlist = updateTopologyAndNetlist();
  const busNode = APP.nodeMap['100,-40'];
  const ckt = buildCircuitElementsFromSchematic();
  return { netlist, busNode, ckt };
}

test('ELOAD_CSV está registrada justo debajo de ELOAD en Control y detectHeaderUnit soporta W y Ω', () => {
  const keys = Object.keys(COMPONENT_DEFS);
  assert.equal(COMPONENT_DEFS.ELOAD_CSV.category, 'Control');
  assert.equal(keys.indexOf('ELOAD_CSV'), keys.indexOf('ELOAD') + 1);

  assert.equal(detectHeaderUnit('P_load in mW', 'value').mult, 1e-3);
  assert.equal(detectHeaderUnit('P_load in mW', 'value').quantity, 'W');
  assert.equal(detectHeaderUnit('Power (W)', 'value').mult, 1);
  assert.equal(detectHeaderUnit('R_var (kOhm)', 'value').mult, 1e3);
  assert.equal(detectHeaderUnit('R_var (kOhm)', 'value').quantity, 'Ω');
  assert.equal(detectHeaderUnit('R_var in Ω', 'value').mult, 1);
});

test('ELOAD_CSV modo CSV_CC: perfil temporal I(t) con caída de bus, disipación P(LD1) y corte pasivo a 0V', () => {
  // Perfil de consumo MCU: 100mA -> 1000mA en 2ms -> 500mA en 4ms
  const csv = [
    'in ms,I_mcu in mA',
    '0.0,100',
    '2.0,1000',
    '4.0,500'
  ].join('\n');

  const { netlist, busNode, ckt } = buildSupplyWithEloadCsv({
    supplyProps: { wave: 'DC', dc: '10' },
    rSer: '1',
    eloadProps: { mode: 'CSV_CC', csvRaw: csv }
  });
  assert.match(netlist, /ELOAD_CSV\s+LD1.*MODE=CSV_CC/);

  const res = runCircuitAnalysis(ckt, { simType: 'TRAN', tranStep: '100u', tranStop: '4m' });
  const vBus = res.simResult.traces[busNode];
  const iLd = res.simResult.traces['I(LD1)'];
  const pLd = res.simResult.traces['P(LD1)'];
  const mid = Math.floor((vBus.length - 1) / 2);
  const last = vBus.length - 1;

  // t=0: I=0.1A => Vbus=9.9V, P=0.99W
  assert.ok(Math.abs(iLd[0] - 0.1) < 0.01);
  assert.ok(Math.abs(vBus[0] - 9.9) < 0.02);
  assert.ok(Math.abs(pLd[0] - 0.99) < 0.05);

  // t=2ms: I=1.0A => Vbus=9.0V, P=9.0W
  assert.ok(Math.abs(iLd[mid] - 1.0) < 0.05);
  assert.ok(Math.abs(vBus[mid] - 9.0) < 0.08);
  assert.ok(Math.abs(pLd[mid] - 9.0) < 0.3);

  // t=4ms: I=0.5A => Vbus=9.5V, P=4.75W
  assert.ok(Math.abs(iLd[last] - 0.5) < 0.02);
  assert.ok(Math.abs(vBus[last] - 9.5) < 0.05);

  // Seguridad pasiva: si la alimentación es 0V, la carga NO drena corriente ni genera tensión negativa
  const off = buildSupplyWithEloadCsv({
    supplyProps: { wave: 'DC', dc: '0' },
    rSer: '10',
    eloadProps: { mode: 'CSV_CC', csvRaw: csv }
  });
  const resOff = runCircuitAnalysis(off.ckt, { simType: 'TRAN', tranStep: '200u', tranStop: '4m' });
  const vOff = resOff.simResult.traces[off.busNode];
  const iOff = resOff.simResult.traces['I(LD1)'];
  for (let k = 0; k < vOff.length; k++) {
    assert.ok(Math.abs(vOff[k]) < 1e-4, `Con V1=0V el bus debe mantenerse en ~0V (fue ${vOff[k]})`);
    assert.ok(Math.abs(iOff[k]) < 1e-4, `Con V1=0V la carga pasiva no debe forzar corriente (fue ${iOff[k]})`);
  }
});

test('ELOAD_CSV modos CSV_CP (potencia dinámica) y CSV_CR (resistencia variable)', () => {
  // 1) Potencia dinámica P(t): 2W -> 5W sobre 10V ideal (Rser=0.001) => I = 0.2A -> 0.5A
  const csvP = 'in ms,P_load in W\n0,2\n2,5\n';
  const cp = buildSupplyWithEloadCsv({
    supplyProps: { wave: 'DC', dc: '10' },
    rSer: '1m',
    eloadProps: { mode: 'CSV_CP', csvRaw: csvP }
  });
  const resCp = runCircuitAnalysis(cp.ckt, { simType: 'TRAN', tranStep: '100u', tranStop: '2m' });
  const iCp = resCp.simResult.traces['I(LD1)'];
  const pCp = resCp.simResult.traces['P(LD1)'];
  assert.ok(Math.abs(iCp[0] - 0.2) < 0.01);
  assert.ok(Math.abs(pCp[pCp.length - 1] - 5.0) < 0.1);

  // 2) Resistencia variable R(t): 100Ω -> 10Ω sobre 10V (Rser=1m) => I = 0.1A -> 1.0A
  const csvR = 'in ms,R_load in Ohm\n0,100\n2,10\n';
  const cr = buildSupplyWithEloadCsv({
    supplyProps: { wave: 'DC', dc: '10' },
    rSer: '1m',
    eloadProps: { mode: 'CSV_CR', csvRaw: csvR }
  });
  const resCr = runCircuitAnalysis(cr.ckt, { simType: 'TRAN', tranStep: '100u', tranStop: '2m' });
  const iCr = resCr.simResult.traces['I(LD1)'];
  assert.ok(Math.abs(iCr[0] - 0.1) < 0.005);
  assert.ok(Math.abs(iCr[iCr.length - 1] - 1.0) < 0.02);
});

test('ELOAD_CSV modo CSV_IV: curva estática no lineal V -> I(V) en barrido .DC', () => {
  // Curva I(V) tipo LED/diodo suave en mA:
  // 0V -> 0mA, 2V -> 10mA, 4V -> 100mA, 6V -> 300mA
  const csvIv = [
    'V in V,I_load in mA',
    '0,0',
    '2,10',
    '4,100',
    '6,300'
  ].join('\n');

  const iv = buildCsvIvCurve({ csvRaw: csvIv, csvScale: '1', csvOffset: '0' });
  assert.equal(iv.hasData, true);
  assert.equal(iv.meta.pointCount, 4);

  const { ckt } = buildSupplyWithEloadCsv({
    supplyProps: { wave: 'DC', dc: '0' },
    rSer: '1m',
    eloadProps: { mode: 'CSV_IV', csvRaw: csvIv }
  });

  const resDc = runCircuitAnalysis(ckt, {
    simType: 'DC',
    dcSource: 'V1',
    dcStart: '0',
    dcStop: '6',
    dcStep: '1'
  });

  const xV = resDc.simResult.xAxis;
  const iDc = resDc.simResult.traces['I(LD1)'];
  const atV = (vTarget) => {
    const idx = xV.findIndex(v => Math.abs(v - vTarget) < 1e-6);
    assert.ok(idx >= 0, `Falta punto DC en ${vTarget}V`);
    return iDc[idx];
  };

  assert.ok(Math.abs(atV(0) - 0) < 1e-4);
  assert.ok(Math.abs(atV(2) - 0.010) < 0.001);
  assert.ok(Math.abs(atV(3) - 0.055) < 0.002); // Interpolación lineal entre (2V,10mA) y (4V,100mA)
  assert.ok(Math.abs(atV(4) - 0.100) < 0.002);
  assert.ok(Math.abs(atV(6) - 0.300) < 0.005);
});

test('Share Link omite csvRaw en ELOAD_CSV y avisa, mientras JSON conserva los datos completos', async () => {
  const csv = 'in ms,I in mA\n0,10\n1,200\n2,50\n';
  const components = [
    {
      id: 'ld1', type: 'ELOAD_CSV', name: 'LD1', x: 0, y: 0, rotation: 0,
      props: { mode: 'CSV_CC', csvFile: 'consumo_mcu.csv', csvRaw: csv, csvScale: '1', csvOffset: '0' }
    }
  ];

  const payload = buildSharePayload({
    view: 'split',
    sim: { simType: 'TRAN', tranStop: '2m' },
    components,
    wires: [],
    probes: []
  });

  assert.equal(components[0].props.csvRaw, csv);
  assert.equal(payload.components[0].props.csvRaw, undefined);
  assert.equal(payload.components[0].props.csvOmittedInShare, true);
  assert.equal(payload.components[0].props.csvFile, 'consumo_mcu.csv');

  const decoded = await decodeSharePayload(await encodeSharePayload(payload));
  const info = findCsvSourcesInComponents(decoded.components);
  assert.equal(info.total, 1);
  assert.equal(info.missingData, 1);
  assert.equal(info.list[0].type, 'ELOAD_CSV');
  assert.equal(info.list[0].csvFile, 'consumo_mcu.csv');

  const jsonRoundtrip = JSON.parse(JSON.stringify({ app: 'WebSPICE Lab', components }));
  assert.equal(jsonRoundtrip.components[0].props.csvRaw, csv);
});
