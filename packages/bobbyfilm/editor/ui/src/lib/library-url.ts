/** Where a file of the Library (`rel`, its path in the Library) is fetched from Editor. */
export const libraryUrl = (rel: string): string => `/api/library/file?path=${encodeURIComponent(rel)}&v=2`;
