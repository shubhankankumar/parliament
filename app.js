import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SimplifyModifier } from 'three/addons/modifiers/SimplifyModifier.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;
const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lowPower = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4;
const EMBER = 0xf2742c;
const SEAT_W = 0.78;

// shortcut: alliances follow public alignments as of mid-2026; edit these sets when a party switches sides.
const NDA = new Set(['BJP', 'TDP', 'JD(U)', 'SS', 'LJSP(RV)', 'JD(S)', 'RLD', 'JSP', 'UPPL', 'UPP(L)', 'AJSU', 'AGP', 'NCP', 'HAM (S)', 'Apna Dal (S)', 'SKM', 'RPI (ATWL)', 'RLM', 'PMK', 'NPP', 'AIADMK']);
const INDIA = new Set(['INC', 'SP', 'AITC', 'DMK', 'NCPSP', 'NCP-SCP', 'RJD', 'CPI(M)', 'IUML', 'SHSUBT', 'SS-UBT', 'JMM', 'CPI', 'VCK', 'CPI(ML)(L)', 'J&KNC', 'KEC', 'KC(M)', 'RSP', 'MDMK', 'BAP', 'RLP', 'MNM']);
const alliance = (p) => (NDA.has(p) ? 0 : INDIA.has(p) ? 2 : 1);
const ALLIANCE = ['NDA, the ruling alliance', 'Other parties and independents', 'INDIA bloc, the opposition'];
const BENCHES = ['Treasury', 'Unaligned', 'Opposition'];

const HOUSES = {
  ls: {
    key: 'ls', name: 'Lok Sabha', sub: 'House of the People', seats: 543, role: 'Speaker', presidingName: 'Om Birla',
    about: 'Each of its 543 seats is a constituency whose voters elect one member directly, for five years. The government needs a majority here to stay in office, and money bills can only start here.',
    right: ['Narendra Modi'], left: ['Rahul Gandhi'],
    // colours from the official photographs of the new chamber: honey wood, a jade panel behind the Speaker, teal seats, aqua carpet
    leather: 0x3d7c74, carpet: ['#5d9286', '#86b8ab'], desk: 0xf2c58e, wall: ['#b8843f', '#e6bb73', '#7a4f22'], panel: ['#3f5d4f', '#7d9e8a', '#26392f'], ceiling: 'lattice', sengol: true,
    r0: 7.2, rowGap: 1.15, rise: 0.32, span: 118 * DEG, blocks: 6,
  },
  rs: {
    key: 'rs', name: 'Rajya Sabha', sub: 'Council of States', seats: 245, role: 'Chairman',
    // shortcut: the Chairman is not in the member feed, so the name is fixed here; update after a vice-presidential election.
    presiding: { name: 'C. P. Radhakrishnan', partyName: 'Vice-President of India, chairs the House without being a member' },
    about: 'Most members are elected by the legislatures of states and union territories, for six years, and the President nominates twelve. It is never dissolved: a third of its members retire every two years.',
    right: ['Jagat Prakash Nadda'], left: ['Mallikarjun Kharge'], ministersRight: true,
    // dark chocolate wood, a gold panel behind the Chairman, red seats, a beige carpet, a lotus ceiling
    leather: 0xb3302a, carpet: ['#a9877b', '#c7a698'], desk: 0x8a5838, wall: ['#3e2619', '#6a4430', '#22140c'], panel: ['#c47c2b', '#ecb85f', '#7d4614'], ceiling: 'lotus', sengol: false,
    r0: 6.0, rowGap: 1.15, rise: 0.34, span: 115 * DEG, blocks: 4,
  },
};

