/** Historical jobs may say MEASURED even when their speed series only reused the cache. */
export function hasNewSpeedMeasurements(result: string | null): boolean {
  try {
    const measured = JSON.parse(result ?? "{}").measured;
    return (
      typeof measured === "number" && Number.isFinite(measured) && measured > 0
    );
  } catch {
    return false;
  }
}

export function collectionMeasurementCounts(
  jobs: { kind: string; stage: string; result: string | null }[],
) {
  let measurementsObtained = 0;
  let cachedCollections = 0;
  for (const job of jobs) {
    if (job.kind === "SITE_QUALIFICATION") continue;
    if (job.kind === "SPEED") {
      if (job.stage === "MEASURED" && hasNewSpeedMeasurements(job.result))
        measurementsObtained++;
      else if (job.stage === "CACHED" || job.stage === "MEASURED")
        cachedCollections++;
    } else if (job.stage === "MEASURED") measurementsObtained++;
  }
  return { measurementsObtained, cachedCollections };
}
