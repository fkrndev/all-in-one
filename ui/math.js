// Formulas in answers, written as LaTeX. They become MathML, which the web view draws itself. The converter is only loaded for the first one.
let ready = null, loading = null;

function load() {
  return loading ??= import('./vendor/temml.mjs').then(({ default: temml }) => {
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'vendor/temml.css' }));
    ready = temml;
  });
}

/** Whether text between two single dollars is a formula, and not two prices or two variables of a shell. */
export function looksLikeMath(x) {
  if (!x || /^\s|\s$|\n\s*\n/.test(x) || x.length > 400) return false;
  if (/^[A-Za-z]$/.test(x) || /\\[A-Za-z]+/.test(x) || /[\w)}\]]\^[\w({\\-]/.test(x) || /(?:^|[^\w$])[A-Za-z]_[\w{]/.test(x)) return true;
  // Such as "a + b = c": single letters and numbers only.
  return /[=<>+*/-]/.test(x) && /[A-Za-z]/.test(x) && /^[\w\s+\-*/=<>().,|!]+$/.test(x) && !/[A-Za-z]{2}|_/.test(x);
}

/** The node for a formula; `source` is how it was written, shown until it is drawn and when it cannot be. */
export function formula(tex, block, source) {
  const node = document.createElement(block ? 'div' : 'span');
  node.className = block ? 'math block' : 'math';
  node.title = tex;
  node.textContent = source;
  const draw = () => {
    try {
      const out = document.createElement('span');
      // `trust` stays off, so a formula cannot hold links or addresses.
      ready.render(tex, out, { displayMode: block, throwOnError: true, trust: false, maxExpand: 200 });
      node.replaceChildren(...out.childNodes);
    } catch { node.classList.add('raw'); }
  };
  if (ready) draw(); else load().then(draw, () => {});
  return node;
}
