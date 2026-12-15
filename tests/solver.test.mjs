import test from 'node:test';
import assert from 'node:assert/strict';

import { parseSpiceValue } from '../js/utils.js';
import { APP } from '../js/state.js';
import { DEFAULT_SPICE_LIBRARY } from '../js/components.js';
import { PRESET_CIRCUITS } from '../js/presets.js';
import { parseSpiceLibraryText, parseNetlistTextToCircuit } from '../js/spice-parser.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';

test('parseSpiceValue maneja sufijos SI incluyendo femto (f) y unidades', () => {
  assert.ok(Math.abs(parseSpiceValue('10f') - 10e-15) < 1e-20);
  assert.ok(Math.abs(parseSpiceValue('14.34f') - 14.34e-15) < 1e-20);
  assert.ok(Math.abs(parseSpiceValue('100nF') - 100e-9) < 1e-15);
  assert.ok(Math.abs(parseSpiceValue('4.7kΩ') - 4700) < 1e-9);
  assert.ok(Math.abs(parseSpiceValue('1Meg') - 1e6) < 1e-3);
  assert.ok(Math.abs(parseSpiceValue('10mA') - 0.01) < 1e-9);
  assert.ok(Math.abs(parseSpiceValue('1kHz') - 1000) < 1e-9);
});

test('parseSpiceLibraryText extrae .MODEL, .SUBCKT y marcador @others', () => {
  const lib = `
* @others
.SUBCKT mun2237t1g 1 2 3
QOUT 1 4 3 qmodel
R1 2 4 47000
R2 4 3 22000
.MODEL qmodel npn
+IS=1.36178e-13 BF=272.889 NF=1.22615 VAF=10
.ENDS
`;
  const { subckts } = parseSpiceLibraryText(lib);
  assert.ok(subckts.mun2237t1g);
  assert.equal(subckts.mun2237t1g.isOthers, true);
  assert.equal(subckts.mun2237t1g.compatType, 'NPN');
  assert.deepEqual(subckts.mun2237t1g.pins, ['1', '2', '3']);
  assert.equal(subckts.mun2237t1g.lines.length, 3);
  assert.ok(Math.abs(parseSpiceValue(subckts.mun2237t1g.models.qmodel.params.IS) - 1.36178e-13) < 1e-20);
});

test('Divisor de tensión DC (.OP) cumple Ley de Ohm exacta', () => {
  const net = `
V1 in 0 DC 12
R1 in out 2k
R2 out 0 1k
.OP
.END
`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const { opSol, simResult, nonConvergedCount } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 40 });
  assert.equal(opSol.converged, true);
  assert.equal(nonConvergedCount, 0);
  const vOut = simResult.traces.out[0];
  assert.ok(Math.abs(vOut - 4.0) < 1e-6, `Esperado 4.0V, obtenido ${vOut}`);
  const iR1 = simResult.traces['I(R1)'][0];
  assert.ok(Math.abs(iR1 - 0.004) < 1e-6, `Esperado 4mA, obtenido ${iR1}`);
});

test('Amplificador Inversor OpAmp (.OP) da ganancia exacta -Rf/Rin', () => {
  const net = `
V1 in 0 DC 1
Rin in inv 1k
Rf inv out 4.7k
U1 0 inv out TL072
.MODEL TL072 OPAMP(GAIN=200k VSAT=13.5)
.OP
.END
`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const { simResult } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 40 });
  const vOut = simResult.traces.out[0];
  assert.ok(Math.abs(vOut - (-4.7)) < 1e-3, `Esperado -4.7V, obtenido ${vOut}`);
});

