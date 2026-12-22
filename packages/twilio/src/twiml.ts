export interface TwimlNode {
  name: string;
  attrs: Record<string, string>;
  text: string;
  children: TwimlNode[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(source)) !== null) attrs[m[1]] = decode(m[2] ?? m[3] ?? '');
  return attrs;
}

export function parseTwiml(xml: string): TwimlNode {
  const source = String(xml ?? '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const root: TwimlNode = { name: '#root', attrs: {}, text: '', children: [] };
  const stack: TwimlNode[] = [root];
  const tokenPattern = /<!\[CDATA\[([\s\S]*?)\]\]>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenPattern.exec(source)) !== null) {
    const current = stack[stack.length - 1];
    if (m[1] !== undefined) {
      current.text += m[1];
    } else if (m[2] !== undefined) {
      if (stack.length > 1) stack.pop();
    } else if (m[3] !== undefined) {
      const node: TwimlNode = { name: m[3], attrs: parseAttributes(m[4] ?? ''), text: '', children: [] };
      current.children.push(node);
      if (m[5] !== '/') stack.push(node);
    } else if (m[6] !== undefined) {
      current.text += decode(m[6]);
    }
  }
  return root.children.find((c) => c.name === 'Response') ?? { name: 'Response', attrs: {}, text: '', children: root.children };
}

export const textOf = (node: TwimlNode): string => node.text.trim();

export function describeVerb(node: TwimlNode): string {
  const attrs = Object.entries(node.attrs)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(' ');
  const text = textOf(node);
  const inner = node.children.map((c) => c.name).join(',');
  return `<${node.name}${attrs ? ' ' + attrs : ''}${text ? ' "' + text.slice(0, 60) + '"' : ''}${inner ? ' [' + inner + ']' : ''}>`;
}
