import test from 'node:test';
import assert from 'node:assert/strict';
import { runSuiteCircuit, sampleTraceAt, measureOscillationPeriod } from './test-helpers.mjs';

const SUITE = 'basic_20';

test('01 - Divisor de tensión resistivo cargado (.OP)', () => {
  const r = runSuiteCircuit(SUITE, '01_divisor_tension.cir');
  assert.equal(r.opSol.converged, true);
  assert.ok(Math.abs(r.simResult.traces.out[0] - 4.0) < 1e-4);
});

test('02 - Puente de Wheatstone desequilibrado (.OP)', () => {
  const r = runSuiteCircuit(SUITE, '02_puente_wheatstone.cir');
  assert.equal(r.opSol.converged, true);
  const va = r.simResult.traces.a[0];
  const vb = r.simResult.traces.b[0];
  // Solución analítica nodal exacta: V(a)=6.0247V, V(b)=6.5185V, V(a,b)=-493.8mV
  assert.ok(Math.abs(va - 6.0247) < 1e-3);
  assert.ok(Math.abs(vb - 6.5185) < 1e-3);
  assert.ok(Math.abs((va - vb) - (-0.4938)) < 1e-3);
});

test('03 - Superposición de fuentes independientes V e I (.OP)', () => {
  const r = runSuiteCircuit(SUITE, '03_superposicion_fuentes.cir');
  assert.equal(r.opSol.converged, true);
  // KCL exacto en n2: (V2-15)/500 + V2/1000 + V2/1500 = 0.01 => V2=10.9091V, V3=7.2727V
  assert.ok(Math.abs(r.simResult.traces.n2[0] - 10.9091) < 1e-3);
  assert.ok(Math.abs(r.simResult.traces.n3[0] - 7.2727) < 1e-3);
});

test('04 - Fuentes dependientes VCVS (E) y CCCS (F) (.OP)', () => {
  const r = runSuiteCircuit(SUITE, '04_fuentes_dependientes_vcvs_cccs.cir');
  assert.equal(r.opSol.converged, true);
  assert.ok(Math.abs(r.simResult.traces.out1[0] - 10.0) < 1e-4);
  assert.ok(Math.abs(r.simResult.traces['I(Vsense)'][0] - 0.002) < 1e-6);
  // F1 0 out2 Vsense 10 inyecta +20mA del nodo 0 hacia out2 -> V(out2) = +20.0V
  assert.ok(Math.abs(r.simResult.traces.out2[0] - 20.0) < 1e-4);
});

test('05 - Barrido DC equivalente Thevenin (.DC)', () => {
  const r = runSuiteCircuit(SUITE, '05_barrido_dc_thevenin.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.abs(r.simResult.traces.out[0] - 5.0) < 1e-4);
  assert.ok(Math.abs(r.simResult.traces.out.at(-1) - 0.0) < 1e-4);
});

test('06 - Respuesta escalón RC (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '06_rc_respuesta_escalon.cir');
  assert.equal(r.nonConvergedCount, 0);
  const s = sampleTraceAt(r, 'out', 1e-3);
  assert.ok(Math.abs(s.y - 3.1606) < 0.02);
});

test('07 - Respuesta escalón RL (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '07_rl_respuesta_escalon.cir');
  assert.equal(r.nonConvergedCount, 0);
  const s = sampleTraceAt(r, 'out', 1e-3);
  assert.ok(Math.abs(s.y - 3.6788) < 0.03);
});

test('08 - Circuito RLC subamortiguado (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '08_rlc_subamortiguado.cir');
  assert.equal(r.nonConvergedCount, 0);
  const tr = r.simResult.traces.out;
  const maxV = Math.max(...tr);
  const tPeak = r.simResult.xAxis[tr.indexOf(maxV)];
  assert.ok(Math.abs(tPeak - 314.3e-6) < 10e-6);
  assert.ok(Math.abs(maxV - 9.27) < 0.1);
});

test('09 - Circuito RLC amortiguamiento crítico (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '09_rlc_critico_sobreamortiguado.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.max(...r.simResult.traces.out) <= 5.001);
});

test('10 - Condiciones iniciales .IC y UIC (.TRAN UIC)', () => {
  const r = runSuiteCircuit(SUITE, '10_condiciones_iniciales_ic.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.abs(r.simResult.traces.out[0] - 10.0) < 1e-3);
  const s = sampleTraceAt(r, 'out', 1e-3);
  assert.ok(Math.abs(s.y - 3.6788) < 0.03);
});

test('11 - Filtro pasa bajos RC (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '11_filtro_pasa_bajos_rc.cir');
  const s = sampleTraceAt(r, 'out', 159.15);
  assert.ok(Math.abs(s.y - (-3.01)) < 0.15);
  assert.ok(Math.abs(s.phase - (-45.0)) < 1.0);
});

