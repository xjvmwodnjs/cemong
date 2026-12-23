'use strict';

function calculate(text) {
  const expression = text.replace(/\s*(?:계산해\s*줘|계산해\s*주세요|얼마야|얼마예요|=)$/, '');
  if (!/^[\d.\s()+\-*/×÷]+$/.test(expression) || !/[\d)]\s*[+*/×÷-]/.test(expression)) return null;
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
