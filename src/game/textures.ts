import * as THREE from 'three';

type Ctx = CanvasRenderingContext2D;
type Stop = [number, string];

function makeCanvas(w: number, h: number, fill?: string): [HTMLCanvasElement, Ctx] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
  }
  return [canvas, ctx];
}

function makeTex(
  canvas: HTMLCanvasElement,
  aniso: number,
  rx = 1,
  ry = 1,
  srgb = true,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = aniso;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = wrapT;
  tex.repeat.set(rx, ry);
  tex.needsUpdate = true;
  return tex;
}

function addStops(g: CanvasGradient, stops: Stop[]) {
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

function linGrad(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stops: Stop[], rx: number, ry: number, rw: number, rh: number) {
  ctx.fillStyle = addStops(ctx.createLinearGradient(x0, y0, x1, y1), stops);
  ctx.fillRect(rx, ry, rw, rh);
}

function radGrad(ctx: Ctx, cx: number, cy: number, r0: number, r1: number, stops: Stop[], rx: number, ry: number, rw: number, rh: number) {
  ctx.fillStyle = addStops(ctx.createRadialGradient(cx, cy, r0, cx, cy, r1), stops);
  ctx.fillRect(rx, ry, rw, rh);
}

function dashLines(ctx: Ctx, dash: number[], color: string, lw: number, segs: [number, number, number, number][]) {
  ctx.setLineDash(dash);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of segs) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawTwill(ctx: Ctx, hi: string, lo: string) {
  for (let i = -512; i < 1024; i += 4) {
    ctx.strokeStyle = i % 8 === 0 ? hi : lo;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i - 512, 512);
    ctx.stroke();
  }
}

function drawKnit(ctx: Ctx, w: number, h: number, hiY: string, loY: string, xStartY: number, hiX: string, loX: string) {
  for (let y = 0; y < h; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? hiY : loY;
    ctx.fillRect(0, y, w, 1);
  }
  for (let x = 0; x < w; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? hiX : loX;
    ctx.fillRect(x, xStartY, 2, h - xStartY);
  }
}

export interface ProceduralTextureSet {
  asphalt: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  grass: THREE.CanvasTexture;
  stucco: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  brownTile: THREE.CanvasTexture;
  crate: THREE.CanvasTexture;
  blackDenim: THREE.CanvasTexture;
  pelvisDenim: THREE.CanvasTexture;
  denimBump: THREE.CanvasTexture;
  blackTank: THREE.CanvasTexture;
  lksBlackTank: THREE.CanvasTexture;
  lksBlackTanks: THREE.CanvasTexture[];
  lksWhiteTank: THREE.CanvasTexture;
  lksWhiteTanks: THREE.CanvasTexture[];
  lksAbdomenTank: THREE.CanvasTexture;
  lksSleeve: THREE.CanvasTexture;
  rtsRedTank: THREE.CanvasTexture;
  rtsAbdomenTank: THREE.CanvasTexture;
  rtsSleeve: THREE.CanvasTexture;
  rtsGraffiti1: THREE.CanvasTexture;
  rtsGraffiti2: THREE.CanvasTexture;
  rtsGraffiti3: THREE.CanvasTexture;
  rtsGraffiti4: THREE.CanvasTexture;
  rtsGraffitis: THREE.CanvasTexture[];
  lksGraffiti1: THREE.CanvasTexture;
  lksGraffiti2: THREE.CanvasTexture;
  lksGraffiti3: THREE.CanvasTexture;
  lksGraffiti4: THREE.CanvasTexture;
  lksGraffitis: THREE.CanvasTexture[];
  slangGraffiti1: THREE.CanvasTexture;
  slangGraffiti2: THREE.CanvasTexture;
  slangGraffiti3: THREE.CanvasTexture;
  slangGraffiti4: THREE.CanvasTexture;
  slangGraffitis: THREE.CanvasTexture[];
  abdomenTank: THREE.CanvasTexture;
  teeSleeve: THREE.CanvasTexture;
  sleeveBump: THREE.CanvasTexture;
  chestBump: THREE.CanvasTexture;
  abdomenBump: THREE.CanvasTexture;
  armBump: THREE.CanvasTexture;
  sneakerYellow: THREE.CanvasTexture;
  beltTex: THREE.CanvasTexture;
  capBack: THREE.CanvasTexture;
  head: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const aniso = Math.max(1, maxAnisotropy);
  const bump = (c: HTMLCanvasElement) => makeTex(c, aniso, 1, 1, false, THREE.ClampToEdgeWrapping);

  // 1. Sun-bleached Los Santos Asphalt
  const [asphC, asphCtx] = makeCanvas(512, 512, '#393b3f');
  for (let i = 0; i < 14000; i++) {
    const v = 46 + ((i * 19) % 28);
    asphCtx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    asphCtx.fillRect((i * 73) % 512, (i * 197 + Math.floor(i / 7) * 31) % 512, 2, 2);
  }
  asphCtx.strokeStyle = 'rgba(22, 23, 25, 0.55)';
  asphCtx.lineWidth = 2;
  asphCtx.beginPath();
  asphCtx.moveTo(40, 120);
  asphCtx.lineTo(150, 148);
  asphCtx.lineTo(240, 134);
  asphCtx.moveTo(310, 380);
  asphCtx.lineTo(420, 415);
  asphCtx.stroke();
  const asphalt = makeTex(asphC, aniso, 16, 16);

  // 2. Sidewalk Concrete Slabs
  const [concC, concCtx] = makeCanvas(512, 512, '#a7a298');
  for (let i = 0; i < 8000; i++) {
    const v = 148 + ((i * 13) % 30);
    concCtx.fillStyle = `rgb(${v},${v - 3},${v - 8})`;
    concCtx.fillRect((i * 89) % 512, (i * 223) % 512, 2, 2);
  }
  concCtx.strokeStyle = 'rgba(65, 62, 56, 0.45)';
  concCtx.lineWidth = 4;
  for (let p = 0; p <= 512; p += 128) {
    concCtx.beginPath();
    concCtx.moveTo(p, 0);
    concCtx.lineTo(p, 512);
    concCtx.stroke();
    concCtx.beginPath();
    concCtx.moveTo(0, p);
    concCtx.lineTo(512, p);
    concCtx.stroke();
  }
  const concrete = makeTex(concC, aniso, 8, 8);

  // 3. Dry SoCal Lawn Grass
  const [grassC, grassCtx] = makeCanvas(512, 512, '#5a6b38');
  for (let i = 0; i < 12000; i++) {
    grassCtx.fillStyle = `rgb(${72 + ((i * 17) % 34)},${88 + ((i * 23) % 40)},${42 + (i % 18)})`;
    grassCtx.fillRect((i * 61) % 512, (i * 167) % 512, 2, 4);
  }
  const grass = makeTex(grassC, aniso, 14, 14);

  // 4. Warm Stucco House Wall
  const [stucC, stucCtx] = makeCanvas(256, 256, '#d7c8af');
  for (let i = 0; i < 5000; i++) {
    const v = 195 + (i % 28);
    stucCtx.fillStyle = `rgb(${v},${v - 14},${v - 32})`;
    stucCtx.fillRect((i * 53) % 256, (i * 113) % 256, 2, 2);
  }
  const stucco = makeTex(stucC, aniso, 2, 2);

