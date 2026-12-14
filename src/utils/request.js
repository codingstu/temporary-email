export async function limitRequestBody(request, maxBytes = 1024 * 1024) {
  if (!request.body || ['GET', 'HEAD'].includes(request.method)) return request;
  if (Number(request.headers.get('Content-Length')) > maxBytes) throw new RangeError('Request body too large');
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RangeError('Request body too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return new Request(request, { body });
}
