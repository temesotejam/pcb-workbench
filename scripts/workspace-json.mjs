import { openSync, closeSync, fstatSync, readSync, constants } from "node:fs";
export const LIMIT = 4 * 1024 * 1024;
export function readJson(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > LIMIT) throw Error("Expected a regular JSON file of at most 4 MiB");
    const buffer = Buffer.alloc(LIMIT + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size > LIMIT) throw Error("JSON exceeds 4 MiB");
    return JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(buffer.subarray(0, size)));
  } finally { closeSync(fd); }
}
