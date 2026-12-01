// 小型矩陣運算（資產配置用，資產數 ≤ 15）：不另外裝套件，自己寫幾個需要的函式
//
// 為什麼不用現成的套件？只需要乘法、反矩陣、對稱矩陣的最大特徵值，這幾十行就夠，
// 也不會讓網站變大。資產很少，簡單的演算法（高斯消去、Jacobi）就很快也很準。

export type Matrix = number[][];

export function matVec(m: Matrix, v: number[]): number[] {
  return m.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
}

export function matMul(a: Matrix, b: Matrix): Matrix {
  return a.map((row) => b[0].map((_, j) => row.reduce((s, x, k) => s + x * b[k][j], 0)));
}

export function transpose(m: Matrix): Matrix {
  return m[0] ? m[0].map((_, j) => m.map((row) => row[j])) : [];
}

export function add(a: Matrix, b: Matrix): Matrix {
  return a.map((row, i) => row.map((x, j) => x + b[i][j]));
}

export function scale(m: Matrix, k: number): Matrix {
  return m.map((row) => row.map((x) => x * k));
}

export function dot(a: number[], b: number[]): number {
  return a.reduce((s, x, i) => s + x * b[i], 0);
}

/** wᵀ M w（組合變異數） */
export function quadForm(w: number[], m: Matrix): number {
  return dot(w, matVec(m, w));
}

/** 反矩陣（高斯－喬丹消去，部分選主元）；奇異矩陣丟出錯誤 */
export function inverse(m: Matrix): Matrix {
  const n = m.length;
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-14) throw new Error("矩陣不可逆");
    [a[c], a[p]] = [a[p], a[c]];
    const piv = a[c][c];
    for (let j = 0; j < 2 * n; j++) a[c][j] /= piv;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r][c];
      if (f !== 0) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j];
    }
  }
  return a.map((row) => row.slice(n));
}

/**
 * 對稱矩陣的特徵值（Jacobi 旋轉法）。資產數很少，跑到非對角元素幾乎為 0 就停，
 * 結果和 numpy 的 eigvalsh 一致到小數點後十幾位（最佳化的步長要用，和 Python 版一致很重要）。
 */
export function eigenvaluesSym(m: Matrix): number[] {
  const n = m.length;
  const a = m.map((row) => [...row]);
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
      }
    }
  }
  return a.map((row, i) => row[i]).sort((x, y) => x - y);
}

export function maxEigenSym(m: Matrix): number {
  return Math.max(...eigenvaluesSym(m));
}
