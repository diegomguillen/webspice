import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SPICE_LIBRARY,
  COMPONENT_DEFS,
  evalNtcResistance,
  evalPtcResistance,
  computePptcColdResistance
} from '../js/components.js';
import { APP } from '../js/state.js';
import { PRESET_CIRCUITS } from '../js/presets.js';
import { parseSpiceLibraryText, parseNetlistTextToCircuit } from '../js/spice-parser.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';
import { evaluateMathProbes } from '../js/math-channel.js';
import {
  fitNtcCurve,
  fitPtcCurve,
  fitPptcTimeCurrentCurve,
  buildThermistorModelText,
  buildPptcModelText
} from '../js/component-studio-math.js';

const FACTORY_LIB = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);

function simWithFactory(netlistBody, configOverride = {}) {
  const full = `${DEFAULT_SPICE_LIBRARY}\n${netlistBody}`;
  const parsed = parseNetlistTextToCircuit(full);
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
    ...configOverride
  };
  return runCircuitAnalysis(parsed.circuit, cfg);
}

test('Librería de fábrica incluye NTC, PTC y serie Bel Fuse 0ZCF PPTC', () => {
  assert.ok(COMPONENT_DEFS.NTC && COMPONENT_DEFS.PTC && COMPONENT_DEFS.PPTC);
  const ntcModels = ['NTC_10K_3950', 'NTC_100K_3950', 'NTC_5D15_INRUSH'];
  const ptcModels = ['PTC_1K_80C', 'PTC_100R_110C'];
  const pptcModels = [
    '0ZCF0030FF2C', '0ZCF0050FF2C', '0ZCF0075FF2C', '0ZCF0110FF2C',
    '0ZCF0150FF2C', '0ZCF0200FF2C', '0ZCF0300AF2C', '0ZCF0500FF2A'
  ];
  ntcModels.forEach(m => assert.equal(FACTORY_LIB.models[m]?.type, 'NTC', `Falta ${m}`));
  ptcModels.forEach(m => assert.equal(FACTORY_LIB.models[m]?.type, 'PTC', `Falta ${m}`));
  pptcModels.forEach(m => assert.equal(FACTORY_LIB.models[m]?.type, 'PPTC', `Falta ${m}`));
});

test('NTC: respuesta .OP exacta con Beta y autocalentamiento dinámico limitando inrush en .TRAN', () => {
  // .OP a 25°C y 85°C con NTC_10K_3950
  const netOp = `
V1 in 0 DC 5
R1 in out 10k
RT1 out 0 NTC_10K_3950
.OP
.END
  `;
  const r25 = simWithFactory(netOp, { ambientTempC: 25 }).simResult.traces.out[0];
  assert.ok(Math.abs(r25 - 2.5) < 0.01, `NTC 10k @ 25°C en divisor 10k debe dar 2.5V, dio ${r25}`);

  const rExpected85 = evalNtcResistance({ r25: 10000, beta: 3950 }, 85);
  const vExpected85 = 5 * (rExpected85 / (10000 + rExpected85));
  const r85 = simWithFactory(netOp, { ambientTempC: 85 }).simResult.traces.out[0];
  assert.ok(Math.abs(r85 - vExpected85) < 0.01, `NTC @ 85°C esperado ${vExpected85.toFixed(4)}V, dio ${r85}`);

  // .TRAN autocalentamiento en limitador de inrush NTC_5D15_INRUSH (5 Ohm @ 25°C, RTHJA=45, TAUTH=0.8s)
  const resTran = simWithFactory(`
Vin in 0 DC 12
RT1 in load NTC_5D15_INRUSH
RL load 0 10
.TRAN 20m 3.0
.END
  `, { ambientTempC: 25 });
  assert.equal(resTran.nonConvergedCount, 0);
  const iTrace = resTran.simResult.traces['I(RT1)'];
  const tTrace = resTran.simResult.traces['T(RT1)'];
  const iStart = iTrace[0];
  const iEnd = iTrace[iTrace.length - 1];
  const tempEnd = tTrace[tTrace.length - 1];
  assert.ok(iStart > 0.75 && iStart < 0.85, `Corriente inicial esperada ~0.8A (limitada por 5Ω), dio ${iStart}`);
  assert.ok(iEnd > iStart * 1.25, `Corriente final debe crecer al calentarse NTC: start=${iStart}, end=${iEnd}`);
  assert.ok(tempEnd > 70, `NTC debe calentarse por autocalentamiento > 70°C, obtuvo ${tempEnd}`);
});

