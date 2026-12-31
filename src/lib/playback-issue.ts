/** Fixed viewer-facing playback errors. Never expose worker/provider response text. */
export class PlaybackIssue extends Error {
  constructor(public status: number, public code:string, message:string) { super(message); this.name="PlaybackIssue"; }
}
