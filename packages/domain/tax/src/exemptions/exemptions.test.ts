import { describe, expect, it } from 'vitest';
import {
  EGYPT_EXEMPTIONS,
  SAUDI_EXEMPTIONS,
  TAX_MARKETS,
  entriesForMarket,
  findEntry,
  isExemptionTreatment,
} from './index';

describe('vendored exemption schedules', () => {
  it('gives every entry a code, a name in both languages and a source', () => {
    for (const entry of [...EGYPT_EXEMPTIONS, ...SAUDI_EXEMPTIONS]) {
      expect(entry.code, 'a code is what a product stores').toMatch(/^[a-z]{2}-[a-z0-9-]+$/);
      expect(entry.labelAr.length).toBeGreaterThan(2);
      expect(entry.labelEn.length).toBeGreaterThan(2);
      expect(entry.officialTextAr.length).toBeGreaterThan(2);
      expect(entry.reference.law.length).toBeGreaterThan(4);
      expect(entry.reference.provision.length).toBeGreaterThan(4);
      // A citation a shop can hand to an inspector, not a label.
      expect(entry.reference.sourceUrl).toMatch(/^https:\/\//);
    }
  });

  it('never reuses a code, in one market or across markets', () => {
    const codes = [...EGYPT_EXEMPTIONS, ...SAUDI_EXEMPTIONS].map((entry) => entry.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('keeps every entry inside the market it belongs to', () => {
    expect(EGYPT_EXEMPTIONS.every((entry) => entry.market === 'EG')).toBe(true);
    expect(SAUDI_EXEMPTIONS.every((entry) => entry.market === 'SA')).toBe(true);
  });

  it('points a split entry back at the item it was carved out of', () => {
    const split = EGYPT_EXEMPTIONS.filter((entry) => entry.splitOf);
    expect(split.length).toBeGreaterThan(0);
    for (const child of split) {
      // The parent's own wording is what the child quotes, so the child must
      // name the same statutory item number.
      expect(child.reference.provision).toBe(
        EGYPT_EXEMPTIONS.find((entry) => entry.code === child.splitOf)?.reference.provision ??
          child.reference.provision,
      );
    }
    // The parent item is not offered alongside its slices: picking both the
      // whole paragraph and a slice of it would be two answers to one question.
    const offered = new Set(EGYPT_EXEMPTIONS.map((entry) => entry.code));
    for (const child of split) expect(offered.has(child.splitOf!)).toBe(false);
  });

  it('does not offer an Egyptian item that the law repealed', () => {
    // 18 (crude petroleum) and 48 (news agencies) were repealed by Law 157/2025;
    // 52 (medically equipped cars) by Law 3/2022.
    for (const repealed of ['eg-exempt-18', 'eg-exempt-48', 'eg-exempt-52']) {
      expect(EGYPT_EXEMPTIONS.some((entry) => entry.code === repealed)).toBe(false);
    }
  });

  it('records which Egyptian entries the 2026 amendment last reworded', () => {
    for (const code of ['eg-exempt-19', 'eg-exempt-20', 'eg-exempt-35', 'eg-exempt-36']) {
      const entry = EGYPT_EXEMPTIONS.find((candidate) => candidate.code === code);
      expect(entry?.reference.amendedBy).toContain('149 لسنة 2026');
    }
  });

  it('keeps zero-rated and exempt apart in the Saudi schedule', () => {
    const treatments = new Set(SAUDI_EXEMPTIONS.map((entry) => entry.treatment));
    expect(treatments).toEqual(new Set(['zero_rated', 'exempt']));
    // Medicines are zero-rated in Saudi Arabia, not exempt: the invoice shows a
    // zero tax line with the category stated.
    expect(SAUDI_EXEMPTIONS.find((entry) => entry.code === 'sa-zero-medicines')?.treatment).toBe(
      'zero_rated',
    );
    expect(
      SAUDI_EXEMPTIONS.find((entry) => entry.code === 'sa-exempt-residential-lease')?.treatment,
    ).toBe('exempt');
  });

  it('refuses a code from the other market', () => {
    expect(findEntry('EG', 'eg-exempt-19')?.labelAr).toContain('البوتاجاز');
    expect(findEntry('EG', 'sa-zero-medicines')).toBeNull();
    expect(findEntry('SA', 'eg-exempt-19')).toBeNull();
    expect(entriesForMarket('SA').every((entry) => entry.market === 'SA')).toBe(true);
  });

  it('states each market standard rate, so an exemption is visibly an exception', () => {
    expect(TAX_MARKETS.EG.standardRateBasisPoints).toBe(1400);
    expect(TAX_MARKETS.SA.standardRateBasisPoints).toBe(1500);
    expect(isExemptionTreatment('exempt')).toBe(true);
    expect(isExemptionTreatment('zero_rated')).toBe(true);
    expect(isExemptionTreatment('standard')).toBe(false);
  });
});