test('PTC: conmutación abrupta en temperatura Curie Ts en .OP y disparo electro-térmico en .TRAN', () => {
  const net = `
V1 in 0 DC 10
R1 in out 10k
RT1 out 0 PTC_1K_80C
.OP
.END
  `;
  const vCold = simWithFactory(net, { ambientTempC: 25 }).simResult.traces.out[0]; // ~10 * 1k / 11k = 0.909V
  const vHot = simWithFactory(net, { ambientTempC: 120 }).simResult.traces.out[0]; // R ~ 1Meg => ~9.9V
  assert.ok(Math.abs(vCold - 10 * (1000 / 11000)) < 0.02, `PTC frío @ 25°C esperado ~0.91V, dio ${vCold}`);
  assert.ok(vHot > 9.5, `PTC sobre Curie @ 120°C debe subir a alta R (>9.5V), dio ${vHot}`);

  // Autocalentamiento PTC_100R_110C con 24V (en frío P = 24^2/110 = 5.2W * 90°C/W => > 110°C -> limita corriente)
  const resTran = simWithFactory(`
V1 in 0 DC 24
RT1 in load PTC_100R_110C
Rload load 0 10
.TRAN 20m 3.0
.END
  `, { ambientTempC: 25 });
  assert.equal(resTran.nonConvergedCount, 0);
  const iTrace = resTran.simResult.traces['I(RT1)'];
  assert.ok(iTrace[0] > 0.20 && iTrace.at(-1) < iTrace[0] * 0.2, `PTC debe autolimitar corriente al pasar Ts: ini=${iTrace[0]}, fin=${iTrace.at(-1)}`);
});

test('PPTC Bel Fuse 0ZCF0075FF2C: Hold (<IH), Trip (~0.3s @ 8A), Pd=1.5W y adaptabilidad E^2/Pd', () => {
  // 1. Por debajo de IH (0.60A < 0.75A @ 23°C): NO dispara
  const resHold = simWithFactory(`
V1 in 0 DC 12
R_F1 in out 0ZCF0075FF2C
Rload out 0 19.41
.TRAN 2m 1.5
.END
  `, { ambientTempC: 23 });
  assert.equal(resHold.nonConvergedCount, 0);
  const iHoldEnd = resHold.simResult.traces['I(F1)']?.at(-1) ?? resHold.simResult.traces['I(R_F1)'].at(-1);
  assert.ok(iHoldEnd > 0.55 && iHoldEnd < 0.65, `Debajo de IH no debe disparar: I=${iHoldEnd}`);

  // 2. Sobrecarga de 8A en 12V -> debe disparar cerca de 0.30s, mantener T~125°C y disipar Pd~1.5W (I ~ 1.5/12 = 125mA)
  const resTrip12 = simWithFactory(`
V1 in 0 DC 12
R_F1 in out 0ZCF0075FF2C
Rload out 0 0.91
.TRAN 5m 1.2
.END
  `, { ambientTempC: 23 });
  assert.equal(resTrip12.nonConvergedCount, 0);
  const ts = resTrip12.simResult.xAxis;
  const i12 = resTrip12.simResult.traces['I(R_F1)'];
  const p12 = resTrip12.simResult.traces['P(R_F1)'];
  const temp12 = resTrip12.simResult.traces['T(R_F1)'];
  const iPeak = Math.max(...i12);
  const tripIdx = i12.findIndex(v => v < iPeak * 0.5);
  assert.ok(tripIdx > 0, 'Debe disparar ante sobrecarga de 8A');
  const tTripSim = ts[tripIdx];
  assert.ok(tTripSim > 0.18 && tTripSim < 0.45, `Tiempo de disparo esperado ~0.30s, obtuvo ${tTripSim.toFixed(3)}s`);
  assert.ok(Math.abs(i12.at(-1) - 0.125) < 0.035, `Corriente residual @12V esperada ~125mA (Pd/V), obtuvo ${(i12.at(-1) * 1000).toFixed(1)}mA`);
  assert.ok(Math.abs(p12.at(-1) - 1.5) < 0.25, `Potencia en estado disparado esperada ~1.5W, obtuvo ${p12.at(-1).toFixed(2)}W`);
  assert.ok(temp12.at(-1) > 115 && temp12.at(-1) < 135, `Temperatura bloqueada esperada ~125°C, obtuvo ${temp12.at(-1).toFixed(1)}°C`);

  // 3. Mismo modelo en versión 60V (0ZCF0030FF2C @ 60V, Pd=1.5W): R_tripped = 60^2 / 1.5 = 2400 Ohm => I ~ 25mA!
  const resTrip60 = simWithFactory(`
V1 in 0 DC 60
R_F1 in out 0ZCF0030FF2C
Rload out 0 37.1
.TRAN 20m 4.5
.END
  `, { ambientTempC: 23 });
  assert.equal(resTrip60.nonConvergedCount, 0);
  const i60End = resTrip60.simResult.traces['I(R_F1)'].at(-1);
  assert.ok(Math.abs(i60End - 0.025) < 0.01, `Corriente residual @60V esperada ~25mA (R=2400Ω), obtuvo ${(i60End * 1000).toFixed(1)}mA`);
});