/* ---------- small helpers ---------- */
function rng(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}
function scaleUV(geo, s) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s); return geo; }
function ball(r, x, y, z, ws = 10, hs = 8) { const g = new THREE.SphereGeometry(r, ws, hs); g.translate(x, y, z); return g; }
function box(w, h, d, x, y, z) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
function rbox(w, h, d, x, y, z, r = 0.035) { const g = new RoundedBoxGeometry(w, h, d, 2, r); g.translate(x, y, z); return g; }
/** annulus sector in the floor plane between angles p0..p1 (phi measured from +z toward +x), extruded upward by `h` */
function sectorRange(r1, r2, p0, p1, h, y0 = 0) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r2, p0 - Math.PI / 2, p1 - Math.PI / 2, false);
  s.absarc(0, 0, r1, p1 - Math.PI / 2, p0 - Math.PI / 2, true);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 64 });
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
  return scaleUV(g, 1 / 1.6);
}
const sector = (r1, r2, a, h, y0 = 0) => sectorRange(r1, r2, -a, a, h, y0);
/* ---------- textures, drawn once ---------- */
function goldChakra(g, x, y, r) {
  g.save(); g.translate(x, y);
  g.lineWidth = r * 0.1; g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke();
  g.lineWidth = r * 0.035;
  for (let i = 0; i < 24; i++) { g.rotate(Math.PI / 12); g.beginPath(); g.moveTo(0, r * 0.15); g.lineTo(0, r * 0.95); g.stroke(); }
  g.beginPath(); g.arc(0, 0, r * 0.17, 0, 7); g.fill();
  g.restore();
}
const TEX = {
  wood: canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#7a4e2f'; g.fillRect(0, 0, w, h);
    const r = rng('wood');
    for (let i = 0; i < 320; i++) {
      g.strokeStyle = r() < 0.55 ? `rgba(45,22,8,${0.04 + r() * 0.09})` : `rgba(255,214,160,${0.03 + r() * 0.05})`;
      g.lineWidth = 0.5 + r() * 2.2; const x = r() * w;
      g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + r() * 16 - 8, h / 3, x + r() * 16 - 8, (2 * h) / 3, x + r() * 8 - 4, h); g.stroke();
    }
    g.fillStyle = 'rgba(20,10,4,0.35)'; for (let x = 0; x < w; x += 128) g.fillRect(x, 0, 2, h);
  }),
  emblem: canvasTex(512, 640, (g, w) => {
    const gold = g.createLinearGradient(0, 0, w, 640); gold.addColorStop(0, '#f6dc96'); gold.addColorStop(0.5, '#c99a45'); gold.addColorStop(1, '#f0cf7d');
    g.strokeStyle = gold; g.fillStyle = gold;
    g.lineWidth = 10; g.beginPath(); g.arc(256, 250, 225, 0, 7); g.stroke();
    goldChakra(g, 256, 250, 180);
    g.font = '600 66px "Nirmala UI", "Mangal", "Noto Sans Devanagari", serif'; g.textAlign = 'center';
    g.fillText('सत्यमेव जयते', 256, 585);
  }),
};
function carpetTex(c0, c1) {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = c0; g.fillRect(0, 0, w, h);
    const r = rng(c0);
    for (let i = 0; i < 26000; i++) { g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${r() * 0.12})` : `rgba(255,240,210,${r() * 0.05})`; g.fillRect(r() * w, r() * h, 1.5, 1.5); }
    // a faint woven rosette, the way a wool carpet carries its motif
    g.strokeStyle = c1; g.globalAlpha = 0.45; g.lineWidth = 2;
    for (const [x, y] of [[128, 128], [384, 384], [384, 128], [128, 384]]) {
      for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; g.beginPath(); g.ellipse(x + Math.cos(a) * 22, y + Math.sin(a) * 22, 20, 8, a, 0, 7); g.stroke(); }
      g.beginPath(); g.arc(x, y, 9, 0, 7); g.stroke();
    }
    g.globalAlpha = 1;
  });
}
/** carved diamond lattice with a small flower in each diamond: the wall and panel pattern of both chambers */
function latticeTex([base, light, dark], size = 256) {
  return canvasTex(size, size, (g, w) => {
    g.fillStyle = base; g.fillRect(0, 0, w, w);
    const r = rng(base);
    for (let i = 0; i < 4000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,240,200,0.05)'; g.fillRect(r() * w, r() * w, 2, 2); }
    const q = w / 4, cells = [];
    for (let y = 0; y <= w; y += q * 2) for (let x = 0; x <= w; x += q * 2) cells.push([x, y], [x + q, y + q]);
    for (const [x, y] of cells) {
      const dia = () => { g.beginPath(); g.moveTo(x, y - q); g.lineTo(x + q, y); g.lineTo(x, y + q); g.lineTo(x - q, y); g.closePath(); };
      g.strokeStyle = dark; g.lineWidth = w / 40; dia(); g.stroke();
      g.save(); g.translate(1.5, 1.5); g.strokeStyle = light; g.lineWidth = w / 160; dia(); g.stroke(); g.restore();
      g.fillStyle = light; g.globalAlpha = 0.55;
      for (let k = 0; k < 4; k++) { g.beginPath(); g.ellipse(x + Math.cos(k * Math.PI / 2) * q * 0.22, y + Math.sin(k * Math.PI / 2) * q * 0.22, q * 0.2, q * 0.09, k * Math.PI / 2, 0, 7); g.fill(); }
      g.fillStyle = dark; g.globalAlpha = 0.8; g.beginPath(); g.arc(x, y, q * 0.07, 0, 7); g.fill(); g.globalAlpha = 1;
    }
  });
}
/** the ceiling: a dark timber lattice of petals radiating from a ring chandelier, studded with downlights.
 *  Returns the colour map and an emissive map that holds only the lights. */
function ceilingTex(kind) {
  const S = 2048, c = S / 2, lotus = kind === 'lotus';
  const nodes = [];
  const color = canvasTex(S, S, (g) => {
    g.fillStyle = lotus ? '#2e1a10' : '#3a2415'; g.fillRect(0, 0, S, S);
    if (lotus) { // layered pointed petals, the lotus of the Rajya Sabha
      for (let k = 7; k >= 0; k--) {
        const r0 = 130 + k * 115, n = 16, len = 210;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + (k % 2) * (Math.PI / n);
          g.save(); g.translate(c, c); g.rotate(a);
          const grd = g.createLinearGradient(r0, 0, r0 + len, 0); grd.addColorStop(0, '#3b2213'); grd.addColorStop(1, '#8a5a36');
          g.fillStyle = grd; g.strokeStyle = '#c08a55'; g.lineWidth = 5;
          g.beginPath(); g.moveTo(r0, 0); g.quadraticCurveTo(r0 + len * 0.45, -len * 0.42, r0 + len, 0); g.quadraticCurveTo(r0 + len * 0.45, len * 0.42, r0, 0); g.fill(); g.stroke();
          g.restore();
          nodes.push([c + Math.cos(a) * (r0 + len * 0.8), c + Math.sin(a) * (r0 + len * 0.8)]);
        }
      }
    } else { // the Lok Sabha lattice: lens-shaped coffers between rings of nodes
      const ring = (k) => 150 + k * 100, count = (k) => 12 + k * 6;
      g.strokeStyle = '#c3905a'; g.lineWidth = 7; g.lineCap = 'round';
      for (let k = 0; k < 9; k++) {
        const n = count(k), n2 = count(k + 1);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2, x0 = c + Math.cos(a) * ring(k), y0 = c + Math.sin(a) * ring(k);
          nodes.push([x0, y0]);
          for (const d of [-0.5, 0.5]) {
            const b = a + (d / n) * Math.PI * 2 * 0.9, x1 = c + Math.cos(b) * ring(k + 1), y1 = c + Math.sin(b) * ring(k + 1);
            const mx = (x0 + x1) / 2 + (y1 - y0) * 0.18 * Math.sign(d), my = (y0 + y1) / 2 - (x1 - x0) * 0.18 * Math.sign(d);
            g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx, my, x1, y1); g.stroke();
          }
        }
        if (k === 8) for (let i = 0; i < n2; i++) { const a = (i / n2) * Math.PI * 2; nodes.push([c + Math.cos(a) * ring(9), c + Math.sin(a) * ring(9)]); }
      }
    }
    // the chandelier rose
    g.fillStyle = lotus ? '#8a5a36' : '#b38552'; g.beginPath(); g.arc(c, c, 120, 0, 7); g.fill();
    g.fillStyle = '#e8cf9c'; g.beginPath(); g.arc(c, c, 60, 0, 7); g.fill();
    for (const [x, y] of nodes) { g.fillStyle = '#d9c6a2'; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); }
  });
  const glow = canvasTex(S, S, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
    for (const [x, y] of nodes) {
      const rg = g.createRadialGradient(x, y, 0, x, y, 16); rg.addColorStop(0, '#fff'); rg.addColorStop(0.45, '#fff3d6'); rg.addColorStop(1, 'rgba(255,230,190,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, 16, 0, 7); g.fill();
    }
    g.fillStyle = '#ffeccc'; g.beginPath(); g.arc(c, c, 60, 0, 7); g.fill();
  });
  return { color, glow };
}

/* ---------- people ---------- */
// seat space: origin on the floor under the seat, +z toward the desk, metres.
/* Every member is a real rigged human figure (models/man.glb, models/woman.glb, from the three.js examples), posed
   seated at the desk by aiming its bones, then baked to plain geometry so hundreds can be drawn instanced. Clothing is
   recoloured per member by fabric: the man's long coat reads as a kurta and his waistcoat as a Nehru jacket; the
   woman wears a sari with a pallu over the left shoulder. The head is the man's sculpted head wearing the member's photo.
   The member who has the floor is a live skinned copy that stands up joint by joint. */
let HEAD; // centre, size and features of the photo head in seat space, measured from the model once it loads
const SEAT_HIP = 0.55, STAND_Z = 0.1;
const BODY_ATTRS = ['aCloth', 'aSleeve', 'aSkin', 'aLegs', 'aMeta'], HEAD_ATTRS = ['aSkin', 'aHair', 'aStyle', 'aLift', 'aSide', 'aPhase'];
const Z = { skin: 0, legs: 1, shoe: 2, manTop: 3, womanTop: 4, pallu: 5, sari: 6, jacket: 7 };
const bonesOf = (root) => { const B = {}; root.traverse((o) => { if (o.isBone) B[o.name.replace(/^mixamorig:?/, '')] = o; }); return B; };
const boneName = (b) => b.name.replace(/^mixamorig:?/, '');
/** turn bone a so that bone b lies along the world direction dir */
function aim(B, a, b, dir) {
  const A = B[a]; A.updateWorldMatrix(true, true);
  const cur = B[b].getWorldPosition(new V3()).sub(A.getWorldPosition(new V3())).normalize();
  const qw = new THREE.Quaternion().setFromUnitVectors(cur, new V3(...dir).normalize());
  const aw = A.getWorldQuaternion(new THREE.Quaternion()), pw = A.parent.getWorldQuaternion(new THREE.Quaternion());
  A.quaternion.copy(pw.invert().multiply(qw.multiply(aw)));
  A.updateWorldMatrix(false, true);
}
function seatedPose(B) {
  for (const [sx, L] of [[1, 'Left'], [-1, 'Right']]) {
    aim(B, L + 'UpLeg', L + 'Leg', [sx * 0.1, -0.1, 1]);
    aim(B, L + 'Leg', L + 'Foot', [sx * 0.02, -1, 0.18]);
    aim(B, L + 'Foot', L + 'ToeBase', [0, -0.45, 1]);
    aim(B, L + 'Arm', L + 'ForeArm', [sx * 0.2, -0.8, 0.62]);
    aim(B, L + 'ForeArm', L + 'Hand', [-sx * 0.3, 0.04, 1]);
    aim(B, L + 'Hand', L + 'HandMiddle1', [-sx * 0.1, -0.12, 1]);
  }
}
/** standing: arms down, the left hand resting forward, the right forearm raised to make the point (two extremes to swing between) */
function standingPose(B, lift) {
  for (const [sx, L] of [[1, 'Left'], [-1, 'Right']]) {
    aim(B, L + 'UpLeg', L + 'Leg', [sx * 0.04, -1, 0.02]);
    aim(B, L + 'Leg', L + 'Foot', [0, -1, -0.02]);
    aim(B, L + 'Foot', L + 'ToeBase', [0, -0.45, 1]);
    aim(B, L + 'Arm', L + 'ForeArm', [sx * 0.16, -1, sx > 0 ? 0.12 : 0.28]);
  }
  aim(B, 'LeftForeArm', 'LeftHand', [0.02, -0.75, 0.66]);
  aim(B, 'LeftHand', 'LeftHandMiddle1', [0, -0.75, 0.66]);
  aim(B, 'RightForeArm', 'RightHand', [-0.25, lift, 1]);
  aim(B, 'RightHand', 'RightHandMiddle1', [-0.2, lift + 0.1, 1]);
}
function resetPose(B) { for (const b of Object.values(B)) b.quaternion.copy(b.userData.q0 ||= b.quaternion.clone()); }

/** skin a mesh in its current pose into plain positions and normals, in the root's space (seat space) */
function bakeSkin(mesh, geo) {
  const P = geo.attributes.position, N = geo.attributes.normal, SI = geo.attributes.skinIndex, SW = geo.attributes.skinWeight;
  const bm = mesh.skeleton.boneMatrices, n = P.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  const acc = new THREE.Matrix4(), m = new THREE.Matrix4(), pre = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse), nm = new THREE.Matrix3(), v = new V3();
  mesh.skeleton.update();
  for (let i = 0; i < n; i++) {
    const e = acc.elements; e.fill(0);
    for (let k = 0; k < 4; k++) { const w = SW.getComponent(i, k); if (!w) continue; m.fromArray(bm, SI.getComponent(i, k) * 16); for (let q = 0; q < 16; q++) e[q] += w * m.elements[q]; }
    acc.premultiply(pre).multiply(mesh.bindMatrix);
    v.fromBufferAttribute(P, i).applyMatrix4(acc).toArray(pos, i * 3);
    v.fromBufferAttribute(N, i).applyMatrix3(nm.getNormalMatrix(acc)).normalize().toArray(nor, i * 3);
  }
  return { pos, nor };
}
/** per vertex: fabric zone, and how much it follows the hands (for thumping the desk) */
function zones(mesh, geo, zoneOf, drop = () => false) {
  const SI = geo.attributes.skinIndex, SW = geo.attributes.skinWeight, names = mesh.skeleton.bones.map(boneName), n = SI.count;
  const zm = new Float32Array(n * 2), keep = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const w = {}; for (let k = 0; k < 4; k++) { const nm = names[SI.getComponent(i, k)]; w[nm] = (w[nm] || 0) + SW.getComponent(i, k); }
    const sum = (re) => Object.entries(w).reduce((s, [k, x]) => s + (re.test(k) ? x : 0), 0);
    zm[i * 2] = zoneOf(sum, i); zm[i * 2 + 1] = clamp(sum(/Hand/) + 0.5 * sum(/ForeArm/), 0, 1);
    keep[i] = sum(/^(Head|HeadTop_End|LeftEye|RightEye)$/) < 0.5 && !drop(i) ? 1 : 0;
  }
  return { zm, keep };
}
/** read a texture's painted colour (sRGB, 0..1) at a uv */
function texSampler(map) {
  const img = map.image, c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  return (u, v) => { const x = clamp(Math.floor(u * c.width), 0, c.width - 1), y = clamp(Math.floor(v * c.height), 0, c.height - 1), o = (y * c.width + x) * 4; return [d[o] / 255, d[o + 1] / 255, d[o + 2] / 255]; };
}
/** the man's coat becomes a kurta; the whole torso below the collar, front, back and sides, becomes a sleeveless Nehru jacket */
function jacketPanel(geo, rest) {
  const P = geo.attributes.position, w = rest.Neck.y - rest.Hips.y;
  // sleeves are what the upper arm carries; the clavicle bones reach across the chest, so they do not count
  return (s, i) => (s(/Arm/) < 0.5 && P.getY(i) > rest.Hips.y - w * 0.12 && P.getY(i) < rest.Neck.y + w * 0.02 ? Z.jacket : Z.manTop);
}
/** her outfit by where each vertex sits on the seated body: a blouse with sleeves to mid upper arm, the sari from the waist, skin at the forearms, hands and neck */
function sariZones(mesh, geo, B) {
  const { pos } = bakeSkin(mesh, geo), p = new V3(), ab = new V3();
  const arms = ['Left', 'Right'].map((L) => [B[L + 'Arm'].getWorldPosition(new V3()), B[L + 'ForeArm'].getWorldPosition(new V3())]);
  return (s, i) => {
    if (s(/Foot|Toe/) > 0.5) return Z.shoe;
    if (s(/Leg|Hips/) > 0.5) return Z.sari;
    if (s(/Hand|Neck/) > 0.4) return Z.skin;
    if (s(/Arm|Hand/) > 0.4) { // the wrist shares forearm and hand: still arm
      p.fromArray(pos, i * 3);
      const [a, b] = p.distanceTo(arms[0][0]) < p.distanceTo(arms[1][0]) ? arms[0] : arms[1];
      ab.subVectors(b, a);
      return p.sub(a).dot(ab) / ab.lengthSq() < 0.45 ? Z.womanTop : Z.skin;
    }
    return Z.womanTop;
  };
}
/** nothing Western stays on: the rose in the lapel is cut away (the bow tie is coloured as the kurta's collar by jacketPanel) */
function westernTrim(geo, map) {
  const tex = texSampler(map), UV = geo.attributes.uv;
  return (i) => {
    const [r, g, b] = tex(UV.getX(i), UV.getY(i));
    const rose = r - g > 0.4 || (g > r + 0.02 && g > b + 0.04);
    return rose;
  };
}
/** the bow tie at the throat is squeezed into a narrow strip: the buttoned placket of a kurta */
function bowToPlacket(geo, map, rest) {
  const tex = texSampler(map), P = geo.attributes.position, UV = geo.attributes.uv, w = rest.Neck.y - rest.Hips.y;
  for (let i = 0; i < P.count; i++) {
    const [r, g, b] = tex(UV.getX(i), UV.getY(i));
    if (P.getY(i) > rest.Neck.y - w * 0.16 && Math.abs(P.getX(i)) < w * 0.13 && P.getZ(i) > rest.Neck.z && b - g > 0.03 && r < 0.6) P.setX(i, P.getX(i) * 0.15);
  }
}
/** the sari's pallu: a ribbon from the back, over the left shoulder and down across the chest to the right hip, in bind space */
function palluGeo(mesh, B) {
  const bi = (nm) => mesh.skeleton.bones.indexOf(B[nm]);
  const at = (nm) => B[nm].getWorldPosition(new V3()); // built in world space at rest, then taken back through each vertex's skinning
  const sh = at('LeftArm'), neck = at('Neck'), hipR = at('RightUpLeg'), spine = at('Spine2');
  const H = neck.y - hipR.y; // torso length, to keep the drape in proportion on any scale
  const curve = new THREE.CatmullRomCurve3([
    new V3(sh.x * 0.55, hipR.y + H * 0.15, spine.z - H * 0.28),
    new V3(sh.x * 0.6, spine.y, spine.z - H * 0.27),
    new V3(sh.x * 0.6, neck.y - H * 0.02, neck.z - H * 0.1),
    new V3(sh.x * 0.5, neck.y - H * 0.08, neck.z + H * 0.24),
    new V3(sh.x * 0.05, spine.y - H * 0.12, spine.z + H * 0.42),
    new V3(hipR.x * 1.2, hipR.y + H * 0.08, hipR.z + H * 0.36),
    new V3(hipR.x * 1.6, hipR.y - H * 0.08, hipR.z + H * 0.28),
  ]);
  const S = 40, wid = H * 0.36, pos = [], nor = [], uv = [], si = [], sw = [], idx = [];
  const up = bi('Spine2'), low = bi('Hips');
  for (let s = 0; s <= S; s++) {
    const t = s / S, c = curve.getPointAt(t), tan = curve.getTangentAt(t);
    const out = c.clone().sub(new V3(0, Math.min(c.y, neck.y - H * 0.25), spine.z)).normalize(); // away from the body, upward over the shoulder
    const side = new V3().crossVectors(tan, out).normalize();
    const nrm = new V3().crossVectors(side, tan).normalize();
    const w = t < 0.5 ? 1 : 1 - (t - 0.5) * 2; // follows the chest above, the hips below
    const span = wid * (0.75 + 0.6 * Math.max(0, t - 0.4)); // gathered on the shoulder, fanning out over the waist
    for (const [face, o] of [[1, 0.004], [-1, -0.004]]) for (const e of [-1, 1]) {
      const p = c.clone().addScaledVector(side, (e * span) / 2).addScaledVector(nrm, o * H * 2);
      pos.push(p.x, p.y, p.z); nor.push(nrm.x * face, nrm.y * face, nrm.z * face); uv.push(0, 0);
      si.push(up, low, 0, 0); sw.push(w, 1 - w, 0, 0);
    }
    if (s < S) { const a = s * 4, b = a + 4; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); }
  }
  mesh.skeleton.update();
  const M = new THREE.Matrix4(), b = new THREE.Matrix4(), nm3 = new THREE.Matrix3(), v = new V3(), bm = mesh.skeleton.boneMatrices;
  const pre = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
  for (let i = 0; i < pos.length / 3; i++) {
    M.elements.fill(0);
    for (let k = 0; k < 2; k++) { b.fromArray(bm, si[i * 4 + k] * 16); for (let q = 0; q < 16; q++) M.elements[q] += sw[i * 4 + k] * b.elements[q]; }
    M.premultiply(pre).multiply(mesh.bindMatrix).invert();
    v.fromArray(pos, i * 3).applyMatrix4(M).toArray(pos, i * 3);
    v.fromArray(nor, i * 3).applyMatrix3(nm3.getNormalMatrix(M)).normalize().toArray(nor, i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const like = (a, v) => new THREE.BufferAttribute(new a.array.constructor(a.normalized ? v.map((x) => Math.round(x * (a.array.BYTES_PER_ELEMENT === 1 ? 255 : 65535))) : v), 4, a.normalized); // same types as the body, so they merge
  g.setAttribute('skinIndex', like(mesh.geometry.attributes.skinIndex, si)); g.setAttribute('skinWeight', like(mesh.geometry.attributes.skinWeight, sw));
  g.setAttribute('aZM', new THREE.Float32BufferAttribute(new Float32Array((S + 1) * 4 * 2).map((_, i) => (i % 2 ? 0 : Z.pallu)), 2));
  g.setIndex(idx);
  return g;
}

/** a lighter copy of a mesh for members far from the camera: about keep of its vertices; every vertex of the copy takes its
 *  other attributes (fabric zone and so on) from the nearest vertex of the original, so nothing is averaged across a seam */
function lowPoly(geo, keep) {
  const used = [...new Set(geo.index.array)], remap = new Map(used.map((v, j) => [v, j])), g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const a = geo.attributes[k], o = new Float32Array(used.length * a.itemSize);
    used.forEach((v, j) => { for (let c = 0; c < a.itemSize; c++) o[j * a.itemSize + c] = a.getComponent(v, c); });
    g.setAttribute(k, new THREE.BufferAttribute(o, a.itemSize));
  }
  g.setIndex(Array.from(geo.index.array, (v) => remap.get(v)));
  const m = mergeVertices(g); // count what the simplifier will see: copies at zone seams merge back first
  const s = new SimplifyModifier().modify(m, Math.floor(m.attributes.position.count * (1 - keep))), SP = s.attributes.position, P = g.attributes.position;
  const near = new Int32Array(SP.count), a = new V3(), b = new V3();
  for (let i = 0; i < SP.count; i++) {
    a.fromBufferAttribute(SP, i); let best = Infinity;
    for (let j = 0; j < P.count; j++) { const d = b.fromBufferAttribute(P, j).distanceToSquared(a); if (d < best) { best = d; near[i] = used[j]; } }
  }
  for (const [k, attr] of Object.entries(geo.attributes)) {
    if (['position', 'normal', 'uv'].includes(k)) continue;
    const o = new attr.array.constructor(SP.count * attr.itemSize);
    for (let i = 0; i < SP.count; i++) for (let c = 0; c < attr.itemSize; c++) o[i * attr.itemSize + c] = attr.array[near[i] * attr.itemSize + c];
    s.setAttribute(k, new THREE.BufferAttribute(o, attr.itemSize, attr.normalized));
  }
  return s;
}

/** every triangle's fabric zone in aZT: its last vertex's, the one flat shading would pick. A vertex shared by triangles of
 *  different zones gets a copy for each, so aZT is constant across every triangle and needs no flat varying (which ANGLE
 *  emulates with a geometry shader on Direct3D, several times slower). aZM keeps each vertex's own zone, for blended edges. */
function triZones(geo) {
  const zm = geo.attributes.aZM, ia = Array.from(geo.index.array), n0 = zm.count, extra = [], zt = [];
  for (let v = 0; v < n0; v++) zt.push(zm.getX(v));
  for (let t = 0; t < ia.length; t += 3) {
    const z = zm.getX(ia[t + 2]);
    for (let k = 0; k < 2; k++) if (zt[ia[t + k]] !== z) { extra.push(ia[t + k]); zt.push(z); ia[t + k] = n0 + extra.length - 1; }
  }
  const g = new THREE.BufferGeometry(), get = ['getX', 'getY', 'getZ', 'getW'];
  for (const [k, a] of Object.entries(geo.attributes)) {
    const w = a.itemSize, o = new Float32Array((n0 + extra.length) * w);
    for (let v = 0; v < n0 + extra.length; v++) { const src = v < n0 ? v : extra[v - n0]; for (let c = 0; c < w; c++) o[v * w + c] = a[get[c]](src); }
    g.setAttribute(k, new THREE.BufferAttribute(o, w));
  }
  g.setAttribute('aZT', new THREE.BufferAttribute(new Float32Array(zt), 1));
  g.setIndex(ia);
  return g;
}

/** pose a model seated, record its seated and standing bone rotations, and bake each part for instancing */
function rig(gltf, fem, ref) {
  const root = gltf.scene, B = bonesOf(root), skinned = [];
  root.traverse((o) => { if (o.isSkinnedMesh) skinned.push(o); });
  resetPose(B); root.updateMatrixWorld(true);
  const rest = Object.fromEntries(['Hips', 'Spine2', 'Neck'].map((k) => [k, B[k].getWorldPosition(new V3())])); // bind space for the man's meshes
  const pallu = fem ? palluGeo(skinned[0], B) : null; // built in the rest pose, in the mesh's bind space
  root.scale.setScalar((fem ? 1.66 : 1.72) / B.HeadTop_End.getWorldPosition(new V3()).y);
  const sit = () => {
    resetPose(B); seatedPose(B); root.position.set(0, 0, 0); root.updateMatrixWorld(true);
    const hip = B.LeftUpLeg.getWorldPosition(new V3());
    root.position.set(0, SEAT_HIP - hip.y, -0.02 - hip.z); root.updateMatrixWorld(true);
    return B.Head.getWorldPosition(new V3());
  };
  let head = sit();
  if (ref) { // her head meets the shared photo head: scale to the man's sitting height, then line up the neck
    root.scale.multiplyScalar((ref.headBone.y - SEAT_HIP) / (head.y - SEAT_HIP)); head = sit();
    root.position.z += ref.headBone.z - head.z; root.updateMatrixWorld(true); head = B.Head.getWorldPosition(new V3());
  }
  const names = Object.keys(B), seatQ = names.map((k) => B[k].quaternion.clone()), seatPos = root.position.clone();
  const parts = [];
  let headMesh = null;
  for (const mesh of skinned) {
    if (/Head$/.test(mesh.name)) { headMesh = mesh; continue; }
    if (/Eye|Teeth|Beard|Headwear/.test(mesh.name)) continue;
    const src = mesh.geometry, top = !fem && /Top/.test(mesh.name);
    const zoneOf = fem ? sariZones(mesh, src, B)
      : top ? jacketPanel(src, rest) : /Bottom/.test(mesh.name) ? () => Z.legs : /Footwear/.test(mesh.name) ? () => Z.shoe : () => Z.skin;
    if (top) bowToPlacket(src, mesh.material.map, rest);
    const { zm, keep } = zones(mesh, src, zoneOf, top ? westernTrim(src, mesh.material.map) : undefined), ia = src.index.array, tri = [];
    for (let t = 0; t < ia.length; t += 3) if (keep[ia[t]] && keep[ia[t + 1]] && keep[ia[t + 2]]) tri.push(ia[t], ia[t + 1], ia[t + 2]); // her own head goes
    let skinGeo = new THREE.BufferGeometry(); // also drives the live standing copy
    for (const a of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) skinGeo.setAttribute(a, src.attributes[a]);
    skinGeo.setAttribute('aZM', new THREE.BufferAttribute(zm, 2)); skinGeo.setIndex(tri);
    if (pallu) skinGeo = mergeGeometries([skinGeo, pallu]);
    skinGeo = triZones(skinGeo);
    const { pos, nor } = bakeSkin(mesh, skinGeo), baked = new THREE.BufferGeometry();
    baked.setAttribute('position', new THREE.BufferAttribute(pos, 3)); baked.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    baked.setAttribute('uv', skinGeo.attributes.uv); baked.setAttribute('aZM', skinGeo.attributes.aZM); baked.setAttribute('aZT', skinGeo.attributes.aZT); baked.setIndex(skinGeo.index);
    // far from the camera: a tenth of the triangles; shoes stay under the desk and are left out
    const low = /Footwear/.test(mesh.name) ? null : triZones(lowPoly(baked, fem ? 0.1 : 0.15));
    parts.push({ name: mesh.name, baked, low, skinGeo, map: mesh.material.map, normalMap: mesh.material.normalMap });
  }
  // the standing poses: hips over the feet a step in front of the chair, the right forearm at two heights
  const stand = (lift) => { resetPose(B); standingPose(B, lift); return names.map((k) => B[k].quaternion.clone()); };
  const standQ = stand(0.15), standQ2 = stand(-0.3);
  names.forEach((k, i) => B[k].quaternion.copy(seatQ[i])); root.position.copy(seatPos); root.updateMatrixWorld(true);
  return { gltf, fem, names, seatQ, standQ, standQ2, seatPos, standPos: new V3(seatPos.x, 0, STAND_Z), parts, headBone: head, headMesh };
}

/** hair styles, chosen per member; each is a shell over the shared skull, and the shader folds away the ones a member does not wear */
const HAIR = { bald: 0, short: 1, receding: 2, woman: 3 };
/** the head everyone shares: the man's sculpted head and eyes, coloured per member in the shader, with a hair shell per style */
function buildHead(man) {
  const tag = (geo, part, style, inside = null) => {
    const n = geo.attributes.position.count;
    geo.setAttribute('aD', new THREE.BufferAttribute(inside || new Float32Array(n).fill(1), 1)); // hair: how far inside the hairline
    const uv = new Float32Array(n * 2), src = geo.attributes.uv; // plain floats: the model's uvs may be quantized, and merging needs one type
    if (src) for (let i = 0; i < n; i++) { uv[i * 2] = src.getX(i); uv[i * 2 + 1] = src.getY(i); }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
    geo.setAttribute('aHS', new THREE.BufferAttribute(new Float32Array(n).fill(style), 1));
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv', 'aPart', 'aHS', 'aD'].includes(k)) geo.deleteAttribute(k);
    return geo;
  };
  const baked = (mesh) => {
    const { pos, nor } = bakeSkin(mesh, mesh.geometry), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', mesh.geometry.attributes.uv); g.setIndex(mesh.geometry.index);
    return g;
  };
  const g = baked(man.headMesh), eyes = [];
  man.gltf.scene.traverse((o) => { if (o.isSkinnedMesh && /^Eye/.test(o.name)) eyes.push(baked(o)); });
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const eye = eyes.reduce((s, e) => { const p = e.attributes.position; let y = 0; for (let i = 0; i < p.count; i++) y += p.getY(i); return s + y / p.count; }, 0) / eyes.length;
  // a head is about as tall again below the eyes as above them; the crown sits just under the scalp's top
  const top = bb.max.y + 0.012, chin = top - (top - eye) / 0.54, cy = (top + chin) / 2;
  const cz = (bb.max.z + bb.min.z) / 2;
  for (const x of [g, ...eyes]) x.translate(0, -cy, -cz);
  const hw = (bb.max.x - bb.min.x) / 1.136 / 2, hh = (top - chin) / 2, hd = (bb.max.z - bb.min.z) / 2, eN = (eye - cy) / hh;
  HEAD = { y: cy, z: cz, w: hw * 2, h: hh * 2, d: hd * 2, eN };

  // hair: a sphere shrink-wrapped onto the skull and lifted off it; the shader cuts the hairline per pixel from aD
  const hitMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), ray = new THREE.Raycaster();
  const centre = new V3(0, eye - cy, -hd * 0.15);
  const surf = (dir) => { ray.set(centre.clone().addScaledVector(dir, 1), dir.clone().negate()); const h = ray.intersectObject(hitMesh)[0]; return h ? h.point : null; };
  const line = (a, front, side, back) => (a < Math.PI / 2 ? front + (side - front) * a / (Math.PI / 2) : side + (back - side) * (a - Math.PI / 2) / (Math.PI / 2));
  const short = (y, a) => y - line(a, eN + 0.56, eN + 0.22, eN - 0.45); // > 0 inside the hairline; a: 0 at the brow, pi at the nape
  const STYLES = [
    [HAIR.short, 0.009, short],
    [HAIR.receding, 0.007, (y, a) => Math.min(short(y, a), eN + 0.6 - y, a - 1.2)], // a fringe round the sides and back
    [HAIR.woman, 0.012, (y, a) => y - line(a, eN + 0.5, eN - 0.02, eN - 0.55)], // combed back over the tops of the ears
  ];
  const back = surf(new V3(0, -0.2, -1).normalize()); // her bun, low at the back of the head
  // one head for members near the camera, and one with about a tenth of the triangles for everyone else
  const make = (skin, eyeGeos, seg, bunSeg) => {
    const parts = [tag(skin, 0, -1), ...eyeGeos.map((e) => tag(e, 1, -1))], sph = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7)), dir = new V3();
    const sp0 = sph.attributes.position, hits = []; // the skull under each sphere vertex, found once and shared by every style
    for (let i = 0; i < sp0.count; i++) { dir.fromBufferAttribute(sp0, i).normalize(); hits.push(dir.y > -0.6 ? surf(dir) : null); }
    for (const [style, th, inside] of STYLES) {
      const s = sph.clone(), sp = s.attributes.position, d = new Float32Array(sp.count);
      for (let i = 0; i < sp.count; i++) {
        const p = hits[i]?.clone();
        if (!p) { d[i] = NaN; continue; }
        dir.fromBufferAttribute(sp0, i).normalize();
        d[i] = inside(p.y / hh, Math.atan2(Math.abs(p.x) / hw, p.z / hd));
        p.addScaledVector(dir, 0.0015 + th * THREE.MathUtils.smoothstep(d[i], 0, 0.12)); // thin at the hairline, full over the crown
        sp.setXYZ(i, p.x, p.y, p.z);
      }
      const ia = s.index.array, tri = [];
      for (let t = 0; t < ia.length; t += 3) { // triangles that reach the hairline, but none that stretch far down the face or neck
        const v = [d[ia[t]], d[ia[t + 1]], d[ia[t + 2]]];
        if (!v.some(Number.isNaN) && v.some((x) => x > 0) && v.every((x) => x > -0.3)) tri.push(ia[t], ia[t + 1], ia[t + 2]);
      }
      s.setIndex(tri); s.computeVertexNormals();
      parts.push(tag(s, 2, style, d));
    }
    parts.push(tag(new THREE.SphereGeometry(1, bunSeg, Math.round(bunSeg * 0.7)).scale(0.05, 0.043, 0.036).translate(0, back.y, back.z - 0.022), 2, HAIR.woman));
    return mergeGeometries(parts);
  };
  const low = make(lowPoly(g, 0.12), eyes.map((e) => lowPoly(e, 0.3)), 14, 8); // before make() tags the full-detail parts
  return { high: make(g, eyes, 28, 14), low };
}

const PEOPLE = (async () => {
  const loader = new GLTFLoader();
  const [man, woman] = await Promise.all(['models/man.glb', 'models/woman.glb'].map((u) => loader.loadAsync(u)));
  const m = rig(man, false, null), w = rig(woman, true, m);
  // the head texture's own skin colour, so the painted brows, lips and shadows can be carried onto any skin
  const skinMap = m.headMesh.material.map, at = texSampler(skinMap), ref = [0, 0, 0];
  for (const [u, v] of [[0.5, 0.16], [0.36, 0.49], [0.64, 0.49]]) at(u, v).forEach((c, k) => { ref[k] += c / 3; });
  const c = new THREE.Color().setRGB(...ref, THREE.SRGBColorSpace);
  return { body: [m, w], head: buildHead(m), skinMap, skinRef: new V3(c.r, c.g, c.b) };
})();

/* ---------- shared geometry ---------- */
const GEO = (() => {
  const chair = mergeGeometries([
    box(0.56, 0.12, 0.52, 0, 0.44, -0.04), box(0.56, 0.95, 0.12, 0, 0.95, -0.33),
    box(0.08, 0.06, 0.44, 0.31, 0.66, -0.06), box(0.08, 0.06, 0.44, -0.31, 0.66, -0.06),
    box(0.05, 0.2, 0.05, 0.31, 0.55, 0.1), box(0.05, 0.2, 0.05, -0.31, 0.55, 0.1),
    box(0.08, 0.36, 0.08, 0, 0.2, -0.05), box(0.5, 0.04, 0.5, 0, 0.02, -0.05),
  ]);
  const mic = mergeGeometries([new THREE.CylinderGeometry(0.006, 0.006, 0.32, 5).rotateX(-0.6).translate(0.16, 0.92, 0.5), ball(0.014, 0.16, 1.05, 0.4, 6, 4), new THREE.CylinderGeometry(0.03, 0.03, 0.02, 8).translate(0.16, 0.79, 0.6)]);
  const console_ = new THREE.BoxGeometry(0.27, 0.18, 0.014).rotateX(-0.45).translate(-0.14, 0.86, 0.5); // the voting tablet on every desk
  const paper = new THREE.PlaneGeometry(0.21, 0.297).rotateX(-Math.PI / 2);
  // the photo frame at the desk's front edge, leaning back a little, its face toward the well
  const desk = (g) => g.rotateX(-0.2).translate(-0.12, 0.79, 0.8);
  const frame = desk(box(0.125, 0.155, 0.014, 0, 0.0775, 0));
  const photo = desk(new THREE.PlaneGeometry(0.105, 0.131).translate(0, 0.0775, 0.0075));
  const proxy = box(0.5, 1.45, 0.6, 0, 0.72, 0.05);
  const marker = new THREE.ConeGeometry(0.07, 0.18, 12); marker.rotateX(Math.PI);
  return { chair, mic, console: console_, paper, frame, photo, proxy, marker };
})();

/* ---------- renderer and scene ---------- */
const canvas = $('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  showState('error', 'Your browser could not start 3D graphics', 'Turn on hardware acceleration, or try a recent Chrome, Edge, Firefox or Safari.');
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, lowPower ? 1.25 : 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = !lowPower;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false; // the room is still; shadows are redrawn only when someone stands or sits
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1d1712);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;

const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.495; controls.minDistance = 0.6; controls.maxDistance = 60;

// a bright, even chamber light: a warm key from the ceiling and a fill from the presiding end onto the faces
const hemi = new THREE.HemisphereLight(0xfff4e2, 0x3a2a1e, 0.75);
const sun = new THREE.DirectionalLight(0xfff0dc, 2.4);
sun.position.set(6, 32, 12); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 5, far: 70 });
const fill = new THREE.DirectionalLight(0xffe8cc, 1.0); fill.position.set(0, 10, -24);
scene.add(hemi, sun, sun.target, fill);

const MAT = {
  wood: new THREE.MeshStandardMaterial({ map: TEX.wood, roughness: 0.55, metalness: 0 }),
  deskTop: new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0xd9b48a, roughness: 0.32 }),
  woodDark: new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0x8a6a55, roughness: 0.5 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xc9a050, roughness: 0.3, metalness: 1 }),
  micMetal: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.8 }),
  console: new THREE.MeshStandardMaterial({ color: 0x15191e, roughness: 0.2, metalness: 0.3, emissive: 0x3a62a0, emissiveIntensity: 0.55 }),
  paper: new THREE.MeshStandardMaterial({ color: 0xf3efe6, roughness: 0.9 }),
  glass: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.12, depthWrite: false }),
  micLive: new THREE.MeshBasicMaterial({ color: 0xff2a1a }),
  proxy: new THREE.MeshBasicMaterial({ visible: false }),
  marker: new THREE.MeshBasicMaterial({ color: EMBER }),
  emblem: new THREE.MeshBasicMaterial({ map: TEX.emblem, transparent: true, toneMapped: false, color: 0xe2bf7a }),
};
TEX.wood.anisotropy = maxAniso;

/** clothes and skin: the model's own texture gives the fabric its folds and weave, and each fabric region takes the
 *  member's colour. Instanced bodies read the colours per instance; the one standing copy reads them as uniforms. */
function bodyMaterial(part, u, inst = true) {
  const m = new THREE.MeshLambertMaterial({ map: part.map, normalMap: part.normalMap }); // matte cloth and skin: Lambert costs half as much as PBR here
  m.userData.u = u;
  const q = inst ? 'attribute' : 'uniform';
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aZM; attribute float aZT; // fabric zone and how much the vertex follows the hands; the zone of its triangle
        ${q} vec3 aCloth; ${q} vec3 aSleeve; ${q} vec3 aSkin; ${q} vec3 aLegs; ${q} vec3 aMeta; // fem, phase, side
        uniform float uTime; uniform float uNod; uniform float uNodSide;
        varying vec3 vCloth; varying vec3 vSleeve; varying vec3 vSkin; varying vec3 vLegs; varying float vZone; varying float vJ;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCloth = aCloth; vSleeve = aSleeve; vSkin = aSkin; vLegs = aLegs; vZone = aZT; vJ = abs(aZM.x - ${Z.jacket}.0) < 0.5 || abs(aZM.x - ${Z.womanTop}.0) < 0.5 ? 1.0 : 0.0; // cloth, blended so its edges cut straight
        ${inst ? `float aPhase = aMeta.y, aSide = aMeta.z;
        transformed.xz *= 1.0 + 0.01 * sin(uTime * 1.6 + aPhase) * smoothstep(0.85, 1.05, transformed.y) * (1.0 - aZM.y); // breathing
        float on = abs(aSide - uNodSide) < 0.5 ? uNod : 0.0; // thumping the desk
        transformed.y += on * max(0.0, sin(uTime * 14.0 + aPhase * 5.0)) * 0.07 * aZM.y;
        transformed.x += sin(uTime * 0.4 + aPhase * 1.7) * 0.01 * max(0.0, transformed.y - 0.6);` : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCloth; varying vec3 vSleeve; varying vec3 vSkin; varying vec3 vLegs; varying float vZone; varying float vJ;`)
      .replace('#include <map_fragment>', `
        vec3 sc = pow(texture2D(map, vMapUv).rgb, vec3(1.0 / 2.2)); // the texture's colour as painted
        float L = dot(sc, vec3(0.2126, 0.7152, 0.0722)), ref = 0.6;
        int z = int(vZone + 0.5);
        vec3 tint = vSkin;
        if (z == ${Z.legs}) { tint = vLegs; ref = 0.55; }
        else if (z == ${Z.sari}) { tint = vLegs; ref = 0.8; }
        else if (z == ${Z.shoe}) { tint = vec3(0.03, 0.024, 0.022); ref = 0.3; }
        else if (z == ${Z.manTop} || z == ${Z.jacket}) { tint = mix(vSleeve, vCloth, step(0.5, vJ)); ref = max(L, 0.01); } // plain cotton kurta, the Nehru jacket over it cut straight across triangles; only the model's folds kept
        else if (z == ${Z.womanTop} || z == ${Z.skin}) { if (vJ > 0.5) { tint = vSleeve; ref = max(L, 0.01); z = ${Z.womanTop}; } else z = ${Z.skin}; } // her blouse and the sari over the waist, or bare skin
        else if (z == ${Z.pallu}) { tint = vCloth * 0.9; L = ref; }
        float k = z == ${Z.skin} ? clamp(L / ref, 0.9, 1.1) : clamp(L / ref, 0.6, 1.3);
        diffuseColor.rgb *= tint * k * k;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * 0.22; // the soft fill the room bounces into shadow (Lambert has no environment light)`);
  };
  return m;
}

