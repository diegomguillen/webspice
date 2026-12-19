import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isComponentCheckable,
  getCheckerModesForType,
  specFromSchematicComponent,
  specFromLibraryModel,
  specFromLibrarySubckt,
  auditComponentSpec,
  runComponentCheck,
  computeAxisBounds,
  sampleCurvesAtX,
  parseCheckerXInput,
  formatCheckerXInput
} from '../js/component-checker.js';
import { parseSpiceLibraryText } from '../js/spice-parser.js';

test('isComponentCheckable y modos por familia', () => {
  assert.equal(isComponentCheckable('DS'), true);
  assert.equal(isComponentCheckable('NPN'), true);
  assert.equal(isComponentCheckable('PMOS'), true);
  assert.equal(isComponentCheckable('CWURTH'), true);
  assert.equal(isComponentCheckable('PPTC'), true);
  assert.equal(isComponentCheckable('VREG'), true);
  assert.equal(isComponentCheckable('XFMR'), true);
  assert.equal(isComponentCheckable('GND'), false);
  assert.equal(isComponentCheckable('R'), false);

  assert.deepEqual(getCheckerModesForType('DS').map(m => m.id), ['fwd', 'rev']);
  assert.deepEqual(getCheckerModesForType('NPN').map(m => m.id), ['transfer', 'output']);
  assert.deepEqual(getCheckerModesForType('NMOS').map(m => m.id), ['transfer', 'output']);
  assert.deepEqual(getCheckerModesForType('CWURTH').map(m => m.id), ['impedance']);
});

test('Comprobador Diodo Schottky (Directa + Inversa) y auditoría de modelo erróneo', () => {
  const goodComp = {
    type: 'DS',
    name: 'D1',
    props: { model: 'MBR0530', is: '1.428e-6', n: '1.11', rs: '0.145', bv: '30', ibv: '1m', eg: '0.69', xti: '3' }
  };
  const spec = specFromSchematicComponent(goodComp, {}, {});
  const fwd = runComponentCheck(spec, { mode: 'fwd' });
  assert.equal(fwd.audit.status, 'ok');
  assert.equal(fwd.curves.length, 2);
  assert.equal(fwd.defaultScaleX, 'linear');
  assert.equal(fwd.defaultScaleY, 'log');
  assert.ok(fwd.curves[0].pts.length > 20);
  // A 100°C la corriente a 0.30 V debe ser mayor que a 25°C
  const i25 = fwd.curves[0].pts.find(p => p.x >= 0.3)?.y || 0;
  const i100 = fwd.curves[1].pts.find(p => p.x >= 0.3)?.y || 0;
  assert.ok(i100 > i25 * 2, `Deriva térmica Schottky esperada: I(100°C)=${i100} > 2*I(25°C)=${i25}`);

  const rev = runComponentCheck(spec, { mode: 'rev' });
  assert.equal(rev.curves.length, 2);
  assert.ok(rev.curves[0].pts.some(p => p.x >= 28 && p.y >= 1e-4));

  // Diodo mal ajustado (IS en límite inferior + EG de silicio + BV muy bajo)
  const badComp = {
    type: 'DS',
    name: 'D_BAD',
    props: { is: '1e-18', n: '0.2', rs: '0.05', bv: '8', eg: '1.11' }
  };
  const badAudit = auditComponentSpec(specFromSchematicComponent(badComp, {}, {}));
  assert.equal(badAudit.status, 'error');
  assert.ok(badAudit.issues.length >= 3);
});

