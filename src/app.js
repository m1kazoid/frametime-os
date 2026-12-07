'use strict';

const TAURI = window.__TAURI__ && window.__TAURI__.core;
const S = { page: 'home', scan: null, scanErr: null, tw: null, sel: new Set(), busy: false, tab: 'ram', info: null };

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
    processes: 162, svchost: 78, services: 121, ramUsedGB: 3.1, cFreeGB: 240, cFreePct: 52, amdChipset: '6.10.17.152', amdPpm: true, amdVcache: false, pcName: 'ARTEM-PC' };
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
  if (s.hz) add(s.hz > 60, 'bad', 'Частота монитора', `${s.resX}×${s.resY}, ${s.hz} Гц.`, 'Параметры → Дисплей → Расширенные параметры → частота обновления.');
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
    <span><b>Экран</b>${s.resX}×${s.resY} · ${s.hz} Гц</span>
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
  <div class="row">
    <section class="glass card" style="flex:1 1 420px;min-width:0;padding-bottom:10px"><h2>Твики</h2>${TWEAKS.map(swRow).join('')}</section>
    <section class="glass card" style="flex:1 1 420px;min-width:0;padding-bottom:10px"><h2>Фоновые процессы</h2>${BG.map(swRow).join('')}</section>
  </div>
  <div class="glass bar"><span>${n ? `Отмечено: <b class="mono">${n}</b>. После применения нужна перезагрузка.` : 'Отметь, что применить.'}</span>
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
  cores: () => viewSoon('Ядра', 'Тест ядер, раскладка по чиплетам, прерывания видеокарты и USB на отдельное ядро, привязка игры.', ['Чип с ядрами и ролями', 'Авто-схема для одного чиплета, X3D и Intel P/E', 'Привязка CS2 фоновой задачей']),
  wallpapers: () => viewSoon('Обои', 'Живые обои в стиле Frametime и медиатека своих картинок.', ['Стекло, Графит, Туман с переливом', 'Свой цвет через RGB', 'Название Frametime OS по центру', 'Пауза анимации во время игры'])
};

// ---------- render ----------
function render() {
  document.getElementById('navItems').innerHTML = NAV.map(([id, t, ic]) => `<a class="${S.page === id ? 'on' : ''}" data-go="${id}">${icon(ic)}${t}</a>`).join('');
  document.getElementById('navBottom').innerHTML = NAV_BOTTOM.map(([id, t, ic]) => `<a class="${S.page === id ? 'on' : ''}" data-go="${id}">${icon(ic)}${t}</a>`).join('');
  const v = document.getElementById('view');
  const top = v.scrollTop;
  v.innerHTML = VIEWS[S.page]();
  v.scrollTop = top;
}

async function rescan() {
  S.scan = null; S.scanErr = null; render();
  try { S.scan = await call('scan'); } catch (e) { S.scanErr = String(e); }
  render();
}
async function loadStatus() {
  try { S.tw = await call('tweaks', { action: 'status', ids: [] }); } catch (e) { S.tw = { applied: [], regCount: 0, tasks: 0 }; }
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-go],[data-act],[data-sw],[data-tab],[data-info]');
  if (!el || el.disabled) return;
  if (el.dataset.go) { S.page = el.dataset.go; document.getElementById('view').scrollTop = 0; render(); return; }
  if (el.dataset.tab) { S.tab = el.dataset.tab; S.info = null; render(); return; }
  if (el.dataset.info) { S.info = el.dataset.info; render(); return; }
  if (el.dataset.sw) { const id = el.dataset.sw; S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); render(); return; }
  const act = el.dataset.act;
  if (act === 'rescan') rescan();
  if (act === 'recommended') { TWEAKS.concat(BG).forEach((x) => { if (x.rec && !(S.tw && S.tw.applied.includes(x.id))) S.sel.add(x.id); }); render(); }
  if (act === 'apply') {
    S.busy = true; render();
    try {
      const r = await call('tweaks', { action: 'apply', ids: [...S.sel] });
      S.tw = r; S.sel.clear();
      toast(`Применено: ${r.ok.length}. Перезагрузи ПК, чтобы всё вступило в силу.`);
    } catch (err) { toast('Ошибка: ' + err); }
    S.busy = false; render();
  }
  if (act === 'revert') {
    if (!confirm('Вернуть всё, что менял Frametime?')) return;
    S.busy = true; render();
    try { S.tw = await call('tweaks', { action: 'revert', ids: [] }); toast('Откат готов. Перезагрузи ПК.'); } catch (err) { toast('Ошибка: ' + err); }
    S.busy = false; render();
  }
});

render();
loadStatus().then(render);
rescan();