  // 5. Weathered Fence Wood
  const [woodC, woodCtx] = makeCanvas(256, 256, '#7b5a3c');
  for (let x = 0; x < 256; x += 32) {
    woodCtx.fillStyle = x % 64 === 0 ? '#745437' : '#826142';
    woodCtx.fillRect(x, 0, 30, 256);
    woodCtx.fillStyle = '#47311e';
    woodCtx.fillRect(x + 30, 0, 2, 256);
  }
  woodCtx.fillStyle = 'rgba(40,25,12,0.16)';
  for (let i = 0; i < 1600; i++) woodCtx.fillRect((i * 41) % 256, (i * 97) % 256, 1, 14);
  const wood = makeTex(woodC, aniso, 3, 1);

  // 5b. Simple Brown Tile (Test Door)
  const [tileC, tileCtx] = makeCanvas(256, 256, '#5c3820');
  for (let ty = 0; ty < 4; ty++) {
    for (let tx = 0; tx < 4; tx++) {
      tileCtx.fillStyle = (tx + ty) % 2 === 0 ? '#7c4e2d' : '#744829';
      tileCtx.fillRect(tx * 64 + 2, ty * 64 + 2, 60, 60);
      tileCtx.fillStyle = 'rgba(255,220,190,0.06)';
      tileCtx.fillRect(tx * 64 + 2, ty * 64 + 2, 60, 3);
    }
  }
  const brownTile = makeTex(tileC, aniso, 2, 3);

  // 6. Shipping Crate / Parkour Block
  const [crateC, crateCtx] = makeCanvas(256, 256, '#9c784d');
  crateCtx.strokeStyle = '#5c4124';
  crateCtx.lineWidth = 18;
  crateCtx.strokeRect(9, 9, 238, 238);
  crateCtx.lineWidth = 12;
  crateCtx.beginPath();
  crateCtx.moveTo(16, 16);
  crateCtx.lineTo(240, 240);
  crateCtx.moveTo(240, 16);
  crateCtx.lineTo(16, 240);
  crateCtx.stroke();
  const crate = makeTex(crateC, aniso);

