import type { FamilyView } from '../engine/family';
import { isBondLike } from '../engine/isin';
import { equityPickDisputed } from '../engine/market';
import type { Security, TaxType } from '../engine/types';

/** One fund on the member page's "Funds to check" (design §5, #91). */
export interface FundToCheck {
  isin: string;
  name: string;
  category?: string;
  /** Not held now: sold this tax year (finding 17c). */
  sold: boolean;
  /** A suggested type for a fund still `check`, applied only when the family confirms it. */
  suggested?: Security['suggested'];
  /** The curated entry's type, where the family's own pick differs from it. */
  curated?: Security['curated'];
  /** The family's own pick, where it differs from the curated entry. */
  pick?: TaxType;
  /** An Equity pick that the curated entry contradicts: its equity moves are held back. */
  heldBack: boolean;
}

/**
 * Funds a member holds, or sold this tax year, whose type is still `check`, plus those whose family pick disagrees
 * with a curated, cited entry. Gold bonds and bonds are left out: they have no scheme document to pick from.
 */
export function fundsToCheck(fam: Pick<FamilyView, 'members'> & Partial<Pick<FamilyView, 'securities' | 'booked' | 'rules'>>, memberId: string): FundToCheck[] {
  const v = fam.members.find((x) => x.member.id === memberId);
  const out: FundToCheck[] = [];
  const seen = new Set<string>();
  const add = (isin: string, name: string, sold: boolean, check: boolean) => {
    const sec = fam.securities?.get(isin);
    if (seen.has(isin) || isBondLike(isin) || (!check && !sec?.curated)) return;
    seen.add(isin);
    out.push({
      isin, name: name || sec?.name || isin, sold, heldBack: sec != null && equityPickDisputed(sec),
      ...(sec?.category ? { category: sec.category } : {}),
      ...(sec?.suggested ? { suggested: sec.suggested } : {}),
      ...(sec?.curated ? { curated: sec.curated, pick: sec.taxType } : {}),
    });
  };
  for (const h of v?.holdings ?? []) add(h.isin, h.name, false, h.taxType === 'check');
  const rules = fam.rules;
  for (const r of rules ? fam.booked ?? [] : []) {
    if (r.memberId === memberId && r.isin && r.sellDate >= rules!.start && r.sellDate <= rules!.end) add(r.isin, '', true, fam.securities?.get(r.isin)?.taxType === 'check');
  }
  return out;
}
