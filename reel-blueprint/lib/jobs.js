// In-memory job store. Jobs are ephemeral: this tool is meant to be run as a
// small self-hosted service, and a finished job only needs to live long enough
// for the browser to collect the result.

import { randomUUID } from "node:crypto";

const JOB_TTL_MS = 60 * 60 * 1000; // keep finished jobs for 1h
const jobs = new Map();

export function createJob(input) {
  const id = randomUUID();
  const job = {
    id,
    input,
    status: "queued", // queued | downloading | extracting | transcribing | analyzing | generating | done | error
    detail: "Waiting to start…",
    error: null,
    result: null,
    createdAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(id, job);
  return job;
}

export function getJob(id) {
  return jobs.get(id) ?? null;
}

export function updateJob(id, patch) {
  const job = jobs.get(id);
  if (!job) return null;
  Object.assign(job, patch);
  if (patch.status === "done" || patch.status === "error") {
    job.finishedAt = Date.now();
  }
  return job;
}

export function activeJobCount() {
  let n = 0;
  for (const job of jobs.values()) {
    if (job.status !== "done" && job.status !== "error") n++;
  }
  return n;
}

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.finishedAt && now - job.finishedAt > JOB_TTL_MS) jobs.delete(id);
  }
}, 10 * 60 * 1000).unref();