test('12 - Filtro pasa altos CR (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '12_filtro_pasa_altos_cr.cir');
  const s = sampleTraceAt(r, 'out', 159.15);
  assert.ok(Math.abs(s.y - (-3.01)) < 0.15);
  assert.ok(Math.abs(s.phase - 45.0) < 1.0);
});

test('13 - Resonador RLC serie (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '13_resonador_rlc_serie.cir');
  const s = sampleTraceAt(r, 'out', 1591.55);
  assert.ok(Math.abs(s.y - 20.0) < 0.25);
  assert.ok(Math.abs(s.phase - (-90.0)) < 5.0);
});

test('14 - Filtro notch Doble-T (.AC)', () => {
  const r = runSuiteCircuit(SUITE, '14_filtro_notch_doble_t.cir');
  const minDb = Math.min(...r.simResult.traces.out);
  const fMin = r.simResult.xAxis[r.simResult.traces.out.indexOf(minDb)];
  assert.ok(Math.abs(fMin - 159.15) < 5.0);
  assert.ok(minDb < -50);
});

test('15 - Rectificador media onda con diodo (.TRAN)', () => {
  const r = runSuiteCircuit(SUITE, '15_rectificador_media_onda.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.abs(Math.max(...r.simResult.traces.out) - 4.33) < 0.1);
  assert.ok(Math.abs(Math.min(...r.simResult.traces.out)) < 0.01);
});

test('16 - Recortador Zener (.DC)', () => {
  const r = runSuiteCircuit(SUITE, '16_recortador_zener.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.abs(r.simResult.traces.out[0] - (-0.66)) < 0.05);
  assert.ok(Math.abs(r.simResult.traces.out.at(-1) - 5.18) < 0.08);
});

test('17 - Polarización BJT emisor común (.OP)', () => {
  const r = runSuiteCircuit(SUITE, '17_polarizacion_bjt_emisor_comun.cir');
  assert.equal(r.opSol.converged, true);
  assert.ok(Math.abs(r.simResult.traces.b[0] - 2.00) < 0.05);
  assert.ok(Math.abs(r.simResult.traces.e[0] - 1.32) < 0.05);
  assert.ok(Math.abs(r.simResult.traces.c[0] - 5.87) < 0.2);
  assert.ok(Math.abs(r.simResult.traces['I(Q1)'][0] - 2.78e-3) < 0.15e-3);
});

test('18 - Amplificador BJT emisor común desacoplado (.AC y .TRAN)', () => {
  const rAC = runSuiteCircuit(SUITE, '18_amplificador_bjt_ac_tran.cir', { simType: 'AC', acPoints: '20', acStart: '10', acStop: '1Meg' });
  const s = sampleTraceAt(rAC, 'out', 10000);
  assert.ok(Math.abs(s.y - 45.35) < 0.6);
  assert.ok(Math.abs(Math.abs(s.phase) - 180.0) < 3.0);

  const rTRAN = runSuiteCircuit(SUITE, '18_amplificador_bjt_ac_tran.cir', { simType: 'TRAN', tranStep: '10u', tranStop: '3m' });
  assert.equal(rTRAN.nonConvergedCount, 0);
});

test('19 - Inversor CMOS estático (.DC)', () => {
  const r = runSuiteCircuit(SUITE, '19_inversor_cmos_estatico_dinamico.cir');
  assert.equal(r.nonConvergedCount, 0);
  assert.ok(Math.abs(r.simResult.traces.out[0] - 5.0) < 1e-3);
  assert.ok(Math.abs(r.simResult.traces.out.at(-1) - 0.0) < 1e-3);
  const mid = sampleTraceAt(r, 'in', 2.5);
  assert.ok(mid.y > 2.4 && mid.y < 2.9);
});

test('20 - Oscilador de relajación con OpAmp tanh (.TRAN UIC)', () => {
  const r = runSuiteCircuit(SUITE, '20_oscilador_relajacion_opamp.cir');
  const period = measureOscillationPeriod(r, 'out', 0);
  assert.ok(period !== null && Math.abs(period - 2.197e-3) < 0.05e-3);
});
