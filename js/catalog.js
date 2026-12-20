/*
 * MR-Raumplaner: Möbelkatalog, Laden der Modelle und einzelne Möbelstücke
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

// turn: Grad, damit die Vorderseite jedes Modells nach +z zeigt; tint: nur dieses Material wird umgefärbt
const CATALOG = [
  { id: 'sofa_02', name: 'Sofa' },
  { id: 'modern_arm_chair_01', name: 'Sessel', tint: /pillow/ },
  { id: 'dining_chair_02', name: 'Stuhl' },
  { id: 'dining_table', name: 'Esstisch' },
  { id: 'modern_coffee_table_01', name: 'Couchtisch', turn: 90 },
  { id: 'wooden_display_shelves_01', name: 'Regal', turn: -90 },
  { id: 'drawer_cabinet', name: 'Schrank' },
  { id: 'modern_wooden_cabinet', name: 'Sideboard' }
];

// null: Originalfarbe
const COLORS = [null, '#EDEAE4', '#C9B08A', '#7F9B7A', '#1F7A8C', '#D9A032', '#B5533C', '#34373D'];
const ACCENT = '#2BB3C9';

function loadCatalog(onLoaded) {
  const loader = new THREE.GLTFLoader();
  CATALOG.forEach((entry) => {
    loader.load(
      `models/${entry.id}/${entry.id}.gltf`,
      ({ scene }) => {
        prepareModel(entry, scene);
        onLoaded(entry);
      },
      undefined,
      (error) => console.error(`Modell ${entry.id} konnte nicht geladen werden`, error)
    );
  });
}

function prepareModel(entry, model) {
  model.rotation.y = THREE.MathUtils.degToRad(entry.turn || 0);
  model.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = node.receiveShadow = true;
    if (entry.tint && !entry.tint.test(node.material.name)) return;
    node.material.userData.meanLight = meanLight(node.material.map.image);
  });
  // Ursprung in die Mitte der Standfläche legen
  const box = new THREE.Box3().setFromObject(model);
  const centre = box.getCenter(new THREE.Vector3());
  model.position.set(-centre.x, -box.min.y, -centre.z);
  entry.size = box.getSize(new THREE.Vector3());
  entry.model = new THREE.Group().add(model);
}

// Mittlere Helligkeit der Textur, damit Umfärben bei hellen und dunklen Modellen gleich wirkt
function meanLight(image) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, 16, 16);
  const { data } = context.getImageData(0, 0, 16, 16);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.2126 * (data[i] / 255) ** 2.2 + 0.7152 * (data[i + 1] / 255) ** 2.2 + 0.0722 * (data[i + 2] / 255) ** 2.2;
  }
  return Math.max(sum / 256, 0.01);
}

// Ersetzt den Farbton der Textur, behält aber Maserung und Schatten
function makeTintable(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { tintMean: { value: material.userData.meanLight } });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 tintColor; uniform float tintAmount; uniform float tintMean;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float tintLight = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / tintMean;
        diffuseColor.rgb = mix(diffuseColor.rgb, tintColor * clamp(pow(tintLight, 0.6), 0.25, 1.15), tintAmount);`
      );
  };
  material.customProgramCacheKey = () => 'tint';
}

const ease = (from, to, delta, speed) => from + (to - from) * (1 - Math.exp((-delta * speed) / 1000));

class Furniture {
  constructor(entry, { x = 0, y = 0, z = 0, turn = 0, scale = 1, color = null } = {}) {
    this.entry = entry;
    this.position = new THREE.Vector3(x, y, z);
    this.turn = turn; // Bogenmaß
    this.scale = scale;
    this.glow = 0;

    this.object = new THREE.Group();
    const body = entry.model.clone();
    this.tint = { tintColor: { value: new THREE.Color() }, tintAmount: { value: 0 } };
    this.materials = new Map();
    body.traverse((node) => {
      if (!node.isMesh) return;
      if (!this.materials.has(node.material)) {
        const material = node.material.clone();
        if (material.userData.meanLight) makeTintable(material, this.tint);
        this.materials.set(node.material, material);
      }
      node.material = this.materials.get(node.material);
    });

    // Der Strahl prüft nur diese Box: schneller als tausende Dreiecke und leichter zu treffen
    const { x: width, y: height, z: depth } = entry.size;
    this.proxy = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth));
    this.proxy.position.y = height / 2;
    this.proxy.visible = false;
    this.proxy.furniture = this;

    this.halo = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 0.4, depth + 0.4).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: Furniture.haloTexture(), transparent: true, opacity: 0, depthWrite: false, toneMapped: false })
    );
    this.halo.position.y = 0.008;

    this.object.add(body, this.proxy, this.halo);
    this.setColor(color);
    this.animate(Infinity, false, false);
  }

  static haloTexture() {
    if (!Furniture.halo) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const context = canvas.getContext('2d');
      context.strokeStyle = ACCENT;
      context.shadowColor = ACCENT;
      context.shadowBlur = 22;
      context.lineWidth = 7;
      context.beginPath();
      context.roundRect(28, 28, 200, 200, 22);
      context.stroke();
      context.stroke();
      Furniture.halo = new THREE.CanvasTexture(canvas);
      Furniture.halo.colorSpace = THREE.SRGBColorSpace;
    }
    return Furniture.halo;
  }

  setColor(color) {
    this.color = color;
    if (color) this.tint.tintColor.value.set(color);
    this.tint.tintAmount.value = color ? 1 : 0;
  }

  setGhost(ghost) {
    this.materials.forEach((material) => {
      material.transparent = ghost;
      material.opacity = ghost ? 0.6 : 1;
      material.needsUpdate = true;
    });
  }

  // Alle Änderungen gleiten zum Zielwert, statt zu springen
  animate(delta, hovered, selected) {
    const { position, rotation, scale } = this.object;
    const amount = 1 - Math.exp((-delta * 18) / 1000);
    position.lerp(this.position, amount);
    rotation.y = ease(rotation.y, this.turn, delta, 16);
    scale.setScalar(ease(scale.x, this.scale, delta, 14));
    this.glow = ease(this.glow, selected ? 1 : hovered ? 0.6 : 0, delta, 12);
    this.halo.material.opacity = this.glow;
    this.halo.visible = this.glow > 0.01;
    // Aufhellen statt einfärben, damit die gewählte Farbe erkennbar bleibt
    this.materials.forEach((material) => material.color.setScalar(1 + this.glow * 0.15));
  }

  // Halbe Ausdehnung entlang der Raumachsen, auch bei gedrehten Möbeln
  get extent() {
    const { x, z } = this.entry.size;
    const cos = Math.abs(Math.cos(this.turn));
    const sin = Math.abs(Math.sin(this.turn));
    return { x: ((cos * x + sin * z) * this.scale) / 2, z: ((sin * x + cos * z) * this.scale) / 2 };
  }

  toState() {
    const { x, y, z } = this.position;
    return { id: this.entry.id, x, y, z, turn: this.turn, scale: this.scale, color: this.color };
  }

  dispose() {
    this.object.removeFromParent();
    this.materials.forEach((material) => material.dispose());
    this.proxy.geometry.dispose();
    this.halo.geometry.dispose();
    this.halo.material.dispose();
  }
}

// Vorschaubilder für die Katalogkarten, einmalig aus den echten Modellen gerendert
class ThumbnailStudio {
  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setSize(320, 320);
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight('#FFF', 6);
    sun.position.set(2, 4, 5);
    this.scene.add(sun, new THREE.HemisphereLight('#FFF', '#B5ABA0', 4.5));
    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
  }

  render(entry) {
    const model = entry.model.clone();
    this.scene.add(model);
    const radius = entry.size.length() / 2;
    const direction = new THREE.Vector3(0.55, 0.38, 1).normalize();
    const centre = new THREE.Vector3(0, entry.size.y / 2, 0);
    this.camera.position.copy(centre).addScaledVector(direction, radius / Math.sin(THREE.MathUtils.degToRad(11.5)));
    this.camera.lookAt(centre);
    this.renderer.render(this.scene, this.camera);
    model.removeFromParent();
    const picture = document.createElement('canvas');
    picture.width = picture.height = 320;
    picture.getContext('2d').drawImage(this.renderer.domElement, 0, 0);
    return picture;
  }

  dispose() {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
