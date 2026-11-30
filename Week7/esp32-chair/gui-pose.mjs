export function rotationFeedback(angles, velocities) {
  if (![...angles, ...velocities].every(v => typeof v === 'number' && Number.isFinite(v))) {
    throw new Error('Invalid manual rotation');
  }
  const rates = velocities.map(Math.abs);
  const tilt = angles.map(Math.abs);
  const fast = Math.max(...rates) >= 90;
  const values = fast ? rates : tilt;
  if (!fast && Math.max(...tilt) < 3) return { axis: null, mode: 'off', rgb: [0, 0, 0] };
  const axis = values.indexOf(Math.max(...values));
  const rgb = [0, 0, 0];
  rgb[axis] = fast ? 255 : 51;
  return { axis: 'xyz'[axis], mode: fast ? 'fast' : 'tilt', rgb };
}