test('Filtro RC en .TRAN coincide con respuesta exponencial analítica', () => {
  const net = `
V1 in 0 DC 5
R1 in out 1k
C1 out 0 1u
.END
`;
  // Forzar arranque desde 0V usando un pulso que sube en t=0
  const circuit = {
    nodeNames: ['in', 'out'],
    nodeIdx: { '0': -1, in: 0, out: 1 },
    numNodes: 2,
    numBranches: 1,
    elements: [
      { type: 'V', name: 'V1', n1: 0, n2: -1, branch: 0, wave: 'SIN', dc: 0, sinOffset: 5, sinAmp: 0, sinFreq: 1, acMag: 0, acPhase: 0, pulseV1: 0, pulseV2: 5, pulseFreq: 100, pulseDuty: 0.5 },
      { type: 'R', name: 'R1', n1: 0, n2: 1, val: 1000 },
      { type: 'C', name: 'C1', n1: 1, n2: -1, val: 1e-6, vPrev: 0, iPrev: 0 }
    ]
  };
  const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
    simType: 'TRAN',
    tranStop: '1m',
    tranStep: '5u',
    tranMethod: 'TRAP',
    ambientTempC: 40
  });
  assert.equal(nonConvergedCount, 0);
  const vEnd = simResult.traces.out.at(-1);
  const expected = 5 * (1 - Math.exp(-1)); // tau = 1ms -> 3.16060279V
  assert.ok(Math.abs(vEnd - expected) < 0.02, `Esperado ~${expected.toFixed(4)}V, obtenido ${vEnd.toFixed(4)}V`);
});

test('Filtro RC en .AC presenta -3.01 dB y -45° en frecuencia de corte fc', () => {
  const fc = 1000;
  const r = 1000;
  const c = 1 / (2 * Math.PI * r * fc);
  const circuit = {
    nodeNames: ['in', 'out'],
    nodeIdx: { '0': -1, in: 0, out: 1 },
    numNodes: 2,
    numBranches: 1,
    elements: [
      { type: 'V', name: 'V1', n1: 0, n2: -1, branch: 0, wave: 'DC', dc: 0, acMag: 1, acPhase: 0 },
      { type: 'R', name: 'R1', n1: 0, n2: 1, val: r },
      { type: 'C', name: 'C1', n1: 1, n2: -1, val: c, vPrev: 0, iPrev: 0 }
    ]
  };
  const { simResult } = runCircuitAnalysis(circuit, {
    simType: 'AC',
    acStart: '100',
    acStop: '10k',
    acPoints: '50',
    ambientTempC: 40
  });
  const idxFc = simResult.xAxis.findIndex(f => Math.abs(f - 1000) < 30);
  assert.ok(idxFc >= 0);
  const dbAtFc = simResult.traces.out[idxFc];
  const phAtFc = simResult.phases.out[idxFc];
  assert.ok(Math.abs(dbAtFc - (-3.01)) < 0.25, `Esperado ~-3.01 dB, obtenido ${dbAtFc.toFixed(2)} dB`);
  assert.ok(Math.abs(phAtFc - (-45)) < 1.5, `Esperado ~-45°, obtenido ${phAtFc.toFixed(2)}°`);
});

test('BJT en saturación (mun2237t1g) coincide con TINA Simulator', () => {
  const net = `
V1 vcc 0 DC 5
R1 vcc col 1k
V2 vin 0 DC 5
XQ1 col vin 0 mun2237t1g
.SUBCKT mun2237t1g 1 2 3
QOUT 1 4 3 qmodel
R1 2 4 47000
R2 4 3 22000
.MODEL qmodel npn
+IS=1.36178e-13 BF=272.889 NF=1.22615 VAF=10
+BR=2.19418 NR=1.2849
.ENDS
.OP
.END
`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const { opSol, simResult } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 40 });
  assert.equal(opSol.converged, true);
  const vCol = simResult.traces.col[0];
  const iR1 = simResult.traces['I(R1)'][0];
  const iV2 = Math.abs(simResult.traces['I(V2)'][0]);
  assert.ok(vCol > 0.05 && vCol < 0.25, `V_CE(sat) esperado ~0.11V, obtenido ${vCol}`);
  assert.ok(Math.abs(iR1 - 4.89e-3) < 0.1e-3, `I_C esperado ~4.89mA, obtenido ${iR1}`);
  assert.ok(Math.abs(iV2 - 89.26e-6) < 5e-6, `I_B esperado ~89.3uA, obtenido ${iV2}`);
});

