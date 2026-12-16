import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateMathExpression,
  evaluateMathProbes,
  getAvailableSignalTokens
} from '../js/math-channel.js';
import { formatScopeTracesSummary } from '../js/scope.js';
import {
  buildSharePayload,
  encodeSharePayload,
  decodeSharePayload
} from '../js/share-link.js';

const baseSim = {
  type: 'TRAN',
  xAxis: [0, 1, 2, 3, 4],
  xUnit: 's',
  traces: {
    N001: [0, 2, 4, 6, 8],
    N002: [1, 1, 1, 1, 1],
    'I(R1)': [0, 1, 2, 3, 4],
    in: [-2, -1, 0, 1, 2]
  }
};

test('evaluateMathExpression evalúa aritmética, potencias, diferencial V(a,b), abs y sqrt', () => {
  const diff = evaluateMathExpression('V(N001) - V(N002)', baseSim);
  assert.equal(diff.error, null);
  assert.deepEqual(diff.values, [-1, 1, 3, 5, 7]);

  const diffSpice = evaluateMathExpression('V(N001, N002)', baseSim);
  assert.equal(diffSpice.error, null);
  assert.deepEqual(diffSpice.values, [-1, 1, 3, 5, 7]);

  const pwr = evaluateMathExpression('(V(N001) - V(N002)) * I(R1)', baseSim);
  assert.equal(pwr.error, null);
  assert.deepEqual(pwr.values, [0, 1, 6, 15, 28]);

  const powAbsSqrt = evaluateMathExpression('sqrt(abs(V(in))^2)', baseSim);
  assert.equal(powAbsSqrt.error, null);
  assert.deepEqual(powAbsSqrt.values, [2, 1, 0, 1, 2]);
});

test('evaluateMathExpression evalúa ddt, integ y avg sobre xAxis', () => {
  const ddtRes = evaluateMathExpression('ddt(V(N001))', baseSim);
  assert.equal(ddtRes.error, null);
  assert.deepEqual(ddtRes.values, [2, 2, 2, 2, 2]);

  const integRes = evaluateMathExpression('integ(V(N002))', baseSim);
  assert.equal(integRes.error, null);
  assert.deepEqual(integRes.values, [0, 1, 2, 3, 4]);

  const avgRes = evaluateMathExpression('avg(V(N001))', baseSim);
  assert.equal(avgRes.error, null);
  assert.deepEqual(avgRes.values, [0, 1, 2, 3, 4]);
});

test('evaluateMathProbes soporta alias de sondas, encadenamiento y detecta ciclos o errores', () => {
  const simCopy = {
    ...baseSim,
    traces: { ...baseSim.traces }
  };
  const probes = [
    { id: 'p1', kind: 'V', nodeName: 'N001', traceKey: 'N001', label: 'Vin_Alias', visible: true },
    { id: 'm1', kind: 'M', traceKey: 'MATH_1', label: 'Potencia', expr: 'Vin_Alias * I(R1)', unit: 'W', visible: true },
    { id: 'm2', kind: 'M', traceKey: 'MATH_2', label: 'Energia', expr: 'integ(Potencia)', unit: 'J', visible: true },
    { id: 'm3', kind: 'M', traceKey: 'MATH_3', label: 'CicloA', expr: 'CicloB + 1', unit: 'V', visible: true },
    { id: 'm4', kind: 'M', traceKey: 'MATH_4', label: 'CicloB', expr: 'CicloA + 1', unit: 'V', visible: true }
  ];

  evaluateMathProbes(simCopy, probes);
  assert.equal(probes[1]._mathError, null);
  assert.deepEqual(simCopy.traces.MATH_1, [0, 2, 8, 18, 32]);

  assert.equal(probes[2]._mathError, null);
  // Trapezoidal integral of [0, 2, 8, 18, 32] on dt=1: [0, 1, 6, 19, 44]
  assert.deepEqual(simCopy.traces.MATH_2, [0, 1, 6, 19, 44]);

  assert.match(probes[3]._mathError || '', /Referencia circular/);
  assert.equal(simCopy.traces.MATH_3, undefined);
});

test('getAvailableSignalTokens recopila nodos, sondas físicas y trazas simuladas sin canales Math', () => {
  const toks = getAvailableSignalTokens(
    { '0,0': '0', '20,0': 'N001', '40,0': 'N002' },
    [
      { id: 'p1', kind: 'I', traceKey: 'I(R1)', label: 'I(R1)' },
      { id: 'm1', kind: 'M', traceKey: 'MATH_1', label: 'Math1' }
    ],
    baseSim
  );
  assert.equal(toks.includes('I(R1)'), true);
  assert.equal(toks.includes('V(N001)'), true);
  assert.equal(toks.includes('V(N002)'), true);
  assert.equal(toks.some(t => t.includes('MATH_1')), false);
});

test('formatScopeTracesSummary integra canales Math, indicador Normalizado y roundtrip Altium', async () => {
  const simCopy = { ...baseSim, traces: { ...baseSim.traces } };
  const probes = [
    {
      id: 'm1',
      kind: 'M',
      traceKey: 'MATH_m1',
      label: 'PotenciaR1',
      expr: 'V(N001, N002) * I(R1)',
      unit: 'W',
      color: '#f472b6',
      visible: true
    },
    {
      id: 'm2',
      kind: 'M',
      traceKey: 'MATH_m2',
      label: 'BadMath',
      expr: 'V(NO_EXISTE)',
      unit: 'V',
      color: '#a78bfa',
      visible: true
    }
  ];

  const summary = formatScopeTracesSummary(simCopy, probes, { normalizePerChannel: true }, false);
  assert.match(summary, /\[Normalizado\]/);
  assert.match(summary, /• PotenciaR1 \[V\(N001, N002\) \* I\(R1\)\]:/);
  assert.match(summary, /Ini: 0 W \| Fin: 28\.000 W/);
  assert.match(summary, /• BadMath \[V\(NO_EXISTE\)\]: \[Error: Nodo no encontrado/);

  const payload = buildSharePayload({
    view: 'both',
    sim: { type: 'TRAN', tranStop: '4', tranStep: '1' },
    components: [],
    wires: [],
    probes,
    title: 'Math Test'
  });
  const token = await encodeSharePayload(payload);
  const decoded = await decodeSharePayload(token);
  assert.equal(decoded.probes[0].kind, 'M');
  assert.equal(decoded.probes[0].expr, 'V(N001, N002) * I(R1)');
  assert.equal(decoded.probes[0].unit, 'W');
});
