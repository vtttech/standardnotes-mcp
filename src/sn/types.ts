/** Every note type Standard Notes protocol 004 defines, plus the custom-editor marker. */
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
   * Note body with its YAML frontmatter block skipped; left out when the
   * caller asked for `preview: false` (bulk listings).
   */
  preview?: string;
  /**
   * The note's own frontmatter as short key/value pairs, when the note has
   * a frontmatter block. Governance keys (`ai`, `ai-<client>`) are omitted
   * and not counted in `frontmatterMore` — they are policy, not metadata.
   */
  frontmatter?: Record<string, string>;
  /** How many frontmatter keys did not fit the size budget (`notes_frontmatter` reads them). */
  frontmatterMore?: number;
  /** Set when the `ai:` rules make the note read-only for this client; absent otherwise. */
  readOnly?: boolean;
  trashed: boolean;
  /** Standard Notes' protected flag: re-auth is needed in the app; listings mask title/preview. */
  protected: boolean;
  /** Standard Notes' edit lock in appData: content still readable, edits refused. */
  locked: boolean;
  archived: boolean;
  pinned: boolean;
  /**
   * Omitted for "unknown", which only says the note opens in a custom
   * editor (`editorIdentifier`) and is noise on such a vault's rows.
   */
  noteType?: NoteType;
}

export interface SizeDelta {
  previousSizeInBytes: number;
  currentSizeInBytes: number;
  /**
   * Whether the note's text actually changed. False means the edit was a
   * no-op (a replacement that matched nothing, a frontmatter key already at
   * that value) and nothing was written: the result says so instead of
   * answering a bare ok (issue #40).
   */
  changed: boolean;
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
  /** The editor identifier the note opens in, when it names one (plugin editors read back as "unknown"). */
  editor?: string;
}

/** Shape returned by the ad-hoc predicate query tool. */
export interface NoteQueryResult {
  notes: NoteSummary[];
  totalCount: number;
}

/**
 * One row of the tag lookup table. No dates on purpose: callers need the
 * uuid and counts, and per-tag timestamps were never used. `tags_get`
 * returns the whole tag item, dates included, for a single tag.
 */
export interface TagSummary {
  uuid: string;
  title: string;
  noteCount: number;
  /** Parent tag's uuid for nested folders (from the TagToParentTag reference), null at top level. */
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
   * Snippets of the body around each match. Title/frontmatter matches carry
   * no snippet: the title is already present and frontmatter is not searched.
   */
  matches: Array<{ snippet: string; index: number }>;
  /** Hit only through typo tolerance or title similarity. */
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
  /** Snippets per hit; default 1 because more repeat the same body text. */
  maxMatchesPerHit: number;
  tag?: string;
  includeDescendants: boolean;
  noteType?: NoteType;
  updatedAfter?: number;
  updatedBefore?: number;
  includeTrashed: boolean;
  /** Defaults to relevance in text mode and updated in regex mode. */
  sort?: "relevance" | "updated";
  /** Typo-tolerant matching for text mode; on by default. */
  fuzzy?: boolean;
  /** false leaves `preview` out of hits (bulk searches); default true. */
  preview?: boolean;
  /** Search titles only, ignoring the body. */
  titleOnly?: boolean;
  /** Text mode: only notes whose title equals the query (case/space-insensitive). */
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
  /** ISO time of the last completed full sync — two servers on one vault converge only after it. */
  syncedAt: string;
  /** Age of the local cache in milliseconds when this snapshot was taken. */
  cacheAgeMs: number;
  /** Encrypted items the last full sync could not decrypt (usually a missing items key). */
  decryptFailures: { notes: number; tags: number };
}

export interface LinkedNote {
  uuid: string;
  title: string;
  protected: boolean;
  /** Where the link lives: a [[wikilink]] in the text, a native SN link, or both. */
  via: Array<"wikilink" | "native">;
}

export interface NoteLinks {
  uuid: string;
  title: string;
  outgoing: LinkedNote[];
  backlinks: LinkedNote[];
  /** Wikilink targets matching no note visible to this client. */
  unresolved: string[];
  /** Wikilink targets matching more than one visible note. */
  ambiguous: Array<{ target: string; candidates: LinkedNote[] }>;
}