test('Conservación de potencia (balance energético) en red resistiva', () => {
  const net = `
V1 a 0 DC 10
R1 a b 100
R2 b 0 200
R3 b 0 200
.OP
.END
`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const { simResult } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 40 });
  const pSource = simResult.traces['P(V1)'][0];
  const pLoads = simResult.traces['P(R1)'][0] + simResult.traces['P(R2)'][0] + simResult.traces['P(R3)'][0];
  assert.ok(Math.abs(pSource - pLoads) < 1e-6, `Desbalance de potencia: fuente=${pSource}, cargas=${pLoads}`);
});

test('Barrido .DC en Diodo Zener (1N4733A, 5.1V) converge en todos los pasos', () => {
  const net = `
V1 src 0 DC 1
R1 src vd 100
D1 0 vd 1N4733A
.MODEL 1N4733A D(IS=10f N=1.15 RS=1.2 BV=5.1 IBV=1m)
.DC V1 -6 1.2 0.02
.END
`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
    simType: 'DC',
    dcSource: 'V1',
    dcStart: '-6',
    dcStop: '1.2',
    dcStep: '0.02',
    ambientTempC: 27
  });
  assert.equal(nonConvergedCount, 0);
  // Cuando V1 = -6V (K=-6V, A=0 -> vd = +6V? No: D1 0 vd -> A=0, K=vd. En V1=-6V, vd=-6V, D1 en directa!
  // En preset diode_iv, D1 está rotado -90: A=GND(0), K=vd -> al revés: cuando V1=+6V o -6V,
  // aquí probamos tanto directa (vd < 0 -> ~-0.7V) como ruptura Zener (vd > 5.1V o en preset D1 K=vd: V1=-6V -> directa ~-0.7V, V1=+6V -> Zener +5.1V)):
  const vAtMinus6 = simResult.traces.vd[0];
  assert.ok(vAtMinus6 < -0.5 && vAtMinus6 > -1.2, `Esperado conducción directa ~-0.7V, obtenido ${vAtMinus6}`);
});

test('LED con IS ultra-bajo (LTST-C191KRKT, IS=1.216e-37) + MUN5237/MUN5137 coincide con TINA', () => {
  const net = `
XQ1 fca_out fca 0 mun2237t1g
XQ2 c2 fca vcc mun5137t1g
XD1 led_a 0 LTST-C191KRKT
R1 vcc fca 100k
R2 vcc fca 5.1k
R3 fca_out vcc 11.1k
R4 c2 led_a 680
V1 vcc 0 DC 5
V_HALL fca 0 DC 0
.SUBCKT mun2237t1g 1 2 3
QOUT 1 4 3 qmodel
R1 2 4 47000
R2 4 3 22000
.MODEL qmodel npn IS=1.36178e-13 BF=272.889 NF=1.22615 VAF=10 BR=2.19418 NR=1.2849
.ENDS
.SUBCKT mun5137t1g 1 2 3
QOUT 1 4 3 qmodel
R1 2 4 47000
R2 4 3 22000
.MODEL qmodel pnp IS=1.36178e-13 BF=272.889 NF=1.22615 VAF=10 BR=2.19418 NR=1.2849
.ENDS
.SUBCKT LTST-C191KRKT 1 2
D1 1 2 D_LTST-C191KRKT
.MODEL D_LTST-C191KRKT D ( IS=1.2161e-37 N=0.8690 RS=5.9800 BV=5 IBV=1.00e-5 CJO=1.50e-11 EG=1.9 )
.ENDS LTST-C191KRKT
.OP
.END
`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const { opSol, simResult } = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 27 });
  assert.equal(opSol.converged, true);
  assert.ok(Math.abs(simResult.traces.fca_out[0] - 5.0) < 1e-3);
  assert.ok(Math.abs(simResult.traces.led_a[0] - 1.816) < 0.05, `Vf LED esperado ~1.82V, obtenido ${simResult.traces.led_a[0]}`);
  assert.ok(Math.abs(simResult.traces['I(XD1)'][0] - 4.54e-3) < 0.15e-3, `I_LED esperado ~4.5mA, obtenido ${simResult.traces['I(XD1)'][0]}`);
  assert.ok(Math.abs(Math.abs(simResult.traces['I(V_HALL)'][0]) - 1.12e-3) < 0.02e-3, `I_HALL esperado ~1.12mA, obtenido ${simResult.traces['I(V_HALL)'][0]}`);
});

