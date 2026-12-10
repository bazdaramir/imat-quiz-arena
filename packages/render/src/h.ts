/** Minimal element factory for Satori (no React/JSX needed). */
export type Style = Record<string, string | number>;
export interface El {
  type: string;
  props: {
    style?: Style;
    children?: Child | Child[];
    src?: string;
    width?: number;
    height?: number;
    key?: string;
  };
}
export type Child = El | string | null | undefined | false;

export function h(type: string, style: Style, ...children: Child[]): El {
  const kids = children.filter((c): c is El | string => c !== null && c !== undefined && c !== false);
  return { type, props: { style, children: kids.length === 1 ? kids[0] : kids } };
}

export function img(src: string, width: number, height: number, style: Style = {}): El {
  return { type: "img", props: { src, width, height, style: { width, height, ...style } } };
}
