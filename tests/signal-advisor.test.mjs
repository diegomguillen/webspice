import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCsvWaveform } from '../js/csv-source.js';
import {
  snapToE12,
  simulateFirstOrderRC,
  simulateSecondOrderRCRC,
  analyzeTransientSignal,
  formatSignalAdvisorReport
} from '../js/signal-advisor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('snapToE12 redondea a valores comerciales estándar E12', () => {
  assert.ok(Math.abs(snapToE12(46e-9) - 47e-9) < 1e-15);
  assert.ok(Math.abs(snapToE12(14.8e-9) - 15e-9) < 1e-15);
  assert.ok(Math.abs(snapToE12(21e-9) - 22e-9) < 1e-15);
  assert.ok(Math.abs(snapToE12(98e-9) - 100e-9) < 1e-15);
});

test('analyzeTransientSignal diagnostica rampa sintética con picos rápidos y recomienda filtros eficaces', () => {
  // Señal: 0V durante 4ms, rampa lineal 0V -> 5V en 1ms (tr 10%->90% = 0.8ms, f_sig ≈ 437 Hz), meseta 5V hasta 10ms
  // + picos estrechos de ±0.4V cada 250us
  const n = 2001;
  const tStop = 10e-3;
  const times = new Array(n);
  const values = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * tStop;
    times[i] = t;
    let v = 0;
    if (t >= 4e-3 && t <= 5e-3) v = 5 * ((t - 4e-3) / 1e-3);
    else if (t > 5e-3) v = 5;
    // Inyectar picos rápidos de 1 muestra cada 50 muestras
    if (i > 10 && i < n - 10 && i % 50 === 0) {
      v += (i % 100 === 0 ? 0.4 : -0.4);
    }
    values[i] = v;
  }

  const res = analyzeTransientSignal(times, values, { baseR: 1000, unit: 'V' });
  assert.equal(res.ok, true);
  assert.equal(res.signalKind, 'transition');
  assert.ok(Math.abs(res.levels.vLow - 0) < 0.05);
  assert.ok(Math.abs(res.levels.vHigh - 5) < 0.05);
  assert.ok(Math.abs(res.timing.riseTime - 0.8e-3) < 0.05e-3, `tr esperado ~0.8ms, obtenido ${res.timing.riseTime}`);
  assert.ok(res.timing.fSig > 380 && res.timing.fSig < 500, `fSig esperado ~437Hz, obtenido ${res.timing.fSig}`);
  assert.ok(res.noise.vppLow >= 0.7 && res.noise.vppHigh >= 0.7);
  assert.ok(res.noise.spikeCount >= 20);
  assert.equal(res.recommendations.length, 3);

  const rec = res.recommendations.find(r => r.id === 'recommended');
  const ord2 = res.recommendations.find(r => r.id === 'order2');
  assert.ok(rec.reductionFactor > 4, `El filtro recomendado debe reducir notablemente los picos (fue ${rec.reductionFactor}x)`);
  assert.ok(rec.riseTime < 0.95e-3, 'El filtro recomendado no debe deformar excesivamente la rampa');
  assert.ok(ord2.residualVpp < rec.residualVpp * 1.1);

  const report = formatSignalAdvisorReport('V(N001)', res);
  assert.match(report, /Subida \(10%→90%\)/);
  assert.match(report, /Ancho de banda útil estimado/);
  assert.match(report, /Filtros sugeridos/);
});

