// Arithmetic only. Never interpret input as JavaScript.
export function calculate(text, initial = 0) {
  const source = text.trim();
  if (!source || source.length > 128) throw Error('请输入 1–128 个字符的算式。');
  const relative = /^([+\-*/])=/.exec(source);
  let i = relative ? 2 : 0;
  function peek() {
    while (/\s/.test(source[i] ?? '')) i++;
    return source[i];
  }
  function atom() {
    const c = peek();
    if (c === '+' || c === '-') {
      i++;
      return (c === '-' ? -1 : 1) * atom();
    }
    if (c === '(') {
      i++;
      const value = expression();
      if (peek() !== ')') throw Error('缺少右括号。');
      i++;
      return value;
    }
    const match = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(source.slice(i));
    if (!match) throw Error('请输入数字、括号和四则运算符。');
    i += match[0].length;
    return Number(match[0]);
  }
  function apply(a, op, b) {
    if (op === '/' && b === 0) throw Error('除数不能为零。');
    const result = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : a / b;
    if (!Number.isFinite(result)) throw Error('数值超出范围。');
    return result;
  }
  function expression(min = 1) {
    let value = atom();
    while (true) {
      const op = peek();
      const rank = op === '+' || op === '-' ? 1 : op === '*' || op === '/' ? 2 : 0;
      if (rank < min) return value;
      i++;
      value = apply(value, op, expression(rank + 1));
    }
  }
  const value = expression();
  if (peek() !== undefined || !Number.isFinite(value)) throw Error('算式无效或数值超出范围。');
  return relative ? apply(Number(initial), relative[1], value) : value;
}
