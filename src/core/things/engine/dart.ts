/**
 * The parts of Dart's core library whose behavior the engine depends on, where JavaScript differs.
 * The copy of the engine must give the same answers as the original, so it uses these.
 */

/** Dart's `num.round()`: half away from zero. `Math.round` rounds half up. */
// Adding 0 turns -0 into 0: the result is an integer in Dart, which has no -0 integer.
export const dartRound = (value: number): number => Math.sign(value) * Math.round(Math.abs(value)) + 0;

/** Dart's `double.compareTo`: -0.0 comes before 0.0, and NaN after every number. */
export function compareDoubles(a: number, b: number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  if (a === b) {
    if (a !== 0) return 0;
    const aNegative = Object.is(a, -0);
    const bNegative = Object.is(b, -0);
    return aNegative === bNegative ? 0 : aNegative ? -1 : 1;
  }
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  return -1;
}

/** Dart's `max` of `dart:math` for two doubles. */
export function dartMax(a: number, b: number): number {
  if (a > b) return a;
  if (a < b) return b;
  if (Number.isNaN(b)) return b;
  if (a === 0 && Object.is(a, -0)) return b;
  return a;
}

/** Dart's `String.compareTo`: by UTF-16 code units. `localeCompare` would differ. */
export const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Dart's `int.compareTo` and `Comparable.compare` of two integers. */
export const compareInts = (a: number, b: number): number => Math.sign(a - b);

// Dart's `String.trim` also removes U+0085, which JavaScript's `trim` keeps.
const dartWhitespace = /^[\s\u0085]+|[\s\u0085]+$/gu;

export const dartTrim = (text: string): string => text.replace(dartWhitespace, "");

const insertionSortThreshold = 32;

/**
 * Dart's `List.sort`: an insertion sort for up to 33 items, then a dual-pivot quicksort, which is not stable.
 * Equal items can end in another order than with `Array.prototype.sort`, so the copy sorts with this one.
 */
export function dartSort<T>(list: T[], compare: (a: T, b: T) => number): void {
  doSort(list, 0, list.length - 1, compare);
}

function doSort<T>(a: T[], left: number, right: number, compare: (a: T, b: T) => number): void {
  if (right - left <= insertionSortThreshold) insertionSort(a, left, right, compare);
  else dualPivotQuicksort(a, left, right, compare);
}

// The lists hold only items of type T, and every index stays inside the list, so the reads are safe.
const at = <T>(a: T[], index: number): T => a[index] as T;

function insertionSort<T>(a: T[], left: number, right: number, compare: (a: T, b: T) => number): void {
  for (let i = left + 1; i <= right; i++) {
    const element = at(a, i);
    let j = i;
    while (j > left && compare(at(a, j - 1), element) > 0) {
      a[j] = at(a, j - 1);
      j--;
    }
    a[j] = element;
  }
}

function dualPivotQuicksort<T>(a: T[], left: number, right: number, compare: (a: T, b: T) => number): void {
  const sixth = Math.trunc((right - left + 1) / 6);
  const index1 = left + sixth;
  const index5 = right - sixth;
  const index3 = Math.trunc((left + right) / 2);
  const index2 = index3 - sixth;
  const index4 = index3 + sixth;

  let el1 = at(a, index1);
  let el2 = at(a, index2);
  let el3 = at(a, index3);
  let el4 = at(a, index4);
  let el5 = at(a, index5);
  // A sorting network for the five elements.
  if (compare(el1, el2) > 0) [el1, el2] = [el2, el1];
  if (compare(el4, el5) > 0) [el4, el5] = [el5, el4];
  if (compare(el1, el3) > 0) [el1, el3] = [el3, el1];
  if (compare(el2, el3) > 0) [el2, el3] = [el3, el2];
  if (compare(el1, el4) > 0) [el1, el4] = [el4, el1];
  if (compare(el3, el4) > 0) [el3, el4] = [el4, el3];
  if (compare(el2, el5) > 0) [el2, el5] = [el5, el2];
  if (compare(el2, el3) > 0) [el2, el3] = [el3, el2];
  if (compare(el4, el5) > 0) [el4, el5] = [el5, el4];

  const pivot1 = el2;
  const pivot2 = el4;
  a[index1] = el1;
  a[index3] = el3;
  a[index5] = el5;
  a[index2] = at(a, left);
  a[index4] = at(a, right);

  let less = left + 1;
  let great = right - 1;
  const pivotsAreEqual = compare(pivot1, pivot2) === 0;
  if (pivotsAreEqual) {
    const pivot = pivot1;
    for (let k = less; k <= great; k++) {
      const ak = at(a, k);
      let comp = compare(ak, pivot);
      if (comp === 0) continue;
      if (comp < 0) {
        if (k !== less) {
          a[k] = at(a, less);
          a[less] = ak;
        }
        less++;
      } else {
        for (;;) {
          comp = compare(at(a, great), pivot);
          if (comp > 0) {
            great--;
            continue;
          } else if (comp < 0) {
            a[k] = at(a, less);
            a[less++] = at(a, great);
            a[great--] = ak;
            break;
          } else {
            a[k] = at(a, great);
            a[great--] = ak;
            break;
          }
        }
      }
    }
  } else {
    for (let k = less; k <= great; k++) {
      const ak = at(a, k);
      const compPivot1 = compare(ak, pivot1);
      if (compPivot1 < 0) {
        if (k !== less) {
          a[k] = at(a, less);
          a[less] = ak;
        }
        less++;
      } else {
        const compPivot2 = compare(ak, pivot2);
        if (compPivot2 > 0) {
          for (;;) {
            let comp = compare(at(a, great), pivot2);
            if (comp > 0) {
              great--;
              if (great < k) break;
              continue;
            } else {
              comp = compare(at(a, great), pivot1);
              if (comp < 0) {
                a[k] = at(a, less);
                a[less++] = at(a, great);
                a[great--] = ak;
              } else {
                a[k] = at(a, great);
                a[great--] = ak;
              }
              break;
            }
          }
        }
      }
    }
  }

  a[left] = at(a, less - 1);
  a[less - 1] = pivot1;
  a[right] = at(a, great + 1);
  a[great + 1] = pivot2;

  doSort(a, left, less - 2, compare);
  doSort(a, great + 2, right, compare);

  if (pivotsAreEqual) return;

  if (less < index1 && great > index5) {
    while (compare(at(a, less), pivot1) === 0) less++;
    while (compare(at(a, great), pivot2) === 0) great--;
    for (let k = less; k <= great; k++) {
      const ak = at(a, k);
      const compPivot1 = compare(ak, pivot1);
      if (compPivot1 === 0) {
        if (k !== less) {
          a[k] = at(a, less);
          a[less] = ak;
        }
        less++;
      } else {
        const compPivot2 = compare(ak, pivot2);
        if (compPivot2 === 0) {
          for (;;) {
            let comp = compare(at(a, great), pivot2);
            if (comp === 0) {
              great--;
              if (great < k) break;
              continue;
            } else {
              comp = compare(at(a, great), pivot1);
              if (comp < 0) {
                a[k] = at(a, less);
                a[less++] = at(a, great);
                a[great--] = ak;
              } else {
                a[k] = at(a, great);
                a[great--] = ak;
              }
              break;
            }
          }
        }
      }
    }
    doSort(a, less, great, compare);
  } else {
    doSort(a, less, great, compare);
  }
}
