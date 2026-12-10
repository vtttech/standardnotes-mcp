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
  preview: string;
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
  noteType: NoteType;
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

export interface SmartViewSummary {
  uuid: string;
  title: string;
  /** One-line human-readable rendering of the predicate tree. */
  predicateSummary: string;
  updatedAt: string;
}

export interface SmartViewResult {
  /** null for ad-hoc predicate queries (notes_query). */
  view: { uuid: string; title: string } | null;
  notes: NoteSummary[];
  totalCount: number;
}

export interface TagSummary {
  uuid: string;
  title: string;
  updatedAt: string;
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
  matches: Array<{ snippet: string; index: number }>;
  totalMatches: number;
  truncated: boolean;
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
