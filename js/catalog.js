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
      (error) => {
        console.error(`Modell ${entry.id} konnte nicht geladen werden`, error);
        entry.failed = true;
        onLoaded(entry);
      }
    );
  });
}

function prepareModel(entry, model) {
  model.rotation.y = degToRad(entry.turn || 0);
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

// Ergänzt das Material um zwei Effekte: Umfärben (Maserung und Schatten bleiben) und ein blaues Hologramm für die Vorschau
function extendMaterial(material, { hologram, ...tint }) {
  const { meanLight: tintMean } = material.userData;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, tint, {
      hologram,
      hologramColor: { value: new THREE.Color(BLUE) },
      tintMean: { value: tintMean ?? 1 },
      ...(!tintMean && { tintAmount: { value: 0 } })
    });
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 tintColor; uniform float tintAmount; uniform float tintMean; uniform float hologram; uniform vec3 hologramColor;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float tintLight = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / tintMean;
        diffuseColor.rgb = mix(diffuseColor.rgb, tintColor * clamp(pow(tintLight, 0.6), 0.25, 1.15), tintAmount);`
      )
      .replace(
        '#include <opaque_fragment>',
        `float rim = pow(1.0 - saturate(abs(dot(geometryViewDir, normal))), 2.0);
        outgoingLight = mix(outgoingLight, outgoingLight * 0.4 + hologramColor * (0.22 + rim), hologram);
        #include <opaque_fragment>`
      );
  };
  material.customProgramCacheKey = () => 'furniture';
}