test('analyzeTransientSignal sobre vcap.csv real detecta tr ≈ 0.57ms, f_sig ≈ 610Hz y ruido 120-160mVpp', () => {
  const vcapPath = path.join(rootDir, 'vcap.csv');
  if (!fs.existsSync(vcapPath)) return;

  const raw = fs.readFileSync(vcapPath, 'utf8');
  const wf = buildCsvWaveform({ csvRaw: raw, csvTimeMode: 'shift_zero', csvScale: '1', csvOffset: '0' });
  assert.equal(wf.hasData, true);

  const res = analyzeTransientSignal(wf.times, wf.values, {
    baseR: 1000,
    unit: 'V',
    csvMinDt: wf.meta.dt
  });

  assert.equal(res.ok, true);
  assert.equal(res.signalKind, 'transition');
  assert.ok(res.timing.riseTime > 0.5e-3 && res.timing.riseTime < 0.65e-3);
  assert.ok(res.timing.fSig > 500 && res.timing.fSig < 750);
  assert.ok(res.noise.vppLow >= 0.10 && res.noise.vppLow <= 0.15);
  assert.ok(res.noise.vppHigh >= 0.12 && res.noise.vppHigh <= 0.20);
  assert.equal(res.stepHint, null);

  const rec = res.recommendations.find(r => r.id === 'recommended');
  assert.ok(rec.cFarad >= 33e-9 && rec.cFarad <= 68e-9, `C recomendado esperado ~47nF, obtenido ${rec.cFarad}`);
  assert.ok(rec.residualVpp < 0.025, `Ruido residual esperado <25mVpp, obtenido ${rec.residualVpp}`);
  assert.ok(rec.reductionFactor > 8);

  // Con paso de simulación grueso (10us vs 200ns del CSV) debe avisar con stepHint
  const coarseT = [];
  const coarseY = [];
  for (let i = 0; i < wf.times.length; i += 50) {
    coarseT.push(wf.times[i]);
    coarseY.push(wf.values[i]);
  }
  const coarseRes = analyzeTransientSignal(coarseT, coarseY, {
    baseR: 1000,
    unit: 'V',
    csvMinDt: wf.meta.dt
  });
  assert.equal(coarseRes.ok, true);
  assert.ok(coarseRes.stepHint && coarseRes.stepHint.includes('Tstep'));
});

test('analyzeTransientSignal detecta señal DC con rizado/ruido de alta frecuencia', () => {
  const n = 1000;
  const times = new Array(n);
  const values = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = i * 1e-6;
    times[i] = t;
    values[i] = 3.3 + 0.08 * Math.sin(2 * Math.PI * 100e3 * t);
  }

  const res = analyzeTransientSignal(times, values, { baseR: 1000, unit: 'V' });
  assert.equal(res.ok, true);
  assert.equal(res.signalKind, 'dc');
  assert.ok(Math.abs(res.levels.avg - 3.3) < 0.02);
  assert.ok(res.noise.vppWorst > 0.14);
  const rec = res.recommendations.find(r => r.id === 'recommended');
  assert.ok(rec.residualVpp < res.noise.vppWorst * 0.3);
});

test('simulateFirstOrderRC y simulateSecondOrderRCRC cumplen la respuesta escalón analítica', () => {
  const r = 1000;
  const c = 1e-6; // tau = 1ms (en 2.º orden RC-RC acoplado, tau_dom ≈ 2.618 ms)
  const n = 2001;
  const times = Float64Array.from({ length: n }, (_, i) => i * 1e-5); // 0..20ms, dt=10us
  const step = Float64Array.from({ length: n }, (_, i) => (i === 0 ? 0 : 1));

  const y1 = simulateFirstOrderRC(times, step, r, c);
  // En t = tau = 1ms (idx 100): 1 - e^-1 ≈ 0.6321
  assert.ok(Math.abs(y1[100] - (1 - Math.exp(-1))) < 0.01);
  assert.ok(Math.abs(y1[n - 1] - 1) < 0.001);

  const y2 = simulateSecondOrderRCRC(times, step, r, c);
  // 2.º orden debe ir más retardado en t = 1ms y converger a 1 en t = 20ms (~7.6 tau_dom)
  assert.ok(y2[100] < y1[100] && y2[100] > 0.15);
  assert.ok(Math.abs(y2[n - 1] - 1) < 0.002);
});