test('parseSpiceLibraryText detecta orden de pines de .SUBCKT y advierte si no coincide', () => {
  const lib = `
.SUBCKT mun2237t1g 1 2 3
QOUT 1 4 3 qmodel
R1 2 4 47000
R2 4 3 22000
.MODEL qmodel npn IS=1e-13 BF=270
.ENDS
.SUBCKT FET_GDS G D S
M1 D G S S MMOD
.MODEL MMOD NMOS(VTO=2 KP=1)
.ENDS
.SUBCKT FET_4PIN D G S TJ
M1 D G S S MMOD
.MODEL MMOD NMOS(VTO=2 KP=1)
.ENDS
`;
  const parsed = parseSpiceLibraryText(lib);
  assert.equal(parsed.subckts.mun2237t1g.pinStatus, 'ok');
  assert.deepEqual(parsed.subckts.mun2237t1g.pinInfo.map(p => p.role), ['C', 'B', 'E']);
  assert.equal(parsed.subckts.FET_GDS.pinStatus, 'mismatch');
  assert.ok(parsed.subckts.FET_GDS.pinWarning.includes('G, D, S'));
  assert.equal(parsed.subckts.FET_4PIN.pinStatus, 'mismatch');
  assert.ok(parsed.subckts.FET_4PIN.pinWarning.includes('4 pines'));
});

test('OPAMP5 LM358: saturación asimétrica (VOL~20mV, VOH~VCC-1.5V) y límite modo común', () => {
  const lib = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
  const runCase = (vinVal, vccVal = 5) => {
    const net = `
Vcc vcc 0 DC ${vccVal}
Vin in 0 DC ${vinVal}
Rg fb 0 1k
Rf out fb 20k
U1 in fb vcc 0 out LM358
.OP
.END
`;
    const { circuit } = parseNetlistTextToCircuit(net, lib.models, lib.subckts);
    return runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 27 });
  };

  // Entrada 0V en fuente simple: no baja a tensión negativa, se queda cerca de VOL ~ 20mV
  const resZero = runCase(0);
  assert.equal(resZero.opSol.converged, true);
  assert.ok(resZero.simResult.traces.out[0] >= 0 && resZero.simResult.traces.out[0] < 0.08,
    `Salida a 0V esperada ~0.02V, obtenida ${resZero.simResult.traces.out[0]}`);

  // Zona lineal: Vin=0.1V -> 21 * (0.1 - 0.002) = ~2.058V
  const resLin = runCase(0.1);
  assert.ok(Math.abs(resLin.simResult.traces.out[0] - 2.058) < 0.05,
    `Salida lineal esperada ~2.06V, obtenida ${resLin.simResult.traces.out[0]}`);

  // Saturación superior LM358: Vin=0.5V -> satura en ~VCC - 1.5V = 3.5V
  const resSat = runCase(0.5);
  assert.ok(Math.abs(resSat.simResult.traces.out[0] - 3.5) < 0.08,
    `Saturación alta esperada ~3.50V, obtenida ${resSat.simResult.traces.out[0]}`);

  // Modo común fuera de rango (ambas entradas sobre VCC-1.5V=3.5V, V+ > V-):
  // un OpAmp ideal daría +VOH (3.5V), pero el LM358 real pierde modo común y recorta hacia abajo
  const netCmFail = `
Vcc vcc 0 DC 5
Vp vp 0 DC 4.3
Vm vm 0 DC 4.2
U1 vp vm vcc 0 out LM358
.OP
.END
`;
  const { circuit: cCm } = parseNetlistTextToCircuit(netCmFail, lib.models, lib.subckts);
  const resCm = runCircuitAnalysis(cCm, { simType: 'OP', ambientTempC: 27 });
  assert.ok(resCm.simResult.traces.out[0] < 1.0,
    `Fuera de modo común LM358 debe recortar/caer, obtenido ${resCm.simResult.traces.out[0]}`);
});

