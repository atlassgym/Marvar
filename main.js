/* =========================================================
   MARVAR — lógica principal
   1. Utilidades y estado
   2. Escena 3D (Three.js): medallón del logo, ruta + avión, runas
   3. Scroll suave (Lenis) + animaciones (GSAP / ScrollTrigger)
   4. Credencial interactiva con aura
   5. Cursor, botones magnéticos, marquesinas
   6. Loader y arranque
   ========================================================= */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/* ---------------------------------------------------------
   1. UTILIDADES Y ESTADO
   --------------------------------------------------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

const gsap = window.gsap;
const ScrollTrigger = window.ScrollTrigger;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isTouch = matchMedia('(hover: none), (pointer: coarse)').matches;
const isMobile = () => innerWidth <= 900;

const RUNES = [...'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ'];

// Estado visual de cada sección (en el mismo orden que los <section data-scene>)
//  bg: fondo de la página · fg: color de runas/ruta · light: tinte del cromo
//  med: posición del medallón (x,y en fracción de media pantalla), z, escala, opacidad
//       o { anchor: '#id' } para que se coloque sobre un elemento de la página
//  route: visibilidad de la ruta y el avión · runes: intensidad de las runas flotantes
const STATES = [
  { bg: '#ece7df', fg: '#0b0b0d', light: '#ffffff', route: 1, runes: 1, med: { x: .48, y: .02, z: 0, s: 1, o: 1 } },          // hero
  { bg: '#0b0b0d', fg: '#4fd6ff', light: '#4fd6ff', route: 1, runes: 1, med: { x: -.72, y: -.04, z: -5, s: 1.65, o: .6 } },   // quién soy (halo detrás de la credencial)
  { bg: '#04141e', fg: '#50dcff', light: '#50dcff', route: 1, runes: .8, med: { x: 0, y: 0, z: -7, s: 1.7, o: .35 } },        // explora
  { bg: '#140606', fg: '#e5544b', light: '#ff4a3a', route: 0, runes: .25, med: { x: 0, y: .9, z: -10, s: .5, o: 0 } },        // manifiesto: limpio, sin medallón ni ruta
  { bg: '#0b0b0d', fg: '#ece7df', light: '#ffffff', route: 0, runes: .3, med: { anchor: '#finaleSeal' } },                    // final: el medallón aterriza sobre las redes
];
// En celular el medallón vive solo en la portada; después se aleja y se desvanece
// para que ningún texto quede encima del 3D.
const MOBILE_MED = [
  { x: 0, y: .36, z: -1, s: .58, o: 1 },    // hero: arriba, el título queda debajo
  { x: 0, y: .7, z: -9, s: .4, o: 0 },      // quién soy
  { x: 0, y: .7, z: -9, s: .4, o: 0 },      // explora
  { x: 0, y: .7, z: -9, s: .4, o: 0 },      // manifiesto
  { anchor: '#finaleSeal' },                // final: vuelve como sello sobre las redes
];
STATES.forEach(s => { s.bgC = new THREE.Color(s.bg); s.fgC = new THREE.Color(s.fg); s.lightC = new THREE.Color(s.light); });

const state = {
  scroll: 0,
  vel: 0,               // velocidad de scroll suavizada (px/frame)
  mouse: { x: 0, y: 0 },
  mouseS: { x: 0, y: 0 },
  intro: { v: 0 },      // 0 → 1 cuando termina el loader
  bounds: [],           // inicio/alto de cada sección en px
  blend: { i: 0, k: 0 },
};

/* Mezcla entre la sección actual y la siguiente según el centro de la pantalla */
function computeBlend() {
  const mid = state.scroll + VH() * .5;
  const b = state.bounds;
  if (!b.length) return state.blend;
  for (let i = 0; i < b.length; i++) {
    if (mid < b[i].start + b[i].h || i === b.length - 1) {
      const local = (mid - b[i].start) / b[i].h;
      state.blend.i = i;
      state.blend.k = i < b.length - 1 ? smooth(.72, 1, local) : 0;
      return state.blend;
    }
  }
  return state.blend;
}

function measureSections() {
  state.bounds = $$('[data-scene]').map(sec => {
    const el = sec.parentElement.classList.contains('pin-spacer') ? sec.parentElement : sec;
    const r = el.getBoundingClientRect();
    return { start: r.top + scrollY, h: r.height };
  });
}

const tmpC1 = new THREE.Color();
const tmpC2 = new THREE.Color();
function mixColor(key, out) {
  const { i, k } = state.blend;
  const a = STATES[i], b = STATES[Math.min(i + 1, STATES.length - 1)];
  return out.copy(a[key]).lerp(b[key], k);
}
// Tamaño del medallón completo (con la órbita de runas) en unidades 3D a escala 1
const MED_SIZE = 5.8;
// Convierte un estado "anclado" a un elemento en posición/escala de pantalla
function resolveMed(m) {
  if (!m.anchor) return m;
  const el = $(m.anchor);
  if (!el) return { x: 0, y: 0, z: 0, s: 0, o: 0 };
  const r = el.getBoundingClientRect();
  return {
    x: ((r.left + r.width / 2) / innerWidth) * 2 - 1,
    y: 1 - ((r.top + r.height / 2) / VH()) * 2,
    z: 0,
    s: (r.height / VH()) * visH / MED_SIZE,
    o: 1,
    anchored: true,
  };
}
function mixMed() {
  const { i, k } = state.blend;
  const src = isMobile() ? MOBILE_MED : STATES.map(s => s.med);
  const a = resolveMed(src[i]), b = resolveMed(src[Math.min(i + 1, src.length - 1)]);
  return {
    x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k), s: lerp(a.s, b.s, k), o: lerp(a.o, b.o, k),
    anchored: (a.anchored && k < .5) || (b.anchored && k > .02),
  };
}
function mixNum(key) {
  const { i, k } = state.blend;
  return lerp(STATES[i][key], STATES[Math.min(i + 1, STATES.length - 1)][key], k);
}

