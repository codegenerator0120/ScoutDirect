export function substackLog(event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), source: "substack", event, ...data }));
}