function headMaterial(skinMap, skinRef) {
  const u = {
    uRef: { value: skinRef }, uTime: { value: 0 }, uNod: { value: 0 }, uNodSide: { value: -1 },
    uFocus: { value: new V3() }, uChair: { value: new V3() }, uLiftOff: { value: new V3() },
  };
  const m = new THREE.MeshLambertMaterial({ map: skinMap });
  m.userData.u = u;
  const f = (v) => v.toFixed(4);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPart; attribute float aHS; attribute float aD; varying float vD; attribute vec3 aSkin; attribute vec3 aHair; attribute float aStyle;
        attribute float aLift; attribute float aSide; attribute float aPhase;
        uniform float uTime; uniform float uNod; uniform float uNodSide; uniform vec3 uFocus; uniform vec3 uChair; uniform vec3 uLiftOff;
        varying vec3 vLocal; varying vec3 vLN; varying float vPart; varying float vStyle; varying vec3 vSkin; varying vec3 vHair;`)
      .replace('#include <beginnormal_vertex>', `
        // turn the head toward whoever has the floor; the member speaking looks at the chair
        mat4 hm = modelMatrix * instanceMatrix;
        vec3 hc = vec3(0.0, ${f(HEAD.y)}, ${f(HEAD.z)}) + aLift * uLiftOff; // the member standing: wherever their neck has got to
        vec3 c = (hm * vec4(hc, 1.0)).xyz;
        vec3 fw = normalize((hm * vec4(0.0, 0.0, 1.0, 0.0)).xyz), rt = normalize((hm * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
        vec3 d = (aLift > 0.5 ? uChair : uFocus) - c;
        float lz = dot(d, fw), lx = dot(d, rt);
        float yaw = clamp(atan(lx, lz), -0.6, 0.6); // eyes do the rest; a person rarely turns the head further
        float pitch = clamp(-atan(d.y, max(length(vec2(lx, lz)), 0.3)), -0.3, 0.3);
        float rd = smoothstep(0.8, 0.95, sin(uTime * 0.07 + aPhase * 2.3)) * step(aLift, 0.01); // now and then, reading the papers
        yaw = mix(yaw, 0.0, rd) + sin(uTime * 0.23 + aPhase) * 0.06;
        pitch = mix(pitch, 0.32, rd) + sin(uTime * 0.31 + aPhase * 1.3) * 0.03
              + (abs(aSide - uNodSide) < 0.5 ? max(0.0, sin(uTime * 14.0 + aPhase * 5.0)) * 0.06 * uNod : 0.0);
        float cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
        mat3 R = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy) * mat3(1.0, 0.0, 0.0, 0.0, cp, sp, 0.0, -sp, cp);
        vec3 objectNormal = R * vec3(normal);`)
      .replace('#include <begin_vertex>', `
        vec3 piv = vec3(0.0, ${f(-HEAD.h * 0.42)}, ${f(-HEAD.d * 0.1)}); // turn about the top of the neck
        vec3 p = position;
        if (aStyle > 2.5) p.x *= mix(0.9, 1.0, smoothstep(${f(HEAD.eN - 0.9)}, ${f(HEAD.eN + 0.1)}, p.y / ${f(HEAD.h / 2)})); // her jaw and cheeks a little narrower
        if (aPart > 1.5 && abs(aHS - aStyle) > 0.5) p = piv; // the hair of the other styles folds away to nothing
        vLocal = p / vec3(${f(HEAD.w / 2)}, ${f(HEAD.h / 2)}, ${f(HEAD.d / 2)});
        vec3 transformed = R * (p - piv) + piv + hc;
        vLN = normal; vPart = aPart; vStyle = aStyle; vSkin = aSkin; vHair = aHair; vD = aD;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uRef; varying float vD;
        varying vec3 vLocal; varying vec3 vLN; varying float vPart; varying float vStyle; varying vec3 vSkin; varying vec3 vHair;`)
      .replace('#include <map_fragment>', `
        vec3 col;
        if (vPart < 0.5) { // skin: the member's own tone, carrying the brows, lips and shading painted on the model
          vec3 rel = clamp(texture2D(map, vMapUv).rgb / uRef, 0.3, 1.3);
          float L = dot(rel, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vSkin * rel, vHair * 0.6, smoothstep(0.75, 0.4, L) * (vStyle > 2.5 ? 0.55 : 0.9)); // brows and lashes in the hair colour
        } else if (vPart < 1.5) { // eyes: dark brown iris and pupil, off-white around
          float z = normalize(vLN).z;
          col = z > 0.975 ? vec3(0.01) : z > 0.9 ? vec3(0.07, 0.04, 0.025) : vec3(0.6, 0.56, 0.52);
        } else { // hair, combed in fine strands, thinning into the skin at the hairline
          if (vD < 0.0) discard;
          col = vHair * (0.84 + 0.16 * sin(atan(vLocal.x, vLocal.z) * 55.0 + vLocal.y * 6.0));
          col = mix(vSkin * 0.8, col, smoothstep(0.0, 0.05, vD));
          if (vStyle > 2.5) col = mix(col, vSkin * 0.85, step(abs(vLocal.x), 0.025) * step(0.0, vLocal.z) * step(${f(HEAD.eN + 0.3)}, vLocal.y)); // the parting
        }
        diffuseColor.rgb = col;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * 0.22; // the soft fill the room bounces into shadow (Lambert has no environment light)`);
  };
  return m;
}

