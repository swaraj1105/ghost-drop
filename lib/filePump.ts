/**
 * Sends a file down an open data channel as fast as the link allows.
 * Kept free of Firebase and the rest of the app so it can be tested on its own.
 */

/** Messages of this size work between every browser (Chrome, Firefox and Safari). */
export const SAFE_MESSAGE_BYTES = 64 * 1024;
/** The file is read from disk this much at a time. One read per message was the main bottleneck. */
export const READ_BLOCK_BYTES = 1024 * 1024;

/** Resolves once the channel's send buffer is at or below `limit` bytes. Rejects if the channel closes first. */
export function waitForBufferBelow(channel: RTCDataChannel, limit: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    if (channel.readyState !== "open") {
      reject(new Error("Connection closed during transfer"));
      return;
    }
    if (channel.bufferedAmount <= limit) {
      resolve();
      return;
    }

    const cleanup = () => {
      channel.removeEventListener("bufferedamountlow", onLow);
      channel.removeEventListener("close", onClosed);
      channel.removeEventListener("error", onClosed);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const onLow = () => {
      cleanup();
      resolve();
    };
    const onClosed = () => {
      cleanup();
      reject(new Error("Connection closed during transfer"));
    };

    channel.bufferedAmountLowThreshold = limit;
    channel.addEventListener("bufferedamountlow", onLow);
    channel.addEventListener("close", onClosed);
    channel.addEventListener("error", onClosed);
    signal?.addEventListener("abort", onAbort);
  });
}

/** The message size to use: 64 KB, or less if the connection says it cannot take that much. */
export function messageBytesFor(maxMessageSize: number | undefined) {
  return Math.max(1024, Math.min(SAFE_MESSAGE_BYTES, maxMessageSize && maxMessageSize > 0 ? maxMessageSize : SAFE_MESSAGE_BYTES));
}

/**
 * Hands the whole file to the channel. `onSent` is told how many bytes have been handed over so far.
 * Reading a file is far faster than the network, so the channel's buffer fills up; if it overflowed
 * (browsers cap it near 16 MB) the channel would close. So we pause above `maxBuffered` and carry on
 * once it has drained below `resumeBelow`. Aborting `signal` stops it with an AbortError.
 */
export async function pumpFile(
  channel: RTCDataChannel,
  file: Blob,
  o: { messageBytes: number; maxBuffered: number; resumeBelow: number; onSent: (bytes: number) => void; signal?: AbortSignal },
) {
  let offset = 0;
  while (offset < file.size) {
    const block = new Uint8Array(await file.slice(offset, offset + READ_BLOCK_BYTES).arrayBuffer());
    for (let at = 0; at < block.length; at += o.messageBytes) {
      if (o.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (channel.bufferedAmount > o.maxBuffered) await waitForBufferBelow(channel, o.resumeBelow, o.signal);
      const piece = block.subarray(at, at + o.messageBytes);
      channel.send(piece);
      offset += piece.length;
      o.onSent(offset);
    }
  }
}