test('Comprobador BJT NPN y PNP (Transferencia IC(VBE) + Salida IC(VCE)) con NF', () => {
  const npnComp = {
    type: 'NPN',
    name: 'Q1',
    props: { model: 'NPN_CUSTOM', is: '1.16e-12', nf: '1.237', bf: '200', vaf: '80', br: '4' }
  };
  const specNpn = specFromSchematicComponent(npnComp, {}, {});
  const tr = runComponentCheck(specNpn, { mode: 'transfer' });
  assert.equal(tr.audit.status, 'ok');
  assert.equal(tr.curves.length, 2);
  // A VBE ≈ 0.80 V debe rondar ~100 mA (no 1.5 A)
  const pt08 = tr.curves[0].pts.reduce((best, p) => Math.abs(p.x - 0.8) < Math.abs(best.x - 0.8) ? p : best);
  assert.ok(pt08.y > 0.05 && pt08.y < 0.25, `IC @ 0.8V esperado ~100mA, medido ${pt08.y}`);

  // Deriva térmica física de BJT silicio: a VBE fijo (0.60 V), IC(100°C) debe ser mucho mayor que IC(25°C)
  const ic25At06 = tr.curves[0].pts.reduce((b, p) => Math.abs(p.x - 0.6) < Math.abs(b.x - 0.6) ? p : b).y;
  const ic100At06 = tr.curves[1].pts.reduce((b, p) => Math.abs(p.x - 0.6) < Math.abs(b.x - 0.6) ? p : b).y;
  assert.ok(ic100At06 > ic25At06 * 10, `Deriva térmica BJT física esperada: IC(100°C)=${ic100At06} > 10*IC(25°C)=${ic25At06}`);

  const out = runComponentCheck(specNpn, { mode: 'output' });
  assert.equal(out.curves.length, 5);
  assert.equal(out.defaultScaleX, 'linear');
  assert.equal(out.defaultScaleY, 'linear');
  assert.ok(out.curves[4].pts.at(-1).y > 0.05);

  // PNP también debe devolver curvas positivas limpias
  const pnpSpec = specFromLibraryModel({
    name: 'BC557',
    type: 'PNP',
    params: { IS: '1e-14', BF: '180', NF: '1.0', VAF: '70', BR: '3' }
  });
  const pnpTr = runComponentCheck(pnpSpec, { mode: 'transfer' });
  assert.equal(pnpTr.audit.status, 'ok');
  assert.ok(pnpTr.curves[0].pts.some(p => p.y > 1e-3));
});

test('Comprobador MOSFET NMOS y PMOS (Transferencia + Salida) y alerta VTO invertido', () => {
  const nmosSpec = specFromLibraryModel({
    name: 'IRLZ44N',
    type: 'NMOS',
    params: { VTO: '1.8', KP: '12', LAMBDA: '0.01' }
  });
  const tr = runComponentCheck(nmosSpec, { mode: 'transfer' });
  assert.equal(tr.audit.status, 'ok');
  assert.ok(tr.curves[0].pts.some(p => p.x >= 4 && p.y > 1));

  const out = runComponentCheck(nmosSpec, { mode: 'output' });
  assert.equal(out.curves.length, 5);

  const badPmosSpec = specFromLibraryModel({
    name: 'BAD_PMOS',
    type: 'PMOS',
    params: { VTO: '2.5', KP: '2', LAMBDA: '0.01' }
  });
  const audit = auditComponentSpec(badPmosSpec);
  assert.equal(audit.status, 'error');
});

test('Comprobador Condensador Würth (CWURTH) muestra valle ESR y subida ESL en |Z|(f)', () => {
  const capComp = {
    type: 'CWURTH',
    name: 'C1',
    props: { mpn: '885012107004' } // 10uF 0805 MLCC
  };
  const spec = specFromSchematicComponent(capComp, {}, {});
  const res = runComponentCheck(spec);
  assert.equal(res.defaultScaleX, 'log');
  assert.equal(res.defaultScaleY, 'log');
  assert.equal(res.curves.length, 2);
  const pts = res.curves[0].pts;
  assert.ok(pts.length > 80);
  // Debe haber mínimo claro alrededor de la SRF (impedancia a 100 MHz mayor que el mínimo)
  const minZ = Math.min(...pts.map(p => p.y));
  const zHigh = pts.at(-1).y;
  assert.ok(zHigh > minZ * 5, `ESL debe elevar |Z| en alta frecuencia: minZ=${minZ}, z100M=${zHigh}`);
});

