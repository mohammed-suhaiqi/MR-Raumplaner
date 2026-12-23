/*
 * MR-Raumplaner: Werkzeuge am ausgewählten Möbelstück (Pfeile, Drehring, Größengriffe) und Maßlinien
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 *
 * Alle Griffe sind selbst implementiert. Ein Pfeil gehört zu einer Achse: Der Strahl wird mit einer Ebene
 * geschnitten, die diese Achse enthält, und der Weg entlang der Achse ergibt neue Position oder Größe.
 * Getroffen wird nach Winkelabstand statt nach Geometrie, darum sind Griffe auch aus der Ferne leicht zu fassen.
 */

const UP = new THREE.Vector3(0, 1, 0);
const AXES = { x: new THREE.Vector3(1, 0, 0), y: UP, z: new THREE.Vector3(0, 0, 1) };
// Kleinster und größter Faktor je Achse: höchstens doppelt so groß und nie höher als das Zimmer
const MIN_SCALE = 0.5;
const maxScale = ({ size }) => ({ x: 2, y: Math.min(2, ROOM.height / size.y), z: 2 });

const formatLength = (meters) => `${Math.round(meters * 100)} cm`;

// Einfache Schattierung über Punktfarben, damit Griffe ohne Licht räumlich wirken; Linien bleiben reinweiß.
// alpha: Deckkraft je Punkt
function shaded(geometry, color, alpha = () => 1) {
  const tone = new THREE.Color(color);
  const depth = color === MAGENTA ? 0.4 : 0;
  const { position, normal } = geometry.attributes;
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const light = 1 - depth + depth * clamp(normal.getX(i) * 0.4 + normal.getY(i) * 0.6 + normal.getZ(i) * 0.7, -1, 1);
    colors.push(tone.r * light, tone.g * light, tone.b * light, alpha(position.getX(i), position.getY(i)));
  }
  return geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
}

// Zeichen bleiben durch Möbel hindurch sichtbar, außer depthTest ist an
function markMesh(geometry, renderOrder, depthTest = false) {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthTest, depthWrite: false, toneMapped: false });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = renderOrder;
  return mesh;
}

// Pfeil entlang +y: heller Schaft, der zur Mitte hin verschwindet, mit Kegel (Bewegen) oder Würfel (Größe)
class Arrow extends THREE.Group {
  constructor(axis) {
    super();
    this.axis = axis;
    this.goal = this.way = 1; // Vorzeichen der Achse, weich umgeschaltet
    this.outside = 0; // 0: beginnt in der Mitte, 1: an der Seitenfläche
    this.amount = 0;
    this.swell = 1;
    this.direction = AXES[axis].clone();
    this.shaft = markMesh(shaded(new THREE.CylinderGeometry(0.003, 0.003, 1, 8, 1, true).translate(0, 0.5, 0), '#FFF', (x, y) => y), 7);
    const profile = [[0, -0.045], [0.006, -0.045], [0.006, 0], [0.027, 0], [0, 0.056]].map(([x, y]) => new THREE.Vector2(x, y));
    this.cone = markMesh(shaded(new THREE.LatheGeometry(profile, 24), MAGENTA), 8);
    this.cube = markMesh(shaded(new THREE.BoxGeometry(0.05, 0.05, 0.05).translate(0, 0.025, 0), MAGENTA), 8);
    this.add(this.shaft, this.cone, this.cube);
  }

  pointAt(part) {
    return this.localToWorld(new THREE.Vector3(0, this.shaft.scale.y * part, 0));
  }
}

class Gizmo {
  constructor() {
    this.object = new THREE.Group();
    this.shown = 0;
    this.zoom = 1;
    this.centre = new THREE.Vector3();
    this.arrows = Object.keys(AXES).map((axis) => new Arrow(axis));
    this.hub = markMesh(shaded(new THREE.SphereGeometry(0.014, 16, 12), MAGENTA), 8);
    // Lange Hilfslinie entlang der gezogenen Achse
    this.guide = markMesh(shaded(new THREE.BoxGeometry(6, 0.0025, 0.0025, 2, 1, 1), '#FFF', (x) => (Math.abs(x) > 1 ? 0 : 0.8)), 6);
    this.guide.material.opacity = 0;
    this.object.add(...this.arrows, this.hub, this.guide);
    this.buildRing();
    this.buildDimensions();
  }

