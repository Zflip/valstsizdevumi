/* =========================================================================
   ValstsIzdevumi v3 — 60 FPS HiDPI Canvas 8-Level Zero-Grouping Tree-Sankey
   Exact integer-cent arithmetic | 17,500+ individual leaf branches (0,01 €)
   ========================================================================= */

(function () {
  'use strict';

  // ---- STATE ----
  const state = {
    dict: null,
    officials: null,
    revenues: null,
    leavesCache: { 2025: null, 2026: null },
    year: 2025,
    cons: 'neto',          // 'neto' | 'bruto'
    btype: 'ALL',          // 'ALL' | 'P' | 'S' | 'Z'
    viewMode: 'org',       // 'org' | 'cofog' | 'ekk'
    depth: 8,              // 4..8 (default 8 = MAXIMUM)
    drillPath: [],         // array of { kind, key, label, filterFn }
    showNames: true,
    cutScenario: false,    // Continuous Red->Green spending cut spectrum (last branches only)
    cutTierFilter: null,   // null | 'urgent' | 0 | 1 | 2 | 3
    cutSpotlight: null,    // { leaves: Set, ancestors: Set, sorted: Node[] }
    urgentSort: 'value',   // 'value' | 'name'
    cutThresholds: { redMax: 42, yellowMax: 68 },
    tree: null,            // { root, cols: Node[][], width, height, colDefs, totalLeaves, totalNodes, negCount, negSum }
    hoveredNode: null,
    selectedNode: null,
    cam: { x: 24, y: 46, kx: 0.55, ky: 0.55 },
    anim: null,
    rafPending: false,
    ekk4Colors: {},
    cofogColors: {},
    minIdxByCode: {},
    totalStateCents: 0,
    mmMeta: null,
    mmOffscreen: null,
  };

  const PALETTE_EKK = [
    '#0ea5e9', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899',
    '#06b6d4', '#ef4444', '#6366f1', '#84cc16', '#f97316',
    '#14b8a6', '#a855f7', '#eab308', '#3b82f6', '#e11d48', '#64748b'
  ];
  const PALETTE_COFOG = [
    '#0891b2', '#e11d48', '#16a34a', '#9333ea', '#f59e0b',
    '#dc2626', '#2563eb', '#db2777', '#059669', '#64748b'
  ];
  const MONTHS_LV = ['Jan', 'Feb', 'Mar', 'Apr', 'Mai', 'Jūn', 'Jūl', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'];

  // Hierarchy definitions: each level extracts key & metadata from a leaf tuple
  // Tuple: [0:mIdx, 1:iIdx, 2:pIdx, 3:sIdx, 4:prIdx, 5:c1Idx, 6:cLIdx, 7:e4Idx, 8:e7Idx, 9:btIdx, 10:neto, 11:bruto]
  const HIERARCHIES = {
    org: [
      { kind: 'root', label: '1. Kopbudžets', short: '1. Budžets' },
      { kind: 'min', label: '2. Ministrijas', short: '2. Min.' },
      { kind: 'inst', label: '3. Iestādes', short: '3. Iest.' },
      { kind: 'prog', label: '4. Programmas', short: '4. Progr.' },
      { kind: 'sub', label: '5. Apakšprogrammas', short: '5. Apakšpr.' },
      { kind: 'proj', label: '6. Projekti / Jomas', short: '6. Proj.' },
      { kind: 'ekk4', label: '7. EKK 4. līm.', short: '7. EKK4' },
      { kind: 'ekk7', label: '8. EKK 7. līm. (0,01 €)', short: '8. EKK7' },
    ],
    cofog: [
      { kind: 'root', label: '1. Kopbudžets', short: '1. Budžets' },
      { kind: 'cofog1', label: '2. COFOG (10)', short: '2. COFOG' },
      { kind: 'cofogLow', label: '3. COFOG (97)', short: '3. Apakšf.' },
      { kind: 'min', label: '4. Ministrijas', short: '4. Min.' },
      { kind: 'inst', label: '5. Iestādes', short: '5. Iest.' },
      { kind: 'prog', label: '6. Programmas', short: '6. Progr.' },
      { kind: 'proj', label: '7. Projekti / Jomas', short: '7. Proj.' },
      { kind: 'ekk7', label: '8. EKK 7. līm. (0,01 €)', short: '8. EKK7' },
    ],
    ekk: [
      { kind: 'root', label: '1. Kopbudžets', short: '1. Budžets' },
      { kind: 'ekk4', label: '2. EKK 4. līm. (16)', short: '2. EKK4' },
      { kind: 'ekk7', label: '3. EKK 7. līm. (205)', short: '3. EKK7' },
      { kind: 'min', label: '4. Ministrijas', short: '4. Min.' },
      { kind: 'inst', label: '5. Iestādes', short: '5. Iest.' },
      { kind: 'prog', label: '6. Programmas', short: '6. Progr.' },
      { kind: 'proj', label: '7. Projekti / Jomas', short: '7. Proj.' },
    ],
  };

  // ---- EXACT CENT FORMATTERS ----
  function fmtEur(cents) {
    const neg = cents < 0;
    const abs = Math.abs(Math.round(cents));
    const eur = Math.floor(abs / 100);
    const rem = abs % 100;
    const eurStr = eur.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
    const remStr = rem < 10 ? '0' + rem : '' + rem;
    return (neg ? '−' : '') + eurStr + ',' + remStr + '\u00A0€';
  }

  function fmtEurCompact(cents) {
    const neg = cents < 0 ? '−' : '';
    const abs = Math.abs(cents) / 100;
    if (abs >= 1e9) return neg + (abs / 1e9).toFixed(2).replace('.', ',') + ' mljrd. €';
    if (abs >= 1e6) return neg + (abs / 1e6).toFixed(1).replace('.', ',') + ' milj. €';
    if (abs >= 1e3) return neg + (abs / 1e3).toFixed(0) + ' tūkst. €';
    return fmtEur(cents);
  }

  function fmtPct(part, total) {
    if (!total) return '0,00%';
    return ((part / total) * 100).toFixed(2).replace('.', ',') + '%';
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function trunc(s, n) {
    if (!s) return '';
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  function shortEkk4Name(full) {
    if (!full) return '';
    const m = full.match(/^(\d+)\s+(.*)$/);
    if (!m) return trunc(full, 44);
    const code = m[1];
    const map = {
      '6000': 'Sociālie pabalsti un pensijas',
      '3000': 'Subsīdijas un dotācijas',
      '1000': 'Atlīdzība (algas un VSAOI)',
      '2000': 'Preces un pakalpojumi',
      '5000': 'Pamatkapitāla veidošana (investīcijas)',
      '7460': 'Uzturēšanas transferti pašvaldībām',
      '4000': 'Valsts parāda procentu izdevumi',
      '7600': 'Iemaksas Eiropas Savienības budžetā',
      '7470': 'Uzturēšanas transferti APP / augstskolām',
      '9580': 'ES fondu kapitālie transferti pašvaldībām',
      '7700': 'Starptautiskā sadarbība',
      '7350': 'Mērķtransferti APP un BNI',
      '7320': 'ES fondu uzturēšanas transferti pašvaldībām',
      '9710': 'Kapitālie transferti pašvaldībām',
      '9590': 'Mērķa kapitālie transferti APP/BNI',
      '9720': 'Pārējie kapitālie transferti APP/BNI',
    };
    return code + ' ' + (map[code] || trunc(m[2], 42));
  }

  // ---- OFFICIALS RESOLUTION ----
  function getMinOfficial(minCode) {
    const info = state.officials?.ministries?.[minCode];
    if (info) return info;
    return {
      short: 'Resors ' + minCode, color: '#64748b',
      head2026: 'Resora vadība', role2026: 'Atbildīgā amatpersona',
      admin2026: '—', adminRole2026: 'Administratīvā vadība',
      head2025: '—', url: 'https://www.mk.gov.lv',
    };
  }

  function getInstOfficial(instCode, minCode) {
    const instInfo = state.officials?.institutions?.[instCode];
    const minInfo = getMinOfficial(minCode);
    if (instInfo) {
      return {
        primaryName: instInfo.head, primaryRole: instInfo.role,
        minHead: minInfo.head2026, minRole: minInfo.role2026,
        minAdmin: minInfo.admin2026, minAdminRole: minInfo.adminRole2026,
        head2025: minInfo.head2025, url: minInfo.url, verifiedDirect: true,
      };
    }
    return {
      primaryName: minInfo.head2026,
      primaryRole: 'Padotības iestāde — atbildīgā resora vadība (' + minInfo.role2026 + ')',
      minHead: minInfo.head2026, minRole: minInfo.role2026,
      minAdmin: minInfo.admin2026, minAdminRole: minInfo.adminRole2026,
      head2025: minInfo.head2025, url: minInfo.url, verifiedDirect: false,
    };
  }

  function getRevenueOfficial(node) {
    const l1 = node.revL1Code || '';
    const l2 = node.revL2Code || '';
    if (l1 === 'DEFICIT') {
      return {
        name: 'Kaspars Āboliņš · Kārlis Purgailis',
        role: 'Valsts kases pārvaldnieks (valsts aizņēmumi un parāda vadība) · Finanšu ministrs',
        detail: 'Valsts budžeta deficīta finansēšana (valsts parāda vērtspapīri, aizņēmumi un kases atlikumi)',
      };
    }
    if (l1 === 'TAX') {
      return {
        name: 'Baiba Šmite-Roķe (VID) · Kārlis Purgailis (FM)',
        role: 'Valsts ieņēmumu dienesta ģenerāldirektore · Finanšu ministrs',
        detail: 'Nodokļu iekasēšana un administrēšana (VID / Finanšu ministrija)',
      };
    }
    if (l1 === 'EU') {
      if (l2 === '20380' || l2 === '20360') {
        return {
          name: 'Ģirts Krūmiņš (LAD)',
          role: 'Lauku atbalsta dienesta direktors · Zemkopības ministrija',
          detail: 'ES lauksaimniecības fondu (ELGF, ELFLA) administrēšana',
        };
      }
      return {
        name: 'Anita Krūmiņa (CFLA) · Baiba Bāne (FM)',
        role: 'Centrālās finanšu un līgumu aģentūras direktore · FM valsts sekretāre',
        detail: 'ES struktūrfondu (ERAF, ESF+, Kohēzijas fonds) un Atveseļošanas fonda (RRF) pārvaldība',
      };
    }
    if (l1 === 'NONTAX') {
      if (l2 === '08400' || l2 === '08600' || l2 === '22600') {
        return { name: 'Kaspars Āboliņš (Valsts kase)', role: 'Valsts kases pārvaldnieks', detail: 'Valsts aizdevumu procenti un depozītu ieņēmumi' };
      }
      if (l2 === '22400') {
        return { name: 'Inese Šmitiņa (VSAA)', role: 'Valsts sociālās apdrošināšanas aģentūras direktore', detail: 'Fondēto pensiju kapitāla pārskaitījumi un regresa prasības' };
      }
      if (l2 === '08300') {
        return { name: 'Kārlis Purgailis (FM)', role: 'Finanšu ministrs · Valsts kapitālsabiedrību turētāji', detail: 'Dividendes no valsts kapitālsabiedrībām (Latvenergo, LVM u.c.)' };
      }
      return { name: 'Baiba Šmite-Roķe (VID) · Kārlis Purgailis (FM)', role: 'VID ģenerāldirektore · Finanšu ministrs', detail: 'Valsts nodevas, sodi, emisijas kvotas un nenodokļu ieņēmumi' };
    }
    return {
      name: 'Kaspars Āboliņš (Valsts kase)',
      role: 'Valsts kases pārvaldnieks · Valsts budžeta iestādes',
      detail: 'Iestāžu maksas pakalpojumi, pašu ieņēmumi, transferti un ziedojumi',
    };
  }

  function getNodePersonLine(node) {
    if (node.side === 'left') {
      return getRevenueOfficial(node).name;
    }
    if (node.kind === 'surplus') {
      return 'Kaspars Āboliņš (Valsts kase) · Speciālā budžeta uzkrājums';
    }
    if (node.kind === 'root') {
      return state.year === 2025
        ? 'Andris Kulbergs (MP 2026) · 2025: Evika Siliņa'
        : 'Andris Kulbergs (MP) · Kārlis Purgailis (FM)';
    }
    if (node.kind === 'min') {
      const m = getMinOfficial(node.code);
      if (state.year === 2025 && m.head2025 && m.head2025 !== m.head2026) {
        return m.head2026 + ' (VS: ' + m.admin2026 + ') · 2025: ' + m.head2025;
      }
      return m.head2026 + (m.admin2026 && m.admin2026 !== m.head2026 ? ' · VS: ' + m.admin2026 : '');
    }
    if (node.instCode && node.minCode) {
      return getInstOfficial(node.instCode, node.minCode).primaryName;
    }
    if (node.minCode) {
      return getMinOfficial(node.minCode).head2026;
    }
    if (node.kind === 'cofog1' || node.kind === 'cofogLow') return 'Starpnozaru COFOG funkcija';
    if (node.kind === 'ekk4' || node.kind === 'ekk7') return 'Visu resoru izdevumu pozīcija';
    return '';
  }

  // ---- LEVEL EXTRACTOR FROM LEAF TUPLE ----
  function extractLevelInfo(kind, r, parentColor) {
    const D = state.dict;
    const m = D.ministries[r[0]];
    const mOff = getMinOfficial(m[0]);
    const inst = D.institutions[r[1]];

    switch (kind) {
      case 'min':
        return {
          idx: r[0], key: 'min:' + r[0], code: m[0], name: m[1], resoraVeids: m[2],
          minCode: m[0], mIdx: r[0], color: mOff.color,
        };
      case 'inst':
        return {
          idx: r[1], key: 'inst:' + r[1], code: inst[0], name: inst[1], nmr: inst[2],
          minCode: m[0], instCode: inst[0], mIdx: r[0], iIdx: r[1], color: parentColor || mOff.color,
        };
      case 'prog': {
        const p = D.programs[r[2]];
        return {
          idx: r[2], key: 'prog:' + r[2], code: p[0], name: p[0] + ' ' + p[1],
          minCode: m[0], instCode: inst[0], mIdx: r[0], iIdx: r[1], pIdx: r[2], color: parentColor || mOff.color,
        };
      }
      case 'sub': {
        const s = D.subprograms[r[3]];
        return {
          idx: r[3], key: 'sub:' + r[3], code: s[0], name: s[0] + ' ' + s[1],
          minCode: m[0], instCode: inst[0], mIdx: r[0], iIdx: r[1], pIdx: r[2], sIdx: r[3], color: parentColor || mOff.color,
        };
      }
      case 'proj': {
        const pr = D.projects[r[4]];
        const isRealProj = pr[2] === '1';
        return {
          idx: r[4], key: 'proj:' + r[4], code: pr[0],
          name: pr[1],
          rawName: pr[1], isProject: isRealProj,
          minCode: m[0], instCode: inst[0], mIdx: r[0], iIdx: r[1], pIdx: r[2], sIdx: r[3], prIdx: r[4],
          color: isRealProj ? '#38bdf8' : (parentColor || mOff.color),
        };
      }
      case 'cofog1': {
        const c1 = D.cofog1[r[5]];
        return { idx: r[5], key: 'c1:' + r[5], code: c1[0], name: c1[0] + ' ' + c1[1], c1Idx: r[5], color: state.cofogColors[r[5]] };
      }
      case 'cofogLow': {
        const cL = D.cofogLow[r[6]];
        return { idx: r[6], key: 'cL:' + r[6], code: cL[0], name: cL[0] + ' ' + cL[1], cLIdx: r[6], color: parentColor || state.cofogColors[r[5]] };
      }
      case 'ekk4': {
        const e4 = D.ekk4[r[7]][0];
        return {
          idx: r[7], key: 'e4:' + r[7], code: e4.split(' ')[0], name: shortEkk4Name(e4), fullName: e4,
          minCode: state.viewMode === 'org' ? m[0] : null,
          instCode: state.viewMode === 'org' ? inst[0] : null,
          e4Idx: r[7], color: state.ekk4Colors[r[7]],
        };
      }
      case 'ekk7': {
        const e7 = D.ekk7[r[8]];
        return {
          idx: r[8], key: 'e7:' + r[8], code: e7[0], name: e7[0] + ' ' + e7[1], fullName: e7[0] + ' ' + e7[1] + ' (' + e7[2] + ')',
          minCode: state.viewMode !== 'ekk' ? m[0] : null,
          instCode: state.viewMode !== 'ekk' ? inst[0] : null,
          e7Idx: r[8], e4Idx: r[7], color: state.ekk4Colors[r[7]],
        };
      }
    }
    return null;
  }

  // ---- CONTINUOUS RED -> ORANGE -> YELLOW -> LIME -> GREEN ESSENTIALITY SPECTRUM (LAST BRANCHES ONLY) ----
  // No forced cut quota — every last branch is scored independently (0 = cut immediately .. 100 = protect)
  const GRAD_STOPS = [
    [0,   140, 29,  40],  // #8c1d28 Deep Latvian-flag blood carmine red (1/100)
    [15,  185, 28,  28],  // #b91c1c Deep crimson red
    [28,  220, 38,  38],  // #dc2626 Strong vivid red (up to 30)
    [45,  249, 115, 22],  // #f97316 Vibrant orange (31-55 reduce)
    [65,  234, 179, 8],   // #eab308 Warm golden yellow (56-78 optimize)
    [82,  132, 204, 22],  // #84cc16 Fresh lime green (important core)
    [100, 22,  163, 74],  // #16a34a Deep emerald green (critical / protect)
  ];

  function scoreToGradientColor(score) {
    const s = Math.max(0, Math.min(100, score));
    for (let i = 0; i < GRAD_STOPS.length - 1; i++) {
      const a = GRAD_STOPS[i];
      const b = GRAD_STOPS[i + 1];
      if (s >= a[0] && s <= b[0]) {
        const t = (s - a[0]) / (b[0] - a[0]);
        const r = Math.round(a[1] + (b[1] - a[1]) * t);
        const g = Math.round(a[2] + (b[2] - a[2]) * t);
        const bl = Math.round(a[3] + (b[3] - a[3]) * t);
        return `rgb(${r},${g},${bl})`;
      }
    }
    return 'rgb(22,163,74)';
  }

  function scoreToBand(score) {
    if (Math.round(score) <= 1) return 'urgent'; // Griezt nekavējoties (tikai 1/100)
    if (score <= 30) return 0; // Griezt vispirms (2–30)
    if (score <= 55) return 1; // Samazināt / pārskatīt (Orange / Amber)
    if (score <= 78) return 2; // Optimizēt (Yellow / Lime)
    return 3;                  // Saglabāt (Green / Emerald)
  }

  function scoreToLabel(score) {
    if (score <= 15) return 'Griezt nekavējoties';
    if (score <= 30) return 'Griezt vispirms';
    if (score <= 45) return 'Būtiski samazināt';
    if (score <= 58) return 'Pārskatīt un optimizēt';
    if (score <= 74) return 'Svarīga pamatfunkcija';
    if (score <= 88) return 'Augsta prioritāte — saglabāt';
    return 'Kritiski svarīgs — neaizskart';
  }

  // Computes an independent, deeply nuanced essentiality score (0..100) + rationale for every leaf tuple
  function scoreLeafTuple(r) {
    const D = state.dict;
    const mCode = D.ministries[r[0]][0];
    const instCode = D.institutions[r[1]][0];
    const progName = D.programs[r[2]][1].toLowerCase();
    const subName = D.subprograms[r[3]][1].toLowerCase();
    const projName = D.projects[r[4]][1].toLowerCase();
    const isProj = D.projects[r[4]][2] === '1';
    const cofog1 = D.cofog1[r[5]][0];
    const e4Code = D.ekk4[r[7]][0].split(' ')[0];
    const e7Code = D.ekk7[r[8]][0];
    const e7Name = D.ekk7[r[8]][1].toLowerCase();
    const fullText = `${progName} ${subName} ${projName}`;

    // 1. Nuanced baseline by COFOG public function
    let score = 46;
    let reason = 'Vispārējs valsts funkcijas izdevums';
    switch (cofog1) {
      case '02.000': score = 88; reason = 'Valsts aizsardzība un nacionālā drošība'; break;
      case '07.000': score = 86; reason = 'Veselības aprūpe un medicīnas pakalpojumi'; break;
      case '03.000': score = 79; reason = 'Sabiedriskā kārtība, policija, glābšana un tiesu sistēma'; break;
      case '10.000': score = 72; reason = 'Sociālā aizsardzība un pabalstu sistēma'; break;
      case '09.000': score = 63; reason = 'Izglītības nodrošināšana un skolu darbs'; break;
      case '01.000': score = 38; reason = 'Vispārējie valdības un administrācijas izdevumi — liela daļa birokrātijas un kanceleju tēriņu nav nepieciešami valsts pamatpakalpojumu darbībai.'; break;
      case '05.000': score = 31; reason = 'Vides aizsardzības programmas un uzraudzība — daudzas projektu shēmas var atlikt, saglabājot tikai kritisko uzraudzību.'; break;
      case '06.000': score = 27; reason = 'Teritoriju un mājokļu apsaimniekošanas atbalsta programmas — attīstības un labiekārtošanas projekti, kurus krīzes vai taupības gadījumā var atlikt uz vēlākiem gadiem bez tūlītēja kaitējuma iedzīvotāju drošībai.'; break;
      case '04.000': score = 24; reason = 'Ekonomiskā darbība, nozaru atbalsts un komersantu subsīdijas — valsts iejaukšanās tirgū nav pamatfunkcija. Konkurētspējīgi uzņēmumi var darboties tirgus apstākļos bez nodokļu maksātāju dotācijām, un bez tām pamatpakalpojumi neapstājas.'; break;
      case '08.000': score = 16; reason = 'Kultūra, mediji, sports un atpūta — brīvā laika un kultūras nozare ir vērtīga pārticības gados, bet nav dzīvībai vai drošībai kritiska. Taupības apstākļos to var finansēt ar biļetēm, sponsoriem un privāto sektoru, atbrīvojot budžetu pamatfunkcijām.'; break;
    }

    // 2. Ministry & institution-specific judgement
    if (mCode === '10') score = Math.max(score, 86);
    if (mCode === '29') score = Math.max(score, 84);
    if (instCode === '0649') { score = 95; reason = 'Neatliekamā medicīniskā palīdzība (NMPD) — dzīvību glābšana'; }
    else if (instCode === '0674') { score = 89; reason = 'NVD valsts apmaksātā veselības aprūpe un kompensējamās zāles'; }
    else if (instCode === '0144') { score = 88; reason = 'VUGD ugunsdzēsība un glābšanas dienests'; }
    else if (instCode === '0126') { score = 87; reason = 'Valsts robežsardze un ārējās robežas apsardzība'; }
    else if (instCode === '0091') { score = 84; reason = 'Valsts policija — sabiedriskā drošība un kārtība'; }
    else if (instCode === '0020' || instCode === '0092' || instCode === '0486') { score = 88; reason = 'Valsts drošības un izlūkošanas dienests (MIDD / VDD / SAB)'; }
    else if (instCode === '0056' || instCode === '0051') { score = 71; reason = 'Ieņēmumu iekasēšana un valsts finanšu pārvaldība (VID / Valsts kase)'; }
    else if (instCode === '0458' || instCode === '0584' || mCode === '28' || mCode === '30') { score = 73; reason = 'Tiesu vara un prokuratūra — tiesiskuma pamats'; }
    else if (mCode === '24' || mCode === '04') { score = 70; reason = 'Valsts kontrole / KNAB — publisko līdzekļu uzraudzība'; }
    else if (mCode === '62') { score = 70; reason = 'Mērķdotācijas pašvaldībām (galvenokārt skolotāju algas)'; }
    else if (mCode === '64') { score = 48; reason = 'Pašvaldību finanšu izlīdzināšanas dotācija'; }
    else if (mCode === '46' || mCode === '47') { score = 15; reason = 'Sabiedrisko mediju un regulatora (SEPLP / NEPLP) finansējums — plašs sabiedrisko mediju saturs un izklaide nav kritiska valsts izdzīvošanas funkcija. Privātie mediji turpina informēt sabiedrību, bet valsts pamatziņām pietiek ar būtiski mazāku apjomu.'; }
    else if (mCode === '08') { score = 12; reason = 'Sabiedrības integrācijas fonda (SIF) projektu granti — nevalstisko projektu konkursi un kampaņas nav obligāta pamatfunkcija. Bez šiem grantiem valsts drošība, medicīna, skolas un pensijas nekādi necieš, un biedrības var piesaistīt ziedojumus.'; }
    else if (instCode === '0536') { score = 13; reason = 'Valsts kultūrkapitāla fonda (VKKF) granti — projektu konkursi un radošās stipendijas ir atbalsts, bez kura valsts pamatpakalpojumi neapstājas. Taupības režīmā jaunus grantus var apturēt un radošo nozari balstīt uz biļešu ieņēmumiem un mecenātiem.'; }
    else if (instCode === '0323') { score = 22; reason = 'Lauku atbalsta dienesta (LAD) lauksaimniecības subsīdijas — nozares maksājumi un atbalsta shēmas uzņēmējiem. Pamatfunkciju saglabāšanai valsts var atteikties no papildu nacionālajām subsīdijām, ļaujot nozarei strādāt tirgus apstākļos.'; }
    else if (instCode === '0045') { score = 19; reason = 'LIAA uzņēmējdarbības, tūrisma un eksporta atbalsta programmas — komerciāla mārketinga, izstāžu un biznesa konsultāciju dotēšana. Uzņēmumi paši spēj tirgoties un piesaistīt klientus bez valsts aģentūru starpniecības.'; }
    else if (instCode === '0052') { score = 26; reason = 'CFLA administrētie projektu un attīstības maksājumi — jauni attīstības un pārbūves projekti ir atliekami vai pārskatāmi, neietekmējot iedzīvotāju šodienas drošību, veselību vai pamatpakalpojumus.'; }
    else if (mCode === '02' || mCode === '01' || mCode === '03') { score = 41; reason = 'Augstāko valsts varas institūciju un kanceleju uzturēšana'; }
    else if (mCode === '20') { score = 28; reason = 'Klimata un enerģētikas atbalsta shēmas un projekti — atbalsta programmas un pētījumi, kurus krīzes vai taupības apstākļos var pārcelt uz vēlāku laiku bez tūlītēja riska energoapgādei vai drošībai.'; }

    // 3. EKK 4 & EKK 7 fine-grained economic judgement
    if (e4Code === '4000') {
      score = 97;
      reason = 'Valsts parāda procentu maksājumi — neizpilde izraisītu maksātnespēju';
    } else if (e7Code === '6211' || e7Code === '6212' || e7Code === '6213' || e7Code === '6214') {
      score = 94;
      reason = 'Vecuma, invaliditātes un apgādnieka zaudējuma pensijas — iedzīvotāju pamatiztika';
    } else if (e4Code === '6000') {
      if (e7Name.includes('slimības') || e7Name.includes('invaliditāt') || e7Name.includes('maternitāt')) {
        score = 80;
        reason = 'Kritiskie sociālās apdrošināšanas pabalsti';
      } else if (e7Name.includes('speciāliem lēmumiem') || e7Name.includes('izdienas')) {
        score = 44;
        reason = 'Speciālās un izdienas pensijas — iespējama pakāpeniska pārskatīšana';
      } else {
        score = 54;
        reason = 'Pārējie sociālie pabalsti un kompensācijas (iespējama precīzāka mērķēšana)';
      }
    } else if (e4Code === '7600') {
      score = 51;
      reason = 'Obligātās iemaksas ES budžetā (pārskatāmas tikai ES līmenī)';
    } else if (e4Code === '7700') {
      score -= 24;
      reason = 'Starptautiskās sadarbības ziedojumi un brīvprātīgās iemaksas — maksājumi ārvalstu programmām un asociācijām nesniedz tiešu labumu vietējiem iedzīvotājiem. Taupības gadījumā tos var apturēt bez jebkādām sekām valsts pamatfunkcijām.';
    } else if (e4Code === '3000') {
      if (mCode === '29') {
        score = Math.max(score, 89);
        reason = 'Valsts apmaksāti slimnīcu un veselības pakalpojumi';
      } else if (mCode === '17' && (e7Code === '3310' || e7Code === '3261')) {
        score = 34;
        reason = 'Sabiedriskā transporta dotācijas komersantiem (iespējama maršrutu optimizācija)';
      } else {
        score -= 16;
        reason = 'Subsīdijas un dotācijas komersantiem, biedrībām vai nozarēm — tieša nodokļu naudas pārdale ārpus valsts pamatpienākumiem. Privātais sektors un biedrības var darboties par saviem vai sponsoru līdzekļiem; bez šīm dotācijām valsts pamatpakalpojumi necieš.';
      }
    } else if (e4Code === '5000' || e4Code === '9580' || e4Code === '9590' || e4Code === '9710' || e4Code === '9720') {
      if (mCode === '10' || fullText.includes('robežas')) {
        score = Math.max(score, 87);
        reason = 'Valsts aizsardzības vai ārējās robežas kritiskā infrastruktūra';
      } else if (mCode === '29') {
        score -= 10;
        reason = 'Veselības nozares kapitālieguldījumi — daļu var pārcelt uz vēlāku laiku';
      } else {
        score -= 18;
        reason = 'Jauna būvniecība un kapitālieguldījumi — jauni būvobjekti un pārbūves nav vitāli nepieciešami šodienas izdzīvošanai un ir atliekami uz vēlākiem gadiem. Esošā infrastruktūra turpina darboties ar ikdienas uzturēšanu.';
      }
    }

    // Specific EKK7 operational & overhead codes
    if (e7Code === '2520') {
      score = 1;
      reason = 'Sankcijas un soda maksājumi — tieša valsts naudas izšķērdēšana administratīvu kļūdu, nokavējumu vai zaudētu tiesvedību dēļ. Šie izdevumi nerada nekādu labumu sabiedrībai, un bez tiem pilnībā var iztikt ar stingrāku līgumu un termiņu uzraudzību.';
    } else if (e7Code === '2231' || e7Code === '2314') {
      score = Math.min(score, 5);
      reason = 'Sabiedrisko aktivitāšu, reprezentācijas un pasākumu izdevumi — dāvanas, svinības, reklāmas kampaņas un tēla veidošana nav valsts pamatfunkcija. Bez šiem tēriņiem neviena valsts iestāde nepārtrauc darbu.';
    } else if (e7Code === '2111' || e7Code === '2121' || e7Code === '2122') {
      score = Math.min(score - 24, mCode === '11' || mCode === '10' ? 42 : 9);
      reason = 'Komandējumi, dienas naudas un darba braucieni — sanāksmes, konferences un pieredzes apmaiņas gandrīz pilnībā aizstājamas ar bezmaksas videozvaniem. Valsts pārvalde var pilnvērtīgi strādāt bez lielākās daļas šo braucienu.';
    } else if (e7Code.startsWith('114') || e7Code.startsWith('115')) {
      if (mCode === '10' || mCode === '14' || mCode === '29') score -= 8;
      else {
        score -= 22;
        reason = 'Administratīvās piemaksas, prēmijas un naudas balvas — papildu bonusi virs pamatalgas nav nepieciešami darba pienākumu veikšanai. Saglabājot pamatalgas, bet atsakoties no prēmijām, valsts pakalpojumi iedzīvotājiem necieš.';
      }
    } else if (e7Code === '2235' || e7Code === '2239' || e7Code === '2311' || e7Code === '2312' || e7Code === '2400') {
      score -= 18;
      reason = 'Mācību, konsultāciju, biroja preču, inventāra vai periodikas tēriņi — ārējie pētījumi, semināri un biroja komforta atjaunošana nav kritiski. Iestādes var strādāt ar esošo inventāru un saviem speciālistiem, šos iepirkumus iesaldējot.';
    } else if (e7Code === '2246') {
      score = Math.max(score, 54);
      reason = 'Autoceļu un ielu uzturēšana — kritiska uzturēšana, bet apjomu var pielāgot';
    } else if (e7Code === '2250') {
      score -= 11;
      reason = 'IT pakalpojumi un sistēmu izstrāde — esošās sistēmas var uzturēt minimālā režīmā, atliekot jaunas dārgas izstrādes un portālus uz vēlāku laiku.';
    } else if (e7Code === '2221' || e7Code === '2222' || e7Code === '2223' || e7Code === '2322') {
      if (mCode === '10' || mCode === '14' || mCode === '29') score = Math.min(96, score + 5);
    }

    // Specific megaprojects & EU funds
    if (fullText.includes('rail baltica')) {
      score = 10;
      reason = 'Rail Baltica megaprojekts — miljardiem dārgs kapitālieguldījums ar milzīgu sadārdzinājumu, kas šodien nenodrošina nevienu pamatpakalpojumu. Esošā dzelzceļa, autoceļu un aviosatiksmes infrastruktūra ļauj pārvietoties, tāpēc projektu var apturēt vai radikāli pārvērtēt.';
    } else if (isProj && mCode !== '10' && mCode !== '29' && !fullText.includes('robežas')) {
      score -= 8;
      if (fullText.includes('atveseļošan') || fullText.includes('anm')) {
        reason = 'ES / Atveseļošanas fonda projektu finansējums — attīstības un reformu projekti nav tūlītēja izdzīvošanas funkcija, un to prioritātes iespējams pārdalīt vai atlikt.';
      }
    }

    score = Math.max(1, Math.min(99, Math.round(score)));
    if (score <= 30 && reason.length < 95) {
      reason += ' — šī pozīcija nav kritiska valsts drošībai, veselībai, pensijām vai izglītībai, tāpēc taupības režīmā to var samazināt vai atlikt bez tieša apdraudējuma iedzīvotājiem.';
    }
    return { score, reason };
  }

  // ---- BUILD FULL ZERO-GROUPING TREE ----
  async function ensureLeaves(year) {
    if (state.leavesCache[year]) return state.leavesCache[year];
    const resp = await fetch(`data/leaves_${year}.json`);
    const data = await resp.json();
    state.leavesCache[year] = data;
    return data;
  }

  function buildTree(leaves) {
    const D = state.dict;
    const valIdx = state.cons === 'neto' ? 10 : 11;
    const btFilter = state.btype;
    const btypes = D.btypes;

    // Active column pipeline based on viewMode, drillPath, and depth
    const fullPipe = HIERARCHIES[state.viewMode];
    const startOffset = state.drillPath.length; // if drilled into col 1 (e.g. min), new col 0 is that min!
    const maxCols = Math.min(fullPipe.length, state.depth);
    const activePipe = fullPipe.slice(startOffset, Math.max(startOffset + 2, maxCols));
    // Always show at least 2 columns if drilled near the end
    const pipe = activePipe.length >= 2 ? activePipe : fullPipe.slice(Math.max(0, fullPipe.length - 2));

    let totalState = 0;
    const rootNode = {
      id: 'root',
      col: 0,
      kind: startOffset === 0 ? 'root' : state.drillPath[startOffset - 1].kind,
      code: startOffset === 0 ? 'LV' : state.drillPath[startOffset - 1].code,
      name: startOffset === 0
        ? (state.year === 2025 ? 'Latvijas valsts budžets 2025' : 'Latvijas valsts budžets 2026 (Jan–Nov)')
        : state.drillPath[startOffset - 1].name,
      color: startOffset === 0 ? '#9e3039' : state.drillPath[startOffset - 1].color,
      minCode: startOffset === 0 ? null : state.drillPath[startOffset - 1].minCode,
      instCode: startOffset === 0 ? null : state.drillPath[startOffset - 1].instCode,
      mIdx: startOffset === 0 ? null : state.drillPath[startOffset - 1].mIdx,
      iIdx: startOffset === 0 ? null : state.drillPath[startOffset - 1].iIdx,
      nmr: startOffset === 0 ? null : state.drillPath[startOffset - 1].nmr,
      resoraVeids: startOffset === 0 ? null : state.drillPath[startOffset - 1].resoraVeids,
      value: 0,
      parent: null,
      childrenMap: new Map(),
      children: [],
    };

    // Pass 1: aggregate all matching leaves down the exact active tree (NO grouping!)
    let negSum = 0;
    let negItems = [];
    const filterChain = state.drillPath;
    const lastColIdx = pipe.length - 1;

    for (let i = 0; i < leaves.length; i++) {
      const r = leaves[i];
      if (btFilter !== 'ALL' && btypes[r[9]][0] !== btFilter) continue;
      const v = r[valIdx];
      if (v === 0) continue;
      totalState += v;

      // Apply drillPath filters
      let match = true;
      for (let f = 0; f < filterChain.length; f++) {
        const flt = filterChain[f];
        if (!flt.matchRow(r)) { match = false; break; }
      }
      if (!match) continue;

      if (v < 0) {
        negSum += v;
        if (negItems.length < 40) {
          const e7 = D.ekk7[r[8]];
          negItems.push({ code: e7[0], name: e7[1], inst: D.institutions[r[1]][1], val: v });
        }
        continue;
      }

      const leafEval = state.cutScenario ? scoreLeafTuple(r) : null;

      rootNode.value += v;
      let cur = rootNode;
      for (let c = 1; c < pipe.length; c++) {
        const lvlKind = pipe[c].kind;
        const info = extractLevelInfo(lvlKind, r, cur.color);
        let child = cur.childrenMap.get(info.key);
        if (!child) {
          child = {
            id: cur.id + '/' + info.key,
            col: c,
            kind: lvlKind,
            idx: info.idx,
            code: info.code,
            name: info.name,
            fullName: info.fullName || info.name,
            color: info.color,
            origColor: info.color,
            minCode: info.minCode || cur.minCode || null,
            instCode: info.instCode || cur.instCode || null,
            mIdx: info.mIdx != null ? info.mIdx : cur.mIdx,
            iIdx: info.iIdx != null ? info.iIdx : cur.iIdx,
            nmr: info.nmr || null,
            resoraVeids: info.resoraVeids || null,
            isProject: !!info.isProject,
            value: 0,
            cutScoreSum: 0,
            cutTopVal: -1,
            cutReason: '',
            cutTier: null,
            parent: cur,
            childrenMap: new Map(),
            children: [],
          };
          cur.childrenMap.set(info.key, child);
        }
        child.value += v;
        if (leafEval && c === lastColIdx) {
          child.cutScoreSum += leafEval.score * v;
          if (v > child.cutTopVal) {
            child.cutTopVal = v;
            child.cutReason = leafEval.reason;
          }
        }
        cur = child;
      }
    }

    state.totalStateCents = totalState;

    // Pass 1b: Build Left-Side Revenue Tree (when at full-state level: drillPath.length === 0)
    const showRev = startOffset === 0 && !!state.revenues;
    const revColCount = showRev ? 4 : 0; // L4 (col 0) -> L3 (col 1) -> L2 (col 2) -> L1 (col 3) -> Center (col 4)
    const centerCol = revColCount;
    let revTotal = 0;
    let deficitCents = 0;
    let surplusCents = 0;
    let revNodesTotal = 0;
    let revLeavesTotal = 0;
    const revCols = [[], [], [], []]; // [0:L4 far-left, 1:L3, 2:L2, 3:L1 next to center]
    const revRoot = { childrenMap: new Map(), children: [], value: 0 };

    if (showRev) {
      const R = state.revenues;
      const rLeaves = state.year === 2025 ? R.leaves2025 : R.leaves2026;
      const rValIdx = state.cons === 'neto' ? 5 : 6;
      const btCodeToRevIdx = { P: 0, S: 1, Z: 2 };
      const wantedBtIdx = btFilter === 'ALL' ? -1 : btCodeToRevIdx[btFilter];

      function addRevPath(l1Code, l1Name, l1Color, l2Code, l2Name, l3Code, l3Name, l4Code, l4Name, val) {
        if (val <= 0) return;
        revRoot.value += val;
        const specs = [
          { col: 3, kind: 'rev_l1', key: 'rl1:' + l1Code, code: l1Code, name: l1Name, color: l1Color },
          { col: 2, kind: 'rev_l2', key: 'rl2:' + l1Code + ':' + l2Code, code: l2Code, name: l2Name, color: l1Color },
          { col: 1, kind: 'rev_l3', key: 'rl3:' + l2Code + ':' + l3Code, code: l3Code, name: l3Code + ' ' + l3Name, color: l1Color },
          { col: 0, kind: 'rev_l4', key: 'rl4:' + l3Code + ':' + l4Name, code: l4Code, name: l4Name, color: l1Color },
        ];
        let cur = revRoot;
        for (let s = 0; s < specs.length; s++) {
          const sp = specs[s];
          let ch = cur.childrenMap.get(sp.key);
          if (!ch) {
            ch = {
              id: (cur === revRoot ? 'rev' : cur.id) + '/' + sp.key,
              side: 'left',
              col: sp.col,
              kind: sp.kind,
              code: sp.code,
              name: sp.name,
              fullName: sp.name,
              color: sp.color,
              revL1Code: l1Code,
              revL2Code: l2Code,
              value: 0,
              parent: cur === revRoot ? rootNode : cur,
              childrenMap: new Map(),
              children: [],
            };
            cur.childrenMap.set(sp.key, ch);
          }
          ch.value += val;
          cur = ch;
        }
      }

      for (let i = 0; i < rLeaves.length; i++) {
        const rr = rLeaves[i];
        if (wantedBtIdx >= 0 && rr[4] !== wantedBtIdx) continue;
        const v = rr[rValIdx];
        if (v <= 0) continue;
        revTotal += v;
        const d1 = R.l1[rr[0]];
        const d2 = R.l2[rr[1]];
        const d3 = R.l3[rr[2]];
        const d4 = R.l4[rr[3]];
        addRevPath(d1[0], d1[1], d1[2], d2[0], d2[1], d3[0], d3[1], d4[0], d4[1], v);
      }

      // Exact balancing: if Expenditures > Revenues => add Budget Deficit (Borrowing) on Left;
      // if Revenues > Expenditures (e.g. Speciālais budžets surplus) => add Budget Surplus on Right!
      if (rootNode.value > revTotal) {
        deficitCents = rootNode.value - revTotal;
        addRevPath(
          'DEFICIT', 'Budžeta deficīts (valsts aizņēmumi)', '#8c1d28',
          'DEF', 'Valsts parāda aizņēmumi un kases finansējums',
          'DEF', 'Valsts parāda vērtspapīri, aizņēmumi un kases atlikumi',
          'DEF', 'Valsts budžeta deficīta segšana (Valsts kases aizņēmumi / kases līdzekļi)',
          deficitCents
        );
      } else if (revTotal > rootNode.value) {
        surplusCents = revTotal - rootNode.value;
        rootNode.value += surplusCents;
        const surNode = {
          id: 'root/surplus',
          col: 1,
          kind: 'surplus',
          code: 'UZKR',
          name: 'Budžeta pārpalikums / uzkrājums',
          fullName: 'Budžeta pārpalikums (uzkrājums Valsts kases kontā)',
          color: '#10b981',
          origColor: '#10b981',
          value: surplusCents,
          parent: rootNode,
          childrenMap: new Map(),
          children: [],
        };
        rootNode.childrenMap.set('surplus', surNode);
      }

      function finalizeRev(node) {
        revNodesTotal++;
        revCols[node.col].push(node);
        if (node.childrenMap.size === 0) {
          revLeavesTotal++;
        } else {
          const list = Array.from(node.childrenMap.values()).filter(ch => ch.value > 0);
          for (let i = 0; i < list.length; i++) finalizeRev(list[i]);
          list.sort((a, b) => b.value - a.value);
          node.children = list;
        }
        node.childrenMap = null;
      }
      const topRevList = Array.from(revRoot.childrenMap.values()).filter(ch => ch.value > 0);
      for (let i = 0; i < topRevList.length; i++) finalizeRev(topRevList[i]);
      topRevList.sort((a, b) => b.value - a.value);
      revRoot.children = topRevList;
      revRoot.childrenMap = null;
      rootNode.revChildren = topRevList;
    }

    // Pass 2: finalize sorted child arrays & apply continuous Red->Green gradient ON LAST COLUMN ONLY!
    let totalNodes = revNodesTotal;
    let totalLeaves = 0;
    const rightCols = Array.from({ length: pipe.length }, () => []);
    const tierTotals = { urgent: 0, 0: 0, 1: 0, 2: 0, 3: 0 };

    function finalize(node) {
      totalNodes++;
      rightCols[node.col].push(node);
      if (node.childrenMap.size === 0) {
        totalLeaves++;
        if (state.cutScenario && node.col === lastColIdx) {
          const avgScore = node.cutScoreSum / Math.max(1, node.value);
          node.cutScore = avgScore;
          node.cutTier = scoreToBand(avgScore);
          node.cutColor = scoreToGradientColor(avgScore);
          node.color = node.cutColor;
          tierTotals[node.cutTier] = (tierTotals[node.cutTier] || 0) + node.value;
        }
      } else {
        const list = Array.from(node.childrenMap.values()).filter(ch => ch.value > 0);
        for (let i = 0; i < list.length; i++) finalize(list[i]);
        // When spectrum mode is ON, arrange LAST COLUMN children smoothly from Red (0) -> Orange -> Yellow -> Lime -> Green (100)!
        if (state.cutScenario && node.col === lastColIdx - 1) {
          list.sort((a, b) => (a.cutScore - b.cutScore) || (b.value - a.value));
        } else {
          list.sort((a, b) => b.value - a.value);
        }
        node.children = list;
      }
      node.childrenMap = null; // free memory
    }
    finalize(rootNode);

    // Offset right-side node col indices by centerCol so ALL columns share unified [0 .. totalCols-1]
    if (centerCol > 0) {
      for (let rc = 0; rc < rightCols.length; rc++) {
        const arr = rightCols[rc];
        for (let i = 0; i < arr.length; i++) arr[i].col = rc + centerCol;
      }
    }
    const cols = showRev ? revCols.concat(rightCols) : rightCols;

    // Pass 3: TRUE MONEY-PROPORTIONAL Zero-Crossing Bidirectional Tree-Sankey Layout
    const colCount = cols.length;
    const colGap = 880;
    const nodeW = 24;
    const marginLeft = showRev ? 740 : 48;
    const marginTop = 52;
    const marginRight = 1040;
    const marginBottom = 64;

    const totalMoneyH = 10000;
    const rootVal = Math.max(1, rootNode.value);

    function assignExactGirth(node) {
      node.h = (node.value / rootVal) * totalMoneyH;
      for (let i = 0; i < node.children.length; i++) assignExactGirth(node.children[i]);
    }
    assignExactGirth(rootNode);
    if (showRev) {
      revRoot.h = totalMoneyH;
      for (let i = 0; i < revRoot.children.length; i++) assignExactGirth(revRoot.children[i]);
    }

    // Layout right expenditure tree
    let cursorY = marginTop;
    function layoutRight(node) {
      node.x0 = marginLeft + node.col * colGap;
      node.x1 = node.x0 + nodeW;

      if (node.children.length === 0) {
        node.y0 = cursorY;
        node.y1 = cursorY + node.h;
        cursorY = node.y1;
        return;
      }

      const startY = cursorY;
      const relCol = node.col - centerCol;
      const gapFrac = relCol === 0 ? 0.14 : relCol === 1 ? 0.12 : 0.10;
      const maxSiblingGap = node.h * (relCol === 0 ? 0.012 : 0.025);

      for (let i = 0; i < node.children.length; i++) {
        if (i > 0) {
          const prevH = node.children[i - 1].h;
          const curH = node.children[i].h;
          cursorY += Math.min(maxSiblingGap, Math.min(prevH, curH) * gapFrac);
        }
        layoutRight(node.children[i]);
      }

      const endY = cursorY;
      const spanH = endY - startY;
      node.y0 = startY + Math.max(0, (spanH - node.h) * 0.5);
      node.y1 = node.y0 + node.h;

      let portY = node.y0;
      for (let i = 0; i < node.children.length; i++) {
        const ch = node.children[i];
        ch.sy0 = portY;
        ch.sy1 = portY + ch.h;
        portY = ch.sy1;
      }
    }
    layoutRight(rootNode);
    const rightEndY = cursorY;
    const rightRootY0 = rootNode.y0;

    // Layout left revenue tree (mirroring leftward from Center!)
    let leftEndY = rightEndY;
    if (showRev) {
      let lCursorY = marginTop;
      function layoutLeft(node) {
        node.x0 = marginLeft + node.col * colGap;
        node.x1 = node.x0 + nodeW;
        if (node.children.length === 0) {
          node.y0 = lCursorY;
          node.y1 = lCursorY + node.h;
          lCursorY = node.y1;
          return;
        }
        const startY = lCursorY;
        const depthFromCenter = centerCol - node.col;
        const gapFrac = depthFromCenter <= 1 ? 0.14 : 0.11;
        const maxSiblingGap = node.h * (depthFromCenter <= 1 ? 0.014 : 0.025);
        for (let i = 0; i < node.children.length; i++) {
          if (i > 0) {
            const prevH = node.children[i - 1].h;
            const curH = node.children[i].h;
            lCursorY += Math.min(maxSiblingGap, Math.min(prevH, curH) * gapFrac);
          }
          layoutLeft(node.children[i]);
        }
        const endY = lCursorY;
        const spanH = endY - startY;
        node.y0 = startY + Math.max(0, (spanH - node.h) * 0.5);
        node.y1 = node.y0 + node.h;

        // Pack ports on LEFT edge of this node for its children (to its left)
        let portY = node.y0;
        for (let i = 0; i < node.children.length; i++) {
          const ch = node.children[i];
          ch.sy0 = portY;
          ch.sy1 = portY + ch.h;
          portY = ch.sy1;
        }
      }

      const startY = lCursorY;
      const topGapMax = totalMoneyH * 0.014;
      for (let i = 0; i < revRoot.children.length; i++) {
        if (i > 0) {
          const prevH = revRoot.children[i - 1].h;
          const curH = revRoot.children[i].h;
          lCursorY += Math.min(topGapMax, Math.min(prevH, curH) * 0.14);
        }
        layoutLeft(revRoot.children[i]);
      }
      leftEndY = lCursorY;
      const leftRootY0 = startY + Math.max(0, (leftEndY - startY - totalMoneyH) * 0.5);

      // Pack incoming ports on LEFT edge of rootNode
      let rPortY = leftRootY0;
      for (let i = 0; i < revRoot.children.length; i++) {
        const ch = revRoot.children[i];
        ch.sy0 = rPortY;
        ch.sy1 = rPortY + ch.h;
        rPortY = ch.sy1;
      }

      // Align both trees to the EXACT SAME center rootNode Y!
      const targetY0 = Math.max(rightRootY0, leftRootY0);
      const shiftR = targetY0 - rightRootY0;
      const shiftL = targetY0 - leftRootY0;
      if (shiftR !== 0) {
        for (let c = centerCol; c < cols.length; c++) {
          for (let i = 0; i < cols[c].length; i++) {
            const n = cols[c][i];
            n.y0 += shiftR; n.y1 += shiftR;
            if (n.sy0 != null) { n.sy0 += shiftR; n.sy1 += shiftR; }
          }
        }
      }
      if (shiftL !== 0) {
        for (let c = 0; c < centerCol; c++) {
          for (let i = 0; i < cols[c].length; i++) {
            const n = cols[c][i];
            n.y0 += shiftL; n.y1 += shiftL;
            if (n.sy0 != null) { n.sy0 += shiftL; n.sy1 += shiftL; }
          }
        }
      }
      cursorY = Math.max(rightEndY + shiftR, leftEndY + shiftL);
    }

    // Ensure every column array is strictly sorted by y0 (for O(log N) viewport culling & hit-testing)
    for (let c = 0; c < cols.length; c++) {
      cols[c].sort((a, b) => a.y0 - b.y0);
    }

    const revColDefs = showRev ? [
      { kind: 'rev_l4', label: 'Ieņēm. EKK8 (0,01 €)', short: 'Ieņ. EKK8', side: 'left' },
      { kind: 'rev_l3', label: 'Ieņēm. apakšveidi', short: 'Ieņ. apakšv.', side: 'left' },
      { kind: 'rev_l2', label: 'Nodokļi / Fondi', short: 'Nodokļi', side: 'left' },
      { kind: 'rev_l1', label: 'Ieņēmumu grupas', short: 'Ieņēmumi', side: 'left' },
    ] : [];
    const allPipe = revColDefs.concat(pipe);

    return {
      root: rootNode,
      cols,
      centerCol,
      showRev,
      revTotal,
      deficitCents,
      surplusCents,
      revLeavesTotal,
      colDefs: allPipe.map((p, idx) => ({ ...p, x: marginLeft + idx * colGap, count: cols[idx].length })),
      colGap,
      nodeW,
      marginLeft,
      width: marginLeft + (colCount - 1) * colGap + nodeW + marginRight,
      height: Math.max(400, cursorY + marginBottom),
      totalNodes,
      totalLeaves,
      negSum,
      negItems,
      tierTotals,
    };
  }

  // ---- BINARY SEARCH FOR O(log N) VIEWPORT CULLING ----
  function findFirstVisible(arr, visY0) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].y1 < visY0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function findNodeAt(gx, gy) {
    const T = state.tree;
    if (!T) return null;
    const padX = 12 / state.cam.kx;
    const centerBarX = T.marginLeft + T.centerCol * T.colGap;
    let c;
    if (T.centerCol > 0 && gx < centerBarX - padX) {
      // Left revenue side: each column c owns [colX - colGap + 24 .. colX + nodeW + padX]
      c = Math.ceil((gx - T.marginLeft - T.nodeW - padX) / T.colGap);
      if (c < 0) c = 0;
      if (c >= T.centerCol) return null;
      const colX = T.marginLeft + c * T.colGap;
      const minX = c === 0 ? 0 : (colX - T.colGap + T.nodeW + 12);
      if (gx < minX || gx > colX + T.nodeW + padX) return null;
    } else {
      c = Math.floor((gx - T.marginLeft + padX) / T.colGap);
      if (c < T.centerCol || c >= T.cols.length) return null;
      const colX = T.marginLeft + c * T.colGap;
      if (gx < colX - padX || gx > colX + T.colGap - 24) return null;
    }

    const arr = T.cols[c];
    // Hit padding in world Y space (at least 6 screen pixels)
    const padY = 6 / state.cam.ky;
    let idx = findFirstVisible(arr, gy - padY);
    let best = null;
    let bestDist = Infinity;
    while (idx < arr.length && arr[idx].y0 <= gy + padY) {
      const n = arr[idx];
      if (gy >= n.y0 && gy <= n.y1) return n;
      const mid = (n.y0 + n.y1) * 0.5;
      const d = Math.abs(gy - mid);
      if (d < bestDist) { bestDist = d; best = n; }
      idx++;
    }
    return best;
  }

  function getNodeFullPersonDetails(n) {
    if (n.side === 'left') {
      const ro = getRevenueOfficial(n);
      return [`${ro.name} — ${ro.role}`];
    }
    if (n.kind === 'surplus') {
      return ['Kaspars Āboliņš — Valsts kases pārvaldnieks (speciālā budžeta uzkrājums)'];
    }
    if (n.kind === 'root') {
      return [
        'Andris Kulbergs — Ministru prezidents (44. MK, 12.2026.) · Finanšu ministrs: Kārlis Purgailis',
        '2025. g. valdība: Evika Siliņa (MP) · Arvils Ašeradens (FM) · Valsts kase: Kaspars Āboliņš',
      ];
    }
    if (n.kind === 'min') {
      const m = getMinOfficial(n.minCode || n.code);
      const lines = [`${m.head2026} — ${m.role2026}`];
      const extra = [];
      if (m.admin2026 && m.admin2026 !== m.head2026) extra.push(`Valsts sekr./adm.: ${m.admin2026}`);
      if (m.head2025 && m.head2025 !== m.head2026) extra.push(`2025: ${m.head2025}`);
      if (extra.length) lines.push(extra.join(' · '));
      return lines;
    }
    if (n.instCode && n.minCode) {
      const io = getInstOfficial(n.instCode, n.minCode);
      const lines = [`${io.primaryName} — ${io.primaryRole}`];
      if (io.verifiedDirect) lines.push(`Resors: ${io.minHead} (${io.minAdmin})`);
      return lines;
    }
    if (n.minCode) {
      const m = getMinOfficial(n.minCode);
      return [`${m.head2026} — ${m.role2026}`];
    }
    return [];
  }

  function wrapCanvasText(context, text, maxW, maxLines) {
    if (!text) return [];
    if (context.measureText(text).width <= maxW) return [text];
    const words = text.split(/\s+/);
    const lines = [];
    let cur = '';
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const test = cur ? cur + ' ' + word : word;
      if (context.measureText(test).width <= maxW || !cur) {
        cur = test;
      } else {
        lines.push(cur);
        cur = word;
        if (lines.length === maxLines - 1) {
          // Pack remaining words onto the last line with ellipsis only if still wider than maxW
          let rest = words.slice(i).join(' ');
          if (context.measureText(rest).width > maxW) {
            while (rest.length > 4 && context.measureText(rest + '…').width > maxW) {
              rest = rest.slice(0, -1);
            }
            rest = rest.trimEnd() + '…';
          }
          lines.push(rest);
          return lines;
        }
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  // ---- 60 FPS HIDPI CANVAS RENDERER ----
  const canvas = document.getElementById('sankeyCanvas');
  const ctx = canvas.getContext('2d');

  function getLineageSet(node) {
    if (!node) return null;
    const set = new Set();
    let p = node;
    while (p) { set.add(p); p = p.parent; }
    const stack = [node];
    if (node.revChildren) {
      for (let i = 0; i < node.revChildren.length; i++) stack.push(node.revChildren[i]);
    }
    let limit = 0;
    while (stack.length && limit < 1600) {
      const cur = stack.pop();
      set.add(cur);
      limit++;
      for (let i = 0; i < cur.children.length; i++) stack.push(cur.children[i]);
    }
    return set;
  }

  function nodeMatchesCutFilter(n) {
    if (state.cutTierFilter === null) return true;
    if (state.cutTierFilter === 0) return n.cutTier === 'urgent' || n.cutTier === 0;
    return n.cutTier === state.cutTierFilter;
  }

  function computeCutSpotlight() {
    const T = state.tree;
    if (!T || !state.cutScenario || state.cutTierFilter === null) {
      state.cutSpotlight = null;
      return;
    }
    const leaves = new Set();
    const ancestors = new Set();
    const sorted = [];
    const lastCol = T.cols[T.cols.length - 1];
    for (let i = 0; i < lastCol.length; i++) {
      const n = lastCol[i];
      if (nodeMatchesCutFilter(n)) {
        leaves.add(n);
        sorted.push(n);
        let p = n.parent;
        while (p) { ancestors.add(p); p = p.parent; }
      }
    }
    state.cutSpotlight = { leaves, ancestors, sorted };
  }

  function requestDraw() {
    if (state.rafPending) return;
    state.rafPending = true;
    requestAnimationFrame(() => {
      state.rafPending = false;
      drawCanvas();
    });
  }

  // Compute exact fit-all camera metrics for the current tree and viewport
  function getFitMetrics() {
    const T = state.tree;
    const wrap = document.getElementById('stageWrap');
    const w = wrap.clientWidth || 1000;
    const h = wrap.clientHeight || 700;
    if (!T) return { w, h, fitKx: 0.14, fitKy: 0.06, fitX: 20, fitY: 38, spanW: 6500 };
    const lastBarRight = T.marginLeft + (T.cols.length - 1) * T.colGap + T.nodeW;
    const isNarrow = w <= 560;
    const leftLabelPadPx = T.showRev ? (isNarrow ? 12 : Math.min(150, Math.max(95, w * 0.11))) : 0;
    const rightLabelPadPx = isNarrow ? 16 : Math.min(165, Math.max(105, w * 0.12));
    const fitKx = Math.max(0.03, Math.min(0.95, (w - (isNarrow ? 20 : 36) - leftLabelPadPx - rightLabelPadPx) / Math.max(1, lastBarRight - T.marginLeft)));
    const topPad = isNarrow ? 64 : 58;
    const bottomPad = 62;
    const fitKy = Math.max(0.02, (h - topPad - bottomPad) / Math.max(1, T.height));
    const visualW = leftLabelPadPx + (lastBarRight - T.marginLeft) * fitKx + rightLabelPadPx;
    const fitX = Math.max(16, (w - visualW) * 0.5) + leftLabelPadPx - T.marginLeft * fitKx;
    const fitY = topPad + Math.max(0, (h - topPad - bottomPad - T.height * fitKy) * 0.5) - 52 * fitKy;
    return { w, h, fitKx, fitKy, fitX, fitY, lastBarRight };
  }

  // Smooth continuous horizontal scale from full-tree panorama (fitKx) -> wide readable columns -> 500,000x deep zoom!
  function computeKxForKy(ky) {
    const { fitKx, fitKy } = getFitMetrics();
    if (ky <= fitKy) {
      return Math.max(fitKx * 0.78, fitKx * (ky / Math.max(1e-6, fitKy)));
    }
    const midKy = fitKy * 5.5;
    const midKx = Math.max(fitKx, 0.56);
    if (ky <= midKy) {
      const t = Math.log(ky / fitKy) / Math.log(midKy / fitKy);
      return fitKx + (midKx - fitKx) * Math.pow(t, 0.85);
    }
    return Math.min(1.85, midKx * Math.pow(ky / midKy, 0.11));
  }

  function fmtZoomLabel(ky) {
    const { fitKy } = getFitMetrics();
    const rel = ky / Math.max(1e-6, fitKy);
    if (rel >= 1000) return (rel / 1000).toFixed(1).replace('.', ',') + 'k×';
    if (rel >= 20) return Math.round(rel) + '×';
    return Math.round(rel * 100) + '%';
  }

  function drawCanvas() {
    const T = state.tree;
    if (!T) return;

    const wrap = document.getElementById('stageWrap');
    const cssW = wrap.clientWidth;
    const cssH = wrap.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    const isLight = document.documentElement.dataset.theme === 'light';
    const textMain = isLight ? '#0f172a' : '#f1f5f9';
    const textAccent = isLight ? '#0284c7' : '#38bdf8';
    const textDim = isLight ? '#475569' : '#94a3b8';
    const strokeBar = isLight ? 'rgba(15,23,42,0.16)' : 'rgba(255,255,255,0.22)';

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const { x: tx, y: ty, kx, ky } = state.cam;
    const { fitKx } = getFitMetrics();
    const isPanorama = kx <= fitKx * 1.45;
    const visX0 = -tx / kx - 60;
    const visX1 = (cssW - tx) / kx + 60;
    const visY0 = -ty / ky - 80 / ky;
    const visY1 = (cssH - ty) / ky + 80 / ky;

    const activeNode = state.hoveredNode || state.selectedNode;
    const highlightSet = state.hoveredNode ? getLineageSet(state.hoveredNode) : null;
    const barScreenW = Math.max(7, Math.min(26, T.nodeW * kx));

    // 1. DRAW RIBBONS directly in double-precision screen coordinates (Left revenues -> Center -> Right expenditures)
    for (let c = 0; c < T.cols.length; c++) {
      if (c === T.centerCol) continue; // center bar has no outgoing parent ribbon; its neighbors draw both sides!
      const isLeft = c < T.centerCol;
      const colX = T.marginLeft + c * T.colGap;
      const parentColX = isLeft ? (colX + T.colGap) : (colX - T.colGap);
      const minX = Math.min(colX, parentColX);
      const maxX = Math.max(colX, parentColX) + T.nodeW;
      if (maxX < visX0 - 40 || minX > visX1 + 40) continue;

      const sxLeftEdge = isLeft ? (colX * kx + tx + barScreenW) : (parentColX * kx + tx + barScreenW);
      const sxRightEdge = isLeft ? (parentColX * kx + tx) : (colX * kx + tx);
      const sxMid = (sxLeftEdge + sxRightEdge) * 0.5;

      const arr = T.cols[c];
      const startIdx = findFirstVisible(arr, visY0);
      const isLastCol = c === T.cols.length - 1;

      for (let i = startIdx; i < arr.length; i++) {
        const ch = arr[i];
        if (ch.y0 > visY1) break;
        const p = ch.parent;
        if (!p) continue;

        const sh = ch.h * ky;
        const isHi = highlightSet ? highlightSet.has(ch) : false;
        const tierDim = state.cutScenario && state.cutTierFilter !== null && isLastCol && !nodeMatchesCutFilter(ch);
        if (sh < 0.04 && !isHi) continue;

        const baseAlpha = highlightSet ? (isHi ? 0.76 : 0.05)
          : tierDim ? 0.04
          : (state.cutScenario && isLastCol) ? 0.56
          : (isPanorama ? 0.36 : 0.30);
        const alpha = sh < 0.5 && !isHi ? baseAlpha * Math.max(0.18, sh / 0.5) : baseAlpha;

        ctx.fillStyle = ch.color || p.color || '#38bdf8';
        ctx.globalAlpha = alpha;

        const ly0 = (isLeft ? ch.y0 : ch.sy0) * ky + ty;
        const ly1 = ly0 + Math.max(sh, isHi ? 1.2 : 0.25);
        const ry0 = (isLeft ? ch.sy0 : ch.y0) * ky + ty;
        const ry1 = ry0 + Math.max(sh, isHi ? 1.2 : 0.25);

        ctx.beginPath();
        ctx.moveTo(sxLeftEdge, ly0);
        ctx.bezierCurveTo(sxMid, ly0, sxMid, ry0, sxRightEdge, ry0);
        ctx.lineTo(sxRightEdge, ry1);
        ctx.bezierCurveTo(sxMid, ry1, sxMid, ly1, sxLeftEdge, ly1);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 2. DRAW NODE BARS at their EXACT money-proportional screen heights
    ctx.globalAlpha = 1;
    for (let c = 0; c < T.cols.length; c++) {
      const colX = T.marginLeft + c * T.colGap;
      if (colX + T.nodeW < visX0 || colX > visX1) continue;

      const sxBar = colX * kx + tx;
      const arr = T.cols[c];
      const startIdx = findFirstVisible(arr, visY0);
      const isLastCol = c === T.cols.length - 1;

      for (let i = startIdx; i < arr.length; i++) {
        const n = arr[i];
        if (n.y0 > visY1) break;
        const sh = n.h * ky;
        const isSel = activeNode === n;
        const isHi = !highlightSet || highlightSet.has(n);
        const tierDim = state.cutScenario && state.cutTierFilter !== null && isLastCol && !nodeMatchesCutFilter(n);
        if (sh < 0.04 && !isSel && !isHi) continue;

        const sy0 = n.y0 * ky + ty;
        const drawH = isSel ? Math.max(sh, 2.5) : Math.max(sh, 0.25);

        ctx.globalAlpha = tierDim ? 0.08 : (isHi ? (sh < 0.5 && !isSel ? Math.max(0.28, sh / 0.5) : 1) : 0.18);
        ctx.fillStyle = n.color || '#38bdf8';
        ctx.fillRect(sxBar, sy0, barScreenW, drawH);

        if (isSel || sh >= 4) {
          ctx.strokeStyle = isSel ? '#ffffff' : strokeBar;
          ctx.lineWidth = isSel ? 2 : 0.8;
          ctx.strokeRect(sxBar, sy0, barScreenW, drawH);
        }
      }
    }

    // 3. DRAW CRISP SCREEN-SPACE LABELS (Left revenues aligned LEFT of bar; Center & Right aligned RIGHT of bar!)
    ctx.save();
    ctx.textBaseline = 'middle';
    const rootVal = T.root.value;
    const pillBg = isLight ? 'rgba(255,255,255,0.88)' : 'rgba(11,16,27,0.82)';
    const pillStroke = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.22)';

    for (let c = 0; c < T.cols.length; c++) {
      const isLeftCol = c < T.centerCol;
      const isFirstCol = c === 0;
      const isLastCol = c === T.cols.length - 1;
      const colScreenX = (T.marginLeft + c * T.colGap) * kx + tx;
      const screenX = isLeftCol ? (colScreenX - 6) : (colScreenX + barScreenW + 6);
      const rawGapW = T.colGap * kx - barScreenW - 14;
      const maxLabelW = (isLeftCol && isFirstCol)
        ? Math.max(90, Math.min(1200, isPanorama ? Math.max(90, screenX - 10) : 700 * Math.max(0.55, kx)))
        : isLastCol
          ? Math.max(105, Math.min(1400, isPanorama ? Math.max(105, cssW - screenX - 10) : 960 * Math.max(0.55, kx)))
          : Math.max(0, Math.min(1300, rawGapW));

      if (maxLabelW < 46) continue;
      if (isLeftCol ? (screenX - maxLabelW > cssW + 20 || screenX < -20) : (screenX > cssW + 20 || screenX + maxLabelW < -20)) continue;

      ctx.textAlign = isLeftCol ? 'right' : 'left';
      const compactCol = maxLabelW < 185;
      const arr = T.cols[c];
      const startIdx = findFirstVisible(arr, visY0);
      let lastDrawnBottom = -9999;

      for (let i = startIdx; i < arr.length; i++) {
        const n = arr[i];
        if (n.y0 > visY1) break;

        const sy0 = n.y0 * ky + ty;
        const sy1 = n.y1 * ky + ty;
        const sh = sy1 - sy0;
        const midY = (sy0 + sy1) * 0.5;
        const pinnedY = (sh > cssH * 0.65)
          ? Math.max(sy0 + 44, Math.min(sy1 - 44, cssH * 0.42))
          : midY;

        const isSel = activeNode === n;
        const isHi = !highlightSet || highlightSet.has(n);
        const tierDim = state.cutScenario && state.cutTierFilter !== null && isLastCol && !nodeMatchesCutFilter(n);

        const minHForLabel = compactCol ? 14 : 9.5;
        if (sh < minHForLabel && !isSel) continue;
        if (pinnedY - (compactCol ? 9 : 7) < lastDrawnBottom && !isSel) continue;

        ctx.globalAlpha = tierDim ? 0.12 : (isHi ? 1 : 0.2);
        const shortMinName = (compactCol && n.kind === 'min' && state.officials?.ministries?.[n.code]?.short)
          ? state.officials.ministries[n.code].short
          : null;
        const displayName = shortMinName || ((sh >= 48 && !compactCol && n.fullName) ? n.fullName : n.name);
        const personShort = state.showNames ? getNodePersonLine(n) : '';
        const showP = !!personShort && n.kind !== 'cofog1' && n.kind !== 'cofogLow';

        if (!compactCol && (sh >= 88 || (isSel && sh >= 64))) {
          ctx.font = '700 13px Inter, sans-serif';
          const titleLines = wrapCanvasText(ctx, displayName, maxLabelW - 14, 3);
          const personLines = (state.showNames && showP) ? getNodeFullPersonDetails(n) : [];
          const wrappedPerson = [];
          ctx.font = '500 11px Inter, sans-serif';
          for (const pl of personLines) {
            const wl = wrapCanvasText(ctx, pl, maxLabelW - 14, 2);
            for (const w of wl) wrappedPerson.push(w);
          }

          const metaParts = [
            `${fmtEur(n.value)}`,
            `${fmtPct(n.value, rootVal)} no skata`,
            n.parent ? `${fmtPct(n.value, n.parent.value)} no vecāka` : null,
            n.code ? `Kods: ${n.code}` : null,
            n.children.length ? `${n.children.length} apakšzari` : 'Gala pozīcija (0,01 €)',
          ].filter(Boolean).join(' · ');

          const lineHTitle = 16.5;
          const lineHSub = 15;

          let maxLineW = 0;
          ctx.font = '700 13px Inter, sans-serif';
          for (const tl of titleLines) maxLineW = Math.max(maxLineW, ctx.measureText(tl).width);
          ctx.font = '600 11.5px "JetBrains Mono", monospace';
          const metaLines = wrapCanvasText(ctx, metaParts, maxLabelW - 14, 2);
          for (const ml of metaLines) maxLineW = Math.max(maxLineW, ctx.measureText(ml).width);
          ctx.font = '500 11px Inter, sans-serif';
          for (const pl of wrappedPerson) maxLineW = Math.max(maxLineW, ctx.measureText(pl).width);

          const adjTotalH = titleLines.length * lineHTitle + metaLines.length * 15.5 + wrappedPerson.length * lineHSub + 14;
          const adjTop = Math.max(sy0 + 2, Math.min(sy1 - adjTotalH - 2, pinnedY - adjTotalH / 2));

          ctx.fillStyle = pillBg;
          ctx.strokeStyle = isSel ? '#38bdf8' : pillStroke;
          ctx.lineWidth = isSel ? 1.4 : 1;
          const bw = Math.min(maxLabelW, maxLineW + 16);
          const boxX = isLeftCol ? (screenX - bw + 4) : (screenX - 4);
          const txtX = isLeftCol ? (screenX - 3) : (screenX + 3);
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(boxX, adjTop, bw, adjTotalH, 6);
          else ctx.rect(boxX, adjTop, bw, adjTotalH);
          ctx.fill();
          ctx.stroke();

          let cy = adjTop + 14;
          ctx.font = '700 13px Inter, sans-serif';
          ctx.fillStyle = textMain;
          for (const tl of titleLines) { ctx.fillText(tl, txtX, cy); cy += lineHTitle; }
          ctx.font = '600 11.5px "JetBrains Mono", monospace';
          ctx.fillStyle = textAccent;
          for (const ml of metaLines) { ctx.fillText(ml, txtX, cy); cy += 15.5; }
          ctx.font = '500 11px Inter, sans-serif';
          ctx.fillStyle = textDim;
          for (const pl of wrappedPerson) { ctx.fillText(pl, txtX, cy); cy += lineHSub; }
          lastDrawnBottom = adjTop + adjTotalH + 4;
        } else if (compactCol) {
          const titleFont = '700 10px Inter, sans-serif';
          const valFont = '600 9.5px "JetBrains Mono", monospace';
          ctx.font = titleFont;
          const tLine = wrapCanvasText(ctx, displayName, maxLabelW - 8, 1)[0];
          const vLine = fmtEurCompact(n.value);
          ctx.font = valFont;
          const vFit = wrapCanvasText(ctx, vLine, maxLabelW - 8, 1)[0];
          const showTwo = sh >= 24;
          const pName = (showP && sh >= 38 && maxLabelW >= 90) ? wrapCanvasText(ctx, personShort, maxLabelW - 8, 1)[0] : '';

          ctx.font = titleFont;
          let bw = ctx.measureText(tLine).width;
          ctx.font = valFont;
          if (showTwo) bw = Math.max(bw, ctx.measureText(vFit).width);
          if (pName) { ctx.font = '500 9px Inter, sans-serif'; bw = Math.max(bw, ctx.measureText(pName).width); }
          bw = Math.min(maxLabelW, bw + 8);
          const bh = pName ? 34 : (showTwo ? 24 : 14);
          const topY = pinnedY - bh * 0.5;
          const boxX = isLeftCol ? (screenX - bw + 3) : (screenX - 3);
          const txtX = isLeftCol ? (screenX - 1) : (screenX + 1);

          ctx.fillStyle = pillBg;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(boxX, topY, bw, bh, 4);
          else ctx.rect(boxX, topY, bw, bh);
          ctx.fill();

          ctx.font = titleFont;
          ctx.fillStyle = textMain;
          ctx.fillText(tLine, txtX, topY + 7.5);
          if (showTwo) {
            ctx.font = valFont;
            ctx.fillStyle = textAccent;
            ctx.fillText(vFit, txtX, topY + 18);
          }
          if (pName) {
            ctx.font = '500 9px Inter, sans-serif';
            ctx.fillStyle = textDim;
            ctx.fillText(pName, txtX, topY + 28.5);
          }
          lastDrawnBottom = topY + bh + 3;
        } else if (sh >= 46 || (isSel && sh >= 32)) {
          ctx.font = '700 12.5px Inter, sans-serif';
          const titleLines = wrapCanvasText(ctx, displayName, maxLabelW, sh >= 62 ? 2 : 1);
          const totalBlockH = titleLines.length * 15 + 15 + (showP ? 14 : 0);
          let cy = pinnedY - totalBlockH / 2 + 7;

          ctx.fillStyle = textMain;
          for (const tl of titleLines) { ctx.fillText(tl, screenX, cy); cy += 15; }
          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.fillStyle = textAccent;
          const valLine = `${fmtEur(n.value)} (${fmtPct(n.value, rootVal)})${n.parent ? ' · ' + fmtPct(n.value, n.parent.value) + ' no vecāka' : ''}`;
          ctx.fillText(wrapCanvasText(ctx, valLine, maxLabelW, 1)[0], screenX, cy);
          cy += 14.5;

          if (showP) {
            ctx.font = '500 10.5px Inter, sans-serif';
            ctx.fillStyle = textDim;
            ctx.fillText(wrapCanvasText(ctx, personShort, maxLabelW, 1)[0], screenX, cy);
            cy += 13;
          }
          lastDrawnBottom = cy;
        } else if (sh >= 22) {
          ctx.font = '700 11.5px Inter, sans-serif';
          ctx.fillStyle = textMain;
          ctx.fillText(wrapCanvasText(ctx, displayName, maxLabelW, 1)[0], screenX, pinnedY - 5.5);

          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.fillStyle = textAccent;
          const line2 = showP ? `${fmtEur(n.value)} (${fmtPct(n.value, rootVal)}) · ${personShort}` : `${fmtEur(n.value)} (${fmtPct(n.value, rootVal)})`;
          ctx.fillText(wrapCanvasText(ctx, line2, maxLabelW, 1)[0], screenX, pinnedY + 8);
          lastDrawnBottom = pinnedY + 15;
        } else {
          ctx.font = '600 10.5px Inter, sans-serif';
          const valStr = isLeftCol ? (fmtEur(n.value) + ' · ') : (' · ' + fmtEur(n.value));
          ctx.font = '600 10px "JetBrains Mono", monospace';
          const valW = ctx.measureText(valStr).width;
          ctx.font = '600 10.5px Inter, sans-serif';
          const titleW = Math.max(40, maxLabelW - valW - 6);
          const tStr = wrapCanvasText(ctx, displayName, titleW, 1)[0];
          const tw = ctx.measureText(tStr).width;
          if (isLeftCol) {
            ctx.fillStyle = textMain;
            ctx.fillText(tStr, screenX, pinnedY);
            if (tw + valW < maxLabelW + 10) {
              ctx.font = '600 10px "JetBrains Mono", monospace';
              ctx.fillStyle = textAccent;
              ctx.fillText(valStr, screenX - tw, pinnedY);
            }
          } else {
            ctx.fillStyle = textMain;
            ctx.fillText(tStr, screenX, pinnedY);
            if (tw + valW < maxLabelW + 10) {
              ctx.font = '600 10px "JetBrains Mono", monospace';
              ctx.fillStyle = textAccent;
              ctx.fillText(valStr, screenX + tw, pinnedY);
            }
          }
          lastDrawnBottom = pinnedY + 12;
        }
      }
    }
    ctx.restore();

    // 4. UPDATE STICKY COLUMN HEADERS & MINIMAP & HUD
    updateStickyCols(cssW);
    // Auto-hide minimap when the entire 8-column tree is already visible so lower-left ministries are 100% unobstructed!
    const { fitKy: fKy } = getFitMetrics();
    const mmWrap = document.getElementById('minimapWrap');
    if (mmWrap) mmWrap.classList.toggle('auto-hidden', ky <= fKy * 1.15 && kx <= fitKx * 1.25);
    drawMinimapViewport();
    document.getElementById('zoomLevel').textContent = fmtZoomLabel(ky);
  }

  function updateStickyCols(cssW) {
    const T = state.tree;
    const host = document.getElementById('stickyCols');
    const { x: tx, kx } = state.cam;
    const colScreenGap = T.colGap * kx;
    const useShort = colScreenGap < 185;
    let html = '';
    let lastRight = -999;
    for (let c = 0; c < T.colDefs.length; c++) {
      const cd = T.colDefs[c];
      const rawX = cd.x * kx + tx;
      if (rawX < -160 || rawX > cssW + 20) continue;
      const sx = Math.max(8, rawX);
      if (sx < lastRight + 4) continue;
      const text = useShort ? (cd.short || cd.label) : `${cd.label} (${cd.count})`;
      html += `<div class="sticky-col-label" style="left:${sx.toFixed(0)}px">${escHtml(text)}</div>`;
      lastRight = sx + text.length * 6.5 + 16;
    }
    host.innerHTML = html;
  }

  // ---- MINIMAP (OFFSCREEN CACHED TREE + LIVE VIEWPORT BOX) ----
  const mmCanvas = document.getElementById('minimapCanvas');
  const mmCtx = mmCanvas.getContext('2d');

  function buildMinimapBase() {
    const T = state.tree;
    const mw = 240, mh = 145;
    const sx = (mw - 12) / T.width;
    const sy = (mh - 12) / T.height;
    const ox = 6, oy = 6;
    state.mmMeta = { sx, sy, ox, oy, mw, mh };

    const off = document.createElement('canvas');
    off.width = mw * 2; off.height = mh * 2;
    const octx = off.getContext('2d');
    octx.scale(2, 2);

    for (let c = 0; c < T.cols.length; c++) {
      const arr = T.cols[c];
      const rx = ox + (T.marginLeft + c * T.colGap) * sx;
      const rw = Math.max(3, T.nodeW * sx);
      for (let i = 0; i < arr.length; i++) {
        const n = arr[i];
        const rh = n.h * sy;
        if (rh < 0.08) continue;
        const ry = oy + n.y0 * sy;
        octx.fillStyle = n.color || '#38bdf8';
        octx.globalAlpha = Math.min(0.9, Math.max(0.25, rh));
        octx.fillRect(rx, ry, rw, Math.max(0.4, rh));
      }
    }
    state.mmOffscreen = off;
    drawMinimapViewport();
  }

  function drawMinimapViewport() {
    if (!state.mmMeta || !state.mmOffscreen) return;
    const { sx, sy, ox, oy, mw, mh } = state.mmMeta;
    const wrap = document.getElementById('stageWrap');
    const { x: tx, y: ty, kx, ky } = state.cam;

    mmCtx.clearRect(0, 0, mw, mh);
    mmCtx.drawImage(state.mmOffscreen, 0, 0, mw, mh);

    const vx0 = ox + (-tx / kx) * sx;
    const vy0 = oy + (-ty / ky) * sy;
    const vw = Math.max(8, (wrap.clientWidth / kx) * sx);
    const vh = Math.max(5, (wrap.clientHeight / ky) * sy);

    mmCtx.fillStyle = 'rgba(56, 189, 248, 0.18)';
    mmCtx.strokeStyle = '#38bdf8';
    mmCtx.lineWidth = 1.5;
    mmCtx.fillRect(vx0, vy0, vw, vh);
    mmCtx.strokeRect(vx0, vy0, vw, vh);
  }

  // ---- CAMERA HELPERS (ANISOTROPIC MONEY ZOOM) ----
  function animateCam(target, duration = 360) {
    if (state.anim) cancelAnimationFrame(state.anim);
    const start = { ...state.cam };
    const t0 = performance.now();
    function step(now) {
      const p = Math.min(1, (now - t0) / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      state.cam.x = start.x + (target.x - start.x) * ease;
      state.cam.y = start.y + (target.y - start.y) * ease;
      state.cam.kx = start.kx + (target.kx - start.kx) * ease;
      state.cam.ky = start.ky + (target.ky - start.ky) * ease;
      drawCanvas();
      if (p < 1) state.anim = requestAnimationFrame(step);
      else state.anim = null;
    }
    state.anim = requestAnimationFrame(step);
  }

  function setReadableStartCam(animate = false) {
    const T = state.tree;
    if (!T) return;
    const wrap = document.getElementById('stageWrap');
    const w = wrap.clientWidth || 1000;
    const h = wrap.clientHeight || 700;

    if (T.showRev) {
      // Symmetrically frame L1 (Revenues + labels) -> Center (State Budget) -> R1 (Ministries + labels)
      const ky = Math.max(0.055, Math.min(0.15, (h - 90) / (T.height * 0.62)));
      const kx = Math.max(0.24, Math.min(0.42, (w - 40) / (T.colGap * 3.25)));
      const centerBarX = T.marginLeft + T.centerCol * T.colGap;
      const target = {
        kx, ky,
        x: w * 0.50 - centerBarX * kx,
        y: 54 - T.root.y0 * ky,
      };
      if (animate) animateCam(target);
      else { state.cam = target; drawCanvas(); }
      return;
    }

    const ky = Math.max(0.06, Math.min(0.22, (h - 70) / (T.height * 0.42)));
    const kx = Math.max(0.36, Math.min(0.62, (w - 60) / (T.colGap * 2.25)));
    const target = { kx, ky, x: 18, y: 38 };
    if (animate) animateCam(target);
    else { state.cam = target; drawCanvas(); }
  }

  function setFitAllCam(animate = true) {
    const T = state.tree;
    if (!T) return;
    const { fitKx, fitKy, fitX, fitY } = getFitMetrics();
    const target = { kx: fitKx, ky: fitKy, x: fitX, y: fitY };
    if (animate) animateCam(target);
    else { state.cam = target; drawCanvas(); }
  }

  function zoomToNode(node) {
    if (!node || !state.tree) return;
    const wrap = document.getElementById('stageWrap');
    const w = wrap.clientWidth || 1000;
    const h = wrap.clientHeight || 700;
    const desiredKy = Math.max(0.06, Math.min(500000, 150 / Math.max(1e-6, node.h)));
    const desiredKx = computeKxForKy(desiredKy);
    const focusY = (node.y0 + node.y1) * 0.5;
    const anchorScreenX = node.side === 'left' ? Math.max(w * 0.65, w - 180) : Math.min(110, w * 0.12);
    animateCam({
      kx: desiredKx,
      ky: desiredKy,
      x: anchorScreenX - node.x0 * desiredKx,
      y: h * 0.48 - focusY * desiredKy,
    }, 450);
  }

  function panToColumn(colIdx) {
    const T = state.tree;
    if (!T || !T.colDefs[colIdx]) return;
    const wrap = document.getElementById('stageWrap');
    const w = wrap.clientWidth || 1000;
    const kx = Math.max(0.45, state.cam.kx);
    const colX = T.colDefs[colIdx].x;
    const targetX = colIdx < T.centerCol ? (w * 0.72 - colX * kx) : (36 - colX * kx);
    animateCam({ kx, ky: state.cam.ky, x: targetX, y: state.cam.y }, 380);
  }

  // ---- POINTER, 2-FINGER PINCH ZOOM, WHEEL & MINIMAP INTERACTION ----
  function initInteractions() {
    const activePointers = new Map(); // pointerId -> { x, y }
    let dragging = false;
    let moved = false;
    let lastX = 0, lastY = 0;
    let lastPinchDist = 0;
    let lastPinchMid = null;
    let lastTapTime = 0;

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (state.anim) { cancelAnimationFrame(state.anim); state.anim = null; }

      if (activePointers.size === 1) {
        dragging = true;
        moved = false;
        lastX = e.clientX;
        lastY = e.clientY;
        lastPinchDist = 0;
      } else if (activePointers.size === 2) {
        dragging = false;
        moved = true;
        const pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        lastPinchMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
        hideTooltip();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // 2-finger touch pinch-to-zoom + pan!
      if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
        if (lastPinchDist > 8 && dist > 8) {
          const factor = dist / lastPinchDist;
          const { fitKy } = getFitMetrics();
          const newKy = Math.max(fitKy * 0.92, Math.min(500000, state.cam.ky * factor));
          const newKx = computeKxForKy(newKy);
          const px = mid.x - rect.left;
          const py = mid.y - rect.top;
          state.cam.x = px - (px - state.cam.x) * (newKx / state.cam.kx) + (mid.x - lastPinchMid.x);
          state.cam.y = py - (py - state.cam.y) * (newKy / state.cam.ky) + (mid.y - lastPinchMid.y);
          state.cam.kx = newKx;
          state.cam.ky = newKy;
          requestDraw();
        }
        lastPinchDist = dist;
        lastPinchMid = mid;
        return;
      }

      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        lastX = e.clientX; lastY = e.clientY;
        state.cam.x += dx;
        state.cam.y += dy;
        hideTooltip();
        requestDraw();
        return;
      }

      if (e.pointerType === 'touch') return;
      const gx = (mx - state.cam.x) / state.cam.kx;
      const gy = (my - state.cam.y) / state.cam.ky;
      const hit = findNodeAt(gx, gy);
      if (hit !== state.hoveredNode) {
        state.hoveredNode = hit;
        canvas.style.cursor = hit ? 'pointer' : 'grab';
        requestDraw();
      }
      if (hit) showNodeTooltip(e, hit);
      else hideTooltip();
    });

    function onPointerEnd(e) {
      const wasSingle = activePointers.size === 1;
      activePointers.delete(e.pointerId);
      if (activePointers.size === 1) {
        const rem = Array.from(activePointers.values())[0];
        dragging = true;
        moved = true;
        lastX = rem.x;
        lastY = rem.y;
        lastPinchDist = 0;
        return;
      }
      if (!wasSingle && !dragging) return;
      dragging = false;
      lastPinchDist = 0;
      if (!moved) {
        const rect = canvas.getBoundingClientRect();
        const gx = (e.clientX - rect.left - state.cam.x) / state.cam.kx;
        const gy = (e.clientY - rect.top - state.cam.y) / state.cam.ky;
        const hit = findNodeAt(gx, gy);
        if (hit) {
          const now = Date.now();
          if (e.pointerType === 'touch' && now - lastTapTime < 320 && hit.side !== 'left' && hit.col > state.tree.centerCol && hit.children.length > 0) {
            drillIntoNode(hit);
          } else {
            selectNode(hit);
          }
          lastTapTime = now;
        }
      }
    }
    canvas.addEventListener('pointerup', onPointerEnd);
    canvas.addEventListener('pointercancel', onPointerEnd);

    canvas.addEventListener('pointerleave', () => {
      if (!dragging) { state.hoveredNode = null; hideTooltip(); requestDraw(); }
    });

    canvas.addEventListener('dblclick', (e) => {
      const rect = canvas.getBoundingClientRect();
      const gx = (e.clientX - rect.left - state.cam.x) / state.cam.kx;
      const gy = (e.clientY - rect.top - state.cam.y) / state.cam.ky;
      const hit = findNodeAt(gx, gy);
      if (!hit) return;
      if (hit.side === 'left') { selectNode(hit); zoomToNode(hit); }
      else if (hit.col > state.tree.centerCol && hit.children.length > 0) drillIntoNode(hit);
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (state.anim) { cancelAnimationFrame(state.anim); state.anim = null; }
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      if (e.shiftKey) {
        state.cam.x -= e.deltaY;
        requestDraw();
        return;
      }

      const { fitKx, fitKy, fitX, fitY } = getFitMetrics();
      const minKy = fitKy * 0.92;
      const factor = Math.exp(-e.deltaY * 0.0020);
      const newKy = Math.max(minKy, Math.min(500000, state.cam.ky * factor));
      const newKx = computeKxForKy(newKy);

      let nx = mx - (mx - state.cam.x) * (newKx / state.cam.kx);
      let ny = my - (my - state.cam.y) * (newKy / state.cam.ky);

      // As user zooms all the way out near fit-all panorama, gently guide the whole 8-column tree into center frame!
      if (e.deltaY > 0 && newKy <= fitKy * 1.45) {
        const pull = Math.min(0.38, Math.max(0.08, (fitKy * 1.45 - newKy) / (fitKy * 0.55) * 0.35));
        nx = nx + (fitX - nx) * pull;
        ny = ny + (fitY - ny) * pull;
      }
      state.cam.x = nx;
      state.cam.y = ny;
      state.cam.kx = newKx;
      state.cam.ky = newKy;
      requestDraw();
    }, { passive: false });

    // Minimap drag navigation
    let mmDrag = false;
    function panFromMinimap(e) {
      if (!state.mmMeta || !state.tree) return;
      const { sx, sy, ox, oy, mw, mh } = state.mmMeta;
      const rect = mmCanvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left) * (mw / rect.width);
      const my = (e.clientY - rect.top) * (mh / rect.height);
      const gx = (mx - ox) / sx;
      const gy = (my - oy) / sy;
      const wrap = document.getElementById('stageWrap');
      state.cam.x = wrap.clientWidth * 0.5 - gx * state.cam.kx;
      state.cam.y = wrap.clientHeight * 0.5 - gy * state.cam.ky;
      requestDraw();
    }
    mmCanvas.addEventListener('pointerdown', (e) => { mmDrag = true; mmCanvas.setPointerCapture(e.pointerId); panFromMinimap(e); });
    mmCanvas.addEventListener('pointermove', (e) => { if (mmDrag) panFromMinimap(e); });
    mmCanvas.addEventListener('pointerup', () => { mmDrag = false; });
  }

  // ---- TOOLTIP ----
  const tooltipEl = document.getElementById('tooltip');
  const KIND_NAMES = {
    root: 'Valsts kopbudžets', min: 'Ministrija / Resors', inst: 'Valsts iestāde',
    prog: 'Budžeta programma', sub: 'Apakšprogramma', proj: 'Projekts / Darbības joma',
    cofog1: 'COFOG 1. līmenis', cofogLow: 'COFOG apakšfunkcija',
    ekk4: 'EKK 4. līmenis', ekk7: 'EKK 7. līmenis (centu precizitāte)',
    rev_l1: 'Ieņēmumu grupa', rev_l2: 'Nodokļu / ieņēmumu kategorija',
    rev_l3: 'Ieņēmumu EKK pozīcija', rev_l4: 'Ieņēmumu avots (0,01 €)',
    surplus: 'Budžeta pārpalikums',
  };

  function showNodeTooltip(ev, n) {
    const person = getNodePersonLine(n);
    const parentPct = n.parent ? fmtPct(n.value, n.parent.value) : '100,00%';
    tooltipEl.innerHTML = `
      <div class="tt-title">${escHtml(n.fullName || n.name)}</div>
      <div>
        <span class="tt-val">${fmtEur(n.value)}</span>
        <span class="tt-pct">${fmtPct(n.value, state.tree.root.value)} no skata${n.parent ? ' · ' + parentPct + ' no vecāka' : ''}</span>
      </div>
      <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
        ${KIND_NAMES[n.kind] || n.kind}${n.code ? ' · Kods: ' + escHtml(n.code) : ''}${n.children.length ? ' · Sadalās ' + n.children.length + ' daļās' : ' · Gala pozīcija'}
      </div>
      ${state.cutScenario && n.cutScore != null ? `<div style="margin-top:6px;padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.48);border-left:3.5px solid ${n.cutColor};font-size:11px"><strong style="color:${n.cutColor}">${scoreToLabel(n.cutScore)} (${Math.round(n.cutScore)}/100)</strong><div style="color:var(--text-dim);margin-top:2px">${escHtml(n.cutReason)}</div></div>` : ''}
      ${person ? `<div class="tt-person"><span>Atbildīgā amatpersona</span>${escHtml(person)}</div>` : ''}
      ${n.side !== 'left' && n.col > state.tree.centerCol && n.children.length > 0 ? `<div class="tt-hint">Dubultklikšķini, lai izolētu šo zaru pilnā ekrānā</div>` : ''}
    `;
    tooltipEl.classList.remove('hidden');
    const pad = 16;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    const w = tooltipEl.offsetWidth || 340, h = tooltipEl.offsetHeight || 130;
    if (x + w > window.innerWidth - 12) x = ev.clientX - w - pad;
    if (y + h > window.innerHeight - 12) y = ev.clientY - h - pad;
    tooltipEl.style.left = Math.max(8, x) + 'px';
    tooltipEl.style.top = Math.max(8, y) + 'px';
  }

  function hideTooltip() { tooltipEl.classList.add('hidden'); }

  // ---- INSPECTOR DRAWER ----
  function selectNode(node) {
    state.selectedNode = node;
    document.getElementById('inspector').classList.remove('collapsed');
    document.getElementById('inspReopen').classList.add('hidden');
    renderInspector(node);
    requestDraw();
  }

  function renderInspector(node) {
    const D = state.dict;
    document.getElementById('inspKind').textContent = KIND_NAMES[node.kind] || node.kind;
    document.getElementById('inspCode').textContent = node.code ? 'Kods ' + node.code : '';
    document.getElementById('inspTitle').textContent = node.fullName || node.name;

    const body = document.getElementById('inspBody');
    body.scrollTop = 0;

    // Ancestor chain inside current tree
    const chain = [];
    let p = node.parent;
    while (p) { chain.unshift(p); p = p.parent; }
    const pathHtml = chain.length ? `
      <div style="font-size:11px;color:var(--text-dim);line-height:1.45;background:var(--bg);padding:8px 10px;border-radius:8px;border:1px solid var(--border)">
        <span style="color:var(--text-muted);font-weight:700;text-transform:uppercase;font-size:9.5px;display:block;margin-bottom:3px">Ceļš budžeta struktūrā</span>
        ${chain.map(a => escHtml(trunc(a.name, 42))).join(' <span style="color:var(--accent)">›</span> ')}
      </div>` : '';

    // Responsible Official Card
    let personHtml = '';
    if (node.side === 'left') {
      const ro = getRevenueOfficial(node);
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">Ieņēmumu iekasēšana un atbildība</div>
          <div class="person-name">${escHtml(ro.name)}</div>
          <div class="person-role">${escHtml(ro.role)}</div>
          <div class="person-extra">
            <div><strong>Joma:</strong> ${escHtml(ro.detail)}</div>
          </div>
        </div>`;
    } else if (node.kind === 'root') {
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">Politiskā un fiskālā atbildība</div>
          <div class="person-name">Andris Kulbergs <small style="font-weight:500;color:var(--text-dim)">(Ministru prezidents)</small></div>
          <div class="person-role">44. Ministru kabinets (apstiprināts 17.11.2026.)</div>
          <div class="person-extra">
            <div><strong>Finanšu ministrs:</strong> Kārlis Purgailis (FM valsts sekr. Baiba Bāne)</div>
            <div><strong>Valsts kases pārvaldnieks:</strong> Kaspars Āboliņš</div>
            <div><strong>Valsts kontrolieris:</strong> Edgars Korčagins</div>
            <div><strong>2025. gada valdība:</strong> Evika Siliņa (MP) · Arvils Ašeradens (FM)</div>
          </div>
        </div>`;
    } else if (node.kind === 'min') {
      const m = getMinOfficial(node.minCode || node.code);
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">Atbildīgās amatpersonas (${escHtml(node.resoraVeids || 'Resors')})</div>
          <div class="person-name">${escHtml(m.head2026)}</div>
          <div class="person-role">${escHtml(m.role2026)}</div>
          <div class="person-extra">
            <div><strong>Administratīvā vadība:</strong> ${escHtml(m.admin2026)} (${escHtml(m.adminRole2026)})</div>
            <div><strong>2025. g. izpildes periodā:</strong> ${escHtml(m.head2025)}</div>
            <div><strong>Oficiālā vietne:</strong> <a href="${escHtml(m.url)}" target="_blank" rel="noopener" style="color:var(--accent)">${escHtml(m.url)}</a></div>
          </div>
        </div>`;
    } else if (node.minCode) {
      const io = node.instCode ? getInstOfficial(node.instCode, node.minCode) : getInstOfficial('', node.minCode);
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">Atbildīgā amatpersona${io.verifiedDirect ? ' (tiešā iestādes vadība)' : ' (resora pārraudzība)'}</div>
          <div class="person-name">${escHtml(io.primaryName)}</div>
          <div class="person-role">${escHtml(io.primaryRole)}</div>
          <div class="person-extra">
            <div><strong>Nozares ministrs / vadītājs:</strong> ${escHtml(io.minHead)}</div>
            <div><strong>Valsts sekretārs:</strong> ${escHtml(io.minAdmin)}</div>
            ${node.nmr ? `<div><strong>Iestādes NMR reģ. nr.:</strong> <span class="mono">${escHtml(node.nmr)}</span></div>` : ''}
            <div><strong>2025. g. ministrs:</strong> ${escHtml(io.head2025)}</div>
          </div>
        </div>`;
    }

    // Monthly & 2026 Plan for Root, Ministry, or Revenue L1
    let extraStatsHtml = '';
    if (node.kind === 'root' && state.tree.showRev) {
      const T = state.tree;
      const revList = node.revChildren || [];
      extraStatsHtml += `
        <div class="stat-card">
          <div class="section-title"><span>Ieņēmumi — no kurienes nāk nauda (${state.year})</span></div>
          <div class="stat-subrow"><span>Ieņēmumi kopā</span><strong class="mono" style="color:#10b981">${fmtEur(T.revTotal)}</strong></div>
          ${T.deficitCents > 0 ? `<div class="stat-subrow"><span>Budžeta deficīts (aizņēmumi)</span><strong class="mono" style="color:#c93b47">${fmtEur(T.deficitCents)}</strong></div>` : ''}
          ${T.surplusCents > 0 ? `<div class="stat-subrow"><span>Budžeta pārpalikums / uzkrājums</span><strong class="mono" style="color:#10b981">${fmtEur(T.surplusCents)}</strong></div>` : ''}
          <div class="child-list" style="margin-top:8px">
            ${revList.map((rc, ridx) => {
              const pct = (rc.value / Math.max(1, T.root.value)) * 100;
              return `
                <div class="child-row" data-ridx="${ridx}">
                  <div class="child-row-top">
                    <div class="child-name">${escHtml(rc.name)}</div>
                    <div class="child-val mono" style="color:${rc.revL1Code === 'DEFICIT' ? '#c93b47' : '#10b981'}">${fmtEur(rc.value)}</div>
                  </div>
                  <div class="child-sub">
                    <span>${rc.children.length} ${rc.children.length === 1 ? 'kategorija' : 'kategorijas'}</span>
                    <span class="mono">${fmtPct(rc.value, T.root.value)}</span>
                  </div>
                  <div class="child-bar"><div style="width:${Math.max(1, pct).toFixed(1)}%;background:${rc.color}"></div></div>
                </div>`;
            }).join('')}
          </div>
        </div>`;
    }
    if (node.kind === 'rev_l1' && state.revenues && node.revL1Code !== 'DEFICIT') {
      const mObj = state.year === 2025 ? state.revenues.monthly2025 : state.revenues.monthly2026;
      const months = (mObj && mObj[node.revL1Code]) ? mObj[node.revL1Code] : null;
      if (months) {
        const activeMonths = state.year === 2025 ? 12 : state.revenues.meta.y2026Months;
        const maxM = Math.max(...months.slice(0, activeMonths), 1);
        const bars = months.slice(0, activeMonths).map((v, idx) => {
          const bh = Math.max(2, (Math.max(0, v) / maxM) * 44);
          const bx = idx * 30 + 4;
          return `<rect x="${bx}" y="${48 - bh}" width="22" height="${bh}" rx="3" fill="${node.color || '#10b981'}" opacity="0.85"><title>${MONTHS_LV[idx]} ${state.year}: ${fmtEur(v)}</title></rect><text x="${bx + 11}" y="61" text-anchor="middle" fill="var(--text-muted)" font-size="9">${MONTHS_LV[idx]}</text>`;
        }).join('');
        extraStatsHtml += `
          <div class="stat-card">
            <div class="section-title"><span>Ikmēneša ieņēmumu iekasēšana (${state.year})</span><span class="mono">${activeMonths} mēn.</span></div>
            <svg class="sparkline-svg" viewBox="0 0 ${activeMonths * 30 + 6} 64">${bars}</svg>
          </div>`;
      }
    }
    if (node.kind === 'root' || node.kind === 'min') {
      const minCode = node.kind === 'min' ? node.code : null;
      const planCents = minCode ? (D.plan2026ByMin[minCode] || 0) : D.meta.plan2026Total;
      const monthlyObj = state.year === 2025 ? D.monthly2025 : D.monthly2026;
      const months = new Array(12).fill(0);
      if (minCode && monthlyObj[minCode]) {
        for (let i = 0; i < 12; i++) months[i] = monthlyObj[minCode][i] || 0;
      } else if (!minCode) {
        for (const arr of Object.values(monthlyObj)) for (let i = 0; i < 12; i++) months[i] += arr[i] || 0;
      }
      const maxM = Math.max(...months, 1);
      const activeMonths = state.year === 2025 ? 12 : D.meta.y2026.months;
      const bars = months.slice(0, activeMonths).map((v, idx) => {
        const bh = Math.max(2, (v / maxM) * 44);
        const bx = idx * 30 + 4;
        return `<rect x="${bx}" y="${48 - bh}" width="22" height="${bh}" rx="3" fill="${node.color || '#38bdf8'}" opacity="0.85"><title>${MONTHS_LV[idx]} ${state.year}: ${fmtEur(v)}</title></rect><text x="${bx + 11}" y="61" text-anchor="middle" fill="var(--text-muted)" font-size="9">${MONTHS_LV[idx]}</text>`;
      }).join('');

      let planBlock = '';
      if (planCents > 0) {
        const pctExec = state.year === 2026 ? Math.min(100, (node.value / planCents) * 100) : null;
        planBlock = `
          <div class="stat-card">
            <div class="section-title"><span>2026. gada apstiprinātais budžets (FM likums)</span></div>
            <div class="mono" style="font-size:15px;font-weight:700">${fmtEur(planCents)}</div>
            ${pctExec != null ? `
              <div class="stat-subrow"><span>Faktiskā izpilde (Jan–Nov 2026)</span><strong class="mono">${fmtPct(node.value, planCents)}</strong></div>
              <div class="progress-bar"><div class="progress-fill" style="width:${pctExec.toFixed(1)}%"></div></div>
            ` : `<div class="stat-subrow"><span>Salīdzinājums pret 2025. g.</span><strong class="mono">${planCents >= node.value ? '+' : ''}${fmtEur(planCents - node.value)}</strong></div>`}
          </div>`;
      }
      extraStatsHtml += `${planBlock}
        <div class="stat-card">
          <div class="section-title"><span>Ikmēneša NETO izpilde (${state.year})</span><span class="mono">${activeMonths} mēn.</span></div>
          <svg class="sparkline-svg" viewBox="0 0 ${activeMonths * 30 + 6} 64">${bars}</svg>
        </div>`;
    }

    const canIsolate = node.side !== 'left' && node.col > state.tree.centerCol && node.children.length > 0 && node.kind !== 'surplus';
    const actionHtml = `
      <div class="action-row">
        ${canIsolate ? `<button id="btnInspIsolate" class="btn-primary">Izolēt šo zaru pilnā ekrānā</button>` : ''}
        <button id="btnInspZoom" class="btn-secondary">Piezūmēt</button>
      </div>`;

    const children = node.children;
    const childHtml = children.length ? `
      <div>
        <div class="section-title"><span>Tālākais sadalījums (${children.length} daļas)</span><span class="mono">Summa (€)</span></div>
        <div class="child-list">
          ${children.slice(0, 120).map((ch, idx) => {
            const p = getNodePersonLine(ch);
            const pct = (ch.value / Math.max(1, node.value)) * 100;
            return `
              <div class="child-row" data-cidx="${idx}">
                <div class="child-row-top">
                  <div class="child-name">${escHtml(ch.name)}</div>
                  <div class="child-val mono">${fmtEur(ch.value)}</div>
                </div>
                <div class="child-sub">
                  <span>${p ? escHtml(trunc(p, 32)) : escHtml(ch.code || '')}${ch.children.length ? ' · ' + ch.children.length + ' apakšzari' : ''}</span>
                  <span class="mono">${fmtPct(ch.value, node.value)}</span>
                </div>
                <div class="child-bar"><div style="width:${Math.max(1, pct).toFixed(1)}%;background:${ch.color || '#38bdf8'}"></div></div>
              </div>`;
          }).join('')}
          ${children.length > 120 ? `<div style="text-align:center;font-size:11px;color:var(--text-muted);padding:6px">... vēl ${children.length - 120} pozīcijas (redzamas Sankija diagrammā un CSV eksportā)</div>` : ''}
        </div>
      </div>` : '';

    const cutCardHtml = (state.cutScenario && node.cutScore != null) ? `
      <div class="cut-badge-card" style="border-color:${node.cutColor}">
        <div class="cut-badge-head">
          <span style="color:${node.cutColor}">${scoreToLabel(node.cutScore)}</span>
          <span class="mono" style="font-size:11.5px;color:${node.cutColor}">${Math.round(node.cutScore)}/100</span>
        </div>
        <div class="cut-meter"><div class="cut-meter-dot" style="left:${Math.max(2, Math.min(98, node.cutScore)).toFixed(1)}%"></div></div>
        <div class="cut-badge-reason">${escHtml(node.cutReason)}</div>
      </div>` : '';

    body.innerHTML = `
      <div class="stat-card">
        <div class="stat-big mono">${fmtEur(node.value)}</div>
        <div class="stat-subrow">
          <span><strong>${fmtPct(node.value, state.totalStateCents)}</strong> no visa valsts budžeta</span>
          ${node.parent ? `<span><strong>${fmtPct(node.value, node.parent.value)}</strong> no vecāka</span>` : ''}
        </div>
        <div class="stat-subrow">
          <span>Uzskaite: <strong>${state.cons.toUpperCase()}</strong></span>
          <span>Dziļums: <strong>${state.tree.cols.length} kolonnas</strong></span>
        </div>
      </div>
      ${cutCardHtml}
      ${pathHtml}
      ${personHtml}
      ${actionHtml}
      ${extraStatsHtml}
      ${childHtml}
    `;

    const isoBtn = document.getElementById('btnInspIsolate');
    if (isoBtn) isoBtn.onclick = () => drillIntoNode(node);
    const zBtn = document.getElementById('btnInspZoom');
    if (zBtn) zBtn.onclick = () => zoomToNode(node);

    body.querySelectorAll('.child-row[data-cidx]').forEach(el => {
      const ch = children[+el.dataset.cidx];
      el.onclick = () => { selectNode(ch); zoomToNode(ch); };
      el.ondblclick = () => { if (ch.side !== 'left' && ch.children.length && ch.kind !== 'surplus') drillIntoNode(ch); };
    });
    if (node.revChildren) {
      body.querySelectorAll('.child-row[data-ridx]').forEach(el => {
        const rc = node.revChildren[+el.dataset.ridx];
        el.onclick = () => { selectNode(rc); zoomToNode(rc); };
      });
    }
  }

  // ---- DRILL / ISOLATE BRANCH ----
  function makeRowMatcher(kind, idx) {
    const colMap = { min: 0, inst: 1, prog: 2, sub: 3, proj: 4, cofog1: 5, cofogLow: 6, ekk4: 7, ekk7: 8 };
    const tuplePos = colMap[kind];
    return (r) => r[tuplePos] === idx;
  }

  async function drillIntoNode(node) {
    if (node.side === 'left' || node.kind === 'surplus') return;
    // Collect path from root down to node (skipping centerCol which is already root)
    const added = [];
    let cur = node;
    const cCol = state.tree ? state.tree.centerCol : 0;
    while (cur && cur.col > cCol) {
      added.unshift({
        kind: cur.kind,
        idx: cur.idx,
        code: cur.code,
        name: cur.fullName || cur.name,
        color: cur.color,
        minCode: cur.minCode,
        instCode: cur.instCode,
        mIdx: cur.mIdx,
        iIdx: cur.iIdx,
        nmr: cur.nmr,
        resoraVeids: cur.resoraVeids,
        matchRow: makeRowMatcher(cur.kind, cur.idx),
      });
      cur = cur.parent;
    }
    state.drillPath = state.drillPath.concat(added);
    await rebuildAndRender(true);
  }

  function renderBreadcrumbsAndColNav() {
    const nav = document.getElementById('breadcrumbs');
    let html = `<button class="crumb ${state.drillPath.length === 0 ? 'active' : ''}" data-d="0">Visi valsts izdevumi</button>`;
    state.drillPath.forEach((d, idx) => {
      const isLast = idx === state.drillPath.length - 1;
      html += `<span class="crumb-sep">›</span><button class="crumb ${isLast ? 'active' : ''}" data-d="${idx + 1}" title="${escHtml(d.name)}">${escHtml(trunc(d.name, 34))}</button>`;
    });
    nav.innerHTML = html;
    nav.querySelectorAll('.crumb').forEach(btn => {
      btn.onclick = async () => {
        state.drillPath = state.drillPath.slice(0, +btn.dataset.d);
        await rebuildAndRender(true);
      };
    });

    const colNav = document.getElementById('colNav');
    if (state.tree) {
      colNav.innerHTML = state.tree.colDefs.map((cd, idx) =>
        `<button class="col-pill" data-col="${idx}" title="${escHtml(cd.label)} (${cd.count})">${escHtml(cd.short || cd.label)}<span>(${cd.count})</span></button>`
      ).join('');
      colNav.querySelectorAll('.col-pill').forEach(btn => {
        btn.onclick = () => panToColumn(+btn.dataset.col);
      });
    }
  }

  // ---- GLOBAL SEARCH (AMATPERSONAS + MINISTRIJAS + IESTĀDES + PROGRAMMAS + PROJEKTI + EKK7) ----
  function initSearch() {
    const input = document.getElementById('globalSearch');
    const dd = document.getElementById('searchResults');
    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) { dd.classList.add('hidden'); return; }
      timer = setTimeout(() => runSearch(q, dd), 140);
    });
    input.addEventListener('focus', () => {
      if (input.value.trim().length >= 2 && dd.innerHTML) dd.classList.remove('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-wrap')) dd.classList.add('hidden');
    });
  }

  function runSearch(q, dd) {
    const T = state.tree;
    if (!T) return;
    const matches = [];
    // Search directly across ALL currently built tree nodes (both Left revenues & Right expenditures!)
    for (let c = 0; c < T.cols.length; c++) {
      if (c === T.centerCol) continue;
      const arr = T.cols[c];
      for (let i = 0; i < arr.length; i++) {
        const n = arr[i];
        const person = getNodePersonLine(n);
        const hay = `${n.code || ''} ${n.name} ${n.fullName || ''} ${person}`.toLowerCase();
        if (hay.includes(q)) {
          matches.push({ node: n, person });
        }
      }
    }
    matches.sort((a, b) => b.node.value - a.node.value);
    const top = matches.slice(0, 22);

    if (!top.length) {
      dd.innerHTML = `<div style="padding:12px;color:var(--text-muted);text-align:center">Nekas netika atrasts vaicājumam „${escHtml(q)}”</div>`;
    } else {
      dd.innerHTML = top.map((m, idx) => `
        <div class="search-item" data-sidx="${idx}">
          <div class="search-item-top">
            <span class="search-item-title">${escHtml(trunc(m.node.name, 56))}</span>
            <span class="search-item-val mono">${fmtEur(m.node.value)}</span>
          </div>
          <div class="search-item-meta">
            <span class="search-tag">${escHtml(KIND_NAMES[m.node.kind] || m.node.kind)}</span>
            <span>${m.person ? escHtml(trunc(m.person, 38)) : ''}${m.node.parent ? ' · ' + escHtml(trunc(m.node.parent.name, 30)) : ''}</span>
          </div>
        </div>
      `).join('');
      dd.querySelectorAll('.search-item').forEach(el => {
        el.onclick = () => {
          dd.classList.add('hidden');
          const target = top[+el.dataset.sidx].node;
          selectNode(target);
          zoomToNode(target);
        };
      });
    }
    dd.classList.remove('hidden');
  }

  // ---- MODALS (SOURCES & OFFICIALS) ----
  function renderSourcesModal() {
    const m25 = state.dict.meta.y2025;
    const m26 = state.dict.meta.y2026;
    const sources = [
      {
        primary: true,
        title: '1. Valsts kase — Budžeta izpilde pa iestādēm, programmām, projektiem un EKK (data.gov.lv)',
        desc: 'Galvenais un detalizētākais publiskais avots Latvijā. Satur ikmēneša faktisko izpildi līdz 0,01 € precizitātei visām 171 valsts iestādēm, 298 programmām, 545 apakšprogrammām, 1 074 projektiem/jomām, 97 COFOG apakšfunkcijām un 205 EKK 7. līmeņa kodiem.',
        pills: ['CSV / XLSX / CKAN API', 'Atjaunots: 08.12.2026.', '17 573 unikāli zari'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-izpilde-pa-iestadem-budzeta-programmam-apaksprogrammam-un-klasifikacijas-kodiem',
      },
      {
        primary: true,
        title: '1b. Valsts kase — Valsts pamatbudžeta un speciālā budžeta ieņēmumi (data.gov.lv)',
        desc: 'Kreisās puses ieņēmumu avots līdz 0,01 € precizitātei: visi nodokļi (PVN, VSAOI, akcīze pa produktu veidiem, UIN, IIN, auto/azartspēļu/dabas resursu nodoklis, muita), ES fondi (ERAF, ELGF, RRF, Kohēzijas fonds, ELFLA, ESF), dividendes, nodevas, sodi un iestāžu pašu ieņēmumi.',
        pills: ['CSV / XLSX', 'Atjaunots: 08.12.2026.', '411–443 ieņēmumu zari'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-pamatbudzeta-un-speciala-budzeta-ienemumi',
      },
      {
        primary: true,
        title: '2. Finanšu ministrija — Apstiprinātais valsts budžets (data.gov.lv & fm.gov.lv)',
        desc: 'Saeimā pieņemtā valsts budžeta likuma (2017–2026) atvērtie dati pa resoriem, programmām un COFOG funkcijām. 2026. gada apstiprinātais apjoms: 17 960 287 825,00 €.',
        pills: ['XLSX', 'Atjaunots: 05.02.2026.', 'Plāna salīdzinājums'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzets',
      },
      {
        primary: true,
        title: '3. Valsts kases Open Data API — Valsts budžeta tāmes',
        desc: 'Tiešsaistes JSON API ar sākotnējām un precizētajām valsts budžeta tāmēm pa iestādēm un programmām.',
        pills: ['JSON REST API', 'opendata.kase.gov.lv'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-tames',
      },
      {
        title: '4. Likumi.lv — Likums „Par valsts budžetu 2026. gadam” (Nr. 365272)',
        desc: 'Juridiski saistošais budžeta likums (pieņemts 04.12.2025.) un tā pielikumi ar visām resoru tāmēm, mērķdotācijām un budžeta ietvaru 2026.–2028. gadam.',
        pills: ['Normatīvais akts', 'HTML / PDF'],
        url: 'https://likumi.lv/ta/id/365272-par-valsts-budzetu-2026-gadam-un-budzeta-ietvaru-2026-2027-un-2028-gadam',
      },
      {
        title: '5. Valsts kase — Gada pārskatu auditētie dati (Valsts + Pašvaldības + APP/BNI)',
        desc: 'Gada pārskatu dati (2024–2025) par valsts pamatbudžetu, speciālo budžetu, ziedojumiem, no budžeta daļēji finansētām augstskolām/APP un pašvaldībām.',
        pills: ['XLSX', 'Atjaunots: 03.11.2026.'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-un-pasvaldibu-budzetu-izpildes-gada-parskata-dati',
      },
      {
        title: '6. Valsts kase — Valsts budžeta iestāžu izdevumi atlīdzībai',
        desc: 'Specializēta ikmēneša datu kopa par valsts pārvaldes iestāžu atalgojumu, piemaksām, prēmijām un sociālajām iemaksām.',
        pills: ['CSV / XLSX', 'Atjaunots: 08.12.2026.'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-iestazu-izdevumi-atlidzibai',
      },
      {
        title: '7. CFLA (esfondi.lv) — ES fondu 2021–2027 un Atveseļošanas fonda projekti',
        desc: 'Katru dienu atjaunoti projektu līmeņa dati par ES struktūrfondu (14–20 un 21–27) un Atveseļošanas fonda (AF) saņēmējiem un apgūtajām summām.',
        pills: ['CSV / JSON', 'Atjaunots katru dienu'],
        url: 'https://data.gov.lv/dati/lv/organization/centrala-finansu-un-ligumu-agentura',
      },
      {
        title: '8. IUB & EIS — Publisko iepirkumu līgumi un rezultāti',
        desc: 'Visi valsts un pašvaldību izsludinātie iepirkumi, uzvarētāji, noslēgtie līgumi un grozījumi. Ļauj izsekot konkrētiem piegādātājiem.',
        pills: ['XML / CSV / FTP', 'Atjaunots katru dienu'],
        url: 'https://data.gov.lv/dati/lv/dataset/publisko-iepirkumu-pazinojumi',
      },
      {
        title: '9. Centrālā statistikas pārvalde (stat.gov.lv) — Vispārējās valdības COFOG',
        desc: 'Starptautiski salīdzināma ESA 2010 / COFOG statistika par vispārējās valdības izdevumiem caur PXWEB JSON API.',
        pills: ['PXWEB API / JSON-stat', 'ESA 2010'],
        url: 'https://stat.gov.lv',
      },
      {
        title: '10. Valsts kase — Pārskati, vizualizācijas un APP/BNI',
        desc: 'Mēneša operatīvie kopbudžeta pārskati (publicēti katra mēneša 6. darba dienā) un daļēji finansēto atvasināto publisko personu finanšu dati.',
        pills: ['XLSX / Vizualizācijas', 'kase.gov.lv'],
        url: 'https://www.kase.gov.lv/parskati',
      },
      {
        title: '11. Valsts kanceleja (mk.gov.lv) & Valsts kontrole (lrvk.gov.lv)',
        desc: 'Ministru kabineta un valsts sekretāru reģistrs, valsts pārvaldes amatu statistika un Valsts kontroles finanšu revīziju atzinumi.',
        pills: ['Amatpersonas & Revīzijas', 'mk.gov.lv / lrvk.gov.lv'],
        url: 'https://www.mk.gov.lv/lv/ministru-kabineta-sastavs',
      },
    ];

    document.getElementById('sourcesModalBody').innerHTML = `
      <div class="stat-card" style="border-color:rgba(34,197,94,0.4)">
        <div class="section-title"><span>8 līmeņu centu precizitātes pārbaude (Reconciliation Checksum)</span></div>
        <p style="font-size:12px;color:var(--text-dim);line-height:1.55">
          Visas summas tiek glabātas kā <strong>veseli euro centi (integer)</strong> bez noapaļošanas kļūdām un bez mākslīgas grupēšanas („Pārējās...”):<br/>
          • <strong>2025. gads (12 mēneši, ${m25.rows.toLocaleString('lv-LV')} ieraksti → ${m25.leaves.toLocaleString('lv-LV')} gala zari):</strong> NETO = <strong class="mono" style="color:var(--accent)">${fmtEur(m25.neto)}</strong> · BRUTO = <strong class="mono">${fmtEur(m25.bruto)}</strong>.<br/>
          • <strong>2026. gads (Jan–Nov, ${m26.rows.toLocaleString('lv-LV')} ieraksti → ${m26.leaves.toLocaleString('lv-LV')} gala zari):</strong> NETO = <strong class="mono" style="color:var(--accent)">${fmtEur(m26.neto)}</strong> · BRUTO = <strong class="mono">${fmtEur(m26.bruto)}</strong> · FM apstiprinātais plāns = <strong class="mono">${fmtEur(state.dict.meta.plan2026Total)}</strong>.
        </p>
      </div>
      <div class="source-grid">
        ${sources.map(s => `
          <div class="source-card ${s.primary ? 'primary' : ''}">
            <h3>${escHtml(s.title)}</h3>
            <p>${escHtml(s.desc)}</p>
            <div class="source-meta">${s.pills.map(p => `<span class="source-pill">${escHtml(p)}</span>`).join('')}</div>
            <a href="${escHtml(s.url)}" target="_blank" rel="noopener">Atvērt oficiālo avotu ↗</a>
          </div>
        `).join('')}
      </div>
    `;
  }

  async function renderOfficialsModal() {
    const D = state.dict;
    const leaves = await ensureLeaves(state.year);
    const valIdx = state.cons === 'neto' ? 10 : 11;
    const minSums = new Map();
    const instSums = new Map();
    for (let i = 0; i < leaves.length; i++) {
      const r = leaves[i];
      const v = r[valIdx];
      minSums.set(r[0], (minSums.get(r[0]) || 0) + v);
      instSums.set(r[1], (instSums.get(r[1]) || 0) + v);
    }

    const minsSorted = D.ministries
      .map((m, mIdx) => ({ mIdx, code: m[0], name: m[1], type: m[2], val: minSums.get(mIdx) || 0, off: getMinOfficial(m[0]) }))
      .sort((a, b) => b.val - a.val);

    const instSorted = D.institutions
      .map((inst, iIdx) => ({
        iIdx, code: inst[0], name: inst[1], minCode: inst[3],
        mIdx: state.minIdxByCode[inst[3]],
        val: instSums.get(iIdx) || 0,
        direct: state.officials.institutions[inst[0]],
      }))
      .filter(x => x.direct && x.val > 0)
      .sort((a, b) => b.val - a.val);

    document.getElementById('officialsModalBody').innerHTML = `
      <div class="stat-card">
        <p style="font-size:12px;color:var(--text-dim);line-height:1.5">
          <strong>${escHtml(state.officials.metadata.cabinetCurrent)}</strong> · Verificēts uz <strong>${escHtml(state.officials.metadata.asOf)}</strong>.<br/>
          Klikšķini uz jebkuras rindas, lai izolētu attiecīgo ministriju vai iestādi pilnā 8 līmeņu Sankija diagrammā līdz 0,01 €.
        </p>
      </div>
      <div class="section-title"><span>Visi 30 valsts budžeta resori (${state.year}, ${state.cons.toUpperCase()})</span></div>
      <table class="dir-table">
        <thead>
          <tr><th>Resors / Ministrija</th><th>Atbildīgais ministrs / vadītājs (12.2026.)</th><th>Valsts sekretārs</th><th>2025. g. ministrs</th><th style="text-align:right">Budžets (${state.year})</th></tr>
        </thead>
        <tbody>
          ${minsSorted.map(x => `
            <tr class="dir-click" data-open-min="${x.mIdx}">
              <td><span class="dir-dot" style="background:${x.off.color}"></span><strong>${escHtml(x.name)}</strong><br/><span style="font-size:10.5px;color:var(--text-muted)">${escHtml(x.type)} · Kods ${escHtml(x.code)}</span></td>
              <td><strong>${escHtml(x.off.head2026)}</strong><br/><span style="font-size:10.5px;color:var(--text-dim)">${escHtml(x.off.role2026)}</span></td>
              <td>${escHtml(x.off.admin2026)}<br/><span style="font-size:10.5px;color:var(--text-muted)">${escHtml(x.off.adminRole2026)}</span></td>
              <td style="color:var(--text-dim)">${escHtml(x.off.head2025)}</td>
              <td class="mono" style="text-align:right;font-weight:700;color:var(--accent);white-space:nowrap">${fmtEur(x.val)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>

      <div class="section-title" style="margin-top:12px"><span>Lielāko valsts iestāžu vadītāji (${instSorted.length} verificētas iestādes)</span></div>
      <table class="dir-table">
        <thead>
          <tr><th>Valsts iestāde</th><th>Vadītājs / direktors</th><th>Resors</th><th style="text-align:right">Budžets (${state.year})</th></tr>
        </thead>
        <tbody>
          ${instSorted.map(x => `
            <tr class="dir-click" data-open-inst="${x.iIdx}" data-open-min2="${x.mIdx}">
              <td><strong>${escHtml(x.name)}</strong></td>
              <td><strong>${escHtml(x.direct.head)}</strong><br/><span style="font-size:10.5px;color:var(--text-dim)">${escHtml(x.direct.role)}</span></td>
              <td style="color:var(--text-dim)">${escHtml(D.ministries[x.mIdx]?.[1] || '')}</td>
              <td class="mono" style="text-align:right;font-weight:700;color:var(--accent);white-space:nowrap">${fmtEur(x.val)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    document.querySelectorAll('[data-open-min]').forEach(tr => {
      tr.onclick = async () => {
        document.getElementById('officialsModal').classList.add('hidden');
        const mIdx = +tr.dataset.openMin;
        const m = D.ministries[mIdx];
        const mOff = getMinOfficial(m[0]);
        state.viewMode = 'org';
        document.getElementById('viewMode').value = 'org';
        state.drillPath = [{ kind: 'min', idx: mIdx, code: m[0], name: m[1], color: mOff.color, minCode: m[0], mIdx, resoraVeids: m[2], matchRow: (r) => r[0] === mIdx }];
        await rebuildAndRender(true);
      };
    });
    document.querySelectorAll('[data-open-inst]').forEach(tr => {
      tr.onclick = async () => {
        document.getElementById('officialsModal').classList.add('hidden');
        const iIdx = +tr.dataset.openInst;
        const mIdx = +tr.dataset.openMin2;
        const m = D.ministries[mIdx];
        const inst = D.institutions[iIdx];
        const mOff = getMinOfficial(m[0]);
        state.viewMode = 'org';
        document.getElementById('viewMode').value = 'org';
        state.drillPath = [
          { kind: 'min', idx: mIdx, code: m[0], name: m[1], color: mOff.color, minCode: m[0], mIdx, resoraVeids: m[2], matchRow: (r) => r[0] === mIdx },
          { kind: 'inst', idx: iIdx, code: inst[0], name: inst[1], nmr: inst[2], color: mOff.color, minCode: m[0], instCode: inst[0], mIdx, iIdx, matchRow: (r) => r[1] === iIdx },
        ];
        await rebuildAndRender(true);
      };
    });
  }

  // ---- CSV EXPORT OF ALL VISIBLE LEAVES ----
  function exportCurrentCsv() {
    const T = state.tree;
    if (!T) return;
    const rightDefs = T.colDefs.slice(T.centerCol);
    const headers = rightDefs.map(c => c.label).concat(['Atbildīgā amatpersona', 'Summa (EUR)']);
    const q = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const lines = [headers.map(q).join(',')];

    const lastCol = T.cols[T.cols.length - 1];
    for (let i = 0; i < lastCol.length; i++) {
      const leaf = lastCol[i];
      const path = [];
      let cur = leaf;
      while (cur) { path.unshift(cur.name); cur = cur.parent; }
      lines.push(path.concat([getNodePersonLine(leaf), (leaf.value / 100).toFixed(2)]).map(q).join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `valstsizdevumi_${state.year}_${state.cons}_${rightDefs.length}lim.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderUrgentInspector() {
    const T = state.tree;
    if (!T || !state.cutSpotlight) return;
    const isUrgent = state.cutTierFilter === 'urgent';
    const list = state.cutSpotlight.sorted.slice();
    if (state.urgentSort === 'score' && !isUrgent) {
      list.sort((a, b) => (a.cutScore - b.cutScore) || (b.value - a.value));
    } else if (state.urgentSort === 'name') {
      list.sort((a, b) => a.name.localeCompare(b.name, 'lv') || (b.value - a.value));
    } else {
      list.sort((a, b) => b.value - a.value);
    }
    const totalBand = list.reduce((acc, n) => acc + n.value, 0);

    document.getElementById('inspKind').textContent = isUrgent ? 'Nekavējoties' : 'Griezt vispirms';
    document.getElementById('inspCode').textContent = isUrgent ? '1/100' : '1–30/100';
    document.getElementById('inspTitle').textContent = isUrgent
      ? 'Nekavējoties griežamās pozīcijas (1/100)'
      : 'Griezt vispirms + Nekavējoties (1–30/100)';

    const body = document.getElementById('inspBody');
    body.scrollTop = 0;

    body.innerHTML = `
      <div class="stat-card" style="border-color:${isUrgent ? 'rgba(140,29,40,0.75)' : 'rgba(220,38,38,0.55)'};background:rgba(140,29,40,0.12)">
        <div class="stat-big mono" style="color:${isUrgent ? '#f87171' : '#ef4444'}">${fmtEur(totalBand)}</div>
        <div class="stat-subrow">
          <span><strong>${fmtPct(totalBand, T.root.value)}</strong> no skata</span>
          <span><strong>${list.length}</strong> pozīcijas (${isUrgent ? '1/100' : '1–30/100'})</span>
        </div>
      </div>

      <div class="action-row">
        <button id="btnUrgSortVal" class="${state.urgentSort === 'value' ? 'btn-primary' : 'btn-secondary'}" style="flex:1">Pēc summas (€)</button>
        ${!isUrgent
          ? `<button id="btnUrgSortScore" class="${state.urgentSort === 'score' ? 'btn-primary' : 'btn-secondary'}" style="flex:1">Pēc vērtējuma (1→30)</button>`
          : `<button id="btnUrgSortName" class="${state.urgentSort === 'name' ? 'btn-primary' : 'btn-secondary'}" style="flex:1">Pēc nosaukuma (A–Z)</button>`}
      </div>

      <div class="child-list">
        ${list.slice(0, 150).map((n, idx) => {
          const ancestors = [];
          let p = n.parent;
          while (p && p.col > 0) { ancestors.unshift(trunc(p.name, 26)); p = p.parent; }
          const person = getNodePersonLine(n);
          return `
            <div class="child-row" data-uidx="${idx}" style="border-color:rgba(239,68,68,0.34)">
              <div class="child-row-top">
                <div class="child-name"><span class="urgent-score-pill mono" style="background:${n.cutColor || '#dc2626'}">${Math.round(n.cutScore)}/100</span>${escHtml(n.name)}</div>
                <div class="child-val mono" style="color:#f87171">${fmtEur(n.value)}</div>
              </div>
              <div class="child-sub">
                <span>${escHtml(ancestors.join(' › '))}${person ? ' · ' + escHtml(trunc(person, 26)) : ''}</span>
              </div>
              <div style="font-size:11px;color:var(--text-dim);margin-top:5px;line-height:1.45;padding-top:5px;border-top:1px solid var(--border)">${escHtml(n.cutReason)}</div>
            </div>`;
        }).join('')}
        ${list.length === 0 ? `<div class="stat-card" style="font-size:12px;color:var(--text-dim)">Šajā griezumā nav pozīciju šajā grupā.</div>` : ''}
        ${list.length > 150 ? `<div style="text-align:center;font-size:11px;color:var(--text-muted);padding:6px">... vēl ${list.length - 150} pozīcijas</div>` : ''}
      </div>
    `;

    document.getElementById('btnUrgSortVal').onclick = () => { state.urgentSort = 'value'; renderUrgentInspector(); };
    const sBtn = document.getElementById('btnUrgSortScore');
    if (sBtn) sBtn.onclick = () => { state.urgentSort = 'score'; renderUrgentInspector(); };
    const nBtn = document.getElementById('btnUrgSortName');
    if (nBtn) nBtn.onclick = () => { state.urgentSort = 'name'; renderUrgentInspector(); };
    body.querySelectorAll('[data-uidx]').forEach(el => {
      const target = list[+el.dataset.uidx];
      el.onclick = () => {
        state.selectedNode = target;
        zoomToNode(target);
        requestDraw();
      };
    });
  }

  function syncCutUiState() {
    const btnCut = document.getElementById('btnCutScenario');
    const btnUrg = document.getElementById('btnUrgentCuts');
    if (btnCut) {
      btnCut.classList.toggle('active', state.cutScenario);
      btnCut.setAttribute('aria-pressed', String(state.cutScenario));
    }
    const isUrg = state.cutScenario && state.cutTierFilter === 'urgent';
    if (btnUrg) {
      btnUrg.classList.toggle('active', isUrg);
      btnUrg.setAttribute('aria-pressed', String(isUrg));
    }
    document.querySelectorAll('.sc-chip').forEach(c => {
      const raw = c.dataset.tier;
      const t = raw === 'urgent' ? 'urgent' : +raw;
      const isSel = state.cutScenario && (state.cutTierFilter === t || (state.cutTierFilter === 0 && t === 'urgent'));
      c.classList.toggle('selected', isSel);
    });
    document.getElementById('scClearFilter')?.classList.toggle('hidden', !state.cutScenario || state.cutTierFilter === null);
  }

  // ---- MAIN REBUILD PIPELINE ----
  async function rebuildAndRender(resetCamera = true) {
    const loader = document.getElementById('loader');
    const needFetch = !state.leavesCache[state.year];
    if (needFetch) {
      document.getElementById('loaderText').textContent = `Ielādē ${state.year}. gada pilnos 8 līmeņu datus (17 000+ zari)...`;
      loader.classList.remove('hidden');
    }

    const leaves = await ensureLeaves(state.year);
    const tree = buildTree(leaves);
    state.tree = tree;
    state.hoveredNode = null;

    document.getElementById('minimapNodes').textContent = `${tree.cols.length} kol. · ${tree.totalLeaves.toLocaleString('lv-LV')} zari`;

    // Update continuous gradient spectrum bar (natural totals without artificial 50% cap)
    const scBar = document.getElementById('scenarioBar');
    if (scBar) {
      scBar.classList.toggle('hidden', !state.cutScenario);
      if (state.cutScenario && tree.tierTotals) {
        const tt = tree.tierTotals;
        const tot = Math.max(1, tree.root.value);
        const buEl = document.getElementById('scBUVal');
        if (buEl) buEl.textContent = `${fmtEurCompact(tt.urgent || 0)} (${fmtPct(tt.urgent || 0, tot)})`;
        document.getElementById('scB0Val').textContent = `${fmtEurCompact(tt[0] || 0)} (${fmtPct(tt[0] || 0, tot)})`;
        document.getElementById('scB1Val').textContent = `${fmtEurCompact(tt[1] || 0)} (${fmtPct(tt[1] || 0, tot)})`;
        document.getElementById('scB2Val').textContent = `${fmtEurCompact(tt[2] || 0)} (${fmtPct(tt[2] || 0, tot)})`;
        document.getElementById('scB3Val').textContent = `${fmtEurCompact(tt[3] || 0)} (${fmtPct(tt[3] || 0, tot)})`;
      }
    }
    computeCutSpotlight();
    syncCutUiState();

    renderBreadcrumbsAndColNav();
    buildMinimapBase();
    const isMobile = window.innerWidth <= 780;
    if (resetCamera) {
      if (isMobile) setFitAllCam(false);
      else setReadableStartCam(false);
    } else {
      drawCanvas();
    }

    if (state.cutScenario && (state.cutTierFilter === 'urgent' || state.cutTierFilter === 0)) {
      renderUrgentInspector();
      if (!isMobile) {
        document.getElementById('inspector').classList.remove('collapsed');
        document.getElementById('inspReopen').classList.add('hidden');
      }
    } else if (isMobile) {
      state.selectedNode = tree.root;
      renderInspector(tree.root);
      document.getElementById('inspector').classList.add('collapsed');
      document.getElementById('inspReopen').classList.remove('hidden');
    } else {
      selectNode(tree.root);
    }
    loader.classList.add('hidden');
  }

  // ---- UI BINDINGS ----
  function bindControls() {
    document.querySelectorAll('#yearToggle .seg-btn').forEach(btn => {
      btn.onclick = async () => {
        document.querySelectorAll('#yearToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.year = +btn.dataset.year;
        await rebuildAndRender(true);
      };
    });

    document.querySelectorAll('#depthToggle .seg-btn').forEach(btn => {
      btn.onclick = async () => {
        document.querySelectorAll('#depthToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.depth = +btn.dataset.depth;
        await rebuildAndRender(true);
      };
    });

    document.querySelectorAll('#consToggle .seg-btn').forEach(btn => {
      btn.onclick = async () => {
        document.querySelectorAll('#consToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.cons = btn.dataset.cons;
        await rebuildAndRender(false);
      };
    });

    document.getElementById('viewMode').onchange = async (e) => {
      state.viewMode = e.target.value;
      state.drillPath = [];
      await rebuildAndRender(true);
    };

    document.getElementById('btypeFilter').onchange = async (e) => {
      state.btype = e.target.value;
      await rebuildAndRender(true);
    };

    // Continuous spectrum & Urgent Cuts (1-15/100) spotlight toggle
    const btnCut = document.getElementById('btnCutScenario');
    if (btnCut) {
      btnCut.onclick = async () => {
        state.cutScenario = !state.cutScenario;
        state.cutTierFilter = null;
        await rebuildAndRender(false);
      };
    }

    const btnUrg = document.getElementById('btnUrgentCuts');
    if (btnUrg) {
      btnUrg.onclick = async () => {
        if (state.cutScenario && state.cutTierFilter === 'urgent') {
          state.cutTierFilter = null;
          computeCutSpotlight();
          syncCutUiState();
          if (state.tree) renderInspector(state.selectedNode || state.tree.root);
          requestDraw();
        } else {
          const needRebuild = !state.cutScenario;
          state.cutScenario = true;
          state.cutTierFilter = 'urgent';
          if (needRebuild) {
            await rebuildAndRender(false);
          } else {
            computeCutSpotlight();
            syncCutUiState();
            renderUrgentInspector();
            if (window.innerWidth > 780) {
              document.getElementById('inspector').classList.remove('collapsed');
              document.getElementById('inspReopen').classList.add('hidden');
            }
            requestDraw();
          }
        }
      };
    }

    document.querySelectorAll('.sc-chip').forEach(chip => {
      chip.onclick = () => {
        const raw = chip.dataset.tier;
        const tier = raw === 'urgent' ? 'urgent' : +raw;
        state.cutTierFilter = (state.cutTierFilter === tier) ? null : tier;
        computeCutSpotlight();
        syncCutUiState();
        if (state.cutTierFilter === 'urgent' || state.cutTierFilter === 0) {
          renderUrgentInspector();
          if (window.innerWidth > 780) {
            document.getElementById('inspector').classList.remove('collapsed');
            document.getElementById('inspReopen').classList.add('hidden');
          }
        } else if (state.tree) {
          renderInspector(state.selectedNode || state.tree.root);
        }
        requestDraw();
      };
    });

    const scReset = document.getElementById('scClearFilter');
    if (scReset) {
      scReset.onclick = () => {
        state.cutTierFilter = null;
        computeCutSpotlight();
        syncCutUiState();
        if (state.tree) renderInspector(state.selectedNode || state.tree.root);
        requestDraw();
      };
    }

    // Zoom HUD
    document.getElementById('zoomIn').onclick = () => {
      const wrap = document.getElementById('stageWrap');
      const cx = wrap.clientWidth * 0.5, cy = wrap.clientHeight * 0.5;
      const newKy = Math.min(500000, state.cam.ky * 2.0);
      const newKx = computeKxForKy(newKy);
      animateCam({
        kx: newKx, ky: newKy,
        x: cx - (cx - state.cam.x) * (newKx / state.cam.kx),
        y: cy - (cy - state.cam.y) * (newKy / state.cam.ky),
      }, 240);
    };
    document.getElementById('zoomOut').onclick = () => {
      const { fitKx, fitKy, fitX, fitY } = getFitMetrics();
      const wrap = document.getElementById('stageWrap');
      const cx = wrap.clientWidth * 0.5, cy = wrap.clientHeight * 0.5;
      const newKy = Math.max(fitKy, state.cam.ky / 2.0);
      if (newKy <= fitKy * 1.12) {
        animateCam({ kx: fitKx, ky: fitKy, x: fitX, y: fitY }, 280);
        return;
      }
      const newKx = computeKxForKy(newKy);
      animateCam({
        kx: newKx, ky: newKy,
        x: cx - (cx - state.cam.x) * (newKx / state.cam.kx),
        y: cy - (cy - state.cam.y) * (newKy / state.cam.ky),
      }, 240);
    };
    document.getElementById('zoomFit').onclick = () => setFitAllCam(true);
    document.getElementById('zoomReadable').onclick = () => setReadableStartCam(true);
    document.getElementById('toggleNames').onclick = function () {
      state.showNames = !state.showNames;
      this.classList.toggle('active', state.showNames);
      requestDraw();
    };
    document.getElementById('btnExportCsv').onclick = exportCurrentCsv;

    // Top bar collapse / expand arrow for fullscreen viewing (mobile & desktop)
    const toggleChromeBtn = document.getElementById('toggleChrome');
    const chromeTopEl = document.getElementById('chromeTop');
    if (toggleChromeBtn && chromeTopEl) {
      toggleChromeBtn.onclick = () => {
        const { fitKy: prevFitKy } = getFitMetrics();
        const wasPanorama = state.cam.ky <= prevFitKy * 1.18;
        const collapsed = chromeTopEl.classList.toggle('collapsed');
        toggleChromeBtn.classList.toggle('is-collapsed', collapsed);
        toggleChromeBtn.setAttribute('aria-expanded', String(!collapsed));
        const txt = toggleChromeBtn.querySelector('.chrome-toggle-text');
        if (txt) txt.textContent = collapsed ? 'Izvēlne' : 'Pilnekrāns';
        toggleChromeBtn.title = collapsed ? 'Parādīt augšējo joslu' : 'Paslēpt augšējo joslu (pilnekrāna skats)';
        requestAnimationFrame(() => {
          if (wasPanorama) setFitAllCam(false);
          else drawCanvas();
        });
      };
    }

    document.getElementById('inspClose').onclick = () => {
      document.getElementById('inspector').classList.add('collapsed');
      document.getElementById('inspReopen').classList.remove('hidden');
      setTimeout(() => requestDraw(), 220);
    };
    document.getElementById('inspReopen').onclick = () => {
      document.getElementById('inspector').classList.remove('collapsed');
      document.getElementById('inspReopen').classList.add('hidden');
      setTimeout(() => requestDraw(), 220);
    };

    document.getElementById('btnTheme').onclick = () => {
      const root = document.documentElement;
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      requestDraw();
    };

    document.getElementById('btnSources').onclick = () => {
      renderSourcesModal();
      document.getElementById('sourcesModal').classList.remove('hidden');
    };
    document.getElementById('btnOfficials').onclick = () => {
      renderOfficialsModal();
      document.getElementById('officialsModal').classList.remove('hidden');
    };
    document.querySelectorAll('.modal-close, .modal-backdrop').forEach(el => {
      el.onclick = () => document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    });
    window.addEventListener('resize', () => requestDraw());
  }

  async function boot() {
    try {
      const [dictResp, offResp, revResp] = await Promise.all([
        fetch('data/dict.json'),
        fetch('data/officials.json'),
        fetch('data/revenues.json'),
      ]);
      state.dict = await dictResp.json();
      state.officials = await offResp.json();
      state.revenues = await revResp.json();

      state.dict.ekk4.forEach((_, i) => { state.ekk4Colors[i] = PALETTE_EKK[i % PALETTE_EKK.length]; });
      state.dict.cofog1.forEach((_, i) => { state.cofogColors[i] = PALETTE_COFOG[i % PALETTE_COFOG.length]; });
      state.dict.ministries.forEach((m, i) => { state.minIdxByCode[m[0]] = i; });

      initInteractions();
      bindControls();
      initSearch();
      await rebuildAndRender(true);
    } catch (err) {
      document.getElementById('loader').innerHTML = `<p style="color:#ef4444;max-width:460px;text-align:center">Neizdevās ielādēt budžeta datus: ${escHtml(err.message)}</p>`;
      console.error(err);
    }
  }

  boot();
})();
