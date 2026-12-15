import test from 'node:test';
import assert from 'node:assert/strict';

import { parseNetlistTextToCircuit } from '../js/spice-parser.js';
import { runCircuitAnalysis } from '../js/solver.js';
import { formatSpiceCompact } from '../js/component-studio-math.js';
import {
  snapToCommercialSeries,
  extractProbeMetric,
  optimizeComponentValue
} from '../js/optimizer.js';

function simulateNetlist(netlistText, overrideConfig = {}) {
  const parsed = parseNetlistTextToCircuit(netlistText);
  const cfg = {
    simType: parsed.simDirective?.type || 'OP',
    ambientTempC: parsed.ambientTemp ?? 27,
    ...(parsed.simDirective?.type === 'TRAN'
      ? { tranStep: parsed.simDirective.step, tranStop: parsed.simDirective.stop, uic: parsed.simDirective.uic }
      : {}),
    ...(parsed.simDirective?.type === 'AC'
      ? { acPoints: parsed.simDirective.points, acStart: parsed.simDirective.start, acStop: parsed.simDirective.stop }
      : {}),
    ...(parsed.simDirective?.type === 'DC'
      ? { dcSource: parsed.simDirective.source, dcStart: parsed.simDirective.start, dcStop: parsed.simDirective.stop, dcStep: parsed.simDirective.step }
      : {}),
    ...overrideConfig
  };
  return runCircuitAnalysis(parsed.circuit, cfg);
}

test('Series comerciales E12 / E24 / E96 redondean en escala logarítmica correctamente', () => {
  assert.equal(snapToCommercialSeries(4840, 'E12'), 4700);
  assert.equal(snapToCommercialSeries(4840, 'E24'), 4700);
  assert.equal(snapToCommercialSeries(4840, 'E96'), 4870);

  assert.equal(snapToCommercialSeries(1.59e-7, 'E12'), 1.5e-7);
  assert.equal(snapToCommercialSeries(1.59e-7, 'E24'), 1.6e-7);
  assert.equal(snapToCommercialSeries(1.59e-7, 'E96'), 1.58e-7);
});

test('Goal-Seek .OP: Divisor resistivo calcula R2 exacto y comerciales para V(out) = 3.30 V', () => {
  // Vin = 5 V, R1 = 1k => R2 = 1k * 3.3 / 1.7 = 1941.176 Ohm
  const res = optimizeComponentValue({
    evaluateVal: r2 => {
      const { simResult } = simulateNetlist(`
* Divisor
Vin in 0 DC 5
R1 in out 1k
R2 out 0 ${formatSpiceCompact(r2)}
.OP
.END
      `);
      return extractProbeMetric(simResult, 'out', 'op');
    },
    targetValue: 3.3,
    minVal: 100,
    maxVal: 100e3,
    useCommercialSeries: true
  });

  assert.equal(res.reachable, true);
  assert.ok(Math.abs(res.exactVal - 1941.18) < 5, `R2 esperado ~1941.2, obtenido ${res.exactVal}`);
  assert.ok(Math.abs(res.probeVal - 3.3) < 0.005, `V(out) esperado 3.3, obtenido ${res.probeVal}`);
  assert.equal(res.commercial.E12.value, 1800);
  assert.equal(res.commercial.E24.value, 2000);
  assert.equal(res.commercial.E96.value, 1960);
  assert.ok(res.commercial.E96.relErrorPct < 0.5, `E96 error ${res.commercial.E96.relErrorPct}%`);
});

