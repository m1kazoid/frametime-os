'use strict';

const TAURI = window.__TAURI__ && window.__TAURI__.core;
const S = { page: 'home', scan: null, scanErr: null, tw: null, sel: new Set(), busy: false, busyText: '', tab: 'ram', info: null };
const C = { info: null, err: null, scores: null, mode: 'auto', irq: null, busy: '', games: ['cs2.exe'], adding: false, devs: null, devErr: null };
const W = { sub: 'main', clean: null, cleanSel: new Set() };
const L = { hist: null, busy: '', timer: null, label: 'До' };
const WP = { c: null, user: null, busy: '', urls: {}, raf: 0 };
const B = { hist: null, busy: '', count: 0, label: 'Сток', custom: '', secs: 60, proc: 'cs2.exe', last: null };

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

// Actions with a JSON argument go through the single `act` command.
async function run(script, action, arg) {
  if (TAURI) return JSON.parse(await TAURI.invoke('act', { script, action, arg: JSON.stringify(arg || {}) }));
  await new Promise((r) => setTimeout(r, 500));
  return MOCK[action] ? MOCK[action](arg || {}) : { ok: [], applied: (S.tw && S.tw.applied) || [], regCount: 0, extra: null };
}
const MOCK = {
  'irq-list': () => ({ extra: { devices: [
    { id: 'PCI\\VEN_10DE&DEV_2783', name: 'NVIDIA GeForce RTX 4070 SUPER', kind: 'gpu', msiSupported: true, msi: true, cpus: [], prio: 0 },
    { id: 'PCI\\VEN_10EC&DEV_8125', name: 'Realtek Gaming 2.5GbE Family Controller', kind: 'net', msiSupported: true, msi: false, cpus: [], prio: 0 },
    { id: 'PCI\\VEN_1022&DEV_15B6', name: 'AMD USB 3.10 eXtensible Host Controller', kind: 'usb', msiSupported: true, msi: true, cpus: [9], prio: 0 },
    { id: 'PCI\\VEN_1022&DEV_15E3', name: 'High Definition Audio Controller', kind: 'audio', msiSupported: false, msi: false, cpus: [], prio: 0 }] } }),
  lat: (a) => { const x = { time: new Date().toISOString().slice(0, 19), label: a.label, dpc: 0.4, isr: 0.2, dpcMax: 2.1, ints: 50715, ctx: 76217, queue: 0.1, timer: 1, sleepAvg: 1.52, sleepMax: 2.4 }; L.mock = (L.mock || []).concat(x); return { extra: { snap: x, history: L.mock } }; },
  'lat-list': () => ({ extra: { history: L.mock || [] } }),
  'timer-test': (a) => ({ extra: { res: a.res, before: { cur: 1 }, during: { cur: a.res / 10000 }, sleepAvg: 1.05, sleepMax: 1.6 } }),
  'clean-scan': () => ({ extra: { items: [{ id: 'tmp-user', name: 'Временные файлы пользователя', bytes: 479213776, warn: '' }, { id: 'wu', name: 'Кэш Windows Update', bytes: 887172109, warn: '' }, { id: 'shaders', name: 'Кэш шейдеров', bytes: 2199032429, warn: 'Первый запуск игр после чистки будет со статтером, пока кэш не соберётся заново.' }] } }),
  'clean-run': () => ({ extra: { freed: 1366385885 } }),
  purge: () => ({ extra: { ok: true, before: 1200, after: 9800 } }),
  'net-flush': () => ({ extra: { ok: true } }),
  'bench-prep': () => ({ extra: { exe: 'C:\\Frametime\\tools\\PresentMon.exe' } }),
  bench: (a) => { const x = { time: new Date().toISOString().slice(0, 19), label: a.label, process: a.process, seconds: a.seconds, frames: 45000, fps: 748 + Math.round(Math.random() * 40), low1: 402, low01: 251, ft: 1.33 }; B.mock = (B.mock || []).concat(x); return { extra: { result: x, history: B.mock } }; },
  'bench-list': () => ({ extra: { history: B.mock || [] } })
};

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
    <div class="glass tile"><div class="muted small">Фоновые процессы</div><div style="display:flex;align-items:baseline;gap:10px;margin-top:10px"><span class="big mono">${s.processes}</span>${s.baseProcesses && s.baseProcesses !== s.processes ? `<span class="muted">было ${s.baseProcesses}</span>` : '<span class="muted">→ ~70</span>'}</div><div class="muted small" style="margin-top:6px">${s.baseProcesses ? `при первом запуске Frametime${s.baseDate ? ', ' + esc(s.baseDate.slice(0, 10).split('-').reverse().join('.')) : ''} · ` : ''}svchost: ${s.svchost}</div></div>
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
const ALL_TWEAKS = () => [...TWEAKS, ...BG, ...POWER, ...NET, ...INPUT, ...GPU_NV, ...GPU_AMD, ...TASKS];
const isAmdGpu = () => /AMD|Radeon/i.test((S.scan && S.scan.gpu) || '');
const isNvGpu = () => /NVIDIA|GeForce|RTX|GTX/i.test((S.scan && S.scan.gpu) || '');
// Everything the "recommended" button may tick, across all sub-tabs.
function recList() {
  return [...TWEAKS, ...BG, ...POWER, ...NET, ...INPUT, ...(isNvGpu() ? GPU_NV : []), ...(isAmdGpu() ? GPU_AMD : []), ...TASKS, { id: 'prio-26', rec: true }, { id: 'mbuf-16', rec: true }]
    .filter((x) => x.rec && !x.hide);
}
function radioCard(g) {
  const applied = (S.tw && S.tw.applied) || [];
  const cur = g.opts.find(([v]) => S.sel.has(`${g.id}-${v}`)) || g.opts.find(([v]) => applied.includes(`${g.id}-${v}`));
  return `<section class="glass card"><h2 style="margin-bottom:4px">${esc(g.t)}</h2><p class="muted small" style="margin:0 0 12px">${esc(g.d)}</p><div style="display:flex;flex-direction:column;gap:8px">
    ${g.opts.map(([v, t, d]) => { const id = `${g.id}-${v}`; const on = cur && cur[0] === v; const ap = applied.includes(id);
      return `<button class="mode ${on ? 'on' : ''}" data-radio="${id}" ${S.busy ? 'disabled' : ''} style="min-height:48px"><span class="radio"><span></span></span><span style="display:flex;flex-direction:column;gap:2px;text-align:left"><span class="mono" style="font-size:14px;font-weight:600">${esc(t)}${ap ? '<span class="tag">применено</span>' : ''}</span>${d ? `<span class="muted small">${esc(d)}</span>` : ''}</span></button>`; }).join('')}</div></section>`;
}
const card = (title, list, extra) => `<section class="glass card" style="flex:1 1 420px;min-width:0;padding-bottom:10px"><h2>${title}</h2>${list.filter((x) => !x.hide).map(swRow).join('')}${extra || ''}</section>`;
function viewClean() {
  const c = W.clean;
  const svc = (S.tw && S.tw.svc) || {};
  const total = c ? c.filter((x) => W.cleanSel.has(x.id)).reduce((a, x) => a + x.bytes, 0) : 0;
  return `<div class="row">
    <section class="glass card" style="flex:2 1 460px;min-width:0"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px"><h2>Мусор на диске</h2><button class="btn" data-act="clean-scan" ${W.busy ? 'disabled' : ''}>${W.busy === 'scan' ? 'Считаю…' : c ? 'Пересчитать' : 'Посчитать'}</button></div>
      ${c ? c.map((x) => { const on = W.cleanSel.has(x.id); return `<div class="tw"><div style="flex:1;min-width:0"><div class="t">${esc(x.name)}</div>${x.warn ? `<div class="d">${esc(x.warn)}</div>` : ''}</div><span class="mono muted">${fmtBytes(x.bytes)}</span>
        <button class="sw ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(x.name)}" data-clean="${x.id}" ${!x.bytes ? 'disabled' : ''}><span></span></button></div>`; }).join('')
        + `<button class="btn primary" style="margin-top:14px" data-act="clean-run" ${!total || W.busy ? 'disabled' : ''}>${W.busy === 'run' ? 'Чищу…' : `Очистить ${fmtBytes(total)}`}</button>`
      : '<p class="muted small">Нажми «Посчитать», покажу, сколько занимает каждый кэш.</p>'}</section>
    <section class="glass card" style="flex:1 1 300px;min-width:0"><h2 style="margin-bottom:6px">Память standby</h2><p class="muted small" style="margin:0 0 14px">Windows держит кэш файлов в памяти. Обычно это хорошо, но на 16 ГБ и меньше он иногда вытесняет игру и даёт фризы.</p>
      <button class="btn" style="width:100%" data-act="purge" ${W.busy ? 'disabled' : ''}>${W.busy === 'purge' ? 'Чищу…' : 'Очистить сейчас'}</button>
      <div class="muted small" style="margin:18px 0 8px">Чистить сам, когда свободно меньше</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">${[[0, 'выкл'], [512, '512 МБ'], [1024, '1 ГБ'], [2048, '2 ГБ']].map(([v, t]) => `<button class="chip ${(+svc.cleanMB || 0) === v ? 'on' : ''}" data-cleanmb="${v}">${t}</button>`).join('')}</div>
      <p class="muted small" style="margin:10px 0 0">Работает в фоне через службу Frametime.</p></section>
  </div>`;
}
function viewWindows() {
  const n = S.sel.size;
  const sub = W.sub;
  let body = '';
  if (sub === 'main') body = `<div class="row">${card('Твики', TWEAKS)}${card('Фоновые процессы', BG)}</div>${radioCard(PRIO)}`;
  if (sub === 'power') body = `<div class="row">${card('План Frametime', POWER, '<p class="muted small" style="margin:12px 0 4px">Если план Frametime ещё не стоит, он включится сам.</p>')}</div>`;
  if (sub === 'net') body = `<div class="row">${card('Сеть', NET)}<section class="glass card" style="flex:1 1 300px;min-width:0"><h2 style="margin-bottom:6px">Починить сеть</h2><p class="muted small" style="margin:0 0 14px">Если сайты не открываются или пинг скачет после смены провайдера.</p>
    <button class="btn" style="width:100%" data-act="net-flush">Сбросить DNS кэш</button><button class="btn" style="width:100%;margin-top:10px" data-act="net-reset">Полный сброс сети</button><p class="muted small" style="margin:10px 0 0">Полный сброс возвращает Winsock и TCP/IP к заводским и требует перезагрузки.</p></section></div>`;
  if (sub === 'input') body = `<div class="row">${card('Мышь и клавиатура', [...TWEAKS.filter((x) => x.id === 'mouse' || x.id === 'sticky'), ...INPUT])}<div style="flex:1 1 360px;min-width:0">${radioCard(MBUF)}</div></div>`;
  if (sub === 'gpu') body = `<div class="row">${isNvGpu() ? card('NVIDIA', GPU_NV) : ''}${isAmdGpu() ? card('AMD', GPU_AMD) : ''}${card('Общее', TWEAKS.filter((x) => x.id === 'hags'))}</div>`;
  if (sub === 'tasks') body = `<div class="row">${card('Задачи планировщика', TASKS, '<p class="muted small" style="margin:12px 0 4px">Дефрагментацию не трогаю: на SSD она делает TRIM.</p>')}</div>`;
  if (sub === 'clean') body = viewClean();
  return `
  <header class="head"><h1>Windows</h1><p class="lead">Твики реестра и фоновые службы. Перед первым изменением создаётся точка восстановления, и каждое старое значение сохраняется, так что всё возвращается во вкладке «Откат».</p></header>
  ${rebootBanner()}
  <nav class="subtabs">${SUBTABS.map(([id, t]) => `<button class="chip ${sub === id ? 'on' : ''}" data-sub="${id}">${t}</button>`).join('')}</nav>
  ${body}
  ${sub === 'clean' ? '' : `<div class="glass bar"><span style="display:flex;align-items:center;gap:12px">${S.busy ? `<span class="spinner" style="width:20px;height:20px;border-width:2px"></span>${esc(S.busyText)}` : n ? `Отмечено: <b class="mono">${n}</b>. После применения нужна перезагрузка.` : 'Отметь, что применить.'}</span>
    <div style="display:flex;gap:10px"><button class="btn" data-act="recommended" ${S.busy ? 'disabled' : ''}>Отметить рекомендуемое</button><button class="btn primary" data-act="apply" ${!n || S.busy ? 'disabled' : ''}>${S.busy ? 'Применяю…' : 'Применить'}</button></div></div>`}`;
}
function fmtBytes(b) { if (b >= 1 << 30) return (b / (1 << 30)).toFixed(1).replace('.', ',') + ' ГБ'; if (b >= 1 << 20) return Math.round(b / (1 << 20)) + ' МБ'; return b ? Math.max(1, Math.round(b / 1024)) + ' КБ' : '0'; }
const num = (v, d) => (v == null ? '—' : (+v).toFixed(d == null ? 1 : d).replace('.', ','));

