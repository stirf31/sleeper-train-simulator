(args) => { const [TYPE, zt, yt, distK, side] = args; const m = __NB.mount; const sc = __NB.neon.scroll.position.z; let best = null, bd = 1e9;
  for (let i = 0; i < m.signs; i++) { const t = m.sM[i * 4]; if (TYPE >= 0 && t !== TYPE) continue; const o = i * 16;
    const x = m.sMat[o + 12], y = m.sMat[o + 13], z = m.sMat[o + 14] + sc; if (side && Math.sign(x) !== side) continue;
    const dd = Math.abs(z - zt) + Math.abs(y - yt) * 0.7; if (dd < bd) { bd = dd; best = [x, y, z, m.sMat[o + 8], m.sMat[o + 10], Math.hypot(m.sMat[o], m.sMat[o + 2]), m.sMat[o + 5]]; } }
  const [x, y, z, nx, nz, W, H] = best; const L = Math.hypot(nx, nz) || 1; const D = Math.max(W, H) * distK;
  return [x + nx / L * D * 0.8 + nz / L * D * 0.35, y - H * 0.15, z + nz / L * D * 0.8 - nx / L * D * 0.35, x, y, z]; }