test('Goal-Seek .OP no lineal: Resistencia limitadora R1 para I(LED) = 10 mA', () => {
  const res = optimizeComponentValue({
    evaluateVal: rVal => {
      const { simResult } = simulateNetlist(`
* LED 10mA
V1 vcc 0 DC 5
R1 vcc a ${formatSpiceCompact(rVal)}
D1 a 0 DLED
.MODEL DLED D(IS=1e-14 N=1.8 RS=2)
.OP
.END
      `);
      return extractProbeMetric(simResult, 'I(R1)', 'op');
    },
    targetValue: 0.01,
    minVal: 10,
    maxVal: 10e3,
    useCommercialSeries: true
  });

  assert.equal(res.reachable, true);
  assert.ok(Math.abs(res.probeVal - 0.01) < 1e-4, `I(R1) esperado 10mA, obtenido ${res.probeVal}`);
  assert.ok(res.exactVal > 300 && res.exactVal < 450, `R1 razonable ~370 Ohm, obtenido ${res.exactVal}`);
});

test('Goal-Seek .TRAN: Condensador Cfilt para rizado Vpp = 0.40 V en rectificador', () => {
  const res = optimizeComponentValue({
    evaluateVal: cVal => {
      const { simResult } = simulateNetlist(`
* Rectificador con condicion inicial estacionaria
Vac in 0 SIN(0 10 60)
D1 in out DMOD
Cfilt out 0 ${formatSpiceCompact(cVal)} IC=9.25
Rload out 0 1k
.MODEL DMOD D(IS=1e-12 N=1.1 RS=0.1)
.IC V(out)=9.25
.TRAN 250u 34m UIC
.END
      `);
      return extractProbeMetric(simResult, 'out', 'vpp');
    },
    targetValue: 0.4,
    minVal: 10e-6,
    maxVal: 1000e-6,
    useCommercialSeries: true
  });

  assert.equal(res.reachable, true);
  assert.ok(Math.abs(res.probeVal - 0.4) < 0.02, `Vpp esperado ~0.4V, obtenido ${res.probeVal}`);
  assert.ok(res.exactVal > 100e-6 && res.exactVal < 600e-6, `Cfilt esperado ~300uF, obtenido ${res.exactVal}`);
});

test('Goal-Seek .AC: Frecuencia de corte -3.01 dB a 1 kHz ajustando C1', () => {
  // fc = 1/(2*pi*R*C) => C = 1/(2*pi*1000*1000) = 159.155 nF
  const res = optimizeComponentValue({
    evaluateVal: cVal => {
      const { simResult } = simulateNetlist(`
* Filtro RC
Vin in 0 AC 1
R1 in out 1k
C1 out 0 ${formatSpiceCompact(cVal)}
.AC DEC 20 10 100k
.END
      `);
      return extractProbeMetric(simResult, 'out', 'ac_db', 1000);
    },
    targetValue: -3.0103,
    minVal: 1e-9,
    maxVal: 10e-6,
    useCommercialSeries: true
  });

  assert.equal(res.reachable, true);
  assert.ok(Math.abs(res.exactVal - 159.155e-9) < 3e-9, `C1 esperado ~159.2nF, obtenido ${res.exactVal}`);
  assert.equal(res.commercial.E24.value, 1.6e-7);
});

test('Goal-Seek detecta objetivo inalcanzable cuando el OpAmp LM358 satura en VOH', () => {
  // Vcc = 5 V => VOH = 3.5 V max. Pedir 4.8 V con Vin = 1 V saturará el LM358 en ~3.5 V.
  const res = optimizeComponentValue({
    evaluateVal: rf => {
      const { simResult } = simulateNetlist(`
* LM358 saturado
Vcc vcc 0 DC 5
Vin vp 0 DC 1
Rg vn 0 1k
Rf vn out ${formatSpiceCompact(rf)}
U1 vp vn vcc 0 out LM358
Rload out 0 10k
.MODEL LM358 OPAMP5(GAIN=100k VOHDROP=1.5 VOLDROP=0.02 VCMMAXDROP=1.5)
.OP
.END
      `);
      return extractProbeMetric(simResult, 'out', 'op');
    },
    targetValue: 4.8,
    minVal: 1e3,
    maxVal: 100e3,
    useCommercialSeries: false
  });

  assert.equal(res.reachable, false);
  assert.ok(res.probeVal > 3.3 && res.probeVal < 3.6, `Debe acercarse al rail VOH ~3.5V, obtenido ${res.probeVal}`);
});