class Furniture {
  constructor(entry, { key = Math.random(), ...state } = {}) {
    this.entry = entry;
    this.key = key; // bleibt gleich, damit Rückgängig dasselbe Möbelstück wiederfindet
    this.position = new THREE.Vector3();
    this.scale = new THREE.Vector3();
    this.size = entry.size.clone(); // sichtbare Größe in Metern
    this.shape = new THREE.Vector3(1, 1, 1); // sichtbarer Faktor, gleitet zu scale
    this.pop = 1; // 0: verschwunden, 1: in voller Größe; federt dazwischen
    this.popSpeed = 0;
    this.glow = 0;
    this.ghost = this.removed = this.hidden = false;
    this.ground = 0; // Höhe des Bodens unter dem Möbelstück
    this.colorGoal = new THREE.Color('#FFF');
    this.effects = { tintColor: { value: new THREE.Color('#FFF') }, tintAmount: { value: 0 }, hologram: { value: 0 } };

    this.object = new THREE.Group();
    const body = entry.model.clone();
    this.materials = new Map();
    body.traverse((node) => {
      if (!node.isMesh) return;
      if (!this.materials.has(node.material)) {
        const material = node.material.clone();
        extendMaterial(material, this.effects);
        this.materials.set(node.material, material);
      }
      node.material = this.materials.get(node.material);
    });

    // Der Strahl prüft nur diese Box: schneller als tausende Dreiecke und leichter zu treffen
    const { x: width, y: height, z: depth } = entry.size;
    this.proxy = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth).translate(0, height / 2, 0));
    this.proxy.visible = false;
    this.proxy.furniture = this;
    // Etwas größer als das Möbelstück: Auf genau gleicher Tiefe flackerten Glas und Oberfläche ineinander
    this.box = new GlassBox();
    this.box.scale.copy(entry.size).addScalar(0.006);
    this.box.position.y = 0.003;
    this.contact = new ContactShadow(width, depth);

    this.object.add(body, this.proxy, this.box, this.contact);
    this.apply(state);
    this.object.position.copy(this.position);
    this.object.rotation.y = this.turn;
    this.shape.copy(this.scale);
    this.effects.tintColor.value.copy(this.colorGoal);
    this.effects.tintAmount.value = this.color ? 1 : 0;
    this.animate(0);
  }

  // Ältere gespeicherte Zimmer kennen nur einen gemeinsamen Größenfaktor
  apply({ x = 0, y = 0, z = 0, turn = 0, scale = 1, color = null }) {
    this.position.set(x, y, z);
    this.turn = turn; // Bogenmaß
    this.scale.fromArray(Array.isArray(scale) ? scale : [scale, scale, scale]);
    this.setColor(color);
  }

  setColor(color) {
    this.color = color;
    if (color) this.colorGoal.set(color);
  }

  setGhost(ghost) {
    this.ghost = ghost;
    if (ghost) this.effects.hologram.value = 1;
  }

  // Wächst aus dem Boden
  appear() {
    this.pop = 0;
  }

  // Alle Änderungen gleiten zum Zielwert, statt zu springen. held: folgt gerade der Hand, dann fast ohne Verzug.
  // Gibt true zurück, solange sich die Form bewegt.
  animate(delta, { hovered, selected, held } = {}) {
    const { object, position, shape, scale, effects } = this;
    const away = this.removed || this.hidden;
    const moving =
      Math.abs((away ? 0 : 1) - this.pop) + Math.abs(this.popSpeed) > 0.002 ||
      object.position.distanceToSquared(position) + shape.distanceToSquared(scale) > 1e-8 ||
      Math.abs(object.rotation.y - this.turn) > 1e-4;

    const speed = held ? 60 : 14;
    object.position.lerp(position, 1 - Math.exp((-delta * speed) / 1000));
    object.rotation.y = ease(object.rotation.y, this.turn, delta, speed);
    shape.lerp(scale, 1 - Math.exp((-delta * speed) / 1000));
    if (away) {
      this.pop = ease(this.pop, 0, delta, 16);
      this.popSpeed = 0;
    } else {
      const step = Math.min(delta, 30) / 1000;
      this.popSpeed += ((1 - this.pop) * 800 - this.popSpeed * 42) * step;
      this.pop += this.popSpeed * step;
    }
    object.visible = this.pop > 0.03;
    object.scale.copy(shape).multiplyScalar(Math.max(this.pop, 0.001));
    this.size.copy(this.entry.size).multiply(shape);

    this.proxy.scale.setScalar(hovered ? 1.03 : 1); // hält den Strahl am Rand etwas fest, damit nichts flackert
    this.glow = ease(this.glow, this.removed ? 0 : selected ? 1 : hovered ? 0.6 : 0, delta, 12);
    this.box.set(this.size, this.glow, this.ghost ? 0.16 : 0.06);
    this.contact.place(object, this.ground);
    effects.hologram.value = ease(effects.hologram.value, this.ghost || this.removed ? 1 : 0, delta, 7);
    effects.tintAmount.value = ease(effects.tintAmount.value, this.color ? 1 : 0, delta, 12);
    effects.tintColor.value.lerp(this.colorGoal, 1 - Math.exp((-delta * 12) / 1000));
    return moving;
  }

  // Halbe Ausdehnung entlang der Raumachsen (y: ganze Höhe), auch bei gedrehten Möbeln
  get extent() {
    const x = (this.entry.size.x * this.scale.x) / 2;
    const z = (this.entry.size.z * this.scale.z) / 2;
    const cos = Math.abs(Math.cos(this.turn));
    const sin = Math.abs(Math.sin(this.turn));
    return { x: cos * x + sin * z, y: this.entry.size.y * this.scale.y, z: sin * x + cos * z };
  }

  toState() {
    const { x, y, z } = this.position;
    return { key: this.key, id: this.entry.id, x, y, z, turn: this.turn, scale: this.scale.toArray(), color: this.color };
  }

  dispose() {
    this.object.removeFromParent();
    this.materials.forEach((material) => material.dispose());
    this.proxy.geometry.dispose();
    this.box.material.dispose();
    this.contact.material.dispose();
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
    this.camera.position.copy(centre).addScaledVector(direction, radius / Math.sin(degToRad(11.5)));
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
