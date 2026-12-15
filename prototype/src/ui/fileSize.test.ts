import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_BYTES, fileTooLarge } from './fileSize';

/** A file whose contents can't be read: the size check must decide from `size` alone (#184). */
const unreadable = (size: number) => ({
  name: 'big.pdf', size,
  arrayBuffer: () => { throw new Error('read'); }, text: () => { throw new Error('read'); }, slice: () => { throw new Error('read'); },
});

describe('import file size (#184)', () => {
  it('refuses a file over the limit without reading it, with a plain message', () => {
    expect(MAX_IMPORT_BYTES).toBe(20 * 1024 * 1024);
    expect(fileTooLarge(unreadable(MAX_IMPORT_BYTES + 1))).toBe('This file is over 20 MB, too large for a statement. Check you picked the right file.');
  });
  it('lets a file at the limit or under through', () => {
    expect(fileTooLarge(unreadable(MAX_IMPORT_BYTES))).toBeNull();
    expect(fileTooLarge(unreadable(250_000))).toBeNull();
  });
});
