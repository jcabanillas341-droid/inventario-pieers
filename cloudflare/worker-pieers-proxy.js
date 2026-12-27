// Copia de referencia del Worker "pieers-proxy" de Cloudflare (v28.32). Sin claves. En Cloudflare → pieers-proxy → Configuración:
//   Variables y secretos: TG_TOKEN (secreto), TG_CHAT, FB_TIENDA (secreto: dirección de la tienda, ver la app).
//   Desencadenadores → Cron (en UTC; Lima = UTC-5):
//     • la hora del resumen diario de asistencia (ej. 15 2 * * * = 9:15 p. m. de Perú)
//     • */5 * * * *  → cada 5 minutos avisa quién ya pasó su hora de ENTRADA o de SALIDA y aún no marca
// ── RESUMEN DIARIO DE ASISTENCIA ──
// Lee de la nube: usuarios, meta/asisCfg (quién marca), asisHor/<fecha> (turno o DESCANSO/FERIADO)
// y asistencia/<fecha>. Avisa SOLO a quien le tocaba trabajar y le falta la ENTRADA o la SALIDA.
// Misma regla que la app: solo quienes están en el Excel de horarios (ex / xl), también el administrador si está ahí,
// y que no se hayan desmarcado en "Personal y horario". Sin horario cargado para ese día, se usa su hora base.
const seControla = (c, h) => c.on !== false && !!(h || (c.ex !== undefined ? c.ex : c.xl));
function fechaLima(d) { const t = new Date(d.getTime() - 5 * 3600 * 1000); return t.toISOString().slice(0, 10); }
async function resumenAsistencia(env, fecha) {
  if (!env.FB_TIENDA) return { ok: false, error: 'Falta el secreto FB_TIENDA en Cloudflare' };
  if (!env.TG_TOKEN || !env.TG_CHAT) return { ok: false, error: 'Telegram no configurado' };
  const base = String(env.FB_TIENDA).replace(/\/+$/, '');
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(fecha || '') ? fecha : fechaLima(new Date());
  const leer = async p => { const r = await fetch(base + '/' + p + '.json'); if (!r.ok) throw new Error('Nube ' + r.status); return (await r.json()) || {}; };
  const [usuarios, cfg, hor, marcas] = await Promise.all([leer('usuarios'), leer('meta/asisCfg'), leer('asisHor/' + dia), leer('asistencia/' + dia)]);
  const recs = Object.values(marcas).filter(r => r && r.u);
  const sinEntrada = [], sinSalida = [], descanso = [];
  const limpio = t => String(t || '').replace(/[<>&]/g, '').slice(0, 40);
  Object.entries(usuarios).forEach(([id, u]) => {
    const c = cfg[id] || {};
    const h = hor[id] || null;
    if (!seControla(c, h)) return;
    if (h && h.d) { descanso.push(limpio(u.n)); return; }                 // DESCANSO, FERIADO, etc.: no le corresponde
    const hE = (h && h.e) || c.h || '09:00', hS = (h && h.s) || '';
    const mis = recs.filter(r => r.u === id);
    const E = mis.find(r => r.tipo === 'ENTRADA'), S = mis.find(r => r.tipo === 'SALIDA');
    if (!E) sinEntrada.push('• ' + limpio(u.n) + ' (entra ' + limpio(hE) + ')' + (S ? ' — sí marcó salida ' + limpio(S.hora) : ''));
    if (E && !S) sinSalida.push('• ' + limpio(u.n) + ' (entró ' + limpio(E.hora) + (hS ? ', sale ' + limpio(hS) : '') + ')');
  });
  const f = dia.split('-').reverse().join('/');
  let texto = '📋 <b>ASISTENCIA ' + f + '</b>\n';
  if (!sinEntrada.length && !sinSalida.length) texto += '\n✅ Todos marcaron su ENTRADA y SALIDA.';
  if (sinEntrada.length) texto += '\n❌ <b>No marcaron ENTRADA</b> (' + sinEntrada.length + '):\n' + sinEntrada.join('\n') + '\n';
  if (sinSalida.length) texto += '\n⚠️ <b>No marcaron SALIDA</b> (' + sinSalida.length + '):\n' + sinSalida.join('\n') + '\n';
  if (descanso.length) texto += '\n🌴 Descanso/feriado: ' + descanso.length;
  let enviado = false;
  for (const chat of String(env.TG_CHAT).split(',').map(x => x.trim()).filter(Boolean)) {
    const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: texto, parse_mode: 'HTML' })
    });
    if (r.ok) enviado = true;
  }
  return { ok: enviado, fecha: dia, sinEntrada: sinEntrada.length, sinSalida: sinSalida.length, descanso: descanso.length };
}

