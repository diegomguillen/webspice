import test from 'node:test';
import assert from 'node:assert/strict';

import { parseSpiceLibraryText, parseNetlistTextToCircuit, applyModelToComponent } from '../js/spice-parser.js';
import { APP, getThermalVoltage } from '../js/state.js';
import { buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';
import {
  evalShockleyV,
  fitShockleyWeightedLM,
  convertDiodeIsToTnom,
  fitReverseBreakdown,
  buildDiodeModelText,
  computeElectrolyticParams,
  computeTransformerParams,
  detectSuspiciousLinearScale,
  computeMosfetKpFromRdson,
  fitMosfetTransfer,
  buildMosfetModelText,
  computeBjtIsFromPoint,
  convertBjtIsToTnom,
  fitBjtTransfer,
  buildBjtModelText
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

test('Component Studio: detector de escala potencialmente logarítmica en modo lineal', () => {
  // Caso típico MBR0520 / 1N4148: varias décadas (1mA a 10A, 10mA a 800mA) dejadas por error en Lineal
  const w1 = detectSuspiciousLinearScale(1e-3, 10, 'linear');
  assert.equal(w1.suspicious, true);
  assert.ok(Math.abs(w1.decades - 4) < 0.01);
  assert.equal(detectSuspiciousLinearScale(10e-3, 800e-3, 'linear').suspicious, true);

  // Si ya está en log, no dispara alerta
  assert.equal(detectSuspiciousLinearScale(1e-3, 10, 'log').suspicious, false);

  // Rango lineal normal desde 0, negativo, o eje típico de tensión 0.1..1.2V (12x) no dispara falsa alarma
  assert.equal(detectSuspiciousLinearScale(0, 30e-3, 'linear').suspicious, false);
  assert.equal(detectSuspiciousLinearScale(0.1, 1.2, 'linear').suspicious, false);
  assert.equal(detectSuspiciousLinearScale(1.3, 2.7, 'linear').suspicious, false);
  assert.equal(detectSuspiciousLinearScale(-5, 1, 'linear').suspicious, false);
});

test('Component Studio: ajuste MOSFET NMOS/PMOS, cálculo desde RDS(on) y verificación .DC en solver', () => {
  // 1. Cálculo rápido KP desde RDS(on): VTO=2V, RDS(on)=50mOhm @ VGS=10V -> KP = 1 / (0.05 * 8) = 2.5 A/V²
  const kpCalc = computeMosfetKpFromRdson(2.0, 0.05, 10.0);
  assert.ok(Math.abs(kpCalc - 2.5) < 1e-6);
  assert.equal(computeMosfetKpFromRdson(4.0, 0.05, 3.0), null);

  // 2. Ajuste de curva de transferencia sintética NMOS (VTO=2.2V, KP=1.6 A/V², LAMBDA=0.01, VDS=10V)
  const vtoTrue = 2.2, kpTrue = 1.6, lambdaTrue = 0.01, vdsTest = 10;
  const vgsSamples = [3.0, 4.0, 5.0, 6.0, 7.0];
  const pts = vgsSamples.map(vgs => ({
    vgs,
    id: 0.5 * kpTrue * Math.pow(vgs - vtoTrue, 2) * (1 + lambdaTrue * vdsTest)
  }));
  const fitN = fitMosfetTransfer(pts, { pol: 'NMOS', vdsTest, lambda: lambdaTrue });
  assert.ok(fitN !== null);
  assert.ok(Math.abs(fitN.vto - vtoTrue) < 0.05, `VTO esperado ${vtoTrue}, obtenido ${fitN.vto}`);
  assert.ok(Math.abs(fitN.kp - kpTrue) < 0.05, `KP esperado ${kpTrue}, obtenido ${fitN.kp}`);
  assert.ok(fitN.rmsErrPct < 1.0);

  // 3. Generación .MODEL y simulación .DC real en solver WebSPICE (NMOS)
  const modN = buildMosfetModelText({ name: 'IRFZ_TEST', pol: 'NMOS', vto: fitN.vto, kp: fitN.kp, lambda: lambdaTrue, rthJa: 62 });
  const parsedLibN = parseSpiceLibraryText(modN);
  assert.equal(parsedLibN.models.IRFZ_TEST.type, 'NMOS');

  const netN = `Vds d 0 DC 10\nVgs g 0 DC 0\nM1 d g 0 0 IRFZ_TEST W=1 L=1\n${modN}\n.DC Vgs 0 6 0.5\n.END`;
  const simN = runCircuitAnalysis(parseNetlistTextToCircuit(netN).circuit, {
    simType: 'DC', dcSource: 'Vgs', dcStart: '0', dcStop: '6', dcStep: '0.5', ambientTempC: 25
  });
  assert.equal(simN.nonConvergedCount, 0);
  const idAt5V = simN.simResult.traces['I(M1)'][simN.simResult.xAxis.findIndex(v => Math.abs(v - 5.0) < 1e-6)];
  const expectedId5 = 0.5 * kpTrue * Math.pow(5.0 - vtoTrue, 2) * (1 + lambdaTrue * 10);
  assert.ok(Math.abs(idAt5V - expectedId5) < 0.15, `Esperado ID@5V ≈ ${expectedId5.toFixed(2)}A, obtenido ${idAt5V.toFixed(2)}A`);

  // 4. Verificación PMOS con el esquema de polarización del banco de pruebas (Vds 0 d, Vgs 0 g)
  const modP = buildMosfetModelText({ name: 'PMOS_TEST', pol: 'PMOS', vto: -2.0, kp: 1.2, lambda: 0.01, rthJa: 62 });
  const netP = `Vds 0 d DC 10\nVgs 0 g DC 0\nM1 d g 0 0 PMOS_TEST W=1 L=1\n${modP}\n.DC Vgs 0 6 1\n.END`;
  const simP = runCircuitAnalysis(parseNetlistTextToCircuit(netP).circuit, {
    simType: 'DC', dcSource: 'Vgs', dcStart: '0', dcStop: '6', dcStep: '1', ambientTempC: 25
  });
  assert.equal(simP.nonConvergedCount, 0);
  const idPAt5 = Math.abs(simP.simResult.traces['I(M1)'][simP.simResult.xAxis.findIndex(v => Math.abs(v - 5.0) < 1e-6)]);
  const expectedIdP5 = 0.5 * 1.2 * Math.pow(5.0 - 2.0, 2) * (1 + 0.01 * 10);
  assert.ok(Math.abs(idPAt5 - expectedIdP5) < 0.05, `PMOS |ID|@5V esperado ${expectedIdP5.toFixed(2)}A, obtenido ${idPAt5.toFixed(2)}A`);
});

test('Component Studio: ajuste BJT NPN/PNP, cálculo rápido IS y verificación .DC en solver', () => {
  const tempC = 25;
  const vt = getThermalVoltage(tempC);
  const isTrue = 2.5e-14;

  // 1. Cálculo rápido IS(TNOM=27°C) desde un punto (VBE, IC) a 25°C
  const icRef = isTrue * (Math.exp(0.7 / vt) - 1);
  const isCalc = computeBjtIsFromPoint(0.7, icRef, tempC);
  const isTrueTnom = convertBjtIsToTnom(isTrue, tempC);
  assert.ok(Math.abs(isCalc - isTrueTnom) / isTrueTnom < 1e-4);

  // 2. Ajuste de curva IC(VBE) sobre 4 décadas
  const vbes = [0.50, 0.56, 0.62, 0.68, 0.74];
  const pts = vbes.map(vbe => ({ vbe, ic: isTrue * (Math.exp(vbe / vt) - 1) }));
  const fit = fitBjtTransfer(pts, tempC);
  assert.ok(fit !== null);
  assert.ok(Math.abs(fit.isAtTemp - isTrue) / isTrue < 0.02, `IS(25°C) esperado ${isTrue}, obtenido ${fit.isAtTemp}`);
  assert.ok(Math.abs(fit.is - isTrueTnom) / isTrueTnom < 0.02, `IS(27°C) esperado ${isTrueTnom}, obtenido ${fit.is}`);
  assert.ok(fit.rmseV < 1e-3);

  // 3. Generación .MODEL NPN + simulación .DC en solver WebSPICE
  const modNpn = buildBjtModelText({ name: 'BC_TEST', pol: 'NPN', is: fit.is, bf: 220, vaf: 100, br: 4, rthJa: 200 });
  const parsedLib = parseSpiceLibraryText(modNpn);
  assert.equal(parsedLib.models.BC_TEST.type, 'NPN');

  const netNpn = `Vce c 0 DC 5\nVbe b 0 DC 0\nQ1 c b 0 BC_TEST\n${modNpn}\n.DC Vbe 0.5 0.75 0.05\n.END`;
  const simNpn = runCircuitAnalysis(parseNetlistTextToCircuit(netNpn).circuit, {
    simType: 'DC', dcSource: 'Vbe', dcStart: '0.5', dcStop: '0.75', dcStep: '0.05', ambientTempC: tempC
  });
  assert.equal(simNpn.nonConvergedCount, 0);
  const idx07 = simNpn.simResult.xAxis.findIndex(v => Math.abs(v - 0.7) < 1e-6);
  const icSim07 = simNpn.simResult.traces['I(Q1)'][idx07];
  const expectedIc07 = isTrue * (Math.exp(0.7 / vt) - 1) * (1 + 5 / 100);
  assert.ok(Math.abs(icSim07 - expectedIc07) / expectedIc07 < 0.05, `NPN IC@0.7V esperado ${expectedIc07.toExponential(2)}, obtenido ${icSim07.toExponential(2)}`);

  // 4. Verificación PNP con polarización del banco de pruebas (Vce 0 c, Vbe 0 b)
  const modPnp = buildBjtModelText({ name: 'PNP_TEST', pol: 'PNP', is: fit.is, bf: 180, vaf: 80, br: 4, rthJa: 200 });
  const netPnp = `Vce 0 c DC 5\nVbe 0 b DC 0\nQ1 c b 0 PNP_TEST\n${modPnp}\n.DC Vbe 0.5 0.75 0.05\n.END`;
  const simPnp = runCircuitAnalysis(parseNetlistTextToCircuit(netPnp).circuit, {
    simType: 'DC', dcSource: 'Vbe', dcStart: '0.5', dcStop: '0.75', dcStep: '0.05', ambientTempC: tempC
  });
  assert.equal(simPnp.nonConvergedCount, 0);
  const idxP07 = simPnp.simResult.xAxis.findIndex(v => Math.abs(v - 0.7) < 1e-6);
  const icPnp07 = Math.abs(simPnp.simResult.traces['I(Q1)'][idxP07]);
  const expectedPnp07 = isTrue * (Math.exp(0.7 / vt) - 1) * (1 + 5 / 80);
  assert.ok(Math.abs(icPnp07 - expectedPnp07) / expectedPnp07 < 0.05, `PNP |IC|@0.7V esperado ${expectedPnp07.toExponential(2)}, obtenido ${icPnp07.toExponential(2)}`);

  // 5. Ajuste BJT con pendiente no ideal NF = 1.25 y verificación .DC en solver
  const isNf = 4e-13, nfTrue = 1.25;
  const ptsNf = [0.58, 0.65, 0.72, 0.79].map(vbe => ({ vbe, ic: isNf * (Math.exp(vbe / (nfTrue * vt)) - 1) }));
  const fitNf = fitBjtTransfer(ptsNf, tempC);
  assert.ok(fitNf !== null);
  assert.ok(Math.abs(fitNf.nf - nfTrue) < 0.02, `NF esperado ${nfTrue}, obtenido ${fitNf.nf}`);
  const modNf = buildBjtModelText({ name: 'NPN_NF', pol: 'NPN', is: fitNf.is, nf: fitNf.nf, bf: 200, vaf: 100, br: 4 });
  const netNf = `Vce c 0 DC 5\nVbe b 0 DC 0.72\nQ1 c b 0 NPN_NF\n${modNf}\n.OP\n.END`;
  const simNf = runCircuitAnalysis(parseNetlistTextToCircuit(netNf).circuit, { simType: 'OP', ambientTempC: tempC });
  const icNfSim = simNf.simResult.traces['I(Q1)'][0];
  const icNfExp = isNf * (Math.exp(0.72 / (nfTrue * vt)) - 1) * (1 + 5 / 100);
  assert.ok(Math.abs(icNfSim - icNfExp) / icNfExp < 0.03, `BJT NF=1.25 esperado ${icNfExp.toExponential(2)}, obtenido ${icNfSim.toExponential(2)}`);
});

test('Component Studio: normalización IS(Tgraf) -> TNOM=27°C reproduce curva exacta en solver a 25°C y 100°C', () => {
  // Caso real MBR0530 a 25°C (con EG=0.69 Schottky y también EG=1.9) y a 100°C
  for (const { tempC, eg, subType, isAtT, n, rs } of [
    { tempC: 25, eg: 1.9, subType: 'D', isAtT: 1.172e-6, n: 1.11, rs: 0.144 },
    { tempC: 25, eg: 0.69, subType: 'DS', isAtT: 1.172e-6, n: 1.11, rs: 0.144 },
    { tempC: 100, eg: 0.69, subType: 'DS', isAtT: 2.5e-4, n: 1.12, rs: 0.12 }
  ]) {
    const vt = getThermalVoltage(tempC);
    const currents = [1e-2, 5e-2, 0.2, 0.5, 1.0];
    const pts = currents.map(I => ({ I, V: evalShockleyV(I, isAtT, n, rs, vt) }));
    const fit = fitShockleyWeightedLM(pts, tempC);
    assert.ok(fit !== null);
    const isTnom = convertDiodeIsToTnom(fit.IS, tempC, fit.N, eg, 3);
    const modLine = buildDiodeModelText({
      name: 'D_TNOM_TEST', subType, is: isTnom, n: fit.N, rs: fit.RS, eg, bv: 30, ibv: 1e-3, externalLib: false
    });
    // Comprobar en el solver real a tempC en el punto medio (V de 0.2A)
    const pMid = pts[2];
    const net = `V1 vd 0 DC ${pMid.V.toFixed(5)}\nD1 vd 0 D_TNOM_TEST\n${modLine}\n.OP\n.END`;
    const sim = runCircuitAnalysis(parseNetlistTextToCircuit(net).circuit, { simType: 'OP', ambientTempC: tempC });
    const iSim = sim.simResult.traces['I(D1)'][0];
    const relErr = Math.abs(iSim - pMid.I) / pMid.I;
    assert.ok(relErr < 0.02, `Error a ${tempC}°C (EG=${eg}) esperado < 2%, obtenido ${(relErr * 100).toFixed(2)}% (Isim=${iSim.toExponential(3)} vs Iref=${pMid.I})`);
  }
});

test('Esquema -> Solver: propaga NF/BR en BJT y EG en Diodo Schottky desde .MODEL a los elementos compilados', () => {
  const prevComps = APP.components;
  const prevWires = APP.wires;
  const prevModels = APP.spiceModels;
  const prevSubckts = APP.spiceSubckts;
  const prevNodeMap = APP.nodeMap;
  const prevNodeCount = APP.nodeCount;
  try {
    const lib = parseSpiceLibraryText([
      '.MODEL NPN_CUSTOM NPN(IS=5.1e-13 NF=1.23 BF=200 VAF=80 BR=4)',
      '.MODEL MBR0530_T DS(IS=1.375e-6 N=1.1144 RS=0.1422 BV=30 IBV=1m EG=0.62)',
      '.MODEL NMOS_NO_WL NMOS(VTO=2.1 KP=1.5 LAMBDA=0.01)',
      '.MODEL CAP_ESL C(C=100u ESR=0.2 ESL=15n)'
    ].join('\n'));
    APP.spiceModels = lib.models;
    APP.spiceSubckts = {};

    const qComp = { id: 'q1', type: 'NPN', name: 'Q1', x: 0, y: 0, rot: 0, props: { model: 'NPN_CUSTOM' } };
    const dComp = { id: 'd1', type: 'DS', name: 'D1', x: 200, y: 0, rot: 0, props: { model: 'MBR0530_T' } };
    const mComp = { id: 'm1', type: 'NMOS', name: 'M1', x: 400, y: 0, rot: 0, props: { model: 'OLD', w: '10', l: '2' } };
    const cComp = { id: 'c1', type: 'C', name: 'C1', x: 600, y: 0, rot: 0, props: { model: 'CAP_ESL' } };
    applyModelToComponent(qComp, 'NPN_CUSTOM');
    applyModelToComponent(dComp, 'MBR0530_T');
    applyModelToComponent(mComp, 'NMOS_NO_WL');
    applyModelToComponent(cComp, 'CAP_ESL');
    assert.equal(qComp.props.nf, '1.23');
    assert.equal(qComp.props.br, '4');
    assert.equal(dComp.props.eg, '0.62');
    assert.equal(mComp.props.w, '1');
    assert.equal(mComp.props.l, '1');
    assert.equal(cComp.props.esl, '15n');

    APP.components = [qComp, dComp, mComp, cComp];
    APP.wires = [];
    APP.nodeMap = {};
    APP.nodeCount = 0;
    const circuit = buildCircuitElementsFromSchematic();
    const qEl = circuit.elements.find(e => e.name === 'Q1');
    const dEl = circuit.elements.find(e => e.name === 'D1');
    const mEl = circuit.elements.find(e => e.name === 'M1');
    const cLser = circuit.elements.find(e => e.name === 'C1_Lser');
    assert.ok(qEl && Math.abs(qEl.nf - 1.23) < 1e-6, `Esperado Q1.nf = 1.23, obtenido ${qEl?.nf}`);
    assert.ok(qEl && Math.abs(qEl.br - 4) < 1e-6, `Esperado Q1.br = 4, obtenido ${qEl?.br}`);
    assert.ok(dEl && Math.abs(dEl.eg - 0.62) < 1e-6, `Esperado D1.eg = 0.62, obtenido ${dEl?.eg}`);
    assert.ok(mEl && Math.abs(mEl.beta - 1.5) < 1e-6, `Esperado M1.beta = 1.5 (W/L=1), obtenido ${mEl?.beta}`);
    assert.ok(cLser && Math.abs(cLser.val - 15e-9) < 1e-12, `Esperado C1_Lser = 15nH, obtenido ${cLser?.val}`);
  } finally {
    APP.components = prevComps;
    APP.wires = prevWires;
    APP.spiceModels = prevModels;
    APP.spiceSubckts = prevSubckts;
    APP.nodeMap = prevNodeMap;
    APP.nodeCount = prevNodeCount;
  }
});
