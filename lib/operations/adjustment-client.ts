export async function sendAdjustment<T>(body: unknown): Promise<T> {
  const response = await fetch("/api/adjustments", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? "Could not process the adjustment. Try again.");
  return result;
}
