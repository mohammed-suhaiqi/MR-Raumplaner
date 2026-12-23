/*
 * MR-Raumplaner: ein gemeinsamer Zeiger für Controller, Hände, Touch und Maus
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 *
 * Jede Eingabe liefert genau einen Strahl. In XR ist das der targetRaySpace, also die Richtung, die auch
 * das System selbst zum Zielen benutzt. Sichtbarer Strahl und Auswahl stammen aus derselben Quelle.
 */

// One-Euro-Filter: dämpft Zittern beim ruhigen Zielen und folgt schnellen Bewegungen fast ohne Verzug.
// calm: Grenzfrequenz in Ruhe (Hz), agility: wie stark sie mit der Geschwindigkeit steigt
class SteadyVector extends THREE.Vector3 {
  constructor(calm, agility) {
    super();
    Object.assign(this, { calm, agility, last: new THREE.Vector3(), speed: new THREE.Vector3() });
  }

  jump(target) {
    this.copy(target);
    this.last.copy(target);
    this.speed.set(0, 0, 0);
  }

  follow(target, seconds) {
    const share = (hertz) => 1 - Math.exp(-2 * Math.PI * hertz * seconds);
    this.speed.lerp(target.clone().sub(this.last).divideScalar(seconds), share(1));
    this.last.copy(target);
    this.lerp(target, share(this.calm + this.agility * this.speed.length()));
  }

  clone() {
    return new THREE.Vector3().copy(this); // Three.js riefe sonst diesen Konstruktor mit x, y, z auf
  }
}

// Durchmesser des Zeigers je Meter Abstand; auf Boden und Wänden ist er größer, aber höchstens 52 cm
const CURSOR_SIZE = { item: 0.05, panel: 0.03, handle: 0.05 };
const SURFACE_CURSOR = 0.52;

// Rückmeldung je Ereignis: Vibration (Stärke, ms) und Ton (Anfangs- und Endfrequenz in Hz, Dauer in s, Lautstärke)
const FEEDBACK = {
  hover: { pulse: [0.15, 10] },
  tick: { pulse: [0.1, 10] },
  press: { pulse: [0.5, 25], tone: [880, 640, 0.05, 0.05] },
  snap: { pulse: [0.35, 12], tone: [1500, 1350, 0.03, 0.03] },
  release: { pulse: [0.25, 15] },
  place: { pulse: [0.7, 40], tone: [330, 150, 0.17, 0.14] },
  remove: { pulse: [0.5, 40], tone: [520, 170, 0.15, 0.07] }
};
let audio;

function playTone([from, to, seconds, volume]) {
  audio ??= new AudioContext();
  if (audio.state === 'suspended') audio.resume(); // erlaubt der Browser erst nach der ersten Eingabe
  const now = audio.currentTime;
  const tone = new OscillatorNode(audio, { frequency: from });
  const loudness = new GainNode(audio, { gain: volume });
  tone.frequency.exponentialRampToValueAtTime(to, now + seconds);
  loudness.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
  tone.connect(loudness).connect(audio.destination);
  tone.start();
  tone.stop(now + seconds);
}

class Pointer {
  constructor(kind, source) {
    this.kind = kind; // 'mouse' | 'controller' | 'screen' | 'gaze'
    this.source = source;
    this.ray = new THREE.Ray(new SteadyVector(4, 20), new SteadyVector(2, 30));
    this.hand = new THREE.Vector3(); // ungefilterter Ort, dort beginnt der sichtbare Strahl
    this.valid = false;
    this.pressed = false;
    this.lastFeedback = 0;
    this.capture = null;
    this.target = null;
    this.visual = new THREE.Group();
    if (kind !== 'screen') this.visual.add((this.cursor = new Cursor()));
    if (kind === 'controller') this.buildBeam();
  }

