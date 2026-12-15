/**
 * Statements are well under a few MB. A bigger file is most likely picked by mistake, and reading it whole would freeze
 * the tab, so it is refused from its size alone, before any of it is read (GUARDRAILS §5, #184).
 */
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

/** The message for a file too large to import, or null when its size is fine. Reads only `size`. */
export function fileTooLarge(file: { size: number }): string | null {
  return file.size > MAX_IMPORT_BYTES ? 'This file is over 20 MB, too large for a statement. Check you picked the right file.' : null;
}
