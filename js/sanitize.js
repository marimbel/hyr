// Cleans HTML before it goes back into the page. Used for the edited resume,
// which is saved as HTML and could contain anything pasted into it or loaded
// from a backup file. Only simple formatting tags survive, with no event
// handlers, scripts, styles from outside, or javascript: links.
const ALLOWED_TAGS = new Set([
  "H1", "H2", "H3", "P", "DIV", "SPAN", "UL", "OL", "LI", "B", "STRONG", "I", "EM", "U", "BR", "A",
]);
const ALLOWED_ATTRS = { A: ["href"], "*": ["class", "style"] };
const SAFE_URL = /^(https?:|mailto:)/i;
const SAFE_STYLE = /^[\w\s:;.,%#()-]*$/; // no url(), no expression(), no quotes

export function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const walk = (node) => {
    for (const child of [...node.children]) {
      if (!ALLOWED_TAGS.has(child.tagName)) {
        // Drop dangerous elements entirely; unwrap other unknown ones and keep their text.
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|TEMPLATE|SVG|MATH|NOSCRIPT|LINK|META|BASE|FORM|INPUT|TEXTAREA|SELECT|BUTTON|IMG|VIDEO|AUDIO|SOURCE)$/i.test(child.tagName)) {
          child.remove();
          continue;
        }
        walk(child);
        child.replaceWith(...child.childNodes);
        continue;
      }
      const allowed = [...(ALLOWED_ATTRS[child.tagName] || []), ...ALLOWED_ATTRS["*"]];
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const ok =
          allowed.includes(name) &&
          (name !== "href" || SAFE_URL.test(attr.value.trim())) &&
          (name !== "style" || (SAFE_STYLE.test(attr.value) && !/url|expression/i.test(attr.value)));
        if (!ok) child.removeAttribute(attr.name);
      }
      if (child.tagName === "A") child.setAttribute("rel", "noopener noreferrer");
      walk(child);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
