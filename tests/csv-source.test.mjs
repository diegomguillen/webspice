import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { APP } from '../js/state.js';
import { COMPONENT_DEFS } from '../js/components.js';
import {
  detectHeaderUnit,
  parseOscilloscopeCsv,
  buildCsvWaveform,
  evalPwlTypedAtTime
} from '../js/csv-source.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';
import {
  buildSharePayload,
  encodeSharePayload,
  decodeSharePayload,
  findCsvSourcesInComponents
} from '../js/share-link.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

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

test('detectHeaderUnit reconoce unidades de tiempo, tensión y corriente en cabeceras CSV', () => {
  assert.deepEqual(detectHeaderUnit('in s', 'time'), { mult: 1, unit: 's', detected: true });
  assert.deepEqual(detectHeaderUnit('Time (ms)', 'time'), { mult: 1e-3, unit: 'ms', detected: true });
  assert.deepEqual(detectHeaderUnit('t [us]', 'time'), { mult: 1e-6, unit: 'µs', detected: true });
  assert.deepEqual(detectHeaderUnit('t in µs', 'time'), { mult: 1e-6, unit: 'µs', detected: true });

  assert.equal(detectHeaderUnit('CH1 in V', 'value').mult, 1);
  assert.equal(detectHeaderUnit('CH1 in V', 'value').quantity, 'V');
  assert.equal(detectHeaderUnit('CH2 in mV', 'value').mult, 1e-3);
  assert.equal(detectHeaderUnit('I_sense in A', 'value').mult, 1);
  assert.equal(detectHeaderUnit('I_sense in A', 'value').quantity, 'A');
  assert.equal(detectHeaderUnit('CH3 (mA)', 'value').mult, 1e-3);
  assert.equal(detectHeaderUnit('CH3 (mA)', 'value').quantity, 'A');
  assert.equal(detectHeaderUnit('I_leak [uA]', 'value').mult, 1e-6);
});

test('COMPONENT_DEFS incluye VCSV e ICSV dedicados en la categoría Fuentes', () => {
  assert.equal(COMPONENT_DEFS.VCSV.category, 'Fuentes');
  assert.equal(COMPONENT_DEFS.ICSV.category, 'Fuentes');
  assert.equal(COMPONENT_DEFS.VCSV.defaultProps.csvTimeMode, 'shift_zero');
  assert.equal(COMPONENT_DEFS.VCSV.defaultProps.csvScale, '1');
  assert.equal(COMPONENT_DEFS.VCSV.defaultProps.csvOffset, '0');
  assert.equal(COMPONENT_DEFS.ICSV.defaultProps.csvScale, '1');
  assert.equal(COMPONENT_DEFS.ICSV.defaultProps.csvOffset, '0');
});

test('parseOscilloscopeCsv y buildCsvWaveform procesan mclr.csv y vcap.csv reales (60k pts) en los 3 modos temporales', () => {
  const mclrPath = path.join(rootDir, 'mclr.csv');
  const vcapPath = path.join(rootDir, 'vcap.csv');
  if (!fs.existsSync(mclrPath) || !fs.existsSync(vcapPath)) {
    return;
  }

  const mclrRaw = fs.readFileSync(mclrPath, 'utf8');
  const parsed = parseOscilloscopeCsv(mclrRaw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rowCount, 60000);
  assert.equal(parsed.timeUnit, 's');
  assert.equal(parsed.channels.length, 1);
  assert.equal(parsed.channels[0].name, 'CH1 in V');
  assert.equal(parsed.channels[0].unit, 'V');

  // 1) Modo por defecto: Desplazar inicio a t = 0
  const wfShift = buildCsvWaveform({ csvRaw: mclrRaw, csvTimeMode: 'shift_zero', csvScale: '1', csvOffset: '0' });
  assert.equal(wfShift.hasData, true);
  assert.equal(wfShift.meta.pointCount, 60000);
  assert.ok(Math.abs(wfShift.meta.tStart - 0) < 1e-12);
  assert.ok(Math.abs(wfShift.meta.duration - 0.0119998) < 1e-6);
  assert.ok(wfShift.meta.maxVal > 3.2 && wfShift.meta.maxVal < 3.4);

  // 2) Modo desde trigger (t >= 0)
  const wfTrig = buildCsvWaveform({ csvRaw: mclrRaw, csvTimeMode: 'from_trigger', csvScale: '1', csvOffset: '0' });
  assert.equal(wfTrig.hasData, true);
  assert.ok(Math.abs(wfTrig.meta.tStart - 0) < 1e-12);
  assert.ok(wfTrig.meta.pointCount < 60000 && wfTrig.meta.pointCount >= 29999);
  assert.ok(Math.abs(wfTrig.meta.tEnd - 0.0059998) < 1e-6);

  // 3) Modo tiempo original
  const wfOrig = buildCsvWaveform({ csvRaw: mclrRaw, csvTimeMode: 'original', csvScale: '1', csvOffset: '0' });
  assert.ok(Math.abs(wfOrig.meta.tStart - (-0.006)) < 1e-9);
  assert.ok(Math.abs(wfOrig.meta.tEnd - 0.0059998) < 1e-6);

  // vcap.csv
  const vcapRaw = fs.readFileSync(vcapPath, 'utf8');
  const wfVcap = buildCsvWaveform({ csvRaw: vcapRaw, csvTimeMode: 'shift_zero', csvScale: '1', csvOffset: '0' });
  assert.equal(wfVcap.hasData, true);
  assert.equal(wfVcap.meta.pointCount, 60000);
  assert.equal(wfVcap.selectedChannel, 'CH2 in V');
});

