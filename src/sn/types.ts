export const NOTE_TYPES = [
  "plain-text",
  "markdown",
  "super",
  "code",
  "rich-text",
  "task",
  "spreadsheet",
  "authentication",
  "unknown",
] as const;

export type NoteType = (typeof NOTE_TYPES)[number];

export interface NoteSummary {
  uuid: string;
  title: string;
  updatedAt: string;
  /**
   * Body text with the YAML frontmatter block skipped (see frontmatter).
   * Absent when the caller asked for `preview: false` (bulk listings).
   */
  preview?: string;
  /**
   * The note's frontmatter as short fields ({"type": "daily"}) when it has a
   * frontmatter block; absent when it has none. Priority keys first; governance
   * keys (`ai`, `ai-<client>`) are left out and are NOT counted in
   * `frontmatterMore` (they are policy, not metadata).
   */
  frontmatter?: Record<string, string>;
  /**
   * How many frontmatter keys the size budget left out of `frontmatter`
   * (absent when none were). Read them with notes_frontmatter.
   */
  frontmatterMore?: number;
  /**
   * True when this note's `ai:` frontmatter makes it read-only for this
   * client (SN_GOVERNANCE), so a listing shows why an edit would be refused.
   * Absent otherwise: notes are writable unless this says otherwise.
   */
  readOnly?: boolean;
  trashed: boolean;
  // Standard Notes' note-level "protected" flag (requires re-auth in the app
  // to view). When true, listing tools mask `title`/`preview` and the read
  // tools refuse to surface the content.
  protected: boolean;
  // Standard Notes' edit-lock (`appData["org.standardnotes.sn"].locked`).
  // Content stays readable — the user just said "don't modify".
  locked: boolean;
  archived: boolean;
  pinned: boolean;
  /**
   * SN's note type. Omitted when it is "unknown", which only means the note
   * opens in a custom editor (its `editorIdentifier`): "unknown" on every row
   * of a frontmatter-md-editor vault says nothing.
   */
  noteType?: NoteType;
}

export interface SizeDelta {
  previousSizeInBytes: number;
  currentSizeInBytes: number;
}

export interface ReplacementSpec {
  find: string;
  replace: string;
  useRegex: boolean;
  caseSensitive: boolean;
  replaceAll: boolean;
}

export interface ReplaceInResult extends SizeDelta {
  totalReplacements: number;
  perReplacement: Array<{ find: string; count: number }>;
}

export interface Note {
  uuid: string;
  title: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  trashed: boolean;
  protected: boolean;
  locked: boolean;
  archived: boolean;
  pinned: boolean;
  tags: string[];
  noteType: NoteType;
  /** The editor the note opens in, when it names one. Plugin editors read back as noteType "unknown", so this tells them apart. */
  editor?: string;
}

/** Result of an ad-hoc predicate query (notes_query). */
export interface NoteQueryResult {
  notes: NoteSummary[];
  totalCount: number;
}

/**
 * What tags_list returns per tag. Deliberately no timestamps: tags_list is a
 * lookup table (every other tool wants the uuid), and a vault with 69 tags
 * sent 69 updatedAt values the caller never used. tags_get still returns the
 * full item, dates included, for one tag.
 */
export interface TagSummary {
  uuid: string;
  title: string;
  noteCount: number;
  // SN stores the folder hierarchy as a TagToParentTag reference on the child
  // (see standardnotes/app packages/models .../Tag.ts). Top-level tags have
  // no parent → null. A tag has at most one parent.
  parentUuid: string | null;
}

export interface Tag {
  uuid: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  noteUuids: string[];
  parentUuid: string | null;
}

export interface SearchHit extends NoteSummary {
  /**
   * Body snippets around the match (one by default). Title and frontmatter
   * matches produce no snippet: the title is already a field, and
   * frontmatter isn't searched.
   */
  matches: Array<{ snippet: string; index: number }>;
  /** Matched only through typo tolerance or title similarity. */
  fuzzy: boolean;
}

export interface SearchResult {
  hits: SearchHit[];
  totalCount: number;
  nextCursor: string | null;
}

export interface SearchOptions {
  query: string;
  mode: "text" | "regex";
  limit: number;
  cursor?: string;
  contextLength: number;
  /** Snippets per hit. Default 1: more than one repeats the same body text. */
  maxMatchesPerHit: number;
  tag?: string;
  includeDescendants: boolean;
  noteType?: NoteType;
  updatedAfter?: number;
  updatedBefore?: number;
  includeTrashed: boolean;
  /** Default: relevance for text mode, updated for regex mode. */
  sort?: "relevance" | "updated";
  /** Typo-tolerant text matching. Default true. */
  fuzzy?: boolean;
  /** false = leave `preview` out of each hit (bulk searches). Default true. */
  preview?: boolean;
  /** Match against note titles only; the body is ignored. */
  titleOnly?: boolean;
  /**
   * Keep only notes whose title IS the query (case- and space-insensitive,
   * so "Journal 2026-12-09" finds that note and nothing else). Text mode.
   */
  exactTitle?: boolean;
}

export interface VaultStats {
  notes: { total: number; active: number; trashed: number };
  tags: number;
  byNoteType: Record<string, number>;
  totalTextBytes: number;
  averageTextBytes: number;
  largest: { uuid: string; title: string; bytes: number } | null;
  oldest: { uuid: string; title: string; createdAt: string } | null;
  newest: { uuid: string; title: string; updatedAt: string } | null;
  // ISO timestamp of the last successful fullSync. Lets the caller reason
  // about staleness: two instances of the server pointing at the same
  // vault only see each other's writes after their local cache has been
  // refreshed. See docs/protocol-004.md and cache staleness notes.
  syncedAt: string;
  // Age of the cache in ms at the moment this stats snapshot was taken.
  // Redundant with syncedAt for a consumer that knows "now", but a LLM
  // reasoning about freshness in a prompt appreciates the direct number.
  cacheAgeMs: number;
  // UUIDs of encrypted items the last fullSync failed to decrypt. Non-zero
  // usually signals a missing items_key (e.g. a shared-vault key not
  // provisioned to this client). Exposed rather than silently filtered so
  // a "119 total, only 116 in the list" discrepancy is diagnosable.
  decryptFailures: { notes: number; tags: number };
}

export interface LinkedNote {
  uuid: string;
  title: string;
  protected: boolean;
  /** How the link is expressed: a [[wikilink]] in text, a native SN link, or both. */
  via: Array<"wikilink" | "native">;
}

export interface NoteLinks {
  uuid: string;
  title: string;
  outgoing: LinkedNote[];
  backlinks: LinkedNote[];
  /** [[wikilink]] targets that match no note this client can see. */
  unresolved: string[];
  /** [[wikilink]] targets that match more than one visible note. */
  ambiguous: Array<{ target: string; candidates: LinkedNote[] }>;
}
