import { CATALOG } from "./catalog.mjs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function requestArgs(job) {
  if (!job || !uuid.test(job.id ?? "") || !uuid.test(job.room_id ?? "") || job.status !== "importing" || !CATALOG.some((item) => item.id === job.catalog_id)) throw new Error("Invalid reviewed catalogue request.");
  return ["--room", job.room_id, "--catalog", job.catalog_id, "--request-id", job.id, "--confirm-rights"];
}
export function requestResult(job, source) {
  return source?.id === job.id && source.room_id === job.room_id ? "submitted" : "failed";
}
