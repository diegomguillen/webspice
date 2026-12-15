import test from 'node:test';
import assert from 'node:assert/strict';
import { runSuiteCircuit, sampleTraceAt, measureOscillationPeriod } from './test-helpers.mjs';

const SUITE = 'advanced_30';

test('21 - Girador ideal con VCCS G (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '21_vccs_g_girador.cir');
  const s = sampleTraceAt(r, 'a', 159.15);
  assert.ok(Math.abs(s.y - (-3.01)) < 0.15);
});

test('22 - Amplificador de transresistencia CCVS H (.OP)', () => {
  const r = runSuiteCircuit(SUITE, '22_ccvs_h_transresistencia.cir');
  assert.equal(r.opSol.converged, true);
  assert.ok(Math.abs(r.simResult.traces['I(Vsense)'][0] - 0.002) < 1e-6);
  assert.ok(Math.abs(r.simResult.traces.out[0] - 10.0) < 1e-4);
});

test('23 - Red escalera DAC R-2R de 4 bits (.OP)', () => {
  const r = runSuiteCircuit(SUITE, '23_red_escalera_r2r_4bit.cir');
  assert.equal(r.opSol.converged, true);
  assert.ok(Math.abs(r.simResult.traces.n3[0] - 3.4375) < 1e-4);
});

test('24 - Transformador acoplado magnéticamente K (.TRAN y .AC)', () => {
  const rTRAN = runSuiteCircuit(SUITE, '24_transformador_ideal_acoplado.cir', { simType: 'TRAN', tranStep: '10u', tranStop: '3m' });
  assert.equal(rTRAN.nonConvergedCount, 0);
  const vPeak = Math.max(...rTRAN.simResult.traces.s);
  assert.ok(Math.abs(vPeak - 4.97) < 0.1);

  const rAC = runSuiteCircuit(SUITE, '24_transformador_ideal_acoplado.cir', { simType: 'AC', acPoints: '10', acStart: '100', acStop: '10k' });
  const s = sampleTraceAt(rAC, 's', 2000);
  assert.ok(Math.abs(s.y - (-6.02)) < 0.25);
});

test('25 - Línea de transmisión sin pérdidas T (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '25_linea_transmision_sin_perdidas.cir');
  assert.equal(r.nonConvergedCount, 0);
  const sBefore = sampleTraceAt(r, 'b', 5e-9);
  const sAfter = sampleTraceAt(r, 'b', 15e-9);
  assert.ok(Math.abs(sBefore.y) < 0.01);
  assert.ok(Math.abs(sAfter.y - 1.5) < 0.02);
});

test('26 - Filtro Butterworth pasa bajos 3er orden (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '26_filtro_butterworth_3orden_ac.cir');
  const dc = sampleTraceAt(r, 'out', 10);
  const fc = sampleTraceAt(r, 'out', 1000);
  assert.ok(Math.abs(dc.y) < 0.05);
  assert.ok(Math.abs(fc.y - (-3.01)) < 0.15);
});

test('27 - Filtro Chebyshev 3er orden rizado 0.5dB (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '27_filtro_chebyshev_ripple_ac.cir');
  const fc = sampleTraceAt(r, 'out', 1000);
  assert.ok(Math.abs(fc.y - (-0.50)) < 0.1);
});

test('28 - Filtro activo Sallen-Key con .SUBCKT (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '28_filtro_activo_sallen_key.cir');
  const fc = sampleTraceAt(r, 'out', 1591.55);
  assert.ok(Math.abs(fc.y - (-3.01)) < 0.15);
  assert.ok(Math.abs(fc.phase - (-90.0)) < 1.5);
});

test('29 - Filtro activo pasa banda MFB (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '29_filtro_activo_mfb_bandpass.cir');
  // Con C=10n, R1||R2=100, Rf=10k, la frecuencia central real es f0 = 15.915 kHz
  const f0 = sampleTraceAt(r, 'out', 15915.5);
  assert.ok(f0.y > -20);
  const f1k5 = sampleTraceAt(r, 'out', 1591.55);
  assert.ok(Math.abs(f1k5.y - (-19.91)) < 0.25);
});

test('30 - Barrido paramétrico .PARAM y .STEP PARAM (.AC)', () => {
  const probe = runSuiteCircuit(SUITE, '30_barrido_parametrico_step.cir');
  const vals = probe.simDirective.stepParam.values;
  assert.deepEqual(vals, ['1k', '10k', '100k']);
  const fcs = vals.map(v => {
    const r = runSuiteCircuit(SUITE, '30_barrido_parametrico_step.cir', null, { rload_val: v });
    const dcDb = r.simResult.traces.out[0];
    const idx = r.simResult.traces.out.findIndex(db => db <= dcDb - 3.01);
    return r.simResult.xAxis[idx];
  });
  // fc decrece al aumentar Rload: 1k (~3.18kHz) > 10k (~1.75kHz) > 100k (~1.61kHz)
  assert.ok(fcs[0] > fcs[1] && fcs[1] >= fcs[2]);
});

