/**
 * How much of `budget` each item may take: all it asks for if the items fit
 * together, else an even split in which what a small item leaves goes to the
 * larger ones.
 */
export function shares(sizes: readonly number[], budget: number): number[] {
  const out = sizes.map(() => 0)
  let left = budget
  const ascending = sizes.map((size, i) => ({ size, i })).sort((a, b) => a.size - b.size)
  for (const [taken, { size, i }] of ascending.entries()) {
    const share = Math.min(size, Math.floor(left / (sizes.length - taken)))
    out[i] = share
    left -= share
  }
  return out
}
