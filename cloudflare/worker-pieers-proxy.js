// Copia de referencia del Worker "pieers-proxy" de Cloudflare (v28.08). Sin claves:
// TG_TOKEN (secreto) y TG_CHAT (variable) se configuran en Cloudflare → Worker → Settings → Variables and Secrets.
export default {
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
