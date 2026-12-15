export type GalleryAlbumStatus = 'published' | 'draft';

export interface GalleryPhoto {
  id: string;
  src: string;
  captionKm: string;
  captionEn: string;
  sortOrder: number;
  /** Local object URL staged in browser memory only (not persisted to backend) */
  isLocalPreview?: boolean;
  fileName?: string;
  fileSizeLabel?: string;
}

export interface GalleryAlbum {
  id: string;
  titleKm: string;
  titleEn: string;
  descriptionKm: string;
  descriptionEn: string;
  eventDate: string; // YYYY-MM-DD
  status: GalleryAlbumStatus;
  coverPhotoId: string;
  photos: GalleryPhoto[];
}

const slideModules = import.meta.glob<string>(
  '../../assets/slides/*.{webp,jpg,jpeg,png,avif,WEBP,JPG,JPEG,PNG,AVIF}',
  { eager: true, import: 'default' }
);

const AUTHENTIC_SLIDES: string[] = Object.entries(slideModules)
  .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  .map(([, src]) => src);

const slideAt = (index: number): string => {
  if (AUTHENTIC_SLIDES.length === 0) return '/logo.png';
  return AUTHENTIC_SLIDES[index % AUTHENTIC_SLIDES.length];
};

const makePhotos = (
  albumId: string,
  slideIndices: number[],
  captionPrefixKm: string,
  captionPrefixEn: string
): GalleryPhoto[] =>
  slideIndices.map((slideIndex, idx) => ({
    id: `${albumId}-p-${idx + 1}`,
    src: slideAt(slideIndex),
    captionKm: `${captionPrefixKm} — រូបភាពទី ${idx + 1}`,
    captionEn: `${captionPrefixEn} — Photo ${idx + 1}`,
    sortOrder: idx,
  }));

/**
 * Isolated synthetic preview albums using authentic monastery photographs already
 * bundled in src/assets/slides. No backend or production database is touched.
 */
