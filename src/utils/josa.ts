/** Numbers read with a final consonant: 영 일 삼 육 칠 팔. */
const DIGIT_BATCHIM = "013678";

/**
 * The particle for `word` from a pair like "을/를" (D4-2): the first after a final consonant.
 * Hangul and digits decide; a Latin letter or symbol at the end keeps both, "을(를)".
 */
export function josa(word: string, pair: `${string}/${string}`) {
  const [withB, without] = pair.split("/");
  const c = word.trimEnd().at(-1) ?? "";
  const code = c.charCodeAt(0) - 0xac00;
  const b =
    code >= 0 && code < 11172
      ? code % 28 !== 0
      : /\d/.test(c)
        ? DIGIT_BATCHIM.includes(c)
        : null;
  return b === null ? `${withB}(${without})` : b ? withB : without;
}