  // Drehring auf dem Boden mit Teilstrichen alle 15 Grad; der überstrichene Winkel leuchtet
  buildRing() {
    this.radius = 1;
    this.ringAmount = 0;
    this.knobSwell = 1;
    const uniforms = {
      radius: { value: 1 },
      thick: { value: 0.003 },
      amount: { value: 0 },
      sweep: { value: new THREE.Vector2() }, // Startwinkel, überstrichener Winkel
      tone: { value: new THREE.Color(MAGENTA) }
    };
    this.ring = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      flatMaterial(uniforms, {
        head: 'uniform float radius; uniform float thick; uniform float amount; uniform vec2 sweep; uniform vec3 tone;',
        vertex: 'place *= radius + 0.15; vPoint = place.xz;',
        fragment: `
          float r = length(vPoint);
          float pixel = fwidth(r) * 1.5;
          float angle = atan(vPoint.x, vPoint.y); // wie rotation.y: 0 zeigt nach +z
          float line = 1.0 - smoothstep(thick, thick + pixel, abs(r - radius));
          float fine = abs(mod(angle + 0.1309, 0.2618) - 0.1309) * r;
          float coarse = abs(mod(angle + 0.7854, 1.5708) - 0.7854);
          float outside = r - radius;
          float reach = coarse < 0.02 ? 0.08 : 0.035;
          float ticks = (1.0 - smoothstep(thick * 0.5, thick * 0.5 + pixel, fine)) * step(0.0, outside) * (1.0 - smoothstep(reach, reach + pixel, outside));
          float turned = mod((angle - sweep.x) * sign(sweep.y), 6.2832);
          float pie = step(0.001, abs(sweep.y)) * step(turned, abs(sweep.y)) * (1.0 - smoothstep(radius - pixel, radius, r)) * (0.12 + 0.3 * r / radius);
          color = mix(tone, vec3(1.0), max(line, ticks));
          alpha = max(max(line, ticks * 0.7), pie) * amount;`,
        depthTest: false
      })
    );
    this.ring.renderOrder = 6;
    this.ring.frustumCulled = false;