export function createInitialPreviewAlbums(): GalleryAlbum[] {
  const album1Photos = makePhotos(
    'alb-2026-prajum-boun',
    [0, 1, 2, 3, 4, 5],
    'ពិធីបុណ្យ និងសកម្មភាពពុទ្ធសាសនា',
    'Monastery Ceremony & Gathering'
  );
  const album2Photos = makePhotos(
    'alb-2026-viharn-grounds',
    [6, 7, 8, 9],
    'ទិដ្ឋភាពព្រះវិហារ និងបរិវេណវត្ត',
    'Vihara & Monastery Grounds'
  );
  const album3Photos = makePhotos(
    'alb-2025-kathina',
    [10, 11, 12, 13, 14],
    'ពិធីបុណ្យកឋិនទានសាមគ្គី',
    'Annual Kathina Ceremony'
  );
  const album4Photos = makePhotos(
    'alb-2025-construction',
    [15, 16, 17, 2],
    'សកម្មភាពកសាង និងកែលម្អទីធ្លាវត្ត',
    'Monastery Restoration & Grounds'
  );
  const album5Photos = makePhotos(
    'alb-2024-vesak',
    [4, 8, 12, 1],
    'ពិធីបុណ្យវិសាខបូជា',
    'Visak Bochea Observance'
  );
  const draftAlbumPhotos = makePhotos(
    'alb-2026-draft-archive',
    [3, 9, 14],
    'រូបភាពរៀបចំទុកសម្រាប់ផ្សព្វផ្សាយ',
    'Prepared Archive Selection'
  );

  return [
    {
      id: 'alb-2026-prajum-boun',
      titleKm: 'ពិធីបុណ្យសាមគ្គី និងរាប់បាត្រ',
      titleEn: 'Community Almsgiving & Ceremony',
      descriptionKm: 'កម្រងរូបភាពសកម្មភាពព្រះសង្ឃ និងពុទ្ធបរិស័ទជិតឆ្ងាយចូលរួមធ្វើបុណ្យនៅវត្តស្នាយដួច។',
      descriptionEn: 'Monks and lay devotees gathering for merit-making and almsgiving at Wat Snay Duoc.',
      eventDate: '2026-04-14',
      status: 'published',
      coverPhotoId: album1Photos[0].id,
      photos: album1Photos,
    },
    {
      id: 'alb-2026-viharn-grounds',
      titleKm: 'ទិដ្ឋភាពព្រះវិហារ និងទីធ្លាវត្ត',
      titleEn: 'Vihara & Monastery Grounds',
      descriptionKm: 'បរិយាកាសស្ងប់ស្ងាត់ និងស្ថាបត្យកម្មក្នុងបរិវេណវត្តវារីបាការាម ហៅវត្តស្នាយដួច។',
      descriptionEn: 'Quiet architectural views across the sanctuary and grounds of Wat Veary Bakaram.',
      eventDate: '2026-02-08',
      status: 'published',
      coverPhotoId: album2Photos[0].id,
      photos: album2Photos,
    },
    {
      id: 'alb-2025-kathina',
      titleKm: 'បុណ្យកឋិនទានសាមគ្គី ២០២៥',
      titleEn: 'Kathina Ceremony 2025',
      descriptionKm: 'ដង្ហែអង្គកឋិនទាន និងពិធីវេរភត្តាហារប្រគេនព្រះសង្ឃគង់ចាំព្រះវស្សា។',
      descriptionEn: 'Procession and robe-offering ceremony dedicated to the resident Sangha.',
      eventDate: '2025-10-26',
      status: 'published',
      coverPhotoId: album3Photos[0].id,
      photos: album3Photos,
    },
    {
      id: 'alb-2025-construction',
      titleKm: 'ការកសាង និងថែទាំសំណង់វត្ត',
      titleEn: 'Monastery Restoration Progress',
      descriptionKm: 'វឌ្ឍនភាពការងារកសាងសមិទ្ធផលនានា ក្រោមការចូលរួមពីសប្បុរសជន។',
      descriptionEn: 'Ongoing preservation and construction milestones supported by benefactors.',
      eventDate: '2025-07-19',
      status: 'published',
      coverPhotoId: album4Photos[0].id,
      photos: album4Photos,
    },
    {
      id: 'alb-2024-vesak',
      titleKm: 'ពិធីបុណ្យវិសាខបូជា ២០២៤',
      titleEn: 'Visak Bochea 2024',
      descriptionKm: 'ពិធីដង្ហែទៀន និងសូត្រធម៌នមស្ការព្រះរតនត្រ័យក្នុងថ្ងៃវិសាខបូជា។',
      descriptionEn: 'Evening candlelight procession and chanting for Visak Bochea.',
      eventDate: '2024-05-22',
      status: 'published',
      coverPhotoId: album5Photos[0].id,
      photos: album5Photos,
    },
    {
      id: 'alb-2026-draft-archive',
      titleKm: 'ឯកសាររូបភាពកំពុងរៀបចំ',
      titleEn: 'Upcoming Event Archive',
      descriptionKm: 'អាល់ប៊ុមព្រាងសម្រាប់ពិនិត្យមុនផ្សព្វផ្សាយ។',
      descriptionEn: 'Draft album for review before publishing.',
      eventDate: '2026-05-01',
      status: 'draft',
      coverPhotoId: draftAlbumPhotos[0].id,
      photos: draftAlbumPhotos,
    },
  ];
}

const KHMER_MONTHS = [
  'មករា',
  'កុម្ភៈ',
  'មីនា',
  'មេសា',
  'ឧសភា',
  'មិថុនា',
  'កក្កដា',
  'សីហា',
  'កញ្ញា',
  'តុលា',
  'វិច្ឆិកា',
  'ធ្នូ',
];

const EN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatAlbumDate(isoDate: string, language: 'km' | 'en'): string {
  const parts = isoDate.split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return isoDate;
  const [year, month, day] = parts;
  const monthIdx = Math.max(0, Math.min(11, month - 1));
  if (language === 'km') {
    return `${String(day).padStart(2, '0')} ${KHMER_MONTHS[monthIdx]} ${year}`;
  }
  return `${String(day).padStart(2, '0')} ${EN_MONTHS[monthIdx]} ${year}`;
}

export function getAlbumYear(isoDate: string): string {
  const year = isoDate.slice(0, 4);
  return /^\d{4}$/.test(year) ? year : '2026';
}

export function getCoverPhoto(album: GalleryAlbum): GalleryPhoto | undefined {
  return album.photos.find((p) => p.id === album.coverPhotoId) || album.photos[0];
}