test('buildCsvWaveform soporta unidades ms/mA, delimitador ";", escala, offset, retardo y modos fin de señal', () => {
  const csvEuro = [
    'Tiempo (ms);I_ch1 in mA;CH2 in V',
    '-1,0;0,0;0,0',
    '0,0;100,0;1,0',
    '1,0;200,0;2,0'
  ].join('\n');

  const wf = buildCsvWaveform({
    csvRaw: csvEuro,
    csvChannel: 'I_ch1 in mA',
    csvTimeMode: 'shift_zero',
    csvScale: '2',
    csvOffset: '0.05',
    csvDelay: '0.5m',
    csvEndMode: 'repeat'
  });

  assert.equal(wf.hasData, true);
  assert.equal(wf.channels.length, 2);
  assert.ok(Math.abs(wf.meta.tStart - 0.5e-3) < 1e-12);
  assert.ok(Math.abs(wf.meta.tEnd - 2.5e-3) < 1e-12);
  // En t = 0.5ms -> 0mA * 2 + 0.05 = 0.05 A
  assert.ok(Math.abs(evalPwlTypedAtTime(wf.times, wf.values, 0.5e-3, 'repeat') - 0.05) < 1e-9);
  // En t = 1.5ms -> 100mA (=0.1A) * 2 + 0.05 = 0.25 A
  assert.ok(Math.abs(evalPwlTypedAtTime(wf.times, wf.values, 1.5e-3, 'repeat') - 0.25) < 1e-9);
  // En t = 3.5ms (repetición tras periodo 2ms) -> vuelve a t=1.5ms => 0.25 A
  assert.ok(Math.abs(evalPwlTypedAtTime(wf.times, wf.values, 3.5e-3, 'repeat') - 0.25) < 1e-9);
  // Modo zero fuera de rango devuelve 0
  assert.equal(evalPwlTypedAtTime(wf.times, wf.values, 3.5e-3, 'zero'), 0);
  // Modo hold mantiene el último valor (200mA * 2 + 0.05 = 0.45 A)
  assert.ok(Math.abs(evalPwlTypedAtTime(wf.times, wf.values, 3.5e-3, 'hold') - 0.45) < 1e-9);
});

