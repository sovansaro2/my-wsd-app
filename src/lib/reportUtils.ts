import { scopedFiles, offlineScope } from './offlineScope';
import localforage from 'localforage';

export interface SavedReport {
  id: string;
  title: string;
  type: 'image/png' | 'image/jpeg' | 'application/pdf' | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  date: string;
  dataUrl?: string; // For images and PDFs if small enough, but usually we store Blob
  blob?: Blob; 
}

// Initialize a specific store for reports
const reportsStore = localforage.createInstance({
  name: 'wat-snay-duoc',
  storeName: 'reports'
});

const files = scopedFiles<SavedReport>(reportsStore);

export const saveReport = async (report: Omit<SavedReport, 'id' | 'date'>) => {
  const newReport: SavedReport = {
    ...report,
    id: crypto.randomUUID(),
    date: new Date().toISOString(),
  };
  await files.save(newReport);
  return newReport;
};

export const getReports = async (): Promise<SavedReport[]> => {
  const reports = await files.list();
  return reports.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
};

export const deleteReport = async (id: string) => {
  await files.remove(id);
};

export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 100);
};

export const shareOrDownloadFile = async (blob: Blob, filename: string) => {
  const scope = offlineScope();
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  if (isMobile) {
    try {
      const file = new File([blob], filename, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: filename,
          });
          return;
        } catch (e) {
          if ((e as Error)?.name === 'AbortError') return;
          console.log('Share failed, falling back to download', e);
        }
      }
    } catch (err) {
      console.log('File constructor or share API not supported, falling back to download', err);
    }
  }
  
  if (scope === offlineScope()) downloadBlob(blob, filename);
};
