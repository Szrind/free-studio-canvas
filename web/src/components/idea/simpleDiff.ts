export interface DiffSegment {
  type: "same" | "removed" | "added";
  text: string;
}

/**
 * 零依賴輕量中文/英文行內 Diff（按標點與短字塊切分，專為手機行內紅刪綠增優化）
 */
export function computeInlineDiff(oldText: string, newText: string): DiffSegment[] {
  if (oldText === newText) {
    return oldText ? [{ type: "same", text: oldText }] : [];
  }
  const tokenize = (s: string) =>
    s.match(/[A-Za-z0-9_@:.-]+|[\u4e00-\u9fff]|[^\s\u4e00-\u9fffA-Za-z0-9_@:.-]+|\s+/g) || [];

  const a = tokenize(oldText);
  const b = tokenize(newText);

  // 長度極長時退回段落對照避免 O(n*m) 延遲
  if (a.length * b.length > 60000) {
    const out: DiffSegment[] = [];
    if (oldText) out.push({ type: "removed", text: oldText });
    if (newText) out.push({ type: "added", text: newText });
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const raw: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: "removed", text: a[i] });
      i++;
    } else {
      raw.push({ type: "added", text: b[j] });
      j++;
    }
  }
  while (i < m) raw.push({ type: "removed", text: a[i++] });
  while (j < n) raw.push({ type: "added", text: b[j++] });

  // 合併相鄰同類型段落
  const merged: DiffSegment[] = [];
  for (const seg of raw) {
    const last = merged[merged.length - 1];
    if (last && last.type === seg.type) {
      last.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}