/* ---------------------------------------------------------
   2. ESCENA 3D
   --------------------------------------------------------- */
const canvas = $('#webgl');
// Alto de pantalla estable: en celulares no cambia cuando aparece/desaparece la barra del navegador
const VH = () => canvas.clientHeight || innerHeight;
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (err) {
  console.warn('WebGL no disponible, se muestra la versión sin 3D.', err);
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, innerWidth / VH(), .1, 100);
camera.position.set(0, 0, 12);

let visH = 0, halfW = 0;
function updateViewSize() {
  visH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
  halfW = visH * camera.aspect / 2;
}
updateViewSize();

// Convierte una posición del documento (px) a "y" del mundo 3D
const docToY = (px) => (.5 - px / VH()) * visH;

const three = { ready: false };

function runeTexture(ch) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.font = '92px "Noto Sans Runic", "Segoe UI Historic", serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(ch, 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const runeCache = new Map();
const getRune = (ch) => { if (!runeCache.has(ch)) runeCache.set(ch, runeTexture(ch)); return runeCache.get(ch); };

/* Geometría de avión de papel (la "punta" del recorrido) */
function paperPlaneGeometry() {
  const nose = [0, 0, 1], back = [0, 0, -.55], l = [-.62, .04, -.6], r = [.62, .04, -.6], keel = [0, -.26, -.55];
  const v = [
    ...nose, ...l, ...back,
    ...nose, ...back, ...r,
    ...nose, ...back, ...keel,
    ...nose, ...keel, ...back,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.computeVertexNormals();
  return geo;
}

async function initThree(logoTex) {
  if (!renderer) return;

  renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile() ? 1.5 : 1.75));
  renderer.setSize(innerWidth, VH(), false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;

  // Luces: la luz principal cambia de color por sección y el cromo la refleja
  const ambient = new THREE.AmbientLight(0xffffff, .35);
  const key = new THREE.DirectionalLight(0xffffff, 2.6);
  key.position.set(4, 5, 6);
  const rim = new THREE.PointLight(0xffffff, 30, 30);
  rim.position.set(-5, -2, 4);
  scene.add(ambient, key, rim);

  /* ---- Medallón: el logo en capas (falso relieve) + anillos cromados + runas en órbita ---- */
  const medallion = new THREE.Group();
  const spin = new THREE.Group();
  medallion.add(spin);
  scene.add(medallion);

  logoTex.colorSpace = THREE.NoColorSpace;
  const LAYERS = 12;
  const plane = new THREE.PlaneGeometry(3.4, 3.4);
  const layers = [];
  for (let i = 0; i < LAYERS; i++) {
    const mat = new THREE.MeshBasicMaterial({
      alphaMap: logoTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, alphaTest: .06,
    });
    const m = new THREE.Mesh(plane, mat);
    m.position.z = -i * .016;
    m.renderOrder = LAYERS - i;
    spin.add(m);
    layers.push(m);
  }

  const chrome = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: .16, transparent: true });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.86, .075, 32, 220), chrome);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.12, .018, 16, 220), chrome);
  const ring3 = new THREE.Mesh(new THREE.TorusGeometry(2.3, .012, 16, 220), chrome);
  ring2.rotation.x = .5;
  ring3.rotation.y = .6;
  spin.add(ring);
  medallion.add(ring2, ring3);

  const orbit = new THREE.Group();
  const orbitSprites = [];
  const ORBIT_N = 20;
  for (let i = 0; i < ORBIT_N; i++) {
    const mat = new THREE.SpriteMaterial({ map: getRune(RUNES[i % RUNES.length]), transparent: true, depthWrite: false });
    const s = new THREE.Sprite(mat);
    const a = (i / ORBIT_N) * Math.PI * 2;
    s.position.set(Math.cos(a) * 2.75, Math.sin(a) * 2.75, 0);
    s.scale.setScalar(.34);
    orbit.add(s);
    orbitSprites.push(s);
  }
  orbit.rotation.x = .35;
  medallion.add(orbit);

  /* ---- Mundo que se desplaza con el scroll: ruta, avión, runas flotantes, polvo ---- */
  const world = new THREE.Group();
  scene.add(world);

  const routeMat = new THREE.MeshBasicMaterial({ color: 0x0b0b0d, transparent: true, opacity: .95 });
  const ghostMat = new THREE.LineDashedMaterial({ color: 0x0b0b0d, dashSize: .14, gapSize: .14, transparent: true, opacity: .3 });
  const planeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: .85, roughness: .22, side: THREE.DoubleSide, flatShading: true, transparent: true });
  const plane3d = new THREE.Mesh(paperPlaneGeometry(), planeMat);
  plane3d.up.set(0, 0, 1);
  plane3d.scale.setScalar(isMobile() ? .3 : .46);
  world.add(plane3d);

  const dustMat = new THREE.PointsMaterial({ color: 0x0b0b0d, size: .035, transparent: true, opacity: .55, depthWrite: false });

  const route = { tube: null, ghost: null, curve: null, samples: [], idxPerSeg: 0, floating: [], dust: null };

  function buildWorld() {
    // limpiar
    if (route.tube) { world.remove(route.tube); route.tube.geometry.dispose(); }
    if (route.ghost) { world.remove(route.ghost); route.ghost.geometry.dispose(); }
    route.floating.forEach(s => { world.remove(s); s.material.dispose(); });
    route.floating = [];
    if (route.dust) { world.remove(route.dust); route.dust.geometry.dispose(); }

    const docH = document.documentElement.scrollHeight;
    const startP = VH() * .78;
    const endP = docH - VH() * .55;
    const n = Math.max(8, Math.round((endP - startP) / VH() * 2.2));
    const amp = halfW * (isMobile() ? .7 : .78);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const P = lerp(startP, endP, t);
      const x = i === 0 ? -amp * .9 : Math.sin(i * 1.9 + .6) * amp * (.65 + .35 * Math.cos(i * .7));
      const z = isMobile() ? Math.sin(i * .9) * .8 - 1.6 : Math.sin(i * .9) * 1.4 - .6;
      pts.push(new THREE.Vector3(x, docToY(P), z));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    route.curve = curve;

    const segs = n * 48;
    const radial = 6;
    const tubeGeo = new THREE.TubeGeometry(curve, segs, isMobile() ? .013 : .02, radial, false);
    plane3d.scale.setScalar(isMobile() ? .3 : .46);
    route.baseOpacity = isMobile() ? .6 : .95;
    route.idxPerSeg = radial * 6;
    route.segs = segs;
    route.tube = new THREE.Mesh(tubeGeo, routeMat);
    world.add(route.tube);

    const ghostGeo = new THREE.BufferGeometry().setFromPoints(curve.getSpacedPoints(segs));
    route.ghost = new THREE.Line(ghostGeo, ghostMat);
    route.ghost.computeLineDistances();
    world.add(route.ghost);
    // en celular la ruta se oculta: menos ruido detrás del texto
    route.tube.visible = route.ghost.visible = !isMobile();

    // muestras para buscar el punto del recorrido a la altura de la pantalla
    route.samples = [];
    for (let i = 0; i <= 600; i++) {
      const t = i / 600;
      route.samples.push({ t, y: curve.getPointAt(t).y });
    }

    // runas flotantes a lo largo de la página
    const mob = isMobile();
    const count = mob ? 14 : 46;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({ map: getRune(RUNES[(i * 7) % RUNES.length]), transparent: true, depthWrite: false });
      const s = new THREE.Sprite(mat);
      const P = mob ? lerp(VH(), docH, (i + Math.random()) / count) : lerp(VH() * .9, docH, Math.random());
      const z = mob ? lerp(-3, 0, Math.random()) : lerp(-6, 1.5, Math.random());
      // en celular solo en los bordes, lejos del texto
      const x = mob ? (i % 2 ? 1 : -1) * halfW * lerp(.86, 1.02, Math.random()) : (Math.random() * 2 - 1) * halfW * 1.25;
      s.position.set(x, docToY(P), z);
      s.userData = { y0: s.position.y, phase: Math.random() * 6.28, speed: .3 + Math.random() * .6, base: mob ? .28 + Math.random() * .15 : .55 + Math.random() * .3 };
      s.scale.setScalar(mob ? lerp(.16, .26, Math.random()) : lerp(.22, .5, Math.random()));
      world.add(s);
      route.floating.push(s);
    }

    // polvo
    const dustN = mob ? 240 : 800;
    const pos = new Float32Array(dustN * 3);
    for (let i = 0; i < dustN; i++) {
      pos[i * 3] = (Math.random() * 2 - 1) * halfW * 1.6;
      pos[i * 3 + 1] = docToY(Math.random() * docH);
      pos[i * 3 + 2] = lerp(-8, 2, Math.random());
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    route.dust = new THREE.Points(dustGeo, dustMat);
    world.add(route.dust);
  }

  // busca el parámetro t del recorrido cuya altura coincide con "y"
  function tAtY(y) {
    const s = route.samples;
    if (!s.length) return 0;
    if (y >= s[0].y) return 0;
    if (y <= s[s.length - 1].y) return 1;
    let lo = 0, hi = s.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (s[mid].y > y) lo = mid; else hi = mid;
    }
    const a = s[lo], b = s[hi];
    return lerp(a.t, b.t, (a.y - y) / (a.y - b.y || 1));
  }

  const tmpV = new THREE.Vector3();
  const tmpT = new THREE.Vector3();
  const edgeC = new THREE.Color();
  const fg = new THREE.Color();
  const light = new THREE.Color();
  const bg = new THREE.Color();
  let headT = 0;
  let medPos = { x: 0, y: 0, z: 0, s: 0, o: 0 };
  let spinBoost = 0;
  let routeK = 1;

  three.buildWorld = buildWorld;
  three.update = (time, dt) => {
    mixColor('fgC', fg);
    mixColor('lightC', light);
    mixColor('bgC', bg);
    const target = mixMed();
    const intro = state.intro.v;

    // cámara con parallax del mouse
    camera.position.x = damp(camera.position.x, state.mouseS.x * .45, 3, dt);
    camera.position.y = damp(camera.position.y, -state.mouseS.y * .3, 3, dt);
    camera.lookAt(0, 0, 0);

    // luces
    key.color.copy(light);
    rim.color.copy(light);
    chrome.color.copy(light).lerp(tmpC2.set(0xffffff), .35);
    planeMat.color.copy(chrome.color);

    // medallón
    const rate = target.anchored ? 14 : 4;
    for (const k of ['x', 'y', 'z', 's', 'o']) medPos[k] = damp(medPos[k], target[k], rate, dt);
    medallion.position.set(medPos.x * halfW, medPos.y * visH * .5, medPos.z);
    medallion.scale.setScalar(Math.max(.0001, medPos.s * (.2 + .8 * intro)));
    spinBoost = damp(spinBoost, Math.abs(state.vel) * .02, 4, dt);
    spin.rotation.y = Math.sin(time * .45) * .38 + state.mouseS.x * .45 + (1 - intro) * -3;
    spin.rotation.x = state.mouseS.y * .3;
    ring2.rotation.z += dt * (.25 + spinBoost);
    ring3.rotation.x += dt * (.18 + spinBoost * .8);
    orbit.rotation.z -= dt * (.12 + spinBoost * .6);

    edgeC.copy(fg).lerp(bg, .55);
    layers.forEach((m, i) => {
      const t = i / (layers.length - 1);
      m.material.color.copy(fg).lerp(edgeC, t === 0 ? 0 : .35 + t * .65);
      m.material.opacity = medPos.o * intro * (i === 0 ? 1 : .9);
    });
    chrome.opacity = clamp(medPos.o * 1.2, 0, 1) * intro;
    orbitSprites.forEach((s, i) => {
      s.material.color.copy(fg);
      s.material.opacity = medPos.o * intro * (.55 + .45 * Math.sin(time * 2 + i));
    });

    // mundo: se mueve con el scroll
    world.position.y = (state.scroll / VH()) * visH;

    routeK = damp(routeK, mixNum('route'), 5, dt);
    routeMat.opacity = (route.baseOpacity || .95) * routeK;
    ghostMat.opacity = .3 * routeK;
    planeMat.opacity = routeK;
    const runesK = mixNum('runes');

    if (route.curve) {
      const targetY = docToY(state.scroll + VH() * .56);
      headT = damp(headT, tAtY(targetY), 6, dt);
      const segIdx = Math.floor(headT * route.segs);
      route.tube.geometry.setDrawRange(0, Math.max(0, segIdx * route.idxPerSeg));

      route.curve.getPointAt(clamp(headT, 0, 1), tmpV);
      route.curve.getTangentAt(clamp(headT, 0, .999), tmpT);
      plane3d.position.copy(tmpV);
      plane3d.lookAt(tmpV.x + tmpT.x, tmpV.y + tmpT.y, tmpV.z + tmpT.z);
      plane3d.rotateZ(-tmpT.x * 1.1 + Math.sin(time * 2.2) * .12);
      plane3d.visible = intro > .5 && !isMobile() && routeK > .02;
    }

    routeMat.color.copy(fg);
    ghostMat.color.copy(fg);
    dustMat.color.copy(fg);
    route.floating.forEach(s => {
      const u = s.userData;
      s.position.y = u.y0 + Math.sin(time * u.speed + u.phase) * .18;
      s.material.rotation = Math.sin(time * u.speed * .7 + u.phase) * .4;
      s.material.color.copy(fg);
      s.material.opacity = u.base * intro * runesK;
    });
    if (route.dust) route.dust.rotation.y = Math.sin(time * .05) * .05;

    renderer.render(scene, camera);
  };

  three.resize = () => {
    camera.aspect = innerWidth / VH();
    camera.updateProjectionMatrix();
    updateViewSize();
    renderer.setSize(innerWidth, VH(), false);
  };

  three.ready = true;
}