test('PPTC: Derating térmico @ 85°C (43%), selector Rmin/R1max y rearme al cortar falta', () => {
  // Selector RMODE=RMIN (0.18) vs RMODE=R1MAX (1.00)
  const rMinV = simWithFactory(`
V1 in 0 DC 1
R_F1 in 0 0ZCF0075FF2C RMODE=RMIN
.OP
.END
  `, { ambientTempC: 23 }).simResult.traces['I(R_F1)'][0];
  const r1MaxV = simWithFactory(`
V1 in 0 DC 1
R_F1 in 0 0ZCF0075FF2C RMODE=R1MAX
.OP
.END
  `, { ambientTempC: 23 }).simResult.traces['I(R_F1)'][0];
  assert.ok(Math.abs(1 / rMinV - 0.18) < 1e-3);
  assert.ok(Math.abs(1 / r1MaxV - 1.00) < 1e-3);

  // Con 0.65A NO dispara a 23°C, pero a 85°C (derating 43% -> I_trig = 1.125 * 0.43 = 0.484A) SÍ dispara
  const resHot = simWithFactory(`
V1 in 0 DC 12
R_F1 in out 0ZCF0075FF2C TAUTH=0.2
Rload out 0 17.8
.TRAN 5m 1.5
.END
  `, { ambientTempC: 85 });
  const iHot = resHot.simResult.traces['I(R_F1)'];
  assert.ok(iHot[0] > 0.6 && iHot.at(-1) < 0.15, `A 85°C (43% derating), 0.65A debe disparar: ini=${iHot[0]}, fin=${iHot.at(-1)}`);

  // Histéresis y rearme: falta de 0..0.4s (12V, dispara), corte a 0V de 0.4..1.4s (enfría y rearma), vuelve a 1.2V (<IH) en 1.4..2.0s
  const resReset = simWithFactory(`
V1 in 0 PWL(0 12 0.4 12 0.41 0 1.39 0 1.4 1.2 2.0 1.2)
R_F1 in out 0ZCF0075FF2C TAUTH=0.25
Rload out 0 1.5
.TRAN 5m 2.0
.END
  `, { ambientTempC: 23 });
  assert.equal(resReset.nonConvergedCount, 0);
  const vOut = resReset.simResult.traces.out;
  // Durante disparo (~0.35s) V(out) cae a <0.5V; tras enfriarse y volver bajo IH (1.2V * 1.5/(1.5+0.59) ≈ 0.86V), queda rearmado!
  const vTripped = vOut[Math.round(0.35 / 0.005)];
  const vReset = vOut.at(-1);
  assert.ok(vTripped < 0.5, `Durante disparo la carga debe quedar protegida (<0.5V), obtuvo ${vTripped.toFixed(2)}V`);
  assert.ok(vReset > 0.78 && vReset < 0.96, `Tras cortar alimentación y enfriar debe rearmarse (~0.86V @ 1.2V), obtuvo ${vReset.toFixed(2)}V`);
});

