import test from 'node:test';
import assert from 'node:assert/strict';
import { formatScopeTracesSummary } from '../js/scope.js';

test('formatScopeTracesSummary maneja ausencia de simulación o de sondas visibles', () => {
  assert.match(formatScopeTracesSummary(null, []), /Ejecuta una simulación/);
  assert.match(
    formatScopeTracesSummary({ type: 'TRAN', xAxis: [0, 1e-3], xUnit: 's', traces: { N001: [0, 5] } }, []),
    /Sin sondas visibles/
  );
  assert.match(
    formatScopeTracesSummary(
      { type: 'TRAN', xAxis: [0, 1e-3], xUnit: 's', traces: { N001: [0, 5] } },
      [{ id: 'p1', nodeName: 'N001', kind: 'V', visible: false }]
    ),
    /Sin sondas visibles/
  );
});

test('formatScopeTracesSummary genera descripción completa para TRAN con V, I, T y cursores', () => {
  const simResult = {
    type: 'TRAN',
    xAxis: [0, 1e-3, 2e-3, 3e-3, 4e-3],
    xUnit: 's',
    traces: {
      'I(RT1)': [0, 1.8, 1.2, 0.6, 0.5],
      'T(RT1)': [27.0, 30.0, 34.0, 36.5, 37.5],
      N002: [10, 10, 10, 10, 10]
    }
  };
  const probes = [
    { id: 'p1', traceKey: 'I(RT1)', nodeName: 'RT1', kind: 'I', unit: 'A', label: 'I(RT1)', visible: true },
    { id: 'p2', traceKey: 'T(RT1)', nodeName: 'RT1', kind: 'T', unit: '°C', label: 'T(RT1)', visible: true },
    { id: 'p3', traceKey: 'N002', nodeName: 'N002', kind: 'V', unit: 'V', label: 'V_Bus', visible: true }
  ];

  const text = formatScopeTracesSummary(
    simResult,
    probes,
    { xStartFrac: 0, xEndFrac: 1, cursor1: 0.25, cursor2: 0.75 },
    true
  );

  assert.match(text, /=== Valores de Trazas \(\.TRAN\) ===/);
  assert.match(text, /Tiempo: 0 s -> 4\.000m s \(5 ptos\)/);
  assert.match(text, /Cursores: C1=1\.000m s \| C2=3\.000m s \| ΔX=2\.000m s \| Freq: 500\.00 Hz/);
  assert.match(text, /• I\(RT1\):/);
  assert.match(text, /Ini: 0 A \| Fin: 500\.000m A/);
  assert.match(text, /Min: 0 A \| Max: 1\.800 A \| Δpp: 1\.800 A/);
  assert.match(text, /C1: 1\.800 A \| C2: 600\.000m A \| ΔY: -1\.200 A/);
  assert.match(text, /• T\(RT1\):/);
  assert.match(text, /Ini: 27\.00 °C \| Fin: 37\.50 °C/);
  assert.match(text, /• V_Bus \[V\(N002\)\]:/);
  assert.match(text, /RMS: 10\.000 V \| Avg: 10\.000 V/);
});

test('formatScopeTracesSummary genera descripción para AC y OP', () => {
  const acSim = {
    type: 'AC',
    xAxis: [10, 100, 1000],
    xUnit: 'Hz',
    traces: { N002: [0, -3.01, -20.0] },
    phases: { N002: [0, -45.0, -84.3] }
  };
  const acProbes = [{ id: 'p1', nodeName: 'N002', kind: 'V', unit: 'V', label: 'V(N002)', visible: true }];
  const acText = formatScopeTracesSummary(acSim, acProbes, { xStartFrac: 0, xEndFrac: 1, cursor1: 0, cursor2: 1 }, true);
  assert.match(acText, /=== Valores de Trazas \(\.AC\) ===/);
  assert.match(acText, /Ini: 0\.00 dB \(0\.0°\) \| Fin: -20\.00 dB \(-84\.3°\)/);
  assert.match(acText, /ΔY: -20\.00 dB/);

  const opSim = {
    type: 'OP',
    xAxis: [0, 1],
    xUnit: '',
    traces: { N001: [12, 12] }
  };
  const opText = formatScopeTracesSummary(opSim, [{ id: 'p1', nodeName: 'N001', kind: 'V', unit: 'V', label: 'V(N001)', visible: true }]);
  assert.match(opText, /=== Valores de Trazas \(\.OP\) ===/);
  assert.match(opText, /• V\(N001\): 12\.000 V/);
});

test('formatScopeTracesSummary actualiza valores según posición de hoverFrac y conserva lastHoverFrac al salir del canvas', () => {
  const simResult = {
    type: 'TRAN',
    xAxis: [0, 10e-3, 20e-3, 30e-3, 40e-3],
    xUnit: 's',
    traces: {
      'I(RT1)': [0, 1.5, 0.9, 0.5, 0.45],
      'T(RT1)': [27.0, 29.5, 33.1, 36.2, 37.4],
      N002: [10, 10, 10, 10, 10]
    }
  };
  const probes = [
    { id: 'p1', traceKey: 'I(RT1)', nodeName: 'RT1', kind: 'I', unit: 'A', label: 'I(RT1)', visible: true },
    { id: 'p2', traceKey: 'T(RT1)', nodeName: 'RT1', kind: 'T', unit: '°C', label: 'T(RT1)', visible: true },
    { id: 'p3', traceKey: 'N002', nodeName: 'N002', kind: 'V', unit: 'V', label: 'V(N002)', visible: true }
  ];

  // Cursor moviéndose en el osciloscopio (frac = 0.75 -> idx = 3 -> t = 30.000m s)
  const liveText = formatScopeTracesSummary(simResult, probes, {
    xStartFrac: 0,
    xEndFrac: 1,
    hoverFrac: 0.75,
    lastHoverFrac: 0.75
  });
  assert.match(liveText, /=== Cursor en Osciloscopio \(t: 30\.000m s\) ===/);
  assert.match(liveText, /• I\(RT1\): 500\.000m A/);
  assert.match(liveText, /• T\(RT1\): 36\.20 °C/);
  assert.match(liveText, /• V\(N002\): 10\.000 V/);

  // Al salir el ratón del canvas para pulsar Copiar (hoverFrac = null, lastHoverFrac = 0.5 -> t = 20.000m s)
  const retainedText = formatScopeTracesSummary(simResult, probes, {
    xStartFrac: 0,
    xEndFrac: 1,
    hoverFrac: null,
    lastHoverFrac: 0.5
  });
  assert.match(retainedText, /=== Cursor en Osciloscopio \(t: 20\.000m s\) ===/);
  assert.match(retainedText, /• I\(RT1\): 900\.000m A/);
  assert.match(retainedText, /• T\(RT1\): 33\.10 °C/);
});