/* ---------------------------------------------------------
   3. SCROLL SUAVE + ANIMACIONES
   --------------------------------------------------------- */
let lenis = null;

function setupScroll() {
  gsap.registerPlugin(ScrollTrigger);
  ScrollTrigger.config({ ignoreMobileResize: true });

  if (window.Lenis && !reduceMotion) {
    lenis = new window.Lenis({ lerp: .1, smoothWheel: true });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
    lenis.stop();
  }

  // enlaces internos con scroll suave
  $$('a[href^="#"]').forEach(a => {
    a.addEventListener('click', (e) => {
      const id = a.getAttribute('href');
      const target = id === '#top' ? 0 : $(id);
      if (target === null) return;
      e.preventDefault();
      if (lenis) lenis.scrollTo(target, { duration: 1.6 });
      else if (target === 0) scrollTo({ top: 0, behavior: 'smooth' });
      else target.scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function splitWords() {
  $$('.reveal-words').forEach(p => {
    const words = p.textContent.trim().split(/\s+/);
    p.innerHTML = words.map(w => `<span class="w">${w}</span>`).join(' ');
  });
}

/* Fotos de las tarjetas de EXPLORA.
   Busca assets/Img/<NOMBRE>.<ext> (NOMBRE = data-img de la tarjeta, p. ej. PAISAJES).
   Si existe, la pone de fondo; si no, la tarjeta conserva su dibujo. */
const IMG_DIR = 'assets/Img/';
const IMG_EXT = ['jpg', 'jpeg', 'png', 'webp', 'JPG', 'JPEG', 'PNG', 'WEBP'];

function findImage(name) {
  return new Promise((resolve) => {
    let i = 0;
    const tryNext = () => {
      if (i >= IMG_EXT.length) return resolve(null);
      const src = `${IMG_DIR}${name}.${IMG_EXT[i++]}`;
      const img = new Image();
      img.onload = () => resolve(src);
      img.onerror = tryNext;
      img.src = src;
    };
    tryNext();
  });
}

function setupCardImages() {
  $$('.card[data-img]').forEach(async (card) => {
    const src = await findImage(card.dataset.img);
    if (!src) return;
    const media = document.createElement('div');
    media.className = 'card__media';
    const img = document.createElement('img');
    img.src = src;
    img.alt = card.querySelector('h3')?.textContent || card.dataset.img;
    media.appendChild(img);
    card.prepend(media);
    card.classList.add('has-img');
  });
}

function setupAnimations() {
  // letras gigantes del hero se separan al hacer scroll
  gsap.to('.hero__word span', {
    y: (i) => (i - 2.5) * -40 - 60,
    rotate: (i) => (i - 2.5) * 3,
    ease: 'none',
    scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true },
  });
  gsap.to('.hero__title', {
    yPercent: -30, opacity: 0, ease: 'none',
    scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true },
  });

  // títulos: las líneas suben desde abajo
  $$('.about__title, .manifesto__title, .finale__title, .explore__head h2').forEach(h => {
    const lines = h.querySelectorAll('.line > span');
    const targets = lines.length ? lines : [h];
    gsap.from(targets, {
      yPercent: 115, duration: 1.2, stagger: .08, ease: 'expo.out',
      scrollTrigger: { trigger: h, start: 'top 82%' },
    });
  });

  // párrafos: las palabras se encienden con el scroll
  $$('.reveal-words').forEach(p => {
    gsap.to(p.querySelectorAll('.w'), {
      opacity: 1, stagger: .05, ease: 'none',
      scrollTrigger: { trigger: p, start: 'top 85%', end: 'bottom 55%', scrub: true },
    });
  });

  // la credencial cae desde arriba al entrar
  badge.hideForDrop();
  ScrollTrigger.create({ trigger: '#badgeStage', start: 'top 82%', once: true, onEnter: () => badge.dropIn() });

  // gran final: las tarjetas de redes se levantan en abanico
  gsap.from('.social', {
    y: 90, rotateX: -35, opacity: 0, duration: 1.3, stagger: .12, ease: 'expo.out',
    transformOrigin: '50% 100%', clearProps: 'transform,opacity',
    scrollTrigger: { trigger: '.socials', start: 'top 88%' },
  });
  gsap.from('.finale__tag, .finale .label', {
    opacity: 0, y: 20, duration: 1, stagger: .1, ease: 'power3.out',
    scrollTrigger: { trigger: '.finale__head', start: 'top 85%' },
  });

  // brillo que sigue al cursor dentro de cada red
  $$('.social').forEach(el => {
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100) + '%');
      el.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100) + '%');
    });
  });

  // EXPLORA: scroll horizontal en escritorio, vertical en móvil
  const mm = gsap.matchMedia();
  const drawCard = (card, extra = {}) => gsap.to(card.querySelectorAll('.card__art *'), {
    strokeDashoffset: 0, duration: 1.8, stagger: .15, ease: 'power2.out', ...extra,
  });

  mm.add('(min-width: 901px)', () => {
    const track = $('#track');
    const dist = () => Math.max(0, track.scrollWidth - innerWidth);
    const tween = gsap.to(track, {
      x: () => -dist(),
      ease: 'none',
      scrollTrigger: {
        trigger: '#explora', start: 'top top', end: () => '+=' + dist(),
        pin: true, scrub: 1, invalidateOnRefresh: true, anticipatePin: 1,
      },
    });
    $$('.card', track).forEach(card => {
      if (card.classList.contains('card--end')) return;
      drawCard(card, { scrollTrigger: { trigger: card, containerAnimation: tween, start: 'left 88%', toggleActions: 'play none none reverse' } });
      gsap.from(card, {
        rotate: 6, yPercent: 12, ease: 'none',
        scrollTrigger: { trigger: card, containerAnimation: tween, start: 'left 100%', end: 'left 45%', scrub: true },
      });
    });
  });

  // celular y tablet: carrusel que se desliza con el dedo
  mm.add('(max-width: 900px)', () => {
    const track = $('#track');
    const cards = $$('.card', track);
    const bar = $('#exBar');
    const cur = $('#exCur');
    const drawn = new WeakSet();

    // dibuja la ilustración de cada tarjeta cuando entra al carrusel
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting || drawn.has(e.target)) return;
        drawn.add(e.target);
        if (!e.target.classList.contains('card--end')) drawCard(e.target, { duration: 1.4 });
      });
    }, { root: track, threshold: .55 });
    cards.forEach(c => io.observe(c));

    // contador y barra de progreso
    const onScroll = () => {
      const max = track.scrollWidth - track.clientWidth;
      const p = max > 0 ? track.scrollLeft / max : 0;
      bar.style.transform = `scaleX(${(1 + p * (cards.length - 1)) / cards.length})`;
      cur.textContent = String(Math.round(p * (cards.length - 1)) + 1).padStart(2, '0');
    };
    track.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    // las tarjetas entran escalonadas desde la derecha
    gsap.from(cards.slice(0, 3), {
      x: 80, opacity: 0, duration: 1.1, stagger: .1, ease: 'expo.out', clearProps: 'transform,opacity',
      scrollTrigger: { trigger: track, start: 'top 85%' },
    });

    return () => { io.disconnect(); track.removeEventListener('scroll', onScroll); track.scrollLeft = 0; };
  });

  ScrollTrigger.addEventListener('refresh', () => {
    measureSections();
    if (three.ready) three.buildWorld();
  });
}

