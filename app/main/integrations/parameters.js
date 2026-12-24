'use strict';
const object = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// 실행기에서 읽는 JSON Schema 필드의 형식만 제한한다.
function validParameters(s, depth = 0) {
  if (!object(s) || depth > 32) return false;
  if (s.required !== undefined && !(Array.isArray(s.required) && s.required.every((v) => typeof v === 'string'))) return false;
  if (s.enum !== undefined && !Array.isArray(s.enum)) return false;
  if (s.properties !== undefined && (!object(s.properties) ||
    !Object.entries(s.properties).every(([k, v]) => k !== '__proto__' && validParameters(v, depth + 1)))) return false;
  return s.items === undefined || validParameters(s.items, depth + 1);
}
module.exports = { validParameters };
