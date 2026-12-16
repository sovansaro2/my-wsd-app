export const galleryLimit = 10 * 1024 * 1024;
export const galleryMime = ['image/jpeg', 'image/png', 'image/webp'];
export const galleryMaxPhotos = 100;
export const validAlbumId = (id: string) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(id);
