export type Playlist = { label: string } & ({ id: string } | { url: string });

// The index of the playlist labelled `initial`, or the first. A label that
// matches nothing fails the build rather than quietly starting on the first.
export const initialIndex = (playlists: ReadonlyArray<Playlist>, initial?: string) => {
    if (initial === undefined) return 0;

    const index = playlists.findIndex((playlist) => playlist.label === initial);
    if (index < 0) throw new Error(`No SoundCloud playlist is labelled "${initial}"`);

    return index;
};

// The player takes a set's public URL as readily as its numeric ID.
export const embed = (playlist: Playlist) =>
    "id" in playlist
        ? `https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/playlists/${playlist.id}`
        : `https://w.soundcloud.com/player/?url=${encodeURIComponent(playlist.url)}`;
