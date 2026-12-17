// ============================================================================
// DEFINICIÓN DE COMPONENTES ELECTRÓNICOS, PINES Y LIBRERÍA SPICE POR DEFECTO
// ============================================================================

import { GRID_SIZE } from './utils.js';
import { APP } from './state.js';

export const DEFAULT_RTH_JA = {
  R: 65, SW: 65, D: 65, DZ: 60, DS: 60, TVS: 50,
  NPN: 55, PNP: 55, NMOS: 45, PMOS: 45, L: 45, XFMR: 35, OPAMP: 60, OPAMP5: 65, VREG: 65, SUBCKT: 55, ELOAD: 40, ELOAD_CSV: 40,
  NTC: 150, PTC: 120, PPTC: 68, TRACE: 50, VIA: 50,
  V: 0, V1P: 0, VCSV: 0, I: 0, ICSV: 0, C: 45, CWURTH: 45
};

export const PACKAGE_THERMAL_PRESETS = {
  AUTO: { label: 'Por defecto (según familia)', rthJa: null, tauTh: 10 },
  SMD_0402: { label: 'SMD 0402 (350 °C/W)', rthJa: 350, tauTh: 0.5 },
  SMD_0603: { label: 'SMD 0603 (250 °C/W)', rthJa: 250, tauTh: 1.0 },
  SMD_0805: { label: 'SMD 0805 (180 °C/W)', rthJa: 180, tauTh: 2.0 },
  SMD_1206: { label: 'SMD 1206 (120 °C/W)', rthJa: 120, tauTh: 3.5 },
  SMD_2920: { label: 'SMD 2920 PPTC / 0ZCF (68 °C/W)', rthJa: 68, tauTh: 12 },
  SOD_123: { label: 'SOD-123 (220 °C/W)', rthJa: 220, tauTh: 2.5 },
  SOT_23: { label: 'SOT-23 (200 °C/W)', rthJa: 200, tauTh: 3.0 },
  SMA: { label: 'SMA / DO-214AC (95 °C/W)', rthJa: 95, tauTh: 10 },
  SMB: { label: 'SMB / DO-214AA (75 °C/W)', rthJa: 75, tauTh: 15 },
  SMC: { label: 'SMC / DO-214AB (55 °C/W)', rthJa: 55, tauTh: 25 },
  DO_41: { label: 'Axial DO-41 (50 °C/W)', rthJa: 50, tauTh: 18 },
  TO_92: { label: 'TO-92 (160 °C/W)', rthJa: 160, tauTh: 8 },
  TO_220_AIR: { label: 'TO-220 al aire (65 °C/W)', rthJa: 65, tauTh: 45 },
  TO_220_HS: { label: 'TO-220 + Disipador (15 °C/W)', rthJa: 15, tauTh: 90 },
  TO_247_HS: { label: 'TO-247 + Disipador (10 °C/W)', rthJa: 10, tauTh: 120 },
  DPAK_3: { label: 'DPAK-3 PCB (92 °C/W)', rthJa: 92, tauTh: 15 },
  D2PAK_3: { label: 'D2PAK-3 PCB Cobre (45 °C/W)', rthJa: 45, tauTh: 30 },
  EL_8X11: { label: 'Electrolítico Ø8×11 (65 °C/W)', rthJa: 65, tauTh: 60 },
  EL_12X20: { label: 'Electrolítico Ø12.5×20 (35 °C/W)', rthJa: 35, tauTh: 110 },
  XFMR_PCB: { label: 'Transformador PCB ~10VA (28 °C/W)', rthJa: 28, tauTh: 150 },
  CUSTOM: { label: 'Personalizado', rthJa: null, tauTh: null }
};

