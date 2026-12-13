import { advanceSpring, armMatrices, bendEarPoint, prepareSleeve, earTarget, transformPoint, multiply } from './kinematics.mjs';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const unit = value => clamp(value, 0, 1);

function centerOf(vertices) {
  let x = 0;
  let y = 0;
  for (let i = 0; i < vertices.length; i += 2) {
    x += vertices[i];
    y += vertices[i + 1];
  }
  return [x / (vertices.length / 2), y / (vertices.length / 2)];
}

/** Adapts a custom reference mesh, soft sleeve, and ear rig to the Cubism Core model used by Sentio. */
export function createRobotAppearance(model, settings, meshData) {
  if (settings.version !== 1) throw new Error('Unsupported custom rig appearance version');

  const { drawables, parameters, canvasinfo: canvas } = model;
  const { PixelsPerUnit: pixelsPerUnit, CanvasOriginX: originX, CanvasOriginY: originY } = canvas;
  const findIndex = (ids, id) => {
    const index = ids.indexOf(id);
    if (index < 0) throw new Error('Unknown custom rig model ID: ' + id);
    return index;
  };
  const drawableIndex = id => findIndex(drawables.ids, id);
  const parameterIndex = id => findIndex(parameters.ids, id);
  const saved = parameters.values.slice();
  parameters.values.set(parameters.defaultValues);
  model.update();
  const rest = drawables.vertexPositions.map(vertices => vertices.slice());
  parameters.values.set(saved);
  model.update();

  const source = drawables.vertexPositions.map(vertices => vertices.slice());
  const sourceOpacity = drawables.opacities.slice();
  const sourceOrder = drawables.renderOrders.slice();
  const drawOrder = Array.from({ length: drawables.count }, (_, index) => index);
  const controls = settings.parameters.map(control => ({ ...control, index: parameterIndex(control.id) }));
  const limit = ({ index, scale, offset }, value) => (
    clamp(value * scale + offset, parameters.minimumValues[index], parameters.maximumValues[index])
  );
  const states = controls.map(control => ({ value: limit(control, parameters.values[control.index]), velocity: 0 }));
  const inputs = new Float32Array(controls.length);
  let lastTime = 0;

  const frame = settings.referenceFrame;
  const referenceToCore = [
    frame.scale / pixelsPerUnit, 0, 0, -frame.scale / pixelsPerUnit,
    (frame.origin[0] - originX) / pixelsPerUnit, (originY - frame.origin[1]) / pixelsPerUnit,
  ];
  const toReference = ([x, y]) => [
    (x * pixelsPerUnit + originX - frame.origin[0]) / frame.scale,
    (-y * pixelsPerUnit + originY - frame.origin[1]) / frame.scale,
  ];
  const toCore = ([x, y]) => [
    (x * frame.scale + frame.origin[0] - originX) / pixelsPerUnit,
    -(y * frame.scale + frame.origin[1] - originY) / pixelsPerUnit,
  ];
  const groups = settings.groups.flatMap(group => group.drawables.map(id => {
    const index = drawableIndex(id);
    const follow = drawableIndex(group.follow);
    const deform = drawableIndex(group.deformFollow ?? id);
    const { positions, uvs } = meshData[group.mesh];
    if (positions.length !== rest[index].length || uvs.length !== positions.length) {
      throw new Error('Custom rig mesh size mismatch: ' + id);
    }
    const pivot = [(group.pivot[0] - originX) / pixelsPerUnit, -(group.pivot[1] - originY) / pixelsPerUnit];
    const desired = new Float64Array(positions.length);
    for (let i = 0; i < positions.length; i += 2) {
      desired[i] = pivot[0] + (positions[i] - pivot[0]) * group.scaleX;
      desired[i + 1] = pivot[1] + (positions[i + 1] - pivot[1]) * group.scaleY;
    }
    const center = centerOf(desired);
    const baseCenter = centerOf(rest[index]);
    const local = new Float64Array(desired.length);
    const rigSource = [];
    for (let i = 0; i < desired.length; i += 2) {
      local[i] = desired[i] - center[0];
      local[i + 1] = desired[i + 1] - center[1];
      if (group.bone || group.ear) {
        rigSource.push(toReference([desired[i] + group.offsetX / pixelsPerUnit, desired[i + 1] - group.offsetY / pixelsPerUnit]));
      }
    }
    const visibility = group.visibility && {
      ...group.visibility,
      indices: (group.visibility.parameters ?? [group.visibility.parameter]).map(parameterIndex),
    };
    let mouth;
    if (group.mouthShape) {
      const shape = group.mouthShape;
      const xs = [];
      const ys = [];
      for (let i = 0; i < desired.length; i += 2) {
        xs.push(desired[i]);
        ys.push(desired[i + 1]);
      }
      mouth = {
        ...shape,
        index: parameterIndex(shape.parameter),
        formIndex: parameterIndex(shape.formParameter),
        anchorX: (Math.min(...xs) + Math.max(...xs)) / 2 - center[0],
        anchorY: Math.max(...ys) - (Math.max(...ys) - Math.min(...ys)) * shape.anchor - center[1],
      };
    }
    const eye = group.eyeShape && {
      ...group.eyeShape,
      index: parameterIndex(group.eyeShape.openParameter),
      gazeXIndex: parameterIndex(group.eyeShape.gazeX),
      gazeYIndex: parameterIndex(group.eyeShape.gazeY),
      center: toCore(group.eyeShape.anchor),
    };
    drawables.vertexUvs[index].set(uvs);
    const arm = group.bone && settings.rig.arms[group.bone.side];
    return {
      index, follow, deform, baseCenter, local, visibility, mouth, eye, rigSource,
      sleeve: group.bone?.part === 'sleeve'
        ? prepareSleeve(rigSource, arm.shoulder, arm.elbow, group.bone.bendRadius) : null,
      locked: group.deformFollow !== undefined,
      bone: group.bone,
      ear: group.ear && {
        ...group.ear,
        angle: { value: 0, velocity: 0 },
        flex: { value: 0, velocity: 0 },
        stretch: { value: 1, velocity: 0 },
      },
      offsetX: center[0] - baseCenter[0] + group.offsetX / pixelsPerUnit,
      offsetY: center[1] - baseCenter[1] - group.offsetY / pixelsPerUnit,
      order: group.renderOrder,
    };
  }));

  const matrixIndices = new Set(groups.flatMap(group => [group.follow, group.deform]));
  const bases = [];
  const matrices = new Array(drawables.count);
  const centers = new Array(drawables.count);
  for (const index of matrixIndices) {
    const vertices = rest[index];
    const [cx, cy] = centerOf(vertices);
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (let i = 0; i < vertices.length; i += 2) {
      const x = vertices[i] - cx;
      const y = vertices[i + 1] - cy;
      xx += x * x;
      xy += x * y;
      yy += y * y;
    }
    const determinant = xx * yy - xy * xy;
    if (Math.abs(determinant) < 1e-18) throw new Error('Degenerate custom rig mesh: ' + drawables.ids[index]);
    bases.push({ index, cx, cy, xx, xy, yy, determinant });
    matrices[index] = new Float64Array(6);
    centers[index] = [0, 0];
  }
  const fixedOrder = new Set(groups.map(group => group.index)).size === drawables.count;
  let sortedOrders;
  const arms = Object.entries(settings.rig.arms).map(([side, arm]) => ({
    side, ...arm, upperIndex: parameterIndex(arm.upperParameter), elbowIndex: parameterIndex(arm.elbowParameter),
  }));
  const armIndices = arms.flatMap(arm => [arm.upperIndex, arm.elbowIndex]);
  const armInputs = new Float32Array(armIndices.length);
  const bodyIndex = drawableIndex('BODY');
  const ears = groups.filter(group => group.ear);
  const earInputs = ears.length && ['ParamAngleZ', 'ParamAngleX', 'ParamMouthOpenY'].map(parameterIndex);
  let previousHead = 0;

  function updateGeometry() {
    for (const { index } of groups) {
      drawables.vertexPositions[index].set(source[index]);
      drawables.opacities[index] = sourceOpacity[index];
    }
    drawables.renderOrders.set(sourceOrder);
    // The replacement arm rig owns these parameters. Zero them while Cubism deforms the source model.
    armIndices.forEach((index, i) => {
      armInputs[i] = parameters.values[index];
      parameters.values[index] = 0;
    });
    drawables.resetDynamicFlags();
    try {
      model.update();
    } finally {
      armIndices.forEach((index, i) => { parameters.values[index] = armInputs[i]; });
    }
    for (const { index } of groups) source[index].set(drawables.vertexPositions[index]);
    sourceOpacity.set(drawables.opacities);
    sourceOrder.set(drawables.renderOrders);

    for (const { index, cx, cy, xx, xy, yy, determinant } of bases) {
      const vertices = rest[index];
      const current = drawables.vertexPositions[index];
      let sumX = 0;
      let sumY = 0;
      let ux = 0;
      let uy = 0;
      let vx = 0;
      let vy = 0;
      for (let i = 0; i < vertices.length; i += 2) {
        const x = vertices[i] - cx;
        const y = vertices[i + 1] - cy;
        sumX += current[i];
        sumY += current[i + 1];
        ux += current[i] * x;
        uy += current[i] * y;
        vx += current[i + 1] * x;
        vy += current[i + 1] * y;
      }
      const a = (ux * yy - uy * xy) / determinant;
      const b = (uy * xx - ux * xy) / determinant;
      const c = (vx * yy - vy * xy) / determinant;
      const d = (vy * xx - vx * xy) / determinant;
      const center = centers[index];
      center[0] = sumX / (vertices.length / 2);
      center[1] = sumY / (vertices.length / 2);
      const m = matrices[index];
      m[0] = a;
      m[1] = b;
      m[2] = c;
      m[3] = d;
      m[4] = center[0] - a * cx - b * cy;
      m[5] = center[1] - c * cx - d * cy;
    }

    const poses = Object.fromEntries(arms.map(arm => {
      const upper = parameters.values[arm.upperIndex] * arm.upperDegrees;
      const bend = parameters.values[arm.elbowIndex] * arm.elbowDegrees;
      const level = unit((Math.abs(upper) + Math.abs(bend) - 0.5) / 3.5);
      return [arm.side, { matrices: armMatrices(arm.shoulder, arm.elbow, upper, bend), bend, activity: level * level * (3 - 2 * level) }];
    }));
    const body = multiply(matrices[bodyIndex], referenceToCore);
    for (const group of groups) {
      const { index, bone, ear, eye, mouth, visibility } = group;
      const out = drawables.vertexPositions[index];
      if (bone) {
        const pose = poses[bone.side];
        const points = group.sleeve ? group.sleeve(pose.bend) : group.rigSource;
        const m = multiply(body, pose.matrices[group.sleeve ? 'upper' : bone.part]);
        for (let i = 0; i < points.length; i++) {
          const point = points[i];
          out[i * 2] = m[0] * point[0] + m[1] * point[1] + m[4];
          out[i * 2 + 1] = m[2] * point[0] + m[3] * point[1] + m[5];
        }
        const usesActivity = ['upper', 'elbow', 'socket'].includes(bone.part);
        drawables.opacities[index] = bone.part === 'rest' ? 1 - pose.activity : usesActivity ? pose.activity : 1;
        setVisible(index);
      } else if (ear) {
        const head = multiply(matrices[group.follow], referenceToCore);
        for (let i = 0; i < group.rigSource.length; i++) {
          const point = bendEarPoint(group.rigSource[i], ear.pivot, ear.angle.value, ear.flex.value, ear.height, ear.stretch.value);
          out[i * 2] = head[0] * point[0] + head[1] * point[1] + head[4];
          out[i * 2 + 1] = head[2] * point[0] + head[3] * point[1] + head[5];
        }
        drawables.opacities[index] = 1;
        setVisible(index);
      } else {
        const local = matrices[group.deform];
        const follow = matrices[group.follow];
        const shiftX = follow[0] * group.offsetX + follow[1] * group.offsetY;
        const shiftY = follow[2] * group.offsetX + follow[3] * group.offsetY;
        const center = group.locked ? transformPoint(local, group.baseCenter) : centers[index];
        let height = 1;
        let width = 1;
        if (mouth) {
          const level = unit((parameters.values[mouth.index] - mouth.min) / (mouth.max - mouth.min));
          height = mouth.minHeight + (mouth.maxHeight - mouth.minHeight) * level ** mouth.response;
          width = mouth.width + parameters.values[mouth.formIndex] * mouth.formWidth;
        }
        const anchor = eye && eye.center[1] - group.baseCenter[1] - group.offsetY;
        const openness = eye && 0.08 + 0.92 * unit(parameters.values[eye.index]) ** 0.65;
        const gazeX = eye && parameters.values[eye.gazeXIndex] * eye.gazePixels * frame.scale / pixelsPerUnit;
        const gazeY = eye && parameters.values[eye.gazeYIndex] * eye.gazePixels * frame.scale / pixelsPerUnit;
        for (let i = 0; i < out.length; i += 2) {
          let x = group.local[i];
          let y = group.local[i + 1];
          if (mouth) {
            x = mouth.anchorX + (x - mouth.anchorX) * width;
            y = mouth.anchorY + (y - mouth.anchorY) * height;
          }
          if (eye) {
            y = anchor + (y - anchor) * openness + gazeY;
            x += gazeX;
          }
          out[i] = center[0] + local[0] * x + local[1] * y + shiftX;
          out[i + 1] = center[1] + local[2] * x + local[3] * y + shiftY;
        }
        if (visibility) {
          const value = Math.max(...visibility.indices.map(parameter => parameters.values[parameter]));
          const amount = visibility.step ? Number(value >= visibility.min) : unit((value - visibility.min) / (visibility.max - visibility.min));
          drawables.opacities[index] *= visibility.invert ? 1 - amount : amount;
        }
        if (eye || drawables.ids[index] === 'JIEMAO2' || drawables.ids[index] === 'xinhao4') {
          const amount = visibility ? unit((parameters.values[visibility.indices[0]] - visibility.min) / (visibility.max - visibility.min)) : 1;
          drawables.opacities[index] = visibility?.invert ? 1 - amount : amount;
          setVisible(index);
        }
      }
      drawables.renderOrders[index] = group.order;
      // Cubism's clipping and draw passes read the updated opacity, vertices and render order flags.
      drawables.dynamicFlags[index] |= 52;
    }

    // The SDK indexes a fixed-size array by draw order. V5 supplies sort keys, which can repeat.
    if (sortedOrders) {
      drawables.renderOrders.set(sortedOrders);
    } else {
      drawOrder.sort((a, b) => drawables.renderOrders[a] - drawables.renderOrders[b] || a - b);
      drawOrder.forEach((index, order) => { drawables.renderOrders[index] = order; });
      if (fixedOrder) sortedOrders = drawables.renderOrders.slice();
    }
  }

  function setVisible(index) {
    if (drawables.opacities[index] > 0) drawables.dynamicFlags[index] |= 1;
    else drawables.dynamicFlags[index] &= ~1;
  }

  return (timeMs, context = { activity: 'Idle', elapsedSeconds: timeMs / 1000 }) => {
    const milliseconds = clamp(timeMs - lastTime, 0, 80);
    lastTime = timeMs;
    controls.forEach((control, i) => {
      inputs[i] = parameters.values[control.index];
      const target = limit(control, inputs[i]);
      const state = states[i];
      if (control.spring && control.smoothMs > 0) {
        states[i] = advanceSpring(state, target, milliseconds / 1000, 4600 / control.smoothMs, control.maxSpeed);
      } else {
        state.value = control.smoothMs > 0 ? state.value + (target - state.value) * (1 - Math.exp(-milliseconds / control.smoothMs)) : target;
        state.velocity = 0;
      }
      parameters.values[control.index] = clamp(states[i].value, parameters.minimumValues[control.index], parameters.maximumValues[control.index]);
    });
    if (earInputs) {
      const head = parameters.values[earInputs[0]] + parameters.values[earInputs[1]] * .3;
      const inertia = milliseconds > 0 ? clamp((head - previousHead) / milliseconds * -18, -3, 3) : 0;
      previousHead = head;
      for (const { ear } of ears) {
        const target = earTarget(timeMs / 1000, ear.side, context.activity, context.elapsedSeconds, unit(parameters.values[earInputs[2]]));
        ear.angle = advanceSpring(ear.angle, target.angle - head * .1 + inertia, milliseconds / 1000, 22, 130);
        // Softer tips lag behind the base, then settle without flapping continuously.
        ear.flex = advanceSpring(ear.flex, target.flex - ear.angle.velocity * .035, milliseconds / 1000, 17, 110);
        ear.stretch = advanceSpring(ear.stretch, target.stretch, milliseconds / 1000, 20, .3);
      }
    }
    try {
      updateGeometry();
    } finally {
      controls.forEach((control, i) => { parameters.values[control.index] = inputs[i]; });
    }
  };
}