    // Griff: Kugel mit zwei kleinen Pfeilspitzen in Drehrichtung
    const cone = shaded(new THREE.ConeGeometry(0.02, 0.04, 20), MAGENTA);
    this.knob = new THREE.Group();
    this.knob.add(markMesh(shaded(new THREE.SphereGeometry(0.03, 24, 16), MAGENTA), 8), markMesh(cone, 8), markMesh(cone, 8));
    this.angle = new Label();
    this.object.add(this.ring, this.knob, this.angle);
  }

  // Maßlinien für Breite, Tiefe und Höhe
  buildDimensions() {
    this.side = new THREE.Vector2(1, 1); // zum Nutzer zeigende Seiten
    this.sideGoal = new THREE.Vector2(1, 1);
    this.corner = new THREE.Vector2(-1, 1); // Kante für die Höhe
    this.dimensionAmount = 0;
    this.dimensions = ['x', 'z', 'y'].map((axis) => {
      const line = markMesh(shaded(new THREE.BoxGeometry(1, 1, 1), '#FFF'), 5, true);
      const label = new Label();
      this.object.add(line, label);
      return { axis, line, label, reading: 1 };
    });
  }

  // --- Jedes Bild ---------------------------------------------------------------------------------

  // held: id des Griffs, der gerade gezogen wird; hovered: angezielte Griffe
  update(item, tool, eye, delta, held, hovered) {
    // Blendet erst am bisherigen Möbelstück aus und wächst dann am neuen heraus, statt hinüberzuspringen
    if (this.shown < 0.01) this.item = item;
    const here = item && item === this.item;
    this.shown = ease(this.shown, here ? 1 : 0, delta, here ? 12 : 30);
    this.tool = tool;
    this.held = held;
    this.object.visible = this.shown > 0.01;
    if (!this.object.visible) return;

    const { position, rotation } = this.item.object;
    const { size } = this.item;
    this.centre.set(position.x, position.y + size.y / 2, position.z);
    this.zoom = clamp(eye.distanceTo(this.centre) / 2, 0.55, 2.2);
    const toEye = eye.clone().sub(this.centre).applyAxisAngle(UP, -rotation.y);

    this.updateArrows(toEye, rotation.y, delta, hovered);
    this.updateRing(eye, delta, hovered);
    this.updateDimensions(toEye, eye, delta);
  }

  updateArrows(toEye, turn, delta, hovered) {
    const { tool, held, zoom, shown } = this;
    const active = tool === 'move' || tool === 'scale';
    if (active) this.scaling = tool === 'scale'; // beim Ausblenden behalten die Griffe ihre Form
    this.arrows.forEach((arrow) => {
      const { axis, shaft, cone, cube } = arrow;
      // Pfeile zeigen zum Nutzer hin; kleine Seitenwechsel lösen noch kein Umklappen aus
      if (!held && axis !== 'y' && Math.abs(toEye[axis]) > 0.15) arrow.goal = Math.sign(toEye[axis]);
      arrow.way = ease(arrow.way, arrow.goal, delta, 14);
      arrow.outside = ease(arrow.outside, this.scaling ? 1 : 0, delta, 14);
      arrow.amount = ease(arrow.amount, !active ? 0 : held && held !== axis ? 0.12 : 1, delta, 16);
      arrow.swell = ease(arrow.swell, hovered.has(axis) || held === axis ? 1.25 : 1, delta, 30);
      arrow.visible = arrow.amount > 0.01;

      const strength = Math.max(Math.abs(arrow.way), 0.01);
      arrow.direction.copy(AXES[axis]).multiplyScalar(arrow.way < 0 ? -1 : 1).applyAxisAngle(UP, turn);
      arrow.position.copy(this.centre).addScaledVector(arrow.direction, (this.item.size[axis] / 2) * arrow.outside * strength);
      arrow.quaternion.setFromUnitVectors(UP, arrow.direction);
      const length = (0.25 - 0.15 * arrow.outside) * zoom * strength * shown;
      shaft.scale.set(zoom, length, zoom);
      [[cone, 1 - arrow.outside], [cube, arrow.outside]].forEach(([head, part]) => {
        head.visible = part > 0.01;
        head.position.y = length;
        head.scale.setScalar(zoom * arrow.swell * strength * part);
      });
      shaft.material.opacity = cone.material.opacity = cube.material.opacity = arrow.amount * shown;
      arrow.updateMatrixWorld();
    });

    this.hub.position.copy(this.centre);
    this.hub.scale.setScalar(zoom);
    this.hub.material.opacity = this.arrows[1].amount * (1 - this.arrows[1].outside) * shown;

    const pulled = this.arrows.find(({ axis }) => axis === held);
    this.guide.material.opacity = ease(this.guide.material.opacity, pulled ? 1 : 0, delta, 16);
    this.guide.visible = this.guide.material.opacity > 0.01;
    if (pulled) {
      this.guide.position.copy(this.centre);
      this.guide.quaternion.setFromUnitVectors(AXES.x, pulled.direction);
    }
  }

  updateRing(eye, delta, hovered) {
    const { item, held, zoom, ring, knob, angle: label } = this;
    this.radius = ease(this.radius, Math.hypot(item.size.x, item.size.z) / 2 + 0.1, delta, 14);
    this.ringAmount = ease(this.ringAmount, this.tool === 'turn' ? 1 : 0, delta, 14);
    const amount = this.ringAmount * this.shown;
    ring.visible = knob.visible = label.visible = amount > 0.01;
    if (!ring.visible) return;

    const { position, rotation } = item.object;
    const radius = this.radius * (0.7 + 0.3 * amount); // wächst beim Erscheinen aus der Mitte heraus
    const { uniforms } = ring.material;
    ring.position.set(position.x, position.y + 0.012, position.z);
    uniforms.radius.value = radius;
    uniforms.thick.value = 0.0025 * zoom;
    uniforms.amount.value = amount;
    if (held === 'ring') uniforms.sweep.value.set(this.turnStart, rotation.y - this.turnStart);
    else uniforms.sweep.value.y = ease(uniforms.sweep.value.y, 0, delta, 12);

    this.knobSwell = ease(this.knobSwell, held === 'ring' || hovered.has('ring') ? 1.25 : 1, delta, 30);
    knob.position.copy(ring.position);
    knob.children.forEach((part, i) => {
      const side = [0, 1, -1][i];
      const angle = rotation.y + (side * 0.075 * zoom) / radius;
      const tangent = new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle)).multiplyScalar(side || 1);
      part.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
      part.quaternion.setFromUnitVectors(UP, tangent);
      part.scale.setScalar(zoom * this.knobSwell);
      part.material.opacity = amount;
    });

    label.write(`${Math.round(euclideanModulo(radToDeg(item.turn), 360)) % 360}°`);
    label.opacity = amount;
    // Vom Nutzer aus gesehen immer über dem Griff
    const place = knob.position.clone().add(knob.children[0].position);
    const right = new THREE.Vector3().subVectors(place, eye).cross(UP).normalize();
    place.addScaledVector(new THREE.Vector3().subVectors(eye, place).normalize().cross(right), 0.09 * zoom);
    label.align(place, right, eye, 0.06 * zoom);
  }

  updateDimensions(toEye, eye, delta) {
    const { item, zoom, side, sideGoal, corner } = this;
    const { position, rotation } = item.object;
    const { x: width, y: height, z: depth } = item.size;
    this.dimensionAmount = ease(this.dimensionAmount, this.tool === 'turn' ? 0 : 1, delta, 12);
    const amount = this.dimensionAmount * this.shown;

    // Die Höhe steht an der von hier aus linken, vorderen Kante
    const front = new THREE.Vector3(toEye.x, 0, toEye.z).normalize();
    const left = new THREE.Vector3(-front.z, 0, front.x);
    const rate = ([x, z]) => (left.x + front.x * 0.2) * x * width + (left.z + front.z * 0.2) * z * depth;
    const [cornerX, cornerZ] = [[1, 1], [1, -1], [-1, 1], [-1, -1]].reduce((best, next) => (rate(next) > rate(best) ? next : best));
    corner.set(ease(corner.x, cornerX, delta, 14), ease(corner.y, cornerZ, delta, 14));
    // Breite und Tiefe stehen an den zugewandten Seiten. Sieht man eine Seite nur als Kante, wechselt ihr Maß auf die
    // andere Seite der Höhe, sonst lägen beide Schilder übereinander.
    [['x', 'x', width, cornerX], ['y', 'z', depth, cornerZ]].forEach(([key, axis, length, opposite]) => {
      const beyond = Math.abs(toEye[axis]) - length / 2;
      if (beyond > 0.25) sideGoal[key] = Math.sign(toEye[axis]);
      else if (beyond < 0.1) sideGoal[key] = -opposite;
    });
    side.set(ease(side.x, sideGoal.x, delta, 14), ease(side.y, sideGoal.y, delta, 14));

    const gap = 0.03 * zoom;
    const pill = 0.06 * zoom;
    const places = {
      x: { middle: [0, 0.006, side.y * (depth / 2 + gap)], out: [0, 0.4, side.y], length: width },
      z: { middle: [side.x * (width / 2 + gap), 0.006, 0], out: [side.x, 0.4, 0], length: depth },
      y: { middle: [(corner.x * width) / 2 + left.x * gap, height / 2, (corner.y * depth) / 2 + left.z * gap], out: left.toArray(), length: height }
    };
    const right = new THREE.Vector3().subVectors(this.centre, eye).cross(UP).normalize();
    this.dimensions.forEach((dimension) => {
      const { axis, line, label } = dimension;
      const { middle, out, length } = places[axis];
      const along = AXES[axis].clone().applyAxisAngle(UP, rotation.y);
      line.visible = label.visible = amount > 0.01;
      line.position.fromArray(middle).applyAxisAngle(UP, rotation.y).add(position);
      line.quaternion.setFromUnitVectors(AXES.x, along);
      line.scale.set(Math.max(length * amount, 0.001), 0.004 * zoom, 0.004 * zoom);
      line.material.opacity = label.opacity = amount;

      if (axis !== 'y') {
        // Schrift nie auf dem Kopf; umgedreht wird erst bei deutlichem Seitenwechsel
        const facing = along.dot(right);
        if (Math.abs(facing) > 0.1) dimension.reading = Math.sign(facing);
        along.multiplyScalar(dimension.reading);
      }
      label.write(formatLength(length));
      const offset = new THREE.Vector3().fromArray(out).applyAxisAngle(UP, rotation.y).multiplyScalar(pill * 0.85);
      label.align(offset.add(line.position), along, eye, pill);
    });
  }

  // --- Zielen und Ziehen --------------------------------------------------------------------------

  // previous: zuletzt getroffener Griff; er hält den Strahl etwas fest, damit nichts flackert
  hit(ray, kind, previous) {
    if (this.shown < 0.5) return null;
    let best = { miss: { mouse: 0.02, screen: 0.06 }[kind] ?? 0.035 }; // Winkel in Bogenmaß
    const consider = (id, point) => {
      const toPoint = point.clone().sub(ray.origin);
      const miss = toPoint.angleTo(ray.direction) - (id === previous ? 0.007 : 0);
      if (miss < best.miss) best = { type: 'handle', id, point, miss };
    };
    if (this.tool === 'turn') {
      const at = this.onFloor(ray);
      if (at) consider('ring', at.setLength(this.radius).add(this.ring.position));
    } else if (this.tool !== 'color') {
      this.arrows.forEach((arrow) => [0.55, 0.8, 1.05].forEach((part) => consider(arrow.axis, arrow.pointAt(part))));
    }
    return best.type ? best : null;
  }

  // Punkt auf der Ringebene, relativ zur Mitte des Rings
  onFloor(ray) {
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(UP, this.ring.position);
    return ray.intersectPlane(plane, new THREE.Vector3())?.sub(this.ring.position) ?? null;
  }

  start(id, ray) {
    const { item } = this;
    const grab = { type: 'handle', id, item, position: item.position.clone(), scale: item.scale.clone(), turn: item.turn };
    if (id === 'ring') {
      const at = this.onFloor(ray);
      this.turnStart = item.turn;
      return { ...grab, angle: Math.atan2(at.x, at.z), turned: 0, notch: item.turn, step: Math.round(item.turn / (Math.PI / 12)) };
    }
    const arrow = this.arrows.find(({ axis }) => axis === id);
    grab.along = arrow.direction.clone();
    // Von den Ebenen durch die Achse die nehmen, auf die der Strahl steiler trifft
    const sideways = id === 'y' ? new THREE.Vector3(ray.direction.x, 0, ray.direction.z).normalize() : grab.along.clone().cross(UP);
    const flat = id !== 'y' && Math.abs(ray.direction.y) > Math.abs(sideways.dot(ray.direction));
    const normal = flat ? UP.clone() : sideways;
    // Zeigt der Pfeil fast genau zum Nutzer, streift der Strahl beide Ebenen nur, und ein leichtes Neigen der Hand wäre ein
    // riesiger Weg. Dann stellt sich die Ebene so schräg wie nötig: Hand heben schiebt weg, Hand senken holt heran.
    const least = 0.35; // Sinus des kleinsten erlaubten Winkels zwischen Strahl und Ebene
    if (id !== 'y' && Math.abs(normal.dot(ray.direction)) < least) {
      normal.copy(UP).addScaledVector(grab.along, -(least + ray.direction.y) / grab.along.dot(ray.direction)).normalize();
    }
    grab.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, arrow.pointAt(1));
    grab.from = this.alongAxis(grab, ray);
    return grab.from === null ? null : grab;
  }

  alongAxis({ plane, along }, ray) {
    const point = ray.intersectPlane(plane, new THREE.Vector3());
    return point && point.distanceTo(ray.origin) < MAX_REACH ? point.dot(along) : null;
  }

  // Punkt, an dem der Strahl während des Ziehens festhält
  handlePoint(id) {
    const arrow = this.arrows.find(({ axis }) => axis === id);
    return arrow ? arrow.pointAt(1) : this.knob.children[0].getWorldPosition(new THREE.Vector3());
  }

  // notches: Drehung rastet an Vielfachen von 45 Grad ein. Das passt nur im virtuellen Zimmer: Dort liegen die Wände
  // parallel zu den Achsen, in AR nicht. Gibt die passende Rückmeldung zurück: 'snap', 'tick' oder null.
  drag(grab, ray, notches) {
    const { id, item } = grab;
    if (id === 'ring') {
      const at = this.onFloor(ray);
      if (!at) return null;
      const angle = Math.atan2(at.x, at.z);
      grab.turned += turnBetween(grab.angle, angle);
      grab.angle = angle;
      const goal = grab.turn + grab.turned;
      const notch = (Math.round(goal / (Math.PI / 4)) * Math.PI) / 4;
      const held = notch === grab.notch;
      const snapped = notches && Math.abs(goal - notch) < (held ? 0.09 : 0.05); // löst später, als es fängt
      const step = Math.round(goal / (Math.PI / 12));
      const feedback = snapped && !held ? 'snap' : step !== grab.step ? 'tick' : null;
      Object.assign(grab, { step, notch: snapped ? notch : null });
      item.turn = snapped ? notch : goal;
      item.position.copy(grab.position); // an einer Wand weicht es nur so weit aus, wie es der Winkel gerade verlangt
      return feedback;
    }
    const at = this.alongAxis(grab, ray);
    if (at === null) return null;
    const way = at - grab.from;
    if (this.tool !== 'scale') {
      item.position.copy(grab.position).addScaledVector(grab.along, way);
      return null;
    }
    // Die gegenüberliegende Seite bleibt stehen, die gezogene folgt der Hand
    const natural = item.entry.size[id];
    item.scale[id] = clamp(grab.scale[id] + way / natural, MIN_SCALE, maxScale(item.entry)[id]);
    if (id !== 'y') item.position.copy(grab.position).addScaledVector(grab.along, ((item.scale[id] - grab.scale[id]) * natural) / 2);
    return null;
  }
}
