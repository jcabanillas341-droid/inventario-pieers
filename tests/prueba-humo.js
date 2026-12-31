// Prueba automática de PIEERS PRO: abre la app en un navegador y revisa que
// los módulos principales y las funciones de protección de datos funcionen.
// Uso: node tests/prueba-humo.js   (necesita Playwright con Chromium)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const RAIZ = path.join(__dirname, '..');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
    let f = decodeURIComponent(q.url.split('?')[0]).replace(/^\/inventario-pieers/, '');
    if (f === '/' || f === '') f = '/index.html';
    const p = path.join(RAIZ, f);
    if (!p.startsWith(RAIZ) || !fs.existsSync(p)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r);
});

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ✅ ' : '  ❌ ') + m); if (!c) fallos++; };
const espera = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    await new Promise(r => srv.listen(0, r));
    const url = 'http://127.0.0.1:' + srv.address().port + '/inventario-pieers/index.html';
    // Cámara simulada (el navegador de prueba no tiene cámara real)
    const nav = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    const ctx = await nav.newContext({ acceptDownloads: true, serviceWorkers: 'block', viewport: { width: 400, height: 800 }, permissions: ['camera'] });
    const pag = await ctx.newPage();
    const errores = [];
    pag.on('pageerror', e => errores.push(e.message));
    // Sin internet de terceros en la prueba: fuentes y CDN se bloquean (la app debe abrir igual)
    await pag.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
    // Librería de Excel: copia local si se indica (XLSX_LIB), si no, desde internet (GitHub)
    await pag.route(/xlsx\.full\.min\.js/, r => process.env.XLSX_LIB && fs.existsSync(process.env.XLSX_LIB)
        ? r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(process.env.XLSX_LIB, 'utf8') }) : r.continue());
    // La prueba no inicia sesión en la nube: se oculta la pantalla de ingreso
    const abrir = async () => { await pag.goto(url); await pag.waitForFunction(() => typeof seleccionarModo === 'function'); await pag.addStyleTag({ content: '#sy-login{display:none!important}' }); await espera(500); };
    // Borra datos con la app CERRADA (la app guarda todo al cerrarse, igual que en el celular)
    const conAppCerrada = async (fn, arg) => { await pag.goto(url.replace('index.html', 'manifest.json')); await pag.evaluate(fn, arg); };
    const confirmar = async () => { await pag.waitForSelector('#modal-confirm', { state: 'visible', timeout: 5000 }); await pag.click('#btn-confirm-yes'); };

    console.log('1. Abrir la app');
    await abrir();
    ok(errores.length === 0, 'abre sin errores de JavaScript ' + (errores.length ? JSON.stringify(errores) : ''));
    ok(await pag.evaluate(() => /v\d+\.\d+/.test(document.getElementById('sel-version').textContent)), 'muestra la versión');

    console.log('2. Conteo con copia de respaldo');
    await pag.evaluate(() => { seleccionarModo('comp'); maestroMap = new Map(); for (let i = 0; i < 50; i++) maestroMap.set(String(7750000000000 + i), { exp: 2, real: 0 }); totalEsp = 100; saveComp(); });
    await pag.evaluate(() => { for (let i = 0; i < 40; i++) procesarCodigo(String(7750000000000 + (i % 30))); });
    await espera(4500);
    const vivo = await pag.evaluate(async () => { const v = await pvLeerVivo(); return v ? v.hist.length : -1; });
    ok(vivo === 40, 'la copia en IndexedDB tiene las 40 lecturas (tiene ' + vivo + ')');

    console.log('3. Si se pierde la memoria normal, se recupera el conteo');
    await conAppCerrada(() => localStorage.removeItem('p_hist_v8'));
    await abrir();
    await pag.evaluate(() => seleccionarModo('comp'));
    await confirmar();
    await espera(300);
    ok(await pag.evaluate(() => historial.length) === 40, 'conteo recuperado con 40 lecturas');
    ok(await pag.evaluate(async () => (await pvAll('snaps')).length) >= 1, 'se guardó una foto del conteo');

    console.log('4. Reiniciar guarda foto antes de borrar');
    await pag.evaluate(() => resetearModulo()); await confirmar(); await espera(800);
    const fotos = await pag.evaluate(async () => (await pvAll('snaps')).map(s => s.motivo));
    ok(fotos.includes('Antes de reiniciar el conteo'), 'foto "Antes de reiniciar el conteo" existe');
    ok(await pag.evaluate(() => historial.length) === 0, 'el conteo quedó en cero');
    await pag.evaluate(() => pvRecuperarAbrir()); await espera(600);
    await pag.evaluate(() => { const i = window._pvListaRec.findIndex(s => s.motivo === 'Antes de reiniciar el conteo'); pvRecuperar(i); });
    await confirmar(); await espera(600);
    ok(await pag.evaluate(() => historial.length) === 40, 'se recuperó el conteo reiniciado desde 🛟 Recuperar conteo');
    await pag.evaluate(() => pvCerrar('pv-recuperar'));

    console.log('5. Reconteo de diferencias');
    await pag.evaluate(() => { localStorage.removeItem('pieers_reconteo'); pvReconteoAbrir(); });
    const nDif = await pag.evaluate(() => pvReconteoLista().length);
    // 40 lecturas sobre 30 códigos: 0-9 dos veces (cuadran), 10-29 una vez, 30-49 ninguna
    ok(nDif === 40, 'lista 40 códigos con diferencia (lista ' + nDif + ')');
    await pag.evaluate(() => { pvReconteoScan('7750000000010'); pvReconteoScan('7750000000010'); pvReconteoAjustar('7750000000045', 0); });
    await pag.screenshot({ path: path.join(process.env.CAPTURAS || '.', 'reconteo.png') });
    await pag.evaluate(() => pvReconteoAplicar()); await confirmar(); await espera(400);
    const r0 = await pag.evaluate(() => maestroMap.get('7750000000010').real);
    ok(r0 === 2, 'el código recontado quedó con 2 (quedó ' + r0 + ')');
    ok(await pag.evaluate(() => pvReconteoLista().length) === 39, 'quedan 39 diferencias');
    ok(await pag.evaluate(() => maestroMap.get('7750000000045').real) === 0, 'el código marcado NO HAY quedó en 0');
    ok(await pag.evaluate(() => historial.length) === 41, 'el conteo total pasó de 40 a 41 lecturas');

    console.log('6. Almacén: kardex y stock bajo');
    await pag.evaluate(() => { seleccionarModo('alm'); almMap = new Map([['7750000000001', { desc: 'POLO TEST', stock: 3 }], ['7750000000002', { desc: 'JEAN TEST', stock: 0 }]]); almModo = 'retiro'; almRegistrarPorCodigo('7750000000001', '', 1); almModo = 'ingreso'; almRegistrarPorCodigo('7750000000001', '', 2); almDeshacer(); });
    await espera(600);
    const kx = await pag.evaluate(async () => (await pvAll('kardex')).map(e => e.tipo));
    ok(kx.includes('RETIRO') && kx.includes('INGRESO') && kx.includes('DESHACER INGRESO'), 'kardex registra retiro, ingreso y deshacer (' + kx.join(', ') + ')');
    await pag.evaluate(() => pvKardexAbrir()); await espera(600);
    ok(await pag.evaluate(() => document.querySelectorAll('#pv-kx-lista > div').length) === 3, 'el kardex muestra los 3 movimientos');
    await pag.screenshot({ path: path.join(process.env.CAPTURAS || '.', 'kardex.png') });
    await pag.evaluate(() => { pvCerrar('pv-kardex'); pvStockBajoAbrir(); }); await espera(300);
    ok(await pag.evaluate(() => _pvBajo.length) === 2, 'stock bajo lista 2 códigos (≤ 2 unidades)');
    await pag.evaluate(() => pvCerrar('pv-bajo'));

    console.log('7. Respaldo completo y restauración');
    await pag.evaluate(() => { seleccionarModo('comp'); pvRespaldoExportar(); });
    await pag.waitForSelector('#modal-confirm', { state: 'visible' });
    const [desc] = await Promise.all([pag.waitForEvent('download'), pag.click('#btn-confirm-replace')]);
    const archivo = path.join(require('os').tmpdir(), 'pieers_resp_prueba.json');
    await desc.saveAs(archivo);
    const resp = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    ok(resp.app === 'PIEERS PRO' && resp.vivo && resp.vivo.hist.length === 41 && resp.kardex.length === 3, 'el archivo trae conteo (41) y kardex (3)');
    ok(!('pieers_dev_id' in resp.ls), 'el archivo no copia la identidad del celular');
    await conAppCerrada(() => new Promise(r => { localStorage.clear(); const q = indexedDB.deleteDatabase('pieers_respaldo'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
    await abrir();
    await pag.evaluate(o => pvRespaldoAplicar(o), resp);
    await pag.waitForEvent('load', { timeout: 8000 }).catch(() => {});
    await pag.waitForFunction(() => typeof seleccionarModo === 'function'); await pag.addStyleTag({ content: '#sy-login{display:none!important}' }); await espera(500);
    await pag.evaluate(() => seleccionarModo('comp')); await espera(600);
    ok(await pag.evaluate(() => historial.length) === 41, 'después de restaurar, el conteo tiene 41 lecturas');

    console.log('8. Respaldo en Google Drive (Drive simulado)');
    const drive = {};   // imita al Apps Script: guarda lo que llega por POST
    await pag.route(/pieers-proxy\.jcabanillas341\.workers\.dev/, async r => {
        const q = new URL(r.request().url()).searchParams;
        if (r.request().method() === 'POST') {
            const p = JSON.parse(r.request().postData());
            if (p.pass !== 'clave-prueba') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Contraseña incorrecta' }) });
            drive['f-' + p.dev] = { id: 'f-' + p.dev, name: 'PIEERS_' + p.dev + '.json.gz', data: p.data, fecha: Date.now(), size: p.data.length * 0.75, desc: JSON.stringify(p.info) };
            return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true }) });
        }
        // Ver y descargar respaldos exige la contraseña de ADMINISTRADOR
        if (q.get('pass') !== 'admin-prueba') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Contraseña incorrecta' }) });
        if (q.get('action') === 'backup_list') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, files: Object.values(drive).map(f => ({ id: f.id, name: f.name, size: f.size, fecha: f.fecha, desc: f.desc })) }) });
        if (q.get('action') === 'get') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, name: drive[q.get('id')].name, data: drive[q.get('id')].data }) });
        r.fulfill({ contentType: 'application/json', body: '{"ok":false}' });
    });
    await pag.evaluate(() => localStorage.setItem('pieers_drive_pass', 'clave-prueba'));
    ok(await pag.evaluate(() => pvDriveSubir(true)) === true, 'el respaldo se sube a Drive');
    const subido = Object.values(drive)[0];
    ok(subido && subido.data.length < 40000, 'el respaldo va comprimido (' + (subido ? Math.round(subido.data.length / 1024) : 0) + ' KB)');
    ok(subido && JSON.parse(subido.desc).lecturas === 41, 'Drive guarda cuántas lecturas tiene');
    await conAppCerrada(() => new Promise(r => { localStorage.clear(); localStorage.setItem('pieers_drive_pass', 'clave-prueba'); const q = indexedDB.deleteDatabase('pieers_respaldo'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
    await abrir();
    await pag.evaluate(() => { _pvAdminPass = 'admin-prueba'; pvDriveAbrir(); pvDriveListar(); }); await espera(800);
    await pag.screenshot({ path: path.join(process.env.CAPTURAS || '.', 'drive.png') });
    await pag.evaluate(id => pvDriveRestaurar(id), subido.id);
    await confirmar();
    await pag.waitForEvent('load', { timeout: 8000 }).catch(() => {});
    await pag.waitForFunction(() => typeof seleccionarModo === 'function'); await pag.addStyleTag({ content: '#sy-login{display:none!important}' }); await espera(500);
    await pag.evaluate(() => seleccionarModo('comp')); await espera(600);
    ok(await pag.evaluate(() => historial.length) === 41, 'después de borrar el celular, se restauró desde Drive con 41 lecturas');
    console.log('9. Solo el administrador ve los respaldos');
    const vendedor = await pag.evaluate(() => {
        const cfg = syCfg, ses = sySes; syCfg = { url: 'x' }; sySes = { id: 'v1', n: 'Vendedor', r: 'vendedor' };
        _pvAdminPass = ''; pvDriveAbrir();
        const r = { boton: !!document.querySelector('#pv-drive button[onclick="pvDriveListar()"]'), esAdmin: pvEsAdmin() };
        pvRespaldoExportar(); r.dialogo = document.getElementById('modal-confirm').style.display === 'flex';
        syCfg = cfg; sySes = ses; pvCerrar('pv-drive'); return r;
    });
    ok(!vendedor.esAdmin && !vendedor.boton, 'un vendedor no ve el botón de respaldos de Drive');
    ok(!vendedor.dialogo, 'un vendedor no puede descargar el respaldo completo');
    const conClaveDrive = await pag.evaluate(() => new Promise(r => gasRequest({ action: 'backup_list', pass: pvDrivePass() }, (e, d) => r(d && d.ok))));
    ok(conClaveDrive === false, 'con la contraseña de Drive de todos NO se pueden listar los respaldos');
    await pag.evaluate(() => localStorage.setItem('pieers_drive_pass', 'mala'));
    ok(await pag.evaluate(() => pvDriveSubir(false)) === false && await pag.evaluate(() => localStorage.getItem('pieers_drive_error')) === 'Contraseña incorrecta', 'con contraseña equivocada avisa el error');

    console.log('10. Asistencia: no se pierde aunque la memoria esté llena y se actualice la app');
    // Nube simulada (Firebase). Primero sin internet: todo envío falla.
    let nubeOnline = false; const nube = [];
    await pag.route(/prueba-default-rtdb\.firebaseio\.com/, async r => {
        if (!nubeOnline) return r.abort();
        const m = r.request().method(), u = new URL(r.request().url()).pathname;
        if (m !== 'GET') nube.push({ m, p: u.replace(/^\/pieers\/[^/]+\//, '').replace(/\.json$/, ''), d: r.request().postData() });
        r.fulfill({ contentType: 'application/json', body: 'null' });
    });
    const asisId = await pag.evaluate(() => {
        syCfg = { url: 'https://prueba-default-rtdb.firebaseio.com', clave: 'tiendaprueba12345678' };
        localStorage.setItem('pieers_sync_cfg', JSON.stringify(syCfg));
        sySes = { id: 'u1', n: 'Ana Prueba', r: 'vendedor' };
        // Memoria normal llena: la cola no se puede guardar ahí
        const orig = Storage.prototype.setItem;
        Storage.prototype.setItem = function(k, v) { if (k === 'pieers_sync_cola') throw new Error('QuotaExceededError'); return orig.apply(this, arguments); };
        window.PV_ALARMA_SEG = 1;   // en la prueba la alarma suena al segundo
        _asi.foto = 'data:image/jpeg;base64,AAAA'; _asi.tipo = 'INGRESO'; _asi.huella = ''; _asi.horaOCR = '08:01';
        try { asiGuardar('2026-11-29', '08:01', false); } catch(e) {}   // la pantalla de asistencia no está abierta en la prueba
        return syCola.find(o => /^asistencia\//.test(o.p)).d.id;
    });
    await espera(3500);
    ok(await pag.evaluate(() => !localStorage.getItem('pieers_sync_cola')), 'la memoria normal NO pudo guardar la cola (simulado)');
    ok(await pag.evaluate(() => !!document.getElementById('pv-asis-alarma')), '🔔 suena la alarma y aparece el aviso rojo: la asistencia aún no se envía');
    // El vendedor toca "ACTUALIZAR AHORA" sin internet → la app se recarga
    await pag.evaluate(() => { window.pAvisoNuevaVersion('v99.0'); document.getElementById('p-nv-si').click(); });
    await pag.waitForEvent('load', { timeout: 30000 }).catch(() => {});
    await pag.waitForFunction(() => typeof seleccionarModo === 'function'); await pag.addStyleTag({ content: '#sy-login{display:none!important}' });
    await espera(2500);
    const recuperada = await pag.evaluate(() => syCola.filter(o => /^(asistencia|asisFotos)\//.test(o.p)).length);
    ok(recuperada === 2, 'después de actualizar, la asistencia y su foto siguen pendientes (' + recuperada + ')');
    // Vuelve el internet → llega a la nube con el formato de siempre
    nubeOnline = true;
    await pag.evaluate(() => syFlush()); await espera(3500);
    ok(await pag.evaluate(() => !document.getElementById('pv-asis-alarma')), 'al enviarse, el aviso rojo desaparece');
    const reg = nube.find(x => x.p === 'asistencia/2026-11-29/' + asisId);
    ok(!!nube.find(x => x.p === 'asisFotos/' + asisId), 'la foto llegó a la nube');
    const d = reg ? JSON.parse(reg.d) : {};
    ok(reg && reg.m === 'PUT' && ['id', 'u', 'n', 'tipo', 'fecha', 'hora', 'ts'].every(k => k in d), 'la asistencia llegó en asistencia/<fecha>/<id> con sus datos (formato que lee el administrador)');
    await pag.evaluate(() => { syCfg = null; sySes = null; localStorage.removeItem('pieers_sync_cfg'); });

    console.log('11. Las mejoras visuales son solo para el administrador');
    const vista = await pag.evaluate(() => {
        const cfg = syCfg, ses = sySes, r = {};
        syCfg = { url: 'https://x.firebaseio.com', clave: 'tiendaprueba12345678' };
        sySes = { id: 'a1', n: 'Admin', r: 'admin' }; syAplicarRol(); r.admin = document.documentElement.classList.contains('pv-adm');
        sySes = { id: 'v1', n: 'Vendedor', r: 'vendedor' }; syAplicarRol(); r.vendedor = document.documentElement.classList.contains('pv-adm');
        syCfg = cfg; sySes = ses; syAplicarRol(); return r;
    });
    ok(vista.admin === true, 'el administrador ve el diseño nuevo');
    ok(vista.vendedor === false, 'el vendedor sigue viendo la app como siempre');

    console.log('12. Escanear con la cámara (todos los usuarios)');
    const cam = await pag.evaluate(async () => {
        const r = {}, cfg = syCfg, ses = sySes;
        // Lector de códigos simulado: "ve" los códigos de esta lista, uno por ciclo
        window._camCola = ['7750000000020', '7750000000020', '7750000000021'];
        window.BarcodeDetector = class { detect() { const c = window._camCola.shift(); return Promise.resolve(c ? [{ rawValue: c }] : []); } };
        syCfg = { url: 'https://x.firebaseio.com', clave: 'tiendaprueba12345678' };
        sySes = { id: 'v1', n: 'Vendedor', r: 'vendedor' }; syAplicarRol();
        await pvCamAbrir(); r.vendedorAbre = document.getElementById('pv-cam') ? document.getElementById('pv-cam').style.display === 'flex' : false;
        pvCamCerrar(); window._camCola = ['7750000000020', '7750000000020', '7750000000021'];
        sySes = { id: 'a1', n: 'Admin', r: 'admin' }; syAplicarRol();
        seleccionarModo('comp'); const antes = historial.length;
        await pvCamAbrir();
        await new Promise(res => setTimeout(res, 1500));
        r.leidas = historial.length - antes;
        r.ultimo = historial[historial.length - 1];
        pvCamCerrar();
        r.camApagada = !document.getElementById('pv-cam') || document.getElementById('pv-cam').style.display === 'none';
        // v28.54: en CONSULTA la cámara queda encendida en la misma pantalla y cada lectura cambia el precio
        seleccionarModo('stock');
        window._camCola = ['PPR0DLX0BL109', 'PPR0DLX0BL109', 'PPR0AU20RJ002'];
        let consultado = ''; const vistos = [];
        const _orig = csOnBarcodeInput; csOnBarcodeInput = function(v) { consultado = v; vistos.push(v); try { return _orig.apply(this, arguments); } catch(e) {} };
        await pvCamAbrir();
        await new Promise(res => setTimeout(res, 1200));
        r.consultado = vistos.join(); const pc = document.getElementById('pv-cam'), q = pc.getBoundingClientRect();
        r.consultaSigue = _pvCamFijaAbierta() && !!_pvCam && getComputedStyle(pc).position === 'relative' && q.height > 170 && q.height < 190 && q.width > 200 && !!pc.closest('#vista-stock');
        r.soloX = [...pc.querySelectorAll('button, .pv-cam-ult, label')].filter(e => e.getClientRects().length).map(e => e.textContent).join() === '✕'; { const o = pvCamLeerTexto; let n = 0; pvCamLeerTexto = () => { n++; }; pc.querySelector('.pv-cam-marco').click(); pvCamLeerTexto = o; r.tocar = n === 1; }
        let z = 0; pvCamZoomPreparar({ applyConstraints: o => { z = o.advanced[0].zoom; return Promise.resolve(); } }, { zoom: { min: 0.6, max: 8 } }); r.lejos = z === 1;
        const seVe = q => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0; }, arriba = ['.header-app', '#cs-name-search', '#cs-db-badge'];
        const nom = document.getElementById('cs-nombre-articulo'), nd = nom.style.display; nom.style.display = 'block'; r.oculta = !arriba.some(seVe) && nom.getBoundingClientRect().top >= pc.getBoundingClientRect().bottom; nom.style.display = nd;
        const tapa = document.createElement('div'); tapa.style.cssText = 'position:fixed;inset:0;z-index:99999'; document.body.appendChild(tapa); window._camCola = ['PPR0E581RJ002']; await new Promise(z => setTimeout(z, 400)); tapa.remove(); r.tapada = vistos.length === 2;
        const bc = document.querySelector('#vista-stock .pv-cam-btn'), st = _pvCam.stream; pc.querySelector('#pv-cam-x').click(); r.vuelve = arriba.every(seVe); r.toca = !!bc && !_pvCam && pc.style.display === 'none' && st.getTracks().every(t => t.readyState === 'ended');
        const ab = pvCamAbrir(); pvCamCerrar(); await ab; r.carrera = !_pvCam && pc.style.display === 'none';
        await pvCamAbrir(); volverSelector(); r.sale = !_pvCam && pc.style.display === 'none'; seleccionarModo('comp'); await pvCamAbrir(); r.grande = document.getElementById('pv-cam-ocr').getClientRects().length && document.getElementById('pv-cam-cerrar').getClientRects().length && !document.getElementById('pv-cam-x').getClientRects().length && !pc.classList.contains('pv-fija') && pc.parentNode === document.body; pvCamCerrar(); csOnBarcodeInput = _orig;
        syCfg = cfg; sySes = ses; syAplicarRol();
        return r;
    });
    ok(cam.vendedorAbre === true, 'un vendedor también puede abrir la cámara');
    ok(cam.leidas === 2 && cam.ultimo === '7750000000021', 'la cámara suma al conteo (2 prendas; la misma prenda frente a la cámara no se cuenta 2 veces)');
    ok(cam.camApagada, 'al cerrar, la cámara se apaga');
    ok(cam.consultado === 'PPR0DLX0BL109,PPR0AU20RJ002' && cam.consultaSigue && cam.lejos && cam.soloX && cam.oculta && cam.vuelve && cam.tocar && cam.tapada && cam.toca && cam.carrera && cam.sale && cam.grande, 'en Consulta: la cámara sigue encendida en la misma pantalla y lee una prenda tras otra ' + JSON.stringify(cam));

    console.log('13. Leer texto de la etiqueta (OCR)');
    const ocr = await pag.evaluate(() => {
        const antes = csStockDB;
        csStockDB = { PR0E6F0: { desc: 'PIEERS MOCH HILSON CAB', sizes: ['09'], colors: [{ code: 'NE1', name: 'NEGRO', stocks: { '09': 4 }, total: 4 }] },
                      PR0DLX0: { desc: 'PIEERS POLO BOX FIT', sizes: ['09'], colors: [{ code: 'BL1', name: 'BLANCO', stocks: { '09': 2 }, total: 2 }] } };
        const idx = pvOcrIndice();
        // Textos REALES que sacó el lector de la foto de la etiqueta (confunde 0/O y 6/G)
        const r = {
            codigo: pvOcrInterpretar('| PIEERS Fries St 109.00 |\nPIEERS MOCH HILSON CAB\nTE |\nPPROEGFONE109\n', idx).codigo,
            sinP: pvOcrInterpretar('°PROEGFONET09\n', idx),
            nombre: pvOcrInterpretar('l PIEERS Ve EE TE |\nPIEERS MOCH HILSON CAB\nOL OI\n', idx).nombre,
            modelo1: pvOcrInterpretar('PIEERS MOCH HILSON CAB\n', idx).modelo1,
            nada: pvOcrInterpretar('hola 123', idx),
            // Lectura borrosa real (faltan letras, T por 1, un 0 de más)
            borroso: pvOcrInterpretar('E OC sze ST MEN\nLo ROEGFONETO09 : (\n', idx).codigo
        };
        // Dos tallas del mismo modelo: si el texto se parece igual a las dos, NO adivina
        csStockDB.PR0E6F0.colors[0].stocks['10'] = 1;
        r.empate = pvOcrInterpretar('PPROEGFONE1', pvOcrIndice()).codigo || '';
        csStockDB = antes; return r;
    });
    ok(ocr.codigo === 'PPR0E6F0NE109', 'el código impreso leído como PPROEGFONE109 se corrige a PPR0E6F0NE109');
    ok(ocr.sinP.codigo === 'PPR0E6F0NE109' || ocr.sinP.modelo === 'PR0E6F0', 'aunque falte la primera letra, reconoce la prenda o su modelo');
    ok(ocr.nombre === 'PIEERS MOCH HILSON CAB', 'reconoce el nombre de la prenda');
    ok(ocr.modelo1 === 'PR0E6F0', 'si el nombre es de un solo modelo, sabe cuál es (va directo a su stock)');
    ok(!ocr.nada.codigo && !ocr.nada.nombre, 'un texto que no es de etiqueta no da resultado');
    ok(ocr.borroso === 'PPR0E6F0NE109', 'una lectura borrosa (ROEGFONETO09) igual encuentra la prenda correcta');
    ok(ocr.empate === '', 'si el texto se parece igual a dos tallas, no adivina');

    console.log('14. Stock del almacén: se reemplaza directo, sin preguntar');
    const carga = await pag.evaluate(async () => {
        seleccionarModo('alm');
        almMap = new Map([['7750000000001', { desc: 'VIEJO', stock: 9 }], ['7750000000002', { desc: 'VIEJO 2', stock: 1 }]]);
        _cargarResultadosEnModulo([{ codigo: '7750000000001', descripcion: 'POLO NUEVO', cantidad: 3 }, { codigo: '7750000000003', descripcion: 'JEAN NUEVO', cantidad: 5 }], 'alm', 'stock_hoy.xlsx');
        await new Promise(r => setTimeout(r, 400));
        const r = { pregunto: document.getElementById('modal-confirm').style.display === 'flex', codigos: almMap.size, stock1: (almMap.get('7750000000001') || {}).stock };
        // Inventario (guías) sigue preguntando AGREGAR / REEMPLAZAR
        seleccionarModo('comp'); maestroMap = new Map([['7750000000009', { exp: 1, real: 0 }]]);
        _cargarResultadosEnModulo([{ codigo: '7750000000010', descripcion: 'GUIA', cantidad: 2 }], 'comp', 'guia.xlsx');
        await new Promise(r => setTimeout(r, 300));
        r.compPregunta = document.getElementById('modal-confirm').style.display === 'flex';
        try { cerrarConfirm(); } catch(e) {}
        return r;
    });
    ok(!carga.pregunto && carga.codigos === 2 && carga.stock1 === 3, 'el stock nuevo reemplaza al anterior sin preguntar (2 códigos, el 001 con 3)');
    ok(carga.compPregunta, 'la carga de guías en Inventario sigue preguntando AGREGAR / REEMPLAZAR');

    console.log('15. Carpeta STOCK: subir = reemplazar + cargar + enviar');
    const stk = await pag.evaluate(async () => {
        const r = { envios: 0 }, oSub = _sySubirArchivos, oDp = driveProcesar, oEleg = _syElegirArchivos, oEnv = syBasesEnviar, oCfg = syCfg, oSes = sySes;
        syCfg = { url: 'https://x.firebaseio.com', clave: 'tiendaprueba12345678' }; sySes = { id: 'a1', n: 'Admin', r: 'admin' };
        syBasesEnviar = async (modo) => { r.envios++; r.modoEnvio = modo; r.enviadoTrasCargar = !!r.cargo; return true; };
        syCarpetas = { d1: { n: 'STOCK', files: { f0: { n: 'stock_ayer.csv' } } }, d2: { n: 'GUÍAS', files: {} } };
        _sySubirArchivos = async (dest, files, reemplazar) => { r.subio = { cid: dest.cid, n: files.length, reemplazar }; return 1; };
        // la carga real termina guardando la base (csSaveDB); aquí se simula eso un momento después
        driveProcesar = (ab, tipo) => { setTimeout(() => { r.cargo = { tipo, bytes: ab.byteLength, modulo: modoActual }; try { csSaveDB('GUIA_WAMA', 1); } catch(e) {} }, 200); };
        _syElegirArchivos = () => { r.dialogo = true; };
        await pvStockSubirCargarEnviar('d1', new File(['CODIGO,LINEA\n'], 'stock.csv', { type: 'text/csv' }));
        r.noAuto = _syNoAutoHasta;
        await new Promise(res => setTimeout(res, 3500));   // por si el envío automático intentara repetirlo
        _sySubirArchivos = oSub; driveProcesar = oDp; _syElegirArchivos = oEleg; syBasesEnviar = oEnv; syCfg = oCfg; sySes = oSes;
        r.esStock = _pvEsCarpetaStock('d1'); r.guiasNo = _pvEsCarpetaStock('d2');
        return r;
    });
    ok(stk.esStock && !stk.guiasNo, 'reconoce la carpeta STOCK (y no las demás)');
    ok(stk.subio && stk.subio.cid === 'd1' && stk.subio.reemplazar === true, 'sube el archivo reemplazando el anterior');
    ok(stk.cargo && stk.cargo.tipo === 'guia-cs' && stk.cargo.modulo === 'stock' && stk.cargo.bytes > 0, 'lo carga como base de Consultar precio y stock');
    ok(stk.noAuto === 0 && !stk.dialogo, 'sin preguntas');
    ok(stk.envios === 1 && stk.enviadoTrasCargar, 'apenas termina de cargar, se envía a todos (una sola vez)');

    console.log('16. Memorándums: gana el precio más económico');
    const memo = await pag.evaluate(() => {
        // Fila real del memorándum de camisas: etiqueta 169.90, DESC PRP 59.90, PRECIO PROP 59.90, "PROMO COMBO CAMISA 2X99.90"
        const H = { etiq: 0, dprp: 1, pprop: 2, pact: -1, pcombo: -1 };
        const fila = _pPreciosFila([169.9, 59.9, 59.9], H, 'combo', 'PROMO COMBO CAMISA 2X99.90');
        // Tabla: con varias promociones de varios memorándums, solo la más económica
        const antes = csPreciosDB;
        csPreciosDB = { CO0CFU0: { etiqueta: 169.9, menor: 59.9, mayor: 49.95, oferta: 0, menorLibro: 'Memorandum camisas', mayorLibro: 'Memorandum camisas', libros: ['MemorandumOCtubre', 'Memorandum promocion', 'Memorandum camisas'],
            promos: [{ nombre: 'PROMO CAMISA MJ', precio: 69.9, libro: 'MemorandumOCtubre' }, { nombre: 'PROMO COMBO CAMISA 2X129.90', precio: 64.95, libro: 'Memorandum promocion' },
                     { nombre: 'PROMO COMBO CAMISA 2X99.90', precio: 49.95, tipo: 'combo', libro: 'Memorandum camisas' }] } };
        let el = document.getElementById('cs-ref-precios'), nuevo = false; if (!el) { el = document.createElement('div'); el.id = 'cs-ref-precios'; document.body.appendChild(el); nuevo = true; }
        _csRefPintar('CO0CFU0');
        const filas = [...el.querySelectorAll('.rp-tab tr')].slice(1).map(tr => [...tr.children].map(td => td.textContent));
        const caja = [...el.querySelectorAll('.rp-lbl')].map(x => x.textContent);
        csPreciosDB = antes; if (nuevo) el.remove(); else el.innerHTML = '';
        return { me: fila.me, ma: fila.ma, filas, caja };
    });
    ok(memo.me === 59.9 && memo.ma === 49.95, 'en un combo se guarda el precio unitario (59.90) y el del combo (49.95 c/u)');
    ok(memo.caja.includes('Precio Unitario'), 'el cuadro dice "Precio Unitario" (como en WAMA)');
    ok(memo.filas.length === 2 && /UNITARIO/.test(memo.filas[0][0]) && memo.filas[0][2] === '59.90' && /2X99\.90/.test(memo.filas[1][0]) && memo.filas[1][2] === '49.95' && memo.filas.every(f => f.length === 3),
       'la tabla muestra el precio unitario (59.90) y el combo (49.95 c/u), sin decir de qué memorándum');

    console.log('17. Guías: cuántas prendas y códigos trae cada una');
    const guia = await pag.evaluate(async () => {
        try { window.pXlsxCargar && window.pXlsxCargar(); } catch(e) {}
        for (let i = 0; i < 60 && !window.XLSX; i++) await new Promise(r => setTimeout(r, 250));
        if (!window.XLSX) return { sinXlsx: true };
        // Guía WAMA: modelo PR0E6F0 con tallas S y M; NEGRO 3 S + 2 M, AZUL 1 S → 6 prendas, 3 códigos
        const fila = (o) => { const a = []; Object.keys(o).forEach(k => a[+k] = o[k]); for (let i = 0; i < 60; i++) if (a[i] === undefined) a[i] = ''; return a; };
        const aoa = [fila({ 0: 'PR0E6F0', 5: 'MOCHILA HILSON', 21: 'S', 25: 'M' }), fila({ 8: 'NE1', 11: 'NEGRO', 21: 3, 25: 2 }), fila({ 8: 'AZ1', 11: 'AZUL', 21: 1, 25: 0 })];
        const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Guia');
        const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const c = await pvGuiaContar(ab);
        const html = pvGuiaCntHtml('dG', 'f1', { n: 'g.xlsx', u: c && c.u, k: c && c.k, i: c && c.i });
        return { c, html };
    });
    if (guia.sinXlsx) console.log('  ⚠️ sin librería de Excel en esta máquina: se omite');
    else {
        ok(guia.c && guia.c.u === 6 && guia.c.k === 3, 'cuenta 6 prendas y 3 códigos en la guía (' + JSON.stringify(guia.c) + ')');
        ok(/6<\/b> prendas · 3 códigos/.test(guia.html), 'muestra "🧮 6 prendas · 3 códigos" en el archivo');
    }

    console.log('18. La alarma de asistencia suena (no solo vibra)');
    await pag.mouse.click(5, 5);   // un toque del usuario activa el sonido
    await espera(400);
    const son = await pag.evaluate(async () => {
        const r = { listo: _pvAudioListo };
        let plays = 0; const orig = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() { plays++; return orig.apply(this, arguments); };
        pvAlarmaAsis();
        HTMLMediaElement.prototype.play = orig;
        r.reproducido = plays > 0;
        // el sonido grabado es un audio válido de ~1,7 s
        r.duracion = await new Promise(res => { const a = new Audio(_pvWavAlarma()); a.onloadedmetadata = () => res(Math.round(a.duration * 10) / 10); a.onerror = () => res(-1); setTimeout(() => res(-2), 4000); });
        try { _pvAlarmaAudio.pause(); } catch(e) {}
        return r;
    });
    ok(son.listo, 'con un toque, el sonido queda activado');
    ok(son.reproducido, 'la alarma reproduce el sonido grabado');
    ok(son.duracion === 1.7, 'el sonido de alarma es un audio válido de 1,7 s (' + son.duracion + ')');

    console.log('19. Avisos de asistencia: solo por Telegram (la app no notifica)');
    const av = await pag.evaluate(async () => {
        const r = {}, oEsc = syEscuchar, oCfg = syCfg, oSes = sySes; let escucha = false;
        syEscuchar = (nombre) => { if (nombre === 'pv-asis') escucha = true; };
        syCfg = { url: 'https://x.firebaseio.com', clave: 'tiendaprueba12345678' };
        sySes = { id: 'a1', n: 'Jorge', r: 'admin' }; pvAvIniciar(); pvAvBoton(); pvInicioAdmin();
        r.escucha = escucha; r.boton = !!document.getElementById('pv-av-btn') || !!document.getElementById('pv-op-avisos');
        syEscuchar = oEsc; syCfg = oCfg; sySes = oSes;
        return r;
    });
    ok(!av.escucha, 'el administrador ya no recibe avisos dentro de la app');
    const av2 = await pag.evaluate(async () => {
        const oT = showToast; let t = 0; showToast = () => { t++; };
        pvAvRecibir({ z1: { id: 'z1', u: 'u9', n: 'Rosa', tipo: 'ENTRADA', hora: '09:01' } });
        const n = await pvAvNotificar('x', 'y'); showToast = oT;
        return { t, n, timers: /setInterval\(\(\) => pvAvIniciar\(\)/.test(document.documentElement.innerHTML) };
    });
    ok(av2.t === 0 && av2.n === false && av2.timers, 'aunque llegue una marcación, la app no muestra ni notifica nada (el temporizador ya no la reactiva)');
    ok(!av.boton, 'ya no está el botón "Avisos de asistencia"');

    console.log('20. Aviso por Telegram cuando llega una asistencia');
    const tg = [];
    await pag.route(/telegram-prueba-default-rtdb\.firebaseio\.com/, r => r.fulfill({ contentType: 'application/json', body: 'null' }));
    await pag.route(/pieers-proxy\.jcabanillas341\.workers\.dev/, r => { if (r.request().method() === 'POST') tg.push(JSON.parse(r.request().postData())); r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
    await pag.evaluate(async () => {
        const oCfg = syCfg; syCfg = { url: 'https://telegram-prueba-default-rtdb.firebaseio.com', clave: 'tiendaprueba12345678' };
        localStorage.removeItem('pieers_tg_avisados');
        const r = { id: 'asTG1', u: 'u1', n: 'Nilson', tipo: 'ENTRADA', fecha: '2026-12-09', hora: '08:40', ts: 1, obs: '' };
        await syReq('PUT', 'asistencia/2026-12-09/asTG1', r);
        await new Promise(res => setTimeout(res, 400));
        await syReq('PUT', 'asistencia/2026-12-09/asTG1', r);      // la cola la reenvía: no se repite el aviso
        await syReq('PUT', 'asisFotos/asTG1', 'data:image/jpeg;base64,AAAA');   // la foto no avisa
        await new Promise(res => setTimeout(res, 400));
        syCfg = oCfg;
    });
    ok(tg.length === 1 && tg[0].action === 'tg_asis' && tg[0].n === 'Nilson' && tg[0].tipo === 'ENTRADA' && tg[0].hora === '08:40', 'al llegar la asistencia a la nube se manda UN aviso a Telegram con nombre, tipo y hora');

    console.log('21. Opciones del administrador en el inicio');
    const ini = await pag.evaluate(() => {
        const oCfg = syCfg, oSes = sySes, r = {};
        const ver = () => ['pv-op-drive'].map(id => { const e = document.getElementById(id); return !!e && e.style.display !== 'none'; });
        syCfg = { url: 'https://x.firebaseio.com', clave: 'tiendaprueba12345678' };
        sySes = { id: 'a1', n: 'Jorge', r: 'admin' }; syAplicarRol(); pvInicioAdmin(); r.admin = ver();
        sySes = { id: 'v1', n: 'Ventas', r: 'vendedor' }; syAplicarRol(); pvInicioAdmin(); r.vendedor = ver(); r.prueba = ['pv-op-tg', 'pv-op-resumen', 'pv-op-fbt', 'pv-tg-btn'].filter(id => document.getElementById(id)).length;
        syCfg = oCfg; sySes = oSes; syAplicarRol();
        return r;
    });
    ok(ini.admin.every(Boolean), 'el administrador ve en el inicio: avisos, probar Telegram y respaldo en Drive');
    ok(ini.vendedor.every(v => !v), 'el vendedor no ve esas opciones');
    ok(ini.prueba === 0, 'ya no hay botones de prueba (Telegram, resumen, dirección)');

    console.log('22. Reporte de movimientos WAMA (una fila por prenda) → inventario');
    const mov = await pag.evaluate(async () => {
        // Reporte como el de "SALIDA X SEGURO": CODIGO=modelo, COLOR=nombre, TALLA=etiqueta, sin código de 13 dígitos
        const V = (c, v) => { const f = new Array(40).fill(''); Object.keys(v).forEach(k => f[k] = v[k]); return f; };
        const aoa = [V(0, { 0: 'EMPRESA: CORPORACION WAMA S.A.C.' }),
            V(0, { 5: 'CODIGO', 10: 'MODELO', 22: 'COLOR', 28: 'TALLA', 31: 'INGRESO', 34: 'EGRESO', 37: 'PREC.UNIT' }),
            V(0, { 2: 98, 5: 'SALIDA X SEGURO', 34: 6 }), V(0, { 4: 'GS/065-0007335', 10: 'CORPORACION WAMA S.A.C.', 34: 6 }),
            V(0, { 5: 'PR009T3', 10: 'PIEERS PANT ELISA DAM', 22: 'CHARCOAL', 29: '32', 31: 0, 34: 1 }),
            V(0, { 5: 'PR009T3', 10: 'PIEERS PANT ELISA DAM', 22: 'CHARCOAL', 29: '36', 31: 0, 34: 2 }),   // 36 no está en el stock: se deduce
            V(0, { 5: 'PR009T3', 10: 'PIEERS PANT ELISA DAM', 22: 'CHARCOAL', 29: '32', 31: 0, 34: 1 }),   // repetida: se suma
            V(0, { 5: 'RP0D6E0', 10: 'REPORTER TSHIRT CAB', 22: 'CHARCOAL', 29: 'XL', 31: 0, 34: 1 }),     // código conocido por el almacén
            V(0, { 5: 'NW0C4A0', 10: 'NEW WAVE PANT', 22: 'MAIZ', 29: 'M', 31: 0, 34: 1 })];                 // modelo sin stock
        const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
        const oCs = csStockDB, oAlm = almMap;
        csStockDB = { PR009T3: { desc: 'PIEERS PANT ELISA', sizes: [], colors: [{ code: '0E6', name: 'Charcoal' }], tallaLabels: { '03': '30', '04': '32', '05': '34' } } };
        almMap = new Map([['PRP0D6E0E1404', { desc: 'REPORTER TSHIRT CHARCOAL T/XL', stock: 3 }]]);
        const res = _convertirGuiaTallasDin(XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }), { type: 'array' }));
        csStockDB = oCs; almMap = oAlm;
        seleccionarModo('comp'); maestroMap = new Map(); guiaMap.clear(); totalEsp = 0;
        _cargarResultadosEnModulo(res, 'comp', 'reporte.xlsx');
        const titulo = document.getElementById('confirm-title').textContent, msg = document.getElementById('confirm-msg').textContent;
        document.getElementById('btn-confirm-yes').click();
        await new Promise(r => setTimeout(r, 300));
        return { cods: res.map(r => r.codigo + ':' + r.cantidad).sort(), pend: res._pendientes.map(p => p.modelo + ' ' + p.talla), titulo, msg,
                 maestro: Array.from(maestroMap.keys()).sort(), total: totalEsp, guia: guiaMap.get('PPR009T30E604') };
    });
    ok(JSON.stringify(mov.cods) === JSON.stringify(['PPR009T30E604:2', 'PPR009T30E606:2', 'PRP0D6E0E1404:1']), 'arma el código de 13 dígitos con el stock (talla 36 deducida, repetidas sumadas) ' + JSON.stringify(mov.cods));
    ok(mov.pend.length === 1 && mov.pend[0] === 'NW0C4A0 M', 'lo que no está en el stock queda aparte, sin inventar códigos');
    ok(/GS\/065-0007335/.test(mov.msg) && /5 prendas/.test(mov.msg) && /1 prendas \(1 artículos\) sin código/.test(mov.msg), 'muestra un resumen antes de cargar');
    ok(['PPR009T30E604', 'PPR009T30E606', 'PRP0D6E0E1404'].every(c => mov.maestro.includes(c)) && mov.total === 5 && mov.guia === 'GS-065-0007335', 'carga 5 prendas al inventario con el nombre de la guía ');

    console.log('23. Guía en texto "código|cantidad" y aprender colores del Excel');
    const txt = await pag.evaluate(async () => {
        ['pieers_mov_dic', 'pieers_mov_filas', 'pieers_txt_ult'].forEach(k => localStorage.removeItem(k));
        const oCs = csStockDB, oAlm = almMap, oDesc = new Map(descripcionMap); csStockDB = {}; almMap = new Map(); descripcionMap.clear();
        const V = v => { const f = new Array(40).fill(''); Object.keys(v).forEach(k => f[k] = v[k]); return f; };
        const fila = (m, d, c, t, q) => V({ 5: m, 10: d, 22: c, 29: t, 31: 0, 34: q });
        const libro = () => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
            V({ 5: 'CODIGO', 10: 'MODELO', 22: 'COLOR', 28: 'TALLA', 31: 'INGRESO', 34: 'EGRESO' }), V({ 4: 'GS/065-0000001' }),
            fila('PR009T3', 'PANT ELISA', 'CHARCOAL', '32', 1), fila('PR009T3', 'PANT ELISA', 'CHARCOAL', '34', 2),
            fila('PR009T3', 'PANT ELISA', 'BORGONA', '32', 3), fila('PR0DYJ0', 'PANT MODELS', 'SURTIDO', '32', 4)]), 'S');
            return XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }), { type: 'array' }); };
        const r = {};
        r.antes = pvConvertirMovDetalle(libro())._pendientes.length;                  // sin TXT ni stock: no inventa
        const t = _convertirStockCSV(parsearCSV('PPR009T30E604|1\nPPR009T30E605|2\nPPR009T3BGN04|3\nZPR0DYJ0SU104|4\n'));
        r.txt = t.map(x => x.codigo + ':' + x.cantidad + ':' + x.descripcion);
        const d = pvConvertirMovDetalle(libro());
        r.despues = d.map(x => x.codigo + ':' + x.cantidad).sort(); r.pend = d._pendientes.length;
        r.cuenta = _convertirStockCSV(parsearCSV('PSX0BCZ0NE103\nPSX0BCZ0NE103\nPSX0BCZ0NE104\n')).map(x => x.codigo + ':' + x.cantidad);
        r.noEs = _convertirStockCSV(parsearCSV('hola mundo\nesto no es una guia\n')).length;
        csStockDB = oCs; almMap = oAlm; oDesc.forEach((v, k) => descripcionMap.set(k, v));
        return r;
    });
    ok(txt.antes === 4, 'el Excel solo (sin código de color) no inventa códigos');
    ok(txt.txt.length === 4 && txt.txt[0] === 'PPR009T30E604:1:PANT ELISA CHARCOAL T/32' && txt.txt[3].startsWith('ZPR0DYJ0SU104:4'), 'el TXT se carga directo con 13 dígitos y toma la descripción del Excel ' + JSON.stringify(txt.txt));
    ok(JSON.stringify(txt.despues) === JSON.stringify(['PPR009T30E604:1', 'PPR009T30E605:2', 'PPR009T3BGN04:3', 'ZPR0DYJ0SU104:4']) && txt.pend === 0, 'después de ver el TXT, el Excel solo ya sale con los códigos correctos (P y Z) ' + JSON.stringify(txt.despues));
    ok(JSON.stringify(txt.cuenta) === JSON.stringify(['PSX0BCZ0NE103:2', 'PSX0BCZ0NE104:1']), 'un código por línea también vale (se suman)');
    ok(txt.noEs === 0, 'un texto que no es guía no se carga');

    console.log('24. Qué guía es, de dónde viene y su detalle');
    const gd = await pag.evaluate(async () => {
        const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
            ['MOVIMIENTOS DE TIENDAS'], ['TIPO MOVIMIENTO:', 'SALIDA X TRASPASO', '', 'FECHA:', '12/12/2026'],
            ['TIENDA ORIGEN:', 'CAJAMARCA', '', 'TIENDA DESTINO:', 'TRUJILLO MALL'], ['NRO. GUIA:', 'T065-0004583'], [],
            ['PR009T3', 'PIEERS PANT ELISA DAM', '28', '30', '32'], ['', '0E6', 'CHARCOAL', 1, 2, 0]]), 'S');
        const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const oC = syCarpetas, oT = _syOffTiene, oG = _syOffGet;
        syCarpetas = { c1: { n: 'GUIAS', files: { f1: { n: '004583.xlsx', s: 1, ts: 1 } } } };
        _syOffTiene = () => true; _syOffGet = async () => ab;
        const c = await pvGuiaContar(ab.slice(0));
        const html = pvGuiaCntHtml('c1', 'f1', Object.assign({}, syCarpetas.c1.files.f1, c)).replace(/<[^>]+>/g, ' ');
        await pvGuiaDetalle('c1', 'f1');
        const det = document.getElementById('pv-guia-det').innerText;
        pvCerrar('pv-guia-det'); syCarpetas = oC; _syOffTiene = oT; _syOffGet = oG;
        return { u: c.u, k: c.k, html, det };
    });
    ok(gd.u === 3 && gd.k === 2, 'cuenta las prendas de la guía');
    ok(/SALIDA X TRASPASO · De CAJAMARCA → TRUJILLO MALL · Doc T065-0004583 · 12\/12\/2026/.test(gd.html) && /Ver detalle/.test(gd.html), 'debajo del archivo dice qué guía es y de dónde viene ' + gd.html.trim());
    ok(/TRUJILLO MALL/.test(gd.det) && /PPR009T30E603/.test(gd.det) && /PRENDAS/.test(gd.det), 'el detalle muestra la cabecera y las prendas con su código');

    console.log('25. Cargar: desde mis bases compartidas o desde este equipo (sin Drive)');
    const cm = await pag.evaluate(async () => {
        const r = {}, oA = syActivo, oR = syReq, oP = pPuede, oT = _syCargarDeCarpetaTipo, oC = syCarpetas;
        ['comp', 'alm', 'cs'].forEach(m => { abrirSubCarga(m); const t = document.getElementById('subcarga-opciones').innerText;
            r[m] = { nube: document.querySelectorAll('#subcarga-opciones .pv-carga-nube').length, local: document.querySelectorAll('#subcarga-opciones .pv-carga-local').length, drive: /Drive/i.test(t) }; });
        syActivo = () => true; pPuede = () => true;
        syReq = async (m, p) => p === 'carpetas' ? { c1: { n: 'MEMORÁNDUM', files: { f1: { n: 'Memorandum Diciembre.xlsx', ts: 1 } } }, c2: { n: 'STOCK', files: { f2: { n: 'stock.csv', ts: 1 } } } } : null;
        let cargo = null; _syCargarDeCarpetaTipo = (cid, fid, t) => { cargo = [cid, fid, t]; };
        await pvCargarDeCarpetas('precios');
        const body = document.getElementById('sy-body').innerHTML;
        r.aviso = /Memorándum de precios/.test((document.getElementById('pv-carp-para') || {}).innerText || '');
        r.abierta = _syCarpAbiertas.has('c1') && !_syCarpAbiertas.has('c2');
        syCargarDeCarpeta('c1', 'f1'); r.cargo = cargo; r.limpio = _syTipoPedido === '';
        syCerrarModal(); cerrarSubCarga();
        syActivo = oA; syReq = oR; pPuede = oP; _syCargarDeCarpetaTipo = oT; syCarpetas = oC;
        return r;
    });
    ok(['comp', 'alm', 'cs'].every(m => cm[m].nube === cm[m].local && cm[m].nube >= 1 && !cm[m].drive), 'en Inventario, Almacén y Consultar: "📁 Mis bases compartidas" + "📱 Desde este equipo", sin Drive ' + JSON.stringify([cm.comp, cm.alm, cm.cs]));
    ok(cm.aviso && cm.abierta, 'abre tus carpetas con la de MEMORÁNDUM ya abierta y dice para qué eliges el archivo ');
    ok(cm.cargo && cm.cargo.join() === 'c1,f1,precios' && cm.limpio, 'al tocar CARGAR se carga directo como memorándum (sin volver a preguntar)');

    console.log('26. Cambios de precio: se ven todos los memorándums');
    const mm = await pag.evaluate(() => {
        const oR = csLibrosRaw, oL = csLibrosCargados;
        csLibrosRaw = {}; csLibrosCargados = [];
        for (let i = 1; i <= 6; i++) { const n = 'Memorandum ' + i; csLibrosRaw[n] = { PAB1234567890: { etiqueta: 100 + i, menor: 90, mayor: 0, oferta: 0 } }; csLibrosCargados.push({ nombre: n }); }
        csRawGuardar(); const n = Object.keys(csLibrosRaw).length;
        csVerCambiosPrecio(); const ops = document.getElementById('cs-cmb-antes').options.length;
        document.getElementById('modal-cs-cambios').style.display = 'none';
        csLibrosRaw = oR; csLibrosCargados = oL; csRawGuardar();
        return { n, ops };
    });
    ok(mm.n === 6 && mm.ops === 6, 'con 6 memorándums cargados, la lista Antes/Ahora muestra los 6 (antes solo 3) ' + JSON.stringify(mm));

    console.log('27. Menú ordenado');
    const mo = await pag.evaluate(() => {
        const ids = [...document.querySelectorAll('#menuContent > *')].map(e => e.id).filter(Boolean);
        const pos = id => ids.indexOf(id);
        const r = { orden: pos('btn-stock-buscar') < pos('btn-carga-cs') && pos('btn-carga-cs') < pos('btn-modos-cs') && pos('btn-cs-cambios') < pos('btn-stock-export') && pos('btn-stock-export') < pos('btn-stock-borrar') };
        r.nombres = ['btn-carga-comp', 'btn-carga-alm', 'btn-carga-cs'].every(id => /CARGAR ARCHIVO/.test(document.getElementById(id).textContent));
        const app = [...document.querySelectorAll('#menuContent button')].filter(b => !b.id || /^pv-m-/.test(b.id)).map(b => b.textContent.trim());
        r.app = app.length;
        pvMenuGrupo('respaldos'); r.resp = document.querySelectorAll('#subcarga-opciones .pv-grupo-op').length;
        pvMenuGrupo('seguridad'); r.seg = document.querySelectorAll('#subcarga-opciones .pv-grupo-op').length; cerrarSubCarga();
        return r;
    });
    ok(mo.orden && mo.nombres, 'Consultar: Buscar y Cargar arriba, Exportar y Borrar al final; los 3 módulos dicen "📂 CARGAR ARCHIVO"');
    ok(mo.resp === 3 && mo.seg === 2 && mo.app <= 4, 'App: "💾 Respaldos" (3 opciones) y "🔐 Seguridad" (2 opciones) en vez de 5 botones ' + JSON.stringify(mo));

    console.log('28. Memorándums: precios recalculados al subir y al borrar');
    const me = await pag.evaluate(async () => {
        try { window.pXlsxCargar && window.pXlsxCargar(); } catch(e) {}
        for (let i = 0; i < 60 && !window.XLSX; i++) await new Promise(r => setTimeout(r, 250));
        if (!window.XLSX) return { sinXlsx: true };
        const oDB = csPreciosDB, oL = csLibrosCargados, oR = csLibrosRaw, oS = csSnaps, oSave = csSavePreciosLocal, oVer = csVerLibros, oRG = csRawGuardar;
        csSavePreciosLocal = () => {}; csVerLibros = () => {}; csRawGuardar = () => {};
        csPreciosDB = {}; csLibrosCargados = []; csLibrosRaw = {}; csSnaps = {};
        const H = ['DESCRIPCION PROMO', 'lineaname', 'generoname', 'marcaname', 'articidold', 'articname', 'prec_etiq', 'Promo Act', 'DESC PRP', 'PRECIO PROP', 'Precio. Combo'];
        const libro = (filas, hoja) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H].concat(filas)), hoja); return wb; };
        // Septiembre: columnas en un orden; Diciembre: misma info en otra hoja y con otra columna al inicio
        csParsePreciosXLSX(libro([['PROMO COMBO POLO BOX 2X109.9', 'POLO', 'CAB', 'PIEERS', 'PR0BGN0', 'POLO BOX', 99.9, 69.9, 69.9, 69.9, 54.95], ['PROMO X', 'POLO', 'CAB', 'PIEERS', 'PR0ZZZ1', 'OTRO', 50, 39.9, 39.9, 39.9, '']], 'Combo'), 'Memorandum Septiembre');
        const wbD = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wbD, XLSX.utils.aoa_to_sheet([['Zona'].concat(H), ['PROVINCIA', 'PROMO COMBO POLO BOX 2X119.9', 'POLO', 'CAB', 'PIEERS', 'PR0BGN0', 'POLO BOX', 99.9, 79.9, 79.9, 79.9, 59.95]]), 'Nueva hoja');
        csParsePreciosXLSX(wbD, 'Memorandum Diciembre');
        const v = c => { const e = csPreciosDB[c]; return e ? [e.menor, e.mayor, e.libros.join('+')].join(' ') : '—'; };
        const r = { dos: v('PR0BGN0') };
        csEjecutarEliminarLibro('Memorandum Septiembre');
        r.sinSep = v('PR0BGN0'); r.otro = v('PR0ZZZ1');
        csSavePreciosLocal = oSave; csVerLibros = oVer; csRawGuardar = oRG; csPreciosDB = oDB; csLibrosCargados = oL; csLibrosRaw = oR; csSnaps = oS;
        return r;
    });
    if (me.sinXlsx) console.log('  ⚠️ sin librería de Excel: se omite');
    else {
        ok(me.dos === '69.9 54.95 Memorandum Septiembre+Memorandum Diciembre', 'con 2 memorándums gana el más económico (aunque cambien hojas y columnas) ' + me.dos);
        ok(me.sinSep === '79.9 59.95 Memorandum Diciembre' && me.otro === '—', 'al borrar Septiembre, los precios se recalculan con Diciembre y Septiembre ya no aparece ' + JSON.stringify(me));
    }

    console.log('29. Artículo en oferta: la oferta más barata es su precio unitario');
    const of = await pag.evaluate(() => {
        const oP = csPreciosDB, oM = csPreciosMayorDB;
        csPreciosDB = { PR0AU20: { etiqueta: 179.9, menor: 0, mayor: 0, oferta: 39.9, esOferta: true, ofertaLibro: 'Memorandum Diciembre', libros: ['Memorandum Diciembre'], promos: [{ nombre: 'BAJAR OFERTA', precio: 39.9, tipo: 'oferta', libro: 'Memorandum Diciembre' }] } };
        csPreciosMayorDB = { PR0AU20: { etiqueta: 179.9, mayor: 85, oferta: 44.9, tipo: 'OF' } };
        try { csRenderPrecios('PR0AU20'); } catch(e) {}
        const el = document.getElementById('cs-ref-precios'), r = {};
        if (el) el.querySelectorAll('.rp-grid > div').forEach(d => { r[d.querySelector('.rp-lbl').textContent] = d.querySelector('.rp-box').textContent; });
        r.primera = el ? ((el.querySelectorAll('.rp-tab tr')[1] || {}).textContent || '') : '';
        csPreciosDB = oP; csPreciosMayorDB = oM;
        return r;
    });
    ok(of['Precio Unitario'] === '39.90' && of['Precio x Oferta'] === '39.90' && of['Precio x Mayor'] === '85.00' && /39\.90/.test(of.primera), 'Unitario y Oferta = 39.90 (la oferta más barata); Precio x Mayor queda igual (85.00) ' + JSON.stringify(of));
    const c3 = await pag.evaluate(async () => {
        for (let i = 0; i < 60 && !window.XLSX; i++) await new Promise(r => setTimeout(r, 250));
        if (!window.XLSX) return { sinXlsx: true };
        const oDB = csPreciosDB, oL = csLibrosCargados, oR = csLibrosRaw, oS = csSnaps, oM = csPreciosMayorDB, oSave = csSavePreciosLocal, oRG = csRawGuardar;
        csSavePreciosLocal = () => {}; csRawGuardar = () => {}; csPreciosDB = {}; csLibrosCargados = []; csLibrosRaw = {}; csSnaps = {}; csPreciosMayorDB = {};
        const H = ['Zona', 'Local', 'DESCRIPCION PROMO', 'Linea', 'Genero', 'Marca', 'articidold]', '[articname]', '[prec_etiq]', '[estadoid]', 'DESC PRP', 'PRECIO PROP', 'Precio. Combo', 'Precio Combo 2', 'Stock'];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H, ['PROVINCIA', 'CAJAMARCA', 'PROMO COMBO 10% ADIC SI LLEVAS 2, SI LLEVAS 3 15% ADIC', 'CAMISA', 'CABALLERO', 'PIEERS', 'PR0CVP0', 'PIEERS CAMISA JOPP SLIM M/L CAB', 149.9, 'LI', 0.3, 104.93, 94.437, 89.1905, 3]]), 'Combotda');
        csParsePreciosXLSX(wb, 'Memorandum Diciembre');
        try { csRenderPrecios('PR0CVP0'); } catch(e) {}
        const el = document.getElementById('cs-ref-precios'), r = {};
        if (el) el.querySelectorAll('.rp-grid > div').forEach(d => { r[d.querySelector('.rp-lbl').textContent] = d.querySelector('.rp-box').textContent; });
        r.tabla = el ? el.querySelector('.rp-tab').innerText : '';
        csSavePreciosLocal = oSave; csRawGuardar = oRG; csPreciosDB = oDB; csLibrosCargados = oL; csLibrosRaw = oR; csSnaps = oS; csPreciosMayorDB = oM;
        return r;
    });
    if (!c3.sinXlsx) ok(c3['Precio Unitario'] === '104.93' && c3['Combo lleva 2 (c/u)'] === '94.44' && c3['Combo lleva 3 (c/u)'] === '89.19' && /LLEVA 3/.test(c3.tabla), 'combo: lleva 1 = 104.93, lleva 2 = 94.44 c/u, lleva 3 = 89.19 c/u ' + JSON.stringify(c3));

    console.log('30. Lista para bajar precios: buscar, seleccionar y enviar');
    const li = await pag.evaluate(() => {
        const oS = csStockDB; const oSel = pvListaSel;
        csStockDB = { PR0AU20: { desc: 'POLERA MILENIAL DAMA', colors: [{ total: 7 }, { total: 5 }] }, PR0CVP0: { desc: 'CAMISA JOPP SLIM', colors: [{ total: 3 }] }, PR0BGN0: { desc: 'POLERA BASICA CAB', colors: [{ total: 0 }] } };
        pvListaSel = [];
        pvListaAbrir();
        const q = document.getElementById('pv-lista-q'); q.value = 'polera'; pvListaPintarRes();
        const nRes = document.querySelectorAll('#pv-lista-res > div').length;
        pvListaAgregar('PR0AU20');
        q.value = 'PR0CVP0 PR0BGN0'; pvListaPintarRes();
        const nPeg = document.querySelectorAll('#pv-lista-res > div').length;
        pvListaAgregarTodos();
        pvListaQuitar('PR0BGN0');
        const r = { nRes, nPeg, sel: pvListaSel.slice(), guard: localStorage.getItem('pieers_lista_bajar'), filas: pvListaFilas(), txt: pvListaTextoArmar(), n: document.getElementById('pv-lista-n').textContent, menu: !!document.getElementById('btn-cs-lista') };
        // v28.40: con la cámara
        pvListaSel = []; r.cam = !!document.getElementById('pv-lista-cam');
        r.scan = [pvCamEntregar('PPR0AU20RJ002'), pvCamEntregar('PPR0AU20AZ001'), pvCamEntregar('7750000000020'), pvCamEntregar('PR0CVP0')]; r.scanSel = pvListaSel.join();
        r.utf = new TextDecoder().decode(_pCsvUtf8(new TextEncoder().encode('POLO NÑA'), { type: 'array' })) === 'POLO NÑA' && _pCsvUtf8(new Uint8Array([78, 209, 65]), { type: 'array' }).length === 3;
        pvCerrar('pv-lista-bajar'); csStockDB = oS; pvListaSel = oSel; pvListaGuardar();
        return r;
    });
    ok(li.menu && li.nRes === 2 && li.nPeg === 2 && JSON.stringify(li.sel) === '["PR0AU20","PR0CVP0"]' && li.guard === JSON.stringify(li.sel) && li.n === '(2)', 'busca por descripción, acepta varios códigos pegados, agrega/quita y guarda la lista ' + JSON.stringify(li));
    ok(li.cam && li.scanSel === 'PR0AU20,PR0CVP0' && /^✅/.test(li.scan[0]) && /Ya estaba/.test(li.scan[1]) && /^⚠️/.test(li.scan[2]) && li.utf, 'con la cámara agrega cada modelo una sola vez y avisa si no está en el stock; la Ñ de los CSV se lee bien ' + JSON.stringify(li.scan));
    ok(JSON.stringify(li.filas) === '[["PR0AU20","POLERA MILENIAL DAMA",12],["PR0CVP0","CAMISA JOPP SLIM",3]]' && /PR0AU20 — POLERA MILENIAL DAMA — Stock: 12/.test(li.txt) && /Stock total: 15/.test(li.txt), 'la lista a enviar lleva código 7, descripción y stock');

    console.log('31. Diseño renovado: legible y sin perder nada');
    const di = await pag.evaluate(() => {
        const lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
        const con = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
        const oP = csPreciosDB, oM = csPreciosMayorDB, r = {};
        r.mods = [...document.querySelectorAll('#pantalla-modo .btn-modo')].every(b => b.querySelector('svg.pv-ic') && b.querySelector('.tit').textContent.trim());
        r.nMods = document.querySelectorAll('#pantalla-modo .btn-modo').length;
        const t = document.createElement('div'); t.id = 'cs-table-outer'; t.innerHTML = '<table><tbody><tr><td>x</td></tr><tr class="cs-tr-grand"><td class="cs-td-color">2 color(es)</td></tr></tbody></table>'; document.body.appendChild(t);
        const g = getComputedStyle(t.querySelector('.cs-td-color')); r.total = con(g.color, g.backgroundColor) > 7; t.remove();
        csPreciosDB = { PR0AU20: { etiqueta: 99, menor: 79, mayor: 0, libros: [], promos: [] } }; csPreciosMayorDB = {};
        try { csRenderPrecios('PR0AU20'); } catch(e) {}
        r.caja = [...document.querySelectorAll('#cs-ref-precios .rp-box')].map(b => getComputedStyle(b).backgroundColor).join('|');
        csPreciosDB = oP; csPreciosMayorDB = oM;
        return r;
    });
    ok(di.mods && di.nMods === 11, 'los 11 módulos del inicio tienen ícono y nombre ' + JSON.stringify(di));
    ok(di.total, 'la fila de total de la tabla de tallas se lee (blanco sobre negro)');
    ok(di.caja === 'rgb(255, 255, 153)|rgb(255, 128, 0)|rgb(0, 255, 255)|rgb(0, 255, 0)', 'los cuadros de precio conservan los colores de la caja ' + di.caja);

    console.log('32. Inicio por grupos, menú corto y edad del stock');
    const od = await pag.evaluate(() => {
        const vis = e => !!e && getComputedStyle(e).display !== 'none', r = {}, oV = pVendPuede;
        const grupos = () => [...document.querySelectorAll('#pantalla-modo .pv-gr')].filter(h => h.style.display !== 'none').map(h => h.textContent).join('|');
        pModulosRol(); r.todos = grupos();
        pVendPuede = m => m === 'stock' || m === 'asis'; pModulosRol(); r.pocos = grupos();
        r.ocultos = [...document.querySelectorAll('#pantalla-modo .btn-modo')].filter(b => b.style.display !== 'none').map(b => b.querySelector('.tit').textContent).join('|');
        pVendPuede = oV; pModulosRol();
        seleccionarModo('stock'); const m = document.getElementById('menuContent'); m.style.display = 'none'; toggleMenu();
        r.corto = vis(document.getElementById('btn-stock-buscar')) && !vis(document.getElementById('btn-stock-borrar')) && !vis(document.getElementById('pv-m-respaldos'));
        document.getElementById('pv-m-mas').click();
        r.largo = vis(document.getElementById('btn-stock-borrar')) && vis(document.getElementById('pv-m-respaldos')) && vis(document.getElementById('btn-stock-export')) && m.style.display === 'block';
        toggleMenu();
        const a = new Date(2026, 11, 26, 9, 0).getTime();
        csStockTs = Date.now() - 3 * 86400000; const oB = csStockDB; csStockDB = { PR0AU20: { desc: 'X', colors: [{ total: 2 }] } }; csSetBadge(1);
        const bg = document.getElementById('cs-db-badge'); r.viejo = getComputedStyle(bg).backgroundColor + ' ' + bg.textContent; csStockDB = oB; volverSelector();
        const ac = document.getElementById('pv-act-stock'); r.atajo = vis(ac) && ac.classList.contains('pv-viejo') && /hace 3 días/.test(ac.textContent);
        ac.click(); r.carga = modoActual === 'stock' && document.getElementById('modal-subcarga').style.display === 'flex'; cerrarSubCarga(); csStockTs = 0;
        r.edad = [pvEdadStock(new Date(2026, 11, 26, 8, 15).getTime(), a).txt, pvEdadStock(new Date(2026, 11, 25, 20, 5).getTime(), a).txt, pvEdadStock(new Date(2026, 11, 23, 23, 0).getTime(), a).txt].join('|');
        return r;
    });
    ok(od.todos === 'Precios, stock y conteo|Atender clientes|Equipo y datos', 'inicio agrupado por tarea ' + od.todos);
    ok(od.pocos === 'Precios, stock y conteo|Equipo y datos' && od.ocultos === 'CONSULTAR PRECIO Y STOCK|ASISTENCIA', 'se respeta lo que el administrador oculta (y el grupo vacío no sale) ' + JSON.stringify(od));
    ok(od.atajo && od.carga, 'atajo Actualizar stock: muestra la edad y abre la carga ' + JSON.stringify(od));
    ok(od.viejo === 'rgb(255, 224, 178) 2 prendas · ⚠️ stock de hace 3 días', 'aviso de stock viejo en naranja legible ' + od.viejo);
    ok(od.corto && od.largo, 'menú corto; "Más opciones" muestra el resto');
    ok(od.edad === 'hoy 08:15|ayer 20:05|hace 3 días', 'edad del stock en palabras ' + od.edad);

    console.log('33. Lo compartido, junto a su módulo');
    const ju = await pag.evaluate(() => {
        const oV = pVendPuede, oP = pPuede, r = {}, fila = id => document.getElementById(id).parentNode;
        const vis = () => ['pv-act-guias', 'p-op-envbases', 'p-op-conteo', 'p-op-alm'].filter(id => document.getElementById(id).style.display !== 'none' && fila(id).style.display !== 'none').join('|');
        pModulosRol(); r.todo = vis();
        r.lugar = fila('p-op-envbases').previousElementSibling.id === 'pv-act-stock' && fila('p-op-conteo').previousElementSibling.classList.contains('btn-comp') && fila('p-op-alm').previousElementSibling.classList.contains('btn-alm');
        r.nube = [...document.querySelectorAll('#p-nube-panel .p-nube-op')].some(b => b.id === 'p-op-nube') && !!document.querySelector('#p-nube-panel #p-op-bases');
        pVendPuede = m => m === 'stock'; pPuede = () => false; pModulosRol(); r.vend = vis(); r.txt = document.getElementById('p-op-envbases').textContent;
        pVendPuede = m => m === 'asis'; pModulosRol(); r.nada = vis(); r.tit = document.querySelector('#pantalla-modo .pv-gr').style.display !== 'none';
        pVendPuede = oV; pPuede = oP; pModulosRol();
        return r;
    });
    ok(ju.lugar && ju.nube && ju.todo === 'pv-act-guias|p-op-envbases|p-op-conteo|p-op-alm', 'enviar bajo Consultar, guías y conteo bajo Inventario y almacén bajo Almacén ' + JSON.stringify(ju));
    ok(!/guias|conteo|alm/.test(ju.vend) && /Recibir lo último/.test(ju.txt) && ju.nada === '' && !ju.tit, 'al ocultar un módulo se oculta también su carga y su parte compartida');

    console.log('34. Cargar de frente desde cada módulo');
    const cf = await pag.evaluate(async () => {
        const r = {}, oA = syActivo, oR = syReq, oP = pPuede, oT = _syCargarDeCarpetaTipo, oC = syCarpetas;
        syActivo = () => true; pPuede = () => true;
        const F = n => ({ n, ts: 1, u: 1, k: 1 });
        syReq = async (m, p) => p === 'carpetas' ? { i: { n: 'INVENTARIO', files: { a: F('conteo.xlsx') } }, s: { n: 'STOCK', files: { a: F('REPORTE.csv') } }, g: { n: 'GUÍAS', files: { a: F('GUIA 12.xlsx') } }, m: { n: 'MEMORÁNDUM', files: { a: F('Memorandum Diciembre.xlsx'), b: F('PRECIOS X MAYOR.xlsx'), c: F('LISTA.xlsx') } } } : null;
        let cargo = null; _syCargarDeCarpetaTipo = (c, f, t) => { cargo = c + f + ':' + t; };
        const ver = () => [...document.querySelectorAll('#sy-body details.sy-card')].filter(d => d.style.display !== 'none' && d.open).map(d => d.querySelector('.sy-h').textContent.replace(/[^A-ZÁÍ]/g, '')).join('|');
        const lleva = async (mod, c, f) => { cargo = null; await abrirSubCarga(mod); syCargarDeCarpeta(c, f); const x = cargo; syCerrarModal(); return x; };
        const esp = () => new Promise(z => setTimeout(z, 60));
        document.getElementById('pv-act-guias').click(); await esp(); r.comp = ver(); r.modo = modoActual;
        r.chica = document.getElementById('modal-subcarga').style.display !== 'flex'; r.eq = document.querySelectorAll('#sy-body .pv-equipo button').length;
        syVistaCarpetas(false); await esp(); r.sigue = ver();
        document.getElementById('pv-carp-todas').click(); await esp(); r.todas = [...document.querySelectorAll('#sy-body details.sy-card')].every(d => d.style.display !== 'none'); syCerrarModal();
        document.getElementById('pv-act-stock').click(); await esp(); r.cs = ver(); r.eq2 = document.querySelectorAll('#sy-body .pv-equipo button').length; syCerrarModal();
        r.h = document.getElementById('pv-h-cargar').classList.contains('on');
        r.t = [await lleva('cs', 's', 'a'), await lleva('cs', 'm', 'a'), await lleva('cs', 'm', 'b'), await lleva('cs', 'm', 'c')].join();
        seleccionarModo('comp'); r.t2 = [await lleva('comp', 'g', 'a'), await lleva('comp', 'i', 'a')].join();
        pPuede = () => false; pModulosRol(); r.sin = document.getElementById('pv-act-guias').style.display === 'none' && document.getElementById('pv-act-stock').style.display === 'none' && !document.getElementById('pv-h-cargar').classList.contains('on');
        syActivo = oA; syReq = oR; pPuede = oP; _syCargarDeCarpetaTipo = oT; syCarpetas = oC; pModulosRol(); volverSelector();
        return r;
    });
    ok(cf.comp === 'INVENTARIO|GUÍAS' && cf.sigue === cf.comp && cf.modo === 'comp' && cf.chica && cf.eq === 1 && cf.todas, 'Inventario abre de frente INVENTARIO y GUÍAS, sin ventana intermedia ' + JSON.stringify(cf));
    ok(cf.cs === 'STOCK|MEMORÁNDUM' && cf.eq2 === 3 && cf.h, 'Consultar abre de frente STOCK y MEMORÁNDUM, y tiene 📂 arriba');
    ok(cf.t === 'sa:guia-cs,ma:precios,mb:preciosMayor,' && cf.t2 === 'ga:guia-comp,ia:guia-comp', 'CARGAR reconoce solo qué es cada archivo; pregunta solo si no queda claro');
    ok(cf.sin, 'quien no puede cargar archivos no ve los botones de cargar');

    console.log('35. Asistencia: solo los del Excel de horarios');
    const ax = await pag.evaluate(async () => {
        const r = {}, oA = syActivo, oR = syReq, oE = syEncolar, oS = sySes, oU = syUsuarios, oC = _asiCfg, oH = _asiHor, oP = pPuede, oV = syVistaPanel, oQ = syCola, oD = _asiDatos;
        const L = ['pieers_asi_horinfo', ASI_CFG, ASI_HOR, SY_K.usr, SY_K.usrver, SY_K.ses].map(k => [k, localStorage.getItem(k)]);
        const hoy = _afiF(Date.now()), man = _afiF(Date.now() + 864e5);
        const us = { a: { n: 'Jefe', r: 'admin' }, x1: { n: 'Nilson', r: 'vendedor' }, x2: { n: 'Maria', r: 'cajera' }, k: { n: 'Kiosko', r: 'vendedor' }, v: { n: 'Viejo', r: 'vendedor' } };
        const nube = { usuarios: us, 'meta/asisCfg': { a: { on: true, xl: '1', h: '08:00' }, x1: { xl: '2', on: true }, x2: { on: false, xl: '3' }, k: { on: true }, v: { xl: '9', on: true } }, 'meta/asisHorInfo': { desde: hoy, hasta: hoy } };
        nube['asisHor/' + hoy] = { a: { e: '08:00' }, x1: { e: '09:00' }, x2: { d: 'DESCANSO' } };
        syActivo = () => true; pPuede = () => true; syCola = []; sySes = { id: 'a', n: 'Jefe', r: 'admin' }; syUsuarios = JSON.parse(JSON.stringify(us)); _asiCfg = null; _asiHor = {}; syVistaPanel = () => {};
        const env = []; syEncolar = (m, p, d) => env.push([m, p, d]);
        syReq = async (m, p, d) => { if (m === 'GET') return nube[p] ? JSON.parse(JSON.stringify(nube[p])) : null; if (m === 'PATCH') nube[p] = Object.assign(nube[p] || {}, d); if (m === 'PUT') nube[p] = d; return d; };
        await asiSincExcel(); const c = nube['meta/asisCfg'];
        r.cfg = Object.keys(c).map(i => i + (c[i].ex ? 'E' : '-') + (c[i].on ? '1' : '0')).join(); r.pers = asiPersonal().map(p => p.n).join();
        await asiCargarHor([hoy]); _asiDatos = { [hoy]: { m1: { id: 'm1', u: 'k', n: 'Kiosko', tipo: 'ENTRADA', hora: '09:30:00' } } };
        r.filas = asiFilas().map(f => f.n).join(); r.fuera = _asiFuera;
        syReq = async () => { throw new Error('sin internet'); }; const an = JSON.stringify(_asiCfg); await asiCargarCfg(); r.sinred = JSON.stringify(_asiCfg) === an;
        syReq = async (m, p, d) => { if (m === 'GET') return nube[p] ? JSON.parse(JSON.stringify(nube[p])) : null; if (m === 'PUT') nube[p] = d; return d; };
        // usuario nuevo creado a mano
        const d = document.createElement('div'); d.innerHTML = '<input id="sy-nu-n" value="Apoyo"><input id="sy-nu-r" value="vendedor"><input id="sy-nu-p" value="1234">'; document.body.prepend(d);
        await syAgregarUsuario(); d.remove(); const nv = env.find(e => /^meta\/asisCfg\//.test(e[1])); r.nuevo = !!nv && nv[2].on === false && !asiPersonal().some(p => p.n === 'Apoyo');
        // Excel nuevo: entra Kiosko, ya no está Nilson
        _asiImp = { fechas: [man], trab: [{ uid: 'a', n: 'Jefe', dni: '1', cargo: '', dias: { [man]: { e: '08:00' } } }, { uid: 'k', n: 'Kiosko', dni: '7', cargo: '', dias: { [man]: { e: '10:00' } } }] };
        await asiImpGuardar(); r.imp = asiPersonal().map(p => p.n).join(); r.dia = asiPersonal(hoy).map(p => p.n).join(); r.off = nube['meta/asisCfg'].x1.on === false;
        syActivo = oA; syReq = oR; syEncolar = oE; sySes = oS; syUsuarios = oU; _asiCfg = oC; _asiHor = oH; pPuede = oP; syVistaPanel = oV; syCola = oQ; _asiDatos = oD; L.forEach(([k, v]) => v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)); hideLoading();
        return r;
    });
    ok(ax.cfg === 'aE1,x1E1,x2E0,k-0,v-0' && ax.pers === 'Jefe,Nilson', 'solo se controla a los del Excel; los demás usuarios quedan apagados también para Telegram ' + JSON.stringify(ax));
    ok(ax.filas === 'Jefe,Nilson' && ax.fuera === 1 && ax.sinred, 'la tabla solo trae a los del Excel; sin internet no se cambia nada');
    ok(ax.nuevo, 'un usuario creado a mano no entra en asistencia');
    ok(ax.imp === 'Jefe,Kiosko' && ax.off && /Nilson/.test(ax.dia), 'el Excel nuevo manda: entra quien aparece y sale quien ya no está (sus días anteriores se conservan)');

    console.log('36. Cargar stock y Enviar a todos: solo el administrador');
    const sa = await pag.evaluate(async () => {
        const oA = syActivo, oS = sySes, oR = syReq, oD = syDenegar, oC = syCarpetas, oV = pVendPuede, oQ = _syCarga, html = document.documentElement, cl = html.className, r = {};
        const vis = id => { const b = document.getElementById(id); return !!b && b.style.display !== 'none'; };
        syActivo = () => true; pVendPuede = () => true; let neg = 0, puts = 0; syDenegar = () => { neg++; };
        syCarpetas = { s: { n: 'STOCK', files: { a: { n: 'REPORTE.csv', ts: 1 } } } };
        syReq = async (m, p) => { if (m !== 'GET' && /^bases/.test(p)) puts++; return m === 'GET' && p === 'carpetas' ? syCarpetas : null; };
        const como = rol => { sySes = { id: 'z', n: 'Z', r: rol }; html.classList.remove('rol-admin', 'rol-supervisor'); html.classList.add('sy-on', 'rol-' + rol); pModulosRol(); };
        como('supervisor'); seleccionarModo('stock');
        r.sup = [vis('pv-act-stock'), document.getElementById('pv-h-cargar').classList.contains('on'), getComputedStyle(document.getElementById('btn-carga-cs')).display !== 'none'].join();
        r.txt = document.getElementById('p-op-envbases').textContent.slice(0, 17); r.guias = vis('pv-act-guias');
        abrirSubCarga('cs'); pCargarLocal('precios'); await _syCargarDeCarpetaTipo('s', 'a', 'guia-cs'); syCargarDeCarpeta('s', 'a'); driveProcesar(new ArrayBuffer(8), 'preciosMayor'); await syBasesEnviar('boton'); sySubirCarpeta(false, 's', ''); csLoadFile({ target: { files: [] } });
        r.neg = neg; r.puts = puts; neg = 0;
        seleccionarModo('comp'); r.comp = document.getElementById('pv-h-cargar').classList.contains('on');
        como('admin'); seleccionarModo('stock'); r.adm = [vis('pv-act-stock'), document.getElementById('pv-h-cargar').classList.contains('on')].join(); r.txtA = document.getElementById('p-op-envbases').textContent.slice(0, 14);
        await abrirSubCarga('cs'); r.abre = document.getElementById('sy-tit').textContent; syCerrarModal(); r.negA = neg;
        syActivo = oA; sySes = oS; syReq = oR; syDenegar = oD; syCarpetas = oC; pVendPuede = oV; _syCarga = oQ; html.className = cl; pModulosRol(); volverSelector();
        return r;
    });
    ok(sa.sup === 'false,false,false' && sa.txt === 'Recibir lo último' && sa.neg === 8 && sa.puts === 0, 'el supervisor no ve ni puede cargar stock/memos ni enviar a todos ' + JSON.stringify(sa));
    ok(sa.guias && sa.comp, 'el supervisor sigue cargando guías e inventarios');
    ok(sa.adm === 'true,true' && sa.txtA === 'Enviar a todos' && /STOCK Y MEMO/.test(sa.abre) && sa.negA === 0, 'el administrador carga y envía como siempre');

    console.log('37. Cambios de precio: subió, bajó y nuevos (sin "ya no está")');
    const cp = await pag.evaluate(async () => {
        const oR = csLibrosRaw, oL = csLibrosCargados, oX = xlExportar, r = {}, P = (o) => ({ etiqueta: 100, menor: 0, mayor: 0, oferta: o });
        csLibrosRaw = { Antes: { SUB0001: P(50), BAJ0001: P(50), YAN0001: P(30), IGU0001: P(20) }, Ahora: { SUB0001: P(60), BAJ0001: P(40), NUE0001: P(30), IGU0001: P(20) } };
        csLibrosCargados = [{ nombre: 'Antes' }, { nombre: 'Ahora' }];
        csVerCambiosPrecio(); await new Promise(z => setTimeout(z, 300));
        const cods = () => [...document.querySelectorAll('#cs-cmb-lista .cs-cmb-item')].map(e => e.textContent.trim().slice(0, 7)).join(), bs = () => document.querySelectorAll('#cs-cmb-resumen button');
        r.ini = cods(); r.bot = [...bs()].map(b => b.textContent.replace(/[^A-ZÓ0-9]/g, '')).join();
        bs()[2].click(); r.bajo = cods(); bs()[3].click(); r.nuevo = cods(); bs()[0].click(); r.vuelve = cods() === r.ini;
        let ex = null; xlExportar = (o, n, t) => { ex = JSON.stringify(o) + t; }; csExportarCambiosExcel();
        r.excel = !!ex && /SUB0001/.test(ex) && /BAJ0001/.test(ex) && /NUE0001/.test(ex) && !/YAN0001|Ya no/.test(ex);
        document.getElementById('modal-cs-cambios').style.display = 'none'; csLibrosRaw = oR; csLibrosCargados = oL; xlExportar = oX; _csCmbCacheKey = '';
        return r;
    });
    ok(cp.ini === 'SUB0001,BAJ0001,NUE0001' && cp.bot === 'TODOS3,SUBIÓ1,BAJÓ1,NUEVOS1' && cp.bajo === 'BAJ0001' && cp.nuevo === 'NUE0001' && cp.vuelve, 'salen SUBIÓ, BAJÓ y NUEVOS, sin "ya no está" ' + JSON.stringify(cp));
    ok(cp.excel, 'el Excel y el resumen tampoco traen lo que ya no está');

    console.log('38. Carpeta del ERP');
    const er = await pag.evaluate(async () => {
        const r = {}, oA = syActivo, oP = pPuede, oV = pVendPuede, oE = syBasesEnviar, oD = csStockDB, oM = window.matchMedia, oS = window.showDirectoryPicker, oDP = driveProcesar, oT = csStockTs, ab = []; csStockTs = 500; PV_ERP_ESPERA = 0;
        const vis = () => { const b = document.getElementById('pv-op-erp'); return b.style.display !== 'none'; }, abierto = () => { const m = document.getElementById('sy-modal'); return !!m && m.style.display === 'flex'; };
        volverSelector(); if (abierto()) syCerrarModal(); const lg = document.getElementById('sy-login'), lgd = lg && lg.style.display; if (lg) lg.style.display = 'none';
        window.matchMedia = () => ({ matches: true, addEventListener() {} }); syActivo = () => true; pVendPuede = () => true;
        let env = 0; syBasesEnviar = async () => { env++; return true; };
        driveProcesar = (b, t) => { ab.push(t); setTimeout(() => csSaveDB(), 30); };
        const oC = pvGuiaContar; let cuenta = { u: 5400, k: 300 }; pvGuiaContar = async () => cuenta;
        let arch = [], permiso = 'granted';
        const F = (n, t) => ({ kind: 'file', name: n, getFile: async () => new File(['datos'], n, { lastModified: t }) });
        const dir = { name: 'STOCK ERP', async *values() { yield* arch; }, queryPermission: async () => permiso, requestPermission: async () => (permiso = 'granted') };
        window.showDirectoryPicker = async () => dir; csStockDB = { A: { colors: [{ total: 5380, stocks: { S: 5380 } }] } };
        pPuede = a => a !== 'bases'; pNubeHomePintar(); r.sup = vis(); pPuede = () => true; pNubeHomePintar(); r.adm = vis();
        await pvErpConectar(); await new Promise(z => setTimeout(z, 300)); r.txt = document.getElementById('pv-op-erp').textContent;
        arch = [F('REPORTE.csv', 1000), F('Memorandum Enero.xlsx', 9000), F('~$REPORTE2.xlsx', 9500)];
        await pvErpRevisar(); r.espera = !abierto() && !ab.length; await pvErpRevisar(); r.auto = !abierto() && env === 1 && ab.join() === 'guia-cs'; await pvErpRevisar(); await pvErpRevisar(); r.unaVez = env === 1;
        arch[0] = F('REPORTE.csv', 1500); await pvErpRevisar(); await pvErpRevisar(); r.reemplazo = env === 2;
        env = 0; ab.length = 0; csStockTs = 1e13; arch[0] = F('REPORTE.csv', 1600); await pvErpRevisar(); await pvErpRevisar(); r.sale = abierto() && /más antiguo/.test(document.getElementById('sy-body').textContent) && /REPORTE.csv/.test(document.getElementById('sy-body').textContent) && /\+20 prendas/.test(document.getElementById('sy-body').textContent) && !document.getElementById('pv-erp-raro');
        r.sinEnviar = env === 0 && ab.length === 0;
        syCerrarModal(); await pvErpRevisar(); await pvErpRevisar(); r.equis = !abierto(); await pvErpRevisar(true); document.getElementById('pv-erp-si').click(); await new Promise(z => setTimeout(z, 900)); r.envio = env === 1 && ab.join() === 'guia-cs';
        csStockTs = 500;
        seleccionarModo('comp'); arch.push(F('REPORTE3.csv', 2000)); await pvErpRevisar(); await pvErpRevisar(); r.contando = !abierto() && env === 1;
        volverSelector(); cuenta = { u: 900, k: 20 }; await pvErpRevisar(); await pvErpRevisar(); r.raro = abierto() && !!document.getElementById('pv-erp-raro'); pvErpDespues(); await pvErpRevisar(); r.no = !abierto() && env === 1;
        cuenta = null; arch.push(F('fotos.csv', 3000)); await pvErpRevisar(); await pvErpRevisar(); r.malo = !abierto() && env === 1;
        {   // v28.38: guías y memos se suben a su carpeta, sin cargarse
            const oR = syReq, oS2 = sySes, oC2 = syCarpetas, W = []; let caido = false; ab.length = 0; env = 0; localStorage.removeItem(PV_ERP_SUBIDOS); sySes = { id: 'u1', n: 'Admin' };
            const nube = { g1: { n: 'GUÍAS', files: { a: { n: 'Guia vieja.xlsx', p: '', s: 5, ts: 1 } } }, m1: { n: 'MEMORÁNDUM' } };
            syReq = async (m, p, d) => { if (caido) throw new Error('sin internet'); if (m === 'GET') return p === 'carpetas' ? JSON.parse(JSON.stringify(nube)) : null; W.push(m + ' ' + p); const t = p.match(/^carpetas\/(\w+)\/files\/(\w+)$/); if (t) (nube[t[1]].files = nube[t[1]].files || {})[t[2]] = d; else if (m === 'PUT' && /^carpetas\/\w+$/.test(p)) nube[p.split('/')[1]] = d; return d; };
            const tiene = () => Object.values(nube).map(c => c.n + ':' + Object.values(c.files || {}).map(f => f.n).sort().join('+')).sort().join(' | ');
            const sub = (n, l) => ({ kind: 'directory', name: n, async *values() { yield* l; } }), dos = async () => { await pvErpRevisar(); await pvErpRevisar(); };
            arch = [F('Guia 001.xlsx', 1000), F('Memorandum Enero.xlsx', 1000), F('HORARIO.xlsx', 1000), sub('INVENTARIO', [F('conteo.xlsx', 1000)]), sub('Otra', [F('Guia privada.xlsx', 1000)])];
            caido = true; await dos(); r.caido = tiene() === 'GUÍAS:Guia vieja.xlsx | MEMORÁNDUM:'; caido = false; _pvErpSubEspera = 0;
            await dos(); r.nube = tiene(); r.sube = r.nube === 'GUÍAS:Guia 001.xlsx+Guia vieja.xlsx | INVENTARIO:conteo.xlsx | MEMORÁNDUM:Memorandum Enero.xlsx' && !W.some(x => /^DELETE/.test(x));
            r.sinCargar = !ab.length && !env && !abierto(); let k = W.length; await dos(); r.subeUna = W.length === k;
            arch[0] = F('Guia 001.xlsx', Date.now() + 5000); await dos(); r.subeOtra = W.length > k && tiene() === r.nube;
            for (const c of Object.values(nube)) c.files = {}; k = W.length; await dos(); r.borrado = W.length === k;
            syReq = oR; sySes = oS2; syCarpetas = oC2; localStorage.removeItem(PV_ERP_SUBIDOS); _pvErpSubEspera = 0;
        }
        permiso = 'prompt'; await pvErpRevisar(); r.permiso = /Reactivar/.test(document.getElementById('pv-op-erp').textContent);
        await pvErpQuitar(); syActivo = oA; pPuede = oP; pVendPuede = oV; syBasesEnviar = oE; csStockDB = oD; csStockTs = oT; PV_ERP_ESPERA = 1500; localStorage.removeItem(PV_ERP_ULT); window.matchMedia = oM; window.showDirectoryPicker = oS; driveProcesar = oDP; pvGuiaContar = oC; localStorage.removeItem(PV_ERP_VISTO); if (lg) lg.style.display = lgd; pNubeHomePintar();
        return r;
    });
    ok(!er.sup && er.adm && /STOCK ERP/.test(er.txt), 'solo el administrador ve y conecta la carpeta del ERP ' + JSON.stringify(er));
    ok(er.espera && er.auto && er.unaVez && er.reemplazo, 'archivo nuevo o reemplazado: se carga y se envía solo, una vez (no memos ni temporales)');
    ok(er.sale && er.sinEnviar && er.envio && er.equis, 'si el archivo es más viejo que el stock cargado, pregunta antes de enviar');
    ok(er.contando && er.raro && er.no && er.malo && er.permiso, 'no interrumpe un conteo, avisa si cambia mucho, ignora lo que no es stock y pide reactivar el permiso');
    ok(er.sube && er.sinCargar && er.caido, 'guías, memorándums e inventarios se suben a su carpeta sin cargarse ni borrar nada; sin internet, reintenta');
    ok(er.subeUna && er.subeOtra && er.borrado, 'se suben una vez, el reemplazo se actualiza y lo borrado en la app no vuelve');

    console.log('39. Ver conteos en vivo sin unirse');
    const ev = await pag.evaluate(async () => {
        const r = {}, z = ms => new Promise(x => setTimeout(x, ms)), oA = syActivo, oR = syReq, oS = sySes, oE = syEscuchar, oM = maestroMap, oH = historial, oD = descripcionMap, oG = guiasCargadas, oT = totalEsp, oL = localStorage.getItem('p_hist_v8'), oMa = localStorage.getItem('p_maestro_v8');
        let nube = { vivos: { res: {}, det: {} } }, n = 0, caida = false; const oidos = {}; PV_EV_CADA = 1e9; _pvEv = null; localStorage.removeItem(PV_EV_VISTOS);
        const pon = (p, d, patch) => { const q = p.split('/'); let o = nube; for (const x of q.slice(0, -1)) o = o[x] = o[x] || {}; const k = q[q.length - 1]; if (patch) { o[k] = o[k] || {}; Object.keys(d).forEach(x => d[x] === null ? delete o[k][x] : o[k][x] = d[x]); } else if (d == null) delete o[k]; else o[k] = JSON.parse(JSON.stringify(d)); };
        const lee = p => p.split('/').reduce((o, x) => (o || {})[x], nube) || {};
        syActivo = () => !!sySes; syReq = async (m, p, d) => { if (caida) throw new Error('x'); if (/^vivos/.test(p)) { n++; pon(p, d, m === 'PATCH'); Object.values(oidos).forEach(o => p.startsWith(o.p) && o.f(lee(o.p))); } return null; };
        syEscuchar = (nom, p, f) => { if (/^pv-ev/.test(nom)) { oidos[nom] = { p, f }; syStreams[nom] = { es: { close() { delete oidos[nom]; } }, path: p, onCambio: f }; f(lee(p)); } };
        // Ana cuenta una guía
        sySes = { id: 'ana', n: 'Ana', r: 'vendedor' }; seleccionarModo('comp'); modoActual = 'comp';
        const A = 'PPR0AU20RJ002', B = 'PPR0AU20AZ001', C = 'PPR0CVP0NE003', X = 'PPR0ZZZ0NE001'; historial = []; totalEsp = 5; guiasCargadas = [{ nombre: 'GUIA 128002' }];
        maestroMap = new Map([[A, { exp: 2, real: 0 }], [B, { exp: 1, real: 0 }], [C, { exp: 2, real: 0 }]]); descripcionMap = new Map([[A, 'POLERA MILENIAL']]);
        await pvEvPublicar(); r.sinLeer = n === 0;
        procesarCodigo(A); caida = true; await pvEvPublicar(); caida = false; await pvEvPublicar(); const k = _pPresKey(); r.res = lee('vivos/res/' + k);
        r.ok1 = r.res.leidas === 1 && r.res.esp === 5 && r.res.falta === 4 && r.res.guia === 'GUIA 128002'; const n1 = n; await pvEvPublicar(); r.quieto = n === n1;
        // El vendedor no ve nada; el administrador recibe una alerta y mira
        pvEvIniciar(); r.vend = !oidos['pv-ev'] && document.getElementById('pv-op-vivos').style.display === 'none';
        const ana = sySes, evAna = _pvEv, jefe = { id: 'jefe', n: 'Jefe', r: 'admin' }; sySes = jefe; pvEvIniciar();
        const al = document.getElementById('pv-ev-alerta'); r.alerta = !!al && /Ana está contando: GUIA 128002/.test(al.textContent); r.boton = document.getElementById('pv-op-vivos').textContent;
        al.querySelector('.v').click(); const h0 = historial.length, txt = () => document.querySelector('#pv-vivos .pv-body').innerText.replace(/\s+/g, ' ');
        r.v1 = txt(); pvEvFiltrar('fal'); r.fal = document.querySelectorAll('#pv-vivos .ev-f').length;
        // Ana sigue contando: la vista cambia sola, sin otra alerta
        const comoAna = async f => { sySes = ana; f(); await pvEvPublicar(); sySes = jefe; pvEvRecibir(lee('vivos/res')); };
        await comoAna(() => { procesarCodigo(B); procesarCodigo(X); }); r.v2 = txt(); r.una = !document.getElementById('pv-ev-alerta'); pvEvFiltrar('sob'); r.sob = txt().includes(X);
        await comoAna(() => { historial.pop(); maestroMap.get(X).real = 0; }); r.quita = !lee('vivos/det/' + k + '/l')[X];
        r.ajeno = historial.length === 2 && h0 === 1 && !syConteoId;
        await comoAna(() => { historial = []; }); r.fin = /Terminó/.test(txt()); r.libre = pvEvActivos().length === 0;
        const t0 = Date.now(), dos = (n, g) => ({ u: n, n, ini: t0, ts: t0, guia: g, leidas: 1, esp: 0, falta: 0, sobra: 1, ul: [A], g: 0, fin: 0 }); pvEvRecibir({ x: dos('Luis', 'G1'), y: dos('Rosa', 'G2') });
        const a2 = document.getElementById('pv-ev-alerta'); r.dos = /Luis/.test(a2.textContent) && /Rosa/.test(a2.textContent); a2.querySelector('.x').click();
        pvCerrar('pv-vivos'); r.cierra = !oidos['pv-evd']; syCerrar('pv-ev'); syCerrar('pv-evd'); _pvEvOido = ''; _pvEvRes = {};
        maestroMap = oM; historial = oH; descripcionMap = oD; guiasCargadas = oG; totalEsp = oT; syActivo = oA; syReq = oR; sySes = oS; syEscuchar = oE; _pvEv = null; _pvEvGuarda(); await z(700); oL === null ? localStorage.removeItem('p_hist_v8') : localStorage.setItem('p_hist_v8', oL); oMa === null ? localStorage.removeItem('p_maestro_v8') : localStorage.setItem('p_maestro_v8', oMa); pvEvBoton(); volverSelector();
        return r;
    });
    ok(ev.sinLeer && ev.ok1 && ev.quieto && ev.quita, 'el que cuenta publica su avance al leer (reintenta sin señal y no repite envíos) ' + JSON.stringify(ev));
    ok(ev.vend && ev.alerta && ev.una && ev.dos && /\(1\)/.test(ev.boton), 'solo el administrador recibe la alerta, una vez por conteo');
    ok(/1 Contadas 5 Esperadas 4 Faltan/.test(ev.v1) && ev.fal === 3 && /3 Contadas 5 Esperadas 3 Faltan 1 Sobran/.test(ev.v2) && ev.sob && ev.fin && ev.libre && ev.cierra, 've en vivo lo contado, lo que falta y lo que sobra, y cuándo termina');
    ok(ev.ajeno, 'mirar no lo une ni cambia el conteo de la otra persona');

    console.log('40. Estudio de tiempos del conteo');
    const tm = await pag.evaluate(async () => {
        const r = {}, z = ms => new Promise(x => setTimeout(x, ms)), oA = syActivo, oR = syReq, oS = sySes, oD = Date.now, oX = xlExportar, oL = lotes, oM = maestroMap, oG = guiasCargadas, oDe = descripcionMap;
        const A = 'PPR0AU20RJ002', B = 'PPR0AU20AZ001'; let nube = {}; const claves = ['p_hist_v8', 'p_maestro_v8', 'p_horas_v1', 'p_lotes_v8', 'p_guias_v8', 'p_total_v8'], ls = claves.map(k => localStorage.getItem(k));
        syActivo = () => !!sySes; sySes = { id: 'ana', n: 'Ana', r: 'vendedor' }; modoActual = 'comp'; lotes = []; historial = []; _pvH = []; maestroMap = new Map([[A, { exp: 2, real: 0 }], [B, { exp: 2, real: 0 }]]); descripcionMap = new Map([[A, 'POLERA']]); guiasCargadas = [{ nombre: 'GUIA 1' }];
        const base = new Date(2026, 11, 28, 10, 0, 0).getTime(); let t = base; const lee = (c, s) => { t += s * 1000; Date.now = () => t; procesarCodigo(c); Date.now = oD; };
        lee(A, 0); lee(B, 4); lee(B, 6); lee(A, 600); lee(B, 10);   // 10 min de pausa en medio
        eliminarLectura(4); lee(B, 10); saveComp();
        const an = JSON.stringify(_pvH); _pvH = []; pvHLeer(); r.vuelve = JSON.stringify(_pvH) === an;       // se cierra y se abre la app
        historial.push(A); pvHAlinear(); r.sinHora = _pvH[5][1] === null && _pvH[4][1] === t; historial.pop(); pvHAlinear();
        const est = pvEstadoComp(); r.copia = est.horas.length === 5;
        const l = { nombre: 'REPORTE X', fecha: 'hoy', datosLectura: [...historial], maestroSnapshot: Object.fromEntries(maestroMap), descSnapshot: { [A]: 'POLERA' }, guiasSnapshot: guiasCargadas, guardadoPor: 'Ana', lectInfo: pLectInfoSnapshot(), _rid: 'r1' };
        historial = []; pvHAlinear(); reanudarLote.length; historial = [...l.datosLectura]; pvHReanudar(l); r.reanuda = _pvH[3][1] === l.lectInfo[3][1] && _pvH.length === 5; historial = []; saveComp(); r.limpia = localStorage.getItem('p_horas_v1') === null;
        // al subir el reporte, el índice lleva los tiempos
        const of = window.fetch; window.fetch = async (u, o) => { const p = String(u).split('?')[0]; const k = /(reportes(Idx)?\/?\w*)/.exec(p); const m = (o || {}).method; if (m === 'PUT') nube[k[1]] = JSON.parse(o.body); return { ok: true, status: 200, text: async () => JSON.stringify(m === 'PUT' ? null : k && k[1] === 'reportesIdx' ? { r1: nube['reportesIdx/r1'], viejo: { n: 'sin tiempos' } } : nube[k[1]]) }; };
        const oC = syCfg; syCfg = Object.assign({ url: 'https://x', tienda: 'x', cod: 'x' }, oC || {}); lotes = [l]; r.sube = await syReporteSubir(l, false); lotes = [];
        r.idx = nube['reportesIdx/r1'] && nube['reportesIdx/r1'].tm;
        await pvTmAbrir(); r.vend = !document.getElementById('pv-tiempos') || document.getElementById('pv-tiempos').style.display !== 'flex'; pvEvBoton(); r.vendB = document.getElementById('pv-op-tiempos').style.display === 'none';
        sySes = { id: 'j', n: 'Jefe', r: 'admin' }; pvEvBoton(); r.btn = document.getElementById('pv-op-tiempos').style.display !== 'none'; await pvTmAbrir(); pvTmPeriodo(0);
        const txt = () => document.querySelector('#pv-tiempos .pv-body').innerText.replace(/\s+/g, ' '); r.lista = txt(); await pvTmEntrar(0); r.det = txt(); r.noToca = lotes.length === 0 && historial.length === 0;
        const sp = pvTmSpec(_pvTmVer); r.h1 = sp.hojas[0].rows[0].map(c => c.v); r.h2 = sp.hojas[1].rows.map(f => [f[3].v, f[4].v, f[6].v, f[7].v].join(' ')); r.h3 = sp.hojas[2].rows.map(f => f.map(c => c.v).join('|'));
        const wb = xlRenderSheetJS(sp); r.hojas = wb.SheetNames.join(); r.gen = pvTmSpecGeneral().hojas.map(h => h.rows.length).join();
        r.dedup = pvTmPersonas([{ p: [_pvTmDe(['Ana', 5, 1000, 9000, 8000, 0, 4])] }, { p: [_pvTmDe(['Ana', 5, 1000, 9000, 8000, 0, 4])] }])[0].c;
        pvCerrar('pv-tiempos'); window.fetch = of; syCfg = oC; syActivo = oA; sySes = oS; lotes = oL; maestroMap = oM; guiasCargadas = oG; descripcionMap = oDe; _pvEv = null; await z(700); claves.forEach((k, i) => ls[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, ls[i])); loadStateComp(); modoActual = null; pvEvBoton();
        return r;
    });
    ok(tm.vuelve && tm.sinHora && tm.copia && tm.reanuda && tm.limpia, 'cada lectura guarda su hora (al cerrar la app, borrar una lectura o reanudar) ' + JSON.stringify(tm));
    ok(tm.sube && tm.idx && tm.idx[0][1] === 5 && tm.idx[0][4] === 30000 && tm.idx[0][5] === 1, 'el reporte sube con el tiempo de cada persona; la pausa va aparte');
    ok(tm.vend && tm.vendB && tm.btn && /Ana/.test(tm.lista) && /5 prendas en 30 s/.test(tm.lista) && /Pausa de 10 min/.test(tm.det) && /10:00:04/.test(tm.det) && tm.noToca && tm.dedup === 1, 'solo el administrador ve los tiempos, sin tocar sus reportes');
    ok(tm.hojas === 'TIEMPO POR PERSONA,HORA DE CADA LECTURA,POR CODIGO' && tm.h2.length === 5 && tm.h2[3] === '10:10:10 PPR0AU20RJ002 600 PAUSA' && tm.h1[4] === 5 && tm.gen === '1,1', 'el Excel lleva persona, hora de cada lectura y tiempo por código');

    console.log('41. Se adapta a cualquier pantalla');
    const vista41 = pag.viewportSize(), malos = [];
    await pag.evaluate(() => { seleccionarModo('stock'); window._p41 = [csPreciosDB, csPreciosMayorDB]; const Z = ['S', 'M', 'L', 'XL', 'XS', '2X', '4X', '3X', 'ST'];
        csPreciosDB = { C00DL60: { etiqueta: 79.9, menor: 0, mayor: 54.95, combo3: 0, oferta: 0, libros: ['promo polos 2x109.90 3x139.90'], mayorLibro: 'promo polos 2x109.90 3x139.90', promos: [{ nombre: 'PRO COM 2X109.9 3X139.90', precio: 54.95, tipo: 'combo', libro: 'promo polos 2x109.90 3x139.90' }] } }; csPreciosMayorDB = {};
        csRenderTable({ sizes: Z, colors: [{ code: '1', name: 'VERDE AZULADO', stocks: [1, 0, 12, 1, 0, 0, 0, 0, 0], total: 14 }] }, document.getElementById('cs-table-outer'), 'C00DL60'); document.getElementById('cs-table-outer').style.display = 'block'; csRenderPrecios('C00DL60'); });
    for (const [w, h] of [[280, 600], [320, 640], [360, 740], [393, 800], [412, 860], [600, 900], [780, 360]]) {
        await pag.setViewportSize({ width: w, height: h }); await espera(150);
        const m = await pag.evaluate(() => { const W = innerWidth, r = [], der = s => { const e = document.querySelector(s); if (!e || !e.getBoundingClientRect().width) return r.push('falta ' + s); if (e.getBoundingClientRect().right > W + 1) r.push('se sale ' + s); };
            der('#cs-table-outer th.cs-th-total'); der('#cs-ref-precios .rp-grid > div:nth-child(3)'); der('#cs-ref-precios .rp-tab'); der('.header-app .btn-menu');
            if (/promo polos|Memor/i.test(document.getElementById('cs-ref-precios').innerText)) r.push('sale el memorándum');
            const i = document.getElementById('cs-name-search'), k = document.createElement('canvas').getContext('2d'), c = getComputedStyle(i); k.font = c.fontWeight + ' ' + c.fontSize + ' ' + c.fontFamily; if (i.clientWidth && k.measureText(i.placeholder).width > i.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) r.push('buscador cortado');
            if (document.documentElement.scrollWidth > W + 1) r.push('la página se desliza'); return r; });
        if (m.length) malos.push(w + ': ' + m.join(', '));
    }
    await pag.setViewportSize(vista41); await pag.evaluate(() => { [csPreciosDB, csPreciosMayorDB] = window._p41; volverSelector(); });
    ok(!malos.length, 'precios, promoción, tallas y TOTAL entran completos de 280 a 780 px ' + malos.join(' | '));

    console.log('42. Tiempos dentro del reporte guardado');
    const tr = await pag.evaluate(async () => {
        const r = {}, oA = syActivo, oS = sySes, oL = lotes, oR = syReq, A = 'PPR0AU20RJ002', B = 'PPR0AU20AZ001', t = new Date(2026, 11, 28, 10, 0, 0).getTime();
        const l = (n, info) => ({ nombre: n, fecha: 'hoy', datosLectura: [A, B, A, B], maestroSnapshot: { [A]: { exp: 2 }, [B]: { exp: 3 } }, descSnapshot: {}, lectInfo: info });
        lotes = [l('CON', [['Ana', t], ['Ana', t + 4000], ['Ana', t + 604000], ['Ana', t + 612000]]), l('VIEJO', [['Ana', null], ['Ana', null], ['Ana', null], ['Ana', null]])]; syActivo = () => !!sySes;
        const ct = {}; const ca = { [A]: 2, [B]: 2 }; sySes = { id: 'a', n: 'Ana', r: 'vendedor' }; renderLotes(); r.vend = !/Demoró|Sin tiempos/.test(document.getElementById('listaLotes').textContent) && xlSpecComparativo(lotes[0], ca).hojas[1].header.length === 9;
        sySes = { id: 'j', n: 'Jefe', r: 'admin' }; renderLotes(); r.tar = [...document.querySelectorAll('#listaLotes .card-lote .tm-r')].map(e => e.textContent);
        verDetalleLote(0); r.det = document.getElementById('dl-tiempos').textContent; document.querySelector('#dl-tiempos button').click();
        const v = document.getElementById('pv-tiempos'), q = v.querySelector('.pv-body').getBoundingClientRect(); r.abre = v.contains(document.elementFromPoint(q.left + 40, q.top + 60)); pvCerrar('pv-tiempos');
        const s = xlSpecComparativo(lotes[0], ca), h = n => s.hojas.find(x => x.name === n); r.con = h('CONCILIACION').rows.map(f => f.slice(-3).map(c => c.v).join(' ')); r.res = h('RESUMEN').rows.slice(-6).map(f => f[1].v); r.usu = h('POR USUARIO').rows[0].slice(-5).map(c => c.v); r.lec = h('LECTURAS_DETALLE').rows.map(f => f.slice(-2).map(c => c === '' ? '' : c.v).join('')).join('|');
        r.anchos = s.hojas.every(x => x.widths.length === x.header.length && x.rows.every(f => f.length === x.header.length) && (!x.total || x.total.length === x.header.length)); r.hojas = xlRenderSheetJS(s).SheetNames.length;
        r.viejo = xlSpecComparativo(lotes[1], ca).hojas[1].header.length === 9; r.txt = pvTmTexto(lotes[0]);
        syReq = async () => ({ v1: { n: 'GUIA VIEJA', por: 'Luis', u: 9, ts: Date.now() } }); lotes = []; await pvTmAbrir(); pvTmPeriodo(1); r.sin = /Conteos sin tiempos.*GUIA VIEJA/s.test(document.querySelector('#pv-tiempos .pv-body').textContent); pvCerrar('pv-tiempos');
        lotes = oL; syActivo = oA; sySes = oS; syReq = oR; _pvTmSin = []; _pvTmL = []; renderLotes(); return r;
    });
    ok(tr.vend && /Demoró 12 s contando \(10 min 12 s con pausas\)Promedio: 6 segundos por prenda/.test(tr.tar[0]) && /Sin tiempos/.test(tr.tar[1]) && /Demoró 12 s/.test(tr.det) && tr.abre && tr.sin, 'el reporte guardado dice cuánto demoró y el promedio por prenda (solo administrador) ' + JSON.stringify(tr));
    ok(tr.con[0] === '10:00:00 10:10:04 0' && tr.con[1] === '10:00:04 10:10:12 12' && tr.res[3] === '12 s' && tr.res[4] === '6 segundos por prenda' && tr.usu[4] === 6 && tr.lec === '|4|600PAUSA|8' && tr.anchos && tr.hojas === 5 && tr.viejo, 'el Excel del reporte lleva los tiempos por código, por persona y el promedio');

    console.log('43. Reportes y libros en el inicio');
    const ini43 = await pag.evaluate(async () => {
        const r = {}, z = ms => new Promise(x => setTimeout(x, ms)), $ = id => document.getElementById(id), casa = () => getComputedStyle($('pantalla-modo')).display !== 'none' && modoActual === null, ve = id => getComputedStyle($(id)).display !== 'none', oP = pVendPuede;
        const g = localStorage.getItem('p_lotes_v8'); localStorage.setItem('p_lotes_v8', JSON.stringify([{ nombre: 'REP INICIO', fecha: 'hoy', datosLectura: ['PPR0AU20RJ002'], maestroSnapshot: {}, descSnapshot: {} }]));
        volverSelector(); pNubeHomePintar(); r.menu = !$('btn-comp-reportes') && !$('btn-cs-libros'); r.ve = ve('pv-op-reportes') && ve('pv-op-libros');
        const bajo = (id, cls) => !!document.querySelector('#pantalla-modo ' + cls + ' ~ .pv-junto > #' + id); r.lugar = bajo('pv-op-reportes', '.btn-comp') && bajo('pv-op-libros', '.btn-stock-mod');
        $('pv-op-reportes').click(); r.rep = ve('modalLotes') && /REP INICIO/.test($('listaLotes').textContent); verDetalleLote(0); cerrarDetalleLote(); r.det = ve('modalLotes'); [...$('modalLotes').querySelectorAll('button')].pop().click(); r.v1 = casa() && !ve('modalLotes');
        const oL = csLibrosCargados; $('pv-op-libros').click(); await z(1000); r.lib = ve('modal-cs-libros'); $('modal-cs-libros').querySelector('button').click(); r.v2 = casa() && !ve('modal-cs-libros');
        seleccionarModo('comp'); abrirModal('modalLotes'); pvCerrarReportes(); r.dentro = modoActual === 'comp'; volverSelector();
        pVendPuede = () => false; pNubeHomePintar(); r.oculta = !ve('pv-op-reportes') && !ve('pv-op-libros'); pVendPuede = oP; pNubeHomePintar();
        g === null ? localStorage.removeItem('p_lotes_v8') : localStorage.setItem('p_lotes_v8', g); lotes = JSON.parse(g || '[]'); return r;
    });
    ok(Object.values(ini43).every(Boolean), 'Reportes guardados y Libros cargados salen en el inicio, no en el menú, y al cerrar se vuelve al inicio ' + JSON.stringify(ini43));

    console.log('44. Todos ven los mismos precios');
    const igual = await pag.evaluate(async () => {
        const L = 'promo polos 2x109.90 3x139.90', cod = 'PR0E580', r = {}, nube = {}, z = ms => new Promise(x => setTimeout(x, ms));
        const K = [...SY_BASES_KEYS, SY_K.basesver, 'pieers_fix_lleva3'], guard = K.map(k => localStorage.getItem(k)), g = [csPreciosDB, csLibrosCargados, csLibrosRaw, csSnaps, csPreciosMayorDB, csStockDB, syReq, pPuede, sySes, syActivo, syMeta, _syBasesRecibiendo];
        const ve = () => { csRenderPrecios(cod); return document.getElementById('cs-ref-precios').innerText; };
        const e = { etiqueta: 64.9, menor: 0, mayor: 54.95, combo3: 46.63, oferta: 0, libros: [L], mayorLibro: L, combo3Libro: L, menorLibro: null, ofertaLibro: null, cambio: false, cambioInfo: null, menorEsTienda: false, mayorEsTienda: false, ofertaEsTienda: false, promos: [{ nombre: 'PRO COM 2X109.9 3X139.90', precio: 54.95, tipo: 'combo', libro: L }] };
        syReq = async (m, k, v) => { if (m === 'GET') return nube[k] || null; nube[k] = JSON.parse(JSON.stringify(v)); return v; }; pPuede = () => true; syActivo = () => true; syMeta = {}; sySes = { id: 'a', n: 'Admin', r: 'admin' };
        // administrador: carga y envía
        csPreciosDB = { [cod]: JSON.parse(JSON.stringify(e)) }; csLibrosCargados = [{ nombre: L, fecha: 'hoy', articulos: 1 }]; csLibrosRaw = { [L]: { [cod]: { etiqueta: 64.9, menor: 0, mayor: 54.95, oferta: 0, cn: 'PRO COM 2X109.9 3X139.90' } } };
        localStorage.setItem(CS_RAW_KEY, JSON.stringify(csLibrosRaw)); csSavePreciosLocal(); const adm = ve(); r.admin = /lleva 3/i.test(adm) && /46\.63/.test(adm) && !/Memor/i.test(adm);
        await syBasesEnviar(true);
        // vendedor: tenía una copia vieja del mismo memorándum y precios sin el "lleva 3"
        sySes = { id: 'v', n: 'Vendedor', r: 'vendedor' }; pPuede = () => false; syMeta = { basesVer: Date.now(), basesDev: 'otro' }; _syBasesRecibiendo = 0;
        const malo = JSON.parse(JSON.stringify(e)); delete malo.combo3; csPreciosDB = { [cod]: malo }; csSavePreciosLocal(); csSnaps = { [L]: { [cod]: { e: 64.9, me: 0, ma: 60, of: 0, p: [] } } }; await _csSnapIdb('put', L, csSnaps[L]);
        r.antes = !/lleva 3/i.test(ve());
        localStorage.removeItem('pieers_fix_lleva3'); r.repara = await pvRepararLleva3(); for (let i = 0; i < 40 && !(csPreciosDB[cod] || {}).combo3; i++) await z(100); await z(200);
        r.igual = ve() === adm; r.unaVez = (await pvRepararLleva3()) === false;
        // al reabrir la app ya no queda la copia vieja, y si se recalcula tampoco se pierde
        csSnaps = {}; await _csSnapCargarTodos(); r.sinCopia = !csSnaps[L]; csReconstruirPrecios(); r.recalcula = ve() === adm;
        [csPreciosDB, csLibrosCargados, csLibrosRaw, csSnaps, csPreciosMayorDB, csStockDB, syReq, pPuede, sySes, syActivo, syMeta, _syBasesRecibiendo] = g; K.forEach((k, i) => guard[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, guard[i])); return r;
    });
    ok(Object.values(igual).every(Boolean), 'el vendedor ve exactamente lo mismo que el administrador (lleva 2 y lleva 3) ' + JSON.stringify(igual));

    console.log('45. Tickets, contratos, recibos y reporte de ventas');
    const tkt = await pag.evaluate(async () => {
        const r = {}, z = ms => new Promise(x => setTimeout(x, ms)), $ = id => document.getElementById(id), pon = (i, v) => { $(i).value = v; $(i).dispatchEvent(new Event('input', { bubbles: true })); }, ve = id => $(id) && $(id).style.display === 'flex';
        const g = [csPreciosDB, csStockDB, tk50OffActivo, sySes, syActivo, syUsuarios, syReq, syCola, syEncolar], K = ['pv_sep_v1', 'pv_rec_v1', 'pv_vend_v1', 'pieers_data', 'pieers_contactos', 'n_recibo', 'pieers_rv_orden'], gk = K.map(k => localStorage.getItem(k)); K.forEach(k => localStorage.removeItem(k));
        const promo = [{ tipo: 'combo', nombre: 'PRO COM 2X109.9 3X139.90' }], A = 'PR0E580', B = 'PR0E581';
        seleccionarModo('sep'); await z(300); tk50OffActivo = false; syCola = [];
        csPreciosDB = { [A]: { etiqueta: 64.9, menor: 0, mayor: 54.95, combo3: 46.63, oferta: 0, promos: promo, libros: [] }, [B]: { etiqueta: 80, menor: 0, mayor: 0, oferta: 0, promos: [], libros: [] } };
        csStockDB = { [A]: { desc: 'POLO UNO', sizes: ['1'], colors: [{ code: 'RJ0', total: 9 }], tallaLabels: {} }, [B]: { desc: 'CASACA', sizes: [], colors: [], tallaLabels: {} } };
        const total = n => { ticketItems = { [A]: n }; tkPreciosManuales = {}; tkRender(); return $('tk-total').textContent; };
        r.precios = [1, 2, 3, 4, 5].map(total).join() === '64.90,109.90,139.89,204.79,249.79' || [1, 2, 3, 4, 5].map(total).join();
        // pistola en el buscador: con Enter, sin Enter y código desconocido
        ticketItems = {}; tkRender(); const bs = $('tk-name-search'), tec = (e, k) => e.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        pon('tk-name-search', 'PPR0E580RJ001'); tec(bs, 'Enter'); await z(200); r.pistola = ticketItems.PPR0E580RJ001 === 1 && bs.value === ''; pon('tk-name-search', 'PPR0E580RJ001'); await z(250); r.sinEnter = ticketItems.PPR0E580RJ001 === 2;
        pon('tk-name-search', 'PZZZZZZZRJ001'); tec(bs, 'Enter'); r.desconocido = Object.keys(ticketItems).length === 1 && bs.value === ''; pon('tk-name-search', 'casaca'); tec(bs, 'Enter'); r.unico = ticketItems[B] === 1;
        // vendedoras
        pvVendAbrir(); pon('vend-in', '9ZZ1'); pvVendAgregar(); r.vendMal = !pvColLeer('vend').length; pon('vend-in', '9zz1 Carla Prueba, 9ZZ2 DORA'); pvVendAgregar(); r.vendVarias = pvVendTxt('9zz1') === '9ZZ1 (CARLA PRUEBA)' && pvVendNombre('9ZZ2') === 'DORA' && document.querySelectorAll('#vend-l .vend-f').length === 2; pvCerrar('pv-vend');
        // separación
        ticketItems = { [A]: 3, [B]: 1 }; tkRender(); const T = +$('tk-total').textContent; { const t = 'dispatchEvent', f3 = () => document.body[t](new KeyboardEvent('keydown', { key: 'F3', bubbles: true, cancelable: true })); f3(); r.f3 = ve('tq-scan') && document.querySelectorAll('#tq-lect tr').length === 2; document.body[t](new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); r.esc = !ve('tq-scan');
            const caja = (k, c) => [...document.querySelectorAll('#tq-filas input')].find(i => i.dataset.k === k && i.dataset.c === c), cambia = async (k, c, v) => { const i = caja(k, c); i.focus(); i.value = v; i[t](new Event('input', { bubbles: true })); tec(i, 'Enter'); await z(30); }, tot = () => +$('tk-total').textContent;
            r.filas = document.querySelectorAll('#tq-filas input[data-c=p]').length === 2 && document.querySelectorAll('#tq-filas .dto').length === 1;
            await cambia(B, 'p', '70,5'); r.precioAhi = Math.abs(tot() - (T - 9.5)) < 0.01 && caja(B, 'p').value === '70.50' && !ve('modalTkDel') && !ve('tq-scan'); await cambia(B, 'p', 'abc'); r.precioMal = Math.abs(tot() - (T - 9.5)) < 0.01 && caja(B, 'p').value === '70.50';
            await cambia(B, 'n', '2'); r.cantAhi = ticketItems[B] === 2 && Math.abs(tot() - (T - 80 + 141)) < 0.01; await cambia(B, 'n', '1'); await cambia(B, 'p', ''); r.precioAuto = tot() === T && !(B in tkPreciosManuales);
            await cambia(A, 'p', '64.90'); r.sinCombo = Math.abs(tot() - 80 - 194.7) < 0.01; await cambia(A, 'p', ''); r.vuelveCombo = tot() === T; }
        pon('tkt-vend', 'XXXX'); r.vendNo = /no registrado/.test($('tkt-vendn').textContent); pon('tkt-vend', '9zz1'); r.vendNom = $('tkt-vendn').textContent === 'CARLA PRUEBA'; pon('tkt-dni', '44556677'); pon('tkt-cel', '999888777'); tkAgregar(B); r.vuelve = ticketItems[B] === 2; ticketItems[B] = 1; tkRender(); r.conserva = $('tkt-cel').value === '999888777' && $('tkt-vendn').textContent === 'CARLA PRUEBA'; pon('tkt-cli', 'Cliente <b>Prueba</b>'); $('tkt-hasta').value = '2027-01-15'; pon('tkt-deja', '500'); await pvTkGuardar(); r.tope = pvColLeer('sep').length === 0;
        pon('tkt-deja', '100'); r.saldo = $('tkt-saldo').textContent.includes((T - 100).toFixed(2)); await pvTkGuardar();
        const s1 = pvColLeer('sep')[0], txt = document.querySelector('#pv-imp .pv-papel').innerText; r.guarda = s1.n === 1 && s1.tot === T && s1.cant === 4 && ve('pv-imp') && s1.v === '9ZZ1 (CARLA PRUEBA)' && !$('tkt-vend').value && !Object.keys(ticketItems).length && !$('tkt-cli').value;
        const oI = pvImprimir; let imp = 0; pvImprimir = () => { imp++; }; tec(document.body, 'Enter'); r.enterImprime = imp === 1; pvImprimir = oI;
        { const h = pvTkPapel({ n: 1, ts: 1, cli: 'X', cant: 3, tot: 67.35, deja: 0, lineas: [{ d: 'POLO — Talla: 08', k: 'COD1', c: 1, s: 22.45 }, { d: 'POLO', k: 'COD2', c: 2, s: 44.9 }] }); r.unaVez = h.split('22.45').length === 3 && !/1 x /.test(h) && /2 x 22\.45<\/span><span>44\.90/.test(h) && /COD1<\/span><span>22\.45/.test(h); }
        r.papel = r.unaVez && /^TICKET\s+N° 0001/.test(txt) && /SEPARADO HASTA/.test(txt) && txt.includes('CLIENTE <B>PRUEBA</B>') && !/PIEERS|WAMA|CORPORACI|RUC|S\.A\.C|DOMICILIO|BOLETA/i.test(txt); pvCerrar('pv-imp');
        // si luego cambian los precios, al editar se respeta lo acordado
        csPreciosDB[B].etiqueta = 95; pvTkEditar(s1.id); r.acordado = +$('tk-total').textContent === T && $('tkt-cli').value === s1.cli; await pvTkGuardar(); r.mismo = pvColLeer('sep').length === 1 && pvColLeer('sep')[0].tot === T; pvCerrar('pv-imp');
        // pago del saldo
        pvTkPago(s1.id); $('mpt-inp').value = '9999'; $('mpt-ok').click(); r.pagoTope = pvColLeer('sep')[0].deja === 100;
        pvTkPago(s1.id); $('mpt-inp').value = (T - 100).toFixed(2); $('mpt-ok').click(); r.pagado = _pvSaldo(pvColLeer('sep')[0]) === 0 && /PAGADO/.test(document.querySelector('#pv-imp .pv-papel').innerText); pvCerrar('pv-imp');
        // contrato
        pvTkTipo('con'); const antesC = pvColLeer('sep').length; await pvTkGuardar(); r.conFalta = pvColLeer('sep').length === antesC; pon('tkt-cant', '40'); pon('tkt-det', '40 polos con logo'); pon('tkt-monto', '1200'); pon('tkt-dni', '44556677'); r.dni = $('tkt-cli').value === s1.cli;
        $('tkt-hasta').value = '2020-01-01'; pon('tkt-deja', '300'); await pvTkGuardar(); const c = document.querySelector('#pv-imp .pv-papel').innerText; r.contrato = /ENTREGA: 01\/01\/2020/.test(c) && /900\.00/.test(c) && /no es reembolsable/.test(c) && pvColLeer('sep').some(x => x.n === 2); pvCerrar('pv-imp');
        await pvTkLista(); r.lista = document.querySelectorAll('#tkt-l .tkt-c').length === 1 && /Vencido/.test($('tkt-l').textContent); _pvTkF = 'todo'; pvTkListaPintar(); r.todos = document.querySelectorAll('#tkt-l .tkt-c').length === 2; _pvTkF = 'debe'; pvCerrar('pv-tkts');
        // Ticket (venta sin sistema) es otra cosa: numeración, lista y papel propios, y no mezcla lo que quedó a medias en Separación
        pvTkTipo('sep'); ticketItems = { [B]: 1 }; tkRender(); pon('tkt-cli', 'PENDIENTE'); const N0 = pvColLeer('sep').length, NS = pvTkNum('sep'); seleccionarModo('ticket'); await z(100); const V = $('vista-ticket'), oculto = i => !$(i).offsetParent;
        r.vtaLimpia = !Object.keys(ticketItems).length && !$('tkt-cli').value && $('tq-tit').textContent === 'TICKET' && $('badge-txt').textContent === 'TICKET' && $('tq-num').textContent === 'N° 0001' && oculto('tkt-hasta') && oculto('tq-doc') && oculto('tkt-saldo') && !oculto('tkt-deja');
        await pvTkGuardar(); r.vtaVacia = pvColLeer('sep').length === N0; ticketItems = { [A]: 2 }; tkRender(); pon('tkt-deja', '50'); await pvTkGuardar(); r.vtaPoco = pvColLeer('sep').length === N0;
        pon('tkt-deja', '120'); r.vtaVuelto = $('tq-vu').textContent === '10.10'; await pvTkGuardar(); const pv = document.querySelector('#pv-imp .pv-papel').innerText, xv = pvColLeer('sep').find(x => x.tipo === 'vta');
        r.vtaPapel = /^TICKET\s+N° 0001/.test(pv) && /Recibido\s+S\/ 120\.00/i.test(pv) && /Vuelto\s+S\/ 10\.10/i.test(pv) && !/SEPARAD|Adelanto|SALDO|Cliente|undefined/i.test(pv) && xv.tot === 109.9 && _pvSaldo(xv) === 0; pvCerrar('pv-imp');
        ticketItems = { [B]: 1 }; tkRender(); $('tkt-pago').value = 'YAPE'; await pvTkGuardar(); r.vtaSinRec = !/Recibido|Vuelto/i.test(document.querySelector('#pv-imp .pv-papel').innerText); pvCerrar('pv-imp');
        await pvTkLista(); const lv = $('tkt-l').textContent; r.vtaLista = document.querySelectorAll('#tkt-l .tkt-c').length === 2 && /2 tickets/.test(lv) && /EFECTIVO S\/ 109\.90/.test(lv) && /YAPE/.test(lv) && !/Registrar pago/.test(lv); pvTkEditar(xv.id); r.vtaEdita = +$('tk-total').textContent === 109.9 && $('tkt-deja').value === '120'; await pvTkGuardar(); r.vtaMismo = pvColLeer('sep').filter(x => x.tipo === 'vta').length === 2; pvCerrar('pv-imp');
        seleccionarModo('sep'); await z(100); r.sepSigue = ticketItems[B] === 1 && $('tkt-cli').value === 'PENDIENTE' && $('tq-tit').textContent === 'SEPARACIÓN' && $('badge-txt').textContent === 'SEPARACIÓN' && $('tq-num').textContent === _pvNum(NS) && !oculto('tkt-hasta');
        _pvTkF = 'todo'; await pvTkLista(); r.sepLista = document.querySelectorAll('#tkt-l .tkt-c').length === N0; _pvTkF = 'debe'; pvCerrar('pv-tkts'); pvTkLimpiar(); pvColEscribir('sep', pvColLeer('sep').filter(x => x.tipo !== 'vta'));
        // recibos
        localStorage.setItem('pv_rec_v1', JSON.stringify([{ id: 'r1', n: 1, de: 'EMPRESA UNO', monto: 50, con: 'X', firma: 'BETO', dni: '11223344', pago: 'EFECTIVO', fecha: '2026-12-29' }]));
        pvRecAbrir(); const fr = document.querySelector('#pv-recibos iframe'); for (let i = 0; i < 40 && !(fr.contentWindow && fr.contentWindow.abrirPreview); i++) await z(100); await z(200); const rw = fr.contentWindow, rd = fr.contentDocument, rp = (i, v) => { rd.getElementById(i).value = v; };
        r.recPasa = rd.getElementById('next-num').textContent === '2' && localStorage.getItem('pv_rec_v1') === null; let ri = 0; rw.print = () => { ri++; };
        rp('in-monto', '100'); rp('in-concepto', 'pasajes'); rp('in-firma-nom', 'ana prueba'); rw.abrirPreview(); r.recFalta = !rd.getElementById('modal-r').classList.contains('open'); rp('in-firma-dni', '55667788'); rw.abrirPreview(); rw.confirmarImpresion();
        r.recibo = ri === 1 && JSON.parse(localStorage.getItem('pieers_data')).length === 2 && localStorage.getItem('n_recibo') === '3' && /RECIBO DE PAGO[\s\S]*PASAJES[\s\S]*ANA PRUEBA/.test(rd.getElementById('r-ticket').textContent) && rd.getElementById('t-letras').textContent === 'CIEN CON 00/100 SOLES';
        rw.goHome(); r.recCierra = !ve('pv-recibos');
        // nube: se juntan los de otro celular y el número sigue
        syActivo = () => true; sySes = { id: 'a', n: 'A', r: 'admin' }; const nube = {}; syEncolar = (m, p, d) => { if (m === 'PUT') nube[p] = JSON.parse(JSON.stringify(d)); else delete nube[p]; };
        syReq = async (m, p) => { const o = {}; Object.keys(nube).filter(k => k.startsWith(p + '/')).forEach(k => { o[k.split('/')[1]] = nube[k]; }); return o; }; nube['separaciones/otro'] = Object.assign({}, s1, { id: 'otro', n: 7, uid: 'b', nube: 1 });
        r.nube = await pvColTraer('sep') && Object.keys(nube).length === 3 && pvColLeer('sep').length === 3 && pvColNum('sep') === 8; delete nube['separaciones/otro']; await pvColTraer('sep'); r.borrado = pvColLeer('sep').length === 2;
        // permisos
        const v = m => pVendPuede(m); syUsuarios = {}; r.admin = v('rec') && v('ventas'); sySes = { id: 'v', n: 'V', r: 'vendedor' }; r.vend = v('ticket') && !v('rec') && !v('ventas'); const gm = syMeta; syMeta = { usrMods: { v: { rec: true } } }; r.elige = v('rec') && !v('ventas');
        syMeta = { usrMods: { v: { ticket: false } } }; r.hereda = !v('ticket') && !v('sep'); syMeta = { usrMods: { v: { ticket: false, sep: true } } }; pModulosRol(); volverSelector(); seleccionarModo('sep'); r.soloSep = !v('ticket') && v('sep') && modoActual === 'ticket' && document.querySelector('.btn-ticket-mod').style.display === 'none' && document.querySelector('.btn-sep-mod').style.display === ''; volverSelector(); seleccionarModo('ticket'); r.bloqueado = modoActual !== 'ticket'; seleccionarModo('sep');
        { const c = _pvFija('ticket', false, {}, '', true); r.aparte = c.ticket === false && c.sep === true && !('sep' in _pvFija('ticket', false, { sep: false }, '', false)); } syMeta = gm; pModulosRol();
        volverSelector(); r.sinSimulador = !/SIMULADOR/i.test($('pantalla-modo').textContent) && !$('modalTkVentas');
        [csPreciosDB, csStockDB, tk50OffActivo, sySes, syActivo, syUsuarios, syReq, syCola, syEncolar] = g; 
        // reporte de ventas
        const R = pvRvCalcular([['REPORTE'], ['FECHA', 'DOCUMENTO', 'CANTIDAD', 'IMPORTE', 'VENDEDOR'], [46023, 'B1', 2, 100.5, 'PEREZ RUIZ ANA MARIA'], ['01/01/2026', 'NC', -1, '-50.50', 'PEREZ RUIZ ANA MARIA'], ['15/02/2026', 'B2', 3, '1,200.00', 'LOPEZ DIAZ, ROSA'], [new Date(2026, 1, 16), 'B3', 1, 10, 'SOTO VEGA ANA LUZ']]);
        r.ventas = R.total === 1260 && R.count === 4 && R.months.length === 2 && JSON.stringify(R.data['2026-0|1|ANA PEREZ']) === '{"v":50,"b":1,"p":1}' && R.sellers.join() === 'ANA PEREZ,ANA SOTO,ROSA' || JSON.stringify(R);
        { const o = PV_RV_ORDEN.slice(), hh = t => { let x = 2166136261; for (const c of t) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0; return x; }; PV_RV_ORDEN.splice(0, 5, hh('ZOE'), hh('LUZ'), 1, hh('MIA'), 2);
          const Q = pvRvCalcular([['FECHA', 'CANTIDAD', 'IMPORTE', 'VENDEDOR'], ...['BEA', 'MIA', 'ZOE', 'ANA', 'LUZ'].map(n => ['01/12/2026', 1, 1, 'A B ' + n])]);
          r.rvOrden = Q.sellers.join() === 'ZOE,LUZ,MIA,ANA,BEA' && _pvRvC(Q, 2) === PV_RV_PAL[3]; PV_RV_ORDEN.splice(0, 5, ...o); }
        try { pvRvCalcular([['A', 'B']]); } catch(e) { r.rvError = /VENDEDOR/.test(e.message); }
        pvRvAbrir(); _pvRv = R; pvRvPintar(); r.rvTabla = document.querySelectorAll('#rv-out .rv-t').length === 2 && /1,260\.00/.test($('rv-out').textContent); pvCerrar('pv-ventas');
        K.forEach((k, i) => gk[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, gk[i])); pvTkTipo('sep'); pvTkLimpiar(); return r;
    });
    ok(Object.values(tkt).every(v => v === true), 'tickets, contratos, recibos y ventas ' + JSON.stringify(tkt));

    console.log('46. Lo ya usado se quita de las carpetas');
    const uso = await pag.evaluate(async () => {
        const r = {}, z = ms => new Promise(x => setTimeout(x, ms)), J = x => JSON.parse(JSON.stringify(x)), KL = ['p_lotes_v8', 'p_maestro_v8', 'p_hist_v8', 'p_total_v8', 'p_desc_v8', 'p_guias_v8', 'p_guiamap_v8', PV_USO_COLA, _SY_OFF_LISTA, CS_PRECIOS_KEY, CS_RAW_KEY], gl = KL.map(k => localStorage.getItem(k));
        const g = [syActivo, pPuede, sySes, syReq, syCarpetas, maestroMap, historial, descripcionMap, guiaMap, guiasCargadas, lotes, totalEsp, csPreciosDB, csLibrosCargados, csLibrosRaw, csSnaps, syConteoId, navigator.onLine], oAv = PV_USO_AVISO; PV_USO_AVISO = 0; [PV_USO_COLA].forEach(k => localStorage.removeItem(k));
        const xl = f => { const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(f), 'Hoja1'); return _syAbToB64(XLSX.write(w, { bookType: 'xlsx', type: 'array' })); };
        const guia = n => xl([['PR' + n + 'E580', 'POLO', 'S', 'M', 'L'], ['RJ0', 'ROJO', 2, 2, 2]]);
        const F = n => ({ n, s: 1, ts: 5, porN: 'J' }), arbol = { carpetas: { g: { n: 'GUÍAS', files: { g1: F('GUIA 1.xlsx'), g2: F('GUIA 2.xlsx') }, usados: { vj: Object.assign(F('vieja.xlsx'), { q: 1 }) } }, i: { n: 'INVENTARIO', files: { i1: F('conteo.xlsx') } }, m: { n: 'MEMORÁNDUM', files: { m1: F('Memo Ene.xlsx'), m2: F('vacio.xlsx') } }, s: { n: 'STOCK' } }, carpetasData: { g: { g1: guia(1), g2: guia(2), vj: 'AAAA' }, i: { i1: guia(3) }, m: { m1: 'AAAA', m2: 'AAAA' } } };
        const nodo = (p, crea) => { const q = p.split('/'), k = q.pop(); let o = arbol; for (const x of q) { if (!o[x]) { if (!crea) return [{}, k]; o[x] = {}; } o = o[x]; } return [o, k]; }; let caida = false;
        syReq = async (m, p, d) => { if (caida) throw new Error('sin internet'); if (m === 'GET') { const [o, k] = nodo(p); return o[k] === undefined ? null : J(o[k]); } if (m === 'DELETE') { const [o, k] = nodo(p); delete o[k]; } else if (m === 'PUT') { const [o, k] = nodo(p, 1); o[k] = J(d); } else if (/^carpetas\//.test(p)) Object.keys(d).forEach(x => { const [o, k] = nodo(p + '/' + x, 1); if (d[x] === null) delete o[k]; else o[k] = J(d[x]); }); return d || null; };
        syActivo = () => true; pPuede = () => true; sySes = { id: 'a', n: 'Admin', r: 'admin' }; syConteoId = null; seleccionarModo('comp'); await z(600); maestroMap = new Map(); historial = []; descripcionMap = new Map(); guiaMap = new Map(); guiasCargadas = []; lotes = []; totalEsp = 0; csPreciosDB = {}; csLibrosCargados = []; csLibrosRaw = {}; csSnaps = {};
        const hay = (c, f) => !!((arbol.carpetas[c].files || {})[f]), us = (c, f) => !!((arbol.carpetas[c].usados || {})[f]), carga = async (c, f, t) => { syCarpetas = J(arbol.carpetas); await _syCargarDeCarpetaTipo(c, f, t); for (let i = 0; i < 60 && !maestroMap.size; i++) await z(100); await z(300); r.t = maestroMap.size > 0; };
        const guarda = async n => { historial = [[...maestroMap.keys()][0]]; const l = { nombre: n, fecha: 'f' + n, datosLectura: historial.slice(), maestroSnapshot: Object.fromEntries(maestroMap), descSnapshot: {}, guiasSnapshot: guiasCargadas.slice() }; lotes.push(l); saveLotes(); historial = []; syReporteSubir(l, true); await z(300); };
        // guía: sigue mientras se cuenta y se quita al guardar el reporte
        await carga('g', 'g1', 'guia-comp'); r.cargo = maestroMap.size === 3; r.sigue = hay('g', 'g1') && guiasCargadas.some(x => x.a && x.a.fid === 'g1');
        await guarda('R1'); r.cancela = true; r.quita = !hay('g', 'g1') && us('g', 'g1') && !!arbol.carpetasData.g.g1 && hay('g', 'g2');
        // si se cancela o se reemplaza por otra cosa, no se toca; el inventario tampoco
        maestroMap = new Map(); await carga('g', 'g2', 'guia-comp'); maestroMap = new Map([['OTRO', { exp: 1, real: 0 }]]); await guarda('R2'); r.otra = hay('g', 'g2');
        maestroMap = new Map([['OTRO', { exp: 1, real: 0 }]]); guiasCargadas = []; const viejaG2 = 0; await carga('g', 'g2', 'guia-comp'); saveComp(); r.cancela = !guiasCargadas.some(x => x.a && x.a.fid === 'g2' && x !== viejaG2); try { cerrarConfirm(); } catch(e) { document.querySelectorAll('[id*=confirm]').forEach(x => { x.style.display = 'none'; }); }
        maestroMap = new Map(); await carga('i', 'i1', 'guia-comp'); await guarda('R3'); r.inv = hay('i', 'i1');
        // sin internet queda pendiente
        maestroMap = new Map(); await carga('g', 'g2', 'guia-comp'); caida = true; await guarda('R4'); r.pend = hay('g', 'g2') && _pvUsoL(PV_USO_COLA).length === 1; caida = false; await pvUsoProcesar(); r.luego = !hay('g', 'g2') && !_pvUsoL(PV_USO_COLA).length;
        // carpetas: se ve y se recupera; lo de más de 7 días se borra de verdad
        await syAbrirCarpetas(); await z(400); r.lista = /Ya usados \(2\)/.test(document.getElementById('sy-body').textContent); r.vence = !us('g', 'vj') && !arbol.carpetasData.g.vj; await pvUsoRecuperar('g', 'g1'); r.recupera = hay('g', 'g1') && !us('g', 'g1') && arbol.carpetas.g.files.g1.q === undefined; syCerrarModal();
        // memorándum: solo si se leyeron precios
        const oX = pXlsxLeer, oPr = csSnaps; const libro = async (f, n) => { syCarpetas = J(arbol.carpetas); _pvUso = null; const oD = pXlsxLeer; pXlsxLeer = async () => XLSX.read(XLSX.write((() => { const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(n ? [['MODELO', 'DESCRIPCION', 'PRECIO ETIQUETA', 'PRECIO UNITARIO', 'PRECIO COMBO'], ['PR0E580', 'POLO', 64.9, 59.9, 54.95], ['PR0E581', 'POLO B', 64.9, 59.9, 54.95]] : [['HOLA'], ['NADA']]), 'PROMO'); return w; })(), { type: 'array', bookType: 'xlsx' }), { type: 'array' }); await _syCargarDeCarpetaTipo('m', f, 'precios'); await z(900); pXlsxLeer = oD; };
        await libro('m2', 0); r.memoVacio = hay('m', 'm2'); await libro('m1', 1); r.memo = Object.keys(csPreciosDB).length + ' ' + (!hay('m', 'm1') && us('m', 'm1')); r.memo = r.memo === '2 true' || r.memo;
        [syActivo, pPuede, sySes, syReq, syCarpetas, maestroMap, historial, descripcionMap, guiaMap, guiasCargadas, lotes, totalEsp, csPreciosDB, csLibrosCargados, csLibrosRaw, csSnaps, syConteoId] = g; PV_USO_AVISO = oAv; KL.forEach((k, i) => gl[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, gl[i])); volverSelector(); return r;
    });
    ok(Object.values(uso).every(v => v === true), 'guías y memorándums usados salen de la carpeta, y se pueden recuperar ' + JSON.stringify(uso));

    console.log('47. Administrador en PC y en celular');
    const ad = await pag.evaluate(async () => {
        const r = {}, J = x => JSON.parse(JSON.stringify(x)), z = ms => new Promise(x => setTimeout(x, ms)), g = [syActivo, sySes, syUsuarios, syMeta, syEncolar, syReq, syConteoId, syHistIds, maestroMap, historial, descripcionMap, guiaMap, guiasCargadas, totalEsp, syEscuchar, syOnline, syCfg], KL = ['pieers_vendmods', 'p_maestro_v8', 'p_hist_v8', 'p_total_v8', 'p_desc_v8', 'p_guias_v8', 'p_guiamap_v8', SY_K.conteo, SY_K.hids], gl = KL.map(k => localStorage.getItem(k)), W = [];
        syActivo = () => true; syCfg = { url: 'x', clave: 'y' }; sySes = { id: 'pc', n: 'PC', r: 'admin' }; syUsuarios = { pc: { n: 'ADMIN PC', r: 'admin' } }; syMeta = { usrMods: { pc: { comp: false } } }; syEncolar = (m, p, d) => { W.push([m, p, J(d || null)]); };
        const vis = c => document.querySelector('#pantalla-modo ' + c).style.display !== 'none';
        r.todo = pVendPuede('comp') && pPuede('bases'); syVistaPanel(); r.crear = /para mi celular/.test(document.getElementById('pv-adms').textContent); pvAdmNuevo(); r.form = document.getElementById('sy-nu-r').value === 'admin';
        pvAdmMod('pc', 'recibe', true); r.unico = pPuede('bases');
        syUsuarios.cel = { n: 'ADMIN CELULAR', r: 'admin' }; syVistaPanel();
        const bt = t => [...document.querySelectorAll('#pv-adms .pv-adm-u')][/CEL/.test(document.querySelectorAll('#pv-adms .pv-adm-u')[0].textContent) ? 0 : 1].querySelectorAll('button')[t === 'R' ? document.querySelectorAll('#pv-adms .pv-adm-u')[0].querySelectorAll('button').length - 1 : t];
        const nAlm = [...document.querySelectorAll('#pv-adms .pv-adm-u')[0].querySelectorAll('button')].findIndex(b => /Almac/.test(b.textContent)); bt(nAlm).click(); bt('R').click(); r.nube = W.length === 2 && W.every(x => x[1] === 'meta/usrMods/cel');
        r.pcIgual = pVendPuede('alm') && pPuede('bases') && vis('.btn-alm');
        sySes = { id: 'cel', n: 'CEL', r: 'admin' }; pModulosRol(); pNubeHomePintar(); r.cel = !pVendPuede('alm') && !vis('.btn-alm') && vis('.btn-comp') && !pPuede('bases') && pPuede('publicar') && pPuede('config') && /Recibir lo último/.test(document.getElementById('p-op-envbases').textContent);
        seleccionarModo('alm'); r.bloq = modoActual !== 'alm'; syVistaPanel(); r.vuelve = !!document.getElementById('pv-adms'); pvAdmMod('cel', 'alm', true); r.muestra = vis('.btn-alm'); syCerrarModal();
        // el conteo compartido lleva las guías al otro equipo
        const nube = {}; syEscuchar = () => {}; syReq = async (m, p, d) => { if (m === 'GET') return nube[p] === undefined ? null : J(nube[p]); nube[p] = J(d); return d; };
        nube['conteos/k/maestro'] = { PPR1E580RJ001: 2 }; nube['conteos/k/guias'] = [{ nombre: 'G1', a: { cid: 'g', fid: 'x', ts: 1, c: ['PPR1E580RJ001'] } }, { nombre: 'G2' }]; historial = []; syConteoId = null; syConteoUnirse('k'); await z(400); r.guias = guiasCargadas.length === 2 && guiasCargadas[0].a.fid === 'x';
        [syActivo, sySes, syUsuarios, syMeta, syEncolar, syReq, syConteoId, syHistIds, maestroMap, historial, descripcionMap, guiaMap, guiasCargadas, totalEsp, syEscuchar, syOnline, syCfg] = g; KL.forEach((k, i) => gl[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, gl[i])); volverSelector(); pModulosRol(); pNubeHomePintar(); return r;
    });
    ok(Object.values(ad).every(v => v === true), 'cada administrador ve lo que se eligió; el del celular solo recibe ' + JSON.stringify(ad));

    console.log('48. Catálogo y Reporte diario');
    const ap = await pag.evaluate(async () => {
        const r = {}, z = ms => new Promise(x => setTimeout(x, ms)), g = [syActivo, sySes, syUsuarios, syMeta], ol = localStorage.getItem('pv_dia_lider'), gv = localStorage.getItem('pieers_vendmods'); localStorage.setItem('pv_dia_lider', 'LIDER X');
        const doc = async id => { for (let i = 0; i < 60; i++) { const f = document.querySelector('#' + id + ' iframe'); if (f && f.contentDocument.readyState === 'complete' && f.contentDocument.body && f.contentDocument.body.children.length > 2) { await z(150); return f.contentDocument; } await z(100); } };
        pvCatAbrir(); const c = await doc('pv-catalogo'); r.cat = !!c.querySelector('#productsList') && c.querySelectorAll('.tab').length > 2; c.querySelector('#coverSeason').value = 'VERANO'; pvCerrar('pv-catalogo'); pvCatAbrir(); await z(200); r.sigue = document.querySelector('#pv-catalogo iframe').contentDocument.querySelector('#coverSeason').value === 'VERANO'; pvCerrar('pv-catalogo');
        pvDiaAbrir(); const d = await doc('pv-diario'); r.dia = !!d.querySelector('#tabla-solicitados') && d.querySelector('#f-lider').value === 'LIDER X'; d.querySelector('#f-lider').value = 'LIDER Y'; d.querySelector('#f-lider').dispatchEvent(new Event('change')); r.lider = localStorage.getItem('pv_dia_lider') === 'LIDER Y'; r.vacio = /id="f-lider" type="text" value=""/.test(document.getElementById('pv-dia-src').textContent);
        syActivo = () => true; syUsuarios = {}; syMeta = {}; sySes = { id: 'a', n: 'A', r: 'admin' }; r.admin = pVendPuede('cat') && pVendPuede('dia'); sySes = { id: 'v', n: 'V', r: 'vendedor' }; syMeta = { usrMods: { x: {} } }; pModulosRol();
        r.vend = !pVendPuede('cat') && !pVendPuede('dia') && document.querySelector('.btn-cat-mod').style.display === 'none' && document.getElementById('pv-diario').style.display === 'none'; syMeta = { usrMods: { v: { cat: true } } }; pModulosRol(); r.elige = document.querySelector('.btn-cat-mod').style.display === '' && !pVendPuede('dia');
        [syActivo, sySes, syUsuarios, syMeta] = g; [['pv_dia_lider', ol], ['pieers_vendmods', gv]].forEach(([k, v]) => v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)); ['pv-catalogo', 'pv-diario'].forEach(i => document.getElementById(i).remove()); pModulosRol(); return r;
    });
    ok(Object.values(ap).every(v => v === true), 'Catálogo y Reporte diario abren, conservan lo escrito y solo los ve quien elige el administrador ' + JSON.stringify(ap));

    ok(errores.length === 0, 'ningún error de JavaScript en toda la prueba ' + (errores.length ? JSON.stringify(errores) : ''));
    await nav.close(); srv.close();
    console.log(fallos ? '\n❌ ' + fallos + ' prueba(s) fallaron' : '\n✅ Todas las pruebas pasaron');
    process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
