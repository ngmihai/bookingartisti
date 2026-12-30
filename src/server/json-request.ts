// Bound streamed requests even without Content-Length. Never log the body.
export async function readJson(request: Request, limit: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > limit) {
      await reader.cancel();
      throw new RangeError();
    }
    parts.push(value);
  }
  return JSON.parse(Buffer.concat(parts).toString());
}
