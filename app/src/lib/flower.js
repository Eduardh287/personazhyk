// The flower the pet waters. It grows by one stage for each day it gets water, and stays grown.
const STAGES = 6; // 0 is a sprout, the last one is in bloom

const NEW_FLOWER = Object.freeze({ stage: 0, day: '' });

const dayOf = (date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

function checkFlower(value) {
  const stage = Number.isInteger(value?.stage) ? Math.max(0, Math.min(value.stage, STAGES - 1)) : 0;
  return { stage, day: typeof value?.day === 'string' ? value.day.slice(0, 10) : '' };
}

// Returns the same object when nothing changes, so the caller knows there is nothing to save.
function water(flower, date) {
  const day = dayOf(date);
  if (flower.day === day || flower.stage >= STAGES - 1) return flower;
  return { stage: flower.stage + 1, day };
}

module.exports = { STAGES, NEW_FLOWER, checkFlower, water };