// ── AVISO CADA 5 MINUTOS: quién ya pasó su hora y aún no marca ──
// ENTRADA: desde su hora de entrada hasta que marque (se deja a su hora de salida, o a las 10 p. m.).
// SALIDA: si marcó entrada, desde su hora de salida hasta que marque la salida (hasta el fin del día).
// Se repite en cada vuelta del Cron (cada 5 min). Incluye al administrador.
const aMin = h => { const m = String(h || '').match(/(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : null; };
async function avisoTardanzas(env, ahora) {
  if (!env.FB_TIENDA || !env.TG_TOKEN || !env.TG_CHAT) return { ok: false, error: 'Falta configurar FB_TIENDA o Telegram' };
  const base = String(env.FB_TIENDA).replace(/\/+$/, '');
  const lima = new Date((ahora || new Date()).getTime() - 5 * 3600 * 1000);
  const dia = lima.toISOString().slice(0, 10), min = lima.getUTCHours() * 60 + lima.getUTCMinutes();
  const leer = async p => { const r = await fetch(base + '/' + p + '.json'); if (!r.ok) throw new Error('Nube ' + r.status); return (await r.json()) || {}; };
  const [usuarios, cfg, hor, marcas] = await Promise.all([leer('usuarios'), leer('meta/asisCfg'), leer('asisHor/' + dia), leer('asistencia/' + dia)]);
  const recs = Object.values(marcas).filter(r => r && r.u);
  const limpio = t => String(t || '').replace(/[<>&]/g, '').slice(0, 40);
  const tarde = [], sinSalida = [];
  Object.entries(usuarios).forEach(([id, u]) => {
    const c = cfg[id] || {};
    const h = hor[id] || null;
    if (!seControla(c, h)) return;                                              // no está en el Excel o está desmarcado
    if (h && h.d) return;                                                       // descanso / feriado
    const hE = (h && h.e) || c.h || '09:00', e = aMin(hE), hS = (h && h.s) || '', s = aMin(hS);
    const mis = recs.filter(r => r.u === id);
    const E = mis.find(r => r.tipo === 'ENTRADA'), S = mis.find(r => r.tipo === 'SALIDA');
    if (!E && !S && e != null && min > e && min < (s || 22 * 60))
      tarde.push('• <b>' + limpio(u.n) + '</b> — entra ' + limpio(hE) + ' (lleva ' + (min - e) + ' min)');
    if (E && !S && s != null && min > s)
      sinSalida.push('• <b>' + limpio(u.n) + '</b> — sale ' + limpio(hS) + ' (lleva ' + (min - s) + ' min) · entró ' + limpio(E.hora));
  });
  if (!tarde.length && !sinSalida.length) return { ok: true, tarde: 0, sinSalida: 0 };
  const hh = String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
  let texto = '⏰ <b>ASISTENCIA PENDIENTE</b> · ' + hh + '\n';
  if (tarde.length) texto += '\n🟢 <b>Aún no marcan ENTRADA</b>:\n' + tarde.join('\n') + '\n';
  if (sinSalida.length) texto += '\n🔴 <b>Aún no marcan SALIDA</b>:\n' + sinSalida.join('\n') + '\n';
  texto += '\n<i>Te aviso cada 5 minutos hasta que marquen.</i>';
  let enviado = false;
  for (const chat of String(env.TG_CHAT).split(',').map(x => x.trim()).filter(Boolean)) {
    const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: texto, parse_mode: 'HTML' })
    });
    if (r.ok) enviado = true;
  }
  return { ok: enviado, tarde: tarde.length, sinSalida: sinSalida.length };
}

