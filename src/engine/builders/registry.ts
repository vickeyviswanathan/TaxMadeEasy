import type { ITRForm, TaxpayerInput } from '../../rules/types';
import type { TaxComparisonResult } from '../tax';
import { buildITR1JsonDraft } from './itr1Builder';
import { buildITR2JsonDraft } from './itr2Builder';
import { buildITR3JsonDraft } from './itr3Builder';
import { buildITR4JsonDraft } from './itr4Builder';
import { buildITR5JsonDraft } from './itr5Builder';
import { buildITR6JsonDraft } from './itr6Builder';
import { buildITR7JsonDraft } from './itr7Builder';

export type ItrBuilder = (input: TaxpayerInput, cmp: TaxComparisonResult) => Record<string, unknown>;

/**
 * Uniform dispatch table for official CBDT JSON exporters.
 * A form gets an auto-JSON export button iff a builder is registered here.
 */
export const BUILDERS: Partial<Record<ITRForm, ItrBuilder>> = {
  'ITR-1': buildITR1JsonDraft,
  'ITR-2': buildITR2JsonDraft,
  'ITR-3': buildITR3JsonDraft,
  'ITR-4': buildITR4JsonDraft,
  'ITR-5': buildITR5JsonDraft,
  'ITR-6': buildITR6JsonDraft,
  'ITR-7': buildITR7JsonDraft,
};