  // Weißer Strahl mit blauem Rand, damit er auch vor hellen Wänden auffällt. Er endet vor dem Ziel, das bleibt so frei;
  // nur beim Ziehen reicht er bis an den gegriffenen Punkt.
  buildBeam() {
    const shape = new THREE.CylinderGeometry(0.0012, 0.0017, 1, 10, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    const uniforms = { amount: { value: 0 }, reach: { value: 0 }, tone: { value: new THREE.Color(BLUE) } };
    this.beam = new THREE.Mesh(
      shape,
      flatMaterial(uniforms, {
        head: 'uniform float amount; uniform float reach; uniform vec3 tone; varying vec2 vLine;',
        // vLine: Anteil der Länge; 0 am sichtbaren Rand bis 1 in der Mitte, auch wenn man fast am Strahl entlang schaut
        vertex: `
          vec3 along = normalize(mat3(modelViewMatrix) * vec3(0.0, 0.0, 1.0));
          vec3 look = normalize((modelViewMatrix * vec4(position, 1.0)).xyz);
          vec3 facing = normalize(look - along * dot(look, along));
          vLine = vec2(position.z, abs(dot(normalize(normalMatrix * normal), facing)));`,
        fragment: `
          color = mix(tone, vec3(1.0), smoothstep(0.15, 0.5, vLine.y));
          alpha = amount * max(1.0 - smoothstep(0.4, 0.88, vLine.x), reach);`
      })
    );
    this.beam.renderOrder = 21;
    this.visual.add(this.beam);
  }

  aim(origin, direction, seconds) {
    const { ray } = this;
    this.hand.copy(origin);
    if (this.valid && seconds > 0 && this.kind !== 'screen') {
      ray.origin.follow(origin, seconds);
      ray.direction.follow(direction, seconds);
      ray.direction.normalize();
    } else {
      ray.origin.jump(origin);
      ray.direction.jump(direction);
      this.valid = true;
    }
  }

  // leading: zuletzt benutzte Hand; die andere tritt optisch zurück
  updateVisual(eye, delta, leading) {
    const { target, cursor, beam } = this;
    this.visual.visible = this.valid;
    const useful = target && (target.normal || target.type === 'handle') && (this.kind === 'controller' || target.type === 'floor' || target.type === 'item');
    if (cursor) {
      const { press, amount } = cursor.material.uniforms;
      press.value = ease(press.value, this.pressed ? 1 : 0, delta, 36);
      amount.value = ease(amount.value, useful ? 1 : 0, delta, 16);
      cursor.visible = amount.value > 0.01;
      if (useful) {
        const away = target.point.distanceTo(eye);
        const goal = target.type === 'floor' ? Math.min(SURFACE_CURSOR, 0.23 * away) : CURSOR_SIZE[target.type] * Math.max(away, 0.4);
        this.spread = cursor.visible && this.spread ? ease(this.spread, goal, delta, 20) : goal;
        cursor.place(target.point, target.normal ?? eye.clone().sub(target.point).normalize(), this.spread, target.type === 'panel' || target.type === 'handle');
      }
    }
    if (beam) {
      const end = target?.point ?? this.ray.at(3, new THREE.Vector3());
      beam.position.copy(this.hand);
      beam.lookAt(end);
      beam.scale.set(1, 1, end.distanceTo(this.hand));
      const { amount, reach } = beam.material.uniforms;
      amount.value = ease(amount.value, leading || this.pressed ? 0.95 : 0.4, delta, 12);
      reach.value = ease(reach.value, this.capture?.item || this.capture?.type === 'grip' ? 0.7 : 0, delta, 20);
    }
  }

  feedback(event) {
    const { pulse, tone } = FEEDBACK[event];
    // An einer Kante soll es nicht rattern, und ein neues Ziel soll keine kräftigere Rückmeldung abschneiden
    const now = performance.now();
    if (event === 'hover' && now - this.lastFeedback < 150) return;
    this.lastFeedback = now;
    this.source?.gamepad?.hapticActuators?.[0]?.pulse?.(...pulse);
    if (tone) playTone(tone);
  }

  remove() {
    this.visual.removeFromParent();
    this.hitSource?.cancel?.();
  }
}

class Pointers {
  constructor(scene, { press, release }) {
    this.scene = scene;
    this.press = press;
    this.release = release;
    this.mouse = new Pointer('mouse');
    this.gaze = new Pointer('gaze'); // Bildmitte des Smartphones in AR
    scene.object3D.add(this.mouse.visual, this.gaze.visual);
    this.tracked = new Map();
    this.raycaster = new THREE.Raycaster();
    this.screen = new THREE.Vector2();
    this.queue = [];

    const listen = () => this.listenToCanvas(scene.canvas);
    if (scene.canvas) listen();
    else scene.addEventListener('render-target-loaded', listen);
    scene.addEventListener('enter-vr', () => this.startSession());
    scene.addEventListener('exit-vr', () => this.endSession());
  }

