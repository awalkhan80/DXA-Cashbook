/**
 * Fetch every page from a cursor-paginated source until exhausted.
 *
 * Used instead of a single capped query (the old limit(2500)/limit(500)
 * silently dropped records, so balances and reports used an arbitrary
 * subset). Page size bounds each request, never the total: the loop only
 * stops when a page returns fewer items than requested (or none), so the
 * result is always the complete set. A hard page ceiling guards against a
 * broken cursor looping forever; hitting it throws instead of silently
 * truncating.
 */
export async function fetchAllPages<T, C>(
  fetchPage: (cursor: C | null, pageSize: number) => Promise<{ items: T[]; nextCursor: C | null }>,
  pageSize = 1000,
  maxPages = 1000
): Promise<T[]> {
  const all: T[] = [];
  let cursor: C | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const { items, nextCursor } = await fetchPage(cursor, pageSize);
    all.push(...items);
    if (items.length < pageSize || nextCursor === null) {
      return all;
    }
    cursor = nextCursor;
  }
  throw new Error(
    `Pagination exceeded ${maxPages} pages of ${pageSize}; refusing to return a truncated result.`
  );
}