test('Simulación .TRAN con VCSV (mclr.csv real 60k pts) y divisor resistivo 1:2', () => {
  const mclrPath = path.join(rootDir, 'mclr.csv');
  const csvRaw = fs.existsSync(mclrPath)
    ? fs.readFileSync(mclrPath, 'utf8')
    : 'in s,CH1 in V\n-0.006,0.02\n0.0,1.65\n0.006,3.26\n';

  const v1 = {
    id: 'v1', type: 'VCSV', name: 'V1', x: -120, y: 0, rotation: 0,
    props: {
      csvFile: 'mclr.csv',
      csvRaw,
      csvChannel: 'CH1 in V',
      csvTimeMode: 'shift_zero',
      csvScale: '1',
      csvOffset: '0',
      csvDelay: '0',
      csvEndMode: 'hold',
      acMag: '0',
      acPhase: '0'
    }
  };
  const r1 = { id: 'r1', type: 'R', name: 'R1', x: 0, y: -40, rotation: 0, props: { value: '1k' } };
  const r2 = { id: 'r2', type: 'R', name: 'R2', x: 100, y: 0, rotation: 90, props: { value: '1k' } };
  const g1 = { id: 'g1', type: 'GND', name: 'GND1', x: -120, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'g2', type: 'GND', name: 'GND2', x: 100, y: 60, rotation: 0, props: {} };

  // V1 pins: (-120, -40), (-120, 40)
  // R1 pins: (-40, -40), (40, -40)
  // R2 (rot 90) pins: (100, -40), (100, 40)
  const wires = [
    { id: 'w1', x1: -120, y1: -40, x2: -40, y2: -40 },
    { id: 'w2', x1: 40, y1: -40, x2: 100, y2: -40 },
    { id: 'w3', x1: -120, y1: 40, x2: -120, y2: 60 },
    { id: 'w4', x1: 100, y1: 40, x2: 100, y2: 60 }
  ];

  resetAppState({ components: [v1, r1, r2, g1, g2], wires });
  const netlist = updateTopologyAndNetlist();
  assert.match(netlist, /V1\s+N\d+\s+0\s+PWL\(/);
  assert.match(netlist, /FILE=mclr\.csv/);

  const nodeIn = APP.nodeMap['-120,-40'];
  const nodeOut = APP.nodeMap['100,-40'];
  assert.ok(nodeIn && nodeOut && nodeIn !== nodeOut);

  const ckt = buildCircuitElementsFromSchematic();
  const t0Ms = Date.now();
  const res = runCircuitAnalysis(ckt, {
    simType: 'TRAN',
    tranStep: '100u',
    tranStop: '12m'
  });
  const elapsedMs = Date.now() - t0Ms;
  assert.ok(elapsedMs < 2000, `La simulación con 60k muestras debe ser rápida (tardó ${elapsedMs}ms)`);

  const trIn = res.simResult.traces[nodeIn];
  const trOut = res.simResult.traces[nodeOut];
  assert.ok(trIn.length > 50);

  // Al inicio (t=0) mclr vale ~0.02V -> Vout ~0.01V; al final (~12ms) ~3.26V -> Vout ~1.63V
  assert.ok(Math.abs(trIn[0] - 0.02) < 0.02);
  assert.ok(Math.abs(trOut[0] - trIn[0] * 0.5) < 1e-4);
  const lastIdx = trIn.length - 1;
  assert.ok(Math.abs(trIn[lastIdx] - 3.26) < 0.05);
  assert.ok(Math.abs(trOut[lastIdx] - trIn[lastIdx] * 0.5) < 1e-4);
});

test('Simulación .TRAN con ICSV (sonda de corriente 10 A/V + offset) sobre carga de 10 Ω', () => {
  const probeCsv = [
    'in ms,CH1 in V',
    '-2.0,0.0',
    '0.0,0.5',
    '2.0,1.0'
  ].join('\n');

  // Escala 10 A/V + Offset 0.1 A:
  // t=0ms (desplazado): 0.0*10 + 0.1 = 0.1 A -> |V| sobre 10Ω = 1.0 V
  // t=2ms: 0.5*10 + 0.1 = 5.1 A -> |V| sobre 10Ω = 51.0 V
  // t=4ms: 1.0*10 + 0.1 = 10.1 A -> |V| sobre 10Ω = 101.0 V
  const i1 = {
    id: 'i1', type: 'ICSV', name: 'I1', x: -100, y: 0, rotation: 0,
    props: {
      csvFile: 'sonda_i.csv',
      csvRaw: probeCsv,
      csvChannel: 'CH1 in V',
      csvTimeMode: 'shift_zero',
      csvScale: '10',
      csvOffset: '0.1',
      csvDelay: '0',
      csvEndMode: 'hold',
      acMag: '0',
      acPhase: '0'
    }
  };
  const r1 = { id: 'r1', type: 'R', name: 'R1', x: 60, y: 0, rotation: 90, props: { value: '10' } };
  const g1 = { id: 'g1', type: 'GND', name: 'GND1', x: -100, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'g2', type: 'GND', name: 'GND2', x: 60, y: 60, rotation: 0, props: {} };

  const wires = [
    { id: 'w1', x1: -100, y1: -40, x2: 60, y2: -40 },
    { id: 'w2', x1: -100, y1: 40, x2: -100, y2: 60 },
    { id: 'w3', x1: 60, y1: 40, x2: 60, y2: 60 }
  ];

  resetAppState({ components: [i1, r1, g1, g2], wires });
  const netlist = updateTopologyAndNetlist();
  assert.match(netlist, /I1\s+N\d+\s+0\s+PWL\(/);

  const nodeTop = APP.nodeMap['60,-40'];
  const ckt = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(ckt, {
    simType: 'TRAN',
    tranStep: '100u',
    tranStop: '4m'
  });

  const vTop = res.simResult.traces[nodeTop];
  const iTrace = res.simResult.traces['I(I1)'];
  const midIdx = Math.floor((vTop.length - 1) / 2);
  const lastIdx = vTop.length - 1;

  assert.ok(Math.abs(Math.abs(vTop[0]) - 1.0) < 0.05);
  assert.ok(Math.abs(Math.abs(vTop[midIdx]) - 51.0) < 1.5);
  assert.ok(Math.abs(Math.abs(vTop[lastIdx]) - 101.0) < 0.5);
  assert.ok(Math.abs(iTrace[lastIdx] - 10.1) < 0.05);
});

test('Share Link omite csvRaw, mantiene metadatos y avisa, mientras JSON conserva el CSV completo', async () => {
  const bigCsv = 'in s,CH1 in V\n' + Array.from({ length: 2000 }, (_, i) => `${(i * 1e-6).toExponential(5)},${(Math.sin(i * 0.01) * 3.3).toFixed(4)}`).join('\n');

  const components = [
    {
      id: 'c1', type: 'VCSV', name: 'V_mclr', x: 0, y: 0, rotation: 0,
      props: {
        csvFile: 'mclr.csv',
        csvRaw: bigCsv,
        csvChannel: 'CH1 in V',
        csvTimeMode: 'shift_zero',
        csvScale: '1',
        csvOffset: '0',
        csvDelay: '0',
        csvEndMode: 'hold'
      }
    },
    { id: 'c2', type: 'R', name: 'R1', x: 80, y: 0, rotation: 0, props: { value: '1k' } }
  ];

  // 1) Enlace compartido: debe eliminar csvRaw y marcar csvOmittedInShare
  const sharePayload = buildSharePayload({
    view: 'split',
    sim: { simType: 'TRAN', tranStop: '12m' },
    components,
    wires: [],
    probes: [],
    title: 'Test CSV Share'
  });

  // El original NO se muta
  assert.equal(components[0].props.csvRaw, bigCsv);
  // En el payload compartido NO viaja csvRaw
  assert.equal(sharePayload.components[0].props.csvRaw, undefined);
  assert.equal(sharePayload.components[0].props.csvFile, 'mclr.csv');
  assert.equal(sharePayload.components[0].props.csvOmittedInShare, true);

  const token = await encodeSharePayload(sharePayload);
  assert.ok(token.length < 1000, `El token de enlace compartido debe ser compacto (fue ${token.length} chars)`);

  const decoded = await decodeSharePayload(token);
  const csvInfo = findCsvSourcesInComponents(decoded.components);
  assert.equal(csvInfo.total, 1);
  assert.equal(csvInfo.withData, 0);
  assert.equal(csvInfo.missingData, 1);
  assert.equal(csvInfo.list[0].csvFile, 'mclr.csv');
  assert.equal(csvInfo.list[0].omittedInShare, true);

  // 2) Exportación JSON completa: conserva 100% del csvRaw
  const jsonRoundtrip = JSON.parse(JSON.stringify({ app: 'WebSPICE Lab', components }));
  assert.equal(jsonRoundtrip.components[0].props.csvRaw, bigCsv);
  const wfAfterJson = buildCsvWaveform(jsonRoundtrip.components[0].props);
  assert.equal(wfAfterJson.hasData, true);
  assert.equal(wfAfterJson.meta.pointCount, 2000);
});
