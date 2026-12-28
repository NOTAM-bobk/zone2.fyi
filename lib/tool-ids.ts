/** Every tool tab id, in tab order. Shared by the tools page and view. */
export const TOOL_IDS = [
  "zones",
  "brain",
  "fatigue",
  "stream-zones",
  "insta",
  "curves",
  "heatmap",
  "tiles",
  "predictor",
  "prognosis",
  "splits",
  "gear",
  "convert",
  "form",
  "stamina",
  "age",
  "paces",
  "gap",
  "track",
  "band",
  "calories",
  "patterns",
  "file-convert",
  "activity-file",
] as const;

export type ToolId = (typeof TOOL_IDS)[number];
