// Pagina para publicar versiones nuevas de Machines y de Machines Icons.
//
//   node publicar-ui.js      (o doble clic en Publicar.cmd)
//
// Coge los .geode ya compilados del proyecto, los sube a GitHub y, cuando ya estan
// arriba, cambia updates.json, que es lo que mira el juego. Tambien quita versiones
// publicadas y cambia el numero de version del .geode compilado.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { promisify } = require('util');
const ejecutar = promisify(require('child_process').execFile);

const raiz = __dirname;
const puerto = 4546;
const cuenta = 'ValenDasher';
const repositorio = cuenta + '/machines-updates';
const paginas = 'https://' + cuenta.toLowerCase() + '.github.io/machines-updates/';
const proyecto = process.env.MACHINES_PROYECTO || path.join(os.homedir(), 'Geometry Dash Machines');
const lista = path.join(raiz, 'updates.json');
const lenguas = ['android32.so', 'android64.so', 'dll'];

const mods = {
    machines: {
        id: 'valendasher.geometrydashmachines',
        nombre: 'Geometry Dash: Machines',
        archivo: path.join(proyecto, 'dist', 'valendasher.geometrydashmachines.geode'),
        info: path.join(proyecto, 'mod.json'),
        // donde esta cada changelog en el .geode y en el proyecto
        changelogs: {
            'changelog.md': path.join(proyecto, 'changelog.md'),
            'resources/valendasher.geometrydashmachines/changelog-es.md': path.join(proyecto, 'resources', 'changelog-es.md'),
            'resources/valendasher.geometrydashmachines/changelog-pt.md': path.join(proyecto, 'resources', 'changelog-pt.md'),
        },
    },
    icons: {
        id: 'valendasher.machines-icons',
        nombre: 'Machines Icons',
        archivo: path.join(proyecto, 'resources', 'addons', 'valendasher.machines-icons.geode'),
        info: path.join(proyecto, 'MachinesIcons', 'mod.json'),
        changelogs: { 'changelog.md': path.join(proyecto, 'MachinesIcons', 'changelog.md') },
        // pesa poco: se sirve desde la pagina, que responde mejor que las releases
        enPagina: true,
    },
};

function anotar(texto) {
    try { fs.appendFileSync(path.join(raiz, 'publicar.log'), new Date().toLocaleString() + '  ' + texto + '\n'); } catch {}
}
process.on('uncaughtException', (error) => {
    anotar('ERROR ' + (error && error.stack ? error.stack : error));
    console.log('Hubo un error, pero sigo abierto. Mira publicar.log si algo no cuadra.');
});
process.on('unhandledRejection', (error) => anotar('ERROR (promesa) ' + (error && error.stack ? error.stack : error)));

// Un .geode es un zip: se lee su indice para sacar lo que hace falta sin programas aparte.
function abrirZip(datos) {
    let fin = datos.length - 22;
    while (fin >= 0 && datos.readUInt32LE(fin) !== 0x06054b50) fin--;
    if (fin < 0) throw new Error('El archivo .geode esta danado.');
    const entradas = new Map();
    let en = datos.readUInt32LE(fin + 16);
    for (let i = datos.readUInt16LE(fin + 10); i > 0; i--) {
        if (datos.readUInt32LE(en) !== 0x02014b50) throw new Error('El archivo .geode esta danado.');
        const nombre = datos.toString('utf8', en + 46, en + 46 + datos.readUInt16LE(en + 28));
        entradas.set(nombre, { metodo: datos.readUInt16LE(en + 10), peso: datos.readUInt32LE(en + 20), donde: datos.readUInt32LE(en + 42) });
        en += 46 + datos.readUInt16LE(en + 28) + datos.readUInt16LE(en + 30) + datos.readUInt16LE(en + 32);
    }
    const leer = (nombre) => {
        const entrada = entradas.get(nombre);
        if (!entrada) return null;
        const desde = entrada.donde + 30 + datos.readUInt16LE(entrada.donde + 26) + datos.readUInt16LE(entrada.donde + 28);
        const trozo = datos.subarray(desde, desde + entrada.peso);
        return (entrada.metodo === 8 ? zlib.inflateRawSync(trozo) : trozo).toString('utf8');
    };
    return { nombres: [...entradas.keys()], leer };
}