/* ---------------------------------------------------------
   4. CREDENCIAL INTERACTIVA + AURA
   --------------------------------------------------------- */
const badge = (() => {
  const el = $('#badge');
  const card = $('#badgeCard');
  const stage = $('#badgeStage');
  const aura = $('#aura');
  const ctx = aura.getContext('2d');

  let ang = 0, angV = 0, tiltX = 0, tiltY = 0, tTX = 0, tTY = 0;
  let drag = null, power = 0, powerTarget = 0, visible = false;
  const parts = [];
  let W = 0, H = 0, dpr = 1;

  function resize() {
    dpr = Math.min(devicePixelRatio, 2);
    W = aura.clientWidth; H = aura.clientHeight;
    aura.width = W * dpr; aura.height = H * dpr;
  }

  // posición de la tarjeta dentro del canvas del aura (ver .aura en CSS)
  const cardBox = () => ({ x: W * (.3 / 1.6), y: H * (.22 / 1.3), w: W / 1.6, h: H / 1.3 });

  function spawn(n, big = 1) {
    const b = cardBox();
    for (let i = 0; i < n; i++) {
      const side = Math.random();
      let x, y, vx;
      if (side < .4) { x = b.x + Math.random() * 14 - 7; y = b.y + Math.random() * b.h; vx = -Math.random() * .6; }
      else if (side < .8) { x = b.x + b.w + Math.random() * 14 - 7; y = b.y + Math.random() * b.h; vx = Math.random() * .6; }
      else { x = b.x + Math.random() * b.w; y = b.y + Math.random() * 10; vx = Math.random() * .6 - .3; }
      parts.push({
        x, y, vx,
        vy: -(.5 + Math.random() * 1.4) * (1 + power * 1.5) * big,
        r: (5 + Math.random() * 12) * (1 + power) * big,
        life: 0,
        max: 45 + Math.random() * 55,
        hue: Math.random() < .15 ? 1 : 0,
      });
    }
  }

  function drawAura(dtN) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dtN;
      if (p.life > p.max) { parts.splice(i, 1); continue; }
      const k = p.life / p.max;
      p.x += (p.vx + Math.sin((p.y + p.life) * .05) * .5) * dtN;
      p.y += p.vy * dtN;
      const r = p.r * (1 - k * .7);
      const a = Math.sin(k * Math.PI) * .55;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      if (p.hue) {
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(1, 'rgba(79,214,255,0)');
      } else {
        g.addColorStop(0, `rgba(150,235,255,${a})`);
        g.addColorStop(.45, `rgba(79,214,255,${a * .6})`);
        g.addColorStop(1, 'rgba(20,90,160,0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function kick(v) { angV += v; }

  /* Caída: la credencial baja colgando de su cinta, da un tirón al tensarse,
     rebota como un resorte, se balancea y suelta un destello de aura. */
  const drop = { y: 0, sy: 1, done: false };
  function hideForDrop() {
    if (drop.done) return;
    drop.y = reduceMotion ? 0 : -(stage.getBoundingClientRect().height + innerHeight * .5);
  }
  function land() {
    angV += (Math.random() < .5 ? -1 : 1) * 6;
    power = .85;
    spawn(36, 1.2);
    gsap.fromTo('.speedlines', { opacity: .9, scale: .9 }, { opacity: 0, scale: 1.15, duration: .8, ease: 'power3.out' });
  }
  function dropIn() {
    if (drop.done) return;
    drop.done = true;
    if (reduceMotion) { drop.y = 0; return; }
    angV -= 2.5;
    gsap.timeline()
      .to(drop, { y: 34, duration: .75, ease: 'power3.in' })
      .add(land)
      .to(drop, { sy: 1.045, duration: .09, ease: 'power2.out' }, '<')
      .to(drop, { sy: 1, duration: 1, ease: 'elastic.out(1.1, .3)' }, '>')
      .to(drop, { y: 0, duration: 1.5, ease: 'elastic.out(1, .3)' }, '<-.09');
  }

  function burst() {
    power = 1;
    spawn(70, 1.4);
    angV += (Math.random() < .5 ? -1 : 1) * (5 + Math.random() * 4);
    gsap.fromTo('.speedlines', { opacity: 1, scale: .85, rotate: 0 }, { opacity: 0, scale: 1.2, rotate: 8, duration: 1, ease: 'power3.out' });
    gsap.fromTo('.badge__photo img', { filter: 'brightness(1.9) saturate(1.5) hue-rotate(-10deg)' }, { filter: 'brightness(1) saturate(1) hue-rotate(0deg)', duration: .9, ease: 'power2.out' });
    gsap.fromTo(stage, { x: -6 }, { x: 0, duration: .5, ease: 'elastic.out(1.2, .25)' });
  }

  card.addEventListener('pointerenter', () => { powerTarget = .45; });
  card.addEventListener('pointerleave', () => { powerTarget = 0; tTX = tTY = 0; });
  card.addEventListener('pointerdown', (e) => {
    drag = { last: e.clientX, moved: 0 };
    card.setPointerCapture(e.pointerId);
  });
  card.addEventListener('pointermove', (e) => {
    const r = card.getBoundingClientRect();
    const px = clamp((e.clientX - r.left) / r.width, 0, 1);
    const py = clamp((e.clientY - r.top) / r.height, 0, 1);
    if (!isTouch) { tTY = (px - .5) * 24; tTX = -(py - .5) * 18; }
    card.style.setProperty('--mx', `${px * 100}%`);
    card.style.setProperty('--my', `${py * 100}%`);
    card.style.setProperty('--sx', `${px * 100}%`);
    if (drag) {
      const dx = e.clientX - drag.last;
      drag.last = e.clientX;
      drag.moved += Math.abs(dx);
      angV += dx * .07;
    }
  });
  const endDrag = () => {
    if (drag && drag.moved < 6) burst();
    drag = null;
  };
  card.addEventListener('pointerup', endDrag);
  card.addEventListener('pointercancel', () => { drag = null; });
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); burst(); }
  });

  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }, { rootMargin: '100px' }).observe(stage);
  addEventListener('resize', resize);
  resize();

  function update(time, dt) {
    const dtN = Math.min(dt * 60, 3); // pasos de "frame a 60fps"
    // péndulo amortiguado; el scroll también lo empuja
    angV += state.vel * .004 * dtN;
    angV += (-ang * .055 - angV * .075) * dtN;
    ang = clamp(ang + angV * dtN, -38, 38);
    tiltX = damp(tiltX, tTX, 8, dt);
    tiltY = damp(tiltY, tTY, 8, dt);
    const idle = reduceMotion ? 0 : Math.sin(time * 1.1) * 1.4;
    el.style.transform = `translate3d(0, ${drop.y}px, 0) rotate(${ang + idle}deg)`;
    card.style.transform = `scaleY(${drop.sy}) rotateX(${tiltX}deg) rotateY(${tiltY - ang * .35}deg)`;

    power = damp(power, powerTarget, 2.5, dt);
    if (!visible || reduceMotion || !drop.done) { if (parts.length) { parts.length = 0; ctx.clearRect(0, 0, aura.width, aura.height); } return; }
    if (Math.random() < (.6 + power * 2.5) * dtN) spawn(1 + Math.round(power * 2));
    drawAura(dtN);
  }

  return { update, kick, resize, hideForDrop, dropIn };
})();

