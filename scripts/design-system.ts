import ts from "typescript";

// Rule 24. A specialised DS control may need a native button. Only the shared
// button primitives own the classes for regular, icon and download actions.
export function bypasses(file: string, text: string): string[] {
  const name = file.replaceAll("\\", "/");
  const feature = !name.startsWith("ds/");
  if (name === "ds/buttons.tsx" || !/ds-(?:icon)?btn|style\s*=|role\s*=|<\s*(?:button|input)\b|createElement|AddShotButton/.test(text)) return [];
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits = new Set<string>();
  function report(node: ts.Node, reason: string) {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    hits.add(`src/${name}:${line} ${reason}`);
  }
  function visit(node: ts.Node) {
    if (feature && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) &&
        /(?:^|\/)ds(?:\/|$)/.test(node.moduleSpecifier.text)) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const spec of bindings.elements)
        if ((spec.propertyName ?? spec.name).text === "AddShotButton")
          report(spec, "use AddButton instead of the legacy AddShotButton alias");
    }
    if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
        /(?:^|\s)ds-(?:icon)?btn(?:--|\s|$)/.test(node.text)) {
      report(node, "use the shared action component instead of copying its class");
    }
    if (feature && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))) {
      const tag = node.tagName.getText();
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr)) continue;
        if (attr.name.getText() === "style") report(attr, "use layout CSS or a shared control instead of inline styles");
        const init = attr.initializer;
        const value = init && ts.isJsxExpression(init) ? init.expression : init;
        if (attr.name.getText() === "role" && value && ts.isStringLiteralLike(value) &&
            /^(dialog|listbox|menu|switch|checkbox|slider)$/.test(value.text))
          report(attr, "use a shared dialog, menu or form control");
      }
      if (tag === "button") report(node, "use a design-system button");
      if (tag === "input") {
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop) || prop.name.getText() !== "type" || !prop.initializer) continue;
          const value = ts.isJsxExpression(prop.initializer) ? prop.initializer.expression : prop.initializer;
          if (value && ts.isStringLiteralLike(value) && /^(button|submit|reset|image)$/i.test(value.text))
            report(node, "use a design-system button");
        }
      }
    }
    if (feature && ts.isCallExpression(node) && /(?:^|\.)createElement$/.test(node.expression.getText())) {
      const tag = node.arguments[0];
      if (tag && ts.isStringLiteralLike(tag) && /^(button|input|select|textarea|dialog)$/.test(tag.text))
        report(node, "use a shared control instead of " + tag.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...hits];
}

/** Rules 24 and 54 also apply to new screens outside the original feature folders. */
export function localControls(text: string) {
  return text.match(/<\s*(?:input|select|textarea|dialog)\b|\bcreateElement\(\s*["'](?:input|select|textarea|dialog)["']|\bds-(?:dialog--[\w-]+|dialog__(?:head|body|foot)|menu__item|slider|card|mediacard|uploadtile|resulttile|field|search|prompt)(?=["'\s])/g) ?? [];
}

const FORBIDDEN = /^(color|background(-[a-z]+)?|font(-[a-z]+)?|border(-[a-z]+)?|border-radius|box-shadow|opacity|letter-spacing|line-height|text-(transform|decoration|shadow)|filter|backdrop-filter|outline(-[a-z]+)?)$/;
const SPACING = /^(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z]+)*$/;


/** Same check for the working tree, a staged blob and the exported source. */
export function violations(file: string, text: string): string[] {
  const name = file.replaceAll("\\", "/");
  const issues: string[] = [];
  for (const comment of text.matchAll(/(?:\/\/|\/\*)\s*(?:eslint|stylelint)-disable\b/g)) {
    const line = text.slice(0, comment.index).split("\n").length;
    issues.push("src/" + name + ":" + line + " remove the inline lint suppression and fix the source");
  }
  if (/\.[cm]?[jt]sx?$/.test(name)) {
    issues.push(...bypasses(name, text));
    if (!name.startsWith("ds/") && name.endsWith("x")) for (const match of localControls(text))
      issues.push(`src/${name}: use a shared control instead of ${match}`);
    return issues;
  }
  if (!name.endsWith(".css")) return issues;
  const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
  // Rule 27 applies inside the design system too. Phone layouts include landscape.
  for (const [,query] of css.matchAll(/@media\s*([^{]+)\{/gi)) {
    if (/max-width\s*:\s*(760|900)px\b/i.test(query) && !query.includes("(max-height: 499px) and (pointer: coarse)"))
      issues.push("src/" + name + ": include landscape phones in @media " + query.trim() + " (rule 27)");
  }
  if (name.startsWith("ds/")) return issues;
  for (const [,key,raw] of css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/gi)) {
    const property = key.toLowerCase(), value = raw.trim();
    if ((FORBIDDEN.test(property) && !(property === "border" && /^0\b/.test(value))) ||
        (SPACING.test(property) && /\d(?:px|r?em|v[hw]|vmin|vmax|pt|ch)\b|\d%/i.test(value)) ||
        /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(value))
      issues.push(`src/${name}: move ${property}: ${value} to the design system`);
  }
  for (const match of css.matchAll(/\.ds-(?:page|dialog__body|card|field|slider)\s*\{[^{}]*?\bpadding[\w-]*\s*:/g))
    issues.push(`src/${name}: shared padding override ${match[0]}`);
  for (const [,selector,body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/\.ds-(?:btn|iconbtn|pill|dialog|item|option|field|inline__select|slider|picker|thumb|card)\b/.test(selector)
        && /(?:^|;)\s*(?:(?:min|max)-)?(?:width|inline-size)\s*:[^;]*\dpx\b/i.test(body))
      issues.push("src/" + name + ": use a shared width token for " + selector.trim());
  }
  return issues;
}

/** Rule 24: components exported for features must be discoverable by their public name. */
export function undocumented(file: string, source: string, entry: string, rules: string) {
  const names = [...source.matchAll(/^export (?:function|const|class) ([A-Z]\w*)\b/gm)].map(match => match[1]);
  return names.filter(name => {
    if (!/[a-z]/.test(name)) return false;
    const word = new RegExp("\\b" + name + "\\b");
    return (file === "ds/components.tsx" || word.test(entry)) && !word.test(rules);
  }).map(name => "src/" + file + ": add " + name + " to the component table in src/ds/README.md");
}
