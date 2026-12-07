export type ContractPaymentReceipt = {
  amount: number;
  currency: string;
  confirmedAt: string;
  contractNumber: string;
};

export type ContractPaymentStatus = {
  status: 'confirmed' | 'unconfirmed' | 'unavailable';
  receipt: ContractPaymentReceipt | null;
  totalPaid?: number;
  paymentCount?: number;
  effectiveContractNumber?: string;
};
