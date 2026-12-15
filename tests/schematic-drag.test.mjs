import test from 'node:test';
import assert from 'node:assert/strict';

import { APP } from '../js/state.js';
import { getComponentWorldPins } from '../js/components.js';
import { computeRubberBandWires, updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { getProbeBadgeBounds } from '../js/utils.js';
import { runCircuitAnalysis } from '../js/solver.js';

test('Rubber-band wires: alargar horizontal, doblar en L en diagonal y conservar conectividad eléctrica', () => {
  const v1 = { id: 'c1', type: 'V', name: 'V1', x: -120, y: 0, rotation: 0, props: { wave: 'DC', dc: '10', acMag: '0' } };
  const r1 = { id: 'c2', type: 'R', name: 'R1', x: 0, y: -40, rotation: 0, props: { value: '1k' } };
  const g1 = { id: 'c3', type: 'GND', name: 'GND', x: -120, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'c4', type: 'GND', name: 'GND', x: 80, y: 0, rotation: 0, props: {} };

  const startPins = getComponentWorldPins(r1); // (-40, -40) y (40, -40)
  const startWires = [
    { id: 'w1', x1: -120, y1: -40, x2: -40, y2: -40 },
    { id: 'w2', x1: 40, y1: -40, x2: 80, y2: -40 },
    { id: 'w3', x1: 80, y1: -40, x2: 80, y2: -20 }
  ];

  // 1. Arrastre horizontal (+20 px): w1 se alarga a -20 y w2 se acorta a 60..80 (sin cables extra)
  const wHoriz = computeRubberBandWires({
    compId: r1.id, startPins, startWires, components: [v1, r1, g1, g2], probes: [], dx: 20, dy: 0
  });
  assert.equal(wHoriz.length, 3);
  assert.ok(wHoriz.some(w => w.x1 === -120 && w.x2 === -20 && w.y1 === -40 && w.y2 === -40));
  assert.ok(wHoriz.some(w => w.x1 === 60 && w.x2 === 80 && w.y1 === -40 && w.y2 === -40));

  // 2. Arrastre diagonal (+40, +60): R1 en (40, 20) sigue conectado a V1 y GND sin desconectarse
  const wDiag = computeRubberBandWires({
    compId: r1.id, startPins, startWires, components: [v1, r1, g1, g2], probes: [], dx: 40, dy: 60
  });
  const r1Moved = { ...r1, x: 40, y: 20 };
  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.components = [v1, r1Moved, g1, g2];
  APP.wires = wDiag;
  updateTopologyAndNetlist();
  const ckt = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(ckt, { simType: 'OP', ambientTempC: 27 });
  const iR1 = Math.abs(res.simResult.traces['I(R1)'][0]);
  assert.ok(Math.abs(iR1 - 0.01) < 1e-6, `Tras mover R1 en diagonal debe seguir circulando 10mA, dio ${iR1}`);
});

test('Rubber-band wires: preserva uniones en T y crea cable al separar pines en contacto directo', () => {
  const v1 = { id: 'c1', type: 'V', name: 'V1', x: -100, y: 0, rotation: 0, props: { wave: 'DC', dc: '5', acMag: '0' } };
  const r1 = { id: 'c2', type: 'R', name: 'R1', x: 0, y: 0, rotation: 90, props: { value: '1k' } };
  // GND unido directamente al pin inferior de R1 (0, 40) sin cable previo, y pin superior (0, -40) en unión T sobre w1
  const g1 = { id: 'c3', type: 'GND', name: 'GND1', x: -100, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'c4', type: 'GND', name: 'GND2', x: 0, y: 60, rotation: 0, props: {} };
  const startPins = getComponentWorldPins(r1);
  const startWires = [{ id: 'w1', x1: -100, y1: -40, x2: 100, y2: -40 }];

  const movedWires = computeRubberBandWires({
    compId: r1.id, startPins, startWires, components: [v1, r1, g1, g2], probes: [], dx: 40, dy: 40
  });
  const r1Moved = { ...r1, x: 40, y: 40 };
  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.components = [v1, r1Moved, g1, g2];
  APP.wires = movedWires;
  updateTopologyAndNetlist();
  const ckt = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(ckt, { simType: 'OP', ambientTempC: 27 });
  const iR1 = Math.abs(res.simResult.traces['I(R1)'][0]);
  assert.ok(Math.abs(iR1 - 0.005) < 1e-6, `Debe conservar unión T superior y crear cable a GND2: I(R1)=${iR1}`);
});

test('Sondas: getProbeBadgeBounds respeta desplazamiento libre labelDx/labelDy sin perder anclaje', () => {
  const prDefault = { id: 'p1', x: 100, y: -40, label: 'V_Carga', nodeName: 'N002' };
  const bDef = getProbeBadgeBounds(prDefault, null);
  assert.equal(bDef.x, 106);
  assert.equal(bDef.y, -62);

  const prMoved = { ...prDefault, labelDx: -50, labelDy: 25 };
  const bMov = getProbeBadgeBounds(prMoved, null);
  assert.equal(bMov.x, 50);
  assert.equal(bMov.y, -15);
});
