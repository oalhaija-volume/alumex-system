export const MAX_PROJECT_PDF_BYTES = 25 * 1024 * 1024;

export type ProjectPdfFile = {
  id: string;
  name: string;
  bytes: number;
  mime: 'application/pdf';
  createdAt: string;
  uploadedBy: string | null;
  uploadedByName: string | null;
};

export type ProjectPdfFilesResponse = {
  files: ProjectPdfFile[];
  canUpload: boolean;
  maxBytes: number;
};

export type ProjectPdfReservationResponse = { file: ProjectPdfFile; uploadUrl: string };
