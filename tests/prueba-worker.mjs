// Prueba del Worker de Cloudflare (cloudflare/worker-pieers-proxy.js) con nube y Telegram simulados.
// Uso: node tests/prueba-worker.mjs
import fs from 'fs';
const codigo = fs.readFileSync(new URL('../cloudflare/worker-pieers-proxy.js', import.meta.url), 'utf8');
const w = (await import('data:text/javascript,' + encodeURIComponent(codigo))).default;
let fallos = 0; const ok = (c, m) => { console.log((c ? '  ✅ ' : '  ❌ ') + m); if (!c) fallos++; };
const tg = [], llamadas = [];
const nube = {
  'usuarios': { a1: { n: 'Jorge', r: 'admin' }, u1: { n: 'Nilson', r: 'vendedor' }, u2: { n: 'Maria', r: 'cajera' }, u3: { n: 'Pedro', r: 'vendedor' }, u4: { n: 'Rosa', r: 'vendedor' }, u5: { n: 'Luis', r: 'vendedor' } },
  'meta/asisCfg': { u5: { on: false } },
  'asisHor/2026-12-09': { u1: { e: '09:00', s: '18:00' }, u2: { e: '10:00', s: '19:00' }, u3: { d: 'DESCANSO' } },
  'asistencia/2026-12-09': { x1: { u: 'u1', n: 'Nilson', tipo: 'ENTRADA', hora: '08:40' }, x2: { u: 'u1', n: 'Nilson', tipo: 'SALIDA', hora: '18:05' }, x3: { u: 'u2', n: 'Maria', tipo: 'ENTRADA', hora: '10:02' } }
};
globalThis.fetch = async (u, o) => { u = String(u); llamadas.push(u);
  if (u.includes('sendMessage')) { tg.push(JSON.parse(o.body).text); return new Response('{"ok":true}'); }
  if (u.includes('getUpdates')) return new Response(JSON.stringify({ result: [{ message: { chat: { id: 1969271921, first_name: 'jj' } } }] }));
  const m = u.match(/\/pieers\/CLAVE\/(.+)\.json$/); if (m) return new Response(JSON.stringify(nube[m[1]] || null));
  return new Response('{"ok":true}'); };
const env = { TG_TOKEN: 'T', TG_CHAT: '1969271921', FB_TIENDA: 'https://x.firebaseio.com/pieers/CLAVE' };
console.log('Worker de Cloudflare');
const r = await (await w.fetch(new Request('https://w.dev/?resumen_asis=1&k=pieers-asis-1&fecha=2026-12-09'), env)).json();
const msg = tg[tg.length - 1] || '';
ok(r.ok && r.sinEntrada === 1 && r.sinSalida === 1 && r.descanso === 1, 'resumen: 1 sin entrada, 1 sin salida, 1 en descanso');
ok(/No marcaron ENTRADA<\/b> \(1\):\n• Rosa/.test(msg) && /No marcaron SALIDA<\/b> \(1\):\n• Maria \(entró 10:02, sale 19:00\)/.test(msg), 'el mensaje nombra a Rosa (sin entrada) y a María (sin salida)');
ok(!/Pedro|Nilson|Jorge|Luis/.test(msg), 'no aparecen: quien descansa, quien completó, el administrador ni quien no marca');
let p = null; await w.scheduled({}, env, { waitUntil: x => { p = x; } }); await p;
ok(tg.length === 2, 'la tarea programada (Cron) también envía el resumen');
const t0 = tg.length;
await w.fetch(new Request('https://w.dev/', { method: 'POST', body: JSON.stringify({ action: 'tg_asis', k: 'pieers-asis-1', n: 'Nilson', tipo: 'ENTRADA', hora: '08:40', fecha: '2026-12-09' }) }), env);
ok(tg.length === t0 + 1 && /NILSON<\/b>\nENTRADA · 08:40 · 09\/12\/2026/.test(tg[tg.length - 1]), 'aviso de cada asistencia por Telegram');
const id = await (await w.fetch(new Request('https://w.dev/?tg_id=1'), env)).json();
ok(id.chats && id.chats['1969271921'] === 'jj', 'muestra el número del chat para configurar');
await w.fetch(new Request('https://w.dev/?action=list&pass=x'), env);
ok(llamadas[llamadas.length - 1].includes('script.google.com') && llamadas[llamadas.length - 1].includes('action=list'), 'lo demás (bases de Drive) sigue yendo al Apps Script');
const sin = await (await w.fetch(new Request('https://w.dev/?resumen_asis=1&k=pieers-asis-1'), { TG_TOKEN: 'T', TG_CHAT: '1' })).json();
ok(!sin.ok && /FB_TIENDA/.test(sin.error), 'sin FB_TIENDA avisa qué falta');
// Aviso cada 5 minutos (tardanzas). 2026-12-09 en Lima: Nilson entra 09:00 (marcó), Maria 10:00 (marcó 10:02),
// Rosa sin horario → 09:00 (no marcó), Pedro descansa, Jorge admin, Luis no marca.
const utc = (h, m) => new Date(Date.UTC(2026, 11, 9, h + 5, m)).getTime();
const corre = async (cron, t) => { let q = null; await w.scheduled({ cron, scheduledTime: t }, env, { waitUntil: x => { q = x; } }); return await q; };
let n0 = tg.length, r5 = await corre('*/5 * * * *', utc(9, 0));
ok(r5.tarde === 0 && tg.length === n0, 'a las 9:00 en punto todavía no avisa');
r5 = await corre('*/5 * * * *', utc(9, 5));
ok(r5.tarde === 1 && /AÚN NO MARCAN ENTRADA<\/b> · 09:05\n• <b>Rosa<\/b> — entra 09:00 \(lleva 5 min\)/.test(tg[tg.length - 1]), 'a las 9:05 avisa que Rosa no marcó (lleva 5 min)');
ok(!/Pedro|Nilson|Jorge|Luis|Maria/.test(tg[tg.length - 1]), 'no avisa de quien marcó, descansa, es admin o no marca');
await corre('*/5 * * * *', utc(9, 10));
ok(/lleva 10 min/.test(tg[tg.length - 1]), 'se repite cada 5 minutos mientras no marque');
nube['asistencia/2026-12-09'].x9 = { u: 'u4', n: 'Rosa', tipo: 'ENTRADA', hora: '09:12' };
n0 = tg.length; r5 = await corre('*/5 * * * *', utc(9, 15));
ok(r5.tarde === 0 && tg.length === n0, 'cuando Rosa marca, deja de avisar');
delete nube['asistencia/2026-12-09'].x9;
n0 = tg.length; r5 = await corre('*/5 * * * *', utc(22, 0));
ok(r5.tarde === 0 && tg.length === n0, 'de noche (pasada su salida) ya no avisa');
console.log(fallos ? '\n❌ ' + fallos + ' prueba(s) fallaron' : '\n✅ Todas las pruebas del Worker pasaron');
process.exit(fallos ? 1 : 0);
