// Copia de referencia del Worker "pieers-proxy" de Cloudflare (v28.10). Sin claves. En Cloudflare → pieers-proxy → Configuración:
//   Variables y secretos: TG_TOKEN (secreto), TG_CHAT, FB_TIENDA (secreto: dirección de la tienda, ver la app).
//   Desencadenadores → Cron: la hora del resumen diario de asistencia (en UTC; Lima = UTC-5).
// ── RESUMEN DIARIO DE ASISTENCIA ──
// Lee de la nube: usuarios, meta/asisCfg (quién marca), asisHor/<fecha> (turno o DESCANSO/FERIADO)
// y asistencia/<fecha>. Avisa SOLO a quien le tocaba trabajar y le falta la ENTRADA o la SALIDA.
// Misma regla que la app: marcan todos menos el administrador (o lo que diga "Personal y hora de entrada");
// sin horario cargado para ese día, se usa su hora base.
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
    const marca = c.on !== undefined ? !!c.on : (u.r !== 'admin');
    if (!marca) return;
    const h = hor[id] || null;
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

export default {
  // Tarea programada de Cloudflare (Cron): manda el resumen del día
  async scheduled(event, env, ctx) { ctx.waitUntil(resumenAsistencia(env)); },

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
