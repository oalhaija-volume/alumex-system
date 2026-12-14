import type { ProjectBranch, ProjectGovernorate } from '@/lib/intake/projectBranch';
import type { QuoteSnapshot } from './pricing';
import type { Agreement2027Snapshot } from '@/lib/contracts/agreement2027Types';
export type ContractSnapshot = {referenceCopy?:number;agreement2027?:Agreement2027Snapshot;branch?:ProjectBranch|null;createdBy?:string;template?:'residential'|'commercial'|'unified'|'hybered';number:string;createdAt:string;quotation:QuoteSnapshot;client:{name:string;mobile:string|null;client_type:string|null};project:{reference_scheme?:string|null;branch?:ProjectBranch|null;governorate?:ProjectGovernorate|null;name:string;number:string;address:string|null};terms:{title:string;text:string}[]};
export type SignedEvidence = {method:'digital'|'upload'|'hard_copy';signer:string;signature?:string;path?:string;fileName?:string;recordedBy?:string};
export type SalesFlow = {project_id:string;revision:number;stage:string;quotation:QuoteSnapshot;contract:ContractSnapshot|null;evidence:SignedEvidence|null;signed_at:string|null;accepted_at?:string|null;accepted_by?:string|null};
export type QuotationRevision = {version:number;quotation:QuoteSnapshot;contract:ContractSnapshot|null;previous_stage:string;superseded_at:string};