test('Comprobador NTC, PTC, PPTC, VREG y XFMR funcionan extremo a extremo', () => {
  // NTC
  const ntc = runComponentCheck(specFromLibraryModel({ name: 'NTC_10K', type: 'NTC', params: { R25: '10k', BETA: '3950' } }));
  assert.equal(ntc.audit.status, 'ok');
  const rCold = ntc.curves[0].pts[0].y;
  const rHot = ntc.curves[0].pts.at(-1).y;
  assert.ok(rCold > rHot * 50);

  // PTC
  const ptc = runComponentCheck(specFromLibraryModel({ name: 'PTC_1K', type: 'PTC', params: { R25: '1k', TS: '80', KS: '0.18', RMAX: '1Meg' } }));
  assert.ok(ptc.curves[0].pts.at(-1).y > ptc.curves[0].pts[0].y * 10);

  // PPTC
  const pptc = runComponentCheck(specFromLibraryModel({
    name: '0ZCF0075FF2C',
    type: 'PPTC',
    params: { IH: '0.75', IT: '1.5', RMIN: '0.18', R1MAX: '1.0', ITEST: '8.0', TTRIPTEST: '0.3', PEXP: '2.0', DERATE85: '0.43' }
  }));
  assert.equal(pptc.defaultScaleX, 'log');
  assert.equal(pptc.defaultScaleY, 'log');
  assert.ok(pptc.curves[0].pts.length >= 6);
  assert.ok(pptc.curves[1].pts.length >= 6);

  // VREG
  const vreg = runComponentCheck(specFromLibraryModel({
    name: 'LM7805',
    type: 'VREG',
    params: { VOUT: '5.0', VDROP: '2.0', ROUT: '5m', IQ: '3.2m', IPEAK: '2.2', ISC: '0.6' }
  }));
  assert.equal(vreg.audit.status, 'ok');
  const vAt10 = vreg.curves[0].pts.reduce((b, p) => Math.abs(p.x - 10) < Math.abs(b.x - 10) ? p : b).y;
  assert.ok(vAt10 > 4.9 && vAt10 < 5.1, `VREG 5V @ Vin=10V esperado ~5V, medido ${vAt10}`);

  // XFMR
  const xfmr = runComponentCheck(specFromLibraryModel({
    name: 'XFMR_1_1',
    type: 'XFMR',
    params: { LP: '10m', LS: '10m', K: '0.995', RP: '0.5', RS: '0.5' }
  }));
  assert.equal(xfmr.audit.status, 'ok');
  assert.ok(xfmr.curves[0].pts.length > 100);
});

test('Comprobador soporta .SUBCKT discretos (ej. Diodo en subcircuito)', () => {
  const libText = `
.SUBCKT MY_SCHOTTKY 1 2
D1 1 2 D_INT
.MODEL D_INT D(IS=1.5u N=1.1 RS=0.12 BV=30 IBV=1m EG=0.69)
.ENDS MY_SCHOTTKY
  `;
  const { models, subckts } = parseSpiceLibraryText(libText);
  const sub = subckts.MY_SCHOTTKY;
  assert.ok(sub);
  const spec = specFromLibrarySubckt(sub, models, subckts);
  assert.ok(spec);
  const res = runComponentCheck(spec, { mode: 'fwd' });
  assert.ok(res.curves[0].pts.some(p => p.x >= 0.35 && p.y > 0.05));
});