test('31 - Análisis térmico .TEMP y TC1 en resistencia (.OP)', () => {
  const probe = runSuiteCircuit(SUITE, '31_analisis_temperatura_temp.cir');
  const temps = probe.simDirective.tempList;
  assert.deepEqual(temps, [0, 25, 75, 125]);
  const vOuts = temps.map(tC => {
    const r = runSuiteCircuit(SUITE, '31_analisis_temperatura_temp.cir', { ambientTempC: tC });
    assert.equal(r.opSol.converged, true);
    return r.simResult.traces.out[0];
  });
  // V(out) decrece monótonamente con la temperatura (~-1.7 mV/C)
  assert.ok(vOuts[0] > 0.70 && vOuts[0] < 0.78);
  assert.ok(vOuts[0] > vOuts[1] && vOuts[1] > vOuts[2] && vOuts[2] > vOuts[3]);
  assert.ok(vOuts[3] > 0.45 && vOuts[3] < 0.56);
});

test('32 - Rectificador onda completa puente de Graetz (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '32_rectificador_puente_graetz.cir');
  assert.equal(r.nonConvergedCount, 0);
  const half = r.simResult.traces.dc_p.slice(Math.floor(r.simResult.traces.dc_p.length / 2));
  const vMax = Math.max(...half);
  const ripple = vMax - Math.min(...half);
  assert.ok(Math.abs(vMax - 10.55) < 0.25);
  assert.ok(ripple > 0.25 && ripple < 0.65);
});

test('33 - Doblador de tensión Villard/Greinacher (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '33_doblador_tension_villard.cir');
  assert.equal(r.nonConvergedCount, 0);
  const vEnd = r.simResult.traces.out.at(-1);
  assert.ok(Math.abs(vEnd - 18.6) < 0.35);
});

test('34 - Fijador de nivel positivo DC Clamper (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '34_fijador_nivel_clamper.cir');
  assert.equal(r.nonConvergedCount, 0);
  const half = r.simResult.traces.out.slice(Math.floor(r.simResult.traces.out.length / 2));
  assert.ok(Math.abs(Math.min(...half) - (-0.67)) < 0.1);
  assert.ok(Math.abs(Math.max(...half) - 9.33) < 0.1);
});

test('35 - Espejo de corriente BJT Wilson converge en todos los pasos (.DC)', () => {
  const r = runSuiteCircuit(SUITE, '35_espejo_corriente_bjt_wilson.cir');
  assert.equal(r.nonConvergedCount, 0);
});

test('36 - Par diferencial BJT (.DC y .AC)', () => {
  const rAC = runSuiteCircuit(SUITE, '36_par_diferencial_bjt.cir', { simType: 'AC', acPoints: '10', acStart: '100', acStop: '100k' });
  const c1 = sampleTraceAt(rAC, 'c1', 1000);
  const c2 = sampleTraceAt(rAC, 'c2', 1000);
  const admDb = 20 * Math.log10(Math.pow(10, c1.y / 20) + Math.pow(10, c2.y / 20));
  assert.ok(Math.abs(admDb - 45.0) < 0.6);
});

test('37 - Amplificador Clase AB Push-Pull (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '37_amplificador_clase_ab_push_pull.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.abs(Math.max(...r.simResult.traces.out) - 2.95) < 0.05);
  assert.ok(Math.abs(Math.min(...r.simResult.traces.out) - (-2.95)) < 0.05);
});

test('38 - Fuente de corriente constante con JFET canal N (.DC)', () => {
  const r = runSuiteCircuit(SUITE, '38_fuente_corriente_jfet.cir');
  assert.equal(r.nonConvergedCount, 0);
  // Solución exacta Shichman-Hodges para BETA=1.6m, VTO=-2.5, RS=220, LAMBDA=0.01 @ VDD=15V: ~4.35 mA
  const i15 = -r.simResult.traces['I(VDD)'][13];
  assert.ok(Math.abs(i15 - 4.35e-3) < 0.1e-3);
});

test('39 - Amplificador fuente común MOSFET (.OP y .AC)', () => {
  const rOP = runSuiteCircuit(SUITE, '39_amplificador_fuente_comun_mosfet.cir', { simType: 'OP' });
  assert.equal(rOP.opSol.converged, true);
  assert.ok(Math.abs(rOP.simResult.traces.g[0] - 5.0) < 1e-3);
  const rAC = runSuiteCircuit(SUITE, '39_amplificador_fuente_comun_mosfet.cir', { simType: 'AC', acPoints: '20', acStart: '10', acStop: '1Meg' });
  const s = sampleTraceAt(rAC, 'out', 10000);
  assert.ok(Number.isFinite(s.y));
});