/** a framed print of each member's photo: their cell of the atlas, on cream card where the photo is cut out */
function photoMaterial(atlas, cols, rows) {
  const m = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.55 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uGrid = { value: new THREE.Vector2(cols, rows) };
    s.uniforms.uCard = { value: new THREE.Color('#efe7d8') };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell; uniform vec2 uGrid;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vec2((aCell.x + uv.x) / uGrid.x, 1.0 - (aCell.y + 1.0 - uv.y) / uGrid.y);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uCard;')
      .replace('#include <map_fragment>', 'vec4 tex = texture2D(map, vMapUv); diffuseColor.rgb = mix(uCard, tex.rgb, tex.a);');
  };
  return m;
}

/* ---------- seating ---------- */
function layoutSeats(cfg, n) {
  const seats = [], blocks = []; let row = 0;
  while (seats.length < n) {
    const r = cfg.r0 + row * cfg.rowGap, y = row * cfg.rise;
    const aisle = 1.05 / r;
    const blockAng = (cfg.span * 2 - aisle * (cfg.blocks - 1)) / cfg.blocks;
    for (let b = 0; b < cfg.blocks; b++) {
      const start = -cfg.span + b * (blockAng + aisle);
      const count = Math.floor((blockAng * r) / SEAT_W);
      const pad = (blockAng - (count * SEAT_W) / r) / 2;
      for (let i = 0; i < count; i++) seats.push({ phi: start + pad + ((i + 0.5) * SEAT_W) / r, r, y, row });
      blocks.push({ r, y, p0: start + pad, p1: start + pad + (count * SEAT_W) / r });
    }
    row++;
  }
  const last = seats.filter((s) => s.row === row - 1), extra = seats.length - n;
  for (let k = 0; k < extra; k++) last[Math.floor(((k + 0.5) * last.length) / extra)].empty = true;
  return { seats, blocks, rows: row, rMax: cfg.r0 + (row - 1) * cfg.rowGap, hMax: (row - 1) * cfg.rise };
}

