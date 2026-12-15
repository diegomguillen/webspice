import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SPICE_LIBRARY } from '../js/components.js';
import { parseSpiceLibraryText } from '../js/spice-parser.js';
import {
  encodeSharePayload,
  decodeSharePayload,
  extractUsedCustomLibraryText,
  buildShareUrl,
  parseShareLocation
} from '../js/share-link.js';

test('Share Link: compresión/descompresión roundtrip conserva circuito, simulación y título', async () => {
  const payload = {
    v: 1,
    title: 'Regulador Buck 12V -> 5V',
    view: 'scope',
    sim: {
      type: 'TRAN',
      tranStop: '2m',
      tranStep: '2u',
      tranMethod: 'BE',
      ambientTemp: '27'
    },
    components: [
      { id: 'c1', type: 'V', name: 'Vin', x: 0, y: 0, props: { dc: '12' } },
      { id: 'c2', type: 'C', name: 'Cout', x: 80, y: 0, props: { model: 'CAP_CUSTOM', value: '47u', esr: '0.15' } }
    ],
    wires: [{ id: 'w1', x1: 0, y1: -40, x2: 80, y2: -40 }],
    probes: [{ id: 'p1', kind: 'V', label: 'Vout', traceKey: 'N001', visible: true }],
    lib: '.MODEL CAP_CUSTOM C(C=47u ESR=0.15 RTHJA=45)'
  };

  const token = await encodeSharePayload(payload);
  assert.ok(token.startsWith('z.') || token.startsWith('j.'));
  const decoded = await decodeSharePayload(token);
  assert.deepEqual(decoded, payload);

  // También debe soportar tokens sin comprimir (`j.`)
  const rawJson = JSON.stringify(payload);
  const rawTok = 'j.' + Buffer.from(rawJson, 'utf8').toString('base64url');
  const decodedRaw = await decodeSharePayload(rawTok);
  assert.equal(decodedRaw.title, payload.title);
  assert.equal(decodedRaw.view, 'scope');
});

test('Share Link: extrae solo modelos personalizados usados por el esquema', () => {
  const libText = `${DEFAULT_SPICE_LIBRARY}\n.MODEL MI_LED_ROJO D(IS=1e-18 N=1.8 RS=2.5 RTHJA=180)\n.MODEL SIN_USAR D(IS=1e-14)`;
  const parsed = parseSpiceLibraryText(libText);
  const components = [
    { type: 'D', name: 'D1', props: { model: '1N4007' } },
    { type: 'D', name: 'D2', props: { model: 'MI_LED_ROJO' } }
  ];
  const custom = extractUsedCustomLibraryText(components, parsed.models, parsed.subckts, DEFAULT_SPICE_LIBRARY);
  assert.ok(custom.includes('MI_LED_ROJO'));
  assert.ok(!custom.includes('1N4007'));
  assert.ok(!custom.includes('SIN_USAR'));
});

test('Share Link: construye y parsea URLs válidas para localhost y GitHub Pages', () => {
  const url = buildShareUrl('https://miusuario.github.io/webspice/', 'z.abc123');
  assert.equal(url, 'https://miusuario.github.io/webspice/#c=z.abc123');

  const u = new URL(url);
  const parsed = parseShareLocation({ hash: u.hash, search: u.search });
  assert.deepEqual(parsed, { kind: 'circuit', token: 'z.abc123' });

  const presetLoc = parseShareLocation({ search: '?preset=buck_converter&view=both&title=Buck%20Test' });
  assert.deepEqual(presetLoc, {
    kind: 'preset',
    preset: 'buck_converter',
    view: 'both',
    title: 'Buck Test'
  });
});