/* ---------------------------------------------------------
   5. CURSOR, MAGNÉTICOS, MARQUESINAS
   --------------------------------------------------------- */
const cursor = $('#cursor');
const cursorPos = { x: innerWidth / 2, y: innerHeight / 2, tx: innerWidth / 2, ty: innerHeight / 2 };

addEventListener('pointermove', (e) => {
  cursorPos.tx = e.clientX;
  cursorPos.ty = e.clientY;
  state.mouse.x = (e.clientX / innerWidth) * 2 - 1;
  state.mouse.y = (e.clientY / innerHeight) * 2 - 1;
});

$$('a, button, .badge__card, .card').forEach(el => {
  el.addEventListener('pointerenter', () => cursor.classList.add('is-hover'));
  el.addEventListener('pointerleave', () => cursor.classList.remove('is-hover'));
});

if (!isTouch) {
  $$('[data-magnetic]').forEach(el => {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      gsap.to(el, { x: (e.clientX - r.left - r.width / 2) * .3, y: (e.clientY - r.top - r.height / 2) * .3, duration: .6, ease: 'power3.out' });
    });
    el.addEventListener('pointerleave', () => gsap.to(el, { x: 0, y: 0, duration: .9, ease: 'elastic.out(1, .4)' }));
  });
}

const marquees = $$('.marquee').map(m => ({ inner: $('.marquee__inner', m), dir: +m.dataset.dir, x: 0 }));
function updateMarquees(dt) {
  const boost = Math.abs(state.vel) * .9;
  marquees.forEach(m => {
    const half = m.inner.scrollWidth / 2;
    if (!half) return;
    m.x -= (60 + boost * 60) * m.dir * dt * (reduceMotion ? 0 : 1);
    m.x = gsap.utils.wrap(-half, 0, m.x);
    m.inner.style.transform = `translate3d(${m.x}px,0,0)`;
  });
}