test('computeAxisBounds maneja Lineal, Semi-Log X, Semi-Log Y y Log-Log de forma segura', () => {
  const curves = [{
    label: 'Test',
    pts: [
      { x: 0, y: 0 },
      { x: 0.2, y: 1e-6 },
      { x: 0.5, y: 1e-3 },
      { x: 0.8, y: 0.5 }
    ]
  }];

  const linLin = computeAxisBounds(curves, 'linear', 'linear');
  assert.equal(linLin.ok, true);
  assert.equal(linLin.droppedLogPts, 0);

  const linLog = computeAxisBounds(curves, 'linear', 'log');
  assert.equal(linLog.ok, true);
  assert.equal(linLog.droppedLogPts, 1);
  assert.ok(linLog.yMin > 0 && linLog.yMax >= 0.5);

  const logLin = computeAxisBounds(curves, 'log', 'linear');
  assert.equal(logLin.ok, true);
  assert.equal(logLin.droppedLogPts, 1);
  assert.ok(logLin.xMin > 0 && logLin.xMax >= 0.8);

  const logLog = computeAxisBounds(curves, 'log', 'log');
  assert.equal(logLog.ok, true);
  assert.equal(logLog.droppedLogPts, 1);
  assert.ok(logLog.xMin > 0 && logLog.yMin > 0);

  // Todos negativos en log Y => ok: false sin lanzar error
  const negOnly = computeAxisBounds([{ label: 'Neg', pts: [{ x: 1, y: -2 }, { x: 2, y: -1 }] }], 'linear', 'log');
  assert.equal(negOnly.ok, false);
});

test('Rango manual X (alta resolución), reescalado Y y cursor exacto (Ir a X)', () => {
  // 1. Parseo y formato con sufijos SPICE y unidades especiales
  assert.ok(Math.abs(parseCheckerXInput('800m', 'V') - 0.8) < 1e-9);
  assert.ok(Math.abs(parseCheckerXInput('2.5Meg', 'Hz') - 2.5e6) < 1e-3);
  assert.equal(parseCheckerXInput('-20 °C', '°C'), -20);
  assert.equal(parseCheckerXInput('15 ms', 'ms'), 15);
  assert.equal(formatCheckerXInput(0.8, 'V'), '800m');
  assert.equal(formatCheckerXInput(100000, 'Hz'), '100k');

  // 2. Re-simulación de alta resolución en ventana estrecha [0.60 V, 0.80 V] sobre BJT
  const bjtSpec = specFromLibraryModel({
    name: 'BC547_ZOOM',
    type: 'NPN',
    params: { IS: '1.627e-12', NF: '1.236', BF: '200', VAF: '80', BR: '4' }
  });
  const zoomed = runComponentCheck(bjtSpec, { mode: 'transfer', xMin: 0.60, xMax: 0.80 });
  assert.ok(zoomed.curves[0].pts.length >= 150, `Esperada alta densidad (>=150 pts), recibidos ${zoomed.curves[0].pts.length}`);
  assert.ok(zoomed.curves[0].pts[0].x >= 0.599 && zoomed.curves[0].pts.at(-1).x <= 0.801);

  // 3. Lectura exacta de cursor en X = 0.725 V (interpolación log Y y lineal)
  const samplesLog = sampleCurvesAtX(zoomed.curves, 0.725, 'log');
  assert.equal(samplesLog.length, 2);
  assert.ok(samplesLog[0].y > 8e-3 && samplesLog[0].y < 14e-3, `IC(25°C) @ 0.725V esperado ~10mA, medido ${samplesLog[0].y}`);
  assert.ok(samplesLog[1].y > samplesLog[0].y * 5);

  // 4. Re-simulación de ventana estrecha en frecuencia sobre CWURTH (1 MHz – 5 MHz) y bounds Log10 exactos
  const capSpec = specFromSchematicComponent({ type: 'CWURTH', name: 'C1', props: { mpn: '885012107004' } }, {}, {});
  const capZoom = runComponentCheck(capSpec, { xMin: 1e6, xMax: 5e6 });
  assert.ok(capZoom.curves[0].pts.length >= 60);
  const bLog = computeAxisBounds(capZoom.curves, 'log', 'log', { xMin: 1e6, xMax: 5e6 });
  assert.equal(bLog.ok, true);
  assert.equal(bLog.xMin, 1e6);
  assert.equal(bLog.xMax, 5e6);
});