export default {
  // Tareas programadas de Cloudflare (Cron): cada 5 min → tardanzas; la otra hora → resumen del día
  async scheduled(event, env, ctx) {
    const cada5 = /^\*\/5 /.test(String(event && event.cron || ''));
    ctx.waitUntil(cada5 ? avisoTardanzas(env, event && event.scheduledTime ? new Date(event.scheduledTime) : new Date()) : resumenAsistencia(env));
  },

  async fetch(request, env) {
    const CORS = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };
    const json = o => new Response(JSON.stringify(o), { headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
    // El navegador a veces pregunta antes de enviar: se le responde que sí
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const url = new URL(request.url);

    // ── TELEGRAM (solo para configurar): muestra el número de tu chat ──
    if (url.searchParams.get('tg_id') === '1') {
      if (!env.TG_TOKEN) return json({ ok: false, error: 'Falta el secreto TG_TOKEN en Cloudflare' });
      const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/getUpdates');
      const d = await r.json();
      const chats = {};
      (d.result || []).forEach(u => {
        const m = u.message || u.channel_post || (u.my_chat_member || {});
        const c = m && m.chat;
        if (c) chats[c.id] = [c.first_name, c.last_name, c.title, c.username ? '@' + c.username : ''].filter(Boolean).join(' ');
      });
      return json({ ok: true, chats, ayuda: 'Copia el número de tu chat y guárdalo en Cloudflare como TG_CHAT' });
    }

    // ── RESUMEN DE ASISTENCIA bajo demanda (botón de la app / prueba) ──
    if (url.searchParams.get('resumen_asis') === '1' && url.searchParams.get('k') === 'pieers-asis-1') {
      try { return json(await resumenAsistencia(env, url.searchParams.get('fecha'))); }
      catch (e) { return json({ ok: false, error: String(e && e.message || e) }); }
    }

    const body = request.method === 'POST' ? await request.text() : '';

    // ── TELEGRAM: aviso de asistencia (entrada / salida) ──
    if (body.indexOf('"tg_asis"') >= 0) {
      let p = {}; try { p = JSON.parse(body); } catch (e) {}
      if (p.action === 'tg_asis' && p.k === 'pieers-asis-1') {
        if (!env.TG_TOKEN || !env.TG_CHAT) return json({ ok: false, error: 'Telegram no configurado' });
        const t = (v, n) => String(v || '').replace(/[<>&]/g, '').slice(0, n);
        const ent = /ENTRADA|INGRESO/i.test(p.tipo || '');
        const fecha = p.fecha ? ' · ' + t(p.fecha, 10).split('-').reverse().join('/') : '';
        const texto = (ent ? '🟢 ' : '🔴 ') + '<b>' + t(p.n, 40).toUpperCase() + '</b>\n'
          + (ent ? 'ENTRADA' : 'SALIDA') + ' · ' + t(p.hora, 8) + fecha
          + (p.obs ? '\n⚠️ ' + t(p.obs, 120) : '');
        let ok = false;
        for (const chat of String(env.TG_CHAT).split(',').map(x => x.trim()).filter(Boolean)) {
          const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/sendMessage', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chat, text: texto, parse_mode: 'HTML' })
          });
          if (r.ok) ok = true;
        }
        return json({ ok });
      }
    }

    // ── Todo lo demás: igual que antes, se pasa al Apps Script de Google ──
    const target = 'https://script.google.com/macros/s/AKfycbzpQSHxbhUASiNplOLEVGDDsf8zstg-QcSJQI_1607pqqJydWesqr_XW4oMMmRQjoWy/exec' + url.search;
    const opciones = {
      method: request.method === 'POST' ? 'POST' : 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 10; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'es-419,es;q=0.9',
        'Cache-Control': 'no-cache'
      }
    };
    if (opciones.method === 'POST') {
      opciones.body = body;
      opciones.headers['Content-Type'] = 'text/plain;charset=utf-8';
    }

    const resp = await fetch(target, opciones);
    const text = await resp.text();

    // Si Google redirigió al login, devolver error claro
    if (text.includes('accounts.google.com') || text.includes('SignIn')) {
      return json({ ok: false, error: 'Script no público' });
    }
    return new Response(text, { headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
  }
}
