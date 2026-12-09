const GERMAN: Record<string, string> = {ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss'};
const MAX_LENGTH = 60;

/** Macht aus einem frei gewählten Namen eine Kennung, die als Ordnername überall funktioniert. */
export function slugify(name: string): string {
  const base = name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[äöüß]/g, (char) => GERMAN[char])
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cut = base.slice(0, MAX_LENGTH).replace(/-+$/g, '');
  return cut || 'projekt';
}

/** Muster, dem jede Projektkennung genügen muss. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
