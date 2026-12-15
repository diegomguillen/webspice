import test from 'node:test';
import assert from 'node:assert/strict';

import { parseSpiceLibraryText, parseNetlistTextToCircuit } from '../js/spice-parser.js';
import { getThermalVoltage } from '../js/state.js';
import { runCircuitAnalysis } from '../js/solver.js';
import {
  evalShockleyV,
  fitShockleyWeightedLM,
  fitReverseBreakdown,
  buildDiodeModelText,
  computeElectrolyticParams,
  computeTransformerParams
} from '../js/component-studio-math.js';

test('Component Studio: ajuste Shockley LM recupera IS, N y RS en curva sintética', () => {
  const isTrue = 2.5e-12;
  const nTrue = 1.65;
  const rsTrue = 0.45;
  const tempC = 25;
  const vt = getThermalVoltage(tempC);
  const currents = [1e-4, 5e-4, 1e-3, 3e-3, 1e-2, 3e-2, 0.1, 0.25];
  const pts = currents.map(I => ({ I, V: evalShockleyV(I, isTrue, nTrue, rsTrue, vt) }));

  const fit = fitShockleyWeightedLM(pts, tempC);
  assert.ok(fit !== null);
  assert.ok(fit.rmseV < 1e-3, `RMSE esperado < 1mV, obtenido ${(fit.rmseV * 1000).toFixed(3)}mV`);
  assert.ok(Math.abs(fit.N - nTrue) < 0.05, `N esperado ${nTrue}, obtenido ${fit.N}`);
  assert.ok(Math.abs(fit.RS - rsTrue) < 0.05, `RS esperado ${rsTrue}, obtenido ${fit.RS}`);
});

test('Component Studio: extracción de ruptura inversa Zener/TVS y generación .MODEL', () => {
  const revFit = fitReverseBreakdown([
    { V: -5.05, I: -0.5e-3 },
    { V: -5.10, I: -5e-3 },
    { V: -5.18, I: -20e-3 }
  ]);
  assert.ok(revFit !== null);
  assert.ok(Math.abs(revFit.bv - 5.10) < 0.01);
  assert.ok(Math.abs(revFit.ibv - 5e-3) < 1e-6);

  const nativeTvs = buildDiodeModelText({
    name: 'SMBJ15CA', subType: 'TVS', is: 1e-14, n: 1.2, rs: 0.08, bv: 15, ibv: 1e-3, dir: 'BI', externalLib: false
  });
  const { models } = parseSpiceLibraryText(nativeTvs);
  assert.equal(models.SMBJ15CA.type, 'TVS');
  assert.equal(models.SMBJ15CA.params.DIR, 'BI');
});

test('Component Studio: cálculo de condensador electrolítico y simulación .AC/.TRAN con ESR en solver', () => {
  const cap = computeElectrolyticParams({
    name: 'EL_100U_25V',
    cInput: '100u',
    tanDelta: 0.12,
    fTanInput: '120',
    iRippleInput: '0.5',
    tRatedC: 105,
    vRatedInput: '25'
  });
  const expectedEsr = 0.12 / (2 * Math.PI * 120 * 100e-6);
  assert.ok(Math.abs(cap.esr - expectedEsr) < 1e-6);
  assert.ok(Math.abs(cap.pMax - 0.25 * expectedEsr) < 1e-6);

  const { models } = parseSpiceLibraryText(cap.nativeModel);
  assert.equal(models.EL_100U_25V.type, 'C');

  // Divisor AC con R=10 Ohm y C=100u con ESR=10 Ohm: a alta frecuencia |V(out)/Vin| -> ESR/(R+ESR) = 0.5 (-6.02 dB)
  const netAC = `Vin in 0 AC 1\nR1 in out 10\nC1 out 0 100u ESR=10\n.AC DEC 10 1 100k\n.END`;
  const parsedAC = parseNetlistTextToCircuit(netAC);
  const resAC = runCircuitAnalysis(parsedAC.circuit, { simType: 'AC', acPoints: '10', acStart: '1', acStop: '100k' });
  const dbHigh = resAC.simResult.traces.out.at(-1);
  assert.ok(Math.abs(dbHigh - (-6.02)) < 0.1, `Esperado piso -6.02 dB por ESR, obtenido ${dbHigh.toFixed(2)} dB`);

  // Escalón .TRAN con R=10 Ohm y C=100u ESR=10 Ohm: en t=0+ el salto inicial es Vin * ESR/(R+ESR) = 5V
  const netTRAN = `Vin in 0 PULSE(0 10 0 1n 1n 5m 10m)\nR1 in out 10\nC1 out 0 100u ESR=10\n.TRAN 10u 2m\n.END`;
  const parsedTRAN = parseNetlistTextToCircuit(netTRAN);
  const resTRAN = runCircuitAnalysis(parsedTRAN.circuit, { simType: 'TRAN', tranStep: '10u', tranStop: '2m' });
  assert.equal(resTRAN.nonConvergedCount, 0);
  const vStep1 = resTRAN.simResult.traces.out[1];
  assert.ok(vStep1 > 4.9 && vStep1 < 5.3, `Esperado salto inicial ~5V por ESR, obtenido ${vStep1.toFixed(3)}V`);
});