export const COMPONENT_DEFS = {
  GND: {
    label: 'Tierra (GND)',
    short: 'GND',
    shortcut: 'G',
    prefix: 'GND',
    category: 'Referencia',
    color: '#10b981',
    pins: [{ name: '0', x: 0, y: -20 }],
    defaultProps: {}
  },
  V: {
    label: 'Fuente Voltaje DC',
    short: 'VDC',
    prefix: 'V',
    category: 'Fuentes',
    color: '#38bdf8',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: {
      wave: 'DC', dc: '5', acMag: '1', acPhase: '0',
      sinOffset: '0', sinAmp: '5', sinFreq: '1k',
      pulseV1: '0', pulseV2: '5', pulseFreq: '1k', pulseDuty: '50'
    }
  },
  VAC: {
    label: 'Fuente Senoidal / AC',
    short: 'VSIN',
    prefix: 'V',
    category: 'Fuentes',
    color: '#22d3ee',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: {
      wave: 'SIN', dc: '0', acMag: '1', acPhase: '0',
      sinOffset: '0', sinAmp: '5', sinFreq: '1k',
      pulseV1: '0', pulseV2: '5', pulseFreq: '1k', pulseDuty: '50'
    }
  },
  VPULSE: {
    label: 'Fuente Pulso / Cuadrada',
    short: 'VPULSE',
    prefix: 'V',
    category: 'Fuentes',
    color: '#818cf8',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: {
      wave: 'PULSE', dc: '0', acMag: '1', acPhase: '0',
      sinOffset: '0', sinAmp: '5', sinFreq: '1k',
      pulseV1: '0', pulseV2: '5', pulseFreq: '1k', pulseDuty: '50'
    }
  },
  V1P: {
    label: 'Fuente 1 Pin (Ref. GND)',
    short: 'V1P',
    prefix: 'V',
    category: 'Fuentes',
    color: '#38bdf8',
    pins: [{ name: '+', x: 0, y: 20 }],
    defaultProps: {
      wave: 'DC', dc: '5', acMag: '0', acPhase: '0',
      sinOffset: '0', sinAmp: '5', sinFreq: '1k',
      pulseV1: '0', pulseV2: '5', pulseFreq: '1k', pulseDuty: '50'
    }
  },
  I: {
    label: 'Fuente de Corriente',
    short: 'IDC',
    prefix: 'I',
    category: 'Fuentes',
    color: '#60a5fa',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: { dc: '10m', acMag: '0' }
  },
  VCSV: {
    label: 'Fuente Voltaje CSV',
    short: 'VCSV',
    prefix: 'V',
    category: 'Fuentes',
    color: '#06b6d4',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: {
      csvFile: '',
      csvRaw: '',
      csvChannel: '',
      csvTimeMode: 'shift_zero',
      csvScale: '1',
      csvOffset: '0',
      csvDelay: '0',
      csvEndMode: 'hold',
      acMag: '0',
      acPhase: '0'
    }
  },
  ICSV: {
    label: 'Fuente Corriente CSV',
    short: 'ICSV',
    prefix: 'I',
    category: 'Fuentes',
    color: '#3b82f6',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: {
      csvFile: '',
      csvRaw: '',
      csvChannel: '',
      csvTimeMode: 'shift_zero',
      csvScale: '1',
      csvOffset: '0',
      csvDelay: '0',
      csvEndMode: 'hold',
      acMag: '0',
      acPhase: '0'
    }
  },
  ELOAD: {
    label: 'Carga Electrónica',
    short: 'LOAD',
    prefix: 'LD',
    category: 'Control',
    color: '#f97316',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: {
      mode: 'CC', iSet: '100m', rSet: '100', pSet: '1',
      i0: '1m', vScale: '1', k1: '10m', k2: '5m'
    }
  },
  ELOAD_CSV: {
    label: 'Carga Electrónica CSV',
    short: 'LCSV',
    prefix: 'LD',
    category: 'Control',
    color: '#fb923c',
    pins: [{ name: '+', x: 0, y: -40 }, { name: '-', x: 0, y: 40 }],
    defaultProps: {
      mode: 'CSV_CC',
      csvFile: '',
      csvRaw: '',
      csvChannel: '',
      csvTimeMode: 'shift_zero',
      csvScale: '1',
      csvOffset: '0',
      csvDelay: '0',
      csvEndMode: 'hold'
    }
  },
  R: {
    label: 'Resistencia (R)',
    short: 'R',
    shortcut: 'R',
    prefix: 'R',
    category: 'Pasivos',
    color: '#fbbf24',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { value: '1k' }
  },
  C: {
    label: 'Condensador (C)',
    short: 'C',
    shortcut: 'C',
    prefix: 'C',
    category: 'Pasivos',
    color: '#34d399',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: '', value: '100n', esr: '0' }
  },
  CWURTH: {
    label: 'Condensador Würth',
    short: 'CW',
    shortcut: 'CW',
    prefix: 'CW',
    category: 'Pasivos',
    color: '#f43f5e',
    pins: [{ name: '+', x: -40, y: 0 }, { name: '-', x: 40, y: 0 }],
    defaultProps: {
      mpn: '885012107004',
      filterKind: 'ALL',
      filterApp: 'ALL',
      filterPkg: 'ALL',
      filterQuery: ''
    }
  },
  L: {
    label: 'Bobina / Inductor (L)',
    short: 'L',
    shortcut: 'L',
    prefix: 'L',
    category: 'Pasivos',
    color: '#f472b6',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: 'IND_100uH_STD', value: '100u', esr: '0.15', isat: '2.0', ic: '0' }
  },
  XFMR: {
    label: 'Bobina Acoplada / Transformador',
    short: 'XFMR',
    prefix: 'K',
    category: 'Pasivos',
    color: '#e879f9',
    pins: [
      { name: 'P1', x: -40, y: -20 },
      { name: 'P2', x: -40, y: 20 },
      { name: 'S1', x: 40, y: -20 },
      { name: 'S2', x: 40, y: 20 }
    ],
    defaultProps: { model: 'XFMR_1_1', lp: '10m', ls: '10m', k: '0.995', rp: '0.5', rs: '0.5' }
  },
  NTC: {
    label: 'Termistor NTC',
    short: 'NTC',
    prefix: 'RT',
    category: 'Pasivos',
    color: '#38bdf8',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: 'NTC_10K_3950', r25: '10k', beta: '3950', rthJa: '150', tauTh: '1.5' }
  },
  PTC: {
    label: 'Termistor PTC',
    short: 'PTC',
    prefix: 'RT',
    category: 'Pasivos',
    color: '#fb923c',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: 'PTC_1K_80C', r25: '1k', ts: '80', ks: '0.18', rMax: '1Meg', rthJa: '120', tauTh: '1.5' }
  },
  PPTC: {
    label: 'Fusible PTC (PPTC)',
    short: 'PPTC',
    prefix: 'F',
    category: 'Pasivos',
    color: '#facc15',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: {
      model: '0ZCF0075FF2C', ih: '0.75', it: '1.50', vMax: '33', pd: '1.5',
      rMin: '0.180', r1Max: '1.000', rMode: 'NOM',
      iTest: '8.0', tTripTest: '0.3', pExp: '2.0', tTrip: '125', derate85: '0.43',
      rthJa: '68', tauTh: ''
    }
  },
  TRACE: {
    label: 'Pista PCB',
    short: 'PISTA',
    shortcut: 'PI',
    prefix: 'TR',
    category: 'Pasivos',
    color: '#d97706',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: {
      lengthMm: '25',
      widthMm: '0.5',
      copperUm: '35',
      planeHeightMm: '0'
    }
  },
  VIA: {
    label: 'Vía PCB',
    short: 'VIA',
    shortcut: 'VI',
    prefix: 'VIA',
    category: 'Pasivos',
    color: '#fb923c',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: {
      drillMm: '0.3',
      pcbThicknessMm: '1.6',
      platingUm: '20',
      count: '1'
    }
  },
  D: {
    label: 'Diodo Rectificador',
    short: 'D',
    shortcut: 'DR',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#fb7185',
    pins: [{ name: 'A', x: -40, y: 0 }, { name: 'K', x: 40, y: 0 }],
    defaultProps: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' }
  },
  DZ: {
    label: 'Diodo Zener',
    short: 'DZ',
    shortcut: 'DZ',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#f43f5e',
    pins: [{ name: 'A', x: -40, y: 0 }, { name: 'K', x: 40, y: 0 }],
    defaultProps: { model: '1N4733A', is: '10f', n: '1.15', bv: '5.1', ibv: '1m', rs: '1.2' }
  },
  DS: {
    label: 'Diodo Schottky',
    short: 'DS',
    shortcut: 'DS',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#fb923c',
    pins: [{ name: 'A', x: -40, y: 0 }, { name: 'K', x: 40, y: 0 }],
    defaultProps: { model: '1N5819', is: '31.7u', n: '1.08', bv: '40', rs: '0.04' }
  },
  TVS: {
    label: 'Diodo Supresor TVS',
    short: 'TVS',
    shortcut: 'DT',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#e11d48',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: '1.5KE6.8CA', dir: 'BI', is: '10f', n: '1.2', bv: '6.8', ibv: '1m', rs: '0.05' }
  },
  NPN: {
    label: 'Transistor BJT NPN',
    short: 'NPN',
    shortcut: 'NPN',
    prefix: 'Q',
    category: 'Semiconductores',
    color: '#c084fc',
    pins: [
      { name: 'B', x: -40, y: 0 },
      { name: 'C', x: 20, y: -40 },
      { name: 'E', x: 20, y: 40 }
    ],
    defaultProps: { model: '2N2222', bf: '200', is: '14.34f', vaf: '74' }
  },
  PNP: {
    label: 'Transistor BJT PNP',
    short: 'PNP',
    shortcut: 'PNP',
    prefix: 'Q',
    category: 'Semiconductores',
    color: '#e879f9',
    pins: [
      { name: 'B', x: -40, y: 0 },
      { name: 'C', x: 20, y: 40 },
      { name: 'E', x: 20, y: -40 }
    ],
    defaultProps: { model: '2N2907', bf: '200', is: '650.6f', vaf: '115' }
  },
  NMOS: {
    label: 'MOSFET Canal N',
    short: 'NMOS',
    shortcut: 'MN',
    prefix: 'M',
    category: 'Semiconductores',
    color: '#38bdf8',
    pins: [
      { name: 'G', x: -40, y: 0 },
      { name: 'D', x: 20, y: -40 },
      { name: 'S', x: 20, y: 40 }
    ],
    defaultProps: { model: '2N7000', vto: '2.1', kp: '0.12', lambda: '0.01', w: '1', l: '1' }
  },
  PMOS: {
    label: 'MOSFET Canal P',
    short: 'PMOS',
    shortcut: 'MP',
    prefix: 'M',
    category: 'Semiconductores',
    color: '#818cf8',
    pins: [
      { name: 'G', x: -40, y: 0 },
      { name: 'D', x: 20, y: 40 },
      { name: 'S', x: 20, y: -40 }
    ],
    defaultProps: { model: 'IRF9540N', vto: '-3.5', kp: '2.5', lambda: '0.015', w: '1', l: '1' }
  },
  OPAMP: {
    label: 'Amplificador Operacional',
    short: 'OPAMP',
    prefix: 'U',
    category: 'Activos',
    color: '#2dd4bf',
    pins: [
      { name: '+', x: -40, y: -20 },
      { name: '-', x: -40, y: 20 },
      { name: 'OUT', x: 40, y: 0 }
    ],
    defaultProps: { model: 'TL072', gain: '200k', vSat: '13.5' }
  },
  OPAMP5: {
    label: 'OpAmp Real 5 Pines (V+/V-)',
    short: 'OPAMP5',
    prefix: 'U',
    category: 'Activos',
    color: '#14b8a6',
    pins: [
      { name: '+', x: -40, y: -20 },
      { name: '-', x: -40, y: 20 },
      { name: 'V+', x: 0, y: -40 },
      { name: 'V-', x: 0, y: 40 },
      { name: 'OUT', x: 40, y: 0 }
    ],
    defaultProps: {
      model: 'LM358',
      gain: '100k',
      gbw: '1Meg',
      sr: '0.3Meg',
      vos: '2m',
      ibias: '45n',
      vohDrop: '1.5',
      volDrop: '0.02',
      vcmMaxDrop: '1.5',
      vcmMinDrop: '0',
      rout: '50'
    }
  },
  VREG: {
    label: 'Regulador Lineal (78xx / LDO)',
    short: '78xx',
    prefix: 'U',
    category: 'Activos',
    color: '#06b6d4',
    pins: [
      { name: 'IN', x: -40, y: 0 },
      { name: 'GND', x: 0, y: 40 },
      { name: 'OUT', x: 40, y: 0 }
    ],
    defaultProps: {
      model: 'MC7805C',
      vOut: '5.0',
      vDrop: '2.0',
      rOut: '5m',
      iq: '3.2m',
      psrrDb: '83',
      fPsrr: '1k',
      iPeak: '2.2',
      iSc: '0.6',
      tcVo: '-0.3m',
      tjMax: '150',
      thermalShutdown: true,
      pkg: 'TO_220_AIR',
      rthJa: '65',
      tauTh: '0'
    }
  },
  SW: {
    label: 'Interruptor (Switch)',
    short: 'SW',
    prefix: 'S',
    category: 'Control',
    color: '#94a3b8',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { state: 'CLOSED', rOn: '0.01', rOff: '100Meg' }
  },
  PORT: {
    label: 'Puerto / Pin (.SUBCKT)',
    short: 'PORT',
    prefix: 'P',
    category: 'Subcircuito',
    color: '#a855f7',
    pins: [{ name: 'PIN', x: 20, y: 0 }],
    defaultProps: {}
  },
  SUBCKT: {
    label: 'Bloque Subcircuito',
    short: 'IC',
    prefix: 'X',
    category: 'Others',
    color: '#a855f7',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: '', pins: ['1', '2'] },
    hiddenFromMainPalette: true
  }
};

