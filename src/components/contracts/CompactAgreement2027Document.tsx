"use client";
import type { ReactNode } from 'react';
import type { ContractSnapshot } from '@/lib/workflow/types';
import type { Agreement2027Product } from '@/lib/contracts/agreement2027Products';
import { TypesetCompactAgreement2027Document } from './TypesetCompactAgreement2027Document';

export function CompactAgreement2027Document(props: {
  contract: ContractSnapshot;
  products: Agreement2027Product[];
  renderHeader: () => ReactNode;
  renderFields: (sourcePage: number, keys?: readonly string[], offsetY?: number) => ReactNode;
  renderCoverChecks: () => ReactNode;
}) {
  return <TypesetCompactAgreement2027Document {...props} />;
}
