"use client";
import type { ContractSnapshot, SignedEvidence } from '@/lib/workflow/types';
import type { ContractPaymentStatus } from '@/lib/contracts/paymentReceipt';
import { ContractPaymentSummary } from './ContractPaymentSummary';
import { LegacyAgreement2027Document } from './LegacyAgreement2027Document';
import { SourceAgreement2027Document } from './SourceAgreement2027Document';
import { DocumentFooter, DocumentParties, OpeningSchedule } from '@/components/workflow/CommercialDocument';
import styles from './SourceAgreement2027Document.module.css';
import typography from './AgreementTypography.module.css';

export function Agreement2027Document({ contract, signedAt, evidence, payment }: { contract: ContractSnapshot; signedAt?: string | null; evidence?: SignedEvidence | null; payment?: ContractPaymentStatus }) {
 if (contract.agreement2027 && (contract.template === 'hybered' || contract.agreement2027.documentLayout === 'source-pdf-2027' && (contract.template === 'residential' || contract.template === 'commercial'))) return <>
  <SourceAgreement2027Document contract={contract} signedAt={signedAt} evidence={evidence} payment={payment} />
  <section data-agreement-section="opening-schedule" data-contract-opening-schedule className={`${styles.openingSchedule} ${typography.schedule}`}>
   <ContractPaymentSummary contract={contract} payment={payment} />
   <DocumentParties client={contract.client} project={{ ...contract.project, branch: contract.branch ?? contract.project.branch }} />
   <OpeningSchedule quote={contract.quotation} areaBasis="billable" />
   <DocumentFooter reference={contract.number} />
  </section>
 </>;
 // A saved contract predating the source layout keeps its original rendering.
 return <LegacyAgreement2027Document contract={contract} signedAt={signedAt} payment={payment} />;
}
