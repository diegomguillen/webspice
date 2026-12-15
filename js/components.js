// ============================================================================
// DEFINICIÓN DE COMPONENTES ELECTRÓNICOS, PINES Y LIBRERÍA SPICE POR DEFECTO
// ============================================================================

import { GRID_SIZE } from './utils.js';
import { APP } from './state.js';

export const DEFAULT_RTH_JA = {
  R: 65, SW: 65, D: 65, DZ: 60, DS: 60, TVS: 50,
  NPN: 55, PNP: 55, NMOS: 45, PMOS: 45, L: 45, XFMR: 35, OPAMP: 60, OPAMP5: 65, VREG: 65, SUBCKT: 55, ELOAD: 40,
  V: 0, V1P: 0, I: 0, C: 45
};

export const PACKAGE_THERMAL_PRESETS = {
  AUTO: { label: 'Por defecto (según familia)', rthJa: null, tauTh: 10 },
  SMD_0402: { label: 'SMD 0402 (350 °C/W)', rthJa: 350, tauTh: 0.5 },
  SMD_0603: { label: 'SMD 0603 (250 °C/W)', rthJa: 250, tauTh: 1.0 },
  SMD_0805: { label: 'SMD 0805 (180 °C/W)', rthJa: 180, tauTh: 2.0 },
  SMD_1206: { label: 'SMD 1206 (120 °C/W)', rthJa: 120, tauTh: 3.5 },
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
  R: {
    label: 'Resistencia (R)',
    short: 'R',
    prefix: 'R',
    category: 'Pasivos',
    color: '#fbbf24',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { value: '1k' }
  },
  C: {
    label: 'Condensador (C)',
    short: 'C',
    prefix: 'C',
    category: 'Pasivos',
    color: '#34d399',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: '', value: '100n', esr: '0' }
  },
  L: {
    label: 'Bobina / Inductor (L)',
    short: 'L',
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
  D: {
    label: 'Diodo Rectificador',
    short: 'D',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#fb7185',
    pins: [{ name: 'A', x: -40, y: 0 }, { name: 'K', x: 40, y: 0 }],
    defaultProps: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' }
  },
  DZ: {
    label: 'Diodo Zener',
    short: 'DZ',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#f43f5e',
    pins: [{ name: 'A', x: -40, y: 0 }, { name: 'K', x: 40, y: 0 }],
    defaultProps: { model: '1N4733A', is: '10f', n: '1.15', bv: '5.1', ibv: '1m', rs: '1.2' }
  },
  DS: {
    label: 'Diodo Schottky',
    short: 'DS',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#fb923c',
    pins: [{ name: 'A', x: -40, y: 0 }, { name: 'K', x: 40, y: 0 }],
    defaultProps: { model: '1N5819', is: '31.7u', n: '1.08', bv: '40', rs: '0.04' }
  },
  TVS: {
    label: 'Diodo Supresor TVS',
    short: 'TVS',
    prefix: 'D',
    category: 'Semiconductores',
    color: '#e11d48',
    pins: [{ name: '1', x: -40, y: 0 }, { name: '2', x: 40, y: 0 }],
    defaultProps: { model: '1.5KE6.8CA', dir: 'BI', is: '10f', n: '1.2', bv: '6.8', ibv: '1m', rs: '0.05' }
  },
  NPN: {
    label: 'Transistor BJT NPN',
    short: 'NPN',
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
  const n = pinNames.length;
  const leftCount = Math.ceil(n / 2);
  const rightCount = n - leftCount;
  return pinNames.map((name, idx) => {
    if (idx < leftCount) {
      return { name, x: -40, y: (idx - (leftCount - 1) / 2) * 40 };
    }
    const rIdx = idx - leftCount;
    return { name, x: 40, y: (rIdx - (rightCount - 1) / 2) * 40 };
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
.MODEL LD2980_5V VREG(VOUT=5.0 VDROP=0.12 ROUT=0.35 IQ=0.5m PSRR=63 FPSRR=1k IPEAK=0.15 ISC=0.10 TCVO=-0.3m TJMAX=150)`;
