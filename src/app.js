'use strict';

const TAURI = window.__TAURI__ && window.__TAURI__.core;
const S = { page: 'home', scan: null, scanErr: null, tw: null, sel: new Set(), busy: false, busyText: '', tab: 'ram', info: null };
const C = { info: null, err: null, scores: null, mode: 'auto', irq: null, busy: '', exes: 'cs2.exe' };

// ---------- backend ----------
async function call(cmd, args) {
  if (TAURI) {
    const raw = await TAURI.invoke(cmd, args || {});
    return JSON.parse(raw);
  }
  // browser preview without Tauri: sample data
  await new Promise((r) => setTimeout(r, 400));
  if (cmd === 'scan') return { cpu: 'AMD Ryzen 5 7500F 6-Core Processor', cores: 6, threads: 12, ccds: [{ l3mb: 32, cores: 6 }], hybrid: false, x3d: false,
    gpu: 'NVIDIA GeForce RTX 4070 SUPER', gpuDriver: '32.0.15.9144', nvDriver: '591.44', vramMB: 12282, rebar: true, hz: 240, resX: 1920, resY: 1080,
    ramSticks: 2, ramGB: 32, ramPart: 'F5-6000J3038F16G', ramMaker: 'G Skill Intl', ramSpeed: 6000, ramType: 'DDR5', board: 'ASUS TUF GAMING B650-PLUS', biosVer: '3024', biosDate: '2025-08-14',
    build: 26200, winVer: '25H2', edition: 'Professional', winName: 'Windows 11', vbs: true, hags: true, gameMode: true, gameDvr: true, mouseAccel: true, powerPlan: 'Сбалансированная',
    processes: 162, svchost: 78, services: 121, ramUsedGB: 3.1, cFreeGB: 240, cFreePct: 52, amdChipset: '6.10.17.152', amdPpm: true, amdVcache: false, pcName: 'ARTEM-PC',
    monitors: [{ name: 'XL2546K', w: 1920, h: 1080, hz: 240, primary: true }, { name: 'LG 24MK430H', w: 1920, h: 1080, hz: 60, primary: false }] };
  if (cmd === 'tweaks' && args.action === 'cores-info') return { applied: [], regCount: 0, extra: { hybrid: false, ccds: [{ l3mb: 32 }], cores: [0, 1, 2, 3, 4, 5].map((i) => ({ index: i, logical: [2 * i, 2 * i + 1], ccd: 0, kind: '' })) } };
  if (cmd === 'tweaks' && args.action === 'cores-bench') { await new Promise((r) => setTimeout(r, 1500)); return { applied: [], regCount: 0, extra: { scores: [512.4, 507.8, 504.1, 510.2, 496.6, 502.3] } }; }
  return { ok: (args && args.ids) || [], applied: [], regCount: 0, tasks: 0, power: null, logs: [] };
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 3200);
}
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (p, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

// ---------- analysis ----------
function checks(s) {
  const list = [];
  const add = (ok, level, title, text, fix) => list.push({ ok, level: ok ? 'ok' : level, title, text, fix });
  const ryzen = /Ryzen/i.test(s.cpu);
  const nv = /RTX\s*(\d)(\d)(\d)0/i.exec(s.gpu || '');
  const ddr5 = s.ramType === 'DDR5';
  add(!(ddr5 ? s.ramSpeed <= 4800 : s.ramSpeed <= 2666), 'bad', 'EXPO / XMP', `Память работает на ${s.ramSpeed} MT/s.`, 'Включи EXPO (AMD) или XMP (Intel) в BIOS. Самый большой бесплатный прирост.');
  add(!s.vbs, 'warn', 'Изоляция ядра (VBS)', s.vbs ? 'Включена, отнимает несколько процентов FPS.' : 'Выключена.', 'Выключается во вкладке Windows.');
  add(/Frametime|Ultimate|Максимальн|Высок|High/i.test(s.powerPlan || ''), 'warn', 'План питания', s.powerPlan || 'неизвестно', 'Поставь план Frametime во вкладке Windows.');
  add(!s.gameDvr, 'warn', 'Game DVR', s.gameDvr ? 'Фоновая запись включена.' : 'Выключен.', 'Выключается во вкладке Windows.');
  add(!s.mouseAccel, 'warn', 'Акселерация мыши', s.mouseAccel ? 'Включена.' : 'Выключена.', 'Для шутеров выключить, вкладка Windows.');
  add(s.processes <= 100, 'info', 'Фоновые процессы', `${s.processes} процессов, svchost: ${s.svchost}.`, 'Вкладка Windows → фоновые процессы, цель около 70.');
  if (s.rebar !== null && s.rebar !== undefined) add(s.rebar, 'warn', 'Resizable BAR', s.rebar ? 'Включён.' : 'Выключен.', 'BIOS: CSM выкл, Above 4G Decoding вкл, Re-Size BAR вкл.');
  const mons = (s.monitors && s.monitors.length) ? s.monitors : (s.hz ? [{ name: 'Монитор', w: s.resX, h: s.resY, hz: s.hz, primary: true }] : []);
  const slow = mons.filter((m) => m.hz <= 60);
  if (mons.length) add(!slow.length, 'warn', mons.length > 1 ? `Мониторы (${mons.length})` : 'Частота монитора', mons.map((m) => `${m.name || 'Монитор'}: ${m.w}×${m.h}, ${m.hz} Гц${m.primary ? ' (основной)' : ''}`).join('; ') + '.', slow.length ? 'Если монитор умеет больше 60 Гц: Параметры → Дисплей → Расширенные параметры дисплея → частота обновления. Второй монитор на 60 Гц не страшен.' : '');
  if (ryzen) add(!!s.amdChipset, 'bad', 'Драйвер чипсета AMD', s.amdChipset ? `Версия ${s.amdChipset}.` : 'Не найден.', 'Скачай AMD Chipset Software с amd.com.');
  if (s.x3d) add(!!s.amdVcache, 'bad', '3D V-Cache Optimizer', s.amdVcache ? 'Есть.' : 'Нет драйвера, игра может уйти не на тот чиплет.', 'Переустанови драйвер чипсета AMD или используй вкладку Ядра.');
  if (nv && +(nv[1] + nv[2]) >= 40) add(!!s.hags, 'info', 'HAGS', s.hags ? 'Включён.' : 'Выключен.', 'Нужен для Frame Generation. Вкладка Windows.');
  if (s.cFreePct) add(s.cFreePct >= 15, 'warn', 'Место на диске C', `Свободно ${s.cFreeGB} ГБ (${s.cFreePct}%).`, 'Оставь хотя бы 15-20% свободного места.');
  return list;
}
function score(list) { return list.length ? Math.round(100 * list.filter((c) => c.ok).length / list.length) : 0; }
function topoText(s) {
  if (s.hybrid) return `Intel: ${s.pCores || '?'} P-ядер + ${s.cores - (s.pCores || 0)} E-ядер`;
  if (s.ccds && s.ccds.length > 1) return `${s.ccds.length} чиплета${s.x3d ? ', один с 3D V-Cache' : ''}`;
  if (s.ccds && s.ccds.length === 1) return `Один чиплет, L3 ${s.ccds[0].l3mb} МБ`;
  return '';
}

// ---------- views ----------
function viewHome() {
  if (!S.scan) {
    return S.scanErr
      ? `<div class="glass soon"><h2>Не удалось прочитать железо</h2><p class="muted small">${esc(S.scanErr)}</p><button class="btn" data-act="rescan">Попробовать ещё раз</button></div>`
      : `<div class="glass soon" style="display:flex;flex-direction:column;align-items:center;gap:14px"><div class="spinner"></div><div class="muted">Читаю железо и настройки Windows…</div></div>`;
  }
  const s = S.scan; const list = checks(s); const sc = score(list);
  const left = list.filter((c) => !c.ok);
  const dash = Math.round(452 * sc / 100);
  const applied = S.tw ? S.tw.applied.length : 0;
  const steps = [
    ['Драйверы', !(/Ryzen/i.test(s.cpu) && !s.amdChipset), 'home'],
    ['Замер FPS', false, 'bench'],
    ['Windows', applied > 0, 'windows'],
    ['Память', false, 'tuning', true],
    ['Процессор', false, 'tuning', true],
    ['Ядра', false, 'cores']
  ];
  const nextIdx = steps.findIndex((x) => !x[1] && !x[3]);
  return `
  <section class="glass hero">
    <div class="ring">
      <svg width="168" height="168" viewBox="0 0 168 168" role="img" aria-label="ПК настроен на ${sc} процентов"><circle cx="84" cy="84" r="72" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="14"/><circle cx="84" cy="84" r="72" fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" stroke-dasharray="${dash} 453" transform="rotate(-90 84 84)" style="filter:drop-shadow(0 0 10px rgba(255,255,255,.45))"/></svg>
      <div class="val mono">${sc}<span style="font-size:22px">%</span></div>
    </div>
    <div style="flex:1 1 320px;min-width:0">
      <div class="muted small" style="margin-bottom:8px">${esc(s.pcName)} · ${esc(s.cpu.replace(/ \d+-Core Processor/, ''))} · ${esc((s.gpu || '').replace('NVIDIA GeForce ', ''))}</div>
      <h1>ПК настроен на ${sc}%</h1>
      <p class="lead" style="margin-bottom:22px">${left.length ? `Осталось ${left.length} ${plural(left.length, 'пункт', 'пункта', 'пунктов')}. Главное ниже, всё что меняет Frametime, откатывается одной кнопкой.` : 'Всё, что Frametime умеет проверить, в порядке.'}</p>
      <div style="display:flex;flex-wrap:wrap;gap:10px"><button class="btn primary" data-go="windows">Оптимизировать</button><button class="btn" data-act="rescan">Пересканировать</button></div>
    </div>
  </section>
  <section class="glass card">
    <div style="display:flex;justify-content:space-between;margin-bottom:16px"><h2>Путь настройки</h2><span class="muted small">${steps.filter((x) => x[1]).length} из ${steps.length} готово</span></div>
    <div class="steps">${steps.map((x, i) => `<a class="step ${x[1] ? 'done' : i === nextIdx ? 'next' : x[3] ? 'manual' : ''}" data-go="${x[2]}"><div class="sdot mono">${x[1] ? '✓' : i + 1}</div><div style="font-size:14px;font-weight:600;margin-top:12px">${x[0]}</div><div class="muted small" style="margin-top:3px">${x[1] ? 'готово' : x[3] ? 'руками в BIOS' : 'одной кнопкой'}</div></a>`).join('')}</div>
  </section>
  ${left.length ? `<section class="glass card"><h2 style="margin-bottom:14px">Что поправить</h2><div style="display:flex;flex-direction:column;gap:10px">${left.map((c) => `<div class="rec"><span class="lvl ${c.level}"></span><div><div class="t">${esc(c.title)}</div><div class="d">${esc(c.text)} ${esc(c.fix)}</div></div></div>`).join('')}</div></section>` : ''}
  <section class="grid3">
    <div class="glass tile"><div class="muted small">Фоновые процессы</div><div style="display:flex;align-items:baseline;gap:10px;margin-top:10px"><span class="big mono">${s.processes}</span><span class="muted">→ ~70</span></div><div class="muted small" style="margin-top:6px">svchost: ${s.svchost} · служб: ${s.services}</div></div>
    <div class="glass tile"><div class="muted small">Занято памяти</div><div style="display:flex;align-items:baseline;gap:10px;margin-top:10px"><span class="big mono">${s.ramUsedGB}</span><span class="muted">из ${s.ramGB} ГБ</span></div><div class="muted small" style="margin-top:6px">${esc(s.ramType)}-${s.ramSpeed}, ${s.ramSticks} шт</div></div>
    <div class="glass tile"><div class="muted small">Изменений Frametime</div><div style="display:flex;align-items:baseline;gap:10px;margin-top:10px"><span class="big mono">${S.tw ? S.tw.regCount : 0}</span><span class="muted">в бэкапе</span></div><div class="muted small" style="margin-top:6px">C:\\Frametime\\state.json</div></div>
  </section>
  <section class="glass hw">
    <span><b>CPU</b>${esc(s.cpu.replace(/ \d+-Core Processor/, ''))} · ${s.cores}/${s.threads} · ${esc(topoText(s))}</span>
    <span><b>GPU</b>${esc((s.gpu || '').replace('NVIDIA GeForce ', ''))}${s.rebar ? ' · ReBAR' : ''}${s.nvDriver ? ' · ' + esc(s.nvDriver) : ''}</span>
    <span><b>RAM</b>${s.ramGB} ГБ ${esc(s.ramType)}-${s.ramSpeed} · ${esc(s.ramPart)}</span>
    <span><b>Плата</b>${esc(s.board)} · BIOS ${esc(s.biosVer)}</span>
    ${((s.monitors && s.monitors.length) ? s.monitors : [{ name: '', w: s.resX, h: s.resY, hz: s.hz }]).map((m, i) => `<span><b>${i ? 'Экран ' + (i + 1) : 'Экран'}</b>${esc(m.name ? m.name + ' · ' : '')}${m.w}×${m.h} · ${m.hz} Гц</span>`).join('')}
    <span><b>ОС</b>${esc(s.winName)} ${esc(s.winVer || '')} · ${s.build}</span>
  </section>`;
}
function plural(n, a, b, c) { const m = n % 10, h = n % 100; if (m === 1 && h !== 11) return a; if (m >= 2 && m <= 4 && (h < 10 || h >= 20)) return b; return c; }

function swRow(x) {
  const applied = S.tw && S.tw.applied.includes(x.id);
  const on = applied || S.sel.has(x.id);
  return `<div class="tw"><div style="flex:1;min-width:0"><div class="t">${esc(x.t)}${applied ? '<span class="tag">применено</span>' : ''}</div>${x.d ? `<div class="d">${esc(x.d)}</div>` : ''}</div>
    <button class="sw ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(x.t)}" data-sw="${x.id}" ${applied || S.busy ? 'disabled' : ''}><span></span></button></div>`;
}
function viewWindows() {
  const n = S.sel.size;
  return `
  <header class="head"><h1>Windows</h1><p class="lead">Твики реестра и фоновые службы. Перед первым изменением создаётся точка восстановления, и каждое старое значение сохраняется, так что всё возвращается во вкладке «Откат».</p></header>
  ${rebootBanner()}
  <div class="row">
    <section class="glass card" style="flex:1 1 420px;min-width:0;padding-bottom:10px"><h2>Твики</h2>${TWEAKS.map(swRow).join('')}</section>
    <section class="glass card" style="flex:1 1 420px;min-width:0;padding-bottom:10px"><h2>Фоновые процессы</h2>${BG.map(swRow).join('')}</section>
  </div>
  <div class="glass bar"><span style="display:flex;align-items:center;gap:12px">${S.busy ? `<span class="spinner" style="width:20px;height:20px;border-width:2px"></span>${esc(S.busyText)}` : n ? `Отмечено: <b class="mono">${n}</b>. После применения нужна перезагрузка.` : 'Отметь, что применить.'}</span>
    <div style="display:flex;gap:10px"><button class="btn" data-act="recommended" ${S.busy ? 'disabled' : ''}>Отметить рекомендуемое</button><button class="btn primary" data-act="apply" ${!n || S.busy ? 'disabled' : ''}>${S.busy ? 'Применяю…' : 'Применить'}</button></div></div>`;
}

function viewRollback() {
  const t = S.tw || { regCount: 0, tasks: 0, applied: [] };
  return `
  <header class="head"><h1>Откат</h1><p class="lead">Frametime помнит старое значение каждой настройки, которую менял. Вернуть можно всё одной кнопкой, а точка восстановления Windows откатывает вообще всё.</p></header>
  <section class="glass card" style="display:flex;flex-wrap:wrap;align-items:center;gap:28px">
    <div class="grid3" style="flex:1 1 420px">
      <div><div class="muted small">Значений реестра</div><div class="big mono" style="margin-top:8px">${t.regCount}</div></div>
      <div><div class="muted small">Применено пунктов</div><div class="big mono" style="margin-top:8px">${t.applied.length}</div></div>
      <div><div class="muted small">Задач планировщика</div><div class="big mono" style="margin-top:8px">${t.tasks}</div></div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:10px"><button class="btn primary" data-act="revert" ${!t.regCount || S.busy ? 'disabled' : ''}>${S.busy ? 'Откатываю…' : 'Откатить всё'}</button></div>
  </section>
  ${t.applied.length ? `<section class="glass card"><h2 style="margin-bottom:10px">Что применено</h2>${t.applied.map((id) => { const x = TWEAKS.concat(BG).find((y) => y.id === id); return `<div class="tw"><div class="t">${esc(x ? x.t : id)}</div></div>`; }).join('')}</section>` : ''}`;
}

const RAM = [['tCL', '30'], ['tRCD', '36'], ['tRP', '36'], ['tRAS', '30'], ['tREFI', '65535'], ['tRFC', '500'], ['tRC', '66'], ['tWR', '48']];
function viewTuning() {
  const tabs = [['ram', 'Память', 'Тайминги, FCLK, напряжения', '<rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 7v10M10 7v10M14 7v10M18 7v10"/>'],
    ['cpu', 'Процессор', 'PBO и Curve Optimizer', '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'],
    ['gpu', 'Видеокарта', 'Андервольт и память', '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="9" cy="12" r="3"/><path d="M15 10h4M15 14h4"/>']];
  const def = { ram: 'tCL', cpu: 'co', gpu: 'curve' };
  const info = GLOSS[S.info] || GLOSS[def[S.tab]];
  const ask = (k, inner, cls) => `<button class="${cls || 'tbox'}" data-info="${k}">${inner}</button>`;
  let body = '';
  if (S.tab === 'ram') {
    body = `<section class="glass card"><h2 style="margin-bottom:6px">Стартовые тайминги для SK Hynix 6000</h2><p class="muted small" style="margin:0 0 16px">Проверь чип в HWiNFO. Для Samsung эти значения не ставить. Пошаговый подбор с автотестами появится в следующей версии.</p>
      <div class="timings">${RAM.map(([k, v]) => ask(k, `<div class="n">${k}</div><div class="v mono">${v}</div>`)).join('')}</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;align-items:center"><span class="muted small">Ещё:</span>${['tRRDS', 'tRRDL', 'tFAW', 'tWTRS', 'tWTRL', 'tRTP', 'tCWL'].map((k) => ask(k, esc(GLOSS[k].name), 'chip mono')).join('')}</div>
      <div class="timings" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-top:12px">${ask('vdd', '<div class="n">VDD / VDDQ</div><div class="v mono">1.40 В</div>')}${ask('vsoc', '<div class="n">VSOC</div><div class="v mono">1.20 В</div>')}${ask('fclk', '<div class="n">FCLK</div><div class="v mono">2100</div>')}${ask('uclk', '<div class="n">UCLK</div><div class="v mono">1:1</div>')}</div></section>`;
  } else if (S.tab === 'cpu') {
    body = `<section class="glass card"><h2 style="margin-bottom:6px">PBO и Curve Optimizer</h2><p class="muted small" style="margin:0 0 16px">BIOS → Precision Boost Overdrive → Advanced. Шагай по 5 и проверяй CoreCycler.</p>
      <div class="timings" style="grid-template-columns:repeat(3,minmax(0,1fr))">${ask('pbo', '<div class="n">PBO Limits</div><div class="v mono" style="font-size:18px">Motherboard</div>')}${ask('boost', '<div class="n">Boost Override</div><div class="v mono" style="font-size:18px">+200 MHz</div>')}${ask('co', '<div class="n">Curve Optimizer</div><div class="v mono" style="font-size:18px">−15 → −30</div>')}</div></section>`;
  } else {
    body = `<section class="glass card"><h2 style="margin-bottom:6px">Андервольт в MSI Afterburner</h2><p class="muted small" style="margin:0 0 16px">Ctrl+F, точка 950 мВ на 2700 MHz, всё правее опустить ниже неё.</p>
      <div class="timings" style="grid-template-columns:repeat(3,minmax(0,1fr))">${ask('curve', '<div class="n">Кривая</div><div class="v mono" style="font-size:18px">950 мВ · 2700</div>')}${ask('power', '<div class="n">Power Limit</div><div class="v mono" style="font-size:18px">максимум</div>')}${ask('vram', '<div class="n">Память</div><div class="v mono" style="font-size:18px">+1000…+1500</div>')}</div></section>`;
  }
  return `
  <header class="head"><h1>Разгон</h1><p class="lead">Это делается руками в BIOS и MSI Afterburner. Нажми на любую настройку, и в памятке появится, что она делает и куда её крутить.</p></header>
  <div class="cards3" role="tablist">${tabs.map(([id, t, d, ic]) => `<button role="tab" aria-selected="${S.tab === id}" class="glass pick ${S.tab === id ? 'on' : ''}" data-tab="${id}"><span class="ic">${icon(ic, 22)}</span><div style="font-size:18px;font-weight:600;margin-top:16px">${t}</div><div class="muted small" style="margin-top:3px;font-size:13px">${d}</div></button>`).join('')}</div>
  <section class="glass memo"><div style="flex:1 1 220px;min-width:0"><div class="muted small">Памятка</div><div style="font-size:20px;font-weight:700;margin-top:6px">${esc(info.name)}</div><div class="muted small" style="font-size:13px">${esc(info.full)}</div><div style="display:inline-block;margin-top:10px;font-size:12px;font-weight:600;padding:4px 10px;border-radius:8px;background:#fff;color:#000">${esc(info.dir)}</div></div>
    <div style="flex:2 1 380px;min-width:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px">${[['Что делает', info.what], ['На что влияет', info.effect], ['Осторожно', info.warn]].map(([h, v]) => `<div><div class="muted small" style="margin-bottom:4px">${h}</div><div style="font-size:14px;line-height:1.5">${esc(v)}</div></div>`).join('')}</div></section>
  ${body}`;
}


// ---------- cores ----------
function corePlan() {
  const info = C.info; const cores = info.cores; const sc = C.scores;
  const all = cores.map((c) => c.index);
  const weakest = (idx) => { idx = idx.slice(); if (sc) return idx.sort((a, b) => sc[a] - sc[b])[0]; const nz = idx.filter((i) => i !== 0); return nz.length ? nz[nz.length - 1] : idx[idx.length - 1]; };
  const ccdCount = info.ccds.length;
  const mb = info.ccds.map((c) => c.l3mb);
  const x3d = ccdCount > 1 && Math.max(...mb) >= 1.5 * Math.min(...mb);
  let game, irq, mode, why;
  if (info.hybrid) {
    const P = cores.filter((c) => c.kind === 'P').map((c) => c.index), E = cores.filter((c) => c.kind === 'E').map((c) => c.index);
    game = P; irq = weakest(E.length ? E : all); mode = 'Intel P/E'; why = 'Игра на P-ядрах, прерывания на E-ядре.';
  } else if (ccdCount > 1) {
    let g = 0;
    if (x3d) g = mb.indexOf(Math.max(...mb));
    else if (sc) { let best = -1; info.ccds.forEach((_, k) => { const ids = cores.filter((c) => c.ccd === k).map((c) => c.index); const avg = ids.reduce((a, i) => a + sc[i], 0) / ids.length; if (avg > best) { best = avg; g = k; } }); }
    game = cores.filter((c) => c.ccd === g).map((c) => c.index);
    irq = weakest(all.filter((i) => !game.includes(i)));
    mode = x3d ? '2 чиплета, X3D' : '2 чиплета';
    why = x3d ? `Игра на CCD${g} с 3D V-Cache, прерывания на втором чиплете.` : `Игра на одном чиплете (CCD${g}), прерывания на другом.`;
  } else {
    irq = weakest(all); game = all.filter((i) => i !== irq); mode = 'Один чиплет';
    why = all.length <= 6 ? 'Игре все ядра, кроме ядра прерываний. На 6 ядрах сравни с режимом «Все ядра» в замере.' : 'Игре все ядра, кроме самого слабого: на нём прерывания.';
  }
  if (C.irq !== null) { irq = C.irq; game = game.filter((i) => i !== irq); }
  if (C.mode === 'all') game = all.slice();
  if (C.mode === 'none') game = [];
  return { game, irq, mode, why, x3d };
}

function viewCores() {
  if (!C.info) {
    if (C.err) return `<div class="glass soon"><h2>Не удалось прочитать ядра</h2><p class="muted small">${esc(C.err)}</p><button class="btn" data-act="cores-load">Ещё раз</button></div>`;
    if (!C.busy) { C.busy = 'load'; loadCores(); }
    return `<div class="glass soon" style="display:flex;flex-direction:column;align-items:center;gap:14px"><div class="spinner"></div><div class="muted">Читаю раскладку ядер…</div></div>`;
  }
  const info = C.info; const p = corePlan(); const sc = C.scores;
  const order = sc ? sc.map((v, i) => i).sort((a, b) => sc[b] - sc[a]) : null;
  const rank = {}; if (order) order.forEach((i, k) => { rank[i] = k + 1; });
  const max = sc ? Math.max(...sc) : 1;
  const tile = (c) => {
    const isIrq = c.index === p.irq, isGame = p.game.includes(c.index);
    const cls = isGame && isIrq ? 'game irq' : isGame ? 'game' : isIrq ? 'irq' : '';
    const role = isGame && isIrq ? 'игра и прерывания' : isGame ? 'игра' : isIrq ? 'видеокарта и USB' : 'свободно';
    const pct = sc ? Math.max(8, Math.round(Math.pow(sc[c.index] / max, 10) * 100)) : 0;
    return `<button class="core ${cls}" data-core="${c.index}" aria-label="Ядро ${c.index}, ${role}. Отдать под прерывания">
      <div class="ch"><span>Ядро ${c.index}${c.kind ? ' · ' + c.kind : ''}</span>${sc ? `<span class="rk mono">#${rank[c.index]}</span>` : ''}</div>
      ${sc ? `<div class="cb"><div style="width:${pct}%"></div></div>` : `<div class="muted small mono" style="margin:6px 0">потоки ${c.logical.join(', ')}</div>`}
      <div class="cr">${role}</div></button>`;
  };
  const chips = info.ccds.map((ccd, k) => {
    const list = info.cores.filter((c) => c.ccd === k);
    const cols = list.length > 6 ? 4 : 3;
    const half = Math.ceil(list.length / 2);
    const label = info.ccds.length > 1 ? `CCD${k} · L3 ${ccd.l3mb} МБ${p.x3d && ccd.l3mb === Math.max(...info.ccds.map((x) => x.l3mb)) ? ' · 3D V-Cache' : ''}` : `L3 ${ccd.l3mb} МБ · общий`;
    const l3 = `<div class="l3 mono">${label}</div>`;
    return `<div class="chip-frame"><div class="die"><div class="dh mono"><span>${esc((S.scan && S.scan.cpu || '').replace(/ \d+-Core Processor/, '').toUpperCase())}</span><span>${info.ccds.length > 1 ? 'CCD' + k : ''}</span></div>
      <div class="cgrid" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${list.slice(0, half).map(tile).join('')}${l3}${list.slice(half).map(tile).join('')}</div></div></div>`;
  }).join('');
  const spread = sc ? (100 * (1 - Math.min(...sc) / max)).toFixed(1) : null;
  const modes = [['auto', 'Авто', p.mode + '. ' + p.why], ['all', 'Все ядра', 'Игра везде, двигаем только прерывания'], ['none', 'Не трогать игру', 'Пусть решает Windows, прерывания всё равно переносим']];
  const irqCore = info.cores[p.irq];
  const saved = C.saved;
  return `
  <header class="head" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px"><div><h1>Ядра</h1><p class="lead">Игре свои ядра, видеокарте и USB отдельное. Нажми на ядро, чтобы отдать его под прерывания.</p></div>
    <button class="btn" data-act="cores-bench" ${C.busy ? 'disabled' : ''}>${C.busy === 'bench' ? 'Тестирую, ~20 с…' : sc ? 'Тест ядер заново' : 'Тест ядер'}</button></header>
  ${rebootBanner()}
  <div class="row" style="align-items:stretch">
    <section class="glass card" style="flex:999 1 520px;min-width:0;display:flex;flex-direction:column;align-items:center;gap:20px">
      <div class="legend"><span><i style="background:#fff"></i>Игра</span><span><i class="hatch"></i>Прерывания</span><span><i style="background:rgba(255,255,255,.14)"></i>Свободно</span></div>
      ${chips}
      <p class="muted small" style="margin:0;max-width:560px;text-align:center;font-size:13px;line-height:1.5">${sc ? `Лучшее ядро быстрее худшего на ${spread}%. ${p.x3d ? 'На X3D частотный чиплет в тесте всегда быстрее, но для игр Авто всё равно берёт чиплет с кэшем.' : ''}` : 'Сделай тест ядер: он найдёт лучшие и самое слабое ядро. Без теста под прерывания берётся последнее.'}</p>
    </section>
    <aside style="flex:1 1 300px;min-width:0;display:flex;flex-direction:column;gap:20px">
      <section class="glass card"><h2 style="margin-bottom:14px">Где живёт игра</h2><div style="display:flex;flex-direction:column;gap:10px">
        ${modes.map(([id, t, d]) => `<button class="mode ${C.mode === id ? 'on' : ''}" data-mode="${id}"><span class="radio"><span></span></span><span style="display:flex;flex-direction:column;gap:3px;text-align:left"><span style="font-size:15px;font-weight:600">${t}</span><span class="muted small">${esc(d)}</span></span></button>`).join('')}</div></section>
      <section class="glass card"><h2 style="margin-bottom:6px">Прерывания на ядро ${p.irq}</h2>
        <div class="tw"><div class="t">Видеокарта</div><span class="mono" style="margin-left:auto">поток ${irqCore.logical[0]}</span></div>
        <div class="tw"><div class="t">USB (мышь и клава)</div><span class="mono" style="margin-left:auto">поток ${irqCore.logical[irqCore.logical.length - 1]}</span></div>
        <label class="muted small" style="display:block;margin:12px 0 6px" for="exes">Процессы игр через запятую</label>
        <input id="exes" class="inp mono" value="${esc(C.exes)}" spellcheck="false">
        <button class="btn primary" style="width:100%;margin-top:14px" data-act="cores-apply" ${C.busy ? 'disabled' : ''}>${C.busy === 'apply' ? 'Применяю…' : 'Применить'}</button>
        ${saved ? `<button class="btn" style="width:100%;margin-top:10px" data-act="cores-reset" ${C.busy ? 'disabled' : ''}>Сбросить привязку</button>` : ''}
        <p class="muted small" style="margin:10px 0 0">${saved ? 'Сейчас применено: прерывания на ядре ' + esc(saved.irqCore) + ', режим «' + esc({ auto: 'Авто', all: 'Все ядра', none: 'Не трогать' }[saved.mode] || saved.mode) + '». ' : ''}Прерывания включатся после перезагрузки.</p>
      </section>
    </aside>
  </div>`;
}

async function loadCores() {
  try { const r = await call('tweaks', { action: 'cores-info', ids: [] });
    if (!r.extra || !r.extra.cores || !r.extra.cores.length) throw new Error('Windows не вернула список ядер. ' + ((r.logs || []).join(' ') || ''));
    C.info = r.extra; C.saved = r.extra.saved || null; if (C.saved && C.saved.mode) C.mode = C.saved.mode; if (C.saved && C.saved.irqCore != null) C.irq = C.saved.irqCore; C.err = null; }
  catch (e) { C.err = String(e); }
  C.busy = ''; if (S.page === 'cores') render();
}

function viewSoon(title, text, items) {
  return `<header class="head"><h1>${title}</h1><p class="lead">${text}</p></header>
  <section class="glass card"><h2 style="margin-bottom:12px">Будет в следующей версии</h2>${items.map((i) => `<div class="tw"><div class="t">${esc(i)}</div></div>`).join('')}</section>`;
}

const VIEWS = {
  home: viewHome,
  windows: viewWindows,
  rollback: viewRollback,
  tuning: viewTuning,
  bench: () => viewSoon('Замер FPS', 'Запись времени каждого кадра через PresentMon, средний FPS, 1% и 0.1% low, сравнение до и после.', ['Запуск CS2 на карте-бенчмарке', 'Замер 60 с, 2 мин или 5 мин с разогревом', 'График времени кадра', 'Стоковая Windows против Frametime: фон процессора, память после загрузки, FPS', 'История замеров']),
  cores: viewCores,
  wallpapers: () => viewSoon('Обои', 'Живые обои в стиле Frametime и медиатека своих картинок.', ['Стекло, Графит, Туман с переливом', 'Свой цвет через RGB', 'Название Frametime OS по центру', 'Пауза анимации во время игры'])
};

// ---------- render ----------
function render() {
  document.getElementById('navItems').innerHTML = NAV.map(([id, t, ic]) => `<a class="${S.page === id ? 'on' : ''}" data-go="${id}">${icon(ic)}${t}</a>`).join('');
  document.getElementById('navBottom').innerHTML = NAV_BOTTOM.map(([id, t, ic]) => `<a class="${S.page === id ? 'on' : ''}" data-go="${id}">${icon(ic)}${t}</a>`).join('');
  const v = document.getElementById('view');
  const top = v.scrollTop;
  try { v.innerHTML = VIEWS[S.page](); }
  catch (e) { v.innerHTML = `<div class="glass soon"><h2>Экран не отрисовался</h2><p class="muted small">${esc(String(e && e.message || e))}</p><button class="btn" data-go="home">На главную</button></div>`; }
  v.scrollTop = top;
}

async function rescan() {
  S.scan = null; S.scanErr = null; render();
  try { S.scan = await call('scan'); } catch (e) { S.scanErr = String(e); }
  render();
}
async function loadStatus() {
  // Right after boot the first PowerShell start can fail or stall. Retry before showing anything as "not applied".
  let last = '';
  for (let i = 0; i < 4; i++) {
    try { S.tw = await call('tweaks', { action: 'status', ids: [] }); S.twErr = null; return; }
    catch (e) { last = String(e); await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
  }
  S.twErr = last;
  if (!S.tw) S.tw = { applied: [], regCount: 0, tasks: 0 };
  toast('Не смог прочитать, что уже применено. Нажми «Обновить статус» на вкладке Windows.');
}
function rebootBanner() {
  if (S.twErr) return `<div class="glass reboot"><div><b>Статус не прочитан</b><div class="muted small">Галки ниже могут быть неточными. ${esc(S.twErr).slice(0, 160)}</div></div><button class="btn" data-act="status-reload">Обновить статус</button></div>`;
  if (!S.tw || !S.tw.pendingReboot) return '';
  return `<div class="glass reboot"><div><b>Нужна перезагрузка</b><div class="muted small">Изменения уже записаны. Часть из них, например объединение svchost и прерывания, заработает только после рестарта.</div></div><button class="btn primary" data-act="reboot">Перезагрузить сейчас</button></div>`;
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-go],[data-act],[data-sw],[data-tab],[data-info],[data-core],[data-mode]');
  if (!el || el.disabled) return;
  if (el.dataset.go) { S.page = el.dataset.go; document.getElementById('view').scrollTop = 0; render(); return; }
  if (el.dataset.tab) { S.tab = el.dataset.tab; S.info = null; render(); return; }
  if (el.dataset.info) { S.info = el.dataset.info; render(); return; }
  if (el.dataset.core) { C.irq = +el.dataset.core; render(); return; }
  if (el.dataset.mode) { C.mode = el.dataset.mode; render(); return; }
  if (el.dataset.sw) { const id = el.dataset.sw; S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); render(); return; }
  const act = el.dataset.act;
  if (act === 'cores-load') { C.err = null; C.busy = ''; render(); }
  if (act === 'cores-bench') {
    C.busy = 'bench'; render();
    try { const r = await call('tweaks', { action: 'cores-bench', ids: [] }); C.scores = r.extra.scores; } catch (err) { toast('Ошибка теста: ' + err); }
    C.busy = ''; render();
  }
  if (act === 'cores-apply') {
    const p = corePlan(); const cores = C.info.cores; const irqC = cores[p.irq];
    const inp = document.getElementById('exes'); C.exes = inp ? inp.value : C.exes;
    const plan = { irqCore: p.irq, mode: C.mode, gpu: [irqC.logical[0]], usb: [irqC.logical[irqC.logical.length - 1]],
      game: [].concat(...p.game.map((i) => cores[i].logical)), exes: C.exes.split(/[,;\s]+/).filter(Boolean).map((x) => x.replace(/\.exe$/i, '')) };
    C.busy = 'apply'; render();
    try {
      let r;
      if (TAURI) r = JSON.parse(await TAURI.invoke('cores_apply', { plan: JSON.stringify(plan) })); else r = { cores: plan, applied: [], regCount: 0 };
      C.saved = r.cores; S.tw = Object.assign(S.tw || {}, { regCount: r.regCount, applied: r.applied || (S.tw && S.tw.applied) || [], pendingReboot: true });
      toast('Привязка применена. Перезагрузи ПК, чтобы прерывания переехали.');
    } catch (err) { toast('Ошибка: ' + err); }
    C.busy = ''; render();
  }
  if (act === 'cores-reset') {
    C.busy = 'apply'; render();
    try { const rr = await call('tweaks', { action: 'cores-reset', ids: [] }); S.tw = rr; C.saved = null; C.irq = null; C.mode = 'auto'; toast('Привязка сброшена. Перезагрузи ПК.'); } catch (err) { toast('Ошибка: ' + err); }
    C.busy = ''; render();
  }
  if (act === 'rescan') rescan();
  if (act === 'status-reload') { S.twErr = null; render(); await loadStatus(); render(); }
  if (act === 'reboot') {
    if (!confirm('Перезагрузить компьютер через 5 секунд? Сохрани всё открытое.')) return;
    try { if (TAURI) await TAURI.invoke('reboot'); toast('Перезагрузка через 5 секунд…'); } catch (err) { toast('Не вышло перезагрузить: ' + err); }
  }
  if (act === 'recommended') { TWEAKS.concat(BG).forEach((x) => { if (x.rec && !(S.tw && S.tw.applied.includes(x.id))) S.sel.add(x.id); }); render(); }
  if (act === 'apply') {
    const ids = [...S.sel];
    S.busy = true;
    try {
      S.busyText = 'Создаю точку восстановления, это раз в день и до минуты…'; render();
      await call('tweaks', { action: 'restore', ids: [] });
      S.busyText = `Применяю ${ids.length} ${plural(ids.length, 'пункт', 'пункта', 'пунктов')}…`; render();
      const r = await call('tweaks', { action: 'apply', ids });
      S.tw = r; S.sel.clear();
      const failed = ids.length - r.ok.length;
      toast(failed ? `Применено: ${r.ok.length}, не вышло: ${failed}. Подробности в C:\\Frametime\\log.txt` : `Применено: ${r.ok.length}. Осталось перезагрузить ПК.`);
    } catch (err) { toast('Ошибка: ' + err); }
    S.busy = false; S.busyText = ''; render();
  }
  if (act === 'revert') {
    if (!confirm('Вернуть всё, что менял Frametime?')) return;
    S.busy = true; S.busyText = 'Возвращаю старые значения…'; render();
    try { S.tw = await call('tweaks', { action: 'revert', ids: [] }); C.info = null; toast('Откат готов. Перезагрузи ПК.'); } catch (err) { toast('Ошибка: ' + err); }
    S.busy = false; S.busyText = ''; render();
  }
});

render();
loadStatus().then(render);
rescan();
