(args) => { const [zt, D, hgt] = args; const m = __NB.mount; const sc = __NB.neon.scroll.position.z; let best = null, bd = 1e9;
  for (let i = 0; i < m.kin; i += 24) { const x = m.k1[i * 4], y = m.k1[i * 4 + 1], z = m.k1[i * 4 + 2] + sc; const dd = Math.abs(z - zt) + Math.abs(x) * 0.3; if (dd < bd) { bd = dd; best = [x, y, z, m.k1[i * 4 + 3], m.k0[i * 4 + 2]]; } }
  const [x, y, z, s] = best; const sx = x > 0 ? -1 : 1; return [x + sx * D * s, y + hgt, z + D * s * 0.6, x, y, z]; }