function arrange(cfg, data) {
  const members = data.members.map((m) => ({ ...m }));
  let presiding;
  const k = members.findIndex((m) => m.name === cfg.presidingName);
  if (k >= 0) presiding = members.splice(k, 1)[0];
  else presiding = { id: cfg.key + '-chair', title: '', party: '', state: '', seat: '', face: -1, skin: '#9c6e55', hair: '#d8d4cc', cloth: '#efe9dd', sleeve: '#efe9dd', gender: 'Male', terms: 0, ...cfg.presiding };
  presiding.presiding = true;

  const size = Object.create(null); for (const m of members) size[m.party] = (size[m.party] || 0) + 1;
  members.sort((a, b) => {
    const A = alliance(a.party), B = alliance(b.party);
    if (A !== B) return A - B;
    const sz = A === 2 ? size[a.party] - size[b.party] : size[b.party] - size[a.party]; // biggest opposition party ends at the far left
    return sz || a.party.localeCompare(b.party) || b.terms - a.terms;
  });
  const lay = layoutSeats(cfg, members.length);
  const open = lay.seats.filter((s) => !s.empty).sort((a, b) => a.phi - b.phi || a.row - b.row);
  members.forEach((m, i) => (m.seatPos = open[i]));

  // leaders take the front row: government on the presiding officer's right, opposition on the left
  const front = open.filter((s) => s.row === 0).sort((a, b) => a.phi - b.phi);
  const put = (m, seat) => { const o = members.find((x) => x.seatPos === seat); o.seatPos = m.seatPos; m.seatPos = seat; };
  const right = [...cfg.right, ...(cfg.ministersRight ? members.filter((m) => m.minister).map((m) => m.name) : [])];
  let ri = 0, li = front.length - 1;
  for (const name of new Set(right)) { const m = members.find((x) => x.name === name); if (m && ri < li) put(m, front[ri++]); }
  for (const name of cfg.left) { const m = members.find((x) => x.name === name); if (m && li > ri) put(m, front[li--]); }
  return { members, presiding, lay };
}

/* ---------- the live screens ---------- */
function liveScreen() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 576;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return { c, tex, who: -2 };
}
const faces = new Map();
function faceImage(id, onload) {
  let img = faces.get(id);
  if (!img) { img = new Image(); img.onload = onload; img.src = `data/faces/${id}.webp`; faces.set(id, img); }
  return img;
}
function drawScreen(h, who) {
  const { c, tex } = h.screen, g = c.getContext('2d'), W = c.width, H = c.height;
  const m = h.all[who >= 0 ? who : h.n - 1];
  h.screen.who = who;
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0f2236'); bg.addColorStop(1, '#07121f');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.fillStyle = '#0a1828'; g.fillRect(0, 0, W, 64);
  g.fillStyle = '#d4202f'; g.beginPath(); g.roundRect(28, 16, 96, 32, 6); g.fill();
  g.fillStyle = '#fff'; g.font = '600 20px Geist, "Segoe UI", sans-serif'; g.textBaseline = 'middle'; g.fillText('● LIVE', 40, 33);
  g.font = '600 24px Geist, "Segoe UI", sans-serif'; g.fillText(h.cfg.name.toUpperCase(), 144, 33);
  g.textAlign = 'right'; g.fillStyle = '#c7d3e3';
  g.fillText(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }), W - 28, 33);
  g.textAlign = 'left';
  // the face: the member's own portrait, fetched once; the screen redraws when it arrives
  g.save(); g.beginPath(); g.roundRect(40, 100, 288, 360, 14); g.clip();
  const pb = g.createLinearGradient(0, 100, 0, 460); pb.addColorStop(0, '#2c4b6e'); pb.addColorStop(1, '#16283f');
  g.fillStyle = pb; g.fillRect(40, 100, 288, 360);
  const face = m.cell != null && m.cell !== h.data.blank ? faceImage(m.id, () => { if (h.screen.who === who) drawScreen(h, who); }) : null;
  if (face?.complete && face.naturalWidth) g.drawImage(face, 40, 100, 288, 360);
  g.restore();
  const name = [m.title, m.name].filter(Boolean).join(' ');
  g.fillStyle = '#fff'; g.font = '600 52px Geist, "Segoe UI", sans-serif';
  let size = 52; while (g.measureText(name).width > 620 && size > 30) { size -= 2; g.font = `600 ${size}px Geist, "Segoe UI", sans-serif`; }
  g.fillText(name, 364, 170);
  g.fillStyle = '#9fb3cc'; g.font = '30px Geist, "Segoe UI", sans-serif';
  const lines = m.presiding ? [`${h.cfg.role}, in the Chair`] : [m.partyName || m.party, [m.seat, m.state].filter(Boolean).join(', ')];
  lines.forEach((t, i) => { let s = t || ''; while (s && g.measureText(s).width > 620) s = s.slice(0, -2); g.fillText(s, 364, 236 + i * 46); });
  g.fillStyle = who >= 0 ? '#f2742c' : '#3d6b95'; g.fillRect(364, 340, 120, 6);
  g.fillStyle = '#e8eef6'; g.font = '500 28px Geist, "Segoe UI", sans-serif';
  g.fillText(who >= 0 ? 'Has the floor' : 'The House is in session', 364, 392);
  g.fillStyle = '#0a1828'; g.fillRect(0, H - 56, W, 56);
  g.fillStyle = '#c7d3e3'; g.font = '22px Geist, "Segoe UI", sans-serif';
  g.fillText(`Proceedings of the ${h.cfg.name}  ·  ${h.data.members.length} members sitting`, 28, H - 28);
  tex.needsUpdate = true;
}

