import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SPICE_LIBRARY, COMPONENT_DEFS } from '../js/components.js';
import { APP } from '../js/state.js';
import { PRESET_CIRCUITS } from '../js/presets.js';
import { parseSpiceLibraryText, parseNetlistTextToCircuit } from '../js/spice-parser.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';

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

test('Librería de fábrica contiene todos los modelos VREG MC78xx y LDOs', () => {
  const expected = [
    ['MC7805C', 5.0], ['MC7805AB', 5.0], ['MC7806C', 6.0], ['MC7808C', 8.0],
    ['MC7809C', 9.0], ['MC7812C', 12.0], ['MC7815C', 15.0], ['MC7818C', 18.0],
    ['MC7824C', 24.0], ['LM1117_3V3', 3.3], ['LD2980_5V', 5.0]
  ];
  for (const [name, vNom] of expected) {
    assert.equal(FACTORY_LIB.models[name]?.type, 'VREG', `Falta modelo VREG ${name}`);
    const vin = vNom + 5;
    const { simResult } = simWithFactory(`
Vin in 0 DC ${vin}
U1 in 0 out ${name}
Rload out 0 1k
.OP
.END
    `);
    const vOut = simResult.traces.out[0];
    assert.ok(Math.abs(vOut - vNom) < 0.05, `${name}: esperado ${vNom}V, obtenido ${vOut.toFixed(4)}V`);
  }
});

test('MC7805C: conservación KCL en pin GND (Iq ≈ 3.2 mA), regulación y GND elevado (Fig. 10)', () => {
  const res = simWithFactory(`
Vin in 0 DC 10
Vgnd_sense gnd_p 0 DC 0
U1 in gnd_p out MC7805C
Rload out 0 100
.OP
.END
  `);
  const vOut = res.simResult.traces.out[0];
  const iGnd = res.simResult.traces['I(Vgnd_sense)'][0];
  const iLoad = res.simResult.traces['I(Rload)'][0];
  const iIn = -res.simResult.traces['I(Vin)'][0];

  assert.ok(Math.abs(vOut - 5.0) < 0.01, `V(out) esperado ~5.0V, obtenido ${vOut}`);
  assert.ok(Math.abs(iGnd - 0.0032) < 0.0002, `Iq por pin GND esperado ~3.2mA, obtenido ${(iGnd * 1e3).toFixed(3)}mA`);
  assert.ok(Math.abs(iIn - (iLoad + iGnd)) < 1e-4, `KCL: Iin=${iIn} != Iload+Iq=${iLoad + iGnd}`);

  // Pin GND elevado a 2.0 V => V(out) ≈ 7.0 V (esquema ajustable Fig. 10)
  const resAdj = simWithFactory(`
Vin in 0 DC 12
Vbias gnd_p 0 DC 2
U1 in gnd_p out MC7805C
Rload out 0 1k
.OP
.END
  `);
  assert.ok(Math.abs(resAdj.simResult.traces.out[0] - 7.0) < 0.02, `GND elevado: esperado 7.0V, obtenido ${resAdj.simResult.traces.out[0]}`);
});

test('LDO LD2980_5V vs MC7805C en condición de bajo dropout (Vin = 5.25 V)', () => {
  // Con Vin = 5.25V y 25mA de carga, LD2980 (Vdrop=0.12V) regula a 5.00V mientras 7805 (Vdrop=2.0V) cae
  const resLdo = simWithFactory(`
Vin in 0 DC 5.25
U1 in 0 out LD2980_5V
Rload out 0 200
.OP
.END
  `);
  const res7805 = simWithFactory(`
Vin in 0 DC 5.25
U1 in 0 out MC7805C
Rload out 0 200
.OP
.END
  `);
  assert.ok(Math.abs(resLdo.simResult.traces.out[0] - 5.0) < 0.05, `LD2980 debe regular a ~5V con 250mV headroom, obtuvo ${resLdo.simResult.traces.out[0]}`);
  assert.ok(res7805.simResult.traces.out[0] < 4.2, `MC7805C debe caer en dropout con Vin=5.25V, obtuvo ${res7805.simResult.traces.out[0]}`);
});

