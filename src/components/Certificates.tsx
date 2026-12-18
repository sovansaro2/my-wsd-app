import { cambodiaTimestamp } from '../lib/documentOutput';
import { useState, useEffect } from 'react';
import { Download, Trash2, Loader2, Search, X, ChevronLeft, FileText, Eye } from 'lucide-react';
import { getCertificates, deleteCertificate, SavedCertificate, shareOrDownloadCertificate } from '../lib/certificateUtils';
import { useLanguage } from '../contexts/LanguageContext';
import { motion, AnimatePresence } from 'motion/react';

interface CertificatesProps {
  onBack?: () => void;
  userRole?: string;
}

export default function Certificates({ onBack, userRole = 'user' }: CertificatesProps) {
  const { t } = useLanguage();
  const [certificates, setCertificates] = useState<SavedCertificate[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [certToDelete, setCertToDelete] = useState<string | null>(null);
  const [previewCert, setPreviewCert] = useState<SavedCertificate | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const isAdmin = userRole === 'admin';

  useEffect(() => {
    loadCertificates();
  }, []);

  const loadCertificates = async () => {
    try {
      const saved = await getCertificates();
      setCertificates(saved);
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDownload = async (cert: SavedCertificate) => {
    if (!cert.blob) return;
    try {
      await shareOrDownloadCertificate(cert.blob, `${cert.title}.png`);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteCertificate(id);
      await loadCertificates();
      setCertToDelete(null);
    } catch (e) {
      console.error(e);
    }
  };

  const formatDate = (dateString: string) => {
    const d = new Date(dateString);
    return cambodiaTimestamp(d);
  };

  const filteredCertificates = certificates.filter(cert =>
    cert.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <Loader2 className="w-7 h-7 animate-spin text-[var(--wsd-heading)] mb-4" />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-transparent pb-20 font-battambang animate-view-enter">
      <div className="pb-3.5 mb-4 sticky top-0 z-10 bg-[var(--wsd-bg)]/95 backdrop-blur-md border-b border-[var(--wsd-hairline)]">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            {onBack && (
              <button 
                onClick={onBack}
                aria-label="Back"
                className="hidden md:inline-flex p-1.5 -ml-1.5 rounded-full text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <h1 className="hidden md:block text-lg sm:text-xl text-[var(--wsd-heading)] font-title">{t('cert_title')}</h1>
            <span className="md:hidden text-xs text-[var(--wsd-text-muted)] font-medium">
              {t('cert_total', { count: certificates.length })}
            </span>
          </div>
          
          <div className="hidden md:block text-xs text-[var(--wsd-text-muted)] font-medium">
            {t('cert_total', { count: certificates.length })}
          </div>
        </div>
        
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--wsd-text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('cert_search_ph')}
            className="w-full bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] rounded-xl pl-10 pr-9 py-2 text-sm focus:outline-none focus:border-[var(--wsd-accent)] font-battambang transition-colors"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              aria-label="Clear"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-full transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto max-w-4xl mx-auto w-full">
        {filteredCertificates.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-[var(--wsd-text-muted)]">
            <FileText className="w-9 h-9 text-[var(--wsd-text-muted)]/60 mb-3" strokeWidth={1.5} />
            <p className="text-sm font-medium">{searchQuery ? t('cert_not_found') : t('cert_empty')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {filteredCertificates.map((cert) => (
              <motion.div
                key={cert.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="wsd-matte-card rounded-[16px] p-3 sm:p-4 flex flex-col justify-between gap-2.5 hover:border-[var(--wsd-accent)]/45 transition-colors"
              >
                {cert.blob && (
                  <div 
                    onClick={() => setPreviewCert(cert)}
                    className="w-full aspect-[1.414] bg-transparent rounded-xl overflow-hidden border border-[var(--wsd-hairline)] relative cursor-pointer group"
                    title={t('cert_btn_view')}
                  >
                    <img 
                      src={URL.createObjectURL(cert.blob)} 
                      alt={cert.title} 
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                      <div className="opacity-0 group-hover:opacity-100 transition-opacity bg-black/65 text-white rounded-full p-2">
                        <Eye className="w-4 h-4" />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-col flex-1 min-w-0 w-full">
                  <h3 className="font-title text-sm sm:text-[15px] text-[var(--wsd-heading)] line-clamp-2" title={cert.title}>
                    {cert.title}
                  </h3>
                  <p className="text-[11px] text-[var(--wsd-text-muted)] font-rajdhani mt-1">
                    {formatDate(cert.date)}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-[var(--wsd-hairline)]">
                  <button
                    onClick={() => setPreviewCert(cert)}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[var(--wsd-heading)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] border border-[var(--wsd-border)] rounded-lg transition-colors font-battambang active:scale-95 cursor-pointer"
                    title={t('cert_btn_view')}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{t('cert_btn_view')}</span>
                  </button>

                  {isAdmin && (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleDownload(cert)}
                        className="p-1.5 text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] rounded-lg transition-colors active:scale-95 cursor-pointer"
                        title={t('cert_btn_download')}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setCertToDelete(cert.id)}
                        className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors active:scale-95 cursor-pointer"
                        title={t('cert_btn_delete')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      <AnimatePresence>
        {previewCert && previewCert.blob && (
          <div 
            onClick={() => setPreviewCert(null)}
            className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-6 bg-black/70 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 10 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--wsd-surface)] border border-[var(--wsd-border)] text-[var(--wsd-heading)] rounded-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 border-b border-[var(--wsd-hairline)] flex-shrink-0">
                <div className="min-w-0 flex-1 pr-3">
                  <h3 className="text-base sm:text-lg font-title text-[var(--wsd-heading)] truncate" title={previewCert.title}>
                    {previewCert.title}
                  </h3>
                  <p className="text-xs text-[var(--wsd-text-muted)] font-rajdhani mt-0.5">
                    {formatDate(previewCert.date)}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isAdmin && (
                    <button
                      onClick={() => handleDownload(previewCert)}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] rounded-xl transition-colors font-battambang active:scale-95 cursor-pointer"
                      title={t('cert_btn_download')}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t('cert_btn_download')}</span>
                    </button>
                  )}
                  <button
                    onClick={() => setPreviewCert(null)}
                    aria-label="Close"
                    className="p-2 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-full transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-3 sm:p-6 overflow-auto flex items-center justify-center bg-black/[0.03] dark:bg-black/30 min-h-[250px] max-h-[calc(90vh-70px)]">
                <img
                  src={URL.createObjectURL(previewCert.blob)}
                  alt={previewCert.title}
                  className="w-auto h-auto max-h-[72vh] max-w-full object-contain rounded-xl border border-[var(--wsd-border)]"
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {certToDelete && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[var(--wsd-surface)] rounded-2xl w-full max-w-sm overflow-hidden border border-[var(--wsd-border)]"
            >
              <div className="p-6 text-center">
                <Trash2 className="w-8 h-8 text-rose-600 dark:text-rose-400 mx-auto mb-3" strokeWidth={1.75} />
                <h3 className="text-base font-title text-[var(--wsd-heading)] mb-1.5">
                  {t('cert_delete_confirm_title')}
                </h3>
                <p className="text-sm text-[var(--wsd-text-muted)] leading-relaxed font-battambang">
                  {t('cert_delete_confirm_desc')}
                </p>
              </div>
              <div className="flex border-t border-[var(--wsd-hairline)]">
                <button
                  onClick={() => setCertToDelete(null)}
                  className="flex-1 px-4 py-3 text-sm font-medium text-[var(--wsd-text-secondary)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors font-battambang cursor-pointer"
                >
                  {t('list_cancel')}
                </button>
                <div className="w-px bg-[var(--wsd-hairline)]" />
                <button
                  onClick={() => handleDelete(certToDelete)}
                  className="flex-1 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors font-battambang cursor-pointer"
                >
                  {t('cert_btn_delete')}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

