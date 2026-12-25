import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export async function guard({ current, probe, rollback, candidate, previous, pause = sleep }) {
  if (!candidate || !previous || candidate === previous) throw Error("Distinct deployment IDs required");
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await current() !== candidate) throw Error("Production alias changed");
    if (await probe()) return "healthy";
    await pause(10000);
  }
  if (await current() !== candidate) throw Error("Production alias changed");
  await rollback(previous);
  for (let i = 0; i < 12; i++) {
    await pause(5000);
    if (await current() === previous && await probe()) return "rolled back";
  }
  throw Error("Recovery not confirmed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [app, candidate, previous] = process.argv.slice(2);
  const { VERCEL_TOKEN, VERCEL_TEAM_ID, VERCEL_PROJECT_ID } = process.env;
  if (!VERCEL_TOKEN || !VERCEL_TEAM_ID || !VERCEL_PROJECT_ID || !["frontend","backend"].includes(app))
    throw Error("Set Vercel credentials and specify frontend or backend");
  const api = async (path, method = "GET") => {
    const res = await fetch("https://api.vercel.com/" + path + "?teamId=" + encodeURIComponent(VERCEL_TEAM_ID),
      { method, headers: { Authorization: "Bearer " + VERCEL_TOKEN }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw Error("Vercel API " + res.status);
    if (method === "GET") return res.json();
  };
  for (const id of [candidate, previous]) {
    if (!/^dpl_[a-zA-Z0-9]+$/.test(id)) throw Error("Invalid deployment ID");
    const d = await api("v13/deployments/" + id);
    if (d.projectId !== VERCEL_PROJECT_ID || d.target !== "production" || d.readyState !== "READY")
      throw Error("Expected ready production deployment in this project");
  }
  const backend = app === "backend";
  const host = backend ? "ak-backend-livid.vercel.app" : "akpbd.vercel.app";
  const result = await guard({ candidate, previous,
    current: async () => (await api("v4/aliases/" + host)).deploymentId,
    probe: async () => {
      const response = await fetch("https://" + host + (backend ? "/api/health" : "/login"),
        { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (response.status >= 500) return false;
      if (!response.ok) throw Error("Inconclusive probe " + response.status);
      return backend ? (await response.json()).status === "online" : (await response.text()).includes("/_next/");
    },
    rollback: id => api("v1/projects/" + VERCEL_PROJECT_ID + "/rollback/" + id, "POST"),
  });
  console.log(result);
  if (result !== "healthy") process.exitCode = 1;
}