export function getSubcktLocalPins(comp) {
  const sub = APP.spiceSubckts[comp.props?.model];
  const pinNames = (sub?.pins && sub.pins.length > 0) ? sub.pins : (comp.props?.pins || ['1', '2']);
  const displayNames = (sub?.pinDisplayLabels && sub.pinDisplayLabels.length === pinNames.length)
    ? sub.pinDisplayLabels
    : pinNames;
  const n = pinNames.length;
  const leftCount = Math.ceil(n / 2);
  const rightCount = n - leftCount;
  return pinNames.map((name, idx) => {
    const label = displayNames[idx] || name;
    if (idx < leftCount) {
      return { name: label, x: -40, y: (idx - (leftCount - 1) / 2) * 40 };
    }
    const rIdx = idx - leftCount;
    return { name: label, x: 40, y: (rIdx - (rightCount - 1) / 2) * 40 };
  });
}

export function getComponentWorldPins(comp) {
  const def = COMPONENT_DEFS[comp.type];
  if (!def) return [];
  const localPins = comp.type === 'SUBCKT' ? getSubcktLocalPins(comp) : def.pins;
  const rad = ((comp.rotation || 0) * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const sx = comp.flipX ? -1 : 1;
  const sy = comp.flipY ? -1 : 1;
  return localPins.map((p, idx) => {
    const rx = (p.x * cos - p.y * sin) * sx;
    const ry = (p.x * sin + p.y * cos) * sy;
    return {
      index: idx,
      name: p.name,
      x: Math.round((comp.x + rx) / GRID_SIZE) * GRID_SIZE,
      y: Math.round((comp.y + ry) / GRID_SIZE) * GRID_SIZE
    };
  });
}

export const DEFAULT_SPICE_LIBRARY = `* Librería Estándar WebSPICE (.MODEL)
* Diodos Rectificadores y Señal
.MODEL 1N4007 D(IS=7.02n N=1.77 RS=0.034 BV=1000)
.MODEL 1N4001 D(IS=14.1n N=1.98 RS=0.042 BV=50)
.MODEL 1N5408 D(IS=25.0n N=1.85 RS=0.015 BV=1000)
.MODEL 1N4148 D(IS=2.52n N=1.752 RS=0.568 BV=100)

* Diodos Zener (Regulación de Tensión)
.MODEL 1N4733A DZ(IS=10f N=1.15 RS=1.2 BV=5.1 IBV=1m)
.MODEL 1N4728A DZ(IS=10f N=1.15 RS=1.5 BV=3.3 IBV=1m)
.MODEL 1N4742A DZ(IS=10f N=1.15 RS=2.0 BV=12.0 IBV=1m)
.MODEL BZX84C5V6 DZ(IS=10f N=1.12 RS=1.0 BV=5.6 IBV=1m)

* Diodos Schottky (Baja Caída Directa)
.MODEL 1N5819 DS(IS=31.7u N=1.08 RS=0.04 BV=40)
.MODEL 1N5822 DS(IS=85.0u N=1.06 RS=0.02 BV=40)
.MODEL BAT54 DS(IS=9.5u N=1.05 RS=0.85 BV=30)
.MODEL MBR2045 DS(IS=420u N=1.07 RS=0.008 BV=45)

* Diodos Supresores de Transitorios (TVS Bidireccionales / Unidireccionales)
.MODEL 1.5KE6.8CA TVS(IS=10f N=1.2 RS=0.05 BV=6.8 IBV=1m DIR=BI)
.MODEL 1.5KE15CA TVS(IS=10f N=1.2 RS=0.08 BV=15.0 IBV=1m DIR=BI)
.MODEL SMBJ5.0CA TVS(IS=10f N=1.2 RS=0.06 BV=5.0 IBV=1m DIR=BI)
.MODEL P6KE24CA TVS(IS=10f N=1.2 RS=0.12 BV=24.0 IBV=1m DIR=BI)

* Transistores Bipolares BJT (NPN y PNP)
.MODEL 2N2222 NPN(IS=14.34f BF=200 VAF=74 BR=6.09)
.MODEL BC547B NPN(IS=7.049f BF=330 VAF=63 BR=4.0)
.MODEL 2N3904 NPN(IS=6.734f BF=300 VAF=74 BR=0.73)
.MODEL 2N2907 PNP(IS=650.6f BF=200 VAF=115 BR=3.5)
.MODEL BC557B PNP(IS=2.01f BF=310 VAF=32 BR=4.2)

* Transistores MOSFET Canal N y Canal P (Level-1 Shichman-Hodges)
.MODEL 2N7000 NMOS(VTO=2.1 KP=0.12 LAMBDA=0.01)
.MODEL IRF540N NMOS(VTO=3.6 KP=18.5 LAMBDA=0.012)
.MODEL BS170 NMOS(VTO=1.8 KP=0.25 LAMBDA=0.015)
.MODEL IRF9540N PMOS(VTO=-3.5 KP=2.5 LAMBDA=0.015)
.MODEL BS250 PMOS(VTO=-2.2 KP=0.18 LAMBDA=0.02)
.MODEL BSS84 PMOS(VTO=-1.7 KP=0.09 LAMBDA=0.02)

* Condensadores Electrolíticos (C y ESR)
.MODEL CAP_100u_25V_EL C(C=100u ESR=0.45 VRATED=25 IRIPPLE=320m)
.MODEL CAP_470u_35V_EL C(C=470u ESR=0.14 VRATED=35 IRIPPLE=850m)

* Bobinas / Inductores Reales y Bobinas Acopladas (Transformadores)
.MODEL IND_10uH_RF L(L=10u ESR=0.08 ISAT=1.5)
.MODEL IND_47uH_PWR L(L=47u ESR=0.06 ISAT=4.5)
.MODEL IND_100uH_STD L(L=100u ESR=0.15 ISAT=2.0)
.MODEL IND_1mH_CHOKE L(L=1m ESR=0.85 ISAT=0.8)
.MODEL IND_10mH_FILT L(L=10m ESR=3.2 ISAT=0.4)
.MODEL XFMR_1_1 XFMR(LP=10m LS=10m K=0.995 RP=0.5 RS=0.5)
.MODEL XFMR_STEPDOWN XFMR(LP=100m LS=1m K=0.992 RP=2.0 RS=0.1)
.MODEL XFMR_STEPUP XFMR(LP=1m LS=25m K=0.99 RP=0.1 RS=1.5)

* Amplificadores Operacionales (Macromodelo SPICE)
.MODEL TL072 OPAMP(GAIN=200k VSAT=13.5)
.MODEL LM741 OPAMP(GAIN=100k VSAT=14)
.MODEL NE5532 OPAMP(GAIN=100k VSAT=13.5)

* Amplificadores Operacionales Reales 5 Pines (V+, V-, GBW, Slew Rate, Vcm)
.MODEL LM358 OPAMP5(GAIN=100k GBW=1Meg SR=0.3Meg VOS=2m IBIAS=45n VOHDROP=1.5 VOLDROP=0.02 VCMMAXDROP=1.5 VCMMINDROP=0 ROUT=50)
.MODEL LM324 OPAMP5(GAIN=100k GBW=1.2Meg SR=0.5Meg VOS=2m IBIAS=45n VOHDROP=1.5 VOLDROP=0.02 VCMMAXDROP=1.5 VCMMINDROP=0 ROUT=50)
.MODEL MCP6002 OPAMP5(GAIN=100k GBW=1Meg SR=0.6Meg VOS=4.5m IBIAS=1p VOHDROP=0.025 VOLDROP=0.025 VCMMAXDROP=-0.3 VCMMINDROP=-0.3 ROUT=100)
.MODEL TL072_5P OPAMP5(GAIN=200k GBW=3Meg SR=13Meg VOS=3m IBIAS=65p VOHDROP=1.5 VOLDROP=1.5 VCMMAXDROP=1.5 VCMMINDROP=3.0 ROUT=50)

* Reguladores Lineales de Tensión (Serie MC78xx y LDOs)
.MODEL MC7805C VREG(VOUT=5.0 VDROP=2.0 ROUT=5m IQ=3.2m PSRR=83 FPSRR=1k IPEAK=2.2 ISC=0.6 TCVO=-0.3m TJMAX=150)
.MODEL MC7805AB VREG(VOUT=5.0 VDROP=2.0 ROUT=3m IQ=3.2m PSRR=83 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-0.3m TJMAX=150)
.MODEL MC7806C VREG(VOUT=6.0 VDROP=2.0 ROUT=5m IQ=3.3m PSRR=65 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-0.3m TJMAX=150)
.MODEL MC7808C VREG(VOUT=8.0 VDROP=2.0 ROUT=6m IQ=3.3m PSRR=62 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-0.4m TJMAX=150)
.MODEL MC7809C VREG(VOUT=9.0 VDROP=2.0 ROUT=6m IQ=3.4m PSRR=61 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-0.5m TJMAX=150)
.MODEL MC7812C VREG(VOUT=12.0 VDROP=2.0 ROUT=8m IQ=3.4m PSRR=60 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-0.8m TJMAX=150)
.MODEL MC7815C VREG(VOUT=15.0 VDROP=2.0 ROUT=9m IQ=3.5m PSRR=58 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-1.0m TJMAX=150)
.MODEL MC7818C VREG(VOUT=18.0 VDROP=2.0 ROUT=10m IQ=3.5m PSRR=57 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-1.5m TJMAX=150)
.MODEL MC7824C VREG(VOUT=24.0 VDROP=2.0 ROUT=12m IQ=3.6m PSRR=54 FPSRR=1k IPEAK=2.2 ISC=0.2 TCVO=-2.0m TJMAX=150)
.MODEL LM1117_3V3 VREG(VOUT=3.3 VDROP=1.2 ROUT=15m IQ=5m PSRR=75 FPSRR=1k IPEAK=1.2 ISC=0.8 TCVO=-0.2m TJMAX=150)
.MODEL LD2980_5V VREG(VOUT=5.0 VDROP=0.12 ROUT=0.35 IQ=0.5m PSRR=63 FPSRR=1k IPEAK=0.15 ISC=0.10 TCVO=-0.3m TJMAX=150)

* Termistores NTC y PTC (Curva R-T + Autocalentamiento Electro-Térmico)
.MODEL NTC_10K_3950 NTC(R25=10k BETA=3950 RTHJA=150 TAUTH=1.5)
.MODEL NTC_100K_3950 NTC(R25=100k BETA=3950 RTHJA=180 TAUTH=1.5)
.MODEL NTC_5D15_INRUSH NTC(R25=5 BETA=2800 RTHJA=45 TAUTH=0.8)
.MODEL PTC_1K_80C PTC(R25=1k TS=80 KS=0.18 RMAX=1Meg RTHJA=120 TAUTH=1.5)
.MODEL PTC_100R_110C PTC(R25=100 TS=110 KS=0.22 RMAX=500k RTHJA=90 TAUTH=1.0)

* Fusibles Rearmables PTC / PPTC (Bel Fuse 0ZCF Series @ 23°C)
.MODEL 0ZCF0030FF2C PPTC(IH=0.30 IT=0.60 VMAX=60 PD=1.5 RMIN=1.000 R1MAX=4.800 ITEST=1.5 TTRIPTEST=3.0 PEXP=2.0 TTRIP=125 DERATE85=0.30 RTHJA=68)
.MODEL 0ZCF0050FF2C PPTC(IH=0.50 IT=1.00 VMAX=60 PD=1.5 RMIN=0.300 R1MAX=1.400 ITEST=2.5 TTRIPTEST=4.0 PEXP=2.0 TTRIP=125 DERATE85=0.30 RTHJA=68)
.MODEL 0ZCF0075FF2C PPTC(IH=0.75 IT=1.50 VMAX=33 PD=1.5 RMIN=0.180 R1MAX=1.000 ITEST=8.0 TTRIPTEST=0.3 PEXP=2.0 TTRIP=125 DERATE85=0.43 RTHJA=68)
.MODEL 0ZCF0110FF2C PPTC(IH=1.10 IT=2.20 VMAX=33 PD=1.5 RMIN=0.090 R1MAX=0.410 ITEST=8.0 TTRIPTEST=0.5 PEXP=2.0 TTRIP=125 DERATE85=0.43 RTHJA=68)
.MODEL 0ZCF0150FF2C PPTC(IH=1.50 IT=3.00 VMAX=33 PD=1.5 RMIN=0.050 R1MAX=0.230 ITEST=8.0 TTRIPTEST=2.0 PEXP=2.0 TTRIP=125 DERATE85=0.43 RTHJA=68)
.MODEL 0ZCF0200FF2C PPTC(IH=2.00 IT=4.00 VMAX=16 PD=1.5 RMIN=0.035 R1MAX=0.120 ITEST=8.0 TTRIPTEST=4.5 PEXP=2.0 TTRIP=125 DERATE85=0.43 RTHJA=68)
.MODEL 0ZCF0300AF2C PPTC(IH=3.00 IT=5.20 VMAX=15 PD=1.5 RMIN=0.010 R1MAX=0.048 ITEST=8.0 TTRIPTEST=20.0 PEXP=2.0 TTRIP=125 DERATE85=0.43 RTHJA=68)
.MODEL 0ZCF0500FF2A PPTC(IH=5.00 IT=10.00 VMAX=16 PD=1.5 RMIN=0.005 R1MAX=0.025 ITEST=20.0 TTRIPTEST=5.0 PEXP=2.0 TTRIP=125 DERATE85=0.43 RTHJA=68)

* Referencia de Tensión Shunt Programable TL431
*              REFERENCE
*              |  ANODE
*              |  |  CATHODE
*              |  |  |
.SUBCKT TL431  1  2  3
V1  6  7  DC  1.4V
I1  2  4  1E-3
R1  1  2  1.2E6
R2  4  2  RMOD 2.495E3
R3  5  7  .2
D1  3  6  DMOD1
D2  2  3  DMOD1
D3  2  7  DMOD2
E1  5  2  POLY(2)  (4,2)  (1,2)  0  710  -710
.MODEL RMOD RES (TC1=1.4E-5 TC2=-1E-6)
.MODEL DMOD1 D (RS=.3)
.MODEL DMOD2 D (RS=1E-6)
.ENDS

* Optoacoplador Aislado Everlight EL357 (VCEO=80V, CTR configurable)
* PINOUT: 1=Anode, 2=Cathode, 3=Collector, 4=Emitter
.SUBCKT EL357 1 2 3 4 PARAMS: CTR_VAL=100
V_SENSE 1 1a DC 0
D1 1a 2 LED_IR
F1 3 5 V_SENSE {CTR_VAL/10000}
Q1 3 5 4 NPN_HV
R_Base 5 4 100Meg
.MODEL LED_IR D(IS=1.6e-16 N=1.5 RS=1.4 CJO=30p M=0.33 VJ=0.7)
.MODEL NPN_HV NPN(IS=1e-14 BF=100 VAF=100 BR=5 VAR=100 RC=1 RE=0.1 CJE=10p CJC=8p TF=10n TR=100n BV=80 IBV=100n)
.ENDS EL357`;

export function evalNtcResistance(el, tempC = 27) {
  const tK = Math.max(50, (Number.isFinite(tempC) ? tempC : 27) + 273.15);
  const r25 = Math.max(1e-3, el.r25 || 10000);
  const beta = Number.isFinite(el.beta) ? el.beta : 3950;
  const arg = Math.max(-35, Math.min(35, beta * (1 / tK - 1 / 298.15)));
  return Math.max(1e-3, Math.min(1e9, r25 * Math.exp(arg)));
}

export function evalPtcResistance(el, tempC = 27) {
  const r25 = Math.max(1e-3, el.r25 || 1000);
  const rMax = Math.max(r25 * 2, el.rMax || 1e6);
  const ts = Number.isFinite(el.ts) ? el.ts : 80;
  const ks = Math.max(0.01, Math.min(2.0, el.ks || 0.18));
  const tC = Number.isFinite(tempC) ? tempC : 27;
  const sig = 1 / (1 + Math.exp(Math.max(-40, Math.min(40, -ks * (tC - ts)))));
  return Math.max(1e-3, Math.min(1e9, Math.exp(Math.log(r25) + sig * Math.log(rMax / r25))));
}

export function computePptcColdResistance(el) {
  const rMin = Math.max(1e-4, el.rMin || 0.18);
  const r1Max = Math.max(rMin, el.r1Max || 1.0);
  const mode = String(el.rMode || 'NOM').toUpperCase();
  if (mode === 'RMIN') return rMin;
  if (mode === 'R1MAX') return r1Max;
  return 0.5 * (rMin + r1Max);
}

export function computePptcDeratingFactor(el, ambientTempC = 27) {
  const tAmb = Number.isFinite(ambientTempC) ? ambientTempC : 27;
  const d85 = Math.max(0.05, Math.min(0.95, Number.isFinite(el.derate85) ? el.derate85 : 0.43));
  const slope = (1 - d85) / (85 - 23);
  return Math.max(0.05, Math.min(2.5, 1 - slope * (tAmb - 23)));
}

export function computePptcTauTh(el) {
  if (Number.isFinite(el.tauTh) && el.tauTh > 0) return el.tauTh;
  const ih = Math.max(1e-3, el.ih || 0.75);
  const it = Math.max(ih * 1.05, el.it || ih * 2);
  const iTrig = 0.5 * (ih + it);
  const iTest = Math.max(iTrig * 1.15, el.iTest || it * 2);
  const tTest = Math.max(1e-4, el.tTripTest || 0.3);
  const pExp = Math.max(1.2, Math.min(4.0, el.pExp || 2.0));
  const ratio = Math.pow(iTest / iTrig, pExp);
  const tau = tTest / Math.log(ratio / (ratio - 1));
  return Math.max(1e-3, Math.min(500, tau));
}

export function buildThermalPassiveElement(type, name, n1, n2, raw = {}, parseNumFn = val => parseFloat(val)) {
  const getNum = (upperKey, lowerKey, fb) => {
    const v = raw[upperKey] ?? raw[lowerKey];
    if (v === undefined || v === '') return fb;
    const x = parseNumFn(v);
    return Number.isFinite(x) ? x : fb;
  };
  if (type === 'NTC') {
    return {
      type: 'NTC', name, n1, n2,
      r25: Math.max(1e-3, getNum('R25', 'r25', 10000)),
      beta: Math.max(100, getNum('BETA', 'beta', 3950)),
      rthJa: Math.max(0, getNum('RTHJA', 'rthJa', DEFAULT_RTH_JA.NTC)),
      tauTh: Math.max(0, getNum('TAUTH', 'tauTh', 1.5)),
      tJunction: 27
    };
  }
  if (type === 'PTC') {
    const r25 = Math.max(1e-3, getNum('R25', 'r25', 1000));
    return {
      type: 'PTC', name, n1, n2,
      r25,
      ts: getNum('TS', 'ts', 80),
      ks: Math.max(0.01, getNum('KS', 'ks', 0.18)),
      rMax: Math.max(r25 * 2, getNum('RMAX', 'rMax', 1e6)),
      rthJa: Math.max(0, getNum('RTHJA', 'rthJa', DEFAULT_RTH_JA.PTC)),
      tauTh: Math.max(0, getNum('TAUTH', 'tauTh', 1.5)),
      tJunction: 27
    };
  }
  const ih = Math.max(1e-3, getNum('IH', 'ih', 0.75));
  const it = Math.max(ih * 1.05, getNum('IT', 'it', ih * 2));
  const rMin = Math.max(1e-4, getNum('RMIN', 'rMin', 0.18));
  const r1Max = Math.max(rMin, getNum('R1MAX', 'r1Max', 1.0));
  const tauRaw = raw.TAUTH ?? raw.tauTh;
  const tauParsed = (tauRaw !== undefined && tauRaw !== '') ? parseNumFn(tauRaw) : NaN;
  return {
    type: 'PPTC', name, n1, n2,
    ih, it,
    vMax: Math.max(1, getNum('VMAX', 'vMax', 33)),
    pd: Math.max(0.05, getNum('PD', 'pd', 1.5)),
    rMin, r1Max,
    rMode: String(raw.RMODE ?? raw.rMode ?? 'NOM').toUpperCase(),
    iTest: Math.max(it * 1.05, getNum('ITEST', 'iTest', Math.max(it * 2, 8.0))),
    tTripTest: Math.max(1e-4, getNum('TTRIPTEST', 'tTripTest', 0.3)),
    pExp: Math.max(1.2, Math.min(4.0, getNum('PEXP', 'pExp', 2.0))),
    tTrip: Math.max(50, getNum('TTRIP', 'tTrip', 125)),
    derate85: Math.max(0.05, Math.min(0.95, getNum('DERATE85', 'derate85', 0.43))),
    rthJa: Math.max(0, getNum('RTHJA', 'rthJa', DEFAULT_RTH_JA.PPTC)),
    tauTh: Number.isFinite(tauParsed) && tauParsed > 0 ? tauParsed : null,
    tJunction: 27,
    theta: 0,
    tripped: false,
    rEff: 0.5 * (rMin + r1Max)
  };
}

/**
 * Calcula R(20°C), R(T), inductancia serie L, impedancia a 100 MHz, Z0 y corriente IPC
 * de una pista de cobre rectangular sobre PCB.
 */
export function computePcbTraceElectricals(props = {}, tempC = 27) {
  const numOr = (v, fb) => { const x = parseFloat(v); return Number.isFinite(x) ? x : fb; };
  const lengthMm = Math.max(0.1, numOr(props.lengthMm, 25));
  const widthMm = Math.max(0.05, numOr(props.widthMm, 0.5));
  const copperUm = Math.max(1, numOr(props.copperUm, 35));
  const planeHeightMm = Math.max(0, numOr(props.planeHeightMm, 0));
  const tC = Number.isFinite(tempC) ? tempC : 27;

  const tMm = copperUm / 1000;
  // rho_Cu(20°C) = 1.724e-8 ohm·m -> 0.01724 ohm·mm·um / mm^2
  const r20 = (0.01724 * lengthMm) / (widthMm * copperUm);
  const alphaCu = 0.00393;
  const rTemp = r20 * Math.max(0.1, 1 + alphaCu * (tC - 20));

  let lNh;
  let z0Ohm = null;
  if (planeHeightMm > 0) {
    const u = widthMm / planeHeightMm;
    const z0Air = u <= 1
      ? (376.73 / (2 * Math.PI)) * Math.log((8 / u) + (u / 4))
      : 376.73 / (u + 1.393 + 0.667 * Math.log(u + 1.444));
    const lPerMeterH = z0Air / 2.99792458e8;
    lNh = Math.max(0.05 * lengthMm, lPerMeterH * (lengthMm * 1e-3) * 1e9);
    // Estimación FR4 (er = 4.4)
    const epsEff = 0.5 * (4.4 + 1) + 0.5 * (4.4 - 1) / Math.sqrt(1 + 12 / u);
    z0Ohm = z0Air / Math.sqrt(epsEff);
  } else {
    const wt = widthMm + tMm;
    const term = Math.log((2 * lengthMm) / wt) + 0.5 + 0.2235 * (wt / lengthMm);
    lNh = Math.max(0.05 * lengthMm, 0.2 * lengthMm * term);
  }
  const lH = lNh * 1e-9;
  const fcHz = rTemp / (2 * Math.PI * lH);
  const z100MHz = Math.hypot(rTemp, 2 * Math.PI * 100e6 * lH);
  // IPC-2221 externo (Delta T = 10°C): I = 0.048 * dT^0.44 * A_mil2^0.725
  const areaMil2 = (widthMm / 0.0254) * (tMm / 0.0254);
  const iMax10C = 0.048 * Math.pow(10, 0.44) * Math.pow(Math.max(1, areaMil2), 0.725);

  return { lengthMm, widthMm, copperUm, planeHeightMm, r20, rTemp, lNh, lH, fcHz, z100MHz, z0Ohm, iMax10C, alphaCu };
}

/**
 * Calcula R(20°C), R(T), inductancia serie L (Goldfarb), impedancia y corriente
 * de 1 o N vías PCB metalizadas en paralelo.
 */
export function computePcbViaElectricals(props = {}, tempC = 27) {
  const numOr = (v, fb) => { const x = parseFloat(v); return Number.isFinite(x) ? x : fb; };
  const drillMm = Math.max(0.05, numOr(props.drillMm, 0.3));
  const pcbThicknessMm = Math.max(0.1, numOr(props.pcbThicknessMm, 1.6));
  const platingUm = Math.max(1, numOr(props.platingUm, 20));
  const count = Math.max(1, Math.round(numOr(props.count, 1)));
  const tC = Number.isFinite(tempC) ? tempC : 27;

  const rOut = drillMm / 2;
  const rIn = Math.max(0, rOut - platingUm / 1000);
  const areaMm2 = Math.PI * (rOut * rOut - rIn * rIn);
  const r20 = (1.724e-5 * pcbThicknessMm) / (count * Math.max(1e-6, areaMm2));
  const alphaCu = 0.00393;
  const rTemp = r20 * Math.max(0.1, 1 + alphaCu * (tC - 20));

  const ratio = Math.max(1.05, (4 * pcbThicknessMm) / drillMm);
  const lSingleNh = Math.max(0.05, 0.2 * pcbThicknessMm * (Math.log(ratio) + 1));
  const lNh = lSingleNh / count;
  const lH = lNh * 1e-9;
  const fcHz = rTemp / (2 * Math.PI * lH);
  const z100MHz = Math.hypot(rTemp, 2 * Math.PI * 100e6 * lH);
  const areaMil2 = count * (areaMm2 / (0.0254 * 0.0254));
  const iMax10C = 0.048 * Math.pow(10, 0.44) * Math.pow(Math.max(1, areaMil2), 0.725);

  return { drillMm, pcbThicknessMm, platingUm, count, r20, rTemp, lNh, lH, fcHz, z100MHz, iMax10C, alphaCu };
}