// Devuelve el .geode con algunos de sus textos cambiados. Lo demas se copia sin
// descomprimirlo, asi que los programas de dentro quedan identicos.
function cambiarZip(datos, cambios) {
    const trozos = [], indice = [];
    const fin = datos.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    let en = datos.readUInt32LE(fin + 16), donde = 0;
    const cuantas = datos.readUInt16LE(fin + 10);
    const pendientes = new Set(Object.keys(cambios));
    for (let i = 0; i < cuantas; i++) {
        const largo = 46 + datos.readUInt16LE(en + 28) + datos.readUInt16LE(en + 30) + datos.readUInt16LE(en + 32);
        const ficha = Buffer.from(datos.subarray(en, en + largo));
        const nombre = ficha.subarray(46, 46 + ficha.readUInt16LE(28));
        const local = ficha.readUInt32LE(42);
        const desde = local + 30 + datos.readUInt16LE(local + 26) + datos.readUInt16LE(local + 28);
        let contenido = datos.subarray(desde, desde + ficha.readUInt32LE(20));

        // las medidas van en la cabecera, no detras de los datos
        ficha.writeUInt16LE(ficha.readUInt16LE(8) & ~8, 8);
        if (pendientes.delete(nombre.toString('utf8'))) {
            const texto = Buffer.from(cambios[nombre.toString('utf8')], 'utf8');
            contenido = zlib.deflateRawSync(texto);
            ficha.writeUInt16LE(8, 10);
            ficha.writeUInt32LE(zlib.crc32(texto), 16);
            ficha.writeUInt32LE(contenido.length, 20);
            ficha.writeUInt32LE(texto.length, 24);
        }
        ficha.writeUInt32LE(donde, 42);
        const cabecera = Buffer.alloc(30);
        cabecera.writeUInt32LE(0x04034b50, 0);
        ficha.copy(cabecera, 4, 6, 28); // version, opciones, metodo, fecha, crc y medidas
        cabecera.writeUInt16LE(nombre.length, 26);
        trozos.push(cabecera, nombre, contenido);
        indice.push(ficha);
        donde += 30 + nombre.length + contenido.length;
        en += largo;
    }
    if (pendientes.size) throw new Error('Al .geode le falta ' + [...pendientes].join(', ') + '.');
    const final = Buffer.alloc(22);
    final.writeUInt32LE(0x06054b50, 0);
    final.writeUInt16LE(cuantas, 8);
    final.writeUInt16LE(cuantas, 10);
    final.writeUInt32LE(Buffer.concat(indice).length, 12);
    final.writeUInt32LE(donde, 16);
    return Buffer.concat([...trozos, ...indice, final]);
}

// El mismo orden que usa Geode: 1.0.0-alpha.1 < 1.0.0-beta.1 < 1.0.0-beta.2 < 1.0.0
function partes(version) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|prerelease|pr)(?:\.(\d+))?)?$/.exec(version || '');
    if (!m) return null;
    const etapa = m[4] ? { alpha: 0, beta: 1, prerelease: 2, pr: 2 }[m[4]] : 3;
    return [+m[1], +m[2], +m[3], etapa, +(m[5] || 0)];
}
function comparar(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
}

