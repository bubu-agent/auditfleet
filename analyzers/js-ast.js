// AuditFleet — JavaScript/TypeScript analyzer (real AST via Acorn).
// Acorn is injected (window.acorn in browser, require('acorn') in Node tests)
// so this module stays dependency-free and testable.
// Pure functions, no DOM, no network.

const KNOWN_GLOBALS = new Set([
  'console', 'window', 'document', 'navigator', 'location', 'history', 'localStorage',
  'sessionStorage', 'fetch', 'XMLHttpRequest', 'WebSocket', 'setTimeout', 'setInterval',
  'clearTimeout', 'clearInterval', 'alert', 'confirm', 'prompt', 'Math', 'JSON', 'Object',
  'Array', 'String', 'Number', 'Boolean', 'Date', 'RegExp', 'Error', 'Promise', 'Map',
  'Set', 'WeakMap', 'WeakSet', 'Symbol', 'BigInt', 'parseInt', 'parseFloat', 'isNaN',
  'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'require', 'module', 'exports',
  'process', 'Buffer', '__dirname', '__filename', 'global', 'globalThis', 'undefined',
  'NaN', 'Infinity', 'URL', 'URLSearchParams', 'FormData', 'Blob', 'File', 'Event',
  'EventTarget', 'addEventListener', 'removeEventListener', 'requestAnimationFrame',
  'structuredClone', 'atob', 'btoa', 'crypto', 'performance', 'queueMicrotask',
  'Intl', 'Proxy', 'Reflect', 'ArrayBuffer', 'Uint8Array', 'DataView', 'TextEncoder',
  'TextDecoder', 'AbortController', 'AbortSignal', 'Headers', 'Request', 'Response',
]);

/**
 * Parse JS/TS-ish code and collect structural facts.
 * @param {object} acorn — the Acorn module (parse method)
 * @param {string} code
 * @param {string} fileName
 * @returns {{ ok: boolean, error?: string, functions: Array, calls: Array, vars: object, loops: Array, assignments: Array, stringLiterals: Array, regexLiterals: Array }}
 */
export function parseJS(acorn, code, fileName) {
  let ast;
  try {
    ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'module', locations: true, allowReturnOutsideFunction: true });
  } catch (e) {
    try {
      ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script', locations: true, allowReturnOutsideFunction: true });
    } catch (e2) {
      return { ok: false, error: e2.message || String(e2), functions: [], calls: [], vars: { declared: new Set(), referenced: new Set() }, loops: [], assignments: [], stringLiterals: [], regexLiterals: [] };
    }
  }

  const facts = {
    ok: true,
    functions: [], calls: [], vars: { declared: new Set(), referenced: new Set() },
    loops: [], assignments: [], stringLiterals: [], regexLiterals: [],
  };

  function walk(node, ctx) {
    if (!node || typeof node.type !== 'string') return;
    const line = node.loc ? node.loc.start.line : 0;

    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const name = node.id ? node.id.name : (ctx.parentProp || 'anonymous');
        if (node.id) facts.vars.declared.add(node.id.name);
        const fn = { name, line, params: node.params.map((p) => p.name || p.type), bodyStatements: 0, complexity: 1, async: !!node.async, generator: !!node.generator };
        facts.functions.push(fn);
        // Parameters are declared variables — register them (incl. destructuring/defaults).
        for (const p of node.params) collectPatternNames(p, facts.vars.declared);
        const prevFn = ctx.fn;
        ctx.fn = fn;
        if (node.body && node.body.type === 'BlockStatement') {
          fn.bodyStatements = node.body.body.length;
          for (const st of node.body.body) walk(st, ctx);
        } else if (node.body) {
          walk(node.body, ctx);
        }
        ctx.fn = prevFn;
        return;
      }
      case 'VariableDeclarator':
        if (node.id && node.id.type === 'Identifier') facts.vars.declared.add(node.id.name);
        if (node.id && node.id.type === 'ObjectPattern') for (const p of node.id.properties) if (p.key) facts.vars.declared.add(p.key.name || p.key.value);
        if (node.id && node.id.type === 'ArrayPattern') for (const el of node.id.elements) if (el && el.type === 'Identifier') facts.vars.declared.add(el.name);
        break;
      case 'Identifier':
        if (ctx.parentType === 'Property' && ctx.parentProp === 'key') break; // object literal key, not a variable use
        if (ctx.parentType === 'ExportSpecifier' && ctx.parentProp === 'exported') break; // export alias, not a use
        if (ctx.parentType !== 'MemberExpression' || ctx.parentProp !== 'property') facts.vars.referenced.add(node.name);
        break;
      case 'CallExpression': {
        const callee = calleeName(node.callee);
        facts.calls.push({ name: callee, line, args: node.arguments.length, code: code.split('\n')[line - 1]?.trim().slice(0, 120) || '' });
        break;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
        facts.loops.push({ type: node.type, line, depth: ctx.loopDepth + 1 });
        ctx.loopDepth++;
        break;
      case 'AssignmentExpression': {
        const target = targetName(node.left);
        facts.assignments.push({ target, line, code: code.split('\n')[line - 1]?.trim().slice(0, 120) || '' });
        break;
      }
      case 'Literal':
        if (typeof node.value === 'string') facts.stringLiterals.push({ value: node.value, line });
        if (node.regex) facts.regexLiterals.push({ pattern: node.regex.pattern, line });
        break;
      case 'IfStatement':
      case 'ConditionalExpression':
      case 'SwitchCase':
      case 'LogicalExpression':
        if (ctx.fn) ctx.fn.complexity++;
        break;
      case 'CatchClause':
        if (node.param === null) facts.calls.push({ name: '__bare_catch__', line, args: 0, code: '' });
        break;
      default:
        break;
    }

    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'range') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const c of child) if (c && typeof c.type === 'string') walk(c, { ...ctx, parentType: node.type, parentProp: key });
      } else if (child && typeof child.type === 'string') {
        walk(child, { ...ctx, parentType: node.type, parentProp: key });
      }
    }
    if (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement' || node.type === 'WhileStatement' || node.type === 'DoWhileStatement') ctx.loopDepth--;
  }

  walk(ast, { loopDepth: 0, fn: null, parentType: null, parentProp: null });
  return facts;
}

