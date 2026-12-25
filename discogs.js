const API_ROOT = "https://api.discogs.com";

async function discogsGet(path, token) {
  const response = await fetch(`${API_ROOT}${path}`, {
    headers: {
      Accept: "application/vnd.discogs.v2.plaintext+json",
      Authorization: `Discogs token=${token}`
    }
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("Discogs did not accept that token. Check it in Developer Settings and try again.");
    }
    if (response.status === 429) {
      throw new Error("Discogs rate limit reached. Wait a minute, then try syncing again.");
    }
    throw new Error(`Discogs request failed (${response.status}). Please try again.`);
  }
  return response.json();
}

function mapDiscogsRelease(entry) {
  const info = entry.basic_information || {};
  const artists = (info.artists || []).map((artist) => artist.name).filter(Boolean);
  const formats = (info.formats || []).map((format) => [format.name, ...(format.descriptions || [])].filter(Boolean).join(" · "));
  return {
    id: String(info.id || entry.id),
    title: info.title || "Untitled release",
    artist: artists.join(", ") || "Unknown artist",
    year: info.year ? String(info.year) : "",
    genres: [...new Set([...(info.genres || []), ...(info.styles || [])])],
    format: formats.join(", ") || "Unknown format",
    label: (info.labels || []).map((label) => label.name).filter(Boolean).join(", "),
    catalogNumber: (info.labels || []).map((label) => label.catno).filter(Boolean).join(", "),
    cover: info.cover_image || info.thumb || "",
    added: entry.date_added || "",
    rating: entry.rating || 0,
    folder: entry.folder || "",
    country: info.country || "",
    discogsUrl: `https://www.discogs.com/release/${info.id || entry.id}`
  };
}

export async function fetchCollection(username, token, onProgress = () => {}) {
  const identity = await discogsGet("/oauth/identity", token);
  if (identity.username?.toLowerCase() !== username.toLowerCase()) {
    throw new Error(`This token belongs to "${identity.username}", not "${username}". Enter the matching Discogs username.`);
  }

  const allRecords = [];
  let page = 1;
  let pages = 1;
  do {
    onProgress(page, pages);
    const query = new URLSearchParams({ per_page: "100", page: String(page) });
    const result = await discogsGet(
      `/users/${encodeURIComponent(username)}/collection/folders/0/releases?${query}`,
      token
    );
    pages = result.pagination?.pages || 1;
    allRecords.push(...(result.releases || []).map(mapDiscogsRelease));
    page += 1;
    onProgress(Math.min(page, pages), pages, allRecords.length);
  } while (page <= pages);

  return allRecords;
}
