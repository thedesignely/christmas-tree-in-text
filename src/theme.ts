export const themes = [
  { name: 'Midnight Frost', background: '#081A50', tree: '#F0F5FF', accents: ['#779DFF', '#C4F8FF', '#FF91CB'] },
  { name: 'Acid Pink', background: '#F5A9D0', tree: '#73143F', accents: ['#FFEDF6', '#DFFF79', '#F04483'] },
  { name: 'Night Vision', background: '#000000', tree: '#70ef88', accents: ['#FFFFFF', '#BDBDBD', '#818181'], tinsel: ['#FF474F', '#FFFFFF', '#FFD63C'] },
  { name: 'Cyber Noir', background: '#1B1028', tree: '#C3A5FF', accents: ['#FF6DB9', '#D5FF81', '#FFF0FF'] },
  { name: 'Cherry Snow', background: '#920D32', tree: '#FFF1E8', accents: ['#FF9EBB', '#FFCB83', '#FDFDFD'] },
  { name: 'Frozen Lavender', background: '#DAD5F7', tree: '#5141A2', accents: ['#FFFFFF', '#F984BA', '#83B6F5'] },
];

export function tinselColours(index: number) {
  return themes[index].tinsel ?? themes[index].accents;
}

export const initialTheme = 4;
export const transitionMs = 780;
export type Accent = 0 | 1 | 2;
export type Tool = 'tinsel' | 'bauble' | 'shake';
export type RGB = [number, number, number];
export type TreeInk = [RGB, RGB, RGB, RGB, RGB, RGB];

export function rgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export function blend(from: RGB, to: RGB, t: number): RGB {
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ];
}

export function css([r, g, b]: RGB) {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

export const treeInks = themes.map(theme =>
  [0, .13, .25, .37, .5, .62].map(shade => blend(rgb(theme.tree), rgb(theme.background), shade)) as TreeInk,
);

function buildThemeButtons(container: HTMLElement, onChange: (index: number) => void) {
  return themes.map((theme, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme';
    button.title = theme.name;
    button.setAttribute('aria-label', theme.name);
    button.setAttribute('aria-pressed', String(i === initialTheme));
    button.style.setProperty('--chip-bg', theme.background);
    button.style.setProperty('--chip-tree', theme.tree);
    const icon = document.createElement('span');
    icon.textContent = '◆\n▲\n▲';
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    button.addEventListener('click', () => onChange(i));
    container.append(button);
    return button;
  });
}

export class ThemeControls {
  themeIndex = initialTheme;
  accentIndex: Accent = 0;
  tool: Tool = 'shake';
  readonly root = document.querySelector<HTMLElement>('#controls')!;
  private readonly colours = Array.from(document.querySelectorAll<HTMLButtonElement>('.swatch'));
  private readonly previews: HTMLButtonElement[];
  private readonly tools = {
    tinsel: document.querySelector<HTMLButtonElement>('#tinsel-tool')!,
    bauble: document.querySelector<HTMLButtonElement>('#bauble-tool')!,
  };

  constructor(onChange: (theme: number) => void, replay: () => void) {
    const container = document.querySelector<HTMLElement>('#themes')!;
    this.previews = buildThemeButtons(container, onChange);
    this.colours.forEach((button, index) => button.addEventListener('click', () => this.selectAccent(index as Accent)));
    document.querySelector<HTMLButtonElement>('#replay')!.addEventListener('click', replay);
    this.tools.tinsel.addEventListener('click', () => this.toggleTool('tinsel'));
    this.tools.bauble.addEventListener('click', () => this.toggleTool('bauble'));
    this.applyTheme(initialTheme);
    this.selectAccent(0);
    this.selectTool('shake');
  }

  applyTheme(index: number) {
    this.themeIndex = index;
    const theme = themes[index];
    document.documentElement.classList.toggle('night-vision', theme.background === '#000000');
    document.documentElement.style.setProperty('--background', theme.background);
    document.documentElement.style.setProperty('--foreground', theme.tree);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.background);
    this.previews.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    this.updateSwatches();
  }

  selectAccent(index: Accent) {
    this.accentIndex = index;
    this.colours.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  }

  private updateSwatches() {
    const colours = this.tool === 'bauble' ? themes[this.themeIndex].accents : tinselColours(this.themeIndex);
    this.colours.forEach((button, i) => button.style.setProperty('--ink', colours[i]));
  }

  toggleTool(tool: Tool) { this.selectTool(this.tool === tool ? 'shake' : tool); }

  selectTool(tool: Tool) {
    this.tool = tool;
    this.updateSwatches();
    this.tools.tinsel.setAttribute('aria-pressed', String(tool === 'tinsel'));
    this.tools.bauble.setAttribute('aria-pressed', String(tool === 'bauble'));
  }

  reveal(ready: boolean) {
    this.root.inert = !ready;
    this.root.classList.toggle('ready', ready);
  }
}