test('MC7805C: límite de corriente pico y reducción SOA en cortocircuito a 35 V (TSHUTDOWN=0)', () => {
  // Cortocircuito a Vin=10V (dv ~ 10V) => cerca de Ipeak (2.2A)
  const resLowVin = simWithFactory(`
Vin in 0 DC 10
U1 in 0 out MC7805C TSHUTDOWN=0
Rshort out 0 0.2
.OP
.END
  `);
  const iLowVin = resLowVin.simResult.traces['I(Rshort)'][0];
  assert.ok(iLowVin > 1.7 && iLowVin < 2.4, `Isc a 10V esperado ~2.1A, obtenido ${iLowVin.toFixed(3)}A`);

  // Cortocircuito a Vin=35V (dv ~ 35V) => reducción SOA hacia Isc (~0.6A)
  const resHighVin = simWithFactory(`
Vin in 0 DC 35
U1 in 0 out MC7805C TSHUTDOWN=0
Rshort out 0 0.2
.OP
.END
  `);
  const iHighVin = resHighVin.simResult.traces['I(Rshort)'][0];
  assert.ok(iHighVin > 0.45 && iHighVin < 0.85, `Isc SOA a 35V esperado ~0.6A, obtenido ${iHighVin.toFixed(3)}A`);
  assert.ok(iHighVin < iLowVin * 0.5, 'La corriente SOA a 35V debe reducirse significativamente frente a 10V');
});

test('Protección térmica automática (TJ > 150 °C) activa vs desactivada en .OP y .TRAN', () => {
  // Vin = 20V, Rload = 5 Ohm (1A @ 5V => P=15W). Con TO-220 al aire (RTHJA=65), PD_max = 123/65 = 1.89W
  const resOn = simWithFactory(`
Vin in 0 DC 20
U1 in 0 out MC7805C RTHJA=65 TSHUTDOWN=1
Rload out 0 5
.OP
.END
  `);
  const resOff = simWithFactory(`
Vin in 0 DC 20
U1 in 0 out MC7805C RTHJA=65 TSHUTDOWN=0
Rload out 0 5
.OP
.END
  `);
  assert.ok(resOn.simResult.traces.out[0] < 1.5, `Con apagado térmico debe limitar Vout (<1.5V), obtuvo ${resOn.simResult.traces.out[0]}`);
  assert.ok(resOn.simResult.traces['T(U1)'][0] < 200, `T(U1) debe autolimitarse cerca de TJmax, obtuvo ${resOn.simResult.traces['T(U1)'][0]}`);
  assert.ok(resOff.simResult.traces.out[0] > 4.9, `Con apagado térmico OFF mantiene ~5V (${resOff.simResult.traces.out[0]}V)`);
  assert.ok(resOff.simResult.traces['T(U1)'][0] > 900, `Sin apagado térmico supera ampliamente 150°C (${resOff.simResult.traces['T(U1)'][0]}°C)`);

  // En .TRAN con inercia térmica TAUTH=2m: arranca frío a 5V y al pasar de 150°C se apaga
  const resTran = simWithFactory(`
Vin in 0 DC 20
U1 in 0 out MC7805C RTHJA=65 TAUTH=2m TSHUTDOWN=1
Rload out 0 5
.TRAN 100u 5m
.END
  `);
  const vArr = resTran.simResult.traces.out;
  const tArr = resTran.simResult.traces['T(U1)'];
  assert.ok(vArr[1] > 4.8, `Al inicio (frío, T=${tArr[1].toFixed(1)}°C) debe regular ~5V, obtuvo ${vArr[1]}`);
  assert.ok(tArr[tArr.length - 1] > 145, `Debe calentarse hasta ~150°C, alcanzó ${tArr[tArr.length - 1]}`);
  assert.ok(vArr[vArr.length - 1] < 1.0, `Tras superar TJmax debe cortar la salida (<1V), obtuvo ${vArr[vArr.length - 1]}`);
});

test('MC7805C .AC: rechazo al rizado (PSRR) ≈ -83 dB a 120 Hz y degradación a alta frecuencia', () => {
  const resAc = simWithFactory(`
Vin in 0 DC 10 AC 1
U1 in 0 out MC7805C
Rload out 0 100
.AC DEC 10 10 1Meg
.END
  `);
  const freqs = resAc.simResult.xAxis;
  const db = resAc.simResult.traces.out;
  const idx100 = freqs.findIndex(f => f >= 100);
  const idx100k = freqs.findIndex(f => f >= 100e3);
  assert.ok(db[idx100] < -78 && db[idx100] > -86, `PSRR @ ~100Hz esperado ~-83dB, obtenido ${db[idx100].toFixed(2)} dB`);
  assert.ok(db[idx100k] > db[idx100] + 20, `A alta frecuencia (100kHz) el rechazo empeora (${db[idx100k].toFixed(2)} vs ${db[idx100].toFixed(2)} dB)`);
});

test('Componente VREG mantiene pines esperados IN/GND/OUT en COMPONENT_DEFS', () => {
  assert.deepEqual(COMPONENT_DEFS.VREG.pins.map(p => p.name), ['IN', 'GND', 'OUT']);
  assert.equal(COMPONENT_DEFS.VREG.defaultProps.thermalShutdown, true);
  assert.equal(COMPONENT_DEFS.VREG.defaultProps.tjMax, '150');
  assert.equal(APP !== undefined, true);
});