test('40 - Convertidor DC-DC Buck con interruptor SW (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '40_convertidor_buck_lazo_abierto.cir');
  assert.equal(r.nonConvergedCount, 0);
  const vEnd = r.simResult.traces.out.at(-1);
  assert.ok(vEnd > 4.0 && vEnd < 6.5);
});

test('41 - Convertidor DC-DC Boost con interruptor SW (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '41_convertidor_boost_lazo_abierto.cir');
  assert.equal(r.nonConvergedCount, 0);
  const vEnd = r.simResult.traces.out.at(-1);
  assert.ok(vEnd > 8.0 && vEnd < 10.5);
});

test('42 - Controlador PID analógico en lazo cerrado (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '42_controlador_pid_analogico.cir');
  assert.equal(r.nonConvergedCount, 0);
  const vEnd = r.simResult.traces.out.at(-1);
  assert.ok(Math.abs(vEnd - 2.0) < 0.15);
});

test('43 - Oscilador Puente de Wien con diodos (.TRAN UIC)', () => {
  const r = runSuiteCircuit(SUITE, '43_oscilador_puente_wien.cir');
  const tr = r.simResult.traces.out;
  assert.ok(Math.max(...tr) > 0.6 && Math.min(...tr) < -0.6);
  const period = measureOscillationPeriod(r, 'out', 0);
  assert.ok(period !== null && Math.abs((1 / period) - 1591.55) < 150);
});

test('44 - Oscilador Colpitts base común BJT (.TRAN UIC)', () => {
  const r = runSuiteCircuit(SUITE, '44_oscilador_colpitts_bjt.cir');
  assert.equal(r.nonConvergedCount, 0);
  const tr = r.simResult.traces.c;
  assert.ok(Math.max(...tr) - Math.min(...tr) > 0.5);
});

test('45 - Disparador Schmitt regenerativo BJT con PWL (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '45_disparador_schmitt_bjt.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.max(...r.simResult.traces.in) >= 4.9);
  assert.ok(Math.max(...r.simResult.traces.out) > 4.0 && Math.min(...r.simResult.traces.out) < 2.0);
});

test('46 - Oscilador en anillo CMOS 5 etapas (.TRAN UIC)', () => {
  const r = runSuiteCircuit(SUITE, '46_oscilador_anillo_cmos_5etapas.cir');
  assert.equal(r.nonConvergedCount, 0);
  const tr = r.simResult.traces.n1;
  assert.ok(Math.max(...tr) > 3.1 && Math.min(...tr) < 0.2);
  const period = measureOscillationPeriod(r, 'n1', 1.65);
  assert.ok(period !== null && period > 0);
});

test('47 - Biestable SR NAND CMOS (.TRAN UIC)', () => {
  const r = runSuiteCircuit(SUITE, '47_biestable_sr_nand_cmos.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(sampleTraceAt(r, 'q', 4e-9).y > 3.0);
  assert.ok(sampleTraceAt(r, 'q', 8e-9).y > 3.0);
  assert.ok(sampleTraceAt(r, 'q', 14e-9).y < 0.3);
});

test('48 - Multiplicador analógico Celda de Gilbert (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '48_multiplicador_analogico_gilbert.cir');
  assert.equal(r.nonConvergedCount, 0);
  const tr = r.simResult.traces.out1;
  assert.ok(Math.max(...tr) - Math.min(...tr) > 1.0);
});

test('49 - Circuito caótico de Chua con fuente B y abs (.TRAN UIC)', () => {
  const r = runSuiteCircuit(SUITE, '49_circuito_caotico_chua.cir');
  assert.equal(r.nonConvergedCount, 0);
  const v1 = r.simResult.traces.v1;
  assert.ok(Math.max(...v1) > 1.5 && Math.min(...v1) < -1.5);
  assert.ok(Math.max(...v1) < 5.0 && Math.min(...v1) > -5.0);
});

test('50 - Línea RC distribuida de 100 nodos (.TRAN y .AC)', () => {
  const rTRAN = runSuiteCircuit(SUITE, '50_red_distribucion_rc_100nodos.cir', { simType: 'TRAN', tranStep: '10u', tranStop: '5m' });
  assert.equal(rTRAN.nonConvergedCount, 0);
  const s = sampleTraceAt(rTRAN, 'n100', 0.5e-3);
  assert.ok(Math.abs(s.y - 3.10) < 0.15);

  const rAC = runSuiteCircuit(SUITE, '50_red_distribucion_rc_100nodos.cir', { simType: 'AC', acPoints: '20', acStart: '1', acStop: '100k' });
  assert.ok(rAC.simResult.traces.n100[0] > -0.1);
});
