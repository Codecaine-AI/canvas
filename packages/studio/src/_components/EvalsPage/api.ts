export async function fetchJson<T>(input: RequestInfo, signal?: AbortSignal): Promise<T> {
  const response = await fetch(input, { signal });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }
  return (await response.json()) as T;
}