test('OPAMP5 LM358: ancho de banda GBW en .AC y Slew Rate en .TRAN', () => {
  const lib = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
  // Punto DC lineal: 0.25V * 20 = 5.0V (dentro de [0.02V .. 10.5V] con Vcc=12V)
  const netAc = `
Vcc vcc 0 DC 12
Vin in 0 DC 0.25 AC 1
Rg fb 0 1k
Rf out fb 19k
U1 in fb vcc 0 out LM358
.AC DEC 20 1k 1Meg
.END
`;
  const { circuit: cAc } = parseNetlistTextToCircuit(netAc, lib.models, lib.subckts);
  const resAc = runCircuitAnalysis(cAc, { simType: 'AC', acPoints: '20', acStart: '1k', acStop: '1Meg', ambientTempC: 27 });
  // Ganancia DC = 20 (+26.02 dB); fc ≈ 1MHz / 20 = 50 kHz (-3dB ≈ +23 dB)
  const gLow = resAc.simResult.traces.out[0];
  const idx50k = resAc.simResult.xAxis.findIndex(f => f >= 50e3);
  const g50k = resAc.simResult.traces.out[idx50k];
  assert.ok(Math.abs(gLow - 26.02) < 0.3, `Ganancia baja frec. esperada ~26 dB, obtenida ${gLow}`);
  assert.ok(Math.abs((gLow - g50k) - 3.0) < 1.0, `Caída a 50kHz esperada ~3dB, obtenida ${gLow - g50k}`);

  // Slew rate en seguidor ante escalón 0.5V -> 3.5V (ΔV = 3V, SR=0.3V/us -> ~10us)
  const netSr = `
Vcc vcc 0 DC 12
Vin in 0 PULSE(0.5 3.5 10u 10n 10n 50u 100u)
U1 in out vcc 0 out LM358
.TRAN 0.5u 40u
.END
`;
  const { circuit: cSr } = parseNetlistTextToCircuit(netSr, lib.models, lib.subckts);
  const resSr = runCircuitAnalysis(cSr, { simType: 'TRAN', tranStep: '0.5u', tranStop: '40u', ambientTempC: 27 });
  assert.equal(resSr.nonConvergedCount, 0);
  const idx15u = resSr.simResult.xAxis.findIndex(t => t >= 15e-6);
  const idx35u = resSr.simResult.xAxis.findIndex(t => t >= 35e-6);
  // A t=15us (5us tras el escalón), debe haber subido aprox. 0.5 + 5us*0.3V/us = ~2.0V (no 3.5V)
  assert.ok(resSr.simResult.traces.out[idx15u] > 1.4 && resSr.simResult.traces.out[idx15u] < 2.6,
    `Rampa slew rate a 15us esperada ~2.0V, obtenida ${resSr.simResult.traces.out[idx15u]}`);
  assert.ok(Math.abs(resSr.simResult.traces.out[idx35u] - 3.5) < 0.05,
    `Estado estacionario esperado ~3.5V, obtenido ${resSr.simResult.traces.out[idx35u]}`);
});

