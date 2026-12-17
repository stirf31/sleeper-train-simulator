// GPU (DUNES_GLSL) vs CPU (duneHeight) lockstep check, run in a browser page (see lockstep.py).
import { NOISE_GLSL } from '../../src/shaders/chunks';
import { DUNES_GLSL, duneHeight, type DuneZone } from '../../src/worlds/desert/dunes';

declare global { interface Window { lockstep: (n: number) => unknown } }

window.lockstep = (n: number) => {
  const zones: DuneZone[] = [{ start: 6000, end: 14000, amp: 0.55 }];
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    pts.push([Math.sin(i * 12.9898) * 2600, 300 + t * 22000 + Math.cos(i * 4.1414) * 300]);
  }
  const c = document.createElement('canvas');
  c.width = n; c.height = 1;
  const gl = c.getContext('webgl2')!;
  gl.getExtension('EXT_color_buffer_float');
  const vs = `#version 300 es
in vec2 aP; out vec2 vXU; uniform vec2 uXU[1]; void main(){ vXU = vec2(0.0); gl_Position = vec4(aP, 0.0, 1.0); }`;
  const fs = `#version 300 es
precision highp float; precision highp int;
${NOISE_GLSL}
${DUNES_GLSL}
uniform sampler2D uPts; out vec4 o;
void main(){ vec2 p = texelFetch(uPts, ivec2(gl_FragCoord.xy), 0).xy; o = vec4(ns_duneH(p.x, p.y), nsRockW, nsApronW, 0.0); }`;
  const sh = (t: number, s: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x) ?? 'compile'); return x; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  gl.useProgram(prog);
  const zl = gl.getUniformLocation(prog, 'uDzone');
  const zv = new Float32Array(16); for (let i = 0; i < 4; i++) zv.set([1e9, -1e9, 1, 0], i * 4); zv.set([zones[0].start, zones[0].end, zones[0].amp, 0], 0);
  gl.uniform4fv(zl, zv);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  const data = new Float32Array(n * 4); pts.forEach(([x, u], i) => data.set([x, u, 0, 0], i * 4));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, 1, 0, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const rt = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, rt);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, 1, 0, gl.RGBA, gl.FLOAT, null);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(gl.getUniformLocation(prog, 'uPts'), 0);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aP'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, n, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
  const out = new Float32Array(n * 4); gl.readPixels(0, 0, n, 1, gl.RGBA, gl.FLOAT, out);
  let maxErr = 0, worst = [0, 0], rockPts = 0, maxRock = 0;
  pts.forEach(([x, u], i) => {
    const cpu = duneHeight(x, u, zones);
    const e = Math.abs(cpu - out[i * 4]);
    if (e > maxErr) { maxErr = e; worst = [x, u]; }
    if (out[i * 4 + 1] > 0.5) { rockPts++; maxRock = Math.max(maxRock, out[i * 4]); }
  });
  return { n, maxErr, worst, rockPts, maxRockH: maxRock };
};
