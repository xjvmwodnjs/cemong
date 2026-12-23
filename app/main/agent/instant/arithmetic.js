'use strict';

function looksLikeDateOrPhone(s) {
  const md = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (md) return Number(md[1]) >= 1 && Number(md[1]) <= 12 && Number(md[2]) >= 1 && Number(md[2]) <= 31 && Number(md[1]) % Number(md[2]) !== 0;
  return /^(?:19|20)\d{2}[-/.]\d{1,2}(?:[-/.]\d{1,2})?$/.test(s) || /^0\d/.test(s) || /^\d{2,4}-\d{3,4}-\d{4}$/.test(s);
}

function calculate(text) {
  const expression = text.replace(/\s*(?:계산해\s*줘|계산해\s*주세요|얼마야|얼마예요|=)$/, '');
  if (!/^[\d.\s()+\-*/×÷]+$/.test(expression) || !/[\d)]\s*[+*/×÷-]/.test(expression)) return null;
  // 12/24, 2026-12-24, 010-1234-5678은 셈이 아니라 날짜와 전화번호다. 계산해 달라고 했을 때만 셈으로 본다.
  if (expression === text && looksLikeDateOrPhone(expression.trim())) return null;
  const tokens = expression.match(/\d+(?:\.\d+)?|\.\d+|\S/g) || [];
  let index = 0;
  let error;

  // 소수는 분수로 계산해 마지막에 표시할 때만 반올림한다.
  function atom() {
    const token = tokens[index++];
    if (token === '+' || token === '-') {
      const value = atom();
      return value && [token === '-' ? -value[0] : value[0], value[1]];
    }
    if (token === '(') {
      const value = expr(0);
      return tokens[index++] === ')' ? value : null;
    }
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(token || '')) return null;
    const [whole, fraction = ''] = token.split('.');
    return [BigInt(whole + fraction), 10n ** BigInt(fraction.length)];
  }

  function expr(level) {
    const operators = level === 0 ? ['+', '-'] : ['*', '/', '×', '÷'];
    const operand = level === 0 ? () => expr(1) : atom;
    let left = operand();
    while (left && operators.includes(tokens[index])) {
      const op = tokens[index++];
      const right = operand();
      if (!right) return null;
      const [a, b] = left;
      const [c, d] = right;
      if (op === '+' || op === '-') left = [a * d + (op === '+' ? c : -c) * b, b * d];
      else if (op === '*' || op === '×') left = [a * c, b * d];
      else if (c === 0n) error = 'zero';
      else left = [a * d, b * c];
    }
    return left;
  }

  const result = expr(0);
  if (!result || index !== tokens.length) return null;
  const [n, d] = result;
  if (!error && (n / d > 9007199254740991n || n / d < -9007199254740991n)) error = 'large';
  const value = n % d === 0n ? String(n / d) : String(Number((Number(n) / Number(d)).toPrecision(15)));
  return { kind: 'math', error, value };
}

module.exports = { calculate };