/* ---------- chamber ---------- */
function buildHouse(cfg, data, atlas, people) {
  const { members, presiding, lay } = arrange(cfg, data);
  const all = [...members, presiding]; // the presiding officer is the last instance
  const n = all.length;
  const group = new THREE.Group();
  const { rMax, hMax, seats, blocks } = lay;
  const Rw = rMax + 0.95, Rg = Rw + 4.2;
  const zSpk = -(cfg.r0 + 3.4), zBack = zSpk - 2.2, daisH = 1.7;
  const galleryY = hMax + 3.4, H = galleryY + 7.5;
  const leather = new THREE.MeshStandardMaterial({ color: cfg.leather, roughness: 0.62 });
  const carpetT = carpetTex(...cfg.carpet); carpetT.anisotropy = maxAniso;
  const carpetMat = new THREE.MeshStandardMaterial({ map: carpetT, roughness: 0.95 });
  const deskMat = new THREE.MeshStandardMaterial({ map: TEX.wood, color: cfg.desk, roughness: 0.34 });
  const deskSide = new THREE.MeshStandardMaterial({ map: TEX.wood, color: new THREE.Color(cfg.desk).multiplyScalar(0.78), roughness: 0.45 });
  const lattice = (rx, ry) => { const t = latticeTex(cfg.wall); t.repeat.set(rx, ry); t.anisotropy = maxAniso; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, side: THREE.DoubleSide }); };
  const add = (geo, mat, opt = {}) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = opt.receive !== false; m.castShadow = !!opt.cast; group.add(m); return m; };

  // floor, tiers, walls, galleries, ceiling
  add(scaleUV(new THREE.CircleGeometry(Rg + 2, 64).rotateX(-Math.PI / 2), (2 * (Rg + 2)) / 1.6), carpetMat);
  const tierA = cfg.span + 3 * DEG;
  for (let row = 1; row < lay.rows; row++) add(sector(cfg.r0 + row * cfg.rowGap - 0.85, Rw, tierA, row * cfg.rise), [carpetMat, deskSide]);
  const lowA = Math.acos(clamp(zBack / Rw, -1, 1)), upA = Math.acos(clamp(zBack / Rg, -1, 1));
  add(new THREE.CylinderGeometry(Rw, Rw, galleryY, 96, 1, true, -lowA, lowA * 2).translate(0, galleryY / 2, 0), lattice(Math.round(lowA * 2 * Rw / 0.8), Math.round(galleryY / 0.8)));
  add(new THREE.CylinderGeometry(Rg, Rg, H - galleryY + 0.5, 96, 1, true, -upA, upA * 2).translate(0, (H + galleryY) / 2, 0), lattice(Math.round(upA * 2 * Rg / 0.8), Math.round((H - galleryY) / 0.8)));
  for (let k = 0; k < 3; k++) add(sector(Rw + 0.6 + k * 1.05, Rg, upA, 0.4 + k * 0.38, galleryY - 0.4), [carpetMat, deskSide]);
  add(new THREE.CylinderGeometry(Rw, Rw, 1.0, 96, 1, true, -lowA, lowA * 2).translate(0, galleryY + 0.5, 0), deskSide);
  const rail = new THREE.TorusGeometry(Rw, 0.035, 6, 120, lowA * 2); rail.rotateZ(-lowA - Math.PI / 2); rail.rotateX(-Math.PI / 2); rail.translate(0, galleryY + 1.02, 0);
  add(rail, MAT.brass, { receive: false });
  for (let k = 0; k < 3; k++) add(sector(Rw + 0.95 + k * 1.05, Rw + 1.3 + k * 1.05, upA * 0.96, 0.45, galleryY + k * 0.38), leather); // gallery benches
  // tall round columns between the galleries, as in both chambers
  const colN = 8, fins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.75, 0.75, H, 32), deskMat, colN);
  const o = new THREE.Object3D();
  for (let i = 0; i < colN; i++) { const a = -upA * 0.97 + (i / (colN - 1)) * upA * 1.94; o.position.set(Math.sin(a) * (Rg - 0.5), H / 2, Math.cos(a) * (Rg - 0.5)); o.updateMatrix(); fins.setMatrixAt(i, o.matrix); }
  fins.castShadow = true; group.add(fins);
  const ceil = ceilingTex(cfg.ceiling); ceil.color.anisotropy = maxAniso;
  add(new THREE.CircleGeometry(Rg + 0.5, 96).rotateX(Math.PI / 2).translate(0, H, 0), new THREE.MeshStandardMaterial({ map: ceil.color, emissiveMap: ceil.glow, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.7 }), { receive: false });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xfff1d2 });
  for (const [r, y] of [[1.7, H - 0.9], [1.25, H - 1.15], [0.8, H - 1.35]]) add(new THREE.TorusGeometry(r, 0.05, 8, 96).rotateX(Math.PI / 2).translate(0, y, 0), ringMat, { receive: false });
  const cove = new THREE.TorusGeometry(Rg - 0.4, 0.1, 6, 120); cove.rotateX(Math.PI / 2); cove.translate(0, H - 0.3, 0);
  add(cove, new THREE.MeshBasicMaterial({ color: 0xffe2b0 }), { receive: false });

  // the presiding end: patterned back wall, the carved feature panel with the emblem, the chair's portal, dais, table of the House
  add(new THREE.PlaneGeometry(Rg * 2, H).translate(0, H / 2, zBack), lattice(Math.round(Rg * 2 / 0.8), Math.round(H / 0.8)));
  const panelT = latticeTex(cfg.panel, 512); panelT.repeat.set(5, 4); panelT.anisotropy = maxAniso;
  add(box(9.4, 7.4, 0.14, 0, daisH + 3.7, zBack + 0.08), new THREE.MeshStandardMaterial({ map: panelT, roughness: 0.5 }));
  add(new THREE.PlaneGeometry(1.7, 2.12).translate(0, daisH + 5.9, zBack + 0.16), MAT.emblem, { receive: false });
  add(mergeGeometries([box(0.28, 3.1, 0.45, -1.0, daisH + 1.55, zSpk - 0.62), box(0.28, 3.1, 0.45, 1.0, daisH + 1.55, zSpk - 0.62), box(2.28, 0.32, 0.45, 0, daisH + 3.2, zSpk - 0.62)]), deskMat, { cast: true });
  add(box(1.72, 3.0, 0.1, 0, daisH + 1.5, zSpk - 0.8), deskSide);
  add(box(8, daisH, 3.4, 0, daisH / 2, zSpk - 0.2), deskSide, { cast: true });
  add(box(8.6, daisH * 0.5, 1.2, 0, daisH * 0.25, zSpk + 2.0), deskSide, { cast: true });
  add(box(3.2, 0.78, 0.6, 0, daisH + 0.39, zSpk + 0.75), deskSide, { cast: true });
  add(box(3.3, 0.05, 0.7, 0, daisH + 0.8, zSpk + 0.75), deskMat, { cast: true });
  add(mergeGeometries([rbox(0.9, 0.14, 0.7, 0, daisH + 0.5, zSpk - 0.05, 0.05), rbox(1.0, 2.0, 0.2, 0, daisH + 1.35, zSpk - 0.42, 0.08), rbox(0.12, 0.42, 0.66, 0.5, daisH + 0.72, zSpk, 0.04), rbox(0.12, 0.42, 0.66, -0.5, daisH + 0.72, zSpk, 0.04)]), leather, { cast: true });
  if (cfg.sengol) { // the Sengol stands to the Speaker's right, in a glass case
    add(new THREE.CylinderGeometry(0.035, 0.03, 1.9, 10).translate(-1.55, daisH + 1.15, zSpk + 0.2), MAT.brass, { cast: true });
    add(ball(0.09, -1.55, daisH + 2.2, zSpk + 0.2, 12, 10), MAT.brass);
    add(box(0.5, 0.25, 0.5, -1.55, daisH + 0.12, zSpk + 0.2), deskSide);
    add(box(0.46, 2.15, 0.46, -1.55, daisH + 1.33, zSpk + 0.2), MAT.glass, { receive: false });
  }
  const zTable = zSpk + 3.6;
  add(box(6, 0.74, 1.3, 0, 0.37, zTable), deskSide, { cast: true });
  add(box(6.1, 0.05, 1.4, 0, 0.765, zTable), deskMat, { cast: true });

  // live screens either side of the feature panel
  const screen = liveScreen();
  const screenMat = new THREE.MeshBasicMaterial({ map: screen.tex, toneMapped: false });
  for (const s of [-1, 1]) {
    const scr = new THREE.Group();
    scr.add(new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.1, 0.12), MAT.micMetal));
    const face = new THREE.Mesh(new THREE.PlaneGeometry(3.45, 1.94), screenMat); face.position.z = 0.065; scr.add(face);
    scr.position.set(s * 7.4, daisH + 3.6, zBack + 0.25); scr.rotation.y = -s * 0.12;
    group.add(scr);
  }

  // continuous curved desks, one per block of each row, in two draw calls
  const tops = [], panels = [];
  for (const b of blocks) {
    const m = 0.03 / b.r;
    tops.push(sectorRange(b.r - 0.86, b.r - 0.3, b.p0 - m, b.p1 + m, 0.06, b.y + 0.73));
    panels.push(sectorRange(b.r - 0.84, b.r - 0.78, b.p0, b.p1, 0.73, b.y));
  }
  add(mergeGeometries(tops), deskMat, { cast: true });
  add(mergeGeometries(panels), deskSide, { cast: true });

  // instanced members: chairs, mics, consoles, papers, then the people
  const seatM = all.map((m) => {
    const s = m.presiding ? null : m.seatPos;
    const pos = s ? new V3(s.r * Math.sin(s.phi), s.y, s.r * Math.cos(s.phi)) : new V3(0, daisH, zSpk);
    return new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), s ? s.phi + Math.PI : 0), new V3(1, 1, 1));
  });
  const benchM = seats.map((s) => new THREE.Matrix4().compose(new V3(s.r * Math.sin(s.phi), s.y, s.r * Math.cos(s.phi)), new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), s.phi + Math.PI), new V3(1, 1, 1)));
  const inst = (geo, mat, count, cast = true) => { const m = new THREE.InstancedMesh(geo, mat, count); m.castShadow = cast; m.receiveShadow = true; group.add(m); return m; };
  const chairs = inst(GEO.chair, leather, benchM.length), mics = inst(GEO.mic, MAT.micMetal, benchM.length, false), consoles = inst(GEO.console, MAT.console, benchM.length, false);
  benchM.forEach((m, i) => { chairs.setMatrixAt(i, m); mics.setMatrixAt(i, m); consoles.setMatrixAt(i, m); });
  const pr = rng(cfg.key + 'papers'), paperM = [];
  for (const M of seatM.slice(0, -1)) if (pr() < 0.45) paperM.push(M.clone().multiply(new THREE.Matrix4().makeRotationY((pr() - 0.5) * 0.6).setPosition(0.02 + pr() * 0.06, 0.789, 0.55)));
  const papers = inst(GEO.paper, MAT.paper, paperM.length, false);
  paperM.forEach((M, i) => papers.setMatrixAt(i, M));
  // each member's official photo in a small frame at the front of their desk, facing the well
  const framed = members.map((m, i) => i).filter((i) => all[i].cell != null && all[i].cell !== data.blank);
  const frames = inst(GEO.frame, deskSide, framed.length, false), photos = inst(GEO.photo.clone(), photoMaterial(atlas, data.cols, data.rows), framed.length, false);
  const cells = new Float32Array(framed.length * 2);
  framed.forEach((i, j) => { frames.setMatrixAt(j, seatM[i]); photos.setMatrixAt(j, seatM[i]); cells[j * 2] = all[i].cell % data.cols; cells[j * 2 + 1] = Math.floor(all[i].cell / data.cols); });
  photos.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));

  // the people: a seated body each, clothed in the colours of their own photo, and a head wearing their face
  const col = new THREE.Color();
  const lum = (hex) => { col.set(hex); return 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b; };
  const srgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255);
  const far = (a, b) => { const x = srgb(a), y = srgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
  const sat = (hex) => { const c = srgb(hex), mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
  const attr = (k) => new Float32Array(n * k);
  const A = { aCloth: attr(3), aSleeve: attr(3), aSkin: attr(3), aLegs: attr(3), aHair: attr(3), aStyle: attr(1), aMeta: attr(3), aPhase: attr(1), aSide: attr(1), aLift: attr(1) };
  // the photo's light and background shift the colours read off it: keep skin within real skin tones
  const hsl = {};
  const skinOf = (hex) => {
    col.set(hex || '#a57458').getHSL(hsl, THREE.SRGBColorSpace);
    col.setHSL(hsl.h > 0.5 ? 0.03 : clamp(hsl.h, 0.03, 0.08), clamp(hsl.s, 0.28, 0.5), clamp(hsl.l, 0.3, 0.6), THREE.SRGBColorSpace);
    return '#' + col.getHexString();
  };
  // hair: bald when the top of the head reads as skin, otherwise the nearest of a few real hair colours
  const hairOf = (m, fem, r) => {
    const hx = m.hair || '#1c1714', L = lum(hx);
    if (!fem && m.skin && far(hx, m.skin) < 0.14) return ['#2a2420', HAIR.bald];
    const c = L > 0.58 ? '#dcd8d0' : L > 0.4 ? '#9b968f' : L > 0.24 ? (sat(hx) > 0.3 ? '#3b2619' : '#57514c') : '#15110f';
    return [c, fem ? HAIR.woman : r() < (L > 0.4 ? 0.45 : 0.12) ? HAIR.receding : HAIR.short];
  };
  const put3 = (arr, i, hex) => { col.set(hex); arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; };
  // shortcut: the official photos are head shots, so most clothes are unknown; those members get the dress of the House,
  // a white kurta, often under a sleeveless jacket for men and a coloured sari for women, picked steadily from their id
  const JACKETS = ['#c06a1f', '#6a4a33', '#26262a', '#7b7d84', '#d6c4a0', '#34445f', '#8a2f2a'];
  const SARIS = ['#b3243a', '#d8772b', '#2d5d8c', '#7b2b6b', '#c8a227', '#1f7a5c', '#d9708f', '#5a3e8c', '#e1c9a1'];
  all.forEach((m, i) => {
    const fem = /^f/i.test(m.gender || ''), r = rng(m.id + 'dress'), skin = skinOf(m.skin), [hair, style] = hairOf(m, fem, rng(m.id + 'hair'));
    // a colour read off the photo counts as clothing only if it is not the member's own skin or the white wall behind
    const seen = [m.cloth, m.sleeve].filter((c) => c && c !== '#eeeae2' && far(c, skin) > 0.28);
    let cloth, sleeve;
    if (fem) { // a sari: the most saturated colour seen in the photo, or one picked steadily from the id
      const sari = seen.sort((a, b) => sat(b) - sat(a))[0];
      cloth = sleeve = sari && sat(sari) > 0.25 ? sari : SARIS[Math.floor(r() * SARIS.length)];
    } else { // a kurta, usually white, and a sleeveless Nehru jacket when the photo shows one in another colour
      sleeve = m.sleeve && seen.includes(m.sleeve) && lum(m.sleeve) > 0.55 ? m.sleeve : '#ebe7de';
      cloth = m.cloth && seen.includes(m.cloth) && far(m.cloth, sleeve) > 0.2 ? m.cloth : r() < 0.45 ? JACKETS[Math.floor(r() * JACKETS.length)] : sleeve;
    }
    put3(A.aCloth, i, cloth); put3(A.aSleeve, i, sleeve); put3(A.aSkin, i, skin); put3(A.aHair, i, hair); A.aStyle[i] = style;
    // legs: a sari to the floor, white pyjama under the kurta
    put3(A.aLegs, i, fem ? cloth : '#e6e2d8');
    A.aPhase[i] = rng(m.id)() * 20; A.aSide[i] = m.presiding ? -9 : alliance(m.party);
    A.aMeta[i * 3] = fem ? 1 : 0; A.aMeta[i * 3 + 1] = A.aPhase[i]; A.aMeta[i * 3 + 2] = A.aSide[i];
  });
  const instAttrs = (geo, names) => { for (const nm of names) geo.setAttribute(nm, new THREE.InstancedBufferAttribute(A[nm], A[nm].length / n)); return geo; };
  const bodyU = { uTime: { value: 0 }, uNod: { value: 0 }, uNodSide: { value: -1 } };
  const headMat = headMaterial(people.skinMap, people.skinRef), bodyMats = [];
  const sub = (nm, list) => { const k = A[nm].length / n, out = new Float32Array(Math.max(1, list.length) * k); list.forEach((i, j) => out.set(A[nm].subarray(i * k, i * k + k), j * k)); return new THREE.InstancedBufferAttribute(out, k); };
  // every member gets the light body and head; the NEAR members closest to the camera swap them for full detail (updateLOD)
  const NEAR = 40, bodyRef = [], stand = [], hiBody = [];
  for (const fem of [0, 1]) { // the seated bodies, one instanced mesh per part of the figure, and one live copy that can stand up
    const rig = people.body[fem], list = all.map((m, i) => i).filter((i) => A.aMeta[i * 3] === fem);
    const attrs = Object.fromEntries(BODY_ATTRS.map((nm) => [nm, sub(nm, list)]));
    const hiAttrs = Object.fromEntries(BODY_ATTRS.map((nm) => [nm, new THREE.InstancedBufferAttribute(new Float32Array(NEAR * 3), 3)]));
    const meshes = [], hiMeshes = [];
    for (const part of rig.parts) {
      const mat = bodyMaterial(part, bodyU); bodyMats.push(mat);
      if (part.low) {
        const g = part.low.clone();
        for (const nm of BODY_ATTRS) g.setAttribute(nm, attrs[nm]);
        const mesh = inst(g, mat, list.length, false);
        list.forEach((i, j) => mesh.setMatrixAt(j, seatM[i]));
        meshes.push(mesh);
      }
      const hg = part.baked.clone();
      for (const nm of BODY_ATTRS) hg.setAttribute(nm, hiAttrs[nm]);
      const hm = inst(hg, mat, NEAR, false); hm.count = 0; hm.frustumCulled = false;
      hiMeshes.push(hm);
    }
    hiBody.push({ meshes: hiMeshes, attrs: hiAttrs });
    list.forEach((i, j) => { bodyRef[i] = [meshes, j, fem]; });
    const su = { uTime: bodyU.uTime, uNod: bodyU.uNod, uNodSide: { value: -9 }, ...Object.fromEntries(BODY_ATTRS.map((nm) => [nm, { value: new V3() }])) };
    const root = SkeletonUtils.clone(rig.gltf.scene), seatG = new THREE.Group();
    root.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      const part = rig.parts.find((pt) => pt.name === o.name);
      if (!part) { o.visible = false; return; }
      o.geometry = part.skinGeo; o.material = bodyMaterial(part, su, false); o.frustumCulled = false;
    });
    seatG.matrixAutoUpdate = false; seatG.add(root); seatG.visible = false; group.add(seatG);
    stand.push({ seatG, root, B: bonesOf(root), su, rig });
  }
  const heads = inst(instAttrs(people.head.low.clone(), HEAD_ATTRS), headMat, n, false);
  heads.frustumCulled = false; // heads turn and rise in the shader, outside the CPU bounding sphere
  seatM.forEach((M, i) => heads.setMatrixAt(i, M));
  const hiHead = people.head.high.clone();
  for (const nm of HEAD_ATTRS) { const k = A[nm].length / n; hiHead.setAttribute(nm, new THREE.InstancedBufferAttribute(new Float32Array(NEAR * k), k)); }
  const headsHi = inst(hiHead, headMat, NEAR, false); headsHi.count = 0; headsHi.frustumCulled = false;
  const micLive = add(ball(0.02, 0, 0, 0, 10, 8), MAT.micLive, { receive: false }); micLive.visible = false;
  const proxy = inst(GEO.proxy, MAT.proxy, n, false);
  seatM.forEach((M, i) => proxy.setMatrixAt(i, M));

  const markers = inst(GEO.marker, MAT.marker, n, false); markers.count = 0; markers.frustumCulled = false;

  for (const m of [chairs, mics, consoles, papers, frames, photos, ...new Set(bodyRef.flatMap((r) => r[0])), heads, proxy, fins]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }

  const P = (pos, look) => ({ pos: new V3(...pos), look: new V3(...look) });
  const views = [
    ['chair', `${cfg.role}'s chair`, P([0, daisH + 1.6, zSpk + 0.5], [0, 1.2, rMax * 0.5])],
    ['behind', `Behind the ${cfg.role}`, P([0, daisH + 3.4, zBack + 1.2], [0, 0.8, rMax * 0.3])],
    ['gallery', "Visitors' gallery", P([0, galleryY + 2.6, Rw + 1.3], [0, 0.6, zSpk * 0.5])],
    ['treasury', 'Treasury benches', P([-rMax * 0.78, hMax + 1.9, rMax * 0.12], [rMax * 0.3, 0.6, -1.5])],
    ['opposition', 'Opposition benches', P([rMax * 0.78, hMax + 1.9, rMax * 0.12], [-rMax * 0.3, 0.6, -1.5])],
    ['above', 'High above', P([0, H - 1.5, rMax * 0.75], [0, 0, -2.5])],
    ['well', 'Well of the House', P([0, 1.55, zTable + 1.6], [0, 1.6, rMax])],
  ];

  const h = {
    cfg, data, group, all, n, seatM, views, zSpk, daisH, atlas, screen,
    mesh: { heads, stand, proxy, markers, micLive }, bodyRef, lod: { NEAR, hiBody, headsHi, near: [], at: new V3(Infinity, 0, 0), dir: new V3(), dirty: true }, lift: A.aLift, headMat, bodyU, liftOff: headMat.userData.u.uLiftOff.value,
  };
  headMat.userData.u.uChair.value.copy(headWorld(h, n - 1));
  headMat.userData.u.uFocus.value.copy(headWorld(h, n - 1));
  drawScreen(h, -1);
  return h;
}
function headWorld(h, i) { return new V3(0, HEAD.y, HEAD.z).addScaledVector(h.liftOff, h.lift[i]).applyMatrix4(h.seatM[i]); }