  get all() {
    if (!this.session) return this.mouse.valid ? [this.mouse] : [];
    return [...this.tracked.values()].filter((pointer) => pointer.valid);
  }

  // Headset mit Controllern oder Händen, im Unterschied zu PC und Smartphone
  get headset() {
    return !!this.session && !this.phone;
  }

  listenToCanvas(canvas) {
    const move = (e) => {
      const box = canvas.getBoundingClientRect();
      this.screen.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
      this.mouse.valid = true;
      this.aimMouse();
    };
    canvas.addEventListener('pointermove', (e) => e.isPrimary && move(e)); // ein zweiter Finger stört nicht
    canvas.addEventListener('pointerdown', (e) => {
      if (this.session || e.button !== 0 || !e.isPrimary) return;
      move(e);
      this.mouse.start = { x: e.clientX, y: e.clientY };
      this.mouse.pressed = true;
      this.press(this.mouse);
    });
    const up = (e) => {
      if (!this.mouse.pressed || !e.isPrimary) return;
      this.mouse.pressed = false;
      // Ziehen zum Umsehen ist kein Klick
      const { start } = this.mouse;
      const dragged = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6;
      this.release(this.mouse, { dragged, lost: e.type === 'pointercancel' });
      if (e.pointerType !== 'mouse') this.mouse.valid = false;
    };
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }

  aimMouse() {
    const { camera } = this.scene;
    if (!camera) return;
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.screen, camera);
    this.mouse.ray.copy(this.raycaster.ray);
  }

  startSession() {
    const { renderer } = this.scene;
    const session = renderer.xr.getSession();
    if (!session) return;
    this.session = session;
    this.mouse.target = null; // sonst bliebe ihr Zeiger im Raum stehen
    this.ar = this.scene.is('ar-mode');
    this.phone = session.interactionMode === 'screen-space'; // Eingaben sind Finger auf dem Bildschirm
    audio ??= new AudioContext(); // jetzt, damit der erste Druck nicht darauf wartet

    // Hit-Test-Ergebnisse gibt es nur innerhalb eines Bildes, darum verarbeitet erst update() die Ereignisse
    session.addEventListener('selectstart', (e) => {
      const pointer = this.track(e.inputSource);
      // Gedrückt wird, was der sichtbare Strahl trifft; nur ein neuer Finger hat noch keinen
      if (!pointer.valid || pointer.kind === 'screen') this.readPose(pointer, e.frame, 0);
      pointer.completed = false;
      this.queue.push({ pointer, pressed: true });
    });
    // Bricht das System eine Eingabe ab, kommt selectend ohne select: dann wird nichts platziert
    session.addEventListener('select', (e) => {
      const pointer = this.tracked.get(e.inputSource);
      if (pointer) pointer.completed = true;
    });
    session.addEventListener('selectend', (e) => {
      const pointer = this.tracked.get(e.inputSource);
      if (pointer) this.queue.push({ pointer, pressed: false, lost: !pointer.completed });
    });

    if (!this.ar) return;
    // Hit-Test: je Controller eine Quelle (siehe track), dazu Touch und Bildmitte für Smartphones
    const failed = (error) => console.warn('Hit-Test nicht verfügbar', error);
    session
      .requestHitTestSourceForTransientInput?.({ profile: 'generic-touchscreen' })
      .then((source) => (this.touchHitSource = source), failed);
    session
      .requestReferenceSpace('viewer')
      .then((space) => session.requestHitTestSource({ space }))
      .then((source) => (this.gaze.hitSource = source), failed);
  }

