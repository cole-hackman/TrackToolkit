import { DEMO_SLUG, DEMO_USERNAME } from "@/lib/demo/mode";
import { SONG_LISTS, type SongListName } from "@/lib/demo/songs";

/**
 * The demo library as it is before a visitor changes anything: the tracks,
 * the demo account's playlists, likes and reposts, and the accounts around it.
 *
 * Song names come from `songs.ts` and are real. The accounts are invented, so
 * no real person is given followers, reposts or a library they do not have.
 * Every number is a sample value worked out from the song or account name, so
 * the library is the same on every visit.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A stable number for a name (FNV-1a), the seed of every sample value. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A whole number in [min, max], picked by `seed`. */
const between = (seed: number, min: number, max: number) => min + (seed % (max - min + 1));

export const slugify = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/* ── Pictures, drawn here: no cover art is copied or loaded from anywhere ── */

const svg = (body: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`)}`;

function cover(name: string): string {
  const h = hash(name);
  const hue = h % 360;
  const ink = `hsl(${(hue + 35) % 360} 65% 62%)`;
  const shapes = [
    `<circle cx="50" cy="50" r="30" fill="none" stroke="${ink}" stroke-width="7"/><circle cx="50" cy="50" r="9" fill="${ink}"/>`,
    `<path d="M0 78 38 0H62L24 100H0zM54 100 100 8V56L79 100z" fill="${ink}"/>`,
    `<path d="M20 62V38M35 74V26M50 84V16M65 70V30M80 58V42" stroke="${ink}" stroke-width="8" stroke-linecap="round"/>`,
    `<path d="M0 50a50 50 0 0 1 100 0z" fill="${ink}"/>`,
    `<path d="M22 22h22v22H22zM56 56h22v22H56z" fill="${ink}"/>`,
  ];
  return svg(`<rect width="100" height="100" fill="hsl(${hue} 32% 20%)"/>${shapes[(h >>> 9) % shapes.length]}`);
}

function avatar(name: string): string {
  const initials = name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");
  return svg(
    `<rect width="100" height="100" fill="hsl(${hash(name) % 360} 38% 28%)"/><text x="50" y="52" fill="white" font-family="sans-serif" font-size="38" font-weight="600" text-anchor="middle" dominant-baseline="central">${initials}</text>`,
  );
}

/* ── Tracks ── */

export interface DemoTrack {
  id: number;
  kind: "track";
  title: string;
  user: { id: number; username: string };
  artwork_url: string;
  /** Milliseconds, as SoundCloud gives it. */
  duration: number;
  genre: string;
  tag_list: string;
  bpm: number;
  permalink_url: string;
  access: "playable" | "preview" | "blocked";
  streamable: boolean;
  blocked_at: string | null;
  downloadable: boolean;
  download_url: string | null;
  purchase_url: string | null;
  purchase_title: string | null;
  created_at: string;
  playback_count: number;
  likes_count: number;
  reposts_count: number;
  comment_count: number;
}

const BPM_RANGE: Record<string, [number, number]> = {
  "Tech House": [126, 132],
  House: [122, 128],
  "Deep House": [120, 126],
  "Afro House": [118, 124],
  "Melodic House & Techno": [120, 126],
  Techno: [132, 145],
  "Drum & Bass": [172, 176],
  "UK Garage": [130, 136],
  Electronic: [124, 140],
  "Dance & Pop": [118, 128],
  "Classic House": [120, 132],
};

/** Each genre's family in `lib/genres.ts`, for the growth tool's genre focus. */
export const SONG_GENRE_FAMILY: Record<string, string> = {
  "Tech House": "house",
  House: "house",
  "Deep House": "house",
  "Afro House": "afro",
  "Melodic House & Techno": "techno",
  Techno: "techno",
  "Drum & Bass": "drum-and-bass",
  "UK Garage": "uk-garage",
  Electronic: "electronic",
  "Dance & Pop": "pop",
  "Classic House": "house",
};

/**
 * How the tracks can be got, dealt out in turn so every kind is on the
 * Downloads page. No pre-orders: these songs are all out.
 */
const OFFERS = [
  "store", "direct", "store", "none", "gate", "store", "none", "direct", "store", "gate",
  "none", "store", "link", "direct", "none", "store", "gate", "store", "none", "direct",
] as const;

/** Tracks the Health Check and Library Audit have something to say about. */
const UNPLAYABLE: Record<string, "preview" | "blocked"> = {
  "Donna Summer - I Feel Love": "blocked",
  "Kylie Minogue - Can't Get You Out of My Head": "blocked",
  "Goldie - Inner City Life": "blocked",
  "Technotronic - Pump Up the Jam": "preview",
  "New Order - Blue Monday": "preview",
  "Robyn - Dancing On My Own": "preview",
  "Madonna - I Feel So Free": "preview",
};

function offerFields(name: string, id: number, index: number, classic: boolean) {
  const none = { downloadable: false, download_url: null, purchase_url: null, purchase_title: null };
  const offer = OFFERS[index % OFFERS.length];
  // Nobody would believe a free download of "One More Time".
  if (classic && (offer === "direct" || offer === "gate")) return none;
  switch (offer) {
    case "direct":
      return { ...none, downloadable: true, download_url: `https://api.soundcloud.com/tracks/${DEMO_SLUG}-${id}/download` };
    case "gate": {
      const host = ["hypeddit.com", "droploud.com", "toneden.io"][index % 3];
      return { ...none, purchase_url: `https://${host}/${DEMO_SLUG}/${slugify(name)}`, purchase_title: "Free Download" };
    }
    case "store":
      return {
        ...none,
        purchase_url: `https://www.beatport.com/search?q=${encodeURIComponent(name.replace(" - ", " "))}`,
        purchase_title: "Buy",
      };
    case "link":
      return { ...none, purchase_url: `https://ffm.to/${DEMO_SLUG}-${slugify(name)}`, purchase_title: "Listen everywhere" };
    default:
      return none;
  }
}

const byName = new Map<string, DemoTrack>();
export const TRACKS: DemoTrack[] = [];

for (const [listName, list] of Object.entries(SONG_LISTS)) {
  for (const name of list.songs) {
    if (byName.has(name)) continue;
    const at = name.indexOf(" - ");
    const artists = name.slice(0, at);
    const lead = artists.split(", ")[0];
    const title = name.slice(at + 3);
    const h = hash(name);
    const index = TRACKS.length;
    const id = 910_000_001 + index;
    const classic = listName === "classics";
    const access = UNPLAYABLE[name] ?? "playable";
    const plays = between(h >>> 3, 18_000, 4_200_000);
    const track: DemoTrack = {
      id,
      kind: "track",
      // Shared credits go in the title, the way uploads on SoundCloud do it.
      title: artists === lead ? title : `${artists} - ${title}`,
      user: { id: 920_000_000 + (hash(lead) % 9_000_000), username: lead },
      artwork_url: cover(name),
      duration: between(h >>> 5, 158, 402) * 1000,
      genre: list.genre,
      tag_list: `"${list.genre}"`,
      bpm: between(h >>> 7, ...BPM_RANGE[list.genre]),
      // A search, because the song's own address is not known here.
      permalink_url: `https://soundcloud.com/search?q=${encodeURIComponent(name.replace(" - ", " "))}`,
      access,
      streamable: access !== "blocked",
      blocked_at: access === "blocked" ? "2026-09-14T00:00:00.000Z" : null,
      ...offerFields(name, id, index, classic),
      created_at: new Date(
        Date.UTC(classic ? between(h >>> 4, 2011, 2019) : listName.includes("2026") ? 2026 : 2025, h % 11, between(h >>> 6, 1, 28)),
      ).toISOString(),
      playback_count: plays,
      likes_count: Math.round(plays * 0.021),
      reposts_count: Math.round(plays * 0.0013),
      comment_count: Math.round(plays * 0.0007),
    };
    byName.set(name, track);
    TRACKS.push(track);
  }
}

const tracksById = new Map(TRACKS.map((track) => [track.id, track]));
export const trackById = (id: number) => tracksById.get(id);

const idOf = (name: string): number => {
  const track = byName.get(name);
  if (!track) throw new Error(`Not in the demo's songs: ${name}`);
  return track.id;
};
const songs = (...lists: SongListName[]) => lists.flatMap((list) => SONG_LISTS[list].songs.map(idOf));
/** Every `step`th id from `start`: a slice of a list that is not its top. */
const every = (ids: number[], step: number, start = 0) => ids.filter((_, i) => i % step === start % step);
const unique = (ids: number[]) => [...new Set(ids)];

/** The same ids in a mixed order that never changes. */
const shuffled = (ids: number[], salt: string) =>
  ids
    .map((id) => ({ id, at: hash(`${salt}${id}`) }))
    .sort((a, b) => a.at - b.at)
    .map(({ id }) => id);

/* ── The demo account ── */

export const DEMO_USER = {
  id: 900_000_001,
  username: DEMO_USERNAME,
  full_name: "Demo library",
  avatar_url: null,
  permalink_url: `https://soundcloud.com/${DEMO_SLUG}-library`,
};

export interface DemoPlaylist {
  id: number;
  title: string;
  trackIds: number[];
}

const clubClassics = songs("classics");

export const OWN_PLAYLISTS: DemoPlaylist[] = [
  { title: "Beatport Best Sellers 2026", trackIds: songs("bestSellers2026") },
  { title: "Beatport Tech House Top 10 (2025)", trackIds: songs("techHouse2025") },
  {
    title: "Peak Time Tech House",
    trackIds: unique([...songs("techHouse2026", "techHouse2025"), ...every(songs("house2025"), 2), ...every(songs("bestSellers2026"), 2)]),
  },
  {
    title: "House Party, Front Left",
    trackIds: unique([...songs("house2025", "bestSellers2026"), ...every(songs("deepHouse2025"), 2), ...every(songs("techHouse2026"), 3)]),
  },
  { title: "Warm-Up, Deep & Slow", trackIds: unique([...songs("deepHouse2025"), ...every(songs("afroHouse2025"), 2)]) },
  { title: "Sunset: Afro & Melodic", trackIds: songs("afroHouse2025", "melodic2025") },
  { title: "Warehouse Techno", trackIds: unique([...songs("techno2025"), idOf("Amelie Lens - 4am at RSO"), ...every(songs("melodic2025"), 4)]) },
  { title: "DnB & UKG", trackIds: songs("drumAndBass2025", "ukGarage2025") },
  { title: "Dance Number Ones 2026", trackIds: songs("danceNumberOnes2026") },
  { title: "New Finds 2026", trackIds: songs("bestOf2026") },
  { title: "Club Classics", trackIds: clubClassics },
  {
    // Repeats and dead tracks on purpose, for Health Check, Library Audit and Combine.
    title: "Old USB, needs a clean",
    trackIds: [
      ...every(clubClassics, 2),
      ...every(songs("house2025"), 3),
      ...Object.keys(UNPLAYABLE).map(idOf),
      ...every(clubClassics, 6),
      idOf("Mau P - Drugs From Amsterdam"),
      idOf("Mau P - Drugs From Amsterdam"),
    ],
  },
].map((playlist, i) => ({ id: 930_000_001 + i, ...playlist }));

/** Newest first, as SoundCloud lists them. */
export const LIKED_IDS: number[] = shuffled(
  TRACKS.filter((_, i) => i % 5 !== 3).map((track) => track.id),
  "likes",
);

/* ── The accounts around it, all invented ── */

export interface DemoPerson {
  id: number;
  urn: string;
  kind: "user";
  username: string;
  full_name: string;
  avatar_url: string;
  permalink_url: string;
  followers_count: number;
  followings_count: number;
  track_count: number;
  playlist_count: number;
  likes_count: number;
  reposts_count: number;
  /** What they play: a genre from `songs.ts`. */
  genre: string;
}

const CROWD: Array<[genre: string, names: string[]]> = [
  ["Tech House", ["Night Shift FM", "Basement Ledger", "Low Ceiling Club", "Kick & Clap Social", "Third Room Tapes", "Loop Hotel", "Side Door Sound", "Groove Paperwork", "Tuesday Warehouse", "Rubber Floor", "Swing Department", "Late Checkout"]],
  ["House", ["Kitchen Disco Desk", "Velvet Curb", "Sunday Selector", "Cassette Garden", "Brass Elevator", "Porch Light Edits", "Good Neighbour Mixes", "Piano Stab Society", "Corner Store House", "Soft Launch Records"]],
  ["Deep House", ["Slow Ferry", "Harbor Room Tone", "Quiet Escalator", "Blue Hour Notes", "Paper Lantern Audio"]],
  ["Afro House", ["Clay Drum Radio", "Golden Hour Exchange", "Palm Line", "Long Table Sessions", "Dune Bus"]],
  ["Melodic House & Techno", ["Glass Lift", "Northern Balcony", "Tidal Office", "Last Train Lights", "Cable Car Dreams"]],
  ["Techno", ["Concrete Lunch", "Strobe Laundry", "Grey Box Unit", "Pylon Choir", "Fog Machine Union", "Rust Theory", "Night Freight"]],
  ["Drum & Bass", ["Rollers Bureau", "Reese & Quiet", "Two Step Tax", "Jungle Post Office", "Break Chapel"]],
  ["UK Garage", ["Bump Street", "Skip Counter", "Shuffle Ministry", "Bassline Bakery", "Wobble Clinic"]],
  ["Dance & Pop", ["Chorus Pedal", "Big Room Diary", "Confetti Invoice", "Radio Rental", "Hook Archive"]],
];

export const PEOPLE: DemoPerson[] = CROWD.flatMap(([genre, names]) =>
  names.map((name) => ({ name, genre })),
).map(({ name, genre }, i) => {
  const h = hash(name);
  const id = 940_000_001 + i;
  return {
    id,
    urn: `soundcloud:users:${id}`,
    kind: "user" as const,
    username: name,
    full_name: name,
    avatar_url: avatar(name),
    permalink_url: `https://soundcloud.com/${DEMO_SLUG}-${slugify(name)}`,
    followers_count: between(h >>> 3, 140, h % 6 === 0 ? 48_000 : 5_200),
    followings_count: between(h >>> 5, 90, 1_900),
    track_count: between(h >>> 7, 2, 74),
    playlist_count: 2,
    likes_count: 40,
    reposts_count: between(h >>> 9, 0, 320),
    genre,
  };
});

const peopleById = new Map(PEOPLE.map((person) => [person.id, person]));
export const personById = (id: number) => peopleById.get(id);

/** Two in three are followed; a bit over half of those follow back. */
export const FOLLOWING_IDS = PEOPLE.filter((_, i) => i % 3 !== 2).map((person) => person.id);
export const FOLLOWER_IDS = PEOPLE.filter((_, i) => i % 5 === 0 || i % 5 === 3 || i % 7 === 2).map((person) => person.id);

const tracksOfGenre = (genre: string) => TRACKS.filter((track) => track.genre === genre).map((track) => track.id);

/** A person's public likes: their own genre first, then a mix. */
export function likesOf(person: DemoPerson): number[] {
  const own = shuffled(tracksOfGenre(person.genre), person.username);
  const rest = shuffled(TRACKS.map((track) => track.id), person.username).filter((id) => !own.includes(id));
  return [...own, ...rest].slice(0, person.likes_count);
}

/** Playlists by other people. Their ids say whose they are. */
export function playlistsOf(person: DemoPerson): DemoPlaylist[] {
  const base = 950_000_000 + (person.id - 940_000_000) * 10;
  const own = shuffled(tracksOfGenre(person.genre), `${person.username} set`);
  const mixed = shuffled(TRACKS.map((track) => track.id), `${person.username} mix`);
  return [
    { id: base, title: `${person.genre} picks`, trackIds: unique([...own, ...mixed]).slice(0, 16) },
    { id: base + 1, title: `${person.username} mixtape`, trackIds: mixed.slice(0, 22) },
  ];
}

export function foreignPlaylist(id: number): { owner: DemoPerson; playlist: DemoPlaylist } | undefined {
  const owner = personById(940_000_000 + Math.floor((id - 950_000_000) / 10));
  const playlist = owner && playlistsOf(owner).find((candidate) => candidate.id === id);
  return owner && playlist ? { owner, playlist } : undefined;
}

export const playlistLink = (owner: { permalink_url: string }, playlist: DemoPlaylist) =>
  `${owner.permalink_url}/sets/${slugify(playlist.title)}`;

/** Playlists the demo account liked: the first of every fifth person. */
export const LIKED_PLAYLIST_IDS = PEOPLE.filter((_, i) => i % 5 === 1).map((person) => playlistsOf(person)[0].id);

export interface DemoRepost {
  id: number;
  resourceType: "track" | "playlist";
  daysAgo: number;
}

export const REPOSTS: DemoRepost[] = [
  ...shuffled(TRACKS.map((track) => track.id), "reposts")
    .slice(0, 34)
    .map((id, i) => ({ id, resourceType: "track" as const, daysAgo: 3 + i * 13 })),
  ...LIKED_PLAYLIST_IDS.slice(0, 5).map((id, i) => ({ id, resourceType: "playlist" as const, daysAgo: 20 + i * 71 })),
].sort((a, b) => a.daysAgo - b.daysAgo);

/** What the followed accounts posted lately, newest first. */
export function recentActivity(followingIds: number[], now: number) {
  const people = followingIds.map(personById).filter((person) => person !== undefined);
  if (people.length === 0) return [];
  return shuffled([...songs("bestSellers2026", "techHouse2026", "bestOf2026", "danceNumberOnes2026")], "feed").map((id, i) => {
    const repost = i % 3 !== 0;
    return {
      type: repost ? "track-repost" : "track",
      created_at: new Date(now - (i + 1) * 5 * 60 * 60 * 1000).toISOString(),
      reposter: repost ? { username: people[i % people.length].username } : null,
      origin: trackById(id)!,
    };
  });
}

export const RECENTLY_PLAYED_IDS = shuffled(songs("techHouse2025", "techHouse2026", "house2025", "bestSellers2026"), "played").slice(0, 24);

export const daysAgoIso = (days: number, now: number) => new Date(now - days * DAY_MS).toISOString();

/* ── Things to paste ── */

const nightShift = PEOPLE[0];
const [picks] = playlistsOf(nightShift);
const sampleTrack = trackById(idOf("ANOTR, 54 Ultra - Talk To You"))!;

/** The demo's own link for a track, which only the demo can resolve. */
export const trackLink = (track: DemoTrack) => `https://soundcloud.com/${DEMO_SLUG}-tracks/${track.id}-${slugify(track.title)}`;

/** Links the Link Resolver and the Playlist Cloner can be tried with. */
export const SAMPLE_LINKS = {
  playlist: playlistLink(nightShift, picks),
  profile: nightShift.permalink_url,
  track: trackLink(sampleTrack),
};

/** A made-up set, for Set → Playlist: songs above, one ID and one not in the demo. */
export const SAMPLE_TRACKLIST = `01. Prospa & RAHH - This Rhythm
02. Cloonee & Chris Lorenzo - Don't You Want Me
03. Chris Lake & Ragie Ban - Toxic
04. Mau P - Like I Like It
05. ID - ID
06. Joshwa - Out of My Mind
07. FISHER & Kita Alexander - Atmosphere
08. Max Styler - I Know You Want To
09. Night Shift FM - Unreleased Dub
10. Chris Lorenzo - Appetite
11. Mau P - Drugs From Amsterdam
12. Stardust - Music Sounds Better With You`;
