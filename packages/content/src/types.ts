/**
 * Question content AST ("IMAT Markdown"). Produced by `parseContent` from the editable source;
 * consumed by every renderer (cards, HTML, plain text). Deliberately small: anything outside this
 * shape is rejected or downgraded during parsing.
 */
export type Inline =
  | { type: "text"; value: string }
  | { type: "strong"; children: Inline[] }
  | { type: "emphasis"; children: Inline[] }
  | { type: "inlineMath"; tex: string }
  | { type: "break" };

export type TableAlign = "left" | "center" | "right" | null;

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "displayMath"; tex: string }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { type: "table"; align: TableAlign[]; header: Inline[][]; rows: Inline[][][] }
  | { type: "image"; assetId: string; alt: string };

export interface ContentDoc {
  blocks: Block[];
}

export interface ContentIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  line?: number;
  column?: number;
}

export interface ContentLimits {
  maxChars: number;
  maxMath: number;
  maxImages: number;
  maxTableColumns: number;
  maxTableRows: number;
  maxTexLength: number;
  allowImages: boolean;
  allowTables: boolean;
  allowLists: boolean;
}

/** Limits per field (QUESTION-BANK.md §4). */
export const LIMITS = {
  body: {
    maxChars: 4000,
    maxMath: 40,
    maxImages: 3,
    maxTableColumns: 6,
    maxTableRows: 12,
    maxTexLength: 1000,
    allowImages: true,
    allowTables: true,
    allowLists: true,
  },
  option: {
    maxChars: 300,
    maxMath: 6,
    maxImages: 0,
    maxTableColumns: 0,
    maxTableRows: 0,
    maxTexLength: 300,
    allowImages: false,
    allowTables: false,
    allowLists: false,
  },
  explanation: {
    maxChars: 4000,
    maxMath: 40,
    maxImages: 2,
    maxTableColumns: 6,
    maxTableRows: 12,
    maxTexLength: 1000,
    allowImages: true,
    allowTables: true,
    allowLists: true,
  },
} as const satisfies Record<string, ContentLimits>;

export type ContentField = keyof typeof LIMITS;