// ---------- Обои ----------
function wallDefault() { return { src: 'builtin', k: 0, file: '', color: 0, r: 64, g: 200, b: 255, name: true, live: true, fit: 'fill', cycle: 'off' }; }
function wallLabel(c) { return c.src === 'builtin' ? WALL_BUILTIN[c.k][0] : c.src === 'media' ? (WALL_MEDIA.find(([f]) => f === c.file) || [, c.file])[1] : c.file.replace(/\.[^.]+$/, ''); }
const wallSrc = (src, file) => (src === 'media' ? 'wallpapers/' + file : WP.urls[file] || '');
async function wallLoad() {
  if (WP.c) return;
  WP.c = wallDefault();
  try { const raw = TAURI ? await TAURI.invoke('wall_conf') : '{}'; const j = JSON.parse(raw); if (j.src) Object.assign(WP.c, j); } catch (e) { }
  await wallUserList();
}
async function wallUserList() {
  const names = TAURI ? await TAURI.invoke('wall_list').catch(() => []) : Object.keys(WP.urls);
  for (const n of names) if (!WP.urls[n]) { try { WP.urls[n] = URL.createObjectURL(new Blob([await TAURI.invoke('wall_read', { name: n })])); } catch (e) { } }
  WP.user = names;
  if (S.page === 'wallpapers') render();
}
function wallImage(c) {
  if (c.src === 'builtin') return Promise.resolve(null);
  return new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = wallSrc(c.src, c.file); });
}
// Animated preview; stops itself when the tab changes.
function wallPreview() {
  cancelAnimationFrame(WP.raf);
  const cv = document.getElementById('wprev'); if (!cv) return;
  const c = WP.c; const d = devicePixelRatio || 1;
  cv.width = Math.round(cv.clientWidth * d); cv.height = Math.round(cv.clientHeight * d);
  const g = cv.getContext('2d'); const mons = [{ x: 0, y: 0, w: cv.width, h: cv.height }];
  wallImage(c).then((img) => {
    const loop = (now) => {
      if (!document.body.contains(cv)) return;
      const [dx, dy] = c.live && c.src === 'builtin' ? wallDrift(now / 1000) : [0, 0];
      wallFrame(g, c, img, mons, dx, dy);
      if (c.live && c.src === 'builtin') WP.raf = requestAnimationFrame(loop);
    };
    document.fonts.load('900 40px Unbounded').finally(() => { WP.raf = requestAnimationFrame(loop); });
  }).catch(() => {});
}
const seg = (key, list) => `<div class="seg" role="radiogroup">${list.map(([v, t]) => `<button role="radio" aria-checked="${WP.c[key] === v}" class="${WP.c[key] === v ? 'on' : ''}" data-wseg="${key}:${v}">${t}</button>`).join('')}</div>`;
const swc = (key, label) => `<button class="sw ${WP.c[key] ? 'on' : ''}" role="switch" aria-checked="${!!WP.c[key]}" aria-label="${label}" data-wsw="${key}"><span></span></button>`;
const wtile = (src, file, name, on) => `<button class="wtile ${on ? 'on' : ''}" aria-pressed="${on}" aria-label="${esc(name)}" data-wpick="${src}:${esc(file)}"><img src="${wallSrc(src, file)}" alt="" loading="lazy"><span>${esc(name)}</span>${src === 'user' ? `<i role="button" aria-label="Удалить ${esc(name)}" data-wdel="${esc(file)}">×</i>` : ''}</button>`;
function viewWall() {
  if (!WP.c) { wallLoad().then(render); return '<div class="glass soon"><div class="spinner"></div></div>'; }
  const c = WP.c; const bi = c.src === 'builtin'; const custom = c.color >= WALL_COLORS.length;
  const hex = '#' + [c.r, c.g, c.b].map((v) => ('0' + v.toString(16)).slice(-2)).join('');
  setTimeout(wallPreview, 0);
  return `<header class="head" style="display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:16px"><div><h1>Обои</h1><p class="lead">Выбери картинку и поставь её на рабочий стол. Встроенные обои можно перекрасить и оживить, а свои картинки лежат в медиатеке.</p></div>
    <button class="btn" data-act="wall-add">Добавить обои</button></header>
  <section class="glass card wmain">
    <canvas id="wprev" class="wprev" role="img" aria-label="Предпросмотр обоев"></canvas>
    <div style="flex:1 1 260px;min-width:0;display:flex;flex-direction:column;gap:16px">
      <div><div class="muted small">Выбрано</div><div style="font-size:20px;font-weight:700;margin-top:4px">${esc(wallLabel(c))}</div></div>
      ${bi ? `<div><div class="muted small" style="margin-bottom:8px">Цвет свечения</div><div style="display:flex;flex-wrap:wrap;gap:10px">
        ${WALL_COLORS.map(([n, v], i) => `<button class="wdot ${c.color === i ? 'on' : ''}" aria-label="${n}" aria-pressed="${c.color === i}" data-wcolor="${i}" style="background:rgb(${v})"></button>`).join('')}
        <button class="wdot custom ${custom ? 'on' : ''}" aria-label="Свой цвет" aria-pressed="${custom}" data-wcolor="${WALL_COLORS.length}" style="background:rgb(${c.r},${c.g},${c.b})">RGB</button></div>
        ${custom ? `<div class="rgb"><label class="muted small" for="wpick">Свой цвет</label> <input id="wpick" type="color" value="${hex}"> <span class="mono small">${hex}</span>
          ${[['R', 'r'], ['G', 'g'], ['B', 'b']].map(([k, key]) => `<label class="rgbrow"><b>${k}</b><input type="range" min="0" max="255" value="${c[key]}" data-wrgb="${key}" aria-label="${k}"><span class="mono">${c[key]}</span></label>`).join('')}</div>` : ''}</div>
      <div class="opt">${swc('live', 'Живые обои')}<div><div class="t">Живые обои</div><div class="muted small">Свет медленно переливается сам. Во время игры анимация встаёт на паузу.</div></div></div>` : ''}
      <div class="opt">${swc('name', 'Название по центру')}<div><div class="t">Название по центру</div><div class="muted small">Frametime белым, OS цветом свечения. Работает и на картинках из медиатеки.</div></div></div>
      ${bi ? '' : `<div><div class="muted small" style="margin-bottom:8px">Как растянуть</div>${seg('fit', [['fill', 'Заполнить'], ['fit', 'По размеру'], ['center', 'По центру']])}</div>`}
      <div><div class="muted small" style="margin-bottom:8px">Менять сами</div>${seg('cycle', [['off', 'Нет'], ['1h', 'Каждый час'], ['day', 'Каждый день'], ['boot', 'При запуске']])}</div>
      <div style="display:flex;flex-wrap:wrap;gap:10px"><button class="btn primary" data-act="wall-set" ${WP.busy ? 'disabled' : ''}>${WP.busy === 'desk' ? 'Ставлю…' : 'Поставить на рабочий стол'}</button><button class="btn" data-act="wall-lock" ${WP.busy ? 'disabled' : ''}>${WP.busy === 'lock' ? 'Ставлю…' : 'И на экран блокировки'}</button></div>
    </div></section>
  <section class="glass card"><div class="sechead"><h2>Встроенные</h2><span class="muted small">живые, меняют цвет</span></div>
    <div class="wgrid">${WALL_BUILTIN.map(([n], i) => `<button class="wtile ${bi && c.k === i ? 'on' : ''}" aria-pressed="${bi && c.k === i}" aria-label="${n}" data-wpick="builtin:${i}"><canvas data-wthumb="${i}"></canvas><span>${n}</span></button>`).join('')}</div></section>
  <section class="glass card" id="wdrop"><div class="sechead"><h2>Медиатека</h2><span class="mono muted small">${WALL_MEDIA.length + (WP.user || []).length} картинок</span></div>
    <div class="wgrid">${WALL_MEDIA.map(([f, n]) => wtile('media', f, n, c.src === 'media' && c.file === f)).join('')}${(WP.user || []).map((f) => wtile('user', f, f.replace(/\.[^.]+$/, ''), c.src === 'user' && c.file === f)).join('')}</div>
    <p class="muted small" style="margin:14px 0 0">Новые картинки добавляются кнопкой «Добавить обои» или перетаскиванием в окно. JPG, PNG или WebP.</p></section>
  <input type="file" id="wfile" accept="image/jpeg,image/png,image/webp" multiple hidden>`;
}
function wallThumbs() {
  document.querySelectorAll('canvas[data-wthumb]').forEach((cv) => {
    cv.width = 300; cv.height = 188; const k = +cv.dataset.wthumb;
    wallPaint(cv.getContext('2d'), k, wallRgb(WP.c), cv.width, cv.height, 0, 0);
  });
}
async function wallAddFiles(files) {
  let n = 0;
  for (const f of files) {
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast(`${f.name}: нужен JPG, PNG или WebP`); continue; }
    const name = f.name.replace(/[\\/:*?"<>|]/g, '_').replace(/^frametime-/i, '');
    const buf = new Uint8Array(await f.arrayBuffer());
    try {
      if (TAURI) await TAURI.invoke('wall_write', buf, { headers: { 'x-name': [...new TextEncoder().encode(name)].map((b) => b.toString(16).padStart(2, '0')).join('') } });
      WP.urls[name] = URL.createObjectURL(new Blob([buf], { type: f.type })); n++;
      WP.c = Object.assign(WP.c, { src: 'user', file: name });
    } catch (e) { toast(`${f.name}: ${e}`); }
  }
  if (n) toast(`Добавлено: ${n}.`);
  await wallUserList();
}
// Renders the full desktop (all monitors) to PNG and returns its bytes.
async function wallRender(lock) {
  const c = WP.c;
  const mons = (S.scan && S.scan.monitors && S.scan.monitors.length) ? S.scan.monitors : [{ w: screen.width * devicePixelRatio, h: screen.height * devicePixelRatio, primary: true }];
  const list = lock ? [mons.find((m) => m.primary) || mons[0]] : [mons.find((m) => m.primary) || mons[0]];
  // Windows "span" mode is unreliable with mixed layouts, so one picture at the primary resolution, filled on every screen.
  const m = list[0]; const cv = document.createElement('canvas'); cv.width = m.w; cv.height = m.h;
  await document.fonts.load('900 40px Unbounded').catch(() => {});
  wallFrame(cv.getContext('2d'), c, await wallImage(c), [{ x: 0, y: 0, w: m.w, h: m.h }], 0, 0);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}
async function wallApply(lock) {
  WP.busy = lock ? 'lock' : 'desk'; render();
  try {
    const name = lock ? 'frametime-lock.png' : 'frametime-desktop.png';
    const png = await wallRender(lock);
    const hexName = [...new TextEncoder().encode(name)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const file = TAURI ? await TAURI.invoke('wall_write', png, { headers: { 'x-name': hexName } }) : 'C:\\Frametime\\wallpapers\\' + name;
    const live = !lock && WP.c.live && WP.c.src === 'builtin';
    const r = await run('tweaks', 'wall-set', { file, lock, live, conf: lock ? null : WP.c });
    S.tw = Object.assign(S.tw || {}, { regCount: r.regCount });
    toast(lock ? 'Готово, экран блокировки тоже.' : live ? 'Готово. Живые обои включатся через пару секунд.' : 'Обои стоят.');
  } catch (e) { toast('Не вышло поставить обои: ' + e); }
  WP.busy = ''; render();
}

// ---------- Задержки ----------
const LAT_KEYS = ['dpc', 'isr', 'dpcMax', 'ints', 'ctx', 'queue', 'timer', 'sleepAvg', 'sleepMax'];
const latFmt = (k, v) => (['ints', 'ctx'].includes(k) ? Math.round(v).toLocaleString('ru-RU') : num(v, k === 'timer' || k === 'queue' ? 2 : k.startsWith('sleep') ? 2 : 1));
function viewLatency() {
  if (!L.hist && !L.busy) { L.busy = 'load'; run('tools', 'lat-list').then((r) => { L.hist = r.extra.history || []; }).catch((e) => { L.hist = []; toast('Не прочитал историю: ' + e); }).finally(() => { L.busy = ''; if (S.page === 'latency') render(); }); }
  const h = L.hist || []; const last = h[h.length - 1]; const prev = h[h.length - 2];
  const svc = (S.tw && S.tw.svc) || {};
  const timers = [[5000, '0,5 мс'], [5070, '0,507 мс'], [10000, '1 мс'], [0, 'по умолчанию']];
  return `<header class="head"><h1>Задержки</h1><p class="lead">Замер за 10 секунд: сколько времени процессор тратит на прерывания и драйверы, и насколько точно спит система. Сделай замер «до», примени твики, перезагрузись и сделай «после».</p></header>
  ${rebootBanner()}
  <section class="glass card"><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
    ${['До', 'После'].map((t) => `<button class="chip ${L.label === t ? 'on' : ''}" data-latlabel="${t}">${t}</button>`).join('')}
    <button class="btn primary" style="margin-left:auto" data-act="lat" ${L.busy ? 'disabled' : ''}>${L.busy === 'lat' ? 'Меряю, не трогай ПК 10 с…' : 'Замерить'}</button></div>
    ${last ? `<div class="lat-grid">${LAT_KEYS.map((k) => `<div class="lat"><div class="muted small">${LAT_TIPS[k][0]}</div><div class="big mono" style="font-size:26px;margin:6px 0">${latFmt(k, last[k])}</div><div class="muted small">${LAT_TIPS[k][1]}</div></div>`).join('')}</div>` : `<p class="muted small" style="margin:14px 0 0">${L.busy === 'load' ? 'Читаю прошлые замеры…' : 'Замеров ещё нет.'}</p>`}
    <p class="muted small" style="margin:14px 0 0">Какой именно драйвер даёт задержку, как в LatencyMon, тут не видно: для этого нужна трассировка ETW.</p></section>
  ${prev ? `<section class="glass card"><h2 style="margin-bottom:10px">Сравнение</h2><table class="tbl"><tr><th></th><th>${esc(prev.label)} <span class="muted small">${esc(prev.time.slice(5, 16).replace('T', ' '))}</span></th><th>${esc(last.label)} <span class="muted small">${esc(last.time.slice(5, 16).replace('T', ' '))}</span></th></tr>
    ${LAT_KEYS.map((k) => `<tr><td>${LAT_TIPS[k][0]}</td><td class="mono">${latFmt(k, prev[k])}</td><td class="mono">${latFmt(k, last[k])}</td></tr>`).join('')}</table><p class="muted small" style="margin:10px 0 0">Все замеры: C:\\Frametime\\latency.csv</p></section>` : ''}
  <section class="glass card"><h2 style="margin-bottom:6px">Системный таймер</h2><p class="muted small" style="margin:0 0 14px">Как часто Windows проверяет, кого разбудить. 0,5 мс даёт ровнее кадры в CS2. «Тест» меряет без изменений, «Закрепить» держит таймер через службу Frametime.</p>
    <div style="display:flex;flex-wrap:wrap;gap:8px">${timers.map(([v, t]) => `<button class="chip mono ${(+svc.timer || 0) === v ? 'on' : ''}" data-timer="${v}" ${L.busy ? 'disabled' : ''}>${t}${(+svc.timer || 0) === v && v ? ' · закреплён' : ''}</button>`).join('')}</div>
    <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:14px"><button class="btn" data-act="timer-test" ${L.busy || !L.timer ? 'disabled' : ''}>${L.busy === 'timer' ? 'Тестирую…' : 'Тест'}</button><button class="btn primary" data-act="timer-pin" ${L.busy || L.timer == null ? 'disabled' : ''}>Закрепить</button>${svc.timer ? '<button class="btn" data-act="timer-reset">Сбросить</button>' : ''}</div>
    ${L.test ? `<p class="mono small" style="margin:12px 0 0">Было ${num(L.test.before.cur, 2)} мс → стало ${num(L.test.during.cur, 2)} мс. Sleep(1): в среднем ${num(L.test.sleepAvg, 2)} мс, худший ${num(L.test.sleepMax, 2)} мс.</p>` : ''}
    <p class="muted small" style="margin:10px 0 0">Выбери значение, потом «Тест» или «Закрепить». На Windows 11 закреплённый таймер действует на всю систему.</p></section>`;
}

// ---------- Замер FPS ----------
function viewBench() {
  if (!B.hist && !B.busy) { B.busy = 'load'; run('tools', 'bench-list').then((r) => { B.hist = r.extra.history || []; }).catch(() => { B.hist = []; }).finally(() => { B.busy = ''; if (S.page === 'bench') render(); }); }
  const h = B.hist || []; const a = h[h.length - 2]; const b = h[h.length - 1];
  const diff = (x, y) => { if (!x || !y) return ''; const d = (100 * (y - x)) / x; return `<span class="small ${d >= 0 ? '' : 'muted'}">${d >= 0 ? '+' : ''}${num(d)}%</span>`; };
  const labels = ['Сток', 'После Frametime', 'Свой'];
  return `<header class="head"><h1>Замер FPS</h1><p class="lead">PresentMon записывает время каждого кадра. Запусти игру, нажми «Замерить» и за 10 секунд переключись в игру. Меряй одну и ту же сцену, например демку или пустую карту.</p></header>
  <section class="glass card"><div class="row" style="gap:16px;align-items:flex-end">
    <div><div class="muted small" style="margin-bottom:6px">Метка</div><div style="display:flex;flex-wrap:wrap;gap:8px">${labels.map((t) => `<button class="chip ${B.label === t ? 'on' : ''}" data-blabel="${t}">${t}</button>`).join('')}</div>
      ${B.label === 'Свой' ? `<input id="bcustom" class="inp" style="margin-top:8px;width:220px" value="${esc(B.custom)}" placeholder="например, без Discord">` : ''}</div>
    <div><div class="muted small" style="margin-bottom:6px">Длительность</div><div style="display:flex;gap:8px">${[30, 60, 120].map((v) => `<button class="chip mono ${B.secs === v ? 'on' : ''}" data-bsecs="${v}">${v} с</button>`).join('')}</div></div>
    <div><label class="muted small" style="display:block;margin-bottom:6px" for="bproc">Процесс</label><input id="bproc" class="inp mono" style="width:160px" value="${esc(B.proc)}" spellcheck="false"></div>
    <button class="btn primary" style="margin-left:auto" data-act="bench" ${B.busy ? 'disabled' : ''}>${B.busy === 'count' ? `Переключайся в игру: ${B.count}` : B.busy === 'run' ? `Записываю ${B.secs} с…` : B.busy === 'prep' ? 'Качаю PresentMon…' : 'Замерить'}</button></div></section>
  ${b ? `<section class="grid3">${[['Средний FPS', 'fps', 0], ['1% low', 'low1', 0], ['0.1% low', 'low01', 0], ['Время кадра, мс', 'ft', 2]].map(([t, k, d]) => `<div class="glass tile"><div class="muted small">${t}</div><div style="display:flex;align-items:baseline;gap:10px;margin-top:10px"><span class="big mono">${num(b[k], d)}</span>${k !== 'ft' ? diff(a && a[k], b[k]) : ''}</div><div class="muted small" style="margin-top:6px">${esc(b.label)} · ${b.frames} кадров</div></div>`).join('')}</section>` : ''}
  ${a ? `<section class="glass card"><h2 style="margin-bottom:10px">Два последних замера</h2><table class="tbl"><tr><th></th><th>${esc(a.label)}</th><th>${esc(b.label)}</th></tr>
    ${[['Средний FPS', 'fps', 0], ['1% low', 'low1', 0], ['0.1% low', 'low01', 0], ['Время кадра, мс', 'ft', 2]].map(([t, k, d]) => `<tr><td>${t}</td><td class="mono">${num(a[k], d)}</td><td class="mono">${num(b[k], d)} ${k !== 'ft' ? diff(a[k], b[k]) : ''}</td></tr>`).join('')}</table></section>` : ''}
  ${h.length ? `<section class="glass card"><h2 style="margin-bottom:10px">История</h2>${h.slice().reverse().slice(0, 12).map((x) => `<div class="tw"><div class="t" style="flex:1">${esc(x.label)} <span class="muted small">${esc(x.time.slice(0, 16).replace('T', ' '))} · ${esc(x.process)}</span></div><span class="mono">${num(x.fps, 0)} / ${num(x.low1, 0)} / ${num(x.low01, 0)}</span></div>`).join('')}<p class="muted small" style="margin:10px 0 0">Средний / 1% low / 0.1% low. Файл: C:\\Frametime\\bench.json</p></section>` : ''}`;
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
  ${t.applied.length ? `<section class="glass card"><h2 style="margin-bottom:10px">Что применено</h2>${t.applied.map((id) => { return `<div class="tw"><div class="t">${esc(tweakName(id))}</div></div>`; }).join('')}</section>` : ''}`;
}

function tweakName(id) {
  const x = ALL_TWEAKS().find((y) => y.id === id); if (x) return x.t;
  const g = [PRIO, MBUF].find((y) => id.startsWith(y.id + '-')); if (g) { const o = g.opts.find(([v]) => id === `${g.id}-${v}`); return `${g.t}: ${o ? o[1] : id}`; }
  return id;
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
    return `<div class="chip-frame"><div class="die"><div class="dh mono"><span>${esc((S.scan && S.scan.cpu || '').replace(/ \d+-Core Processor/, '').toUpperCase())}</span><span>CCD${k}${zen() ? ' · ' + zen() : ''}</span></div>
      <div class="cgrid" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${list.slice(0, half).map(tile).join('')}${l3}${list.slice(half).map(tile).join('')}</div></div></div>`;
  }).join('');
  const spread = sc ? num(100 * (1 - Math.min(...sc) / max)) : null;
  const single = info.ccds.length === 1 && !info.hybrid;
  const modes = [['auto', 'Авто', single ? 'Игра на всех, кроме ядра прерываний' : p.mode + '. ' + p.why], ['all', 'Все ядра', 'Игра везде, двигаем только прерывания'], ['none', 'Не трогать игру', 'Пусть решает Windows']];
  const gpuName = ((S.scan && S.scan.gpu) || 'Видеокарта').replace(/^(NVIDIA )?GeForce |^AMD Radeon /i, '').replace(/^NVIDIA /i, '').toUpperCase();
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
      <p class="muted small" style="margin:0;max-width:560px;text-align:center;font-size:13px;line-height:1.5">${sc ? `Лучшее ядро быстрее худшего на ${spread}%. ${p.x3d ? 'На X3D частотный чиплет в тесте всегда быстрее, но для игр Авто всё равно берёт чиплет с кэшем.' : `CS2 грузит все ${info.cores.length}, так что сравни в бенчмарке «Авто» и «Все ядра» и оставь, где больше FPS.`}` : 'Сделай тест ядер: он найдёт лучшие и самое слабое ядро. Без теста под прерывания берётся последнее.'}</p>
    </section>
    <aside style="flex:1 1 300px;min-width:0;display:flex;flex-direction:column;gap:20px">
      <section class="glass card"><h2 style="margin-bottom:14px">Где живёт игра</h2><div style="display:flex;flex-direction:column;gap:10px">
        ${modes.map(([id, t, d]) => `<button class="mode ${C.mode === id ? 'on' : ''}" data-mode="${id}"><span class="radio"><span></span></span><span style="display:flex;flex-direction:column;gap:3px;text-align:left"><span style="font-size:15px;font-weight:600">${t}</span><span class="muted small">${esc(d)}</span></span></button>`).join('')}</div></section>
      <section class="glass card"><h2 style="margin-bottom:6px">Прерывания на ядро ${p.irq}</h2>
        <div class="tw"><div class="t">${esc(gpuName)}</div><span class="mono" style="margin-left:auto">поток ${irqCore.logical[0]}</span></div>
        <div class="tw"><div class="t">USB (мышь и клава)</div><span class="mono" style="margin-left:auto">поток ${irqCore.logical[irqCore.logical.length - 1]}</span></div>
        <div class="muted small" style="margin:14px 0 8px">Игры</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">${C.games.map((g, i) => `<span class="chip mono gchip">${esc(g)}<button aria-label="Убрать ${esc(g)}" data-gdel="${i}">×</button></span>`).join('')}
          ${C.adding ? `<input id="gadd" class="inp mono" style="width:150px;height:34px" placeholder="game.exe" spellcheck="false">` : `<button class="chip dashed" data-act="game-add">+ Добавить игру</button>`}</div>
        <button class="btn primary big-btn" style="width:100%;margin-top:16px" data-act="cores-apply" ${C.busy ? 'disabled' : ''}>${C.busy === 'apply' ? 'Применяю…' : 'Применить'}</button>
        ${saved ? `<button class="btn" style="width:100%;margin-top:10px" data-act="cores-reset" ${C.busy ? 'disabled' : ''}>Сбросить привязку</button>` : ''}
        <p class="muted small" style="margin:10px 0 0">${C.games.length ? 'Играм ставится высокий приоритет. ' : ''}${saved ? 'Сейчас применено: прерывания на ядре ' + esc(saved.irqCore) + ', режим «' + esc({ auto: 'Авто', all: 'Все ядра', none: 'Не трогать' }[saved.mode] || saved.mode) + '». ' : ''}Прерывания включатся после перезагрузки.</p>
      </section>
    </aside>
  </div>
  ${devicesCard()}`;
}
function zen() {
  const m = ((S.scan && S.scan.cpu) || '').match(/Ryzen \d+ (?:PRO )?(\d)\d{3}/i);
  return m ? ({ 3: 'ZEN 2', 5: 'ZEN 3', 7: 'ZEN 4', 9: 'ZEN 5' }[m[1]] || '') : '';
}
const KIND = { gpu: 'видеокарта', net: 'сеть', usb: 'USB', audio: 'звук', disk: 'диск' };
const PRIOS = [[0, 'не задан'], [1, 'низкий'], [2, 'обычный'], [3, 'высокий']];
function devicesCard() {
  if (!C.devs && !C.devErr && C.busy !== 'devs') { C.busy = C.busy || ''; loadDevices(); }
  const cores = C.info.cores;
  const coreOf = (cpus) => { if (!cpus || !cpus.length) return -1; const c = cores.find((x) => x.logical.includes(cpus[0])); return c ? c.logical[0] : -1; };
  return `<section class="glass card"><h2 style="margin-bottom:4px">Устройства</h2><p class="muted small" style="margin:0 0 10px">MSI — режим прерываний без общей линии, быстрее старого. Ядро и приоритет задают, кто обрабатывает прерывания устройства. Всё включится после перезагрузки.</p>
    ${C.devErr ? `<p class="muted small">${esc(C.devErr)}</p>` : !C.devs ? '<div class="spinner" style="width:22px;height:22px;border-width:2px"></div>' : C.devs.map((d) => `<div class="tw dev">
      <div style="flex:1;min-width:180px"><div class="t">${esc(d.name)}</div><div class="d">${KIND[d.kind] || d.kind}${d.msiSupported ? '' : ' · MSI не поддерживает'}</div></div>
      <label class="muted small">ядро <select class="inp sel" data-devcpu="${esc(d.id)}"><option value="-1">авто</option>${cores.map((c) => `<option value="${c.logical[0]}" ${coreOf(d.cpus) === c.logical[0] ? 'selected' : ''}>${c.index}</option>`).join('')}</select></label>
      <label class="muted small">приоритет <select class="inp sel" data-devprio="${esc(d.id)}">${PRIOS.map(([v, t]) => `<option value="${v}" ${d.prio === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${d.msiSupported ? `<span class="muted small">MSI</span><button class="sw ${d.msi ? 'on' : ''}" role="switch" aria-checked="${d.msi}" aria-label="MSI для ${esc(d.name)}" data-devmsi="${esc(d.id)}"><span></span></button>` : '<span style="width:84px"></span>'}</div>`).join('')}</section>`;
}
async function loadDevices() {
  C.devErr = null;
  try { const r = await run('tweaks', 'irq-list'); C.devs = (r.extra && r.extra.devices) || []; } catch (e) { C.devErr = 'Не прочитал устройства: ' + e; }
  if (S.page === 'cores') render();
}
async function setDevice(arg) {
  try { const r = await run('tweaks', 'irq-set', arg); if (r.extra) C.devs = r.extra.devices; S.tw = Object.assign(S.tw || {}, { pendingReboot: true, regCount: r.regCount != null ? r.regCount : (S.tw && S.tw.regCount) }); toast('Записано. Включится после перезагрузки.'); }
  catch (e) { toast('Ошибка: ' + e); }
  render();
}

async function loadCores() {
  try { const r = await call('tweaks', { action: 'cores-info', ids: [] });
    if (!r.extra || !r.extra.cores || !r.extra.cores.length) throw new Error('Windows не вернула список ядер. ' + ((r.logs || []).join(' ') || ''));
    C.info = r.extra; C.saved = r.extra.saved || null; if (C.saved && C.saved.mode) C.mode = C.saved.mode; if (C.saved && C.saved.irqCore != null) C.irq = C.saved.irqCore; if (C.saved && C.saved.exes && C.saved.exes.length) C.games = [...C.saved.exes].map((x) => (/\.exe$/i.test(x) ? x : x + '.exe')); C.err = null; }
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
  latency: viewLatency,
  bench: viewBench,
  cores: viewCores,
  wallpapers: viewWall,
};

// ---------- render ----------
function render() {
  document.getElementById('navItems').innerHTML = NAV.map(([id, t, ic]) => `<a class="${S.page === id ? 'on' : ''}" data-go="${id}">${icon(ic)}${t}</a>`).join('');
  document.getElementById('navBottom').innerHTML = NAV_BOTTOM.map(([id, t, ic]) => `<a class="${S.page === id ? 'on' : ''}" data-go="${id}">${icon(ic)}${t}</a>`).join('');
  const v = document.getElementById('view');
  const top = v.scrollTop;
  try { v.innerHTML = VIEWS[S.page](); if (S.page === 'wallpapers' && WP.c) wallThumbs(); }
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
  const el = e.target.closest('[data-go],[data-act],[data-sw],[data-tab],[data-info],[data-core],[data-mode],[data-sub],[data-radio],[data-clean],[data-cleanmb],[data-latlabel],[data-timer],[data-blabel],[data-bsecs],[data-gdel],[data-devmsi],[data-wpick],[data-wdel],[data-wcolor],[data-wseg],[data-wsw]');
  if (!el || el.disabled) return;
  if (el.dataset.go) { S.page = el.dataset.go; document.getElementById('view').scrollTop = 0; render(); return; }
  if (el.dataset.tab) { S.tab = el.dataset.tab; S.info = null; render(); return; }
  if (el.dataset.info) { S.info = el.dataset.info; render(); return; }
  if (el.dataset.core) { C.irq = +el.dataset.core; render(); return; }
  if (el.dataset.mode) { C.mode = el.dataset.mode; render(); return; }
  const d = el.dataset;
  if (d.sub) { W.sub = d.sub; if (d.sub === 'clean' && !W.clean) cleanScan(); render(); return; }
  if (d.radio) { const g = d.radio.split('-')[0]; [...S.sel].forEach((x) => { if (x.startsWith(g + '-')) S.sel.delete(x); }); if (!S.tw || !S.tw.applied.includes(d.radio)) S.sel.add(d.radio); render(); return; }
  if (d.clean) { W.cleanSel.has(d.clean) ? W.cleanSel.delete(d.clean) : W.cleanSel.add(d.clean); render(); return; }
  if (d.cleanmb) { svcSet({ cleanMB: +d.cleanmb }, +d.cleanmb ? 'Автоочистка включена.' : 'Автоочистка выключена.'); return; }
  if (d.latlabel) { L.label = d.latlabel; render(); return; }
  if (d.timer) { L.timer = +d.timer; L.test = null; render(); return; }
  if (d.blabel) { B.label = d.blabel; render(); return; }
  if (d.bsecs) { B.secs = +d.bsecs; render(); return; }
  if (d.gdel) { C.games.splice(+d.gdel, 1); render(); return; }
  if (d.wdel) {
    e.stopPropagation();
    try { if (TAURI) await TAURI.invoke('wall_del', { name: d.wdel }); delete WP.urls[d.wdel]; if (WP.c.src === 'user' && WP.c.file === d.wdel) Object.assign(WP.c, { src: 'builtin', k: 0 }); await wallUserList(); } catch (err) { toast('Ошибка: ' + err); }
    return;
  }
  if (d.wpick) { const [src, v] = d.wpick.split(/:(.*)/); if (src === 'builtin') Object.assign(WP.c, { src, k: +v }); else Object.assign(WP.c, { src, file: v }); render(); return; }
  if (d.wcolor) { WP.c.color = +d.wcolor; render(); return; }
  if (d.wseg) { const [k, v] = d.wseg.split(':'); WP.c[k] = v; render(); return; }
  if (d.wsw) { WP.c[d.wsw] = !WP.c[d.wsw]; render(); return; }
  if (d.devmsi) { const dv = C.devs.find((x) => x.id === d.devmsi); setDevice({ id: d.devmsi, msi: !dv.msi }); return; }
  if (el.dataset.sw) { const id = el.dataset.sw; S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); render(); return; }
  const act = el.dataset.act;
  if (act === 'game-add') { C.adding = true; render(); const i = document.getElementById('gadd'); if (i) i.focus(); return; }
  if (act === 'clean-scan') { cleanScan(); return; }
  if (act === 'wall-add') { document.getElementById('wfile').click(); return; }
  if (act === 'wall-set') { wallApply(false); return; }
  if (act === 'wall-lock') { wallApply(true); return; }
  if (act === 'clean-run') {
    const ids = [...W.cleanSel]; W.busy = 'run'; render();
    try { const r = await run('tools', 'clean-run', { ids }); toast(`Освобождено ${fmtBytes(r.extra.freed)}.`); W.cleanSel.clear(); } catch (err) { toast('Ошибка: ' + err); }
    W.busy = ''; cleanScan(); return;
  }
  if (act === 'purge') {
    W.busy = 'purge'; render();
    try { const r = await run('tools', 'purge'); toast(r.extra.ok ? `Готово. Свободно было ${r.extra.before} МБ, стало ${r.extra.after} МБ.` : 'Windows не дала очистить память.'); } catch (err) { toast('Ошибка: ' + err); }
    W.busy = ''; render(); return;
  }
  if (act === 'net-flush') { try { await run('tools', 'net-flush'); toast('DNS кэш сброшен.'); } catch (err) { toast('Ошибка: ' + err); } return; }
  if (act === 'net-reset') {
    if (!confirm('Сбросить Winsock и TCP/IP к заводским? Понадобится перезагрузка, а настройки VPN и статический IP могут слететь.')) return;
    try { const r = await run('tweaks', 'net-reset'); S.tw = r; toast('Сеть сброшена. Перезагрузи ПК.'); } catch (err) { toast('Ошибка: ' + err); }
    render(); return;
  }
  if (act === 'lat') {
    L.busy = 'lat'; render();
    try { const r = await run('tools', 'lat', { label: L.label }); L.hist = r.extra.history; if (L.label === 'До') L.label = 'После'; } catch (err) { toast('Ошибка замера: ' + err); }
    L.busy = ''; render(); return;
  }
  if (act === 'timer-test') {
    L.busy = 'timer'; render();
    try { L.test = (await run('tools', 'timer-test', { res: L.timer })).extra; } catch (err) { toast('Ошибка: ' + err); }
    L.busy = ''; render(); return;
  }
  if (act === 'timer-pin') { svcSet({ timer: L.timer }, L.timer ? 'Таймер закреплён. Служба держит его постоянно.' : 'Таймер по умолчанию.'); return; }
  if (act === 'timer-reset') { L.timer = 0; svcSet({ timer: 0 }, 'Таймер сброшен.'); return; }
  if (act === 'bench') {
    const label = B.label === 'Свой' ? (B.custom.trim() || 'Свой') : B.label;
    const proc = B.proc.trim() || 'cs2.exe';
    try {
      B.busy = 'prep'; render();
      await run('tools', 'bench-prep');
      for (B.count = 10; B.count > 0; B.count--) { B.busy = 'count'; render(); await new Promise((r) => setTimeout(r, 1000)); }
      B.busy = 'run'; render();
      const r = await run('tools', 'bench', { process: proc, seconds: B.secs, label });
      B.hist = r.extra.history; toast(`${label}: ${Math.round(r.extra.result.fps)} FPS, 1% low ${Math.round(r.extra.result.low1)}.`);
      if (B.label === 'Сток') B.label = 'После Frametime';
    } catch (err) { toast('Замер не вышел: ' + err); }
    B.busy = ''; render(); return;
  }
  if (act === 'cores-load') { C.err = null; C.busy = ''; render(); }
  if (act === 'cores-bench') {
    C.busy = 'bench'; render();
    try { const r = await call('tweaks', { action: 'cores-bench', ids: [] }); C.scores = r.extra.scores; } catch (err) { toast('Ошибка теста: ' + err); }
    C.busy = ''; render();
  }
  if (act === 'cores-apply') {
    const p = corePlan(); const cores = C.info.cores; const irqC = cores[p.irq];
    const plan = { irqCore: p.irq, mode: C.mode, gpu: [irqC.logical[0]], usb: [irqC.logical[irqC.logical.length - 1]],
      game: [].concat(...p.game.map((i) => cores[i].logical)), exes: C.games.slice() };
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
  if (act === 'recommended') {
    const ap = (S.tw && S.tw.applied) || [];
    recList().forEach((x) => { const g = x.id.split('-')[0]; const radio = [PRIO, MBUF].some((r) => r.id === g);
      if (ap.includes(x.id) || (radio && ap.some((y) => y.startsWith(g + '-')))) return;
      if (radio) [...S.sel].forEach((y) => { if (y.startsWith(g + '-')) S.sel.delete(y); });
      S.sel.add(x.id); });
    toast(`Отмечено во всех разделах: ${S.sel.size}.`); render();
  }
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

async function cleanScan() {
  W.busy = 'scan'; render();
  try { W.clean = (await run('tools', 'clean-scan')).extra.items; W.cleanSel = new Set(W.clean.filter((x) => x.bytes && x.id !== 'shaders').map((x) => x.id)); } catch (err) { toast('Ошибка: ' + err); }
  W.busy = ''; render();
}
async function svcSet(arg, ok) {
  try { const r = await run('tweaks', 'svc-set', arg); S.tw = r; toast(ok); } catch (err) { toast('Ошибка: ' + err); }
  render();
}
function addGame(v) {
  v = v.trim().replace(/^.*[\\/]/, '');
  if (v && /^[\w.\- ]+$/.test(v)) { if (!/\.exe$/i.test(v)) v += '.exe'; if (!C.games.some((g) => g.toLowerCase() === v.toLowerCase())) C.games.push(v); }
  else if (v) toast('Нужно имя процесса, например cs2.exe');
  C.adding = false; render();
}
document.addEventListener('keydown', (e) => {
  if (e.target.id === 'gadd') { if (e.key === 'Enter') addGame(e.target.value); if (e.key === 'Escape') { C.adding = false; render(); } }
});
document.addEventListener('focusout', (e) => { if (e.target.id === 'gadd' && C.adding) addGame(e.target.value); });
// Drag & drop pictures anywhere in the window while on the wallpapers tab.
document.addEventListener('dragover', (e) => { if (S.page === 'wallpapers') e.preventDefault(); });
document.addEventListener('drop', (e) => { if (S.page !== 'wallpapers') return; e.preventDefault(); wallAddFiles([...e.dataTransfer.files]); });
document.addEventListener('input', (e) => { if (e.target.id === 'bproc') B.proc = e.target.value; if (e.target.id === 'bcustom') B.custom = e.target.value; });
document.addEventListener('change', (e) => {
  const d = e.target.dataset;
  if (e.target.id === 'wfile') { wallAddFiles([...e.target.files]); return; }
  if (e.target.id === 'wpick') { const v = e.target.value; Object.assign(WP.c, { r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16) }); render(); return; }
  if (d.wrgb) { WP.c[d.wrgb] = +e.target.value; render(); return; }
  if (d.devcpu) setDevice({ id: d.devcpu, cpu: +e.target.value });
  if (d.devprio) setDevice({ id: d.devprio, prio: +e.target.value });
});

render();
loadStatus().then(render);
rescan();