// lo ultimo de changelog.md, sin los colores de GD
function cambiosDe(texto, version) {
    const bloques = (texto || '').split(/^# /m).slice(1);
    const bloque = bloques.find((b) => b.split('\n')[0].trim() === version);
    return bloque ? bloque.split('\n').slice(1).join('\n').replace(/<\/?c[a-z0-9]?>/g, '').trim() : '';
}

function revisar(clave) {
    const mod = mods[clave];
    const publicado = JSON.parse(fs.readFileSync(lista, 'utf8')).mods[mod.id] || null;
    const ficha = { clave, nombre: mod.nombre, publicada: publicado ? publicado.version : null, problema: null };
    if (!fs.existsSync(mod.archivo)) return { ...ficha, problema: 'No encuentro el .geode compilado.' };

    const datos = fs.readFileSync(mod.archivo);
    let zip, info;
    try {
        zip = abrirZip(datos);
        info = JSON.parse(zip.leer('mod.json'));
    } catch (error) { return { ...ficha, problema: error.message }; }

    Object.assign(ficha, {
        version: info.version,
        megas: (datos.length / 1048576).toFixed(1),
        fecha: fs.statSync(mod.archivo).mtime.toLocaleString('es'),
        cambios: cambiosDe(zip.leer('changelog.md'), info.version),
        datos, info,
        huella: huellaDe(datos),
    });
    const nueva = partes(info.version);
    const faltan = lenguas.filter((l) => !zip.nombres.includes(mod.id + '.' + l));
    if (info.id !== mod.id) ficha.problema = 'Ese archivo es de otro mod (' + info.id + ').';
    else if (!nueva) ficha.problema = 'No entiendo la version ' + info.version + '.';
    else if (faltan.length) ficha.problema = 'Falta compilar: ' + faltan.map((l) => l === 'dll' ? 'Windows' : l.replace('.so', '')).join(', ') + '.';
    else if (publicado && comparar(nueva, partes(publicado.version)) === 0) {
        ficha.alDia = publicado.sha256 === ficha.huella;
        ficha.problema = ficha.alDia ? 'Esta version ya esta publicada.'
            : 'El archivo cambio, pero sigue siendo la ' + info.version + '. Sube el numero de version en mod.json para que el juego avise.';
    }
    else if (publicado && comparar(nueva, partes(publicado.version)) < 0) ficha.problema = 'Es mas vieja que la publicada.';
    return ficha;
}

// ---- Cambiar la version ------------------------------------------------------------
// En el changelog, lo que aun no se ha publicado pasa a llamarse como la version nueva.
// Si lo de arriba ya se publico, la version nueva lleva su propio apartado.
function cambiarChangelog(texto, version, publicadas, novedades) {
    const salto = texto.includes('\r\n') ? '\r\n' : '\n';
    const lineas = texto.split(/\r?\n/);
    const titulos = lineas.flatMap((linea, i) => /^# /.test(linea) ? [{ i, version: linea.slice(2).trim() }] : []);
    if (titulos.some((t) => t.version === version)) return texto;
    if (titulos.length && !publicadas.includes(titulos[0].version)) lineas[titulos[0].i] = '# ' + version;
    else if (!novedades) throw new Error('Escribe las novedades de la ' + version + ': salen en el changelog del juego.');
    else lineas.unshift('# ' + version, '', ...novedades.split(/\r?\n/), '');
    return lineas.join(salto);
}

function cambiarNumero(texto, version) {
    // el primero es el del mod; los demas son de las dependencias
    const cambiado = texto.replace(/("version"\s*:\s*")[^"]*(")/, (_, antes, despues) => antes + version + despues);
    if (JSON.parse(cambiado).version !== version) throw new Error('No encuentro la version en mod.json.');
    return cambiado;
}

async function cambiarVersion(clave, version, novedades) {
    const mod = mods[clave];
    version = 'v' + version.trim().replace(/^v/i, '');
    if (!partes(version)) throw new Error('Esa version no vale. Tiene que ser como v1.0.0-beta.3 o v1.0.0.');
    const publicadas = (await publicadasDe(clave)).map((p) => p.version);

    const datos = fs.readFileSync(mod.archivo);
    const zip = abrirZip(datos);
    const dentro = { 'mod.json': cambiarNumero(zip.leer('mod.json'), version) };
    const fuera = new Map([[mod.info, cambiarNumero(fs.readFileSync(mod.info, 'utf8'), version)]]);
    for (const [nombre, archivo] of Object.entries(mod.changelogs)) {
        dentro[nombre] = cambiarChangelog(zip.leer(nombre), version, publicadas, novedades);
        fuera.set(archivo, cambiarChangelog(fs.readFileSync(archivo, 'utf8'), version, publicadas, novedades));
    }
    const nuevo = cambiarZip(datos, dentro);
    if (JSON.parse(abrirZip(nuevo).leer('mod.json')).version !== version) throw new Error('El .geode no quedo bien.');

    // todo esta listo antes de escribir nada
    fs.writeFileSync(mod.archivo + '.nuevo', nuevo);
    fs.renameSync(mod.archivo + '.nuevo', mod.archivo);
    for (const [archivo, texto] of fuera) fs.writeFileSync(archivo, texto);
    anotar(mod.nombre + ' pasa a ser la ' + version);
}

// ---- Versiones publicadas ----------------------------------------------------------
async function publicadasDe(clave) {
    const mod = mods[clave];
    const releases = JSON.parse(await correr('gh', ['api', 'repos/' + repositorio + '/releases?per_page=100']));
    return releases.filter((release) => release.tag_name.startsWith(clave + '-')).map((release) => {
        const archivo = release.assets.find((a) => a.name === mod.id + '.geode');
        return {
            version: release.tag_name.slice(clave.length + 1),
            etiqueta: release.tag_name,
            fecha: new Date(release.published_at || release.created_at).toLocaleDateString('es'),
            megas: archivo ? (archivo.size / 1048576).toFixed(1) : null,
            descargas: archivo ? archivo.download_count : 0,
            bajar: archivo ? archivo.browser_download_url : null,
            pagina: release.html_url,
            notas: release.body || '',
        };
    }).filter((p) => partes(p.version)).sort((a, b) => comparar(partes(b.version), partes(a.version)));
}

const paraLaPagina = ({ datos, info, huella, ...resto }) => resto;

let trabajo = { activo: false, lineas: [], bien: null };
const decir = (linea) => { trabajo.lineas.push(linea); anotar(linea); };
const correr = async (programa, args) => (await ejecutar(programa, args, { cwd: raiz, encoding: 'utf8', maxBuffer: 1 << 24 })).stdout.trim();

const huellaDe = (datos) => crypto.createHash('sha256').update(datos).digest('hex');

async function bajar(url) {
    const respuesta = await fetch(url);
    if (!respuesta.ok) throw new Error('No se pudo descargar ' + url + ' (' + respuesta.status + ').');
    return Buffer.from(await respuesta.arrayBuffer());
}

// Lo que mira el juego. Sin version, el mod sale de la lista.
function escribirLista(mod, version) {
    const todo = JSON.parse(fs.readFileSync(lista, 'utf8'));
    if (version) {
        todo.mods[mod.id] = version;
        // Todo lo que se ha publicado alguna vez: con esto el mod sabe si su archivo es
        // el oficial. No se borra al quitar una version, que quien la tenga no lleva nada raro.
        const oficiales = ((todo.official ??= {})[mod.id] ??= {});
        const huellas = (oficiales[version.version] ??= []);
        if (!huellas.includes(version.sha256)) huellas.push(version.sha256);
    } else delete todo.mods[mod.id];
    fs.writeFileSync(lista, JSON.stringify(todo, null, 2) + '\n');
}

async function subirLista(mod, mensaje) {
    await correr('git', ['add', '-A', 'updates.json', ...(mod.enPagina ? ['files'] : [])]);
    await correr('git', ['commit', '-m', mensaje]);
    await correr('git', ['push']);
}

async function esperarLista(mod, huella) {
    decir('Esperando a que GitHub lo ponga (un minuto, mas o menos)...');
    const hasta = Date.now() + 240000;
    while (Date.now() < hasta) {
        try {
            const visto = await (await fetch(paginas + 'updates.json?t=' + Date.now())).json();
            if (visto.mods[mod.id]?.sha256 === huella) return true;
        } catch {}
        await new Promise((seguir) => setTimeout(seguir, 5000));
    }
    decir('Subido, pero GitHub todavia no lo ha puesto. Suele tardar un poco mas.');
    return false;
}

// Primero deja de ofrecerla el juego y despues se borra: asi nadie intenta bajar un
// archivo que ya no esta.
async function quitar(clave, version) {
    const mod = mods[clave];
    decir('Trayendo lo ultimo del repositorio...');
    await correr('git', ['pull', '--rebase', '--autostash']);
    const todas = await publicadasDe(clave);
    const esta = todas.find((p) => p.version === version);
    if (!esta) throw new Error('La ' + version + ' no esta publicada.');

    const ofrecida = JSON.parse(fs.readFileSync(lista, 'utf8')).mods[mod.id];
    if (ofrecida && ofrecida.version === version) {
        const anterior = todas.find((p) => p.bajar && comparar(partes(p.version), partes(version)) < 0);
        const enPagina = path.join(raiz, 'files', mod.id + '.geode');
        let entrada = null;
        if (anterior) {
            decir('El juego vuelve a la ' + anterior.version + '...');
            const datos = await bajar(anterior.bajar);
            const info = JSON.parse(abrirZip(datos).leer('mod.json'));
            entrada = { version: anterior.version, geode: info.geode, gd: info.gd.win, url: anterior.bajar, sha256: huellaDe(datos) };
            if (mod.enPagina) {
                fs.writeFileSync(enPagina, datos);
                entrada.url = paginas + 'files/' + mod.id + '.geode';
            }
        } else {
            decir('No hay ninguna version anterior: el juego deja de ofrecer ' + mod.nombre + '.');
            if (mod.enPagina) fs.rmSync(enPagina, { force: true });
        }
        escribirLista(mod, entrada);
        await subirLista(mod, 'Quitar ' + mod.nombre + ' ' + version);
        await esperarLista(mod, entrada ? entrada.sha256 : undefined);
    }

    decir('Borrando la ' + version + ' de Releases...');
    await correr('gh', ['release', 'delete', esta.etiqueta, '--cleanup-tag', '--yes', '--repo', repositorio]);
    decir('Listo: la ' + version + ' ya no esta publicada.');
}

async function publicar(clave, notas) {
    const mod = mods[clave];
    const ficha = revisar(clave);
    if (ficha.problema) throw new Error(ficha.problema);

    const etiqueta = clave + '-' + ficha.version;
    const nombre = mod.id + '.geode';

    // lo que se sube es una copia: si se compila otra vez a la mitad, no se mezcla
    const carpeta = path.join(raiz, '.subida');
    fs.mkdirSync(carpeta, { recursive: true });
    const copia = path.join(carpeta, nombre);
    const textoNotas = path.join(carpeta, 'notas.md');
    fs.writeFileSync(copia, ficha.datos);
    fs.writeFileSync(textoNotas, notas || ficha.cambios || mod.nombre + ' ' + ficha.version);

    decir('Trayendo lo ultimo del repositorio...');
    await correr('git', ['pull', '--rebase', '--autostash']);

    decir('Subiendo ' + mod.nombre + ' ' + ficha.version + ' (' + ficha.megas + ' MB)...');
    let existe = true;
    try { await correr('gh', ['release', 'view', etiqueta, '--repo', repositorio, '--json', 'tagName']); } catch { existe = false; }
    if (existe) await correr('gh', ['release', 'upload', etiqueta, copia, '--clobber', '--repo', repositorio]);
    else {
        // "Latest" se queda para la version oficial de Machines
        const extra = ficha.version.includes('-') ? ['--prerelease'] : ['--latest=' + (clave === 'machines')];
        await correr('gh', ['release', 'create', etiqueta, copia, '--repo', repositorio, '--title', mod.nombre + ' ' + ficha.version, '--notes-file', textoNotas, ...extra]);
    }

    let url = 'https://github.com/' + repositorio + '/releases/download/' + etiqueta + '/' + nombre;
    if (mod.enPagina) {
        fs.mkdirSync(path.join(raiz, 'files'), { recursive: true });
        fs.writeFileSync(path.join(raiz, 'files', nombre), ficha.datos);
        url = paginas + 'files/' + nombre;
    } else {
        decir('Comprobando que se descarga bien...');
        if (huellaDe(await bajar(url)) !== ficha.huella) {
            throw new Error('GitHub no devuelve el mismo archivo. El juego no se ha enterado de nada: vuelve a publicar.');
        }
    }

    // la lista se cambia al final: el juego no ve la version hasta que ya se puede bajar
    escribirLista(mod, { version: ficha.version, geode: ficha.info.geode, gd: ficha.info.gd.win, url, sha256: ficha.huella });
    await subirLista(mod, mod.nombre + ' ' + ficha.version);
    fs.rmSync(carpeta, { recursive: true, force: true });
    if (await esperarLista(mod, ficha.huella)) decir('Listo: el juego ya avisa de la ' + ficha.version + '.');
}

// Las cosas de una en una, y la pagina va leyendo por donde van.
function empezar(tarea, fallo) {
    if (trabajo.activo) return false;
    trabajo = { activo: true, lineas: [], bien: null };
    tarea()
        .then(() => { trabajo.bien = true; })
        .catch((error) => { trabajo.bien = false; decir(fallo + (error.stderr || error.message)); })
        .finally(() => { trabajo.activo = false; });
    return true;
}

// Solo se atiende a la propia pagina: el navegador dice desde donde se pide (Origin), y
// el Host descarta los dominios que se hacen pasar por este ordenador.
function permitido(pedido) {
    const casas = ['127.0.0.1:' + puerto, 'localhost:' + puerto];
    if (!casas.includes(pedido.headers.host)) return false;
    const origen = pedido.headers.origin;
    if (origen !== undefined && !casas.some((casa) => origen === 'http://' + casa)) return false;
    if (pedido.method === 'GET') return true;
    return pedido.method === 'POST' && /^application\/json\b/i.test(pedido.headers['content-type'] ?? '');
}

const servidor = http.createServer((pedido, respuesta) => {
    respuesta.setHeader('X-Frame-Options', 'DENY');
    respuesta.setHeader('X-Content-Type-Options', 'nosniff');
    respuesta.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    const json = (datos, codigo = 200) => {
        respuesta.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' });
        respuesta.end(JSON.stringify(datos));
    };
    if (!permitido(pedido)) {
        anotar('peticion rechazada: ' + pedido.method + ' ' + String(pedido.url).slice(0, 80));
        pedido.resume();
        return json({ error: 'no' }, 403);
    }
    if (pedido.url === '/') {
        respuesta.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return respuesta.end(fs.readFileSync(path.join(raiz, 'ui.html')));
    }
    if (pedido.url === '/api/estado') return json(Object.keys(mods).map((clave) => paraLaPagina(revisar(clave))));
    if (pedido.url === '/api/trabajo') return json(trabajo);
    if (pedido.url === '/api/versiones') {
        Promise.all(Object.keys(mods).map(async (clave) => [clave, await publicadasDe(clave)]))
            .then((todas) => json(Object.fromEntries(todas)))
            .catch((error) => { anotar('ERROR ' + (error.stderr || error.message)); json({ error: 'No se pudo preguntar a GitHub.' }, 502); });
        return;
    }
    if (['/api/publicar', '/api/quitar', '/api/version'].includes(pedido.url) && pedido.method === 'POST') {
        let cuerpo = '';
        pedido.on('data', (trozo) => { cuerpo += trozo; if (cuerpo.length > 200000) pedido.destroy(); });
        pedido.on('end', () => {
            let clave, notas, version;
            try { ({ clave, notas, version } = JSON.parse(cuerpo)); } catch { return json({ error: 'no' }, 400); }
            if (!Object.hasOwn(mods, clave)) return json({ error: 'no' }, 400);
            notas = String(notas || '').trim();
            version = String(version || '');
            const empezo =
                pedido.url === '/api/publicar' ? empezar(() => publicar(clave, notas), 'No se pudo publicar: ') :
                pedido.url === '/api/quitar' ? empezar(() => quitar(clave, version), 'No se pudo quitar: ') :
                empezar(async () => { await cambiarVersion(clave, version, notas); decir('Listo: ' + mods[clave].nombre + ' ahora es la v' + version.trim().replace(/^v/i, '') + '. Aun no esta publicada.'); }, 'No se pudo cambiar la version: ');
            if (!empezo) return json({ error: 'Espera a que termine lo que esta haciendo.' }, 409);
            json({ ok: true });
        });
        return;
    }
    json({ error: 'no hay nada aqui' }, 404);
});

function abrir() {
    if (process.argv.includes('--sin-navegador')) return;
    try { execFileSync('cmd', ['/c', 'start', '', 'http://127.0.0.1:' + puerto], { stdio: 'ignore' }); } catch {}
}
servidor.on('error', (error) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.log('La pagina ya estaba abierta, uso esa.');
    abrir();
    process.exit(0);
});
servidor.on('listening', () => {
    console.log('Pagina abierta en http://127.0.0.1:' + puerto);
    console.log('Cierra esta ventana cuando termines.');
    abrir();
});
servidor.listen(puerto, '127.0.0.1');
