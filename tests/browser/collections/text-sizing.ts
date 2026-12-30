// Synthetic user text sizing, not native browser zoom. Never change dimensions,
// overflow, wrapping or other layout rules to make the fixture pass.
const overrides = document.createElement("style");
document.head.append(overrides);

declare global {
  interface Window {
    sizeCollectionText: (mode: "root" | "text") => {
      root: number;
      fonts: number[];
      expectedFonts: number[];
      spacing: string[];
      expectedSpacing: string[];
      lineHeights: string[];
      expectedLineHeights: string[];
    };
  }
}

window.sizeCollectionText = mode => {
  // Re-measure without previous overrides after React adds/removes results.
  overrides.textContent = "";
  document.documentElement.style.fontSize = "16px";
  const nodes = [...document.body.querySelectorAll<HTMLElement>("*")]
    .filter(node => !["STYLE", "SCRIPT", "OPTION", "OPTGROUP"].includes(node.tagName));
  const baseline = nodes.map(node => {
    const css = getComputedStyle(node);
    return { font: parseFloat(css.fontSize), line: css.lineHeight };
  });
  const main = document.querySelector('[data-testid="workspace-profile"]')!.parentElement!;
  const spacing = () => {
    const css = getComputedStyle(main);
    return [css.paddingLeft, css.paddingRight];
  };
  const expectedSpacing = spacing();
  if (mode === "root") {
    document.documentElement.style.fontSize = "32px";
  } else {
    // Snapshot all fonts before modifying any: nested inheritance must not
    // compound. Absolute computed sizes include fixed-pixel labels and JSON.
    overrides.textContent = nodes.map((node, i) => {
      node.dataset.fixtureText = String(i);
      const { font, line } = baseline[i];
      return `[data-fixture-text="${i}"] { font-size: ${font * 2}px !important; ${
        line === "normal" ? "" : `line-height: ${parseFloat(line) * 2}px !important;`
      } }`;
    }).join("\n");
  }
  return {
    root: parseFloat(getComputedStyle(document.documentElement).fontSize),
    fonts: nodes.map(node => parseFloat(getComputedStyle(node).fontSize)),
    expectedFonts: baseline.map(item => item.font * 2),
    spacing: spacing(), expectedSpacing,
    lineHeights: nodes.map(node => getComputedStyle(node).lineHeight),
    expectedLineHeights: baseline.map(item =>
      item.line === "normal" ? "normal" : `${parseFloat(item.line) * 2}px`),
  };
};