test('Preset regulador_7805_psrr atenúa 5Vpp de rizado de entrada en .TRAN y muestra PSRR en .AC', () => {
  APP.spiceModels = FACTORY_LIB.models;
  APP.spiceSubckts = FACTORY_LIB.subckts;
  const preset = PRESET_CIRCUITS.regulador_7805_psrr;
  APP.components = JSON.parse(JSON.stringify(preset.components));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  updateTopologyAndNetlist();
  const circuitTran = buildCircuitElementsFromSchematic();
  const resTran = runCircuitAnalysis(circuitTran, {
    simType: 'TRAN',
    tranStep: preset.tranStep,
    tranStop: preset.tranStop,
    ambientTempC: 27
  });
  assert.equal(resTran.nonConvergedCount, 0);
  const vInNode = APP.probes[0].nodeName;
  const vOutNode = APP.probes[1].nodeName;
  const vInArr = resTran.simResult.traces[vInNode];
  const vOutArr = resTran.simResult.traces[vOutNode];
  const vInVpp = Math.max(...vInArr) - Math.min(...vInArr);
  const vOutVpp = Math.max(...vOutArr) - Math.min(...vOutArr);
  assert.ok(vInVpp > 4.9 && vInVpp < 5.1, `Rizado entrada esperado ~5Vpp, obtenido ${vInVpp}`);
  assert.ok(vOutVpp < 0.002, `Rizado salida por PSRR esperado <2mVpp, obtenido ${vOutVpp}`);
  assert.ok(Math.abs(vOutArr[0] - 5.0) < 0.01, `Salida regulada ~5V, obtenida ${vOutArr[0]}`);

  const circuitAc = buildCircuitElementsFromSchematic();
  const resAc = runCircuitAnalysis(circuitAc, {
    simType: 'AC',
    acStart: preset.acStart,
    acStop: preset.acStop,
    acPoints: preset.acPoints,
    ambientTempC: 27
  });
  const idx100 = resAc.simResult.xAxis.findIndex(f => f >= 100);
  assert.ok(resAc.simResult.traces[vOutNode][idx100] < -78, `PSRR @ 100Hz esperado < -78dB, obtenido ${resAc.simResult.traces[vOutNode][idx100]}`);
});

test('Preset coil_flyback_diode protege con diodo CLOSED y muestra pico inductivo con SW OPEN', () => {
  APP.spiceModels = FACTORY_LIB.models;
  APP.spiceSubckts = FACTORY_LIB.subckts;
  const preset = PRESET_CIRCUITS.coil_flyback_diode;

  // 1. Con diodo flyback conectado (SW CLOSED): V_Colector queda limitado a ~12.8V y D1 conduce ~580mA
  APP.components = JSON.parse(JSON.stringify(preset.components));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  updateTopologyAndNetlist();
  const circuitClosed = buildCircuitElementsFromSchematic();
  const resClosed = runCircuitAnalysis(circuitClosed, {
    simType: preset.simType,
    tranStep: preset.tranStep,
    tranStop: preset.tranStop,
    ambientTempC: 27
  });
  assert.equal(resClosed.nonConvergedCount, 0);
  const vColNode = APP.probes[0].nodeName;
  const vColMaxClosed = Math.max(...resClosed.simResult.traces[vColNode]);
  const iDiodeMax = Math.max(...resClosed.simResult.traces['I(D1)']);
  assert.ok(vColMaxClosed > 12.4 && vColMaxClosed < 13.8, `Con diodo flyback V_Colector debe quedar en ~12.8V, obtuvo ${vColMaxClosed.toFixed(2)}V`);
  assert.ok(iDiodeMax > 0.45, `Diodo flyback debe absorber corriente de bobina (>0.45A), obtuvo ${iDiodeMax.toFixed(3)}A`);

  // 2. Sin diodo flyback (SW OPEN): aparece un pico de retorno inductivo elevado (>100V) en V_Colector
  const swComp = APP.components.find(c => c.name === 'S_Diodo');
  swComp.props.state = 'OPEN';
  updateTopologyAndNetlist();
  const circuitOpen = buildCircuitElementsFromSchematic();
  const resOpen = runCircuitAnalysis(circuitOpen, {
    simType: preset.simType,
    tranStep: preset.tranStep,
    tranStop: preset.tranStop,
    ambientTempC: 27
  });
  assert.equal(resOpen.nonConvergedCount, 0);
  const vColMaxOpen = Math.max(...resOpen.simResult.traces[vColNode]);
  assert.ok(vColMaxOpen > 100, `Sin diodo flyback debe aparecer pico inductivo >100V, obtuvo ${vColMaxOpen.toFixed(2)}V`);
});
