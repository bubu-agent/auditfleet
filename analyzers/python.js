// AuditFleet — Python analyzer (indentation-aware, line-based heuristics).
// No Python runtime needed: parses structure from indentation + regex.
// Pure functions, no DOM, no network.

const INDENT_UNIT = 4;

/**
 * Parse a Python file into structural facts.
 * @param {string} code
 * @param {string} fileName
 * @returns {{ functions: Array, imports: Array, calls: Array, lines: string[] }}
 */
export function parsePython(code, fileName) {
  const lines = code.split('\n');
  const functions = [];
  const imports = [];
  const calls = [];
  let currentFn = null;

  const fnRe = /^(\s*)(async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:->[^:]*)?:/;
  const classRe = /^(\s*)class\s+([A-Za-z_][A-Za-z0-9_]*)\s*[\(:]/;
  const importRe = /^\s*(?:import\s+([A-Za-z0-9_\., ]+)|from\s+([A-Za-z0-9_\.]+)\s+import\s+(.+))/;
  const callRe = /\b([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = raw.replace(/\t/g, '    ');
    const indent = (line.match(/^ */)[0].length / INDENT_UNIT) | 0;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;

    const fnM = line.match(fnRe);
    if (fnM) {
      const fn = {
        name: fnM[3], line: lineNo, indent, params: fnM[4].trim(),
        async: !!fnM[2], bodyLines: 0, complexity: 1, docstring: false, returns: 0,
      };
      functions.push(fn);
      currentFn = fn;
    } else if (currentFn && indent > currentFn.indent) {
      currentFn.bodyLines++;
      if (/^(if|elif|for|while|except|with)\b/.test(trimmed)) currentFn.complexity++;
      if (/(\band\b|\bor\b)/.test(trimmed)) currentFn.complexity++;
      if (/^"""/.test(trimmed) || /^'''/.test(trimmed)) currentFn.docstring = true;
      if (/^return\b/.test(trimmed)) currentFn.returns++;
    } else if (currentFn && indent <= currentFn.indent && trimmed && !trimmed.startsWith('@')) {
      currentFn = null;
    }

    const impM = line.match(importRe);
    if (impM) imports.push({ line: lineNo, text: trimmed });

    let m;
    callRe.lastIndex = 0;
    while ((m = callRe.exec(line)) !== null) {
      calls.push({ name: m[1], line: lineNo, indent });
    }
  });

  // class defs are structural too
  lines.forEach((raw, idx) => {
    const m = raw.match(classRe);
    if (m) functions.push({ name: m[2], line: idx + 1, indent: (m[1].length / INDENT_UNIT) | 0, params: '', isClass: true, bodyLines: 0, complexity: 1, docstring: false, returns: 0 });
  });

  return { functions, imports, calls, lines };
}

/**
 * Python-specific findings from parsed facts + raw lines.
 * @param {string} code
 * @param {string} fileName
 * @param {{ functions: Array, imports: Array, calls: Array, lines: string[] }} facts
 */
export function analyzePython(code, fileName, facts) {
  const findings = [];
  const { functions, imports, calls, lines } = facts;

  for (const fn of functions) {
    if (fn.isClass) continue;
    // Mutable default argument
    if (/(=\s*\[\s*\]|=\s*\{\s*\}|=\s*set\(\s*\))/ .test(fn.params)) {
      findings.push({
        rule: 'py-mutable-default', severity: 'high', title: `Mutable default argument in ${fn.name}()`,
        file: fileName, line: fn.line,
        detail: `def ${fn.name}(${fn.params}) — a list/dict/set default is shared across calls.`,
        suggestion: 'Use None as the default and create the collection inside the function body.',
        confidence: 'high',
      });
    }
    // Long function
    if (fn.bodyLines > 50) {
      findings.push({
        rule: 'py-long-function', severity: 'low', title: `Long function ${fn.name}() (${fn.bodyLines} lines)`,
        file: fileName, line: fn.line,
        detail: 'Functions over ~50 lines are harder to test and review.',
        suggestion: 'Split it into smaller focused functions.', confidence: 'high',
      });
    }
    // High complexity
    if (fn.complexity >= 10) {
      findings.push({
        rule: 'py-complexity', severity: 'medium', title: `High complexity in ${fn.name}() (score ${fn.complexity})`,
        file: fileName, line: fn.line,
        detail: 'Many branches make the function hard to reason about and test.',
        suggestion: 'Extract helper functions or simplify the branching.', confidence: 'medium',
      });
    }
    // Missing docstring on a public function
    if (!fn.name.startsWith('_') && !fn.docstring && fn.bodyLines >= 5) {
      findings.push({
        rule: 'py-no-docstring', severity: 'info', title: `Public function ${fn.name}() has no docstring`,
        file: fileName, line: fn.line,
        detail: 'A one-line docstring makes the function self-documenting.',
        suggestion: 'Add a docstring describing what it does and what it returns.', confidence: 'medium',
      });
    }
    // No return at all in a non-trivial function
    if (fn.bodyLines >= 8 && fn.returns === 0 && !fn.name.startsWith('_')) {
      findings.push({
        rule: 'py-no-return', severity: 'info', title: `${fn.name}() never returns a value`,
        file: fileName, line: fn.line,
        detail: 'A function this long that returns nothing may be doing too much implicitly.',
        suggestion: 'Consider returning a result or splitting side effects out.', confidence: 'low',
      });
    }
  }

  // Dangerous calls
  const emitted = new Set();
  const DANGEROUS = [
    { re: /\beval\s*\(/, rule: 'py-eval', severity: 'critical', title: 'Use of eval()', suggestion: 'Never eval untrusted input; use ast.literal_eval for data.' },
    { re: /\bexec\s*\(/, rule: 'py-exec', severity: 'critical', title: 'Use of exec()', suggestion: 'Avoid exec; refactor to explicit code paths.' },
    { re: /os\.system\s*\(/, rule: 'py-os-system', severity: 'high', title: 'os.system() shell call', suggestion: 'Use subprocess.run with a list of arguments and shell=False.' },
    { re: /shell\s*=\s*True/, rule: 'py-shell-true', severity: 'high', title: 'subprocess with shell=True', suggestion: 'Pass arguments as a list and keep shell=False.' },
    { re: /pickle\.loads?\s*\(/, rule: 'py-pickle', severity: 'high', title: 'pickle load of untrusted data', suggestion: 'Never unpickle data you did not produce; use json instead.' },
    { re: /hashlib\.(md5|sha1)\s*\(/, rule: 'py-weak-hash', severity: 'medium', title: 'Weak hash (md5/sha1)', suggestion: 'Use sha256 or stronger for anything security-sensitive.' },
    { re: /random\.random\s*\(|random\.randint\s*\(/, rule: 'py-random-security', severity: 'low', title: 'random used (not secrets module)', suggestion: 'For tokens/passwords use the secrets module instead of random.' },
    { re: /verify\s*=\s*False/, rule: 'py-verify-false', severity: 'high', title: 'TLS verification disabled', suggestion: 'Never ship verify=False; fix the certificate problem instead.' },
  ];
  for (const c of calls) {
    const line = lines[c.line - 1] || '';
    for (const d of DANGEROUS) {
      if (d.re.test(line)) {
        const key = d.rule + ':' + c.line;
        if (emitted.has(key)) break;
        emitted.add(key);
        findings.push({
          rule: d.rule, severity: d.severity, title: d.title, file: fileName, line: c.line,
          detail: line.trim().slice(0, 120), suggestion: d.suggestion, confidence: 'high',
        });
        break;
      }
    }
  }

  // Bare except / SQL string formatting
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = raw.trim();
    if (/^except\s*:/.test(line)) {
      findings.push({
        rule: 'py-bare-except', severity: 'medium', title: 'Bare except: clause', file: fileName, line: lineNo,
        detail: 'A bare except swallows KeyboardInterrupt and SystemExit too.',
        suggestion: 'Catch a specific exception, or at least `except Exception:`.', confidence: 'high',
      });
    }
    if (/\.execute\s*\(\s*f['"]/.test(line) || /\.execute\s*\(\s*['"][^'"]*%/.test(line)) {
      findings.push({
        rule: 'py-sql-format', severity: 'high', title: 'SQL built with string formatting', file: fileName, line: lineNo,
        detail: 'Interpolating values into SQL enables injection.',
        suggestion: 'Use parameterized queries (placeholders) instead.', confidence: 'high',
      });
    }
    if (/open\s*\([^)]*\)\s*$/ .test(line) && !/with\s+open/.test(line) && line.includes('open(')) {
      findings.push({
        rule: 'py-open-no-with', severity: 'low', title: 'open() without a with-block', file: fileName, line: lineNo,
        detail: 'The file may stay open on exceptions.',
        suggestion: 'Use `with open(...) as f:` so it always closes.', confidence: 'medium',
      });
    }
  });

  // Unused imports (heuristic: imported name never appears elsewhere)
  for (const imp of imports) {
    const names = imp.text.replace(/^(import|from)\s+/, '').split(/[,\s]+/).filter(Boolean)
      .map((n) => n.replace(/^(as\s+)?/, '').replace(/\..*$/, ''));
    for (const name of names) {
      if (!name || name === 'import' || name === 'from') continue;
      const used = lines.some((l, i) => i !== imp.line - 1 && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(l));
      if (!used) {
        findings.push({
          rule: 'py-unused-import', severity: 'low', title: `Unused import: ${name}`, file: fileName, line: imp.line,
          detail: `Imported on line ${imp.line} but never used in this file.`,
          suggestion: 'Remove the import.', confidence: 'medium',
        });
        break;
      }
    }
  }

  return { findings };
}