/* ---------------------------------------------------------
   6. LOADER, BUCLE Y ARRANQUE
   --------------------------------------------------------- */
let lastScroll = scrollY;
function tick(time, deltaMs) {
  const dt = Math.min(deltaMs / 1000, 1 / 20);
  state.scroll = scrollY;
  const rawVel = (state.scroll - lastScroll) / Math.max(dt * 60, .001);
  lastScroll = state.scroll;
  state.vel = damp(state.vel, rawVel, 10, dt);
  state.mouseS.x = damp(state.mouseS.x, state.mouse.x, 4, dt);
  state.mouseS.y = damp(state.mouseS.y, state.mouse.y, 4, dt);

  computeBlend();
  document.body.style.backgroundColor = mixColor('bgC', tmpC1).getStyle();

  cursorPos.x = damp(cursorPos.x, cursorPos.tx, 18, dt);
  cursorPos.y = damp(cursorPos.y, cursorPos.ty, 18, dt);
  cursor.style.transform = `translate3d(${cursorPos.x}px, ${cursorPos.y}px, 0)`;

  updateMarquees(dt);
  badge.update(time, dt);
  if (three.ready) three.update(time, dt);
}

async function loadAssets(onProgress) {
  let done = 0;
  const total = 3;
  const step = (p) => p.then((v) => { onProgress(++done / total); return v; });

  const fonts = step(Promise.race([
    Promise.all([
      document.fonts.load('92px "Noto Sans Runic"', 'ᛗ'),
      document.fonts.load('40px "Anton"'),
    ]).catch(() => null),
    new Promise(r => setTimeout(r, 2500)),
  ]));
  const logo = step(new THREE.TextureLoader().loadAsync('assets/logo.webp').catch(() => null));
  const photo = step(new Promise((res) => {
    const img = $('.badge__photo img');
    if (img.complete) res(); else { img.onload = res; img.onerror = res; }
  }));
  const [, logoTex] = await Promise.all([fonts, logo, photo]);
  return logoTex;
}