  // 7. Baggy Black/Charcoal 90s Selvedge Denim
  const [blkDenimC, blkDenimCtx] = makeCanvas(512, 512);
  linGrad(blkDenimCtx, 0, 0, 512, 0, [[0, '#141518'], [0.24, '#1b1c20'], [0.5, '#222429'], [0.76, '#1b1c20'], [1, '#141518']], 0, 0, 512, 512);
  drawTwill(blkDenimCtx, 'rgba(255,255,255,0.024)', 'rgba(0,0,0,0.14)');
  for (let y = 0; y < 512; y += 3) {
    blkDenimCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.09)';
    blkDenimCtx.fillRect(0, y, 512, 1);
  }
  radGrad(blkDenimCtx, 256, 175, 16, 128, [[0, 'rgba(136, 132, 122, 0.16)'], [0.65, 'rgba(110, 108, 102, 0.07)'], [1, 'rgba(0, 0, 0, 0)']], 110, 56, 292, 230);
  blkDenimCtx.strokeStyle = 'rgba(0,0,0,0.34)';
  blkDenimCtx.lineWidth = 3;
  for (const wy of [48, 66, 84]) {
    blkDenimCtx.beginPath();
    blkDenimCtx.moveTo(192, wy - 6);
    blkDenimCtx.quadraticCurveTo(256, wy + 8, 320, wy - 6);
    blkDenimCtx.stroke();
  }
  for (const ky of [258, 272, 286]) {
    blkDenimCtx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    blkDenimCtx.fillRect(150, ky, 212, 5);
    blkDenimCtx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    blkDenimCtx.fillRect(170, ky - 3, 172, 2);
  }
  blkDenimCtx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  for (const ay of [438, 456, 472]) blkDenimCtx.fillRect(0, ay, 512, 6);
  blkDenimCtx.fillStyle = '#121316';
  blkDenimCtx.fillRect(0, 488, 512, 24);
  dashLines(blkDenimCtx, [7, 4], '#6c5a38', 2, [[0, 492, 512, 492], [0, 498, 512, 498]]);
  for (const sx of [125, 381]) {
    blkDenimCtx.fillStyle = 'rgba(0,0,0,0.45)';
    blkDenimCtx.fillRect(sx - 2, 0, 12, 512);
    blkDenimCtx.fillStyle = '#4c463a';
    blkDenimCtx.fillRect(sx, 0, 2, 512);
    blkDenimCtx.fillRect(sx + 6, 0, 2, 512);
  }
  const blackDenim = makeTex(blkDenimC, aniso);

  // 7b. Pelvis 5-Pocket Selvedge Denim (fly J-stitch, curved front pockets, coin pocket, copper rivets & rear pockets)
  const [pelDenimC, pelDenimCtx] = makeCanvas(512, 512);
  pelDenimCtx.drawImage(blkDenimC, 0, 0);
  // Crisp waistband top edge & tobacco topstitch
  pelDenimCtx.fillStyle = '#15161a';
  pelDenimCtx.fillRect(0, 72, 512, 36);
  pelDenimCtx.setLineDash([6, 3]);
  pelDenimCtx.strokeStyle = '#7c6640';
  pelDenimCtx.lineWidth = 2;
  pelDenimCtx.beginPath();
  pelDenimCtx.moveTo(0, 82);
  pelDenimCtx.lineTo(512, 82);
  pelDenimCtx.moveTo(0, 102);
  pelDenimCtx.lineTo(512, 102);
  // Center front J-stitch fly
  pelDenimCtx.moveTo(256, 108);
  pelDenimCtx.lineTo(256, 250);
  pelDenimCtx.moveTo(268, 108);
  pelDenimCtx.lineTo(268, 226);
  pelDenimCtx.quadraticCurveTo(268, 252, 256, 256);
  // Curved front slash pockets + fifth coin pocket on right hip
  pelDenimCtx.moveTo(154, 112);
  pelDenimCtx.quadraticCurveTo(172, 178, 214, 198);
  pelDenimCtx.moveTo(358, 112);
  pelDenimCtx.quadraticCurveTo(340, 178, 298, 198);
  pelDenimCtx.stroke();
  pelDenimCtx.strokeRect(172, 128, 32, 26);
  pelDenimCtx.setLineDash([]);
  // Antique copper pocket rivets
  pelDenimCtx.fillStyle = '#b68544';
  for (const [rx, ry] of [
    [156, 116],
    [214, 196],
    [298, 196],
    [356, 116],
    [172, 130],
    [204, 130],
  ]) {
    pelDenimCtx.beginPath();
    pelDenimCtx.arc(rx, ry, 3.6, 0, Math.PI * 2);
    pelDenimCtx.fill();
  }
  // Rear patch pockets (centered near x=68 and x=444 on back face)
  for (const px of [24, 396]) {
    pelDenimCtx.fillStyle = 'rgba(0,0,0,0.22)';
    pelDenimCtx.fillRect(px, 152, 92, 118);
    pelDenimCtx.setLineDash([6, 3]);
    pelDenimCtx.strokeStyle = '#74603c';
    pelDenimCtx.lineWidth = 2;
    pelDenimCtx.strokeRect(px + 4, 156, 84, 108);
    pelDenimCtx.setLineDash([]);
  }
  const pelvisDenim = makeTex(pelDenimC, aniso);

  // 7c. Denim Twill & Knee/Hem Crease Bump Map
  const [denBC, denBCtx] = makeCanvas(512, 512, '#808080');
  drawTwill(denBCtx, 'rgba(255,255,255,0.08)', 'rgba(0,0,0,0.08)');
  for (const ky of [258, 272, 286, 438, 456, 472]) {
    denBCtx.fillStyle = '#505050';
    denBCtx.fillRect(110, ky, 292, 5);
    denBCtx.fillStyle = '#a4a4a4';
    denBCtx.fillRect(110, ky - 3, 292, 3);
  }
  denBCtx.fillStyle = '#a8a8a8';
  for (const sx of [125, 381]) denBCtx.fillRect(sx + 1, 0, 6, 512);
  denBCtx.fillStyle = '#9c9c9c';
  denBCtx.fillRect(0, 490, 512, 16);
  const denimBump = bump(denBC);

  // 8. Heavyweight Crewneck Tee Upper Torso (supports plain & club-branded prints)
  const buildCrewChestTex = (
    baseHex: string,
    ribHex: string,
    stitchHex: string,
    clubPrint?: {
      frontLines: string[];
      backText?: string;
      backCrossedOut?: boolean;
      textColor: string;
      outlineColor: string;
      accentColor: string;
      bandColor?: string;
      bandBorderColor?: string;
      skinTone?: string;
    }
  ): THREE.CanvasTexture => {
    const [tc, tctx] = makeCanvas(512, 512, baseHex);
    const isLight = baseHex.toLowerCase().startsWith('#e') || baseHex.toLowerCase().startsWith('#f');
    drawKnit(
      tctx,
      512,
      512,
      isLight ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.022)',
      isLight ? 'rgba(0,0,0,0.045)' : 'rgba(0,0,0,0.08)',
      48,
      isLight ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.024)',
      isLight ? 'rgba(0,0,0,0.04)' : 'rgba(0,0,0,0.075)'
    );
    if (clubPrint?.bandColor) {
      tctx.fillStyle = clubPrint.bandColor;
      tctx.fillRect(0, 294, 512, 74);
      if (clubPrint.bandBorderColor) {
        tctx.fillStyle = clubPrint.bandBorderColor;
        tctx.fillRect(0, 286, 512, 8);
        tctx.fillRect(0, 368, 512, 8);
      }
    }
    linGrad(
      tctx,
      0,
      0,
      0,
      512,
      [
        [0, isLight ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.045)'],
        [0.55, 'rgba(0,0,0,0.05)'],
        [1, 'rgba(0,0,0,0.20)'],
      ],
      0,
      0,
      512,
      512
    );
    linGrad(
      tctx,
      246,
      165,
      266,
      165,
      [
        [0, 'rgba(0,0,0,0)'],
        [0.5, isLight ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.34)'],
        [1, 'rgba(0,0,0,0)'],
      ],
      244,
      175,
      24,
      165
    );
    for (const px of [214, 298]) {
      radGrad(
        tctx,
        px,
        232,
        6,
        42,
        [
          [0, isLight ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.06)'],
          [1, 'rgba(255,255,255,0)'],
        ],
        px - 44,
        188,
        88,
        88
      );
      radGrad(
        tctx,
        px,
        286,
        6,
        48,
        [
          [0, isLight ? 'rgba(0,0,0,0.14)' : 'rgba(0,0,0,0.34)'],
          [1, 'rgba(0,0,0,0)'],
        ],
        px - 50,
        236,
        100,
        96
      );
    }
    for (const ax of [128, 384]) {
      tctx.fillStyle = isLight ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.28)';
      tctx.fillRect(ax - 2, 110, 4, 402);
      tctx.setLineDash([4, 3]);
      tctx.strokeStyle = stitchHex;
      tctx.lineWidth = 1.5;
      tctx.beginPath();
      tctx.moveTo(ax - 26, 68);
      tctx.quadraticCurveTo(ax, 198, ax + 26, 68);
      tctx.stroke();
      tctx.setLineDash([]);
    }
    const collarYAt = (x: number) => 28 + 38 * Math.exp(-Math.pow((x - 256) / 62, 2));
    tctx.fillStyle = clubPrint?.skinTone ?? '#865439';
    tctx.beginPath();
    tctx.moveTo(0, 0);
    tctx.lineTo(512, 0);
    for (let x = 512; x >= 0; x -= 8) tctx.lineTo(x, collarYAt(x));
    tctx.closePath();
    tctx.fill();

    tctx.fillStyle = ribHex;
    tctx.beginPath();
    for (let x = 0; x <= 512; x += 8) {
      if (x === 0) tctx.moveTo(x, collarYAt(x));
      else tctx.lineTo(x, collarYAt(x));
    }
    for (let x = 512; x >= 0; x -= 8) tctx.lineTo(x, collarYAt(x) + 18);
    tctx.closePath();
    tctx.fill();

    tctx.fillStyle = isLight ? 'rgba(0,0,0,0.14)' : 'rgba(0,0,0,0.28)';
    for (let x = 0; x < 512; x += 5) tctx.fillRect(x, collarYAt(x) + 1, 2, 16);
    tctx.setLineDash([5, 3]);
    tctx.strokeStyle = stitchHex;
    tctx.lineWidth = 1.5;
    tctx.beginPath();
    for (let x = 0; x <= 512; x += 8) {
      if (x === 0) tctx.moveTo(x, collarYAt(x) + 21);
      else tctx.lineTo(x, collarYAt(x) + 21);
    }
    tctx.stroke();
    tctx.setLineDash([]);

    if (clubPrint) {
      const drawFrontLines = (cx: number, cy: number, lines: string[]) => {
        if (lines.length === 0) return;
        tctx.save();
        tctx.translate(cx, cy);
        tctx.scale(0.42, 1.0);
        const baseSize = lines.length === 1 ? 108 : lines.length === 2 ? 62 : 46;
        tctx.font = `800 ${baseSize}px "Plus Jakarta Sans", Arial, sans-serif`;
        let maxW = 0;
        for (const ln of lines) {
          maxW = Math.max(maxW, tctx.measureText(ln).width);
        }
        const maxAllowedUnscaled = 425;
        const fontSize =
          maxW > maxAllowedUnscaled
            ? Math.max(28, Math.floor((baseSize * maxAllowedUnscaled) / maxW))
            : baseSize;

        tctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
        tctx.textAlign = 'center';
        tctx.textBaseline = 'middle';
        tctx.lineJoin = 'round';
        tctx.lineWidth = Math.max(4, Math.round(fontSize * 0.11));

        const lineStep = fontSize * 1.08;
        const totalH = (lines.length - 1) * lineStep;
        const startY = -totalH * 0.5 - 4;
        for (let i = 0; i < lines.length; i++) {
          const ly = startY + i * lineStep;
          tctx.strokeStyle = clubPrint.outlineColor;
          tctx.strokeText(lines[i], 0, ly);
          tctx.fillStyle = clubPrint.textColor;
          tctx.fillText(lines[i], 0, ly);
        }

        const barW = Math.min(340, Math.max(160, Math.round(maxW * (fontSize / baseSize) * 0.92)));
        const barY = startY + totalH + fontSize * 0.54;
        tctx.fillStyle = clubPrint.accentColor;
        tctx.fillRect(-barW * 0.5, barY, barW, Math.max(7, Math.round(fontSize * 0.12)));
        tctx.restore();
      };

      const drawBackPrint = (cx: number, cy: number, text: string, crossedOut: boolean) => {
        tctx.save();
        tctx.translate(cx, cy);
        tctx.scale(0.42, 1.0);
        const fontSize = 94;
        tctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
        tctx.textAlign = 'center';
        tctx.textBaseline = 'middle';
        tctx.lineJoin = 'round';
        tctx.lineWidth = 9;
        tctx.strokeStyle = clubPrint.outlineColor;
        tctx.strokeText(text, 0, 0);
        tctx.fillStyle = clubPrint.textColor;
        tctx.fillText(text, 0, 0);

        if (crossedOut) {
          const w = Math.max(106, Math.round(tctx.measureText(text).width * 0.56));
          const h = 44;
          tctx.lineCap = 'round';
          tctx.strokeStyle = '#090a0d';
          tctx.lineWidth = 22;
          tctx.beginPath();
          tctx.moveTo(-w, -h);
          tctx.lineTo(w, h);
          tctx.moveTo(-w, h);
          tctx.lineTo(w, -h);
          tctx.stroke();

          tctx.strokeStyle = '#ef4444';
          tctx.lineWidth = 13;
          tctx.beginPath();
          tctx.moveTo(-w, -h);
          tctx.lineTo(w, h);
          tctx.moveTo(-w, h);
          tctx.lineTo(w, -h);
          tctx.stroke();
        } else {
          const barW = Math.round(fontSize * 1.9);
          tctx.fillStyle = clubPrint.accentColor;
          tctx.fillRect(-barW * 0.5, fontSize * 0.44, barW, Math.round(fontSize * 0.13));
        }
        tctx.restore();
      };

      drawFrontLines(256, 200, clubPrint.frontLines);
      const backLabel = clubPrint.backText ?? clubPrint.frontLines.join(' ');
      drawBackPrint(0, 188, backLabel, Boolean(clubPrint.backCrossedOut));
      drawBackPrint(512, 188, backLabel, Boolean(clubPrint.backCrossedOut));
    }

    return makeTex(tc, aniso);
  };

  const LKS_FRONT_SLOGANS: string[][] = [
    ['RODOWICI', 'ŁODZIANIE'],
    ['BIAŁO', 'CZERWONO', 'BIALI'],
    ['ŁKS', '1908'],
    ['TYLKO', 'ŁKS'],
    ['ŁÓDZKI', 'KS'],
  ];

  const blackTank = buildCrewChestTex('#1d2026', '#292c35', '#3c404c');
  const lksBlackTanks = LKS_FRONT_SLOGANS.map((frontLines) =>
    buildCrewChestTex('#1d2026', '#292c35', '#3c404c', {
      frontLines,
      backText: 'RTS',
      backCrossedOut: true,
      textColor: '#f8fafc',
      outlineColor: '#090a0d',
      accentColor: '#d61f26',
      skinTone: '#865439',
    })
  );
  const lksBlackTank = lksBlackTanks[0];

  // ŁKS Łódź: Biało-Czerwono-Biali (crisp white jersey, red club sash/trim & red collar rib)
  const lksWhiteTanks = LKS_FRONT_SLOGANS.map((frontLines) =>
    buildCrewChestTex('#f4f4f6', '#d61f26', '#cbd5e1', {
      frontLines,
      backText: 'RTS',
      backCrossedOut: true,
      textColor: '#d61f26',
      outlineColor: '#18181b',
      accentColor: '#d61f26',
      bandColor: '#d61f26',
      bandBorderColor: '#18181b',
      skinTone: '#9b6b4c',
    })
  );
  const lksWhiteTank = lksWhiteTanks[0];

  // RTS / Widzew Łódź: Czerwono-Biało-Czerwoni (crimson red jersey, crisp white sash & white collar rib)
  const rtsRedTank = buildCrewChestTex('#c8102e', '#f8fafc', '#fecdd3', {
    frontLines: ['RTS'],
    backText: 'RTS',
    textColor: '#ffffff',
    outlineColor: '#18181b',
    accentColor: '#ffffff',
    bandColor: '#ffffff',
    bandBorderColor: '#7f1d1d',
    skinTone: '#9c6b4d',
  });

  // 8b. Lower Crewneck Tee + Bottom Hem (plain & club stripe variants)
  const buildAbdomenTex = (baseHex: string, hemHex: string, stripeHex?: string, stripeBorder?: string): THREE.CanvasTexture => {
    const [abC, abCtx] = makeCanvas(512, 512, baseHex);
    const isLight = baseHex.toLowerCase().startsWith('#e') || baseHex.toLowerCase().startsWith('#f');
    drawKnit(
      abCtx,
      512,
      512,
      isLight ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.022)',
      isLight ? 'rgba(0,0,0,0.045)' : 'rgba(0,0,0,0.08)',
      0,
      isLight ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.02)',
      isLight ? 'rgba(0,0,0,0.04)' : 'rgba(0,0,0,0.07)'
    );
    if (stripeHex) {
      abCtx.fillStyle = stripeHex;
      abCtx.fillRect(0, 140, 512, 68);
      if (stripeBorder) {
        abCtx.fillStyle = stripeBorder;
        abCtx.fillRect(0, 134, 512, 6);
        abCtx.fillRect(0, 208, 512, 6);
      }
    }
    linGrad(abCtx, 0, 0, 0, 512, [[0, 'rgba(0,0,0,0.06)'], [0.75, 'rgba(0,0,0,0.12)'], [1, 'rgba(0,0,0,0.28)']], 0, 0, 512, 512);
    abCtx.fillStyle = isLight ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.28)';
    for (const sx of [128, 384]) abCtx.fillRect(sx - 2, 0, 4, 452);
    linGrad(abCtx, 246, 0, 266, 0, [[0, 'rgba(0,0,0,0)'], [0.5, isLight ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.32)'], [1, 'rgba(0,0,0,0)']], 245, 36, 22, 410);
    for (const rowY of [118, 228, 342]) {
      for (const side of [-1, 1]) {
        const cx = 256 + side * 26;
        radGrad(abCtx, cx, rowY - 8, 3, 26, [[0, isLight ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.055)'], [1, 'rgba(255,255,255,0)']], cx - 28, rowY - 30, 56, 60);
      }
      abCtx.fillStyle = isLight ? 'rgba(0,0,0,0.09)' : 'rgba(0,0,0,0.18)';
      abCtx.fillRect(216, rowY + 34, 80, 6);
    }
    abCtx.fillStyle = hemHex;
    abCtx.fillRect(0, 446, 512, 66);
    dashLines(abCtx, [6, 3], isLight ? '#94a3b8' : '#3c404c', 2, [[0, 456, 512, 456], [0, 463, 512, 463]]);
    return makeTex(abC, aniso);
  };
  const abdomenTank = buildAbdomenTex('#1d2026', '#242730');
  const lksAbdomenTank = buildAbdomenTex('#f4f4f6', '#d61f26', '#d61f26', '#18181b');
  const rtsAbdomenTank = buildAbdomenTex('#c8102e', '#f8fafc', '#ffffff', '#7f1d1d');

  // 8b-2. Short-Sleeve Jersey & Bump
  const buildSleeveTex = (baseHex: string, cuffHex: string, trimHex: string): THREE.CanvasTexture => {
    const [slvC, slvCtx] = makeCanvas(256, 256, baseHex);
    const isLight = baseHex.toLowerCase().startsWith('#e') || baseHex.toLowerCase().startsWith('#f');
    drawKnit(
      slvCtx,
      256,
      256,
      isLight ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.024)',
      isLight ? 'rgba(0,0,0,0.045)' : 'rgba(0,0,0,0.085)',
      0,
      isLight ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.02)',
      isLight ? 'rgba(0,0,0,0.04)' : 'rgba(0,0,0,0.075)'
    );
    slvCtx.fillStyle = isLight ? 'rgba(0,0,0,0.1)' : 'rgba(0,0,0,0.22)';
    slvCtx.fillRect(126, 68, 4, 140);
    slvCtx.fillStyle = '#111216';
    slvCtx.fillRect(0, 200, 256, 56);
    slvCtx.fillStyle = cuffHex;
    slvCtx.fillRect(0, 170, 256, 30);
    dashLines(slvCtx, [5, 3], trimHex, 1.6, [[0, 176, 256, 176], [0, 184, 256, 184]]);
    return makeTex(slvC, aniso);
  };
  const teeSleeve = buildSleeveTex('#1d2026', '#242730', '#3e434f');
  const lksSleeve = buildSleeveTex('#f4f4f6', '#d61f26', '#ffffff');
  const rtsSleeve = buildSleeveTex('#c8102e', '#f8fafc', '#c8102e');

  const [slvBC, slvBCtx] = makeCanvas(256, 256, '#808080');
  for (let y = 0; y < 256; y += 3) {
    slvBCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    slvBCtx.fillRect(0, y, 256, 1);
  }
  slvBCtx.fillStyle = '#a8a8a8';
  slvBCtx.fillRect(0, 174, 256, 24);
  slvBCtx.fillStyle = '#484848';
  slvBCtx.fillRect(0, 172, 256, 2);
  const sleeveBump = bump(slvBC);

  // 8c. Chest Anatomical Bump Map
  const [cbC, cbCtx] = makeCanvas(512, 512, '#808080');
  cbCtx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let x = 0; x < 512; x += 8) cbCtx.fillRect(x, 72, 2, 440);
  for (const side of [-1, 1]) {
    const px = 256 + side * 40;
    radGrad(cbCtx, px, 240, 8, 52, [[0, '#c8c8c8'], [0.75, '#a0a0a0'], [1, 'rgba(128,128,128,0)']], px - 56, 186, 112, 112);
    cbCtx.strokeStyle = '#383838';
    cbCtx.lineWidth = 7;
    cbCtx.beginPath();
    cbCtx.moveTo(256 + side * 8, 286);
    cbCtx.quadraticCurveTo(256 + side * 42, 304, 256 + side * 78, 272);
    cbCtx.stroke();
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const sy = 335 + sIdx * 34;
      const sx = 256 + side * 84;
      radGrad(cbCtx, sx, sy, 3, 22, [[0, '#aeaeae'], [1, 'rgba(128,128,128,0)']], sx - 24, sy - 24, 48, 48);
    }
    const bx = side < 0 ? 58 : 454;
    radGrad(cbCtx, bx, 250, 8, 54, [[0, '#bbbbbb'], [1, 'rgba(128,128,128,0)']], bx - 56, 194, 112, 112);
  }
  linGrad(cbCtx, 246, 0, 266, 0, [[0, 'rgba(128,128,128,0)'], [0.5, '#3a3a3a'], [1, 'rgba(128,128,128,0)']], 245, 175, 22, 155);
  const chestBump = bump(cbC);

  // 8d. Abdomen Anatomical Bump Map
  const [abBC, abBCtx] = makeCanvas(512, 512, '#808080');
  abBCtx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let x = 0; x < 512; x += 8) abBCtx.fillRect(x, 0, 2, 512);
  for (const rowY of [112, 226, 344]) {
    for (const side of [-1, 1]) {
      const cx = 256 + side * 25;
      radGrad(abBCtx, cx, rowY, 4, 27, [[0, '#dedede'], [0.7, '#aaaaaa'], [1, 'rgba(128,128,128,0)']], cx - 28, rowY - 28, 56, 56);
    }
    abBCtx.fillStyle = 'rgba(52,52,52,0.72)';
    abBCtx.fillRect(216, rowY + 34, 80, 9);
  }
  for (const gx of [256, 214, 298]) {
    linGrad(abBCtx, gx - 8, 0, gx + 8, 0, [[0, 'rgba(128,128,128,0)'], [0.5, gx === 256 ? '#323232' : '#4a4a4a'], [1, 'rgba(128,128,128,0)']], gx - 8, 42, 16, 385);
  }
  for (const side of [-1, 1]) {
    const ox = 256 + side * 74;
    radGrad(abBCtx, ox, 295, 6, 42, [[0, '#b8b8b8'], [1, 'rgba(128,128,128,0)']], ox - 44, 240, 88, 120);
  }
  const abdomenBump = bump(abBC);

  // 8e. Arm / Deltoid Muscle Bump Map
  const [armBC, armBCtx] = makeCanvas(512, 512, '#808080');
  for (let i = 0; i < 4200; i++) {
    armBCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)';
    armBCtx.fillRect((i * 67) % 512, (i * 151) % 512, 2, 2);
  }
  for (const bx of [0, 512]) {
    radGrad(armBCtx, bx, 256, 12, 92, [[0, '#c8c8c8'], [1, 'rgba(128,128,128,0)']], Math.max(0, bx - 92), 140, 184, 240);
  }
  for (const gx of [128, 384]) {
    linGrad(armBCtx, gx - 18, 0, gx + 18, 0, [[0, 'rgba(128,128,128,0)'], [0.5, '#464646'], [1, 'rgba(128,128,128,0)']], gx - 18, 90, 36, 360);
  }
  for (const tx of [224, 288]) {
    radGrad(armBCtx, tx, 210, 6, 52, [[0, '#c2c2c2'], [1, 'rgba(128,128,128,0)']], tx - 54, 150, 108, 140);
  }
  const armBump = bump(armBC);

  // 9. Black Suede & Leather Low-Top Sneaker with Yellow/Gold Laces
  const [shoeYC, shoeYCtx] = makeCanvas(256, 256, '#15161a');
  for (let i = 0; i < 1600; i++) {
    shoeYCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.06)';
    shoeYCtx.fillRect((i * 43) % 256, (i * 97) % 256, 2, 2);
  }
  shoeYCtx.strokeStyle = '#31343d';
  shoeYCtx.lineWidth = 3;
  shoeYCtx.strokeRect(10, 14, 236, 172);
  shoeYCtx.setLineDash([4, 3]);
  shoeYCtx.strokeStyle = '#525663';
  shoeYCtx.lineWidth = 1.5;
  shoeYCtx.strokeRect(16, 20, 224, 160);
  shoeYCtx.setLineDash([]);
  shoeYCtx.fillStyle = '#efece2';
  shoeYCtx.fillRect(0, 196, 256, 60);
  shoeYCtx.fillStyle = '#141518';
  shoeYCtx.fillRect(0, 202, 256, 4);
  shoeYCtx.fillStyle = '#e2b32d';
  shoeYCtx.fillRect(54, 38, 148, 114);
  shoeYCtx.fillStyle = '#c4951e';
  for (let ty = 44; ty < 146; ty += 10) shoeYCtx.fillRect(58, ty, 140, 2);
  shoeYCtx.strokeStyle = '#18191e';
  shoeYCtx.lineWidth = 8;
  for (let ly = 50; ly <= 134; ly += 28) {
    shoeYCtx.beginPath();
    shoeYCtx.moveTo(50, ly);
    shoeYCtx.lineTo(206, ly + 15);
    shoeYCtx.moveTo(206, ly);
    shoeYCtx.lineTo(50, ly + 15);
    shoeYCtx.stroke();
    shoeYCtx.fillStyle = '#d4b45c';
    shoeYCtx.beginPath();
    shoeYCtx.arc(46, ly, 4, 0, Math.PI * 2);
    shoeYCtx.arc(210, ly, 4, 0, Math.PI * 2);
    shoeYCtx.fill();
  }
  const sneakerYellow = makeTex(shoeYC, aniso);

  // 10. Stitched Pebbled Leather Belt Texture
  const [beltC, beltCtx] = makeCanvas(256, 64, '#1b1613');
  for (let i = 0; i < 900; i++) {
    beltCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.14)';
    beltCtx.fillRect((i * 37) % 256, (i * 19) % 64, 3, 2);
  }
  dashLines(beltCtx, [6, 3], '#5c4632', 2, [[0, 10, 256, 10], [0, 54, 256, 54]]);
  const beltTex = makeTex(beltC, aniso, 2, 1);

  // 11. Backwards Green Cap Back Emblem Texture
  const [capC, capCtx] = makeCanvas(128, 128, '#193d2d');
  capCtx.fillStyle = '#e7e2c8';
  capCtx.fillRect(46, 34, 36, 42);
  capCtx.fillStyle = '#193d2d';
  capCtx.fillRect(54, 42, 20, 26);
  capCtx.fillStyle = '#d9b13b';
  capCtx.fillRect(50, 86, 28, 8);
  const capBack = makeTex(capC, aniso);

  // 12. Cylindrical Wrap Head Texture
  const [headC, headCtx] = makeCanvas(512, 256);
  linGrad(headCtx, 0, 0, 0, 256, [[0, '#784a31'], [0.3, '#88563a'], [0.75, '#804f35'], [1, '#683e28']], 0, 0, 512, 256);

  // Hair base (top, sides, back)
  headCtx.fillStyle = '#171311';
  headCtx.fillRect(0, 0, 512, 66);
  headCtx.fillRect(0, 62, 148, 108);
  headCtx.fillRect(364, 62, 148, 108);

  for (const [start, end] of [[8, 146], [366, 506]]) {
    for (let bx = start; bx < end; bx += 16) {
      headCtx.fillStyle = '#6f432b';
      headCtx.fillRect(bx, 114, 3, 56);
      headCtx.fillStyle = '#0e0b0a';
      headCtx.fillRect(bx + 4, 58, 8, 114);
    }
  }
  headCtx.fillStyle = '#171311';
  headCtx.fillRect(146, 62, 16, 82);
  headCtx.fillRect(350, 62, 16, 82);
  headCtx.fillRect(162, 0, 188, 64);
  headCtx.fillStyle = 'rgba(42, 21, 11, 0.25)';
  headCtx.fillRect(202, 86, 108, 7);

  headCtx.fillStyle = '#15110f';
  for (const [x0, x1, x2, x3] of [[192, 240, 238, 190], [320, 272, 274, 322]]) {
    headCtx.beginPath();
    headCtx.moveTo(x0, 98);
    headCtx.lineTo(x1, 106);
    headCtx.lineTo(x2, 114);
    headCtx.lineTo(x3, 107);
    headCtx.closePath();
    headCtx.fill();
  }

  // Eyes
  for (const ex of [216, 296]) {
    headCtx.fillStyle = '#e5dfd6';
    headCtx.beginPath();
    headCtx.ellipse(ex, 124, 15, 7.5, 0, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.fillStyle = '#241710';
    headCtx.beginPath();
    headCtx.arc(ex, 124, 6.2, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.fillStyle = '#0d0908';
    headCtx.beginPath();
    headCtx.arc(ex, 124, 3.1, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.strokeStyle = '#361e13';
    headCtx.lineWidth = 2.6;
    headCtx.beginPath();
    headCtx.moveTo(ex - 16, 120);
    headCtx.quadraticCurveTo(ex, 113, ex + 16, 120);
    headCtx.stroke();
  }

  // Nose shading & nostrils
  headCtx.fillStyle = 'rgba(54, 28, 16, 0.34)';
  headCtx.fillRect(244, 118, 24, 42);
  headCtx.fillStyle = '#3a1f12';
  headCtx.beginPath();
  headCtx.ellipse(246, 162, 4.5, 3, 0, 0, Math.PI * 2);
  headCtx.ellipse(266, 162, 4.5, 3, 0, 0, Math.PI * 2);
  headCtx.fill();

  // Mustache & goatee
  headCtx.fillStyle = 'rgba(22, 16, 13, 0.65)';
  headCtx.fillRect(228, 174, 56, 7);
  headCtx.fillRect(236, 206, 40, 32);

  // Lips
  headCtx.fillStyle = '#5a3223';
  headCtx.beginPath();
  headCtx.ellipse(256, 190, 20, 5.5, 0, 0, Math.PI * 2);
  headCtx.fill();
  headCtx.strokeStyle = '#321910';
  headCtx.lineWidth = 2;
  headCtx.beginPath();
  headCtx.moveTo(236, 190);
  headCtx.lineTo(276, 190);
  headCtx.stroke();

  const head = makeTex(headC, aniso, 1, 1, true, THREE.ClampToEdgeWrapping);

  // 13. Radial Soft Contact Shadow
  const [shadC, shadCtx] = makeCanvas(128, 128);
  radGrad(shadCtx, 64, 64, 6, 60, [[0, 'rgba(0, 0, 0, 0.58)'], [0.55, 'rgba(0, 0, 0, 0.25)'], [1, 'rgba(0, 0, 0, 0)']], 0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(shadC);
  contactShadow.colorSpace = THREE.SRGBColorSpace;
  contactShadow.needsUpdate = true;

  // 14. Street-Art Gang Graffiti & Polish Slang Wall Murals (1024x512, 2:1 aspect)
  const buildGraffitiWallTex = (opts: {
    wallHex: string;
    mainTag: string;
    subTag: string;
    cornerTag?: string;
    primaryHex: string;
    secondaryHex: string;
    accentHex: string;
    triStripe?: 'lks' | 'rts' | 'none';
    skewDir?: number;
    seed: number;
  }): THREE.CanvasTexture => {
    const {
      wallHex,
      mainTag,
      subTag,
      cornerTag,
      primaryHex,
      secondaryHex,
      accentHex,
      triStripe = 'none',
      skewDir = -0.14,
      seed,
    } = opts;
    const [gc, gctx] = makeCanvas(1024, 512, wallHex);
    // Subtle brick / concrete panel noise & mortar lines
    for (let y = 0; y < 512; y += 32) {
      gctx.fillStyle = 'rgba(0,0,0,0.16)';
      gctx.fillRect(0, y, 1024, 2);
      const offset = ((y / 32) % 2) * 48;
      for (let x = offset; x < 1024; x += 96) {
        gctx.fillRect(x, y, 2, 32);
      }
    }
    for (let i = 0; i < 4200; i++) {
      gctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.055)';
      gctx.fillRect(((i * 97 + seed * 31) % 1024), ((i * 53 + seed * 17) % 512), 3, 3);
    }

    // Crisp gang tri-color banner (White-Red-White for ŁKS, Red-White-Red for RTS)
    if (triStripe === 'lks') {
      gctx.globalAlpha = 0.88;
      gctx.fillStyle = '#f4f6fa';
      gctx.fillRect(0, 148, 1024, 62);
      gctx.fillStyle = '#d61f26';
      gctx.fillRect(0, 210, 1024, 64);
      gctx.fillStyle = '#f4f6fa';
      gctx.fillRect(0, 274, 1024, 62);
      gctx.globalAlpha = 0.25;
      gctx.fillStyle = '#09090b';
      gctx.fillRect(0, 144, 1024, 5);
      gctx.fillRect(0, 336, 1024, 6);
      gctx.globalAlpha = 1;
    } else if (triStripe === 'rts') {
      gctx.globalAlpha = 0.86;
      gctx.fillStyle = '#c8102e';
      gctx.fillRect(0, 148, 1024, 62);
      gctx.fillStyle = '#f8fafc';
      gctx.fillRect(0, 210, 1024, 64);
      gctx.fillStyle = '#c8102e';
      gctx.fillRect(0, 274, 1024, 62);
      gctx.globalAlpha = 0.25;
      gctx.fillStyle = '#09090b';
      gctx.fillRect(0, 144, 1024, 5);
      gctx.fillRect(0, 336, 1024, 6);
      gctx.globalAlpha = 1;
    } else {
      gctx.fillStyle = primaryHex;
      gctx.globalAlpha = 0.24;
      gctx.fillRect(0, 185, 1024, 42);
      gctx.fillStyle = secondaryHex;
      gctx.fillRect(0, 227, 1024, 38);
      gctx.fillStyle = primaryHex;
      gctx.fillRect(0, 265, 1024, 42);
      gctx.globalAlpha = 1;
    }

    // Spray-paint halo behind main wordmark
    radGrad(
      gctx,
      512,
      236,
      30,
      380,
      [
        [0, accentHex],
        [0.55, 'rgba(0,0,0,0.24)'],
        [1, 'rgba(0,0,0,0)'],
      ],
      96,
      28,
      832,
      430
    );

    // Paint splatters & spray drips
    for (let s = 0; s < 68; s++) {
      const sx = 90 + ((s * 173 + seed * 41) % 840);
      const sy = 76 + ((s * 89 + seed * 29) % 330);
      const sr = 2 + (s % 6);
      gctx.fillStyle = s % 3 === 0 ? primaryHex : s % 3 === 1 ? secondaryHex : '#141417';
      gctx.globalAlpha = 0.78;
      gctx.beginPath();
      gctx.arc(sx, sy, sr, 0, Math.PI * 2);
      gctx.fill();
      if (s % 4 === 0) {
        gctx.fillRect(sx - 1.5, sy, 3, 28 + (s % 46));
      }
    }
    gctx.globalAlpha = 1;

    // Optional corner spray tag
    if (cornerTag) {
      gctx.save();
      gctx.translate(82, 70);
      gctx.rotate(-0.07);
      gctx.font = '900 40px "JetBrains Mono", monospace';
      gctx.textAlign = 'left';
      gctx.textBaseline = 'middle';
      gctx.lineWidth = 8;
      gctx.strokeStyle = '#0d0d10';
      gctx.strokeText(cornerTag, 0, 0);
      gctx.fillStyle = secondaryHex;
      gctx.fillText(cornerTag, 0, 0);
      gctx.restore();
    }

    // Slanted street tag main lettering (auto-sized for longer Polish slang tags)
    const fontSize = mainTag.length > 10 ? 116 : mainTag.length > 7 ? 142 : 178;
    gctx.save();
    gctx.translate(512, 230);
    gctx.transform(1, -0.045, skewDir, 1, 0, 0);
    gctx.font = `900 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
    gctx.textAlign = 'center';
    gctx.textBaseline = 'middle';
    gctx.lineJoin = 'round';
    gctx.fillStyle = 'rgba(0,0,0,0.82)';
    gctx.fillText(mainTag, 12, 14);
    gctx.lineWidth = 24;
    gctx.strokeStyle = '#0e0e11';
    gctx.strokeText(mainTag, 0, 0);
    gctx.lineWidth = 9;
    gctx.strokeStyle = secondaryHex;
    gctx.strokeText(mainTag, 0, 0);
    gctx.fillStyle = primaryHex;
    gctx.fillText(mainTag, 0, 0);
    gctx.restore();

    // Subtitle / slang stencil tag
    const subSize = subTag.length > 26 ? 42 : 50;
    gctx.save();
    gctx.translate(512, 386);
    gctx.font = `800 ${subSize}px "JetBrains Mono", monospace`;
    gctx.textAlign = 'center';
    gctx.textBaseline = 'middle';
    gctx.lineWidth = 10;
    gctx.strokeStyle = '#0d0d10';
    gctx.strokeText(subTag, 0, 0);
    gctx.fillStyle = secondaryHex;
    gctx.fillText(subTag, 0, 0);
    gctx.restore();

    // Bottom weathering
    linGrad(gctx, 0, 400, 0, 512, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(12,11,10,0.48)']], 0, 400, 1024, 112);
    return makeTex(gc, aniso, 1, 1, true, THREE.ClampToEdgeWrapping);
  };

  // RTS Red-White-Red Gang Graffitis
  const rtsGraffiti1 = buildGraffitiWallTex({
    wallHex: '#856f5d',
    mainTag: 'RTS',
    subTag: 'WIDZEW · 1910 · TU NASZ REWIR',
    cornerTag: 'WSCHÓD',
    primaryHex: '#d61f26',
    secondaryHex: '#f8fafc',
    accentHex: 'rgba(214,31,38,0.45)',
    triStripe: 'rts',
    seed: 11,
  });
  const rtsGraffiti2 = buildGraffitiWallTex({
    wallHex: '#6c5c50',
    mainTag: 'RTS CREW',
    subTag: 'CZERWONO-BIAŁO-CZERWONI',
    cornerTag: '1910',
    primaryHex: '#f8fafc',
    secondaryHex: '#d61f26',
    accentHex: 'rgba(248,250,252,0.38)',
    triStripe: 'rts',
    skewDir: 0.1,
    seed: 23,
  });
  const rtsGraffiti3 = buildGraffitiWallTex({
    wallHex: '#595450',
    mainTag: 'TYLKO WIDZEW',
    subTag: 'JAZDA Z NIMI · SERCE ŁODZI',
    cornerTag: 'RTS!',
    primaryHex: '#ef4444',
    secondaryHex: '#f8fafc',
    accentHex: 'rgba(200,16,46,0.42)',
    triStripe: 'rts',
    seed: 31,
  });
  const rtsGraffiti4 = buildGraffitiWallTex({
    wallHex: '#7d6152',
    mainTag: 'WIDZEW PANY',
    subTag: 'SZTYWNIUTKO · NIE WCHODŹ TU',
    cornerTag: '1910',
    primaryHex: '#f8fafc',
    secondaryHex: '#c8102e',
    accentHex: 'rgba(200,16,46,0.36)',
    triStripe: 'rts',
    seed: 41,
  });

  // ŁKS White-Red-White (Biało-Czerwono-Biali) Gang Graffitis
  const lksGraffiti1 = buildGraffitiWallTex({
    wallHex: '#666b73',
    mainTag: 'ŁKS',
    subTag: 'ŁÓDŹ · 1908 · BIAŁO-CZERWONO-BIALI',
    cornerTag: 'B·C·B',
    primaryHex: '#f8fafc',
    secondaryHex: '#d61f26',
    accentHex: 'rgba(248,250,252,0.42)',
    triStripe: 'lks',
    seed: 37,
  });
  const lksGraffiti2 = buildGraffitiWallTex({
    wallHex: '#7d6c5d',
    mainTag: 'ŁKS 1908',
    subTag: 'BIAŁO-CZERWONO-BIALI · RODOWICI',
    cornerTag: 'ŁÓDŹ',
    primaryHex: '#d61f26',
    secondaryHex: '#f8fafc',
    accentHex: 'rgba(214,31,38,0.40)',
    triStripe: 'lks',
    skewDir: 0.08,
    seed: 49,
  });
  const lksGraffiti3 = buildGraffitiWallTex({
    wallHex: '#555b63',
    mainTag: 'TYLKO ŁKS',
    subTag: 'POLESIE & ŚRÓDMIEŚCIE · REWIR',
    cornerTag: '1908',
    primaryHex: '#f8fafc',
    secondaryHex: '#d61f26',
    accentHex: 'rgba(248,250,252,0.45)',
    triStripe: 'lks',
    seed: 61,
  });
  const lksGraffiti4 = buildGraffitiWallTex({
    wallHex: '#726960',
    mainTag: 'B·C·B CREW',
    subTag: 'BIAŁO-CZERWONO-BIALI · ELO MORDO',
    cornerTag: 'ŁKS',
    primaryHex: '#d61f26',
    secondaryHex: '#f8fafc',
    accentHex: 'rgba(214,31,38,0.38)',
    triStripe: 'lks',
    seed: 73,
  });

  // Polish Street Slang Urban Graffitis
  const slangGraffiti1 = buildGraffitiWallTex({
    wallHex: '#635d56',
    mainTag: 'SIEMA MORDO',
    subTag: 'SZTYWNIUTKO NA REWIRZE · ELO',
    cornerTag: '100%',
    primaryHex: '#facc15',
    secondaryHex: '#f8fafc',
    accentHex: 'rgba(250,204,21,0.36)',
    skewDir: -0.16,
    seed: 83,
  });
  const slangGraffiti2 = buildGraffitiWallTex({
    wallHex: '#5d6660',
    mainTag: 'NIE MA LIPY',
    subTag: 'TRZYMAJ FASON BYKU · BEZ LĘKU',
    cornerTag: 'ULICA',
    primaryHex: '#38bdf8',
    secondaryHex: '#f8fafc',
    accentHex: 'rgba(56,189,248,0.34)',
    skewDir: 0.12,
    seed: 97,
  });
  const slangGraffiti3 = buildGraffitiWallTex({
    wallHex: '#6e5854',
    mainTag: 'ELO WARIAT!',
    subTag: 'ULICZNE ZASADY · UWAŻAJ NA SIEBIE',
    cornerTag: 'PDW',
    primaryHex: '#fb923c',
    secondaryHex: '#fef08a',
    accentHex: 'rgba(251,146,60,0.35)',
    seed: 109,
  });
  const slangGraffiti4 = buildGraffitiWallTex({
    wallHex: '#565965',
    mainTag: 'POZDRO DZIELNIA',
    subTag: 'KTO PYTA NIE BŁĄDZI · CICHO TAM',
    cornerTag: 'ŁÓDŹ',
    primaryHex: '#4ade80',
    secondaryHex: '#f8fafc',
    accentHex: 'rgba(74,222,128,0.32)',
    skewDir: -0.1,
    seed: 127,
  });

  const rtsGraffitis = [rtsGraffiti1, rtsGraffiti2, rtsGraffiti3, rtsGraffiti4];
  const lksGraffitis = [lksGraffiti1, lksGraffiti2, lksGraffiti3, lksGraffiti4];
  const slangGraffitis = [slangGraffiti1, slangGraffiti2, slangGraffiti3, slangGraffiti4];

  const set = {
    asphalt,
    concrete,
    grass,
    stucco,
    wood,
    brownTile,
    crate,
    blackDenim,
    pelvisDenim,
    denimBump,
    blackTank,
    lksBlackTank,
    lksBlackTanks,
    lksWhiteTank,
    lksWhiteTanks,
    lksAbdomenTank,
    lksSleeve,
    rtsRedTank,
    rtsAbdomenTank,
    rtsSleeve,
    rtsGraffiti1,
    rtsGraffiti2,
    rtsGraffiti3,
    rtsGraffiti4,
    rtsGraffitis,
    lksGraffiti1,
    lksGraffiti2,
    lksGraffiti3,
    lksGraffiti4,
    lksGraffitis,
    slangGraffiti1,
    slangGraffiti2,
    slangGraffiti3,
    slangGraffiti4,
    slangGraffitis,
    abdomenTank,
    teeSleeve,
    sleeveBump,
    chestBump,
    abdomenBump,
    armBump,
    sneakerYellow,
    beltTex,
    capBack,
    head,
    contactShadow,
  };
  const all = new Set<THREE.Texture>();
  for (const v of Object.values(set)) {
    if (Array.isArray(v)) {
      for (const tex of v) all.add(tex);
    } else {
      all.add(v);
    }
  }
  return { ...set, dispose: () => all.forEach((t) => t.dispose()) };
}