  endSession() {
    this.tracked.forEach((pointer) => this.drop(pointer));
    this.session = this.touchHitSource = this.gaze.hitSource = null;
    this.ar = this.phone = this.gaze.valid = false;
    this.queue = [];
    this.mouse.valid = this.mouse.pressed = false;
  }

  track(source) {
    let pointer = this.tracked.get(source);
    if (!pointer) {
      pointer = new Pointer(source.targetRayMode === 'screen' ? 'screen' : 'controller', source);
      this.scene.object3D.add(pointer.visual);
      if (this.ar && pointer.kind === 'controller') {
        this.session
          .requestHitTestSource?.({ space: source.targetRaySpace })
          .then((hitSource) => (pointer.hitSource = hitSource), (error) => console.warn('Hit-Test nicht verfügbar', error));
      }
      this.tracked.set(source, pointer);
    }
    return pointer;
  }

  drop(pointer) {
    if (pointer.pressed) this.release(pointer, { lost: true });
    pointer.remove();
    this.tracked.delete(pointer.source);
  }

  readPose(pointer, frame, seconds) {
    const space = this.scene.renderer.xr.getReferenceSpace();
    const pose = space && frame?.getPose(pointer.source.targetRaySpace, space);
    if (!pose) {
      pointer.valid = false;
      return;
    }
    const { position, orientation } = pose.transform;
    pointer.aim(new THREE.Vector3().copy(position), new THREE.Vector3(0, 0, -1).applyQuaternion(orientation), seconds);
  }

  update(delta) {
    if (!this.session) {
      if (this.mouse.valid) this.aimMouse();
      return;
    }
    const { frame, camera } = this.scene;
    const sources = new Set(this.session.inputSources);
    sources.forEach((source) => this.readPose(this.track(source), frame, delta / 1000));
    camera.getWorldPosition(this.gaze.ray.origin);
    camera.getWorldDirection(this.gaze.ray.direction);
    this.gaze.valid = this.phone;
    if (this.ar) [this.gaze, ...this.tracked.values()].forEach((pointer) => (pointer.realFloor = this.findRealFloor(pointer)));

    this.queue.splice(0).forEach(({ pointer, pressed, lost }) => {
      // Loslassen gilt auch ohne erkannte Hand, sonst bliebe das Möbelstück am Strahl kleben
      if (pointer.pressed === pressed || (pressed && !pointer.valid)) return;
      pointer.pressed = pressed;
      if (pressed) this.press(pointer);
      else this.release(pointer, { lost });
    });
    this.tracked.forEach((pointer, source) => sources.has(source) || this.drop(pointer));
  }

  // Treffer auf einer erkannten waagerechten Fläche der echten Umgebung
  findRealFloor(pointer) {
    const { frame, renderer } = this.scene;
    const space = renderer.xr.getReferenceSpace();
    if (!frame || !space) return null;
    let results = [];
    if (pointer.kind === 'screen') {
      if (!this.touchHitSource) return null;
      results = frame
        .getHitTestResultsForTransientInput(this.touchHitSource)
        .filter((hit) => !hit.inputSource || hit.inputSource === pointer.source)
        .flatMap((hit) => [...hit.results]);
    } else if (pointer.hitSource) {
      results = frame.getHitTestResults(pointer.hitSource);
    }
    const up = new THREE.Vector3();
    for (const result of results) {
      const pose = result.getPose(space);
      if (!pose) continue;
      up.set(0, 1, 0).applyQuaternion(pose.transform.orientation);
      if (up.y > 0.8) return new THREE.Vector3().copy(pose.transform.position);
    }
    return null;
  }
}