test('Preset current_sense_lm358 simula sensado de corriente low-side con shunt y LM358', () => {
  const lib = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
  APP.spiceModels = lib.models;
  APP.spiceSubckts = lib.subckts;
  const preset = PRESET_CIRCUITS.current_sense_lm358;
  APP.components = JSON.parse(JSON.stringify(preset.components));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  updateTopologyAndNetlist();
  const circuit = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(circuit, {
    simType: preset.simType,
    tranStep: preset.tranStep,
    tranStop: preset.tranStop,
    ambientTempC: 27
  });
  assert.equal(res.nonConvergedCount, 0);
  const iShunt = res.simResult.traces['I(Rshunt)'];
  const iMax = Math.max(...iShunt);
  const iMin = Math.min(...iShunt);
  assert.ok(Math.abs(iMax - 12 / 12.1) < 0.02, `Corriente pico shunt esperada ~0.992A, obtenida ${iMax}`);
  assert.ok(Math.abs(iMin) < 0.01, `Corriente mínima esperada ~0A, obtenida ${iMin}`);
  // Salida del LM358 (nodo conectado al pin OUT de U1): pico ~ 21 * (0.0992 - 0.002) ≈ 2.04V, mínimo ~0.02V
  const u1El = circuit.elements.find(e => e.type === 'OPAMP5' && e.name === 'U1');
  const outNodeName = circuit.nodeNames[u1El.nOut];
  const vOut = res.simResult.traces[outNodeName];
  assert.ok(Math.abs(Math.max(...vOut) - 2.04) < 0.08, `Vout pico esperado ~2.04V, obtenido ${Math.max(...vOut)}`);
  assert.ok(Math.min(...vOut) >= 0 && Math.min(...vOut) < 0.06, `Vout mínimo esperado ~0.02V, obtenido ${Math.min(...vOut)}`);
});

test('Preset mcu_gpio_esd protege GPIO 3.3V ante descarga ESD de 500V con TVS + Rserie + BAT54', () => {
  const lib = parseSpiceLibraryText(DEFAULT_SPICE_LIBRARY);
  APP.spiceModels = lib.models;
  APP.spiceSubckts = lib.subckts;
  const preset = PRESET_CIRCUITS.mcu_gpio_esd;
  assert.ok(preset, 'Falta preset mcu_gpio_esd');
  APP.components = JSON.parse(JSON.stringify(preset.components));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  updateTopologyAndNetlist();
  const circuit = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(circuit, {
    simType: preset.simType,
    tranStep: preset.tranStep,
    tranStop: preset.tranStop,
    ambientTempC: 27
  });
  assert.equal(res.nonConvergedCount, 0);

  const rEsdEl = circuit.elements.find(e => e.name === 'R_esd');
  const rGpioEl = circuit.elements.find(e => e.name === 'R_gpio');
  const vInMax = Math.max(...res.simResult.traces[circuit.nodeNames[rEsdEl.n1]]);
  const vTvsMax = Math.max(...res.simResult.traces[circuit.nodeNames[rEsdEl.n2]]);
  const vGpioMax = Math.max(...res.simResult.traces[circuit.nodeNames[rGpioEl.n1]]);
  const iTvsMax = Math.max(...res.simResult.traces['I(D_TVS)'].map(Math.abs));

  assert.ok(vInMax > 490, `Pulso ESD entrada esperado ~500V, obtuvo ${vInMax}`);
  assert.ok(vTvsMax > 4.9 && vTvsMax < 5.6, `TVS SMBJ5.0CA debe clampar ~5.2V, obtuvo ${vTvsMax}`);
  assert.ok(vGpioMax > 3.35 && vGpioMax < 3.7, `Pin GPIO con R_ser+BAT54 debe quedar limitado a <3.7V, obtuvo ${vGpioMax}`);
  assert.ok(iTvsMax > 1.3 && iTvsMax < 1.6, `Corriente pico por D_TVS esperada ~1.5A, obtuvo ${iTvsMax}`);
});