function collectPatternNames(node, set) {
  if (!node) return;
  if (node.type === 'Identifier') set.add(node.name);
  else if (node.type === 'ObjectPattern') for (const p of node.properties) collectPatternNames(p.value || p.argument, set);
  else if (node.type === 'ArrayPattern') for (const el of node.elements) collectPatternNames(el, set);
  else if (node.type === 'AssignmentPattern') collectPatternNames(node.left, set);
  else if (node.type === 'RestElement') collectPatternNames(node.argument, set);
}

function calleeName(node) {
  if (!node) return '?';
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression') return calleeName(node.object) + '.' + (node.property.name || node.property.value || '?');
  if (node.type === 'CallExpression') return calleeName(node.callee) + '()';
  return node.type;
}

function targetName(node) {
  if (!node) return '?';
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression') return targetName(node.object) + '.' + (node.property.name || node.property.value || '?');
  return node.type;
}

/**
 * JS-specific findings from parsed facts.
 * @param {object} facts — from parseJS
 * @param {string} code
 * @param {string} fileName
 */
export function analyzeJS(facts, code, fileName) {
  const findings = [];
  const lines = code.split('\n');

  if (!facts.ok) {
    findings.push({
      rule: 'js-parse-error', severity: 'medium', title: 'File does not parse as JavaScript',
      file: fileName, line: 1,
      detail: facts.error || 'Syntax error',
      suggestion: 'Fix the syntax error — unparsable code cannot be audited reliably.',
      confidence: 'high',
    });
    return { findings };
  }

  // Dangerous calls
  const DANGEROUS = [
    { re: /^eval$/, rule: 'js-eval', severity: 'critical', title: 'Use of eval()', suggestion: 'Never eval untrusted strings; use JSON.parse or a safe parser.' },
    { re: /Function$/, rule: 'js-function-ctor', severity: 'high', title: 'Function() constructor (eval-like)', suggestion: 'Avoid dynamic code generation from strings.' },
    { re: /setTimeout$|setInterval$/, rule: 'js-timer-string', severity: 'high', title: 'Timer with string argument', suggestion: 'Pass a function reference, not a string (string form is eval).', needsStringArg: true },
    { re: /document\.write$/, rule: 'js-doc-write', severity: 'high', title: 'document.write()', suggestion: 'Use DOM APIs (textContent / createElement) instead.' },
    { re: /exec$/, rule: 'js-regex-exec', severity: 'info', title: 'RegExp.exec in a loop?', suggestion: '', skip: true },
  ];
  for (const c of facts.calls) {
    if (c.name === '__bare_catch__') {
      findings.push({
        rule: 'js-bare-catch', severity: 'low', title: 'catch without a binding swallows the error silently',
        file: fileName, line: c.line,
        detail: 'An empty catch hides failures.',
        suggestion: 'Log the error or handle it explicitly.', confidence: 'medium',
      });
      continue;
    }
    for (const d of DANGEROUS) {
      if (d.skip) continue;
      if (d.re.test(c.name)) {
        if (d.needsStringArg && !(lines[c.line - 1] || '').includes("'") && !(lines[c.line - 1] || '').includes('"') && !(lines[c.line - 1] || '').includes('`')) continue;
        findings.push({
          rule: d.rule, severity: d.severity, title: d.title, file: fileName, line: c.line,
          detail: c.code, suggestion: d.suggestion, confidence: 'high',
        });
      }
    }
  }

  // Dangerous assignments (innerHTML etc.)
  for (const a of facts.assignments) {
    if (/\.innerHTML$|\.outerHTML$/.test(a.target)) {
      findings.push({
        rule: 'js-inner-html', severity: 'high', title: `Assignment to ${a.target.split('.').pop()} (XSS sink)`,
        file: fileName, line: a.line,
        detail: a.code,
        suggestion: 'Use textContent or a sanitizer (e.g. DOMPurify) for untrusted content.',
        confidence: 'high',
      });
    }
    if (/\.innerHTML$/.test(a.target) && false) { /* unreachable guard */ }
  }

  // == vs ===
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const stripped = raw.replace(/\/\/.*$/, '').replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
    if (/(^|[^\=!<>])==([^=]|$)/.test(stripped)) {
      findings.push({
        rule: 'js-loose-eq', severity: 'low', title: 'Loose equality (==) — type coercion',
        file: fileName, line: lineNo, detail: raw.trim().slice(0, 120),
        suggestion: 'Use === unless coercion is intentional and documented.', confidence: 'medium',
      });
    }
    if (/\bvar\s+[A-Za-z_$]/.test(stripped)) {
      findings.push({
        rule: 'js-var', severity: 'info', title: 'var declaration (function-scoped, hoisted)',
        file: fileName, line: lineNo, detail: raw.trim().slice(0, 120),
        suggestion: 'Prefer const/let for block scoping.', confidence: 'high',
      });
    }
  });

  // Undefined variables (approximate: referenced, never declared, not a known global, not a property)
  for (const name of facts.vars.referenced) {
    if (facts.vars.declared.has(name) || KNOWN_GLOBALS.has(name)) continue;
    // skip names that only appear as property access (handled by walk, but be safe)
    if (/^[A-Z]/.test(name)) continue; // likely a class/constructor from an import
    const lineNo = findFirstUse(lines, name);
    findings.push({
      rule: 'js-undefined-var', severity: 'medium', title: `Possibly undefined variable: ${name}`,
      file: fileName, line: lineNo,
      detail: `'${name}' is used but never declared in this file (may come from an import or a global).`,
      suggestion: 'Declare it or add the missing import.', confidence: 'low',
    });
  }

  // Functions: complexity + length
  for (const fn of facts.functions) {
    if (fn.complexity >= 10) {
      findings.push({
        rule: 'js-complexity', severity: 'medium', title: `High complexity in ${fn.name}() (score ${fn.complexity})`,
        file: fileName, line: fn.line,
        detail: 'Many branches make the function hard to test and review.',
        suggestion: 'Extract helpers or simplify branching.', confidence: 'medium',
      });
    }
    if (fn.bodyStatements > 50) {
      findings.push({
        rule: 'js-long-function', severity: 'low', title: `Long function ${fn.name}() (${fn.bodyStatements} statements)`,
        file: fileName, line: fn.line,
        detail: 'Long functions are harder to test and review.',
        suggestion: 'Split into smaller focused functions.', confidence: 'high',
      });
    }
  }

  // Nested loops (performance)
  for (const loop of facts.loops) {
    if (loop.depth >= 3) {
      findings.push({
        rule: 'js-deep-nesting', severity: 'medium', title: `Deeply nested loop (depth ${loop.depth}) — O(n^${loop.depth}) risk`,
        file: fileName, line: loop.line,
        detail: 'Triple-nested loops scale badly on large inputs.',
        suggestion: 'Restructure with maps/sets or early exits.', confidence: 'medium',
      });
    }
  }

  // SQL string concatenation
  for (const s of facts.stringLiterals) {
    if (/^\s*(SELECT|INSERT|UPDATE|DELETE)\b/i.test(s.value)) {
      const line = lines[s.line - 1] || '';
      if (/\+/.test(line) || /\$\{/.test(line)) {
        findings.push({
          rule: 'js-sql-concat', severity: 'high', title: 'SQL query built by concatenation/interpolation',
          file: fileName, line: s.line,
          detail: line.trim().slice(0, 120),
          suggestion: 'Use parameterized queries.', confidence: 'high',
        });
      }
    }
  }

  // ReDoS: nested quantifiers in regex literals
  for (const r of facts.regexLiterals) {
    if (/(\+\*|\*\+|\+\+|\*\+|\{[^}]*\}\+|\(\?[^)]*[+*][^)]*\)[+*])/.test(r.pattern) || /\([^)]*[+*]\)[+*]/.test(r.pattern)) {
      findings.push({
        rule: 'js-redos', severity: 'medium', title: 'Regex with nested quantifiers (ReDoS risk)',
        file: fileName, line: r.line,
        detail: `/${r.pattern}/`,
        suggestion: 'Simplify the pattern or add input length limits and timeouts.', confidence: 'low',
      });
    }
  }

  return { findings };
}

function findFirstUse(lines, name) {
  const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i + 1;
  return 1;
}