test('Component Studio: ajuste NTC, ajuste PTC Curie, ajuste Log-Log PPTC y roundtrip esquemático', () => {
  // Fit NTC
  const ntcPts = [-20, 0, 25, 60, 100].map(T => ({
    T,
    R: 10000 * Math.exp(3950 * (1 / (T + 273.15) - 1 / 298.15))
  }));
  const ntcFit = fitNtcCurve(ntcPts);
  assert.ok(ntcFit.rmsErrPct < 0.1);
  assert.ok(Math.abs(ntcFit.R25 - 10000) < 5);
  assert.ok(Math.abs(ntcFit.BETA - 3950) < 5);

  // Fit PTC
  const ptcPts = [20, 40, 60, 75, 85, 95, 110, 130].map(T => ({
    T,
    R: evalPtcResistance({ r25: 1000, ts: 85, ks: 0.2, rMax: 500000 }, T)
  }));
  const ptcFit = fitPtcCurve(ptcPts);
  assert.ok(ptcFit !== null && ptcFit.rmsErrPct < 10, `PTC RMS err alto: ${ptcFit?.rmsErrPct}`);
  assert.ok(Math.abs(ptcFit.TS - 85) < 5);

  // Fit PPTC Log-Log Time-to-Trip
  const iTrig = 1.125, tauTrue = 12.0, pTrue = 2.15;
  const pptcPts = [2.0, 3.0, 5.0, 8.0, 15.0].map(I => {
    const ratio = Math.pow(I / iTrig, pTrue);
    return { I, t: tauTrue * Math.log(ratio / (ratio - 1)) };
  });
  const pptcFit = fitPptcTimeCurrentCurve(pptcPts, { ih: 0.75, it: 1.5 });
  assert.ok(pptcFit !== null && pptcFit.rmsErrPct < 2.0);
  assert.ok(Math.abs(pptcFit.pExp - pTrue) < 0.08);
  assert.ok(Math.abs(pptcFit.tauTh - tauTrue) < 1.0);

  // Generación .MODEL y roundtrip con esquemático
  const modelLine = buildPptcModelText({ name: 'MY_0ZCF', ih: 0.75, it: 1.5, tauTh: pptcFit.tauTh, pExp: pptcFit.pExp });
  const thermLine = buildThermistorModelText({ name: 'MY_NTC', kind: 'NTC', r25: 10000, beta: 3950 });
  const parsedModels = parseSpiceLibraryText(`${modelLine}\n${thermLine}`).models;
  assert.equal(parsedModels.MY_0ZCF.type, 'PPTC');
  assert.equal(parsedModels.MY_NTC.type, 'NTC');

  APP.spiceModels = { ...FACTORY_LIB.models, ...parsedModels };
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.components = [
    { id: 'c1', type: 'V', name: 'V1', x: -120, y: 0, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
    { id: 'c2', type: 'PPTC', name: 'F1', x: 0, y: -40, rotation: 0, props: { ...COMPONENT_DEFS.PPTC.defaultProps, model: 'MY_0ZCF', rMode: 'R1MAX' } },
    { id: 'c3', type: 'NTC', name: 'RT1', x: 120, y: 0, rotation: 90, props: { ...COMPONENT_DEFS.NTC.defaultProps, model: 'MY_NTC' } },
    { id: 'c4', type: 'GND', name: 'GND1', x: -120, y: 60, rotation: 0, props: {} }
  ];
  APP.wires = [
    { id: 'w1', x1: -120, y1: -40, x2: -40, y2: -40 },
    { id: 'w2', x1: 40, y1: -40, x2: 120, y2: -40 },
    { id: 'w3', x1: 120, y1: 40, x2: -120, y2: 40 }
  ];
  updateTopologyAndNetlist();
  const ckt = buildCircuitElementsFromSchematic();
  assert.ok(ckt.elements.some(e => e.type === 'PPTC' && e.name === 'F1' && e.rMode === 'R1MAX'));
  assert.ok(ckt.elements.some(e => e.type === 'NTC' && e.name === 'RT1' && e.r25 === 10000));
});

test('Preset pptc_overload_protection protege carga ante falta (S_Falta CLOSED) y mantiene sin disparo en OPEN', () => {
  const preset = PRESET_CIRCUITS.pptc_overload_protection;
  assert.ok(preset, 'Falta preset pptc_overload_protection');
  APP.spiceModels = { ...FACTORY_LIB.models };
  APP.spiceSubckts = {};
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.components = JSON.parse(JSON.stringify(preset.components));
  updateTopologyAndNetlist();
  let ckt = buildCircuitElementsFromSchematic();
  const resClosed = runCircuitAnalysis(ckt, {
    simType: preset.simType, tranStep: preset.tranStep, tranStop: preset.tranStop, ambientTempC: 23
  });
  assert.equal(resClosed.nonConvergedCount, 0);
  const iClosed = resClosed.simResult.traces['I(F1)'];
  assert.ok(iClosed[0] > 7.0 && iClosed.at(-1) < 0.2, `Con falta debe disparar: ini=${iClosed[0]}, fin=${iClosed.at(-1)}`);

  // Abrir S_Falta: carga normal 22 Ohm (<IH = 0.75A) no dispara
  APP.components.find(c => c.name === 'S_Falta').props.state = 'OPEN';
  updateTopologyAndNetlist();
  ckt = buildCircuitElementsFromSchematic();
  const resOpen = runCircuitAnalysis(ckt, {
    simType: preset.simType, tranStep: preset.tranStep, tranStop: preset.tranStop, ambientTempC: 23
  });
  const iOpen = resOpen.simResult.traces['I(F1)'];
  assert.ok(iOpen.at(-1) > 0.5 && iOpen.at(-1) < 0.6, `Sin falta (<IH) debe mantener carga: I=${iOpen.at(-1)}`);
});

test('Preset rectifier_230vac_ntc rectifica 230VAC, limita inrush con NTC y expone I_inv_D1 / V_inv_D1', () => {
  const preset = PRESET_CIRCUITS.rectifier_230vac_ntc;
  assert.ok(preset, 'Falta preset rectifier_230vac_ntc');
  assert.ok(Array.isArray(preset.notes) && preset.notes.length >= 3, 'El preset debe incluir notas de ayuda en el esquema');

  APP.spiceModels = { ...FACTORY_LIB.models };
  APP.spiceSubckts = {};
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.components = JSON.parse(JSON.stringify(preset.components));
  updateTopologyAndNetlist();
  let ckt = buildCircuitElementsFromSchematic();
  const resNtc = runCircuitAnalysis(ckt, {
    simType: preset.simType,
    tranStep: preset.tranStep,
    tranStop: preset.tranStop,
    tranMethod: preset.tranMethod,
    ambientTempC: 27
  });
  assert.equal(resNtc.nonConvergedCount, 0);
  evaluateMathProbes(resNtc.simResult, APP.probes);

  const busProbe = APP.probes.find(p => p.label === 'V_bus_DC');
  const vBus = resNtc.simResult.traces[busProbe.nodeName];
  const iD1Ntc = resNtc.simResult.traces['I(D1)'];
  const tNtc = resNtc.simResult.traces['T(RT_NTC)'];
  const iInvD1 = resNtc.simResult.traces['MATH_pm1'];
  const vInvD1 = resNtc.simResult.traces['MATH_pm2'];

  const peakNtc = Math.max(...iD1Ntc);
  assert.ok(Math.max(...vBus) > 295 && Math.max(...vBus) < 330, `V_bus_DC fuera de rango: ${Math.max(...vBus)}`);
  assert.ok(tNtc.at(-1) > 40, `RT_NTC debe calentarse durante la precarga y carga: T=${tNtc.at(-1)}`);
  assert.ok(Math.max(...iInvD1) > 5e-9 && Math.max(...iInvD1) < 20e-9, `I_inv_D1 esperada ~7nA @ 27C, obtenida ${Math.max(...iInvD1)}`);
  assert.ok(Math.max(...vInvD1) > 300 && Math.max(...vInvD1) < 335, `V_inv_D1 esperada ~320V, obtenida ${Math.max(...vInvD1)}`);

  // Cerrar S_Bypass: sin NTC el pico de inrush debe ser notablemente mayor
  APP.components.find(c => c.name === 'S_Bypass').props.state = 'CLOSED';
  updateTopologyAndNetlist();
  ckt = buildCircuitElementsFromSchematic();
  const resBypass = runCircuitAnalysis(ckt, {
    simType: preset.simType,
    tranStep: preset.tranStep,
    tranStop: preset.tranStop,
    tranMethod: preset.tranMethod,
    ambientTempC: 27
  });
  const peakBypass = Math.max(...resBypass.simResult.traces['I(D1)']);
  assert.ok(peakBypass > peakNtc * 1.5, `Sin NTC (${peakBypass.toFixed(1)}A) el pico de inrush debe superar claramente al del NTC (${peakNtc.toFixed(1)}A)`);
});
