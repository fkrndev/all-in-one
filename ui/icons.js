// Ikon garis 16×16 yang digambar sendiri.
const SHAPES = {
  plus: 'M8 3v10M3 8h10', search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3l3.2 3.2',
  folder: 'M2 12.5v-9h4l1.5 2H14v7H2Z', skill: 'M3 2.5h3v11H3zM6 2.5h3v11H6zM10 3.2l2.8-.7 1.7 10.3-2.8.7z',
  plug: 'M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0V5ZM8 11v3', more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  menu: 'M2.5 4h11M2.5 8h11M2.5 12h11', sidebar: 'M2 3h12v10H2zM6 3v10', panel: 'M2 3h12v10H2zM10 3v10',
  back: 'M9.5 3.5 5 8l4.5 4.5', forward: 'M6.5 3.5 11 8l-4.5 4.5', down: 'M4.5 6.5 8 10l3.5-3.5', right: 'M6.5 4.5 10 8l-3.5 3.5',
  share: 'M8 10V2.5M5 5l3-3 3 3M3 9v4.5h10V9', list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01',
  minimize: 'M3 8h10', maximize: 'M3.5 3.5h9v9h-9z', close: 'M3.5 3.5l9 9M12.5 3.5l-9 9', laptop: 'M3.5 3h9v7h-9zM1.5 13h13',
  note: 'M3 2.5h10v7.5L9.5 13.5H3zM9.5 13.5V10H13', branch: 'M4.5 5.5v5M4.5 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM4.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM11.5 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM11.5 6.5c0 2.5-3 2-7 4',
  terminal: 'M2 3h12v10H2zM4.5 6l2 2-2 2M8.5 10h3',
  code: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3.5l-2 9', file: 'M4 2h5l3.5 3.5V14H4zM9 2v3.5h3.5', stack: 'M6 4.5 9.5 8 6 11.5 2.5 8zM8.5 4.5 12 8l-3.5 3.5M11 4.5 14.5 8 11 11.5',
  memory: 'M8 3v10M8 4.5A2.2 2.2 0 0 0 4 5a2.3 2.3 0 0 0-1.5 3A2.4 2.4 0 0 0 4 11.500a2.200 2.200 0 0 0 4 .5M8 4.500A2.200 2.200 0 0 1 12 5a2.300 2.300 0 0 1 1.500 3 2.400 2.400 0 0 1-1.500 3.500 2.200 2.200 0 0 1-4 .5', monitor: 'M2 3h12v8H2zM5.500 13.500h5',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM8 7.500v3.500M8 5h.010',
  play: 'M5 3.500v9l7-4.500z', gear: 'M8 10.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400ZM8 2v1.700M8 12.300V14M2 8h1.700M12.300 8H14M3.760 3.760l1.200 1.200M11.040 11.040l1.200 1.200M3.760 12.240l1.200-1.200M11.040 4.960l1.200-1.200',
  eye: 'M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8ZM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z', expand: 'M9.500 2.500h4v4M13.500 2.500l-4.500 4.500M6.500 13.500h-4v-4M2.500 13.500l4.500-4.500', shrink: 'M13.500 6.500h-4v-4M9.500 6.500l4-4M2.500 9.500h4v4M6.500 9.500l-4 4',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3', check: 'M3.5 8.5l3 3 6-7', send: 'M8 13V3.5M4 7.5l4-4 4 4', mode: 'M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4z',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `icon icon-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', SHAPES[name]);
  svg.append(path);
  return svg;
}
