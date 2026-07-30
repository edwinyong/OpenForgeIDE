import type { AiEditHunk, AiFileReview } from "../types";

export function createHunks(before: string, after: string): AiEditHunk[] {
  const oldLines = lines(before), newLines = lines(after), hunks: AiEditHunk[] = [];
  let oldIndex = 0, newIndex = 0;
  while (oldIndex < oldLines.length || newIndex < newLines.length) {
    if (oldLines[oldIndex] === newLines[newIndex]) { oldIndex++; newIndex++; continue; }
    const beforeStart = oldIndex, afterStart = newIndex;
    let anchor: [number, number] | undefined;
    const oldLimit = Math.min(oldLines.length - oldIndex, 80), newLimit = Math.min(newLines.length - newIndex, 80);
    for (let distance = 1; distance <= oldLimit + newLimit && !anchor; distance++) {
      for (let oldOffset = 0; oldOffset <= Math.min(distance, oldLimit); oldOffset++) {
        const newOffset = distance - oldOffset;
        if (newOffset <= newLimit && oldLines[oldIndex + oldOffset] === newLines[newIndex + newOffset]) { anchor = [oldOffset, newOffset]; break; }
      }
    }
    if (!anchor) { oldIndex = oldLines.length; newIndex = newLines.length; }
    else { oldIndex += anchor[0]; newIndex += anchor[1]; }
    hunks.push({ id: crypto.randomUUID(), beforeStart, beforeEnd: oldIndex, afterStart, afterEnd: newIndex, status: "pending" });
  }
  return hunks.filter((hunk) => hunk.beforeStart !== hunk.beforeEnd || hunk.afterStart !== hunk.afterEnd);
}

export function composeReview(review: AiFileReview, nextHunks = review.hunks): string {
  const before = lines(review.before), after = lines(review.after), output: string[] = [];
  let cursor = 0;
  for (const hunk of nextHunks) {
    output.push(...after.slice(cursor, hunk.afterStart));
    output.push(...(hunk.status === "undone" ? before.slice(hunk.beforeStart, hunk.beforeEnd) : after.slice(hunk.afterStart, hunk.afterEnd)));
    cursor = hunk.afterEnd;
  }
  output.push(...after.slice(cursor));
  return output.join(review.after.includes("\r\n") ? "\r\n" : review.before.includes("\r\n") ? "\r\n" : "\n");
}

const lines = (text: string) => text.split(/\r?\n/);
