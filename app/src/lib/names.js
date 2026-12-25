const NAME_MAX = 12;

const PROJECT_NAME_MAX = 30;

// One line, no control or text-direction characters, at most max characters.
function cleanName(value, max = NAME_MAX) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, max).join('').trim();
}

module.exports = { NAME_MAX, PROJECT_NAME_MAX, cleanName };