/* Al abrir o recargar, la página siempre empieza arriba (sin #ancla ni posición guardada) */
function goTop() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  scrollTo(0, 0);
}
addEventListener('pageshow', (e) => { if (e.persisted) { goTop(); if (lenis) lenis.scrollTo(0, { immediate: true }); } });

async function start() {
  $('#year').textContent = new Date().getFullYear();
  goTop();
  setupCardImages();

  // Sin GSAP (sin conexión al CDN) la página sigue siendo legible
  if (!gsap || !ScrollTrigger) {
    $('#loader').remove();
    document.body.classList.remove('is-loading');
    $$('.reveal-words').forEach(p => p.style.opacity = 1);
    return;
  }

  splitWords();
  setupScroll();

  const loaderNum = $('#loaderNum');
  const loaderBar = $('#loaderBar');
  const counter = { v: 0, target: 0 };
  const counterTween = gsap.to(counter, {
    v: 100, duration: 1.8, ease: 'power2.inOut',
    onUpdate: () => {
      const v = Math.min(counter.v, 15 + counter.target * 85);
      loaderNum.textContent = Math.round(v);
      loaderBar.style.width = v + '%';
    },
  });

  const logoTex = await loadAssets((p) => { counter.target = p; });
  if (logoTex) await initThree(logoTex);

  setupAnimations();
  gsap.ticker.add(tick);

  await counterTween.then();
  loaderNum.textContent = 100;
  loaderBar.style.width = '100%';

  // salida del loader + entrada del hero
  const tl = gsap.timeline();
  tl.to('#loader', { clipPath: 'inset(0 0 100% 0)', duration: 1.1, ease: 'expo.inOut' })
    .add(() => {
      $('#loader').remove();
      document.body.classList.remove('is-loading');
      scrollTo(0, 0);
      if (lenis) { lenis.scrollTo(0, { immediate: true }); lenis.start(); }
      ScrollTrigger.refresh();
    })
    .from('.hero__title .line > span', { yPercent: 115, duration: 1.3, stagger: .09, ease: 'expo.out' }, '-=.45')
    .from('.hero__word span', { yPercent: 70, opacity: 0, duration: 1.4, stagger: .06, ease: 'expo.out' }, '<.05')
    .from(['.nav', '.hero__top', '.hero__actions'], { opacity: 0, y: 24, duration: 1, stagger: .1, ease: 'power3.out' }, '<.2')
    .to(state.intro, { v: 1, duration: 2.2, ease: 'expo.out' }, '<-.3');

  addEventListener('resize', () => {
    if (three.ready) three.resize();
    badge.resize();
  });
}

start();
