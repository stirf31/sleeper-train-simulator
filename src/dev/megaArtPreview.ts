import { buildMegaArt } from '../worlds/tokyo4500/megaArt';
const a = buildMegaArt(2048);
const add = (c: HTMLCanvasElement, id: string) => { c.id = id; document.body.appendChild(c); };
add(a.screen.image as HTMLCanvasElement, 'screen');
add(a.holo.image as HTMLCanvasElement, 'holo');
document.body.dataset.ready = '1';
