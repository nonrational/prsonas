// Once /api/generate has started streaming, the HTTP status is already sent,
// so mid-stream failures are delivered in-band as a trailing sentinel. Shared
// between the route (writer) and GenerationView (reader) so they can't drift.
export const STREAM_ERROR_MARKER = "\n\n---\nERROR: ";