/* ---------- app state ---------- */
const cache = Object.create(null);
let house = null;
let tween = null, tourOn = false, tourAt = 0, tourIdx = 0;
let highlighted = [];
const floor = { who: -1, rise: 0, next: 2.5, until: 0, phase: 'calling', nodAlliance: -1, nodUntil: 0 };

function showState(kind, title, sub) {
  const s = $('state'); s.dataset.kind = kind; s.classList.toggle('is-done', kind === 'done');
  if (title) $('state-title').textContent = title;
  if (sub) $('state-sub').textContent = sub;
  $('retry').hidden = kind !== 'error';
}

async function loadHouse(key) {
  if (cache[key]) return cache[key];
  const cfg = HOUSES[key];
  const [data, atlas, people] = await Promise.all([
    fetch(`data/${key}.json`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    new THREE.TextureLoader().loadAsync(`data/${key}-people.webp`),
    PEOPLE,
  ]);
  atlas.colorSpace = THREE.SRGBColorSpace; atlas.anisotropy = maxAniso;
  cache[key] = buildHouse(cfg, data, atlas, people);
  return cache[key];
}

let wanted = null; // the house asked for last: a slower, earlier load must not replace it
async function setHouse(key, { memberId } = {}) {
  wanted = key;
  for (const b of document.querySelectorAll('[data-house]')) b.setAttribute('aria-pressed', String(b.dataset.house === key));
  if (!cache[key]) showState('loading', 'Arranging the seats', `Seating the members of the ${HOUSES[key].name}.`);
  let h;
  try { h = await loadHouse(key); } catch (e) {
    console.error(e);
    if (wanted !== key) return;
    wanted = null; // so its button works as a retry too
    showState('error', 'The members did not load', 'Check your connection, then try again.');
    $('retry').onclick = () => setHouse(key, { memberId });
    return;
  }
  if (wanted !== key) return;
  if (house) { scene.remove(house.group); endSpeech(house); }
  house = h; scene.add(h.group);
  renderer.shadowMap.needsUpdate = true;
  closeCard(); highlight([]);
  Object.assign(floor, { who: -1, rise: 0, next: clock.elapsedTime + 3, phase: 'calling' });
  fillInfo(h); fillViews(h); fillSearch(h);
  setNow(`${h.cfg.role} ${h.all[h.n - 1].name} takes the chair.`);
  showState('done');
  const url = new URL(location.href); url.searchParams.set('house', key); url.searchParams.delete('member'); history.replaceState(null, '', url);
  const target = memberId ? h.all.findIndex((m) => m.id === memberId) : -1;
  if (target >= 0) select(target);
  else { goView(h.views[5][2], true); goView(h.views[2][2]); markView('gallery'); }
}

/* ---------- side panels ---------- */
function fillInfo(h) {
  const { cfg, data } = h;
  $('h-name').textContent = cfg.name; $('h-sub').textContent = cfg.sub; $('h-about').textContent = cfg.about;
  const counts = [0, 0, 0], party = Object.create(null);
  for (const m of data.members) { counts[alliance(m.party)]++; party[m.party] = (party[m.party] || 0) + 1; }
  const [bigP, bigN] = Object.entries(party).sort((a, b) => b[1] - a[1])[0];
  const rows = [['Members sitting now', data.members.length], ['Seats vacant', Math.max(0, cfg.seats - data.members.length)],
    [ALLIANCE[0], counts[0]], [ALLIANCE[2], counts[2]], [ALLIANCE[1], counts[1]], [`Largest party, ${bigP}`, bigN]];
  $('h-tally').replaceChildren(...rows.flatMap(([k, val]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = val; return [dt, dd]; }));
}

function markView(id) { for (const b of $('views').querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === id)); }
function fillViews(h) {
  const btns = h.views.map(([id, label, view], i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pill'; b.dataset.view = id; b.textContent = label;
    b.setAttribute('aria-pressed', 'false'); b.title = `Key ${i + 1}`;
    b.onclick = () => { setTour(false); closeCard(); goView(view); markView(id); };
    return b;
  });
  if (!reduceMotion) {
    const t = document.createElement('button'); t.type = 'button'; t.className = 'pill'; t.id = 'tour'; t.textContent = 'Tour'; t.setAttribute('aria-pressed', String(tourOn));
    t.onclick = () => setTour(!tourOn); btns.push(t);
  }
  const s = document.createElement('button'); s.type = 'button'; s.className = 'pill'; s.id = 'sound'; s.textContent = 'Sound'; s.title = 'Key S';
  s.setAttribute('aria-pressed', String(sound.on)); s.onclick = () => setSound(!sound.on); btns.push(s);
  $('views').replaceChildren(...btns);
}
function setTour(on) {
  tourOn = on; tourAt = clock.elapsedTime; const t = $('tour'); if (t) t.setAttribute('aria-pressed', String(on));
  if (on) { closeCard(); nextTourStop(); }
}
function nextTourStop() { tourIdx = (tourIdx + 1) % house.views.length; const [id, , view] = house.views[tourIdx]; goView(view); markView(id); }

const label = (m) => [m.name, m.party, m.state].filter(Boolean).join(', ');
function fillSearch(h) {
  $('names').replaceChildren(...h.all.map((m) => { const o = document.createElement('option'); o.value = label(m); return o; }));
  $('find').value = ''; $('find').removeAttribute('aria-invalid'); $('find-msg').textContent = '';
}
function runSearch(q) {
  const h = house; q = q.trim().toLowerCase(); const msg = $('find-msg'); const input = $('find');
  if (!q) { highlight([]); msg.textContent = ''; input.removeAttribute('aria-invalid'); return; }
  let i = h.all.findIndex((m) => label(m).toLowerCase() === q);
  if (i < 0) i = h.all.findIndex((m) => m.name.toLowerCase().includes(q));
  if (i >= 0) { input.removeAttribute('aria-invalid'); msg.textContent = ''; select(i); return; }
  const byState = h.all.map((m, k) => (m.state.toLowerCase().includes(q) ? k : -1)).filter((k) => k >= 0);
  if (byState.length) {
    closeCard(); highlight(byState); input.removeAttribute('aria-invalid');
    msg.textContent = `${byState.length} members from ${h.all[byState[0]].state}, marked in the chamber`;
    setTour(false); goView(h.views[5][2]); markView('above');
    return;
  }
  highlight([]); input.setAttribute('aria-invalid', 'true');
  msg.textContent = `No member or state matches "${q}"`;
}

/* ---------- selection ---------- */
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th');
function select(i) {
  const h = house, m = h.all[i]; setTour(false); highlight([i]);
  $('card-name').textContent = [m.title, m.name].filter(Boolean).join(' ');
  $('card-role').textContent = m.presiding ? `${h.cfg.role} of the ${h.cfg.name}${m.partyName && !m.party ? '. ' + m.partyName : ''}` : m.partyName || m.party;
  const facts = [];
  if (m.presiding && m.party) facts.push(['Party', m.partyName]);
  if (m.state) facts.push(['State', m.state]);
  if (m.seat) facts.push(['Constituency', m.seat]);
  if (m.terms) facts.push(['Term', h.cfg.key === 'ls' ? `${ordinal(m.terms)} in the Lok Sabha` : `${ordinal(m.terms)} in the Rajya Sabha${m.term ? ', ' + m.term : ''}`]);
  if (m.minister) facts.push(['Also', 'Union minister']);
  if (!m.presiding) facts.push(['Sits with', ALLIANCE[alliance(m.party)]]);
  $('card-facts').replaceChildren(...facts.flatMap(([k, val]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = val; return [dt, dd]; }));
  const faceBox = $('card-face'), hasFace = m.cell != null && m.cell !== h.data.blank;
  // local face only: sansad.in sends Cross-Origin-Resource-Policy: same-site, so hot-linked official photos never load here
  faceBox.style.backgroundImage = hasFace ? `url(data/faces/${m.id}.webp)` : 'none';
  if (hasFace) { faceBox.setAttribute('role', 'img'); faceBox.setAttribute('aria-label', `Photo of ${m.name}`); }
  else { faceBox.removeAttribute('role'); faceBox.removeAttribute('aria-label'); }
  $('card').hidden = false;
  // camera: in front of the member, a little above eye level
  const headW = headWorld(h, i);
  const fwd = new V3(0, 0, 1).transformDirection(h.seatM[i]);
  goView({ pos: headW.clone().addScaledVector(fwd, m.presiding ? 2.6 : 1.4).add(new V3(0, 0.12, 0)), look: headW.clone().add(new V3(0, -0.08, 0)) });
  markView('');
  const url = new URL(location.href); url.searchParams.set('member', m.id); history.replaceState(null, '', url);
}
function closeCard() {
  if ($('card').hidden) return;
  $('card').hidden = true; highlight([]);
  const url = new URL(location.href); url.searchParams.delete('member'); history.replaceState(null, '', url);
}
function highlight(list) { highlighted = list; if (house) house.mesh.markers.count = list.length; }

/* ---------- camera ---------- */
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function goView(view, instant = false) {
  if (instant || reduceMotion) { camera.position.copy(view.pos); controls.target.copy(view.look); controls.update(); tween = null; return; }
  tween = { t: 0, dur: 1.6, p0: camera.position.clone(), l0: controls.target.clone(), p1: view.pos.clone(), l1: view.look.clone() };
}

/* ---------- sound: the murmur of the House, desk thumping, the chair calling members ---------- */
const sound = { on: false, ctx: null, noise: null, murmur: null };
function setSound(on) {
  sound.on = on; $('sound')?.setAttribute('aria-pressed', String(on));
  if (on && !sound.ctx) {
    const ctx = sound.ctx = new AudioContext();
    const len = ctx.sampleRate * 3, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    sound.noise = buf;
    const master = sound.murmur = ctx.createGain(); master.gain.value = 0.05; master.connect(ctx.destination);
    // babble: voice-band noise, each band pulsing at a syllable rate
    for (const [f, rate] of [[320, 3.1], [700, 4.3], [1400, 5.2], [2300, 3.7]]) {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.playbackRate.value = 0.9 + Math.random() * 0.2;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 1.6;
      const amp = ctx.createGain(); amp.gain.value = 0.6;
      const lfo = ctx.createOscillator(); lfo.frequency.value = rate; const depth = ctx.createGain(); depth.gain.value = 0.45;
      lfo.connect(depth).connect(amp.gain); lfo.start();
      src.connect(bp).connect(amp).connect(master); src.start(0, Math.random() * 2);
    }
  }
  if (sound.ctx) on ? sound.ctx.resume() : sound.ctx.suspend();
  if (!on && 'speechSynthesis' in window) speechSynthesis.cancel();
}
function murmurLevel(v) { if (sound.on) sound.murmur.gain.setTargetAtTime(v, sound.ctx.currentTime, 0.8); }
function thumps(sec = 1.8) {
  if (!sound.on) return;
  const ctx = sound.ctx, t0 = ctx.currentTime;
  for (let k = 0; k < 80; k++) {
    const t = t0 + Math.random() * sec, s = ctx.createBufferSource(); s.buffer = sound.noise;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 140 + Math.random() * 160;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.6 + Math.random() * 0.9, t + 0.004); g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    const p = ctx.createStereoPanner(); p.pan.value = Math.random() * 2 - 1;
    s.connect(lp).connect(g).connect(p).connect(ctx.destination); s.start(t, Math.random() * 2, 0.16);
  }
}
function say(text) {
  if (!sound.on || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text), voices = speechSynthesis.getVoices();
  u.voice = voices.find((v) => v.lang === 'en-IN') || voices.find((v) => v.lang.startsWith('en')) || null;
  u.rate = 0.95; u.pitch = 0.9; speechSynthesis.cancel(); speechSynthesis.speak(u);
}

