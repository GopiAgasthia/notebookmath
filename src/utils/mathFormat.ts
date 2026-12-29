/**
 * Converts \exp(...) / exp(...) (including \exp\left(...\right) and spacing commands like \!)
 * into superscript power notation e^{...}, matching balanced outer parentheses while keeping
 * inner parentheses and delimiters intact. Leaves words like "expected(...)" and unmatched
 * delimiters untouched.
 */
export function convertExpToPower(expr: string): string {
  if (!/exp/i.test(expr)) return expr;

  const markerRe = /(?<![\\a-zA-Z])\\?exp(?![a-zA-Z])(?!\s*[_^])(?:\s*\\[!,:;])*\s*/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = markerRe.exec(expr)) !== null) {
    const start = match.index;
    const afterMarker = start + match[0].length;

    // Check if followed by \left( or plain (
    let isLeftParen = false;
    let contentStart = -1;

    if (expr.startsWith('\\left(', afterMarker)) {
      isLeftParen = true;
      contentStart = afterMarker + '\\left('.length;
    } else if (expr.startsWith('\\left (', afterMarker)) {
      isLeftParen = true;
      contentStart = afterMarker + '\\left ('.length;
    } else if (expr[afterMarker] === '(') {
      isLeftParen = false;
      contentStart = afterMarker + 1;
    } else {
      continue;
    }

    const closeInfo = isLeftParen
      ? findMatchingLeftRightParen(expr, contentStart)
      : findMatchingPlainParen(expr, contentStart);

    if (!closeInfo) {
      // Unbalanced — leave untouched so delimiter linter can report it
      continue;
    }

    const inner = convertExpToPower(expr.slice(contentStart, closeInfo.innerEnd).trim());
    result += expr.slice(lastIndex, start) + `e^{${inner}}`;
    lastIndex = closeInfo.afterClose;
    markerRe.lastIndex = closeInfo.afterClose;
  }

  result += expr.slice(lastIndex);
  return result;
}

function findMatchingPlainParen(
  expr: string,
  start: number
): { innerEnd: number; afterClose: number } | null {
  let depth = 1;
  for (let i = start; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '\\') {
      // Skip escaped characters like \( or \)
      i++;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        return { innerEnd: i, afterClose: i + 1 };
      }
    }
  }
  return null;
}

function findMatchingLeftRightParen(
  expr: string,
  start: number
): { innerEnd: number; afterClose: number } | null {
  let depth = 1;
  for (let i = start; i < expr.length; i++) {
    if (expr.startsWith('\\left', i) && !/[a-zA-Z]/.test(expr[i + 5] ?? '')) {
      depth++;
      i += 4;
      continue;
    }
    if (expr.startsWith('\\right', i) && !/[a-zA-Z]/.test(expr[i + 6] ?? '')) {
      depth--;
      if (depth === 0) {
        const afterRight = i + 6;
        // Skip optional whitespace before closing ')'
        let j = afterRight;
        while (j < expr.length && /\s/.test(expr[j])) j++;
        if (expr[j] === ')') {
          return { innerEnd: i, afterClose: j + 1 };
        }
        return null;
      }
      i += 5;
      continue;
    }
  }
  return null;
}
