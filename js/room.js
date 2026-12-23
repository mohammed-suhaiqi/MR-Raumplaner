/*
 * MR-Raumplaner: virtuelles Zimmer, erkannte Flächen des echten Zimmers und Licht
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

const ROOM = { width: 7, depth: 6, height: 2.7 };
const WINDOW = { from: -2.3, to: 1.9, height: 2.35 }; // Öffnung in der linken Wand (z und Höhe)

// Punktraster auf Boden und Wänden: alle 30 cm ein großer Punkt, dazwischen kleine, die mit dem Abstand verblassen
const dotStrength = { value: 0 };
const DOTS = `
  uniform float dotStrength;
  float dotRaster(vec2 p, float away) {
    vec2 cell = floor(p / 0.15 + 0.5);
    float big = step(mod(cell.x, 2.0) + mod(cell.y, 2.0), 0.5);
    float size = mix(0.0035, 0.0065, big);
    // Punkte unter zwei Pixeln Breite würden flimmern: sie werden breiter und dafür blasser gezeichnet
    float pixel = max(length(dFdx(p)), length(dFdy(p)));
    float drawn = max(size, pixel);
    float shape = 1.0 - smoothstep(drawn - pixel * 0.5, drawn + pixel * 0.5, length(p - cell * 0.15));
    float fade = mix(0.5 * (1.0 - smoothstep(2.3, 3.8, away)), 0.8 * (1.0 - smoothstep(4.0, 7.0, away)), big);
    return shape * fade * min(size * size / (drawn * drawn), 1.0) * dotStrength;
  }`;

AFRAME.registerComponent('room', {
  init() {
    const { object3D: root, renderer } = this.el;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; // planner.js meldet, wenn sich etwas bewegt
    // Ohne Vorgabe zeichnet die Quest gröber, als ihre Displays auflösen
    if (AFRAME.utils.device.isOculusBrowser()) renderer.xr.setFramebufferScaleFactor(1.2);

    this.sun = new THREE.DirectionalLight();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 2;
    Object.assign(this.sun.shadow.camera, { left: -4.2, right: 4.2, top: 4.4, bottom: -4, near: 0.5, far: 16 });

    // Abendlicht für das virtuelle Zimmer, neutrales Licht für Möbel vor der echten Umgebung
    this.evening = this.buildEnvironment(renderer, [
      ['#A39C92', 1, [10, 6, 10], [0, 2, 0]],
      ['#8A8075', 2, [9.8, 0.1, 9.8], [0, -0.9, 0]],
      ['#FFF1E0', 3, [6, 0.1, 6], [0, 4.8, 0]],
      ['#E9E4F2', 5, [0.1, 3.4, 6], [-4.8, 1.6, 0]]
    ]);
    this.neutral = this.buildEnvironment(renderer, [
      ['#B9B2A8', 1, [10, 6, 10], [0, 2, 0]],
      ['#A8988A', 1, [9.8, 0.1, 9.8], [0, -0.9, 0]],
      ['#FFF', 3, [6, 0.1, 6], [0, 4.8, 0]],
      ['#DCEBFF', 5, [0.1, 3, 5], [-4.8, 2, 0]]
    ]);

    this.room = this.buildRoom();
    root.add(this.sun, this.room);
    this.setMode(false);
    this.el.addEventListener('enter-vr', () => this.setMode(this.el.is('ar-mode')));
    this.el.addEventListener('exit-vr', () => this.setMode(false));
  },

  // Schafft die Quest ihre Bildrate nicht, wird erst der Rand des Blickfelds gröber gezeichnet, dann die Bildrate gesenkt:
  // Gleichmäßige 72 Bilder wirken ruhiger als stockende 90
  tick(time, elapsed) {
    const { xr } = this.el.renderer;
    const session = xr.getSession();
    if (session?.visibilityState !== 'visible') {
      this.pace = 1; // auch bei geöffnetem Systemmenü nicht messen
      return;
    }
    // Mittlere Dauer eines Bildes, gemessen am Soll; einzelne Aussetzer beim Laden fallen kaum ins Gewicht
    this.pace += (Math.min((elapsed * (session.frameRate ?? 72)) / 1000, 2) - this.pace) * 0.02;
    if (this.pace < 1.2) return;
    this.pace = 1;
    if (xr.getFoveation() < 1) xr.setFoveation(xr.getFoveation() + 0.25);
    else if (session.frameRate > 72) session.updateTargetFrameRate?.(72);
  },

  // In AR soll die echte Umgebung sichtbar bleiben
  setMode(ar) {
    const { object3D: root, renderer } = this.el;
    this.room.visible = !ar;
    root.environment = ar ? this.neutral : this.evening;
    root.environmentIntensity = ar ? 0.95 : 0.8;
    this.sun.color.set(ar ? '#FFF1DC' : '#FFC078');
    this.sun.intensity = ar ? 2.4 : 5.5;
    this.sun.position.set(...(ar ? [-3, 6, 2.5] : [-7, 3.8, 0.8]));
    renderer.shadowMap.needsUpdate = true;
  },

  // Weiches Umgebungslicht für die Materialien, aus einer kleinen Lichtbox berechnet: [Farbe, Stärke, Größe, Ort]
  buildEnvironment(renderer, lights) {
    const box = new THREE.Scene();
    lights.forEach(([color, strength, size, position]) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      mesh.material.color.multiplyScalar(strength);
      mesh.position.set(...position);
      box.add(mesh);
    });
    const generator = new THREE.PMREMGenerator(renderer);
    const { texture } = generator.fromScene(box, 0.04);
    generator.dispose();
    return texture;
  },

  buildRoom() {
    const room = new THREE.Group();
    const { width, depth, height } = ROOM;
    const over = 0.2; // Wände und Decke stehen außen etwas über, sonst scheint die Sonne durch die Fugen
    const add = (geometry, material, position, turn = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...position);
      mesh.rotation.y = turn;
      mesh.castShadow = mesh.receiveShadow = true; // die Sonne kommt nur durch das Fenster herein
      room.add(mesh);
    };

    const boards = new THREE.TextureLoader().load('models/floor/floor_diff.jpg');
    boards.colorSpace = THREE.SRGBColorSpace;
    boards.wrapS = boards.wrapT = THREE.RepeatWrapping;
    boards.repeat.set(width / 2, depth / 2);
    boards.anisotropy = 8;
    add(new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2), this.buildSurface({ map: boards, color: '#CFCBC6', roughness: 0.5 }), [0, 0, 0]);
    add(new THREE.PlaneGeometry(width + 2 * over, depth + 2 * over).rotateX(Math.PI / 2), this.buildSurface({ color: '#EDEAE5' }), [0, height, 0]);

    const wall = this.buildSurface({ color: '#D2CCC3' });
    const accent = this.buildSurface({ color: '#7B878D' });
    const trim = new THREE.MeshStandardMaterial({ color: '#E4DFD8', roughness: 0.7 });
    const skirting = (length, position, turn) => add(new THREE.BoxGeometry(length, 0.08, 0.025), trim, position, turn);
    [
      [width, [0, height / 2, -depth / 2], 0, accent],
      [width, [0, height / 2, depth / 2], Math.PI, wall],
      [depth, [width / 2, height / 2, 0], -Math.PI / 2, wall]
    ].forEach(([length, position, turn, material]) => {
      add(new THREE.PlaneGeometry(length + 2 * over, height + 2 * over), material, position, turn);
      skirting(length, [position[0], 0.04, position[2]], turn);
    });

    // Linke Wand: bodentiefes Fenster mit schmalem dunklem Rahmen
    const x = -width / 2;
    const { from, to } = WINDOW;
    [
      [-depth / 2 - over, depth / 2 + over, WINDOW.height, height + over],
      [-depth / 2 - over, from, 0, WINDOW.height],
      [to, depth / 2 + over, 0, WINDOW.height]
    ].forEach(([z0, z1, y0, y1]) => {
      add(new THREE.PlaneGeometry(z1 - z0, y1 - y0), wall, [x, (y0 + y1) / 2, (z0 + z1) / 2], Math.PI / 2);
      if (!y0) skirting(z1 - z0, [x, 0.04, (z0 + z1) / 2], Math.PI / 2);
    });
    const frame = new THREE.MeshStandardMaterial({ color: '#2A2826', roughness: 0.6 });
    [0, 1, 2, 3].forEach((i) => add(new THREE.BoxGeometry(0.07, WINDOW.height, 0.05), frame, [x, WINDOW.height / 2, from + ((to - from) * i) / 3]));
    [0.025, WINDOW.height].forEach((y) => add(new THREE.BoxGeometry(0.07, 0.05, to - from + 0.05), frame, [x, y, (from + to) / 2]));

    // Weit entfernt, damit sich der Ausblick beim Umhergehen richtig verschiebt; Horizont auf Augenhöhe
    const view = new THREE.Mesh(new THREE.PlaneGeometry(160, 80), new THREE.MeshBasicMaterial({ map: this.buildView(), toneMapped: false }));
    view.position.set(-45, 1.6, 0);
    view.rotation.y = Math.PI / 2;
    room.add(view);
    return room;
  },

  // Boden, Wände und Decke: weniger Umgebungslicht in den Ecken, dazu das Punktraster
  buildSurface(options) {
    const material = new THREE.MeshStandardMaterial({ roughness: 0.95, dithering: true, ...options });
    const half = `vec3(${(ROOM.width / 2).toFixed(2)}, ${(ROOM.height / 2).toFixed(2)}, ${(ROOM.depth / 2).toFixed(2)})`;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.dotStrength = dotStrength;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRoom; varying vec3 vSide;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvRoom = (modelMatrix * vec4(transformed, 1.0)).xyz; vSide = abs(mat3(modelMatrix) * normal);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vRoom; varying vec3 vSide; ${DOTS}`)
        .replace(
          '#include <aomap_fragment>',
          `vec3 gap = ${half} - abs(vRoom - vec3(0.0, ${half}.y, 0.0)) + vSide * 9.0;
          vec3 corner = 1.0 - 0.6 * exp(-gap * 2.6);
          float open = corner.x * corner.y * corner.z;
          reflectedLight.indirectDiffuse *= open;
          reflectedLight.indirectSpecular *= open;
          // Direkt in der Fuge ist der Schatten zu ungenau, dort entstünde eine helle Linie
          float seam = smoothstep(0.0, 0.03, min(min(gap.x, gap.y), gap.z));
          reflectedLight.directDiffuse *= seam;
          reflectedLight.directSpecular *= seam;`
        )
        .replace(
          '#include <dithering_fragment>',
          `vec2 onWall = vSide.x > 0.5 ? vRoom.zy : vSide.y > 0.5 ? vRoom.xz : vRoom.xy;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.8, 0.99, 1.0), dotRaster(onWall, length(vViewPosition)));
          #include <dithering_fragment>`
        );
    };
    material.customProgramCacheKey = () => 'room';
    return material;
  },

  // Abendhimmel über Hügeln; zwischen den Hügeln liegt Dunst
  buildView() {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1024;
    const context = canvas.getContext('2d');
    context.scale(2, 2);
    const gradient = (from, to, stops) => {
      const colors = context.createLinearGradient(0, from, 0, to);
      stops.forEach((color, i) => colors.addColorStop(i / (stops.length - 1), color));
      return colors;
    };
    context.fillStyle = gradient(100, 256, ['#4A5C8E', '#8B80A8', '#DCA096', '#FFC98F', '#FFE6BC']);
    context.fillRect(0, 0, 1024, 512);
    [
      ['#C79C98', '#F3C5A2', 240, 9],
      ['#97849A', '#DDB0A2', 250, 12],
      ['#66678A', '#B79AA0', 264, 15],
      ['#41486A', '#81799A', 284, 17],
      ['#262C45', '#3F4668', 318, 13]
    ].forEach(([ridge, haze, y, swing], layer) => {
      context.fillStyle = gradient(y - swing, y + 60, [ridge, haze]);
      context.beginPath();
      context.moveTo(0, 512);
      for (let i = 0; i <= 1024; i += 4) {
        const wave = Math.sin(i / (74 - layer * 9) + layer * 2) * 0.6 + Math.sin(i / 23 + layer) * 0.25 + Math.sin(i / 7 + layer * 3) * 0.06;
        context.lineTo(i, y + swing * wave);
      }
      context.lineTo(1024, 512);
      context.fill();
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }
});

// Flächen, die das Headset oder Smartphone im echten Zimmer erkannt hat: Boden und Wände bekommen das Punktraster
class RealRoom extends THREE.Group {
  constructor() {
    super();
    this.floorY = null; // Höhe des erkannten Bodens
    this.planes = new Map();
    this.material = flatMaterial({ dotStrength }, {
      head: 'varying vec3 vAway;',
      tools: DOTS,
      vertex: 'vPoint = position.xz; vAway = (modelViewMatrix * vec4(position, 1.0)).xyz;',
      fragment: 'color = vec3(0.6, 0.97, 1.0); alpha = dotRaster(vPoint, length(vAway));',
      side: THREE.DoubleSide
    });
    // Solange kein Boden erkannt ist: ein rundes Stück um den Nutzer
    this.fallback = new THREE.Mesh(new THREE.CircleGeometry(3, 48).rotateX(-Math.PI / 2), this.material);
    this.add(this.fallback);
  }

  get surfaces() {
    return [...this.planes.values()].filter((mesh) => mesh.visible);
  }

  // detected: Flächen aus frame.detectedPlanes; floorY: bisher angenommene Bodenhöhe oder null
  update(detected, frame, space, eye, floorY) {
    // Die Quest benennt ihre Flächen (floor, wall, table, …), Smartphones unterscheiden nur waagerecht und senkrecht
    const useful = detected.filter(({ semanticLabel }) => !semanticLabel || /^(floor|wall)$/.test(semanticLabel));
    this.planes.forEach((mesh, plane) => {
      if (useful.includes(plane)) return;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      this.planes.delete(plane);
    });
    const levels = [];
    useful.forEach((plane) => {
      let mesh = this.planes.get(plane);
      if (!mesh) {
        mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
        mesh.matrixAutoUpdate = false;
        this.planes.set(plane, mesh);
        this.add(mesh);
      }
      if (mesh.changed !== plane.lastChangedTime) {
        mesh.changed = plane.lastChangedTime;
        mesh.geometry.dispose();
        mesh.geometry = new THREE.ShapeGeometry(new THREE.Shape(plane.polygon.map(({ x, z }) => new THREE.Vector2(x, -z)))).rotateX(-Math.PI / 2);
      }
      const pose = frame.getPose(plane.planeSpace, space);
      mesh.visible = !!pose;
      if (!pose) return;
      mesh.matrix.fromArray(pose.transform.matrix);
      mesh.updateMatrixWorld(true);
      if (plane.semanticLabel === 'floor' || (!plane.semanticLabel && plane.orientation === 'horizontal')) levels.push(mesh.matrix.elements[13]);
    });
    this.floorY = levels.length ? Math.min(...levels) : null;
    this.fallback.visible = this.floorY === null && floorY !== null;
    // In ganzen Rasterschritten mitführen, damit die Punkte im Raum stehen bleiben
    const step = (value) => Math.round(value / 0.3) * 0.3;
    this.fallback.position.set(step(eye.x), (floorY ?? 0) + 0.004, step(eye.z));
  }
}
