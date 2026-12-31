/* =========================================================================
   PašvaldībuIzdevumi — 60 FPS HiDPI Canvas 8-Level Zero-Grouping Tree-Sankey
   Rīga · Ogres novads · Ādažu novads | Exact integer-cent arithmetic (0,01 €)
   ========================================================================= */

(function () {
  'use strict';

  const state = {
    data: null,
    officials: null,
    netLeaves2025: null,   // consolidation-netted exact NETO 2025 leaves
    brutoLeaves2025: null, // gross Pamatdati 2025 leaves (without consolidation rows)
    munFilter: 'ALL',      // 'ALL' | 'Rīga' | 'Ogres novads' | 'Ādažu novads'
    year: 2025,            // 2025 | 2026
    cons: 'neto',          // 'neto' | 'bruto'
    btype: 'ALL',          // 'ALL' | 'PB' | 'ZD'
    viewMode: 'org',       // 'org' | 'inst' | 'ekk'
    depth: 8,              // 4..8
    drillPath: [],
    showNames: true,
    cutScenario: false,
    cutTierFilter: null,   // null | 'urgent' | 0 | 1 | 2 | 3
    cutSpotlight: null,    // { leaves: Set, ancestors: Set, sorted: Node[] }
    urgentSort: 'value',   // 'value' | 'name'
    tree: null,
    hoveredNode: null,
    selectedNode: null,
    cam: { x: 24, y: 46, kx: 0.55, ky: 0.55 },
    anim: null,
    rafPending: false,
    ekk4Colors: {},
    cofogColors: {},
    totalScopeCents: 0,
    mmMeta: null,
    mmOffscreen: null,
  };

  const PALETTE_EKK = [
    '#0ea5e9', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899',
    '#06b6d4', '#ef4444', '#6366f1', '#84cc16', '#f97316',
    '#14b8a6', '#a855f7', '#eab308', '#3b82f6'
  ];
  const PALETTE_COFOG = [
    '#0891b2', '#e11d48', '#16a34a', '#9333ea', '#f59e0b',
    '#dc2626', '#2563eb', '#db2777', '#059669', '#64748b'
  ];
  const MONTHS_LV = ['Jan', 'Feb', 'Mar', 'Apr', 'Mai', 'Jūn', 'Jūl', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'];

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
    if (abs >= 1e6) return neg + (abs / 1e6).toFixed(2).replace('.', ',') + ' milj. €';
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

  function shortEkk4Name(code, full) {
    const map = {
      '1000': '1000 Atlīdzība (algas un VSAOI)',
      '2000': '2000 Preces un pakalpojumi',
      '3000': '3000 Subsīdijas un dotācijas',
      '4000': '4000 Parāda procentu izdevumi',
      '5000': '5000 Pamatkapitāla veidošana (investīcijas)',
      '6000': '6000 Sociālie pabalsti un kompensācijas',
      '9000': '9000 Kapitālo izdevumu transferti',
      '1.5.': '1.5. Uzturēšanas transferti (PFIF u.c.)',
      '1.4.': '1.4. Starptautiskā sadarbība un ES maksājumi',
    };
    return map[code] || (code + ' ' + trunc(full, 40));
  }

  // ---- CONSOLIDATION NETTING FOR 2025 (EXACT 0,00 € RECONCILIATION) ----
  // In Valsts kase 2025 audited files, internal transfers from central municipality to its agencies
  // appear as positive rows on the central municipality and negative "Konsolidācija" rows.
  // Netting by (mIdx, cLIdx, e7Idx, btIdx) eliminates double-counting while preserving 100% of agency real spending.
  function prepare2025Leaves(rawLeaves, institutions) {
    const isConsInst = institutions.map(ins => ins[0].includes('(iekšējo transfertu konsolidācija)'));
    const bruto = [];
    const positives = [];
    const consByKey = new Map(); // m|cL|e7|bt -> negative sum

    for (let i = 0; i < rawLeaves.length; i++) {
      const r = rawLeaves[i];
      if (isConsInst[r[1]] || r[9] < 0) {
        const key = `${r[0]}|${r[3]}|${r[7]}|${r[8]}`;
        consByKey.set(key, (consByKey.get(key) || 0) + r[9]);
      } else if (r[9] > 0) {
        bruto.push(r);
        positives.push(r.slice());
      }
    }

    // Group positive rows by (m, cL, e7, bt) and deduct negative consolidation from central admin rows first
    const byKey = new Map();
    for (let i = 0; i < positives.length; i++) {
      const r = positives[i];
      const key = `${r[0]}|${r[3]}|${r[7]}|${r[8]}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(r);
    }

    for (const [key, negVal] of consByKey.entries()) {
      let rem = -negVal; // positive amount to deduct
      const list = byKey.get(key);
      if (!list || !list.length) continue;
      // Prefer deducting from central administration (shortest institution name / largest transfer)
      list.sort((a, b) => {
        const aIsAgency = institutions[a[1]][0].toLowerCase().includes('aģentūra') ? 1 : 0;
        const bIsAgency = institutions[b[1]][0].toLowerCase().includes('aģentūra') ? 1 : 0;
        if (aIsAgency !== bIsAgency) return aIsAgency - bIsAgency;
        return b[9] - a[9];
      });
      for (let i = 0; i < list.length && rem > 0; i++) {
        const take = Math.min(list[i][9], rem);
        list[i][9] -= take;
        rem -= take;
      }
    }

    const neto = positives.filter(r => r[9] > 0);
    return { neto, bruto };
  }

  // ---- OFFICIALS RESOLUTION ----
  function getMunInfo(munName) {
    return state.officials?.municipalities?.[munName] || {
      short: munName, fullName: munName, color: '#38bdf8',
      mayor2026: 'Domes priekšsēdētājs', mayorRole: 'Pašvaldības vadība',
      viceMayors: '—', exec2026: '—', execRole: 'Izpilddirektors',
      mayor2025Before: '—', url: 'https://www.varam.gov.lv',
      budgetLaw2026: '', population: '', departmentsByCofog: {},
    };
  }

  function getDeptForRow(munName, instName, c1Code2) {
    const ag = state.officials?.agencies?.[instName];
    if (ag) {
      return {
        key: 'ag:' + instName,
        name: instName,
        head: ag.head,
        role: ag.role,
        isAgency: true,
      };
    }
    const mInfo = getMunInfo(munName);
    const d = mInfo.departmentsByCofog?.[c1Code2];
    if (d) {
      return {
        key: 'dept:' + munName + ':' + c1Code2,
        name: d.dept,
        head: d.head,
        role: d.role,
        isAgency: false,
      };
    }
    return {
      key: 'dept:' + munName + ':01',
      name: instName,
      head: mInfo.mayor2026 + ' / ' + mInfo.exec2026,
      role: mInfo.mayorRole,
      isAgency: false,
    };
  }

  function getNodePersonLine(node) {
    if (node.kind === 'root') {
      if (state.munFilter !== 'ALL') {
        const m = getMunInfo(state.munFilter);
        return `${m.mayor2026} (mērs) · Izpilddir.: ${m.exec2026}`;
      }
      return 'V. Kleinbergs (Rīga) · A. Krauja (Ogre) · G. Miglāns (Ādaži)';
    }
    if (node.kind === 'mun') {
      const m = getMunInfo(node.munName);
      if (state.year === 2025 && m.mayor2025Before) {
        return `${m.mayor2026} (Izp.: ${m.exec2026}) · 2025: ${m.mayor2025Before.split(' / ')[0]}`;
      }
      return `${m.mayor2026} · Izpilddir.: ${m.exec2026}`;
    }
    if (node.deptHead) return node.deptHead;
    if (node.munName) {
      if (node.c1Code2) {
        const d = getMunInfo(node.munName).departmentsByCofog?.[node.c1Code2];
        if (d) return d.head;
      }
      return getMunInfo(node.munName).mayor2026;
    }
    if (node.kind === 'cofog1' || node.kind === 'cofogLow') return 'Pašvaldību funkcija (COFOG)';
    if (node.kind === 'ekk2' || node.kind === 'ekk4' || node.kind === 'ekk5' || node.kind === 'ekk7') return 'Izdevumu ekonomiskā pozīcija';
    return '';
  }

  function getNodeFullPersonDetails(n) {
    if (n.kind === 'root' && state.munFilter === 'ALL') {
      return [
        'Rīga: Viesturs Kleinbergs (mērs) · Jānis Lange (izpilddirektors)',
        'Ogre: Andris Krauja (mērs) · Pēteris Špakovskis | Ādaži: Gatis Miglāns · Inga Reķe (p.i.)',
      ];
    }
    const mName = n.munName || (state.munFilter !== 'ALL' ? state.munFilter : null);
    if ((n.kind === 'mun' || n.kind === 'root') && mName) {
      const m = getMunInfo(mName);
      return [
        `${m.mayor2026} — ${m.mayorRole}`,
        `Izpilddirektors: ${m.exec2026} · Vicemēri: ${m.viceMayors}`,
      ];
    }
    if (n.deptHead) {
      const lines = [`${n.deptHead} — ${n.deptRole || 'Atbildīgā vadība'}`];
      if (mName) {
        const m = getMunInfo(mName);
        lines.push(`${m.short}: ${m.mayor2026} (mērs) · ${m.exec2026} (izpilddir.)`);
      }
      return lines;
    }
    if (mName) {
      const m = getMunInfo(mName);
      return [`${m.mayor2026} — ${m.mayorRole}`];
    }
    return [];
  }

  // ---- CONTINUOUS RED -> ORANGE -> YELLOW -> LIME -> GREEN MUNICIPAL TAUPĪBAS SPEKTRS (LAST BRANCHES ONLY) ----
  const GRAD_STOPS = [
    [0,   140, 29,  40],  // #8c1d28 Deep Latvian-flag blood carmine red (1/100)
    [15,  185, 28,  28],  // #b91c1c Deep crimson red
    [28,  220, 38,  38],  // #dc2626 Strong vivid red (up to 30)
    [45,  249, 115, 22],  // #f97316 Vibrant orange (31-55 reduce)
    [65,  234, 179, 8],   // #eab308 Warm golden yellow (56-78 optimize)
    [82,  132, 204, 22],  // #84cc16 Fresh lime green (important municipal core)
    [100, 22,  163, 74],  // #16a34a Deep emerald green (critical / protect)
  ];

  function scoreToGradientColor(score) {
    const s = Math.max(0, Math.min(100, score));
    for (let i = 0; i < GRAD_STOPS.length - 1; i++) {
      const a = GRAD_STOPS[i], b = GRAD_STOPS[i + 1];
      if (s >= a[0] && s <= b[0]) {
        const t = (s - a[0]) / (b[0] - a[0]);
        return `rgb(${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)},${Math.round(a[3] + (b[3] - a[3]) * t)})`;
      }
    }
    return 'rgb(22,163,74)';
  }

  function scoreToBand(score) {
    if (Math.round(score) <= 1) return 'urgent';
    if (score <= 30) return 0;
    if (score <= 55) return 1;
    if (score <= 78) return 2;
    return 3;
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

  function scoreMunicipalLeaf(c1Code2, cLCode, e4Code, e7Code, e7NameLower, instNameLower) {
    let score = 50;
    let reason = 'Vispārējs pašvaldības izdevums';

    // 1. COFOG 1 baseline (municipal lens)
    switch (c1Code2) {
      case '03': score = 88; reason = 'Sabiedriskā kārtība, pašvaldības policija un glābšana'; break;
      case '02': score = 87; reason = 'Civilā aizsardzība un krīzes gatavība'; break;
      case '10': score = 84; reason = 'Sociālā aizsardzība, palīdzība un pabalsti iedzīvotājiem'; break;
      case '07': score = 86; reason = 'Veselības aprūpe un slimnīcu/ambulatorie pakalpojumi'; break;
      case '09': score = 78; reason = 'Skolas, bērnudārzi un bērnu izglītība'; break;
      case '05': score = 72; reason = 'Atkritumu, notekūdeņu un vides apsaimniekošana'; break;
      case '06': score = 60; reason = 'Komunālā saimniecība, ūdensapgāde, apgaismojums un teritorijas'; break;
      case '04': score = 52; reason = 'Ielas, ceļi, sabiedriskais transports un saimnieciskā darbība'; break;
      case '01': score = 34; reason = 'Domes vadība, administrācija un vispārējie dienesti — liela daļa birokrātijas un pārvaldes komforta tēriņu nav nepieciešami iedzīvotāju pamatpakalpojumu nodrošināšanai.'; break;
      case '08': score = 20; reason = 'Kultūra, sports, pasākumi un atpūta — patīkama brīvā laika ekstra, bet ne pamatvajadzība. Bez pašvaldības dotētiem pasākumiem skolas, drošība un komunālie pakalpojumi neapstājas, un brīvo laiku var finansēt ar biļetēm vai sponsoriem.'; break;
    }

    // 2. COFOG 5-digit subfunction precision
    if (cLCode === '01.700') { score = 97; reason = 'Pašvaldības aizņēmumu procentu maksājumi — neizpilde apdraudētu finanšu stabilitāti'; }
    else if (cLCode === '01.830') { score = 64; reason = 'Likuma noteiktās iemaksas PFIF izlīdzināšanas fondā un starppašvaldību norēķini'; }
    else if (cLCode === '01.100') { score = 24; reason = 'Domes deputātu, vadības un finanšu administrēšanas izdevumi — pārvaldes aparāts pats nesniedz tiešu pakalpojumu iedzīvotājam. Samazinot komisijas, štatus un administratīvās ekstras, pašvaldības pamatdarbs necieš.'; }
    else if (cLCode === '01.300') { score = 30; reason = 'Vispārējie administratīvie, personāla un plānošanas pakalpojumi — iekšējā birokrātija un atbalsta tēriņi, kurus krīzē var krasi saspiest bez tiešas ietekmes uz skolu, ielu vai sociālā dienesta darbu.'; }
    else if (cLCode === '03.100' || cLCode === '03.200') { score = 90; reason = 'Pašvaldības policija un ugunsdrošība — iedzīvotāju drošība 24/7'; }
    else if (cLCode === '09.100' || cLCode === '09.211' || cLCode === '09.219') { score = 85; reason = 'Bērnudārzi, sākumskolas un vidusskolas — obligātā pamatfunkcija'; }
    else if (cLCode === '09.620' || cLCode === '09.610') { score = 88; reason = 'Skolēnu ēdināšana un skolēnu autobusi — tiešs atbalsts bērniem un ģimenēm'; }
    else if (cLCode === '09.510') { score = 46; reason = 'Interešu, mūzikas un mākslas izglītība — iespējama līdzfinansējuma pārskatīšana'; }
    else if (cLCode === '09.810') { score = 36; reason = 'Izglītības pārvaldes administrēšanas tēriņi'; }
    else if (cLCode === '10.600' || cLCode === '10.700') { score = 93; reason = 'Mājokļa pabalsti, GMI un patversmes — kritiskais sociālais drošības tīkls'; }
    else if (cLCode === '10.200' || cLCode === '10.100' || cLCode === '10.400') { score = 89; reason = 'Senioru aprūpe, pansionāti, bāriņtiesa un ģimeņu atbalsts'; }
    else if (cLCode === '10.800') { score = 44; reason = 'Sociālās jomas administrēšana un pētniecība'; }
    else if (cLCode === '06.300' || cLCode === '05.200' || cLCode === '05.100') { score = 82; reason = 'Ūdensapgāde, kanalizācija un atkritumu apsaimniekošana — pilsētas dzīvības funkcija'; }
    else if (cLCode === '06.400') { score = 74; reason = 'Ielu apgaismojums — drošība tumšajā laikā (iespējama LED/grafiku optimizācija)'; }
    else if (cLCode === '06.200') { score = 36; reason = 'Teritoriju labiekārtošana un apzaļumošana — daļēji atliekama'; }
    else if (cLCode === '04.500') { score = 56; reason = 'Ielu uzturēšana un sabiedriskais transports (iespējama dotāciju un maršrutu optimizācija)'; }
    else if (cLCode === '04.700') { score = 14; reason = 'Tūrisma mārketings, bukleti un pasākumi — komerciāla reklāma, ko var finansēt paši viesmīlības un tūrisma uzņēmēji. Vietējo iedzīvotāju pamatvajadzībām šie tēriņi nav nepieciešami, un bez tiem pašvaldība pilnībā var iztikt.'; }
    else if (cLCode === '08.100') { score = 18; reason = 'Sports un atpūtas pasākumi — brīvā laika aktivitāte, nevis obligāta izdzīvošanas funkcija. Sporta klubus un sacensības var uzturēt dalības maksas un sponsori, nevis visu iedzīvotāju nodokļi.'; }
    else if (cLCode === '08.200') { score = 26; reason = 'Kultūras nami, koncerti un pasākumi — vērtīgi pārticības gados, bet taupības režīmā pasākumu apjomu var krasi samazināt vai pārnest uz biļešu ieņēmumiem. Bez dotētiem pasākumiem pilsētas pamatdzīve neapstājas.'; }
    else if (cLCode === '08.300' || cLCode === '08.400') { score = 11; reason = 'Pašvaldības informatīvie izdevumi, avīzes un biedrību granti — dublē neatkarīgos medijus un bezmaksas mājaslapu. Svarīgus paziņojumus var publicēt digitāli par brīvu, pilnībā iztiekot bez drukas un nevalstisko organizāciju subsidēšanas.'; }

    if (instNameLower.includes('pansionāts')) {
      score = Math.max(score, 90);
      reason = 'Pansionāta „Madliena” ilgstošā sociālā aprūpe senioriem';
    } else if (instNameLower.includes('zilie kalni')) {
      score = Math.min(score, 24);
      reason = 'Atpūtas un tūrisma kompleksa „Zilie kalni” uzturēšana — atpūtas un brīvā laika objekts, kas nav vitāla pamatfunkcija. Taupības režīmā uzturēšanu var samazināt līdz minimumam vai segt no maksas pakalpojumiem.';
    }

    // 3. EKK4 & EKK7 economic judgement (works identically for both 2025 COFOG×EKK7 and 2026 EKK7!)
    if (e4Code === '4000') {
      score = 97;
      reason = 'Pašvaldības aizņēmumu procentu maksājumi — juridiski obligāti';
    } else if (e4Code === '6000') {
      if (e7NameLower.includes('pabalst') || e7NameLower.includes('ēdināš') || e7NameLower.includes('mājokļ')) {
        score = Math.max(score, 86);
        reason = 'Sociālie pabalsti un tiešs atbalsts maznodrošinātajiem iedzīvotājiem';
      } else {
        score = Math.max(score, 74);
        reason = 'Sociāla rakstura maksājumi iedzīvotājiem';
      }
    } else if (e4Code === '5000' || e4Code === '9000') {
      if (c1Code2 === '09' || c1Code2 === '07' || c1Code2 === '03' || cLCode === '06.300' || cLCode === '05.200') {
        score -= 16;
        reason = 'Jauna būvniecība vai kapitālieguldījumi — daļu var pārcelt uz vēlāku gadu';
      } else {
        score = Math.min(score - 22, 34);
        reason = 'Jauna būvniecība, zemes/ēku iegāde un kapitālie projekti — šie darbi nav kritiski šodienas izdzīvošanai un ir atliekami uz vēlākiem gadiem. Esošās ielas un ēkas turpina darboties ar ikdienas uzturēšanu, tāpēc jaunas būves var pagaidīt.';
      }
    } else if (e4Code === '3000') {
      if (cLCode === '04.500') {
        score = 44;
        reason = 'Sabiedriskā transporta dotācijas (piem. Rīgas satiksme) — iespējama efektivitātes audita pārskatīšana';
      } else if (c1Code2 === '07' || c1Code2 === '10') {
        score = Math.max(score, 82);
      } else {
        score = Math.min(score - 18, 28);
        reason = 'Subsīdijas un dotācijas kapitālsabiedrībām, biedrībām un pasākumiem — tieša naudas pārdale ārpus pašvaldības pamatpienākumiem. Komersantiem jāstrādā tirgus apstākļos, bet biedrībām jāpiesaista biedru naudas un ziedojumi; bez šīm dotācijām iedzīvotāju pamatpakalpojumi necieš.';
      }
    } else if (e4Code === '1.4.') {
      score = Math.min(score, 18);
      reason = 'Dalības maksas starptautiskās organizācijās un sadraudzības projektos — simboliski izdevumi, kas nesniedz tiešu ikdienas labumu novada vai pilsētas iedzīvotājiem. No tiem var atteikties uzreiz bez jebkādām sekām pamatpakalpojumiem.';
    }

    // Specific EKK7 operational lines
    if (e7Code === '2520') {
      score = 1;
      reason = 'Sankcijas, līgumsodi un zaudējumu atlīdzība — tieša naudas izšķērdēšana administratīvu kļūdu, nokavējumu vai zaudētu tiesvedību dēļ. Šie tēriņi nerada nekādu labumu iedzīvotājiem, bez tiem var un vajag pilnībā iztikt ar stingrāku termiņu un līgumu kontroli.';
    } else if (e7Code === '2231' || e7Code === '2314') {
      score = Math.min(score, 5);
      reason = 'Sabiedriskie pasākumi, reklāma, svētki un reprezentācijas izdevumi — tēla veidošana, suvenīri un svinības nav pamatvajadzība. Bez reprezentācijas un reklāmas kampaņām pilsētas pamatfunkcijas darbojas tieši tāpat, tāpēc taupības režīmā tie jāgriež vieni no pirmajiem.';
    } else if (e7Code === '2111' || e7Code === '2121' || e7Code === '2122') {
      score = Math.min(score - 28, 8);
      reason = 'Komandējumi, ārzemju braucieni un dienas naudas — konferences un pieredzes apmaiņas braucieni mūsdienās gandrīz pilnībā aizstājami ar bezmaksas videozvaniem. Pašvaldības darbs iedzīvotājiem neapstājas, ja darba braucienus pilnībā aptur.';
    } else if (e7Code.startsWith('114') || e7Code.startsWith('115')) {
      if (c1Code2 === '09' || c1Code2 === '03' || c1Code2 === '10') score -= 12;
      else {
        score = Math.min(score - 24, 19);
        reason = 'Prēmijas, naudas balvas un administratīvās piemaksas — papildu bonusi virs pamatalgas nav nepieciešami darba pienākumu veikšanai. Saglabājot pamatalgas, bet pilnībā apturot prēmijas un piemaksas, neviens pakalpojums iedzīvotājiem netiek zaudēts.';
      }
    } else if (e7Code === '2235' || e7Code === '2239' || e7Code === '2311' || e7Code === '2312' || e7Code === '2400') {
      score -= 20;
      reason = 'Ārpakalpojumu konsultācijas, semināri, biroja preces, periodika vai inventāra atjaunošana — tipiski biroja komforta izdevumi. Iestādes var iztikt ar esošo tehniku, mēbelēm un saviem darbiniekiem, šos tēriņus iesaldējot bez kaitējuma iedzīvotājiem.';
    } else if (e7Code === '2250') {
      score -= 12;
      reason = 'IT pakalpojumi un jaunu sistēmu izstrāde — esošās programmas var uzturēt minimālā režīmā, atliekot jaunus portālus un dārgas pārstrādes uz vēlāku laiku.';
    } else if (e7Code === '2221' || e7Code === '2222' || e7Code === '2223') {
      score = Math.min(94, Math.max(score + 6, 76));
      reason = 'Siltumenerģija, elektroenerģija un ūdens komunālie maksājumi ēkām';
    } else if (e7Code === '2246') {
      score = Math.max(score, 62);
      reason = 'Ielu, ceļu un tiltu ikdienas uzturēšana (ziemas tīrīšana, bedru remonts)';
    } else if (e7Code === '2322' || e7Code === '2321') {
      score = Math.min(95, Math.max(score + 8, 84));
      reason = 'Pārtika bērnudārziem/skolām/pansionātiem vai medicīnas materiāli';
    }

    score = Math.max(1, Math.min(99, Math.round(score)));
    if (score <= 30 && reason.length < 95) {
      reason += ' — šī pozīcija nav saistīta ar dzīvību, drošību vai obligātajām pamatvajadzībām, tāpēc taupības režīmā to var samazināt vai atlikt bez tūlītēja kaitējuma iedzīvotājiem.';
    }
    return { score, reason };
  }

  // ---- ACTIVE HIERARCHY PIPELINE ----
  function getFullPipeline() {
    const singleMun = state.munFilter !== 'ALL';
    if (state.year === 2026) {
      if (state.viewMode === 'inst') {
        // 2026 COFOG 1-level breakdown
        return singleMun
          ? [
              { kind: 'root', label: '1. Pašvaldība', short: '1. Pašv.' },
              { kind: 'dept', label: '2. Departaments', short: '2. Dep.' },
              { kind: 'cofog1', label: '3. COFOG funkcija (2026 Jan–Nov)', short: '3. COFOG' },
            ]
          : [
              { kind: 'root', label: '1. Kopbudžets', short: '1. Kopā' },
              { kind: 'mun', label: '2. Pašvaldība', short: '2. Pašv.' },
              { kind: 'dept', label: '3. Departaments', short: '3. Dep.' },
              { kind: 'cofog1', label: '4. COFOG funkcija (2026 Jan–Nov)', short: '4. COFOG' },
            ];
      }
      if (state.viewMode === 'ekk') {
        return singleMun
          ? [
              { kind: 'root', label: '1. Pašvaldība', short: '1. Pašv.' },
              { kind: 'ekk2', label: '2. Veids (Uzt./Kap.)', short: '2. EKK2' },
              { kind: 'ekk4', label: '3. EKK 4. līm.', short: '3. EKK4' },
              { kind: 'ekk5', label: '4. EKK 5. līm.', short: '4. EKK5' },
              { kind: 'ekk7', label: '5. EKK 7. līm. (0,01 €)', short: '5. EKK7' },
            ]
          : [
              { kind: 'root', label: '1. Kopbudžets', short: '1. Kopā' },
              { kind: 'ekk2', label: '2. Veids (Uzt./Kap.)', short: '2. EKK2' },
              { kind: 'ekk4', label: '3. EKK 4. līm.', short: '3. EKK4' },
              { kind: 'ekk5', label: '4. EKK 5. līm.', short: '4. EKK5' },
              { kind: 'ekk7', label: '5. EKK 7. līm.', short: '5. EKK7' },
              { kind: 'mun', label: '6. Pašvaldība', short: '6. Pašv.' },
            ];
      }
      // 2026 default 'org': Pašvaldība -> EKK2 -> EKK4 -> EKK5 -> EKK7
      return singleMun
        ? [
            { kind: 'root', label: '1. Pašvaldība', short: '1. Pašv.' },
            { kind: 'ekk2', label: '2. Veids (Uzt./Kap.)', short: '2. EKK2' },
            { kind: 'ekk4', label: '3. EKK 4. līm.', short: '3. EKK4' },
            { kind: 'ekk5', label: '4. EKK 5. līm.', short: '4. EKK5' },
            { kind: 'ekk7', label: '5. EKK 7. līm. (0,01 €)', short: '5. EKK7' },
          ]
        : [
            { kind: 'root', label: '1. Kopbudžets', short: '1. Kopā' },
            { kind: 'mun', label: '2. Pašvaldība', short: '2. Pašv.' },
            { kind: 'ekk2', label: '3. Veids (Uzt./Kap.)', short: '3. EKK2' },
            { kind: 'ekk4', label: '4. EKK 4. līm.', short: '4. EKK4' },
            { kind: 'ekk5', label: '5. EKK 5. līm.', short: '5. EKK5' },
            { kind: 'ekk7', label: '6. EKK 7. līm. (0,01 €)', short: '6. EKK7' },
          ];
    }

    // 2025 Full Audited COFOG × EKK7 Tree (up to 8 levels!)
    if (state.viewMode === 'inst') {
      return singleMun
        ? [
            { kind: 'root', label: '1. Pašvaldība', short: '1. Pašv.' },
            { kind: 'inst', label: '2. Juridiskā iestāde', short: '2. Iest.' },
            { kind: 'cofog1', label: '3. COFOG funkcija', short: '3. COFOG' },
            { kind: 'cofogLow', label: '4. COFOG apakšf.', short: '4. Apakšf.' },
            { kind: 'ekk4', label: '5. EKK 4. līm.', short: '5. EKK4' },
            { kind: 'ekk5', label: '6. EKK 5. līm.', short: '6. EKK5' },
            { kind: 'ekk7', label: '7. EKK 7. līm. (0,01 €)', short: '7. EKK7' },
          ]
        : [
            { kind: 'root', label: '1. Kopbudžets', short: '1. Kopā' },
            { kind: 'mun', label: '2. Pašvaldība', short: '2. Pašv.' },
            { kind: 'inst', label: '3. Juridiskā iestāde', short: '3. Iest.' },
            { kind: 'cofog1', label: '4. COFOG funkcija', short: '4. COFOG' },
            { kind: 'cofogLow', label: '5. COFOG apakšf.', short: '5. Apakšf.' },
            { kind: 'ekk4', label: '6. EKK 4. līm.', short: '6. EKK4' },
            { kind: 'ekk5', label: '7. EKK 5. līm.', short: '7. EKK5' },
            { kind: 'ekk7', label: '8. EKK 7. līm. (0,01 €)', short: '8. EKK7' },
          ];
    }

    if (state.viewMode === 'ekk') {
      return singleMun
        ? [
            { kind: 'root', label: '1. Pašvaldība', short: '1. Pašv.' },
            { kind: 'ekk2', label: '2. Veids (Uzt./Kap.)', short: '2. EKK2' },
            { kind: 'ekk4', label: '3. EKK 4. līm.', short: '3. EKK4' },
            { kind: 'ekk5', label: '4. EKK 5. līm.', short: '4. EKK5' },
            { kind: 'ekk7', label: '5. EKK 7. līm.', short: '5. EKK7' },
            { kind: 'dept', label: '6. Dep. / Aģentūra', short: '6. Dep.' },
            { kind: 'cofogLow', label: '7. COFOG apakšf.', short: '7. COFOG' },
          ]
        : [
            { kind: 'root', label: '1. Kopbudžets', short: '1. Kopā' },
            { kind: 'ekk2', label: '2. Veids (Uzt./Kap.)', short: '2. EKK2' },
            { kind: 'ekk4', label: '3. EKK 4. līm.', short: '3. EKK4' },
            { kind: 'ekk5', label: '4. EKK 5. līm.', short: '4. EKK5' },
            { kind: 'ekk7', label: '5. EKK 7. līm.', short: '5. EKK7' },
            { kind: 'mun', label: '6. Pašvaldība', short: '6. Pašv.' },
            { kind: 'cofogLow', label: '7. COFOG apakšf.', short: '7. COFOG' },
          ];
    }

    // Default 2025 'org': Pašvaldība -> Departaments/Aģentūra -> COFOG1 -> COFOG apakšf. -> EKK4 -> EKK5 -> EKK7
    return singleMun
      ? [
          { kind: 'root', label: '1. Pašvaldība', short: '1. Pašv.' },
          { kind: 'dept', label: '2. Departaments / Aģentūra', short: '2. Dep./Aģ.' },
          { kind: 'cofog1', label: '3. COFOG funkcija', short: '3. COFOG' },
          { kind: 'cofogLow', label: '4. COFOG apakšf.', short: '4. Apakšf.' },
          { kind: 'ekk4', label: '5. EKK 4. līm.', short: '5. EKK4' },
          { kind: 'ekk5', label: '6. EKK 5. līm.', short: '6. EKK5' },
          { kind: 'ekk7', label: '7. EKK 7. līm. (0,01 €)', short: '7. EKK7' },
        ]
      : [
          { kind: 'root', label: '1. Kopbudžets', short: '1. Kopā' },
          { kind: 'mun', label: '2. Pašvaldība', short: '2. Pašv.' },
          { kind: 'dept', label: '3. Departaments / Aģentūra', short: '3. Dep./Aģ.' },
          { kind: 'cofog1', label: '4. COFOG funkcija', short: '4. COFOG' },
          { kind: 'cofogLow', label: '5. COFOG apakšf.', short: '5. Apakšf.' },
          { kind: 'ekk4', label: '6. EKK 4. līm.', short: '6. EKK4' },
          { kind: 'ekk5', label: '7. EKK 5. līm.', short: '7. EKK5' },
          { kind: 'ekk7', label: '8. EKK 7. līm. (0,01 €)', short: '8. EKK7' },
        ];
  }

  // Normalize rows from 2025 or 2026 into uniform row objects for tree building
  function getActiveRows() {
    const D = state.data;
    const btFilter = state.btype;
    const munFilter = state.munFilter;
    const out = [];

    if (state.year === 2025) {
      const src = state.cons === 'neto' ? state.netLeaves2025 : state.brutoLeaves2025;
      for (let i = 0; i < src.length; i++) {
        const r = src[i];
        // [0:mIdx, 1:iIdx, 2:c1Idx, 3:cLIdx, 4:e2Idx, 5:e4Idx, 6:e5Idx, 7:e7Idx, 8:btIdx, 9:cents]
        if (btFilter !== 'ALL' && D.btypes[r[8]][0] !== btFilter) continue;
        const munName = D.municipalities[r[0]][0];
        if (munFilter !== 'ALL' && munName !== munFilter) continue;
        out.push({
          mIdx: r[0], iIdx: r[1], c1Idx: r[2], cLIdx: r[3],
          e2Idx: r[4], e4Idx: r[5], e5Idx: r[6], e7Idx: r[7], btIdx: r[8], val: r[9],
        });
      }
    } else if (state.viewMode === 'inst') {
      // 2026 COFOG (fkk2026): [0:mIdx, 1:btIdx, 2:c1Idx, 3:cents]
      for (let i = 0; i < D.fkk2026.length; i++) {
        const r = D.fkk2026[i];
        if (r[3] <= 0) continue;
        if (btFilter !== 'ALL' && D.btypes[r[1]][0] !== btFilter) continue;
        const munName = D.municipalities[r[0]][0];
        if (munFilter !== 'ALL' && munName !== munFilter) continue;
        out.push({
          mIdx: r[0], iIdx: -1, c1Idx: r[2], cLIdx: -1,
          e2Idx: -1, e4Idx: -1, e5Idx: -1, e7Idx: -1, btIdx: r[1], val: r[3],
        });
      }
    } else {
      // 2026 EKK (ekk2026): [0:mIdx, 1:btIdx, 2:e2Idx, 3:e4Idx, 4:e5Idx, 5:e7Idx, 6:cents]
      for (let i = 0; i < D.ekk2026.length; i++) {
        const r = D.ekk2026[i];
        if (r[6] <= 0) continue;
        if (btFilter !== 'ALL' && D.btypes[r[1]][0] !== btFilter) continue;
        const munName = D.municipalities[r[0]][0];
        if (munFilter !== 'ALL' && munName !== munFilter) continue;
        out.push({
          mIdx: r[0], iIdx: -1, c1Idx: -1, cLIdx: -1,
          e2Idx: r[2], e4Idx: r[3], e5Idx: r[4], e7Idx: r[5], btIdx: r[1], val: r[6],
        });
      }
    }
    return out;
  }

  function extractLevelInfo(kind, row, parentColor) {
    const D = state.data;
    const munName = D.municipalities[row.mIdx][0];
    const munCode = D.municipalities[row.mIdx][1];
    const mInfo = getMunInfo(munName);
    const inst = row.iIdx >= 0 ? D.institutions[row.iIdx] : null;
    const c1 = row.c1Idx >= 0 ? D.cofog1[row.c1Idx] : null;
    const c1Code2 = c1 ? c1[0].slice(0, 2) : null;

    switch (kind) {
      case 'mun':
        return {
          key: 'mun:' + row.mIdx, matchKey: 'mun:' + row.mIdx,
          code: munCode, name: mInfo.fullName, shortName: mInfo.short,
          munName, mIdx: row.mIdx, color: mInfo.color,
        };
      case 'dept': {
        const d = getDeptForRow(munName, inst ? inst[0] : munName, c1Code2 || '01');
        return {
          key: d.key, matchKey: d.key,
          code: d.isAgency ? (inst?.[1] || '') : (c1Code2 ? 'COFOG ' + c1Code2 : ''),
          name: d.name, munName, mIdx: row.mIdx, c1Code2,
          deptHead: d.head, deptRole: d.role, isAgency: d.isAgency,
          color: d.isAgency ? '#0ea5e9' : (parentColor || mInfo.color),
        };
      }
      case 'inst': {
        const ag = state.officials?.agencies?.[inst[0]];
        return {
          key: 'inst:' + row.iIdx, matchKey: 'inst:' + row.iIdx,
          code: inst[1], name: inst[0], munName, mIdx: row.mIdx, nmr: inst[1],
          deptHead: ag ? ag.head : (mInfo.mayor2026 + ' / ' + mInfo.exec2026),
          deptRole: ag ? ag.role : mInfo.mayorRole,
          color: ag ? '#0ea5e9' : (parentColor || mInfo.color),
        };
      }
      case 'cofog1':
        return {
          key: 'c1:' + row.c1Idx, matchKey: 'c1:' + row.c1Idx,
          code: c1[0], name: c1[0] + ' ' + c1[1],
          munName: state.viewMode !== 'ekk' ? munName : null,
          c1Code2, color: state.cofogColors[row.c1Idx],
        };
      case 'cofogLow': {
        const cL = D.cofogLow[row.cLIdx];
        return {
          key: 'cL:' + row.cLIdx, matchKey: 'cL:' + row.cLIdx,
          code: cL[0], name: cL[0] + ' ' + cL[1],
          munName: state.viewMode !== 'ekk' ? munName : null,
          c1Code2: cL[2], color: parentColor || state.cofogColors[row.c1Idx],
        };
      }
      case 'ekk2': {
        const e2 = D.ekk2[row.e2Idx];
        return {
          key: 'e2:' + row.e2Idx, matchKey: 'e2:' + row.e2Idx,
          code: e2[0], name: e2[0] + ' ' + e2[1],
          munName: state.viewMode !== 'ekk' ? munName : null,
          color: e2[0] === '2.0.' ? '#f59e0b' : '#0ea5e9',
        };
      }
      case 'ekk4': {
        const e4 = D.ekk4[row.e4Idx];
        return {
          key: 'e4:' + row.e4Idx, matchKey: 'e4:' + row.e4Idx,
          code: e4[0], name: shortEkk4Name(e4[0], e4[1]), fullName: e4[0] + ' ' + e4[1],
          munName: state.viewMode !== 'ekk' ? munName : null,
          color: state.ekk4Colors[row.e4Idx],
        };
      }
      case 'ekk5': {
        const e5 = D.ekk5[row.e5Idx];
        return {
          key: 'e5:' + row.e5Idx, matchKey: 'e5:' + row.e5Idx,
          code: e5[0], name: e5[0] + ' ' + e5[1],
          munName: state.viewMode !== 'ekk' ? munName : null,
          color: parentColor || state.ekk4Colors[row.e4Idx],
        };
      }
      case 'ekk7': {
        const e7 = D.ekk7[row.e7Idx];
        return {
          key: 'e7:' + row.e7Idx, matchKey: 'e7:' + row.e7Idx,
          code: e7[0], name: e7[0] + ' ' + e7[1], fullName: e7[0] + ' ' + e7[1] + ' (' + e7[2] + ')',
          munName: state.viewMode !== 'ekk' ? munName : null,
          color: state.ekk4Colors[row.e4Idx],
        };
      }
    }
    return null;
  }

  function buildTree() {
    const D = state.data;
    const rows = getActiveRows();
    const fullPipe = getFullPipeline();
    const startOffset = Math.min(state.drillPath.length, Math.max(0, fullPipe.length - 2));
    const maxCols = Math.min(fullPipe.length, state.depth);
    const activePipe = fullPipe.slice(startOffset, Math.max(startOffset + 2, maxCols));
    const pipe = activePipe.length >= 2 ? activePipe : fullPipe.slice(Math.max(0, fullPipe.length - 2));

    const singleMun = state.munFilter !== 'ALL';
    const rootMunInfo = singleMun ? getMunInfo(state.munFilter) : null;
    const rootLabel = startOffset === 0
      ? (singleMun
          ? `${rootMunInfo.fullName} (${state.year === 2025 ? '2025' : '2026 Jan–Nov'})`
          : `Rīga, Ogres un Ādažu novads (${state.year === 2025 ? '2025' : '2026 Jan–Nov'})`)
      : state.drillPath[startOffset - 1].name;

    const rootNode = {
      id: 'root',
      col: 0,
      kind: startOffset === 0 ? 'root' : state.drillPath[startOffset - 1].kind,
      code: startOffset === 0 ? (singleMun ? rootMunInfo.atvk : '3 PAŠV.') : state.drillPath[startOffset - 1].code,
      name: rootLabel,
      fullName: rootLabel,
      color: startOffset === 0 ? (singleMun ? rootMunInfo.color : '#0ea5e9') : state.drillPath[startOffset - 1].color,
      munName: startOffset === 0 ? (singleMun ? state.munFilter : null) : state.drillPath[startOffset - 1].munName,
      deptHead: startOffset === 0 ? null : state.drillPath[startOffset - 1].deptHead,
      deptRole: startOffset === 0 ? null : state.drillPath[startOffset - 1].deptRole,
      c1Code2: startOffset === 0 ? null : state.drillPath[startOffset - 1].c1Code2,
      value: 0,
      parent: null,
      childrenMap: new Map(),
      children: [],
    };

    let totalScope = 0;
    const filterChain = state.drillPath;
    const lastColIdx = pipe.length - 1;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      totalScope += row.val;

      let match = true;
      for (let f = 0; f < filterChain.length; f++) {
        if (!filterChain[f].matchRow(row)) { match = false; break; }
      }
      if (!match) continue;

      let leafEval = null;
      if (state.cutScenario) {
        const c1Code2 = row.c1Idx >= 0 ? D.cofog1[row.c1Idx][0].slice(0, 2) : null;
        const cLCode = row.cLIdx >= 0 ? D.cofogLow[row.cLIdx][0] : null;
        const e4Code = row.e4Idx >= 0 ? D.ekk4[row.e4Idx][0] : null;
        const e7Code = row.e7Idx >= 0 ? D.ekk7[row.e7Idx][0] : '';
        const e7NameLower = row.e7Idx >= 0 ? D.ekk7[row.e7Idx][1].toLowerCase() : '';
        const instLower = row.iIdx >= 0 ? D.institutions[row.iIdx][0].toLowerCase() : '';
        leafEval = scoreMunicipalLeaf(c1Code2, cLCode, e4Code, e7Code, e7NameLower, instLower);
      }

      rootNode.value += row.val;
      let cur = rootNode;
      for (let c = 1; c < pipe.length; c++) {
        const lvlKind = pipe[c].kind;
        const info = extractLevelInfo(lvlKind, row, cur.color);
        let child = cur.childrenMap.get(info.key);
        if (!child) {
          child = {
            id: cur.id + '/' + info.key,
            col: c,
            kind: lvlKind,
            matchKey: info.matchKey,
            code: info.code,
            name: info.name,
            shortName: info.shortName || null,
            fullName: info.fullName || info.name,
            color: info.color,
            origColor: info.color,
            munName: info.munName || cur.munName || null,
            mIdx: info.mIdx != null ? info.mIdx : cur.mIdx,
            deptHead: info.deptHead || cur.deptHead || null,
            deptRole: info.deptRole || cur.deptRole || null,
            c1Code2: info.c1Code2 || cur.c1Code2 || null,
            nmr: info.nmr || null,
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
        child.value += row.val;
        if (leafEval && c === lastColIdx) {
          child.cutScoreSum += leafEval.score * row.val;
          if (row.val > child.cutTopVal) {
            child.cutTopVal = row.val;
            child.cutReason = leafEval.reason;
          }
        }
        cur = child;
      }
    }

    state.totalScopeCents = totalScope;

    let totalNodes = 0;
    let totalLeaves = 0;
    const cols = Array.from({ length: pipe.length }, () => []);
    const tierTotals = { urgent: 0, 0: 0, 1: 0, 2: 0, 3: 0 };

    function finalize(node) {
      totalNodes++;
      cols[node.col].push(node);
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
        if (state.cutScenario && node.col === lastColIdx - 1) {
          list.sort((a, b) => (a.cutScore - b.cutScore) || (b.value - a.value));
        } else {
          list.sort((a, b) => b.value - a.value);
        }
        node.children = list;
      }
      node.childrenMap = null;
    }
    finalize(rootNode);

    // TRUE MONEY-PROPORTIONAL Zero-Crossing Tree-Sankey Layout (exact girths, wide 880px horizontal spread)
    const colCount = pipe.length;
    const colGap = 880;
    const nodeW = 24;
    const marginLeft = 48;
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

    let cursorY = marginTop;
    function layout(node) {
      node.x0 = marginLeft + node.col * colGap;
      node.x1 = node.x0 + nodeW;
      if (node.children.length === 0) {
        node.y0 = cursorY;
        node.y1 = cursorY + node.h;
        cursorY = node.y1;
        return;
      }
      const startY = cursorY;
      const gapFrac = node.col === 0 ? 0.14 : node.col === 1 ? 0.12 : 0.10;
      const maxSiblingGap = node.h * (node.col === 0 ? 0.014 : 0.026);
      for (let i = 0; i < node.children.length; i++) {
        if (i > 0) {
          const prevH = node.children[i - 1].h;
          const curH = node.children[i].h;
          cursorY += Math.min(maxSiblingGap, Math.min(prevH, curH) * gapFrac);
        }
        layout(node.children[i]);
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
    layout(rootNode);

    for (let c = 0; c < cols.length; c++) cols[c].sort((a, b) => a.y0 - b.y0);

    return {
      root: rootNode,
      cols,
      colDefs: pipe.map((p, idx) => ({ ...p, x: marginLeft + idx * colGap, count: cols[idx].length })),
      colGap,
      nodeW,
      marginLeft,
      width: marginLeft + (colCount - 1) * colGap + nodeW + marginRight,
      height: Math.max(400, cursorY + marginBottom),
      totalNodes,
      totalLeaves,
      tierTotals,
    };
  }

  // ---- BINARY SEARCH VIEWPORT CULLING & HIT-TESTING ----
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
    const c = Math.floor((gx - T.marginLeft) / T.colGap);
    if (c < 0 || c >= T.cols.length) return null;
    const colX = T.marginLeft + c * T.colGap;
    if (gx < colX - 10 / state.cam.kx || gx > colX + T.colGap - 24) return null;

    const arr = T.cols[c];
    const padY = 6 / state.cam.ky;
    let idx = findFirstVisible(arr, gy - padY);
    let best = null, bestDist = Infinity;
    while (idx < arr.length && arr[idx].y0 <= gy + padY) {
      const n = arr[idx];
      if (gy >= n.y0 && gy <= n.y1) return n;
      const d = Math.abs(gy - (n.y0 + n.y1) * 0.5);
      if (d < bestDist) { bestDist = d; best = n; }
      idx++;
    }
    return best;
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
          let rest = words.slice(i).join(' ');
          if (context.measureText(rest).width > maxW) {
            while (rest.length > 4 && context.measureText(rest + '…').width > maxW) rest = rest.slice(0, -1);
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
    let limit = 0;
    while (stack.length && limit < 1200) {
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
    requestAnimationFrame(() => { state.rafPending = false; drawCanvas(); });
  }

  function getFitMetrics() {
    const T = state.tree;
    const wrap = document.getElementById('stageWrap');
    const w = wrap.clientWidth || 1000;
    const h = wrap.clientHeight || 700;
    if (!T) return { w, h, fitKx: 0.14, fitKy: 0.06, fitX: 20, fitY: 38 };
    const lastBarRight = T.marginLeft + (T.cols.length - 1) * T.colGap + T.nodeW;
    const isNarrow = w <= 560;
    const rightLabelPadPx = isNarrow ? 16 : Math.min(200, Math.max(120, w * 0.16));
    const fitKx = Math.max(0.04, Math.min(0.95, (w - (isNarrow ? 24 : 44) - rightLabelPadPx) / Math.max(1, lastBarRight - T.marginLeft)));
    const topPad = isNarrow ? 64 : 58;
    const bottomPad = 62;
    const fitKy = Math.max(0.02, (h - topPad - bottomPad) / Math.max(1, T.height));
    const visualW = (lastBarRight - T.marginLeft) * fitKx + rightLabelPadPx;
    const fitX = Math.max(20, (w - visualW) * 0.5) - T.marginLeft * fitKx;
    const fitY = topPad + Math.max(0, (h - topPad - bottomPad - T.height * fitKy) * 0.5) - 52 * fitKy;
    return { w, h, fitKx, fitKy, fitX, fitY };
  }

  function computeKxForKy(ky) {
    const { fitKx, fitKy } = getFitMetrics();
    if (ky <= fitKy) return Math.max(fitKx * 0.78, fitKx * (ky / Math.max(1e-6, fitKy)));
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
    const { fitKx, fitKy } = getFitMetrics();
    const isPanorama = kx <= fitKx * 1.45;
    const visX0 = -tx / kx - 60;
    const visX1 = (cssW - tx) / kx + 60;
    const visY0 = -ty / ky - 80 / ky;
    const visY1 = (cssH - ty) / ky + 80 / ky;

    const activeNode = state.hoveredNode || state.selectedNode;
    const highlightSet = state.hoveredNode ? getLineageSet(state.hoveredNode) : null;
    const barScreenW = Math.max(7, Math.min(26, T.nodeW * kx));

    // 1. RIBBONS
    for (let c = 1; c < T.cols.length; c++) {
      const colX = T.marginLeft + c * T.colGap;
      const parentX = colX - T.colGap;
      if (colX < visX0 - 40 || parentX + T.nodeW > visX1 + 40) continue;

      const sxParentRight = parentX * kx + tx + barScreenW;
      const sxChildLeft = colX * kx + tx;
      const sxMid = (sxParentRight + sxChildLeft) * 0.5;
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
        ctx.fillStyle = ch.color || p.color || '#38bdf8';
        ctx.globalAlpha = sh < 0.5 && !isHi ? baseAlpha * Math.max(0.18, sh / 0.5) : baseAlpha;

        const sy0 = ch.sy0 * ky + ty;
        const sy1 = sy0 + Math.max(sh, isHi ? 1.2 : 0.25);
        const ty0 = ch.y0 * ky + ty;
        const ty1 = ty0 + Math.max(sh, isHi ? 1.2 : 0.25);

        ctx.beginPath();
        ctx.moveTo(sxParentRight, sy0);
        ctx.bezierCurveTo(sxMid, sy0, sxMid, ty0, sxChildLeft, ty0);
        ctx.lineTo(sxChildLeft, ty1);
        ctx.bezierCurveTo(sxMid, ty1, sxMid, sy1, sxParentRight, sy1);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 2. NODE BARS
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

    // 3. SCREEN-SPACE SEMANTIC LABELS
    ctx.save();
    ctx.textBaseline = 'middle';
    const rootVal = T.root.value;
    const pillBg = isLight ? 'rgba(255,255,255,0.88)' : 'rgba(11,16,27,0.82)';
    const pillStroke = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.22)';

    for (let c = 0; c < T.cols.length; c++) {
      const isLastCol = c === T.cols.length - 1;
      const colScreenX = (T.marginLeft + c * T.colGap) * kx + tx;
      const screenX = colScreenX + barScreenW + 6;
      const rawGapW = T.colGap * kx - barScreenW - 14;
      const maxLabelW = isLastCol
        ? Math.max(115, Math.min(1400, isPanorama ? Math.max(125, cssW - screenX - 10) : 960 * Math.max(0.55, kx)))
        : Math.max(0, Math.min(1300, rawGapW));

      if (maxLabelW < 46) continue;
      if (screenX > cssW + 20 || screenX + maxLabelW < -20) continue;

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
        const displayName = (compactCol && n.shortName) ? n.shortName : ((sh >= 48 && !compactCol && n.fullName) ? n.fullName : n.name);
        const personShort = state.showNames ? getNodePersonLine(n) : '';
        const showP = !!personShort && n.kind !== 'cofog1' && n.kind !== 'cofogLow';

        if (!compactCol && (sh >= 88 || (isSel && sh >= 64))) {
          ctx.font = '700 13px Inter, sans-serif';
          const titleLines = wrapCanvasText(ctx, displayName, maxLabelW - 14, 3);
          const personLines = (state.showNames && showP) ? getNodeFullPersonDetails(n) : [];
          const wrappedPerson = [];
          ctx.font = '500 11px Inter, sans-serif';
          for (const pl of personLines) {
            for (const w of wrapCanvasText(ctx, pl, maxLabelW - 14, 2)) wrappedPerson.push(w);
          }

          const metaParts = [
            fmtEur(n.value),
            `${fmtPct(n.value, rootVal)} no skata`,
            n.parent ? `${fmtPct(n.value, n.parent.value)} no vecāka` : null,
            n.code ? `Kods: ${n.code}` : null,
            n.children.length ? `${n.children.length} apakšzari` : 'Gala pozīcija (0,01 €)',
          ].filter(Boolean).join(' · ');

          let maxLineW = 0;
          ctx.font = '700 13px Inter, sans-serif';
          for (const tl of titleLines) maxLineW = Math.max(maxLineW, ctx.measureText(tl).width);
          ctx.font = '600 11.5px "JetBrains Mono", monospace';
          const metaLines = wrapCanvasText(ctx, metaParts, maxLabelW - 14, 2);
          for (const ml of metaLines) maxLineW = Math.max(maxLineW, ctx.measureText(ml).width);
          ctx.font = '500 11px Inter, sans-serif';
          for (const pl of wrappedPerson) maxLineW = Math.max(maxLineW, ctx.measureText(pl).width);

          const adjTotalH = titleLines.length * 16.5 + metaLines.length * 15.5 + wrappedPerson.length * 15 + 14;
          const adjTop = Math.max(sy0 + 2, Math.min(sy1 - adjTotalH - 2, pinnedY - adjTotalH / 2));

          ctx.fillStyle = pillBg;
          ctx.strokeStyle = isSel ? '#38bdf8' : pillStroke;
          ctx.lineWidth = isSel ? 1.4 : 1;
          const bw = Math.min(maxLabelW, maxLineW + 16);
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(screenX - 4, adjTop, bw, adjTotalH, 6);
          else ctx.rect(screenX - 4, adjTop, bw, adjTotalH);
          ctx.fill();
          ctx.stroke();

          let cy = adjTop + 14;
          ctx.font = '700 13px Inter, sans-serif';
          ctx.fillStyle = textMain;
          for (const tl of titleLines) { ctx.fillText(tl, screenX + 3, cy); cy += 16.5; }
          ctx.font = '600 11.5px "JetBrains Mono", monospace';
          ctx.fillStyle = textAccent;
          for (const ml of metaLines) { ctx.fillText(ml, screenX + 3, cy); cy += 15.5; }
          ctx.font = '500 11px Inter, sans-serif';
          ctx.fillStyle = textDim;
          for (const pl of wrappedPerson) { ctx.fillText(pl, screenX + 3, cy); cy += 15; }
          lastDrawnBottom = adjTop + adjTotalH + 4;
        } else if (compactCol) {
          const titleFont = '700 10px Inter, sans-serif';
          const valFont = '600 9.5px "JetBrains Mono", monospace';
          ctx.font = titleFont;
          const tLine = wrapCanvasText(ctx, displayName, maxLabelW - 8, 1)[0];
          ctx.font = valFont;
          const vFit = wrapCanvasText(ctx, fmtEurCompact(n.value), maxLabelW - 8, 1)[0];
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

          ctx.fillStyle = pillBg;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(screenX - 3, topY, bw, bh, 4);
          else ctx.rect(screenX - 3, topY, bw, bh);
          ctx.fill();

          ctx.font = titleFont; ctx.fillStyle = textMain;
          ctx.fillText(tLine, screenX + 1, topY + 7.5);
          if (showTwo) { ctx.font = valFont; ctx.fillStyle = textAccent; ctx.fillText(vFit, screenX + 1, topY + 18); }
          if (pName) { ctx.font = '500 9px Inter, sans-serif'; ctx.fillStyle = textDim; ctx.fillText(pName, screenX + 1, topY + 28.5); }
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
          const valStr = ' · ' + fmtEur(n.value);
          ctx.font = '600 10px "JetBrains Mono", monospace';
          const valW = ctx.measureText(valStr).width;
          ctx.font = '600 10.5px Inter, sans-serif';
          const tStr = wrapCanvasText(ctx, displayName, Math.max(40, maxLabelW - valW - 6), 1)[0];
          ctx.fillStyle = textMain;
          ctx.fillText(tStr, screenX, pinnedY);
          const tw = ctx.measureText(tStr).width;
          if (tw + valW < maxLabelW + 10) {
            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.fillStyle = textAccent;
            ctx.fillText(valStr, screenX + tw, pinnedY);
          }
          lastDrawnBottom = pinnedY + 12;
        }
      }
    }
    ctx.restore();

    updateStickyCols(cssW);
    const mmWrap = document.getElementById('minimapWrap');
    if (mmWrap) mmWrap.classList.toggle('auto-hidden', ky <= fitKy * 1.15 && kx <= fitKx * 1.25);
    drawMinimapViewport();
    document.getElementById('zoomLevel').textContent = fmtZoomLabel(ky);
  }

  function updateStickyCols(cssW) {
    const T = state.tree;
    const host = document.getElementById('stickyCols');
    const { x: tx, kx } = state.cam;
    const useShort = T.colGap * kx < 185;
    let html = '', lastRight = -999;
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

  // ---- MINIMAP ----
  const mmCanvas = document.getElementById('minimapCanvas');
  const mmCtx = mmCanvas.getContext('2d');

  function buildMinimapBase() {
    const T = state.tree;
    const mw = 240, mh = 145;
    const sx = (mw - 12) / T.width, sy = (mh - 12) / T.height;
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
        octx.fillStyle = n.color || '#38bdf8';
        octx.globalAlpha = Math.min(0.9, Math.max(0.25, rh));
        octx.fillRect(rx, oy + n.y0 * sy, rw, Math.max(0.4, rh));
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

  // ---- CAMERA HELPERS ----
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
    const w = wrap.clientWidth || 1000, h = wrap.clientHeight || 700;
    const ky = Math.max(0.06, Math.min(0.22, (h - 70) / (T.height * 0.48)));
    const kx = Math.max(0.36, Math.min(0.62, (w - 60) / (T.colGap * 2.25)));
    const target = { kx, ky, x: 18, y: 54 };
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
    const w = wrap.clientWidth || 1000, h = wrap.clientHeight || 700;
    const desiredKy = Math.max(0.06, Math.min(500000, 150 / Math.max(1e-6, node.h)));
    const desiredKx = computeKxForKy(desiredKy);
    const focusY = (node.y0 + node.y1) * 0.5;
    animateCam({
      kx: desiredKx, ky: desiredKy,
      x: Math.min(110, w * 0.12) - node.x0 * desiredKx,
      y: h * 0.48 - focusY * desiredKy,
    }, 450);
  }

  function panToColumn(colIdx) {
    const T = state.tree;
    if (!T || !T.colDefs[colIdx]) return;
    const kx = Math.max(0.48, state.cam.kx);
    animateCam({ kx, ky: state.cam.ky, x: 36 - T.colDefs[colIdx].x * kx, y: state.cam.y }, 380);
  }

  // ---- POINTER, 2-FINGER PINCH ZOOM, WHEEL & MINIMAP INTERACTIONS ----
  function initInteractions() {
    const activePointers = new Map();
    let dragging = false, moved = false, lastX = 0, lastY = 0;
    let lastPinchDist = 0, lastPinchMid = null, lastTapTime = 0;

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (state.anim) { cancelAnimationFrame(state.anim); state.anim = null; }
      if (activePointers.size === 1) {
        dragging = true; moved = false; lastX = e.clientX; lastY = e.clientY; lastPinchDist = 0;
      } else if (activePointers.size === 2) {
        dragging = false; moved = true;
        const pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        lastPinchMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
        hideTooltip();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
        if (lastPinchDist > 8 && dist > 8) {
          const factor = dist / lastPinchDist;
          const { fitKy } = getFitMetrics();
          const newKy = Math.max(fitKy * 0.92, Math.min(500000, state.cam.ky * factor));
          const newKx = computeKxForKy(newKy);
          const px = mid.x - rect.left, py = mid.y - rect.top;
          state.cam.x = px - (px - state.cam.x) * (newKx / state.cam.kx) + (mid.x - lastPinchMid.x);
          state.cam.y = py - (py - state.cam.y) * (newKy / state.cam.ky) + (mid.y - lastPinchMid.y);
          state.cam.kx = newKx; state.cam.ky = newKy;
          requestDraw();
        }
        lastPinchDist = dist; lastPinchMid = mid;
        return;
      }

      if (dragging) {
        const dx = e.clientX - lastX, dy = e.clientY - lastY;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        lastX = e.clientX; lastY = e.clientY;
        state.cam.x += dx; state.cam.y += dy;
        hideTooltip(); requestDraw();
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
      if (hit) showNodeTooltip(e, hit); else hideTooltip();
    });

    function onPointerEnd(e) {
      const wasSingle = activePointers.size === 1;
      activePointers.delete(e.pointerId);
      if (activePointers.size === 1) {
        const rem = Array.from(activePointers.values())[0];
        dragging = true; moved = true; lastX = rem.x; lastY = rem.y; lastPinchDist = 0;
        return;
      }
      if (!wasSingle && !dragging) return;
      dragging = false; lastPinchDist = 0;
      if (!moved) {
        const rect = canvas.getBoundingClientRect();
        const gx = (e.clientX - rect.left - state.cam.x) / state.cam.kx;
        const gy = (e.clientY - rect.top - state.cam.y) / state.cam.ky;
        const hit = findNodeAt(gx, gy);
        if (hit) {
          const now = Date.now();
          if (e.pointerType === 'touch' && now - lastTapTime < 320 && hit.col > 0 && hit.children.length > 0) drillIntoNode(hit);
          else selectNode(hit);
          lastTapTime = now;
        }
      }
    }
    canvas.addEventListener('pointerup', onPointerEnd);
    canvas.addEventListener('pointercancel', onPointerEnd);
    canvas.addEventListener('pointerleave', () => { if (!dragging) { state.hoveredNode = null; hideTooltip(); requestDraw(); } });

    canvas.addEventListener('dblclick', (e) => {
      const rect = canvas.getBoundingClientRect();
      const gx = (e.clientX - rect.left - state.cam.x) / state.cam.kx;
      const gy = (e.clientY - rect.top - state.cam.y) / state.cam.ky;
      const hit = findNodeAt(gx, gy);
      if (hit && hit.col > 0 && hit.children.length > 0) drillIntoNode(hit);
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (state.anim) { cancelAnimationFrame(state.anim); state.anim = null; }
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      if (e.shiftKey) { state.cam.x -= e.deltaY; requestDraw(); return; }

      const { fitKy, fitX, fitY } = getFitMetrics();
      const factor = Math.exp(-e.deltaY * 0.0020);
      const newKy = Math.max(fitKy * 0.92, Math.min(500000, state.cam.ky * factor));
      const newKx = computeKxForKy(newKy);

      let nx = mx - (mx - state.cam.x) * (newKx / state.cam.kx);
      let ny = my - (my - state.cam.y) * (newKy / state.cam.ky);
      if (e.deltaY > 0 && newKy <= fitKy * 1.45) {
        const pull = Math.min(0.38, Math.max(0.08, (fitKy * 1.45 - newKy) / (fitKy * 0.55) * 0.35));
        nx += (fitX - nx) * pull;
        ny += (fitY - ny) * pull;
      }
      state.cam.x = nx; state.cam.y = ny; state.cam.kx = newKx; state.cam.ky = newKy;
      requestDraw();
    }, { passive: false });

    let mmDrag = false;
    function panFromMinimap(e) {
      if (!state.mmMeta || !state.tree) return;
      const { sx, sy, ox, oy, mw, mh } = state.mmMeta;
      const rect = mmCanvas.getBoundingClientRect();
      const gx = ((e.clientX - rect.left) * (mw / rect.width) - ox) / sx;
      const gy = ((e.clientY - rect.top) * (mh / rect.height) - oy) / sy;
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
    root: 'Pašvaldību kopbudžets', mun: 'Pašvaldība', dept: 'Departaments / Pārvalde / Aģentūra',
    inst: 'Pašvaldības iestāde (VK)', cofog1: 'COFOG 1. līmenis', cofogLow: 'COFOG apakšfunkcija',
    ekk2: 'Izdevumu grupa (EKK2)', ekk4: 'EKK 4. līmenis', ekk5: 'EKK 5. līmenis',
    ekk7: 'EKK 7. līmenis (centu precizitāte)',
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
      ${n.col > 0 && n.children.length > 0 ? `<div class="tt-hint">Dubultklikšķini, lai izolētu šo zaru pilnā ekrānā</div>` : ''}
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
    const D = state.data;
    document.getElementById('inspKind').textContent = KIND_NAMES[node.kind] || node.kind;
    document.getElementById('inspCode').textContent = node.code ? 'Kods ' + node.code : '';
    document.getElementById('inspTitle').textContent = node.fullName || node.name;

    const body = document.getElementById('inspBody');
    body.scrollTop = 0;

    const chain = [];
    let p = node.parent;
    while (p) { chain.unshift(p); p = p.parent; }
    const pathHtml = chain.length ? `
      <div style="font-size:11px;color:var(--text-dim);line-height:1.45;background:var(--bg);padding:8px 10px;border-radius:8px;border:1px solid var(--border)">
        <span style="color:var(--text-muted);font-weight:700;text-transform:uppercase;font-size:9.5px;display:block;margin-bottom:3px">Ceļš pašvaldības budžetā</span>
        ${chain.map(a => escHtml(trunc(a.name, 42))).join(' <span style="color:var(--accent)">›</span> ')}
      </div>` : '';

    // Officials card
    let personHtml = '';
    const mName = node.munName || (state.munFilter !== 'ALL' ? state.munFilter : null);
    if (node.kind === 'root' && !mName) {
      const rInfo = getMunInfo('Rīga'), oInfo = getMunInfo('Ogres novads'), aInfo = getMunInfo('Ādažu novads');
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">3 pašvaldību politiskā un administratīvā vadība (12.2026.)</div>
          <div class="person-extra" style="margin-top:0;padding-top:0;border-top:none">
            <div><strong>Rīga:</strong> ${escHtml(rInfo.mayor2026)} (mērs) · Izpilddir.: ${escHtml(rInfo.exec2026)}</div>
            <div><strong>Ogres novads:</strong> ${escHtml(oInfo.mayor2026)} (mērs) · Izpilddir.: ${escHtml(oInfo.exec2026)}</div>
            <div><strong>Ādažu novads:</strong> ${escHtml(aInfo.mayor2026)} (mērs) · Izpilddir.: ${escHtml(aInfo.exec2026)}</div>
          </div>
        </div>`;
    } else if ((node.kind === 'mun' || node.kind === 'root') && mName) {
      const m = getMunInfo(mName);
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">Pašvaldības vadība (${escHtml(m.population)})</div>
          <div class="person-name">${escHtml(m.mayor2026)}</div>
          <div class="person-role">${escHtml(m.mayorRole)}</div>
          <div class="person-extra">
            <div><strong>Vicemēri:</strong> ${escHtml(m.viceMayors)}</div>
            <div><strong>Izpilddirektors:</strong> ${escHtml(m.exec2026)} (${escHtml(m.execRole)})</div>
            <div><strong>2025. g. izpildes periodā:</strong> ${escHtml(m.mayor2025Before)}</div>
            <div><strong>2026. g. budžeta noteikumi:</strong> ${escHtml(m.budgetLaw2026)}</div>
            <div><strong>Oficiālā vietne:</strong> <a href="${escHtml(m.url)}" target="_blank" rel="noopener" style="color:var(--accent)">${escHtml(m.url)}</a></div>
          </div>
        </div>`;
    } else if (mName) {
      const m = getMunInfo(mName);
      const deptObj = node.c1Code2 ? m.departmentsByCofog?.[node.c1Code2] : null;
      const primaryName = node.deptHead || deptObj?.head || m.mayor2026;
      const primaryRole = node.deptRole || deptObj?.role || m.mayorRole;
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">Atbildīgā amatpersona (${escHtml(m.short)})</div>
          <div class="person-name">${escHtml(primaryName)}</div>
          <div class="person-role">${escHtml(primaryRole)}</div>
          <div class="person-extra">
            <div><strong>Domes priekšsēdētājs:</strong> ${escHtml(m.mayor2026)}</div>
            <div><strong>Izpilddirektors:</strong> ${escHtml(m.exec2026)}</div>
            ${node.nmr ? `<div><strong>Iestādes NMR reģ. nr.:</strong> <span class="mono">${escHtml(node.nmr)}</span></div>` : ''}
          </div>
        </div>`;
    }

    // Monthly & 2026 Plan for Root or Municipality
    let extraStatsHtml = '';
    if (node.kind === 'root' || node.kind === 'mun') {
      const targetMuns = mName ? [mName] : ['Rīga', 'Ogres novads', 'Ādažu novads'];
      const planCents = targetMuns.reduce((acc, mn) => acc + (D.plan2026[mn] || 0), 0);
      const monthlyObj = state.year === 2025 ? D.monthly2025 : D.monthly2026;
      const months = new Array(12).fill(0);
      targetMuns.forEach(mn => {
        const arr = monthlyObj[mn];
        if (arr) for (let i = 0; i < 12; i++) months[i] += arr[i] || 0;
      });
      const maxM = Math.max(...months, 1);
      const activeMonths = state.year === 2025 ? 12 : D.meta.y2026Months;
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
            <div class="section-title"><span>2026. gada precizētais plāns (uz 30.11.2026.)</span></div>
            <div class="mono" style="font-size:15px;font-weight:700">${fmtEur(planCents)}</div>
            ${pctExec != null ? `
              <div class="stat-subrow"><span>Faktiskā izpilde (Jan–Nov 2026)</span><strong class="mono">${fmtPct(node.value, planCents)}</strong></div>
              <div class="progress-bar"><div class="progress-fill" style="width:${pctExec.toFixed(1)}%"></div></div>
            ` : `<div class="stat-subrow"><span>Starpība pret 2025. g. izpildi</span><strong class="mono">${planCents >= node.value ? '+' : ''}${fmtEur(planCents - node.value)}</strong></div>`}
          </div>`;
      }
      extraStatsHtml = `${planBlock}
        <div class="stat-card">
          <div class="section-title"><span>Ikmēneša pamatbudžeta izpilde (${state.year})</span><span class="mono">${activeMonths} mēn.</span></div>
          <svg class="sparkline-svg" viewBox="0 0 ${activeMonths * 30 + 6} 64">${bars}</svg>
        </div>`;
    }

    const canIsolate = node.col > 0 && node.children.length > 0;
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
            const pLine = getNodePersonLine(ch);
            const pct = (ch.value / Math.max(1, node.value)) * 100;
            return `
              <div class="child-row" data-cidx="${idx}">
                <div class="child-row-top">
                  <div class="child-name">${escHtml(ch.name)}</div>
                  <div class="child-val mono">${fmtEur(ch.value)}</div>
                </div>
                <div class="child-sub">
                  <span>${pLine ? escHtml(trunc(pLine, 32)) : escHtml(ch.code || '')}${ch.children.length ? ' · ' + ch.children.length + ' apakšzari' : ''}</span>
                  <span class="mono">${fmtPct(ch.value, node.value)}</span>
                </div>
                <div class="child-bar"><div style="width:${Math.max(1, pct).toFixed(1)}%;background:${ch.color || '#38bdf8'}"></div></div>
              </div>`;
          }).join('')}
          ${children.length > 120 ? `<div style="text-align:center;font-size:11px;color:var(--text-muted);padding:6px">... vēl ${children.length - 120} pozīcijas (redzamas diagrammā un CSV eksportā)</div>` : ''}
        </div>
      </div>` : `<div class="stat-card" style="font-size:12px;color:var(--text-dim)">Šī ir visdetalizētākā pieejamā Valsts kases pašvaldību izdevumu gala pozīcija (0,01 € precizitāte).</div>`;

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
          <span><strong>${fmtPct(node.value, state.totalScopeCents)}</strong> no izvēlētā kopapjoma</span>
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

    body.querySelectorAll('.child-row').forEach(el => {
      const ch = children[+el.dataset.cidx];
      el.onclick = () => { selectNode(ch); zoomToNode(ch); };
      el.ondblclick = () => { if (ch.children.length) drillIntoNode(ch); };
    });
  }

  // ---- DRILL / ISOLATE ----
  function makeRowMatcher(kind, matchKey) {
    return (row) => {
      const info = extractLevelInfo(kind, row, null);
      return info && info.matchKey === matchKey;
    };
  }

  function drillIntoNode(node) {
    const added = [];
    let cur = node;
    while (cur && cur.col > 0) {
      added.unshift({
        kind: cur.kind,
        matchKey: cur.matchKey,
        code: cur.code,
        name: cur.fullName || cur.name,
        color: cur.origColor || cur.color,
        munName: cur.munName,
        deptHead: cur.deptHead,
        deptRole: cur.deptRole,
        c1Code2: cur.c1Code2,
        matchRow: makeRowMatcher(cur.kind, cur.matchKey),
      });
      cur = cur.parent;
    }
    state.drillPath = state.drillPath.concat(added);
    rebuildAndRender(true);
  }

  function renderBreadcrumbsAndColNav() {
    const nav = document.getElementById('breadcrumbs');
    const rootCrumb = state.munFilter === 'ALL' ? 'Rīga, Ogre un Ādaži' : state.munFilter;
    let html = `<button class="crumb ${state.drillPath.length === 0 ? 'active' : ''}" data-d="0">${escHtml(rootCrumb)}</button>`;
    state.drillPath.forEach((d, idx) => {
      const isLast = idx === state.drillPath.length - 1;
      html += `<span class="crumb-sep">›</span><button class="crumb ${isLast ? 'active' : ''}" data-d="${idx + 1}" title="${escHtml(d.name)}">${escHtml(trunc(d.name, 34))}</button>`;
    });
    nav.innerHTML = html;
    nav.querySelectorAll('.crumb').forEach(btn => {
      btn.onclick = () => {
        state.drillPath = state.drillPath.slice(0, +btn.dataset.d);
        rebuildAndRender(true);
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

  // ---- GLOBAL SEARCH ----
  function initSearch() {
    const input = document.getElementById('globalSearch');
    const dd = document.getElementById('searchResults');
    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) { dd.classList.add('hidden'); return; }
      timer = setTimeout(() => runSearch(q, dd), 120);
    });
    input.addEventListener('focus', () => { if (input.value.trim().length >= 2 && dd.innerHTML) dd.classList.remove('hidden'); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.search-wrap')) dd.classList.add('hidden'); });
  }

  function runSearch(q, dd) {
    const T = state.tree;
    if (!T) return;
    const matches = [];
    for (let c = 1; c < T.cols.length; c++) {
      const arr = T.cols[c];
      for (let i = 0; i < arr.length; i++) {
        const n = arr[i];
        const person = getNodePersonLine(n);
        const hay = `${n.code || ''} ${n.name} ${n.fullName || ''} ${person} ${n.munName || ''}`.toLowerCase();
        if (hay.includes(q)) matches.push({ node: n, person });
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
            <span>${m.person ? escHtml(trunc(m.person, 36)) : ''}${m.node.munName ? ' · ' + escHtml(m.node.munName) : ''}</span>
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
    const D = state.data;
    const sumByMun = (list) => {
      const m = { 'Rīga': 0, 'Ogres novads': 0, 'Ādažu novads': 0 };
      list.forEach(r => { m[D.municipalities[r[0]][0]] += r[9]; });
      return m;
    };
    const net25 = sumByMun(state.netLeaves2025);
    const y26 = { 'Rīga': 0, 'Ogres novads': 0, 'Ādažu novads': 0 };
    D.ekk2026.forEach(r => { y26[D.municipalities[r[0]][0]] += r[6]; });

    const sources = [
      {
        primary: true,
        title: '1. Valsts kase — Pašvaldību gada pārskatu auditētie izdevumi 2025 (PB + ZD)',
        desc: 'Pilnākais publiskais pašvaldību izdevumu avots Latvijā: satur katras pašvaldības iestādes un aģentūras izdevumus sadalījumā pa 51 COFOG apakšfunkciju un 146 EKK 7. līmeņa kodiem (2025_2_pb_pasv_ad.xlsx un 2025_2_zd_pasv_ad.xlsx).',
        pills: ['XLSX / data.gov.lv', 'Atjaunots: 03.11.2026.', 'NETO = 0,00 € precizitāte'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-un-pasvaldibu-budzetu-izpildes-gada-parskata-dati',
      },
      {
        primary: true,
        title: '2. Valsts kase — Pašvaldību budžeta izpilde pa mēnešiem un EKK (2025–2026)',
        desc: 'Ikmēneša operatīvie dati pa 7 līmeņu ekonomiskās klasifikācijas kodiem (EKK) līdz 2026. gada novembrim (pasv_ekk_2025_2026.xlsx).',
        pills: ['XLSX / data.gov.lv', 'Atjaunots: 16.12.2026.', '2026 Jan–Nov'],
        url: 'https://data.gov.lv/dati/lv/dataset/pasvaldibu-budzeta-izpilde-pa-menesa-un-ekonomiskas-klasifikacijas-kodiem',
      },
      {
        primary: true,
        title: '3. Valsts kase — Pašvaldību izpilde un 2026. gada plāns pa COFOG funkcijām',
        desc: 'Satur ikmēneša 2026. gada izpildi pa funkcionālajām kategorijām (COFOG) un jaunākos 2026. gada precizētos budžeta plānus uz 30.11.2026.',
        pills: ['XLSX / data.gov.lv', 'Plāns uz 30.11.2026.'],
        url: 'https://data.gov.lv/dati/lv/dataset/pasvaldibu-budzeta-izpilde-pa-funkcionalajam-kategorijam',
      },
      {
        title: '4. Rīgas valstspilsētas pašvaldība (riga.lv & likumi.lv)',
        desc: 'Rīgas domes saistošie noteikumi Nr. RD-26-29-sn „Par Rīgas valstspilsētas pašvaldības 2026. gada budžetu”, departamentu struktūra un amatpersonas.',
        pills: ['riga.lv', 'RD-26-29-sn'],
        url: 'https://www.riga.lv/lv/budzets',
      },
      {
        title: '5. Ogres novada pašvaldība (ogresnovads.lv & likumi.lv)',
        desc: 'Ogres novada domes saistošie noteikumi Nr. 1/2026 un grozījumi Nr. 24/2026 par 2026. gada budžetu, pašvaldības aģentūru („Ogres komunikācijas”, „Rosme”, „Zilie kalni”) un iestāžu pārskati.',
        pills: ['ogresnovads.lv', 'SN Nr. 1/2026 & 24/2026'],
        url: 'https://www.ogresnovads.lv/lv/budzets',
      },
      {
        title: '6. Ādažu novada pašvaldība (adazunovads.lv & likumi.lv)',
        desc: 'Ādažu novada domes saistošie noteikumi Nr. 1/2026 (un grozījumi Nr. 7, 30, 37/2026) par 2026. gada budžetu, kā arī PA „Carnikavas komunālserviss” pārskati.',
        pills: ['adazunovads.lv', 'SN Nr. 1/2026'],
        url: 'https://www.adazunovads.lv/lv/budzets',
      },
    ];

    document.getElementById('sourcesModalBody').innerHTML = `
      <div class="stat-card" style="border-color:rgba(34,197,94,0.4)">
        <div class="section-title"><span>Pašvaldību budžeta centu precizitātes pārbaude (NETO konsolidētais kopbudžets)</span></div>
        <p style="font-size:12px;color:var(--text-dim);line-height:1.6">
          • <strong>Rīga:</strong> 2025 (PB+ZD) = <strong class="mono" style="color:var(--accent)">${fmtEur(net25['Rīga'])}</strong> · 2026 Jan–Nov = <strong class="mono">${fmtEur(y26['Rīga'])}</strong> · 2026 Plāns = <strong class="mono">${fmtEur(D.plan2026['Rīga'])}</strong><br/>
          • <strong>Ogres novads:</strong> 2025 (PB+ZD) = <strong class="mono" style="color:var(--accent)">${fmtEur(net25['Ogres novads'])}</strong> · 2026 Jan–Nov = <strong class="mono">${fmtEur(y26['Ogres novads'])}</strong> · 2026 Plāns = <strong class="mono">${fmtEur(D.plan2026['Ogres novads'])}</strong><br/>
          • <strong>Ādažu novads:</strong> 2025 (PB+ZD) = <strong class="mono" style="color:var(--accent)">${fmtEur(net25['Ādažu novads'])}</strong> · 2026 Jan–Nov = <strong class="mono">${fmtEur(y26['Ādažu novads'])}</strong> · 2026 Plāns = <strong class="mono">${fmtEur(D.plan2026['Ādažu novads'])}</strong><br/>
          <span style="font-size:11px;color:var(--text-muted)">NETO režīmā iekšējie transferti (EKK 7230) no domes tās pašvaldības aģentūrām tiek automātiski konsolidēti pret Valsts kases konsolidācijas ierakstiem (starpība = 0,00 €), pilnībā saglabājot aģentūru reālos tēriņus.</span>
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

  function renderOfficialsModal() {
    const D = state.data;
    const muns = ['Rīga', 'Ogres novads', 'Ādažu novads'];
    const sums25 = { 'Rīga': 0, 'Ogres novads': 0, 'Ādažu novads': 0 };
    state.netLeaves2025.forEach(r => { sums25[D.municipalities[r[0]][0]] += r[9]; });

    // Agency sums
    const agSums = new Map();
    state.netLeaves2025.forEach(r => {
      const iName = D.institutions[r[1]][0];
      if (state.officials.agencies[iName]) {
        agSums.set(iName, (agSums.get(iName) || 0) + r[9]);
      }
    });

    const deptRows = [];
    muns.forEach(mn => {
      const mInfo = getMunInfo(mn);
      Object.entries(mInfo.departmentsByCofog || {}).forEach(([c2, d]) => {
        deptRows.push({ mun: mn, color: mInfo.color, cofog: c2, dept: d.dept, head: d.head, role: d.role });
      });
    });

    document.getElementById('officialsModalBody').innerHTML = `
      <div class="stat-card">
        <p style="font-size:12px;color:var(--text-dim);line-height:1.5">
          ${escHtml(state.officials.metadata.note)}<br/>
          Klikšķini uz jebkuras pašvaldības rindas, lai uzreiz atvērtu tikai tās pilno Sankija diagrammu!
        </p>
      </div>
      <div class="section-title"><span>Pašvaldību vadība (Rīga, Ogres novads, Ādažu novads)</span></div>
      <table class="dir-table">
        <thead>
          <tr><th>Pašvaldība</th><th>Domes priekšsēdētājs (12.2026.)</th><th>Izpilddirektors un vicemēri</th><th>2025. g. priekšsēdētājs</th><th style="text-align:right">2025 NETO</th></tr>
        </thead>
        <tbody>
          ${muns.map(mn => {
            const m = getMunInfo(mn);
            return `
              <tr class="dir-click" data-pick-mun="${escHtml(mn)}">
                <td><span class="dir-dot" style="background:${m.color}"></span><strong>${escHtml(m.fullName)}</strong><br/><span style="font-size:10.5px;color:var(--text-muted)">${escHtml(m.population)} · ATVK ${escHtml(m.atvk)}</span></td>
                <td><strong>${escHtml(m.mayor2026)}</strong><br/><span style="font-size:10.5px;color:var(--text-dim)">${escHtml(m.mayorRole)}</span></td>
                <td><strong>${escHtml(m.exec2026)}</strong><br/><span style="font-size:10.5px;color:var(--text-muted)">Vicemēri: ${escHtml(m.viceMayors)}</span></td>
                <td style="color:var(--text-dim)">${escHtml(m.mayor2025Before)}</td>
                <td class="mono" style="text-align:right;font-weight:700;color:var(--accent);white-space:nowrap">${fmtEur(sums25[mn])}</td>
              </tr>`;
          }).join('')}
        </tbody>
      </table>

      <div class="section-title" style="margin-top:12px"><span>Pašvaldību aģentūras un atsevišķās iestādes (VK gada pārskats)</span></div>
      <table class="dir-table">
        <thead><tr><th>Iestāde / Pašvaldības aģentūra</th><th>Vadītājs (12.2026.)</th><th style="text-align:right">2025 izdevumi</th></tr></thead>
        <tbody>
          ${Object.entries(state.officials.agencies).map(([name, info]) => `
            <tr>
              <td><strong>${escHtml(name)}</strong></td>
              <td><strong>${escHtml(info.head)}</strong><br/><span style="font-size:10.5px;color:var(--text-dim)">${escHtml(info.role)}</span></td>
              <td class="mono" style="text-align:right;font-weight:700;color:var(--accent);white-space:nowrap">${fmtEur(agSums.get(name) || 0)}</td>
            </tr>`).join('')}
        </tbody>
      </table>

      <div class="section-title" style="margin-top:12px"><span>Departamenti un nozaru pārvaldes pēc COFOG funkcijām</span></div>
      <table class="dir-table">
        <thead><tr><th>Pašvaldība</th><th>COFOG</th><th>Departaments / pārvalde</th><th>Atbildīgā vadība</th></tr></thead>
        <tbody>
          ${deptRows.map(r => `
            <tr class="dir-click" data-pick-mun="${escHtml(r.mun)}">
              <td><span class="dir-dot" style="background:${r.color}"></span><strong>${escHtml(r.mun)}</strong></td>
              <td class="mono">${escHtml(r.cofog)}.000</td>
              <td>${escHtml(r.dept)}</td>
              <td><strong>${escHtml(r.head)}</strong><br/><span style="font-size:10.5px;color:var(--text-dim)">${escHtml(r.role)}</span></td>
            </tr>`).join('')}
        </tbody>
      </table>
    `;

    document.querySelectorAll('[data-pick-mun]').forEach(tr => {
      tr.onclick = () => {
        document.getElementById('officialsModal').classList.add('hidden');
        setMunicipality(tr.dataset.pickMun);
      };
    });
  }

  // ---- CSV EXPORT ----
  function exportCurrentCsv() {
    const T = state.tree;
    if (!T) return;
    const headers = T.colDefs.map(c => c.label).concat(['Atbildīgā amatpersona', 'Summa (EUR)']);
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
    a.download = `pasvaldibas_${state.munFilter === 'ALL' ? 'riga_ogre_adazi' : state.munFilter.toLowerCase().replace(/\s+/g, '_')}_${state.year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function updateViewModeOptions() {
    const sel = document.getElementById('viewMode');
    if (state.year === 2025) {
      sel.options[0].textContent = 'Pilnais koks (Dep./Aģ. → COFOG → EKK7)';
      sel.options[1].textContent = 'Juridiskās iestādes (VK → COFOG → EKK7)';
      sel.options[2].textContent = 'Izdevumu veidi (EKK2–7 → COFOG)';
    } else {
      sel.options[0].textContent = '2026 EKK izpilde (Pašv. → EKK2–7)';
      sel.options[1].textContent = '2026 COFOG izpilde (Dep. → COFOG)';
      sel.options[2].textContent = '2026 Izdevumu veidi (EKK2–7 → Pašv.)';
    }
  }

  function setMunicipality(mun) {
    state.munFilter = mun;
    state.drillPath = [];
    document.querySelectorAll('#munToggle .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mun === mun));
    rebuildAndRender(true);
  }

  // ---- CUT BAND EXPLANATION INSPECTOR (NEKAVĒJOTIES 1/100 & GRIEZT VISPIRMS 2-30/100) ----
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

    const summaryExplain = isUrgent
      ? 'Šīs ir viszemākās prioritātes pozīcijas (1/100): līgumsodi un sankcijas, prēmijas/naudas balvas administrācijā, tiešas dotācijas sporta/atpūtas komersantiem un biedrībām, kā arī komandējumi un citi pārvaldes liekie tēriņi. Tās nekādi neietekmē iedzīvotāju drošību, skolas, bērnudārzus, sociālo palīdzību vai komunālos pakalpojumus — bez šiem izdevumiem pašvaldība var iztikt uzreiz un bez zaudējumiem pamatfunkcijās.'
      : 'Šajā grupā (1–30/100, ieskaitot Nekavējoties 1/100) ir neobligāti vai atliekami pašvaldības izdevumi: līgumsodi, prēmijas, komandējumi, reprezentācija un pasākumi, tūrisma un mediju reklāma, kultūras un sporta pasākumu dotācijas, konsultācijas, biroja inventāra atjaunošana, pārvaldes aparāta izmaksas un jaunas būvniecības projekti, kas nav kritiski šodienai. Bez tiem var iztikt, jo pilsētas un novada pamatdzīve (ūdens, siltums, policija, skolas, sociālais tīkls) turpina darboties, kamēr ekstras var segt dalības maksas, biļetes vai atlikt uz labākiem gadiem.';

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

      <div class="stat-card" style="font-size:11.5px;color:var(--text-dim);line-height:1.52">
        <div class="section-title" style="margin-bottom:5px"><span>Kāpēc griezt vispirms un kāpēc bez tā var iztikt</span></div>
        ${escHtml(summaryExplain)}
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
          while (p && p.col > 0) { ancestors.unshift(trunc(p.shortName || p.name, 26)); p = p.parent; }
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
  function rebuildAndRender(resetCamera = true) {
    const tree = buildTree();
    state.tree = tree;
    state.hoveredNode = null;

    document.getElementById('kpiTotal').textContent = fmtEur(tree.root.value);
    document.getElementById('kpiCounts').textContent = `${tree.totalNodes.toLocaleString('lv-LV')} mezgli · ${tree.totalLeaves.toLocaleString('lv-LV')} gala zari`;
    document.getElementById('minimapNodes').textContent = `${tree.cols.length} kol. · ${tree.totalLeaves.toLocaleString('lv-LV')} zari`;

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
    document.getElementById('loader').classList.add('hidden');
  }

  // ---- UI BINDINGS ----
  function bindControls() {
    document.querySelectorAll('#munToggle .seg-btn').forEach(btn => {
      btn.onclick = () => setMunicipality(btn.dataset.mun);
    });

    document.querySelectorAll('#yearToggle .seg-btn').forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll('#yearToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.year = +btn.dataset.year;
        state.drillPath = [];
        updateViewModeOptions();
        rebuildAndRender(true);
      };
    });

    document.querySelectorAll('#depthToggle .seg-btn').forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll('#depthToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.depth = +btn.dataset.depth;
        rebuildAndRender(true);
      };
    });

    document.querySelectorAll('#consToggle .seg-btn').forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll('#consToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.cons = btn.dataset.cons;
        rebuildAndRender(false);
      };
    });

    document.getElementById('viewMode').onchange = (e) => {
      state.viewMode = e.target.value;
      state.drillPath = [];
      rebuildAndRender(true);
    };

    document.getElementById('btypeFilter').onchange = (e) => {
      state.btype = e.target.value;
      rebuildAndRender(true);
    };

    const btnCut = document.getElementById('btnCutScenario');
    if (btnCut) {
      btnCut.onclick = () => {
        state.cutScenario = !state.cutScenario;
        state.cutTierFilter = null;
        rebuildAndRender(false);
      };
    }

    const btnUrg = document.getElementById('btnUrgentCuts');
    if (btnUrg) {
      btnUrg.onclick = () => {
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
            rebuildAndRender(false);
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

    document.getElementById('zoomIn').onclick = () => {
      const wrap = document.getElementById('stageWrap');
      const cx = wrap.clientWidth * 0.5, cy = wrap.clientHeight * 0.5;
      const newKy = Math.min(500000, state.cam.ky * 2.0);
      const newKx = computeKxForKy(newKy);
      animateCam({ kx: newKx, ky: newKy, x: cx - (cx - state.cam.x) * (newKx / state.cam.kx), y: cy - (cy - state.cam.y) * (newKy / state.cam.ky) }, 240);
    };
    document.getElementById('zoomOut').onclick = () => {
      const { fitKx, fitKy, fitX, fitY } = getFitMetrics();
      const wrap = document.getElementById('stageWrap');
      const cx = wrap.clientWidth * 0.5, cy = wrap.clientHeight * 0.5;
      const newKy = Math.max(fitKy, state.cam.ky / 2.0);
      if (newKy <= fitKy * 1.12) { animateCam({ kx: fitKx, ky: fitKy, x: fitX, y: fitY }, 280); return; }
      const newKx = computeKxForKy(newKy);
      animateCam({ kx: newKx, ky: newKy, x: cx - (cx - state.cam.x) * (newKx / state.cam.kx), y: cy - (cy - state.cam.y) * (newKy / state.cam.ky) }, 240);
    };
    document.getElementById('zoomFit').onclick = () => setFitAllCam(true);
    document.getElementById('zoomReadable').onclick = () => setReadableStartCam(true);
    document.getElementById('toggleNames').onclick = function () { state.showNames = !state.showNames; this.classList.toggle('active', state.showNames); requestDraw(); };
    document.getElementById('btnExportCsv').onclick = exportCurrentCsv;
    document.getElementById('closeHint').onclick = () => document.getElementById('canvasHint').classList.add('hidden');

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
        requestAnimationFrame(() => { if (wasPanorama) setFitAllCam(false); else drawCanvas(); });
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
    document.getElementById('btnSources').onclick = () => { renderSourcesModal(); document.getElementById('sourcesModal').classList.remove('hidden'); };
    document.getElementById('btnOfficials').onclick = () => { renderOfficialsModal(); document.getElementById('officialsModal').classList.remove('hidden'); };
    document.querySelectorAll('.modal-close, .modal-backdrop').forEach(el => {
      el.onclick = () => document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden')); });
    window.addEventListener('resize', () => requestDraw());
  }

  async function boot() {
    try {
      const [dataResp, offResp] = await Promise.all([
        fetch('data/pasv_data.json'),
        fetch('data/officials_pasv.json'),
      ]);
      state.data = await dataResp.json();
      state.officials = await offResp.json();

      const prepared = prepare2025Leaves(state.data.leaves2025, state.data.institutions);
      state.netLeaves2025 = prepared.neto;
      state.brutoLeaves2025 = prepared.bruto;

      state.data.ekk4.forEach((_, i) => { state.ekk4Colors[i] = PALETTE_EKK[i % PALETTE_EKK.length]; });
      state.data.cofog1.forEach((_, i) => { state.cofogColors[i] = PALETTE_COFOG[i % PALETTE_COFOG.length]; });

      initInteractions();
      bindControls();
      initSearch();
      updateViewModeOptions();
      rebuildAndRender(true);
    } catch (err) {
      document.getElementById('loader').innerHTML = `<p style="color:#ef4444;max-width:460px;text-align:center">Neizdevās ielādēt pašvaldību datus: ${escHtml(err.message)}</p>`;
      console.error(err);
    }
  }

  boot();
})();