test('Component Studio: cálculo de transformador desde Rp, Rs, |Zp|(f), tensiones y VA + simulación', () => {
  const xf = computeTransformerParams({
    name: 'XFMR_230_12_10VA',
    vpRms: 230,
    vsRms: 12,
    va: 10,
    rpInput: '45',
    rsInput: '0.25',
    zpInput: '3.5k',
    fTestInput: '50',
    coreType: 'laminated'
  });
  const expectedLp = Math.sqrt(3500 * 3500 - 45 * 45) / (2 * Math.PI * 50);
  const expectedN = 12 / 230;
  assert.ok(Math.abs(xf.lp - expectedLp) < 1e-4);
  assert.ok(Math.abs(xf.ls - expectedN * expectedN * expectedLp) < 1e-5);
  assert.equal(xf.k, 0.995);

  const { models } = parseSpiceLibraryText(xf.nativeModel);
  assert.equal(models.XFMR_230_12_10VA.type, 'XFMR');

  // Simular en vacío en TRAN para verificar relación de transformación
  const net = `Vp p1 0 SIN(0 325.27 50)\nRp p1 p2 ${xf.rp}\nL1 p2 0 ${xf.lp}\nL2 s1 0 ${xf.ls}\nK1 L1 L2 ${xf.k}\nRload s1 0 1k\n.TRAN 200u 40m\n.END`;
  const parsed = parseNetlistTextToCircuit(net);
  const sim = runCircuitAnalysis(parsed.circuit, { simType: 'TRAN', tranStep: '200u', tranStop: '40m' });
  assert.equal(sim.nonConvergedCount, 0);
  const vPeakSec = Math.max(...sim.simResult.traces.s1.map(Math.abs));
  const vRmsSec = vPeakSec / Math.SQRT2;
  assert.ok(Math.abs(vRmsSec - 12) < 0.8, `Esperado ~12 Vrms, obtenido ${vRmsSec.toFixed(2)} Vrms`);
});

test('Sonda térmica: RTHJA personalizado por encapsulado e inercia térmica TAUTH en .TRAN', () => {
  // 1. Mismo circuito (10V sobre 100 Ohm -> P = 1W) en SMD 0402 (RTHJA=350) vs TO-220+Disipador (RTHJA=15)
  const netHot = `V1 in 0 DC 10\nR1 in 0 100 RTHJA=350\n.OP\n.END`;
  const netCool = `V1 in 0 DC 10\nR1 in 0 100 RTHJA=15\n.OP\n.END`;
  const resHot = runCircuitAnalysis(parseNetlistTextToCircuit(netHot).circuit, { simType: 'OP', ambientTempC: 27 });
  const resCool = runCircuitAnalysis(parseNetlistTextToCircuit(netCool).circuit, { simType: 'OP', ambientTempC: 27 });
  assert.ok(Math.abs(resHot.simResult.traces['T(R1)'][0] - 377) < 0.5);
  assert.ok(Math.abs(resCool.simResult.traces['T(R1)'][0] - 42) < 0.5);

  // 2. Pulso corto de 10W (100V sobre 1k -> P=10W durante 1ms) con RTHJA=100 y TAUTH=0.1s (inercia térmica)
  // Sin inercia alcanzaría 27 + 10*100 = 1027C; con TAUTH=0.1s en 1ms sube ~ 10*100*(1 - e^-0.01) ~ 10C -> ~37C
  const netPulse = `V1 in 0 PULSE(0 100 100u 1u 1u 1m 10m)\nR1 in 0 1k RTHJA=100 TAUTH=0.1\n.TRAN 20u 2m\n.END`;
  const resPulse = runCircuitAnalysis(parseNetlistTextToCircuit(netPulse).circuit, { simType: 'TRAN', tranStep: '20u', tranStop: '2m', ambientTempC: 27 });
  const tMax = Math.max(...resPulse.simResult.traces['T(R1)']);
  assert.ok(tMax > 33 && tMax < 42, `Esperado ~37°C con inercia térmica 0.1s, obtenido ${tMax.toFixed(2)}°C`);
});
