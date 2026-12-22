// Pagina para publicar versiones nuevas de Machines y de Machines Icons.
//
//   node publicar-ui.js      (o doble clic en Publicar.cmd)
//
// Coge los .geode ya compilados del proyecto, los sube a GitHub y, cuando ya estan
// arriba, cambia updates.json, que es lo que mira el juego.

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
    },
    icons: {
        id: 'valendasher.machines-icons',
        nombre: 'Machines Icons',
        archivo: path.join(proyecto, 'resources', 'addons', 'valendasher.machines-icons.geode'),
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
        huella: crypto.createHash('sha256').update(datos).digest('hex'),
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

const paraLaPagina = ({ datos, info, huella, ...resto }) => resto;

let trabajo = { activo: false, lineas: [], bien: null };
const decir = (linea) => { trabajo.lineas.push(linea); anotar(linea); };
const correr = async (programa, args) => (await ejecutar(programa, args, { cwd: raiz, encoding: 'utf8', maxBuffer: 1 << 24 })).stdout.trim();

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
        const extra = ficha.version.includes('-') ? ['--prerelease'] : [];
        await correr('gh', ['release', 'create', etiqueta, copia, '--repo', repositorio, '--title', mod.nombre + ' ' + ficha.version, '--notes-file', textoNotas, ...extra]);
    }

    let url = 'https://github.com/' + repositorio + '/releases/download/' + etiqueta + '/' + nombre;
    if (mod.enPagina) {
        fs.mkdirSync(path.join(raiz, 'files'), { recursive: true });
        fs.writeFileSync(path.join(raiz, 'files', nombre), ficha.datos);
        url = paginas + 'files/' + nombre;
    } else {
        decir('Comprobando que se descarga bien...');
        const respuesta = await fetch(url);
        const bajado = respuesta.ok ? Buffer.from(await respuesta.arrayBuffer()) : null;
        if (!bajado || crypto.createHash('sha256').update(bajado).digest('hex') !== ficha.huella) {
            throw new Error('GitHub no devuelve el mismo archivo. El juego no se ha enterado de nada: vuelve a publicar.');
        }
    }

    // la lista se cambia al final: el juego no ve la version hasta que ya se puede bajar
    const todo = JSON.parse(fs.readFileSync(lista, 'utf8'));
    todo.mods[mod.id] = { version: ficha.version, geode: ficha.info.geode, gd: ficha.info.gd.win, url, sha256: ficha.huella };
    fs.writeFileSync(lista, JSON.stringify(todo, null, 2) + '\n');
    await correr('git', ['add', 'updates.json', ...(mod.enPagina ? ['files'] : [])]);
    await correr('git', ['commit', '-m', mod.nombre + ' ' + ficha.version]);
    await correr('git', ['push']);
    fs.rmSync(carpeta, { recursive: true, force: true });

    decir('Subido. Esperando a que GitHub lo ponga (un minuto, mas o menos)...');
    const hasta = Date.now() + 240000;
    while (Date.now() < hasta) {
        try {
            const visto = await (await fetch(paginas + 'updates.json?t=' + Date.now())).json();
            if (visto.mods[mod.id]?.sha256 === ficha.huella) return decir('Listo: el juego ya avisa de la ' + ficha.version + '.');
        } catch {}
        await new Promise((seguir) => setTimeout(seguir, 5000));
    }
    decir('Subido, pero GitHub todavia no lo ha puesto. Suele tardar un poco mas.');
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
    if (pedido.url === '/api/publicar' && pedido.method === 'POST') {
        let cuerpo = '';
        pedido.on('data', (trozo) => { cuerpo += trozo; if (cuerpo.length > 200000) pedido.destroy(); });
        pedido.on('end', () => {
            let clave, notas;
            try { ({ clave, notas } = JSON.parse(cuerpo)); } catch { return json({ error: 'no' }, 400); }
            if (!Object.hasOwn(mods, clave)) return json({ error: 'no' }, 400);
            if (trabajo.activo) return json({ error: 'Ya se esta publicando algo.' }, 409);
            trabajo = { activo: true, lineas: [], bien: null };
            publicar(clave, String(notas || '').trim())
                .then(() => { trabajo.bien = true; })
                .catch((error) => { trabajo.bien = false; decir('No se pudo publicar: ' + (error.stderr || error.message)); })
                .finally(() => { trabajo.activo = false; });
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