/* ---------- the sitting ---------- */
function setNow(text) { $('now').textContent = text; }
function setLift(h, i, val) { h.lift[i] = val; h.mesh.heads.geometry.attributes.aLift.needsUpdate = true; }
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
function endSpeech(h) {
  if (floor.who < 0) return;
  const [meshes, j, fem] = h.bodyRef[floor.who];
  setLift(h, floor.who, 0); h.liftOff.set(0, 0, 0);
  h.mesh.stand[fem].seatG.visible = false; h.mesh.micLive.visible = false;
  for (const mesh of meshes) { mesh.setMatrixAt(j, h.seatM[floor.who]); mesh.instanceMatrix.needsUpdate = true; }
  floor.who = -1; h.lod.dirty = true;
}
const POSE = { q: new THREE.Quaternion(), g: new THREE.Quaternion(), p: new V3(), inv: new THREE.Matrix4() };
/** pose the live copy: k is 0 seated .. 1 standing, gesture 0..1 swings the right forearm between its two heights */
function poseStand(h, st, k, gesture) {
  const { rig, B, root } = st, { q, g, p, inv } = POSE;
  rig.names.forEach((nm, i) => {
    const up = /^Right(ForeArm|Hand)$/.test(nm) ? g.slerpQuaternions(rig.standQ[i], rig.standQ2[i], gesture) : rig.standQ[i];
    B[nm].quaternion.copy(q.slerpQuaternions(rig.seatQ[i], up, k));
  });
  root.position.lerpVectors(rig.seatPos, rig.standPos, k);
  st.seatG.updateMatrixWorld(true);
  // the photo head follows the neck: its offset from where it sits, in seat space
  B.Head.getWorldPosition(p).applyMatrix4(inv.copy(st.seatG.matrixWorld).invert());
  h.liftOff.copy(p).sub(rig.headBone);
}
/** the member's seated body hands over to their live copy, which starts seated and stands up */
function standUp(h, i) {
  const [meshes, j, fem] = h.bodyRef[i], st = h.mesh.stand[fem], src = meshes[0].geometry.attributes;
  for (const nm of ['aCloth', 'aSleeve', 'aSkin', 'aLegs', 'aMeta']) st.su[nm].value.fromArray(src[nm].array, j * 3);
  st.seatG.matrix.copy(h.seatM[i]); st.seatG.visible = true;
  poseStand(h, st, 0, 0);
  setLift(h, i, 1);
  for (const mesh of meshes) { mesh.setMatrixAt(j, ZERO); mesh.instanceMatrix.needsUpdate = true; }
  h.mesh.micLive.position.set(0.16, 1.05, 0.4).applyMatrix4(h.seatM[i]); h.mesh.micLive.visible = true;
  h.lod.dirty = true;
}
function nextSpeaker(h) {
  // alternate sides, favour the front three rows like a real list of speakers
  const side = Math.random() < 0.5 ? 0 : 2;
  const pool = h.all.map((m, i) => i).filter((i) => !h.all[i].presiding && alliance(h.all[i].party) === side);
  const front = pool.filter((i) => h.all[i].seatPos.row < 3);
  const list = front.length && Math.random() < 0.6 ? front : pool;
  return list.length ? list[Math.floor(Math.random() * list.length)] : 0;
}
const focusTo = new V3();
let screenClock = 0;
function runSitting(h, t, dt) {
  const chair = h.all[h.n - 1], hu = h.headMat.userData.u, bu = h.bodyU;
  hu.uTime.value = bu.uTime.value = reduceMotion ? 0 : t;
  hu.uNod.value = bu.uNod.value = !reduceMotion && t < floor.nodUntil ? 1 : 0;
  if (t >= floor.next) {
    if (floor.phase === 'calling') {
      const i = nextSpeaker(h), m = h.all[i];
      floor.who = i; floor.phase = 'speaking'; floor.rise = 0; floor.next = t + 12 + Math.random() * 6;
      standUp(h, i);
      const name = [m.title, m.name].filter(Boolean).join(' ');
      setNow(`${name} (${m.party}, ${m.state}) has the floor.`);
      drawScreen(h, i); say(name); murmurLevel(0.025);
    } else if (floor.phase === 'speaking') { // the speech ends: the member sits down to the thumping of their benches
      const sideNow = alliance(h.all[floor.who].party);
      floor.phase = 'sitting'; floor.next = Infinity;
      hu.uNodSide.value = bu.uNodSide.value = sideNow; floor.nodUntil = t + 1.8;
      setNow(`${BENCHES[sideNow]} benches thump their desks. ${h.cfg.role} ${chair.name} calls the next member.`);
      drawScreen(h, -1); thumps(); murmurLevel(0.07);
      if (Math.random() < 0.35) say('Order, order.');
    }
  }
  if (floor.who >= 0) {
    const dir = floor.phase === 'sitting' ? -1 : 1;
    floor.rise = clamp(floor.rise + dir * dt * (reduceMotion ? 10 : 0.9), 0, 1);
    const k = ease(floor.rise);
    poseStand(h, h.mesh.stand[h.bodyRef[floor.who][2]], k, reduceMotion ? 0.3 : 0.5 + Math.sin(t * 2.3) * 0.35 + Math.sin(t * 0.9) * 0.15);
    if (floor.phase === 'sitting' && floor.rise === 0) { endSpeech(h); floor.phase = 'calling'; floor.next = t + 2 + Math.random() * 2; }
  }
  // every head in the House follows the member who has the floor, or the chair between speeches
  focusTo.copy(headWorld(h, floor.who >= 0 && floor.phase !== 'sitting' ? floor.who : h.n - 1));
  hu.uFocus.value.lerp(focusTo, 1 - Math.exp(-dt * 2.5));
  if (t - screenClock >= 1) { screenClock = t; drawScreen(h, h.screen.who); }
}

/** level of detail: the NEAR members closest to the camera (and in front of it) show the full-detail body and head,
 *  everyone else the light ones; checked every few frames, and only redone when the camera has moved or someone stood */
const lodTmp = { p: new V3(), f: new V3() };
function showLight(h, i, on) {
  const [meshes, j, fem] = h.bodyRef[i], standing = floor.who === i && h.mesh.stand[fem].seatG.visible;
  h.mesh.heads.setMatrixAt(i, on ? h.seatM[i] : ZERO);
  for (const m of meshes) m.setMatrixAt(j, on && !standing ? h.seatM[i] : ZERO);
}
function updateLOD(h) {
  const L = h.lod, cam = camera.position, f = camera.getWorldDirection(lodTmp.f);
  if (!L.dirty && cam.distanceToSquared(L.at) < 0.04 && f.dot(L.dir) > 0.999) return;
  L.dirty = false; L.at.copy(cam); L.dir.copy(f);
  const cand = [];
  for (let i = 0; i < h.n; i++) {
    const e = h.seatM[i].elements, p = lodTmp.p.set(e[12] - cam.x, e[13] + 1.1 - cam.y, e[14] - cam.z), d2 = p.lengthSq();
    if (d2 < 81 && p.dot(f) > -0.5) cand.push([d2, i]);
  }
  cand.sort((a, b) => a[0] - b[0]);
  for (const i of L.near) showLight(h, i, true);
  L.near = cand.slice(0, L.NEAR).map((c) => c[1]);
  const src = h.mesh.heads.geometry.attributes, dst = L.headsHi.geometry.attributes, slots = [0, 0];
  L.near.forEach((i, s) => {
    showLight(h, i, false);
    L.headsHi.setMatrixAt(s, h.seatM[i]);
    for (const nm of HEAD_ATTRS) { const k = src[nm].itemSize; dst[nm].array.set(src[nm].array.subarray(i * k, i * k + k), s * k); }
    const [light, j, fem] = h.bodyRef[i], B = L.hiBody[fem], slot = slots[fem]++, standing = floor.who === i && h.mesh.stand[fem].seatG.visible;
    for (const m of B.meshes) m.setMatrixAt(slot, standing ? ZERO : h.seatM[i]);
    for (const nm of BODY_ATTRS) B.attrs[nm].array.set(light[0].geometry.attributes[nm].array.subarray(j * 3, j * 3 + 3), slot * 3);
  });
  L.headsHi.count = L.near.length; L.headsHi.instanceMatrix.needsUpdate = true;
  for (const nm of HEAD_ATTRS) dst[nm].needsUpdate = true;
  L.hiBody.forEach((B, fem) => { for (const m of B.meshes) { m.count = slots[fem]; m.instanceMatrix.needsUpdate = true; } for (const nm of BODY_ATTRS) B.attrs[nm].needsUpdate = true; });
  h.mesh.heads.instanceMatrix.needsUpdate = true;
  for (const m of new Set(h.bodyRef.flatMap((r) => r[0]))) m.instanceMatrix.needsUpdate = true;
}
/** the near heads read the lift of a member standing to speak every frame, like the light ones */
function syncLift(h) {
  const L = h.lod, a = L.headsHi.geometry.attributes.aLift;
  if (floor.who < 0 && !L.lifted) return;
  L.lifted = floor.who >= 0;
  L.near.forEach((i, s) => { a.array[s] = h.lift[i]; });
  a.needsUpdate = true;
}

const tmp = { m: new THREE.Matrix4(), p: new V3() };
function updateMarkers(h, t) {
  const bob = reduceMotion ? 0 : Math.sin(t * 3) * 0.04, s = highlighted.length > 1 ? 2.4 : 1; // a whole state is seen from high above: bigger markers
  highlighted.forEach((i, k) => {
    tmp.p.set(0, HEAD.y + 0.3 * s + bob, HEAD.z).addScaledVector(h.liftOff, h.lift[i]);
    tmp.m.makeScale(s, s, s).setPosition(tmp.p).premultiply(h.seatM[i]);
    h.mesh.markers.setMatrixAt(k, tmp.m);
  });
  h.mesh.markers.instanceMatrix.needsUpdate = true;
}

/* ---------- picking ---------- */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let pointer = null, downAt = null, hoverIdx = -1;
function pickAt(x, y) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObject(house.mesh.proxy, false)[0];
  return hit ? hit.instanceId : -1;
}
canvas.addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY, type: e.pointerType }; });
canvas.addEventListener('pointerleave', () => { pointer = null; $('tip').hidden = true; canvas.classList.remove('is-hover'); });
canvas.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; if (tourOn) setTour(false); tween = null; });
canvas.addEventListener('pointerup', (e) => {
  if (!house || !downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
  const i = pickAt(e.clientX, e.clientY);
  if (i >= 0) select(i);
});
function updateHover() {
  if (!pointer || pointer.type === 'touch' || !house) return;
  const i = pickAt(pointer.x, pointer.y), tip = $('tip');
  if (i !== hoverIdx) { hoverIdx = i; canvas.classList.toggle('is-hover', i >= 0); if (i >= 0) tip.textContent = label(house.all[i]); }
  tip.hidden = i < 0;
  if (i >= 0) tip.style.transform = `translate(${pointer.x + 14}px, ${pointer.y + 14}px)`;
}

/* ---------- wiring ---------- */
for (const b of document.querySelectorAll('[data-house]')) b.addEventListener('click', () => { if (wanted !== b.dataset.house) setHouse(b.dataset.house); });
document.querySelector('.search').addEventListener('submit', (e) => { e.preventDefault(); runSearch($('find').value); });
$('find').addEventListener('change', (e) => runSearch(e.target.value));
$('card-close').addEventListener('click', closeCard);
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea') || e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts alone
  if (e.key === 'Escape') closeCard();
  const n = Number(e.key);
  if (house && n >= 1 && n <= house.views.length) $('views').querySelectorAll('[data-view]')[n - 1].click();
  if (e.key === 't' && !reduceMotion) setTour(!tourOn);
  if (e.key === 's') setSound(!sound.on);
});

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h;
  camera.fov = w < h ? 68 : 50; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

const clock = new THREE.Clock();
let frame = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;
  if (!house) return;
  if (tween) {
    tween.t = Math.min(1, tween.t + dt / tween.dur); const k = ease(tween.t);
    camera.position.lerpVectors(tween.p0, tween.p1, k); controls.target.lerpVectors(tween.l0, tween.l1, k);
    if (tween.t >= 1) tween = null;
  }
  if (tourOn) {
    if (t - tourAt > 8) { tourAt = t; nextTourStop(); }
    else if (!tween) { // drift slowly around the target between stops
      tmp.p.subVectors(camera.position, controls.target).applyAxisAngle(new V3(0, 1, 0), dt * 0.04); camera.position.copy(controls.target).add(tmp.p);
    }
  }
  controls.update();
  runSitting(house, t, dt);
  if ((frame & 7) === 0) updateLOD(house);
  syncLift(house);
  updateMarkers(house, t);
  if ((frame++ & 1) === 0) updateHover();
  renderer.render(scene, camera);
});

const params = new URLSearchParams(location.search);
const startKey = params.get('house') === 'rs' ? 'rs' : 'ls';
setHouse(startKey, { memberId: params.get('member') });
